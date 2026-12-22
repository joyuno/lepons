import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

import { codexStartFlag, codexStartScript, newTalkRead, recordAfter, recordedId, recordFits } from "./session-start.ts";
import { claudeSessionStartCommand } from "./usage.ts";

const start = (o: object) => ({ hook_event_name: "SessionStart", session_id: "s", cwd: "/w", ...o });
test("startup and clear replace path and at; the sender's clock wins over receipt time", () => {
  assert.deepEqual(recordAfter(undefined, start({ source: "startup", transcript_path: "/h/.claude/projects/-w/a.jsonl" }), "1765500000", 9), { path: "/h/.claude/projects/-w/a.jsonl", at: 1765500000000 });
  assert.deepEqual(recordAfter({ path: "/x/a.jsonl", at: 1 }, start({ source: "clear", transcript_path: "C:\\Users\\a\\.claude\\projects\\C--w\\b.jsonl" }), undefined, 9), { path: "C:\\Users\\a\\.claude\\projects\\C--w\\b.jsonl", at: 9 });
  assert.deepEqual(recordAfter(undefined, start({ source: "startup" }), "x1", 9), { at: 9 });
});
test("compact keeps the earlier start", () => {
  assert.deepEqual(recordAfter({ path: "/x/a.jsonl", at: 5 }, start({ source: "compact", transcript_path: "/x/a.jsonl" }), "1765500000", 9), { path: "/x/a.jsonl", at: 5 });
});
test("Codex's null path and unusable paths give no path", () => {
  for (const transcript_path of [null, "rel/a.jsonl", "/x/../a.jsonl", "/x/a.json", "/x/a\n.jsonl", 3])
    assert.deepEqual(recordAfter(undefined, start({ source: "startup", transcript_path }), undefined, 9), { at: 9 });
});
test("any other post is not a SessionStart", () => {
  for (const body of [undefined, "x", { hook_event_name: "PermissionRequest" }, { hook_event_name: "PreToolUse" }])
    assert.equal(recordAfter({ at: 1 }, body, undefined, 9), undefined);
});

const hasSh = (() => { try { execFileSync("sh", ["-c", "true"]); return true; } catch { return false; } })();

test("posix flag is one -c argument", { skip: !hasSh }, () => {
  for (const home of ["/home/u", "/home/Jane Doe"]) {
    const argv = execFileSync("sh", ["-c", `set -- ${codexStartFlag(home, "posix")}; for a in "$@"; do printf '%s\\n' "$a"; done`], { encoding: "utf8" }).split("\n").slice(0, -1);
    assert.equal(argv.length, 2);
    const [c, v = ""] = argv;
    assert.equal(c, "-c");
    assert.match(v, /^hooks\.SessionStart=\[\{hooks=\[\{type='command',command='sh /);
    assert.ok(v.includes(`${home}/.lepons/codex-session-start.sh`), v);
    assert.doesNotMatch(v, /PermissionRequest|hooks\.state|trusted_hash/);
  }
});

test("cmd flag keeps a spaced home quoted", () => {
  const [, v = ""] = /^-c "(.*)"$/.exec(codexStartFlag("C:/Users/Jane Doe", "cmd"))!;
  assert.equal(/command='([^']*)'/.exec(v.replaceAll('\\"', '"'))![1], '"C:\\Users\\Jane Doe\\.lepons\\codex-session-start.cmd"');
});

test("scripts: posix is the Claude command; cmd is silent", () => {
  assert.equal(codexStartScript("posix"), "#!/bin/sh\n" + claudeSessionStartCommand + "\n");
  const cmd = codexStartScript("cmd");
  for (const s of ["curl.exe", "%LEPONS_SESSION%", ">nul", "exit /b 0", "--max-time 2"]) assert.ok(cmd.includes(s), s);
});

test("a home the quoting cannot carry gets no flag; a spaced one does", () => {
  assert.notEqual(codexStartFlag("/home/Jane Doe", "posix"), "");
  assert.notEqual(codexStartFlag("C:/Users/Jane Doe", "cmd"), "");
  assert.notEqual(codexStartFlag("/home/홍길동", "posix"), "");
  for (const home of ["/home/o'neil", "/home/a$b", "/home/a`b", "/home/a\\b", '/home/a"b', "/home/a;b"]) assert.equal(codexStartFlag(home, "posix"), "", home);
  for (const home of ["C:/Users/O'Brien", "C:/Users/a%b", "C:/Users/a&b", "C:/Users/a^b", "C:/Users/a|b", "C:/Users/Jane Doe (Work)", "C:/Users/a)b"]) assert.equal(codexStartFlag(home, "cmd"), "", home);
});

test("a reported record is used only by the AI that keeps that kind", () => {
  const rollout = "/h/.codex/sessions/2026/12/12/rollout-2026-12-12T01-02-03-abc.jsonl";
  const transcript = "C:\\Users\\a\\.claude\\projects\\C--w\\0b1c.jsonl";
  assert.deepEqual([recordFits("codex", rollout), recordFits("claude", rollout)], [true, false]);
  assert.deepEqual([recordFits("codex", transcript), recordFits("claude", transcript)], [false, true]);
});

test("a new conversation's chat shows none of the folder's older talk until one of its own events is read", () => {
  const at = (n: number) => ({ kind: "prompt" as const, at: n, text: `p${n}` });
  const old = { ok: true as const, workflow: { events: [at(50), at(90)], model: "claude-opus-5-5" } };
  const own = { ok: true as const, workflow: { events: [at(90), at(110)] } };
  assert.deepEqual(newTalkRead(100, old, 105, true), { read: { ok: true, workflow: { events: [] } }, done: false }, "the newest record is the last conversation's");
  assert.deepEqual(newTalkRead(100, own, 120, true), { read: own, done: true }, "its first prompt is written");
  assert.deepEqual(newTalkRead(100, old, 100 + 120_001, true), { read: old, done: true }, "given up on: another PC's clock may be behind");
  assert.deepEqual(newTalkRead(100, old, 100 + 600_000, false), { read: { ok: true, workflow: { events: [] } }, done: false }, "this PC's own clock: never given up on");
  const missing = { ok: false as const, reason: "no_transcript" as const, why: "unreachable" as const };
  assert.deepEqual(newTalkRead(100, missing, 105, true), { read: missing, done: false }, "a read that failed still says why");
});

test("a Claude record's conversation is its file's name; another AI's record or none is no conversation", () => {
  const id = "95c7d9d4-d741-4643-9f06-2e0f431f1a40";
  assert.equal(recordedId(`/home/u/.claude/projects/-w/${id}.jsonl`, "claude"), id);
  assert.equal(recordedId(`C:\\Users\\u\\.claude\\projects\\w\\${id}.jsonl`, "claude"), id);
  assert.equal(recordedId(`/home/u/.codex/sessions/rollout-2026-12-14T00-00-00-${id}.jsonl`, "claude"), undefined);
  assert.equal(recordedId(undefined, "claude"), undefined);
});
