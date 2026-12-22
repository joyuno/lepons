import type { EventEmitter } from "node:events";

import type { ConnectFailure } from "../ssh/connect.ts";

/**
 * Why a session is no longer usable. Every close carries one: the cockpit has
 * to show an offline chip with a cause, never a terminal that quietly stops
 * responding. Local and remote sessions share the vocabulary so the UI never
 * has to ask which kind it is holding.
 */
export type SessionCloseReason =
  | ConnectFailure
  | "closed_by_user"
  | "node_ended"
  | "spawn_failed"
  /** The chosen agent is not installed on that machine: the window offers to install it. */
  | "agent_missing"
  /** Closed on purpose after sitting idle, so nothing stays open overnight. */
  | "idle_closed"
  /** The person quit the AI Lepons started there (/exit and the like): ended as the stop button ends it. */
  | "agent_quit";

export type SessionState =
  | { kind: "connecting" }
  | { kind: "ready" }
  | { kind: "closed"; reason: SessionCloseReason; detail?: string };

/**
 * One terminal, wherever it runs.
 *
 * Events: `data` (Buffer), `state` (SessionState).
 */
export interface Session extends EventEmitter {
  readonly state: SessionState;
  /** The shell's process, on this PC; another PC's is not known from here. */
  readonly pid?: number | undefined;
  open(): Promise<SessionState>;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  /** The reason is recorded so the chip can distinguish idle from a failure. */
  close(reason?: SessionCloseReason): void;
}

/** What a session's shell exits with once the AI Lepons started in it exits 0 (quitOnExit): no shell or AI uses it. */
export const AGENT_QUIT_STATUS = 75;

/**
 * An AI's launch line that ends its shell with AGENT_QUIT_STATUS when the AI exits 0; a failed one leaves the shell to
 * read the error in. cmd's `||` takes the rest of the line (`a || b && c` never runs c after a), hence its parentheses.
 */
export function quitOnExit(line: string, shell: "posix" | "cmd"): string {
  return `${shell === "cmd" ? `(${line})` : line} && exit ${AGENT_QUIT_STATUS}`;
}

/** Why a terminal whose shell ended is closed, from that shell's exit status. */
export function endedReason(status: number | null | undefined): SessionCloseReason {
  return status === AGENT_QUIT_STATUS ? "agent_quit" : "node_ended";
}

/**
 * A Mac's session servers, by socket name: the `lepons-` sockets in tmux's own socket folder. Here, not in tmux.ts:
 * the window bundles schedule.ts, which needs this, and tmux.ts imports node:crypto.
 */
export const macSockets = `$(ls "\${TMUX_TMPDIR:-/tmp}/tmux-$(id -u)" 2>/dev/null | grep '^lepons-')`;

export const defaultTerm = { name: "xterm-256color", cols: 80, rows: 24 };

/**
 * Builds the line sent to a remote shell so the session starts in the chosen
 * repository. Quoting is POSIX single-quote escaping because the path comes
 * from a directory listing and may contain spaces or quotes.
 */
export function startupLine(cwd: string | undefined, command: string | undefined): string | undefined {
  const parts: string[] = [];
  if (cwd) parts.push(`cd ${posixQuote(cwd)}`);
  if (command) parts.push(command);
  return parts.length === 0 ? undefined : parts.join(" && ");
}

/**
 * A line typed into a terminal before its shell has started reading is held by the
 * terminal driver, which keeps at most MAX_CANON bytes of it: 1024 on macOS (4096 on
 * Linux). Lepons types its start line the moment the shell opens, so a longer one lost
 * its end on a Mac and the shell waited on an open quote. Past this, the line goes into
 * a file and only a short `. file` is typed.
 */
export const TYPED_LINE_MAX = 1000;

/** The file a long start line goes in (`quotedPath` already quoted for the shell): it removes itself first, then runs the line in the shell that sources it. */
export function startupScript(quotedPath: string, line: string): string {
  return `rm -f ${quotedPath}\n${line}\n`;
}

export function posixQuote(value: string): string {
  return "'" + value.replaceAll("'", `'\\''`) + "'";
}
