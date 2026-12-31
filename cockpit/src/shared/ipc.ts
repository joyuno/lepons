import type { LapseDiff, TimelapseResult } from "./timelapse.ts";
import type { EntryAction } from "../browse/entry-ops.ts";
import { t } from "../i18n/i18n.ts";
import type { SessionState } from "../session/state.ts";
import type { SessionStatus, TurnEnd } from "./status.ts";
import type { BrowseResult } from "../browse/types.ts";
import type { AgentKind, Executor, McpServer, Resume } from "../agent/agents.ts";
import type { ClaudeAgent, ClaudeSettingsView, SettingsEdit, SettingsEditResult } from "../agent/claude-config.ts";
import type { Locale } from "../i18n/i18n.ts";
import { botSlug, type Bot } from "../agent/bots.ts";
import type { DescribeItem, OsJob } from "../agent/os-jobs.ts";
import type { CodexAutomation, CodexCloudTask } from "../agent/codex-automations.ts";
import type { ApprovalAsk, ApprovalReply } from "./approval.ts";
import type { PhoneSwitchBlock, PhoneSwitchKind, PhoneSwitchMenu } from "../phone/contract.ts";
import type { RouteFailure } from "./web-url.ts";
import type { DriveBand } from "../main/browser-drive.ts";
import type { CuaFailure } from "../main/cua-install.ts";
import type { DesktopBarState } from "../main/desktop-drive.ts";

/** 데스크톱 조작 (이 PC) in settings: Cua Driver installed or not, or being installed. */
export type DesktopState = { kind: "unsupported" | "off" | "on" } | { kind: "installing"; fraction: number } | { kind: "failed"; error: CuaFailure };
/** What the desktop bar window draws: the hub's state with its words already in the app's language. */
export type DesktopBarView = DesktopBarState & { text: string; stop: string; recentLabel: string; forget?: string };

/** main → renderer: what the browser hub needs from the pane's web tabs (pane-browser.ts drive). */
export type DriveRequest = { op: "tabs"; project: string } | { op: "open"; project: string; url: string; newTab: boolean; tab?: string } | { op: "close"; tab: string }
  | { op: "typing" } | { op: "sharpen"; tab: string; on: boolean };

export type { AgentKind, Executor, Resume };

/** An element picked in a pane's web tab (webPick): its text is the page's, so untrusted. */
export interface PickedElement { selector: string; url: string; html: string; truncated: boolean; styles: Record<string, string>; image?: Uint8Array }

/** A directory on a node that sessions can be opened in. */
export interface RepoConfig {
  id: string;
  label: string;
  path: string;
  /** A git worktree Lepons made: the original folder's id, its branch, and the branch it started from. */
  worktree?: { of: string; branch: string; base: string };
}

interface NodeCommon {
  id: string;
  label: string;
  /** The operator's own name for the PC; the address-derived label when unset. */
  name?: string;
  /** Which coding agent this machine's sessions run. */
  agent: AgentKind;
  /** This account's home on that machine, where its agents keep the folders' session records. */
  home: string;
  repos: RepoConfig[];
  /** False: not connected when Lepons starts, only when clicked. Absent means on. */
  autoConnect?: boolean;
}

/**
 * A machine the cockpit can open a terminal on.
 *
 * There is no key path, port, account, label, or command here. Every one of
 * those is either something OpenSSH already resolves, something the folder
 * name already says, or something that is always the same -- and a field that
 * restates a known fact is a second place for it to be wrong.
 */
/**
 * A path "Open with Lepons" gave, on this PC: a folder already put on its list
 * (`repoId`), or a file. `nodes` is the list after that, this PC on it.
 */
export type OpenWith = { folder: true; repoId: string; nodes: NodeConfig[] } | { folder: false; path: string; nodes: NodeConfig[] };

export type NodeConfig =
  | ({ kind: "local" } & NodeCommon)
  | ({
      kind: "ssh";
      /** What the operator typed: user@host, optionally with :port. */
      destination: string;
      /** More addresses of the same PC, tried in order when `destination` does not answer (home and outside). */
      alternates?: string[];
      /**
       * Detected, not asked. tmux is what lets work outlive the connection,
       * so the cockpit checks for it instead of making the operator promise.
       */
      useTmux: boolean;
      /** Detected too: what its `tmux -V` says ("2.7", "3.2a"), for a start line that tmux takes (tmuxCommand). Absent: not asked yet. */
      tmuxVersion?: string;
      /** Detected too: a Windows PC whose SSH shell is Git Bash; paths there read C:/Users/... */
      windows?: boolean;
      /** Detected too: a Mac, where each session's tmux is a server of its own (tmuxOf). Absent: not asked yet, the shared server. */
      darwin?: boolean;
    } & NodeCommon);

/**
 * Whether a tmux of that version is at least major.minor. Unknown, or not a tmux release number ("master", OpenBSD's
 * "openbsd-6.6", which is the OS's number): taken as new.
 */
export function tmuxAtLeast(version: string | undefined, major: number, minor: number): boolean {
  const found = /^(?:next-)?(\d+)\.(\d+)/.exec(version ?? "");
  if (!found) return true;
  const have = Number(found[1]);
  return have > major || (have === major && Number(found[2]) >= minor);
}

/** The id of the one local machine; there is never more than one. */
export const localNodeId = "local";

/** Nothing set up yet: no PC but this one, and no folder. This PC's entry alone is made at start (main's default 총괄). */
export const nothingSetUp = (nodes: ReadonlyArray<{ kind: string; repos: readonly unknown[] }>): boolean =>
  nodes.every((node) => node.kind === "local" && node.repos.length === 0);

/** What connecting to a new machine found out about it. */
export interface ConnectReport {
  ok: boolean;
  /** Present when the machine could not be reached or refused us. */
  error?: string;
  tmux?: boolean;
  /** Version strings for the agents that machine already has. */
  agentVersions?: Partial<Record<AgentKind, string>>;
  /** The key was refused: a password could put it on the machine. */
  needsPassword?: boolean;
  /** Connected, but its login shell never finished the probe: tmux and agents are unknown, not missing. */
  shellUnread?: boolean;
  /** Nothing answered: show how to switch SSH on there, for `os` when known, else for each OS folded. */
  setup?: { os?: "win32" | "linux" };
  /** The key was refused until Lepons fixed this, in words. */
  repaired?: string;
}

/**
 * Whether this node currently has a tunnel to the cockpit's MCP endpoint.
 *
 * `command` is the single line an operator pastes on the node; it carries the
 * port and the token, so it is the only setup that node needs.
 */
/**
 * The whole sharing picture in one shape, for the map.
 *
 * An edge is a grant: this node may read that repository. Drawing one creates
 * the grant and erasing one removes it, so the picture is the configuration
 * rather than a report about it.
 */
/** What a shareable root actually is, so the map can group like with like. */
export type RepoKind = "folder" | "agentData";

export interface MapState {
  nodes: Array<{
    id: string; label: string; kind: "local" | "ssh"; sharing: boolean; active: boolean; reconnecting: boolean;
    /** The agents on this PC that get the lepons MCP when something is shared to it. */
    mcpAgents: AgentKind[];
  }>;
  repos: Array<{ wireId: string; ownerNodeId: string; label: string; kind: RepoKind; root: string }>;
  edges: Array<{ repoWireId: string; consumerNodeId: string }>;
  /** Shares not made yet that a folder's dependencies suggest; drawn dashed, made with a click. */
  suggestions?: Array<{ repoWireId: string; consumerNodeId: string; name: string }>;
}

/** What the setup guide shows, gathered from this machine rather than assumed. */
export interface SetupInfo {
  publicKeys: Array<{ name: string; value: string }>;
  agentRunning: boolean;
  /** Version per agent; absent for one that is not installed here. */
  agentVersions: Partial<Record<AgentKind, string>>;
  /** Each agent's official installer for this operating system. */
  installCommands: Record<AgentKind, string>;
}

export interface ShareStatus {
  enabled: boolean;
  remotePort?: number;
  command?: string;
  error?: string;
  /**
   * Present while a share that was up is down and being put back, on a
   * machine with a session connected: how many tries have failed, and the
   * last reason. A machine that is simply off is retried without it.
   */
  outage?: { attempts: number; reason?: string };
}

/** What a folder row's settings menu can ask the page to do; installGit comes from main's "no git" dialog instead. */
export type RepoAction = "rename" | "remove" | "terminal" | "pin" | "worktree" | "compare" | "changes" | "lapse" | "installGit";

/** What a worktree changed from where it started: files with lines added and taken out; `fresh` for a new file not yet added. */
export interface WorktreeDiff { files: Array<{ path: string; add: number; del: number; fresh?: true }> }

export type ChangeKind = "modified" | "added" | "deleted" | "renamed" | "untracked" | "conflict";
/** One changed path, from the repository root. `staged`: X of XY is not "." (staged outside Lepons). */
export interface ChangedFile { path: string; from?: string; kind: ChangeKind; staged: boolean; secret: boolean }
/** oid null: no commit yet. head null: detached. ahead/behind only with an upstream. `more`: entries past the cap. */
export interface GitStatus { oid: string | null; head: string | null; upstream?: string; ahead?: number; behind?: number; files: ChangedFile[]; more: number }
export type GitFailure = "no_git" | "old_git" | "not_repo" | "unreachable" | "auth" | "rejected" | "not_ff" | "would_overwrite"
  | "no_origin" | "hook" | "no_email" | "locked" | "detached" | "nothing" | "cancelled" | "failed"
  | "dirty" | "in_worktree" | "orphan" | "bad_name" | "exists" | "not_merged" | "current" | "ignored" | "no_upstream";
export type GitDone = { ok: true } | { ok: false; reason: GitFailure; detail?: string };
export type GitChanges =
  | { ok: false; reason: "no_git" | "not_repo" | "unreachable" }
  | { ok: true; root: string; sub: boolean; status: GitStatus; diff: string; cut: boolean; baseAhead?: number };
export type GitDraft = { ok: true; text: string } | { ok: false; detail: string };
/** The name and email git puts on a commit in a folder; "" where unset. */
export type GitAuthor = { name: string; email: string };
/** What the author dialog may save: a name, an email with an @, neither on more than one line. */
export function authorOk(name: string, email: string): boolean {
  return name.trim() !== "" && email.includes("@") && !/[\r\n\0]/.test(name + email);
}
/** A local branch. time: last commit, Unix seconds. worktree: path of the other work tree it is checked out in. merged: into HEAD. */
export interface GitBranch { name: string; current: boolean; upstream?: string; ahead?: number; behind?: number; gone?: true; time: number; worktree?: string; merged: boolean }
/** orphan: HEAD is detached on a commit that no local branch contains. `more`: branches past the cap. */
export type GitBranches =
  | { ok: false; reason: "no_git" | "not_repo" | "unreachable" }
  | { ok: true; branches: GitBranch[]; more: number; detached: boolean; orphan: boolean };
/** One `git worktree list` entry. branch null: detached. current: this folder's own work tree. */
export interface GitWorktree { path: string; branch: string | null; current: boolean; prunable: boolean }
/** repoId: registered in Lepons as a worktree of this folder; pending: pendingWork, absent when git could not say. */
export type GitWorktreeRow = GitWorktree & { repoId?: string; pending?: { commits: number; files: number } };

/** One read of a shared folder by an AI session; `start` and `end` share an `id`. */
export interface RepoRead {
  id: string;
  phase: "start" | "end";
  /** The reading session's key. */
  reader: string;
  kind: "file" | "search";
  target: string;
  ok?: boolean;
  /** The folder's project key; absent for agent data. */
  source?: string;
  sourceNode: string;
  sourceLabel: string;
}

/** A Claude hook waiting on the person (agent/claude-hooks.ts). */
export type HookCard = { id: string; session: string } & (
  | { kind: "permission"; tool: string; target: string; /** The tool call's own description. */ why?: string; /** What 항상 허용 adds; absent: no suggestions. */ always?: string }
  | { kind: "ask"; questions: PhoneAskForm["questions"] });
export type HookAnswer = { do: "allow" } | { do: "always" } | { do: "deny" } | { do: "answers"; answers: Record<string, string> };

/**
 * How a Claude typed in a terminal came to its folder's Claude Code tab: "outside", another terminal's; "tab", a Lepons
 * terminal tab's; "tabShow", that one was empty and the folder has its Claude, shown instead; "tabBusy", it stays;
 * "outsideMany", another terminal's, one of `count` in its folder: they stay.
 */
export type OutsideHow = "outside" | "tab" | "tabShow" | "tabBusy" | "outsideMany";
/** The terminal tab it came from. `closed`: ended by main, its tab goes too. `over`: what the folder's tab holds is replaced (a bare shell, or the same conversation). */
export interface OutsideTab { key: string; closed: boolean; over: boolean }

