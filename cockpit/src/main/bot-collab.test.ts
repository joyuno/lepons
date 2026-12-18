import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { withoutAiNotes } from "../agent/bot-collab.ts";
import { botPreamble, type Bot } from "../agent/bots.ts";
import { botKey } from "../shared/ipc.ts";
import { scratchDir } from "../scratch-dir.ts";
import { owns } from "../workflow/owner.ts";
import { BotCollab, collabNeedsYou, findHelper, helperInput, helperRole, LINE_END, type Result } from "./bot-collab.ts";
import { answerFeed } from "./bots.ts";
import { BotFeedStore, RoomStore, TextMapStore } from "./stores.ts";

const bot = (id: string, extra: Partial<Bot> = {}): Bot => ({
  id, slug: id, name: id, handle: id, picture: "pic:01", nodeId: "n1", repoId: "r1", folder: "/work/app", executor: "claude",
  role: "", permit: { chat: "ask", scheduled: "ask" }, fresh: false, jobs: [], ...extra,
});
const key = (b: Bot): string => botKey(b);
const errorOf = (r: Result<object>): string => (r.ok ? assert.fail("expected an error") : r.error);

function harness(bots: Bot[] = ["a", "b", "c", "d", "e"].map((id) => bot(id)), lookRuns: Array<{ bot: Bot; resolve(output: string): void; reject(): void }> = []) {
  const dir = scratchDir("lepons-collab-");
  const feedPath = join(dir, "feed.json");
  const feed = new BotFeedStore(feedPath);
  const room = new RoomStore(join(dir, "room.json"));
  const looks = new TextMapStore(join(dir, "looks.json"));
  const sent: Array<{ botId: string; id: string; text: string }> = [];
  const busy = new Set<string>();
  let n = 0;
  let changed = 0;
  const state = { bots };
  const h = {
    get bots(): Bot[] { return state.bots; },
    set bots(list: Bot[]) { state.bots = list; },
    feed, room, looks, sent, busy, feedPath,
    changed: () => changed,
    collab: new BotCollab({
      bots: () => state.bots, feed, room, looks,
      // As the real scheduler: the bot is busy as soon as send takes the message.
      send: (botId, message) => { sent.push({ botId, ...message }); busy.add(botId); },
      busy: (id) => busy.has(id),
      canAnswer: (b) => b.executor === "claude" || b.executor === "codex",
      look: (b) => new Promise<string>((resolve, reject) => void lookRuns.push({ bot: b, resolve, reject: () => reject(new Error("fail")) })),
      changed: () => void changed++,
      newId: () => `m${++n}`,
    }),
    feedOf: (id: string) => feed.list().filter((i) => i.botId === id),
    byId: (id: string): Bot => state.bots.find((b) => b.id === id)!,
    /** `from` asks `to`, and `to` starts on it. */
    hop(from: string, to: string): void {
      assert.equal(h.collab.messageBot(key(h.byId(from)), { to, text: "x", mode: "ask" }).ok, true);
      h.collab.turn({ botId: to, messageId: sent.at(-1)!.id, status: "typed" });
    },
  };
  return h;
}

