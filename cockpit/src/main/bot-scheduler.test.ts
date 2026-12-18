import { test } from "node:test";
import assert from "node:assert/strict";

import { EventEmitter } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { botPreamble, compactLine, type Bot } from "../agent/bots.ts";
import { scratchDir } from "../scratch-dir.ts";
import type { Session, SessionState } from "../session/state.ts";
import { sessionKey, type NodeConfig } from "../shared/ipc.ts";
import { BotStore } from "./stores.ts";
import { BotScheduler, missedRunOf, nextAction, nextRunOf, type BotSessionView, type TurnEvent } from "./bot-scheduler.ts";

const MIN = 60_000;
const bot: Bot = {
  id: "b1", name: "리뷰어", slug: "리뷰어", handle: "리뷰어", picture: "pic:01", permit: { chat: "ask", scheduled: "auto" }, nodeId: "n1", repoId: "r1", folder: "/work/app", executor: "claude", role: "PR을 살핀다", fresh: false,
  jobs: [{ id: "j1", when: { minute: 0, hour: 9 }, cron: "0 9 * * *", instructions: "어제 PR을 본다" }],
};
const job = bot.jobs[0]!;
const now = 1_000_000_000_000;
const idle: BotSessionView = { open: true, reachable: true, mood: "idle", asks: 0, agentUp: true };
const act = (view: Partial<BotSessionView>, waitingSince = now, b = bot) => nextAction(b, job, { ...idle, ...view }, waitingSince, now, "머리말");

test("an unreachable PC skips the run", () => {
  assert.deepEqual(act({ reachable: false, open: false }), { kind: "skip", reason: "unreachable" });
});

test("a session that is not open is opened first", () => {
  assert.deepEqual(act({ open: false }), { kind: "open" });
});

test("a pending question makes it wait", () => {
  assert.deepEqual(act({ asks: 1 }), { kind: "wait" });
});

test("someone typing 5 minutes ago makes it wait", () => {
  assert.deepEqual(act({ lastInputAt: now - 5 * MIN }), { kind: "wait" });
});

test("a session still working after 30 minutes skips as busy", () => {
  assert.deepEqual(act({ mood: "working" }, now - 31 * MIN), { kind: "skip", reason: "busy" });
  assert.deepEqual(act({ mood: "working" }, now - 29 * MIN), { kind: "wait" });
});

test("a run is a tagged message in the bot's chat: never cleared, the preamble only when this run opened it", () => {
  const fresh = nextAction({ ...bot, fresh: true }, job, idle, now, now, undefined);
  assert.deepEqual(fresh, { kind: "send", text: "[레폰스:예약] 어제 PR을 본다" });
  const opened = nextAction(bot, job, idle, now, now, "머리말");
  assert.deepEqual(opened, { kind: "send", text: "[레폰스:예약] 어제 PR을 본다 머리말" });
});

test("an AI not yet seen up since its launch is waited for, never typed at, and skipped as busy after 30 minutes", () => {
  assert.deepEqual(act({ agentUp: false }), { kind: "wait" });
  assert.deepEqual(act({ agentUp: false }, now - 31 * MIN), { kind: "skip", reason: "busy" });
  assert.deepEqual(act({ agentUp: false, agentGone: true }), { kind: "restart" }, "known gone is reopened at once");
});

test("the next run is the next 09:00, and none when paused", () => {
  const next = nextRunOf(bot, new Date(2026, 10, 24, 10, 0));
  assert.equal(next && new Date(next).getHours(), 9);
  assert.equal(next && new Date(next).getDate(), 25);
  assert.equal(nextRunOf({ ...bot, paused: true }, new Date()), undefined);
});

test("the store keeps the newest 50 runs, updates one, and reads the old plain list", () => {
  const path = join(scratchDir("lepons-botruns-"), "bots.json");
  writeFileSync(path, JSON.stringify([bot]));
  const store = new BotStore(path);
  assert.equal(store.get("b1")?.name, "리뷰어");
  for (let i = 0; i < 55; i++) store.addRun("b1", { jobId: "j1", startedAt: `t${i}`, status: "sent" });
  store.updateRun("b1", "t54", { status: "done", endedAt: "e" });
  const again = new BotStore(path).runs("b1");
  assert.equal(again.length, 50);
  assert.equal(again[0]!.startedAt, "t5");
  assert.equal(again.at(-1)!.status, "done");
});

// --- the scheduler itself, with every dependency faked ---

const key = sessionKey("n1", "r1", false, "리뷰어");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function rig(options: { bots?: Bot[]; ready?: boolean; openFails?: string[]; answer?: (bot: Bot, before: unknown, startedAt: number) => Promise<string | undefined>; snapshotMs?: number; repos?: string[]; plainSsh?: boolean; before?: (store: BotStore) => void; writeFails?: (data: string) => boolean; at?: number; openHangs?: boolean; loginOk?: (bot: Bot) => boolean | undefined; answerMs?: number; screen?: (key: string) => string | undefined; contextUsed?: (bot: Bot) => Promise<number | undefined> } = {}) {
  const store = new BotStore(join(scratchDir("lepons-botsched-"), "bots.json"));
  for (const each of options.bots ?? [bot]) store.set(each);
  options.before?.(store);
  const agentGone = new Set<string>();
  const agentUp = new Set<string>([key]);
  const sessions = new Map<string, Session>();
  const writes: string[] = [];
  const snapshots: Array<(event: unknown, list: unknown) => void> = [];
  const lastInputAt = new Map<string, number>();
  const lineSentAt = new Map<string, number>();
  const lastEnterAt = new Map<string, number>();
  const told: string[] = [];
  const notified: Array<{ jobId: string; at: string; reason?: string }> = [];
  const opened: string[] = [];
  const resumes: boolean[] = [];
  const order: string[] = [];
  const restarted: string[] = [];
  const session = Object.assign(new EventEmitter(), { state: { kind: "ready" }, write: (data: string) => {
    if (options.writeFails?.(data)) throw new Error("gone");
    writes.push(data);
    order.push(`write:${data}`);
  } }) as unknown as Session;
  if (options.ready ?? true) sessions.set(key, session);
  // Noon by default: far from the 09:00 job, so a test that jumps hours never crosses it by the time of day it runs.
  let clock = options.at ?? new Date().setHours(12, 0, 0, 0);
  const scheduler = new BotScheduler({
    bots: store, nodes: () => [{ id: "n1", ...(options.plainSsh ? { kind: "ssh", useTmux: false } : {}), repos: (options.repos ?? ["r1"]).map((id) => ({ id })) } as unknown as NodeConfig], sessions, lastInputAt, lineSentAt, lastEnterAt, agentGone, agentUp: (each) => agentUp.has(each),
    ipcMain: { on: (_channel: string, listener: never) => void snapshots.push(listener) } as never,
    open: async (_node, each, resume) => {
      opened.push(each.id);
      resumes.push(resume);
      if (options.openFails?.includes(each.id)) throw new Error("boom");
      if (options.openHangs) await new Promise(() => {});
      sessions.set(sessionKey("n1", "r1", false, each.name), session);
      return { kind: "ready" } as SessionState;
    },
    restart: async (_node, each) => { restarted.push(each.id); return { kind: "ready" } as SessionState; },
    notify: (each, body, run) => {
      told.push(`${each.id}:${body}`);
      notified.push(run);
    },
    snapshot: async () => { order.push("snapshot"); await sleep(options.snapshotMs ?? 0); return [{ id: "f", mark: "1" }]; },
    answer: options.answer, loginOk: options.loginOk, screen: options.screen, contextUsed: options.contextUsed,
    clock: () => clock,
    timing: { enterMs: 5, ...(options.answerMs ? { answerMs: options.answerMs } : {}) },
  });
  scheduler.start();
  const snap = (mood: string, asks?: string, forKey = key) => snapshots.forEach((listener) => listener({}, [{ key: forKey, mood, ...(asks ? { asks } : {}) }]));
  const turns: TurnEvent[] = [];
  scheduler.onTurn((event) => void turns.push(event));
  return { store, sessions, session, writes, scheduler, snap, lastInputAt, lineSentAt, lastEnterAt, agentGone, agentUp, told, notified, turns, opened, resumes, order, restarted, advance: (ms: number) => (clock += ms), now: () => clock };
}

