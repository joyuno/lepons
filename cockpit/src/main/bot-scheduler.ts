import type { IpcMain } from "electron";

import { agents, asksAtStart } from "../agent/agents.ts";
import { botPreamble, botRepo, compactLine, dueJobs, leponsLine, SCHEDULED_TAG, type Bot, type BotJob } from "../agent/bots.ts";
import type { Session, SessionState } from "../session/state.ts";
import { botKey, channels, type NodeConfig, type PhoneSession } from "../shared/ipc.ts";
import type { SessionStatus } from "../shared/status.ts";
import type { BotStore } from "./stores.ts";

const MINUTE = 60_000;
/** A person typed this recently: leave the session alone. */
const QUIET_MS = 10 * MINUTE;
/**
 * A message waits only this long when the last input was a whole line sent from the chat composer or the phone (lineSentAt):
 * no draft is left on the prompt line, and a card answer must not wait minutes. After a terminal keystroke it waits QUIET_MS.
 */
const MESSAGE_QUIET_MS = 15_000;
/** Working must last this long after a lone Enter to count as the AI taking the line: the echo of a person's typing reads as working for under 3.6 s. */
const TURN_MS = 4_000;
/** How long a run waits (for a free or an open session) before it is skipped. */
const WAIT_MS = 30 * MINUTE;
/** A sent run whose turn end was never seen is closed after this. */
const RUN_CAP_MS = 3 * 60 * MINUTE;
/** Listing the record files takes longer than this: the run goes on without a list, so without an answer. */
const SNAPSHOT_MS = 15_000;
/** Reading a turn's answer takes longer than this: the turn ends without one. */
const ANSWER_MS = 60_000;
/** A Claude bot whose context is at least this full (%) when a turn ends is asked to compact once it is quiet. */
export const COMPACT_AT = 60;
/**
 * A typed /compact whose end was never seen is let go after this, not RUN_CAP_MS: one that fails at once (a limit, an
 * API error) never shows as working and would hold the bot's queue for hours. What comes next still waits on gate.
 */
const COMPACT_CAP_MS = 10 * MINUTE;

export type RecordFiles = Array<{ id: string; mark: string }>;
/**
 * `agentGone`: the terminal is up but its AI has quit, so what is typed would run in the shell.
 * `agentUp`: a look has found its AI running since it was last (re)launched; until then it may never have started.
 */
export type BotSessionView = { open: boolean; reachable: boolean; mood?: SessionStatus; asks: number; lastInputAt?: number; agentGone?: boolean; agentUp: boolean };
export type Action =
  | { kind: "open" }
  | { kind: "restart" }
  | { kind: "wait" }
  | { kind: "send"; text: string }
  | { kind: "skip"; reason: "busy" | "unreachable" };
/** A message plan 2's chat hands a bot: typed into its session like a run's text, with no run of its own. `answer`: the reply to the bot's own ask, the one message a paused bot still takes. */
export type BotMessage = { id: string; text: string; answer?: boolean };
/** How a message's turn went: `typed` once its Enter went in, `done` when the turn ended, `failed` when it could not be delivered. */
export type TurnEvent = { botId: string; messageId: string; status: "typed" | "done" | "failed"; answer?: string; reason?: string };

/** Working, a question pending, or a person typing within `quiet` ms. */
const occupied = (view: BotSessionView, now: number, quiet: number): boolean =>
  view.mood === "working" || view.asks > 0 || (view.lastInputAt !== undefined && now - view.lastInputAt < quiet);

/** What a delivery does before its text can go in; undefined once it can be typed. */
function gate(view: BotSessionView, waitingSince: number, now: number, quiet = QUIET_MS): Exclude<Action, { kind: "send" }> | undefined {
  if (!view.reachable) return { kind: "skip", reason: "unreachable" };
  if (!view.open) return { kind: "open" };
  if (occupied(view, now, quiet)) return now - waitingSince < WAIT_MS ? { kind: "wait" } : { kind: "skip", reason: "busy" };
  // Never typed into the shell an AI left: the job's text would run as commands.
  if (view.agentGone) return { kind: "restart" };
  // Not seen up yet: a relaunched AI that died or never started would leave the same shell.
  if (!view.agentUp) return now - waitingSince < WAIT_MS ? { kind: "wait" } : { kind: "skip", reason: "busy" };
  return undefined;
}

/** The preamble goes after the text: plan 2's chat reads a Lepons tag only at a line's start. */
const withPreamble = (text: string, preamble: string | undefined): string => (preamble ? `${text} ${preamble}` : text);

