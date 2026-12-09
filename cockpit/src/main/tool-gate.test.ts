import { test } from "node:test";
import assert from "node:assert/strict";

import { ALWAYS, ONCE, REFUSE } from "./delegate-approval.ts";
import { createToolGate, type TrustSet } from "./tool-gate.ts";

const memTrust = (): TrustSet => { const s = new Set<string>(); return { has: (i) => s.has(i), set: (i, p) => void (p ? s.add(i) : s.delete(i)) }; };
const trusts = () => ({ browser: memTrust(), desktop: memTrust() });
const tick = () => new Promise((r) => setImmediate(r));

test("first call asks; once holds for the session; always holds for the folder", async () => {
  let asked = 0; const gate = createToolGate({ trust: trusts(),
    ask: () => async () => { asked++; return ONCE; }, botAllows: () => undefined });
  assert.deepEqual(await gate.check("browser", "local::a"), { ok: true });
  assert.deepEqual(await gate.check("browser", "local::a"), { ok: true });
  assert.equal(asked, 1);
  assert.deepEqual(await gate.check("desktop", "local::a"), { ok: true });
  assert.equal(asked, 2, "desktop is asked apart from the browser");
  gate.endSession("local::a");
  await gate.check("browser", "local::a"); assert.equal(asked, 3);
});

test("always is per folder and per kind, and forget takes it back", async () => {
  let asked = 0; const gate = createToolGate({ trust: trusts(),
    ask: () => async () => { asked++; return ALWAYS; }, botAllows: () => undefined });
  assert.deepEqual(await gate.check("browser", "local::a"), { ok: true });
  assert.deepEqual(await gate.check("browser", "local::a::terminal"), { ok: true });
  assert.equal(asked, 1, "the folder's own terminal rides on its always");
  assert.equal(gate.always("browser", "local::a"), true);
  assert.equal(gate.always("desktop", "local::a"), false);
  gate.forget("browser", "local::a");
  assert.equal(gate.always("browser", "local::a"), false);
  await gate.check("browser", "local::a::terminal"); assert.equal(asked, 2);
});

test("calls together share one question", async () => {
  let asked = 0; let answer!: (n: number) => void;
  const gate = createToolGate({ trust: trusts(), botAllows: () => undefined,
    ask: () => () => { asked++; return new Promise((r) => { answer = r; }); } });
  const three = [gate.check("browser", "local::a"), gate.check("browser", "local::a"), gate.check("browser", "local::a")];
  await tick(); answer(ONCE);
  assert.deepEqual(await Promise.all(three), [{ ok: true }, { ok: true }, { ok: true }]); assert.equal(asked, 1);
});

test("refusal, silence and no window", async () => {
  let asked = 0;
  const refusing = createToolGate({ trust: trusts(), botAllows: () => undefined,
    ask: () => async () => { asked++; return REFUSE; } });
  assert.deepEqual(await refusing.check("browser", "local::a"),
    { ok: false, error: "refused: the user declined this browser request" });
  assert.deepEqual(await refusing.check("desktop", "local::a"),
    { ok: false, error: "refused: the user declined this desktop control request" });
  await refusing.check("browser", "local::a");
  assert.equal(asked, 3, "a refusal is not remembered: the next call asks again");

  let late!: (n: number) => void;
  const silent = createToolGate({ trust: trusts(), botAllows: () => undefined, waitMs: 20,
    ask: () => () => new Promise<number>((r) => { late = r; }) });
  assert.deepEqual(await silent.check("browser", "local::a"),
    { ok: false, error: "approval_needed: ask the user to answer the Lepons window" });
  late(ALWAYS); await tick();
  assert.equal(silent.always("browser", "local::a"), false, "an always after the wait is not kept");

  const throwing = createToolGate({ trust: trusts(), botAllows: () => undefined,
    ask: () => () => { throw new Error("no dialog"); } });
  assert.deepEqual(await throwing.check("desktop", "local::a"),
    { ok: false, error: "refused: the user declined this desktop control request" });

  const windowless = createToolGate({ trust: trusts(), botAllows: () => undefined, ask: () => undefined });
  assert.deepEqual(await windowless.check("browser", "local::a"), { ok: false, error: "no_window: open the Lepons window" });
});

test("stop: the next call is stopped_by_user, the one after asks again", async () => {
  let asked = 0; const gate = createToolGate({ trust: trusts(),
    ask: () => async () => { asked++; return ONCE; }, botAllows: () => undefined });
  await gate.check("browser", "local::a");
  gate.stop("browser", "local::a");
  assert.deepEqual(await gate.check("browser", "local::a"), { ok: false, error: "stopped_by_user" });
  assert.equal(asked, 1);
  assert.deepEqual(await gate.check("browser", "local::a"), { ok: true });
  assert.equal(asked, 2, "stop took the once-grant away");
  gate.stop("desktop", "local::a");
  assert.deepEqual(await gate.check("browser", "local::a"), { ok: true }, "stopping the desktop leaves the browser");
});

test("a stop a call in flight reports leaves no mark: the next call asks", async () => {
  let asked = 0; const gate = createToolGate({ trust: trusts(),
    ask: () => async () => { asked++; return ONCE; }, botAllows: () => undefined });
  await gate.check("browser", "local::a");
  gate.stop("browser", "local::a", false);
  assert.deepEqual(await gate.check("browser", "local::a"), { ok: true });
  assert.equal(asked, 2, "the once-grant is still gone");
});

