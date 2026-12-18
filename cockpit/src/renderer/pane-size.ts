/**
 * How far the panes can be split: until a pane would hold less than a
 * usable terminal, and never past MAX_PANES however large the screen.
 */

export const MAX_PANES = 12;
/** Panes along one side of a grid (grid.ts). */
export const MAX_GRID_SIDE = 6;
/** Tabs in one pane; a full pane of the project splits instead. */
export const MAX_TABS = 6;
// 40, not 50: a 1080 px portrait monitor with the folder list open has about 830 px beside it, and two side by side
// there need 2 × (50 × 8 + 28) + 30 = 886 at 50 -- the list had to be folded to split at all. Claude and Codex both draw at 40.
export const MIN_COLS = 40;
export const MIN_ROWS = 15;

// What of a pane is not terminal, in px, after index.html: borders and the
// slot's padding across, plus xterm's 14px scrollbar; the 24px head and the
// 22px tab row too down. A split around two panes adds its padding, gaps and handle.
const LEAF_ACROSS = 28;
const LEAF_DOWN = 58;
export const SPLIT_ALONG = 30;
export const SPLIT_ACROSS = 12;

/** Whether a pane of this outer size shows MIN_COLS × MIN_ROWS cells. */
export function paneFits(widthPx: number, heightPx: number, cellW: number, cellH: number): boolean {
  return (widthPx - LEAF_ACROSS) / cellW >= MIN_COLS && (heightPx - LEAF_DOWN) / cellH >= MIN_ROWS;
}

/**
 * Whether this area, split into `parts` equal panes ("row": side by side),
 * still fits each one. Two for a fresh split; more when a pane joins a split
 * that already runs that way. `sharing`: how many panes the area is divided
 * among the other way, for one measured before a pane leaves it.
 *
 * Only the side being divided is measured: a stacked pane keeps the width it
 * had, one beside keeps its height. Measuring both stopped a third pane
 * stacking on a portrait monitor at 150-175% until the folder list was folded,
 * which only ever gave width. The other side counts only when a pane leaving
 * divides that too (`sharing`).
 */
export function canSplit(widthPx: number, heightPx: number, cellW: number, cellH: number, direction: "row" | "column", parts = 2, sharing = 1): boolean {
  const among = (size: number, count: number) => (size - SPLIT_ALONG * (count - 1)) / count;
  const cols = (px: number) => (px - LEAF_ACROSS) / cellW >= MIN_COLS;
  const rows = (px: number) => (px - LEAF_DOWN) / cellH >= MIN_ROWS;
  return direction === "row"
    ? cols(among(widthPx, parts)) && (sharing === 1 || rows(among(heightPx, sharing) - SPLIT_ACROSS))
    : rows(among(heightPx, parts)) && (sharing === 1 || cols(among(widthPx, sharing) - SPLIT_ACROSS));
}

/** The least a pane is dragged down to along its split, in px: its head, its tab row and a line or two. */
export const MIN_DRAG_PX = 80;

/**
 * Two neighbouring panes' flex shares, `delta` px into a drag of the handle between them, from their shares and their
 * sizes in px when it was pressed. The pair keeps its share between them, so no other pane moves and px map to shares
 * the same all the way: the handle follows the pointer until one of the two is down to MIN_DRAG_PX (half the pair, in
 * a smaller one). Mapped through shares that changed as they went, it stopped short of the edge (portrait monitor).
 * `least`: another floor in px (side by side, the fifth of a share it always had, see main.ts makeResizeHandle).
 */
export function dragSizes(shareA: number, shareB: number, pxA: number, pxB: number, delta: number, least = MIN_DRAG_PX): [number, number] {
  const pair = pxA + pxB;
  if (!(pair > 0)) return [shareA, shareB];
  const floor = Math.min(least, pair / 2);
  const a = Math.min(Math.max(pxA + delta, floor), pair - floor);
  const share = shareA + shareB;
  return [(share * a) / pair, (share * (pair - a)) / pair];
}

/** Which way to try a new pane first: along the area's longer side ("column" stacks). */
export function splitOrder(widthPx: number, heightPx: number): ["row", "column"] | ["column", "row"] {
  return heightPx > widthPx ? ["column", "row"] : ["row", "column"];
}
