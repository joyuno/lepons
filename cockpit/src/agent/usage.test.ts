import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, execSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  UsageGate,
  readRemoteUsage,
  agyStatusLineCommand,
  agyStatusLineWith,
  agyUsageFile,
  claudeAskHookCommand,
  claudeAskHookSettings,
  claudePermissionHookCommand,
  claudeSessionStartCommand,
  HOOK_CURL_FILE,
  HOOK_WAIT_S,
  hookCurlConfig,
  claudeStatusLineCommand,
  claudeStatusLineSettings,
  claudeUsageFile,
  botEnvOf,
  contextFileOf,
  contextUsedIn,
  localUsage,
  newerReading,
  newestUsage,
  ownStatusLine,
  parseAgyUsage,
  parseClaudeUsage,
  movedReadings,
  parseCodexUsage,
  parseUsageCommand,
  asStatusLineInput,
  remoteUsageScript,
  splitRemoteUsage,
  statusLineSettings,
  statusLineIn,
} from "./usage.ts";
import { askHookListing, askHookScript } from "../phone/ask.ts";
import { botKey } from "../shared/ipc.ts";

// Shapes as the two CLIs write them: Claude Code's status line input (per its
// docs; checked on 2.1.300) and a Codex 0.154 token_count event.
const claudeInput = JSON.stringify({
  model: { display_name: "Opus" },
  rate_limits: { five_hour: { used_percentage: 47, resets_at: 1792056600 }, seven_day: { used_percentage: 78.4, resets_at: 1792468800 } },
});
const codexEvent = JSON.stringify({
  type: "event_msg",
  payload: {
    type: "token_count",
    rate_limits: { primary: { used_percent: 88, window_minutes: 300, resets_at: 1 }, secondary: { used_percent: 14, window_minutes: 10080, resets_at: 2 } },
  },
});

// Antigravity's status line input, per its status line docs (quota bucket
// shape and the "gemini-weekly" id are from the docs' example; the 5-hour
// id is not documented, so this one is made up and found by its reset).
const agyInput = JSON.stringify({
  product: "antigravity",
  plan_tier: "Pro",
  quota: {
    "gemini-weekly": { remaining_fraction: 0.75, reset_time: "2026-07-06T07:50:32Z", reset_in_seconds: 560580 },
    "claude-weekly": { remaining_fraction: 0.5, reset_time: "2026-07-07T00:00:00Z", reset_in_seconds: 600000 },
    "short-bucket": { remaining_fraction: 0.875, reset_time: "2026-07-01T05:00:00Z", reset_in_seconds: 3600 },
    "credits": { remaining_amount: 120, reset_in_seconds: 100 },
    "off-weekly": { remaining_fraction: 0, disabled: true },
    "monthly-thing": { remaining_fraction: 0, reset_in_seconds: 2_000_000 },
  },
});

test("Antigravity's quota gives its 5-hour and 7-day use, the most used bucket of each", () => {
  assert.deepEqual(parseAgyUsage(agyInput), {
    fiveHour: { usedPercent: 12.5, resetsAt: Date.parse("2026-07-01T05:00:00Z") / 1000 },
    week: { usedPercent: 50, resetsAt: Date.parse("2026-07-07T00:00:00Z") / 1000 },
  });
  assert.equal(parseAgyUsage(JSON.stringify({ product: "antigravity" })), undefined, "before the quota is known");
  assert.equal(parseAgyUsage(JSON.stringify({ quota: { credits: { remaining_amount: 5 } } })), undefined);
  assert.equal(parseAgyUsage("not json"), undefined);
});

test("another PC's Antigravity reading comes back with the file's time", () => {
  const usage = splitRemoteUsage(`@@claude .lepons-claude-usage.json 1793250000\n${claudeInput}\n@@agy\n1793250100\n${agyInput}\n@@codex\n${codexEvent}\n`);
  assert.equal(usage.claude?.fiveHour?.usedPercent, 47);
  assert.equal(usage.agy?.week?.usedPercent, 50);
  assert.equal(usage.agy?.at, 1793250100);
  assert.equal(usage.codex?.week?.usedPercent, 14);
  assert.deepEqual(splitRemoteUsage("@@agy\n\n@@codex\n"), {});
});

test("Claude's status line input gives its 5-hour and 7-day use", () => {
  assert.deepEqual(parseClaudeUsage(claudeInput), {
    fiveHour: { usedPercent: 47, resetsAt: 1792056600 },
    week: { usedPercent: 78.4, resetsAt: 1792468800 },
  });
  assert.equal(parseClaudeUsage(JSON.stringify({ model: {} })), undefined, "API-key sessions carry no rate_limits");
  assert.equal(parseClaudeUsage("not json"), undefined);
});

