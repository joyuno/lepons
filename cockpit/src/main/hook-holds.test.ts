import { test } from "node:test";
import assert from "node:assert/strict";

import { ASK_AWAY_S, hookHolds } from "./hook-holds.ts";
import { hookReply, RELEASE } from "../agent/claude-hooks.ts";
import type { HookCard } from "../shared/ipc.ts";

const perm = { hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "ls" } };
const ask = {
  hook_event_name: "PreToolUse",
  tool_name: "AskUserQuestion",
  tool_input: { questions: [{ header: "H", question: "Q?", multiSelect: false, options: [{ label: "A" }] }] },
};
const never = new AbortController().signal;

function setup() {
  const seen: HookCard[][] = [];
  const state = { idle: 0, run: () => {} };
  let n = 0;
  const holds = hookHolds({
    changed: (cards) => seen.push(cards),
    idleSeconds: () => state.idle,
    every: (run) => { state.run = run; },
    newId: () => `id${++n}`,
  });
  return { holds, seen, state };
}

const pending = (p: Promise<string>) => Promise.race([p.then(() => false), new Promise<boolean>((r) => setImmediate(() => r(true)))]);

test("a permission is held until answered", async () => {
  const { holds, seen } = setup();
  const p = holds.hold("local::a", perm, never);
  assert.equal(await pending(p), true);
  assert.equal(holds.cards().length, 1);
  assert.equal(holds.cards()[0]!.kind, "permission");
  assert.equal(holds.cards()[0]!.session, "local::a");
  assert.equal(seen.at(-1)?.length, 1);
  const id = holds.cards()[0]!.id;
  assert.equal(holds.answer(id, { do: "allow" }), true);
  assert.equal(await p, hookReply(perm, { do: "allow" }));
  assert.equal(holds.cards().length, 0);
  assert.equal(holds.answer(id, { do: "allow" }), false);
});

test("an answer that does not fit, or has no answers, releases", async () => {
  const { holds } = setup();
  const p = holds.hold("local::a", perm, never);
  holds.answer(holds.cards()[0]!.id, { do: "answers", answers: {} });
  assert.equal(await p, RELEASE);
});

test("release, gone, session end, quit answer {}", async () => {
  const { holds } = setup();
  const a = holds.hold("local::a", perm, never);
  holds.release(holds.cards()[0]!.id);
  assert.equal(await a, RELEASE);
  assert.equal(holds.cards().length, 0);

  const ctl = new AbortController();
  const b = holds.hold("local::a", perm, ctl.signal);
  ctl.abort();
  assert.equal(await b, RELEASE);
  assert.equal(holds.cards().length, 0);

  const c = holds.hold("local::a", perm, never);
  const other = holds.hold("local::b", perm, never);
  holds.endSession("local::a");
  assert.equal(await c, RELEASE);
  assert.equal(holds.cards().length, 1);
  assert.equal(holds.cards()[0]!.session, "local::b");

  holds.releaseAll();
  assert.equal(await other, RELEASE);
  assert.equal(holds.cards().length, 0);
});

test("not a card: released at once", async () => {
  const { holds, seen } = setup();
  const r = await holds.hold("local::a", { hook_event_name: "PermissionRequest", tool_name: "ExitPlanMode" }, never);
  assert.equal(r, RELEASE);
  assert.equal(seen.length, 0);
});

test("several per session, oldest first", async () => {
  const { holds } = setup();
  const p1 = holds.hold("local::a", perm, never);
  const p2 = holds.hold("local::a", perm, never);
  void holds.hold("local::b", perm, never);
  const ids = holds.cards().map((c) => c.id);
  assert.deepEqual(ids, ["id1", "id2", "id3"]);
  holds.answer("id2", { do: "deny" });
  await p2;
  assert.deepEqual(holds.cards().map((c) => c.id), ["id1", "id3"]);
  assert.equal(await pending(p1), true);
});

test("a question is held only while its chat is on screen and the PC is in use", async () => {
  const { holds, state } = setup();
  holds.views([]);
  assert.equal(await holds.hold("local::a", ask, never), RELEASE);

  holds.views(["local::a"]);
  const p = holds.hold("local::a", ask, never);
  assert.equal(await pending(p), true);
  assert.equal(holds.cards()[0]!.kind, "ask");
  holds.views([]);
  assert.equal(await p, RELEASE);

  holds.views(["local::a"]);
  const q = holds.hold("local::a", ask, never);
  const keep = holds.hold("local::a", perm, never);
  state.idle = ASK_AWAY_S;
  state.run();
  assert.equal(await q, RELEASE);
  assert.equal(holds.cards().length, 1);
  assert.equal(holds.cards()[0]!.kind, "permission");
  holds.views([]);
  assert.equal(holds.cards().length, 1);
  assert.equal(await pending(keep), true);
});

test("a malformed answer releases the request and removes the card", async () => {
  const { holds } = setup();
  holds.views(["local::a"]);
  const q = holds.hold("local::a", ask, never);
  const p = holds.hold("local::a", perm, never);
  assert.equal(holds.answer(holds.cards()[0]!.id, { do: "answers" } as never), true);
  assert.equal(await q, RELEASE);
  assert.equal(holds.answer(holds.cards()[0]!.id, undefined as never), true);
  assert.equal(await p, RELEASE);
  assert.equal(holds.cards().length, 0);
});

test("a question is refused at once when the PC is already idle", async () => {
  const { holds, state, seen } = setup();
  holds.views(["local::a"]);
  state.idle = ASK_AWAY_S;
  assert.equal(await holds.hold("local::a", ask, never), RELEASE);
  assert.equal(seen.length, 0);
});