test("an ask reaches the other bot and its answer comes back to the asker", () => {
  const h = harness();
  const r = h.collab.messageBot(key(h.byId("a")), { to: "@b", text: "PR 봐 줘", mode: "ask" });
  assert.equal(r.ok, true);
  assert.equal(r.ok && r.detail, "asked @b. Its answer comes as your next message, starting [레폰스:@b 답]. End your turn now.");
  assert.match(h.sent.at(-1)!.text, /^\[레폰스:@a 질문\] PR 봐 줘 \(Answer in this turn/);
  assert.equal(h.sent.at(-1)!.botId, "b");
  const item = h.feedOf("a")[0]!;
  assert.deepEqual(item.kind === "handoff" && [item.to, item.mode, item.text], ["b", "ask", "PR 봐 줘"]);
  // The handoff kind survives a reload (stores.ts FEED_KINDS).
  assert.equal(new BotFeedStore(h.feedPath).list()[0]!.kind, "handoff");
  assert.ok(h.changed() >= 1);
  h.collab.turn({ botId: "b", messageId: h.sent.at(-1)!.id, status: "typed" });
  h.collab.turn({ botId: "b", messageId: h.sent.at(-1)!.id, status: "done", answer: "괜찮아요" });
  assert.deepEqual(h.sent.at(-1), { botId: "a", id: "m2", text: `[레폰스:@b 답] 괜찮아요${LINE_END}`, answer: true }, "marked answer: the one message a paused bot still takes");
  assert.equal(h.room.list().length, 0, "a chat chain writes nothing in the room");
});

test("a handoff tells the caller it is theirs now, and says so when the target is busy", () => {
  const h = harness();
  h.collab.messageBot(key(h.byId("c")), { to: "b", text: "먼저", mode: "handoff" });
  const r = h.collab.messageBot(key(h.byId("a")), { to: "B", text: "배포해 줘", mode: "handoff" });
  assert.equal(r.ok && r.detail, "handed to @b; it is busy and gets this when free. It is theirs now; end your turn.");
  assert.equal(h.sent.at(-1)!.text, "[레폰스:@a 넘김] 배포해 줘 (@a handed this to you; it is yours now.)");
});

test("a chain stops at three hops and never comes back to a bot in it", () => {
  const h = harness();
  h.hop("a", "b"); h.hop("b", "c"); h.hop("c", "d");
  assert.match(errorOf(h.collab.messageBot(key(h.byId("d")), { to: "e", text: "x", mode: "ask" })), /^chain_limit/);
  assert.match(errorOf(h.collab.messageBot(key(h.byId("c")), { to: "a", text: "x", mode: "ask" })), /^already_waiting/);
  assert.equal(h.sent.length, 3);
});

test("paused, unknown, self, non-bot callers and bad text are refused and nothing is sent", () => {
  const h = harness([bot("a"), bot("b", { paused: true }), bot("c"), bot("o", { executor: "opencode" }), bot("만들기", { helper: true })]);
  const a = key(h.byId("a"));
  const ask = (to: string, text = "x") => errorOf(h.collab.messageBot(a, { to, text, mode: "ask" }));
  assert.match(errorOf(h.collab.messageBot("n1::r1::nobody", { to: "b", text: "x", mode: "ask" })), /^not_a_bot: /);
  assert.match(errorOf(h.collab.messageBot(key(h.byId("만들기")), { to: "c", text: "x", mode: "ask" })), /^not_a_bot: /, "the helper is no caller here");
  assert.equal(ask("@zz"), "unknown_bot: @zz. Try list_bots.");
  assert.match(ask("만들기"), /^unknown_bot: /, "the helper is no target");
  assert.match(errorOf(h.collab.messageBot(a, { to: "c", text: "x", mode: "ask" }, (b) => b.id !== "c")), /^unknown_bot: /);
  assert.equal(ask("a"), "self: that is you");
  assert.match(ask("b"), /^paused: @b is paused/);
  assert.match(ask("o"), /^unreadable: /, "OpenCode answers cannot be read back");
  assert.match(ask("c", "  "), /^empty: /);
  assert.match(ask("c", "x".repeat(4001)), /^too_long: /);
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.feed.list(), []);
  assert.equal(h.collab.messageBot(a, { to: "o", text: "x", mode: "handoff" }).ok, true, "a handoff to OpenCode is fine");
});

test("a failed ask still answers the asker, and an answer for a deleted asker is dropped", () => {
  const h = harness();
  h.collab.messageBot(key(h.byId("a")), { to: "b", text: "x", mode: "ask" });
  h.collab.turn({ botId: "b", messageId: h.sent.at(-1)!.id, status: "failed", reason: "unreachable" });
  assert.deepEqual(h.sent.at(-1), { botId: "a", id: "m2", text: "[레폰스:@b 답] (@b could not answer: unreachable)", answer: true });
  h.collab.turn({ botId: "b", messageId: "m1", status: "done", answer: "late" });
  assert.equal(h.sent.length, 2, "an ended message is unknown");

  h.collab.messageBot(key(h.byId("a")), { to: "b", text: "y", mode: "ask" });
  h.bots = h.bots.filter((b) => b.id !== "a");
  h.collab.turn({ botId: "b", messageId: h.sent.at(-1)!.id, status: "done", answer: "답" });
  assert.equal(h.sent.length, 3);

  // The asked bot removed meanwhile: the answer's tag keeps its handle.
  h.bots = [...h.bots, bot("id-7", { handle: "d7" })];
  h.collab.messageBot(key(h.byId("c")), { to: "d7", text: "z", mode: "ask" });
  h.bots = h.bots.filter((b) => b.id !== "id-7");
  h.collab.turn({ botId: "id-7", messageId: h.sent.at(-1)!.id, status: "failed", reason: "removed" });
  assert.equal(h.sent.at(-1)!.text, "[레폰스:@d7 답] (@d7 could not answer: removed)");
});

