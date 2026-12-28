import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWhen } from "../agent/schedule.ts";
import { formatDate } from "../i18n/i18n.ts";
import { botColor } from "../agent/bot-pictures.ts";
import type { BotRow, FeedItem } from "../shared/ipc.ts";
import { botState, escStep, feedExtras, feedWords, formOf, handText, linkable, listRows, mentionPieces, mentionRows, needsOf, picUsage, prefixed, quoteOf, saveError, sortBots, switchRows, unreadOf, type BotMention } from "./bots-model.ts";
import type { RoomItem } from "../shared/ipc.ts";

const bot = (over: Partial<BotRow>): BotRow => ({ id: "b", slug: "b", name: "봇", handle: "봇", picture: "pic:01", nodeId: "n", repoId: "r", folder: "/f", executor: "claude", role: "r", permit: { chat: "ask", scheduled: "auto" }, fresh: false, jobs: [], ...over });

const bots: BotMention[] = [
  { handle: "아침브리핑", name: "아침 브리핑", picture: "pic:01" },
  { handle: "검토봇", name: "꼼꼼한 검토봇", picture: "pic:02" },
  { handle: "총괄", name: "총괄", picture: "pic:03", chief: true },
  { handle: "정리봇", name: "아침 정리봇", picture: "pic:05", paused: true },
];

test("@ matches handle prefix, 초성 and half-composed syllables; paused bots last and dim", () => {
  assert.deepEqual(mentionRows(bots, "ㅇㅊ", "봐 줘 @ㅇㅊ").map((r) => r.label), ["@아침브리핑", "@정리봇"], "정리봇 by its name 아침 정리봇, ranked under the handle match and paused last");
  // 아치 is a half-typed 아침 (jamo prefix), so 아침 정리봇 matches by name too.
  assert.deepEqual(mentionRows(bots, "아치", "@아치").map((r) => r.label), ["@아침브리핑", "@정리봇"]);
  assert.equal(mentionRows(bots, "", "@").at(-1)!.label, "@정리봇");
  assert.equal(mentionRows(bots, "", "@").at(-1)!.dim, true);
  assert.equal(mentionRows(bots, "검", "고쳐 @검")[0]!.insert, "고쳐 @검토봇 ");
  assert.equal(mentionRows(bots, "검", "@검")[0]!.detail, "꼼꼼한 검토봇", "the name only, no intro or state");
});

test("a typed @ keeps paused bots last even when they match better", () => {
  const two: BotMention[] = [{ handle: "검토", name: "x", picture: "p", paused: true }, { handle: "z", name: "검토 도우미", picture: "p" }];
  assert.deepEqual(mentionRows(two, "검토", "@검토").map((r) => r.label), ["@z", "@검토"]);
});

test("a bare @ lists the 총괄 first, the rest by handle, paused last and dim", () => {
  // All in Hangul: whether it goes before Latin letters is the PC's language to say.
  const rows = mentionRows([...bots, { handle: "하루정리", name: "하루정리", picture: "pic:04" }], "", "@");
  assert.deepEqual(rows.map((r) => r.label), ["@총괄", "@검토봇", "@아침브리핑", "@하루정리", "@정리봇"]);
  assert.deepEqual(rows.map((r) => !!r.dim), [false, false, false, false, true]);
});

test("a sent line's @handle pieces: only a known bot's, the longest handle, a particle after it left plain", () => {
  const chief = { handle: "총괄", picture: "pic:03" };
  const web = { handle: "web", picture: "pic:05:h300" };
  const webui = { handle: "webui", picture: "pic:07" };
  assert.deepEqual(mentionPieces("@총괄에게 묻고 @webui랑 @nobody, mail@web.com", [chief, web, webui]), [
    { at: "@총괄", bot: chief }, "에게 묻고 ", { at: "@webui", bot: webui }, "랑 @nobody, mail@web.com",
  ]);
  assert.deepEqual(mentionPieces("안녕", [chief]), ["안녕"]);
  // The colour: the picture's own hue, or its recolour's; the theme gives saturation and lightness.
  assert.equal(botColor(chief.picture), "hsl(219 var(--bot-s) var(--bot-l))");
  assert.equal(botColor(web.picture), "hsl(300 var(--bot-s) var(--bot-l))");
  assert.equal(botColor("bad"), "hsl(191 var(--bot-s) var(--bot-l))");
});

test("a name match ranks under a handle match", () => {
  assert.deepEqual(mentionRows(bots, "아침", "@아침").map((r) => r.label), ["@아침브리핑", "@정리봇"]);
});

