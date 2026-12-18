import { test } from "node:test";
import assert from "node:assert/strict";

import { withMentionNote as pcNote, withoutMentionNote as pcStrip } from "../../../cockpit/src/agent/bot-collab.ts";
import { botLine, leponsWords, withoutMentionNote, type LineWords } from "./lepons-line.ts";
import { stillWaiting } from "./outbox.ts";

const words: LineWords = {
  answer: "고른 답", ask: "@{from}에게서 질문이 왔어요", reply: "@{from}에게서 답이 왔어요", handoff: "@{from}에게서 넘겨받았어요",
  room: "지휘실에서 온 말", start: "제안을 시작했어요", scheduled: "예약한 일", first: "첫 대화를 시작했어요", preamble: "역할과 기억을 먼저 읽게 했어요",
};

test("a line reads in the PC's words for its kind; a handoff tag names who sent it", () => {
  assert.deepEqual(leponsWords("@검토봇 질문", "이거 봐 줘", words), { from: "검토봇", words: "@검토봇에게서 질문이 왔어요 · 이거 봐 줘" });
  assert.deepEqual(leponsWords("@검토봇 넘김", "맡아 줘", words), { from: "검토봇", words: "@검토봇에게서 넘겨받았어요 · 맡아 줘" });
  assert.deepEqual(leponsWords("@검토봇 답", "됐어요", words), { from: "검토봇", words: "@검토봇에게서 답이 왔어요 · 됐어요" });
  assert.deepEqual(leponsWords("예약", " 아침 정리", words), { words: "예약한 일 · 아침 정리" });
  assert.deepEqual(leponsWords("지휘실", "다들 모여", words), { words: "지휘실에서 온 말 · 다들 모여" });
  assert.deepEqual(leponsWords("답", "2번", words), { words: "고른 답 · 2번" });
  assert.deepEqual(leponsWords("제안", "", words), { words: "제안을 시작했어요" });
  assert.deepEqual(leponsWords("preamble", "안녕", words), { words: "역할과 기억을 먼저 읽게 했어요 · 안녕" });
});

test("botLine takes only the tags the PC writes; anything else is the person's own words", () => {
  assert.deepEqual(botLine("[레폰스:@검토봇 넘김] 맡아 줘", 1), { kind: "lepons", tag: "@검토봇 넘김", text: "맡아 줘", at: 1 });
  assert.deepEqual(botLine("[레폰스:예약] 정리해", 1), { kind: "lepons", tag: "예약", text: "정리해", at: 1 });
  assert.equal(botLine("[레폰스:메모] 내 메모", 1), undefined, "an unknown tag");
  assert.equal(botLine("[레폰스:@Bad-Name 넘김] x", 1), undefined, "not a handle the PC makes");
  assert.equal(botLine("그냥 [레폰스:답] 말", 1), undefined);
});

test("a preamble followed by a Lepons line reads as that line; else as the preamble", () => {
  const preamble = '너는 "탐정" 봇이다. 역할 파일을 읽고 덧붙인다.';
  assert.deepEqual(botLine(`${preamble} [레폰스:첫 대화] 안녕`, 2), { kind: "lepons", tag: "첫 대화", text: "안녕", at: 2 });
  assert.deepEqual(botLine(`${preamble} 오늘 할 일`, 2), { kind: "lepons", tag: "preamble", text: "오늘 할 일", at: 2 });
  assert.deepEqual(botLine(preamble, 2), { kind: "lepons", tag: "preamble", text: "", at: 2 });
});

test("withoutMentionNote is the PC's, and takes the note off so the sending bubble matches its row", () => {
  const bots = [{ handle: "검토봇", name: "검토 봇" }, { handle: "b2", name: "둘째" }] as never;
  const typed = "@검토봇 @b2 봐 줘";
  const noted = pcNote(typed, bots);
  assert.notEqual(noted, typed);
  for (const text of [noted, typed, `${typed} (@x is the bot "a"; reach it with message_bot.) 끝`, "", "plain"]) {
    assert.equal(withoutMentionNote(text), pcStrip(text));
  }
  assert.equal(withoutMentionNote(noted), typed);
  const row = { kind: "user", text: withoutMentionNote(noted), at: 10 };
  assert.deepEqual(stillWaiting([{ item: { text: typed }, after: 0 }] as never, [row]), []);
});
