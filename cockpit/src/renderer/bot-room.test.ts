import assert from "node:assert/strict";
import { test } from "node:test";
import { setLocale } from "../i18n/i18n.ts";
import type { BotRow, FeedItem, RoomItem } from "../shared/ipc.ts";
import { keepCards, planOf, plansOf, planStateText, roomChief, thinkingBots } from "./bot-room.ts";

setLocale("ko");

const bot = (over: Partial<BotRow>): BotRow => ({ id: "b", slug: "b", name: "봇", handle: "봇", picture: "pic:01", nodeId: "n", repoId: "r", folder: "/f", executor: "claude", role: "r", permit: { chat: "ask", scheduled: "auto" }, fresh: false, jobs: [], ...over });

test("the room's leader is the leader bot; a helper is never it", () => {
  assert.equal(roomChief([bot({ id: "a" })]), undefined);
  assert.equal(roomChief([bot({ id: "c", chief: true })])?.id, "c");
  assert.equal(roomChief([bot({ id: "h", chief: true, helper: true })]), undefined);
});

test("the chief's plan is the handoffs after the person's message; a reply from that bot marks it done", () => {
  const items: RoomItem[] = [
    { id: "u", at: 1, kind: "user", text: "고쳐 줘", mode: "auto", to: ["c"] },
    { id: "h1", at: 2, kind: "handoff", from: "c", to: "a", mode: "handoff", text: "원인 찾기" },
    { id: "h2", at: 3, kind: "handoff", from: "c", to: "b", mode: "handoff", text: "검토" },
    { id: "r1", at: 4, kind: "reply", bot: "a", text: "고쳤어요" },
  ];
  assert.deepEqual(planOf(items, "u", (id) => id === "b"), [{ bot: "a", task: "원인 찾기", state: "done" }, { bot: "b", task: "검토", state: "working" }]);
});

test("the plan is the chief's first turn: asks, other bots' handoffs, later handoffs and the next message stay out", () => {
  const items: RoomItem[] = [
    { id: "u", at: 1, kind: "user", text: "고쳐 줘", mode: "auto", to: ["c"] },
    { id: "h1", at: 2, kind: "handoff", from: "c", to: "a", mode: "handoff", text: "원인 찾기" },
    { id: "q", at: 3, kind: "handoff", from: "c", to: "b", mode: "ask", text: "어때?" },
    { id: "x", at: 4, kind: "handoff", from: "a", to: "b", mode: "handoff", text: "넘김" },
    { id: "h2", at: 5, kind: "handoff", from: "c", to: "d", mode: "handoff", text: "쓰기" },
    { id: "rc", at: 6, kind: "reply", bot: "c", text: "맡겼어요" },
    { id: "h3", at: 7, kind: "handoff", from: "c", to: "b", mode: "handoff", text: "나중 일" },
    { id: "u2", at: 8, kind: "user", text: "또", mode: "auto", to: ["c"] },
    { id: "ra", at: 9, kind: "reply", bot: "a", text: "다음 일 끝" },
  ];
  // a's first reply after its handoff (at 9, after the next message) still finishes its step.
  assert.deepEqual(planOf(items, "u", () => false), [{ bot: "a", task: "원인 찾기", state: "done" }, { bot: "d", task: "쓰기", state: "waiting" }]);
});

test("a step whose bot could not answer is failed, not done", () => {
  const items: RoomItem[] = [
    { id: "u", at: 1, kind: "user", text: "고쳐 줘", mode: "auto", to: ["c"] },
    { id: "h1", at: 2, kind: "handoff", from: "c", to: "a", mode: "handoff", text: "원인 찾기" },
    { id: "h2", at: 3, kind: "handoff", from: "c", to: "b", mode: "handoff", text: "검토" },
    { id: "ra", at: 4, kind: "reply", bot: "a", failed: "no_answer" },
  ];
  assert.deepEqual(planOf(items, "u", () => false).map((s) => s.state), ["failed", "waiting"]);
});

test("a bot's one reply settles only its oldest waiting handoff: two plans do not share it", () => {
  const items: RoomItem[] = [
    { id: "u1", at: 1, kind: "user", text: "하나", mode: "auto", to: ["c"] },
    { id: "h1", at: 2, kind: "handoff", from: "c", to: "a", mode: "handoff", text: "일 1" },
    { id: "h2", at: 3, kind: "handoff", from: "c", to: "b", mode: "handoff", text: "일 2" },
    { id: "u2", at: 4, kind: "user", text: "둘", mode: "auto", to: ["c"] },
    { id: "h3", at: 5, kind: "handoff", from: "c", to: "a", mode: "handoff", text: "일 3" },
    { id: "h4", at: 6, kind: "handoff", from: "c", to: "b", mode: "handoff", text: "일 4" },
    { id: "ra", at: 9, kind: "reply", bot: "a", text: "일 1 끝" },
  ];
  const plans = plansOf(items, () => false);
  assert.deepEqual(plans.get("u1")!.map((s) => s.state), ["done", "waiting"]);
  assert.deepEqual(plans.get("u2")!.map((s) => s.state), ["waiting", "waiting"]);
});

