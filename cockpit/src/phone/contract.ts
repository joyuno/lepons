import type { When } from "../agent/schedule.ts";
import type { TokenStats } from "../agent/token-stats.ts";
import type { BotRun, PhoneAnswer, PhoneAnswerResult, PhoneSession, SessionWorkflow, SessionWorkflowResult } from "../shared/ipc.ts";
import type { PcState } from "../shared/status.ts";
import type { PhoneFileEntry } from "./docs.ts";
import type { CommandSuggestion } from "./suggest.ts";

/**
 * The phone API, declared once: every route's path, what it is asked and what
 * it answers, and what the live stream sends. server.ts and relay/bridge.ts
 * serve this; the app's types.ts, validate.ts, demo.ts and connection.tsx read
 * it with type-only imports, and the app's types-match.ts holds what cannot be
 * a type (its validators, its constant lists) to it. Any route may also answer
 * PhoneFailure, with a status other than 200.
 *
 * Changing a shape here, or asking or answering other than declared, fails tsc:
 * `npm run typecheck` here (tsconfig.phone.json) or `npx tsc --noEmit` in mobile/.
 * tsc cannot see an optional field spread in under another name, nor what a
 * reader takes out of its `unknown`; running the real server through the phone's
 * readers catches those. mobile/src/phone/contract.test.ts does both.
 */

export type { CommandSuggestion, PhoneAnswer, PhoneAnswerResult, PhoneFileEntry, TokenStats };

/** What the phone gets for one session: no key, no path -- an opaque id. */
export interface PhoneSessionView {
  id: string;
  pc: string;
  folder: string;
  mood: PhoneSession["mood"];
  /** Its terminal is up and its AI has gone, so nothing would read a message; absent otherwise. */
  agentGone?: boolean;
  /** Done but has never finished a turn: drawn as a dot, not a check. */
  fresh?: PhoneSession["fresh"];
  preview?: string;
  /** The menu it waits on, read on the PC; only while waiting. A PC older than this sends none, and the phone reads its own screen. */
  ask?: PhoneSession["ask"];
  /** An agent session, the only kind the phone may type into. */
  agent: boolean;
  pane?: PhoneSession["pane"];
  steps?: PhoneSession["steps"];
  summary?: PhoneSession["summary"];
  subagents?: PhoneSession["subagents"];
  /** Which AI it runs, as the PC names it ("Claude Code", "Codex"); absent for a plain terminal. */
  agentName?: string;
  /** The mood says working, but only background work or a workflow runs: the main AI takes input now. */
  mainFree?: boolean;
  /** A worktree's session: the original folder's name, and the task's. */
  worktreeOf?: string;
  worktree?: string;
  /** A bot's session: the bot's name. */
  bot?: string;
  /** 자리 비움 기본 답: when the PC answers the question on screen by itself (epoch ms), and with which option. POST /api/auto-keep holds it. */
  auto?: { at: number; n: number; option: string };
  /** Its model, account and AI can be changed from the phone (GET and POST /api/switch); absent from a PC older than that. */
  switchable?: true;
  /** The phone's lines the PC kept (POST /api/input `id`) and then dropped, newest last: the phone gives their words back. */
  dropped?: string[];
}

export interface PhonePc {
  /** Opaque: a hash of the node id, never the id or host itself. */
  id: string;
  label: string;
  state: PcState;
}

/** One plan window as the phone shows it: percent used, reset in epoch seconds. */
export interface PhoneUsageWindow { percent: number; resetsAt?: number }
/** The PC's usage readout per agent, compact: what the desktop already read, nothing fetched for the phone. */
export type PhoneUsage = Array<{ name: string; fiveHour?: PhoneUsageWindow; week?: PhoneUsageWindow }>;

/** A registered folder with no AI session open: the phone can ask its PC to open one (POST /api/open). `id` is the session's it would be. */
export interface PhoneFolder {
  id: string;
  pc: string;
  folder: string;
  /** A worktree's: its original folder's name. */
  worktreeOf?: string;
}

