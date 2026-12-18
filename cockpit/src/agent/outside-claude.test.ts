import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

import { endGently, mayMove, PROCESS_TABLE_WINDOWS, processTable, QUIET_MS, QUIET_PHONE_MS, seenFromAgents, shellUnder, startedFrom, toMove, underLepons, type SeenClaude } from "./outside-claude.ts";

const ID = "0f0e0d0c-0b0a-4909-8807-060504030201";
const OTHER = "11111111-2222-4333-8444-555555555555";
const NOW = 1_800_000_000_000;
const seen = (o: Partial<SeenClaude> = {}): SeenClaude =>
  ({ pid: 42, sessionId: ID, cwd: "C:\\Users\\me\\work", status: "idle", startedAt: NOW - 3_600_000, entrypoint: "cli", lastWrite: NOW - QUIET_MS, ...o });
const ctx = (o: Partial<Parameters<typeof toMove>[1]> = {}) =>
  ({ known: new Set<string>(), openFolders: [] as string[], settled: new Set<string>(), idleBefore: new Set([ID]), phoneInFront: false, pcIdleMs: 11 * 60_000, now: NOW, ...o });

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

test("a terminal Claude left alone for 10 minutes, in no folder Lepons has open, is moved", () => {
  assert.deepEqual(toMove([seen()], ctx()), [seen()]);
});

test("an answer written a second ago, or a few minutes ago, is not left yet: the person may be reading or typing", () => {
  assert.deepEqual(toMove([seen({ lastWrite: NOW - 1000 })], ctx()), []);
  assert.deepEqual(toMove([seen({ lastWrite: NOW - QUIET_MS + 1000 })], ctx()), []);
});

test("with the phone app open in front, 20 s of quiet is enough; less is not", () => {
  assert.deepEqual(toMove([seen({ lastWrite: NOW - QUIET_PHONE_MS })], ctx({ phoneInFront: true })).length, 1);
  assert.deepEqual(toMove([seen({ lastWrite: NOW - QUIET_PHONE_MS + 1000 })], ctx({ phoneInFront: true })), []);
  assert.deepEqual(toMove([seen({ lastWrite: NOW - QUIET_PHONE_MS })], ctx({ phoneInFront: false })), []);
});

test("someone using this PC holds it off: typing at the PC with the phone in front no, 25 s untouched with the phone yes, 11 min untouched yes", () => {
  const quiet = seen({ lastWrite: NOW - QUIET_PHONE_MS });
  assert.deepEqual(toMove([quiet], ctx({ phoneInFront: true, pcIdleMs: 2000 })), []);
  assert.deepEqual(toMove([quiet], ctx({ phoneInFront: true, pcIdleMs: 25_000 })).length, 1);
  assert.deepEqual(toMove([seen()], ctx({ pcIdleMs: 11 * 60_000 })).length, 1);
  assert.deepEqual(toMove([seen()], ctx({ pcIdleMs: 9 * 60_000 })), []);
});

test("a shell under it (background Bash) holds it off; cmd.exe (MCP servers' wrapper) and other children do not", () => {
  const procs = processTable(["42 40 claude.exe", "43 42 cmd.exe", "44 42 aside.exe", "50 49 claude.exe", "51 50 cmd.exe", "52 50 bash.exe", "60 59 claude", "61 60 /bin/zsh", "70 69 claude.exe", "71 70 powershell.exe"].join("\n"));
  assert.equal(shellUnder(42, procs), false);
  assert.equal(shellUnder(50, procs), true);
  assert.equal(shellUnder(60, procs), true);
  assert.equal(shellUnder(70, procs), true);
});

test("Lepons' own, its open folders (and under them, any case on Windows) and remembered ids are left alone", () => {
  assert.deepEqual(toMove([seen()], ctx({ known: new Set([ID]) })), []);
  assert.deepEqual(toMove([seen()], ctx({ settled: new Set([ID]) })), []);
  assert.deepEqual(toMove([seen()], ctx({ openFolders: ["c:/users/ME/work"] })), []);
  assert.deepEqual(toMove([seen({ cwd: "C:\\Users\\me\\work\\sub" })], ctx({ openFolders: ["C:/Users/me/work"] })), []);
  assert.deepEqual(toMove([seen({ cwd: "/home/me/workshop" })], ctx({ openFolders: ["/home/me/work"] })).length, 1);
});

test("only the CLI's own interactive run: -p (sdk-cli), IDE, SDK, or an entrypoint not read are skipped", () => {
  for (const entrypoint of ["sdk-cli", "sdk-ts", "claude-vscode", undefined]) assert.deepEqual(toMove([seen({ entrypoint })], ctx()), [], String(entrypoint));
});

test("only when idle now and at the look before; working, asking (a background task's dialog too) or just started is waited for", () => {
  assert.deepEqual(toMove([seen({ status: "busy" })], ctx()), []);
  assert.deepEqual(toMove([seen({ status: "waiting" })], ctx()), []);
  assert.deepEqual(toMove([seen()], ctx({ idleBefore: new Set() })), []);
  assert.deepEqual(toMove([seen({ startedAt: NOW - 5_000 })], ctx()), []);
});

test("no conversation written yet (nothing to resume), or a bad id, waits", () => {
  assert.deepEqual(toMove([seen({ lastWrite: undefined })], ctx()), []);
  assert.deepEqual(toMove([seen({ sessionId: "not-an-id" })], ctx()), []);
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

test("moved: from a terminal always; from an IDE only with the phone app in front; else never", () => {
  assert.equal(mayMove("terminal", false), true);
  assert.equal(mayMove("ide", false), false);
  assert.equal(mayMove("ide", true), true);
  for (const from of ["other", undefined] as const) for (const phone of [false, true]) assert.equal(mayMove(from, phone), false);
  // The cases asked for, end to end.
  assert.equal(mayMove(startedFrom(150, table, new Set()), true), false, "claude.cmd under an orchestrator");
  assert.equal(mayMove(startedFrom(170, table, new Set()), false), true, "nested shells under a terminal");
  assert.equal(mayMove(startedFrom(180, table, new Set()), false), false, "VS Code without the phone");
  assert.equal(mayMove(startedFrom(180, table, new Set()), true), true, "VS Code with the phone in front");
  assert.equal(mayMove(startedFrom(200, table, new Set()), false), true, "explorer > cmd > claude");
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