test("only the newest plan reads live work: an older unfinished step waits", () => {
  const items: RoomItem[] = [
    { id: "u1", at: 1, kind: "user", text: "하나", mode: "auto", to: ["c"] },
    { id: "h1", at: 2, kind: "handoff", from: "c", to: "a", mode: "handoff", text: "일 1" },
    { id: "h2", at: 3, kind: "handoff", from: "c", to: "b", mode: "handoff", text: "일 2" },
    { id: "u2", at: 4, kind: "user", text: "둘", mode: "auto", to: ["c"] },
    { id: "h3", at: 5, kind: "handoff", from: "c", to: "b", mode: "handoff", text: "일 3" },
    { id: "h4", at: 6, kind: "handoff", from: "c", to: "a", mode: "handoff", text: "일 4" },
  ];
  const plans = plansOf(items, (id) => id === "b");
  assert.deepEqual(plans.get("u1")!.map((s) => s.state), ["waiting", "waiting"]);
  assert.deepEqual(plans.get("u2")!.map((s) => s.state), ["working", "waiting"]);
});

test("a card unchanged since the last draw keeps its element, and what was picked on it", () => {
  type El = { id: string; picked?: number; collapsed?: boolean };
  const kept = new Map<string, { key: string; el: El }>();
  const card = (id: string, question: string): FeedItem => ({ id, botId: "a", at: "2026-12-15T00:00:00Z", kind: "decision", question, options: [{ label: "x" }, { label: "y" }], room: true });
  const draw = (c: FeedItem): El => ({ id: c.id });
  const carry = (from: El, to: El) => { to.collapsed = from.collapsed; };
  const [first, other] = keepCards(kept, [card("k", "고를까요?"), card("o", "다른 것")], draw, carry);
  first!.picked = 1;
  first!.collapsed = true;
  // Another card changed; this one did not.
  const [again, otherAgain] = keepCards(kept, [card("k", "고를까요?"), card("o", "바뀐 것")], draw, carry);
  assert.equal(again, first);
  assert.equal(again!.picked, 1);
  assert.notEqual(otherAgain, other);
  // This card changed: drawn again, still collapsed.
  const [redrawn] = keepCards(kept, [card("k", "다시 고를까요?")], draw, carry);
  assert.notEqual(redrawn, first);
  assert.equal(redrawn!.collapsed, true);
  assert.deepEqual([...kept.keys()], ["k"]);
});

test("a message to @-called bots has no 총괄 plan", () => {
  const items: RoomItem[] = [
    { id: "u", at: 1, kind: "user", text: "@a 봐 줘", mode: "at", to: ["a"] },
    { id: "h1", at: 2, kind: "handoff", from: "a", to: "b", mode: "handoff", text: "검토" },
    { id: "h2", at: 3, kind: "handoff", from: "a", to: "d", mode: "handoff", text: "쓰기" },
  ];
  assert.deepEqual(planOf(items, "u", () => false), []);
});

test("plan step words", () => {
  assert.deepEqual(["done", "working", "waiting", "failed"].map((s) => planStateText(s as never)), ["끝남", "일하는 중", "기다림", "실패"]);
});

test("a bot thinks while it owes an answer and works; its reply settles one message, an answer between bots none", () => {
  const items: RoomItem[] = [
    { id: "u1", at: 1, kind: "user", text: "둘 다 봐 줘", mode: "at", to: ["a", "b"] },
    { id: "r1", at: 2, kind: "reply", bot: "a", text: "봤어요" },
    { id: "h1", at: 3, kind: "handoff", from: "b", to: "c", mode: "handoff", text: "이어서" },
    { id: "h2", at: 4, kind: "handoff", from: "c", to: "a", mode: "answer", text: "" },
  ];
  const all = () => true;
  assert.deepEqual(thinkingBots(items, all), ["b", "c"]);
  assert.deepEqual(thinkingBots(items, (id) => id === "c"), ["c"], "only bots at work show dots");
  assert.deepEqual(thinkingBots([...items, { id: "r2", at: 5, kind: "reply", bot: "b", text: "끝" }], all), ["c"]);
});