/**
 * Identifies one terminal: a node, optionally scoped to a repository. A
 * folder's plain terminal, opened beside its agent, is a session of its own,
 * and so is each bot of the folder.
 */
export function sessionKey(nodeId: string, repoId: string | null, terminal = false, bot?: string): string {
  if (bot !== undefined && repoId !== null) return `${nodeId}::${repoId}::bot:${botSlug(bot)}`;
  return repoId === null ? nodeId : `${nodeId}::${repoId}${terminal ? "::terminal" : ""}`;
}

/** A bot's own session: keyed by its fixed slug, so a rename keeps it. */
export const botKey = (bot: Pick<Bot, "nodeId" | "repoId" | "slug">): string => sessionKey(bot.nodeId, bot.repoId, false, bot.slug);

/** A session's project: its folder's key, the folder's own terminal and bots included. */
export function projectOf(key: string): string {
  const bot = key.indexOf("::bot:");
  if (bot >= 0) return key.slice(0, bot);
  return key.endsWith("::terminal") ? key.slice(0, -"::terminal".length) : key;
}

/** The bot a session key belongs to (its slug), if it is a bot's. */
export function botOfKey(key: string): string | undefined {
  const at = key.indexOf("::bot:");
  return at < 0 ? undefined : key.slice(at + "::bot:".length);
}

/**
 * One entry of a session's internal workflow, parsed from the Claude Code
 * transcript: the human's prompt, the assistant's own narration, or a
 * subagent dispatch (with the instructions it was handed and, once returned,
 * its result) -- the part terminal output never shows.
 */
export type WorkflowItem =
  | {
      kind: "prompt"; at: number; text: string; /** The pictures sent with it, a full read's only: data URLs in main, their names (heldPictures) on the page, "" for one not drawn; the phone is sent none. */ images?: string[];
      /** Its record line's uuid, a full Claude read's only: where the chat's /rewind cuts. */ uuid?: string;
    }
  | { kind: "note"; at: number; text: string; /** The operator stopped the turn here. */ cancelled?: true }
  | {
      kind: "action"; at: number; text: string; /** Every call pooled here, for counting. */ labels?: string[]; /** The operator stopped the turn here. */ cancelled?: true;
      /** Whole paths of the files these calls changed; the PC's own reads only, never the phone's. */ paths?: string[];
      /** What each call did, in a full read only: the conversation view's rows. */ steps?: ToolStep[];
    }
  | {
      kind: "subagent";
      at: number;
      description: string;
      instructions: string;
      agentType?: string;
      result?: string;
      resultAt?: number;
      /** The operator stopped the turn here. */ cancelled?: true;
      /** Launched in the background: it outlives its turn, and comes back as a notification. */ background?: true;
    };

/** One tool call: its kind, the command's first line or a file's name (never a whole path: the phone gets this too), how it ended, and when. */
export interface ToolStep {
  tool: "command" | "read" | "edit" | "other";
  target: string;
  result?: "done" | "failed";
  endAt?: number;
  /** A command still without a result: its whole text (capped, cut with "…"), for the chat's question card that asks about it. */
  command?: string;
  /** What the call gave back (capped, cut with "…"), a full read's only: the PC chat's preview (the phone is sent none). */
  output?: string;
}

export interface SessionWorkflow {
  /** Claude Code's own generated session title, when present. */
  title?: string;
  events: WorkflowItem[];
  /** Read for the phone's "show older": whether the record holds events before these. */
  more?: boolean;
  /** The model the record names last (Claude's answers, Codex's turn settings, OpenCode's answers); absent when it names none. */
  model?: string;
}

export type SessionWorkflowResult =
  /** `record`: the session's own record file read (its SessionStart named it); absent when the folder's newest was. */
  | { ok: true; workflow: SessionWorkflow; record?: string }
  | {
      ok: false; reason: "remote_unsupported" | "no_transcript";
      /**
       * Why none was read, when it is known, for the PC chat to say: another PC's record not found (yet), not connected,
       * the folder not this account's, or a Codex record with no reader on that PC; "starting", the window's own while a
       * session moves to another AI.
       */
      why?: "missing" | "unreachable" | "denied" | "no_reader" | "starting";
    };

/** What handoffText gives: the line to type into the new AI, and the conversation of its own it goes on with. */
export interface Handoff {
  text?: string;
  resume?: string;
}

/** A past conversation the words of which hold what was searched for, and those words with a little around them. */
export interface PastFound { past: PastConversation; snippet: string }

/** Why a file was left as it is by undoFiles or redoFiles. */
export type FileLeftWhy = "person" | "outside" | "unknown" | "failed";
/** Paths are the folder's own, forward slashes; `id` names what was kept from just before, to take this back. */
export type FileUndoResult =
  | { ok: true; id?: string; done: string[]; left: Array<{ path: string; why: FileLeftWhy }> }
  | { ok: false; reason: "no_backup" | "unreachable" | "failed" };

/** A past conversation the session dialog offers to continue (spec C-5); `at` is its last write, in ms. */
export interface PastConversation {
  agent: "claude" | "codex";
  id: string;
  title: string;
  at: number;
}

/**
 * One cross-machine handoff: A's agent had a task-scoped agent run on B.
 * A subagent cannot cross machines -- it shares its parent's process and
 * disk -- so the work is done by a headless agent started on the target,
 * in that repository, and its output comes back here.
 */
export interface DelegationInfo {
  executor?: AgentKind;
  id: string;
  fromNodeId: string;
  toNodeId: string;
  toRepoId: string;
  instructions: string;
  at: number;
  status: "running" | "done" | "failed";
  /** The delegated agent's final output, once it finishes. */
  output?: string;
}

/** A remote machine VS Code or Cursor has opened folders on. */
export interface RemoteFind {
  /** `user@host[:port]`, as "add machine" takes it. */
  destination: string;
  /** Set when Lepons already has this machine. */
  nodeId?: string;
  /** None: a PC only ~/.ssh/config names, added alone. */
  folders: Array<{ path: string; known: boolean }>;
  /** Which tools remembered it: "VS Code", "Cursor", "SSH config". */
  sources: string[];
}

/** A folder on this machine that an AI has sessions in, or Cursor's editor remembers (`agent`). */
export interface LocalFind {
  path: string;
  tools: AgentKind[];
  /** Epoch ms of the newest session. */
  lastUsed: number;
  known: boolean;
}

/** A folder Claude Code or Codex ran in on a connected PC, from its transcripts there. */
export interface RemoteProject {
  path: string;
  tools: Array<"claude" | "codex">;
  /** Epoch ms of the newest session. */
  lastUsed: number;
  /** Already one of the PC's folders in Lepons. */
  known: boolean;
}

export interface ImportScan {
  remote: RemoteFind[];
  local: LocalFind[];
  /** This machine's home folder, which is offered but not preselected. */
  home: string;
}

/** A file's text as the editor holds it: LF lines, plus how to write it back. */
export interface EditedText {
  text: string;
  /** Of the bytes as opened; a save checks the file still matches it. */
  hash: string;
  eol: "\n" | "\r\n";
  bom: boolean;
}

export type EditOpenResult =
  | ({ ok: true } & EditedText)
  | {
      ok: false;
      reason: "missing" | "symlink" | "not_text" | "too_big" | "read_failed" | "outside" | "unreachable";
      detail?: string;
    };

export type EditSaveResult =
  | { ok: true; hash: string }
  | { ok: false; reason: "changed" | "missing" | "symlink" | "write_failed" | "outside" | "unreachable"; detail?: string };

/**
 * One session as the window sees it, handed to main for the phone: its mood
 * is the rail's status word (shared/status.ts), worked out in the page (pet.ts),
 * so main learns it from here rather than working it out twice.
 */
/**
 * One schedule made from this app (agent/schedule.ts), as read back from its PC:
 * "unreachable" when that PC could not be read now, "missing" when it no longer has it.
 */
export interface ScheduleRow {
  id: string;
  nodeId: string;
  machine: string;
  state: "ok" | "unreachable" | "missing";
  name?: string;
  folder?: string;
  cron?: string;
  /** The timetable in words. */
  when?: string;
  executor?: string;
  agent?: string;
  instructions?: string;
  precheck?: string;
  paused?: boolean;
  /** A Windows task that runs only while its account is signed in (agent/schedule.ts WindowsLogon). */
  signedInOnly?: boolean;
  /** The end of the latest run's output. */
  tail?: string;
  /** `reason` "no-session": a Mac with no tmux server to start it in (agent/schedule.ts macLauncher). */
  last?: { startedAt: string; endedAt: string; exitCode: number; skipped: boolean; reason?: string };
}

/** The 예약 작업 tab: the schedules, and each PC's folders a new one can go in. */
export interface ScheduleList {
  schedules: ScheduleRow[];
  places: Array<{ nodeId: string; machine: string; folders: Array<{ id: string; label: string }> }>;
}

/** The tab's form: a new schedule names its PC and folder, an edit its id. `when` is what schedule_task takes. */
export interface ScheduleForm {
  id?: string;
  nodeId?: string;
  repoId?: string;
  name?: string;
  when: string;
  instructions: string;
  precheck?: string;
  executor?: string;
}

export type ScheduleDone = { ok: true } | { ok: false; error: string };

/** One line of the 지휘실 record (userData/bot-room.json); bot fields hold bot ids. */
export type RoomItem = { id: string; at: number } & (
  | { kind: "user"; text: string; mode: "auto" | "at"; to: string[] }
  | { kind: "reply"; bot: string; text?: string; failed?: string }
  | { kind: "handoff"; from: string; to: string; mode: "ask" | "handoff" | "answer"; text: string }
);
export type BotMemoryDone = { ok: true; lines: string[] } | { ok: false; error: string };

/** What a button on an existing job (launchd, cron, systemd, Task Scheduler) can do; edit takes a `when` as schedule_task words it. */
export type OsJobDo = "pause" | "resume" | "run" | "log" | "edit";

/** How one bot run ended: a push says only this and the bot's name. `answer` (the AI's last words) is for this window only. */
export interface BotRun {
  /** Which of its jobs, by id (one since edited away may be gone). */
  jobId: string;
  startedAt: string;
  endedAt?: string;
  state: "done" | "failed" | "skipped" | "missed";
  /** Why it was skipped: busy, unreachable, timeout, open_failed. */
  reason?: string;
  answer?: string;
}

/** A bot in the 자동화 view, with when it next wakes, how its latest run ended, and its recent runs newest first. */
export interface BotRow extends Bot {
  nextRun?: string;
  last?: BotRun;
  runs?: BotRun[];
  /** Due times passed while Lepons was off or the PC asleep, not yet run or let go: how many, and the latest. */
  missed?: { count: number; at: string; jobId: string };
}

/**
 * One thing in 내가 볼 것. A `failed` with reason `needs_approval`: a Codex or OpenCode run waits at an approval prompt
 * (it settles when the run ends). Open = no `done`; `failed` on an open one = its answer could not be delivered.
 */
export type FeedBody =
  | { kind: "missed"; jobId: string; due: string }
  | { kind: "failed"; jobId: string; reason: string }
  /** A bot's ask_you card. `room`: asked from a 지휘실 turn. `proposal`: the helper's bots to make. */
  | { kind: "decision"; question: string; options: Array<{ label: string; detail?: string }>; recommended?: number; why?: string; room?: true; proposal?: BotProposal[] }
  | { kind: "suggestion"; title: string; why: string }
  /** A bot (`botId`) messaged another (`to`, a bot id) with message_bot; never settled. */
  | { kind: "handoff"; to: string; mode: "ask" | "handoff"; text: string };
export type FeedItem = FeedBody & { id: string; botId: string; at: string; done?: { at: string; choice?: string }; failed?: string };
/** One bot the helper proposes to make, as create_bot takes it (`llm`: a 내 LLM's id or name). */
export type BotProposal = { name: string; handle: string; intro: string; role: string; executor: AgentKind; llm?: string };

/** The bot form: a new bot names its PC and folder; an edit its id. Each job's `when` is what schedule_task takes. */
export interface BotForm {
  id?: string;
  nodeId: string;
  repoId: string;
  name: string;
  role: string;
  executor?: string;
  fresh?: boolean;
  /** In run order; a kept job carries its id, so an edit keeps what is queued or due for it; absent paused keeps the kept job's. */
  jobs: Array<{ id?: string; when: string; instructions: string; paused?: boolean }>;
  /** Existing OS jobs (OsJob ids) shown under this bot; absent keeps what it had. */
  linked?: string[];
  /** Absent keeps what the bot had; a new bot has both off. */
  browser?: boolean;
  desktop?: boolean;
  /** Absent keeps what the bot had; llmId null clears it, and one given makes the bot OpenCode. */
  handle?: string;
  picture?: string;
  intro?: string;
  llmId?: string | null;
  /** The Claude or Codex account its session starts on (설정 → AI 계정 id); null clears it (기본: the account order). */
  account?: string | null;
  /** A Claude bot on an Anthropic key (`account`): its model; null clears it. */
  model?: string | null;
  permit?: import("../agent/bots.ts").BotPermit;
  chief?: boolean;
  lookAround?: boolean;
}

