import { test } from "node:test";
import assert from "node:assert/strict";

import { gridBlocked, gridOf, gridTree, nextGrid } from "./grid.ts";
import type { PaneLeaf, PaneNode } from "./workspace.ts";

const leaf = (id: string): PaneLeaf => ({ kind: "leaf", id, project: null, tabs: [], active: 0 });
const split = (direction: "row" | "column", children: PaneNode[], sizes = children.map(() => 1)): PaneNode =>
  ({ kind: "split", id: `s-${children.map((child) => child.id).join("")}`, direction, children, sizes });
const ids = (cells: PaneLeaf[]) => cells.map((cell) => cell.id);

test("a lone pane is a 1×1 grid; a row of panes is c×1", () => {
  const a = leaf("a");
  assert.deepEqual(gridOf(a), { cols: 1, rows: 1, cells: [a] });
  const row = gridOf(split("row", [leaf("a"), leaf("b"), leaf("c")]))!;
  assert.deepEqual([row.cols, row.rows, ids(row.cells)], [3, 1, ["a", "b", "c"]]);
  const column = gridOf(split("column", [leaf("a"), leaf("b")]))!;
  assert.deepEqual([column.cols, column.rows], [1, 2]);
});

test("rows of equal length stacked are a grid, whatever their dragged sizes, read row by row", () => {
  const tree = split("column", [split("row", [leaf("a"), leaf("b"), leaf("c")]), split("row", [leaf("d"), leaf("e"), leaf("f")])], [2, 1]);
  const grid = gridOf(tree)!;
  assert.deepEqual([grid.cols, grid.rows, ids(grid.cells)], [3, 2, ["a", "b", "c", "d", "e", "f"]]);
});

test("equal columns side by side (old splits) are a grid too, cells re-read row by row", () => {
  const grid = gridOf(split("row", [split("column", [leaf("a"), leaf("b")]), split("column", [leaf("c"), leaf("d")])]))!;
  assert.deepEqual([grid.cols, grid.rows, ids(grid.cells)], [2, 2, ["a", "c", "b", "d"]]);
});

test("a pane split on its own is no grid", () => {
  assert.equal(gridOf(split("column", [split("row", [leaf("a"), leaf("b")]), leaf("c")])), null);
  assert.equal(gridOf(split("column", [split("row", [leaf("a"), leaf("b")]), split("row", [leaf("c"), leaf("d"), leaf("e")])])), null);
});

test("gridTree builds the shape gridOf reads back, sizes even", () => {
  let n = 0;
  const nextId = () => `n${++n}`;
  const three = [leaf("a"), leaf("b"), leaf("c")];
  const row = gridTree(three, 3, 1, nextId);
  assert.ok(row.kind === "split" && row.direction === "row" && row.children.every((child) => child.kind === "leaf"));
  assert.deepEqual(row.kind === "split" && row.sizes, [1, 1, 1]);
  const six = ["a", "b", "c", "d", "e", "f"].map(leaf);
  const grid = gridOf(gridTree(six, 3, 2, nextId))!;
  assert.deepEqual([grid.cols, grid.rows], [3, 2]);
  assert.deepEqual(grid.cells, six);
  assert.equal(gridTree([three[0]!], 1, 1, nextId), three[0]);
});

test("gridBlocked: too many first, then panes to close, then too narrow", () => {
  assert.equal(gridBlocked(4, 4, 1, 4000, 4000, 8, 17), "pane.layoutMax");
  assert.equal(gridBlocked(7, 1, 1, 9000, 1000, 8, 17), "pane.layoutMax");
  assert.deepEqual(gridBlocked(2, 2, 6, 4000, 4000, 8, 17), { close: 2 });
  assert.equal(gridBlocked(5, 1, 1, 1200, 900, 8, 17), "pane.layoutNarrow");
  assert.equal(gridBlocked(2, 2, 1, 1920, 1000, 8, 17), null);
});

test("gridBlocked counts each inner row's own top and bottom padding", () => {
  // 660 px down in 2 rows: (660 - 30) / 2 - 12 = 303 px a pane, (303 - 58) / 17 = 14.4 lines -- under MIN_ROWS.
  assert.equal(gridBlocked(2, 2, 1, 1920, 660, 8, 17), "pane.layoutNarrow");
  assert.equal(gridBlocked(2, 2, 1, 1920, 680, 8, 17), null);
  // One row has no inner row split, so no padding of its own: 660 px is plenty.
  assert.equal(gridBlocked(1, 2, 1, 1920, 660, 8, 17), null);
});

test("nextGrid grows along the cell's longer side first, then the other, else gives up", () => {
  const yes = () => true;
  assert.deepEqual(nextGrid(2, 2, 500, 300, yes), { cols: 3, rows: 2 });
  assert.deepEqual(nextGrid(2, 2, 300, 500, yes), { cols: 2, rows: 3 });
  assert.deepEqual(nextGrid(2, 2, 500, 300, (cols) => cols === 2), { cols: 2, rows: 3 });
  assert.equal(nextGrid(2, 2, 500, 300, () => false), null);
});