test("state: an open question beats work; paused beats idle; waiting is a plan step not started", () => {
  assert.equal(botState(bot({}), 1, "working", false), "ask");
  assert.equal(botState(bot({}), 0, "working", false), "working");
  assert.equal(botState(bot({}), 0, "idle", true), "waiting");
  assert.equal(botState(bot({ paused: true }), 0, "idle", false), "paused");
});
test("order: asking, then working, then most recent talk", () => {
  const rows = [{ bot: bot({ id: "a" }), state: "idle" as const, lastAt: 9 }, { bot: bot({ id: "b" }), state: "working" as const, lastAt: 1 }, { bot: bot({ id: "c" }), state: "ask" as const, lastAt: 0 }, { bot: bot({ id: "d" }), state: "idle" as const, lastAt: 20 }];
  assert.deepEqual(sortBots(rows).map((r) => r.bot.id), ["c", "b", "d", "a"]);
});
test("내가 볼 것: open decisions (failed ones too), open missed/failed runs from the last 24 h, open suggestions; newest first", () => {
  const now = Date.parse("2026-12-15T12:00:00");
  const iso = (ms: number) => new Date(ms).toISOString();
  const feed: FeedItem[] = [
    { id: "1", botId: "a", at: iso(now - 1000), kind: "decision", question: "q", options: [{ label: "x" }] },
    { id: "2", botId: "a", at: iso(now - 500), kind: "decision", question: "q", options: [{ label: "x" }], done: { at: iso(now), choice: "pick:0" } },
    { id: "3", botId: "b", at: iso(now - 2000), kind: "failed", jobId: "j", reason: "unreachable" },
    { id: "4", botId: "b", at: iso(now - 90_000_000), kind: "failed", jobId: "j", reason: "unreachable" },
    { id: "5", botId: "c", at: iso(now - 100), kind: "suggestion", title: "t", why: "w" },
    { id: "6", botId: "c", at: iso(now - 50), kind: "suggestion", title: "t", why: "w", done: { at: iso(now), choice: "skip" } },
    { id: "7", botId: "a", at: iso(now - 10), kind: "handoff", to: "b", mode: "ask", text: "t" },
  ];
  assert.deepEqual(needsOf(feed, now).map((n) => n.id), ["5", "1", "3"]);
});
test("내가 볼 것 words a missed or failed run with its time, its job and why, never a raw time or code", () => {
  const now = Date.parse("2026-12-15T12:00:00");
  const iso = (ms: number) => new Date(ms).toISOString();
  const due = Date.parse("2026-12-15T07:00:00");
  const feed: FeedItem[] = [
    { id: "m", botId: "a", at: iso(now - 300), kind: "missed", jobId: "j", due: iso(due) },
    { id: "f", botId: "a", at: iso(due), kind: "failed", jobId: "j", reason: "no_login" },
    { id: "w", botId: "a", at: iso(due), kind: "failed", jobId: "gone", reason: "needs_approval" },
    { id: "e", botId: "a", at: iso(due), kind: "failed", jobId: "j", reason: "" },
  ];
  const job = { id: "j", when: { minute: 0, hour: 7 }, cron: "0 7 * * *", instructions: "밤사이 오류 로그 훑기\n자세히" };
  const text = new Map(needsOf(feed, now, (botId, jobId) => (botId === "a" && jobId === "j" ? job : undefined)).map((n) => [n.id, n.text]));
  // The time as the bot's chat writes it (formatDate's hour and minute), never the ISO string.
  const time = formatDate(due, { hour: "2-digit", minute: "2-digit" });
  assert.equal(text.get("m"), `${time} '밤사이 오류 로그 훑기' 예약을 놓쳤어요`);
  assert.equal(text.get("f"), `${time} '밤사이 오류 로그 훑기' 예약을 하지 못했어요 · 이 PC에 Claude나 Codex 로그인이 없어서 건너뛰었어요.`);
  assert.equal(text.get("w"), `${time} '지운 예약' 예약이 승인을 기다리고 있어요`);
  assert.equal(text.get("e"), `${time} '밤사이 오류 로그 훑기' 예약을 하지 못했어요`);
});
test("import, export and memory refusals are said in words", () => {
  for (const code of ["not_json: x", "not_a_bot_file: x", "newer_version: x", "bad_field: name", "too_big: x", "read_failed: x", "write_failed: x", "unknown_repo", "no_profile: x", "unreachable: x", "home_unknown: x"]) {
    assert.doesNotMatch(saveError(code), /하지 못했어요: /, code);
  }
});
test("picture use counts other bots only, a recoloured picture counting as its number", () => {
  const use = picUsage([{ id: "a", picture: "pic:03" }, { id: "b", picture: "pic:03:h120" }, { id: "me", picture: "pic:07" }], "me");
  assert.equal(use.get(3), 2);
  assert.equal(use.get(7), undefined);
});
test("formOf keeps the jobs with their ids, writes each when as its cron word, and round-trips", () => {
  const when = { minute: 30, hour: 9 } as const;
  const f = formOf(bot({ id: "x", handle: "탐정", picture: "pic:08", jobs: [{ id: "j1", when, cron: "30 9 * * *", instructions: "훑기" }] }), []);
  assert.equal(f.id, "x");
  assert.equal(f.handle, "탐정");
  assert.deepEqual(f.jobs, [{ id: "j1", when: "30 9 * * *", instructions: "훑기" }]);
  assert.deepEqual(parseWhen(f.jobs[0]!.when), { ok: true, when, cron: "30 9 * * *" });
  assert.equal("llmId" in formOf(bot({ executor: "opencode" }), []), false);
});
test("formOf drops a 내 LLM that is gone and clears it for a non-OpenCode AI", () => {
  assert.equal(formOf(bot({ executor: "opencode", llmId: "l1" }), ["l1"]).llmId, "l1");
  assert.equal(formOf(bot({ executor: "opencode", llmId: "l1" }), []).llmId, null);
  assert.equal(formOf(bot({ executor: "claude", llmId: "l1" }), ["l1"]).llmId, null);
});
test("the left list hides the helper bot and counts each bot's needs", () => {
  const rows = listRows([bot({ id: "a" }), bot({ id: "h", helper: true })], [{ kind: "suggestion", id: "s", botId: "a", at: new Date(5).toISOString(), title: "t", why: "w" }], () => "idle", new Set(), 10);
  assert.deepEqual(rows.map((r) => [r.bot.id, r.state, r.needs]), [["a", "ask", 1]]);
});
test("a bot save's refusal reads in words: login, handle, approval; an unknown code keeps its detail", () => {
  assert.equal(saveError("needs_login: a 내 LLM bot needs a Claude or Codex login on this PC"), "이 PC에 Claude나 Codex 로그인이 있어야 돌아가요");
  assert.equal(saveError("no_login"), "이 PC에 Claude나 Codex 로그인이 있어야 돌아가요");
  assert.equal(saveError("handle_taken: 검토봇 is already used"), "다른 봇이 이미 쓰고 있어요");
  assert.equal(saveError("handle_reserved: 모두 is reserved"), "이 이름은 쓸 수 없어요");
  assert.equal(saveError("refused: the operator said no to this bot"), "거절해서 바뀐 게 없어요.");
  assert.equal(saveError("busy: this bot is already on a run"), "이 봇은 이미 일하는 중이에요. 끝난 뒤에 다시 해 주세요.");
  assert.equal(saveError("weird: x"), "하지 못했어요: weird: x");
});
test("a bot may group the PC's own jobs that no other bot claims", () => {
  const job = (id: string, source: "cron" | "lepons") => ({ id, source, label: id, command: "", enabled: true });
  const jobs = [job("a", "cron"), job("b", "cron"), job("c", "lepons")];
  assert.deepEqual(linkable([bot({ id: "me" }), bot({ id: "o", linked: ["b"] })], jobs, "me").map((j) => j.id), ["a"]);
});
test("a bot's chat shows its own missed/failed runs and the handoffs it is in; decisions stay in the ask slot", () => {
  const at = new Date(1).toISOString();
  const feed: FeedItem[] = [
    { kind: "failed", id: "1", botId: "a", at, jobId: "j", reason: "unreachable" },
    { kind: "failed", id: "2", botId: "b", at, jobId: "j", reason: "unreachable" },
    { kind: "handoff", id: "3", botId: "b", at, to: "a", mode: "handoff", text: "" },
    { kind: "decision", id: "4", botId: "a", at, question: "q", options: [{ label: "x" }] },
  ];
  assert.deepEqual(feedExtras(feed, "a").map((r) => r.id), ["1", "3"]);
  // An answered run (retried, skipped) leaves the chat; a handoff it sent stays.
  const more: FeedItem[] = [...feed, { kind: "missed", id: "5", botId: "a", at, jobId: "j", due: at, done: { at, choice: "skip" } }, { kind: "handoff", id: "6", botId: "a", at, to: "c", mode: "ask", text: "" }];
  assert.deepEqual(feedExtras(more, "a").map((r) => r.id), ["1", "3", "6"]);
});
test("a feed or room code reads as words, by the text before its first ':'", () => {
  assert.equal(feedWords("no_answer: the bot said nothing"), "답을 받지 못했어요");
  assert.equal(feedWords("unreadable"), "Lepons가 이 봇의 답을 읽어 올 수 없어요");
  assert.equal(feedWords("unreachable"), "PC에 연결하지 못해 건너뛰었어요.");
  assert.equal(feedWords("needs_approval"), "승인을 기다리고 있어요");
  assert.equal(feedWords("busy"), "사람이 쓰던 중이라 30분 기다린 뒤 건너뛰었어요.");
  assert.equal(feedWords("weird_code: x"), "하지 못했어요: weird_code: x");
});

