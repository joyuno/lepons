import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { BotRow } from "../shared/ipc.ts";
import type { SessionStatus } from "../shared/status.ts";
import { add, addLine, commit, due, edit, flush, forget, memoryDeps, memoryParts, reapply, search, undo, type MemoryLine } from "./bot-memory.ts";

const L = (text: string): MemoryLine => ({ text });

test("forget hides a line for 5 s; undo puts it back where it was", () => {
  const s0 = { lines: [L("a"), L("b"), L("c")] };
  const { state } = forget(s0, 1, 0);
  assert.deepEqual(state.lines.map((l) => l.text), ["a", "c"]);
  assert.equal(due(state, 4999), undefined);
  assert.deepEqual(due(state, 5000)?.map((l) => l.text), ["a", "c"]);
  assert.deepEqual(undo(state).lines.map((l) => l.text), ["a", "b", "c"]);
});

test("leaving within 5 s still saves the forget", () => {
  const { state } = forget({ lines: [L("a"), L("b")] }, 0, 0);
  assert.deepEqual(flush(state).save?.map((l) => l.text), ["b"]);
  assert.equal(flush({ lines: [L("a")] }).save, undefined);
});

test("a second forget saves the first and starts its own undo", () => {
  const one = forget({ lines: [L("a"), L("b"), L("c")] }, 0, 0).state;
  const two = forget(one, 0, 100);
  assert.deepEqual(two.save?.map((l) => l.text), ["b", "c"]);
  assert.deepEqual(undo(two.state).lines.map((l) => l.text), ["b", "c"]);
});

test("edit ignores empty text; add appends", () => {
  const s = edit({ lines: [L("a")] }, 0, "  ");
  assert.equal(s.lines[0]!.text, "a");
  assert.deepEqual(add(s, "b").lines.map((l) => l.text), ["a", "b"]);
});

test("a forget made while the bot added a line is laid over the new file, not lost", () => {
  assert.deepEqual(reapply(["a", "b", "봇이 덧붙임"], ["a", "b"], ["b"]), ["b", "봇이 덧붙임"]);
});

test("an edit stays in its place and an added line is kept when laid over the new file", () => {
  assert.deepEqual(reapply(["a", "b", "c", "봇"], ["a", "b", "c"], ["a", "B", "c", "new"]), ["a", "B", "c", "new", "봇"]);
});

test("search finds lines by any part, ignoring case; an empty query keeps all", () => {
  const lines = [L("PR 제목은 영어"), L("테스트는 npm test"), L("pr 설명은 한국어")];
  assert.deepEqual(search(lines, "pr"), [0, 2]);
  assert.deepEqual(search(lines, "  "), [0, 1, 2]);
});

test("memoryParts: dated lines are recent, newest first; undated ones are to keep, in file order", () => {
  const lines = [L("한국어로 답한다"), L("2026-12-01 · 배포는 금요일에 안 한다"), L("2026-12-15 · 로그는 /var/log/app"), L("오래된 줄"), L("2026-12-15 · 같은 날 나중 줄"), L("2026-12-0 · 날짜 아님")];
  const { recent, lasting } = memoryParts(lines);
  assert.deepEqual(recent, [
    { index: 4, date: "2026-12-15", text: "같은 날 나중 줄" },
    { index: 2, date: "2026-12-15", text: "로그는 /var/log/app" },
    { index: 1, date: "2026-12-01", text: "배포는 금요일에 안 한다" },
  ]);
  assert.deepEqual(lasting, [0, 3, 5]);
  // An added line is undated, so it is to keep; an edit that keeps the date stays recent.
  const s = edit(add({ lines }, "새 규칙"), 1, "2026-12-01 · 배포는 목요일까지");
  assert.deepEqual(memoryParts(s.lines).lasting, [0, 3, 5, 6]);
  assert.equal(memoryParts(s.lines).recent.at(-1)!.text, "배포는 목요일까지");
});

// --- held saves: the poll (mocked timers) sends them, with a fake mood and a fake IPC.
type Save = [id: string, before: string[], after: string[]];
const fakeIpc = (answer: (call: number, after: string[]) => { ok: true; lines: string[] } | { ok: false; error: string }) => {
  const saves: Save[] = [];
  (globalThis as unknown as { window: unknown }).window = {
    cockpit: {
      botMemorySave: async (id: string, before: string[], after: string[]) => {
        saves.push([id, before, after]);
        return answer(saves.length, after);
      },
    },
  };
  return saves;
};
const settle = () => new Promise((resolve) => setImmediate(resolve));
const tick = async (ms: number) => {
  mock.timers.tick(ms);
  await settle();
};

test("a save held while the bot works is sent once, for that bot, when its turn ends", async () => {
  mock.timers.enable({ apis: ["setInterval", "Date"], now: 0 });
  const saves = fakeIpc((_, after) => ({ ok: true, lines: after }));
  let mood: SessionStatus = "working";
  memoryDeps.bot = (id) => ({ id }) as BotRow;
  memoryDeps.mood = (bot) => (bot.id === "b1" ? mood : "idle");
  commit("b1", ["a", "b"], [L("b")]);
  await tick(1000);
  await tick(1000);
  assert.equal(saves.length, 0, "nothing is sent while the bot works");
  mood = "idle";
  await tick(1000);
  await tick(1000);
  assert.deepEqual(saves, [["b1", ["a", "b"], ["b"]]]);
  mock.timers.reset();
});

test("a failed save is kept and tried again by the poll no sooner than 10 s later", async () => {
  mock.timers.enable({ apis: ["setInterval", "Date"], now: 0 });
  const saves = fakeIpc((call, after) => (call === 1 ? { ok: false, error: "unreachable" } : { ok: true, lines: after }));
  memoryDeps.bot = (id) => ({ id }) as BotRow;
  memoryDeps.mood = () => "idle";
  commit("b2", ["a"], [L("a"), L("b")]);
  await settle();
  assert.equal(saves.length, 1);
  for (let s = 1; s < 10; s++) await tick(1000);
  assert.equal(saves.length, 1, "no retry within 10 s");
  await tick(1000);
  await tick(1000);
  assert.deepEqual(saves, [["b2", ["a"], ["a", "b"]], ["b2", ["a"], ["a", "b"]]]);
  mock.timers.reset();
});

test("a line added from the info panel is laid over a save still held, never replacing it", async () => {
  mock.timers.enable({ apis: ["setInterval", "Date"], now: 0 });
  const saves = fakeIpc((_, after) => ({ ok: true, lines: after }));
  let mood: SessionStatus = "working";
  memoryDeps.bot = (id) => ({ id }) as BotRow;
  memoryDeps.mood = (bot) => (bot.id === "b3" ? mood : "idle");
  // The 기억 tab forgot "a" while the bot works; the panel, still showing "a" and "b", adds "c".
  commit("b3", ["a", "b"], [L("b")]);
  assert.deepEqual(addLine("b3", ["a", "b"], "c"), ["b", "c"]);
  await settle();
  assert.equal(saves.length, 0, "still held while the bot works");
  mood = "idle";
  await tick(1000);
  await tick(1000);
  assert.deepEqual(saves, [["b3", ["a", "b"], ["b", "c"]]], "one save: the forget and the new line");
  // Nothing held: a save of its own.
  assert.deepEqual(addLine("b3", ["b", "c"], "  d  "), ["b", "c", "d"]);
  await settle();
  assert.deepEqual(saves.at(-1), ["b3", ["b", "c"], ["b", "c", "d"]]);
  mock.timers.reset();
});
