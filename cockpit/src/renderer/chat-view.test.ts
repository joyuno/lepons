import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { setLocale, t } from "../i18n/i18n.ts";
import type { WorkflowItem } from "../shared/ipc.ts";
import { answerLink } from "./chat-view.ts";
import { renderAnswer } from "./markdown.ts";
import { chatLine, chatStop } from "./tmux-bar.ts";
import { composerAction, cutRows, STOP_WAIT_MS, stopState, stoppedEnd } from "./chat-view.ts";
import { skillRows, suggestAsk as askOf } from "./chat-view.ts";
import { interleave, leponsLabel, unnoteFor } from "./chat-view.ts";

test("\"$\" asks for Codex's skills anywhere a word starts with it, and its row puts `$<name> ` in that word's place", () => {
  assert.deepEqual(askOf("$"), { skill: "" });
  assert.deepEqual(askOf("use $Fig"), { skill: "fig" });
  assert.equal(askOf("costs 5$"), undefined, "inside a word: a letter");
  const listed = [{ name: "/model", description: "m" }, { name: "$figma:figma-use", description: "f" }, { name: "$imagegen", description: "i" }];
  assert.deepEqual(skillRows(listed, "use $fig", "fig"), [{ insert: "use $figma:figma-use ", label: "$figma:figma-use", detail: "f" }]);
  assert.deepEqual(skillRows(listed, "$", "").map((row) => row.label), ["$figma:figma-use", "$imagegen"], "no \"/\" command in it");
});
import { cardNoteStale, focusChat, handoffStep } from "./chat-view.ts";

test("a handed-back handoff goes in only over a plain prompt: a menu holds it, past the wait a note", () => {
  const plain = { menu: false, working: false, up: true, typing: false };
  assert.equal(handoffStep(plain, 0, 20_000), "type");
  assert.equal(handoffStep({ ...plain, typing: true }, 1000, 20_000), "wait", "never over what the person is typing");
  assert.equal(handoffStep({ ...plain, typing: true }, 20_000, 20_000), "stuck", "typing all along: a note with 다시 시도");
  assert.equal(handoffStep({ ...plain, menu: true }, 30_000, 20_000), "hold", "never into a menu, however long: its card is on screen");
  assert.equal(handoffStep({ ...plain, working: true }, 1000, 20_000), "wait");
  assert.equal(handoffStep({ ...plain, working: true }, 20_000, 20_000), "stuck");
  assert.equal(handoffStep({ ...plain, up: false }, 20_000, 20_000), "stuck", "the AI gone: a shell is no prompt for it");
});

test("a card's \"check the terminal\" goes once that card changes or goes; answer-first goes with the question", () => {
  setLocale("ko");
  for (const key of ["chat.ask.stuck", "chat.ask.moved"]) {
    assert.equal(cardNoteStale(t(key), true), true, `${key}: another card`);
    assert.equal(cardNoteStale(t(key), false), true, `${key}: no card`);
  }
  assert.equal(cardNoteStale(t("chat.answerFirst"), false), true);
  assert.equal(cardNoteStale(t("chat.answerFirst"), true), false, "still a question to answer");
  assert.equal(cardNoteStale(t("chat.stopFailed"), false), false, "not the card's");
  assert.equal(cardNoteStale("", false), false);
});
import { cardFocus, newQuestion } from "./chat-view.ts";

test("a card that comes to show another question (the next of a set, the review, one back after none) waits; its cursor moving does not", () => {
  const card = (question: string, tab: number, cursor = 1) => ({ id: `${question}${tab}${cursor}`, kind: "menu" as const, question, tab, cursor, options: [{ n: 1, label: "a" }, { n: 2, label: "b" }] });
  const first = card("Dinner?", 0);
  assert.equal(newQuestion(undefined, first), true, "the first card, or one back after its card went");
  assert.equal(newQuestion(first, card("Dinner?", 0, 2)), false, "the same question, its cursor moved");
  assert.equal(newQuestion(first, card("Season?", 1)), true, "the next question of the set");
  assert.equal(newQuestion(first, card("Dinner?", 2)), true, "another tab");
});

test("the keyboard on a card drawn again: its words, else its first row -- on the review its title, never 제출", () => {
  const rows = { id: "q", kind: "menu" as const, question: "Season?", options: [{ n: 1, label: "봄" }, { n: 2, label: "Chat about this", chat: true as const }] };
  assert.equal(cardFocus(rows, true), "words");
  assert.equal(cardFocus(rows, false), "row");
  assert.equal(cardFocus({ ...rows, review: true, options: [{ n: 1, label: "Submit answers" }, { n: 2, label: "Cancel" }] }, false), "title");
  assert.equal(cardFocus({ ...rows, options: [{ n: 1, label: "Chat about this", chat: true }] }, false), "button", "only the chat button: no row to go to");
});
import { pastedFiles, withAttached } from "./chat-view.ts";
import { settlesOnSend } from "./chat-view.ts";
import { sameRecord, bottomLine, closePanelStep, panelClose, PANEL_ESCAPES, PANEL_GIVE_UP_MS, PANEL_LOOK_MS, leaveTakenScreen, promptBack, takesScreen, MODEL_COMMANDS, modelBlock, PICK_WAIT_MS, pickNow, chatAgent, chatRows, chipLabel, composerKey, dropChat, durationWords, fileRows, slashRows, suggestAsk, suggestKey, leaveTerminal, linkAt, liveLine, menuMove, mergeEvents, modelMenu, olderEvents, outputPreview, askedStep, heldOnScreen, promptParts, readAfterSwitch, runningSubs, settlePending, shownModel, subState, typeLine, workSummary, type ChatRow, type ChatView, type WorkRow } from "./chat-view.ts";

test("a press in the pane leaves the keyboard where the chat already has it: an open menu or list is not closed by it", () => {
  let focused = 0;
  const list = { focus: () => void focused++ };
  const inside = new Set<unknown>(["menu item", "composer"]);
  const view = { contains: (node: unknown) => inside.has(node) };
  focusChat(view, list, "menu item");
  focusChat(view, list, "composer");
  assert.equal(focused, 0, "focus inside the chat stays where it is");
  focusChat(view, list, "terminal");
  focusChat(view, list, null);
  assert.equal(focused, 2, "from outside it the list takes it");
});

test("a paste that carries files or a picture is attached; plain text is the field's own", () => {
  let asked = 0;
  const copied = (path: string) => () => (asked++, path);
  assert.equal(pastedFiles([], "hello", copied("C:/x.txt")), undefined, "text pastes as text");
  assert.equal(asked, 0, "the clipboard is not asked for a file then");
  assert.deepEqual(pastedFiles([{ path: "C:/a.png", type: "image/png" }], "", copied("")), { paths: ["C:/a.png"], pictures: [] });
  assert.deepEqual(pastedFiles([{ path: "", type: "image/png" }, { path: "", type: "image/jpeg" }], "", copied("")), { paths: [], pictures: [0, 1] }, "a copied picture has no file");
  assert.deepEqual(pastedFiles([], "", copied("C:/copied.pdf")), { paths: ["C:/copied.pdf"], pictures: [] }, "a file copied in Explorer");
  assert.equal(pastedFiles([], "", copied("")), undefined);
  assert.equal(pastedFiles([{ path: "", type: "text/plain" }], "", copied("")), undefined, "no path and no picture: nothing to attach");
  // Excel cells, a Word or OneNote copy: their words and a picture of them. The words go in, as the terminal's paste does.
  assert.equal(pastedFiles([{ path: "", type: "image/png" }], "A\tB\n1\t2", copied("")), undefined);
  assert.deepEqual(pastedFiles([{ path: "C:/a.pdf", type: "application/pdf" }], "a.pdf", copied("")), { paths: ["C:/a.pdf"], pictures: [] }, "a file is attached whatever names it");
});

test("what is sent: the attachments' typed paths, then the words", () => {
  assert.equal(withAttached([], "hi"), "hi");
  assert.equal(withAttached(["/tmp/a.png ", "'/tmp/b c.txt' "], "look"), "/tmp/a.png '/tmp/b c.txt' look");
  assert.equal(withAttached(["/tmp/a.png "], ""), "/tmp/a.png");
});

test("a \"/\" command sent from the composer stops showing as 보내는 중 once it is typed: a local one never reaches the record", () => {
  for (const line of ["/model sonnet", "/compact", "/codex:rescue fix it", "/mcp__fakep__greet"]) assert.equal(settlesOnSend(line), true, line);
  for (const line of ["hello", "look at /tmp/a.png", "$imagegen a cat", "/", "/tmp/a.png 이거 봐"]) assert.equal(settlesOnSend(line), false, line);
});

test("mergeEvents keeps what slid out and takes the newest read as it is", () => {
  const p = (at: number, text: string): WorkflowItem => ({ kind: "prompt", at, text });
  const kept = [p(1, "a"), p(2, "b"), p(3, "c")];
  // The newest read starts at 2 and has c finished differently: from 2 on it is taken whole.
  assert.deepEqual(mergeEvents(kept, [p(2, "b"), p(3, "c2"), p(4, "d")]), [p(1, "a"), p(2, "b"), p(3, "c2"), p(4, "d")]);
  assert.deepEqual(mergeEvents([], [p(4, "d")]), [p(4, "d")]);
  assert.deepEqual(mergeEvents(kept, []), kept, "an empty read takes nothing away");
  assert.deepEqual(mergeEvents(kept, [], false), [], "another record's read (a /clear, a new CLI's own) replaces the last one's");
  assert.deepEqual(mergeEvents(kept, [p(4, "d")], false), [p(4, "d")]);
  assert.equal(sameRecord(undefined, "/a.jsonl"), false, "the session's own record, once it reports");
  assert.equal(sameRecord("/a.jsonl", "/b.jsonl"), false, "a /clear, a /resume");
  assert.equal(sameRecord("/a.jsonl", "/a.jsonl"), true);
  assert.equal(sameRecord("/a.jsonl", undefined), true, "its record forgotten (a drop): the newest is read, most likely the same file");
  assert.equal(sameRecord(undefined, undefined), true);
});

