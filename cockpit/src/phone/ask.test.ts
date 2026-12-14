import { test } from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { askForm, askHookListing, formAsked, formFits, hookForm, phoneAsk } from "./ask.ts";
import { menuFrom } from "./menu.ts";
import type { PhoneAsk } from "../shared/ipc.ts";

const captured = (name: string) => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8").split("\n");

test("the phone's ask: the menu read off the screen, the question and tabs off the scrollback over it", () => {
  const lines = captured("claude-ask-long-multi.txt");
  // The screen shows only the options: the question and the tab line have scrolled off.
  const screen = lines.slice(lines.findIndex((line) => line.startsWith("❯ 1.")));
  const menu = menuFrom(screen)!;
  const ask = phoneAsk(lines, menu, () => 1);
  assert.match(ask.id, /^[0-9a-f]{8}$/);
  assert.ok(ask.question?.startsWith("Which fruits should go into the smoothie"));
  assert.deepEqual(ask.tabs?.map((tab) => tab.label), ["Fruits", "Size", "Submit"]);
  assert.equal(ask.tab, 1);
  assert.deepEqual(ask.options[0], { n: 1, label: "Apple", detail: "Crisp and mildly tart, a clean base that blends smoothly.", checked: false });
  assert.equal(ask.options[3]?.freeText, true);
});

test("the ask's id follows what is asked, ticked and the tab; a tab out of range is none", () => {
  const lines = captured("claude-ask-ticked.txt");
  const menu = menuFrom(lines)!;
  const ask = phoneAsk(lines, menu);
  assert.equal(ask.tab, undefined);
  assert.equal(phoneAsk(lines, menu).id, ask.id, "the same screen, the same id");
  assert.notEqual(phoneAsk(lines, menu.map((option) => (option.n === 2 ? { ...option, detail: "A different action" } : option))).id, ask.id, "changed action details");
  assert.notEqual(phoneAsk(lines, menu.map((option) => (option.n === 2 ? { ...option, checked: true } : option))).id, ask.id, "a tick");
  assert.notEqual(phoneAsk(lines, menu, () => 0).id, ask.id, "the tab");
  assert.equal(phoneAsk(lines, menu, () => 7).tab, undefined);
});

test("an unnumbered picker keeps its keys; a lone question has no tabs", () => {
  const trust = captured("claude-trust.txt");
  const picker = phoneAsk(trust, menuFrom(trust)!);
  assert.deepEqual(picker.options.map((option) => option.keys), [["enter"], ["down", "enter"]]);
  const moved = trust.map((line) => line.replace("❯ No, exit", "  No, exit").replace("  Yes, I trust", "❯ Yes, I trust"));
  assert.notEqual(phoneAsk(moved, menuFrom(moved)!).id, picker.id, "the cursor moved: the same labels, other keys");
  const question = captured("claude-ask-question.txt");
  const lone = phoneAsk(question, menuFrom(question)!, () => 0);
  assert.equal(lone.tabs, undefined);
  assert.equal(lone.tab, undefined);
  assert.equal(lone.question, "Which color do you like?");
});