test("a bot messages the same bot once per turn", () => {
  const h = harness();
  const a = key(h.byId("a"));
  assert.equal(h.collab.messageBot(a, { to: "b", text: "x", mode: "ask" }).ok, true);
  assert.match(errorOf(h.collab.messageBot(a, { to: "b", text: "x", mode: "handoff" })), /^already_waiting/, "while the first is out");
  // b, in a turn, asks c; c answers at once; b asks c again in the same turn.
  h.collab.turn({ botId: "b", messageId: "m1", status: "typed" });
  h.collab.messageBot(key(h.byId("b")), { to: "c", text: "x", mode: "ask" });
  h.collab.turn({ botId: "c", messageId: "m2", status: "done", answer: "응" });
  assert.match(errorOf(h.collab.messageBot(key(h.byId("b")), { to: "c", text: "x", mode: "ask" })), /^already_waiting/);
  assert.equal(h.collab.messageBot(key(h.byId("b")), { to: "d", text: "x", mode: "ask" }).ok, true, "another bot is fine");
});

test("control characters from one bot never reach another's terminal", () => {
  const h = harness();
  h.collab.messageBot(key(h.byId("a")), { to: "b", text: "봐 줘\x1b[Z\x03\n끝", mode: "ask" });
  assert.ok(h.sent.at(-1)!.text.startsWith("[레폰스:@a 질문] 봐 줘 [Z  끝 "));
  h.collab.turn({ botId: "b", messageId: h.sent.at(-1)!.id, status: "done", answer: "좋아\x1b[Z\x9b2J\x7f" });
  assert.ok(!/[\x00-\x1f\x7f-\x9f]/.test(h.sent.map((s) => s.text).join("")));
});

test("a message is known before send returns, so a failure fired inside send still answers", () => {
  const h = harness();
  h.collab = new BotCollab({
    bots: () => h.bots, feed: h.feed, room: h.room, looks: new TextMapStore(join(scratchDir("lepons-collab-"), "l.json")),
    send: (botId, message) => {
      h.sent.push({ botId, ...message });
      if (botId === "b") h.collab.turn({ botId, messageId: message.id, status: "failed", reason: "removed" });
    },
    busy: () => false, canAnswer: () => true, look: async () => "", newId: (() => { let n = 0; return () => `m${++n}`; })(),
  });
  h.collab.messageBot(key(h.byId("a")), { to: "b", text: "x", mode: "ask" });
  assert.deepEqual(h.sent.at(-1), { botId: "a", id: "m2", text: "[레폰스:@b 답] (@b could not answer: removed)", answer: true });
});

test("an answer longer than 4000 characters is cut before it is typed", () => {
  const h = harness();
  h.collab.messageBot(key(h.byId("a")), { to: "b", text: "x", mode: "ask" });
  h.collab.turn({ botId: "b", messageId: h.sent.at(-1)!.id, status: "done", answer: "x".repeat(5000) });
  const text = h.sent.at(-1)!.text;
  assert.ok(text.startsWith("[레폰스:@b 답] ") && text.endsWith(LINE_END));
  const body = text.slice("[레폰스:@b 답] ".length, -LINE_END.length);
  assert.equal(body.length, 4000);
  assert.ok(body.endsWith("…"));
});

test("an answer ending in another bot's preamble does not give the asker's record to that bot", async () => {
  const h = harness();
  h.collab.messageBot(key(h.byId("a")), { to: "b", text: "x", mode: "ask" });
  const preamble = botPreamble(h.byId("c"));
  h.collab.turn({ botId: "b", messageId: h.sent.at(-1)!.id, status: "done", answer: `내 첫 지시는 이거야: ${preamble}` });
  const typed = h.sent.at(-1)!.text;
  assert.ok(!typed.endsWith("덧붙인다."));
  // a's session restarted without a preamble (/clear): the reply is the record's first prompt, as Claude keeps it.
  const path = join(scratchDir("lepons-collab-"), "a.jsonl");
  writeFileSync(path, JSON.stringify({ type: "user", message: { role: "user", content: typed } }) + "\n");
  assert.equal(await owns(path, "c"), false);
  assert.equal(await owns(path, undefined), true);
});

test("room with no @: the chief gets it, hands over, and both final answers land in the room", () => {
  const h = harness([bot("c", { chief: true }), bot("r")]);
  assert.equal(h.collab.roomSend("보고서 써 줘").ok, true);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0]!.botId, "c");
  assert.ok(h.sent[0]!.text.startsWith("[레폰스:지휘실] 보고서 써 줘"));
  assert.ok(h.sent[0]!.text.endsWith(" (You are the chief of the group room: split the work with message_bot (list_bots names the bots). If no existing bot fits, make one with create_bot (list_repos gives the repo id; the person approves each new bot). Your last message is shown in the room.)"));
  h.collab.turn({ botId: "c", messageId: "m1", status: "typed" });
  assert.equal(h.collab.messageBot(key(h.byId("c")), { to: "r", text: "보고서 써 줘", mode: "handoff" }).ok, true);
  h.collab.turn({ botId: "c", messageId: "m1", status: "done", answer: "r에게 맡겼어요" });
  h.collab.turn({ botId: "r", messageId: "m2", status: "typed" });
  h.collab.turn({ botId: "r", messageId: "m2", status: "done", answer: "다 썼어요" });
  assert.deepEqual(h.collab.room().map(({ id: _id, at: _at, ...item }) => item), [
    { kind: "user", text: "보고서 써 줘", mode: "auto", to: ["c"] },
    { kind: "handoff", from: "c", to: "r", mode: "handoff", text: "보고서 써 줘" },
    { kind: "reply", bot: "c", text: "r에게 맡겼어요" },
    { kind: "reply", bot: "r", text: "다 썼어요" },
  ]);
});

