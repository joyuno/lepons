import { test } from "node:test";
import assert from "node:assert/strict";

import { hookReply } from "../agent/claude-hooks.ts";
import type { HookCard, PhoneAsk } from "../shared/ipc.ts";
import { heldAsk, hookAnswerOf, withHeld } from "./held.ts";

const words = { ask: (tool: string) => `${tool} 사용을 승인할까요?`, allow: "승인", always: "항상 승인", deny: "거절" };
const ask: HookCard = {
  id: "h1", session: "local::a", kind: "ask",
  questions: [
    { header: "Fruit", question: "Which fruit?", multiSelect: false, options: [{ label: "Apple" }, { label: "Pear", description: "green" }] },
    { header: "Size", question: "Which sizes?", multiSelect: true, options: [{ label: "S" }, { label: "M" }, { label: "L" }] },
  ],
};
const perm: HookCard = { id: "h2", session: "local::a", kind: "permission", tool: "Bash", target: "rm -rf build", why: "Clean", always: "Bash(rm:*)" };
const screen: PhoneAsk = { id: "abc", question: "Do you want to proceed?", options: [{ n: 1, label: "Yes" }, { n: 2, label: "No" }] };
const session = { key: "local::a", mood: "working", ask: screen, asks: "approve" as const };

test("a held question set goes as a whole form the PC resolves, not typed", () => {
  const shown = heldAsk(ask, words);
  assert.equal(shown.form.id, "hook-h1");
  assert.equal(shown.form.permission, undefined);
  assert.deepEqual(shown.form.questions.map((q) => [q.header, q.question, q.multiSelect]), [["Fruit", "Which fruit?", false], ["Size", "Which sizes?", true]]);
  assert.match(shown.id, /^[0-9a-f]+$/);
  assert.deepEqual(shown.options, [{ n: 1, label: "Apple" }, { n: 2, label: "Pear", detail: "green" }]);
});

test("long texts are cut to the phone's limits, the whole question kept", () => {
  const long = "x".repeat(900);
  const shown = heldAsk({ ...ask, questions: [{ header: "H".repeat(60), question: long, multiSelect: false, options: [{ label: "L".repeat(200), description: "d".repeat(300) }, { label: "" }] }] }, words);
  const q = shown.form.questions[0]!;
  assert.equal(q.header.length, 40);
  assert.equal(q.question.length, 500);
  assert.equal(q.questionFull, long);
  assert.equal(q.options[0]!.label.length, 120);
  assert.equal(q.options[0]!.description!.length, 200);
  assert.equal(q.options[1]!.label, "…");
  assert.equal(shown.question!.length, 300);
});

test("a held permission is one question: 승인, 항상 승인 when offered, 거절", () => {
  const shown = heldAsk(perm, words);
  assert.equal(shown.form.permission, true);
  assert.deepEqual(shown.form.questions[0]!.options.map((o) => o.label), ["승인", "항상 승인", "거절"]);
  assert.equal(shown.form.questions[0]!.options[1]!.description, "Bash(rm:*)");
  assert.equal(shown.form.questions[0]!.question, "Bash 사용을 승인할까요?\nrm -rf build\nClean");
  const { always: _always, ...plain } = perm as Extract<HookCard, { kind: "permission" }>;
  assert.deepEqual(heldAsk(plain, words).form.questions[0]!.options.map((o) => o.label), ["승인", "거절"]);
});

