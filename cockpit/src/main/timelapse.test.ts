import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { LapseFile, Timelapse } from "../shared/timelapse.ts";
import { localRead, remoteRead } from "./git-panel.ts";
import { lapseDiff, lapseShot, parseLapsePatch, parseLook, readTimelapse, type LapseSource } from "./timelapse.ts";

const FROM = Date.parse("2026-05-01T10:00:00.500Z");
const MIN = 60_000;
const iso = (at: number) => new Date(at).toISOString();
const noSh = spawnSync("sh", ["-c", "true"]).status !== 0;
const sh = (script: string) => new Promise<string>((resolve) =>
  execFile("sh", ["-c", script], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }, (_error, stdout) => resolve(stdout)));
const PNG = Buffer.from("\x89PNG\r\n\x1a\n0000", "latin1").toString("base64");

function tmp(): { top: string; done: () => void } {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "lepons-lapse-"))).replaceAll("\\", "/");
  return { top, done: () => rmSync(top, { recursive: true, force: true, maxRetries: 3 }) };
}
const git = (cwd: string, at: number, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_DATE: iso(at), GIT_COMMITTER_DATE: iso(at) } }).trim();
function put(root: string, path: string, text: string | Buffer, at: number): void {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
  utimesSync(join(root, path), at / 1000, at / 1000);
}

// ---- Claude's record, a line at a time ----
const line = (row: unknown) => `${JSON.stringify(row)}\n`;
const user = (at: number, content: unknown, more = {}) => line({ parentUuid: null, isSidechain: false, type: "user", message: { role: "user", content }, uuid: `u${at}`, timestamp: iso(at), ...more });
const typed = (at: number, text: string) => user(at, text, { origin: { kind: "human" } });
const says = (at: number, text: string) => line({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] }, timestamp: iso(at) });
const calls = (at: number, id: string, name: string, input: unknown) => line({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] }, timestamp: iso(at) });
const result = (at: number, id: string, content: unknown, toolUseResult: unknown, failed = false) =>
  user(at, [{ tool_use_id: id, type: "tool_result", content, ...(failed ? { is_error: true } : {}) }], { toolUseResult });
const edited = (at: number, filePath: string, lines = ["-old", "+new"]) =>
  result(at, `e${at}`, "ok", { filePath, oldString: "old", newString: "new", structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines }] });
const held = (text: string) => async () => ({ text, whole: true });

const local = (folder: string, text: string, more: Partial<LapseSource> = {}): LapseSource => ({ place: "p", agent: "claude", folder, read: localRead, record: held(text), path: `${folder}/../none.jsonl`, ...more });
async function lapseOf(source: LapseSource): Promise<Timelapse> {
  const got = await readTimelapse(source);
  assert.ok(got.ok, JSON.stringify(got));
  return got.lapse;
}
const named = (lapse: Timelapse) => Object.fromEntries(lapse.files.map((file) => [file.path, file])) as Record<string, LapseFile>;