/**
 * What a due job does next, given what its session is doing. Pure: the scheduler only carries it out.
 * `preamble`: only when this run opened or restarted the session. Nothing is ever cleared, whatever `bot.fresh` says.
 */
export function nextAction(_bot: Bot, job: BotJob, view: BotSessionView, waitingSince: number, now: number, preamble: string | undefined): Action {
  return gate(view, waitingSince, now) ?? { kind: "send", text: withPreamble(leponsLine(SCHEDULED_TAG, job.instructions), preamble) };
}

/** The next minute (ISO) one of the bot's jobs not paused comes due, within a week; none when the bot is paused. */
export function nextRunOf(bot: Pick<Bot, "paused" | "jobs">, from: Date): string | undefined {
  const start = Math.floor(from.getTime() / MINUTE) * MINUTE;
  for (let minute = 1; minute <= 8 * 24 * 60; minute++) {
    const at = new Date(start + minute * MINUTE);
    if (dueJobs(bot, {}, at).length > 0) return at.toISOString();
  }
  return undefined;
}

/**
 * The latest minute in (from, to − 1 min] one of the bot's jobs came due, within 8 days, and that job; none when paused.
 * Scanned newest first: three missed mornings are one.
 */
export function missedRunOf(bot: Bot, from: number, to: number): { jobId: string; at: number } | undefined {
  const floor = Math.max(from, to - 8 * 24 * 60 * MINUTE);
  for (let at = Math.floor(to / MINUTE) * MINUTE - MINUTE; at > floor; at -= MINUTE) {
    const due = dueJobs(bot, {}, new Date(at));
    if (due[0]) return { jobId: due[0].id, at };
  }
  return undefined;
}

export interface BotSchedulerDeps {
  bots: BotStore;
  nodes: () => NodeConfig[];
  sessions: ReadonlyMap<string, Session>;
  lastInputAt: ReadonlyMap<string, number>;
  /** When a whole line and its Enter last went in from the chat composer or the phone; at or after lastInputAt, nothing was typed into the terminal since. */
  lineSentAt: ReadonlyMap<string, number>;
  /** When a lone Enter last went into the terminal; at or after lastInputAt, the last input was that Enter and no draft was typed after it. */
  lastEnterAt: ReadonlyMap<string, number>;
  /** Session keys whose AI has quit while the terminal stays up (main's agentGone). */
  agentGone: ReadonlySet<string>;
  /** Whether a look has found the session's AI running since its last (re)launch (main's agentSettled). */
  agentUp(key: string): boolean;
  ipcMain: Pick<IpcMain, "on">;
  /** Opens (or reattaches) the bot's own session. `resume` is always false: "continue" would take up the person's newest conversation in the folder. */
  open(node: NodeConfig, bot: Bot, resume: boolean): Promise<SessionState>;
  /** Closes the bot's session and opens a new one without resume: after its AI quit, or after an edit changed the AI. */
  restart(node: NodeConfig, bot: Bot): Promise<SessionState>;
  /**
   * Tells the phone how a run ended, or that a non-Claude bot's run waits at an approval prompt: only a name and a plain word.
   * `run.at` is the run's startedAt in bots.json (for a missed one, the minute it was due).
   */
  notify(bot: Bot, body: "done" | "skipped" | "missed" | "needs_approval", run: { jobId: string; at: string; reason?: string }): void;
  /** The folder's record files, taken just before a run's text is typed. */
  snapshot?(bot: Bot): Promise<RecordFiles | undefined>;
  /** The run's own answer, read when it ends from what changed since `before`; it stays in bots.json only. */
  answer?(bot: Bot, before: RecordFiles | undefined, startedAt: number): Promise<string | undefined>;
  /** Whether the bot's PC has a Claude or Codex login, as last known (undefined: not known); a 내 LLM bot is skipped on a definite false. */
  loginOk?(bot: Bot): boolean | undefined;
  /** How full the bot's context is (%), from its status line; none: not known (an AI but Claude, no reply yet). */
  contextUsed?(bot: Bot): Promise<number | undefined>;
  /** The session's latest output (its tail, escapes and all), read for a CLI's start question; none: nothing is held for one. */
  screen?(key: string): string | undefined;
  clock?: () => number;
  /** Waits in ms between the text and its Enter; `answerMs` for tests (ANSWER_MS). */
  timing?: { enterMs: number; answerMs?: number };
}

/** One thing for a bot's session: a job's run or a message. Exactly one is set. */
type Entry = { job: BotJob; message?: undefined; compact?: undefined } | { job?: undefined; message: BotMessage; compact?: true };