test("olderEvents puts an older read in front and drops what the view already has", () => {
  const p = (at: number, text: string): WorkflowItem => ({ kind: "prompt", at, text });
  assert.deepEqual(olderEvents([p(5, "e"), p(6, "f")], [p(3, "c"), p(4, "d"), p(5, "e")]), [p(3, "c"), p(4, "d"), p(5, "e"), p(6, "f")]);
  assert.deepEqual(olderEvents([p(5, "e")], []), [p(5, "e")]);
  assert.deepEqual(olderEvents([], [p(1, "a")]), [p(1, "a")]);
});

test("tool runs between two answers fold into one row; a subagent is a row of its own", () => {
  const events: WorkflowItem[] = [
    { kind: "prompt", at: 1, text: "go [Image #1]", images: ["data:image/png;base64,AA=="] },
    { kind: "note", at: 2, text: "looking" },
    { kind: "action", at: 3, text: "Bash · ls", steps: [{ tool: "command", target: "ls", result: "done", endAt: 4 }] },
    { kind: "action", at: 4, text: "Read b.ts", steps: [{ tool: "read", target: "b.ts" }] },
    { kind: "subagent", at: 5, description: "review", instructions: "check", result: "ok", resultAt: 9 },
    { kind: "action", at: 10, text: "Read a.ts", cancelled: true, steps: [{ tool: "read", target: "a.ts" }] },
    { kind: "note", at: 11, text: "done" },
  ];
  assert.deepEqual(chatRows(events), [
    { kind: "user", at: 1, text: "go [Image #1]", images: ["data:image/png;base64,AA=="] },
    { kind: "agent", at: 2, text: "looking" },
    { kind: "work", at: 3, steps: [{ tool: "command", target: "ls", result: "done", endAt: 4 }, { tool: "read", target: "b.ts" }] },
    { kind: "sub", at: 5, description: "review", instructions: "check", result: "ok", resultAt: 9 },
    { kind: "work", at: 10, cancelled: true, steps: [{ tool: "read", target: "a.ts" }] },
    { kind: "agent", at: 11, text: "done" },
  ]);
});

test("a subagent runs until its result, unless stopped or a later prompt came; the running ones are listed", () => {
  const rows = chatRows([
    { kind: "prompt", at: 1, text: "go" },
    { kind: "subagent", at: 2, description: "old", instructions: "" },
    { kind: "subagent", at: 3, description: "bg", instructions: "", background: true },
    { kind: "prompt", at: 4, text: "again" },
    { kind: "subagent", at: 5, description: "a", instructions: "" },
    { kind: "subagent", at: 6, description: "b", instructions: "", result: "ok", resultAt: 7 },
    { kind: "subagent", at: 8, description: "c", instructions: "", cancelled: true },
  ]);
  // A background one outlives later prompts: it is running until its notification brings a result.
  assert.deepEqual(rows.map((row, i) => row.kind === "sub" ? subState(rows, i, false) : ""), ["", "stopped", "running", "", "running", "done", "stopped"]);
  assert.deepEqual(runningSubs(rows, false).map((row) => row.description), ["bg", "a"]);
  // At work, a later prompt is a line typed meanwhile: the one under it goes on.
  assert.deepEqual(runningSubs(rows, true).map((row) => row.description), ["old", "bg", "a"]);
});

test("a call's output shows two lines, the rest behind 더 보기", () => {
  assert.deepEqual(outputPreview("a\nb"), { preview: "a\nb", more: false });
  assert.deepEqual(outputPreview("a\nb\nc"), { preview: "a\nb", more: true });
  assert.deepEqual(outputPreview(`${"x".repeat(500)}`), { preview: `${"x".repeat(300)}…`, more: true }, "a long line is cut too");
});

test("linkAt finds the address or path under a click, as the terminal's Ctrl+click does", () => {
  const text = "see https://example.com/a/b. then\nedit src/app.ts:12:3 or ./docs/\nnothing here";
  assert.deepEqual(linkAt(text, text.indexOf("example")), { url: "https://example.com/a/b" });
  assert.deepEqual(linkAt(text, text.indexOf("app.ts")), { path: "src/app.ts" });
  assert.deepEqual(linkAt(text, text.indexOf("docs")), { path: "./docs", folder: true });
  assert.equal(linkAt(text, text.indexOf("nothing")), undefined);
  // Broken at a box's side, as a TUI prints it: joined, as in the terminal.
  const boxed = "│ https://example.com/very/long/pa │\n│ th/to/page                       │";
  assert.deepEqual(linkAt(boxed, boxed.indexOf("th/to")), { url: "https://example.com/very/long/path/to/page" });
});

test("an answer's link to a share or device opens nothing; a file's and a web address's do", () => {
  for (const href of ["file:////attacker/share/a.md", "file:///%5C%5Cattacker/s/a.md", "file:///%2F%2Fattacker/a.md", "file:///%5C%5C%3F%5CC:%5Ca.md", "file:///%5C%5C.%5Cpipe%5Cx", "javascript:alert(1)", "smb://attacker/s"]) {
    assert.equal(answerLink(href), undefined, href);
  }
  assert.deepEqual(answerLink("file:///C:/work/a.md"), { path: "C:/work/a.md" });
  assert.deepEqual(answerLink("file://pc/home/u/a.md"), { path: "/home/u/a.md" });
  assert.deepEqual(answerLink("https://example.com/a"), { url: "https://example.com/a" });
});

test("Markdown links open their local or session-relative path, including the slash-prefixed drive spelling", () => {
  const design = "/C:/Users/admin/projects/lepons/docs/superpowers/specs/2026-12-01-ai-account-failover-design.md";
  const href = /<a href="([^"]+)"/.exec(renderAnswer(`[설계안](${design})`))?.[1];
  assert.ok(href);
  assert.deepEqual(answerLink(href), { path: design });
  assert.deepEqual(answerLink("docs/design%20notes.md#L42"), { path: "docs/design notes.md" });
  assert.deepEqual(answerLink("../docs/superpowers/specs/"), { path: "../docs/superpowers/specs/" });
  assert.deepEqual(answerLink("C:/work/index.ts:17:4"), { path: "C:/work/index.ts" });
  assert.deepEqual(answerLink("notes.md"), { path: "notes.md" });
  for (const href of ["//attacker/share/a.md", "%2f%2fattacker/share/a.md", "%5C%5Cattacker%5Ca.md", "javascript%3Aalert(1)", "C:notes.md", "#section", "!%00.md"]) {
    assert.equal(answerLink(href), undefined, href);
  }
});

test("a sent line waits as 보내는 중 until a prompt newer than the last at its send comes; a failed one stays", () => {
  const pending = [{ id: 1, text: "a", after: 10 }, { id: 2, text: "b", after: 10 }, { id: 3, text: "c", after: 10, failed: true as const }];
  assert.deepEqual(settlePending(pending, [5, 10]).map((one) => one.id), [1, 2, 3]);
  assert.deepEqual(settlePending(pending, [5, 10, 12]).map((one) => one.id), [2, 3], "one newer prompt: the first sent is in");
  assert.deepEqual(settlePending(pending, [12, 13]).map((one) => one.id), [3]);
});

test("OpenCode is no chat: only Claude's and Codex's records draw one", () => {
  assert.deepEqual((["claude", "codex", "opencode", "grok"] as const).map(chatAgent), [true, true, false, false]);
});

const row = (steps: WorkRow["steps"], at = 1_000): WorkRow => ({ kind: "work", at, steps });

test("counts commands and distinct files", () => {
  const sum = workSummary(row([
    { tool: "read", target: "a.ts" },
    { tool: "read", target: "a.ts" },
    { tool: "edit", target: "b.ts" },
    { tool: "command", target: "npm test" },
    { tool: "other", target: "MCP x.y" },
  ]), false, 0);
  assert.deepEqual([sum.commands, sum.files], [1, 2]);
});

test("duration runs from the first call to the last result", () => {
  assert.equal(workSummary(row([{ tool: "command", target: "a", endAt: 30_400 }, { tool: "read", target: "b", endAt: 12_000 }]), false, 0).seconds, 29);
});

test("no result time, no duration", () => {
  assert.equal(workSummary(row([{ tool: "command", target: "a" }]), false, 99_000).seconds, undefined);
  assert.equal(workSummary(row([{ tool: "command", target: "a", endAt: 500 }]), false, 0).seconds, undefined, "a time before the start is no time");
  assert.equal(workSummary(row([{ tool: "command", target: "a", endAt: 1_000 }]), false, 0).seconds, undefined, "ended as it started: only the end was written");
});

test("running counts from the first call to now", () => {
  assert.equal(workSummary(row([{ tool: "command", target: "a", endAt: 2_000 }]), true, 46_000).seconds, 45);
});