test("an idle session with no output still gets the text, then Enter", async () => {
  const r = rig();
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(150);
  assert.equal(r.writes.length, 2);
  assert.ok(r.writes[0]!.includes("어제 PR을 본다"));
  assert.equal(r.writes[1], "\r");
  r.scheduler.stop();
});

test("a fresh bot gets only the text and Enter, nothing restarted, and nothing is listening afterwards", async () => {
  const r = rig({ bots: [{ ...bot, fresh: true }] });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(200);
  assert.deepEqual(r.writes, ["[레폰스:예약] 어제 PR을 본다", "\r"]);
  assert.deepEqual(r.restarted, []);
  assert.equal((r.sessions.get(key) as unknown as EventEmitter).listenerCount("data"), 0);
  r.scheduler.stop();
});

test("a person typing while a fresh bot's files are listed stops the text", async () => {
  const r = rig({ bots: [{ ...bot, fresh: true }], snapshotMs: 80 });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(5);
  r.lastInputAt.set(key, r.now());
  await sleep(150);
  assert.ok(!r.writes.some((each) => each.includes("어제 PR을 본다")));
  assert.equal(r.store.runs("b1").at(-1)?.status, "skipped");
  assert.equal(r.store.runs("b1").at(-1)?.reason, "busy");
  r.scheduler.stop();
});

test("a fresh bot on an agent with no known clear command is typed at as it is, never reopened", async () => {
  const r = rig({ bots: [{ ...bot, fresh: true, executor: "agy" }] });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(100);
  assert.deepEqual(r.restarted, []);
  assert.deepEqual(r.writes, ["[레폰스:예약] 어제 PR을 본다", "\r"]);
  r.scheduler.stop();
});

test("a run that opened the session carries the preamble after its tagged text", async () => {
  const r = rig({ ready: false });
  await r.scheduler.runNow("b1");
  await sleep(20);
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(100);
  assert.deepEqual(r.writes, [`[레폰스:예약] 어제 PR을 본다 ${botPreamble(bot)}`, "\r"]);
  r.scheduler.stop();
});

test("a bot's session is opened without resume: it never continues a person's conversation", async () => {
  const r = rig({ ready: false });
  await r.scheduler.runNow("b1");
  await sleep(20);
  assert.deepEqual(r.resumes, [false]);
  r.scheduler.stop();
});

test("the record files are listed right before the text is typed", async () => {
  const r = rig();
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(100);
  assert.equal(r.order[0], "snapshot");
  assert.ok(r.order[1]!.includes("어제 PR을 본다"));
  r.scheduler.stop();
});

test("a fresh bot lists the record files right before the text, with no clear in between", async () => {
  const r = rig({ bots: [{ ...bot, fresh: true }] });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(200);
  assert.deepEqual(r.order, ["snapshot", `write:${"[레폰스:예약] 어제 PR을 본다"}`, "write:\r"]);
  r.scheduler.stop();
});

test("a run abandoned while the files are being listed types nothing", async () => {
  const r = rig({ snapshotMs: 80 });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(30);
  r.lastInputAt.set(key, r.now());
  await sleep(150);
  assert.ok(!r.writes.some((each) => each.includes("어제 PR을 본다")));
  assert.equal(r.store.runs("b1").at(-1)?.reason, "busy");
  r.scheduler.stop();
});

test("opening happens on one tick and the send on a later one", async () => {
  const r = rig({ ready: false });
  await r.scheduler.runNow("b1");
  await sleep(20);
  assert.deepEqual(r.opened, ["b1"]);
  assert.equal(r.writes.length, 0);
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(100);
  assert.ok(r.writes.some((each) => each.includes("어제 PR을 본다")));
  r.scheduler.stop();
});

test("working and then idle ends the run as done and tells the phone", async () => {
  const r = rig();
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(100);
  assert.equal(r.store.runs("b1").at(-1)?.status, "sent");
  r.snap("working");
  r.snap("idle");
  const run = r.store.runs("b1").at(-1)!;
  assert.equal(run.status, "done");
  assert.ok(run.endedAt);
  assert.deepEqual(r.told, ["b1:done"]);
  r.scheduler.stop();
});

test("busy says a run waits for its session, then runs, then is over", async () => {
  const r = rig({ ready: false });
  assert.equal(r.scheduler.busy("b1"), undefined);
  await r.scheduler.runNow("b1");
  await sleep(20);
  assert.equal(r.scheduler.busy("b1"), "waiting");
  assert.equal(r.scheduler.runTypedAt("b1"), undefined, "not typed while it waits");
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(100);
  assert.equal(r.scheduler.busy("b1"), "running");
  assert.equal(r.scheduler.runTypedAt("b1"), r.now(), "when the run's text went in");
  r.snap("working");
  r.snap("idle");
  assert.equal(r.scheduler.busy("b1"), undefined);
  assert.equal(r.scheduler.runTypedAt("b1"), undefined);
  r.scheduler.stop();
});

test("a run that ends keeps the session's last answer with the run", async () => {
  const seen: unknown[] = [];
  const r = rig({ answer: async (each, before, startedAt) => { seen.push(before, startedAt); return `${each.name}의 답.`; } });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(100);
  r.snap("working");
  r.snap("idle");
  await sleep(20);
  assert.equal(r.store.runs("b1").at(-1)?.answer, "리뷰어의 답.");
  assert.deepEqual(seen[0], [{ id: "f", mark: "1" }], "the list taken before the text was typed");
  assert.equal(seen[1], Date.parse(r.store.runs("b1").at(-1)!.startedAt));
  r.scheduler.stop();
});

test("a second run now is refused while one is active", async () => {
  const r = rig();
  r.snap("working");
  await r.scheduler.runNow("b1");
  await assert.rejects(r.scheduler.runNow("b1"), /busy/);
  r.scheduler.stop();
});

test("an unknown session mood waits instead of typing", async () => {
  const r = rig();
  await r.scheduler.runNow("b1");
  await sleep(100);
  assert.equal(r.writes.length, 0);
  r.scheduler.stop();
});

test("a regenerated job id does not fire at once", async () => {
  const r = rig();
  r.snap("idle");
  const minute = new Date(r.now()).getMinutes();
  r.store.set({ ...bot, jobs: [{ ...job, id: "new-id", when: { minute } }] });
  await r.scheduler.tick();
  assert.equal(r.store.runs("b1").length, 0);
  assert.equal(r.writes.length, 0);
  r.scheduler.stop();
});