test("the phone's answers become the chat card's HookAnswer", () => {
  assert.deepEqual(hookAnswerOf(ask, [{ picks: [1] }, { picks: [0, 2] }]), { do: "answers", answers: { "Which fruit?": "Pear", "Which sizes?": "S, L" } });
  assert.deepEqual(hookAnswerOf(ask, [{ text: "Mango" }, { picks: [1] }]), { do: "answers", answers: { "Which fruit?": "Mango", "Which sizes?": "M" } });
  assert.equal(hookAnswerOf(ask, [{ picks: [0] }]), undefined, "one per question");
  assert.equal(hookAnswerOf(ask, [{ picks: [3] }, { picks: [0] }]), undefined, "out of range");
  assert.deepEqual(hookAnswerOf(perm, [{ picks: [0] }]), { do: "allow" });
  assert.deepEqual(hookAnswerOf(perm, [{ picks: [1] }]), { do: "always" });
  assert.deepEqual(hookAnswerOf(perm, [{ picks: [2] }]), { do: "deny" });
  const { always: _always, ...plain } = perm as Extract<HookCard, { kind: "permission" }>;
  assert.deepEqual(hookAnswerOf(plain, [{ picks: [1] }]), { do: "deny" });
  assert.equal(hookAnswerOf(plain, [{ picks: [2] }]), undefined);
  assert.equal(hookAnswerOf(perm, [{ text: "no" }]), undefined);
  // Ticks with 직접 입력 on a multi-select, as the PC's card sends them (hookAction "ticks" + write); words alone too.
  assert.deepEqual(hookAnswerOf(ask, [{ picks: [0] }, { picks: [2, 0], text: "  XL\n" }]), { do: "answers", answers: { "Which fruit?": "Apple", "Which sizes?": "S, L, XL" } });
  assert.deepEqual(hookAnswerOf(ask, [{ text: " Mango " }, { picks: [], text: "XXL" }]), { do: "answers", answers: { "Which fruit?": "Mango", "Which sizes?": "XXL" } });
  assert.equal(hookAnswerOf(ask, [{ picks: [0], text: "Mango" }, { picks: [1] }]), undefined, "a single-select takes a pick or words, not both");
  assert.equal(hookAnswerOf(ask, [{ picks: [0] }, { picks: [] }]), undefined, "nothing ticked nor written");
  assert.equal(hookAnswerOf(perm, [{ picks: [0], text: "x" }]), undefined);
});

test("what hookAnswerOf makes is a reply Claude takes, as the chat card's is", () => {
  const input = { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions: ask.kind === "ask" ? ask.questions : [] } };
  const reply = JSON.parse(hookReply(input, hookAnswerOf(ask, [{ picks: [0] }, { picks: [1] }])!));
  assert.deepEqual(reply.hookSpecificOutput.updatedInput.answers, { "Which fruit?": "Apple", "Which sizes?": "M" });
});

test("one card per session: a held card replaces the screen's ask, waiting", () => {
  const shown = withHeld(session, [perm, ask], words);
  assert.equal(shown.ask?.form?.id, "hook-h2", "the oldest held");
  assert.equal(shown.mood, "waiting");
  assert.equal(shown.asks, "approve");
  assert.equal(withHeld({ ...session, ask: undefined }, [ask], words).asks, "choose");
  assert.equal(withHeld(session, [{ ...ask, session: "local::b" }], words), session, "another session's card leaves this one alone");
});

test("with none held, the screen's ask -- but not the dialog a held card was just answered over", () => {
  assert.equal(withHeld(session, [], words), session);
  assert.equal(withHeld(session, [], words, "abc").ask, undefined);
  assert.equal(withHeld(session, [], words, "abc").mood, "working");
  assert.equal(withHeld(session, [], words, "other").ask, screen, "the screen moved on: shown");
});

test("the phone's ticks with 직접 입력 make exactly the answer the PC's chat card makes for the same presses", async () => {
  const { hookAction } = await import("../renderer/hook-cards.ts");
  const { answersOf } = await import("./answer.ts");
  const card = ask as Extract<HookCard, { kind: "ask" }>;
  // On the PC: Apple picked, then S and L ticked with "XL" written (rows 1 and 3, 직접 입력 row 4).
  const first = hookAction(card, undefined, { do: "pick", n: 1 });
  assert.ok(first && "step" in first);
  const pc = hookAction(card, first.step, { do: "ticks", ticked: [3, 1], write: { n: 4, text: " XL " } });
  // On the phone: the same, as POST /api/answer carries it.
  const phone = hookAnswerOf(card, answersOf([{ picks: [0] }, { picks: [0, 2], text: " XL " }])!);
  assert.ok(pc && "answer" in pc);
  assert.deepEqual(phone, pc.answer);
});