test("the whole question set: the last AskUserQuestion without an answer, and only while it is the set on screen", () => {
  const asked = (id: string, questions: unknown) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "AskUserQuestion", input: { questions } }] } });
  const answered = (id: string) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
  const two = [
    { header: "Fruits", question: "Which fruits?", multiSelect: true, options: [{ label: "Apple", description: "Crisp" }, { label: "Banana", description: "Sweet" }] },
    { header: "Size", question: "Which size?", multiSelect: false, options: [{ label: "Small" }, { label: "Large" }] },
  ];
  const jsonl = ["{cut line", asked("toolu_old", [two[1]]), answered("toolu_old"), asked("toolu_01", two), ""].join("\n");
  const form = askForm(jsonl)!;
  assert.equal(form.id, "toolu_01");
  assert.deepEqual(form.questions[0], { header: "Fruits", question: "Which fruits?", multiSelect: true, options: [{ label: "Apple", description: "Crisp" }, { label: "Banana", description: "Sweet" }] });
  assert.deepEqual(form.questions[1]!.options, [{ label: "Small" }, { label: "Large" }]);
  assert.equal(askForm(`${jsonl}\n${answered("toolu_01")}`), undefined, "answered: nothing pending");
  assert.equal(askForm(asked("toolu_02", [{ ...two[0], options: ["A", "B", "C", "D", "E"].map((label) => ({ label })) }])), undefined, "more options than the digits can follow");
  assert.equal(askForm(asked("toolu_03", [{ question: "No header?", options: [{ label: "A" }] }])), undefined);
  // Only the set on screen, told by its question, a header among the tabs, or its review; no tab line needed.
  const ask = (question: string | undefined, tabs?: string[], options = ["Small", "Large"]) =>
    ({ id: "0", ...(question ? { question } : {}), options: options.map((label, i) => ({ n: i + 1, label })), ...(tabs ? { tabs: tabs.map((label) => ({ label, done: false })) } : {}) });
  assert.equal(formFits(form, ask("Which size?")), true);
  assert.equal(formFits(form, ask("Plan 여러개 Submit Which size?")), true, "wrapped tab labels over a short question");
  assert.equal(formFits(form, ask(undefined, ["Fruits", "Size", "Submit"])), true);
  assert.equal(formFits(form, ask(undefined, undefined, ["Submit answers", "Cancel"])), true);
  assert.equal(formFits(form, ask("Which colour?", ["Colors", "Submit"])), false, "another set");
});

test("the hook's saved set: the newest asked in this folder, its slashes and (on Windows) case aside", () => {
  const questions = [{ header: "Size", question: "Which size?", options: [{ label: "Small" }, { label: "Large" }] }];
  const saved = (cwd: string, id: string, extra = {}) =>
    JSON.stringify({ session_id: "s", cwd, hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions }, tool_use_id: id, ...extra });
  const listing = [
    `==> 200-2.json\n${saved("C:\\tmp\\Other", "toolu_other")}`,
    `==> 150-9.json\n${saved("C:\\tmp\\Work\\", "toolu_new")}`,
    `==> 100-1.json\n${saved("C:/tmp/work", "toolu_old")}`,
    "==> ../../etc/passwd\nroot",
    "",
  ].join("\n");
  const files = askHookListing(listing);
  assert.deepEqual(files.map((file) => file.name), ["200-2.json", "150-9.json", "100-1.json"], "only the hook's own names");
  const picked = hookForm(files, "C:/tmp/work", true)!;
  assert.equal(picked.name, "150-9.json");
  assert.equal(picked.form.id, "toolu_new");
  assert.deepEqual(picked.form.questions, [{ header: "Size", question: "Which size?", multiSelect: false, options: [{ label: "Small" }, { label: "Large" }] }]);
  assert.equal(hookForm(files, "C:/tmp/work", false)?.name, "100-1.json", "a POSIX PC's folders differ by case");
  assert.equal(hookForm(files, "/home/me", false), undefined, "asked elsewhere");
  assert.equal(hookForm([{ name: "1-1.json", text: saved("/w", "toolu_x", { tool_name: "Bash" }) }], "/w", false), undefined);
  assert.equal(hookForm([{ name: "1-1.json", text: "{cut" }, { name: "0-1.json", text: saved("/w", "toolu_y") }], "/w", false)?.form.id, "toolu_y", "a half-written file is passed over");
});