export interface PhoneState {
  sessions: PhoneSessionView[];
  pcs: PhonePc[];
  /** Folders with no AI session open. Absent from a PC older than the route. */
  folders?: PhoneFolder[];
  /** Absent when the PC has no usage reading. */
  usage?: PhoneUsage;
  /** The AI request waiting for a yes on the PC right now, which the phone may answer too. Absent: none, or a PC older than this. */
  approval?: PhoneApproval;
}

/** A job as a request or a new bot carries it: `when` as the PC keeps it (a cron) or as typed; `at` that time read, when the PC reads it. */
export interface PhoneJob { id?: string; when: string; at?: When; instructions: string }

/**
 * An AI's request waiting for a yes on the PC (main/approval.ts), one at a time: a schedule (schedule_task), or a
 * new bot or a change to one (create_bot / update_bot). The PC's dialog shows it too; the first answer counts.
 */
export interface PhoneApproval {
  id: string;
  kind: "schedule" | "bot";
  /** A change to a bot that exists: its name stays. */
  editing: boolean;
  /** Who asked, as the PC's dialog says it. */
  source: string;
  pc: string;
  /** The folder's name, not its path. */
  folder: string;
  name: string;
  /** The AI that is to run it (an AgentKind), and the ones it may be changed to. */
  executor: string;
  executors: PhoneExecutor[];
  /** A bot's role; "" for a schedule. */
  role: string;
  jobs: PhoneJob[];
  /** A schedule that may be made a bot instead; a new bot whose jobs may be made schedules instead. */
  canBot: boolean;
  canSchedule: boolean;
  /** The PC's own extra lines for it, in its language. */
  notes: string[];
  /** When the PC stops waiting for any answer, epoch ms. */
  until: number;
  /** A bot's 부르는 이름 (no "@"), when the request names one. */
  handle?: string;
}
export interface PhoneExecutor { kind: string; label: string }

/**
 * The phone's answer to a PhoneApproval. "allowed" names what to make: a bot, the schedule as asked (`jobs[0]`),
 * or each job as a schedule. Every value is checked again on the PC, as the dialog's are.
 */
export type PhoneApprovalAnswer =
  | { id: string; answer: "refused" }
  | { id: string; answer: "allowed"; as: "bot" | "schedule" | "schedules"; name: string; executor: string; role: string; jobs: PhoneJob[] };

/**
 * A bot made on the phone: `f` a folder's id from GET /api/bots `places`; each job's `when` as parseWhen takes it ("daily 09:00",
 * "weekdays 09:00", "weekly mon 09:00", "hourly"); `jobs` may be empty. `handle`: its 부르는 이름, no "@"; `template`: a
 * PhoneTemplate's id, whose intro and browser the bot gets (never its schedule). Both absent from a phone before the bot overhaul.
 */
export interface PhoneNewBot { f: string; name: string; role: string; executor: string; jobs: Array<{ when: string; instructions: string }>; handle?: string; template?: string }

/** When a bot's job comes due, as the PC keeps it (agent/schedule.ts): the phone words it in its own language. */
export type { When };

/** How a bot's run ended. `reason` is the scheduler's code for a skip (busy, unreachable, paused, ...), never the AI's answer. */
export type PhoneBotRunStatus = BotRun["state"];
export interface PhoneBotRun { at: string; status: PhoneBotRunStatus; reason?: string; jobText?: string }

/** Paused; a run typed and not ended; a run waiting for its session; a missed due time not yet settled; none of these. */
export type PhoneBotState = "running" | "waiting" | "idle" | "paused" | "missed";

