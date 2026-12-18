import assert from "node:assert/strict";
import test from "node:test";
import { botPreamble, type Bot } from "./bots.ts";
import {
  CHIEF_NOTE, LINE_END, LOOK_COMMANDS, ROOM_NOTE, askNote, askYouProblem, choiceDecision, clip, decisionChoice, leponsTag, lookAroundDue, lookCommand, lookSuggestions,
  mentionsIn, messageProblem, readLeponsLine, roomTargets, handoffNote, withMentionNote, withoutAiNotes, withoutMentionNote,
} from "./bot-collab.ts";

const bot = (over: Partial<Bot> = {}): Bot => ({
  id: "b", slug: "b", name: "봇", handle: "bot", picture: "pic:01", nodeId: "n", repoId: "r", folder: "/f",
  executor: "claude", role: "", permit: { chat: "ask", scheduled: "ask" }, fresh: false, jobs: [], ...over,
});

test("every tag reads back as the line it was made from", () => {
  for (const line of [
    { kind: "answer", body: "Q → A" }, { kind: "ask", from: "아침브리핑", body: "PR 봐 줘" },
    { kind: "reply", from: "리뷰어", body: "괜찮아요" }, { kind: "handoff", from: "a_1", body: "x" },
    { kind: "room", body: "다들" }, { kind: "start", body: "t — w" },
    { kind: "scheduled", body: "어제 PR을 본다" }, { kind: "first", body: "두 줄로 자기소개를 해." },
  ] as const) assert.deepEqual(readLeponsLine(leponsTag(line)), line);
  assert.equal(leponsTag({ kind: "ask", from: "리뷰어", body: "hi" }), "[레폰스:@리뷰어 질문] hi");
  assert.equal(readLeponsLine("[레폰스:모름] x"), undefined);
  assert.equal(readLeponsLine("[레폰스:둘러보기] x"), undefined, "look-around is not typed into a chat");
  assert.equal(readLeponsLine("hello [레폰스:답] x"), undefined, "only at the start");
  assert.equal(readLeponsLine('너는 "리뷰어" 봇이다. 화면에 보이는 이름은 …')?.kind, "preamble");
});

test("a mention takes the longest handle that starts the word, particles after it included", () => {
  const bots = [bot({ id: "r", handle: "리뷰어" }), bot({ id: "r2", handle: "리뷰어2" }), bot({ id: "m", handle: "morning" })];
  assert.deepEqual(mentionsIn("@리뷰어에게 봐 달라고 해", bots).map((b) => b.id), ["r"]);
  assert.deepEqual(mentionsIn("@리뷰어2, @Morning 그리고 @리뷰어2", bots).map((b) => b.id), ["r2", "m"], "in order, once, ASCII case folded");
  assert.deepEqual(mentionsIn("mail@morning.com", bots), [], "not inside a word");
});

test("the mention note names each bot for the AI", () => {
  assert.equal(withMentionNote("봐 줘", [bot({ handle: "리뷰어", name: "리뷰어 봇" })]), '봐 줘 (@리뷰어 is the bot "리뷰어 봇"; reach it with message_bot.)');
  assert.equal(withMentionNote("x", []), "x");
});

test("the mention note comes off again exactly, and only a trailing one", () => {
  const two = [bot({ handle: "리뷰어", name: '리뷰어 "꼼꼼" 봇' }), bot({ handle: "m_2", name: "Morning (아침)" })];
  for (const text of ["봐 줘", "", "줄\n바꿈 @리뷰어", "(@x is the bot"]) {
    assert.equal(withoutMentionNote(withMentionNote(text, two)), text);
    assert.equal(withoutMentionNote(withMentionNote(text, two.slice(0, 1))), text);
    assert.equal(withoutMentionNote(text), text);
  }
  assert.equal(withoutMentionNote('(@a is the bot "A"; reach it with message_bot.) 다음'), '(@a is the bot "A"; reach it with message_bot.) 다음', "not mid-text");
  const lookalike = 'x (@a is the bot "A"; reach it with message_bot.) y';
  assert.equal(withoutMentionNote(withMentionNote(lookalike, two)), lookalike, "a lookalike mid-text stays when a real note follows");
});