test("the work starts at the newest message its person sent that began a turn", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  const before = typed(FROM - 9 * MIN, "older") + edited(FROM - 8 * MIN, `${top}/before.txt`);
  const work = typed(FROM, "이거 고쳐 줘") + edited(FROM + MIN, `${top}/a.txt`) + says(FROM + 2 * MIN, "다 했어요");
  put(top, "a.txt", "new\n", FROM);
  put(top, "before.txt", "x\n", FROM);
  const start = async (text: string) => { const lapse = await lapseOf(local(top, text)); return [lapse.prompt, lapse.from, Object.keys(named(lapse))]; };
  const expected = ["이거 고쳐 줘", FROM, ["a.txt"]];
  assert.deepEqual(await start(before + work), expected);
  const later = [
    user(FROM + 3 * MIN, "<task-notification>x</task-notification>", { origin: { kind: "task-notification" } }),
    user(FROM + 3 * MIN, "<command-name>/model</command-name>"),
    user(FROM + 3 * MIN, "<local-command-stdout>x</local-command-stdout>"),
    user(FROM + 3 * MIN, "a note", { isMeta: true }),
    user(FROM + 3 * MIN, "a summary", { isCompactSummary: true }),
    user(FROM + 3 * MIN, "to a subagent", { isSidechain: true }),
    line({ type: "attachment", attachment: { type: "queued_command", prompt: "while it works", origin: { kind: "human" } }, timestamp: iso(FROM + 3 * MIN) }),
    typed(FROM + 3 * MIN, "[레폰스:예약] 아침 일"),
    typed(FROM + 3 * MIN, "[레폰스:@리뷰어 답] 괜찮아요 (Lepons relayed this.)"),
  ];
  for (const one of later) assert.deepEqual(await start(before + work + one), expected, one);
  assert.equal((await start(before + work + user(FROM + 4 * MIN, [{ type: "text", text: "그림" }, { type: "image", source: {} }])))[0], "그림");
  assert.equal((await start(before + work + typed(FROM + 4 * MIN, "[레폰스:지휘실] 다들")))[0], "다들", "the group room is the person writing");
  assert.deepEqual(await readTimelapse(local(top, says(FROM, "hi"))), { ok: false, reason: "none" });
});

test("a longer record is asked for by doubling, and one past 64 MB is cut", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  put(top, "a.txt", "new\n", FROM);
  const all = typed(FROM, "go") + edited(FROM + MIN, `${top}/a.txt`) + says(FROM + 2 * MIN, "done");
  const asked: number[] = [];
  const found = await lapseOf(local(top, "", { record: async (bytes) => { asked.push(bytes / 1024 / 1024); return asked.length < 3 ? { text: edited(FROM + MIN, `${top}/a.txt`), whole: false } : { text: all, whole: false }; } }));
  assert.deepEqual([asked, found.from, found.cut], [[4, 8, 16], FROM, undefined]);
  asked.length = 0;
  const cut = await lapseOf(local(top, "", { record: async (bytes) => { asked.push(bytes / 1024 / 1024); return { text: `{"half":\n${edited(FROM + MIN, `${top}/a.txt`)}${line({ type: "last-prompt", lastPrompt: "go", sessionId: "s" })}`, whole: false }; } }));
  assert.deepEqual([asked, cut.from, cut.cut, cut.prompt], [[4, 8, 16, 32, 64], FROM + MIN, true, "go"]);
  assert.deepEqual(await readTimelapse(local(top, "", { record: async () => "unreachable" })), { ok: false, reason: "unreachable" });
});