/** A bot made in the PC's 자동화 view, as the phone's 봇 tab shows it. No paths but `profilePath`, relative to its folder. */
export interface PhoneBot {
  id: string;
  name: string;
  /** Its PC: the label, and the opaque id PhonePc has. */
  pc: string;
  pcId: string;
  /** The folder's name, not its path. */
  folder: string;
  /** Its AI as the PC names it ("Claude Code"). */
  executor: string;
  /** A new conversation each run, not carrying on. */
  fresh: boolean;
  paused: boolean;
  state: PhoneBotState;
  /** Its next due time (ISO) within a week, paused or not; null when there is none. */
  next: string | null;
  last: { at: string; status: PhoneBotRunStatus; reason?: string } | null;
  /** Due times passed while the PC or Lepons was off, not yet run or let go: how many, the latest, and its job. */
  missed: { count: number; at: string; jobId: string } | null;
  /** In the bot's order, its priority. `text`: the instructions' first line, cut at 80. `paused`: this one timetable is off. */
  jobs: Array<{ id: string; when: When; text: string; paused?: true }>;
  /** The last ten, newest first. `jobText` is absent for a job since edited away. */
  runs: PhoneBotRun[];
  /** Its role and memory file, relative to its folder: only when the phone may open it (the PC's 숨김 폴더 보기), through `sessionId`. */
  profilePath?: string;
  /** Its session's id while it is in the list. */
  sessionId: string | null;
  /** Each absent from a PC older than the bot overhaul. `handle`: its 부르는 이름, no "@"; `picture`: "pic:NN" or "pic:NN:hHHH"; `role` cut at 200; `chief`: the 총괄 bot. */
  handle?: string;
  picture?: string;
  role?: string;
  chief?: true;
}

/**
 * One thing in 내가 볼 것. `bot`: the bot's id, a 지휘실 card's too (it is answered in that bot's chat); optional only for a
 * PC that sends none. `text`: a decision's question, or a missed or failed run's job by its first line (the bot's name once
 * that job is edited away). `reason`: a failed run's code (timeout, needs_approval, ...), for the phone to word.
 */
export interface PhoneFeedItem { id: string; bot?: string; kind: "decision" | "missed" | "failed"; text: string; reason?: string; at: number }
/** A 봇 만들기 starting point: `line` its one-line intro; `picture` the one a bot made from it would wear. */
export interface PhoneTemplate { id: string; name: string; handle: string; picture?: string; line: string; role: string }
/** One line of the 지휘실, bots by their 부르는 이름. A bot's failed turn has no text, only its `reason` code. */
export type PhoneRoomItem =
  | { kind: "you"; at: number; text: string }
  | { kind: "bot"; at: number; from: string; text: string; reason?: string }
  | { kind: "handoff"; at: number; from: string; to: string; text: string };

/** A sign-in as the phone sees it: signed in, out, cannot tell, or not installed. */
export type AccountState = "in" | "out" | "unknown" | "none";
export type PcAccounts = Array<{ pc: string; agents: Array<{ name: string; state: AccountState }> }>;

/**
 * The answer to /api/workflow asked with &v= (the "v" of the last answer, empty
 * the first time): nothing new, or the list with its new "v". With `after` these
 * are only the events from that time on: the phone drops what it holds from then
 * and adds these. It is sent only when that gives exactly the whole list.
 */
/**
 * How many of a conversation's events the phone is sent at a time, newest first and then per "show older" (&before=):
 * from this PC's own disk, or over SSH, where each comes with MBs of tool output to fetch.
 */
export const PHONE_EVENTS = { local: 80, remote: 50 };

/** A record read as the phone gets it: the model the chat chip shows stays on the PC (the phone app checks these keys exactly). */
type PhoneWorkflow = Omit<SessionWorkflow, "model">;

/** `keep`: how many newest events the phone holds, cutting the oldest off after `after` (a PC before it: 80). */
export type WorkflowChange = { same: true } | (PhoneWorkflow & { v: string; after?: number; keep?: number });

export type WorkflowReply = ({ ok: true } & PhoneWorkflow) | Extract<SessionWorkflowResult, { ok: false }> | WorkflowChange;

