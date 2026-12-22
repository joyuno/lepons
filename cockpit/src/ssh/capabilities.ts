import type { Client, ClientChannel } from "ssh2";

import { agents, type AgentKind } from "../agent/agents.ts";
import { agentPath } from "../agent/install.ts";
import { connect, type ConnectFailure, type ConnectOptions } from "./connect.ts";
import { posixQuote } from "../session/state.ts";
import { isWindowsUname } from "./windows.ts";

export interface NodeCapabilities {
  tmux: boolean;
  /** What `tmux -V` says, "tmux " off: "2.7", "3.2a". Undefined without one. */
  tmuxVersion?: string;
  /** The account home, where its agents keep the folders' session records. */
  home: string;
  /** Versions of the agents that machine already has. */
  agentVersions: Partial<Record<AgentKind, string>>;
  /** A Windows PC whose SSH login shell is Git Bash (see windows.ts). */
  windows: boolean;
  /** A Mac (`uname -s` Darwin), whose sessions each get a tmux server of their own (tmuxOf). Undefined when unread. */
  darwin?: boolean;
}

export type CapabilityResult =
  /**
   * `shellRead` false: connected, but the login shell never ran the probe to
   * the end -- an rc file that hangs or execs another program, or a shell
   * that does not take -lic. Then nothing absent means "not installed".
   */
  | { ok: true; capabilities: NodeCapabilities; shellRead: boolean }
  | { ok: false; reason: ConnectFailure; detail: string };

/**
 * Runs the way a session runs: an interactive login shell.
 *
 * Three separate mistakes were measured out of this one line.
 *
 * `exec` gives a non-interactive, non-login shell, which on macOS sources
 * neither ~/.zprofile nor ~/.zshrc. Probing there reported tmux missing on a
 * Mac that had it.
 *
 * `-lc` fixed tmux but not the agents: Homebrew is set up in ~/.zprofile, which
 * a login shell reads, while nvm is set up in ~/.zshrc, which only an
 * interactive one reads -- and that Mac's claude and codex live under nvm. So
 * both agents were reported missing on a machine that had both, which would
 * have triggered a needless install. `-i` is what a real session gets.
 *
 * The argument is single-quoted rather than JSON-quoted, because a
 * double-quoted argument is expanded by the *outer* shell first: every
 * $(command) ran there instead, and every $var arrived empty.
 *
 * stdin is closed because an interactive shell will otherwise wait on it.
 * Where the agents' installers put them is added to PATH (agentPath): a Mac's
 * zsh or Git Bash reads no rc file that adds ~/.local/bin.
 */
export function inLoginShell(script: string): string {
  return `"$SHELL" -lic ${posixQuote(`${agentPath}; ${script}`)} < /dev/null 2>/dev/null`;
}

// On a Windows PC (Git Bash) $HOME reads /c/Users/me; cygpath -m gives the
// C:/Users/me the operator knows, which every tool there accepts as well.
export const probeScript = [
  'echo "home:$(cygpath -m "$HOME" 2>/dev/null || echo "$HOME")"',
  'echo "os:$(uname -s)"',
  `command -v tmux >/dev/null 2>&1 && echo "tmux:yes" || echo "tmux:no"`,
  'echo "tmuxv:$(tmux -V 2>/dev/null)"',
  ...Object.values(agents).map(
    (agent) =>
      `v=$(${agent.versionCommand} 2>/dev/null | head -1) && [ -n "$v" ] && ` +
      `echo "${agent.kind}:$v" || echo "${agent.kind}:no"`,
  ),
].join("; ");

/**
 * What the command printed *and* whether it worked.
 *
 * Output alone cannot tell the two apart: a command that refuses its job and
 * says so on stderr looks exactly like one that succeeded quietly, and this
 * codebase already shipped a registration that failed on every launch for
 * precisely that reason. `undefined` means the machine was unreachable; a
 * non-zero `code` means it was reached and said no. `timeoutMs` gives up on
 * a command that never ends -- an rc file that waits or execs a shell -- and
 * reports it as `timedOut` with whatever it printed so far. `stdin`, when
 * given, is written to the command and then ended, so what reads it sees EOF.
 */
export async function runRemoteStatus(
  options: ConnectOptions,
  command: string,
  timeoutMs?: number,
  stdin?: string,
): Promise<{ code: number; output: string; timedOut?: boolean } | undefined> {
  const result = await connect(options);
  if (!result.ok) return undefined;
  return execStatus(result.connection.client, command, timeoutMs, stdin);
}

/** runRemoteStatus on a connection already made, for a caller that needs to know why connecting failed; ends it unless `keepOpen`. */
export async function execStatus(
  client: Client,
  command: string,
  timeoutMs?: number,
  stdin?: string,
  keepOpen = false,
): Promise<{ code: number; output: string; timedOut?: boolean }> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<{ code: number; output: string; timedOut?: boolean }>((resolve) => {
      client.exec(command, (err, stream) => {
        if (err) {
          // The channel never opened, so the command did not run. Reporting
          // that as a success is the mistake this function exists to stop.
          resolve({ code: 1, output: "" });
          return;
        }
        // Decoded as streams: a character split across two packets is one
        // character, where decoding each chunk alone made it two U+FFFDs.
        let output = "";
        const collect = (chunk: string) => {
          output += chunk;
        };
        stream.setEncoding("utf8");
        stream.stderr?.setEncoding("utf8");
        stream.on("data", collect);
        stream.stderr?.on("data", collect);
        if (timeoutMs !== undefined) timer = setTimeout(() => resolve({ code: 1, output, timedOut: true }), timeoutMs);
        // A signalled command reports a null code; that is not a success.
        stream.on("close", (code: number | null) => resolve({ code: code ?? 1, output }));
        if (stdin !== undefined) stream.end(stdin);
      });
      // ssh2 throws "Not connected" on a session that dropped: a failed command, said why.
    }).catch((error: unknown) => ({ code: 1, output: error instanceof Error ? error.message : String(error) }));
  } finally {
    clearTimeout(timer);
    if (!keepOpen) client.end();
  }
}