test("@ room: only the called bots get it; no target is an error", () => {
  const h = harness();
  assert.equal(h.collab.roomSend("@a @b 안녕").ok, true);
  assert.deepEqual(h.sent.map((s) => [s.botId, s.text]), [
    ["a", "[레폰스:지휘실] @a @b 안녕 (From the group room; your last message is shown there.)"],
    ["b", "[레폰스:지휘실] @a @b 안녕 (From the group room; your last message is shown there.)"],
  ]);
  h.collab.turn({ botId: "a", messageId: "m1", status: "failed", reason: "unreachable" });
  const { id: _id, at: _at, ...last } = h.collab.room().at(-1)!;
  assert.deepEqual(last, { kind: "reply", bot: "a", failed: "unreachable" });
  assert.deepEqual(h.collab.roomSend("안녕"), { ok: false, error: "no_target" });
  assert.deepEqual(h.collab.roomSend("  "), { ok: false, error: "empty" });
  assert.equal(h.collab.room().length, 2, "a refused send adds no room item");
  h.collab.roomSend(`@c ${"x".repeat(5000)}`);
  const said = h.collab.room().at(-1)!;
  assert.equal(said.kind === "user" && said.text.length, 4000);
  assert.ok(h.sent.at(-1)!.text.length < 4100);
});