type Pending = Entry & {
  since: number;
  /** An open or restart is under way. */
  opening?: boolean;
  /** When this delivery last started an open or a restart: its own wait counts from then. */
  openAt?: number;
  /** The session was already reopened fresh for this run. */
  restarted?: boolean;
  /** Set once the text is on its way. `typedAt` only for a job: a message's turn never allows by itself. */
  sent?: { at: number; startedAt: string; typed: boolean; typedAt?: number; sawWorking: boolean; before?: RecordFiles; asked?: boolean; session?: Session };
};

export class BotScheduler {
  readonly #deps: BotSchedulerDeps;
  readonly #pending = new Map<string, Pending>();
  /** What waits behind the one under way, in arrival order: jobs due in the same minute (in the bot's list order) and messages. */
  readonly #queued = new Map<string, Entry[]>();
  readonly #lastFired: Record<string, number> = {};
  /** When each session's AI last went from not working to working, as the snapshots show. */
  readonly #turnStartedAt = new Map<string, number>();
  /** Sessions whose working began right after a lone Enter, with when: counted as a turn once it lasts TURN_MS (typing echo is shorter). */
  readonly #workingSince = new Map<string, number>();
  #moods = new Map<string, { mood: PhoneSession["mood"]; asks: number; approve: boolean; up: boolean }>();
  readonly #turnListeners: Array<(event: TurnEvent) => void> = [];
  /** Session keys the scheduler opened or restarted whose preamble has not gone in yet: the next text typed there carries it. */
  readonly #unintroduced = new Set<string>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #ticking = false;
  /** Bots asked to compact whose context has not read under COMPACT_AT since: asked once per crossing. */
  readonly #compacted = new Set<string>();
  /** When the heartbeat was last written. */
  #beatAt = -Infinity;
  /** The last tick, or at start the heartbeat: minutes after it and before the current one had no tick. */
  #lastTick: number | undefined;

  constructor(deps: BotSchedulerDeps) {
    this.#deps = deps;
  }

