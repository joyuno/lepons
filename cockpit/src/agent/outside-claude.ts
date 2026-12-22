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

/**
 * A Windows command line (Win32_Process.CommandLine) as its words, as the C runtime splits it: double quotes group;
 * backslashes are literal unless before a quote, where 2n of them are n and the quote groups, 2n+1 are n and a quote.
 */
export function commandWords(line: string): string[] {
  const words: string[] = [];
  let word: string | undefined;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "\\") {
      let n = 1;
      while (line[i + n] === "\\") n++;
      const beforeQuote = line[i + n] === '"';
      word = (word ?? "") + "\\".repeat(beforeQuote ? n >> 1 : n);
      if (beforeQuote && n % 2 === 1) { word += '"'; i += n; } else i += n - 1;
    }
    else if (c === '"') { quoted = !quoted; word ??= ""; }
    else if (/\s/.test(c) && !quoted) { if (word !== undefined) words.push(word); word = undefined; }
    else word = (word ?? "") + c;
  }
  if (word !== undefined) words.push(word);
  return words;
}

/** The options a terminal's claude keeps in its Claude Code tab, and how many values each takes ("many": up to the next option). From `claude --help`, 2.1.353. */
const CARRIED: Readonly<Record<string, 0 | 1 | "many">> = {
  "--permission-mode": 1, "--allow-dangerously-skip-permissions": 0, "--model": 1, "--fallback-model": 1, "--effort": 1,
  "--agent": 1, "--agents": 1, "--append-system-prompt": 1, "--system-prompt": 1, "--setting-sources": 1, "--autocompact": 1,
  "--plugin-dir": 1, "--add-dir": "many", "--mcp-config": "many", "--allowedTools": "many", "--allowed-tools": "many",
  "--disallowedTools": "many", "--disallowed-tools": "many", "--tools": "many", "--strict-mcp-config": 0, "--verbose": 0,
  "--ide": 0, "--chrome": 0, "--no-chrome": 0, "--brief": 0, "--disable-slash-commands": 0, "--safe-mode": 0,
  "--restricted": 0, "--ax-screen-reader": 0,
};

/**
 * What a terminal's claude was started with that its Claude Code tab starts with too: permissions, model, effort,
 * tools, folders, MCP servers, prompts. Not which conversation (the move resumes it), its name, or --settings
 * (Lepons' own carries the status line and the cards; Claude takes one). `bypass`: --dangerously-skip-permissions,
 * which the launch adds itself. A value cmd.exe cannot carry (`"`, `%`, `!`, a line break) drops its option.
 * Undefined when the words are not a claude's.
 */
