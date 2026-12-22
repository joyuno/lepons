import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

import { atStartToMove, carriedFlags, commandWords, cutOffTalk, endGently, folderTab, othersIn, PROCESS_TABLE_WINDOWS, processTable, seenFromAgents, START_QUIET_MS, shellUnder, startedFrom, tabFollowUp, tabResume, tabToMove, terminalTabOf, together, underLepons, type SeenClaude } from "./outside-claude.ts";
import { mentionsClaude } from "../shared/claude-line.ts";

const ID = "0f0e0d0c-0b0a-4909-8807-060504030201";
const OTHER = "11111111-2222-4333-8444-555555555555";
const NOW = 1_800_000_000_000;
const seen = (o: Partial<SeenClaude> = {}): SeenClaude =>
  ({ pid: 42, sessionId: ID, cwd: "C:\\Users\\me\\work", status: "idle", startedAt: NOW - 3_600_000, entrypoint: "cli", lastWrite: NOW - START_QUIET_MS, ...o });
const ctx = (o: Partial<Parameters<typeof atStartToMove>[1]> = {}) =>
  ({ known: new Set<string>(), openFolders: [] as string[], idleBefore: new Set([ID]), now: NOW, ...o });

test("agents --json, as the CLI prints it (indented): live interactive rows with a pid; background rows, noise and broken JSON give nothing", () => {
  const json = JSON.stringify([
    { id: "bg1", cwd: "/w", kind: "background", startedAt: 1, sessionId: OTHER, state: "blocked" },
    { pid: 42, cwd: "/w", kind: "interactive", startedAt: 5, sessionId: ID, name: "x", status: "idle" },
    { cwd: "/w", kind: "interactive", startedAt: 5, sessionId: OTHER },
  ], null, 2);
  assert.deepEqual(seenFromAgents(`warning: something\n${json}\n`), [{ pid: 42, sessionId: ID, cwd: "/w", status: "idle", startedAt: 5 }]);
  assert.deepEqual(seenFromAgents("error: unknown command 'agents'"), []);
  assert.deepEqual(seenFromAgents("[{broken"), []);
  assert.deepEqual(seenFromAgents(""), []);
});

test("at start: idle at both looks and a conversation unwritten for 60 s is moved; 59 s is not", () => {
  assert.deepEqual(atStartToMove([seen()], ctx()), [seen()]);
  assert.deepEqual(atStartToMove([seen({ lastWrite: NOW - START_QUIET_MS + 1000 })], ctx()), []);
});

test("at start: not idle at the first look, working, a bad id, no conversation yet, or just started is left", () => {
  assert.deepEqual(atStartToMove([seen()], ctx({ idleBefore: new Set() })), []);
  assert.deepEqual(atStartToMove([seen({ status: "busy" })], ctx()), []);
  assert.deepEqual(atStartToMove([seen({ sessionId: "not-an-id" })], ctx()), []);
  assert.deepEqual(atStartToMove([seen({ lastWrite: undefined })], ctx()), []);
  assert.deepEqual(atStartToMove([seen({ startedAt: NOW - 5_000 })], ctx()), []);
});

test("at start: only the CLI's own interactive run: -p (sdk-cli), IDE, SDK, or an entrypoint not read are skipped", () => {
  for (const entrypoint of ["sdk-cli", "sdk-ts", "claude-vscode", undefined]) assert.deepEqual(atStartToMove([seen({ entrypoint })], ctx()), [], String(entrypoint));
});

test("at start: Lepons' own, its open folders (and under them, any case on Windows) are left alone", () => {
  assert.deepEqual(atStartToMove([seen()], ctx({ known: new Set([ID]) })), []);
  assert.deepEqual(atStartToMove([seen()], ctx({ openFolders: ["c:/users/ME/work"] })), []);
  assert.deepEqual(atStartToMove([seen({ cwd: "C:\\Users\\me\\work\\sub" })], ctx({ openFolders: ["C:/Users/me/work"] })), []);
  assert.deepEqual(atStartToMove([seen({ cwd: "/home/me/workshop" })], ctx({ openFolders: ["/home/me/work"] })).length, 1);
});

test("several claudes in one folder are counted, its subfolders' and others' not", () => {
  const all = [seen(), seen({ pid: 43, sessionId: OTHER, status: "busy", cwd: "c:/users/ME/work" }), seen({ pid: 44, cwd: "C:\\Users\\me\\work\\sub" }), seen({ pid: 45, cwd: "C:\\Users\\me" })];
  assert.equal(together(all[0]!, all), 2);
  assert.equal(together(all[2]!, all), 1);
});