/** A repository with work in it: one commit before, one during, and the rest left in the folder. */
function worked(top: string): { folder: string; text: string } {
  const folder = `${top}/pro'ject $x`;
  mkdirSync(folder);
  git(folder, FROM - 60 * MIN, "init", "-q", "-b", "main");
  for (const [key, value] of [["user.email", "t@example.com"], ["user.name", "T"], ["core.autocrlf", "false"]] as const) git(folder, FROM, "config", key, value);
  const old = FROM - 50 * MIN;
  put(folder, "sub/한글 이름.ts", "one\ntwo\nthree\n", old);
  for (const name of ["dirty.txt", "back.txt", "gone.txt", "byhand.txt", "committed.txt", ".env"]) put(folder, name, "one\n", old);
  put(folder, ".gitignore", "out/\n", old);
  git(folder, FROM - 40 * MIN, "add", "-A", "-f");
  git(folder, FROM - 40 * MIN, "commit", "-q", "-m", "before");
  put(folder, "dirty.txt", "left like this before\n", FROM - 30 * MIN);
  put(folder, "loose-old.txt", "x\n", FROM - 30 * MIN);

  put(folder, "committed.txt", "one\ntwo\n", FROM + MIN);
  git(folder, FROM + 2 * MIN, "commit", "-q", "-m", "during", "committed.txt");
  put(folder, "sub/한글 이름.ts", "one\n2\nthree\nfour\n", FROM + 3 * MIN);
  put(folder, "sub/new.ts", "a\nb", FROM + 3 * MIN);
  put(folder, "pic.png", Buffer.from([0x89, 0, 1, 2]), FROM + 3 * MIN);
  put(folder, "byhand.txt", "one more\n", FROM + 4 * MIN);
  put(folder, ".env", "KEY=hunter2\n", FROM + 4 * MIN);
  put(folder, "out/built.js", "x\n", FROM + 4 * MIN);
  unlinkSync(join(folder, "gone.txt"));
  const text = typed(FROM, "go")
    + edited(FROM + 3 * MIN, process.platform === "win32" ? `${folder}/sub/한글 이름.ts`.replaceAll("/", "\\") : `${folder}/sub/한글 이름.ts`)
    + edited(FROM + 3 * MIN + 1, `${folder}/sub/한글 이름.ts`)
    + result(FROM + 3 * MIN + 2, "w", "ok", { type: "create", filePath: `${folder}/sub/new.ts`, content: "a\nb", structuredPatch: [], originalFile: null })
    + edited(FROM + 3 * MIN + 3, `${folder}/back.txt`) + edited(FROM + 3 * MIN + 4, `${folder}/out/built.js`) + edited(FROM + 3 * MIN + 5, `${top}/elsewhere.txt`)
    + result(FROM + 3 * MIN + 6, "b", "ok", { stdout: "", bashEditDiff: { files: [], moreFiles: 0, changedFiles: [`${folder}/gone.txt`], deletedFiles: [`${folder}/gone.txt`] } })
    + says(FROM + 5 * MIN, "끝");
  return { folder, text };
}

test("git and the record together: what changed in the work, and nothing that was so before", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  const { folder, text } = worked(top);
  const lapse = await lapseOf(local(folder, text));
  const files = named(lapse);
  assert.deepEqual(Object.keys(files).sort(), [".env", "byhand.txt", "committed.txt", "gone.txt", "pic.png", "sub/new.ts", "sub/한글 이름.ts"]);
  assert.deepEqual(files["sub/한글 이름.ts"], { path: "sub/한글 이름.ts", kind: "changed", added: 2, removed: 1, lines: 4, marks: [[2, 1, -1], [2, 1, 1], [4, 1, 1]], times: [FROM + 3 * MIN, FROM + 3 * MIN + 1] });
  assert.deepEqual(files["sub/new.ts"], { path: "sub/new.ts", kind: "new", added: 2, removed: 0, lines: 2, marks: [[1, 2, 1]], times: [FROM + 3 * MIN + 2] });
  assert.deepEqual(files["gone.txt"], { path: "gone.txt", kind: "deleted", added: 0, removed: 1, lines: 1, marks: [[1, 1, -1]], times: [FROM + 3 * MIN + 6] });
  assert.deepEqual([files["byhand.txt"]!.gitOnly, files["byhand.txt"]!.times], [true, [FROM + 4 * MIN]]);
  assert.deepEqual([files["committed.txt"]!.gitOnly, files["committed.txt"]!.times], [true, [Math.floor((FROM + 2 * MIN) / 1000) * 1000]]);
  assert.deepEqual([files["pic.png"]!.binary, files["pic.png"]!.lines, files[".env"]!.secret], [true, 0, true]);
  assert.deepEqual([lapse.git, lapse.from, lapse.to, lapse.commits.length, lapse.said], [true, FROM, FROM + 5 * MIN, 1, "끝"]);
  // Tracked: seven at the root with .gitignore, the deleted one in git's list still; and the two new files.
  assert.deepEqual(lapse.folders, { "": 8, sub: 2 });

  const diff = await lapseDiff("p", "sub/한글 이름.ts", localRead);
  assert.ok(diff.ok && diff.diff.includes("+++ b/sub/한글 이름.ts") && diff.diff.includes("\n-two\n+2\n"));
  const fresh = await lapseDiff("p", "sub/new.ts", localRead);
  assert.ok(fresh.ok && fresh.diff.includes("--- /dev/null") && fresh.diff.includes("+a\n+b"));
  assert.deepEqual(await lapseDiff("p", ".env", localRead), { ok: false, reason: "secret" });
  assert.deepEqual(await lapseDiff("p", "pic.png", localRead), { ok: false, reason: "binary" });
  for (const path of ["dirty.txt", "../elsewhere.txt", "back.txt"]) assert.deepEqual(await lapseDiff("p", path, localRead), { ok: false, reason: "gone" }, path);

  // A folder inside: its own files, by its own names.
  const sub = await lapseOf(local(`${folder}/sub`, text));
  assert.deepEqual(sub.files.map((file) => [file.path, file.added]).sort(), [["new.ts", 2], ["한글 이름.ts", 2]]);
  assert.deepEqual(sub.folders, { "": 2 });
  assert.ok((await lapseDiff("p", "한글 이름.ts", localRead)).ok);

  // No reflog (a fresh clone): the last commit before.
  git(folder, FROM, "reflog", "expire", "--expire=now", "--all");
  assert.deepEqual(named(await lapseOf(local(folder, text))), files);
});