test("the notes for the AI come off a Lepons line, and nothing else does", () => {
  const said = "@리뷰어 봐 줘 (From the group room)";
  const mentioned = withMentionNote(said, [bot({ handle: "리뷰어", name: "리뷰어 봇" })]);
  const cases: Array<[string, string]> = [
    [leponsTag({ kind: "room", body: said + ROOM_NOTE }), leponsTag({ kind: "room", body: said })],
    [leponsTag({ kind: "room", body: mentioned + CHIEF_NOTE }), leponsTag({ kind: "room", body: said })],
    [leponsTag({ kind: "ask", from: "a_1", body: said + askNote("a_1") }), leponsTag({ kind: "ask", from: "a_1", body: said })],
    [leponsTag({ kind: "handoff", from: "a_1", body: said + handoffNote("a_1") }), leponsTag({ kind: "handoff", from: "a_1", body: said })],
    [leponsTag({ kind: "reply", from: "b", body: said + LINE_END }), leponsTag({ kind: "reply", from: "b", body: said })],
    [leponsTag({ kind: "answer", body: said + LINE_END }), leponsTag({ kind: "answer", body: said })],
    [leponsTag({ kind: "start", body: said + LINE_END }), leponsTag({ kind: "start", body: said })],
  ];
  const preamble = " " + botPreamble({ slug: "b", name: "봇", handle: "bot", folder: "/f" });
  for (const [typed, shown] of cases) {
    assert.equal(withoutAiNotes(typed), shown);
    assert.equal(withoutAiNotes(typed + preamble), shown + preamble, "before the preamble of a first message");
  }
  // Untouched: the person's own words, a note another tag's sender never appends, one mid-text, another bot's handle.
  for (const text of [
    said + ROOM_NOTE, "봐 줘" + LINE_END, leponsTag({ kind: "scheduled", body: "봐 줘" + LINE_END }), leponsTag({ kind: "room", body: said + LINE_END }),
    leponsTag({ kind: "room", body: "a" + ROOM_NOTE + " b" }), leponsTag({ kind: "ask", from: "a", body: "x" + askNote("b") }),
    leponsTag({ kind: "room", body: mentioned + ROOM_NOTE.slice(1) }), "",
  ]) assert.equal(withoutAiNotes(text), text, text);
  assert.equal(withoutAiNotes(leponsTag({ kind: "room", body: mentioned + ROOM_NOTE })), leponsTag({ kind: "room", body: mentioned }), "mention notes go only with the chief's");
});

test("room targets: no @ goes to the leader, @ only to the called, a paused one is skipped", () => {
  const chief = bot({ id: "c", handle: "리더", chief: true }), r = bot({ id: "r", handle: "리뷰어" });
  assert.deepEqual(roomTargets("봐 줘", [chief, r]), { ok: true, targets: [chief], chief: true });
  assert.deepEqual(roomTargets("@리뷰어 봐 줘", [chief, r]), { ok: true, targets: [r], chief: false });
  assert.deepEqual(roomTargets("@리더 봐 줘", [chief, r]), { ok: true, targets: [chief], chief: true });
  assert.deepEqual(roomTargets("@리더 @리뷰어", [chief, r]), { ok: true, targets: [chief, r], chief: false });
  assert.deepEqual(roomTargets("봐 줘", [r]), { ok: false, error: "no_target" });
  assert.deepEqual(roomTargets("@리뷰어", [r]), { ok: true, targets: [r], chief: false });
  assert.deepEqual(roomTargets("x", [{ ...chief, paused: true }]), { ok: false, error: "chief_paused" });
  assert.deepEqual(roomTargets("@리뷰어", [{ ...r, paused: true }]), { ok: false, error: "paused" });
  assert.deepEqual(roomTargets("@리뷰어 @리더", [chief, { ...r, paused: true }]), { ok: true, targets: [chief], chief: true });
});

test("look-around runs on weekdays, every 4 hours at most, only when on, not paused and the AI can run read-only", () => {
  const on = bot({ lookAround: true, executor: "claude" }), mon = new Date(2026, 11, 14, 10), sat = new Date(2026, 11, 19, 10);
  assert.equal(lookAroundDue(on, undefined, mon), true);
  assert.equal(lookAroundDue(on, mon.getTime() - 3 * 3600_000, mon), false);
  assert.equal(lookAroundDue(on, mon.getTime() - 4 * 3600_000, mon), true);
  assert.equal(lookAroundDue(on, undefined, sat), false);
  assert.equal(lookAroundDue(bot({ executor: "claude" }), undefined, mon), false);
  assert.equal(lookAroundDue({ ...on, paused: true }, undefined, mon), false);
  assert.equal(lookAroundDue({ ...on, executor: "codex" }, undefined, mon), true);
  assert.equal(lookAroundDue({ ...on, executor: "opencode" }, undefined, mon), false, "OpenCode has no read-only mode");
});