export function carriedFlags(words: readonly string[]): { flags: string[]; bypass: boolean } | undefined {
  const at = words.findIndex((word) => /^(claude(\.cmd)?|cli\.m?js)$/.test(plainName(word)));
  if (at < 0) return undefined;
  const flags: string[] = [];
  let bypass = false;
  for (let i = at + 1; i < words.length; i++) {
    const word = words[i]!;
    const eq = word.startsWith("--") ? word.indexOf("=") : -1;
    const name = eq < 0 ? word : word.slice(0, eq);
    if (name === "--dangerously-skip-permissions") { bypass = true; continue; }
    const arity = CARRIED[name];
    if (arity === undefined) continue;
    const values = eq < 0 ? [] : [word.slice(eq + 1)];
    while (eq < 0 && arity !== 0 && i + 1 < words.length && !words[i + 1]!.startsWith("-") && (arity === "many" || values.length === 0)) values.push(words[++i]!);
    if ((arity === 0) !== (values.length === 0) || values.some((value) => /["%!\r\n]/.test(value))) continue;
    flags.push(name, ...values);
  }
  return { flags, bypass };
}

/** A just-started session's grace: Lepons' own reports its conversation within it (SessionStart). */
const START_GRACE_MS = 10_000;
/** How long a conversation goes unwritten before Lepons, starting up, counts its terminal Claude as left. */
export const START_QUIET_MS = 60_000;

/**
 * The sessions to move when Lepons starts, all but who started them (startedFrom, asked after: it costs a process table).
 * `known`: the conversations Lepons' own sessions reported; `openFolders`: folders with a Lepons session open (one AI
 * per folder there); `idleBefore`: idle at the first of the two looks too.
 */
export function atStartToMove(seen: readonly SeenClaude[], ctx: { known: ReadonlySet<string>; openFolders: readonly string[]; idleBefore: ReadonlySet<string>; now: number }): SeenClaude[] {
  return seen.filter((one) =>
    one.entrypoint === "cli" && one.lastWrite !== undefined && ctx.now - one.lastWrite >= START_QUIET_MS &&
    one.status === "idle" && ctx.idleBefore.has(one.sessionId) &&
    isConversationId(one.sessionId) && ctx.now - one.startedAt >= START_GRACE_MS &&
    !ctx.known.has(one.sessionId) && !ctx.openFolders.some((folder) => within(one.cwd, folder)));
}

/**
 * How many Claudes run in `one`'s very folder, itself included. A folder has one AI tab, so of several only one could
 * move and the others would just be ended: with more than one, all are left to the person who runs them so.
 */
export const together = (one: SeenClaude, seen: readonly SeenClaude[]): number =>
  seen.filter((other) => within(other.cwd, one.cwd) && within(one.cwd, other.cwd)).length;

/** How long after Lepons' window closed a claude it took down may still write its conversation's last line. */
export const CLOSING_MS = 10_000;

/** Whether a conversation's file is a person's own run (not `claude -p` or an SDK's) started in this very folder. */
function typedIn(text: string, folder: string): boolean {
  for (const line of text.split("\n")) {
    if (!line.includes('"cwd":')) continue;
    try {
      const { cwd, entrypoint } = JSON.parse(line) as { cwd?: unknown; entrypoint?: unknown };
      if (typeof cwd === "string") return entrypoint === "cli" && within(cwd, folder) && within(folder, cwd);
    } catch { /* a line cut short */ }
  }
  return false;
}

/**
 * The conversation Lepons' closing cut off in a terminal of this folder: its claude, ended with the terminal, writes its
 * last line (cost-state) as it goes, moments after the window closed (`closedAt`: layout.json's last write). `talks`: the
 * conversations in the folder's slug, which other folders may share (Korean names of one length), so each is judged by the
 * folder it says it ran in; `live`: those a claude still runs, another terminal's. Of several none is said: whose is not known.
 */
export function cutOffTalk(folder: string, talks: ReadonlyArray<{ id: string; at: number; text: string }>, closedAt: number, live: ReadonlySet<string>): string | undefined {
  const cut = talks.filter((talk) => talk.at >= closedAt && talk.at <= closedAt + CLOSING_MS && isConversationId(talk.id) && !live.has(talk.id) && typedIn(talk.text, folder));
  return cut.length === 1 ? cut[0]!.id : undefined;
}

/**
 * The Lepons terminal tab a `claude` was typed in: the tab key of the first ancestor of `pid` that is a tab's shell
 * (`tabs`: shell pid -> tab session key). Undefined when none is (another terminal's), or the table does not hold it.
 * `pid` itself is never a tab: the claude is not the shell.
 */
export function terminalTabOf(pid: number, table: Table, tabs: ReadonlyMap<number, string>): string | undefined {
  if (!table.has(pid)) return undefined;
  const walked = new Set<number>([pid]);
  for (let at = table.get(pid)?.ppid; at !== undefined && at > 0 && !walked.has(at); at = table.get(at)?.ppid) {
    const tab = tabs.get(at);
    if (tab !== undefined) return tab;
    walked.add(at);
  }
  return undefined;
}

/** How long a tab's person must have left the keyboard alone before its claude is moved: they may be about to type again. */
export const TAB_QUIET_MS = 3_000;

/**
 * Whether a `claude` typed in a Lepons terminal tab moves to that tab's Claude Code tab now, waits for a better moment,
 * or never does (not a person's typed run, or no conversation id to resume). `typed`: when the tab last got a key and
 * its last Enter (epoch ms; absent: none). Left untouched since it started, it moves at once; once typed in, only with
 * no line half-typed, a quiet {@link TAB_QUIET_MS}, and idle at the look before too.
 */
export function tabToMove(one: SeenClaude, typed: { lastInputAt?: number; lastEnterAt?: number }, ctx: { idleBefore: ReadonlySet<string>; now: number }): "now" | "wait" | "never" {
  if (one.entrypoint !== "cli" || !isConversationId(one.sessionId)) return "never";
  if (one.status !== "idle") return "wait";
  const input = typed.lastInputAt;
  if (input === undefined || input <= one.startedAt) return "now";
  return input > (typed.lastEnterAt ?? 0) || ctx.now - input < TAB_QUIET_MS || !ctx.idleBefore.has(one.sessionId) ? "wait" : "now";
}

/**
 * A tab's claude that "wait"s only for the person's quiet (idle, no line half-typed) will be movable shortly with no
 * further event: one follow-up look is due after {@link TAB_QUIET_MS}. Busy, or a line pending, comes with its own event (output, Enter).
 */
export const tabFollowUp = (one: SeenClaude, typed: { lastInputAt?: number; lastEnterAt?: number }): boolean =>
  one.status === "idle" && (typed.lastInputAt ?? 0) <= (typed.lastEnterAt ?? 0);

/** A watch on a tab may end on a look that found no claude only once the claude had time to show (a cold start loads MCP servers and plugins). */
export const WATCH_GRACE_MS = 10_000;

/** Windows' own console host: every console program has one, and it is nobody's work. */
const CONSOLE_HOSTS = new Set(["conhost", "openconsole"]);

/**
 * Whether anything runs in a tab's shell (`shell`: its pid) besides `except` and what it runs under: closing the tab
 * would end it. A shell opened inside that shell counts by what else it runs, not for itself. Under `except`: shellUnder.
 */
export function othersIn(shell: number, table: Table, except?: number): boolean {
  const own = new Set<number>();
  let at = except;
  for (; at !== undefined && at !== shell && !own.has(at); at = table.get(at)?.ppid) own.add(at);
  if (at !== shell) own.clear(); // not in this shell at all: what it runs under is not either
  return [...table].some(([pid, child]) => (child.ppid === shell || (own.has(child.ppid) && child.ppid !== except)) && !own.has(pid) && !CONSOLE_HOSTS.has(plainName(child.name)));
}

/**
 * What a terminal tab's claude does about its folder's own tab, one AI per folder there. `main`: what that tab holds
 * (absent: closed, or it is the tab the claude was typed in): `bare`, a shell with nothing running; `claude`, its live one; `quiet`,
 * nobody is typing there and that claude may be started again now; neither, another AI. "move": it takes the tab. "merge": both are on one conversation
 * (it was /resume'd here), so the tab goes on with it. "wait": either of these, once that tab is quiet. "show": nothing was said
 * to this one yet and the folder has its Claude, so that is where the person goes. "taken": two talks, both stay.
 */
export function folderTab(one: SeenClaude, untouched: boolean, main?: { bare: boolean; claude?: SeenClaude; quiet: boolean }): "move" | "merge" | "wait" | "show" | "taken" {
  if (!main) return "move";
  if (main.bare) return main.quiet ? "move" : "wait";
  if (!main.claude) return "taken";
  if (main.claude.sessionId === one.sessionId) return main.quiet ? "merge" : "wait";
  return untouched && one.lastWrite === undefined ? "show" : "taken";
}

/** What a tab's claude is resumed by: its conversation once one is written, else nothing (a fresh Claude Code tab). */
export const tabResume = (one: SeenClaude): string | undefined => (one.lastWrite !== undefined ? one.sessionId : undefined);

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
