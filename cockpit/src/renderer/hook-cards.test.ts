import { test } from "node:test";
import assert from "node:assert/strict";

import { setLocale, t } from "../i18n/i18n.ts";
import { sameQuestion, type ChatCard } from "./chat-ask.ts";
import { GONE_MS, answeringHere, chatViewsNow, decisionAction, decisionChatCard, decisionFailure, hookAction, hookChatCard, newAsks, writeWaits, recheckIn, screenCardShown, terminalAnswered } from "./hook-cards.ts";

const perm = (id = "1", always?: string) => ({ id, session: "local::a", kind: "permission" as const, tool: "Bash", target: "rm -rf b", ...(always ? { always } : {}) });

test("permission card", () => {
  const card = hookChatCard(perm("1", "Bash(rm:*)"));
  assert.equal(card.kind, "hook");
  assert.equal(card.question, t("chat.perm.ask", { tool: "Bash" }));
  assert.deepEqual(card.lines, ["rm -rf b"]);
  assert.deepEqual(card.options, [
    { n: 1, label: t("chat.perm.allow") },
    { n: 2, label: t("chat.perm.always"), detail: "Bash(rm:*)" },
    { n: 3, label: t("chat.perm.deny") },
  ]);
  assert.equal(JSON.parse(card.id)[1], "1");
  assert.deepEqual(hookChatCard(perm()).options.map((o) => o.n), [1, 3]);
  assert.equal(sameQuestion(hookChatCard(perm("1")), hookChatCard(perm("2"))), false);
  assert.equal(sameQuestion(hookChatCard(perm("1")), hookChatCard(perm("1"))), true);
});

test("permission card shows the AI's reason only when given", () => {
  assert.equal(hookChatCard({ ...perm(), why: "May I run rm -rf b?" }).why, "May I run rm -rf b?");
  assert.equal("why" in hookChatCard(perm()), false);
});

test("permission presses", () => {
  const p = perm("1", "x");
  assert.deepEqual(hookAction(p, undefined, { do: "pick", n: 1 }), { answer: { do: "allow" } });
  assert.deepEqual(hookAction(p, undefined, { do: "pick", n: 2 }), { answer: { do: "always" } });
  assert.deepEqual(hookAction(p, undefined, { do: "pick", n: 3 }), { answer: { do: "deny" } });
  assert.equal(hookAction(p, undefined, { do: "pick", n: 4 }), undefined);
  assert.equal(hookAction(p, undefined, { do: "tab", to: 1 }), undefined);
});

test("terminal answered", () => {
  const track: { seen: boolean; goneAt?: number } = { seen: false };
  assert.equal(terminalAnswered(track, false, 0), false);
  assert.equal(terminalAnswered(track, true, 10), false);
  assert.equal(terminalAnswered(track, false, 100), false);
  assert.equal(terminalAnswered(track, false, 100 + GONE_MS), true);
  const flick: { seen: boolean; goneAt?: number } = { seen: false };
  terminalAnswered(flick, true, 0);
  terminalAnswered(flick, false, 10);
  assert.equal(terminalAnswered(flick, true, 10 + GONE_MS - 1), false);
  assert.equal(terminalAnswered(flick, false, 10 + GONE_MS), false);
});

test("recheck after the dialog is first gone", () => {
  const track: { seen: boolean; goneAt?: number } = { seen: false };
  terminalAnswered(track, false, 0);
  assert.equal(recheckIn(track, 0), undefined);
  terminalAnswered(track, true, 5);
  terminalAnswered(track, false, 10);
  assert.equal(recheckIn(track, 10), GONE_MS + 50);
  terminalAnswered(track, false, 20);
  assert.equal(recheckIn(track, 20), undefined);
});

const ask = (id = "9") => ({
  id, session: "local::a", kind: "ask" as const,
  questions: [
    { header: "H1", question: "Q1?", multiSelect: false, options: [{ label: "A", description: "the a" }, { label: "B" }] },
    { header: "H2", question: "Q2 \"x\"\n한글?", multiSelect: true, options: [{ label: "Red" }, { label: "Blue" }, { label: "Green" }] },
  ],
});