test("a work tree beside its repository shows its own files", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  const { folder } = worked(top);
  git(folder, FROM + 5 * MIN, "worktree", "add", "-q", `${top}/tree`, "-b", "task");
  put(top, "tree/back.txt", "new\n", FROM + 7 * MIN);
  const text = typed(FROM + 6 * MIN, "go") + edited(FROM + 7 * MIN, `${top}/tree/back.txt`) + edited(FROM + 7 * MIN, `${folder}/byhand.txt`) + says(FROM + 8 * MIN, "ok");
  assert.deepEqual((await lapseOf(local(`${top}/tree`, text))).files.map((file) => file.path), ["back.txt"]);
});

test("over SSH the same is read, in few commands", { skip: noSh }, async (t) => {
  const { top, done } = tmp();
  t.after(done);
  const { folder, text } = worked(top);
  // A subagent's change and failure are in a record of its own.
  const agent = calls(FROM + MIN, "t1", "Bash", { command: "npm test", description: "Run tests" }) + result(FROM + 2 * MIN, "t1", "Exit code 1\nError: boom", "Error", true) + edited(FROM + 4 * MIN, `${folder}/byhand.txt`);
  mkdirSync(`${top}/rec 1/subagents`, { recursive: true });
  put(top, "rec 1/subagents/agent-a1.jsonl", agent, Date.now());
  put(top, "rec 1/subagents/agent-old.jsonl", edited(FROM + MIN, `${folder}/sub/new.ts`), FROM - 60 * MIN);
  let trips = 0;
  const run = (script: string) => { trips++; return sh(script); };
  const path = `${top}/rec 1.jsonl`;
  const here = await lapseOf(local(folder, text, { path }));
  assert.equal(named(here)["byhand.txt"]!.gitOnly, undefined, "the subagent's record names it");
  assert.deepEqual(here.failures, [{ at: FROM + 2 * MIN, what: "Bash · Run tests", why: "Error: boom" }]);
  const there = await lapseOf(local(folder, text, { path, run, read: remoteRead(run) }));
  // stat gives whole seconds there.
  const rounded = (lapse: Timelapse) => ({ ...lapse, files: lapse.files.map((file) => ({ ...file, times: file.times.map((at) => Math.floor(at / 1000)) })) });
  assert.deepEqual(rounded(there), rounded(here));
  // Two of them side by side: the files the record names, and those only git does.
  assert.ok(trips <= 8, `${trips} commands`);
  assert.deepEqual(await readTimelapse(local(folder, text, { run: async () => undefined, read: remoteRead(async () => undefined) })), { ok: false, reason: "unreachable" });
});

