import { test } from "node:test";
import assert from "node:assert/strict";

import { reachableSessions, sessionsText, type SessionRow } from "./sessions.ts";
import type { CandidateRepo } from "./catalog.ts";
import type { PhoneSession } from "../shared/ipc.ts";

const cand = (ownerNodeId: string, repoId: string, wireId: string) => ({ ownerNodeId, repoId, wireId }) as CandidateRepo;
const session = (over: Partial<PhoneSession>): PhoneSession =>
  ({ key: "n::r", nodeId: "n", repoId: "r", terminal: false, pc: "PC", folder: "api", mood: "working", agentName: "Claude", ...over }) as PhoneSession;
const row = (key: string, folder = "f"): SessionRow => ({ key, pc: "PC", folder, agent: "Claude", mood: "idle" });

test("keeps owned and granted sessions, drops the rest", () => {
  const candidates = [cand("me", "r1", "w1"), cand("other", "r2", "w2"), cand("other", "r3", "w3")];
  const sessions = [
    session({ key: "a", nodeId: "me", repoId: "r1" }),
    session({ key: "b", nodeId: "other", repoId: "r2" }),
    session({ key: "c", nodeId: "other", repoId: "r3" }),
    session({ key: "d", nodeId: "me", repoId: "unknown" }),
    session({ key: "e", nodeId: "me", repoId: "r1", terminal: true }),
    session({ key: "f", nodeId: "me", repoId: "r1", agentName: undefined }),
  ];
  assert.deepEqual(reachableSessions(sessions, candidates, "me", new Set(["w2"])).map((r) => r.key), ["a", "b"]);
});

test("a row carries only the scrubbed fields", () => {
  const s = session({
    nodeId: "me", repoId: "r1", worktree: "wt", bot: "Bo", preview: "secret", mood: "waiting",
    summary: { goal: "g", result: "x", now: { at: 1, kind: "note", text: "n" }, progress: { files: 1, fileNames: ["a.ts"], reads: 2, commands: 3, subagents: 4, running: 5, since: 9 } },
  });
  const [r] = reachableSessions([s], [cand("me", "r1", "w1")], "me", new Set());
  assert.deepEqual(r, {
    key: "n::r", pc: "PC", folder: "wt", agent: "Claude", bot: "Bo", mood: "waiting", goal: "g", now: "n", result: "x",
    progress: { files: 1, reads: 2, commands: 3, subagents: 4, running: 5 },
  });
  const [bare] = reachableSessions([session({ nodeId: "me", repoId: "r1" })], [cand("me", "r1", "w1")], "me", new Set());
  assert.deepEqual(Object.keys(bare!).sort(), ["agent", "folder", "key", "mood", "pc"]);
});

test("the text leaves out the caller and every key", () => {
  const text = sessionsText([row("n::r", "mine"), row("n::s", "theirs")], "n::r");
  assert.match(text, /theirs/);
  assert.doesNotMatch(text, /mine|n::/);
});

test("more than 30 sessions are cut with a count", () => {
  const rows = Array.from({ length: 31 }, (_, i) => row(`k${i}`, `folder${i}`));
  const lines = sessionsText(rows, undefined).split("\n");
  assert.equal(lines.at(-1), "…and 1 more");
  assert.equal(lines.filter((l) => l.startsWith("PC / ")).length, 30);
});

test("no rows says so", () => {
  assert.equal(sessionsText([], undefined), "No AI sessions are open in folders you can reach.");
});

test("a finished session shows its result, a working one its current step", () => {
  const both = { ...row("k"), goal: undefined, now: "step", result: "res" };
  const done = sessionsText([{ ...both, mood: "done" }], undefined);
  assert.match(done, /result: res/);
  assert.doesNotMatch(done, /now:/);
  const working = sessionsText([{ ...both, mood: "working" }], undefined);
  assert.match(working, /now: step/);
  assert.doesNotMatch(working, /result:/);
  const onlyNow = sessionsText([{ ...row("k"), mood: "done", now: "step" }], undefined);
  assert.match(onlyNow, /now: step/);
});