test("question card", () => {
  const c = hookChatCard(ask());
  assert.deepEqual(c.tabs, [{ label: "H1", done: false }, { label: "H2", done: false }]);
  assert.equal(c.tab, 0);
  assert.equal(c.question, "Q1?");
  assert.deepEqual(c.options, [
    { n: 1, label: "A", detail: "the a" }, { n: 2, label: "B" },
    { n: 3, label: t("chat.ask.other"), freeText: true },
    { n: 4, label: t("chat.ask.chat"), chat: true },
  ]);
  assert.equal(c.multi, undefined);
  const m = hookChatCard(ask(), { tab: 1, answers: {} });
  assert.deepEqual(m.multi, { submit: "tab" });
  assert.deepEqual(m.options.slice(0, 3).map((o) => o.checked), [false, false, false]);
  assert.equal(hookChatCard({ ...ask(), questions: [ask().questions[0]!] }).tabs, undefined);
});

test("picks walk the set", () => {
  const a = ask();
  const q2 = a.questions[1]!.question;
  assert.deepEqual(hookAction(a, undefined, { do: "pick", n: 1 }), { step: { tab: 1, answers: { "Q1?": "A" } } });
  const s = { tab: 1, answers: { "Q1?": "A" } };
  assert.deepEqual(hookAction(a, s, { do: "ticks", ticked: [1, 2] }), { answer: { do: "answers", answers: { "Q1?": "A", [q2]: "Red, Blue" } } });
  // Enter in a multi-select's field answers nothing: its words go with the ticks.
  assert.equal(hookAction(a, s, { do: "write", n: 4, text: "Purple, but darker" }), undefined);
  assert.deepEqual(hookAction(a, s, { do: "ticks", ticked: [3, 1], write: { n: 4, text: " Purple, but darker " } }), { answer: { do: "answers", answers: { "Q1?": "A", [q2]: "Red, Green, Purple, but darker" } } });
  assert.deepEqual(hookAction(a, s, { do: "ticks", ticked: [], write: { n: 4, text: "only words" } }), { answer: { do: "answers", answers: { "Q1?": "A", [q2]: "only words" } } });
  assert.equal(hookAction(a, s, { do: "ticks", ticked: [4] }), undefined);
  // A single-select's words answer it; a lone question sends at once.
  assert.deepEqual(hookAction(a, undefined, { do: "write", n: 3, text: "mine" }), { step: { tab: 1, answers: { "Q1?": "mine" } } });
  assert.equal(hookAction(a, undefined, { do: "write", n: 3, text: "  " }), undefined);
  assert.deepEqual(hookAction({ ...a, questions: [a.questions[0]!] }, undefined, { do: "pick", n: 2 }), { answer: { do: "answers", answers: { "Q1?": "B" } } });
  assert.deepEqual(hookAction(a, s, { do: "tab", to: 0 }), { step: { tab: 0, answers: { "Q1?": "A" } } });
  assert.deepEqual(hookAction(a, s, { do: "pick", n: 5 }), { release: true });
  assert.equal(hookAction(a, s, { do: "ticks", ticked: [] }), undefined);
  assert.equal(hookAction(a, s, { do: "pick", n: 1 }), undefined);
});

test("answered tabs show done, ids change per step", () => {
  const a = ask();
  const s = { tab: 1, answers: { "Q1?": "A" } };
  assert.deepEqual(hookChatCard(a, s).tabs, [{ label: "H1", done: true }, { label: "H2", done: false }]);
  assert.equal(sameQuestion(hookChatCard(a), hookChatCard(a, s)), false);
});

test("chatViewsNow", () => {
  assert.deepEqual(chatViewsNow(["local::a", "local::b"], (k) => k === "local::a", false), ["local::a"]);
  assert.deepEqual(chatViewsNow(["local::a"], () => true, true), []);
});

test("a multi-select's field waits for Next/Submit", () => {
  assert.equal(writeWaits(hookChatCard(ask(), { tab: 1, answers: {} })), true);
  assert.equal(writeWaits(hookChatCard(ask())), false);
});

test("the screen card of an answered hook is hidden until the screen reads differently", () => {
  const card = { id: "a", kind: "menu", options: [] } as ChatCard;
  assert.equal(screenCardShown(card, "a"), undefined);
  assert.equal(screenCardShown(card, "b"), card);
  assert.equal(screenCardShown(card, undefined), card);
  assert.equal(screenCardShown(undefined, "a"), undefined);
});

const decision = { kind: "decision" as const, id: "f-1", botId: "b1", at: "2026-12-15T00:00:00Z", question: "어느 쪽?", options: [{ label: "A" }, { label: "B", detail: "느림" }, { label: "C", detail: "빠름" }], recommended: 2 };