test("without git the record alone tells", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  put(top, "made.txt", "a\nc\n", FROM);
  put(top, "changed.txt", "x\nnew\n", FROM);
  put(top, ".env", "KEY=2\n", FROM);
  const text = typed(FROM, "go")
    + result(FROM + 1, "w", "ok", { type: "create", filePath: `${top}/made.txt`, content: "a\nb\n", structuredPatch: [], originalFile: null })
    + result(FROM + 2, "e", "ok", { filePath: `${top}/made.txt`, structuredPatch: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [" a", "-b", "+c"] }] })
    + edited(FROM + 3, `${top}/changed.txt`) + edited(FROM + 4, `${top}/.env`, ["-KEY=hunter1", "+KEY=2"])
    + result(FROM + 5, "g", "ok", { type: "create", filePath: `${top}/tmp.txt`, content: "x", structuredPatch: [], originalFile: null });
  const lapse = await lapseOf(local(top, text));
  assert.deepEqual([lapse.git, lapse.folders, lapse.commits], [false, {}, []]);
  assert.deepEqual(named(lapse)["made.txt"], { path: "made.txt", kind: "new", added: 3, removed: 1, lines: 2, marks: [[1, 2, 1], [2, 1, -1], [2, 1, 1]], times: [FROM + 1, FROM + 2] });
  assert.deepEqual(lapse.files.map((file) => file.path), [".env", "changed.txt", "made.txt"], "made and removed again: not shown");
  const diff = await lapseDiff("p", "changed.txt", localRead);
  assert.deepEqual(diff, { ok: true, diff: "diff --git a/changed.txt b/changed.txt\n--- a/changed.txt\n+++ b/changed.txt\n@@ -1,1 +1,1 @@\n-old\n+new\n" });
  assert.deepEqual(await lapseDiff("p", ".env", localRead), { ok: false, reason: "secret" });
});

test("an AI whose record is not read: git from the time given, or nothing", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  const { folder } = worked(top);
  const source: LapseSource = { place: "p", agent: "gemini" as never, folder, read: localRead, from: FROM, prompt: "go", now: FROM + 9 * MIN };
  const lapse = await lapseOf(source);
  assert.ok(lapse.files.length === 6 && lapse.files.every((file) => file.gitOnly), "a file only deleted has no time of its own");
  assert.deepEqual([lapse.prompt, lapse.to, lapse.said, lapse.failures], ["go", FROM + 9 * MIN, undefined, []]);
  mkdirSync(`${top}/plain`);
  assert.deepEqual(await readTimelapse({ ...source, folder: `${top}/plain` }), { ok: false, reason: "none" });
});

test("failures say what and why in one line each, never a secret, and leave out what the person refused", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  const failed = (n: number, name: string, input: unknown, output: string) => calls(FROM + n, `c${n}`, name, input) + result(FROM + n, `c${n}`, output, `Error: ${output}`, true);
  const lapse = await lapseOf(local(top, typed(FROM, "go")
    + failed(1, "Bash", { command: "curl -H 'Authorization: Bearer abcdef123456' x" }, "Exit code 22\n\x1b[31mcurl: (22) The requested URL returned error: 401 token=sekrit99\x1b[0m")
    + failed(2, "Bash", { command: "cat .env; false" }, "Exit code 1\nDB_PASS=hunter2")
    + failed(3, "Edit", { file_path: `${top}/a.ts` }, "<tool_use_error>String to replace not found in file.</tool_use_error>")
    + failed(4, "mcp__x__browser_click", {}, "### Error\nTypeError: no button")
    + failed(5, "Bash", { command: "rm x" }, "The user doesn't want to proceed with this tool use.")
    + failed(6, "Bash", { command: "y" }, `Exit code 1\n0 failed\nTraceback (most recent call last):\n  File "x.py", line 1\nValueError: ${"z".repeat(300)}`)));
  assert.deepEqual(lapse.failures.map(({ what }) => what), ["Bash · curl -H 'Authorization: Bearer ***' x", "Bash · cat .env; false", "Edit a.ts", "browser_click", "Bash · y"]);
  const whys = lapse.failures.map(({ why }) => why);
  assert.match(whys[0]!, /returned error: 401 token=\*\*\*/);
  assert.deepEqual(whys.slice(1, 4), ["exit 1", "String to replace not found in file.", "TypeError: no button"]);
  assert.ok(whys[4]!.startsWith("ValueError: zz") && whys[4]!.length === 120);
  assert.ok(!/abcdef|sekrit|hunter/.test(JSON.stringify(lapse)));
});