test("new answers: room replies after the last look, one bot's own plus its runs that ended since; never looked is none", () => {
  const items: RoomItem[] = [
    { id: "u", at: 10, kind: "user", text: "해 줘", mode: "auto", to: ["a"] },
    { id: "r1", at: 20, kind: "reply", bot: "a", text: "네" },
    { id: "r2", at: 30, kind: "reply", bot: "b", text: "끝" },
  ];
  assert.equal(unreadOf(items, undefined), 0);
  assert.equal(unreadOf(items, 15), 2, "the room counts every reply after the look");
  assert.equal(unreadOf(items, 25), 1);
  const a = { id: "a", runs: [
    { jobId: "j", startedAt: new Date(0).toISOString(), endedAt: new Date(40).toISOString(), state: "done" as const },
    { jobId: "j", startedAt: new Date(0).toISOString(), endedAt: new Date(50).toISOString(), state: "skipped" as const },
  ] };
  assert.equal(unreadOf(items, 15, a), 2, "its reply at 20 and its run that ended at 40; a skipped run is no answer");
  assert.equal(unreadOf(items, 45, a), 0);
});

test("Esc steps back one level: switcher, drawer, create, 기억/설정 to chat, chat to the 지휘실, then out", () => {
  const room = { at: "room" as const };
  assert.equal(escStep({ switcher: true, drawer: true }, room), "switcher");
  assert.equal(escStep({ switcher: false, drawer: true }, room), "drawer");
  assert.equal(escStep({ switcher: false, drawer: false }, { at: "create" }), "back");
  assert.equal(escStep({ switcher: false, drawer: false }, { at: "bot", tab: "memory" }), "chat");
  assert.equal(escStep({ switcher: false, drawer: false }, { at: "bot", tab: "settings" }), "chat");
  assert.equal(escStep({ switcher: false, drawer: false }, { at: "bot", tab: "chat" }), "room");
  assert.equal(escStep({ switcher: false, drawer: false }, room), "leave");
});