/** What of a session's AI is changed: its model, the account it runs on, or the AI itself. */
export type PhoneSwitchKind = "model" | "account" | "ai";
/** Why a change cannot go now: the session takes no typing, a question is on its screen, its AI is at work, or the person at the PC has words there not sent yet (starting it again would lose them). */
export type PhoneSwitchBlock = "offline" | "question" | "working" | "typing";
/** `on`: the one it is on. `detail`: an account's usage. `terminal`: an AI with no chat, only its terminal. `reset`: no account, but back to the PC's own order of them. */
export interface PhoneSwitchChoice { id: string; label: string; detail?: string; on?: true; terminal?: true; reset?: true }
/** What the PC's chat chip offers for a session, each list empty when there is nothing to pick. */
export interface PhoneSwitchMenu {
  /** The AI it runs, as the PC names it ("Claude"). */
  agent: string;
  models: PhoneSwitchChoice[];
  /** The model picked becomes the default for new sessions too (Claude's /model). */
  alsoDefault?: true;
  accounts: PhoneSwitchChoice[];
  ais: PhoneSwitchChoice[];
  /** The ones that cannot be changed now. An account picked while the AI works is moved to once its turn is over. */
  blocked: { [K in PhoneSwitchKind]?: PhoneSwitchBlock };
}

export interface PhoneScreen { data: string; cols: number; rows: number }

export interface PhoneFailure { error: string }

type Ok = { ok: true };

/**
 * `query` names what the path carries: "s" is the session's opaque id, "s&p"
 * adds a path relative to its folder. `body` is a POST's. Raw bytes answer in
 * the message's `bin` field, under its content type, instead of a JSON body.
 */