test("durationWords", () => {
  setLocale("ko");
  assert.equal(durationWords(45, t), "45초");
  assert.equal(durationWords(75, t), "1분 15초");
});

test("composerKey sends on Enter and breaks the line on Shift+Enter", () => {
  assert.equal(composerKey({ key: "Enter", shiftKey: false, isComposing: false, keyCode: 13 }), "send");
  assert.equal(composerKey({ key: "Enter", shiftKey: true, isComposing: false, keyCode: 13 }), "newline");
  assert.equal(composerKey({ key: "a", shiftKey: false, isComposing: false }), "none");
});

test("the composer suggests commands after a lone /word and files after @, inside the session's folder", () => {
  assert.deepEqual(suggestAsk("/"), { slash: "" });
  assert.deepEqual(suggestAsk("/Comp"), { slash: "comp" });
  assert.equal(suggestAsk("/compact now"), undefined);
  assert.equal(suggestAsk("say /compact"), undefined);
  assert.deepEqual(suggestAsk("look at @"), { folder: "", typed: "" });
  assert.deepEqual(suggestAsk("@src/ma"), { folder: "src/", typed: "ma" });
  assert.equal(suggestAsk("mail me@"), undefined);
  assert.equal(suggestAsk("@../x"), undefined);
  assert.equal(suggestAsk("@/etc/"), undefined);
  assert.equal(suggestAsk("hello"), undefined);
});

test("command rows: those that start with the word first, inserted with a space after", () => {
  const commands = [{ name: "/recompact", description: "r" }, { name: "/compact", description: "c" }, { name: "/plugin:compact-it", description: "p" }, { name: "/model", description: "m" }];
  assert.deepEqual(slashRows(commands, "compact").map((row) => row.label), ["/compact", "/recompact", "/plugin:compact-it"]);
  assert.deepEqual(slashRows(commands, "")[0], { insert: "/recompact ", label: "/recompact", detail: "r" });
  assert.equal(slashRows(Array.from({ length: 300 }, (_, at) => ({ name: `/c${at}`, description: "" })), "").length, 300, "all of them, the list scrolls");
});

test("file rows: a folder goes into it, a file ends the word", () => {
  const entries = [{ name: "src", directory: true }, { name: "main.ts", directory: false }, { name: "README.md", directory: false }];
  assert.deepEqual(fileRows(entries, "see @", "", ""), [
    { insert: "see @src/", label: "@src/" },
    { insert: "see @main.ts ", label: "@main.ts" },
    { insert: "see @README.md ", label: "@README.md" },
  ]);
  assert.deepEqual(fileRows(entries, "@src/MA", "src/", "MA"), [{ insert: "@src/main.ts ", label: "@src/main.ts" }]);
});

test("suggestion keys: arrows move, Enter or Tab picks, Esc closes, and none of it while an IME composes", () => {
  const key = (name: string, extra = {}) => suggestKey({ key: name, shiftKey: false, isComposing: false, ...extra });
  assert.equal(key("ArrowDown"), "down");
  assert.equal(key("ArrowUp"), "up");
  assert.equal(key("Enter"), "pick");
  assert.equal(key("Tab"), "pick");
  assert.equal(key("Escape"), "close");
  assert.equal(key("Enter", { shiftKey: true }), undefined);
  assert.equal(key("Tab", { shiftKey: true }), undefined);
  assert.equal(key("a"), undefined);
  assert.equal(key("Enter", { isComposing: true }), undefined);
  assert.equal(key("ArrowDown", { keyCode: 229 }), undefined);
});

test("composerKey ignores Enter while composing", () => {
  // The Enter that ends a Korean word's composition must not send the half-typed word.
  assert.equal(composerKey({ key: "Enter", shiftKey: false, isComposing: true, keyCode: 229 }), "none");
  assert.equal(composerKey({ key: "Enter", shiftKey: false, isComposing: false, keyCode: 229 }), "none");
  assert.equal(composerKey({ key: "Enter", shiftKey: true, isComposing: true }), "none");
});

test("an AI without a verified command gets no same-AI list", () => {
  assert.equal(modelMenu("codex", ["claude", "codex"]).same, undefined);
  assert.equal(modelMenu("opencode", ["opencode"]).same, undefined);
  const claude = modelMenu("claude", ["claude"]).same;
  assert.ok(claude && claude.models.includes("opus"));
  assert.equal(claude.line("opus"), "/model opus");
});

test("other AIs leave out the current one and mark terminal-only ones", () => {
  assert.deepEqual(modelMenu("claude", ["claude", "codex", "grok", "opencode", "agent"]).others, [
    { kind: "codex", terminalOnly: false },
    { kind: "grok", terminalOnly: true },
    { kind: "opencode", terminalOnly: true },
    { kind: "agent", terminalOnly: true },
  ]);
  assert.deepEqual(modelMenu("claude", ["claude"]).others, []);
  assert.deepEqual(modelMenu("codex", ["claude", "codex"]).others, [{ kind: "claude", terminalOnly: false }], "Codex: only carrying the talk on");
});

test("a model switch never goes over a question; mid-turn only where the CLI runs it at once", () => {
  const ask = { id: "m", kind: "menu" as const, options: [{ n: 1, label: "Yes" }] };
  const claude = MODEL_COMMANDS.claude?.midTurn === true;
  assert.equal(claude, true, "Claude Code 2.1.332's /model is immediate");
  assert.equal(modelBlock(true, undefined, "idle", claude), undefined);
  assert.equal(modelBlock(true, undefined, "done", claude), undefined);
  assert.equal(modelBlock(true, undefined, "working", claude), undefined, "Claude at work: typed now, it switches mid-turn");
  assert.equal(modelBlock(true, undefined, "working", false), "working", "Codex at work: its switch opens the session again");
  assert.equal(modelBlock(false, undefined, "idle", claude), "offline", "the session takes no typing");
  assert.equal(modelBlock(true, ask, "working", claude), "question", "a question read off the screen, even mid-turn");
  assert.equal(modelBlock(true, undefined, "waiting", claude), "question", "a question nobody could read: 터미널에서 답해 주세요");
  setLocale("ko");
  assert.equal(t("chat.modelAfterAnswer"), "질문에 먼저 답한 뒤 모델을 바꿀 수 있어요", "a model's own note, not 지금은 보낼 수 없어요");
});

test("a picked model shows as 적용 중 until the record names it, and gives up 30 s after the first answer begun since that does not", () => {
  const pick = { kind: "claude" as const, name: "sonnet", at: 100 };
  const user = (at: number, text = "go on") => ({ kind: "user" as const, at, text });
  const agent = (at: number) => ({ kind: "agent" as const, at, text: "done" });
  const before = [user(10), agent(20), user(90), agent(95)];
  assert.equal(pickNow(pick, "claude-sonnet-5", before, 0), "on", "the record names it");
  assert.equal(pickNow(pick, "claude-opus-5-5", before, 600_000), pick, "no answer since: still on its way");
  assert.equal(pickNow(pick, "claude-opus-5-5", [user(1), agent(2), ...before], 600_000), pick, "older talk loaded above decides nothing");
  assert.equal(pickNow(pick, "claude-opus-5-5", [...before, agent(150)], 600_000), pick, "the answer on its way when it was typed decides nothing");
  assert.equal(pickNow(pick, "claude-opus-5-5", [...before, user(120, "/model sonnet"), agent(121)], 600_000), pick, "nor the /model line's own echo");
  const turn = [...before, agent(150), user(200), agent(210)];
  const answered = pickNow(pick, "claude-opus-5-5", turn, 1000);
  assert.deepEqual(answered, { ...pick, answeredAt: 1000 }, "the first answer of a turn begun after it, timed as read here");
  assert.equal(pickNow(answered as typeof pick, "claude-opus-5-5", turn, 1000 + PICK_WAIT_MS - 1), answered);
  assert.equal(pickNow(answered as typeof pick, "claude-opus-5-5", turn, 1000 + PICK_WAIT_MS), "late");
  assert.equal(pickNow(answered as typeof pick, "claude-sonnet-5", turn, 1000 + PICK_WAIT_MS), "on", "named in time");
  setLocale("ko");
  assert.equal(t("chat.modelApplying", { model: "Sonnet" }), "Sonnet · 적용 중");
});

test("Claude's model list says the pick becomes the default for new sessions too", () => {
  assert.equal(modelMenu("claude", []).same?.alsoDefault, true);
});

test("menuMove wraps, and Up from the menu itself goes to the last item", () => {
  assert.equal(menuMove("ArrowDown", 0, 3), 1);
  assert.equal(menuMove("ArrowDown", 2, 3), 0);
  assert.equal(menuMove("ArrowUp", 0, 3), 2);
  assert.equal(menuMove("ArrowUp", -1, 3), 2);
  assert.equal(menuMove("ArrowDown", -1, 3), 0);
  assert.equal(menuMove("Home", 1, 3), 0);
  assert.equal(menuMove("End", 0, 3), 2);
  assert.equal(menuMove("a", 0, 3), undefined);
  assert.equal(menuMove("ArrowDown", -1, 0), undefined);
});

test("the chip drops a model read for another AI", () => {
  assert.equal(shownModel({ kind: "claude", model: "claude-opus-5-5" }, "claude"), "claude-opus-5-5");
  assert.equal(shownModel({ kind: "claude", model: "claude-opus-5-5" }, "grok"), undefined, "carried on to Grok: its name only");
  assert.equal(shownModel(undefined, "claude"), undefined);
});