test("the talk Lepons' closing cut off: written just after it closed, by no claude still running, and only one", () => {
  const none = new Set<string>();
  const talk = (id: string, at: number, cwd = "C:\\Users\\me\\회계", entrypoint = "cli") => ({ id, at, text: `{"type":"mode"}\n${JSON.stringify({ type: "user", cwd, entrypoint })}\n{"type":"cost-state"}\n` });
  const cut = (talks: Parameters<typeof cutOffTalk>[1], live: ReadonlySet<string> = none) => cutOffTalk("C:/Users/me/회계", talks, NOW, live);
  assert.equal(cut([talk(ID, NOW + 52), talk(OTHER, NOW - 5_000)]), ID);
  assert.equal(cut([talk(ID, NOW - 1)]), undefined, "ended before");
  assert.equal(cut([talk(ID, NOW + 60_000)]), undefined, "used since, elsewhere");
  assert.equal(cut([talk(ID, NOW + 52)], new Set([ID])), undefined, "another terminal's, still up");
  assert.equal(cut([talk(ID, NOW + 52), talk(OTHER, NOW + 60)]), undefined);
  assert.equal(cut([talk("agent-1", NOW + 52)]), undefined);
  assert.equal(cut([talk(ID, NOW + 52, "C:\\Users\\me\\인사")]), undefined, "another folder of the same slug");
  assert.equal(cut([talk(ID, NOW + 52, "C:\\Users\\me\\인사"), talk(OTHER, NOW + 60)]), OTHER);
  assert.equal(cut([talk(ID, NOW + 52, undefined, "sdk-cli")]), undefined, "claude -p");
  assert.equal(cut([{ id: ID, at: NOW + 52, text: "" }]), undefined);
});

test("a line that runs claude: the word as a command, also after a separator, npx, .cmd or .exe; not part of another word", () => {
  for (const line of ["claude", "  claude -c", "npx claude", "cd x && claude", "claude.cmd", "claude mcp add foo", "a;claude", "(claude", "C:\\work>claude --resume", "PS C:\\work> claude"]) assert.equal(mentionsClaude(line), true, line);
  for (const line of ["claudette", "echo myclaude", "ls", "", "cd claude-code"]) assert.equal(mentionsClaude(line), false, line);
});

test("a shell under it (background Bash) holds it off; cmd.exe (MCP servers' wrapper) and other children do not", () => {
  const procs = processTable(["42 40 claude.exe", "43 42 cmd.exe", "44 42 aside.exe", "50 49 claude.exe", "51 50 cmd.exe", "52 50 bash.exe", "60 59 claude", "61 60 /bin/zsh", "70 69 claude.exe", "71 70 powershell.exe"].join("\n"));
  assert.equal(shellUnder(42, procs), false);
  assert.equal(shellUnder(50, procs), true);
  assert.equal(shellUnder(60, procs), true);
  assert.equal(shellUnder(70, procs), true);
});

const table = processTable([
  "42 40 claude.exe", "40 30 cmd.exe", "30 1 explorer.exe",
  "50 49 claude.exe", "49 48 pwsh.exe", "48 1 WindowsTerminal.exe",
  "60 61 claude", "61 62 -zsh", "62 63 login", "63 1 Terminal",
  "70 71 claude", "71 72 /bin/bash", "72 73 /bin/zsh", "73 1 /Applications/iTerm.app/Contents/MacOS/iTerm2",
  "80 81 claude.exe", "81 82 cmd.exe", "82 1 Lepons.exe",
  "90 91 claude.exe", "91 1 electron.exe",
  "100 101 claude.exe", "101 1 node.exe",
  "110 111 claude", "111 112 bash", "112 1 python3",
  "120 121 claude.exe", "121 122 powershell.exe", "122 1 Code.exe",
  "130 131 claude", "131 132 bash", "132 1 sshd",
  // npm's claude.cmd: node < cmd < the person's shell.
  "140 141 node.exe", "141 142 cmd.exe", "142 143 pwsh.exe", "143 1 WindowsTerminal.exe",
  "150 151 node.exe", "151 152 cmd.exe", "152 153 powershell.exe", "153 1 node.exe",
  "160 161 claude", "161 162 bash", "162 163 bash", "163 1 tmux: server",
  "170 171 claude", "171 172 bash", "172 173 zsh", "173 1 Terminal",
  "180 181 node.exe", "181 182 cmd.exe", "182 183 powershell.exe", "183 1 Code.exe",
  "190 191 claude", "191 192 zsh", "192 1 /Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)",
  "200 201 claude.exe", "201 202 cmd.exe", "202 1 explorer.exe",
  "210 211 claude", "211 212 bash", "212 1 codex",
  "7 7 x",
].join("\r\n"));