test("a job due while the bot is on a run is recorded as skipped for busy", async () => {
  const r = rig();
  r.snap("working");
  const minute = (new Date(r.now()).getMinutes() + 1) % 60;
  r.store.set({ ...bot, jobs: [{ ...job, when: { minute } }] });
  await r.scheduler.tick();
  await r.scheduler.runNow("b1");
  r.advance(60_000);
  await r.scheduler.tick();
  const last = r.store.runs("b1").at(-1)!;
  assert.equal(last.status, "skipped");
  assert.equal(last.reason, "busy");
  assert.ok(r.told.includes("b1:skipped"));
  r.scheduler.stop();
});

test("an open that throws ends that run as skipped and the other bots still tick", async () => {
  const other: Bot = { ...bot, id: "b2", name: "정리하는봇", slug: "정리하는봇", jobs: [{ ...job, id: "j2" }] };
  const r = rig({ bots: [bot, other], ready: false, openFails: ["b1"] });
  await r.scheduler.runNow("b1");
  await r.scheduler.runNow("b2");
  await sleep(50);
  assert.equal(r.store.runs("b1").at(-1)?.status, "skipped");
  assert.deepEqual([...r.opened].sort(), ["b1", "b2"]);
  r.scheduler.stop();
});

test("a run that waits 30 minutes for a free session is skipped as busy", async () => {
  const r = rig();
  r.snap("working");
  await r.scheduler.runNow("b1");
  r.advance(31 * MIN);
  await r.scheduler.tick();
  assert.equal(r.store.runs("b1").at(-1)?.reason, "busy");
  r.scheduler.stop();
});

test("a sent run whose end is never seen is closed as skipped for timeout", async () => {
  const r = rig();
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(100);
  r.advance(4 * 60 * MIN);
  await r.scheduler.tick();
  const last = r.store.runs("b1").at(-1)!;
  assert.equal(last.status, "skipped");
  assert.equal(last.reason, "timeout");
  r.scheduler.stop();
});

test("an AI that has quit is reopened fresh, and nothing is typed into the shell it left", async () => {
  const r = rig();
  r.agentGone.add(key);
  r.snap("done");
  await r.scheduler.runNow("b1");
  await sleep(50);
  assert.deepEqual(r.restarted, ["b1"]);
  assert.deepEqual(r.writes, []);
  // Gone again after the reopen: skipped, still nothing typed.
  await r.scheduler.tick();
  await sleep(50);
  assert.deepEqual(r.writes, []);
  assert.equal(r.store.runs("b1").at(-1)?.reason, "unreachable");
  r.scheduler.stop();
});

test("an AI that quits while a fresh bot's files are listed gets no text", async () => {
  const r = rig({ bots: [{ ...bot, fresh: true }], snapshotMs: 80 });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(5);
  r.agentGone.add(key);
  await sleep(150);
  assert.ok(!r.writes.some((each) => each.includes("어제 PR을 본다")));
  assert.equal(r.store.runs("b1").at(-1)?.reason, "unreachable");
  r.scheduler.stop();
});

test("a reopened AI is not typed at until a look has seen it up", async () => {
  const r = rig({ ready: false });
  r.agentUp.clear();
  await r.scheduler.runNow("b1");
  await sleep(20);
  assert.deepEqual(r.opened, ["b1"]);
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(50);
  assert.equal(r.writes.length, 0, "the grace window reads as not gone, which is not up");
  r.agentUp.add(key);
  await r.scheduler.tick();
  await sleep(100);
  assert.ok(r.writes.some((each) => each.includes("어제 PR을 본다")));
  r.scheduler.stop();
});

test("a bot whose folder was removed is skipped, never opened elsewhere", async () => {
  const r = rig({ ready: false, repos: [] });
  await r.scheduler.runNow("b1");
  await sleep(20);
  assert.deepEqual(r.opened, []);
  assert.deepEqual(r.restarted, []);
  assert.equal(r.store.runs("b1").at(-1)?.reason, "no_folder");
  r.scheduler.stop();
});

test("a bot on an SSH PC without tmux is skipped as unreachable, never opened", async () => {
  const r = rig({ ready: false, plainSsh: true });
  await r.scheduler.runNow("b1");
  await sleep(20);
  assert.deepEqual(r.opened, []);
  assert.equal(r.store.runs("b1").at(-1)?.reason, "unreachable");
  r.scheduler.stop();
});

test("pausing cancels a waiting run, without a push", async () => {
  const r = rig();
  r.snap("working");
  await r.scheduler.runNow("b1");
  r.store.set({ ...bot, paused: true });
  await r.scheduler.tick();
  const last = r.store.runs("b1").at(-1)!;
  assert.equal(last.status, "skipped");
  assert.equal(last.reason, "paused");
  assert.deepEqual(r.told, []);
  r.scheduler.stop();
});

test("pausing while a fresh bot's files are listed stops the text", async () => {
  const r = rig({ bots: [{ ...bot, fresh: true }], snapshotMs: 80 });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(5);
  r.store.set({ ...bot, fresh: true, paused: true });
  await sleep(150);
  assert.ok(!r.writes.some((each) => each.includes("어제 PR을 본다")));
  assert.equal(r.store.runs("b1").at(-1)?.reason, "paused");
  r.scheduler.stop();
});

test("after the AI was changed the next run reopens fresh, then types into the new one", async () => {
  const r = rig({ bots: [{ ...bot, executor: "codex", retired: "claude" }] });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(20);
  assert.deepEqual(r.restarted, ["b1"]);
  assert.equal(r.writes.length, 0);
  assert.equal(r.store.get("b1")?.retired, undefined, "done once");
  await r.scheduler.tick();
  await sleep(100);
  assert.ok(r.writes.some((each) => each.includes("어제 PR을 본다")));
  assert.deepEqual(r.restarted, ["b1"]);
  r.scheduler.stop();
});

test("a run left as sent when Lepons closed is ended as interrupted at start", () => {
  const r = rig({ before: (store) => store.addRun("b1", { jobId: "j1", startedAt: "t0", status: "sent" }) });
  const last = r.store.runs("b1").at(-1)!;
  assert.equal(last.status, "skipped");
  assert.equal(last.reason, "interrupted");
  assert.ok(last.endedAt);
  r.scheduler.stop();
});

test("a session gone while a fresh bot's files are listed ends the run as unreachable", async () => {
  const r = rig({ bots: [{ ...bot, fresh: true }], snapshotMs: 80 });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(5);
  (r.session as unknown as { state: SessionState }).state = { kind: "closed", reason: "dropped" } as unknown as SessionState;
  await sleep(150);
  assert.ok(!r.writes.some((each) => each.includes("어제 PR을 본다")));
  assert.equal(r.store.runs("b1").at(-1)?.reason, "unreachable");
  r.scheduler.stop();
});

test("an Enter that cannot be written ends the run as unreachable", async () => {
  const r = rig({ writeFails: (data) => data === "\r" });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(150);
  const last = r.store.runs("b1").at(-1)!;
  assert.equal(last.status, "skipped");
  assert.equal(last.reason, "unreachable");
  r.scheduler.stop();
});

// --- missed runs: a due time that passed while Lepons was off or the PC asleep ---

const at = (day: number, hour: number, minute = 0, second = 0) => new Date(2026, 10, day, hour, minute, second).getTime();