test("a decision card puts the recommended option first, starred, and maps presses back to the original option", () => {
  const card = decisionChatCard(decision);
  assert.deepEqual(card.options.map((o) => o.label), ["★ C", "A", "B", t("chat.ask.other"), t("chat.ask.chat")]);
  assert.equal(card.options[0]!.detail, `${t("chat.decision.recommended")} · 빠름`);
  assert.deepEqual(card.options.map((o) => o.n), [1, 2, 3, 4, 5]);
  assert.deepEqual(decisionAction(decision, { do: "pick", n: 1 }), { pick: 2 });
  assert.deepEqual(decisionAction(decision, { do: "pick", n: 2 }), { pick: 0 });
});

test("words on the free-text row answer it; the chat row dismisses", () => {
  assert.deepEqual(decisionAction(decision, { do: "write", n: 4, text: " 다른 방법 " }), { text: "다른 방법" });
  assert.deepEqual(decisionAction(decision, { do: "pick", n: 5 }), { dismiss: true });
  assert.equal(decisionAction(decision, { do: "write", n: 4, text: "  " }), undefined);
});

test("a failed answer shows its own copy by the code before the colon, and drops the card only when it is gone", () => {
  assert.deepEqual(decisionFailure("paused: the bot is paused"), { drop: false, note: t("bot.err.paused") });
  assert.deepEqual(decisionFailure("bad_pick"), { drop: false, note: t("bot.err.bad_pick") });
  for (const code of ["already", "gone", "unknown_feed: no such item"]) assert.equal(decisionFailure(code).drop, true);
  assert.deepEqual(decisionFailure("no_such_code: x"), { drop: false });
});

test("a bot's permission card says 승인, never 허락", () => {
  setLocale("ko");
  const card = hookChatCard({ kind: "permission", id: "1", tool: "Bash", target: "npm test", always: "npm test:*" } as never, undefined, true);
  assert.deepEqual(card.options.map((o) => o.label), ["승인", "항상 승인", "거절"]);
  assert.equal(card.question, "Bash 사용을 승인할까요?");
});

test("answeringHere: a held question whose card on screen has a box, words or a step of its set -- not in a pane hidden by a zoom or another view", () => {
  const ask = { id: "h1", session: "local::a", kind: "ask" as const, questions: [] };
  const perm = { id: "p1", session: "local::a", kind: "permission" as const, tool: "Bash", target: "ls" };
  const view = (answering: boolean, laidOut = true) => ({ answering: () => answering, element: { offsetParent: laidOut ? {} : null } });
  const none = new Map<string, unknown>();
  assert.equal(answeringHere("local::a", [ask], none, view(true)), true, "boxes or words on its card");
  assert.equal(answeringHere("local::a", [ask], new Map([["h1", {}]]), view(false)), true, "a step of its set taken");
  assert.equal(answeringHere("local::a", [ask], none, view(false)), false, "nothing begun");
  // visibleSessions still lists a pane behind another's zoom or the map: nothing laid out, so no card to answer on.
  assert.equal(answeringHere("local::a", [ask], new Map([["h1", {}]]), view(true, false)), false, "hidden pane");
  assert.equal(answeringHere("local::a", [ask], none, undefined), false, "no chat");
  assert.equal(answeringHere("local::b", [ask], none, view(true)), false, "another session's question");
  assert.equal(answeringHere("local::a", [perm], none, view(true)), false, "a permission is held anyway");
  // As sendHookViews puts them together: away, only the session answering on a laid-out card stays.
  const views = new Map([["local::a", view(true)], ["local::b", view(true, false)]]);
  const hooks = [ask, { ...ask, id: "h2", session: "local::b" }];
  assert.deepEqual(chatViewsNow(["local::a", "local::b"], () => true, true, (key) => answeringHere(key, hooks, none, views.get(key))), ["local::a"]);
});

test("a held question come, in sight or not, rings once; the same card again or a permission (drawn in the terminal) does not", () => {
  const ask = (id: string, session = "local::a") => ({ id, session, kind: "ask" as const, questions: [{ header: "H", question: "Q?", multiSelect: false, options: [{ label: "A" }] }] });
  assert.deepEqual(newAsks([], [ask("1"), ask("2", "local::b")]).map((card) => card.id), ["1", "2"]);
  assert.deepEqual(newAsks([ask("1")], [ask("1"), perm("p")]), [], "the same card again, or a permission, rings no more");
});