/** 내 LLM connections (agent/local-llm.ts), which folder's OpenCode runs on which by session key, and 내 API 키 without the keys. */
export interface LlmSaved {
  llms: import("../agent/local-llm.ts").LocalLlm[];
  folders: Record<string, string>;
  keys: import("../main/llm-keys.ts").LlmKey[];
  /** While an Authenticator code shows the keys themselves: until when (ms). */
  unlockedUntil?: number;
}
/** Whether a connection can work from a PC: "nokey" its key was removed, "notools" its model cannot call tools. */
export type LlmState = "up" | "down" | "nokey" | "notools";
/** A server found at a usual port, with the models it lists. */
export interface LlmFound { baseUrl: string; models: string[] }

/**
 * A waiting session's menu as the PC reads it off its terminal (phone/ask.ts), so the phone and its widget draw
 * buttons from this rather than from their own copy of the screen. `id` is a short hex fingerprint of the question,
 * the options' labels and ticks, the tabs and the tab: the widget answers only while the PC still shows the same one.
 * Labels are at most 120 characters, details 200, the question 300; nine options at most. `tab`: which of `tabs` is
 * on screen, when the terminal shows it.
 */
export interface PhoneAsk {
  id: string;
  /** 300 characters at most: a phone app older than questionFull drops an ask with a longer one. */
  question?: string;
  /** The question whole (2000 at most), only when longer than `question`. */
  questionFull?: string;
  options: Array<{ n: number; label: string; detail?: string; freeText?: true; checked?: boolean; key?: "enter" | "esc"; keys?: string[] }>;
  tabs?: Array<{ label: string; done: boolean }>;
  tab?: number;
  /** Claude's whole AskUserQuestion set on screen, read from its record (phone/ask.ts askForm): the phone answers it all, and the PC types it (POST /api/answer). */
  form?: PhoneAskForm;
}

/**
 * A pending AskUserQuestion as Claude's record has it, sent only while it is the one on screen. `id` is its
 * tool_use id. Four questions at most, four options each; labels at most 120 characters, descriptions 200, questions 500
 * (an older phone drops a set with a longer one), each whole in questionFull (2000) when longer. A bot's open ask_you
 * card goes as a one-question set (`decision-<feed id>`); `recommended`: its ★ option, 0-based. A question or permission
 * main holds for Claude's hook goes as `hook-<hold id>` (phone/held.ts); `permission`: a held permission, with no 직접 입력.
 */
export interface PhoneAskForm {
  id: string;
  questions: Array<{ header: string; question: string; questionFull?: string; multiSelect: boolean; options: Array<{ label: string; description?: string }>; recommended?: number }>;
  permission?: true;
}

/**
 * One question's answer from the phone: its options' indexes (0-based), or a single-select's typed words; or, for a
 * multi-select of a held card only (`hook-…`, phone/held.ts), its ticks (none or more) and words together, as the PC's
 * chat card sends ticks with 직접 입력. A phone sends that only for a held card, which only a PC that takes it shows.
 */
export type PhoneAnswer = { picks: number[] } | { text: string } | { picks: number[]; text: string };
/**
 * How the PC's typing of a form went (phone/answer.ts). `step`: the question it stopped at, 0-based, the questions'
 * count for the review. "where": the set is not on screen; "stuck": a key did not show; "typed": the words did not;
 * "submit": the set stayed after Submit; "busy", "closed", "timeout": the PC could not type it.
 */
export type PhoneAnswerResult = { ok: true } | { ok: false; step: number; reason: "where" | "stuck" | "typed" | "submit" | "busy" | "closed" | "timeout" };

export interface PhoneSession {
  key: string;
  nodeId: string;
  repoId: string;
  terminal: boolean;
  /** The rail's names: machineLabel and the folder's label. */
  pc: string;
  folder: string;
  /** A session whose AI has gone stays "done" here, so a phone that has not heard of agentGone reads it as before. */
  mood: Exclude<SessionStatus, "shellOnly">;
  /** Its terminal is up and its AI has gone (shared/status.ts). Absent otherwise. */
  agentGone?: boolean;
  /** Done but has never finished a turn: drawn as a dot, not a check. */
  fresh?: true;
  /** What its menu asks, for the waiting push: a yes to run or edit, or another choice. Only while waiting; the phone is not sent it. */
  asks?: "approve" | "choose";
  /** Its screen shows the agent's own usage-limit line (limit.ts), for the push; the phone is not sent it. */
  limited?: true;
  /** 자리 비움 기본 답 armed on its question (phone/auto-answer.ts); the phone shows it. */
  auto?: { at: number; n: number; option: string };
  /** For the "all done" push only (turnMark); the phone is not sent it. */
  turn?: "starting" | "finished";
  /** The last line the terminal shows. */
  preview?: string;
  /** The menu on its screen, read once on the PC (phone/ask.ts); sent while it is there, whatever the mood. */
  ask?: PhoneAsk;
  /** That menu is Claude's AskUserQuestion (phone/answer.ts askUserMenu): main reads the set from the record. The phone is not sent it. */
  askUser?: true;
  /** Where it sits on the PC: its pane (1 = first in screen order), its place among that pane's tabs, and whether it is the tab the pane shows. None when no pane holds it. */
  pane?: { n: number; tab: number; shown: boolean };
  /** Its last workflow steps' kinds, oldest first, five at most (work map's dot chain); none when unread. */
  steps?: Array<"prompt" | "action" | "subagent">;
  /** What it is about, for the phone's map and sheet (summary.ts forPhone); none when unread. */
  summary?: PhoneSummary;
  /** The current turn's subagents, running first, eight at most (see PhoneSummary for what each carries). */
  subagents?: PhoneSubagent[];
  /** The agent's name, from main's capability table; none for a plain terminal. */
  agentName?: string;
  /** Working, but only background work: its main AI's turn is over (workflow/turn.ts turnOver), so it reads what it is sent. Absent otherwise. */
  mainFree?: boolean;
  /** A worktree's session: its original folder's label, and its own task name. */
  worktreeOf?: string;
  worktree?: string;
  /** A bot's session: the renderer sends its slug (botOfKey), main swaps in the bot's name before the phone sees it. */
  bot?: string;
  /** The phone's lines main kept for the window and then saw dropped (phone-host write), newest last. Main adds it. */
  dropped?: string[];
}

/**
 * A session's summary as the phone gets it (summary.ts forPhone), exactly:
 * - goal, result: the last prompt and the turn's last note, at most 200
 *   characters, with e-mail and user@host, URLs, IP addresses, KEY=value and
 *   token: value secrets, "Bearer" and all after it, and long hex/base64
 *   runs replaced by "…", and every path cut to its base name.
 * - now: the newest step's time and kind, and at most 120 characters: an
 *   action is only its tools' names, file tools (Edit/Write/NotebookEdit/
 *   Read) with the file's base name ("Edit cart.ts · Bash"), never a
 *   command, URL or pattern; an agent step is its subagent's label; a note
 *   is scrubbed as goal is. Absent right after a prompt.
 * - progress: counts, the turn's start time, and up to three edited files'
 *   base names of 80.
 * PhoneSubagent: a label scrubbed as goal is (80), whether it runs, when it
 * was sent and came back, and the first sentence of what it came back with,
 * scrubbed (80). Nothing else of the record leaves the PC.
 */
export interface PhoneSummary {
  goal?: string;
  now?: { at: number; kind: "action" | "agent" | "note"; text: string };
  result?: string;
  progress?: { files: number; fileNames: string[]; reads: number; commands: number; subagents: number; running: number; since?: number };
}
export interface PhoneSubagent {
  label: string;
  running: boolean;
  /** When it was sent out. */
  since?: number;
  /** When a finished one came back. */
  doneAt?: number;
  /** A finished one: the first sentence it came back with, scrubbed as goal is (80). */
  result?: string;
}

/** What the phone settings dialog shows. Never the password or its hash. */
export interface PhoneSettingsView {
  /** "폰 접속 허용". */
  allowed: boolean;
  /** "숨김 폴더 보기": what the PC lists and serves (docs.ts hiddenAllowed). */
  showHidden: boolean;
  hasPassword: boolean;
  hasTotp: boolean;
  /** The key's code was typed back correctly at least once, or the key predates that check. */
  totpReady: boolean;
  /** Why it is allowed but not served: no password or key yet. */
  problem?: "setup";
  /** Phones signed in right now. */
  phones: number;
  relay: RelayView;
}

/** The phone app's link through the relay server (relay/client.ts's RelayStatus). */
export interface RelayView {
  status: "off" | "connecting" | "waiting" | "confirm" | "connected" | "replaced" | "error";
  /** The six digits, while a first pairing waits for the operator. */
  code?: string;
  /** The paired phone's name, or the one asking to pair. */
  label?: string;
  paired: boolean;
  server: string;
  /** The QR text while a pairing is open; phoneQr draws it. */
  qr?: string;
  /** When that pairing closes, epoch ms. */
  qrUntil?: number;
}

/** "server" takes the address as its value; "" puts back the default. */
export type RelayAction = "pair" | "approve" | "refuse" | "unpair" | "reconnect" | "server";

export interface SettingsInfo {
  version: string;
  platform: string;
  petOn: boolean;
  petTheme?: string;
  pets: Array<{ id: string; name: string }>;
  logsDir: string;
  /** 자리를 오래 비우면 원격 연결 닫기 (main/away-close.ts). */
  awayClose: "off" | "2h" | "8h";
  /** 터미널에서 연 Claude도 Lepons로 가져오기 (agent/outside-claude.ts); on unless turned off. */
  adoptTerminal: boolean;
  /** 다른 PC에서 연결 is on: Lepons' allow left its record of what was there before (allow-ssh.ts ssh-prev.json). Windows only. */
  allowed?: boolean;
  /** Connected networks Windows calls Public: Lepons' rule does not open there. */
  publicNets?: string[];
  /** Allowed, and Windows' own allow-from-anywhere SSH rule is on too (it was the person's before Lepons). */
  wideRule?: boolean;
  /** Allowed by an older version, whose rule opens on every network: off and on again replaces it. */
  oldRule?: boolean;
  /** Allowed: this PC's SSH host key fingerprint, for another PC's first-connection question. */
  fingerprint?: string;
}

export interface AgentAccount {
  kind: AgentKind;
  /** Absent: not installed here. */
  version?: string;
  /** Absent: the CLI cannot say, or did not answer in time. */
  signedIn?: boolean;
  /** A remote PC whose shell did not answer: installed or not is not known. */
  unknown?: true;
}

/** Where a sign-in run out of sight got to first: the address it opened (and Codex's code), done already, or back to the terminal. */
export type AgentLoginStart = { url: string; code?: string } | { done: true } | { fallback: true };

export type SettingsAction = "disconnect" | "disconnectPc" | "checkUpdate" | "allowOn" | "allowOff" | "copyKey" | "petChoose" | "petImport" | "petDelete" | "petOpenFolder" | "openLogs" | "phoneMenu" | "awayClose" | "adoptTerminal";

/** One PC's load, as far as it could be read; a field it could not read is left out. Sizes in bytes. */
export interface PcResources {
  memory?: { used: number; total: number };
  /** 0-100; absent on the first read, which only takes the sample the next one counts from. */
  cpu?: number;
  /** The least free among the filesystems its folders are on. */
  diskFree?: number;
  /** Only when nvidia-smi answers there. */
  gpu?: { used: number; total: number };
}

/** This app's own processes added up: bytes and percent of one core. */
export interface AppMetrics { memory: number; cpu: number }

/** Keep the computer from sleeping: never, only while an AI session works, or always. */
export type KeepAwake = "off" | "working" | "on";

