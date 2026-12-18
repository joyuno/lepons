import { test } from "node:test";
import assert from "node:assert/strict";

import { handleProblem } from "./bots.ts";
import { parseWhen } from "./schedule.ts";
import { firstChatPrompt, TEMPLATES } from "./bot-templates.ts";

test("eight templates, in the order the 만들기 screen lists them", () => {
  assert.deepEqual(TEMPLATES.map((t) => t.name), ["아침 브리핑", "코드 리뷰어", "버그 탐정", "서버 지킴이", "정리 담당", "릴리스 도우미", "문서 지기", "웹 조사원"]);
  assert.deepEqual(TEMPLATES.map((t) => t.handle), ["아침브리핑", "리뷰어", "버그탐정", "서버지킴이", "정리", "릴리스", "문서", "조사원"]);
});
test("every template has a valid unique handle and three first tasks", () => {
  const handles = TEMPLATES.map((t) => t.handle);
  for (const t of TEMPLATES) {
    assert.equal(handleProblem(t.handle, handles.filter((h) => h !== t.handle)), undefined);
    assert.equal(t.firstTasks.length, 3);
  }
});
test("only 아침 브리핑, 서버 지킴이 and 정리 담당 suggest a schedule; only 웹 조사원 has the browser", () => {
  assert.deepEqual(TEMPLATES.filter((t) => t.schedule).map((t) => t.id), ["briefing", "watch", "tidy"]);
  assert.deepEqual(TEMPLATES.filter((t) => t.browser).map((t) => t.id), ["research"]);
});
test("every suggested schedule is a time the scheduler accepts", () => {
  for (const t of TEMPLATES) if (t.schedule) assert.equal(parseWhen(t.schedule.when).ok, true, t.schedule.when);
});
test("the first-chat prompt is marked for Lepons and names the recommended first task", () => {
  const p = firstChatPrompt("버그 탐정", ["로그로 원인 찾기", "b", "c"]);
  assert.ok(p.startsWith("[레폰스:첫 대화]"));
  assert.ok(p.includes("ask_you") && p.includes("로그로 원인 찾기"));
});