test("a 09:00 passed between an 08:50 heartbeat and a 10:00 start is one missed run at 09:00", () => {
  assert.deepEqual(missedRunOf(bot, at(24, 8, 50), at(24, 10)), { jobId: "j1", at: at(24, 9) });
});

test("three missed mornings are one, the latest", () => {
  assert.deepEqual(missedRunOf(bot, at(21, 8, 50), at(24, 10)), { jobId: "j1", at: at(24, 9) });
});

test("a paused bot, or a heartbeat after the due minute, has missed nothing", () => {
  assert.equal(missedRunOf({ ...bot, paused: true }, at(24, 8, 50), at(24, 10)), undefined);
  assert.equal(missedRunOf(bot, at(24, 9, 0, 30), at(24, 10)), undefined);
  assert.equal(missedRunOf(bot, at(24, 8, 50), at(24, 9, 0, 40)), undefined, "the current minute belongs to the tick");
});

test("a start after a day off records one missed run, tells the phone once, runs nothing, and settling clears it", async () => {
  const r = rig({ at: at(24, 12), bots: [bot, { ...bot, id: "b2", name: "쉬는봇", slug: "쉬는봇", paused: true }], before: (store) => store.beat(at(23, 11)) });
  const missed = r.store.runs("b1");
  assert.equal(missed.length, 1);
  assert.equal(missed[0]!.status, "missed");
  assert.equal(missed[0]!.startedAt, new Date(at(24, 9)).toISOString());
  assert.deepEqual(r.told, ["b1:missed"]);
  assert.deepEqual(r.notified, [{ jobId: "j1", at: new Date(at(24, 9)).toISOString() }]);
  assert.equal(r.store.runs("b2").length, 0);
  assert.equal(r.writes.length, 0);
  assert.equal(r.store.heartbeat(), r.now(), "the heartbeat moves on at start");
  await r.scheduler.settleMissed("b1", false);
  assert.equal(r.store.runs("b1")[0]!.handled, true);
  // Settled already (a second click): nothing runs, so a run can still be queued.
  await r.scheduler.settleMissed("b1", true);
  await r.scheduler.runNow("b1");
  r.scheduler.stop();
});

test("a job due within 30 s of a start, or in that very minute, runs, and one the last Lepons fired this minute does not run again", async () => {
  const r = rig({ at: at(24, 8, 59, 45), before: (store) => store.beat(at(24, 8, 59, 30)) });
  r.advance(30_000);
  await r.scheduler.tick();
  await assert.rejects(r.scheduler.runNow("b1"), /busy/, "the 09:00 job was taken up");
  assert.equal(r.store.runs("b1").length, 0, "and not counted as missed");
  r.scheduler.stop();

  // Started within the due minute itself: it runs at once.
  const late = rig({ at: at(24, 9, 0, 20), before: (store) => store.beat(at(24, 8, 59, 30)) });
  await assert.rejects(late.scheduler.runNow("b1"), /busy/);
  late.scheduler.stop();

  const again = rig({ at: at(24, 9, 0, 40), before: (store) => store.beat(at(24, 9, 0, 10)) });
  await again.scheduler.runNow("b1");
  again.scheduler.stop();
});

test("a tick long after the last one (asleep, or a late timer) records one missed run, then nothing more", async () => {
  const r = rig({ at: at(24, 12) });
  r.advance(22 * 60 * MIN);
  await r.scheduler.tick();
  assert.equal(r.store.runs("b1").length, 1);
  assert.equal(r.store.runs("b1")[0]!.startedAt, new Date(at(25, 9)).toISOString());
  r.advance(30_000);
  await r.scheduler.tick();
  assert.equal(r.store.runs("b1").length, 1);
  assert.deepEqual(r.told, ["b1:missed"]);
  r.scheduler.stop();
});

test("a store that cannot be written neither stops the start nor makes a tick reject, and the heartbeat is tried again", async () => {
  const held = () => { throw Object.assign(new Error("held"), { code: "EPERM" }); };
  let beats = 0;
  const r = rig({
    before: (store) => {
      store.addRun("b1", { jobId: "j1", startedAt: "t0", status: "sent" });
      store.updateRun = held;
      store.beat = () => { beats++; held(); };
    },
  });
  assert.equal(beats, 1, "the start's tick tried");
  r.advance(1000);
  await r.scheduler.tick();
  assert.equal(beats, 2, "and the next tick tries again, not a minute later");
  r.scheduler.stop();
});

test("jobs due in the same minute run one after another, in the bot's list order", async () => {
  const r = rig();
  r.snap("idle");
  const minute = (new Date(r.now()).getMinutes() + 1) % 60;
  // Listed second-made first: the list order is the priority, not the ids.
  r.store.set({ ...bot, jobs: [{ ...job, id: "j2", when: { minute }, instructions: "먼저 할 일" }, { ...job, id: "j1", when: { minute }, instructions: "다음 할 일" }] });
  await r.scheduler.tick();
  r.advance(60_000);
  await r.scheduler.tick();
  await sleep(100);
  const typed = () => r.writes.join("");
  assert.ok(typed().includes("먼저 할 일") && !typed().includes("다음 할 일"), "only the first runs at first");
  r.snap("working");
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(100);
  assert.ok(typed().indexOf("다음 할 일") > typed().indexOf("먼저 할 일"), "the second runs once the first has ended");
  assert.deepEqual(r.store.runs("b1").map((run) => run.jobId), ["j2", "j1"]);
  assert.ok(!r.store.runs("b1").some((run) => run.status === "skipped"));
  r.scheduler.stop();
});

test("an edit that keeps the jobs keeps the queue; a queued job taken out is recorded as skipped for edited", async () => {
  const r = rig();
  r.snap("idle");
  const minute = (new Date(r.now()).getMinutes() + 1) % 60;
  const three = [
    { ...job, id: "j1", when: { minute }, instructions: "첫째" },
    { ...job, id: "j2", when: { minute }, instructions: "둘째" },
    { ...job, id: "j3", when: { minute }, instructions: "셋째" },
  ];
  r.store.set({ ...bot, jobs: three });
  await r.scheduler.tick();
  r.advance(60_000);
  await r.scheduler.tick();
  await sleep(100);
  assert.deepEqual(r.store.queue(), { b1: ["j2", "j3"] }, "what waits is on disk");
  // The role changes and j3 is taken out while j1 runs.
  r.store.set({ ...bot, role: "새 역할", jobs: three.slice(0, 2) });
  r.snap("working");
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(100);
  assert.ok(r.writes.join("").includes("둘째"), "j2 still ran after the edit");
  r.snap("working");
  r.snap("idle");
  await r.scheduler.tick();
  const runs = r.store.runs("b1").map((run) => [run.jobId, run.status, run.reason]);
  assert.deepEqual(runs, [["j1", "done", undefined], ["j2", "done", undefined], ["j3", "skipped", "edited"]]);
  assert.deepEqual(r.store.queue(), {});
  r.scheduler.stop();
});

test("jobs that were queued when Lepons closed are recorded as interrupted at start, and the queue is cleared", () => {
  const r = rig({ before: (store) => store.setQueue("b1", ["j1", "j9"]) });
  const runs = r.store.runs("b1").map((run) => [run.jobId, run.status, run.reason]);
  assert.deepEqual(runs, [["j1", "skipped", "interrupted"], ["j9", "skipped", "interrupted"]]);
  assert.deepEqual(r.store.queue(), {});
  r.scheduler.stop();
});