test("Lepons' own: under it, one of its terminals, or any Lepons or Electron program", () => {
  assert.equal(underLepons(42, table, new Set([30])), true);
  assert.equal(underLepons(42, table, new Set([40])), true);
  assert.equal(underLepons(50, table, new Set([30])), false);
  assert.equal(underLepons(80, table, new Set()), true);
  assert.equal(underLepons(90, table, new Set()), true);
  // A loop in the table ends the walk.
  assert.equal(underLepons(7, table, new Set([30])), false);
  assert.equal(underLepons(99, table, new Set()), undefined);
});

test("typed in a terminal: shells (however nested, npm's claude.cmd too) up to Windows Terminal, a console from Start, Terminal, iTerm", () => {
  for (const pid of [42, 50, 60, 70, 140, 170, 200]) assert.equal(startedFrom(pid, table, new Set()), "terminal", String(pid));
});

test("an IDE's terminal (VS Code on Windows or macOS) is told apart", () => {
  for (const pid of [120, 180, 190]) assert.equal(startedFrom(pid, table, new Set()), "ide", String(pid));
});

test("anything else is other: Lepons, an orchestrator above the shells (claude.cmd under node too), tmux, node, python, sshd, codex", () => {
  for (const pid of [80, 90, 100, 110, 130, 150, 160, 210]) assert.equal(startedFrom(pid, table, new Set()), "other", String(pid));
  assert.equal(startedFrom(42, table, new Set([40])), "other");
  assert.equal(startedFrom(99, table, new Set()), undefined);
  assert.equal(startedFrom(42, new Map(), new Set()), undefined);
});

test("a claude typed in a Lepons terminal tab: the tab of the first ancestor that is a tab's shell; none under another terminal, missing, or in a loop", () => {
  const procs = processTable(["30 20 claude.exe", "20 10 cmd.exe", "10 1 pwsh.exe", "50 49 claude.exe", "49 1 WindowsTerminal.exe", "7 8 x", "8 7 y"].join("\n"));
  const tabs = new Map([[10, "n::r::terminal"]]);
  assert.equal(terminalTabOf(30, procs, tabs), "n::r::terminal");
  assert.equal(terminalTabOf(50, procs, tabs), undefined);
  assert.equal(terminalTabOf(99, procs, tabs), undefined);
  assert.equal(terminalTabOf(7, procs, new Map([[99, "t"]])), undefined);
  assert.equal(terminalTabOf(10, procs, tabs), undefined, "the claude is never the shell itself");
});

test("a tab's claude: never when not typed or not a conversation; waits while working, a line is pending, the person just typed, or it was not idle before; else now", () => {
  const typedAt = NOW - 60_000;
  const go = (o: Partial<SeenClaude>, typed: Parameters<typeof tabToMove>[1], idleBefore = new Set([ID])) => tabToMove(seen(o), typed, { idleBefore, now: NOW });
  assert.equal(go({ entrypoint: "sdk-cli" }, {}), "never");
  assert.equal(go({ sessionId: "not-an-id" }, {}), "never");
  assert.equal(go({ status: "busy" }, {}), "wait");
  assert.equal(go({}, { lastInputAt: seen().startedAt - 1 }, new Set()), "now");
  assert.equal(go({}, {}, new Set()), "now");
  assert.equal(go({}, { lastInputAt: typedAt, lastEnterAt: typedAt - 1000 }), "wait");
  assert.equal(go({}, { lastInputAt: NOW - 1000, lastEnterAt: NOW - 1000 }), "wait");
  assert.equal(go({}, { lastInputAt: NOW - 5000, lastEnterAt: NOW - 5000 }, new Set()), "wait");
  assert.equal(go({}, { lastInputAt: NOW - 5000, lastEnterAt: NOW - 5000 }), "now");
});

test("a follow-up look is due only for an idle claude with no line half-typed", () => {
  assert.equal(tabFollowUp(seen(), { lastInputAt: NOW - 1000, lastEnterAt: NOW - 1000 }), true);
  assert.equal(tabFollowUp(seen(), { lastInputAt: NOW - 1000, lastEnterAt: NOW - 5000 }), false);
  assert.equal(tabFollowUp(seen({ status: "busy" }), { lastInputAt: 1, lastEnterAt: 1 }), false);
});