test("chipLabel shows the model only when known", () => {
  assert.equal(chipLabel("claude", "claude-opus-5-5"), "Claude · claude-opus-5-5");
  assert.equal(chipLabel("codex", undefined), "Codex");
});

/** Claude Code's own screens (src/phone/fixtures): its Bash permission question, and its trust question at a start. */
const fixture = (name: string) => readFileSync(join(import.meta.dirname, "..", "phone", "fixtures", name), "utf8");
const work = (steps: WorkRow["steps"], cancelled?: true): ChatRow => ({ kind: "work", at: 1, steps, ...(cancelled ? { cancelled } : {}) });
const asking = { tool: "command" as const, target: 'node -e "console.log(1+1)"', command: 'node -e "console.log(1+1)"' };
const other = { tool: "command" as const, target: "npm run lint", command: "npm run lint" };
const read = { tool: "read" as const, target: "app.ts", result: "done" as const };

test("askedStep: the one unfinished call, and only while the question on screen shows it", () => {
  const permission = fixture("claude-permission-bash.txt");
  assert.deepEqual(askedStep([work([read, asking])], permission), asking);
  assert.equal(askedStep([work([asking, other])], permission), undefined, "two at once: which one is asked is not known");
  assert.equal(askedStep([work([asking, read, other])], permission), undefined, "two at once, an ended one between");
  assert.equal(askedStep([work([asking])], fixture("claude-trust.txt")), undefined, "a call left from an earlier run, under the start's trust question");
  assert.equal(askedStep([work([asking]), { kind: "agent", at: 2, text: "ok" }], permission), undefined, "an answer came after it");
  assert.equal(askedStep([work([asking], true)], permission), undefined, "a cancelled turn waits on nothing");
  assert.equal(askedStep([], permission), undefined);
  // The screen wraps a long command anywhere (Claude's box has no side borders: claude-permission-bash.txt): spaces
  // and line breaks do not count.
  const wrapped = { tool: "command" as const, target: "npm run build -- --watch", command: "npm run build -- --watch\nnpm test" };
  assert.deepEqual(askedStep([work([wrapped])], " npm run build -- \n   --watch\n npm test\n Do you want to proceed?"), wrapped);
});

test("heldOnScreen: the turn is still at work while one of its unfinished calls is the question on screen", () => {
  const permission = fixture("claude-permission-bash.txt");
  assert.equal(heldOnScreen([work([asking, other])], permission), true, "two at once: it is held all the same");
  assert.equal(heldOnScreen([work([asking])], fixture("claude-trust.txt")), false, "an earlier run's call does not come back to life");
  assert.equal(heldOnScreen([work([read])], permission), false);
});

/** typeLine's terminal: what it was given, and the 300 ms wait run by hand. */
const fakeTerminal = (bracketed: boolean, menus: boolean[]) => {
  const typed: string[] = [];
  let wait: (() => void) | undefined;
  const io = {
    blocked: () => menus.shift() ?? false,
    bracketed,
    paste: (text: string) => typed.push(`paste:${text}`),
    enter: () => typed.push("enter"),
    later: (run: () => void) => { wait = run; },
  };
  return { io, typed, wait: () => wait?.() };
};

test("typeLine sends nothing over a menu: its Enter would pick the highlighted choice", () => {
  const up = fakeTerminal(true, [true]);
  assert.equal(typeLine("하지 마", up.io), false);
  up.wait();
  assert.deepEqual(up.typed, []);
  const clear = fakeTerminal(true, [false, false]);
  assert.equal(typeLine("go on", clear.io), true);
  clear.wait();
  assert.deepEqual(clear.typed, ["paste:go on", "enter"]);
});

test("typeLine leaves Enter unpressed when a menu came up while the paste landed", () => {
  const late = fakeTerminal(true, [false, true]);
  assert.equal(typeLine("go on", late.io), true);
  late.wait();
  assert.deepEqual(late.typed, ["paste:go on"]);
});

test("typeLine waits as long as it is told before Enter: a handoff into a starting Codex waits out its paste window", () => {
  const waits: number[] = [];
  const io = { ...fakeTerminal(true, [false, false]).io, later: (_run: () => void, ms: number) => void waits.push(ms) };
  typeLine("go on", io);
  typeLine("go on", io, 1000);
  assert.deepEqual(waits, [300, 1000]);
});

test("a line whose Enter a menu held back is told apart from one never typed: sending it again would type it twice", async () => {
  const run = (menus: boolean[]) => {
    const typed: string[] = [];
    // As main.ts sendFromChat wires it: Enter tells "sent"; the wait's end tells "typed", heard only when no Enter went.
    const result = chatLine(undefined, (entered) => typeLine("go on", {
      blocked: () => menus.shift() ?? false,
      bracketed: true,
      paste: (text) => typed.push(`paste:${text}`),
      enter: () => (typed.push("enter"), entered("sent")),
      later: (next) => setTimeout(() => (next(), entered("typed")), 0),
    }));
    return result.then((how) => ({ how, typed }));
  };
  assert.deepEqual(await run([false, false]), { how: "sent", typed: ["paste:go on", "enter"] });
  assert.deepEqual(await run([false, true]), { how: "typed", typed: ["paste:go on"] });
  assert.deepEqual(await run([true]), { how: "notSent", typed: [] });
  assert.equal(await chatLine(async () => false, () => assert.fail("typed while in copy mode")), "notSent");
  // Held in the prompt, it leaves once the person's Enter there puts it in the record.
  assert.deepEqual(settlePending([{ id: 1, text: "go on", after: 10, typed: true }], [11]), []);
});

test("typeLine folds line breaks into spaces when the terminal takes no bracketed paste", () => {
  // Without it each line break is an Enter (xterm's paste turns them into \r): folded as the phone folds them.
  const plain = fakeTerminal(false, []);
  typeLine("one\ntwo\r\n\nthree", plain.io);
  plain.wait();
  assert.deepEqual(plain.typed, ["paste:one two three", "enter"]);
  const bracketed = fakeTerminal(true, []);
  typeLine("one\ntwo", bracketed.io);
  assert.deepEqual(bracketed.typed, ["paste:one\ntwo"]);
});

test("dropChat lets the old view go, so a session opened again reads its talk afresh", () => {
  const disposed: string[] = [];
  const view = (name: string) => ({ dispose: () => disposed.push(name) }) as unknown as ChatView;
  const views = new Map([["a", view("a")], ["b", view("b")]]);
  dropChat(views, "a");
  dropChat(views, "none");
  assert.deepEqual([...views.keys()], ["b"]);
  assert.deepEqual(disposed, ["a"]);
});

test("main.ts hands no DOM global over as a method: called on another object, Chromium throws Illegal invocation", () => {
  // `{ later: setTimeout }.later(...)` throws in the renderer (Node's setTimeout does not care, so a fake would not see it).
  const main = readFileSync(join(import.meta.dirname, "main.ts"), "utf8");
  const bare = /\w+\s*:\s*(?:window\.)?(?:setTimeout|clearTimeout|setInterval|clearInterval|requestAnimationFrame|cancelAnimationFrame|fetch|queueMicrotask)\s*[,}\r\n]/g;
  assert.deepEqual(main.match(bare) ?? [], []);
});

test("liveLine reads the CLI's own line for what it does now off the screen, and nothing else", () => {
  assert.equal(liveLine(fixture("claude-thinking.txt")), "Mulling… (2s)");
  assert.equal(liveLine(fixture("claude-working.txt")), "Gallivanting… (Tracking ponytail mode...…)");
  assert.equal(liveLine(fixture("codex-working.txt")), "Working (5s)");
  assert.equal(liveLine(fixture("claude-idle.txt")), undefined, "a prompt waiting: no line");
  assert.equal(liveLine(fixture("codex-idle-dots.txt")), undefined, "Codex at rest, dots around its prompt");
  assert.equal(liveLine(fixture("claude-permission-bash.txt")), undefined, "a question, its \"⎿ Waiting…\" a tool's result");
  const idle = fixture("claude-idle.txt");
  assert.equal(liveLine(`● Searching for 1 pattern… (ctrl+o to expand)\n\n✶ Onioning… (17s · ↓ 1.2k tokens · thinking )\n${idle}`), "Onioning… (17s)", "the spinner over a tool line");
  assert.equal(liveLine(`● Searching for 1 pattern…\n${idle}`), "Searching for 1 pattern…", "a tool still at work, no spinner");
  assert.equal(liveLine(`● Gitifying… (5h 42m 6s · ↓ 52.4k tokens)\n${idle}`), "Gitifying… (5h 42m 6s)", "a still spinner");
  assert.equal(liveLine(`● Searched for 1 pattern (ctrl+o to expand)\n● 다 찾았어요.\n${idle}`), undefined, "done");
});

test("promptParts shows a picture sent with the prompt as a part of its own", () => {
  assert.deepEqual(promptParts("[image]"), [{ photo: true }]);
  assert.deepEqual(promptParts("[Image #1] 이거 봐 줘 [Image #2]"), [{ photo: true }, " 이거 봐 줘 ", { photo: true }]);
  assert.deepEqual(promptParts("배열 [image] 아님? a[image]"), ["배열 ", { photo: true }, " 아님? a", { photo: true }]);
  assert.deepEqual(promptParts("그냥 글"), ["그냥 글"]);
});

