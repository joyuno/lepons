/**
 * An even grid of panes, cols across × rows down, kept as the ordinary pane tree: rows = 1 is one "row" split,
 * cols = 1 one "column" split, else a "column" split of rows, each a "row" split of cols leaves. Pure, for node --test.
 */
import { MAX_GRID_SIDE, MAX_PANES, paneFits, SPLIT_ACROSS, SPLIT_ALONG } from "./pane-size.ts";
import type { PaneLeaf, PaneNode } from "./workspace.ts";

/** `cells` in reading order: left to right, top to bottom. */
export interface Grid { cols: number; rows: number; cells: PaneLeaf[] }

const leavesOnly = (node: PaneNode): PaneLeaf[] | null =>
  node.kind === "split" && node.children.every((child) => child.kind === "leaf") ? (node.children as PaneLeaf[]) : null;

/** The grid this tree is, sizes aside: also equal columns side by side, as old splits built them. Null for any other shape. */
export function gridOf(tree: PaneNode): Grid | null {
  if (tree.kind === "leaf") return { cols: 1, rows: 1, cells: [tree] };
  const flat = leavesOnly(tree);
  if (flat) return tree.direction === "row" ? { cols: flat.length, rows: 1, cells: flat } : { cols: 1, rows: flat.length, cells: flat };
  const lines = tree.children.map((child) => (child.kind === "split" && child.direction !== tree.direction ? leavesOnly(child) : null));
  const n = lines[0]?.length ?? 0;
  if (lines.length < 2 || n < 2 || lines.some((line) => line?.length !== n)) return null;
  const full = lines as PaneLeaf[][];
  if (tree.direction === "column") return { cols: n, rows: full.length, cells: full.flat() };
  return { cols: full.length, rows: n, cells: Array.from({ length: n }, (_, row) => full.map((column) => column[row]!)).flat() };
}

/** The tree for `cells` (cols × rows of them, reading order) laid out as a grid, all sizes even. */
export function gridTree(cells: PaneLeaf[], cols: number, rows: number, nextId: () => string): PaneNode {
  const line = (direction: "row" | "column", children: PaneNode[]): PaneNode =>
    children.length === 1 ? children[0]! : { kind: "split", id: nextId(), direction, children, sizes: children.map(() => 1) };
  return line("column", Array.from({ length: rows }, (_, row) => line("row", cells.slice(row * cols, (row + 1) * cols))));
}

/**
 * Why cols × rows cannot be picked, or null: too many panes or too long a side, then more `open` panes (ones with
 * tabs) than cells, then a cell of this area too small for a terminal (pane-size.ts paneFits).
 */
export function gridBlocked(cols: number, rows: number, open: number, widthPx: number, heightPx: number, cellW: number, cellH: number):
  "pane.layoutMax" | "pane.layoutNarrow" | { close: number } | null {
  if (cols * rows > MAX_PANES || cols > MAX_GRID_SIDE || rows > MAX_GRID_SIDE) return "pane.layoutMax";
  if (open > cols * rows) return { close: open - cols * rows };
  // Both ways, gridTree nests a "row" split per row in the "column" one: the outer padding is shared across, and
  // each row's own top and bottom padding comes off every row's height.
  const nested = cols > 1 && rows > 1 ? SPLIT_ACROSS : 0;
  const width = (widthPx - SPLIT_ALONG * (cols - 1) - nested) / cols;
  const height = (heightPx - SPLIT_ALONG * (rows - 1)) / rows - nested;
  return paneFits(width, height, cellW, cellH) ? null : "pane.layoutNarrow";
}

/** The grid one step bigger: a column more when a cell is wider than tall, else a row more, then the other. Null when `allowed` takes neither. */
export function nextGrid(cols: number, rows: number, cellWidthPx: number, cellHeightPx: number, allowed: (cols: number, rows: number) => boolean):
  { cols: number; rows: number } | null {
  const wider = { cols: cols + 1, rows };
  const taller = { cols, rows: rows + 1 };
  return (cellWidthPx >= cellHeightPx ? [wider, taller] : [taller, wider]).find((next) => allowed(next.cols, next.rows)) ?? null;
}