// An idle session's status line runs again (a redraw, a hook) and saves what it heard hours ago under a new file time,
// which then passed for the account's newest reading over the session really using it, here or on another PC.
test("a Claude reading is as old as its session's last request, not as the file it was saved in", () => {
  const limits = (used: number) => ({ seven_day: { used_percentage: used, resets_at: 9_000_000 } });
  const input = (expiresAt: number, ttl: string, used: number) =>
    JSON.stringify({ session_id: "s", prompt_cache: { ttl, expires_at: expiresAt }, rate_limits: limits(used) });
  assert.equal(parseClaudeUsage(input(10_000, "1h", 37))!.at, 6_400);
  assert.equal(parseClaudeUsage(input(10_000, "5m", 37))!.at, 9_700);
  assert.equal(parseClaudeUsage(input(10_000, "soon", 37))!.at, undefined, "an expiry it cannot read: the file's time, as before");
  assert.equal(parseClaudeUsage(JSON.stringify({ rate_limits: limits(37) }))!.at, undefined);

  const from = (fileAt: number, text: string) => splitRemoteUsage(`@@claude .lepons-claude-usage-acct.json ${fileAt}\n${text}\n@@agy\n\n@@codex\n`);
  const idle = from(5_000, input(1_000 + 3_600, "1h", 37));
  const busy = from(4_000, input(3_900 + 3_600, "1h", 80));
  assert.equal(idle.claudeByAccount!["acct"]!.at, 1_000);
  assert.equal(newestUsage([busy, idle]).claudeByAccount!["acct"]!.week!.usedPercent, 80);
  assert.equal(newestUsage([idle, busy]).claude!.week!.usedPercent, 80);
  // Never newer than its file: a clock that jumped does not put a reading in the future.
  assert.equal(from(2_000, input(9_000 + 3_600, "1h", 37)).claudeByAccount!["acct"]!.at, 2_000);
});

test("a plan with no 5-hour limit has no 5-hour reading, on every agent", () => {
  const codex = (limits: unknown) => parseCodexUsage(JSON.stringify({ timestamp: "2026-11-05T00:00:00Z", payload: { rate_limits: limits } }));
  const week = { used_percent: 40, window_minutes: 10080, resets_at: 9 };
  // The weekly limit is Codex's primary when it is the only one.
  assert.deepEqual(codex({ primary: week, secondary: null })?.fiveHour, undefined);
  assert.equal(codex({ primary: week, secondary: null })?.week?.usedPercent, 40);
  assert.equal(codex({ primary: null, secondary: week })?.fiveHour, undefined);
  assert.equal(codex({ primary: null, secondary: week })?.week?.usedPercent, 40);
  // Both, in either slot.
  const five = { used_percent: 10, window_minutes: 300, resets_at: 1 };
  assert.equal(codex({ primary: five, secondary: week })?.fiveHour?.usedPercent, 10);
  assert.equal(codex({ primary: week, secondary: five })?.fiveHour?.usedPercent, 10);
  assert.equal(codex({ primary: week, secondary: five })?.week?.usedPercent, 40);
  // An older record with no lengths still reads by slot.
  assert.equal(codex({ primary: { used_percent: 7 }, secondary: { used_percent: 8 } })?.fiveHour?.usedPercent, 7);
  assert.equal(codex({ primary: null, secondary: null }), undefined);

  for (const limits of [{ seven_day: { used_percentage: 5 } }, { five_hour: null, seven_day: { used_percentage: 5 } }, { five_hour: {}, seven_day: { used_percentage: 5 } }]) {
    const claude = parseClaudeUsage(JSON.stringify({ rate_limits: limits }));
    assert.equal(claude?.fiveHour, undefined);
    assert.equal(claude?.week?.usedPercent, 5);
  }

  const agy = parseAgyUsage(JSON.stringify({ quota: { "gemini-weekly": { remaining_fraction: 0.5, reset_in_seconds: 86400 } } }));
  assert.equal(agy?.fiveHour, undefined);
  assert.equal(agy?.week?.usedPercent, 50);
});

test("Codex's last rate_limits wins, past a line cut by tail", () => {
  const older = codexEvent.replace('"used_percent":88', '"used_percent":10');
  assert.deepEqual(parseCodexUsage(`{"type":"x","rate_limits":{trunc\n${older}\n${codexEvent}\n{"type":"event_msg"}`), {
    fiveHour: { usedPercent: 88, resetsAt: 1 },
    week: { usedPercent: 14, resetsAt: 2 },
  });
  assert.equal(parseCodexUsage('{"type":"event_msg"}'), undefined);
});

test("another PC's readings come back from one command", () => {
  const usage = splitRemoteUsage(`@@claude .lepons-claude-usage.json 1793250000\n${claudeInput}\n@@codex\n${codexEvent}\n`);
  assert.equal(usage.claude?.fiveHour?.usedPercent, 47);
  assert.equal(usage.claude?.at, 1793250000, "when the file was saved");
  assert.equal(usage.codex?.week?.usedPercent, 14);
  assert.deepEqual(splitRemoteUsage("@@codex\n"), {}, "nothing saved yet reads as nothing");
});