test("a queued job runs as the bot has it when its turn comes: an edit to its text is what is typed", async () => {
  const r = rig();
  r.snap("idle");
  const minute = (new Date(r.now()).getMinutes() + 1) % 60;
  const two = [{ ...job, id: "j1", when: { minute }, instructions: "첫째" }, { ...job, id: "j2", when: { minute }, instructions: "옛 둘째" }];
  r.store.set({ ...bot, jobs: two });
  await r.scheduler.tick();
  r.advance(60_000);
  await r.scheduler.tick();
  await sleep(100);
  r.store.set({ ...bot, jobs: [two[0]!, { ...two[1]!, instructions: "새 둘째" }] });
  r.snap("working");
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(100);
  assert.ok(r.writes.join("").includes("새 둘째"));
  assert.ok(!r.writes.join("").includes("옛 둘째"));
  r.scheduler.stop();
});

test("a queue that cannot be written leaves the run under way as it was", async () => {
  const r = rig();
  r.snap("idle");
  const minute = (new Date(r.now()).getMinutes() + 1) % 60;
  r.store.set({ ...bot, jobs: [{ ...job, id: "j1", when: { minute }, instructions: "첫째" }, { ...job, id: "j2", when: { minute }, instructions: "둘째" }] });
  r.store.setQueue = () => { throw new Error("disk full"); };
  await r.scheduler.tick();
  r.advance(60_000);
  await r.scheduler.tick();
  await sleep(100);
  const runs = r.store.runs("b1");
  assert.deepEqual(runs.map((run) => [run.jobId, run.status]), [["j1", "sent"]]);
  assert.ok(!runs.some((run) => run.reason === "error"));
  r.scheduler.stop();
});

// --- messages: plan 2's chat delivers through the same path, one queue per bot ---

test("send queues a message behind a running job, types it when free, and reports typed then done with the answer", async () => {
  const r = rig({ answer: async () => "답이에요" });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(100);
  assert.equal(r.scheduler.busy("b1"), "running");
  r.scheduler.send("b1", { id: "m1", text: "[레폰스:@a 질문] hi" });
  await r.scheduler.tick();
  await sleep(50);
  assert.ok(!r.writes.includes("[레폰스:@a 질문] hi"), "nothing typed while the job runs");
  assert.deepEqual(r.turns, []);
  r.snap("working");
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(100);
  assert.deepEqual(r.writes.slice(-2), ["[레폰스:@a 질문] hi", "\r"], "typed once free; the session was open already, so no preamble");
  assert.deepEqual(r.turns, [{ botId: "b1", messageId: "m1", status: "typed" }]);
  assert.equal(r.scheduler.busy("b1"), "running", "a message on its way is busy");
  assert.equal(r.scheduler.runTypedAt("b1"), undefined, "a message's turn is no scheduled run: nothing is allowed by itself");
  r.snap("working");
  r.snap("idle");
  await sleep(20);
  assert.deepEqual(r.turns.at(-1), { botId: "b1", messageId: "m1", status: "done", answer: "답이에요" });
  assert.equal(r.scheduler.busy("b1"), undefined);
  assert.deepEqual(r.store.runs("b1").map((run) => run.jobId), ["j1"], "a message adds no run");
  assert.deepEqual(r.told, ["b1:done"], "and tells the phone nothing");
  // A removed bot's messages, the one on its way and the one queued behind it, fail as removed.
  r.snap("working");
  r.scheduler.send("b1", { id: "m2", text: "둘째" });
  r.scheduler.send("b1", { id: "m3", text: "셋째" });
  await r.scheduler.tick();
  assert.equal(r.scheduler.busy("b1"), "waiting");
  r.store.remove("b1");
  await r.scheduler.tick();
  assert.deepEqual(r.turns.slice(-2), [
    { botId: "b1", messageId: "m2", status: "failed", reason: "removed" },
    { botId: "b1", messageId: "m3", status: "failed", reason: "removed" },
  ]);
  assert.equal(r.scheduler.busy("b1"), undefined);
  r.scheduler.stop();
});

test("a message is never skipped as busy, gets the preamble when it opened the session, and a job due behind it waits its turn", async () => {
  const r = rig({ ready: false });
  r.scheduler.send("b1", { id: "m1", text: "안녕" });
  await sleep(20);
  assert.deepEqual(r.opened, ["b1"]);
  r.snap("working");
  r.advance(31 * MIN);
  await r.scheduler.tick();
  assert.equal(r.scheduler.busy("b1"), "waiting", "still waiting after half an hour");
  assert.deepEqual(r.turns, []);
  const minute = (new Date(r.now()).getMinutes() + 1) % 60;
  r.store.set({ ...bot, jobs: [{ ...job, when: { minute } }] });
  await r.scheduler.tick();
  r.advance(60_000);
  await r.scheduler.tick();
  assert.deepEqual(r.store.runs("b1"), [], "the job came due behind a message: queued, not skipped");
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(100);
  assert.deepEqual(r.writes, [`안녕 ${botPreamble(bot)}`, "\r"]);
  r.snap("working");
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(100);
  assert.deepEqual(r.writes.slice(-2), ["[레폰스:예약] 어제 PR을 본다", "\r"], "the job after it; the session it opened is not opened again");
  r.scheduler.stop();
});

test("a paused job is not due and not next, but runs when asked", async () => {
  const paused = { ...bot, jobs: [{ ...job, paused: true }] };
  assert.equal(nextRunOf(paused, new Date(now)), undefined);
  assert.equal(missedRunOf(paused, now - 2 * 24 * 60 * MIN, now), undefined);
  const r = rig({ bots: [paused] });
  r.snap("working");
  await r.scheduler.runNow("b1", "j1");
  assert.equal(r.scheduler.busy("b1"), "waiting");
  r.scheduler.stop();
});

test("a Codex bot's run that stops at an approval prompt waits and tells the person once; a Claude bot's does not tell", async () => {
  const r = rig({ bots: [{ ...bot, executor: "codex", permit: { chat: "ask", scheduled: "ask" } }] });
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(100);
  const startedAt = r.store.runs("b1").at(-1)!.startedAt;
  r.snap("working");
  r.snap("waiting", "approve");
  r.snap("waiting", "approve");
  assert.equal(r.store.runs("b1").at(-1)?.status, "sent", "the run waits for the answer, it is not over");
  assert.equal(r.scheduler.busy("b1"), "running");
  assert.deepEqual(r.told, ["b1:needs_approval"]);
  assert.deepEqual(r.notified, [{ jobId: "j1", at: startedAt }]);
  r.snap("working");
  r.snap("idle");
  assert.equal(r.store.runs("b1").at(-1)?.status, "done");
  r.scheduler.stop();

  const claude = rig();
  claude.snap("idle");
  await claude.scheduler.runNow("b1");
  await sleep(100);
  claude.snap("working");
  claude.snap("waiting", "approve");
  assert.ok(!claude.told.includes("b1:needs_approval"));
  claude.scheduler.stop();
});