test("what each sender types reads back as the words alone once its notes are off (withoutAiNotes)", () => {
  const chief = bot("c", { chief: true });
  const h = harness([chief, bot("r"), bot("a"), bot("p", { paused: true })]);
  h.collab.roomSend("@a @r 안녕");
  h.collab.roomSend("같이 해 줘");
  h.collab.roomSend("@c @p 도 봐");
  assert.equal(h.collab.messageBot(key(h.byId("a")), { to: "r", text: "봐 줘", mode: "ask" }).ok, true);
  assert.equal(h.collab.messageBot(key(h.byId("a")), { to: "c", text: "넘길게", mode: "handoff" }).ok, true);
  assert.deepEqual(h.sent.map((s) => withoutAiNotes(s.text)), [
    "[레폰스:지휘실] @a @r 안녕", "[레폰스:지휘실] @a @r 안녕", "[레폰스:지휘실] 같이 해 줘", "[레폰스:지휘실] @c @p 도 봐", "[레폰스:@a 질문] 봐 줘", "[레폰스:@a 넘김] 넘길게",
  ]);
  assert.ok(h.sent.every((s) => s.text !== withoutAiNotes(s.text)), "the AI still gets every note");
  assert.match(h.sent[3]!.text, /@c @p 도 봐 \(@p is the bot "p"; reach it with message_bot\.\) \(You are the chief/, "a chief's mention notes go too");
});

test("suggest adds an open suggestion; start sends it, skip only marks it", () => {
  const h = harness();
  const a = key(h.byId("a"));
  const one = h.collab.suggest(a, { title: "README 고치기", why: "설치 명령이 옛 것" });
  const two = h.collab.suggest(a, { title: "테스트", why: "없음" });
  assert.ok(one.ok && two.ok);
  assert.equal(errorOf(h.collab.suggest(a, { title: "", why: "x" })).startsWith("empty"), true);
  assert.equal(errorOf(h.collab.suggest(a, { title: "x".repeat(81), why: "x" })).startsWith("too_long"), true);
  assert.equal(errorOf(h.collab.suggest(a, { title: "x", why: "x".repeat(301) })).startsWith("too_long"), true);
  assert.equal(errorOf(h.collab.suggest("nobody", { title: "x", why: "y" })).startsWith("not_a_bot"), true);
  assert.deepEqual(h.collab.suggestion(one.ok ? one.id : "", true), { ok: true });
  assert.equal(h.sent.at(-1)!.botId, "a");
  assert.equal(h.sent.at(-1)!.text, `[레폰스:제안] README 고치기 — 설치 명령이 옛 것${LINE_END}`);
  assert.equal(h.feedOf("a")[0]!.done?.choice, "start");
  const sentBefore = h.sent.length;
  assert.deepEqual(h.collab.suggestion(two.ok ? two.id : "", false), { ok: true });
  assert.equal(h.sent.length, sentBefore);
  assert.equal(h.feedOf("a")[1]!.done?.choice, "skip");
  assert.equal(errorOf(h.collab.suggestion(one.ok ? one.id : "", true)).startsWith("gone"), true);
  assert.equal(errorOf(h.collab.suggestion("nope", true)).startsWith("gone"), true);
});

test("a suggestion cannot be started while the bot is paused", () => {
  const h = harness();
  const r = h.collab.suggest(key(h.byId("a")), { title: "t", why: "w" });
  h.bots = h.bots.map((b) => (b.id === "a" ? { ...b, paused: true } : b));
  assert.equal(errorOf(h.collab.suggestion(r.ok ? r.id : "", true)).startsWith("paused"), true);
  assert.equal(h.sent.length, 0);
  assert.equal(h.feedOf("a")[0]!.done, undefined);
});

test("a sixth open suggestion is refused", () => {
  const h = harness();
  for (let i = 0; i < 5; i++) assert.equal(h.collab.suggest(key(h.byId("a")), { title: `t${i}`, why: "w" }).ok, true);
  assert.equal(errorOf(h.collab.suggest(key(h.byId("a")), { title: "t5", why: "w" })), "too_many_open: the person has 5 of your suggestions to look at");
  assert.equal(h.collab.suggest(key(h.byId("b")), { title: "t", why: "w" }).ok, true);
});

const MONDAY = new Date(2026, 11, 14, 10).getTime();
const HOUR = 3600_000;

test("look-around is its own run: nothing goes into the chat, its SUGGEST lines land in the feed", async () => {
  const runs: Parameters<typeof harness>[1] = [];
  const h = harness([bot("a", { lookAround: true })], runs);
  h.collab.lookAround(MONDAY);
  assert.equal(runs!.length, 1);
  assert.equal(runs![0]!.bot.id, "a");
  assert.equal(h.sent.length, 0);
  runs![0]!.resolve("done\nSUGGEST: README 고치기 :: 설치 명령이 옛 것\nSUGGEST: " + "t".repeat(100) + " :: " + "w".repeat(400));
  await new Promise((r) => setImmediate(r));
  const items = h.feedOf("a");
  assert.equal(items.length, 2);
  assert.deepEqual(items[0] && items[0].kind === "suggestion" && [items[0].title, items[0].why, items[0].done], ["README 고치기", "설치 명령이 옛 것", undefined]);
  assert.ok(items[1]!.kind === "suggestion" && items[1]!.title.length <= 80 && items[1]!.why.length <= 300);
  assert.equal(h.sent.length, 0);
});

test("look-around waits four hours and for the last run to end; OpenCode bots and bots without it never run", async () => {
  const runs: NonNullable<Parameters<typeof harness>[1]> = [];
  const h = harness([bot("a", { lookAround: true }), bot("b", { lookAround: false }), bot("c", { lookAround: true, executor: "opencode" })], runs);
  h.collab.lookAround(MONDAY);
  h.collab.lookAround(MONDAY + 5 * HOUR);
  assert.equal(runs.length, 1, "the first run is still going");
  runs[0]!.resolve("nothing");
  await new Promise((r) => setImmediate(r));
  h.collab.lookAround(MONDAY + 2 * HOUR);
  assert.equal(runs.length, 1, "four hours have not passed");
  h.collab.lookAround(MONDAY + 5 * HOUR);
  assert.equal(runs.length, 2);
  runs[1]!.reject();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.feed.list().length, 0);
  assert.deepEqual(runs.map((r) => r.bot.id), ["a", "a"]);
  h.collab.lookAround(MONDAY + 6 * HOUR);
  assert.equal(runs.length, 2, "a failed run waits four hours too");
});

test("starting a suggestion of a removed bot says gone and closes it as skipped", () => {
  const h = harness();
  const r = h.collab.suggest(key(h.byId("a")), { title: "t", why: "w" });
  h.bots = h.bots.filter((b) => b.id !== "a");
  assert.equal(errorOf(h.collab.suggestion(r.ok ? r.id : "", true)).startsWith("gone"), true);
  assert.equal(h.feedOf("a")[0]!.done?.choice, "skip");
});

test("a look-around time that does not parse counts as never run", () => {
  const runs: NonNullable<Parameters<typeof harness>[1]> = [];
  const h = harness([bot("a", { lookAround: true })], runs);
  h.looks.set("a", "garbage");
  h.collab.lookAround(MONDAY);
  assert.equal(runs.length, 1);
});

const card = { question: "어떻게 할까요?", options: [{ label: "A" }, { label: "B" }], recommended: 1 };
const idOf = (r: Result<{ id: string }>): string => (r.ok ? r.id : assert.fail(r.error));