test("what else runs in a tab's shell: not the claude, what it runs under, or a console host", () => {
  const procs = processTable(["10 1 cmd.exe", "11 10 conhost.exe", "20 10 cmd.exe", "30 20 claude.exe", "31 30 node.exe"].join("\n"));
  assert.equal(othersIn(10, procs, 30), false);
  assert.equal(othersIn(10, procs), true);
  assert.equal(othersIn(20, procs, 30), false);
  assert.equal(othersIn(10, new Map([...procs, [40, { ppid: 10, name: "node.exe" }]]), 30), true);
  assert.equal(othersIn(10, new Map([...procs, [41, { ppid: 20, name: "node.exe" }]]), 30), true, "a dev server in a shell opened inside the tab's");
  const ended = new Map([...procs].filter(([pid]) => pid !== 30 && pid !== 31));
  assert.equal(othersIn(10, new Map([...ended, [30, procs.get(30)!]]), 30), false, "ended, its row put back: the shell it was typed in is idle");
  assert.equal(othersIn(10, new Map([...ended, [30, procs.get(30)!], [50, { ppid: 20, name: "deploy.exe" }]]), 30), true, "claude; deploy: the next command");
  assert.equal(othersIn(99, procs), false);
  const two = processTable(["5 1 Lepons.exe", "10 5 cmd.exe", "30 10 claude.exe", "60 5 cmd.exe"].join("\n"));
  assert.equal(othersIn(60, two, 30), false, "another tab's idle shell, the claude not in it");
});

test("a tab's claude and its folder's own tab: closed or a bare shell is taken over, one conversation is not run twice, two talks both stay", () => {
  const other = seen({ pid: 77, sessionId: OTHER });
  const fresh = seen({ lastWrite: undefined });
  assert.equal(folderTab(seen(), false), "move");
  assert.equal(folderTab(seen(), false, { bare: true, quiet: true }), "move");
  assert.equal(folderTab(seen(), false, { bare: true, quiet: false }), "wait", "a line half-typed there");
  assert.equal(folderTab(seen(), false, { bare: false, quiet: true }), "taken", "a Codex");
  assert.equal(folderTab(fresh, true, { bare: false, quiet: true }), "taken", "a Codex, for a fresh one too");
  assert.equal(folderTab(seen(), false, { bare: false, claude: seen({ pid: 77 }), quiet: true }), "merge");
  assert.equal(folderTab(seen(), false, { bare: false, claude: seen({ pid: 77 }), quiet: false }), "wait");
  assert.equal(folderTab(fresh, true, { bare: false, claude: other, quiet: false }), "show");
  assert.equal(folderTab(fresh, false, { bare: false, claude: other, quiet: true }), "taken", "typed in already");
  assert.equal(folderTab(seen(), true, { bare: false, claude: other, quiet: true }), "taken", "claude --resume of another talk");
});

test("a tab's claude resumes its conversation only once one is written", () => {
  assert.equal(tabResume(seen()), ID);
  assert.equal(tabResume(seen({ lastWrite: undefined })), undefined);
});

test("this PC's process table on Windows reads as a table", { skip: process.platform !== "win32" }, () => {
  const read = processTable(execFileSync(PROCESS_TABLE_WINDOWS, { encoding: "utf8", shell: "cmd.exe", windowsHide: true }));
  assert.equal(read.get(process.pid)?.ppid !== undefined, true);
  assert.match(read.get(process.pid)!.name, /node/i);
});

/** A fake process: looks and liveness scripted, every signal written down. */
function fake(looks: Array<SeenClaude | undefined>, diesAfter: string | undefined) {
  const sent: string[] = [];
  let dead = false;
  return {
    sent,
    deps: {
      look: async () => looks.length > 1 ? looks.shift() : looks[0],
      alive: async () => !dead,
      signal: async (step: string) => { sent.push(step); if (step === diesAfter) dead = true; },
      wait: async () => undefined,
    },
  };
}

test("ending: POSIX tries SIGINT twice, then SIGTERM; exits on the first that works", async () => {
  const once = fake([seen()], "INT");
  assert.equal(await endGently(seen(), false, once.deps), "exited");
  assert.deepEqual(once.sent, ["INT"]);
  const late = fake([seen()], "TERM");
  assert.equal(await endGently(seen(), false, late.deps), "exited");
  assert.deepEqual(late.sent, ["INT", "INT", "TERM"]);
});

