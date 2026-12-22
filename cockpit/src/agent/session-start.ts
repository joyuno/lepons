import { SESSION_HEADER, SESSION_VARIABLE } from "../mcp/caller.ts";
import { claudeSessionStartCommand, HOOK_CURL_FILE } from "./usage.ts";
import type { SessionWorkflowResult } from "../shared/ipc.ts";

/**
 * What a CLI's SessionStart hook tells Lepons (posted to /hook with the session header): the session's record file
 * (`transcript_path`) and when the session (re)started, on the sending machine's clock (CLOCK_HEADER).
 */
export interface SessionRecord {
  /** The session's own record file, on the CLI's machine. */
  path?: string;
  /** Epoch ms the session last (re)started; compaction is not a restart. */
  at?: number;
}

/** An absolute .jsonl path, no `..` segment, no control characters; anything else is no path. */
function recordPath(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !/^(\/|[A-Za-z]:[\\/])/.test(raw) || !raw.endsWith(".jsonl")) return undefined;
  if (/[\x00-\x1f\x7f]/.test(raw) || raw.split(/[\\/]/).includes("..")) return undefined;
  return raw;
}

/** The session's record after a hook post; undefined when the post is not a SessionStart. */
export function recordAfter(before: SessionRecord | undefined, body: unknown, sent: string | undefined, now: number): SessionRecord | undefined {
  if (!body || typeof body !== "object") return undefined;
  const input = body as Record<string, unknown>;
  if (input["hook_event_name"] !== "SessionStart") return undefined;
  const path = recordPath(input["transcript_path"]);
  // startup, resume, clear and Codex's fork restart the session; compact keeps its start, or live background
  // subagents would show as stopped.
  const at = input["source"] === "compact" ? before?.at : sent !== undefined && /^\d{9,11}$/.test(sent) ? Number(sent) * 1000 : now;
  return { ...(path !== undefined ? { path } : {}), ...(at !== undefined ? { at } : {}) };
}

/** How long a new conversation's chat on another PC waits for its own talk: that PC's clock may be behind this one's. */
const NEW_TALK_WAIT_MS = 120_000;

/**
 * A chat read of a session launched at `since` into a new conversation, while its SessionStart has named no record:
 * the folder's newest is the last conversation's until this one writes, so none of it shows (a failed read still says
 * why). `done`: an event of its own (at or after the launch) was read, or, on a `remote` PC, it is long ago. This PC's
 * own clock is never behind: here the wait lasts until the talk (Codex reports only at its first turn, if at all).
 */
export function newTalkRead(since: number, read: SessionWorkflowResult, now: number, remote: boolean): { read: SessionWorkflowResult; done: boolean } {
  if ((remote && now - since > NEW_TALK_WAIT_MS) || (read.ok && read.workflow.events.some((event) => event.at >= since))) return { read, done: true };
  return { read: read.ok ? { ok: true, workflow: { events: [] } } : read, done: false };
}

/**
 * Whether a reported record is `agent`'s kind: a Codex rollout, or a Claude transcript. A session key names no AI, so an
 * AI still running in another tmux session of the same key (switched away from) may report its own under it.
 */
export function recordFits(agent: string, path: string): boolean {
  return /^rollout-.*\.jsonl$/.test(path.split(/[\\/]/).pop() ?? "") === (agent === "codex");
}

/** The conversation a record is, by its file's name (Claude's `<id>.jsonl`); none for no record, or another AI's. */
export const recordedId = (path: string | undefined, agent: string): string | undefined =>
  path !== undefined && recordFits(agent, path) ? path.split(/[\\/]/).pop()!.replace(/\.jsonl$/, "") : undefined;

/** Codex's SessionStart hook scripts, beside hook.curl (ensureRegistered writes the one its PC runs). */
export const CODEX_START_SH = ".lepons/codex-session-start.sh";
export const CODEX_START_CMD = ".lepons/codex-session-start.cmd";

/**
 * Codex pipes the hook input on stdin as Claude does, so the posix script is Claude's command. The cmd one runs only
 * for this PC's own Codex, on this PC's clock: no clock header. Both print nothing and exit 0.
 */
export function codexStartScript(shell: "posix" | "cmd"): string {
  if (shell === "posix") return `#!/bin/sh\n${claudeSessionStartCommand}\n`;
  const f = `%USERPROFILE%\\${HOOK_CURL_FILE.replaceAll("/", "\\")}`;
  return `@echo off\r\nif "%${SESSION_VARIABLE}%"=="" exit /b 0\r\nif not exist "${f}" exit /b 0\r\ncurl.exe -q -sf --connect-timeout 1 --noproxy "*" --max-time 2 -K "${f}" -H "${SESSION_HEADER}: %${SESSION_VARIABLE}%" -H "content-type: application/json" --data-binary @- >nul 2>nul\r\nexit /b 0\r\n`;
}

const quoted = (p: string) => (/\s/.test(p) ? `"${p}"` : p);
/**
 * A home the flag cannot carry. Both: `'` ends the TOML literal. posix: the launch line's double quotes expand $ ` \ "
 * and Codex's own shell reads the path again, unquoted when it has no space, so plain characters only. cmd: % expands,
 * and & ^ | < > act where a spaced path sits between the escaped quotes (cmd does not read \" as one); so do ( ), which
 * end the group the launch line sits in (quitOnExit).
 */
const unsafeHome = { posix: /[^\p{L}\p{M}\p{N} _./@+,:=-]/u, cmd: /['"%&^|<>()\r\n]/ };

/**
 * The `-c` flag that gives a Codex session the hook. It names a script rather than inlining curl: the launch shell
 * would expand $VARS and %VARS% in the value. Double-quoted for the shell (inner quotes escaped); TOML strings literal.
 */
export function codexStartFlag(home: string, shell: "posix" | "cmd"): string {
  // None: the chat reads the newest record, as with no share.
  if (unsafeHome[shell].test(home)) return "";
  const command = shell === "posix"
    ? `sh ${quoted(`${home}/${CODEX_START_SH}`)}`
    : quoted(`${home.replaceAll("/", "\\")}\\${CODEX_START_CMD.replaceAll("/", "\\")}`);
  const v = `hooks.SessionStart=[{hooks=[{type='command',command='${command}',timeout=5}]}]`;
  return `-c "${v.replaceAll('"', '\\"')}"`;
}