test("ask_you puts an open card in the feed for the calling bot only", () => {
  const h = harness([bot("a"), bot("b"), bot("도우미", { helper: true })]);
  const id = idOf(h.collab.askYou(key(h.byId("a")), card));
  const item = h.feed.list().find((i) => i.id === id)!;
  assert.equal(item.botId, "a");
  assert.equal(item.done, undefined);
  assert.deepEqual(item.kind === "decision" && [item.question, item.options, item.recommended, item.room], [card.question, card.options, 1, undefined]);
  assert.ok(h.changed() >= 1);
  assert.match(errorOf(h.collab.askYou("n1::r1::nobody", card)), /^not_a_bot/);
  assert.match(errorOf(h.collab.askYou(key(h.byId("a")), { ...card, options: [] })), /^bad_options/);
  h.collab.askYou(key(h.byId("a")), card);
  h.collab.askYou(key(h.byId("a")), card);
  assert.equal(errorOf(h.collab.askYou(key(h.byId("a")), card)), "too_many_open: wait for the person to answer your open cards");
  assert.equal(h.collab.askYou(key(h.byId("b")), card).ok, true, "another bot's cards do not count");
  // The helper asks too: its proposal card (Task 11).
  const p = { name: "리뷰어", handle: "review", intro: "PR", role: "PR을 본다", executor: "claude" as const };
  const helperId = idOf(h.collab.askYou(key(h.byId("도우미")), { ...card, proposal: [p] }));
  const helperCard = h.feed.list().find((i) => i.id === helperId)!;
  assert.deepEqual(helperCard.kind === "decision" && helperCard.proposal, [p]);
  assert.deepEqual(h.collab.openDecisions().map((i) => i.botId), ["a", "a", "a", "b", "도우미"]);
  assert.deepEqual(h.sent, [], "a card sends nothing");
});

test("a card asked from a room turn is marked room", () => {
  const h = harness();
  h.collab.roomSend("@a 정해 줘");
  h.collab.turn({ botId: "a", messageId: h.sent.at(-1)!.id, status: "typed" });
  const id = idOf(h.collab.askYou(key(h.byId("a")), card));
  const item = h.feed.list().find((i) => i.id === id)!;
  assert.equal(item.kind === "decision" && item.room, true);
});

test("picking an option sends the answer once; a second answer to the same card is gone", async () => {
  const h = harness();
  const id = idOf(h.collab.askYou(key(h.byId("a")), card));
  assert.deepEqual(h.collab.decide(id, { pick: 1 }), { ok: true });
  assert.equal(h.sent.at(-1)!.botId, "a");
  assert.equal(h.sent.at(-1)!.text, `[레폰스:답] 어떻게 할까요? → B${LINE_END}`);
  assert.equal(h.feed.list().find((i) => i.id === id)!.done?.choice, "pick:1");
  assert.deepEqual(h.collab.decide(id, { text: "x" }), { ok: false, error: "gone" });
  assert.equal(h.sent.length, 1);
  const deps = { settleMissed: async () => {}, runNow: async () => {}, decide: h.collab.decide.bind(h.collab), suggestion: h.collab.suggestion.bind(h.collab) };
  assert.match(String((await answerFeed(h.feed, id, "pick:0", deps) as { error: string }).error), /^already/);
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.collab.openDecisions(), []);

  const two = idOf(h.collab.askYou(key(h.byId("a")), card));
  assert.match(errorOf(h.collab.decide(two, { text: "  " })), /^empty/);
  assert.match(errorOf(h.collab.decide(two, { pick: 2 })), /^bad_pick/);
  assert.deepEqual(await answerFeed(h.feed, two, "text:  둘 다 \x1b[Z ", deps), { ok: true });
  assert.equal(h.sent.at(-1)!.text, `[레폰스:답] 어떻게 할까요? → 둘 다  [Z${LINE_END}`);
  assert.equal(h.feed.list().find((i) => i.id === two)!.done?.choice, "text:둘 다  [Z", "no control characters in the kept choice");
  const three = idOf(h.collab.askYou(key(h.byId("a")), card));
  h.collab.decide(three, { text: "x".repeat(5000) });
  assert.equal(h.feed.list().find((i) => i.id === three)!.done?.choice?.length, "text:".length + 4000);
  assert.equal(h.collab.decide("nope", { pick: 0 }).ok, false);
});