export interface CockpitApi {
  /** True where the window has no OS frame, so the page supplies its parts. */
  readonly frameless: boolean;
  /** macOS: the window keeps its traffic lights in the rail head's corner. */
  readonly trafficLights: boolean;
  /** The language to start in before the user has picked one: the installer's, else the OS's. */
  readonly firstLocale: string;
  onFullScreen(handler: (on: boolean) => void): void;
  setTheme(theme: "dark" | "light" | "system"): void;
  /** Translates text into the UI language with this PC's Claude, on request only. */
  translate(text: string, locale: string): Promise<{ ok: true; text: string } | { ok: false; error: string }>;
  /** What the settings window shows that only main knows. */
  settingsInfo(): Promise<SettingsInfo>;
  /** Each agent on a PC: installed, and on this PC signed in where its CLI says. Slow (each CLI, or one SSH probe), so asked only by the AI accounts tab. */
  agentAccounts(nodeId: string): Promise<AgentAccount[]>;
  /** Signs an agent in on a remote PC out of sight: main runs its sign-in and opens the address it prints here. One at a time. */
  agentLogin(nodeId: string, kind: AgentKind): Promise<AgentLoginStart>;
  /** That sign-in ended: true when it worked; "again" when a pasted code went unanswered and it is likely asking for another. */
  agentLoginDone(): Promise<boolean | "again">;
  /** A code the operator pasted, typed into that sign-in with Enter; null ends it. */
  agentLoginInput(text: string | null): void;
  /** A settings-window button only main can carry out; `value` is a pet id for petChoose. */
  settingsAction(action: SettingsAction, value?: string): void;
  /** Opens or closes produck's own window, which can sit anywhere on the desktop. */
  petShow(on: boolean): void;
  /** What produck shows, and its hover text; forwarded to its window. */
  petMood(mood: string, label: string): void;
  /** produck was clicked: the cockpit comes forward and opens its session. */
  onPetClicked(handler: () => void): void;
  /** produck's window: a mood to show; a drag, a click and a reset to its corner. */
  onPetMood(handler: (mood: string, label: string) => void): void;
  petMove(dx: number, dy: number): void;
  petClick(): void;
  petReset(): void;
  /** A desktop notification was clicked: the cockpit comes forward. */
  toFront(): void;
  /** In the pet's own window: which character to draw; null for produck. */
  onPetTheme(handler: (theme: { kind: string; urls?: Record<string, string>; sheet?: string; rows?: number } | null) => void): void;
  /** Something main did the page should follow: `pet` `on` after a pet was imported. */
  onPowerAction(handler: (action: string, value?: string) => void): void;
  /** Maximizes the window, or restores it if it already is. */
  toggleMaximize(): void;
  /** The Windows title strip's buttons; `maximize` toggles like toggleMaximize. */
  windowControl(action: "minimize" | "maximize" | "close"): void;
  /** Shares the map suggests, from what each folder's manifests depend on. */
  shareSuggestions(): Promise<Array<{ repoWireId: string; consumerNodeId: string; name: string }>>;
  /**
   * Opens a link from a session's terminal in the browser. A localhost link
   * from a remote machine's session opens through a forward to that
   * machine's port. Resolves to an error message, or undefined when opened.
   */
  openLink(nodeId: string, url: string): Promise<string | undefined>;
  /** Closes the forward openLink opened to a remote machine's port. */
  closeForward(nodeId: string, port: number): void;
  /** The pane layout, written down as it changes so a crash can offer it back. */
  saveLayout(layout: string): void;
  /** The layout the last run left, and whether that run closed properly. */
  lastLayout(): Promise<{ layout?: string; clean: boolean; resume?: boolean }>;
  /** Of these folders of this PC (their keys), the conversation a Claude in a terminal there was on when Lepons closed. */
  cutOffTalks(keys: string[]): Promise<Record<string, string>>;
  /** Moves the window to where a drag has taken it: dx, dy from where it started. */
  moveWindow(dx: number, dy: number, start: boolean): void;
  listNodes(): Promise<NodeConfig[]>;
  /** Only for a remote machine with no folders left: one with folders goes with its last. */
  removeNode(id: string): Promise<NodeConfig[]>;
  /** Takes folders off the list, after asking once; the machine too if they were all it had. */
  removeRepos(nodeId: string, repoIds: string[]): Promise<NodeConfig[]>;
  /** "Open with Lepons" from Explorer or Finder: what came before the page asked; later ones arrive through onOpenWith. */
  takeOpenWith(): Promise<OpenWith[]>;
  /** Native folder picker; adds the chosen folder on this machine. */
  addLocalFolder(): Promise<{ nodes: NodeConfig[]; repoId?: string }>;
  /** Connects to user@host, reports what it found, and remembers it. */
  addRemote(destination: string, agent: AgentKind, password?: string, alternates?: string[]): Promise<ConnectReport>;
  /** Adds a folder on an already-known machine. */
  addRemoteFolder(nodeId: string, path: string): Promise<{ nodes: NodeConfig[]; repoId: string }>;
  /** Mirrors the operator language into main, which words its own dialogs and notifications. */
  setLocale(locale: Locale): void;
  /**
   * Renames a repository's label -- what a remote agent's `list_repos` shows
   * for it. Never touches `repo.id` or `repo.path`; those are keys elsewhere
   * (session keys, grants, the probe cache), so changing them would orphan
   * whatever is keyed on the old one. An invalid label is rejected and the
   * existing one is left alone.
   */
  renameRepo(nodeId: string, repoId: string, label: string): Promise<NodeConfig[]>;
  /** Gives a PC the operator's own name. Never touches `node.id` or `destination`. */
  renameNode(nodeId: string, name: string): Promise<NodeConfig[]>;
  /** Turns a PC's connect-at-start on or off. */
  setAutoConnect(nodeId: string, on: boolean): Promise<NodeConfig[]>;
  /** Points a remote PC at a new user@host, kept only if it answers there; why not, if not. */
  retargetNode(nodeId: string, destination: string, alternates: string[]): Promise<{ nodes: NodeConfig[]; error?: string }>;
  /** Machines in this order, as dragged on the rail. */
  reorderNodes(ids: string[]): Promise<NodeConfig[]>;
  /** A machine's folders in this order, as dragged on the rail. */
  reorderRepos(nodeId: string, repoIds: string[]): Promise<NodeConfig[]>;
  /**
   * Hides or reveals a repository in the rail and workflow graph. Never
   * touches `repo.id` or `repo.path` -- same reason as `renameRepo`. Sharing
   * is untouched: the sharing map and `list_repos` keep showing it either way.
   */
  /** Lists a directory on the node. Same shape for local and remote. */
  browse(node: NodeConfig, path: string): Promise<BrowseResult>;
  /** Every file under a folder, relative to it (the phone's "@" listing): what the file tree's search looks through. */
  allFiles(node: NodeConfig, root: string): Promise<string[]>;
  /** What the setup guide needs, checked live rather than described. */
  setupInfo(): Promise<SetupInfo>;
  /** Everything the map draws: nodes, their repositories, and the grants. */
  mapState(): Promise<MapState>;
  setGrant(nodeId: string, repoWireId: string, allowed: boolean): Promise<ShareStatus>;
  shareStatus(nodeId: string): Promise<ShareStatus>;
  /** Puts a lost share back now, instead of at the next scheduled try. */
  retryShare(nodeId: string): void;
  /** Asks a remote PC again whether it has tmux (after installing it), and saves the answer. */
  recheckTmux(nodeId: string): Promise<boolean>;
  /** Installs tmux on a remote PC in a terminal nobody sees; sudo's password is asked in the app. */
  installTmux(nodeId: string): Promise<TmuxInstallResult>;
  /** Runs an agent's official installer on a Linux or Mac PC over SSH with no terminal, so sudo is never answered; its lines go to onInstallProgress. */
  installAgent(nodeId: string, agent: AgentKind): Promise<AgentInstallResult>;
  /** The last line an installAgent run printed, as it prints. */
  onInstallProgress(handler: (nodeId: string, agent: AgentKind, line: string) => void): void;
  /**
   * `resume` continues the folder's last conversation, or the one whose id it is, as a new session.
   * `terminal` opens the folder's plain terminal, beside its agent session.
   */
  openSession(nodeId: string, repoId: string | null, cols: number, rows: number, executor?: Executor, resume?: boolean | string, bypass?: boolean, terminal?: boolean, firstPrompt?: string, bot?: string): Promise<SessionState>;
  /**
   * Like `openSession`, but for a tmux-backed node kills the remote session
   * first instead of reattaching to it -- the operator's deliberate way to
   * drop a conversation that has grown too long, rather than waiting on the
   * automatic idle reset.
   */
  restartSession(nodeId: string, repoId: string | null, cols: number, rows: number, executor?: Executor, resume?: Resume, bypass?: boolean, terminal?: boolean, firstPrompt?: string, bot?: string, model?: string): Promise<SessionState>;
  writeSession(key: string, data: string): void;
  /** Right after the chat composer's line and its Enter: what was typed last leaves no draft on the prompt line (bot-scheduler). */
  lineSent(key: string): void;
  /** A line that runs `claude` was just entered in this local terminal tab: main looks for its session shortly after (nothing polls). */
  claudeLine(key: string): void;
  resizeSession(key: string, cols: number, rows: number): void;
  /**
   * A remote tmux session's scrolling, which lives in tmux rather than in the terminal: where its view is, after
   * moving it to `to` lines above the bottom when given, or to the next match of `find`'s text up or down (copy mode).
   * Undefined for a session that is not in tmux, or unreachable.
   */
  tmuxScroll(key: string, to?: number, find?: { text: string; up: boolean }): Promise<{ history: number; position: number; height: number; inMode: boolean } | undefined>;
  /**
   * Ends the session rather than just letting go of it.
   *
   * Dropping this end of a tmux-backed session leaves the agent running on
   * the node, which is the right answer for a pane being torn down. It is
   * the wrong answer for an operator who asked to stop
   * working: they would be told it is off while it keeps going, and keeps
   * spending. This kills the remote session too.
   */
  stopSession(nodeId: string, repoId: string | null): Promise<void>;
  /**
   * The session's internal workflow, parsed from its transcript on disk; `bot` (botOfKey) for a bot's session.
   * `full`: whole texts and each call's steps, as the phone reads; `before`: the events before that time, as the phone's "show older".
   * Only Claude's record is read further back; Codex's and OpenCode's give what their read holds before it, with `more: false`.
   */
  sessionWorkflow(nodeId: string, repoId: string, bot?: string, full?: boolean, before?: number): Promise<SessionWorkflowResult>;
  /**
   * A summary of the folder's conversation for another AI to carry on (handoffPrompt); none with nothing asked. With
   * `to`, the folder's chat moves to that AI: the one it leaves is remembered, and going back to an AI remembered so
   * gives that AI's conversation to go on with (`resume`) and only what was done since it was left. With `asked`, the
   * summary is of that AI's newest conversation in the folder instead, for the AI running now to take up; nothing moves.
   * `from`: the AI whose conversation is handed over, as the window knows it; else main's, never the PC's default.
   */
  handoffText(nodeId: string, repoId: string, to?: AgentKind, asked?: AgentKind, from?: AgentKind): Promise<Handoff>;
  /** Codex's own model list on that PC (codexModelList); undefined when it cannot be read there. */
  codexModels(nodeId: string): Promise<Array<{ slug: string; name: string }> | undefined>;
  /** How a quiet session's turn ended, from its record's tail; never rejects. `workedMs`: how long it had been busy. */
  /** `bot`: a bot's own session, read by its own AI. */
  sessionTurn(nodeId: string, repoId: string, workedMs: number, bot?: string): Promise<TurnEnd>;
  /** Whether that folder's own AI was cut off in the middle of a turn (turn.ts turnCut); undefined when its record does not say. */
  turnCut(nodeId: string, repoId: string): Promise<boolean | undefined>;
  /** Starts the AI again in a terminal it has left, if it is sure to have left: a live AI would take the line as a message. */
  restartAgent(nodeId: string, repoId: string): Promise<void>;
  /** This folder's past Claude and Codex conversations, newest first (spec C-5); null when the PC could not be read. */
  pastConversations(nodeId: string, repoId: string): Promise<PastConversation[] | null>;
  /**
   * This folder's past conversations whose own words (the person's or the AI's, not tool output) hold `query`, newest
   * first; null when the PC could not be read. Reads whole records: only when asked for. `run`: the window's own id for
   * the search; a new one, or searchPastStop, ends an older one.
   */
  searchPast(nodeId: string, repoId: string, query: string, run: number): Promise<PastFound[] | null>;
  searchPastStop(): void;
  /** Cross-machine handoffs the cockpit has brokered, newest last. */
  listDelegations(): Promise<DelegationInfo[]>;
  /** Asks where to save, then copies the file there. A reason on failure. */
  downloadFile(nodeId: string, path: string): Promise<string | undefined>;
  /**
   * The right-click menu for a file or folder in the tree, or a registered
   * folder's own row. `canPaste` when something cut or copied on the same
   * machine is waiting. Choices the page has to carry out come back through
   * onFileAction. `pinned` says which pin choice a folder's own row offers.
   * `count`: that many are picked, this one among them, and the menu is theirs.
   */
  fileMenu(nodeId: string, path: string, isDirectory: boolean, canPaste: boolean, pinned?: boolean, count?: number): Promise<void>;
  onRepoAction(handler: (action: RepoAction, nodeId: string, repoId: string) => void): void;
  /**
   * A new worktree of a folder for one more AI, after main asked whatever it had to.
   * `carry`: the agent whose current conversation the new one continues; `resume` is
   * that conversation's id when it can. Undefined when nothing was made.
   */
  addWorktree(nodeId: string, repoId: string, task: string, carry?: AgentKind): Promise<{ nodes: NodeConfig[]; repoId: string; resume?: string } | undefined>;
  /** 원본에 반영, then the worktree goes; main says what stopped it. */
  mergeWorktree(nodeId: string, repoId: string): Promise<NodeConfig[]>;
  /** Takes a worktree away, asking first if work would be lost. */
  removeWorktree(nodeId: string, repoId: string): Promise<NodeConfig[]>;
  /** 내 LLM (main/llm-host.ts). */
  llmList(): Promise<LlmSaved>;
  /** Saves one (new without an id); "invalid" when its address, model, key or name will not do. */
  llmSave(llm: Partial<import("../agent/local-llm.ts").LocalLlm>): Promise<LlmSaved | "invalid">;
  llmRemove(id: string): Promise<LlmSaved>;
  /** Which connection this folder's OpenCode runs on; null for OpenCode's own choice. */
  setFolderLlm(nodeId: string, repoId: string, id: string | null): Promise<void>;
  /** The models a server lists, asked from that PC (or through a tunnel from this one; from here with a key); undefined when it does not answer. */
  llmModels(nodeId: string, address: string, tunnel?: { nodeId: string; port: number }, keyId?: string): Promise<string[] | undefined>;
  /** Servers at the usual ports, seen from that PC. */
  llmFind(nodeId: string): Promise<LlmFound[]>;
  /** Whether that one can work, seen from that PC. */
  llmUp(nodeId: string, id: string): Promise<LlmState>;
  /** Keeps a key on this PC, after its platform takes it; "refused": the platform turned it down, "locked": no OS lock to keep it under. Without the Authenticator it is kept sealed: used, never shown. */
  llmKeyAdd(platform: string, label: string, key: string): Promise<import("../main/llm-keys.ts").LlmKey | "invalid" | "locked" | "refused">;
  /** Claude's account order and whether a limit hit moves on by itself (agent/claude-accounts.ts). */
  claudeAccounts(agent?: import("../agent/claude-accounts.ts").AccountAgent): Promise<import("../agent/claude-accounts.ts").ClaudeAccounts>;
  claudeAccountsSet(accounts: Partial<import("../agent/claude-accounts.ts").ClaudeAccounts>, agent?: import("../agent/claude-accounts.ts").AccountAgent): Promise<import("../agent/claude-accounts.ts").ClaudeAccounts>;
  /** A login of its own for that AI, named; signed in on each PC the first time a session there starts with it. */
  accountAdd(agent: import("../agent/claude-accounts.ts").AccountAgent, label: string): Promise<import("../agent/claude-accounts.ts").ClaudeAccounts>;
  /** A new name for an account; a blank one gives back the default wording (a token keeps its key's). */
  accountRename(agent: import("../agent/claude-accounts.ts").AccountAgent, id: string, label: string): Promise<import("../agent/claude-accounts.ts").ClaudeAccounts>;
  /** A login of its own taken off the list (its folder on each PC is left). */
  accountRemove(agent: import("../agent/claude-accounts.ts").AccountAgent, id: string): Promise<import("../agent/claude-accounts.ts").ClaudeAccounts>;
  /**
   * The folder's Claude, at its limit, on to its next account: the conversation to go on with, or `none` when every
   * account has hit its limit in this folder. The restart that follows takes the account.
   */
  /** An Authenticator code shows the keys for 30 minutes: until when, or why not. */
  llmKeyUnlock(code: string): Promise<number | "wrong" | "nototp">;
  llmKeyLock(): Promise<void>;
  /** One key itself, while they are shown. */
  llmKeyReveal(id: string): Promise<string | "locked">;
  /** Forgets a key, and the connections that use it. */
  llmKeyRemove(id: string): Promise<LlmSaved>;
  /** A platform's chat models, asked with that key. */
  llmPlatformModels(platform: string, keyId: string): Promise<string[] | "refused" | "nokey" | undefined>;
  /** 예약 작업 (settings): every schedule made from here, read back from its PC. */
  scheduleList(): Promise<ScheduleList>;
  /** A schedule's run logs, newest first. */
  scheduleLogs(id: string): Promise<string[]>;
  /** One run's log (its end); undefined when it cannot be read. */
  scheduleLog(id: string, name: string): Promise<string | undefined>;
  /** Makes or rewrites one, after the same question schedule_task asks. */
  scheduleSave(form: ScheduleForm): Promise<ScheduleDone>;
  /** Comments out or restores its crontab line, or disables or enables its task. */
  schedulePause(id: string, paused: boolean): Promise<ScheduleDone>;
  scheduleRunNow(id: string): Promise<ScheduleDone>;
  scheduleRemove(id: string): Promise<ScheduleDone>;
  /** The bots made here, each with its next wake-up and latest run. */
  botList(): Promise<BotRow[]>;
  /** Makes or rewrites one, after the same kind of question schedule_task asks. */
  botSave(form: BotForm): Promise<ScheduleDone>;
  botRemove(id: string): Promise<ScheduleDone>;
  botMemory(id: string): Promise<BotMemoryDone>;
  botMemorySave(id: string, before: string[], after: string[]): Promise<BotMemoryDone>;
  /** Saves the bot as a .lepons-bot file the person picks; memory only when asked. */
  botExport(id: string, withMemory: boolean): Promise<{ ok: true; path: string } | { ok: false; error: string }>;
  /** Opens a .lepons-bot file and saves it here, paused and asking first, after the usual question. */
  botImport(nodeId: string, repoId: string): Promise<{ ok: true; id: string; warning?: string } | { ok: false; error: string }>;
  botPause(id: string, paused: boolean): Promise<ScheduleDone>;
  /** A PC's existing timetable jobs, read only. */
  osJobs(nodeId: string): Promise<{ ok: true; jobs: OsJob[] } | { ok: false; error: string }>;
  /** The last list each PC answered osJobs with, and when, by node id: drawn before the PCs answer again. */
  osJobsCached(): Promise<Record<string, { at: string; jobs: OsJob[] }>>;
  /** Claude routines as `claude -p "/schedule list"` prints them on that PC; shown as-is. */
  routines(nodeId: string): Promise<{ ok: true; text: string } | { ok: false; error: string }>;
  /** This PC's Codex timetables, read only: the Codex app's automations (error "missing": no app data) and Codex Cloud tasks. */
  codexAutomations(): Promise<{
    app: { ok: true; rows: CodexAutomation[] } | { ok: false; error: string };
    cloud: { ok: true; tasks: CodexCloudTask[] } | { ok: false; error: string };
  }>;
  /** One of them: pause, resume, run or edit its time after the approval question; its log without one. */
  osJobControl(nodeId: string, jobId: string, action: OsJobDo, when?: string): Promise<{ ok: true; output?: string } | { ok: false; error: string }>;
  /** The names the person gave OS jobs, by `${nodeId}\n${jobId}`. */
  osJobNames(): Promise<Record<string, string>>;
  /** Gives an OS job a name of the person's own; "" takes it away. */
  osJobRename(nodeId: string, jobId: string, name: string): Promise<void>;
  /** The AI's one line per job, by item key: kept answers as they are, the rest (up to 20 of the items) in one Haiku call. A job it could not describe is left out; `failed`: the call got no answer. */
  osJobDescribe(items: DescribeItem[], locale: string): Promise<{ lines: Record<string, string>; failed?: true }>;
  /** Wakes a bot now with one job's instructions (its first without `jobId`), a paused job's too. */
  botRunNow(id: string, jobId?: string): Promise<ScheduleDone>;
  /** Pauses or resumes one of a bot's jobs. No approval: it only stops a timetable. */
  botJobPause(botId: string, jobId: string, paused: boolean): Promise<ScheduleDone>;
  /** The window started the bot's session again for its edit: `retired` (the AI it was for) is cleared. No approval. */
  botRetiredDone(id: string, retired: AgentKind): Promise<void>;
  /** One timetable added or edited: only a new job or new instructions ask, about that job alone. */
  botJobSave(botId: string, job: { id?: string; when: string; instructions: string; paused?: boolean }): Promise<ScheduleDone>;
  botJobRemove(botId: string, jobId: string): Promise<ScheduleDone>;
  /** Clears a bot's missed-run notice; with `run`, first runs the job it missed once. */
  botMissed(id: string, run: boolean): Promise<ScheduleDone>;
  /** Everything in 내가 볼 것, oldest first, answered ones too. */
  botFeed(): Promise<FeedItem[]>;
  /** Answers one item: a missed run `run`/`skip`, a failed one `retry`/`dismiss`, a card `pick:<n>`/`text:<words>`/`dismiss`, a suggestion `start`/`skip`. */
  botFeedAnswer(id: string, choice: string): Promise<ScheduleDone>;
  onBotFeedChanged(handler: (items: FeedItem[]) => void): void;
  /** The 지휘실 record, oldest first. */
  botRoomList(): Promise<RoomItem[]>;
  /** Says something in the 지휘실: no @ goes to the leader, with @ only to the @-named bots. Errors: no_target, chief_paused, paused, empty, bad_request. */
  botRoomSend(text: string): Promise<ScheduleDone>;
  onBotRoomChanged(handler: (items: RoomItem[]) => void): void;
  /** The folder's hidden 만들기 도우미 bot, made on first call; open its chat by the id. */
  botHelper(nodeId: string, repoId: string): Promise<{ ok: true; id: string } | { ok: false; error: string }>;
  /** Commits and changed files a worktree has beyond its base; null when git could not say. */
  worktreeChanges(nodeId: string, repoId: string): Promise<number | null>;
  /** The worktree's changes file by file, for comparing AIs side by side; null when git could not say. */
  worktreeDiff(nodeId: string, repoId: string): Promise<WorktreeDiff | null>;
  /** The changes tab: a folder's status and diff against HEAD; another PC is dialed when no connection is open. */
  /** `dial`: may open a connection to another PC; without, only one already open is used. */
  gitChanges(nodeId: string, repoId: string, dial?: boolean): Promise<GitChanges>;
  /** A folder's changed-entry count for its badge; null when unknown. Never opens a connection. */
  gitBadge(nodeId: string, repoId: string): Promise<number | null>;
  /** One fetch from origin; false when it did not answer (or the folder is a worktree). */
  gitFetch(nodeId: string, repoId: string): Promise<boolean>;
  /** Commits the checked paths (none: all but secrets and conflicts) with the message. */
  gitCommit(nodeId: string, repoId: string, message: string, checked: string[]): Promise<GitDone>;
  /** One file back to HEAD; a new file goes to the trash on this PC. */
  gitDiscard(nodeId: string, repoId: string, path: string): Promise<GitDone>;
  gitPush(nodeId: string, repoId: string): Promise<GitDone>;
  /** Fast-forward only. */
  gitPull(nodeId: string, repoId: string): Promise<GitDone>;
  /** The AI's commit message for what a commit of `checked` would take. */
  gitDraft(nodeId: string, repoId: string, checked: string[]): Promise<GitDraft>;
  /** The folder's commit author on its PC; null when the PC was not reached. */
  gitAuthor(nodeId: string, repoId: string, dial?: boolean): Promise<GitAuthor | null>;
  /** `git config --global` user.name and user.email on the folder's PC. */
  gitSetAuthor(nodeId: string, repoId: string, name: string, email: string): Promise<GitDone>;
  /** `git init` and a first commit, after the operator says yes; `cancelled` when not. */
  gitStart(nodeId: string, repoId: string): Promise<GitDone>;
  /** Local branches of the folder's repository; a worktree folder reads them too (shown read-only). */
  gitBranches(nodeId: string, repoId: string, dial?: boolean): Promise<GitBranches>;
  /** The folder's other work trees, Lepons' own with repoId and pending; null for a worktree folder or when git could not say. */
  gitWorktrees(nodeId: string, repoId: string, dial?: boolean): Promise<GitWorktreeRow[] | null>;
  /** git switch on a clean tree; refused in a worktree folder. */
  gitSwitch(nodeId: string, repoId: string, branch: string): Promise<GitDone>;
  /** git switch -c from HEAD; refused in a worktree folder. */
  gitCreateBranch(nodeId: string, repoId: string, name: string): Promise<GitDone>;
  /** git branch -d of a merged branch, after the renderer asked; refused in a worktree folder. */
  gitDeleteBranch(nodeId: string, repoId: string, branch: string): Promise<GitDone>;
  /** Readies the PC's web partition (a remote PC's behind its SOCKS proxy); a webview may use it only after ok. */
  webRoute(nodeId: string): Promise<{ ok: true; partition: string } | { ok: false; error: string }>;
  /** A `lepons-file://` address for a file on a PC: a web tab loads it with the page's own relative files. Undefined for a bad request. */
  fileAddress(nodeId: string, path: string): Promise<string | undefined>;
  /** Whether a file on this PC came from the internet (its Mark of the Web): its web tab says so. False for another PC's. */
  fileFromInternet(nodeId: string, path: string): Promise<boolean>;
  /** Why the remote PC's link failed `url`, when that is why its load failed. */
  webStatus(nodeId: string, url: string): Promise<RouteFailure | undefined>;
  /** "그래도 열기": that guest may load that host with the certificate it was just refused. False if not allowed. */
  webGrantCert(contentsId: number, url: string): Promise<boolean>;
  /** The guest's visible page as PNG bytes; undefined when the tab is gone or nothing was drawn. */
  webCapture(contentsId: number): Promise<Uint8Array | undefined>;
  /** Lets the person click one element of the guest's page; null on Esc or when the tab is gone. */
  webPick(contentsId: number): Promise<PickedElement | null>;
  /** Ends the guest's running pick as Esc does (its webPick answers null). */
  webPickCancel(contentsId: number): Promise<void>;
  /** A guest page asked for a new window: open `url` as a new tab next to guest `contentsId`. */
  onWebPopup(handler: (contentsId: number, url: string) => void): void;
  /** An app shortcut pressed while a guest page had focus. */
  onWebKey(handler: (key: { key: string; code: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }) => void): void;
  /** A newer Lepons came out while this one was running. */
  onUpdateOut(handler: (latest: string, current: string) => void): void;
  /** A guest download started (saving to `dir` without asking), was saved as `name` in `dir`, failed, or was refused (a save dialog was open). */
  onWebDownloaded(handler: (state: "started" | "completed" | "interrupted" | "refused", name: string, dir: string) => void): void;
  /** The browser hub asks about the web tabs; the answer goes back through driveAnswer with the same id. */
  onDriveRequest(handler: (id: string, request: DriveRequest) => void): void;
  driveAnswer(id: string, answer: unknown): void;
  /** An AI drives web tab `tab` (its "web-N" id); null: it no longer does. */
  onDriveBand(handler: (tab: string, band: DriveBand | null) => void): void;
  /** The AI's click put the keyboard in web tab `tab`: it goes back to where the user had it. */
  onDriveRefocus(handler: (tab: string) => void): void;
  /** 멈추기 and 계속하게 하기 on a tab's band. */
  driveStop(tab: string): void;
  driveResume(tab: string): void;
  /** 이 폴더 항상 허용 취소: the folder's sessions are asked again. */
  driveForget(project: string): void;
  /** Desktop control's state; onDesktopState hears each change (download progress included). */
  desktopState(): Promise<DesktopState>;
  onDesktopState(handler: (state: DesktopState) => void): void;
  /** 켜기 installs the pinned Cua Driver (resolves when done); 끄기 stops it and deletes its folder. */
  desktopSet(on: boolean): Promise<void>;
  /** In the desktop bar window: what to show; null, nothing is controlling the desktop. */
  onDesktopBar(handler: (state: DesktopBarView | null) => void): void;
  /** The bar's 멈추기. */
  desktopStop(): void;
  /** The bar's 이 폴더 항상 허용 취소 (shown only when the folder is always allowed). */
  desktopForget(): void;
  /** The bar's height in px as drawn (its ▾ list open or shut): the window follows. */
  desktopBarFit(height: number): void;
  /** A plain native menu at the pointer: the picked item's id, or undefined when it closed without a pick. "-" is a separator. */
  popupMenu(items: ReadonlyArray<{ id: string; label: string } | "-">): Promise<string | undefined>;
  /** A terminal's right-click menu; the pick comes back through onTerminalAction with the same key. */
  /** `more`: the session's other actions the menu offers below copy and paste (TerminalMenuMore). */
  terminalMenu(key: string, canCopy: boolean, more?: TerminalMenuMore): void;
  /** `account:<id>`: the account picked in that menu; else one of TerminalMenuMore's actions by name. */
  onTerminalAction(handler: (action: string, key: string) => void): void;
  onFileAction(handler: (action: EntryAction, nodeId: string, path: string, isDirectory: boolean) => void): void;
  /** Asks once, then deletes: to the Recycle Bin or Trash here, for good on a node. The paths that went. */
  deleteEntries(nodeId: string, entries: Array<{ path: string; isDirectory: boolean }>): Promise<string[]>;
  /** Moves or renames; never onto a name already taken. */
  moveEntry(nodeId: string, from: string, to: string): Promise<{ ok: boolean }>;
  /**
   * Into `dir` of `toNodeId` from any PC's tree, or a copy from this one's Explorer. A copy takes a free name; a move
   * keeps its own, and nothing moves when one of the names is taken there. What got there, from where.
   */
  placeEntries(toNodeId: string, dir: string, sources: Array<{ nodeId: string; path: string }>, move: boolean): Promise<Array<{ from: string; to: string }>>;
  /** Tree entries about to be dragged out to Explorer or Finder; another PC's are fetched here first. Their files on this PC; none if they cannot be. */
  prepareDragOut(nodeId: string, paths: string[]): Promise<string[]>;
  /** The OS drag of what `prepareDragOut` made ready; only while the mouse button is still down. */
  startDragOut(): void;
  /** A printed path checked before it opens: the file or folder there, or why not (missing, too big). `folder`: it looked like one, for the message. */
  /** `anySize`: a file a web tab shows, so not held to the 10MB a preview takes. */
  locateFile(nodeId: string, path: string, root: string, folder?: boolean, anySize?: boolean): Promise<{ ok: true; path: string; folder?: true } | { ok: false; error: string }>;
  /** A folder on this PC in Explorer or Finder; why not, when it could not be. Never another PC's. */
  openFolder(nodeId: string, path: string): Promise<string | undefined>;
  /** Files copied in Explorer, this PC's paths; none on a Mac. */
  clipboardFiles(): Promise<string[]>;
  pathForFile(file: File): string;
  /** Opens a file for editing; refused, with the reason, when that is not safe. */
  openForEdit(nodeId: string, path: string): Promise<EditOpenResult>;
  /** What VS Code, Cursor (remote folders and recent folders), Claude Code and Codex know about that Lepons does not. */
  scanImports(): Promise<ImportScan>;
  /** The folders with Claude Code or Codex sessions on a connected PC; a reason when it cannot be read. */
  scanRemoteProjects(nodeId: string): Promise<{ ok: true; projects: RemoteProject[] } | { ok: false; reason: string }>;
  /** Adds a folder on this machine, found by the scan. */
  importLocalFolder(path: string): Promise<{ nodes: NodeConfig[]; repoId: string } | { error: string }>;
  /** Saves edited text, refusing a file changed since it was opened unless `force`. */
  saveEdited(nodeId: string, path: string, edit: EditedText, force: boolean): Promise<EditSaveResult>;
  /**
   * Markdown content for the in-app preview, fetched the same way `openFile`
   * snapshots a remote file, but returned as text instead of opened.
   */
  readText(nodeId: string, path: string): Promise<{ ok: true; text: string } | { ok: false; error: string }>;
  /** Same as `readText`, base64 instead of decoded, for images and PDFs. */
  /** `tooBig` when the file is there but over the 10MB a preview takes. */
  readBinary(nodeId: string, path: string): Promise<{ ok: true; base64: string } | { ok: false; error: string; tooBig?: true }>;
  /** Opens a file in this PC's own program for it (another PC's as a copy here); why not, when it could not be. */
  openInApp(nodeId: string, path: string): Promise<string | undefined>;
  /** A picture an AI's answer names, read only as chatImagePath allows (a drive path, or inside the session's folder). */
  chatImage(nodeId: string, repoId: string, path: string): Promise<{ ok: true; base64: string } | { ok: false; error: string }>;
  /** A prompt's picture by the name a read gave it (WorkflowItem prompt `images`), as a data URL; undefined once main no longer holds it. */
  chatPhoto(nodeId: string, repoId: string, bot: string | undefined, name: string): Promise<string | undefined>;
  /** The chat composer's "/" list for that folder's session with this AI: the phone's /api/commands list (phone/suggest.ts sessionCommands). */
  /** The session's "/" commands, and Codex's "$" skills after them (phone/suggest.ts sessionSkills). */
  /** own: Claude's own list where it gives one (asked only in a folder Claude trusts, when what shapes it moved); else the files'. */
  chatCommands(nodeId: string, repoId: string, agent: AgentKind, own: boolean): Promise<Array<{ name: string; description: string }>>;
  /** The session's MCP servers as `claude mcp list` prints them in its folder on its PC, its account's; undefined: it did not answer in 20 s. */
  chatMcp(nodeId: string, repoId: string, key: string): Promise<McpServer[] | undefined>;
  /** The session's three Claude settings files on its PC, rules and hooks masked; undefined: no such session. */
  claudeSettings(nodeId: string, repoId: string): Promise<ClaudeSettingsView | undefined>;
  /** One rule or default-mode change to one of those files (main/claude-config-io.ts editClaudeSettings). */
  claudeSettingsEdit(nodeId: string, repoId: string, edit: SettingsEdit): Promise<SettingsEditResult>;
  /** The session's user and project subagents, descriptions masked; undefined: no such session. */
  claudeAgents(nodeId: string, repoId: string): Promise<ClaudeAgent[] | undefined>;
  /**
   * The chat's /rewind: the session's record (`recordPath`, on its PC) copied up to just before the person's message
   * `userUuid`, under a new conversation id, beside it; the original is left as it is. The new id, or undefined.
   */
  rewindConversation(nodeId: string, repoId: string, recordPath: string, userUuid: string): Promise<string | undefined>;
  /** With /rewind: the files the AI changed since that message put back as they were (main/file-undo.ts). */
  undoFiles(nodeId: string, repoId: string, recordPath: string, userUuid: string): Promise<FileUndoResult>;
  /** The folder's last undoFiles that can still be taken back; undefined: none. */
  lastUndo(nodeId: string, repoId: string): Promise<{ id: string; at: number; files: number } | undefined>;
  /** Takes that one back: each file as it was just before it, unless it changed since. */
  redoFiles(nodeId: string, repoId: string, id: string): Promise<FileUndoResult>;
  /** What the folder's AI did since its person last wrote (shared/timelapse.ts). */
  /** `work`: when its last stretch began and whether it is still at it, as the screen showed: all there is for an AI with no record. */
  timelapse(nodeId: string, repoId: string, work: { since?: number; working: boolean }): Promise<TimelapseResult>;
  timelapseDiff(nodeId: string, repoId: string, path: string): Promise<LapseDiff>;
  /** One of its pictures, a data URL; undefined once another work's was read. */
  timelapseShot(nodeId: string, repoId: string, id: string): Promise<string | undefined>;
  /**
   * Creates a folder on that machine and answers with its path, or with why
   * it could not be created -- a new project usually needs a home before it
   * can be chosen as one.
   */
  makeFolder(nodeId: string, parent: string, name: string): Promise<{ ok: true; path: string } | { ok: false; error: string }>;
  /**
   * Writes a file inside a registered repository, then protects it if its
   * name looks like a secret -- gitignoring it, or reporting that git already
   * tracks it, or that a deny rule now keeps the agent from reading it.
   */
  makeFile(nodeId: string, directory: string, name: string, contents: string): Promise<MakeFileResult>;
  /** The OS clipboard, for the terminal's copy/paste keys. */
  readClipboard(): string;
  writeClipboard(text: string): void;
  /** Ctrl+V's own paste into what has the keyboard (webContents.paste): the chat's right-click menu, as the page cannot paste itself. */
  pasteHere(): void;
  clipboardHasImage(): boolean;
  /** The path of a file copied in Explorer or Finder, or "". */
  clipboardFile(): string;
  /** The clipboard image as a PNG on that PC, for an agent there to read; its path, or an error. */
  setMcpAgents(nodeId: string, agents: AgentKind[]): Promise<ShareStatus>;
  /**
   * Claude Code, Codex and Antigravity plan usage, as far as any PC with a
   * session knows it. `only` ("local" or a PC's id) reads just that place
   * again, the others as last read; a PC is read at most once per 10 s.
   */
  usage(only?: string): Promise<import("../agent/usage.ts").Usage>;
  tokenStats(): Promise<import("../agent/token-stats.ts").TokenStats>;
  /** A PC's memory, CPU, free disk and GPU, read now (machine/resources.ts); null when it cannot be reached or is not on the list. */
  pcResources(nodeId: string): Promise<PcResources | null>;
  appMetrics(): Promise<AppMetrics>;
  keepAwake(): Promise<KeepAwake>;
  /** `busy`: some session is working now. Main blocks sleep per the mode; an unknown mode is ignored. */
  setKeepAwake(mode: KeepAwake, busy: boolean): Promise<void>;
  /** Whether closing the lid leaves this PC awake, as the OS has it now; undefined with no lid. */
  lidAwake(): Promise<boolean | undefined>;
  /** Asks for admin rights where the OS wants them, then returns what the OS now says. */
  setLidAwake(on: boolean): Promise<boolean | undefined>;
  /** The usage after any read, the ones main makes by itself included (this PC's status line saved a new one). */
  onUsage(handler: (usage: import("../agent/usage.ts").Usage) => void): void;
  /**
   * The account a folder's Claude or Codex has just started on (agent/claude-accounts.ts), or is on after a `/login` in
   * it: `direct` its e-mail ("" unread) when that login is no account set up.
   */
  onSessionAccount(handler: (key: string, agent: import("../agent/claude-accounts.ts").AccountAgent, account: string, direct?: string, pin?: string) => void): void;
  /** An AI session's read of a shared folder began (`start`) or ended (`end`, with `ok`). */
  onRepoRead(handler: (read: RepoRead) => void): void;
  /** `answered`: the ids lately resolved with an answer (the phone's too), newest last. */
  onHookCards(handler: (cards: HookCard[], answered: string[]) => void): void;
  hookAnswer(id: string, answer: HookAnswer): Promise<boolean>;
  hookRelease(id: string): void;
  /** `open`: sessions whose chat view is on in a pane, shown or not (behind a zoom, another tab, the window away). */
  hookViews(sessions: string[], answering: string[], open: string[]): void;
  /** A folder's AI moves to its next account; `why` "auth" when its sign-in failed rather than its limit. */
  claudeSwitch(nodeId: string, repoId: string, why?: "limit" | "auth"): Promise<{ account: string } | { none: true }>;
  /** The folder's AI onto the first account in its order not at its limit, the same conversation going on; none when already there. */
  /** Onto the first account not at its limit, or onto `account` when the operator picked one (its limit mark taken off). */
  accountTop(nodeId: string, repoId: string, account?: string | { unpin: true }): Promise<{ account: string } | { none: true }>;
  /** A picture saved as a file in that PC's temp: the clipboard's (another PC's terminal), or `bytes` of `type` (the chat's composer, this PC too). */
  pasteImage(nodeId: string, bytes?: Uint8Array, type?: string): Promise<{ ok: true; path: string } | { ok: false; error: string }>;
  /** Files dropped onto a session on another PC, copied into a new folder in its temp: their paths there. */
  dropFiles(nodeId: string, paths: string[]): Promise<{ ok: true; paths: string[] } | { ok: false; error: string }>;
  onData(handler: (key: string, chunk: string) => void): void;
  onState(handler: (key: string, state: SessionState) => void): void;
  /** A session's AI found gone, or back: session/agent-life.ts. */
  onAgentGone(handler: (key: string, gone: boolean) => void): void;
  /**
   * The machine list after any change main made to it, whoever caused it --
   * a folder registered here, or a capability main learned while connecting.
   * Without this the window keeps whatever list it had at startup.
   */
  onNodes(handler: (nodes: NodeConfig[]) => void): void;
  /** A bot was saved or removed (by the AI, the form or a delete): read the list again. */
  onBotsChanged(handler: () => void): void;
  onOpenWith(handler: (opens: OpenWith[]) => void): void;
  /**
   * A share went down, failed a try at coming back, or came back.
   * `heal`: Claudes cut off from lepons while it was gone, restarted with
   * the conversation kept once idle. `restart`: sessions started before a
   * share existed, to offer reopening with the conversation kept -- a running
   * agent never picks up a new server.
   */
  onShareChanged(handler: (nodeId: string, heal: string[], restart: string[]) => void): void;
  /**
   * Tells main whether the workflow view is open, so it can watch local
   * transcript directories only while a re-read of them would matter.
   */
  watchTranscripts(on: boolean): void;
  /** A watched local transcript changed on disk; safe to re-read that session. */
  onTranscript(handler: (nodeId: string, repoId: string) => void): void;
  /** Watches the record folder of the chat `key` (a Claude session on this PC) while `on`; a change comes back as onChatRecord. */
  watchChat(key: string, nodeId: string, repoId: string, on: boolean): void;
  onChatRecord(handler: (key: string) => void): void;
  /** A handoff its new AI never marked its prompt up for after a question (typeWhenSettled's held): the window types it where the screen shows a prompt. */
  onHandoffHeld(handler: (key: string, text: string) => void): void;
  /** Main asks for a locked key's passphrase; the reply is never stored. */
  onPassphraseRequest(handler: (request: PassphraseRequest) => void): void;
  replyPassphrase(requestId: string, passphrase: string | null): void;
  /** Main asks a question it would once have asked in a native message box. */
  onDialogRequest(handler: (request: DialogRequest) => void): void;
  replyDialog(requestId: string, response: number, checked?: boolean[]): void;
  /** That question no longer counts (an AI's approval stopped or timed out): its dialog closes unanswered. */
  onDialogClose(handler: (requestId: string) => void): void;
  /** Main asks about an AI's schedule request in the app's own dialog, one at a time; main checks the reply again. */
  onApprovalRequest(handler: (ask: ApprovalAsk) => void): void;
  /** That request was settled without this window (answered on the phone, or timed out): its dialog closes. */
  onApprovalClosed(handler: (requestId: string) => void): void;
  replyApproval(requestId: string, reply: ApprovalReply): void;
  /** The person is editing that request: its wait starts again. */
  approvalEditing(requestId: string): void;
  /** The sessions as the rail shows them, sent whenever that changes. */
  phoneSnapshot(sessions: PhoneSession[]): void;
  phoneSettings(): Promise<PhoneSettingsView>;
  setPhoneAllowed(on: boolean): Promise<PhoneSettingsView>;
  setShowHidden(on: boolean): Promise<PhoneSettingsView>;
  /** An error message when refused; the password itself never comes back. */
  setPhonePassword(password: string): Promise<string | undefined>;
  /** The Authenticator key, as a QR and as text; `renew` makes a new one. */
  /** The Authenticator key to scan; undefined for one already confirmed, which is never shown again. */
  phoneTotp(renew: boolean): Promise<{ secret: string; uri: string; qr: string } | undefined>;
  /** Whether this code is right for the key now; right, the key counts as registered. */
  phoneTotpCheck(code: string): Promise<boolean>;
  /** "끊기": signs every phone out. */
  dropPhones(): void;
  onPhoneChanged(handler: (view: PhoneSettingsView) => void): void;
  /** Pairing the phone app, the relay link and its server; an error message for a refused server. */
  relayAction(action: RelayAction, value?: string): Promise<PhoneSettingsView | string>;
  /** A QR code for the given text, as a data URL. */
  phoneQr(text: string): Promise<string>;
  /** A phone typed into this session. */
  onPhoneInput(handler: (key: string) => void): void;
  /** A phone pressed "다시 연결" for this PC (node id). */
  onPhoneReconnect(handler: (nodeId: string) => void): void;
  /** A phone opened the terminal tab of a folder whose plain terminal is not open. */
  /** A Claude from a terminal was ended there and its folder added: open it in a pane, going on with that conversation. */
  onOutsideMoved(handler: (nodeId: string, repoId: string, sessionId: string | null, nodes: NodeConfig[], how: OutsideHow, tab?: OutsideTab, count?: number) => void): void;
  /** Whether a Claude under that conversation id runs on this PC now, asked for up to a minute. */
  outsideResumed(sessionId: string): Promise<boolean>;
  /** The phone asked for a closed folder's AI to be opened (POST /api/open). */
  onPhoneOpen(handler: (nodeId: string, repoId: string) => void): void;
  onPhoneTerminal(handler: (nodeId: string, repoId: string) => void): void;
  /** A session the phone closed: already ended in main, for the window to let go of. */
  onPhoneForgot(handler: (key: string) => void): void;
  /** The phone said a session's question waits for the person (POST /api/auto-keep). */
  onPhoneAutoKeep(handler: (key: string) => void): void;
  /**
   * The phone asked what a session's model, account and AI can be changed to, or (`pick`) picked one: answered with
   * replyPhoneSwitch. `line`: a model line for main to type as the phone's input is.
   */
  onPhoneSwitch(handler: (requestId: string, key: string, pick?: { kind: PhoneSwitchKind; id: string }) => void): void;
  replyPhoneSwitch(requestId: string, reply: PhoneSwitchReply): void;
  /** The phone answered the question set on a session's screen (POST /api/answer): type it there (phone/answer.ts), then replyPhoneAnswer. */
  onPhoneAnswer(handler: (requestId: string, key: string, form: PhoneAskForm, answers: PhoneAnswer[]) => void): void;
  replyPhoneAnswer(requestId: string, result: PhoneAnswerResult): void;
  /** The question set main read for a session's AskUserQuestion (the phone's form), or none any more: the chat's card shows what a short pane hides. */
  onAskForm(handler: (key: string, form: PhoneAskForm | undefined) => void): void;
  /**
   * The phone's input for a session (POST /api/input, `pieces` as inputFor made them), typed by the window once the
   * person at its pane is not typing and the screen asks what it asked then: replyPhoneInput "go" once typed (main logs
   * it), "queued" while it is kept past the wait (it still goes later), "gone" when it was dropped (its session closed,
   * its question gone, its hold over, or 버리기).
   */
  onPhoneInputWait(handler: (requestId: string, key: string, pieces: string[]) => void): void;
  replyPhoneInput(requestId: string, step: "go" | "queued" | "gone"): void;
  /** Main gave up on that phone input (no word from the window in its time) and told the phone it was dropped: never typed now. */
  onPhoneInputCancel(handler: (requestId: string) => void): void;
}