test("leaveTerminal: back to the chat only once the question is gone and the person has stopped typing", () => {
  const quiet = { menuNow: false, menuSeen: true, working: false, workSince: 0, quietMs: 5000 };
  assert.equal(leaveTerminal(quiet), true, "the menu answered there has left the screen");
  assert.equal(leaveTerminal({ ...quiet, menuNow: true }), false, "a menu still on the screen");
  assert.equal(leaveTerminal({ ...quiet, quietMs: 200 }), false, "a key just now: one keypress never flips the pane");
  assert.equal(leaveTerminal({ ...quiet, menuSeen: false }), false, "a question no card could read, the AI not at work yet");
});

test("leaveTerminal: for a question no card could read, only work begun after the person's Enter counts", () => {
  // Entered at 10 s; the person's typing echoes as output, which the lamp reads as work after 2.5 s.
  const unread = { menuNow: false, menuSeen: false };
  assert.equal(leaveTerminal({ ...unread, working: true, workSince: 11_000, quietMs: 2000 }), false,
    "typing for 4 s, pause 2 s, no Enter: stays in the terminal");
  assert.equal(leaveTerminal({ ...unread, working: true, workSince: 16_500, sentAt: 16_000, quietMs: 2000 }), true,
    "Enter, then the AI's output: back to the chat");
  assert.equal(leaveTerminal({ ...unread, working: true, workSince: 11_000, sentAt: 16_000, quietMs: 2000 }), false,
    "work that began before the Enter (the typing's echo) is not the answer taken");
  assert.equal(leaveTerminal({ ...unread, working: true, workSince: 3000, quietMs: 3000 }), false,
    "entered with a stale working: stays");
  assert.equal(leaveTerminal({ ...unread, working: true, workSince: 16_500, sentAt: 16_000, quietMs: 1499 }), false);
});

test("the send button stops the AI while it works, takes back a line not typed yet first, and sends otherwise; Esc in an empty composer does the same", () => {
  assert.equal(composerAction(false, undefined), "send");
  assert.equal(composerAction(false, "Onioning… (3s)"), "stop", "the CLI's own working line is up");
  assert.equal(composerAction(false, "Onioning… (3s)", true), "send", "a question is the card's");
  assert.equal(composerAction(true, "Onioning… (3s)"), "cancel", "a line still waiting to be typed is taken back before the AI is stopped");
  assert.equal(composerAction(true, undefined), "cancel");
  const esc = { key: "Escape", shiftKey: false, isComposing: false, keyCode: 27 };
  assert.equal(composerKey(esc, true), "stop");
  assert.equal(composerKey(esc, false), "none", "words in the field: Esc is not a stop");
  assert.equal(composerKey(esc), "none", "a card's words field never stops");
  assert.equal(composerKey({ ...esc, isComposing: true }, true), "none", "the IME's Esc");
});

test("the stop key is the CLI's own interrupt (Esc for Claude Code and Codex 0.172), typed only out of copy mode and never over a question", async () => {
  const run = async (asks: boolean[], leave?: () => Promise<boolean>) => {
    const pressed: string[] = [];
    const how = await chatStop(leave, { asking: () => asks.shift() ?? false, working: () => true, press: (key) => pressed.push(key) });
    return { how, pressed };
  };
  assert.deepEqual(await run([false, false]), { how: "stopped", pressed: ["\x1b"] });
  assert.deepEqual(await run([true], () => assert.fail("left copy mode for a question")), { how: "asking", pressed: [] });
  assert.deepEqual(await run([false], async () => false), { how: "notSent", pressed: [] }, "still in copy mode: Esc would only leave it");
  assert.deepEqual(await run([false, true], async () => true), { how: "asking", pressed: [] }, "a question came up while copy mode was left");
});

test("a line taken back before its first key is never typed; once typed it is too late to take back", async () => {
  const typed: string[] = [];
  let wanted = true;
  let out!: () => void;
  const left = new Promise<boolean>((done) => (out = () => done(true)));
  const line = chatLine(() => left, (entered) => (typed.push("go on"), entered("sent"), true), () => wanted);
  wanted = false;
  out();
  assert.equal(await line, "notSent");
  assert.equal(typed.length, 0);
  // With nothing to wait for, `typing` is asked before chatLine returns: chat-view's sendLine draws a local line as on its way.
  let asked = false;
  const local = chatLine(undefined, (entered) => (typed.push("go on"), entered("sent"), true), () => (asked = true));
  assert.equal(asked, true);
  assert.equal(await local, "sent");
  assert.deepEqual(typed, ["go on"]);
});

test("the lamp lit past a turn's end is no work to stop: the button sends, and a stop then types no Esc", async () => {
  // The lamp stays "working" 3 s after the last output (pet.ts QUIET_MS) while the screen shows the prompt at rest.
  assert.equal(composerAction(false, liveLine(fixture("claude-idle.txt"))), "send");
  const pressed: string[] = [];
  assert.equal(await chatStop(undefined, { asking: () => false, working: () => false, press: (key) => pressed.push(key) }), "idle");
  assert.deepEqual(pressed, [], "the turn ended between the button and the press: read again, nothing typed");
});

test("a stop waits for the CLI's working line to go, gives up when it stays, and ends when the line comes back", () => {
  const asked = { asked: true, over: false, at: 1000 };
  assert.deepEqual(stopState(asked, true, 2000), { asked: true, over: false }, "the Esc on its way");
  assert.deepEqual(stopState(asked, false, 2500), { asked: false, over: true, ended: true }, "the line went: 멈췄어요, its turn's lines let go");
  assert.deepEqual(stopState(asked, true, 1000 + STOP_WAIT_MS + 1), { asked: false, over: false, failed: true }, "the CLI took no Esc: said, and a stop can be pressed again");
  assert.deepEqual(stopState({ asked: false, over: true, at: 1000 }, false, 9000), { asked: false, over: true });
  assert.deepEqual(stopState({ asked: false, over: true, at: 1000 }, true, 9000), { asked: false, over: false }, "at work again: the end mark goes");
});

test("멈췄어요 goes under the row the record cut short, or at the end once a stop pressed here ended the work and the record marks no row", () => {
  const prompt: ChatRow = { kind: "user", at: 1, text: "go" };
  const answer: ChatRow = { kind: "agent", at: 2, text: "half", cancelled: true };
  const none = new Set<string>();
  assert.equal(stoppedEnd([prompt, answer], true, none), false, "the answer's own row says it");
  assert.equal(stoppedEnd([{ kind: "agent", at: 0, text: "earlier" }], true, none), true, "stopped before its first word: the record dropped that prompt");
  assert.equal(stoppedEnd([prompt], false, none), false, "no stop pressed, or the work not over yet: nothing invented");
  // An earlier stop's row, marked before this press, is not this stop's: the prompt dropped after it still gets the end mark.
  assert.equal(stoppedEnd([prompt, answer], true, cutRows([prompt, answer])), true);
  assert.deepEqual([...cutRows([prompt, answer, { kind: "work", at: 3, steps: [], cancelled: true }])], ["agent:2", "work:3"]);
});

test("a chat moved to another AI shows none of that AI's older talk, and says it is starting while a handoff is on its way", () => {
  const old = { ok: true as const, workflow: { model: "gpt-6.1-sol", events: [{ kind: "prompt" as const, at: 50, text: "an older talk" }] } };
  const fresh = { ok: true as const, workflow: { events: [{ kind: "prompt" as const, at: 50, text: "an older talk" }, { kind: "prompt" as const, at: 120, text: "handed over" }] } };
  const move = { to: "codex" as const, at: 100, up: true, resume: false, typed: true };
  assert.deepEqual(readAfterSwitch(move, old, 200), { read: { ok: false, reason: "no_transcript", why: "starting" }, done: false });
  assert.deepEqual(readAfterSwitch({ ...move, typed: false }, old, 200), { read: { ok: true, workflow: { events: [] } }, done: false }, "nothing handed over: an empty talk");
  assert.deepEqual(readAfterSwitch(move, fresh, 200), { read: fresh, done: true }, "the new talk is written");
  assert.deepEqual(readAfterSwitch(move, old, 100 + 120_001), { read: old, done: true }, "given up on: another PC's clock may be behind");
});

test("a chat that goes back to an AI's own talk shows it at once, with a picked model until a turn names one", () => {
  const read = { ok: true as const, workflow: { model: "gpt-6.1-sol", events: [{ kind: "prompt" as const, at: 50, text: "its own talk" }] } };
  const move = { to: "codex" as const, at: 100, up: true, resume: true, typed: false };
  assert.deepEqual(readAfterSwitch(move, read, 200), { read, done: true });
  assert.deepEqual(readAfterSwitch({ ...move, model: "gpt-6.2-sol" }, read, 200), { read: { ok: true, workflow: { ...read.workflow, model: "gpt-6.2-sol" } }, done: false });
  const turned = { ok: true as const, workflow: { model: "gpt-6.2-sol", events: [...read.workflow.events, { kind: "prompt" as const, at: 150, text: "next" }] } };
  assert.deepEqual(readAfterSwitch({ ...move, model: "gpt-6.2-sol" }, turned, 200), { read: turned, done: true });
});

import { takeOverWhenFree } from "./chat-view.ts";

