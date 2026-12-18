import { test } from "node:test";
import assert from "node:assert/strict";

import { ANSWERING_AWAY_S, ASK_AWAY_S, hookHolds } from "./hook-holds.ts";
import { chatViewsNow } from "../renderer/hook-cards.ts";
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
  const answered: string[][] = [];
  const state = { idle: 0, run: () => {}, phone: false };
  let n = 0;
  const holds = hookHolds({
    changed: (cards, ids) => (seen.push(cards), answered.push(ids)),
    idleSeconds: () => state.idle,
    every: (run) => { state.run = run; },
    newId: () => `id${++n}`,
    keepAsks: () => state.phone,
  });
  return { holds, seen, state, answered };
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

test("the owner's order: a multi-select held, 1 and 2 ticked and 직접 입력 written, the window left and the PC idle meanwhile, then 제출: the answer still goes", async () => {
  // Seen on the installed build: the hold was let go while the card was being filled in (window focus lost, or 60 s
  // without input), Claude asked again in the terminal -- a question set from its first question -- and the card's
  // 제출 went nowhere: "질문이 바뀌어서 아무것도 보내지 않았어요", only the terminal could answer.
  const { holds, state } = setup();
  const multi = { ...ask, tool_input: { questions: [{ header: "H", question: "Q?", multiSelect: true, options: [{ label: "A" }, { label: "B" }, { label: "C" }] }] } };
  let answering = false;
  // As main.ts sendHookViews tells it, the card's boxes and words making it "answering" (chat-view answering()).
  const tell = (hidden: boolean) => {
    const now = chatViewsNow(["local::a"], () => true, hidden, () => answering);
    holds.views(now, now.filter(() => answering));
  };
  tell(false);
  const p = holds.hold("local::a", multi, never);
  assert.equal(await pending(p), true);
  answering = true; // 1 and 2 ticked, 직접 입력 open with words
  tell(true); // the window left (another app, to copy the words)
  state.idle = ASK_AWAY_S;
  state.run(); // and a minute without input
  assert.equal(holds.cards().length, 1, "still held");
  tell(false);
  assert.equal(holds.answer(holds.cards()[0]!.id, { do: "answers", answers: { "Q?": "A, B, my words" } }), true);
  assert.match(await p, /"answers":\{"Q\?":"A, B, my words"\}/);
  // Nothing begun on the card: away still lets it go, as before (the terminal and the phone can answer).
  state.idle = 0;
  const q = holds.hold("local::a", multi, never);
  assert.equal(await pending(q), true);
  answering = false;
  tell(true);
  assert.equal(await q, RELEASE);
});

test("a question being answered outlasts a minute idle, not ten: away for good, the phone can answer it", async () => {
  const { holds, state } = setup();
  holds.views(["local::a"], ["local::a"]);
  const p = holds.hold("local::a", ask, never);
  state.idle = ANSWERING_AWAY_S - 1;
  state.run();
  assert.equal(await pending(p), true);
  state.idle = ANSWERING_AWAY_S;
  state.run();
  assert.equal(await p, RELEASE);
});

test("a paired phone that answers held cards: no question is let go for idle, the other let-gos stay", async () => {
  const { holds, state } = setup();
  state.phone = true;
  holds.views(["local::a", "local::b"]);
  state.idle = ANSWERING_AWAY_S;
  const a = holds.hold("local::a", ask, never);
  const b = holds.hold("local::b", ask, never);
  assert.equal(await pending(a), true, "held although the PC is idle already");
  state.run();
  assert.equal(await pending(a), true, "not let go for idle");
  assert.equal(holds.cards().length, 2);
  holds.views(["local::b"]);
  assert.equal(await a, RELEASE, "the chat off the screen still lets it go");
  holds.endSession("local::b");
  assert.equal(await b, RELEASE, "and the session's end");
  // The phone unpaired (or an older app): idle lets go again.
  state.phone = false;
  holds.views(["local::a"]);
  state.idle = 0;
  const c = holds.hold("local::a", ask, never);
  state.idle = ASK_AWAY_S;
  state.run();
  assert.equal(await c, RELEASE);
});

test("ids answered are told with the cards and kept; a let-go or an empty answer is not answered", async () => {
  const { holds, answered } = setup();
  const p = holds.hold("local::a", perm, never);
  const q = holds.hold("local::a", perm, never);
  const r = holds.hold("local::a", perm, never);
  const [one, two, three] = holds.cards().map((card) => card.id);
  holds.answer(one!, { do: "allow" });
  await p;
  holds.release(two!);
  await q;
  holds.answer(three!, { do: "answers", answers: {} });
  assert.equal(await r, RELEASE);
  assert.equal(holds.answered(one!), true);
  assert.equal(holds.answered(two!), false);
  assert.equal(holds.answered(three!), false);
  assert.deepEqual(answered.at(-1), [one]);
  assert.equal(holds.answer(one!, { do: "deny" }), false, "first wins");
});

test("with a phone that answers held cards, a question stays held with the window away or its pane behind a zoom, and one arriving then is held", async () => {
  const { holds, state } = setup();
  state.phone = true;
  holds.views(["local::a"], [], ["local::a", "local::b"]);
  const a = holds.hold("local::a", ask, never);
  // The window left (blur, minimise) or a zoom hid the pane: on screen is nothing, the chats are still on in their panes.
  holds.views([], [], ["local::a", "local::b"]);
  assert.equal(await pending(a), true, "not let go for the window being away");
  const b = holds.hold("local::b", ask, never);
  assert.equal(await pending(b), true, "one arriving with the window away is held too");
  state.run();
  assert.equal(holds.cards().length, 2);
  // Its chat view turned off, or its pane closed: no chat to show it, let go to the terminal.
  holds.views([], [], ["local::b"]);
  assert.equal(await a, RELEASE);
  assert.equal(await holds.hold("local::c", ask, never), RELEASE, "a session with no chat on in a pane is not held");
  // The phone signs out: the next look lets go of what only it kept, as the window away would have.
  state.phone = false;
  state.run();
  assert.equal(await b, RELEASE);
});

test("without such a phone, the window away lets go as before, and nothing arriving then is held", async () => {
  const { holds } = setup();
  holds.views(["local::a"], [], ["local::a"]);
  const a = holds.hold("local::a", ask, never);
  assert.equal(await pending(a), true);
  holds.views([], [], ["local::a"]);
  assert.equal(await a, RELEASE);
  assert.equal(await holds.hold("local::a", ask, never), RELEASE);
  // A permission is held whatever the window does, as today.
  const p = holds.hold("local::a", perm, never);
  assert.equal(await pending(p), true);
});