/** The window's answer to onPhoneSwitch: the menu, the pick taken, or why not. */
export type PhoneSwitchReply = PhoneSwitchMenu | { ok: true; later?: true; line?: string } | { error: PhoneSwitchBlock | "gone" };

/** What creating a secret-bearing file inside a repository found out. */
export interface MakeFileResult {
  ok: boolean;
  /** Absolute path written, when ok. */
  path?: string;
  /** Present when not ok: already shown text, not a code. */
  error?: string;
  /** The file is now ignored by git. */
  gitignored?: boolean;
  /** Git already tracks it, so ignoring it will not help. */
  tracked?: boolean;
}

export interface PassphraseRequest {
  requestId: string;
  keyPath: string;
  /** Set when a previous attempt was wrong, so the prompt can say so. */
  retry: boolean;
  /** A heading other than the key passphrase's: sudo's password for a tmux install. */
  title?: string;
}

/** A hidden tmux install's end: worked, failed with its last lines, or one already running on that PC. */
export type TmuxInstallResult = { ok: true } | { ok: false; tail: string[] } | { busy: true };
/**
 * An agent's install over SSH: there and found by a login shell after; or stopped by sudo wanting a password, by a
 * command the PC lacks (`tool`), by its own failure, or finished with the agent still not found; the PC not reached;
 * or one already running.
 */
