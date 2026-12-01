import { test } from "node:test";
import assert from "node:assert/strict";

import { canSplit, dragSizes, MIN_COLS, MIN_DRAG_PX, paneFits, splitOrder } from "./pane-size.ts";

// Cascadia Mono at 13px is about 8 × 17.
const W = 8;
const H = 17;

test("a 1080p window at 125% scaling (1536 CSS px) gets four panes", () => {
  // The terminal area beside the rail: about 1290 × 830.
  assert.equal(canSplit(1290, 830, W, H, "row"), true);
  assert.equal(canSplit(1290, 830, W, H, "column"), true);
  // Each half splits once more the other way, not again the same way.
  assert.equal(canSplit(630, 818, W, H, "column"), true);
  assert.equal(canSplit(630, 818, W, H, "row"), false);
  assert.equal(canSplit(630, 394, W, H, "column"), false);
});

test("only the split's own direction is measured", () => {
  // Wide and short: side by side is fine, stacked is not.
  assert.equal(canSplit(2400, 400, W, H, "row"), true);
  assert.equal(canSplit(2400, 400, W, H, "column"), false);
});

test("the edge is 40 columns by 15 rows", () => {
  assert.equal(MIN_COLS, 40);
  assert.equal(paneFits(40 * W + 28, 15 * H + 58, W, H), true);
  assert.equal(paneFits(40 * W + 27, 15 * H + 58, W, H), false);
  assert.equal(paneFits(40 * W + 28, 15 * H + 57, W, H), false);
});

test("a 1080 px portrait monitor splits side by side with the folder list open", () => {
  // 1080 less the 244 px list and its borders: about 826 × 1800.
  assert.equal(canSplit(826, 1800, W, H, "row"), true);
  // Three side by side still need the list folded.
  assert.equal(canSplit(826, 1800, W, H, "row", 3), false);
  // Stacked, three fit easily.
  assert.equal(canSplit(826, 1800, W, H, "column", 3), true);
});

test("stacking measures height only: the folder list's width never decides it", () => {
  // 1080x1920 at 175% with the list open: panes 373 px wide. They stack three high; folding the list changes nothing.
  assert.equal(canSplit(373, 1028, W, H, "column", 3), true);
  assert.equal(canSplit(575, 1028, W, H, "column", 3), true);
  // Too short is still too short.
  assert.equal(canSplit(373, 1028, W, H, "column", 5), false);
  // Side by side measures width only, likewise.
  assert.equal(canSplit(900, 200, W, H, "row"), true);
});

test("a bigger font needs a bigger pane", () => {
  assert.equal(canSplit(1290, 830, W * 2, H, "row"), false);
});

test("a 24-inch 1080p screen at 100% fits four panes side by side", () => {
  // The terminal area beside the rail: about 1675 wide.
  assert.equal(canSplit(1675, 1000, W, H, "row", 4), true);
  assert.equal(canSplit(1675, 1000, W, H, "row", 5), false);
});

test("a 24-inch 1080p screen stacks three panes, not four", () => {
  assert.equal(canSplit(1675, 1000, W, H, "column", 3), true);
  assert.equal(canSplit(1675, 1000, W, H, "column", 4), false);
});

// A tall monitor stacks panes; opening a session there used to try only a
// split to the right, too narrow on a portrait screen, so nothing opened.
test("a new pane goes along the longer side first, the other side second", () => {
  assert.deepEqual(splitOrder(800, 1700), ["column", "row"]);
  assert.deepEqual(splitOrder(1300, 800), ["row", "column"]);
  assert.deepEqual(splitOrder(900, 900), ["row", "column"]);
});

test("an area shared the other way counts only each pane's part of it", () => {
  // Two stacked in a short window: side by side fits once one has left, not while both are there.
  assert.equal(canSplit(1144, 576, W, H, "row"), true);
  assert.equal(canSplit(1144, 576, W, H, "row", 2, 2), false);
  // Three stacked, one leaving: the two left take half each.
  assert.equal(canSplit(1144, 900, W, H, "row", 2, 2), true);
  assert.equal(canSplit(700, 900, W, H, "column", 2, 2), false);
});

test("a dragged handle follows the pointer until the other pane is down to its least, on a portrait monitor too", () => {
  // Two stacked panes of 929 px each on a 1080x1920 window, the handle dragged to the window's foot (924 px down).
  const [a, b] = dragSizes(1, 1, 929, 929, 924);
  // The pair keeps its share: no other pane moves.
  assert.equal(a + b, 2);
  // The lower one ends at its least, not at a fifth of a share (164 px there before).
  assert.equal(Math.round((b / (a + b)) * 1858), MIN_DRAG_PX);
  // Short of that, px for px: 300 px down is 300 px more.
  const [c, d] = dragSizes(1, 1, 929, 929, 300);
  assert.equal(Math.round((c / (c + d)) * 1858), 1229);
  // Shares that drifted apart in earlier drags map the same way.
  const [e, f] = dragSizes(2.08777, 0.2, 1694, 164, -1700);
  assert.equal(Math.round((e / (e + f)) * 1858), MIN_DRAG_PX);
  assert.ok(Math.abs(e + f - 2.28777) < 1e-9);
  // A pair smaller than two least panes splits at most down to halves.
  assert.deepEqual(dragSizes(1, 1, 60, 60, 100), [1, 1]);
});

test("side by side, a dragged pane keeps the least it had before: a fifth of a share", () => {
  // Two panes of 640 px with shares 1 and 1: a fifth of a share is 128 px.
  const [a, b] = dragSizes(1, 1, 640, 640, 900, 0.2 * (640 / 1));
  assert.equal(Math.round((b / (a + b)) * 1280), 128);
  // Stacked, MIN_DRAG_PX stays the floor.
  const [c, d] = dragSizes(1, 1, 640, 640, 900);
  assert.equal(Math.round((d / (c + d)) * 1280), MIN_DRAG_PX);
});