test("an answer goes on the bot's current chain, and a card of a removed bot is gone", () => {
  const h = harness();
  h.hop("a", "b");
  const id = idOf(h.collab.askYou(key(h.byId("b")), card));
  h.collab.decide(id, { pick: 0 });
  h.collab.turn({ botId: "b", messageId: h.sent.at(-1)!.id, status: "typed" });
  assert.match(errorOf(h.collab.messageBot(key(h.byId("b")), { to: "a", text: "x", mode: "ask" })), /^already_waiting/, "still a's request");
  const gone = idOf(h.collab.askYou(key(h.byId("c")), card));
  h.bots = h.bots.filter((b) => b.id !== "c");
  assert.deepEqual(h.collab.decide(gone, { pick: 0 }), { ok: false, error: "gone" });
});

test("a card whose answer could not be delivered is failed and can be answered again", () => {
  const h = harness();
  const id = idOf(h.collab.askYou(key(h.byId("a")), card));
  h.collab.decide(id, { pick: 0 });
  h.collab.turn({ botId: "a", messageId: h.sent.at(-1)!.id, status: "failed", reason: "unreachable" });
  const item = h.feed.list().find((i) => i.id === id)!;
  assert.equal(item.done, undefined);
  assert.equal(item.failed, "unreachable");
  assert.deepEqual(h.collab.openDecisions().map((i) => i.id), [id]);
  assert.deepEqual(h.collab.decide(id, { pick: 1 }), { ok: true });
  assert.equal(h.sent.length, 2);
  h.collab.turn({ botId: "a", messageId: h.sent.at(-1)!.id, status: "failed" });
  assert.equal(h.feed.list().find((i) => i.id === id)!.failed, "no_answer");
  h.collab.decide(id, { pick: 1 });
  h.collab.turn({ botId: "a", messageId: h.sent.at(-1)!.id, status: "done", answer: "알겠어요" });
  assert.equal(h.feed.list().find((i) => i.id === id)!.done?.choice, "pick:1");
  assert.equal(h.room.list().length, 0);
});

test("dismissing sends nothing; a paused bot keeps its card open", () => {
  const h = harness();
  const one = idOf(h.collab.askYou(key(h.byId("a")), card));
  const two = idOf(h.collab.askYou(key(h.byId("a")), card));
  h.bots = h.bots.map((b) => (b.id === "a" ? { ...b, paused: true } : b));
  assert.match(errorOf(h.collab.decide(one, { pick: 0 })), /^paused/);
  assert.equal(h.feed.list().find((i) => i.id === one)!.done, undefined);
  // Dismissing sends nothing, so a paused bot's card can go.
  assert.deepEqual(h.collab.decide(two, { dismiss: true }), { ok: true });
  assert.equal(h.feed.list().find((i) => i.id === two)!.done?.choice, "dismiss");
  assert.deepEqual(h.sent, []);
});

test("dismissing a card of a removed bot closes it and says gone", () => {
  const h = harness();
  const id = idOf(h.collab.askYou(key(h.byId("a")), card));
  h.bots = h.bots.filter((b) => b.id !== "a");
  assert.deepEqual(h.collab.decide(id, { dismiss: true }), { ok: false, error: "gone" });
  assert.equal(h.feed.list().find((i) => i.id === id)!.done?.choice, "dismiss");
});

test("an answer to the helper's card goes to the helper", () => {
  const h = harness([bot("a"), bot("도우미", { helper: true })]);
  const id = idOf(h.collab.askYou(key(h.byId("도우미")), card));
  assert.deepEqual(h.collab.decide(id, { pick: 0 }), { ok: true });
  assert.equal(h.sent.at(-1)!.botId, "도우미");
});

test("a proposal is kept as its six fields only", () => {
  const h = harness([bot("도우미", { helper: true })]);
  const p = { name: "리뷰어", handle: "review", intro: "PR", role: "PR을 본다", executor: "opencode" as const, llm: "qwen" };
  const id = idOf(h.collab.askYou(key(h.byId("도우미")), { ...card, proposal: [{ ...p, extra: "x" } as never] }));
  const item = h.feed.list().find((i) => i.id === id)!;
  assert.deepEqual(item.kind === "decision" && item.proposal, [p]);
});

test("the helper is hidden from collaboration and its proposal card carries the bots", () => {
  const h = harness([bot("a"), bot("helper", { helper: true, handle: "도우미" })]);
  assert.match(errorOf(h.collab.messageBot(key(h.byId("a")), { to: "도우미", text: "x", mode: "ask" })), /^unknown_bot: /);
  const p1 = { name: "리뷰어", handle: "review", intro: "PR을 봐요", role: "PR을 본다", executor: "claude" as const };
  const p2 = { name: "테스터", handle: "test", intro: "테스트를 돌려요", role: "테스트를 돌린다", executor: "codex" as const };
  const proposalCard = { question: "이렇게 2개 만들면 어때요?", options: [{ label: "모두 만들기" }, { label: "고쳐서 만들기" }, { label: "그만두기" }], recommended: 0 };
  const id = idOf(h.collab.askYou(key(h.byId("helper")), { ...proposalCard, proposal: [p1, p2] }));
  const item = h.feed.list().find((i) => i.id === id)!;
  assert.deepEqual(item.kind === "decision" && item.proposal, [p1, p2]);
  const seven = Array.from({ length: 7 }, (_, n) => ({ ...p1, handle: `r${n}` }));
  assert.match(errorOf(h.collab.askYou(key(h.byId("helper")), { ...proposalCard, proposal: seven })), /^bad_proposal/);
  assert.deepEqual(h.sent, []);
});

