import { test } from "node:test";
import assert from "node:assert/strict";

import { clearsSelection, ctrlCDoes, firstDragX, handsOver, reportedY, reportsDrags } from "./term-drag.ts";

// 80 columns of 10px, 20 rows of 20px: x 100-900, y 100-500, the last row 480-500.
const box = { left: 100, right: 900, top: 100, bottom: 500 };
const over = (mode: string, press: [number, number], at: [number, number]) =>
  handsOver(mode, { x: press[0], y: press[1] }, { x: at[0], y: at[1] }, box, 80, 20);

test("a drag goes to the program only a full row past the top or bottom, having moved a cell", () => {
  assert.equal(over("drag", [500, 300], [500, 79]), true);
  assert.equal(over("any", [500, 490], [500, 520]), true);
  // A row's height is the line: a few px past the last row is still the terminal's selection.
  assert.equal(over("any", [500, 490], [500, 503]), false);
  assert.equal(over("any", [500, 490], [500, 519]), false);
  assert.equal(over("any", [500, 110], [500, 81]), false);
});

test("one or two words picked on the last line, the hand ending a few px under it, stay the terminal's to copy", () => {
  // A word dragged along the last row, let go 4 px below the text.
  assert.equal(over("any", [300, 490], [340, 504]), false);
  // Two words, the hand drifting down to 15 px below.
  assert.equal(over("any", [300, 490], [390, 515]), false);
  // Anywhere else on the screen too.
  assert.equal(over("any", [300, 200], [390, 205]), false);
  // Ctrl+C then copies what xterm selected, and lets it go.
  assert.equal(ctrlCDoes("hello world", true, Infinity), "copy");
  assert.equal(ctrlCDoes("hello", true, 100), "copy");
});

test("a slip of a click is never a drag, and leaves Ctrl+C an interrupt", () => {
  // 3 px down from the last row's foot: neither a row out nor a cell moved.
  assert.equal(over("any", [500, 498], [501, 501]), false);
  // Its press was not handed over: nothing to swallow.
  assert.equal(ctrlCDoes("", true, Infinity), "pass");
});

test("Ctrl+C copies only what has something in it, and is swallowed only just after a drag the program took", () => {
  // Blank cells selected: the clipboard stays as it was, and Ctrl+C interrupts.
  assert.equal(ctrlCDoes("   \n  ", true, Infinity), "pass");
  // The program copied a handed-over drag itself: the Ctrl+C habit brings next does not interrupt it, for a second.
  assert.equal(ctrlCDoes("", true, 300), "swallow");
  assert.equal(ctrlCDoes("", true, 1200), "pass");
  // Cmd+C on a Mac never interrupts: nothing to swallow.
  assert.equal(ctrlCDoes("", false, 300), "pass");
  assert.equal(ctrlCDoes("text", false, Infinity), "copy");
});

test("typing lets go of a selection left behind; moving, copying and extending it do not", () => {
  const key = (key: string, more: Partial<KeyboardEvent> = {}) =>
    clearsSelection({ type: "keydown", key, keyCode: 0, ctrlKey: false, metaKey: false, altKey: false, ...more });
  for (const typed of ["a", "A", " ", "1", "ㅎ", "Enter", "Backspace"]) assert.equal(key(typed), true, typed);
  // Korean while the IME composes: keydown reads "Process", keyCode 229.
  assert.equal(key("Process", { keyCode: 229 }), true);
  assert.equal(key("Unidentified", { keyCode: 229 }), true);
  for (const kept of ["Shift", "Control", "Alt", "Meta", "ArrowLeft", "ArrowUp", "PageUp", "Escape", "Tab", "F5"]) assert.equal(key(kept), false, kept);
  assert.equal(key("ArrowRight", { shiftKey: true }), false);
  assert.equal(key("c", { ctrlKey: true }), false);
  assert.equal(key("c", { metaKey: true }), false);
  assert.equal(key("v", { altKey: true }), false);
  assert.equal(clearsSelection({ type: "keyup", key: "a", keyCode: 65, ctrlKey: false, metaKey: false, altKey: false }), false);
});

test("only a program that is told about drags can take one", () => {
  for (const mode of ["none", "x10", "vt200"]) {
    assert.equal(reportsDrags(mode), false);
    assert.equal(over(mode, [500, 300], [500, 0]), false);
  }
  assert.equal(reportsDrags("drag"), true);
  assert.equal(reportsDrags("any"), true);
});

test("a handed-over drag stays off the last row, tmux's status line", () => {
  // 20 rows of 20px: the last row starts at 480.
  assert.equal(reportedY(300, 100, 500, 20), 300);
  assert.equal(reportedY(478, 100, 500, 20), 478);
  assert.equal(Math.floor((reportedY(490, 100, 500, 20) - 100) / 20), 18);
  assert.equal(Math.floor((reportedY(900, 100, 500, 20) - 100) / 20), 18);
  assert.equal(reportedY(50, 100, 500, 20), 50);
});

// Lepons' tmux sessions have no status line: the last row is the pane's, where
// tmux scrolls down under a drag, so a drag past the bottom is held in it.
test("with no status line a handed-over drag reaches the last row, never past it", () => {
  assert.equal(Math.floor((reportedY(490, 100, 500, 20, 0) - 100) / 20), 19);
  assert.equal(Math.floor((reportedY(900, 100, 500, 20, 0) - 100) / 20), 19);
  assert.equal(reportedY(300, 100, 500, 20, 0), 300);
});

test("the first drag lands in another cell, whatever whole pixel it is cut to, and stays on the screen", () => {
  const cellOf = (x: number) => Math.floor((x - 100) / 10);
  for (const x of [100, 105, 109, 490, 500, 890, 899]) {
    const moved = Math.trunc(firstDragX(x, 100, 900, 80));
    assert.notEqual(cellOf(moved), cellOf(x));
    assert.ok(moved >= 100 && moved < 900);
  }
});