test("handing an answer on quotes its first sentence, to the bot it was dropped on or with @ to pick one", () => {
  assert.equal(quoteOf("PR #212를 봤어요. auth.ts에\n토큰 처리가 빠졌어요."), "PR #212를 봤어요.");
  assert.equal(quoteOf("가".repeat(80)).length, 60);
  assert.ok(quoteOf("가".repeat(80)).endsWith("…"));
  assert.equal(handText("짧게 써 줘", "문서"), "@문서 › 짧게 써 줘\n");
  assert.equal(handText("짧게 써 줘"), "› 짧게 써 줘\n@");
  // Put in front of a half-written message, which keeps its own line.
  assert.equal(prefixed("› 짧게 써 줘\n@", "이것도"), "› 짧게 써 줘\n@\n이것도");
  assert.equal(prefixed("@문서 › 짧게 써 줘\n", "이것도"), "@문서 › 짧게 써 줘\n이것도");
  assert.equal(prefixed("› a\n@", ""), "› a\n@");
});

test("Ctrl+K narrows by handle or name (초성, @ in front too); empty shows the 지휘실 then every bot", () => {
  const list = [{ handle: "검토봇", name: "꼼꼼한 검토봇" }, { handle: "docs", name: "문서 지기" }];
  assert.deepEqual(switchRows(list, "", "지휘실"), ["room", ...list]);
  assert.deepEqual(switchRows(list, "@ㄱㅌ", "지휘실"), [list[0]]);
  assert.deepEqual(switchRows(list, "문서지", "지휘실"), [list[1]]);
  assert.deepEqual(switchRows(list, "DO", "지휘실"), [list[1]], "ASCII case does not matter");
  assert.deepEqual(switchRows(list, "지휘", "지휘실"), ["room"]);
});