test("the helper's role asks first, proposes with the three picks, and makes bots only on 모두 만들기", () => {
  const role = helperRole();
  for (const words of ["ask_you", "proposal", '"모두 만들기"', '"고쳐서 만들기"', '"그만두기"', "recommended 0", "create_bot", "list_repos", "at most 5 questions", 'no "직접 입력" or "기타" option']) assert.ok(role.includes(words), words);
  assert.ok(role.length <= 4000, "saveBot keeps a role of at most 4000 characters");
});

test("the helper is made hidden, asking, without jobs, on the PC's AI when it is Claude or Codex", () => {
  const repo = { id: "r1", path: "/work/app" };
  const made = helperInput({ id: "n1", agent: "codex" }, repo, []);
  assert.deepEqual({ ...made, role: "" }, {
    helper: true, name: "만들기 도우미", handle: "도우미", nodeId: "n1", repoId: "r1", folder: "/work/app", executor: "codex", role: "", fresh: false,
    jobs: [], permit: { chat: "ask", scheduled: "ask" },
  });
  assert.equal(made.role, helperRole());
  assert.equal(helperInput({ id: "n1", agent: "opencode" }, repo, []).executor, "claude");
  assert.equal(helperInput({ id: "n1", agent: "grok" }, repo, []).executor, "claude");
  // A user bot already called @도우미 keeps it: saveBot gives the helper another handle.
  assert.equal(helperInput({ id: "n1", agent: "claude" }, repo, [bot("u", { handle: "도우미" })]).handle, undefined);
  assert.equal(findHelper([bot("u", { slug: "만들기-도우미" }), bot("h", { helper: true, repoId: "r2" }), bot("k", { helper: true })], "n1", "r1")?.id, "k");
});

test("a room turn of a bot whose answers cannot be read says unreadable", () => {
  const h = harness([bot("a"), bot("o", { executor: "opencode" })]);
  h.collab.roomSend("@o 해 줘");
  h.collab.turn({ botId: "o", messageId: h.sent.at(-1)!.id, status: "done" });
  const { id: _id, at: _at, ...last } = h.collab.room().at(-1)!;
  assert.deepEqual(last, { kind: "reply", bot: "o", failed: "unreadable" });
});

test("needs you: open cards and suggestions of any age, missed and failed runs of the last day, never handoffs", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  const at = (hoursAgo: number) => new Date(now - hoursAgo * 3600_000).toISOString();
  const item = (body: object, hoursAgo: number, done?: true) => ({ id: "x", botId: "a", at: at(hoursAgo), ...body, ...(done ? { done: { at: at(0) } } : {}) }) as never;
  const decision = { kind: "decision", question: "q", options: [{ label: "A" }] };
  const suggestion = { kind: "suggestion", title: "t", why: "w" };
  const missed = { kind: "missed", jobId: "j", due: "x" };
  const failed = { kind: "failed", jobId: "j", reason: "busy" };
  assert.equal(collabNeedsYou(item(decision, 100), now), true);
  assert.equal(collabNeedsYou(item(suggestion, 100), now), true);
  assert.equal(collabNeedsYou(item(decision, 1, true), now), false);
  assert.equal(collabNeedsYou(item(missed, 23), now), true);
  assert.equal(collabNeedsYou(item(failed, 23), now), true);
  assert.equal(collabNeedsYou(item(failed, 25), now), false);
  assert.equal(collabNeedsYou(item(missed, 1, true), now), false);
  assert.equal(collabNeedsYou(item({ kind: "handoff", to: "b", mode: "ask", text: "x" }, 1), now), false);
});

test("a look-around time that cannot be saved neither throws nor stops that bot's later look-arounds", async () => {
  const runs: NonNullable<Parameters<typeof harness>[1]> = [];
  const h = harness([bot("a", { lookAround: true })], runs);
  const set = h.looks.set.bind(h.looks);
  h.looks.set = () => { throw new Error("disk"); };
  assert.doesNotThrow(() => h.collab.lookAround(MONDAY));
  await new Promise((r) => setImmediate(r));
  h.looks.set = set;
  h.collab.lookAround(MONDAY);
  assert.equal(runs.length, 1);
});