test("ending: Windows asks the tree to close first, then ends it", async () => {
  const run = fake([seen()], "force");
  assert.equal(await endGently(seen(), true, run.deps), "exited");
  assert.deepEqual(run.sent, ["close", "force"]);
});

test("ending: a session that started working (or asking, or a new talk) since the look is left running", async () => {
  for (const now of [seen({ status: "busy" }), seen({ status: "waiting" }), seen({ sessionId: OTHER }), undefined]) {
    const run = fake([now], "INT");
    assert.equal(await endGently(seen(), false, run.deps), "busy");
    assert.deepEqual(run.sent, []);
  }
  // Busy between two steps: no further signal.
  const between = fake([seen(), seen({ status: "busy" })], undefined);
  assert.equal(await endGently(seen(), false, between.deps), "busy");
  assert.deepEqual(between.sent, ["INT"]);
});

test("ending: a process that does not exit is given up on, nothing stronger sent", async () => {
  const stuck = fake([seen()], undefined);
  assert.equal(await endGently(seen(), false, stuck.deps), "stuck");
  assert.deepEqual(stuck.sent, ["INT", "INT", "TERM"]);
  const win = fake([seen()], undefined);
  assert.equal(await endGently(seen(), true, win.deps), "stuck");
  assert.deepEqual(win.sent, ["close", "force"]);
});

test("ending: one already gone by itself needs no signal", async () => {
  const run = fake([seen()], undefined);
  run.deps.alive = async () => false;
  assert.equal(await endGently(seen(), false, run.deps), "exited");
  assert.deepEqual(run.sent, []);
});

test("a claude's command line as words: Windows' quotes group and an escaped quote stays; spaces between words go", () => {
  assert.deepEqual(commandWords('claude  --model opus --add-dir "C:\\My Work" --append-system-prompt "say \\"hi\\"" --tools ""'),
    ["claude", "--model", "opus", "--add-dir", "C:\\My Work", "--append-system-prompt", 'say "hi"', "--tools", ""]);
  assert.deepEqual(commandWords('"C:\\Program Files\\nodejs\\node.exe" "C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js" -c'),
    ["C:\\Program Files\\nodejs\\node.exe", "C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js", "-c"]);
  // A folder ending in a backslash, as PowerShell 7.3+ passes it (two before the quote are one): what follows is not swallowed.
  assert.deepEqual(commandWords('claude --add-dir "C:\\My Work\\\\" --dangerously-skip-permissions'), ["claude", "--add-dir", "C:\\My Work\\", "--dangerously-skip-permissions"]);
  // Three before a quote: one backslash and a quote, inside the word.
  assert.deepEqual(commandWords('a\\\\\\"b c'), ['a\\"b', "c"]);
});

test("what a moved claude keeps: its permissions, model, effort, tools and folders; not its conversation, name, --settings or prompt", () => {
  const words = commandWords('claude --resume 0f0e0d0c-0b0a-4909-8807-060504030201 --permission-mode plan --model=opus --effort low -n mine ' +
    '--settings s.json --add-dir a b --allowedTools "Bash(git *)" Edit --verbose --dangerously-skip-permissions "fix the bug"');
  assert.deepEqual(carriedFlags(words), {
    flags: ["--permission-mode", "plan", "--model", "opus", "--effort", "low", "--add-dir", "a", "b", "--allowedTools", "Bash(git *)", "Edit", "--verbose"],
    bypass: true,
  });
  // Plain claude, -c, the picker: nothing to keep, and no bypass.
  assert.deepEqual(carriedFlags(["claude"]), { flags: [], bypass: false });
  assert.deepEqual(carriedFlags(commandWords("claude.exe -c --fork-session")), { flags: [], bypass: false });
  assert.deepEqual(carriedFlags(commandWords('"node" "C:\\x\\cli.js" --resume --model sonnet')), { flags: ["--model", "sonnet"], bypass: false });
  // An option with no value, or one cmd.exe would expand, is dropped; an empty --tools is kept.
  assert.deepEqual(carriedFlags(commandWords('claude --model --verbose --append-system-prompt "100%" --tools ""')), { flags: ["--verbose", "--tools", ""], bypass: false });
  // Not a claude's line.
  assert.equal(carriedFlags(["node", "server.js", "--model", "x"]), undefined);
});