test("a job that comes due again while it still waits behind a message is skipped as busy, not queued twice", async () => {
  const r = rig();
  r.snap("working");
  r.scheduler.send("b1", { id: "m1", text: "안녕" });
  const minute = (new Date(r.now()).getMinutes() + 1) % 60;
  r.store.set({ ...bot, jobs: [{ ...job, when: { minute } }] });
  await r.scheduler.tick();
  r.advance(60_000);
  await r.scheduler.tick();
  assert.deepEqual(r.store.queue(), { b1: ["j1"] });
  r.advance(60 * MIN);
  await r.scheduler.tick();
  assert.deepEqual(r.store.queue(), { b1: ["j1"] }, "still once");
  assert.deepEqual(r.store.runs("b1").map((run) => [run.jobId, run.status, run.reason]), [["j1", "skipped", "busy"]]);
  r.scheduler.stop();
});

test("a message that waited past half an hour and then opens the session gets the open's own half hour", async () => {
  const r = rig({ openHangs: true });
  r.snap("working");
  r.scheduler.send("b1", { id: "m1", text: "안녕" });
  r.advance(31 * MIN);
  await r.scheduler.tick();
  r.sessions.delete(key);
  await r.scheduler.tick();
  assert.deepEqual(r.opened, ["b1"]);
  r.advance(MIN);
  await r.scheduler.tick();
  assert.deepEqual(r.turns, [], "not failed as unreachable at once");
  assert.equal(r.scheduler.busy("b1"), "waiting");
  r.advance(30 * MIN);
  await r.scheduler.tick();
  assert.deepEqual(r.turns, [{ botId: "b1", messageId: "m1", status: "failed", reason: "unreachable" }]);
  r.scheduler.stop();
});

test("a session a run opened but never typed into gets the preamble with the next delivery", async () => {
  const r = rig({ ready: false });
  await r.scheduler.runNow("b1");
  await sleep(20);
  assert.deepEqual(r.opened, ["b1"]);
  r.store.set({ ...bot, paused: true });
  await r.scheduler.tick();
  assert.equal(r.store.runs("b1").at(-1)?.reason, "paused");
  r.store.set(bot);
  r.snap("idle");
  r.scheduler.send("b1", { id: "m1", text: "안녕" });
  await sleep(100);
  assert.deepEqual(r.writes, [`안녕 ${botPreamble(bot)}`, "\r"]);
  // Once it has gone in, not again.
  r.snap("working");
  r.snap("idle");
  r.scheduler.send("b1", { id: "m2", text: "또" });
  await sleep(100);
  assert.deepEqual(r.writes.slice(-2), ["또", "\r"]);
  r.scheduler.stop();
});

test("a queued job paused before its turn is dropped as paused, without a push", async () => {
  const r = rig();
  r.snap("idle");
  const minute = (new Date(r.now()).getMinutes() + 1) % 60;
  const two = [{ ...job, id: "j1", when: { minute }, instructions: "첫째" }, { ...job, id: "j2", when: { minute }, instructions: "둘째" }];
  r.store.set({ ...bot, jobs: two });
  await r.scheduler.tick();
  r.advance(60_000);
  await r.scheduler.tick();
  await sleep(100);
  r.store.set({ ...bot, jobs: [two[0]!, { ...two[1]!, paused: true }] });
  r.snap("working");
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(100);
  assert.ok(!r.writes.join("").includes("둘째"));
  assert.deepEqual(r.store.runs("b1").map((run) => [run.jobId, run.status, run.reason]), [["j1", "done", undefined], ["j2", "skipped", "paused"]]);
  assert.deepEqual(r.told, ["b1:done"]);
  r.scheduler.stop();
});

test("an llmId bot with no subscription login is skipped as no_login; unknown or another bot proceeds", async () => {
  const llm = { ...bot, executor: "opencode", llmId: "l1" } as Bot;
  const r = rig({ ready: false, bots: [llm], loginOk: () => false });
  await r.scheduler.runNow("b1");
  await sleep(20);
  assert.deepEqual(r.opened, []);
  assert.equal(r.store.runs("b1").at(-1)?.reason, "no_login");
  r.scheduler.stop();
  const plain = rig({ ready: false, loginOk: () => false });
  await plain.scheduler.runNow("b1");
  await sleep(20);
  assert.ok(plain.opened.length > 0, "a bot without llmId is not asked");
  plain.scheduler.stop();
  const unknown = rig({ ready: false, bots: [llm], loginOk: () => undefined });
  await unknown.scheduler.runNow("b1");
  await sleep(20);
  assert.ok(unknown.opened.length > 0);
  unknown.scheduler.stop();
});

/** A whole line and its Enter from the chat composer or the phone, `ago` ms back: no draft is left on the prompt line. */
const lineSent = (r: ReturnType<typeof rig>, ago: number) => {
  r.lastInputAt.set(key, r.now() - ago);
  r.lineSentAt.set(key, r.now() - ago);
};

test("a message to an idle session the person sent a line into a minute ago is typed at once; within 15 s it waits; a job still waits 10 minutes", async () => {
  const r = rig();
  r.snap("idle");
  lineSent(r, MIN);
  r.scheduler.send("b1", { id: "m1", text: "[레폰스:답] A" });
  await sleep(100);
  assert.deepEqual(r.writes, ["[레폰스:답] A", "\r"]);
  r.snap("working");
  r.snap("idle");
  lineSent(r, 5_000);
  r.scheduler.send("b1", { id: "m2", text: "둘째" });
  await sleep(100);
  assert.equal(r.writes.length, 2, "the person typed 5 s ago");
  r.advance(15_000);
  await r.scheduler.tick();
  await sleep(100);
  assert.deepEqual(r.writes.slice(-2), ["둘째", "\r"]);
  r.snap("working");
  r.snap("idle");
  lineSent(r, MIN);
  await r.scheduler.runNow("b1");
  await sleep(100);
  assert.equal(r.writes.length, 4, "a run waits for 10 quiet minutes");
  r.scheduler.stop();
});

test("a message a minute after a composer send is typed at once; a minute after a terminal keystroke it waits out 10 minutes, or it lands on their draft", async () => {
  const r = rig();
  r.snap("idle");
  lineSent(r, MIN);
  r.scheduler.send("b1", { id: "m1", text: "A" });
  await sleep(100);
  assert.deepEqual(r.writes, ["A", "\r"]);
  r.snap("working");
  r.snap("idle");
  // A key typed into the terminal after that line: half a prompt may sit there.
  r.lastInputAt.set(key, r.now());
  r.advance(MIN);
  r.scheduler.send("b1", { id: "m2", text: "B" });
  await sleep(100);
  assert.equal(r.writes.length, 2, "a keystroke a minute ago holds the message");
  r.advance(8 * MIN);
  await r.scheduler.tick();
  await sleep(100);
  assert.equal(r.writes.length, 2, "still within 10 minutes of the keystroke");
  r.advance(MIN);
  await r.scheduler.tick();
  await sleep(100);
  assert.deepEqual(r.writes.slice(-2), ["B", "\r"]);
  r.scheduler.stop();
});

/** A lone Enter typed into the terminal: the line is submitted, nothing is left on the prompt. */
const enter = (r: ReturnType<typeof rig>) => {
  r.lastInputAt.set(key, r.now());
  r.lastEnterAt.set(key, r.now());
};

