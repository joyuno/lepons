import { createHash, randomUUID } from "node:crypto";

import type { BotRow, BotRun, PhoneAnswer, PhoneAnswerResult, PhoneSession, SessionWorkflowResult, WorkflowItem } from "../shared/ipc.ts";
import type { PcState } from "../shared/status.ts";
import { answersOf } from "./answer.ts";
import { passwordMatches, type PhoneAuth } from "./auth.ts";
import type { CommandSuggestion } from "./suggest.ts";
import type { AccountState, PhoneApproval, PhoneApprovalAnswer, PhoneBot, PhoneEvent, PhoneExecutor, PhoneFeedItem, PhoneNewBot, PhoneRoomItem, PhoneTemplate, PhoneEvents, PhoneFailure, PhoneRoute, PhoneScreen, PhoneSwitchBlock, PhoneSwitchKind, PhoneSwitchMenu, PhoneSessionView, PhonePc, PhoneState, PhoneUsage, PhoneUsageWindow, QueryName, ReplyOf, Unproven } from "./contract.ts";
import { extensionOf, safePath, viewTypes, type PhoneFileEntry } from "./docs.ts";
import { validPushToken } from "./push.ts";
import { inputFor } from "./input.ts";

export { inputFor, MAX_INPUT } from "./input.ts";

/**
 * What an agent-written HTML or SVG file is served under: a sandbox with
 * no scripts and an opaque origin, so it cannot reach the phone API or type
 * into an agent, whatever it contains. Framable by the page itself only.
 */
export const sandboxCsp = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'";
import { matchTotp } from "./totp.ts";

/** What main hands over for the AI accounts list; the server passes on only name and state. */
export interface AccountRow { name: string; version?: string; signedIn?: boolean; unknown?: true }

export const RECONNECT_MS = 10_000;

/** A phone upload's cap: under the relay's 25 MB message (relay/protocol.ts MAX_MESSAGE). */
export const MAX_UPLOAD = 20 * 1024 * 1024;

/**
 * The name a phone upload is saved under: new each time, ASCII only so the
 * path types into an agent as one word, the extension kept so the AI knows
 * what it is. "IMG 0042.JPG" -> "lepons-phone-1a2b3c4d-IMG-0042.jpg".
 */
export function uploadName(path: string, unique: string): string {
  const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  const base = (dot > 0 ? name.slice(0, dot) : name).replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return `lepons-phone-${unique}${base ? `-${base}` : ""}${/^[a-z0-9]{1,8}$/.test(ext) ? `.${ext}` : ""}`;
}

/** Events are not chunked: one over a frame (relay/protocol.ts CHUNK) is lost whole. */
export const MAX_SCREEN_JSON = 60 * 1024;
/** How long a live stream's output waits for more. */
export const BATCH_MS = 200;
/** A batch at most this long fits a frame: one UTF-16 unit is six bytes of JSON at worst. */
export const BATCH_CHARS = 10_000;
/** The prompt reaches the record about 0.5 s after it is typed (300 ms of that is the Enter's delay, phone-host.ts). */
export const FLOW_AFTER_INPUT_MS = 800;
export const FLOW_QUIET_MS = 1500;
export const FLOW_BEAT_MS = 5000;

/**
 * The screen's newest part, under MAX_SCREEN_JSON. A full ring is 64 KB of bytes,
 * and each escape in it is six bytes of JSON: 90 KB measured. Cut anywhere: the
 * ring's own oldest bytes are cut anywhere too, and a terminal reads the stray
 * part as text it soon scrolls away; the phone reads only the last rows and a menu.
 */
export function screenTail(screen: PhoneScreen): PhoneScreen {
  let { data } = screen;
  for (;;) {
    const size = Buffer.byteLength(JSON.stringify({ ...screen, data }));
    if (size <= MAX_SCREEN_JSON) return data === screen.data ? screen : { ...screen, data };
    data = data.slice(Math.ceil(data.length * (size - MAX_SCREEN_JSON) / size));
  }
}

export interface PhoneSwitchRefusal { error: PhoneSwitchBlock | "gone" | "timeout" }

