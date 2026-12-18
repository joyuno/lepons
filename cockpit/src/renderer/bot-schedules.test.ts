import assert from "node:assert/strict";
import { test } from "node:test";
import type { BotJob } from "../agent/bots.ts";
import type { BotRow, BotRun, FeedItem } from "../shared/ipc.ts";
import { approvalWaits, jobTitle, missedRows, runWords, scheduleRows, skipText, whoOptions } from "./bot-schedules.ts";

const bot = (over: Partial<BotRow>): BotRow => ({ id: "b", slug: "b", name: "봇", handle: "봇", picture: "pic:01", nodeId: "n", repoId: "r", folder: "/f", executor: "claude", role: "r", permit: { chat: "ask", scheduled: "auto" }, fresh: false, jobs: [], ...over });
const job = (id: string, over: Partial<BotJob> = {}): BotJob => ({ id, when: { minute: 0, hour: 9 }, cron: "0 9 * * *", instructions: `할 일 ${id}`, ...over });
const run = (jobId: string, startedAt: string): BotRun => ({ jobId, startedAt, state: "done" });

test("rows: every job of every bot, or one bot's; a paused bot pauses its jobs; the helper has none", () => {
  const a = bot({ id: "a", jobs: [job("j1"), job("j2", { paused: true })] });
  const b = bot({ id: "b", paused: true, jobs: [job("k1")] });
  assert.deepEqual(scheduleRows([a, b, bot({ id: "h", helper: true, jobs: [job("x")] })]).map((r) => [r.job.id, r.paused]), [["j1", false], ["j2", true], ["k1", true]]);
  assert.deepEqual(scheduleRows([a, b], "b").map((r) => r.job.id), ["k1"]);
});
test("a bot's first row is marked: it carries the bot's own controls (a whole-bot 다시 켜기) and the scroll target", () => {
  const a = bot({ id: "a", jobs: [job("j1"), job("j2")] });
  const b = bot({ id: "b", paused: true, jobs: [job("k1"), job("k2")] });
  assert.deepEqual(scheduleRows([a, b]).map((r) => [r.job.id, r.first]), [["j1", true], ["j2", false], ["k1", true], ["k2", false]]);
});
test("a row's history is its own job's runs, newest first", () => {
  const a = bot({ jobs: [job("j1")], runs: [run("j1", "2026-12-14T09:00"), run("j2", "2026-12-14T10:00"), run("j1", "2026-12-15T09:00")] });
  assert.deepEqual(scheduleRows([a])[0]!.runs.map((r) => r.startedAt), ["2026-12-15T09:00", "2026-12-14T09:00"]);
  assert.equal(scheduleRows([a])[0]!.last?.startedAt, "2026-12-15T09:00");
});
test("next: the job's own next due time; none while it or its bot is paused", () => {
  const from = new Date(2026, 11, 15, 8, 0);
  const [on, off] = scheduleRows([bot({ jobs: [job("j1"), job("j2", { paused: true })] })], undefined, from);
  assert.equal(on!.next, new Date(2026, 11, 15, 9, 0).toISOString());
  assert.equal(off!.next, undefined);
  assert.equal(scheduleRows([bot({ paused: true, jobs: [job("j1")] })], undefined, from)[0]!.next, undefined);
});
test("a missed notice whose job was edited away still draws, as 지운 예약", () => {
  const m = missedRows([bot({ jobs: [], missed: { count: 1, at: "2026-12-15T09:00", jobId: "gone" } })]);
  assert.equal(m.length, 1);
  assert.equal(m[0]!.job, undefined);
  assert.equal(jobTitle(m[0]!.job), "지운 예약");
});
test("missed: only bots with a notice, never the helper, or one bot's", () => {
  const missed = { count: 1, at: "2026-12-15T09:00", jobId: "j1" };
  const bots = [bot({ id: "a", jobs: [job("j1")], missed }), bot({ id: "b" }), bot({ id: "h", helper: true, missed })];
  assert.deepEqual(missedRows(bots).map((m) => [m.bot.id, m.job?.id, m.at]), [["a", "j1", "2026-12-15T09:00"]]);
  assert.deepEqual(missedRows(bots, "b"), []);
});
test("a title is the first line, cut to 40", () => {
  assert.equal(jobTitle(job("j", { instructions: "밤사이 이슈 정리\n자세히는 이렇게" })), "밤사이 이슈 정리");
  assert.equal(jobTitle(job("j", { instructions: "가".repeat(50) })), "가".repeat(40));
});
test("a run in words: how it went, how long, the answer's first line; a missed one says Lepons was off", () => {
  assert.deepEqual(runWords({ jobId: "j", startedAt: "2026-12-15T09:00:00Z", endedAt: "2026-12-15T09:02:10Z", state: "done", answer: "이슈 12개를 4묶음으로 정리\n자세히" }), ["끝남", "2분", "이슈 12개를 4묶음으로 정리"]);
  assert.deepEqual(runWords({ jobId: "j", startedAt: "2026-12-15T09:00:00Z", state: "missed" }), ["놓침", "Lepons가 꺼져 있었어요"]);
  assert.deepEqual(runWords({ jobId: "j", startedAt: "2026-12-15T09:00:00Z", endedAt: "2026-12-15T09:00:20Z", state: "failed" }), ["실패", "1분"]);
  assert.deepEqual(runWords({ jobId: "j", startedAt: "2026-12-15T09:00:00Z", state: "skipped" }), ["건너뜀", "건너뛰었어요."]);
  assert.deepEqual(runWords({ jobId: "j", startedAt: "2026-12-15T09:00:00Z", state: "skipped", reason: "no_login" }), ["건너뜀", "이 PC에 Claude나 Codex 로그인이 없어서 건너뛰었어요."]);
});
test("누가: 폴더의 AI, then every bot but the helper by its handle", () => {
  assert.deepEqual(whoOptions([bot({ id: "a", handle: "탐정" }), bot({ id: "h", handle: "도우미", helper: true })]), [["", "폴더의 AI"], ["a", "@탐정"]]);
});
test("waiting for approval: open needs_approval items, by bot and job", () => {
  const at = "2026-12-15T09:00:00.000Z";
  const feed: FeedItem[] = [
    { id: "1", botId: "a", at, kind: "failed", jobId: "j1", reason: "needs_approval" },
    { id: "2", botId: "a", at, kind: "failed", jobId: "j2", reason: "needs_approval", done: { at } },
    { id: "3", botId: "b", at, kind: "failed", jobId: "k1", reason: "timeout" },
  ];
  assert.deepEqual([...approvalWaits(feed)], ["a\nj1"]);
});

test("every reason main's scheduler skips a run for has its own words", () => {
  // main/bot-scheduler.ts #skip's reasons, and the one a run cut off by a quit gets; "error" (the store failed) is the plain one.
  for (const reason of ["busy", "edited", "paused", "timeout", "unreachable", "no_folder", "no_login", "open_failed", "interrupted"]) {
    assert.notEqual(skipText(reason), skipText("error"), reason);
  }
});