export interface PhoneRoutes {
  "POST /api/login": { body: { password: string; code: string }; reply: Ok };
  "POST /api/logout": { body: Record<string, never>; reply: Ok };
  "GET /api/state": { reply: PhoneState };
  "GET /api/token-stats": { reply: TokenStats };
  "GET /api/accounts": { reply: { pcs: PcAccounts } };
  /** A PC older than the id sends none, so the phone may have none to name. */
  "POST /api/pc-reconnect": { body: { id: string | undefined }; reply: Ok };
  "GET /api/directory": { query: "s&p"; reply: { entries: PhoneFileEntry[] } };
  "GET /api/commands": { query: "s"; reply: { commands: CommandSuggestion[] } };
  "GET /api/files": { query: "s"; reply: { files: string[] } };
  /** &before= asks for the events before that time instead, with `more` (a PC older than that answers as without it). */
  "GET /api/workflow": { query: "s" | "s&v" | "s&v&after" | "s&before"; reply: WorkflowReply };
  "GET /api/docs": { query: "s"; reply: { files: string[] } };
  "GET /api/doc": { query: "s&p"; reply: { text: string } };
  "GET /api/file": { query: "s&p"; reply: Uint8Array };
  /**
   * A file the session's agent named outside its folder, `p` as it printed it
   * ("~/...", "/...", "C:\\..."): only one its record holds, its text masked.
   * 403 "secret" for a place that keeps keys, 413 "big", else 404. A PC before 1.10.4 answers 404 "not found".
   */
  "GET /api/outside": { query: "s&p"; reply: Uint8Array };
  /**
   * token null stops the pushes; prefs.done false stops only the all-done one. prefs.holds: this app answers the questions
   * and permissions the PC holds for Claude's hook (a form `hook-…`), so the PC shows them to it and stops handing them
   * back to the terminal when it sits idle; absent from an older app, which keeps seeing them on the screen as before.
   */
  "POST /api/push-token": { body: { token: string | null; prefs?: { done?: boolean; holds?: boolean } }; reply: Ok };
  /**
   * One of key and text. `n`: the text's own mark, the same when the phone sends again words it heard no answer for:
   * the PC types it once (absent from an older app).
   * `queued`: the person at the PC is busy in that pane; it is kept there and typed once they stop, and `id` names it in
   * its session's `dropped` if the PC drops it instead.
   */
  "POST /api/input": { body: { s: string; key?: string; text?: string; n?: string }; reply: Ok & { queued?: true; id?: string } };
  /**
   * Every answer to the question set `s` shows (`form`: its ask.form id), in one go: the PC types them into its
   * terminal, key by key as the screen takes each, then presses Submit, and says how that went. 409 "stale" when that
   * set is no longer the one on screen. A bot's open ask_you card (`decision-<feed id>`) is answered through 내가 볼 것
   * instead, nothing typed; 409 "stale" when it was answered or went meanwhile, 409 "paused" when its bot is paused, 400
   * "empty" for words that are empty, 500 "failed" when it could not be passed on. A held card (`hook-<id>`, phone/held.ts)
   * is answered on the PC as its chat card is, nothing typed, and its multi-select may take ticks with words
   * (`{ picks, text }`, PhoneAnswer); 409 "answered" when the PC answered it first, "stale" when it went to the terminal
   * meanwhile. A PC older than this answers 404.
   */
  "POST /api/answer": { body: { s: string; form: string; answers: PhoneAnswer[] }; reply: PhoneAnswerResult };
  /** The terminal tab: `s`'s project's plain terminal, asked open on the PC if it is not; its id may reach the list a moment later. */
  "POST /api/terminal": { body: { s: string }; reply: { id: string } };
  /** The question `s` shows waits for the person after all: no answer by itself (PhoneSessionView.auto). */
  "POST /api/auto-keep": { body: { s: string }; reply: Ok };
  /** A folder of `folders` opened on its PC with the AI last used there, carrying on its last conversation; the session's id, which reaches the list a moment later. */
  "POST /api/open": { body: { f: string }; reply: { id: string } };
  /**
   * Ends `s` on its PC and takes it off the list; `here` when its PC could not
   * be reached, so only Lepons let go of it and it may still run there.
   */
  "POST /api/close": { body: { s: string }; reply: { ok: true; here?: true } };
  /** What `s`'s model, account and AI can be changed to. A PC older than this answers 404. */
  "GET /api/switch": { query: "s"; reply: PhoneSwitchMenu };
  /**
   * One of those picked (`id` a choice's). `later`: done once the AI's turn is over, or the person at the PC stops typing there.
   * 409 with a PhoneSwitchBlock, or "gone" for a choice no longer there; 504 "timeout" when the PC's window did not answer.
   */
  "POST /api/switch": { body: { s: string; kind: PhoneSwitchKind; id: string }; reply: Ok & { later?: true } };
  /** A photo or file for `s`'s AI: the bytes in the message's `bin`, `n` its name on the phone; where the PC saved it. */
  "POST /api/upload": { query: "s&n"; reply: { path: string } };
  /** The PC's bots, as its 자동화 view lists them. A PC older than this answers 404 "not found". */
  /** `places`: the folders a bot may be made in; `executors`: the AIs it may run. Both absent from a PC older than the phone's 봇 만들기. */
  /** `feed`: 내가 볼 것, at most 50; `templates`: 봇 만들기's starting points; `room`: the 지휘실's last line (`{}` when it is empty). Each absent from a PC older than the bot overhaul. */
  "GET /api/bots": { reply: { bots: PhoneBot[]; places?: PhoneFolder[]; executors?: PhoneExecutor[]; feed?: PhoneFeedItem[]; templates?: PhoneTemplate[]; room?: { preview?: string; at?: number } } };
  /** A bot made from the phone; the phone asked its own question. 400 with the PC's reason (a name taken, a time it does not read, ...). A PC older than this answers 404. */
  "POST /api/bots/new": { body: PhoneNewBot; reply: Ok };
  /** The answer to the request GET /api/state's `approval` shows. 409 "gone" when that one is no longer waiting. A PC older than this answers 404. */
  "POST /api/approval": { body: PhoneApprovalAnswer; reply: Ok };
  /** The phone is looking at the request: the PC waits for it as it does while its own dialog is being edited. */
  "POST /api/approval/seen": { body: { id: string }; reply: Ok };
  /** 지금 실행: `jobId`, else its first job; it still waits for a quiet session. 409 "busy" while a run is under way, "paused" while paused. */
  "POST /api/bots/run": { body: { id: string; jobId?: string }; reply: Ok };
  "POST /api/bots/pause": { body: { id: string; paused: boolean }; reply: Ok };
  /** The missed notice settled: its job run once (`run`), or let go. */
  "POST /api/bots/missed": { body: { id: string; run: boolean }; reply: Ok };
  /** The bot's session, opened on the PC unless it is running (as 세션으로 가기 opens it); its id, which reaches the list a moment later. */
  "POST /api/bots/open": { body: { id: string }; reply: { sessionId: string } };
  /** The bot's role (cut at 4000) and memory lines (the first 200, each cut at 500), read from its profile on its PC. 404 "bot", 500 "memory" when it could not be read. */
  "POST /api/bots/memory": { body: { id: string }; reply: { role: string; memory: string[] } };
  /** The 지휘실's last 50 lines, each text cut at 2000. 404 "room" before the PC has one up. */
  "GET /api/bots/room": { reply: { items: PhoneRoomItem[] } };
  /** A line typed into the 지휘실, routed as the PC's own (@이름 only, else the leader). 400 "no_target": no bot to reach (an @ needed); 409 "chief_paused" or "paused" (every @-called bot is paused); 413 "long" past 4000; 404 "room" before the PC has one up; 400 "text" when empty; 500 "send" when it could not be sent. */
  "POST /api/bots/room": { body: { text: string }; reply: Ok };
  /** The folder's 만들기 도우미, made if it is not there yet, its session opened; that session's id, which reaches the list a moment later. 409 "helper_file": an old bot's profile file is in its place, asked about on the PC only; 500 "helper" when it could not be made. */
  "POST /api/bots/helper": { body: { f: string }; reply: { sessionId: string } };
  /**
   * Opens the live stream (PhoneEvents); `s` also starts it with that session's
   * screen. `live=1` with it asks for that session's output in batches, and for "flow".
   */
  "GET /api/events": { query: "" | "s" | "s&live"; reply: Ok };
}