test("Claude's talk taken up goes in only once nobody types and no menu is up, else a note with 다시 시도", async () => {
  let clock = 0;
  const sleep = async (ms: number) => void (clock += ms);
  const now = () => clock;
  const run = async (busy: () => boolean, more: { gone?: () => boolean; sends?: boolean } = {}) => {
    const done: string[] = [];
    const step = await takeOverWhenFree({
      busy,
      gone: more.gone ?? (() => false),
      send: () => (done.push("sent"), more.sends ?? true),
      held: () => void done.push("note"),
      blocked: () => void done.push("blocked"),
    }, 1000, sleep, now);
    return [step, ...done];
  };
  assert.deepEqual(await run(() => false), ["go", "sent"]);
  clock = 0;
  // The person typing in the terminal (keys in the last 3 s, or words on its prompt), or a menu up: it waits them out.
  assert.deepEqual(await run(() => clock < 600), ["go", "sent"]);
  clock = 0;
  assert.deepEqual(await run(() => true), ["late", "note"], "past the wait: a note, never onto their line");
  assert.deepEqual(await run(() => true, { gone: () => true }), ["gone"], "the session moved to another AI");
  clock = 0;
  // A menu came up between the last look and the paste: send() says no.
  assert.deepEqual(await run(() => false, { sends: false }), ["go", "sent", "blocked"]);
});

test("a screen-taking slash command is one alone, of that AI's: with words after it, or another AI's, it is a line", () => {
  assert.equal(takesScreen("claude", "/plugin"), true);
  assert.equal(takesScreen("claude", "  /Resume "), true);
  assert.equal(takesScreen("claude", "/model sonnet"), false, "a model named switches in place");
  for (const line of ["/config theme=dark", "/mcp reconnect x", "/resume x"]) assert.equal(takesScreen("claude", line), false, line);
  assert.equal(takesScreen("claude", "/compact"), false, "it only works");
  assert.equal(takesScreen("claude", "/plugins:do-thing"), false, "a plugin's command");
  assert.equal(takesScreen("codex", "/plugins"), true);
  assert.equal(takesScreen("codex", "/plugin"), false, "Claude's name, not Codex's");
  assert.equal(takesScreen(undefined, "/resume"), false);
  assert.equal(takesScreen("grok", "/resume"), false);
});

import { chatCommand, limitRows, statusRows } from "./chat-view.ts";
test("/model and /resume alone are the chat's own; with words, a file, or an AI with no list, they go as typed", () => {
  assert.equal(chatCommand("claude", "/model"), "model");
  assert.equal(chatCommand("grok", "  /MODEL "), "model", "any AI the chip has");
  assert.equal(chatCommand(undefined, "/model"), undefined);
  assert.equal(chatCommand("claude", "/resume"), "resume");
  assert.equal(chatCommand("codex", " /Resume  "), "resume");
  assert.equal(chatCommand("grok", "/resume"), undefined, "its past conversations are not listed");
  assert.equal(chatCommand("claude", "/resume 1234"), undefined);
  assert.equal(chatCommand("claude", "/model sonnet"), undefined);
  assert.equal(chatCommand("claude", "/models"), undefined);
  assert.equal(chatCommand("claude", "/resume", 1), undefined, "a file with it");
  assert.equal(chatCommand("claude", " /MCP "), "mcp");
  assert.equal(chatCommand("codex", "/mcp"), undefined, "Codex's goes as before");
  assert.equal(chatCommand("claude", "/mcp reconnect lepons"), undefined);
  assert.equal(chatCommand("claude", "/mcp", 1), undefined);
  assert.equal(chatCommand("claude", "/rewind"), "rewind");
  assert.equal(chatCommand("codex", "/rewind"), undefined, "Claude's only");
  assert.equal(chatCommand("claude", "/rewind to the start"), undefined);
  assert.equal(chatCommand("claude", "/rewind", 1), undefined);
});

test("Claude's /config, /status, /permissions, /agents and /hooks alone are the chat's own; Codex keeps only /status", () => {
  const claude: Array<[string, string]> = [["/config", "config"], [" /Settings ", "config"], ["/status", "status"], ["/usage", "status"], ["/cost", "status"], ["/permissions", "permissions"], ["/allowed-tools", "permissions"], ["/agents", "agents"], ["/hooks", "hooks"]];
  for (const [line, own] of claude) assert.equal(chatCommand("claude", line), own, line);
  assert.equal(chatCommand("codex", "/status"), "status");
  for (const line of ["/config", "/usage", "/permissions", "/agents", "/hooks"]) assert.equal(chatCommand("codex", line), undefined, line);
  assert.equal(chatCommand("claude", "/stats"), undefined, "its Stats tab is not ours");
  assert.equal(chatCommand("claude", "/config theme=dark"), undefined);
  assert.equal(chatCommand("claude", "/status", 1), undefined);
  assert.equal(chatCommand("grok", "/status"), undefined);
});

test("statusRows says what is known, in order, and the conversation by its short id", () => {
  setLocale("ko");
  const facts = { account: "회사", version: "2.1.347", pc: "이 PC", folder: "C:/w/app", windows: [] };
  const rows = statusRows(facts, "opus", "/h/.claude/projects/x/0b9c1d2e-1111-2222-3333-444455556666.jsonl");
  assert.deepEqual(rows.map((row) => row.name), ["chat.status.account", "chat.status.model", "chat.status.version", "chat.status.where", "chat.status.session"].map((key) => t(key)));
  assert.equal(rows[3]!.value, "이 PC · C:/w/app");
  assert.equal(rows[4]!.value, "0b9c1d2e");
  assert.deepEqual(statusRows({ pc: "맥북", folder: "/a", windows: [] }, undefined, undefined).map((row) => row.name), [t("chat.status.where")]);
  assert.match(limitRows([{ label: "5h", usedPercent: 91.6, resetsAt: 1797320000 }])[0]!, /^5h 92%/);
  assert.equal(limitRows([{ label: "7d", usedPercent: 3 }])[0], t("chat.status.windowNoReset", { label: "7d", used: 3 }));
});

import { agentRows, hookRows } from "./chat-view.ts";
test("agentRows: each subagent by name, where it applies and its model, its description on hover", () => {
  setLocale("ko");
  const rows = agentRows([{ scope: "project", name: "code-reviewer", description: "Reviews code", model: "sonnet" }, { scope: "user", name: "researcher", description: "Finds sources" }]);
  assert.deepEqual(rows, [
    { name: "code-reviewer", note: "이 프로젝트 · sonnet", title: "Reviews code" },
    { name: "researcher", note: "모든 프로젝트", title: "Finds sources" },
  ]);
});

test("hookRows: every hook of each file that parses, in file order; one row for a file with a JSON error", () => {
  setLocale("ko");
  const rules = { allow: [], ask: [], deny: [] };
  const view = {
    files: [
      { scope: "user" as const, path: "~/.claude/settings.json", state: "ok" as const, rules, hooks: [{ event: "PreToolUse", matcher: "Bash", what: "./lint.sh" }, { event: "Stop", what: "notify-send done" }] },
      { scope: "project" as const, path: ".claude/settings.json", state: "absent" as const, rules, hooks: [] },
      { scope: "local" as const, path: ".claude/settings.local.json", state: "unparsable" as const, rules, hooks: [] },
    ],
    config: { defaultMode: {}, autoCompact: {}, outputStyle: {}, language: {} },
    hooksOff: false,
  };
  assert.deepEqual(hookRows(view), [
    { name: "PreToolUse · Bash", note: "내 설정 · 모든 프로젝트 · ./lint.sh" },
    { name: "Stop", note: "내 설정 · 모든 프로젝트 · notify-send done" },
    { name: t("chat.rules.unparsable"), note: t("chat.scope.local") },
  ]);
  assert.deepEqual(hookRows({ ...view, files: [view.files[1]!] }), [], "an absent file has no rows");
  assert.deepEqual(hookRows({ ...view, files: [{ ...view.files[1]!, state: "unreadable" as const }] }), [{ name: t("chat.mcpUnread"), note: t("chat.scope.project") }], "a file not read says so, not \"none\"");
});

import { resumable } from "./chat-view.ts";
test("a chat's /resume lists its AI's past conversations, not the one it reads now", () => {
  const a = "11111111-1111-4111-8111-111111111111";
  const b = "22222222-2222-4222-8222-222222222222";
  const found = [{ agent: "claude" as const, id: a, title: "", at: 2 }, { agent: "claude" as const, id: b, title: "", at: 1 }, { agent: "codex" as const, id: b, title: "", at: 1 }];
  assert.deepEqual(resumable(found, "claude", `/home/u/.claude/projects/x/${a}.jsonl`).map((past) => past.id), [b]);
  assert.deepEqual(resumable(found, "claude").map((past) => past.id), [a, b], "no record known: all of its");
  assert.deepEqual(resumable(found, "codex", `/home/u/.codex/sessions/rollout-2026-12-14T10-00-00-${b}.jsonl`), []);
});