/** Sends "A" and expects it to be held until 10 minutes after `typedAt`, then typed. */
const holdsTenMinutes = async (r: ReturnType<typeof rig>, typedAt: number) => {
  r.scheduler.send("b1", { id: "m1", text: "A" });
  await sleep(100);
  assert.equal(r.writes.length, 0, "held past the 15 s rule");
  r.advance(typedAt + 9 * MIN - r.now());
  await r.scheduler.tick();
  await sleep(100);
  assert.equal(r.writes.length, 0, "held within 10 minutes");
  r.advance(MIN + 1_000);
  await r.scheduler.tick();
  await sleep(100);
  assert.deepEqual(r.writes, ["A", "\r"]);
  r.scheduler.stop();
};

test("a message to an idle bot whose turn began after the person's last Enter goes in at once, not after 10 minutes", async () => {
  const r = rig();
  r.snap("idle");
  enter(r);
  r.advance(1_000);
  r.snap("working");
  r.advance(6_000);
  r.snap("idle");
  r.advance(15_000);
  r.scheduler.send("b1", { id: "m1", text: "A" });
  await sleep(100);
  assert.deepEqual(r.writes, ["A", "\r"]);
  r.scheduler.stop();
});

test("typing a draft reads as working for a few seconds, but with no Enter it still holds a message 10 minutes", async () => {
  const r = rig();
  r.snap("idle");
  r.lastInputAt.set(key, r.now());
  const typedAt = r.now();
  r.advance(400);
  r.snap("working");
  r.advance(3_500);
  r.snap("idle");
  r.advance(15_000);
  await holdsTenMinutes(r, typedAt);
});

test("an Enter followed by working under 4 s (an echo, not a turn) still holds a message 10 minutes", async () => {
  const r = rig();
  r.snap("idle");
  enter(r);
  const typedAt = r.now();
  r.advance(1_000);
  r.snap("working");
  r.advance(3_000);
  r.snap("idle");
  r.advance(15_000);
  await holdsTenMinutes(r, typedAt);
});

test("a keystroke typed while the bot was working still holds a message 10 minutes", async () => {
  const r = rig();
  r.snap("idle");
  enter(r);
  r.advance(1_000);
  r.snap("working");
  r.advance(1_000);
  r.lastInputAt.set(key, r.now());
  const typedAt = r.now();
  r.advance(5_000);
  r.snap("idle");
  r.advance(15_000);
  await holdsTenMinutes(r, typedAt);
});

test("a session first seen working does not count as a turn after the Enter", async () => {
  const r = rig();
  enter(r);
  const typedAt = r.now();
  r.advance(3_000);
  r.snap("working");
  r.advance(5_000);
  r.snap("idle");
  r.advance(15_000);
  await holdsTenMinutes(r, typedAt);
});

test("a reconnect (working while the AI is not up) is not a turn, so a draft still holds a message 10 minutes", async () => {
  const r = rig();
  r.snap("idle");
  enter(r);
  const typedAt = r.now();
  r.advance(1_000);
  r.agentUp.delete(key);
  r.snap("working");
  r.advance(6_000);
  r.agentUp.add(key);
  r.snap("idle");
  r.advance(15_000);
  await holdsTenMinutes(r, typedAt);
});

test("working that starts right after a snapshot of a session whose AI was not up is not a turn", async () => {
  const r = rig();
  r.agentUp.delete(key);
  r.snap("idle");
  r.agentUp.add(key);
  enter(r);
  const typedAt = r.now();
  r.advance(1_000);
  r.snap("working");
  r.advance(6_000);
  r.snap("idle");
  r.advance(15_000);
  await holdsTenMinutes(r, typedAt);
});

test("a draft left unsent, then 6 s of working with no Enter, still holds a message 10 minutes", async () => {
  const r = rig();
  r.snap("idle");
  r.lastInputAt.set(key, r.now());
  const typedAt = r.now();
  r.advance(30_000);
  r.snap("working");
  r.advance(6_000);
  r.snap("idle");
  r.advance(15_000);
  await holdsTenMinutes(r, typedAt);
});

test("an Enter that answers a menu is not the line being taken: a draft left before it still holds a message 10 minutes", async () => {
  const r = rig();
  r.snap("idle");
  r.snap("working");
  r.lastInputAt.set(key, r.now());
  r.advance(2_000);
  r.snap("idle", "approve");
  r.advance(2_000);
  enter(r);
  const typedAt = r.now();
  r.advance(500);
  r.snap("working");
  r.advance(6_000);
  r.snap("idle");
  r.advance(15_000);
  await holdsTenMinutes(r, typedAt);
});

test("a queued message goes in as soon as the turn before it ends, not at the next 30 s tick", async () => {
  const r = rig();
  r.snap("idle");
  lineSent(r, MIN);
  r.scheduler.send("b1", { id: "m1", text: "A" });
  r.scheduler.send("b1", { id: "m2", text: "B" });
  await sleep(100);
  assert.deepEqual(r.writes, ["A", "\r"]);
  r.snap("working");
  r.snap("idle");
  await sleep(150);
  assert.deepEqual(r.writes.slice(2), ["B", "\r"]);
  r.scheduler.stop();
});

test("a Claude bot over 60% gets /compact before the message queued behind the turn that just ended", async () => {
  const r = rig({ contextUsed: async () => 70 });
  r.snap("idle");
  lineSent(r, 11 * MIN);
  r.scheduler.send("b1", { id: "m1", text: "A" });
  r.scheduler.send("b1", { id: "m2", text: "B" });
  await sleep(100);
  assert.deepEqual(r.writes, ["A", "\r"]);
  r.snap("working");
  r.snap("idle");
  await sleep(200);
  assert.deepEqual(r.writes.slice(2, 4), [compactLine(bot), "\r"], "compaction first");
  r.scheduler.stop();
});

test("a paused bot gets only answers: any other message for it fails as paused", async () => {
  const r = rig({ bots: [{ ...bot, paused: true }] });
  r.snap("idle");
  r.scheduler.send("b1", { id: "m1", text: "넘겨받기" });
  r.scheduler.send("b1", { id: "m2", text: "답", answer: true });
  await sleep(100);
  assert.deepEqual(r.turns, [{ botId: "b1", messageId: "m1", status: "failed", reason: "paused" }, { botId: "b1", messageId: "m2", status: "typed" }]);
  assert.deepEqual(r.writes, ["답", "\r"]);
  assert.deepEqual(r.told, [], "nothing told");
  r.scheduler.stop();
});

test("run now on a paused bot is refused as paused", async () => {
  const r = rig({ bots: [{ ...bot, paused: true }] });
  await assert.rejects(r.scheduler.runNow("b1"), /^Error: paused/);
  assert.equal(r.scheduler.busy("b1"), undefined);
  r.scheduler.stop();
});

test("a turn whose answer read never settles still ends, without an answer", async () => {
  const r = rig({ answer: () => new Promise(() => {}), answerMs: 30 });
  r.snap("idle");
  r.scheduler.send("b1", { id: "m1", text: "안녕" });
  await sleep(50);
  r.snap("working");
  r.snap("idle");
  await sleep(100);
  assert.deepEqual(r.turns.at(-1), { botId: "b1", messageId: "m1", status: "done" });
  r.scheduler.stop();
});