/** What the stream of GET /api/events sends, by event name; "end" carries nothing. */
export interface PhoneEvents {
  state: PhoneState;
  screen: PhoneScreen;
  output: string;
  /** Only with live=1: the session's record may have moved, so ask /api/workflow. */
  flow: undefined;
}
export type PhoneEvent = { [E in keyof PhoneEvents]: [E, PhoneEvents[E]] }[keyof PhoneEvents];

export type PhoneRoute = keyof PhoneRoutes;
export type ReplyOf<R extends PhoneRoute> = PhoneRoutes[R]["reply"];
/** A request body as it arrives: the declared fields, each still to be checked. */
export type Unproven<R extends PhoneRoute> = PhoneRoutes[R] extends { body: infer B } ? { [K in keyof B]?: unknown } : never;

type QueryOf<R extends PhoneRoute> = PhoneRoutes[R] extends { query: infer Q } ? Q : "";
type Names<Q> = Q extends "s&p" ? "s" | "p" : Q extends "s" ? "s" : Q extends "s&v" ? "s" | "v" : Q extends "s&v&after" ? "s" | "v" | "after" : Q extends "s&live" ? "s" | "live" : Q extends "s&n" ? "s" | "n" : Q extends "s&before" ? "s" | "before" : never;
export type QueryName<R extends PhoneRoute> = Names<QueryOf<R>>;
type Search<Q> = Q extends "s&p" ? `?s=${string}&p=${string}` : Q extends "s" ? `?s=${string}` : Q extends "s&v" ? `?s=${string}&v=${string}` : Q extends "s&v&after" ? `?s=${string}&v=${string}&after=${string}` : Q extends "s&live" ? `?s=${string}&live=1` : Q extends "s&n" ? `?s=${string}&n=${string}` : Q extends "s&before" ? `?s=${string}&before=${string}` : "";
/** Every path and query the phone may ask with this method. */
export type UrlFor<M extends "GET" | "POST"> = { [R in PhoneRoute]: R extends `${M} ${infer P}` ? `${P}${Search<QueryOf<R>>}` : never }[PhoneRoute];

/** The phone's way of asking: only routes declared above, each with its own body. */
export interface PhoneCaller<Reply> {
  (method: "GET", path: UrlFor<"GET">, opts?: { timeoutMs?: number }): Promise<Reply>;
  <P extends Exclude<UrlFor<"POST">, `/api/upload?${string}`>>(method: "POST", path: P, opts: { body: PhoneRoutes[`POST ${P}`]["body"]; timeoutMs?: number }): Promise<Reply>;
  /** The upload's body is its bytes. */
  (method: "POST", path: Extract<UrlFor<"POST">, `/api/upload?${string}`>, opts: { bin: Uint8Array; timeoutMs?: number }): Promise<Reply>;
}