test("each Claude account's reading is kept apart; claude is the newest account's", () => {
  const other = JSON.stringify({ rate_limits: { five_hour: { used_percentage: 99, resets_at: 1 } } });
  const usage = splitRemoteUsage(`@@claude .lepons-claude-usage.json 100\n${claudeInput}\n@@claude .lepons-claude-usage-login-1.json 200\n${other}\n@@codex\n`);
  assert.deepEqual(Object.keys(usage.claudeByAccount ?? {}).sort(), ["", "login-1"]);
  assert.equal(usage.claudeByAccount?.[""]?.fiveHour?.usedPercent, 47);
  assert.equal(usage.claudeByAccount?.["login-1"]?.fiveHour?.usedPercent, 99);
  assert.equal(usage.claude?.at, 200, "the account that replied last");
  const merged = newestUsage([{ claudeByAccount: { a: { at: 5, week: { usedPercent: 1 } } } }, { claudeByAccount: { a: { at: 9, week: { usedPercent: 2 } }, b: { at: 1 } } }]);
  assert.equal(merged.claudeByAccount?.a?.week?.usedPercent, 2, "the same account read on two PCs: the newer");
  assert.ok(merged.claudeByAccount?.b);
});

test("Codex readings carry the time of their line", () => {
  const line = JSON.stringify({ timestamp: "2026-10-28T01:52:19.190Z", ...JSON.parse(codexEvent) });
  assert.equal(parseCodexUsage(line)?.at, Math.floor(Date.parse("2026-10-28T01:52:19.190Z") / 1000));
});

// The limits are the account's, so any PC's reading will do -- the newest.
// This PC's file used to win even when it was a day old and another PC's
// session had just replied.
test("the newest reading of each agent wins, wherever it came from", () => {
  const usage = newestUsage([
    { claude: { at: 100, week: { usedPercent: 10 } }, codex: { at: 300, week: { usedPercent: 3 } }, agy: { at: 1, week: { usedPercent: 5 } } },
    { claude: { at: 200, fiveHour: { usedPercent: 20 }, week: { usedPercent: 12 } }, agy: { at: 2, week: { usedPercent: 6 } } },
    { codex: { week: { usedPercent: 99 } } },
  ]);
  assert.equal(usage.claude?.at, 200);
  assert.equal(usage.claude?.fiveHour?.usedPercent, 20);
  assert.equal(usage.codex?.week?.usedPercent, 3, "a reading with no time loses to one with");
  assert.equal(usage.agy?.at, 2);
});