/** Everything the server reads from the cockpit, so it can be tested without one. */
export interface PhoneDeps {
  tokenStats(): Promise<import("../agent/token-stats.ts").TokenStats>;
  credentials(): { passwordHash?: string; totpSecret?: string };
  sessions(): PhoneSession[];
  isAgent(key: string): boolean;
  /** The session's recent output and its terminal size on the PC. */
  screen(key: string): { data: string; cols: number; rows: number } | undefined;
  pcs(): Array<{ nodeId: string; label: string; state: PcState }>;
  /** "다시 연결" from the PC's remote-PC list, for this node. */
  reconnectPc(nodeId: string): void;
  /** Every registered folder, by PC: the ones with no session become the phone's `folders`. */
  folders(): Array<{ nodeId: string; repoId: string; pc: string; folder: string; worktreeOf?: string }>;
  /** Ends a session on its PC and here; "here" when its PC could not be told. */
  closeSession(key: string): Promise<"stopped" | "here">;
  /** Opens a folder's AI session on the PC, unasked: the AI last used there, its last conversation. */
  openFolder(nodeId: string, repoId: string): void;
  /** The question a session shows is not to be answered by itself (자리 비움 기본 답). */
  keepWaiting(key: string): void;
  /** What the PC's chat chip offers for a session, and one of it picked (POST /api/switch), as the window answers. */
  switchMenu(key: string): Promise<PhoneSwitchMenu | PhoneSwitchRefusal>;
  switchTo(key: string, kind: PhoneSwitchKind, id: string): Promise<{ later?: true } | PhoneSwitchRefusal>;
  /** Opens a folder's plain terminal on the PC, as its rail's "터미널 열기" does. */
  openTerminal(nodeId: string, repoId: string): void;
  /** Each PC's agents and their sign-ins, as the settings' AI accounts tab reads them. */
  accounts(): Promise<Array<{ pc: string; agents: AccountRow[] }>>;
  /**
   * Types into a session, the pieces in order (see inputFor). False when the
   * session is not open to take it; `queued` (its id) when it is kept to be typed once the person at the PC stops there.
   * `n`: the phone's mark for the text, the same on a send again (POST /api/input).
   */
  write(key: string, pieces: string[], n?: string): boolean | Promise<boolean | { queued: string }>;
  /**
   * Has the PC type a whole question set's answers (phone/answer.ts): "stale" when `form` is not the set on screen, "bad" when the answers do not fit it.
   * A bot's card only: "paused" (its bot is paused), "empty" (no words), "failed" (could not be passed on). A held card only: "answered" (the PC answered first).
   */
  answer(key: string, form: string, answers: PhoneAnswer[]): Promise<PhoneAnswerResult | "stale" | "bad" | "paused" | "empty" | "failed" | "answered">;
  /** The session's workflow, as the desktop's workflow view reads it. */
  /** With `before`, the events before that time instead of the newest. */
  workflow(key: string, before?: number): Promise<SessionWorkflowResult>;
  /** How many newest events the session's phone view holds (contract.ts PHONE_EVENTS); absent: 80. */
  phoneEvents?(key: string): number;
  /** The .md files in the session's folder, relative to it. */
  docs(key: string): Promise<string[]>;
  /** One of those files' text; undefined for anything the last docs() did not list. */
  doc(key: string, relative: string): Promise<string | undefined>;
  /** One of those files' bytes (images, PDF, HTML), 20 MB at most; undefined as for doc(). */
  docBytes(key: string, relative: string): Promise<Buffer | undefined>;
  /** A file outside the folder, by the path as the agent printed it (outside.ts); why not, or undefined when it is not one to give. */
  outside(key: string, printed: string): Promise<Buffer | "secret" | "big" | undefined>;
  /** "/" suggestions for the session's agent: built-ins and what its PC has. */
  commands(key: string): Promise<CommandSuggestion[]>;
  /** "@" suggestions: the session folder's files, relative, already path-checked. */
  files(key: string): Promise<string[]>;
  directory(key: string, relative: string): Promise<PhoneFileEntry[] | undefined>;
  /**
   * Saves a photo or file from the phone where the session's AI can read it,
   * under `name` (uploadName's); its full path there, or undefined when it could not.
   */
  upload(key: string, name: string, bytes: Buffer): Promise<string | undefined>;
  /** How many phones are signed in, after any change to it. */
  signedIn(count: number): void;
  /** A stream opened while none was: the phone app just came to the front. */
  streamOpened?(): void;
  /** The paired phone's Expo push token, already checked; undefined forgets it. `done`: the all-done push is wanted. `holds`: it answers held cards. */
  pushToken(token: string | undefined, done: boolean, holds: boolean): void;
  /** The bots made on this PC and what its scheduler is doing for each (main/bot-scheduler.ts). */
  bots(): BotSource[];
  /** The 자동화 view's own buttons (main/index.ts). runBot and settleMissed throw "busy: ..." while a run is under way. */
  runBot(id: string, jobId?: string): Promise<void>;
  pauseBot(id: string, paused: boolean): void;
  settleMissed(id: string, run: boolean): Promise<void>;
  /** Opens the bot's session on its PC unless it is running, as 세션으로 가기 does. */
  openBot(id: string): void;
  /** The AIs a bot may run, for the phone's 봇 만들기. */
  executors(): PhoneExecutor[];
  /** 내가 볼 것's open items, as the phone shows them (main/index.ts). */
  feed(): PhoneFeedItem[];
  /** 봇 만들기's starting points. */
  templates(): PhoneTemplate[];
  /** The 지휘실's record; undefined before it is up. */
  room(): PhoneRoomItem[] | undefined;
  /** A line typed into the 지휘실, routed as the PC's own; the engine's reason when it went nowhere (no_target, chief_paused, ...). */
  sendRoom(text: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /** A listed bot's role and memory lines, read from its profile; undefined when that could not be read. */
  botMemory(id: string): Promise<{ role: string; memory: string[] } | undefined>;
  /**
   * The folder's 만들기 도우미, made if need be, its session opened: that session's key, or undefined when it could not be.
   * `helper_file`: an old bot's profile file is where the helper's goes, which only the PC's own window asks about.
   */
  botHelper(nodeId: string, repoId: string): Promise<string | { error: "helper_file" } | undefined>;
  /** A bot made on the phone, which asked its own question: saved as the PC's form saves one. The PC's reason when it is not. */
  newBot(nodeId: string, repoId: string, bot: Omit<PhoneNewBot, "f">): Promise<{ ok: true } | { ok: false; error: string }>;
  /** The AI request waiting for a yes on this PC (main/approval.ts), as the phone shows it. */
  approval(): PhoneApproval | undefined;
  /** The phone's answer to that request; false when it is no longer the one waiting. */
  answerApproval(answer: PhoneApprovalAnswer): boolean;
  /** The phone is looking at it: the PC waits on, as while its own dialog is edited. False when it is no longer waiting. */
  seeApproval(id: string): boolean;
}

/** One bot as main hands it over: the 자동화 view's row of it (index.ts botRow), and where it is. botView makes the phone's PhoneBot of it. */
export interface BotSource {
  bot: Pick<BotRow, "id" | "name" | "fresh" | "paused" | "jobs" | "nextRun" | "last" | "runs" | "missed" | "role" | "handle" | "picture" | "chief">;
  /** Its session's key (sessionKey's). */
  key: string;
  nodeId: string;
  pc: string;
  folder: string;
  executor: string;
  busy?: "running" | "waiting";
  /** The profile file relative to the folder, when the phone may open it. */
  profile?: string;
}

/** Trimmed, at most `max` code points: past it, `max - 1` and "…". */
const cut = (text: string, max: number): string => {
  const chars = [...text.trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
};
const firstLine = (text: string): string => text.trim().split("\n")[0] ?? "";
/** The first line of a job's instructions, at most 80 characters. */
const jobLine = (text: string): string => cut(firstLine(text), 80);

/**
 * What the phone is told of a bot: the 자동화 view's row less what is not the phone's -- a run's answer, its end, paths
 * -- with each run's job by its first line. `open`: its session is in the list.
 */
export function botView(source: BotSource, open: boolean): PhoneBot {
  const { bot } = source;
  const run = ({ startedAt, state, reason }: BotRun) => ({ at: startedAt, status: state, ...(reason ? { reason } : {}) });
  const text = (jobId: string) => {
    const job = bot.jobs.find((one) => one.id === jobId);
    return job ? { jobText: jobLine(job.instructions) } : {};
  };
  return {
    id: bot.id, name: bot.name, pc: source.pc, pcId: sessionId(`pc\0${source.nodeId}`), folder: source.folder, executor: source.executor,
    fresh: bot.fresh, paused: bot.paused === true,
    state: bot.paused ? "paused" : source.busy ?? (bot.missed ? "missed" : "idle"),
    next: bot.nextRun ?? null,
    last: bot.last ? run(bot.last) : null,
    missed: bot.missed ? { ...bot.missed } : null,
    jobs: bot.jobs.map((job) => ({ id: job.id, when: job.when, text: jobLine(job.instructions), ...(job.paused ? { paused: true as const } : {}) })),
    runs: (bot.runs ?? []).slice(0, 10).map((each) => ({ ...run(each), ...text(each.jobId) })),
    ...(source.profile ? { profilePath: source.profile } : {}),
    sessionId: open ? sessionId(source.key) : null,
    role: cut(bot.role, 200),
    ...(bot.handle ? { handle: bot.handle } : {}),
    ...(bot.picture ? { picture: bot.picture } : {}),
    ...(bot.chief ? { chief: true as const } : {}),
  };
}

const moodOrder: PhoneSession["mood"][] = ["waiting", "failed", "working", "done", "idle"];

/** phone-audit.log: when, which session, how many bytes. Never what was typed. */
export function auditLine(at: Date, key: string, pieces: string[]): string {
  const bytes = pieces.reduce((sum, piece) => sum + Buffer.byteLength(piece), 0);
  return `${at.toISOString()}	${key}	${bytes}
`;
}

export const sessionId = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);

const accountState = (agent: AccountRow): AccountState =>
  agent.unknown ? "unknown" : agent.version === undefined ? "none" : agent.signedIn === undefined ? "unknown" : agent.signedIn ? "in" : "out";

type Window = { usedPercent: number; resetsAt?: number } | undefined;
/** A window whose reset has passed counts as unused, as the desktop's readout (renderer) counts it: the saved reading is from before it. */
const phoneWindow = (w: Window, nowMs: number): PhoneUsageWindow | undefined =>
  !w || !Number.isFinite(w.usedPercent) ? undefined
  : w.resetsAt !== undefined && w.resetsAt * 1000 < nowMs ? { percent: 0 }
  : { percent: Math.round(Math.min(100, Math.max(0, w.usedPercent))), ...(w.resetsAt === undefined ? {} : { resetsAt: w.resetsAt }) };

/** The desktop's reading (agent/usage.ts's Usage) as the phone's summary: rounded percents, agents with a reading only. */
export function usageSummary<K extends string>(reading: Partial<Record<K, { fiveHour?: Window; week?: Window }>>, names: Partial<Record<K, string>>, nowMs = Date.now()): PhoneUsage {
  return (Object.entries(names) as Array<[K, string]>).flatMap(([kind, name]) => {
    const fiveHour = phoneWindow(reading[kind]?.fiveHour, nowMs);
    const week = phoneWindow(reading[kind]?.week, nowMs);
    return fiveHour || week ? [{ name, ...(fiveHour ? { fiveHour } : {}), ...(week ? { week } : {}) }] : [];
  });
}

/** One API request, as read off the relay. */
export interface ApiRequest {
  method: string;
  /** Path and query, as on a request line. */
  path: string;
  /** The sign-in, a message field over the relay. */
  token?: string | undefined;
  /** A POST's JSON body; "bad" when it would not parse. */
  body?: Record<string, unknown> | "bad" | undefined;
  /** A POST's raw bytes (POST /api/upload), the relay message's `bin`. */
  bin?: Buffer | undefined;
}

export interface ApiReply {
  status: number;
  /** JSON, unless `bin` carries raw bytes under the content-type in `headers`. */
  body?: unknown;
  bin?: Buffer;
  headers?: Record<string, string>;
  /** A new sign-in to hand the phone; "" takes it away. */
  token?: string;
}

/** Where one live stream goes: the relay link. */
export interface EventSink {
  send(event: string, data: unknown): void;
  end(): void;
  ping?(): void;
}

/**
 * The phone API itself, with no socket: the relay bridge hands it
 * requests, and sign-in, its limits and every route live here.
 */
export interface PhoneApi {
  call(request: ApiRequest): Promise<ApiReply>;
  /**
   * A live stream for a signed-in token (undefined otherwise), and the
   * events it starts with: the list, then the screen of the session `s` names.
   * `live`: the phone asked for batched output and "flow" (contract.ts).
   */
  watch(token: string | undefined, s: string | null, sink: EventSink, live?: boolean): { stop(): void; first: Array<[string, unknown]> } | undefined;
  /** New output from a session, for phones watching it. */
  output(key: string, chunk: string): void;
  /** The session list changed. */
  changed(): void;
  /** The desktop's latest usage reading; phones hear of it only when it differs from the last. */
  usage(summary: PhoneUsage): void;
  /** A phone is looking: a live stream under a sign-in still good. */
  looking(): boolean;
  /** "끊기": every phone signed out, every stream cut. */
  dropAll(): void;
  close(): void;
}

export function createPhoneApi(deps: PhoneDeps, auth: PhoneAuth, now: () => number = Date.now): PhoneApi {
  type Timer = ReturnType<typeof setTimeout>;
  /** A live stream's waiting output and its "flow" timers (liveOutput, liveInput). */
  type Live = { pending: string; batch?: Timer; quiet?: Timer; input?: Timer; beatAt: number };
  /** Open streams, each with the sign-in it was opened with and the state it was last sent. */
  type Stream = { sink: EventSink; token: string; key?: string; sentState: string; live?: Live };
  const streams = new Set<Stream>();
  const emit = <E extends keyof PhoneEvents>(stream: Stream, event: E, data: PhoneEvents[E]) => stream.sink.send(event, data);
  /**
   * One sign-in at a time. scrypt is slow on purpose, so without this a
   * burst of parallel guesses all passed the lockout check before the first
   * one failed -- the five-try limit only held for tries made in a row.
   */
  let loginBusy = false;
  let lastCount = -1;
  let usage: PhoneUsage = [];
  /** When each PC was last asked to reconnect from a phone, by its opaque id. */
  const reconnectedAt = new Map<string, number>();
  const pcList = () => deps.pcs().map(({ nodeId, label, state }) => ({ id: sessionId(`pc\0${nodeId}`), nodeId, label, state }));

  const keyFor = (id: unknown): string | undefined =>
    typeof id === "string" ? deps.sessions().find((session) => sessionId(session.key) === id)?.key : undefined;

  const state = (): PhoneState => ({
    sessions: deps
      .sessions()
      .map((session): PhoneSessionView => ({
        id: sessionId(session.key),
        pc: session.pc,
        folder: session.folder,
        mood: session.mood,
        ...(session.agentGone ? { agentGone: true } : {}),
        ...(session.fresh ? { fresh: true } : {}),
        ...(session.preview === undefined ? {} : { preview: session.preview }),
        ...(session.ask ? { ask: session.ask } : {}),
        agent: deps.isAgent(session.key),
        ...(session.pane ? { pane: session.pane } : {}),
        ...(session.steps?.length ? { steps: session.steps } : {}),
        ...(session.summary ? { summary: session.summary } : {}),
        ...(session.subagents?.length ? { subagents: session.subagents } : {}),
        ...(session.agentName ? { agentName: session.agentName } : {}),
        ...(session.mainFree ? { mainFree: true } : {}),
        ...(deps.isAgent(session.key) ? { switchable: true as const } : {}),
        ...(session.worktreeOf === undefined ? {} : { worktreeOf: session.worktreeOf, ...(session.worktree === undefined ? {} : { worktree: session.worktree }) }),
        ...(session.auto ? { auto: session.auto } : {}),
        ...(session.bot ? { bot: session.bot } : {}),
        ...(session.dropped?.length ? { dropped: session.dropped } : {}),
      }))
      .sort((a, b) => moodOrder.indexOf(a.mood) - moodOrder.indexOf(b.mood)),
    pcs: pcList().map(({ id, label, state }): PhonePc => ({ id, label, state })),
    folders: closedFolders().map(({ id, pc, folder, worktreeOf }) => ({ id, pc, folder, ...(worktreeOf === undefined ? {} : { worktreeOf }) })),
    ...(usage.length > 0 ? { usage } : {}),
    ...withApproval(),
  });
  const withApproval = (): { approval?: PhoneApproval } => {
    const approval = deps.approval();
    return approval ? { approval } : {};
  };
  /** Registered folders whose AI session (sessionKey's "<node>::<repo>") is not in the list. */
  const closedFolders = () => {
    const open = new Set(deps.sessions().map((session) => session.key));
    return deps.folders().map((one) => ({ ...one, key: `${one.nodeId}::${one.repoId}` }))
      .filter((one) => !open.has(one.key))
      .map((one) => ({ ...one, id: sessionId(one.key) }));
  };

  const reportCount = () => {
    const count = auth.count(now());
    if (count !== lastCount) {
      lastCount = count;
      deps.signedIn(count);
    }
  };

  const drop = (stream: Stream) => {
    streams.delete(stream);
    if (stream.live) for (const timer of [stream.live.batch, stream.live.quiet, stream.live.input]) clearTimeout(timer);
  };
  const end = (stream: Stream) => {
    drop(stream);
    stream.sink.end();
  };

  const sendBatch = (stream: Stream, live: Live) => {
    live.batch = undefined;
    if (live.pending !== "") emit(stream, "output", live.pending);
    live.pending = "";
  };
  /**
   * Output for a phone that asked for live=1: batched, and told when the record
   * may have moved, as the output goes quiet and every so often while it goes on.
   */
  const liveOutput = (stream: Stream, live: Live, chunk: string) => {
    live.pending += chunk;
    while (live.pending.length > BATCH_CHARS) {
      emit(stream, "output", live.pending.slice(0, BATCH_CHARS));
      live.pending = live.pending.slice(BATCH_CHARS);
    }
    live.batch ??= setTimeout(() => sendBatch(stream, live), BATCH_MS);
    if (live.quiet === undefined) live.beatAt = now();
    else if (now() - live.beatAt >= FLOW_BEAT_MS) {
      live.beatAt = now();
      emit(stream, "flow", undefined);
    }
    clearTimeout(live.quiet);
    live.quiet = setTimeout(() => {
      live.quiet = undefined;
      emit(stream, "flow", undefined);
    }, FLOW_QUIET_MS);
  };
  const liveInput = (key: string) => {
    for (const stream of streams) {
      const { live } = stream;
      if (stream.key !== key || !live) continue;
      clearTimeout(live.input);
      live.input = setTimeout(() => emit(stream, "flow", undefined), FLOW_AFTER_INPUT_MS);
    }
  };

  /** What each session's phone was last answered with &v=: what a phone asking from that "v" holds. */
  const flowSent = new Map<string, { v: string; events: WorkflowItem[] }>();
  /** The PC chat's own parts of a full read -- a prompt's pictures, what each call gave back -- stay on the PC: MBs the phone does not show. */
  const forPhone = (events: WorkflowItem[]): WorkflowItem[] => events.map((event) => {
    if (event.kind === "prompt" && event.images) {
      const { images: _images, ...rest } = event;
      return rest;
    }
    if (event.kind === "action" && event.steps?.some((step) => step.output !== undefined)) return { ...event, steps: event.steps.map(({ output: _output, ...step }) => step) };
    return event;
  });

  // Streams outlive the request that opened them, so an expiry -- idle or
  // absolute -- has to be found by looking. A stream does not count as use:
  // only the phone asking for something keeps a session from going idle.
  const sweep = () => {
    for (const stream of streams) {
      if (auth.check(stream.token, now())) stream.sink.ping?.();
      else end(stream);
    }
    reportCount();
  };
  const sweeper = setInterval(sweep, 30_000);
  sweeper.unref();

  const fail = (status: number, error: string): ApiReply => ({ status, body: { error } satisfies PhoneFailure });
  /** A 200 with the body the contract declares for this route. */
  const ok = <R extends PhoneRoute>(_route: R, body: ReplyOf<R>): ApiReply => ({ status: 200, body });

  /** Password + TOTP; a token on success. Only ever one running (loginBusy). */
  const login = async (body: ApiRequest["body"]): Promise<ApiReply> => {
    const at = now();
    const { passwordHash, totpSecret } = deps.credentials();
    if (!passwordHash || !totpSecret) return fail(503, "setup");
    if (body === "bad") return fail(400, "body");
    const fields = (body ?? {}) as Unproven<"POST /api/login">;
    const password = typeof fields.password === "string" ? fields.password : "";
    const code = typeof fields.code === "string" ? fields.code.trim() : "";
    const passwordOk = await passwordMatches(password, passwordHash);
    const step = matchTotp(totpSecret, code, at);
    if (!passwordOk || step === undefined || !auth.freshStep(step)) {
      auth.failed(at);
      return fail(auth.locked(at) ? 429 : 401, auth.locked(at) ? "locked" : "wrong");
    }
    const token = auth.open(at, step);
    reportCount();
    return { ...ok("POST /api/login", { ok: true }), token };
  };

  const call = async ({ method, path, token, body, bin }: ApiRequest): Promise<ApiReply> => {
    const url = new URL(path, "http://phone");
    if (method !== "GET" && method !== "POST") return fail(405, "method");
    // A route not in the contract matches nothing below, and ends at the 404.
    const at = `${method} ${url.pathname}` as PhoneRoute;
    const param = <R extends PhoneRoute>(_route: R, name: QueryName<R>) => url.searchParams.get(name);

    if (at === "POST /api/login") {
      if (auth.locked(now()) || loginBusy) return fail(429, auth.locked(now()) ? "locked" : "busy");
      loginBusy = true;
      try {
        return await login(body);
      } finally {
        loginBusy = false;
      }
    }

    if (!auth.check(token, now())) {
      reportCount();
      return fail(401, "signin");
    }

    if (at === "POST /api/logout") {
      auth.close(token);
      for (const stream of streams) if (stream.token === token) end(stream);
      reportCount();
      return { ...ok(at, { ok: true }), token: "" };
    }

    if (at === "GET /api/state") return ok(at, state());

    if (at === "GET /api/token-stats") return ok(at, await deps.tokenStats());

    // View only: each PC's agents, signed in or not. No emails, versions or paths.
    if (at === "GET /api/accounts") {
      const rows = await deps.accounts();
      return ok(at, { pcs: rows.map(({ pc, agents }) => ({ pc, agents: agents.map((agent) => ({ name: agent.name, state: accountState(agent) })) })) });
    }

    // The PC list's "다시 연결", once per 10 s per PC.
    if (at === "POST /api/pc-reconnect") {
      if (body === "bad") return fail(400, "body");
      const { id } = (body ?? {}) as Unproven<typeof at>;
      const pc = pcList().find((candidate) => candidate.id === id);
      if (!pc) return fail(404, "pc");
      const last = reconnectedAt.get(pc.id);
      if (last !== undefined && now() - last < RECONNECT_MS) return fail(429, "busy");
      reconnectedAt.set(pc.id, now());
      deps.reconnectPc(pc.nodeId);
      return ok(at, { ok: true });
    }

    if (at === "GET /api/directory") {
      const key = keyFor(param(at, "s"));
      if (key === undefined) return fail(404, "session");
      const entries = await deps.directory(key, param(at, "p") ?? "");
      return entries === undefined ? fail(403, "directory") : ok(at, { entries });
    }

    // Reading: the workflow and the folder's .md files, nothing else.
    if (at === "GET /api/commands" || at === "GET /api/files") {
      const key = keyFor(param(at, "s"));
      if (key === undefined) return fail(404, "session");
      return at === "GET /api/commands" ? ok(at, { commands: await deps.commands(key) }) : ok(at, { files: await deps.files(key) });
    }
    if (at === "GET /api/workflow" || at === "GET /api/docs" || at === "GET /api/doc") {
      const key = keyFor(param(at, "s"));
      if (key === undefined) return fail(404, "session");
      if (at === "GET /api/workflow") {
        const before = Number(param(at, "before") ?? NaN);
        if (Number.isSafeInteger(before)) {
          const result = await deps.workflow(key, before);
          if (!result.ok) return ok(at, result);
          // The model is the PC's chat chip's (contract.ts PhoneWorkflow): the phone app checks the keys it gets.
          const { model: _model, ...workflow } = result.workflow;
          return ok(at, { ok: true, ...workflow, events: forPhone(workflow.events) });
        }
        const keep = deps.phoneEvents?.(key) ?? 80;
        const result = await deps.workflow(key);
        if (!result.ok) return ok(at, result);
        // The newest part: a phone scrolls one column, not a day's transcript.
        const { title } = result.workflow;
        const events = forPhone(result.workflow.events.slice(-keep));
        const asked = param(at, "v");
        if (asked === null) return ok(at, { ok: true, title, events });
        const v = createHash("sha256").update(JSON.stringify({ title, events })).digest("hex").slice(0, 16);
        const sent = flowSent.get(key);
        flowSent.set(key, { v, events });
        if (asked === v) return ok(at, { same: true });
        // An old event can change too (a subagent's result, a cancelled mark), or go:
        // only what the phone would end up holding says these few are enough.
        const after = Number(param(at, "after") ?? NaN);
        const tail = events.filter((event) => event.at >= after);
        const merged = [...(sent?.events ?? []).filter((event) => event.at < after), ...tail].slice(-keep);
        return sent?.v === asked && !Number.isNaN(after) && JSON.stringify(merged) === JSON.stringify(events)
          ? ok(at, { title, events: tail, v, after, keep })
          : ok(at, { title, events, v, keep });
      }
      if (at === "GET /api/docs") return ok(at, { files: await deps.docs(key) });
      const text = await deps.doc(key, param(at, "p") ?? "");
      return text === undefined ? fail(404, "doc") : ok(at, { text });
    }

    // A file's own bytes, for the viewer: images in an <img>, PDF to the
    // phone's viewer, HTML and SVG only under the sandbox CSP.
    if (at === "GET /api/file" || at === "GET /api/outside") {
      const key = keyFor(param(at, "s"));
      const asked = param(at, "p") ?? "";
      if (key === undefined || (at === "GET /api/file" ? !safePath(asked) : asked.length > 1024)) return fail(404, "file");
      const bytes = at === "GET /api/file" ? await deps.docBytes(key, asked) : await deps.outside(key, asked);
      if (bytes === "secret") return fail(403, "secret");
      if (bytes === "big") return fail(413, "big");
      if (bytes === undefined) return fail(404, "file");
      const path = asked.replace(/\\/g, "/");
      const ext = extensionOf(path);
      const name = encodeURIComponent(path.slice(path.lastIndexOf("/") + 1));
      return {
        status: 200,
        bin: bytes,
        headers: {
          "content-type": viewTypes[ext] ?? "application/octet-stream",
          "content-disposition": `inline; filename*=UTF-8''${name}`,
          ...(ext === "html" || ext === "htm" || ext === "svg" || ext === "md" ? { "content-security-policy": sandboxCsp } : {}),
        },
      };
    }

    // Where the waiting push goes: an Expo push token, or null to stop them.
    if (at === "POST /api/push-token") {
      if (body === "bad") return fail(400, "body");
      const fields = (body ?? {}) as Unproven<typeof at>;
      const value = fields.token;
      if (value !== null && !validPushToken(value)) return fail(400, "token");
      // Optional { done: false }: no all-done push for this phone. { holds: true }: it answers held cards.
      const prefs = fields.prefs as { done?: unknown; holds?: unknown } | undefined;
      if (prefs !== undefined && (typeof prefs !== "object" || prefs === null || Array.isArray(prefs) || [prefs.done, prefs.holds].some((one) => one !== undefined && typeof one !== "boolean"))) {
        return fail(400, "prefs");
      }
      deps.pushToken(value ?? undefined, prefs?.done !== false, prefs?.holds === true);
      return ok(at, { ok: true });
    }

    // The terminal tab: the project's plain terminal ("<node>::<repo>::terminal",
    // sessionKey's), asked open on the PC when it is not in the list yet.
    if (at === "POST /api/auto-keep") {
      if (body === "bad") return fail(400, "body");
      const key = keyFor(((body ?? {}) as Unproven<typeof at>).s);
      if (key === undefined) return fail(404, "session");
      deps.keepWaiting(key);
      return ok(at, { ok: true });
    }

    if (at === "POST /api/terminal") {
      if (body === "bad") return fail(400, "body");
      const { s } = (body ?? {}) as Unproven<typeof at>;
      const session = deps.sessions().find((one) => sessionId(one.key) === s);
      if (!session) return fail(404, "session");
      const key = session.terminal ? session.key : `${session.nodeId}::${session.repoId}::terminal`;
      if (!deps.sessions().some((one) => one.key === key)) deps.openTerminal(session.nodeId, session.repoId);
      return ok(at, { id: sessionId(key) });
    }

    // The model, account and AI menu of the PC's chat chip: an agent session's only, as input is.
    if (at === "GET /api/switch" || at === "POST /api/switch") {
      if (body === "bad") return fail(400, "body");
      const fields = (body ?? {}) as Unproven<"POST /api/switch">;
      const key = keyFor(at === "GET /api/switch" ? param(at, "s") : fields.s);
      if (key === undefined) return fail(404, "session");
      if (!deps.isAgent(key)) return fail(403, "not agent");
      const refused = ({ error }: PhoneSwitchRefusal) => fail(error === "timeout" ? 504 : 409, error);
      if (at === "GET /api/switch") {
        const menu = await deps.switchMenu(key);
        return "error" in menu ? refused(menu) : ok(at, menu);
      }
      const { kind, id } = fields;
      if ((kind !== "model" && kind !== "account" && kind !== "ai") || typeof id !== "string" || id === "" || id.length > 200) return fail(400, "body");
      const done = await deps.switchTo(key, kind, id);
      return "error" in done ? refused(done) : ok(at, { ok: true, ...(done.later ? { later: true } : {}) });
    }

    // The composer's clip: one photo or file, saved on the session's PC for its AI to read.
    if (at === "POST /api/upload") {
      const key = keyFor(param(at, "s"));
      if (key === undefined) return fail(404, "session");
      if (!bin || bin.length === 0) return fail(400, "body");
      if (bin.length > MAX_UPLOAD) return fail(413, "too large");
      const saved = await deps.upload(key, uploadName(param(at, "n") ?? "", randomUUID().slice(0, 8)), bin);
      return saved === undefined ? fail(502, "upload") : ok(at, { path: saved });
    }

    // A closed folder from the phone's list, or a failed session's 다시 연결: opened on the PC, its id answered at once.
    if (at === "POST /api/open") {
      if (body === "bad") return fail(400, "body");
      const { f } = (body ?? {}) as Unproven<typeof at>;
      const folder = deps.folders().find((one) => sessionId(`${one.nodeId}::${one.repoId}`) === f);
      if (!folder) return fail(404, "folder");
      const key = `${folder.nodeId}::${folder.repoId}`;
      if (!deps.sessions().some((one) => one.key === key && one.mood !== "failed")) deps.openFolder(folder.nodeId, folder.repoId);
      return ok(at, { id: sessionId(key) });
    }

    // A session closed from the phone, its AI or its terminal: no question on the PC, the phone asked.
    if (at === "POST /api/close") {
      if (body === "bad") return fail(400, "body");
      const key = keyFor(((body ?? {}) as Unproven<typeof at>).s);
      if (key === undefined) return fail(404, "session");
      return ok(at, (await deps.closeSession(key)) === "here" ? { ok: true, here: true } : { ok: true });
    }

    // Input: an agent session takes what inputFor lets through; a plain
    // terminal takes a line of shell (the terminal tab), length-capped and
    // without control characters. The operator accepted that: a lost phone
    // is unpaired on the PC.
    if (at === "POST /api/input") {
      if (body === "bad") return fail(400, "body");
      const fields = (body ?? {}) as Unproven<typeof at>;
      const key = keyFor(fields.s);
      if (key === undefined) return fail(404, "session");
      const session = deps.sessions().find((one) => one.key === key);
      const shell = session?.terminal === true;
      // An AI that has gone left a shell behind in the chat's session: the chat does not type into it.
      if (!shell && (!deps.isAgent(key) || session?.agentGone)) return fail(403, "not agent");
      const pieces = inputFor(fields, shell);
      if (pieces === "bad" || pieces === "long" || pieces === "exit" || pieces === "shell") {
        return fail(pieces === "long" ? 413 : pieces === "exit" ? 422 : pieces === "shell" ? 403 : 400, pieces);
      }
      // An option's digit come after its question closed (a second tap, late over the relay) would be typed into the
      // agent's prompt as words. Enter, Esc and the arrows still go: an unnumbered picker and more take them.
      // A bot's open card (phone-host decisionForm) is answered with its form only: its digit would be typed as words too.
      // So is a card held for Claude's hook (held.ts): the terminal shows no question to take it.
      if (!shell && typeof fields.key === "string" && /^[1-9]$/.test(fields.key) && (!session?.ask || /^(?:decision|hook)-/.test(session.ask.form?.id ?? ""))) return fail(410, "no question");
      const written = await deps.write(key, pieces, typeof fields.n === "string" && /^[\w-]{1,64}$/.test(fields.n) ? fields.n : undefined);
      if (typeof written === "object") return ok(at, { ok: true, queued: true, id: written.queued });
      if (written) liveInput(key);
      return written ? ok(at, { ok: true }) : fail(409, "closed");
    }

    // A whole question set at once: only to an agent, as input is, and only its answers' shape; the PC holds them to the form.
    if (at === "POST /api/answer") {
      if (body === "bad") return fail(400, "body");
      const fields = (body ?? {}) as Unproven<typeof at>;
      const key = keyFor(fields.s);
      if (key === undefined) return fail(404, "session");
      const session = deps.sessions().find((one) => one.key === key);
      if (!deps.isAgent(key) || session?.terminal || session?.agentGone) return fail(403, "not agent");
      const answers = answersOf(fields.answers);
      if (typeof fields.form !== "string" || !/^[\w-]{1,100}$/.test(fields.form) || !answers) return fail(400, "answers");
      const result = await deps.answer(key, fields.form, answers);
      if (result === "stale" || result === "paused" || result === "answered") return fail(409, result);
      if (result === "bad") return fail(400, "answers");
      if (result === "empty") return fail(400, "empty");
      if (result === "failed") return fail(500, "failed");
      liveInput(key);
      return ok(at, result);
    }

    // The 봇 tab: the 자동화 view's list and its buttons, by the bot's id.
    if (at === "GET /api/bots") {
      const open = new Set(deps.sessions().map((session) => session.key));
      const places = deps.folders().map(({ nodeId, repoId, pc, folder, worktreeOf }) => ({ id: sessionId(`${nodeId}::${repoId}`), pc, folder, ...(worktreeOf === undefined ? {} : { worktreeOf }) }));
      const feed = deps.feed().slice(0, 50).map((item) => ({ ...item, text: cut(item.text, 200) }));
      const room = deps.room();
      const last = room?.at(-1);
      return ok(at, {
        bots: deps.bots().map((source) => botView(source, open.has(source.key))), places, executors: deps.executors(), feed, templates: deps.templates(),
        ...(room ? { room: last ? { preview: `${last.kind === "bot" ? `${last.from}: ` : ""}${cut(firstLine(last.text), 80)}`.trim(), at: last.at } : {} } : {}),
      });
    }
    // The 지휘실: its last lines, each cut, and a line typed into it, checked as bot:room-send checks the window's.
    if (at === "GET /api/bots/room") {
      const room = deps.room();
      if (!room) return fail(404, "room");
      return ok(at, { items: room.slice(-50).map((item) => ({ ...item, text: cut(item.text, 2000) })) });
    }
    if (at === "POST /api/bots/room") {
      if (body === "bad") return fail(400, "body");
      const { text } = (body ?? {}) as Unproven<typeof at>;
      if (typeof text !== "string" || text.trim() === "") return fail(400, "text");
      if (text.length > 4000) return fail(413, "long");
      if (!deps.room()) return fail(404, "room");
      const sent = await deps.sendRoom(text);
      if (sent.ok) return ok(at, { ok: true });
      return sent.error === "no_target" ? fail(400, "no_target") : sent.error === "chief_paused" ? fail(409, "chief_paused") : sent.error === "paused" ? fail(409, "paused") : fail(500, "send");
    }
    if (at === "POST /api/bots/new" || at === "POST /api/bots/helper") {
      if (body === "bad") return fail(400, "body");
      const fields = (body ?? {}) as Unproven<"POST /api/bots/new">;
      const folder = typeof fields.f === "string" ? deps.folders().find((one) => sessionId(`${one.nodeId}::${one.repoId}`) === fields.f) : undefined;
      if (!folder) return fail(404, "folder");
      if (at === "POST /api/bots/helper") {
        const key = await deps.botHelper(folder.nodeId, folder.repoId);
        if (typeof key === "object") return fail(409, key.error);
        return key === undefined ? fail(500, "helper") : ok(at, { sessionId: sessionId(key) });
      }
      const text = (value: unknown, max: number) => (typeof value === "string" && value.length <= max ? value : undefined);
      const jobs = Array.isArray(fields.jobs) && fields.jobs.length <= 20
        ? fields.jobs.map((job: unknown) => {
          const { when, instructions } = (typeof job === "object" && job !== null ? job : {}) as Record<string, unknown>;
          const w = text(when, 100);
          const i = text(instructions, 4000);
          return w === undefined || i === undefined ? undefined : { when: w, instructions: i };
        })
        : undefined;
      const name = text(fields.name, 100);
      const role = text(fields.role, 4000);
      const executor = text(fields.executor, 40);
      // Optional: absent stays absent, any other type is refused.
      const handle = fields.handle === undefined ? undefined : text(fields.handle, 40) ?? null;
      const template = fields.template === undefined ? undefined : text(fields.template, 64) ?? null;
      if (name === undefined || role === undefined || executor === undefined || !jobs || jobs.some((job) => job === undefined) || handle === null || template === null) return fail(400, "bad bot");
      const saved = await deps.newBot(folder.nodeId, folder.repoId, {
        name, role, executor, jobs: jobs as Array<{ when: string; instructions: string }>,
        ...(handle === undefined ? {} : { handle }), ...(template === undefined ? {} : { template }),
      });
      return saved.ok ? ok(at, { ok: true }) : fail(400, saved.error);
    }
    if (at === "POST /api/approval" || at === "POST /api/approval/seen") {
      const id = (body as { id?: unknown } | undefined)?.id;
      if (typeof id !== "string") return fail(400, "bad id");
      if (at === "POST /api/approval/seen") return deps.seeApproval(id) ? ok(at, { ok: true }) : fail(409, "gone");
      return deps.answerApproval(body as PhoneApprovalAnswer) ? ok(at, { ok: true }) : fail(409, "gone");
    }
    if (at === "POST /api/bots/run" || at === "POST /api/bots/pause" || at === "POST /api/bots/missed" || at === "POST /api/bots/open" || at === "POST /api/bots/memory") {
      if (body === "bad") return fail(400, "body");
      const fields = (body ?? {}) as Unproven<"POST /api/bots/run"> & Unproven<"POST /api/bots/pause"> & Unproven<"POST /api/bots/missed">;
      const found = typeof fields.id === "string" ? deps.bots().find((one) => one.bot.id === fields.id) : undefined;
      if (!found) return fail(404, "bot");
      const { id } = found.bot;
      /** A run under way refuses another: the phone says so, as the PC does. */
      const running = async (start: () => Promise<void>) => {
        try {
          await start();
          return ok("POST /api/bots/run", { ok: true });
        } catch (error) {
          const said = error instanceof Error ? error.message : "";
          // Paused after the check below: refused as the check would have.
          return /^busy/.test(said) ? fail(409, "busy") : /^paused/.test(said) ? fail(409, "paused") : fail(500, "run");
        }
      };
      if (at === "POST /api/bots/open") {
        deps.openBot(id);
        return ok(at, { sessionId: sessionId(found.key) });
      }
      // Only that bot's memory, read on its PC now: not kept here.
      if (at === "POST /api/bots/memory") {
        const read = await deps.botMemory(id);
        return read ? ok(at, { role: cut(read.role, 4000), memory: read.memory.slice(0, 200).map((line) => cut(line, 500)) }) : fail(500, "memory");
      }
      if (at === "POST /api/bots/pause") {
        if (typeof fields.paused !== "boolean") return fail(400, "paused");
        deps.pauseBot(id, fields.paused);
        return ok(at, { ok: true });
      }
      // Paused, a run would only be called off (the PC offers none either).
      if (at === "POST /api/bots/missed") {
        if (typeof fields.run !== "boolean") return fail(400, "run");
        if (fields.run && found.bot.paused) return fail(409, "paused");
        // Its missed job, or its first if an edit took that away: none at all is nothing to run.
        if (fields.run && found.bot.jobs.length === 0) return fail(404, "job");
        return running(() => deps.settleMissed(id, fields.run as boolean));
      }
      at satisfies "POST /api/bots/run";
      const jobId = fields.jobId;
      if (jobId !== undefined && !found.bot.jobs.some((job) => job.id === jobId)) return fail(404, "job");
      if (found.bot.jobs.length === 0) return fail(404, "job");
      if (found.bot.paused) return fail(409, "paused");
      return running(() => deps.runBot(id, jobId as string | undefined));
    }

    // Every route is served above but the stream, which is the bridge's.
    at satisfies "GET /api/events";
    return fail(404, "not found");
  };

  const changed = () => {
    if (streams.size === 0) return;
    const current = state();
    const json = JSON.stringify(current);
    for (const stream of streams) {
      if (stream.sentState === json) continue;
      stream.sentState = json;
      emit(stream, "state", current);
    }
  };

  return {
    call,
    watch(token, s, sink, live = false) {
      if (!auth.check(token, now())) {
        reportCount();
        return undefined;
      }
      const key = keyFor(s);
      // Five streams per sign-in at most: past that the oldest goes, so a
      // stolen sign-in cannot hold the PC's sockets open by the hundred.
      const mine = [...streams].filter((open) => open.token === token);
      for (const old of mine.slice(0, Math.max(0, mine.length - 4))) end(old);
      const cameToFront = deps.streamOpened !== undefined && ![...streams].some((open) => auth.check(open.token, now()));
      const current = state();
      const stream: Stream = { sink, token: token!, sentState: JSON.stringify(current), ...(key === undefined ? {} : { key }), ...(live && key !== undefined ? { live: { pending: "", beatAt: 0 } } : {}) };
      streams.add(stream);
      if (cameToFront) deps.streamOpened!();
      return {
        stop: () => drop(stream),
        first: [["state", current] satisfies PhoneEvent, ...(key === undefined ? [] : [["screen", screenTail(deps.screen(key) ?? { data: "", cols: 80, rows: 24 })] satisfies PhoneEvent])],
      };
    },
    output(key, chunk) {
      for (const stream of streams) {
        if (stream.key !== key) continue;
        if (stream.live) liveOutput(stream, stream.live, chunk);
        else emit(stream, "output", chunk);
      }
    },
    changed,
    usage(summary) {
      if (JSON.stringify(summary) === JSON.stringify(usage)) return;
      usage = summary;
      changed();
    },
    looking() {
      return [...streams].some((stream) => auth.check(stream.token, now()));
    },
    dropAll() {
      auth.closeAll();
      for (const stream of streams) end(stream);
      reportCount();
    },
    close() {
      clearInterval(sweeper);
      for (const stream of streams) end(stream);
    },
  };
}