/**
 * The output only. Callers that read a command's printout rather than its
 * verdict -- a probe, a listing -- want this; anything that asks a machine to
 * *change* something wants runRemoteStatus, or a refusal reads as a success.
 */
export async function runRemote(
  options: ConnectOptions,
  command: string,
): Promise<string | undefined> {
  return (await runRemoteStatus(options, command))?.output;
}

/**
 * A command in a pseudo-terminal nobody sees, for one that talks only to a
 * terminal -- a sign-in waiting for a pasted code. Wide, so a long address
 * is not wrapped. The connection ends with the command; `end` ends both.
 * Undefined when the PC cannot be reached. `pty` false: no terminal at all,
 * its output still as it comes (an installer sudo must not be able to ask in).
 */
export async function execInPty(
  options: ConnectOptions,
  command: string,
  pty = true,
): Promise<{ channel: ClientChannel; end(): void } | undefined> {
  const result = await connect(options);
  if (!result.ok) return undefined;
  const { client } = result.connection;
  return new Promise((resolve) => {
    client.exec(command, pty ? { pty: { term: "xterm-256color", cols: 400, rows: 40 } } : {}, (err, channel) => {
      if (err) {
        client.end();
        resolve(undefined);
        return;
      }
      channel.on("close", () => client.end());
      resolve({ channel, end: () => client.end() });
    });
  });
}

function readVersions(output: string): Partial<Record<AgentKind, string>> {
  const found: Partial<Record<AgentKind, string>> = {};
  for (const agent of Object.values(agents)) {
    const value = new RegExp(`^${agent.kind}:(.+)$`, "m").exec(output)?.[1]?.trim();
    if (value !== undefined && value !== "no") found[agent.kind] = value;
  }
  return found;
}

/** The version in `tmux -V`'s reply ("tmux 2.7"), the probe's `tmuxv:` line included; undefined when none is there. */
export function readTmuxVersion(output: string): string | undefined {
  return /^(?:tmuxv:)?tmux (\S+)\s*$/m.exec(output)?.[1];
}

/** Whether the probe's `os:` line (`uname -s`) says a Mac; undefined when there is none. */
export function readDarwin(output: string): boolean | undefined {
  const os = /^os:(\S+)/m.exec(output)?.[1];
  return os === undefined ? undefined : os === "Darwin";
}

/**
 * Asks of each PC's tmux version (`read`), one at a time per PC: panes opening together share one. `changed` hears
 * each version read, to keep; `unread` is a PC whose last ask gave none, not to be waited on again.
 */
export function tmuxVersions(read: (id: string) => Promise<string | undefined>, changed: (id: string, version: string) => void) {
  const pending = new Map<string, Promise<string | undefined>>();
  const unread = new Set<string>();
  return {
    unread: (id: string) => unread.has(id),
    ask(id: string): Promise<string | undefined> {
      const asking = pending.get(id);
      if (asking) return asking;
      const asked = read(id).catch(() => undefined).then((version) => {
        pending.delete(id);
        if (version === undefined) unread.add(id);
        else {
          unread.delete(id);
          changed(id, version);
        }
        return version;
      });
      pending.set(id, asked);
      return asked;
    },
  };
}

/** Long enough for a slow rc file (nvm, conda), short enough that adding a PC never hangs. */
export const probeTimeoutMs = 20_000;

/**
 * Reads the probe's printout. Each marker is matched on its own, so rc noise
 * around them does not matter. A missing `os:` line or agent marker means
 * the probe never ran to the end, so `shellRead` is false.
 */
export function readProbe(output: string): { capabilities: NodeCapabilities; shellRead: boolean } {
  const tmuxVersion = readTmuxVersion(output);
  const darwin = readDarwin(output);
  return {
    capabilities: {
      tmux: /tmux:yes/.test(output),
      ...(tmuxVersion !== undefined ? { tmuxVersion } : {}),
      home: /home:(.+)/.exec(output)?.[1]?.trim() ?? "",
      agentVersions: readVersions(output),
      windows: isWindowsUname(/os:(.*)/.exec(output)?.[1] ?? ""),
      ...(darwin !== undefined ? { darwin } : {}),
    },
    shellRead: /^os:\S/m.test(output) && Object.values(agents).every((agent) => new RegExp(`^${agent.kind}:`, "m").test(output)),
  };
}

/**
 * Finds out what a node can do, rather than making the operator declare it.
 *
 * tmux decides whether idle disconnection is safe: without it, closing an idle
 * session kills whatever was running. A missing agent is answerable -- the
 * cockpit can install it -- so it is reported rather than treated as a failure
 * to connect.
 */
export async function probeCapabilities(options: ConnectOptions): Promise<CapabilityResult> {
  const result = await connect(options);
  if (!result.ok) {
    return { ok: false, reason: result.reason, detail: result.detail };
  }
  result.connection.client.end();

  const output = (await runRemoteStatus(options, inLoginShell(probeScript), probeTimeoutMs))?.output ?? "";
  return { ok: true, ...readProbe(output) };
}