test("pictures: the newest 60, one by one, the last read's only", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  const shot = (n: number) => result(FROM + n, `s${n}`, [{ type: "image", source: { type: "base64", media_type: "image/png", data: PNG } }], {});
  const lapse = await lapseOf(local(top, typed(FROM, "go") + Array.from({ length: 130 }, (_, n) => shot(n + 1)).join("")));
  assert.deepEqual([lapse.shots.length, lapse.shots[0]!.at, lapse.shots.at(-1)!.at], [60, FROM + 71, FROM + 130]);
  assert.equal(await lapseShot("p", lapse.shots[0]!.id), `data:image/png;base64,${PNG}`);
  await lapseOf(local(top, typed(FROM, "go")));
  assert.equal(await lapseShot("p", lapse.shots[0]!.id), undefined);
});

test("the AI's last words are whole paragraphs, 1,500 characters at most", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  const said = async (text: string) => (await lapseOf(local(top, typed(FROM, "go") + says(FROM + 1, "first") + says(FROM + 2, text)))).said!;
  assert.equal(await said(`${"a".repeat(900)}\n\n${"b".repeat(900)}`), "a".repeat(900));
  assert.equal((await said("c".repeat(2000))).length, 1500);
});

test("Codex: its items, as a rollout and as its history database write them", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  const event = (at: number, payload: unknown) => line({ timestamp: iso(at), type: "event_msg", payload });
  const item = (at: number, one: unknown) => event(at, { type: "item_completed", item: one });
  const asks = (at: number, text: string) => item(at, { type: "UserMessage", content: [{ type: "text", text }] });
  put(top, "a.txt", "2\n", FROM);
  put(top, "new.txt", "n\n", FROM);
  put(top, "b.txt", "2\n", FROM);
  put(top, "see it.png", Buffer.from(PNG, "base64"), FROM);
  put(top, "not.png", "secret words", FROM);
  const text = event(FROM - 9, { type: "task_started" }) + asks(FROM - 8, "older") + event(FROM - 1, { type: "task_started" }) + asks(FROM, "고쳐 줘")
    + item(FROM + 1, { type: "FileChange", status: "completed", changes: { [`${top}/a.txt`]: { type: "update", unified_diff: "@@ -1 +1 @@\n-1\n+2\n", move_path: null }, [`${top}/new.txt`]: { type: "add", content: "n\n" } } })
    + asks(FROM + 2, "while it works")
    + item(FROM + 3, { type: "FileChange", status: "completed", changes: [{ path: `${top}/b.txt`, kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-1\n+2\n" }] })
    + item(FROM + 4, { type: "FileChange", status: "failed", changes: [{ path: `${top}/see.png`, kind: { type: "update" }, diff: "" }] })
    + item(FROM + 5, { type: "CommandExecution", command: ["bash", "-lc", "npm test"], status: "failed", exit_code: 2, aggregated_output: "x\nError: boom\n" })
    + item(FROM + 6, { type: "CommandExecution", command: "rg nothing", status: "failed", exit_code: 1, aggregated_output: "" })
    + item(FROM + 7, { type: "ImageView", id: "i1", path: pathToFileURL(`${top}/see it.png`).href }) + item(FROM + 7, { type: "ImageView", id: "i2", path: `${top}/not.png` })
    + item(FROM + 8, { type: "AgentMessage", content: [{ text: "끝" }] });
  const { readFile } = await import("node:fs/promises");
  const lapse = await lapseOf(local(top, text, { agent: "codex", file: async (path) => readFile(path) }));
  assert.deepEqual([lapse.prompt, lapse.from, lapse.to, lapse.said], ["고쳐 줘", FROM, FROM + 8, "끝"]);
  assert.deepEqual(lapse.files.map((file) => [file.path, file.kind, file.added, file.removed]), [["a.txt", "changed", 1, 1], ["b.txt", "changed", 1, 1], ["new.txt", "new", 1, 0]]);
  assert.deepEqual(lapse.failures.map(({ what, why }) => [what, why]), [["Edit see.png", "exit 1"], ["Shell · npm test", "Error: boom"]]);
  assert.equal(await lapseShot("p", "i1"), `data:image/png;base64,${PNG}`);
  assert.equal(await lapseShot("p", "i2"), undefined, "no picture by its bytes");

  const patch = "*** Begin Patch\n*** Update File: a.txt\n@@\n-1\n+2\n*** Add File: new.txt\n+n\n*** End Patch";
  const older = await lapseOf(local(top, event(FROM - 1, { type: "task_started" }) + asks(FROM, "go") + line({ timestamp: iso(FROM + 1), type: "response_item", payload: { type: "custom_tool_call", name: "apply_patch", input: patch } }), { agent: "codex" }));
  assert.deepEqual(older.files.map((file) => [file.path, file.kind, file.added, file.removed]), [["a.txt", "changed", 1, 1], ["new.txt", "new", 1, 0]]);
});

test("git's own text: odd names, a file whose lines look like a diff, 40 marks at most", () => {
  const hunks = Array.from({ length: 50 }, (_, n) => `@@ -${n * 9 + 1} +${n * 9 + 1},${n === 45 ? 3 : 1} @@\n-x\n${"+y\n".repeat(n === 45 ? 3 : 1)}`).join("");
  const out = [':100644 100644 a b M\t"tab\\there.txt"', ":100644 000000 a b D\tgone.txt", ":000000 100644 a b A\tpic.png", '3\t1\t"tab\\there.txt"', "0\t2\tgone.txt", "-\t-\tpic.png", "",
    'diff --git "tab\\there.txt" "tab\\there.txt"', '--- "tab\\there.txt"', '+++ "tab\\there.txt"', "@@ -2 +2,3 @@ f() {", "--- gone.txt", "+++ gone.txt", "+diff --git x x", "+@@ -1 +1 @@", "\\ No newline at end of file",
    "diff --git gone.txt gone.txt", "--- gone.txt", "+++ /dev/null", "@@ -1,2 +0,0 @@", "-a", "-b", ""].join("\n");
  const entries = parseLapsePatch(out);
  assert.deepEqual(entries.get("tab\there.txt"), { path: "tab\there.txt", kind: "changed", added: 3, removed: 1, binary: false, marks: [[2, 1, -1], [2, 3, 1]] });
  assert.deepEqual(entries.get("gone.txt")!.marks, [[1, 2, -1]]);
  assert.equal(entries.get("pic.png")!.binary, true);
  assert.equal(parseLapsePatch(`:1 1 a b M\tm\n52\t50\tm\n\ndiff --git m m\n--- m\n+++ m\n${hunks}`).get("m")!.marks.length, 100);
  assert.deepEqual([...parseLook("12 5 ./a b:c.txt\n9 4 ./bin\n\n./a b:c.txt:3\n./bin:0\n")], [["a b:c.txt", { at: 12_000, lines: 3, binary: false }], ["bin", { at: 9000, lines: 0, binary: true }]]);
});

test("what was changed before the prompt is not told as the AI's", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  git(top, FROM - 24 * 60 * MIN, "init", "-q");
  const old = Array.from({ length: 20 }, (_, n) => `line ${n}`);
  put(top, "a.ts", `${old.join("\n")}\n`, FROM - 24 * 60 * MIN);
  git(top, FROM - 24 * 60 * MIN, "add", "-A");
  git(top, FROM - 24 * 60 * MIN, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "one");
  // The person's own, never committed: 300 lines on a.ts, and a file of its own.
  const mine = [...old, ...Array.from({ length: 300 }, (_, n) => `mine ${n}`)];
  put(top, "a.ts", `${["by the AI", ...mine.slice(1)].join("\n")}\n`, FROM + MIN);
  put(top, "b.ts", "one\ntwo\nthree\n", FROM + MIN);
  const hunk = (from: string, to: string) => [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: [`-${from}`, `+${to}`] }];
  const edit = (path: string, from: string, to: string) => result(FROM + MIN, path, "ok", { filePath: `${top}/${path}`, oldString: from, newString: to, structuredPatch: hunk(from, to) });
  const lapse = await lapseOf(local(top, typed(FROM, "go") + edit("a.ts", "line 0", "by the AI") + edit("b.ts", "1", "one")));
  assert.deepEqual(lapse.files.map(({ path, kind, added, removed, lines, marks }) => [path, kind, added, removed, lines, marks]), [
    ["a.ts", "changed", 1, 1, 320, [[1, 1, -1], [1, 1, 1]]],
    ["b.ts", "changed", 1, 1, 3, [[1, 1, -1], [1, 1, 1]]],
  ]);
  const diff = await lapseDiff("p", "a.ts", localRead);
  assert.ok(diff.ok && diff.diff.includes("+by the AI") && !diff.diff.includes("mine"));
});

test("a file the AI made, took away, or had a formatter go over is told by git, whole", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  git(top, FROM - 24 * 60 * MIN, "init", "-q");
  const old = Array.from({ length: 100 }, (_, n) => `line ${n}`);
  for (const name of ["gone.ts", "formatted.ts"]) put(top, name, `${old.join("\n")}\n`, FROM - 24 * 60 * MIN);
  git(top, FROM - 24 * 60 * MIN, "add", "-A");
  git(top, FROM - 24 * 60 * MIN, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "one");
  rmSync(join(top, "gone.ts"));
  put(top, "formatted.ts", `${old.map((text) => `  ${text}`).join("\n")}\n`, FROM + 2 * MIN);
  put(top, "made.ts", "x\n".repeat(30), FROM + 2 * MIN);
  git(top, FROM + 3 * MIN, "add", "made.ts");
  const edit = (path: string, more: object) => result(FROM + MIN, path, "ok", { filePath: `${top}/${path}`, oldString: "line 0", newString: "1", structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-line 0", "+1"] }], ...more });
  const lapse = await lapseOf(local(top, typed(FROM, "go") + edit("gone.ts", {}) + edit("formatted.ts", {}) + edit("made.ts", { type: "create", content: "x\n".repeat(10), structuredPatch: [] })));
  assert.deepEqual(lapse.files.map(({ path, kind, added, removed }) => [path, kind, added, removed]), [["formatted.ts", "changed", 100, 100], ["gone.ts", "deleted", 0, 100], ["made.ts", "new", 30, 0]]);
});

test("each folder's pictures stay when another's work is read", async (t) => {
  const { top, done } = tmp();
  t.after(done);
  const text = typed(FROM, "go") + result(FROM + 1, "s1", [{ type: "image", source: { type: "base64", media_type: "image/png", data: PNG } }], {});
  const { shots } = await lapseOf(local(top, text, { place: "first" }));
  await lapseOf(local(top, text, { place: "second" }));
  assert.equal(await lapseShot("first", shots[0]!.id), `data:image/png;base64,${PNG}`);
});
