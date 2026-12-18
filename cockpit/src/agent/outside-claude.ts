import { isConversationId } from "./agents.ts";
import { within } from "../read/sessions.ts";

/**
 * A Claude Code someone started in their own terminal on this PC, which neither Lepons nor the phone sees: Lepons moves
 * it in by itself (owner's call, 2026-12-19). Found with `claude agents --json` (documented: every live session, `pid`
 * and `status` while its process lives), which cannot tell a `claude -p` run from a typed one -- both read
 * "interactive", measured on 2.1.352. Claude's own ~/.claude/sessions/<pid>.json can (`entrypoint`: "cli" typed,
 * "sdk-cli" for -p), so a row is moved only when that file says "cli"; a file not there or changed moves nothing.
 * Neither says whether a background shell or task still runs (no such field, 2.1.352): the long quiet stands in.
 */
export interface SeenClaude {
  pid: number;
  sessionId: string;
  cwd: string;
  /** busy, waiting (a permission or a question) or idle (waiting for the person's next line). */
  status: string;
  /** Epoch ms. */
  startedAt: number;
  /** From its sessions/<pid>.json; absent: not read. */
  entrypoint?: string;
  /** When its conversation (projects/<slug>/<id>.jsonl) was last written, epoch ms. Absent: none yet (before its first message), or not read. */
  lastWrite?: number;
}

/** The live interactive rows of `claude agents --json`'s output; anything else around it, or no JSON at all, gives none. */
export function seenFromAgents(output: string): SeenClaude[] {
  const from = output.indexOf("[");
  const to = output.lastIndexOf("]");
  if (from < 0 || to < from) return [];
  let rows: unknown;
  try { rows = JSON.parse(output.slice(from, to + 1)); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const r = row as Record<string, unknown>;
    if (r?.["kind"] !== "interactive" || typeof r["pid"] !== "number" || typeof r["sessionId"] !== "string" || typeof r["cwd"] !== "string") return [];
    return [{ pid: r["pid"], sessionId: r["sessionId"], cwd: r["cwd"], status: String(r["status"] ?? ""), startedAt: Number(r["startedAt"] ?? 0) }];
  });
}

type Table = ReadonlyMap<number, { ppid: number; name: string }>;

/** `ps -A -o pid=,ppid=,comm=` or PROCESS_TABLE_WINDOWS's lines as a table. */
export function processTable(output: string): Map<number, { ppid: number; name: string }> {
  const table = new Map<number, { ppid: number; name: string }>();
  for (const line of output.split(/\r?\n/)) {
    const found = /^\s*(\d+)\s+(\d+)\s*(.*?)\s*$/.exec(line);
    if (found) table.set(Number(found[1]), { ppid: Number(found[2]), name: found[3]! });
  }
  return table;
}

/** This PC's process table on Windows, as processTable reads it. */
export const PROCESS_TABLE_WINDOWS = 'powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name | ForEach-Object { \\"$($_.ProcessId) $($_.ParentProcessId) $($_.Name)\\" }"';

/** A program's plain name: no folder, no login shell's "-", no ".exe", any case. */
const plainName = (name: string | undefined): string => (name ?? "").split(/[\\/]/).pop()!.replace(/^-/, "").replace(/\.exe$/i, "").toLowerCase();

/**
 * Whether `pid` runs under one of `roots` (this Lepons, its terminals) or under any Lepons or Electron program (another
 * Lepons, a development run). Undefined when the table does not hold it (gone, or the table unread).
 */
export function underLepons(pid: number, table: Table, roots: ReadonlySet<number>): boolean | undefined {
  if (!table.has(pid)) return undefined;
  const walked = new Set<number>();
  for (let at: number | undefined = pid; at !== undefined && at > 0 && !walked.has(at); at = table.get(at)?.ppid) {
    if (roots.has(at) || /^(lepons|electron)$/.test(plainName(table.get(at)?.name))) return true;
    walked.add(at);
  }
  return false;
}

const SHELLS = new Set(["cmd", "powershell", "pwsh", "bash", "wsl", "zsh", "fish", "sh", "dash", "ksh", "tcsh"]);
/** What a person's shell runs in: a terminal app, a login, Windows' console hosts, or Explorer (a console opened from Start or Win+R). */
const TERMINALS = new Set(["windowsterminal", "openconsole", "conhost", "explorer", "login", "terminal", "iterm2", "iterm"]);

/** An IDE's integrated terminal: VS Code and its forks (their Helper processes on macOS), JetBrains IDEs, Android Studio. */
const IDE = /^(code|code - insiders|cursor|windsurf)( helper.*)?$|^(idea|pycharm|webstorm|goland|clion|rider|phpstorm|rubymine|datagrip|rustrover|studio)(64)?$/;