test("the hook's saved set from a session gone into a folder inside this one: taken, after one asked in this folder", () => {
  const questions = [{ header: "Size", question: "Which size?", options: [{ label: "Small" }, { label: "Large" }] }];
  const file = (name: string, cwd: string, id: string) =>
    ({ name, text: JSON.stringify({ cwd, tool_name: "AskUserQuestion", tool_input: { questions }, tool_use_id: id }) });
  const sub = file("300-1.json", "C:\\Users\\me\\Lepons\\cockpit\\src", "toolu_sub");
  assert.equal(hookForm([sub], "c:/users/me/lepons", true)?.form.id, "toolu_sub", "Windows: either slash, any case");
  assert.equal(hookForm([sub], "C:\\Users\\me\\lepons", false), undefined, "POSIX: case counts");
  assert.equal(hookForm([sub], "C:\\Users\\me\\Lepons\\cock", true), undefined, "a name that only starts the same is another folder");
  assert.equal(hookForm([file("1-1.json", "/home/me/app/web", "toolu_web")], "/home/me/app/", false)?.form.id, "toolu_web");
  const here = file("100-1.json", "/home/me/app", "toolu_here");
  const deeper = file("200-1.json", "/home/me/app/web", "toolu_web");
  assert.equal(hookForm([deeper, here], "/home/me/app", false)?.form.id, "toolu_here", "one asked in the folder itself first");
  assert.equal(hookForm([deeper, here], "/home/me/app", false, (form) => form.id !== "toolu_here")?.form.id, "toolu_web", "unless it is not the one on screen");
});

test("a set saved in a folder inside: never under a root, and only when the screen asks it word for word", () => {
  const questions = [{ header: "Size", question: "Which size should the box be?", options: [{ label: "Small" }, { label: "Large" }] }];
  const file = (cwd: string) => ({ name: "1-1.json", text: JSON.stringify({ cwd, tool_name: "AskUserQuestion", tool_input: { questions }, tool_use_id: "toolu_other" }) });
  assert.equal(hookForm([file("C:\\work\\app")], "C:\\", true), undefined, "a drive holds every project");
  assert.equal(hookForm([file("/srv/app")], "/", false), undefined, "so does /");
  const screen = (question: string | undefined, labels: string[], tabs?: string[]): PhoneAsk =>
    ({ id: "a", ...(question === undefined ? {} : { question }), options: labels.map((label, i) => ({ n: i + 1, label })), ...(tabs ? { tabs: tabs.map((label) => ({ label, done: false })) } : {}) });
  const own = { id: "toolu_other", questions: questions.map((question) => ({ ...question, multiSelect: false })) };
  // A home folder holds other projects: their set comes only when the screen asks it.
  const home = (ask: PhoneAsk) => hookForm([file("/home/me/other")], "/home/me", false, (got, inside) => inside ? formAsked(got, ask) : formFits(got, ask))?.form.id;
  assert.equal(home(screen("Which size should the box be?", ["Small", "Large", "Type something else"])), "toolu_other");
  assert.equal(home(screen("the box be?", ["Small", "Large"])), "toolu_other", "a tall question's end");
  assert.equal(home(screen(undefined, ["Submit answers", "Cancel"])), undefined, "the review alone");
  assert.equal(home(screen("Pick one", ["Small", "Large"], ["Size", "Submit"])), undefined, "a tab alone");
  assert.equal(home(screen("Which size should the box be?", ["Red", "Blue"])), undefined, "its options not on the menu");
  assert.equal(formFits(own, screen(undefined, ["Submit answers", "Cancel"])), true, "formFits, for a set asked in the folder itself, takes the review");
});

test("a long question goes cut, as older phones take it, and whole beside it", () => {
  const said = Array.from({ length: 12 }, (_, i) => `line ${i} of a question that goes on and on across the pane.`).join(" ");
  const lines = ["", said, "", "❯ 1. Yes", "  2. No"];
  const ask = phoneAsk(lines, menuFrom(lines)!);
  assert.equal(ask.question, said.slice(0, 300));
  assert.equal(ask.questionFull, said);
  const short = ["", "Which one?", "", "❯ 1. Yes", "  2. No"];
  assert.equal(phoneAsk(short, menuFrom(short)!).questionFull, undefined);
  const long = "q".repeat(600);
  const hook = { cwd: "/w", tool_name: "AskUserQuestion", tool_use_id: "toolu_long", tool_input: { questions: [{ header: "H", question: long, options: [{ label: "A" }, { label: "B" }] }] } };
  const question = hookForm([{ name: "1-1.json", text: JSON.stringify(hook) }], "/w", false)!.form.questions[0]!;
  assert.equal(question.question, long.slice(0, 500));
  assert.equal(question.questionFull, long);
});