test("the prompt is back when the screen's last line shares a part with its footer before; a dialog's hints share none", () => {
  // Captured from Claude Code 2.1.334 and Codex 0.172.0 under a pty: the footer before, a dialog's last line, after Esc.
  const claude = bottomLine(["────", "❯ ", "────", "  ⏵⏵ don't ask on (shift+tab to cycle) · ← 7 agents                             ◐ medium · /effort"]);
  assert.equal(claude, "⏵⏵ don't ask on (shift+tab to cycle) · ← # agents", "the tip at the right is left out, a count is #");
  for (const dialog of [
    "  ↑/↓ to navigate · ←/→ to switch · Space to toggle · / to search · Enter to select · Esc to close  ",
    "  Ctrl+A to show all projects · Ctrl+B to only show current branch · Esc to close",
    "  ←/→ to switch · Esc to close",
    "  s to use this session only · Enter to save · Esc to cancel",
    "  ↓ to navigate · ↑ to switch tabs · Esc to go back",
    "  ↓ to navigate · ←/→ to switch · / to search · Esc to close",
  ])assert.equal(promptBack(bottomLine(["Select", dialog]), claude), false, dialog);
  assert.equal(promptBack(bottomLine(["❯ ", "────", "  ⏵⏵ don't ask on (shift+tab to cycle) · ← 7 agents"]), claude), true);
  assert.equal(promptBack(bottomLine(["  ⏵⏵ don't ask on (shift+tab to cycle) · esc to interrupt · ← 7 agents"]), claude), true, "working after a pick");
  const codex = bottomLine(["› Ask Codex to do anything", "  ← for agents · ? for shortcuts                                          ⚠ 6 warnings · f2 to view"]);
  assert.equal(codex, "← for agents · ? for shortcuts");
  assert.equal(promptBack(bottomLine(["› 4. GPT-6.1-Sol (current)", "  enter select · esc back"]), codex), false);
  assert.equal(promptBack(bottomLine(["› Ask Codex to do anything", "  ? for shortcuts"]), codex), true, "its footer just after it starts");
  assert.equal(promptBack("", ""), false);
  assert.equal(promptBack("? for shortcuts", "esc to interrupt"), true, "sent while it worked, done by the time the dialog closed");
  assert.equal(promptBack("⏵⏵ accept edits on (shift+tab to cycle)", ""), true, "nothing read before");
});

test("leaveTakenScreen: back only once the screen changed and the prompt is there again", () => {
  const closed = { menuNow: false, quietMs: 2000, changed: true, promptBack: true };
  assert.equal(leaveTakenScreen(closed), true);
  assert.equal(leaveTakenScreen({ ...closed, promptBack: false }), false, "still in the dialog, whatever it shows");
  assert.equal(leaveTakenScreen({ ...closed, menuNow: true }), false);
  assert.equal(leaveTakenScreen({ ...closed, quietMs: 800 }), false, "a key just now");
  assert.equal(leaveTakenScreen({ ...closed, changed: false }), false, "a picker that keeps the footer: stays, however long");
});

test("대화로 돌아가기 over a panel still open: Esc only on two looks at the panel, never over a question, each after the last showed", () => {
  const footer = bottomLine(["❯ ", "  ⏵⏵ don't ask on (shift+tab to cycle) · ← 7 agents"]);
  const prompt = ["❯ ", "  ⏵⏵ don't ask on (shift+tab to cycle) · ← 7 agents"];
  const config = ["Settings", "  ↑/↓ to navigate · Enter to select · Esc to close"];
  const subMenu = ["Theme", "  Enter to save · Esc to cancel"];
  // As main's leaveForChat: a look each PANEL_LOOK_MS, `screens` one per look (the last kept after), `asking`: a question on screen at that look.
  const run = (screens: string[][], asking = (_look: number) => false) => {
    let state = panelClose(0);
    const escAt: number[] = [];
    for (let look = 0, now = 0; look < 1000; look++, now += PANEL_LOOK_MS) {
      const screen = screens[Math.min(look, screens.length - 1)]!;
      const { step, next } = closePanelStep(state, { screen: screen.join("\n"), prompt: promptBack(bottomLine(screen), footer), asking: asking(look) }, now);
      state = next;
      if (step === "escape") escAt.push(now);
      if (step === "back" || step === "giveUp") return { step, escapes: escAt.length, escAt, now };
    }
    throw new Error("never ended");
  };
  assert.deepEqual(run([prompt]), { step: "back", escapes: 0, escAt: [], now: 0 }, "the prompt shows: back at once, no key, as before");
  assert.equal(run([config, prompt]).escapes, 0, "one look at no prompt (a redraw caught half done) is no panel");
  assert.deepEqual(run([config, config, prompt]).escAt, [PANEL_LOOK_MS], "its Esc on the 2nd look in a row");
  assert.deepEqual(run([config], () => true), { step: "back", escapes: 0, escAt: [], now: 0 }, "a question on screen: no Esc ever, the chat's card has it");
  const asked = run([config, config, subMenu], (look) => look >= 2);
  assert.deepEqual([asked.step, asked.escapes], ["back", 1], "nor after one, once a question comes up");
  const slow = run([config, config]);
  assert.deepEqual([slow.step, slow.escapes], ["giveUp", 1], "the screen never changed after the Esc: no 2nd, waited out");
  assert.ok(slow.now >= PANEL_GIVE_UP_MS);
  const sub = run([subMenu, subMenu, config, config, config, config, config, config, config, prompt]);
  assert.deepEqual([sub.step, sub.escapes], ["back", 2], "/config's sub-menu takes an Esc of its own");
  assert.ok(sub.escAt[1]! - sub.escAt[0]! > ESC_CLEAR_MS, "never two Escs close enough to be Claude's Esc Esc at a prompt");
  const stuck = run(Array.from({ length: 60 }, (_, look) => [`Panel ${look}`, "  Esc to close"]));
  assert.deepEqual([stuck.step, stuck.escapes], ["giveUp", PANEL_ESCAPES], "never a 4th Esc");
  const codex = bottomLine(["› Ask Codex to do anything", "  ? for shortcuts"]);
  const picker = { screen: "picker", prompt: promptBack(bottomLine(["› 4. GPT-6.1-Sol", "  enter select · esc back"]), codex), asking: false };
  assert.equal(closePanelStep(closePanelStep(panelClose(0), picker, 0).next, picker, PANEL_LOOK_MS).step, "escape", "Codex's panel too");
  assert.equal(PANEL_ESCAPES, 3);
  assert.ok(PANEL_LOOK_MS >= 150 && PANEL_LOOK_MS <= 300);
});
import { ESC_CLEAR_MS, escClears, historyCaret, historyKey, historyRows, historyStep, promptHistory, restoredLine, restoredOut, restoredPrompt } from "./chat-view.ts";
import { chatKey } from "./tmux-bar.ts";

test("after a stop, a prompt row holding the start of the line sent is that line put back; any other is the person's", () => {
  const sent = "fix the login bug and\n  add a test for it";
  assert.equal(restoredPrompt("fix the login bug and add a", sent), true, "wrapped: the row holds its start");
  assert.equal(restoredPrompt("fix   the login", sent), true, "spaces collapsed");
  assert.equal(restoredPrompt("fix the login bug and add a test for it", sent), true, "the whole of it");
  assert.equal(restoredPrompt("hi   ", " hi"), true, "the same words");
  assert.equal(restoredPrompt("okay now refactor the parser", "ok"), false, "more than was sent: the person's words after it");
  assert.equal(restoredPrompt("[Pasted text #1 +12 lines]", "a\nlong\npaste"), true, "Claude's placeholder for a paste: the line went in as one");
  assert.equal(restoredPrompt("[Pasted text #3]", "x"), false, "a one-line chat line is never a paste placeholder: that one is someone else's paste");
  assert.equal(restoredPrompt("[Pasted text #1 +2 lines] and more", "x"), false, "words beside it are the person's");
  assert.equal(restoredPrompt("fix the logout", sent), false, "the person's own words");
  assert.equal(restoredPrompt("", sent), false, "an empty prompt");
  assert.equal(restoredPrompt(undefined, sent), false, "no prompt on screen");
  assert.equal(restoredPrompt("anything", "  "), false, "nothing sent");
});

test("after a stop, the line put back is found among the chat's and the phone's lines sent lately; the person's own words match none", () => {
  const lines = ["fix the login bug", "그리고 테스트도 추가해 줘"];
  assert.equal(restoredLine("그리고 테스트도", lines), "그리고 테스트도 추가해 줘", "a phone line Claude put back after the phone's stop");
  assert.equal(restoredLine("fix the login", lines), "fix the login bug");
  assert.equal(restoredLine("fix the logout page", lines), undefined, "the person's own words");
  assert.equal(restoredLine("", lines), undefined, "an empty prompt");
  assert.equal(restoredLine("anything", []), undefined, "nothing sent");
});

test("the ↑ history: the record's prompts newest first, then lines sent from here not in it yet, none twice in a row; a cleared draft in its place", () => {
  const prompts = [{ at: 10, text: "one" }, { at: 20, text: "two" }, { at: 30, text: "two" }];
  assert.deepEqual(promptHistory(prompts, [], []), ["two", "one"], "the same twice in a row: once");
  assert.deepEqual(promptHistory(prompts, [{ id: 1, text: "three" }], []), ["three", "two", "one"], "a line on its way is the newest");
  assert.deepEqual(promptHistory(prompts, [{ id: 1, text: "two" }], []), ["two", "one"]);
  assert.deepEqual(promptHistory(prompts, [], [{ text: "draft", after: 30, behind: 0 }]), ["draft", "two", "one"], "a draft Esc Esc cleared: the newest then");
  assert.deepEqual(promptHistory(prompts, [{ id: 1, text: "three" }], [{ text: "draft", after: 30, behind: 1 }]), ["draft", "three", "two", "one"], "cleared after a line still on its way");
  assert.deepEqual(promptHistory(prompts, [{ id: 2, text: "three" }], [{ text: "draft", after: 30, behind: 1 }]), ["three", "draft", "two", "one"], "a line sent after the clear");
  assert.deepEqual(promptHistory([...prompts, { at: 40, text: "three" }], [], [{ text: "draft", after: 30, behind: 1 }]), ["three", "draft", "two", "one"], "and once the record has it");
  assert.deepEqual(promptHistory(prompts, [], [{ text: "early", after: 10, behind: 0 }]), ["two", "early", "one"], "between the prompts it came between");
  assert.deepEqual(promptHistory([{ at: 1, text: "  " }], [], []), [], "no words: no entry");
});