/**
 * Who started `pid`: its parent a shell, and above the shells (npm's claude.cmd puts a cmd.exe between) the first other
 * program a terminal ("terminal") or an IDE ("ide"). Anything else -- an orchestrator, tmux, a node or python program,
 * sshd (someone else on a shared login), Lepons -- is "other". Undefined when the table does not hold it.
 */
export function startedFrom(pid: number, table: Table, roots: ReadonlySet<number>): "terminal" | "ide" | "other" | undefined {
  const lepons = underLepons(pid, table, roots);
  if (lepons !== false) return lepons === undefined ? undefined : "other";
  let at = table.get(table.get(pid)!.ppid);
  if (!SHELLS.has(plainName(at?.name))) return "other";
  const walked = new Set<number>();
  while (at !== undefined && SHELLS.has(plainName(at.name)) && !walked.has(at.ppid)) {
    walked.add(at.ppid);
    at = table.get(at.ppid);
  }
  const host = plainName(at?.name);
  return TERMINALS.has(host) ? "terminal" : IDE.test(host) ? "ide" : "other";
}

/** Shells a Claude runs its Bash in, a background one too; not cmd.exe, which wraps its MCP servers on Windows. */
const TOOL_SHELLS = new Set(["bash", "sh", "zsh", "fish", "pwsh", "powershell"]);

/** Whether a shell runs under `pid` (a background dev server, a long test): it would end with it. */
export const shellUnder = (pid: number, table: Table): boolean =>
  [...table.values()].some((child) => child.ppid === pid && TOOL_SHELLS.has(plainName(child.name)));

/** A person at an IDE is at the PC, and moving would cut the IDE's link: only while they are on the phone. */
export const mayMove = (from: ReturnType<typeof startedFrom>, phoneInFront: boolean): boolean =>
  from === "terminal" || (from === "ide" && phoneInFront);

/** A just-started session's grace: Lepons' own reports its conversation within it (SessionStart). */
const START_GRACE_MS = 10_000;
/** How long a conversation goes unwritten before it counts as left: the person may still be reading or typing. */
export const QUIET_MS = 10 * 60_000;
/** The same while the phone app is open in front: the person is on the phone, not at that terminal. */
export const QUIET_PHONE_MS = 20_000;

/**
 * The sessions to move now, all but who started them (startedFrom, asked after: it costs a process table).
 * `known`: the conversations Lepons' own sessions reported; `openFolders`: folders with a Lepons session open (one AI
 * per folder there; a session not reported yet is caught here too); `settled`: moved, given up on, or not a person's
 * -- never tried again; `idleBefore`: idle at the look before too; `phoneInFront`: the phone app is open and connected;
 * `pcIdleMs`: how long this PC has had no key or mouse input -- someone typing a next line in that terminal is at it.
 */
export function toMove(seen: readonly SeenClaude[], ctx: { known: ReadonlySet<string>; openFolders: readonly string[]; settled: ReadonlySet<string>; idleBefore: ReadonlySet<string>; phoneInFront: boolean; pcIdleMs: number; now: number }): SeenClaude[] {
  const quiet = ctx.phoneInFront ? QUIET_PHONE_MS : QUIET_MS;
  if (ctx.pcIdleMs < quiet) return [];
  return seen.filter((one) =>
    one.entrypoint === "cli" && one.lastWrite !== undefined && ctx.now - one.lastWrite >= quiet &&
    one.status === "idle" && ctx.idleBefore.has(one.sessionId) &&
    isConversationId(one.sessionId) && ctx.now - one.startedAt >= START_GRACE_MS &&
    !ctx.known.has(one.sessionId) && !ctx.settled.has(one.sessionId) && !ctx.openFolders.some((folder) => within(one.cwd, folder)));
}

/**
 * Ends a terminal's Claude gently, never while it works: before each step it is looked at again and left running
 * unless it is still that conversation, idle. POSIX: SIGINT, again, then SIGTERM. Windows: taskkill of its tree
 * without /F (which a console program refuses), then with it -- idle, its conversation is all on disk. A process that
 * outlives every step is given up on ("stuck"): nothing stronger, and the caller resumes nothing while it lives.
 */
export async function endGently(
  target: SeenClaude,
  windows: boolean,
  deps: {
    look(): Promise<SeenClaude | undefined>;
    alive(): Promise<boolean>;
    signal(step: "INT" | "TERM" | "close" | "force"): Promise<void>;
    wait(ms: number): Promise<void>;
  },
): Promise<"exited" | "busy" | "stuck"> {
  const steps = windows ? [["close", 2000], ["force", 5000]] as const : [["INT", 1500], ["INT", 1500], ["TERM", 5000]] as const;
  for (const [step, ms] of steps) {
    if (!(await deps.alive())) return "exited";
    const now = await deps.look();
    if (now?.sessionId !== target.sessionId || now.status !== "idle") return "busy";
    await deps.signal(step);
    for (let waited = 0; waited < ms; waited += 500) {
      await deps.wait(500);
      if (!(await deps.alive())) return "exited";
    }
  }
  return "stuck";
}