test("stop while the question is open: that call is stopped, the next asks", async () => {
  let asked = 0; const answers: ((n: number) => void)[] = [];
  const gate = createToolGate({ trust: trusts(), botAllows: () => undefined,
    ask: () => () => { asked++; return new Promise((r) => { answers.push(r); }); } });
  const waiting = [gate.check("browser", "local::a"), gate.check("browser", "local::a"), gate.check("browser", "local::a")];
  await tick();
  gate.stop("browser", "local::a");
  answers[0]!(ONCE); await tick();
  const stopped = { ok: false, error: "stopped_by_user" };
  assert.deepEqual(await Promise.all(waiting), [stopped, stopped, stopped]);
  assert.equal(asked, 1, "three waiting calls, one question");
  const next = gate.check("browser", "local::a");
  await tick();
  assert.equal(asked, 2, "the answer given after stop grants nothing; the next call asks");
  answers[1]!(ONCE);
  assert.deepEqual(await next, { ok: true });
});

test("a session that ends while asked gets no grant from the late answer", async () => {
  let asked = 0; const answers: ((n: number) => void)[] = [];
  const gate = createToolGate({ trust: trusts(), botAllows: () => undefined,
    ask: () => () => { asked++; return new Promise((r) => { answers.push(r); }); } });
  const first = gate.check("browser", "local::a");
  await tick();
  gate.endSession("local::a");
  answers[0]!(ONCE); await tick();
  await first;
  const next = gate.check("browser", "local::a");
  await tick();
  assert.equal(asked, 2, "the reopened session is asked afresh");
  answers[1]!(REFUSE); await next;
});

test("bots: only their switch, never a question", async () => {
  let asked = 0; let allows: boolean | undefined = false;
  const trust = trusts(); trust.browser.set("local::a", true);
  const gate = createToolGate({ trust, botAllows: () => allows,
    ask: () => async () => { asked++; return ONCE; } });
  assert.deepEqual(await gate.check("browser", "local::a::bot:x"),
    { ok: false, error: "not_for_bots: this bot is not allowed to use the browser (bot settings)" });
  assert.deepEqual(await gate.check("desktop", "local::a::bot:x"),
    { ok: false, error: "not_for_bots: this bot is not allowed to control the desktop (bot settings)" });
  allows = true;
  assert.deepEqual(await gate.check("browser", "local::a::bot:x"), { ok: true });
  assert.equal(asked, 0);
  allows = undefined;
  assert.deepEqual(await gate.check("browser", "local::a::bot:gone"),
    { ok: false, error: "not_for_bots: this bot is not allowed to use the browser (bot settings)" }, "an unknown bot is off");
  allows = true;
  gate.stop("browser", "local::a::bot:x");
  assert.deepEqual(await gate.check("browser", "local::a::bot:x"), { ok: false, error: "stopped_by_user" }, "a bot's band has stop too");
  assert.deepEqual(await gate.check("browser", "local::a::bot:x"), { ok: true });
});

test("an always pressed after stop does not trust the folder", async () => {
  let answer!: (n: number) => void;
  const gate = createToolGate({ trust: trusts(), botAllows: () => undefined,
    ask: () => () => new Promise((r) => { answer = r; }) });
  const first = gate.check("browser", "local::a");
  await tick();
  gate.stop("browser", "local::a");
  answer(ALWAYS); await tick();
  assert.deepEqual(await first, { ok: false, error: "stopped_by_user" });
  assert.equal(gate.always("browser", "local::a"), false);
});

test("the question's signal aborts on stop, on session end and on silence, so its dialog closes", async () => {
  const signals: AbortSignal[] = [];
  const gate = createToolGate({ trust: trusts(), botAllows: () => undefined, waitMs: 20,
    ask: () => (signal) => { signals.push(signal); return new Promise<number>(() => undefined); } });
  const stopped = gate.check("browser", "local::a");
  await tick();
  gate.stop("browser", "local::a");
  await stopped;
  const ended = gate.check("browser", "local::b");
  await tick();
  gate.endSession("local::b");
  await ended;
  await gate.check("browser", "local::c");
  await tick();
  assert.deepEqual(signals.map((s) => s.aborted), [true, true, true]);
});

test("the question closes once every call waiting on it was aborted (the client went), and the next call asks again", async () => {
  let asked = 0; let dialog!: AbortSignal;
  const gate = createToolGate({ trust: trusts(), botAllows: () => undefined,
    // As the dialog does: an abort closes it, with no answer.
    ask: () => (signal) => { asked++; dialog = signal; return new Promise<number>((r) => signal.addEventListener("abort", () => r(REFUSE))); } });
  const one = new AbortController(), two = new AbortController();
  const calls = [gate.check("browser", "local::a", one.signal), gate.check("browser", "local::a", two.signal)];
  await tick();
  one.abort();
  await tick();
  assert.equal(dialog.aborted, false, "another call still waits on it");
  two.abort();
  await tick();
  assert.equal(dialog.aborted, true);
  assert.deepEqual(await Promise.all(calls), [{ ok: false, error: "stopped_by_user" }, { ok: false, error: "stopped_by_user" }]);
  const again = gate.check("browser", "local::a");
  await tick();
  assert.equal(asked, 2);
  gate.endSession("local::a");
  assert.deepEqual(await again, { ok: false, error: "stopped_by_user" });
});