// An operator with a status line of their own (a HUD, say) used to get no
// usage at all. Lepons now saves the input and hands it on to theirs.
test("an own status line still runs, after the input is saved", async () => {
  const home = mkdtempSync(join(tmpdir(), "lepons-own-"));
  try {
    mkdirSync(join(home, ".claude"));
    writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: "cat > ~/own.txt; printf hud", padding: 1 } }));
    const own = await ownStatusLine(home);
    assert.equal(own?.padding, 1);
    const line = JSON.parse(statusLineSettings(own)).statusLine;
    assert.equal(line.padding, 1, "the operator's other status line options are kept");
    const out = execFileSync("sh", ["-c", line.command], { input: claudeInput, env: { ...process.env, HOME: home, LEPONS_CLAUDE_ACCOUNT: "" } }).toString();
    assert.equal(out, "hud", "their status line still shows");
    assert.equal(readFileSync(join(home, claudeUsageFile), "utf8"), claudeInput);
    assert.equal(readFileSync(join(home, "own.txt"), "utf8"), claudeInput, "and gets the same input");
    assert.equal(statusLineSettings(undefined), claudeStatusLineSettings);
    assert.equal(await ownStatusLine(join(home, "none")), undefined);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("this PC's readings: the saved Claude and Antigravity files and the newest Codex record", async () => {
  const home = mkdtempSync(join(tmpdir(), "lepons-usage-"));
  try {
    writeFileSync(join(home, claudeUsageFile), claudeInput);
    writeFileSync(join(home, agyUsageFile), agyInput);
    const day = join(home, ".codex", "sessions", "2026", "10", "15");
    mkdirSync(day, { recursive: true });
    writeFileSync(join(day, "rollout-a.jsonl"), `${JSON.stringify({ type: "session_meta", payload: { cwd: "/any" } })}\n${codexEvent}\n`);
    const usage = await localUsage(home);
    assert.equal(usage.claude?.week?.usedPercent, 78.4);
    assert.equal(usage.codex?.fiveHour?.usedPercent, 88);
    assert.equal(usage.agy?.fiveHour?.usedPercent, 12.5);
    assert.equal(typeof usage.agy?.at, "number");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// Every open session runs the status line; one that has not replied yet
// carries no rate_limits and must not wipe what another session saved.
// Run for real in sh (Git Bash here, as Claude Code itself uses on Windows).
test("the status line saves an input with rate_limits and ignores one without", () => {
  assert.equal(JSON.parse(claudeStatusLineSettings).statusLine.command, claudeStatusLineCommand);
  const home = mkdtempSync(join(tmpdir(), "lepons-sl-"));
  const run = (input: string) =>
    execFileSync("sh", ["-c", claudeStatusLineCommand], { input, env: { ...process.env, HOME: home, LEPONS_CLAUDE_ACCOUNT: "" } });
  try {
    run(claudeInput);
    run(JSON.stringify({ model: { display_name: "Opus" } }));
    assert.equal(readFileSync(join(home, claudeUsageFile), "utf8"), claudeInput);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// Step 2 of bot compaction reads a bot's own context use: the account's file is whichever session redrew last.
test("the status line keeps a bot session's own input for its context use, and nothing for a person's", () => {
  const home = mkdtempSync(join(tmpdir(), "lepons-ctx-"));
  // A long Korean name in a long Korean folder: the whole key, encoded, is far past a file name's 255 bytes.
  const bot = botKey({ nodeId: "pc-0b8f2c1e-5d1a-4c55-9a3e-0f6d3c2b1a99", repoId: "/home/u/프로젝트/고객관리시스템/백엔드서버", slug: "주간보고서정리하고팀에게공유하는아주긴이름의도우미봇".repeat(2) });
  const input = JSON.stringify({ session_id: "s", context_window: { used_percentage: 63.5, context_window_size: 1000000 } });
  const run = (env: Record<string, string>) =>
    execFileSync("sh", ["-c", claudeStatusLineCommand], { input, env: { ...process.env, HOME: home, LEPONS_CLAUDE_ACCOUNT: "", LEPONS_SESSION: "pc%3A%3Ar", ...env } });
  try {
    run({});
    run(botEnvOf("codex", bot));
    assert.throws(() => readdirSync(join(home, ".lepons", "context")), "a person's session, or another AI's bot, writes nothing more");
    assert.ok(encodeURIComponent(bot).length > 255);
    run(botEnvOf("claude", bot));
    assert.ok(contextFileOf(bot).length < 50, contextFileOf(bot));
    assert.equal(contextUsedIn(readFileSync(join(home, contextFileOf(bot)), "utf8")), 63.5);
    assert.ok(!readdirSync(home).includes(claudeUsageFile), "without rate_limits the account's file is left as it was");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  assert.equal(contextUsedIn(JSON.stringify({ context_window: { used_percentage: null } })), undefined, "null early on and after a compaction");
  assert.equal(contextUsedIn(undefined), undefined);
  assert.equal(contextUsedIn("{oops"), undefined);
});

test("agy's settings get the saving status line only where none is set", () => {
  const added = agyStatusLineWith('{\n  "agentMode": "plan"\n}', "posix");
  assert.deepEqual(JSON.parse(added!), {
    agentMode: "plan",
    statusLine: { type: "command", command: agyStatusLineCommand("posix"), stack_with_default: true },
  });
  assert.ok(agyStatusLineWith(undefined, "cmd")!.includes("%USERPROFILE%"), "a missing file is created");
  assert.equal(agyStatusLineWith(added, "posix"), undefined, "already ours");
  assert.equal(agyStatusLineWith(JSON.stringify({ statusLine: { command: "my-hud" } }), "posix"), undefined, "the operator's own stays");
  assert.equal(agyStatusLineWith("{oops", "posix"), undefined, "never rewrites what it cannot read");
  assert.equal(agyStatusLineWith("[]", "posix"), undefined);
});

// agy runs the command with sh -c, or cmd /c on Windows (status line docs).
test("agy's status line saves its input, in sh", () => {
  const home = mkdtempSync(join(tmpdir(), "lepons-agy-"));
  try {
    execFileSync("sh", ["-c", agyStatusLineCommand("posix")], { input: agyInput, env: { ...process.env, HOME: home, LEPONS_CLAUDE_ACCOUNT: "" } });
    assert.equal(readFileSync(join(home, agyUsageFile), "utf8"), agyInput);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("agy's status line saves its input, in cmd", { skip: process.platform !== "win32" }, () => {
  const home = mkdtempSync(join(tmpdir(), "lepons-agy-"));
  try {
    execSync(agyStatusLineCommand("cmd"), { input: agyInput, shell: "cmd.exe", env: { ...process.env, USERPROFILE: home } });
    assert.deepEqual(JSON.parse(readFileSync(join(home, agyUsageFile), "utf8")), JSON.parse(agyInput));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a PC's usage is read once at a time, at most once a window, and a read asked for too soon runs at its end", async () => {
  let clock = 0, reads = 0, later = 0;
  const gate = new UsageGate(10_000, () => clock);
  let finish!: () => void;
  const read = () => { reads++; return new Promise<number>((done) => (finish = () => done(1))); };
  const first = gate.run("mac", read, () => later++);
  assert.ok(first);
  assert.equal(gate.run("mac", read, () => later++), first, "while one runs, the same read is shared");
  assert.equal(reads, 1);
  finish();
  await first;
  clock = 4000;
  assert.equal(gate.run("mac", read, () => later++), undefined, "too soon");
  assert.equal(gate.run("mac", read, () => later++), undefined);
  assert.ok(gate.run("vm", read, () => later++), "another PC has its own window");
  assert.equal(reads, 2);
  clock = 10_000;
  assert.ok(gate.run("mac", read, () => later++), "the window is over");
  assert.equal(reads, 3);
  gate.clear();
});

test("a read put off does not run after the gate is cleared (quit)", async () => {
  let later = 0;
  const gate = new UsageGate(30);
  await gate.run("mac", async () => 1, () => later++);
  gate.run("mac", async () => 1, () => later++);
  gate.clear();
  await new Promise((done) => setTimeout(done, 80));
  assert.equal(later, 0);
});

test("a read put off runs once when its window ends", async () => {
  let later = 0;
  const gate = new UsageGate(30);
  await gate.run("mac", async () => 1, () => later++);
  gate.run("mac", async () => 1, () => later++);
  gate.run("mac", async () => 1, () => later++);
  await new Promise((done) => setTimeout(done, 80));
  assert.equal(later, 1);
});

test("a read that read nothing gives its window back", async () => {
  let clock = 0;
  const gate = new UsageGate(10_000, () => clock);
  assert.equal(await gate.run("mac", async () => undefined, () => {}), undefined);
  clock = 1000;
  const next = gate.run("mac", async () => "read", () => {});
  assert.ok(next, "nothing ran, so the next read is not put off");
  assert.equal(await next, "read");
  assert.equal(gate.run("mac", async () => "again", () => {}), undefined, "a read that ran keeps its window");
  gate.clear();
});

test("a PC's usage is read through the pool, else by one exec of its own, and given up when stuck", async () => {
  let oneShots = 0;
  const oneShot = async () => { oneShots++; return "own"; };
  assert.equal(await readRemoteUsage(async () => "pooled", oneShot, 1000), "pooled");
  assert.equal(oneShots, 0, "the pool read, so no exec of its own");
  assert.equal(await readRemoteUsage(async () => undefined, oneShot, 1000), "own", "pool off: one exec of its own");
  assert.equal(await readRemoteUsage(async () => undefined, () => new Promise(() => {}), 20), undefined, "stuck: given up");
  assert.equal(await readRemoteUsage(() => new Promise(() => {}), oneShot, 20), undefined);
});

test("the remote usage script finds Codex's record under a home with a space", () => {
  const home = mkdtempSync(join(tmpdir(), "lepons usage-")).replaceAll("\\", "/");
  const dir = join(home, ".codex/sessions/2026/11/04");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "rollout-a.jsonl"), `${codexEvent}\n`);
  try {
    const output = execFileSync("bash", ["-c", remoteUsageScript], { encoding: "utf8", env: { ...process.env, HOME: home, LEPONS_CLAUDE_ACCOUNT: "" } });
    assert.equal(splitRemoteUsage(output).codex?.fiveHour?.usedPercent, 88);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("Claude's /usage reads as a reading, its reset times in this PC's time", () => {
  const now = new Date(2026, 10, 9, 16, 40);
  const text = [
    "You are currently using your subscription to power your Claude Code usage",
    "",
    "Current session: 12% used · resets 5pm (Asia/Seoul)",
    "Current week (all models): 74% used · resets Nov 10, 12:59pm (Asia/Seoul)",
    "Current week (Fable): 0% used · resets Nov 10, 1pm (Asia/Seoul)",
  ].join("\n");
  const read = parseUsageCommand(text, now)!;
  assert.deepEqual(read, {
    fiveHour: { usedPercent: 12, resetsAt: new Date(2026, 10, 9, 17, 0).getTime() / 1000 },
    week: { usedPercent: 74, resetsAt: new Date(2026, 10, 10, 12, 59).getTime() / 1000 },
  });
  // Back through the usage file, as the status line's input.
  assert.deepEqual(parseClaudeUsage(asStatusLineInput(read)), read);
  // A time with no date that has passed is tomorrow's; a December reset read in January is this year's.
  assert.equal(parseUsageCommand("Current session: 3% used · resets 9am", now)!.fiveHour!.resetsAt, new Date(2026, 10, 10, 9, 0).getTime() / 1000);
  assert.equal(parseUsageCommand("Current week (all models): 1% used · resets Jan 2, 1am", new Date(2026, 11, 30))!.week!.resetsAt, new Date(2027, 0, 2, 1, 0).getTime() / 1000);
  assert.equal(parseUsageCommand("Current week (all models): 5% used", now)!.week!.resetsAt, undefined);
  assert.equal(parseUsageCommand("Not logged in · Please run /login", now), undefined);
});

// Inside Lepons' tmux, Claude would split its window for each teammate: panes a click cannot reach (the left press
// selects text) and the chat and the phone never read.
test("every session Lepons starts runs Claude's teammates in-process, not in tmux panes", () => {
  for (const settings of [claudeAskHookSettings, claudeStatusLineSettings, statusLineSettings({ command: "printf hud" })]) {
    assert.equal(JSON.parse(settings).teammateMode, "in-process");
  }
});

// Run for real in sh, as the status line is. It must never block Claude or show anything: silent, exit 0, even unwritable.
test("the question hook saves its input owner-only, drops day-old ones, and fails silently", () => {
  const hooks = JSON.parse(claudeStatusLineSettings).hooks;
  assert.deepEqual(hooks, JSON.parse(claudeAskHookSettings).hooks);
  assert.deepEqual(hooks.PreToolUse[0].matcher, "AskUserQuestion");
  assert.equal(hooks.PreToolUse[0].hooks[0].command, claudeAskHookCommand);
  assert.equal(JSON.parse(statusLineSettings({ command: "printf hud" })).hooks.PreToolUse[0].hooks[0].timeout, HOOK_WAIT_S + 10);
  const home = mkdtempSync(join(tmpdir(), "lepons-ask-"));
  const run = () => execFileSync("sh", ["-c", claudeAskHookCommand], { input: claudeInput, env: { ...process.env, HOME: home, LEPONS_CLAUDE_ACCOUNT: "" } }).toString();
  try {
    const asks = join(home, ".lepons", "asks");
    assert.equal(run(), "");
    const [first] = readdirSync(asks);
    assert.match(first!, /^\d+-\d+\.json$/);
    assert.equal(readFileSync(join(asks, first!), "utf8"), claudeInput);
    if (process.platform !== "win32") assert.equal(statSync(asks).mode & 0o777, 0o700);
    // Another PC's listing of them (phone/ask.ts), in its shell.
    const listed = execFileSync("sh", ["-c", askHookScript], { env: { ...process.env, HOME: home, LEPONS_CLAUDE_ACCOUNT: "" } }).toString();
    assert.deepEqual(askHookListing(listed).map(({ name, text }) => [name, JSON.parse(text)]), [[first, JSON.parse(claudeInput)]]);
    utimesSync(join(asks, first!), new Date(Date.now() - 2 * 86_400_000), new Date(Date.now() - 2 * 86_400_000));
    run();
    assert.equal(readdirSync(asks).includes(first!), false, "a day-old set is gone");
    assert.equal(readdirSync(asks).length, 1);
    // ~/.lepons a file: nothing can be made under it.
    rmSync(join(home, ".lepons"), { recursive: true });
    writeFileSync(join(home, ".lepons"), "");
    assert.equal(run(), "", "no output and exit 0");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("settings carry both hooks", () => {
  const want = (hooks: any) => {
    assert.equal(hooks.PreToolUse[0].matcher, "AskUserQuestion");
    assert.deepEqual(hooks.PreToolUse[0].hooks, [{ type: "command", command: claudeAskHookCommand, timeout: HOOK_WAIT_S + 10 }]);
    assert.equal(hooks.PermissionRequest[0].matcher, undefined);
    assert.deepEqual(hooks.PermissionRequest[0].hooks, [{ type: "command", command: claudePermissionHookCommand, timeout: HOOK_WAIT_S + 10 }]);
    assert.deepEqual(hooks.SessionStart, [{ hooks: [{ type: "command", command: claudeSessionStartCommand, timeout: 5 }] }]);
  };
  want(JSON.parse(claudeStatusLineSettings).hooks);
  want(JSON.parse(claudeAskHookSettings).hooks);
  want(JSON.parse(statusLineSettings({ command: "printf hud" })).hooks);
});

test("the hook curl file names the share and carries the token", () => {
  assert.equal(HOOK_CURL_FILE, ".lepons/hook.curl");
  assert.equal(hookCurlConfig(4567, "tok_-A"), 'url = "http://127.0.0.1:4567/hook"\nheader = "Authorization: Bearer tok_-A"\n');
});

// Run for real in sh with a temp HOME and a local server, never the real ~/.lepons.
test("the hooks reach Lepons and fail open", async () => {
  type Seen = { method?: string; url?: string; session?: unknown; auth?: unknown; body: string };
  const seen: Seen[] = [];
  let status = 200;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, session: req.headers["x-lepons-session"], auth: req.headers.authorization, body });
      res.statusCode = status;
      res.end('{"x":1}');
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  const home = mkdtempSync(join(tmpdir(), "lepons-hook-"));
  const odd = JSON.stringify({ tool_input: { questions: [{ question: "색은 $HOME `id` \"x\"?" }] } });
  const run = (cmd: string, env: Record<string, string> = {}, input = claudeInput) =>
    new Promise<string>((ok, bad) => {
      const child = execFile("sh", ["-c", cmd], { env: { ...process.env, HOME: home, LEPONS_CLAUDE_ACCOUNT: "", ...env } }, (err, out) => (err ? bad(err) : ok(out)));
      child.stdin!.end(input);
    });
  const asks = join(home, ".lepons", "asks");
  const saved = () => readdirSync(asks).length;
  try {
    for (const [cmd, isAsk] of [[claudePermissionHookCommand, false], [claudeAskHookCommand, true]] as const) {
      const before = isAsk ? (() => { try { return saved(); } catch { return 0; } })() : 0;
      // no file
      assert.equal(await run(cmd, { LEPONS_SESSION: "local::a" }), "");
      if (isAsk) assert.equal(saved(), before + 1, "saved with no hook.curl");
      mkdirSync(join(home, ".lepons"), { recursive: true });
      writeFileSync(join(home, HOOK_CURL_FILE), hookCurlConfig(port, "tok_-A"));
      // no session
      seen.length = 0;
      assert.equal(await run(cmd, { LEPONS_SESSION: "" }), "");
      assert.deepEqual(seen, []);
      // reached, through a proxy variable that must be ignored
      const proxy = { HTTP_PROXY: "http://127.0.0.1:9", http_proxy: "http://127.0.0.1:9" };
      assert.equal(await run(cmd, { LEPONS_SESSION: "local::a", ...proxy }), '{"x":1}');
      assert.deepEqual(seen.map((s: Seen) => [s.method, s.url, s.session, s.auth, s.body]), [["POST", "/hook", "local::a", "Bearer tok_-A", claudeInput]]);
      status = 401;
      assert.equal(await run(cmd, { LEPONS_SESSION: "local::a" }), "");
      status = 200;
      writeFileSync(join(home, HOOK_CURL_FILE), hookCurlConfig(1, "tok_-A"));
      assert.equal(await run(cmd, { LEPONS_SESSION: "local::a" }), "");
      writeFileSync(join(home, HOOK_CURL_FILE), hookCurlConfig(port, "tok_-A"));
      // Korean, $ and a backtick survive to the server and to the saved file
      seen.length = 0;
      assert.equal(await run(cmd, { LEPONS_SESSION: "local::a" }, odd), '{"x":1}');
      assert.equal((seen as Seen[])[0]?.body, odd);
      if (isAsk) {
        assert.ok(saved() > before, "the question is still saved for the phone");
        assert.ok(readdirSync(asks).some((n) => readFileSync(join(asks, n), "utf8") === odd), "saved intact");
      }
      rmSync(join(home, HOOK_CURL_FILE));
    }
  } finally {
    server.close();
    rmSync(home, { recursive: true, force: true });
  }
});

// Run for real in sh with a temp HOME and a local server, never the real ~/.lepons.
test("SessionStart hook posts input, session and clock, prints nothing", async () => {
  type Seen = { url?: string; session?: unknown; at?: unknown; body: string };
  const seen: Seen[] = [];
  let status = 200;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ url: req.url, session: req.headers["x-lepons-session"], at: req.headers["x-lepons-at"], body });
      res.statusCode = status;
      res.end('{"x":1}');
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  const home = mkdtempSync(join(tmpdir(), "lepons-start-"));
  const start = JSON.stringify({ hook_event_name: "SessionStart", source: "startup", session_id: "s", transcript_path: "/h/.claude/projects/-w/s.jsonl", cwd: "/w" });
  const run = (env: Record<string, string>) =>
    new Promise<string>((ok, bad) => {
      const child = execFile("sh", ["-c", claudeSessionStartCommand], { env: { ...process.env, HOME: home, ...env } }, (err, out) => (err ? bad(err) : ok(out)));
      child.stdin!.end(start);
    });
  try {
    // no hook.curl
    assert.equal(await run({ LEPONS_SESSION: "local::a" }), "");
    mkdirSync(join(home, ".lepons"), { recursive: true });
    writeFileSync(join(home, HOOK_CURL_FILE), hookCurlConfig(port, "tok_-A"));
    // reached, answer swallowed
    assert.equal(await run({ LEPONS_SESSION: "local::a" }), "");
    assert.deepEqual(seen.map((s) => [s.url, s.session, s.body]), [["/hook", "local::a", start]]);
    assert.match(String(seen[0]!.at), /^\d{9,11}$/);
    // no session
    seen.length = 0;
    assert.equal(await run({ LEPONS_SESSION: "" }), "");
    assert.deepEqual(seen, []);
    status = 500;
    assert.equal(await run({ LEPONS_SESSION: "local::a" }), "");
    status = 200;
    writeFileSync(join(home, HOOK_CURL_FILE), hookCurlConfig(1, "tok_-A"));
    assert.equal(await run({ LEPONS_SESSION: "local::a" }), "");
  } finally {
    server.close();
    rmSync(home, { recursive: true, force: true });
  }
});

test("a settings file's own status line is read, and nothing from one without it or unreadable", () => {
  assert.deepEqual(statusLineIn(JSON.stringify({ statusLine: { type: "command", command: "my-hud", padding: 0 } })), { type: "command", command: "my-hud", padding: 0 });
  assert.equal(statusLineIn(JSON.stringify({ hooks: {} })), undefined);
  assert.equal(statusLineIn(""), undefined);
  assert.equal(statusLineIn("{ not json"), undefined);
});

// One account's file on three PCs, the same windows: PC 58 had the true 99%,
// later sessions on the other PCs wrote 0%.
const T1 = 1796619600;
const W1 = 1796893200;
test("within one window the newest reading never lowers the percent", () => {
  const old = { at: 1, fiveHour: { usedPercent: 99, resetsAt: T1 }, week: { usedPercent: 13, resetsAt: W1 } };
  const bogus = { at: 2, fiveHour: { usedPercent: 0, resetsAt: T1 }, week: { usedPercent: 0, resetsAt: W1 } };
  const usage = newestUsage([{ claude: old, claudeByAccount: { b0f2: old } }, { claude: bogus, claudeByAccount: { b0f2: bogus } }]);
  assert.equal(usage.claudeByAccount?.b0f2?.fiveHour?.usedPercent, 99);
  assert.equal(usage.claudeByAccount?.b0f2?.week?.usedPercent, 13);
  assert.equal(usage.claude?.fiveHour?.usedPercent, 99);
  assert.equal(usage.claude?.at, 2, "the newest reading stays the base");
});

test("a drop to a real percent in the same window is an admin's reset, taken as is", () => {
  // A company admin reset the account's credits: Claude kept the reset time and now says 51%, not the 87% before.
  const before = { at: 1, week: { usedPercent: 87, resetsAt: W1 } };
  const after = { at: 2, week: { usedPercent: 51, resetsAt: W1 } };
  assert.equal(newerReading(before, after).week?.usedPercent, 51);
  const usage = newestUsage([{ claude: before, claudeByAccount: { a6c3: before } }, { claude: after, claudeByAccount: { a6c3: after } }]);
  assert.equal(usage.claudeByAccount?.a6c3?.week?.usedPercent, 51);
  assert.equal(usage.claude?.week?.usedPercent, 51);
});

test("a new window (another resetsAt) starts over, and a window only the older one has stays out", () => {
  const old = { at: 1, fiveHour: { usedPercent: 99, resetsAt: T1 }, week: { usedPercent: 13, resetsAt: W1 } };
  const fresh = { at: 2, fiveHour: { usedPercent: 5, resetsAt: T1 + 18000 } };
  // The old week reset at W1, already past by the clock (newerReading keeps only a window still running).
  const usage = newestUsage([{ claude: old }, { claude: fresh }]);
  assert.equal(usage.claude?.fiveHour?.usedPercent, 5);
  assert.equal(usage.claude?.week, undefined);
});

test("two accounts sharing a reset time never lend each other their percent", () => {
  // A company's accounts reset their week together: the newest one stays itself, not raised by the other.
  const busy = { at: 1, week: { usedPercent: 80, resetsAt: W1 } };
  const quiet = { at: 2, week: { usedPercent: 10, resetsAt: W1 } };
  const usage = newestUsage([{ claude: busy, claudeByAccount: { a: busy } }, { claude: quiet, claudeByAccount: { b: quiet } }]);
  assert.equal(usage.claude?.week?.usedPercent, 10);
  assert.equal(usage.claudeByAccount?.a?.week?.usedPercent, 80);
  assert.equal(usage.claudeByAccount?.b?.week?.usedPercent, 10);
});

test("a Claude reading keeps the conversation that wrote it, and one a /login moved goes to its account, or to none", () => {
  const input = (session: string, used: number) => JSON.stringify({ session_id: session, rate_limits: { five_hour: { used_percentage: used, resets_at: 1792056600 } } });
  const mine = parseClaudeUsage(input("s-1", 40))!;
  assert.equal(mine.session, "s-1");
  const company = { ...parseClaudeUsage(input("s-2", 10))!, at: 5 };
  const moved = { ...parseClaudeUsage(input("s-1", 70))!, at: 9 };
  const byAccount = { personal: moved, company };
  const login = { session: "s-1", from: "personal", since: 8_000 };
  assert.equal(movedReadings(byAccount, []), byAccount, "nothing moved");
  // Written under the account it was started on, the session is on the company's now: its newer reading goes there.
  assert.deepEqual(movedReadings(byAccount, [{ ...login, to: "company" }]), { company: moved });
  assert.deepEqual(movedReadings(byAccount, [{ ...login, to: null }]), { company }, "a login set up nowhere: counted for none");
  // Started again on another account, the same conversation writes that one's own file: left there.
  assert.deepEqual(movedReadings(byAccount, [{ ...login, from: "other", to: null }]), byAccount);
  // Saved before the /login: the account it was started on hit that limit, and keeps it.
  const spent = { ...parseClaudeUsage(input("s-1", 100))!, at: 7 };
  assert.deepEqual(movedReadings({ personal: spent, company }, [{ ...login, to: "company" }]), { personal: spent, company });
});

test("a 0% reading after the owner took the limit off by hand is not overridden by the older full one", () => {
  const old = { at: 100, week: { usedPercent: 99, resetsAt: W1 } };
  const fresh = { at: 200, week: { usedPercent: 0, resetsAt: W1 } };
  assert.equal(newerReading(old, fresh, 150).week?.usedPercent, 99, "otherwise a drop to 0 is a bad reading");
  assert.equal(newerReading(old, fresh, 150, 150).week?.usedPercent, 0);
  assert.equal(newerReading(fresh, old, 150, 150).week?.usedPercent, 0, "either order");
  assert.equal(newestUsage([{ claudeByAccount: { a: old } }, { claudeByAccount: { a: fresh } }], { a: 150_000 }).claudeByAccount?.a?.week?.usedPercent, 0);
});

test("an account at its limit stays at it when another PC's newer reading says less about the same hours", () => {
  // This PC: the 5-hour window at 100% until T1. Another PC's session on the same account asked later, but its saved
  // reading carries only the week, or is from the window before (reset at T1 - 18000, already over).
  const now = T1 - 3600;
  const limit = { at: 1, fiveHour: { usedPercent: 100, resetsAt: T1 }, week: { usedPercent: 83, resetsAt: W1 } };
  const weekOnly = { at: 2, week: { usedPercent: 84, resetsAt: W1 } };
  const before = { at: 3, fiveHour: { usedPercent: 0, resetsAt: T1 - 18000 }, week: { usedPercent: 84, resetsAt: W1 } };
  assert.equal(newerReading(limit, weekOnly, now).fiveHour?.usedPercent, 100);
  assert.equal(newerReading(limit, weekOnly, now).week?.usedPercent, 84);
  assert.equal(newerReading(limit, before, now).fiveHour?.usedPercent, 100);
  assert.equal(newerReading(before, limit, now).fiveHour?.usedPercent, 100, "either order");
  // Once that window is over, what the newer one says stands.
  assert.equal(newerReading(limit, weekOnly, T1 + 1).fiveHour, undefined);
  assert.equal(newerReading(limit, before, T1 + 1).fiveHour?.usedPercent, 0);
});