test("↑ goes back through the history, ↓ forward, and past the newest gives back the draft", () => {
  assert.equal(historyStep(-1, 2, "older"), 0);
  assert.equal(historyStep(0, 2, "older"), 1);
  assert.equal(historyStep(1, 2, "older"), undefined, "the oldest: stays");
  assert.equal(historyStep(1, 2, "newer"), 0);
  assert.equal(historyStep(0, 2, "newer"), -1, "the draft back");
  assert.equal(historyStep(-1, 2, "newer"), undefined, "on the draft: the caret's own move");
  assert.equal(historyStep(-1, 0, "older"), undefined, "no history");
});

test("↑ on the first line recalls (or takes back lines still queued), ↓ on the last goes forward; never with a modifier or an IME", () => {
  const up = { key: "ArrowUp", shiftKey: false, isComposing: false };
  const down = { ...up, key: "ArrowDown" };
  const one = { first: true, last: true };
  assert.equal(historyKey(up, one, false), "older");
  assert.equal(historyKey(up, one, true), "back", "a line still queued: taken back, as Claude Code's ↑ edits a queued message");
  assert.equal(historyKey(up, { first: false, last: true }, false), undefined, "the caret's own move to the line above");
  assert.equal(historyKey(down, one, true), "newer");
  assert.equal(historyKey(down, { first: true, last: false }, false), undefined);
  assert.equal(historyKey({ ...up, isComposing: true }, one, false), undefined, "the IME's");
  assert.equal(historyKey({ ...up, keyCode: 229 }, one, false), undefined, "the IME's");
  assert.equal(historyKey({ ...up, shiftKey: true }, one, false), undefined, "a selection");
  assert.equal(historyKey({ ...up, ctrlKey: true }, one, false), undefined);
  assert.equal(historyKey({ ...up, key: "Enter" }, one, false), undefined);
});

test("a second Esc soon after the first clears the composer", () => {
  assert.equal(escClears(1000, 1000 + ESC_CLEAR_MS), true);
  assert.equal(escClears(1000, 1001 + ESC_CLEAR_MS), false, "too late: a first Esc again");
  assert.equal(escClears(-Infinity, 5), false, "no Esc before");
});

test("Ctrl+R lists the history entries holding the composer's words, any case, newest first; a pick is the entry whole", () => {
  const history = ["Fix the bug", "add tests\nfor login", "fix later"];
  assert.deepEqual(historyRows(history, " FIX "), [{ insert: "Fix the bug", label: "Fix the bug" }, { insert: "fix later", label: "fix later" }]);
  assert.deepEqual(historyRows(history, "").map((row) => row.label), ["Fix the bug", "add tests for login", "fix later"], "nothing typed: every one, each on one line");
  assert.deepEqual(historyRows(history, "zzz"), []);
});

test("a key the chat types by itself goes out of copy mode first, never over a question, and only while `may` holds right before it", async () => {
  const run = async (asks: boolean[], may: boolean, leave?: () => Promise<boolean>) => {
    const pressed: string[] = [];
    const ok = await chatKey(leave, { asking: () => asks.shift() ?? false, may: () => may, press: (key) => pressed.push(key) }, "\x03");
    return { ok, pressed };
  };
  assert.deepEqual(await run([false, false], true), { ok: true, pressed: ["\x03"] });
  assert.deepEqual(await run([false, false], false), { ok: false, pressed: [] }, "no longer wanted: nothing typed");
  assert.deepEqual(await run([true], true, () => assert.fail("left copy mode for a question")), { ok: false, pressed: [] });
  assert.deepEqual(await run([false], true, async () => false), { ok: false, pressed: [] }, "still in copy mode");
  assert.deepEqual(await run([false, true], true, async () => true), { ok: false, pressed: [] }, "a question came up meanwhile");
});

test("a put-back line whose Ctrl+C did not go comes out of the composer again, unless the person changed it", () => {
  assert.equal(restoredOut("fix it\nmy draft", "fix it\n"), "my draft");
  assert.equal(restoredOut("fix it", "fix it"), "");
  assert.equal(restoredOut("fix it now\nmy draft", "fix it\n"), "fix it now\nmy draft", "edited: left as it is");
});

test("↑/↓ reach the history from the first or last line; in a text that wraps, only from its very start or end", () => {
  assert.deepEqual(historyCaret("one\ntwo", 2, 2, false), { first: true, last: false });
  assert.deepEqual(historyCaret("one\ntwo", 5, 5, false), { first: false, last: true });
  const long = "a line long enough to wrap in the box";
  assert.deepEqual(historyCaret(long, 5, 5, true), { first: false, last: false }, "the caret's own move to the row above or below");
  assert.deepEqual(historyCaret(long, 0, 0, true), { first: true, last: false });
  assert.deepEqual(historyCaret(long, long.length, long.length, true), { first: false, last: true });
});


test("a Lepons line in the record is a system row, not the person's words", () => {
  assert.deepEqual(chatRows([{ kind: "prompt", at: 1, text: "[레폰스:@리뷰어 답] 괜찮아요" }, { kind: "prompt", at: 2, text: "안녕" }]),
    [{ kind: "lepons", at: 1, line: { kind: "reply", from: "리뷰어", body: "괜찮아요" } }, { kind: "user", at: 2, text: "안녕" }]);
  setLocale("ko");
  assert.equal(leponsLabel({ kind: "reply", from: "리뷰어", body: "" }), "@리뷰어에게서 답이 왔어요");
  assert.equal(leponsLabel({ kind: "answer", body: "" }), "고른 답");
});

test("a Lepons line that opened the session shows without the receiver's preamble", () => {
  const pre = '너는 "a" 봇이다. 먼저 x를 읽는다.';
  const [row] = chatRows([{ kind: "prompt", at: 1, text: `[레폰스:첫 대화] 인사해 ${pre}` }]);
  assert.deepEqual(row, { kind: "lepons", at: 1, line: { kind: "first", body: "인사해" } });
  assert.equal(chatRows([{ kind: "prompt", at: 1, text: "[레폰스모] hi" }])[0]!.kind, "user");
  assert.deepEqual(chatRows([{ kind: "prompt", at: 1, text: '[레폰스:@b 답] 그건 너는 "x"라고 했어요' }])[0], { kind: "lepons", at: 1, line: { kind: "reply", from: "b", body: '그건 너는 "x"라고 했어요' } });
  const twice = `${pre} 너는 "b" 봇이다. 끝.`;
  assert.deepEqual(chatRows([{ kind: "prompt", at: 1, text: twice }])[0], { kind: "lepons", at: 1, line: { kind: "preamble", body: twice } }, "a preamble line is never cut");
  const quoted = '그건 너는 "a" 봇이다. 라고 했어요';
  assert.deepEqual(chatRows([{ kind: "prompt", at: 1, text: `[레폰스:@b 답] ${quoted} ${pre}` }])[0], { kind: "lepons", at: 1, line: { kind: "reply", from: "b", body: quoted } }, "only the last opener is the receiver's");
});

test("a turn a Lepons line began still stops an unfinished subagent and still counts for the model pick", () => {
  const rows = chatRows([
    { kind: "prompt", at: 1, text: "go" },
    { kind: "subagent", at: 2, description: "old", instructions: "" },
    { kind: "prompt", at: 4, text: "[레폰스:@b 답] ok" },
  ]);
  assert.equal(subState(rows, 1, false), "stopped");
  const turn = chatRows([{ kind: "prompt", at: 120, text: "[레폰스:@b 답] ok" }, { kind: "note", at: 130, text: "done" }]);
  const pick = { kind: "claude" as const, name: "sonnet", at: 100 };
  assert.notEqual(pickNow(pick, "claude-opus-5-5", turn, 1000), pick, "its answer is noted");
});

test("extras go between rows by time, after a row of the same time", () => {
  assert.deepEqual(interleave([{ at: 1, n: "a" }, { at: 3, n: "b" }], [{ at: 3, n: "x" }, { at: 0, n: "y" }]).map((r) => r.n), ["y", "a", "b", "x"]);
});

test("an extra with no real time is left out, and the rest still go in order", () => {
  const extras = [{ at: 2, n: "x" }, { at: Number.NaN, n: "bad" }, { at: 0, n: "y" }, { at: Infinity, n: "far" }];
  assert.deepEqual(interleave([{ at: 1, n: "a" }, { at: 3, n: "b" }], extras).map((r) => r.n), ["y", "a", "x", "b"]);
});

test("only a bot chat (beforeSend) takes the mention note off; an ordinary chat keeps note-shaped words", () => {
  const typed = 'see (@a is the bot "A"; reach it with message_bot.)';
  assert.equal(unnoteFor({})(typed), typed);
  assert.equal(unnoteFor({ beforeSend: (text) => text })(typed), "see");
});