export type AgentInstallResult = { ok: true } | { ok: false; why: "sudo" | "missing" | "failed" | "notFound" | "unreachable"; tool?: string; tail: string[] } | { busy: true };

/** A question main would have asked with a native message box. */
export interface DialogRequest {
  requestId: string;
  type: "none" | "info" | "error" | "question" | "warning";
  message: string;
  detail?: string;
  buttons: string[];
  defaultId: number;
  /** What Esc answers. */
  cancelId: number;
  /** Unticked boxes under the words; their states come back with the answer. */
  checkboxes?: string[];
}

export type { SessionState, BrowseResult };

/**
 * Human-readable name for a machine: the host alone, or this one.
 *
 * The account name is dropped. It is the same on every machine an operator
 * owns, so it spends the label's width without telling them apart -- and the
 * host is what they recognise. Split from the right, since a username may
 * contain no "@" but the host never does.
 */
export function machineLabel(node: NodeConfig): string {
  if (node.name) return node.name;
  if (node.kind === "local") return t("machine.thisComputer");
  const at = node.destination.lastIndexOf("@");
  return at === -1 ? node.destination : node.destination.slice(at + 1);
}


/**
 * A PC's OS for the map's chip, when known: this PC's from the window's
 * platform, another's from what connecting found -- which tells Windows
 * apart, but not macOS from Linux.
 */