  #now(): number {
    return this.#deps.clock?.() ?? Date.now();
  }

  start(): void {
    if (this.#timer) return;
    // Lepons closed while these ran: their end was never seen.
    const at = new Date(this.#now()).toISOString();
    for (const bot of this.#deps.bots.list()) {
      for (const run of this.#deps.bots.runs(bot.id)) {
        // A file that cannot be written now must not stop the scheduler, nor what starts after it.
        if (run.status === "sent") try { this.#deps.bots.updateRun(bot.id, run.startedAt, { endedAt: at, status: "skipped", reason: "interrupted" }); } catch { /* tried again next start */ }
      }
    }
    // Jobs that were waiting their turn behind a run: the same.
    for (const [botId, ids] of Object.entries(this.#deps.bots.queue())) {
      try {
        if (this.#deps.bots.get(botId)) for (const jobId of ids) this.#deps.bots.addRun(botId, { jobId, startedAt: at, endedAt: at, status: "skipped", reason: "interrupted" });
        this.#deps.bots.setQueue(botId, []);
      } catch { /* tried again next start */ }
    }
    // Lepons was off since the heartbeat: the first tick tells what that missed, and runs what is due this minute.
    // The jobs saved before may fire now, unless the last Lepons fired them in this minute (the heartbeat moves when one fires).
    const beat = this.#deps.bots.heartbeat();
    this.#lastTick = beat;
    // Never later than now: a heartbeat from a clock that ran ahead must not hold the jobs back.
    for (const bot of this.#deps.bots.list()) for (const { id } of bot.jobs) this.#lastFired[id] = Math.min(beat ?? -Infinity, this.#now());
    this.#deps.ipcMain.on(channels.phoneSnapshot, (_event, list: PhoneSession[]) => {
      if (!Array.isArray(list)) return;
      this.#watchTurnStarts(list);
      this.#moods = new Map(list.map((each) => [each.key, { mood: each.mood, asks: each.asks ? 1 : 0, approve: each.asks === "approve", up: this.#up(each.key) }]));
      this.#watchEnds();
    });
    this.#timer = setInterval(() => void this.tick(), 30_000);
    this.#timer.unref();
    void this.tick();
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** Adds one "missed" run per bot not paused, for the latest due time in (from, now − 1 min], and tells the phone. Nothing is run. */
  #catchUp(bots: Bot[], from: number, now: number): void {
    for (const bot of bots) {
      try {
        const missed = missedRunOf(bot, from, now);
        if (!missed) continue;
        const at = new Date(missed.at).toISOString();
        this.#deps.bots.addRun(bot.id, { jobId: missed.jobId, startedAt: at, status: "missed" });
        this.#deps.notify(bot, "missed", { jobId: missed.jobId, at });
      } catch { /* one bot's failure must not stop the others */ }
    }
  }

  /** At most once a minute, and whenever a job fires: a start must never take a run that fired for missed. */
  #beat(now: number, force: boolean): void {
    if (!force && now - this.#beatAt < MINUTE) return;
    const before = this.#beatAt;
    this.#beatAt = now;
    // A file that could not be written (a scanner holding it) is tried again on the next tick, never thrown out of one.
    try { this.#deps.bots.beat(now); } catch { this.#beatAt = before; }
  }

  /** Clears the bot's missed notice; with `run`, first runs the job it missed once, as "run now" does (its first job if an edit replaced it). */
  async settleMissed(botId: string, run: boolean): Promise<void> {
    const missed = this.#deps.bots.runs(botId).filter((each) => each.status === "missed" && !each.handled);
    // Already settled (a second click, a screen not yet redrawn): nothing to run.
    if (missed.length === 0) return;
    const jobId = missed.at(-1)?.jobId;
    if (run) await this.runNow(botId, this.#deps.bots.get(botId)?.jobs.some((job) => job.id === jobId) ? jobId : undefined);
    for (const each of missed) this.#deps.bots.updateRun(botId, each.startedAt, { handled: true });
  }

  /** What a run or a message of the bot is doing: typed and not yet ended, waiting for its session, or none under way. */
  busy(botId: string): "running" | "waiting" | undefined {
    const pending = this.#pending.get(botId);
    return pending === undefined ? undefined : pending.sent ? "running" : "waiting";
  }

  /** When the bot's running job had its text typed; undefined before that, with no run, or for a message. */
  runTypedAt(botId: string): number | undefined {
    return this.#pending.get(botId)?.sent?.typedAt;
  }

  /**
   * Queues a message for the bot, behind what is under way or waiting, in arrival order. It is never skipped as busy:
   * it waits for a quiet session (up to RUN_CAP_MS) and reports through onTurn. A message adds no run.
   */
  send(botId: string, message: BotMessage): void {
    const entry = { message: { id: String(message.id), text: String(message.text), ...(message.answer === true ? { answer: true } : {}) } };
    if (!this.#deps.bots.get(botId)) return this.#turn(botId, entry.message.id, { status: "failed", reason: "removed" });
    this.#queued.set(botId, [...(this.#queued.get(botId) ?? []), entry]);
    void this.tick();
  }

  onTurn(listener: (event: TurnEvent) => void): void {
    this.#turnListeners.push(listener);
  }

  #turn(botId: string, messageId: string, event: Omit<TurnEvent, "botId" | "messageId">): void {
    for (const listener of this.#turnListeners) try { listener({ botId, messageId, ...event }); } catch { /* one listener must not stop the scheduler */ }
  }

  /**
   * The window started the bot's session again (its edit's restart): a message typed into the session it replaced never
   * shows a turn end, so it fails now instead of holding the bot's queue until RUN_CAP_MS.
   */
  sessionRestarted(botId: string): void {
    const pending = this.#pending.get(botId);
    const bot = this.#deps.bots.get(botId);
    if (!bot || !pending?.sent?.typed || pending.sent.session === this.#deps.sessions.get(this.#key(bot))) return;
    this.#skip(bot, pending, "unreachable", this.#now());
  }

  /** Queues a run now, a paused job's too (it was asked for); it still waits for a quiet session like a scheduled one. */
  async runNow(botId: string, jobId?: string): Promise<void> {
    const bot = this.#deps.bots.get(botId);
    if (!bot) throw new Error(`unknown_bot: ${botId}`);
    const job = jobId === undefined ? bot.jobs[0] : bot.jobs.find((each) => each.id === jobId);
    if (!job) throw new Error("unknown_job: this bot has nothing to run");
    // As the phone's route refuses it: #step would drop it unseen.
    if (bot.paused) throw new Error("paused: this bot is paused");
    if (this.#pending.has(botId)) throw new Error("busy: this bot is already on a run");
    this.#pending.set(botId, { job, since: this.#now() });
    void this.tick();
  }

  #key(bot: Bot): string {
    return botKey(bot);
  }

  /** A message's quiet window: short only when the last input was a whole line, not a keystroke that may have left a draft. */
  #up(key: string): boolean {
    return this.#deps.sessions.get(key)?.state.kind === "ready" && this.#deps.agentUp(key);
  }

  /** A turn start is working that follows a lone Enter (not a draft, a reconnect, or an Enter that answered a menu) and lasts TURN_MS: the AI took the line. */
  #watchTurnStarts(list: PhoneSession[]): void {
    const now = this.#now();
    for (const each of list) {
      const before = this.#moods.get(each.key);
      const since = this.#workingSince.get(each.key);
      if (since === undefined) {
        const lastInput = this.#deps.lastInputAt.get(each.key) ?? -Infinity;
        if (each.mood === "working" && before !== undefined && before.mood !== "working" && before.asks === 0 && before.up && this.#up(each.key) && (this.#deps.lastEnterAt.get(each.key) ?? -Infinity) >= lastInput) this.#workingSince.set(each.key, now);
        continue;
      }
      if (now - since >= TURN_MS) this.#turnStartedAt.set(each.key, since);
      if (each.mood !== "working" || !this.#up(each.key)) this.#workingSince.delete(each.key);
    }
  }

  #messageQuiet(key: string): number {
    const typed = this.#deps.lastInputAt.get(key) ?? -Infinity;
    // A turn that began after the last keystroke took that line: nothing of it is left on the prompt.
    return (this.#deps.lineSentAt.get(key) ?? -Infinity) >= typed || (this.#turnStartedAt.get(key) ?? -Infinity) > typed ? MESSAGE_QUIET_MS : QUIET_MS;
  }

  async tick(): Promise<void> {
    if (this.#ticking) return;
    this.#ticking = true;
    try {
      const now = this.#now();
      const bots = this.#deps.bots.list();
      // A gap since the last tick (Lepons off, the PC asleep, a late timer): its due times are told, not run.
      // After a tick 30 s ago the window is empty. No heartbeat yet: a first start has nothing to have missed.
      if (this.#lastTick !== undefined) this.#catchUp(bots, this.#lastTick, now);
      this.#lastTick = now;
      let fired = false;
      for (const bot of bots) {
        try {
          // A job not seen before (a new row of an edit) counts as fired now, so it waits for its next time.
          for (const { id } of bot.jobs) this.#lastFired[id] ??= now;
          const due = dueJobs(bot, this.#lastFired, new Date(now));
          for (const { id } of due) this.#lastFired[id] = now;
          if (due[0]) fired = true;
          // Jobs due in the same minute wait their turn in the bot's list order (its priority), behind any message; one that
          // comes due while a job from before is going is skipped as busy, as it always was.
          const queue = this.#queued.get(bot.id) ?? [];
          // The same, for one already waiting behind a message: it is not queued twice.
          for (const each of due) {
            if (this.#pending.get(bot.id)?.job || queue.some((entry) => entry.job?.id === each.id)) this.#skip(bot, each, "busy", now);
            else queue.push({ job: each });
          }
          if (!this.#pending.has(bot.id)) {
            // The job as the bot has it now (an edit may have changed its text or time); one edited away is not run, and its run says why.
            while (queue[0]) {
              const queued = queue.shift()!;
              if (queued.message) {
                this.#pending.set(bot.id, { ...queued, since: now });
                break;
              }
              const current = bot.jobs.find((one) => one.id === queued.job.id);
              if (!current) {
                this.#skip(bot, queued.job, "edited", now);
                continue;
              }
              // Paused since it came due: its timetable is off. (runNow never queues, so an asked-for paused job still runs.)
              if (current.paused) {
                this.#skip(bot, current, "paused", now);
                continue;
              }
              this.#pending.set(bot.id, { job: current, since: now });
              break;
            }
          }
          if (queue.length > 0) this.#queued.set(bot.id, queue);
          else this.#queued.delete(bot.id);
          // The jobs on disk too (written only when it changed), so a restart can tell them; messages are not kept. A failed
          // write is tried again next tick: it must not end the run under way as an error.
          try { this.#deps.bots.setQueue(bot.id, queue.flatMap((each) => (each.job ? [each.job.id] : []))); } catch { /* next tick */ }
          const pending = this.#pending.get(bot.id);
          if (pending) this.#step(bot, pending, now);
        } catch {
          // One bot's failure must not stop the others, nor retry for ever.
          const pending = this.#pending.get(bot.id);
          if (pending) try { this.#skip(bot, pending, "error", now); } catch { /* the store itself failed */ }
        }
      }
      // A removed bot's: its messages fail as removed. Its jobs' queue: BotStore.remove cleared it on disk already.
      for (const [id, pending] of [...this.#pending]) {
        if (bots.some((bot) => bot.id === id)) continue;
        this.#pending.delete(id);
        if (pending.message) this.#turn(id, pending.message.id, { status: "failed", reason: "removed" });
      }
      for (const [id, queue] of [...this.#queued]) {
        if (bots.some((bot) => bot.id === id)) continue;
        this.#queued.delete(id);
        for (const { message } of queue) if (message) this.#turn(id, message.id, { status: "failed", reason: "removed" });
      }
      this.#beat(now, fired);
    } finally {
      this.#ticking = false;
    }
  }

  /** Decides and starts the next move; slow work (opening, typing) runs on after the tick. */
  #step(bot: Bot, pending: Pending, now: number): void {
    if (pending.sent) {
      if (now - pending.sent.at > (pending.compact ? COMPACT_CAP_MS : RUN_CAP_MS)) this.#skip(bot, pending, "timeout", now);
      return;
    }
    // Paused: a run not yet typed is called off, and so is a message other than the answer to the bot's own ask.
    if (bot.paused && !pending.message?.answer) return this.#skip(bot, pending, "paused", now);
    // ponytail: a message waits for a quiet session as long as a sent run may last, then fails; a person at work in it longer starves it.
    if (pending.message && now - pending.since > RUN_CAP_MS) return this.#skip(bot, pending, "timeout", now);
    // An open started after a long wait (a message's) gets its own half hour.
    const timedOut = now - (pending.openAt ?? pending.since) >= WAIT_MS;
    if (pending.opening) return timedOut ? this.#skip(bot, pending, "unreachable", now) : undefined;
    const key = this.#key(bot);
    const session = this.#deps.sessions.get(key);
    // Still connecting: opening again would close it.
    if (session && session.state.kind === "connecting") return timedOut ? this.#skip(bot, pending, "unreachable", now) : undefined;
    const node = this.#deps.nodes().find((each) => each.id === bot.nodeId);
    // Its folder was taken off the list: opening would land somewhere else (a PC's home).
    if (node && !botRepo(node.repos, bot)) return this.#skip(bot, pending, "no_folder", now);
    // SSH without tmux (a bot saved before saveBot refused those): nothing can tell its AI is up, so opening would only wait out the half hour.
    if (node?.kind === "ssh" && !node.useTmux) return this.#skip(bot, pending, "unreachable", now);
    if ((bot.llmId !== undefined || bot.model !== undefined) && this.#deps.loginOk?.(bot) === false) return this.#skip(bot, pending, "no_login", now);
    const moods = this.#moods.get(key);
    // No snapshot entry: what it is doing is unknown, so it counts as working.
    const view: BotSessionView = {
      open: session?.state.kind === "ready", reachable: node !== undefined, mood: moods?.mood ?? "working", asks: moods?.asks ?? 0,
      lastInputAt: this.#deps.lastInputAt.get(key), agentGone: this.#deps.agentGone.has(key), agentUp: this.#deps.agentUp(key),
    };
    const preamble = this.#unintroduced.has(key) ? botPreamble(bot) : undefined;
    // A message is never skipped as busy: it is always seen as just arrived.
    const action = pending.job
      ? nextAction(bot, pending.job, view, pending.since, now, preamble)
      // A compaction is no one's reply: it waits as long after a person's typing as a job does.
      : gate(view, now, now, pending.compact ? QUIET_MS : this.#messageQuiet(key)) ?? { kind: "send", text: pending.compact ? pending.message.text : withPreamble(pending.message.text, preamble) };
    if (action.kind === "wait") return;
    // A compaction is for the AI that filled up: one closed or gone since is not opened for it (the next turn end asks again).
    if (pending.compact && action.kind !== "send") return this.#skip(bot, pending, "unreachable", now);
    if (action.kind === "skip") return this.#skip(bot, pending, action.reason, now);
    // Reopened once already and its AI is gone again: give up rather than loop.
    if (action.kind === "restart" && pending.restarted) return this.#skip(bot, pending, "unreachable", now);
    // Reopen without resume only when the AI quit or an edit changed the AI; never for a fresh context.
    const reopen = action.kind === "restart" || (bot.retired !== undefined && !pending.restarted);
    if (action.kind === "open" || reopen) {
      pending.opening = true;
      pending.openAt = now;
      this.#unintroduced.add(key);
      if (reopen) pending.restarted = true;
      void (reopen ? this.#deps.restart(node!, bot) : this.#deps.open(node!, bot, false)).then(
        (state) => {
          if (state.kind === "closed" && this.#pending.get(bot.id) === pending) this.#skip(bot, pending, "unreachable", this.#now());
          // The old AI is closed and the new one up: later runs open as usual.
          const latest = this.#deps.bots.get(bot.id);
          if (reopen && state.kind !== "closed" && latest?.retired !== undefined && latest.retired === bot.retired) {
            const { retired: _retired, ...rest } = latest;
            this.#deps.bots.set(rest);
          }
        },
        () => {
          if (this.#pending.get(bot.id) === pending) this.#skip(bot, pending, "open_failed", this.#now());
        },
      ).finally(() => { pending.opening = false; });
      return;
    }
    if (!session || action.kind !== "send") return;
    // A CLI's start question (an API key; folder trust until main's answerTrust has answered it): the text and its
    // Enter would answer it. Kept queued until it is answered, and tried again on the next tick. Only in a session this scheduler opened and has typed nothing into
    // yet: later, an AI without a readyMark has its own answers in the tail ("Do you want me to ..."), never a start question.
    // ponytail: looked at here only, not again after the file listing.
    if (preamble !== undefined && asksAtStart(this.#deps.screen?.(key) ?? "", agents[bot.executor]?.readyMark)) return;
    const startedAt = new Date(now).toISOString();
    pending.sent = { at: now, startedAt, typed: false, sawWorking: false, session };
    if (pending.job) this.#deps.bots.addRun(bot.id, { jobId: pending.job.id, startedAt, status: "sent" });
    // Collapsed like a first prompt: a line break would send the text early.
    this.#deliver(bot, pending, session, action.text.replace(/\s+/g, " "), preamble !== undefined && !pending.compact);
  }

  /**
   * Lists the record files, looks again at whether a person or a question has taken the session,
   * then types the text and Enter apart from it (as everywhere text is typed into an agent). Nothing is left listening.
   */
  #deliver(bot: Bot, pending: Pending, session: Session, text: string, introduces: boolean): void {
    const { enterMs } = this.#deps.timing ?? { enterMs: 150 };
    const key = this.#key(bot);
    const ours = () => this.#pending.get(bot.id) === pending;
    // A write that fails means the session went away.
    const lost = () => { if (ours()) this.#skip(bot, pending, "unreachable", this.#now()); };
    const later = (ms: number, run: () => void) => void setTimeout(() => { try { run(); } catch { lost(); } }, ms).unref();
    const enter = () => {
      session.write("\r");
      if (pending.message && ours()) this.#turn(bot.id, pending.message.id, { status: "typed" });
    };
    /** Ends the run when it may no longer be typed; true while it may. */
    const live = (): boolean => {
      if (!ours()) return false;
      const reason = !pending.message?.answer && this.#deps.bots.get(bot.id)?.paused ? "paused" : session.state.kind !== "ready" || this.#deps.agentGone.has(key) || !this.#deps.agentUp(key) ? "unreachable" : undefined;
      if (reason) this.#skip(bot, pending, reason, this.#now());
      return reason === undefined;
    };
    const type = async () => {
      if (!live()) return;
      // Without a list in time the run goes on and simply has no answer.
      pending.sent!.before = await Promise.race([
        this.#deps.snapshot?.(bot).catch(() => undefined),
        new Promise<undefined>((resolve) => void setTimeout(resolve, SNAPSHOT_MS, undefined).unref()),
      ]);
      // Looked at again, right before typing: the listing took time.
      if (!live()) return;
      const taken = (this.#moods.get(key)?.asks ?? 0) > 0 || (this.#deps.lastInputAt.get(key) ?? -Infinity) > this.#now() - (pending.message && !pending.compact ? this.#messageQuiet(key) : QUIET_MS);
      if (taken) {
        // A message is never skipped as busy: it goes back to waiting for a quiet session.
        if (pending.message) return void (pending.sent = undefined);
        return this.#skip(bot, pending, "busy", this.#now());
      }
      session.write(text);
      if (introduces) this.#unintroduced.delete(key);
      pending.sent!.typed = true;
      if (pending.job) pending.sent!.typedAt = this.#now();
      later(enterMs, enter);
    };
    void type().catch(lost);
  }

  /**
   * Ends a run unsent or sent as skipped, or fails a message (no run, no push).
   * A bare job: one that came due while another job was going, or a queued one an edit took out.
   */
  #skip(bot: Bot, of: Pending | BotJob, reason: string, now: number): void {
    const pending = "since" in of ? of : undefined;
    if (pending) this.#pending.delete(bot.id);
    // A compaction that never went in: the next turn end over COMPACT_AT asks again.
    if (pending?.compact && !pending.sent?.typed) this.#compacted.delete(bot.id);
    if (pending?.message) return this.#turn(bot.id, pending.message.id, { status: "failed", reason });
    const job = pending ? pending.job! : (of as BotJob);
    const at = new Date(now).toISOString();
    const startedAt = pending?.sent?.startedAt ?? at;
    if (pending?.sent) this.#deps.bots.updateRun(bot.id, startedAt, { endedAt: at, status: "skipped", reason });
    else this.#deps.bots.addRun(bot.id, { jobId: job.id, startedAt, endedAt: at, status: "skipped", reason });
    // Pausing is the person's own doing: nothing to tell them.
    if (reason !== "paused") this.#deps.notify(bot, "skipped", { jobId: job.id, at: startedAt, reason });
  }

  #end(bot: Bot, pending: Pending): void {
    if (!pending.sent) return;
    this.#pending.delete(bot.id);
    // Whatever waits behind this turn goes in right after the compaction check (so /compact still goes first), not at the next 30 s tick.
    void this.#compactIfFull(bot).finally(() => void this.tick());
    const { startedAt, before } = pending.sent;
    // Bounded: until the turn's done, its chain stays the bot's current one in plan 2's chat.
    const answer = Promise.race([
      this.#deps.answer?.(bot, before, Date.parse(startedAt)).catch(() => undefined),
      new Promise<undefined>((resolve) => void setTimeout(resolve, this.#deps.timing?.answerMs ?? ANSWER_MS, undefined).unref()),
    ]);
    if (pending.message) {
      const { id } = pending.message;
      void answer.then((text) => this.#turn(bot.id, id, { status: "done", ...(text ? { answer: text } : {}) }));
      return;
    }
    this.#deps.bots.updateRun(bot.id, startedAt, { endedAt: new Date(this.#now()).toISOString(), status: "done" });
    this.#deps.notify(bot, "done", { jobId: pending.job.id, at: startedAt });
    // No record to read: the run stays without an answer.
    void answer.then((text) => { if (text) this.#deps.bots.updateRun(bot.id, startedAt, { answer: text }); }).catch(() => undefined);
  }

  /**
   * A Claude bot's turn has ended: over COMPACT_AT, its /compact goes first in its queue, typed as a message is (only into
   * a quiet session, never one working or holding a question or a permission card). Once per crossing: not again until a
   * reading under COMPACT_AT, so a summary still that large never loops. Other AIs compact by their own setting (botCompactFlag).
   */
  async #compactIfFull(bot: Bot): Promise<void> {
    if (bot.executor !== "claude" || !this.#deps.contextUsed) return;
    const used = await this.#deps.contextUsed(bot).catch(() => undefined);
    if (used === undefined) return;
    if (used < COMPACT_AT) return void this.#compacted.delete(bot.id);
    if (this.#compacted.has(bot.id) || !this.#deps.bots.get(bot.id)) return;
    this.#compacted.add(bot.id);
    const entry: Entry = { message: { id: `compact-${bot.id}-${this.#now()}`, text: compactLine(bot) }, compact: true };
    this.#queued.set(bot.id, [entry, ...(this.#queued.get(bot.id) ?? [])]);
  }

  /**
   * A sent run ends when its session's mood goes from working to anything else, after the text was typed; an approval
   * prompt is no end, the run waits for its answer. A job of any AI but Claude (Codex, OpenCode, …) there tells the person
   * once (one permission for chat and runs: it is never allowed by itself); a Claude bot's prompt is its hook card's.
   */
  #watchEnds(): void {
    for (const [botId, pending] of this.#pending) {
      const bot = this.#deps.bots.get(botId);
      if (!bot || !pending.sent?.typed) continue;
      const seen = this.#moods.get(this.#key(bot));
      const mood = seen?.mood;
      if (mood === "working") pending.sent.sawWorking = true;
      else if (seen?.approve) {
        // ponytail: once a run, not once a prompt: a repaint that loses the menu for a moment would ring again.
        if (pending.job && bot.executor !== "claude" && !pending.sent.asked) {
          pending.sent.asked = true;
          this.#deps.notify(bot, "needs_approval", { jobId: pending.job.id, at: pending.sent.startedAt });
        }
      } else if (pending.sent.sawWorking && mood !== undefined) this.#end(bot, pending);
    }
  }
}