test("the look-around lines are pinned read-only and never skip permissions", () => {
  assert.equal(lookCommand("claude"), "claude --effort high --permission-mode plan -p");
  assert.equal(lookCommand("codex"), 'codex exec -c model_reasoning_effort="high" --sandbox read-only -');
  assert.equal(lookCommand("opencode"), undefined);
  for (const line of Object.values(LOOK_COMMANDS)) assert.doesNotMatch(line!, /dangerously|bypass|--auto|--yolo|acceptEdits|workspace-write|full-access/);
});

test("suggestions are read from SUGGEST lines only, three at most", () => {
  const out = "I looked.\nSUGGEST: README 고치기 :: 설치 명령이 옛 것\n- SUGGEST: 테스트 추가 :: parser에 테스트가 없음\nSUGGEST: 빈 이유 ::\nSUGGEST: a :: 1\nSUGGEST: b :: 2";
  assert.deepEqual(lookSuggestions(out), [
    { title: "README 고치기", why: "설치 명령이 옛 것" }, { title: "테스트 추가", why: "parser에 테스트가 없음" }, { title: "a", why: "1" },
  ]);
  assert.deepEqual(lookSuggestions("nothing worth it"), []);
});

test("ask_you and message_bot input is checked before anything is shown or sent", () => {
  const ok = { question: "어떻게 할까요?", options: [{ label: "A" }, { label: "B" }], recommended: 1 };
  assert.equal(askYouProblem(ok), undefined);
  assert.match(askYouProblem({ ...ok, options: [] })!, /^bad_options/);
  assert.match(askYouProblem({ ...ok, options: Array(7).fill({ label: "x" }) })!, /^bad_options/);
  assert.match(askYouProblem({ ...ok, recommended: 2 })!, /^bad_recommended/);
  assert.match(askYouProblem({ ...ok, question: " " })!, /^empty/);
  assert.match(askYouProblem({ ...ok, question: "x".repeat(501) })!, /^too_long/);
  assert.match(askYouProblem({ ...ok, options: [{ label: "x".repeat(151) }] })!, /^too_long/);
  assert.match(messageProblem("  ")!, /^empty/);
  assert.match(messageProblem("x".repeat(4001))!, /^too_long/);
  assert.equal(clip("x".repeat(4005)).length, 4000);
  assert.ok(clip("x".repeat(4005)).endsWith("…"));
});

test("a proposal is checked against create_bot's limits, six bots at most", () => {
  const ok = { question: "이렇게 만들까요?", options: [{ label: "모두 만들기" }] };
  const p = { name: "리뷰어", handle: "review", intro: "PR을 본다", role: "PR을 본다", executor: "claude" as const };
  assert.equal(askYouProblem({ ...ok, proposal: [p, { ...p, handle: "llm", executor: "opencode", llm: "qwen" }] }), undefined);
  for (const bad of [Array(7).fill(p), [{ ...p, name: " " }], [{ ...p, name: "x".repeat(61) }], [{ ...p, handle: "Bad Handle" }],
    [{ ...p, intro: "x".repeat(121) }], [{ ...p, role: "x".repeat(4001) }], [{ ...p, executor: "grok" }],
    [{ ...p, executor: "opencode", llm: "x".repeat(61) }], [p, { ...p, name: "둘째", handle: "Review" }], [{ ...p, llm: "qwen" }]])
    assert.match(askYouProblem({ ...ok, proposal: bad as never })!, /^bad_proposal: /);
});

test("a decision answer goes to a feed choice and back", () => {
  for (const answer of [{ pick: 2 }, { text: "직접: 이렇게" }, { dismiss: true as const }])
    assert.deepEqual(choiceDecision(decisionChoice(answer)), answer);
  assert.equal(decisionChoice({ pick: 1 }), "pick:1");
  assert.equal(decisionChoice({ text: "x" }), "text:x");
  for (const bad of ["pick:", "pick:-1", "pick:1.5", "run", "dismiss:"]) assert.equal(choiceDecision(bad), undefined);
});