test("a message typed into a session the window then started again fails, so the queue goes on", async () => {
  const r = rig();
  r.snap("idle");
  r.scheduler.send("b1", { id: "m1", text: "안녕" });
  await sleep(50);
  r.scheduler.sessionRestarted("b1");
  assert.equal(r.scheduler.busy("b1"), "running", "the same session: nothing to do");
  r.sessions.set(key, { ...r.session } as Session);
  r.scheduler.sessionRestarted("b1");
  assert.deepEqual(r.turns.at(-1), { botId: "b1", messageId: "m1", status: "failed", reason: "unreachable" });
  assert.equal(r.scheduler.busy("b1"), undefined);
  r.scheduler.stop();
});

test("a queued room message is not typed while the screen shows a start question, and is typed once it no longer does", async () => {
  // Claude's trust screen: no prompt footer under it.
  let screen = "\x1b[1mDo you trust the files in this folder?\x1b[0m\r\n\x1b[36m❯ 1. Yes, proceed\x1b[0m\r\n  2. No, exit";
  const r = rig({ ready: false, screen: (each) => (each === key ? screen : undefined) });
  r.scheduler.send("b1", { id: "m1", text: "[레폰스:지휘실] 안녕" });
  await sleep(20);
  assert.deepEqual(r.opened, ["b1"], "the message opened the session");
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(100);
  assert.deepEqual(r.writes, [], "nothing typed into the question");
  assert.equal(r.scheduler.busy("b1"), "waiting", "still queued");
  await r.scheduler.tick();
  await sleep(50);
  assert.deepEqual(r.writes, []);
  // Answered: Claude's prompt and its footer drawn below the question.
  screen += "\r\n\x1b[2J> \r\n  ? for shortcuts";
  await r.scheduler.tick();
  await sleep(100);
  assert.deepEqual(r.writes, [`[레폰스:지휘실] 안녕 ${botPreamble(bot)}`, "\r"]);
  r.scheduler.stop();
});

test("a bot already typed at gets its next message though its last answer, with no readyMark, asks \"Do you want me to\"", async () => {
  const opencode = { ...bot, executor: "opencode" as const };
  const r = rig({ bots: [opencode], screen: () => "Done. Do you want me to open a PR as well? Should I trust the CI result?" });
  r.snap("idle");
  r.scheduler.send("b1", { id: "m1", text: "다음 일" });
  await r.scheduler.tick();
  await sleep(100);
  assert.deepEqual(r.writes, ["다음 일", "\r"]);
  r.scheduler.stop();
});

// --- compaction when a bot's turn ends (step 2; step 1 is the launch's own setting) ---

/** Runs the bot's job and ends its turn, the last snapshot `asks` if given. */
async function runAndEnd(r: ReturnType<typeof rig>, asks?: string): Promise<void> {
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(60);
  r.snap("working");
  r.snap("idle", asks);
  await sleep(30);
}

test("a Claude bot over 60% when its turn ends gets /compact once it is quiet, and once per crossing", async () => {
  let used: number | undefined = 70;
  const r = rig({ contextUsed: async () => used });
  const compacts = () => r.writes.filter((each) => each === compactLine(bot)).length;
  await runAndEnd(r, "ask");
  assert.equal(r.store.runs("b1").at(-1)?.status, "done");
  assert.equal(compacts(), 0, "never typed while a question waits");
  r.snap("idle", "approve");
  await r.scheduler.tick();
  await sleep(50);
  assert.equal(compacts(), 0, "nor while a permission card waits");
  r.snap("working");
  await r.scheduler.tick();
  await sleep(50);
  assert.equal(compacts(), 0, "nor while it works");
  r.snap("idle");
  await r.scheduler.tick();
  await sleep(60);
  assert.deepEqual(r.writes.slice(-2), [compactLine(bot), "\r"], "as it is: no preamble, no tag");
  assert.ok(compactLine(bot).startsWith("/compact ") && !compactLine(bot).includes("허락"));
  // Its own turn ends still over 60, and so does the next run: not asked again.
  r.snap("working");
  r.snap("idle");
  await sleep(30);
  await runAndEnd(r);
  await r.scheduler.tick();
  await sleep(60);
  assert.equal(compacts(), 1);
  // Under 60 once, then over: a new crossing.
  used = 30;
  await runAndEnd(r);
  used = 65;
  await runAndEnd(r);
  await r.scheduler.tick();
  await sleep(60);
  assert.equal(compacts(), 2);
  assert.deepEqual(r.store.runs("b1").map((run) => run.status), ["done", "done", "done", "done"], "a compaction adds no run");
  r.scheduler.stop();
});

test("no /compact for another AI, under 60, with no reading, or into a session gone since: never opened for it", async () => {
  for (const [each, used] of [[{ ...bot, executor: "codex" }, 90], [bot, 59], [bot, undefined]] as const) {
    let asked = 0;
    const r = rig({ bots: [each as Bot], contextUsed: async () => (asked++, used) });
    await runAndEnd(r);
    await r.scheduler.tick();
    await sleep(50);
    assert.ok(!r.writes.some((write) => write.startsWith("/compact")), `${each.executor} ${used}`);
    assert.equal(asked, each.executor === "claude" ? 1 : 0, "only Claude's status line is read");
    r.scheduler.stop();
  }
  let close = true;
  const r = rig({ contextUsed: async () => (close && r.sessions.delete(key), 80) });
  await runAndEnd(r);
  await r.scheduler.tick();
  await sleep(50);
  assert.deepEqual(r.opened, [], "a closed session is not opened to compact");
  assert.ok(!r.writes.some((write) => write.startsWith("/compact")));
  assert.equal(r.scheduler.busy("b1"), undefined);
  // It never went in, so the next turn end over 60 asks again.
  close = false;
  r.sessions.set(key, r.session);
  await runAndEnd(r);
  await r.scheduler.tick();
  await sleep(60);
  assert.deepEqual(r.writes.slice(-2), [compactLine(bot), "\r"]);
  r.scheduler.stop();
});

test("a /compact that fails at once lets the queue go after 10 minutes, waits 10 after a person typed, and is not asked again", async () => {
  const r = rig({ contextUsed: async () => 70 });
  const compacts = () => r.writes.filter((each) => each === compactLine(bot)).length;
  r.snap("idle");
  await r.scheduler.runNow("b1");
  await sleep(60);
  // Someone sent a line from the chat a minute ago: a message would go after 15 s, the compaction waits as a job would.
  r.lastInputAt.set(key, r.now() - MIN);
  r.lineSentAt.set(key, r.now() - MIN);
  r.snap("working");
  r.snap("idle");
  await sleep(30);
  await r.scheduler.tick();
  await sleep(50);
  assert.equal(compacts(), 0, "not a minute after a person typed");
  r.advance(10 * MIN);
  await r.scheduler.tick();
  await sleep(60);
  assert.equal(compacts(), 1);
  // It failed at once (a limit, an API error): never seen working. A message behind it goes after 10 minutes, not 3 hours.
  r.scheduler.send("b1", { id: "m1", text: "다음 일" });
  r.advance(11 * MIN);
  await r.scheduler.tick();
  assert.equal(r.scheduler.busy("b1"), undefined, "let go");
  await r.scheduler.tick();
  await sleep(60);
  assert.deepEqual(r.writes.slice(-2), ["다음 일", "\r"]);
  // Typed already, so the next turn end over 60 does not ask again: one that keeps failing must not keep blocking.
  r.snap("working");
  r.snap("idle");
  await sleep(30);
  await r.scheduler.tick();
  await sleep(60);
  assert.equal(compacts(), 1);
  r.scheduler.stop();
});
