import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import type { Client, ClientChannel } from "ssh2";

import { connect, type ConnectOptions, type NodeAuth } from "./connect.ts";
import { execOn } from "./pool.ts";
import { forwardKeepalive } from "./tunnel.ts";
import {
  defaultTerm,
  endedReason,
  startupLine,
  startupScript,
  TYPED_LINE_MAX,
  type Session,
  type SessionCloseReason,
  type SessionState,
} from "../session/state.ts";

export type { NodeAuth, SessionCloseReason, SessionState };

export interface NodeSessionOptions extends ConnectOptions {
  /** Omit to get the node's login shell. */
  command?: string;
  /**
   * Run instead of the login shell, in the terminal, with nothing typed: what an rc runs at login (a tmux of its own)
   * can then never be what a start line is typed into. `command` and `cwd` are not used with it.
   */
  ptyCommand?: string;
  /** Working directory: the repository this terminal opens in. */
  cwd?: string;
  term?: { name: string; cols: number; rows: number };
}

/**
 * One PTY session on one node.
 *
 * Events: `data` (Buffer from the node), `state` (SessionState).
 */
/**
 * What to type to start: the line itself, or, past TYPED_LINE_MAX, `. file` after the
 * line is written to that file over a separate exec channel (no terminal, no limit).
 * A node where that fails (no `cat`, a shell that is not POSIX) gets the line as before.
 */
function typedLine(client: Client, line: string | undefined): Promise<string | undefined> {
  if (line === undefined || Buffer.byteLength(line) <= TYPED_LINE_MAX) return Promise.resolve(line);
  const path = `"$HOME/.lepons-start-${randomBytes(6).toString("hex")}.sh"`;
  return new Promise((resolve) => {
    client.exec(`umask 077 && cat > ${path}`, (error, channel) => {
      if (error) { resolve(line); return; }
      channel.on("data", () => {});
      channel.stderr.on("data", () => {});
      channel.on("close", (code: number | null) => resolve(code === 0 ? `. ${path}` : line));
      channel.end(startupScript(path, line));
    });
  });
}

export class NodeSession extends EventEmitter implements Session {
  readonly #options: NodeSessionOptions;
  #state: SessionState = { kind: "connecting" };
  #channel: ClientChannel | undefined;
  #client: Client | undefined;
  #end: (() => void) | undefined;

  constructor(options: NodeSessionOptions) {
    super();
    this.#options = options;
  }

  get state(): SessionState {
    return this.#state;
  }

  /** Resolves once the session is usable or has closed, never before. */
  async open(): Promise<SessionState> {
    const options = this.#options;
    const term = options.term ?? defaultTerm;

    // A session sits idle for minutes: three silent seconds (the probe default) drop it on any Wi-Fi power-save stall.
    const result = await connect({ ...options, keepalive: options.keepalive ?? forwardKeepalive });
    if (!result.ok) {
      this.#close(result.reason, result.detail);
      return this.#state;
    }

    const { client, failure } = result.connection;
    this.#client = client;
    this.#end = () => client.end();
    client.on("close", () => this.#close(failure() ?? "connection_lost"));
    // The error text (e.g. "Keepalive timeout") says why a link that was up went down.
    client.on("error", (err: Error) => this.#close(failure() ?? "connection_lost", err.message));

    const startup = options.ptyCommand !== undefined ? undefined : await typedLine(client, startupLine(options.cwd, options.command));
    const pty = { term: term.name, cols: term.cols, rows: term.rows };
    return new Promise<SessionState>((resolve) => {
      const open = (done: (err: Error | undefined, channel: ClientChannel) => void) =>
        options.ptyCommand !== undefined ? client.exec(options.ptyCommand, { pty }, done) : client.shell(pty, done);
      open(
        (err, channel) => {
          if (err) {
            this.#close("connection_lost", err.message);
            client.end();
            resolve(this.#state);
            return;
          }
          this.#channel = channel;
          channel.on("data", (chunk: Buffer) => this.emit("data", chunk));
          channel.stderr?.on("data", (chunk: Buffer) => this.emit("data", chunk));
          // The shell's exit status comes before the close: AGENT_QUIT_STATUS when its AI was quit.
          let status: number | null | undefined;
          channel.on("exit", (code: number | null) => { status = code; });
          channel.on("close", () => {
            this.#close(endedReason(status));
            client.end();
          });
          // One line so the shell lands in the repository before the command
          // runs; a failed cd must not leave the command running elsewhere.
          if (startup !== undefined) {
            channel.write(startup + "\n");
          }
          this.#transition({ kind: "ready" });
          resolve(this.#state);
        },
      );
    });
  }

  write(data: string): void {
    this.#channel?.write(data);
  }

  /** A command over this terminal's own connection, with no sign-in of its own: what it printed, or undefined while it is not up. */
  exec(command: string): Promise<string | undefined> {
    return this.#client && this.#state.kind === "ready" ? execOn(this.#client, command) : Promise.resolve(undefined);
  }

  /**
   * A command left running over this connection, what it prints handed on as it comes, `ended` once it stops (or never
   * started). Undefined while the session is not up. Gives back its stop.
   */
  follow(command: string, data: (chunk: string) => void, ended: () => void): (() => void) | undefined {
    const client = this.#client;
    if (!client || this.#state.kind !== "ready") return undefined;
    let stopped = false;
    let channel: ClientChannel | undefined;
    client.exec(command, (err, opened) => {
      if (err) return ended();
      channel = opened;
      if (stopped) return opened.close();
      opened.setEncoding("utf8");
      opened.on("data", data);
      opened.stderr.resume();
      opened.on("close", ended);
      opened.on("error", () => {});
    });
    return () => {
      stopped = true;
      // Ended there, not only let go here: an sshd may leave a command whose pipe closed running. (One that takes no
      // signals has the command's own ending: remoteWatchScript.)
      channel?.signal("KILL");
      channel?.close();
    };
  }

  resize(cols: number, rows: number): void {
    this.#channel?.setWindow(rows, cols, 0, 0);
  }

  close(reason: SessionCloseReason = "closed_by_user"): void {
    this.#close(reason);
    this.#end?.();
  }

  #close(reason: SessionCloseReason, detail?: string): void {
    this.#transition(
      detail === undefined ? { kind: "closed", reason } : { kind: "closed", reason, detail },
    );
  }

  #transition(next: SessionState): void {
    if (this.#state.kind === "closed") return;
    this.#state = next;
    this.emit("state", next);
  }
}
