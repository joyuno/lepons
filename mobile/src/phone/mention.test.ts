import { test } from "node:test";
import assert from "node:assert/strict";

import { botMentions, choseong, handleMatches, mentionRuns } from "./mention.ts";

test("@ offers bots by handle or name prefix, or by 초성; none without a handle; a path is files only", () => {
  const bots = [{ name: "꼼꼼한 검토봇", handle: "검토봇", role: "PR 검토" }, { name: "버그 탐정", handle: "탐정" }, { name: "옛 봇" }];
  assert.deepEqual(botMentions(bots, "", "hi @").map((r) => r.label), ["@검토봇", "@탐정"]);
  assert.deepEqual(botMentions(bots, "ㄱㅌ", "@ㄱㅌ"), [{ insert: "@검토봇 ", label: "@검토봇", detail: "꼼꼼한 검토봇", bot: {} }], "the name, never the role");
  assert.deepEqual(botMentions(bots, "버그", "@버그").map((r) => r.label), ["@탐정"], "by its name too");
  assert.deepEqual(botMentions(bots, "src/", "@src/"), []);
  assert.equal(choseong("검토봇 a"), "ㄱㅌㅂ a");
});

test("a bare @ lists every bot: the chief first, paused ones dimmed and last, each with its picture", () => {
  const bots = [
    { name: "쉬는 봇", handle: "쉼", paused: true, picture: "pic:3" },
    { name: "검토봇", handle: "검토", paused: false },
    { name: "총괄", handle: "총괄", chief: true as const, picture: "pic:1" },
  ];
  assert.deepEqual(botMentions(bots, "", "@").map((r) => [r.label, r.bot]), [["@총괄", { picture: "pic:1" }], ["@검토", {}], ["@쉼", { picture: "pic:3", paused: true }]]);
});

test("handleMatches takes a prefix, 초성, or both mixed (the PC's cases)", () => {
  assert.equal(handleMatches("ㅇㅊ", "아침브리핑"), true);
  assert.equal(handleMatches("아ㅊ", "아침브리핑"), true);
  assert.equal(handleMatches("@아침", "아침브리핑"), true);
  assert.equal(handleMatches("아치", "아침브리핑"), true, "a half-composed last syllable still matches");
  assert.equal(handleMatches("ㅊ", "아침브리핑"), false, "from the start only");
  assert.equal(handleMatches("REV", "reviewer"), true);
  assert.equal(handleMatches("", "reviewer"), true);
  assert.equal(handleMatches("reviewers", "reviewer"), false);
});

test("the insert keeps the text before the @", () => {
  assert.equal(botMentions([{ name: "a", handle: "abc" }], "ab", "hello @ab")[0]!.insert, "hello @abc ");
});

test("a sent line in pieces: only each \"@handle\" that calls a known bot, the longest handle a word begins with, as the PC reads it", () => {
  const handles = ["검토", "검토봇", "rev"];
  assert.deepEqual(mentionRuns("@검토봇에게 넘겨, @REViewer 도", handles), [
    { text: "@검토봇", handle: "검토봇" }, { text: "에게 넘겨, " }, { text: "@REV", handle: "rev" }, { text: "iewer 도" },
  ]);
  assert.deepEqual(mentionRuns("a@검토 x.@검토 @@검토 @없음 @src/a.ts", handles), [{ text: "a@검토 x.@검토 @@검토 @없음 @src/a.ts" }], "not inside a word, an address or a path; an unknown name stays plain");
  assert.deepEqual(mentionRuns("(@검토)", handles), [{ text: "(" }, { text: "@검토", handle: "검토" }, { text: ")" }]);
  assert.deepEqual(mentionRuns("", handles), []);
});