export function osName(node: NodeConfig, platform: string): "Windows" | "macOS" | "Linux" | undefined {
  if (node.kind === "ssh") return node.windows ? "Windows" : undefined;
  return platform.startsWith("Win") ? "Windows" : platform.startsWith("Mac") ? "macOS" : platform.startsWith("Linux") ? "Linux" : undefined;
}

export const channels = {
  petShow: "pet:show",
  petTheme: "pet:theme",
  petMood: "pet:mood",
  petMove: "pet:move",
  petClick: "pet:click",
  petReset: "pet:reset",
  toFront: "window:to-front",
  fullScreen: "window:full-screen",
  setTheme: "app:set-theme",
  translate: "app:translate",
  usage: "app:usage",
  tokenStats: "app:token-stats",
  pcResources: "app:pc-resources",
  appMetrics: "app:app-metrics",
  keepAwake: "app:keep-awake",
  setKeepAwake: "app:set-keep-awake",
  lidAwake: "app:lid-awake",
  setLidAwake: "app:set-lid-awake",
  usageChanged: "app:usage-changed",
  setMcpAgents: "share:mcp-agents",
  pasteImage: "app:paste-image",
  pasteHere: "app:paste-here",
  dropFiles: "app:drop-files",
  powerAction: "window:power-action",
  toggleMaximize: "window:toggle-maximize",
  windowControl: "window:control",
  settingsInfo: "settings:info",
  agentAccounts: "settings:agents",
  agentLogin: "settings:agent-login",
  agentLoginDone: "settings:agent-login-done",
  agentLoginInput: "settings:agent-login-input",
  settingsAction: "settings:action",
  updateOut: "update:out",
  shareSuggestions: "map:suggestions",
  openLink: "link:open",
  closeForward: "link:close-forward",
  saveLayout: "layout:save",
  lastLayout: "layout:last",
  cutOffTalks: "layout:cutOffTalks",
  moveWindow: "window:move",
  listNodes: "nodes:list",
  addLocalFolder: "nodes:add-local",
  takeOpenWith: "open-with:take",
  openWith: "open-with:paths",
  addRemote: "nodes:add-remote",
  addRemoteFolder: "nodes:add-remote-folder",
  removeNode: "nodes:remove",
  removeRepos: "nodes:remove-repos",
  renameRepo: "nodes:rename-repo",
  renameNode: "nodes:rename",
  retargetNode: "nodes:retarget",
  setAutoConnect: "nodes:auto-connect",
  reorderNodes: "nodes:reorder",
  reorderRepos: "nodes:reorder-repos",
  setLocale: "app:set-locale",
  browse: "nodes:browse",
  allFiles: "nodes:all-files",
  setupInfo: "setup:info",
  mapState: "map:state",
  setGrant: "grants:set",
  shareStatus: "share:status",
  retryShare: "share:retry",
  recheckTmux: "node:recheckTmux",
  installTmux: "node:installTmux",
  installAgent: "node:installAgent",
  installProgress: "node:installProgress",
  shareChanged: "share:changed",
  openSession: "session:open",
  restartSession: "session:restart",
  writeSession: "session:write",
  resizeSession: "session:resize",
  lineSent: "session:line-sent",
  claudeLine: "claude:line",
  tmuxScroll: "session:tmux-scroll",
  stopSession: "session:stop",
  data: "session:data",
  state: "session:state",
  nodesChanged: "nodes:changed",
  botsChanged: "bot:changed",
  watchTranscripts: "workflow:watch-transcripts",
  transcriptChanged: "workflow:transcript-changed",
  watchChat: "workflow:watch-chat",
  chatRecordChanged: "workflow:chat-record-changed",
  handoffHeld: "session:handoff-held",
  passphraseRequest: "key:passphrase-request",
  passphraseReply: "key:passphrase-reply",
  dialogRequest: "dialog:request",
  dialogReply: "dialog:reply",
  /** main → renderer: a dialogRequest no longer counts; close it unanswered. */
  dialogClose: "dialog:close",
  approvalRequest: "approval:request",
  approvalReply: "approval:reply",
  approvalClosed: "approval:closed",
  approvalEditing: "approval:editing",
  sessionWorkflow: "workflow:session",
  handoffText: "workflow:handoff",
  codexModels: "agent:codexModels",
  sessionTurn: "workflow:turn",
  restartAgent: "session:restart-agent",
  agentGone: "session:agent-gone",
  turnCut: "session:turn-cut",
  pastConversations: "session:past",
  searchPast: "session:past-search",
  searchPastStop: "session:past-search-stop",
  listDelegations: "delegate:list",
  downloadFile: "files:download",
  fileMenu: "files:menu",
  fileAction: "files:action",
  repoAction: "rail:repo-action",
  popupMenu: "menu:popup",
  addWorktree: "worktree:add",
  mergeWorktree: "worktree:merge",
  removeWorktree: "worktree:remove",
  worktreeDiff: "worktree:diff",
  llmList: "llm:list",
  llmSave: "llm:save",
  llmRemove: "llm:remove",
  setFolderLlm: "llm:folder",
  llmModels: "llm:models",
  llmFind: "llm:find",
  llmUp: "llm:up",
  llmKeyAdd: "llm:key-add",
  claudeAccounts: "claude:accounts",
  claudeAccountsSet: "claude:accounts-set",
  accountAdd: "accounts:add",
  sessionAccount: "accounts:session",
  repoRead: "share:repoRead",
  hookCards: "hook:cards",
  hookAnswer: "hook:answer",
  hookRelease: "hook:release",
  hookViews: "hook:views",
  accountRename: "accounts:rename",
  accountRemove: "accounts:remove",
  claudeSwitch: "claude:switch",
  accountTop: "account:top",
  llmKeyRemove: "llm:key-remove",
  llmKeyUnlock: "llm:key-unlock",
  llmKeyLock: "llm:key-lock",
  llmKeyReveal: "llm:key-reveal",
  llmPlatformModels: "llm:platform-models",
  scheduleList: "schedule:list",
  scheduleLogs: "schedule:logs",
  scheduleLog: "schedule:log",
  scheduleSave: "schedule:save",
  schedulePause: "schedule:pause",
  scheduleRunNow: "schedule:run-now",
  scheduleRemove: "schedule:remove",
  botList: "bot:list",
  botSave: "bot:save",
  botRemove: "bot:remove",
  botMemory: "bot:memory",
  botMemorySave: "bot:memory-save",
  botExport: "bot:export",
  botImport: "bot:import",
  botPause: "bot:pause",
  osJobs: "osjobs:list",
  osJobsCached: "osjobs:cached",
  routines: "routines:list",
  codexAutomations: "codex:automations",
  osJobControl: "osjobs:control",
  osJobNames: "osjobs:names",
  osJobRename: "osjobs:rename",
  osJobDescribe: "osjobs:describe",
  botRunNow: "bot:run",
  botJobPause: "bot:job-pause",
  botRetiredDone: "bot:retired-done",
  botJobSave: "bot:job-save",
  botJobRemove: "bot:job-remove",
  botMissed: "bot:missed",
  botFeed: "bot:feed",
  botFeedAnswer: "bot:feed-answer",
  botFeedChanged: "bot:feed-changed",
  botRoomList: "bot:room-list",
  botRoomSend: "bot:room-send",
  botRoomChanged: "bot:room-changed",
  botHelper: "bot:helper",
  worktreeChanges: "worktree:changes",
  gitChanges: "git:changes",
  gitBadge: "git:badge",
  gitFetch: "git:fetch",
  gitCommit: "git:commit",
  gitDiscard: "git:discard",
  gitPush: "git:push",
  gitPull: "git:pull",
  gitDraft: "git:draft",
  gitAuthor: "git:author",
  gitSetAuthor: "git:setAuthor",
  gitStart: "git:start",
  gitBranches: "git:branches",
  gitWorktrees: "git:worktrees",
  gitSwitch: "git:switch",
  gitCreateBranch: "git:branchCreate",
  gitDeleteBranch: "git:branchDelete",
  terminalMenu: "terminal:menu",
  terminalAction: "terminal:action",
  deleteEntries: "files:delete",
  moveEntry: "files:move",
  placeEntries: "files:place",
  prepareDragOut: "files:prepareDragOut",
  startDragOut: "files:startDragOut",
  locateFile: "files:locate",
  openFolder: "files:open-folder",
  clipboardFiles: "files:clipboard",
  openForEdit: "files:open-for-edit",
  scanImports: "import:scan",
  scanRemoteProjects: "import:scan-remote",
  importLocalFolder: "import:local-folder",
  saveEdited: "files:save-edited",
  readText: "files:read-text",
  readBinary: "files:read-binary",
  openInApp: "files:open-in-app",
  chatImage: "files:chat-image",
  chatPhoto: "workflow:chat-photo",
  chatCommands: "chat:commands",
  chatMcp: "chat:mcp",
  claudeSettings: "chat:claudeSettings",
  claudeSettingsEdit: "chat:claudeSettingsEdit",
  claudeAgents: "chat:claudeAgents",
  rewindConversation: "chat:rewind",
  undoFiles: "chat:undo-files",
  lastUndo: "chat:last-undo",
  redoFiles: "chat:redo-files",
  timelapse: "lapse:read",
  timelapseDiff: "lapse:diff",
  timelapseShot: "lapse:shot",
  makeFolder: "files:make-folder",
  makeFile: "files:make-file",
  phoneSnapshot: "phone:snapshot",
  phoneSettings: "phone:settings",
  setPhoneAllowed: "phone:set-allowed",
  setShowHidden: "phone:set-show-hidden",
  setPhonePassword: "phone:set-password",
  phoneTotp: "phone:totp",
  phoneTotpCheck: "phone:totp-check",
  dropPhones: "phone:drop",
  phoneChanged: "phone:changed",
  phoneInput: "phone:input",
  phoneReconnect: "phone:reconnect",
  phoneTerminal: "phone:terminal",
  phoneAutoKeep: "phone:auto-keep",
  phoneAnswer: "phone:answer",
  phoneAnswerReply: "phone:answer-reply",
  phoneSwitch: "phone:switch",
  phoneSwitchReply: "phone:switch-reply",
  askForm: "phone:ask-form",
  phoneInputWait: "phone:input-wait",
  phoneInputReply: "phone:input-reply",
  phoneInputCancel: "phone:input-cancel",
  phoneOpen: "phone:open",
  outsideMoved: "outside:moved",
  outsideResumed: "outside:resumed",
  phoneForgot: "phone:forgot",
  phoneQr: "phone:qr",
  relayAction: "phone:relay",
  webRoute: "web:route",
  webStatus: "web:status",
  fileAddress: "files:address",
  fileFromInternet: "files:from-internet",
  webGrantCert: "web:grant-cert",
  webCapture: "web:capture",
  webPick: "web:pick",
  webPickCancel: "web:pick-cancel",
  webPopup: "web:popup",
  webKey: "web:key",
  webDownloaded: "web:downloaded",
  /** main → renderer: (tab, DriveBand | null), the AI-driving band of a web tab (pane-browser.ts drive). */
  driveBand: "drive:band",
  driveRequest: "drive:request",
  driveRefocus: "drive:refocus",
  driveAnswer: "drive:answer",
  driveStop: "drive:stop",
  driveResume: "drive:resume",
  driveForget: "drive:forget",
  /** renderer → main: invoke for the state; main → renderer: each change, on the same channel. */
  desktopState: "desktop:state",
  desktopSet: "desktop:set",
  desktopBar: "desktop:bar",
  desktopStop: "desktop:stop",
  desktopForget: "desktop:forget",
  desktopBarFit: "desktop:bar-fit",
} as const;

/** What a terminal's right-click menu offers under copy and paste, each only where it applies. */
export interface TerminalMenuMore {
  /** Continue the folder's own session with another AI. */
  otherAi?: boolean;
  /** The AI's accounts (more than one), the one it is on marked. */
  accounts?: Array<{ id: string; label: string; on: boolean }>;
  /** The item back to the default order (action `unpin`), while the session's account is pinned: its label. */
  unpin?: string;
  /** Open the folder's terminal. */
  terminal?: boolean;
  /** Open the folder's timelapse tab. */
  lapse?: boolean;
  /** Show only this pane, or the layout again. */
  zoom?: "zoom" | "unzoom";
  /** Add an AI in a worktree beside the folder's. */
  worktree?: boolean;
  /** The right click was on an address: open it in a pane or the outside browser (put above copy and paste). */
  link?: boolean;
}
