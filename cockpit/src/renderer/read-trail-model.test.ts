import { test } from "node:test";
import assert from "node:assert/strict";

import type { RepoRead } from "../shared/ipc.ts";
import { gutterRoute, railStart, Reads, tailMs, type Box, type RailScene } from "./read-trail-model.ts";

const read = (id: string, phase: "start" | "end", target = "a.md"): RepoRead =>
  ({ id, phase, reader: "r1", kind: "file", target, sourceNode: "n1", sourceLabel: "docs" });

test("a start opens a pair, an end keeps it two seconds", () => {
  const reads = new Reads();
  const opened = reads.apply(read("1", "start"), 0);
  assert.equal(opened?.started, true);
  assert.equal(opened?.pair.inFlight, 1);
  const ended = reads.apply(read("1", "end"), 1000);
  assert.equal(ended?.pair.inFlight, 0);
  assert.deepEqual(reads.expire(2999), []);
  assert.deepEqual(reads.expire(3000), [opened?.pair]);
  assert.deepEqual(reads.pairs(), []);
});

test("a second request to the same folder reuses the pair", () => {
  const reads = new Reads();
  reads.apply(read("1", "start", "a.md"), 0);
  const second = reads.apply(read("2", "start", "b.md"), 10);
  assert.equal(second?.started, false);
  assert.equal(second?.pair.inFlight, 2);
  assert.equal(second?.pair.target, "b.md");
  assert.equal(reads.pairs().length, 1);
  // A pair still reading never expires.
  assert.deepEqual(reads.expire(1e9), []);
});

test("an end without its start changes nothing", () => {
  const reads = new Reads();
  assert.equal(reads.apply(read("x", "end"), 0), null);
  assert.deepEqual(reads.pairs(), []);
});

// 3x3 grid of 100x100 panes, 6px gaps and outer margin; panes numbered 1-9 row by row.
const grid: Box[] = Array.from({ length: 9 }, (_, i) => {
  const left = 6 + (i % 3) * 106, top = 6 + Math.floor(i / 3) * 106;
  return { left, top, right: left + 100, bottom: top + 100 };
});
const pane = (n: number): Box => grid[n - 1]!;
const head = (box: Box) => ({ box, x: box.left + 30 });

function assertInGutters(pts: Array<{ x: number; y: number }> | null, from: Box, to: Box): void {
  assert.ok(pts, "a route exists");
  assert.deepEqual(pts[0], { x: from.left + 30, y: from.top - 3 });
  assert.deepEqual(pts[pts.length - 1], { x: to.left + 30, y: to.top - 3 });
  for (const p of pts) assert.ok(Number.isInteger(p.x) && Number.isInteger(p.y), `integer ${JSON.stringify(p)}`);
  let a: { x: number; y: number } | undefined;
  for (const b of pts) {
    if (!a) { a = b; continue; }
    assert.ok(a.x === b.x || a.y === b.y, "axis-aligned");
    const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
    for (const q of grid) {
      assert.ok(x2 <= q.left || x1 >= q.right || y2 <= q.top || y1 >= q.bottom, `segment ${JSON.stringify([a, b])} crosses ${JSON.stringify(q)}`);
    }
    a = b;
  }
}

test("3x3: pane 1 to pane 8 stays in the gutters", () => {
  assertInGutters(gutterRoute(head(pane(1)), head(pane(8)), grid, 324), pane(1), pane(8));
});

test("3x3: pane 7 to pane 4", () => {
  assertInGutters(gutterRoute(head(pane(7)), head(pane(4)), grid, 324), pane(7), pane(4));
});

// The app's own gaps: 12px margin (outer and inner split padding), 18px between columns, 30px between rows.
const cols = [12, 462, 912], rows = [12, 329, 646];
const app: Box[] = rows.flatMap((top) => cols.map((left) => ({ left, top, right: left + 432, bottom: top + 287 })));
const appPane = (n: number): Box => app[n - 1]!;

test("uneven gaps: pane 1 to pane 8 runs down the middle of the column gap", () => {
  // Top row: halfway up the 12px margin; row 3: halfway between row 2's bottom (616) and its top (646).
  assert.deepEqual(gutterRoute(head(appPane(1)), head(appPane(8)), app, 1356),
    [{ x: 42, y: 6 }, { x: 453, y: 6 }, { x: 453, y: 631 }, { x: 492, y: 631 }]);
});

test("uneven gaps: pane 7 to pane 4 runs up the middle of the left margin", () => {
  assert.deepEqual(gutterRoute(head(appPane(7)), head(appPane(4)), app, 1356),
    [{ x: 42, y: 631 }, { x: 6, y: 631 }, { x: 6, y: 314 }, { x: 42, y: 314 }]);
});

// The read folder has no pane: the trail starts in the side panel, left of the panel (negative x in its coordinates).
// A 2x2 panel 1000 wide, 6px margin and gaps; the lane is halfway across the left margin (x 3).
const quad: Box[] = [
  { left: 6, top: 6, right: 497, bottom: 297 }, { left: 503, top: 6, right: 994, bottom: 297 },
  { left: 6, top: 303, right: 497, bottom: 594 }, { left: 503, top: 303, right: 994, bottom: 594 },
];
const spot = (top: number, textEnd = -150) => ({ box: { left: -244, top, right: -1, bottom: top + 40 }, textEnd });
const scene = (over: Partial<RailScene> = {}): RailScene => ({
  source: true, own: false, calm: false, reader: { box: quad[3]!, x: 600 }, panes: quad, width: 1000,
  collapsed: false, row: spot(150), list: { left: -244, top: 60, right: -1, bottom: 560 }, windowLeft: -244, ...over,
});

function assertClear(pts: Array<{ x: number; y: number }>, panes: readonly Box[]): void {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    assert.ok(a.x === b.x || a.y === b.y, "axis-aligned");
    const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
    for (const q of panes) assert.ok(x2 <= q.left || x1 >= q.right || y2 <= q.top || y1 >= q.bottom, `segment ${JSON.stringify([a, b])} crosses ${JSON.stringify(q)}`);
  }
}

test("rail: from the row's text end, along the row to the lane, down it, to the reader's head", () => {
  const got = railStart(scene());
  assert.equal(got?.lit, "row");
  assert.deepEqual(got?.pts, [{ x: -140, y: 170 }, { x: 3, y: 170 }, { x: 3, y: 300 }, { x: 600, y: 300 }]);
});

test("rail: a reader in the top row is reached up the lane", () => {
  assert.deepEqual(railStart(scene({ reader: { box: quad[0]!, x: 100 } }))?.pts, [{ x: -140, y: 170 }, { x: 3, y: 170 }, { x: 3, y: 3 }, { x: 100, y: 3 }]);
});

test("rail: a pane in the way sends the trail along a row gutter, then down a column gutter", () => {
  const tall: Box[] = [{ left: 6, top: 6, right: 497, bottom: 594 }, quad[1]!, quad[3]!];
  const got = railStart(scene({ panes: tall }));
  assert.ok(got);
  assertClear(got.pts, tall);
  assert.deepEqual(got.pts, [{ x: -140, y: 170 }, { x: 3, y: 170 }, { x: 3, y: 3 }, { x: 500, y: 3 }, { x: 500, y: 300 }, { x: 600, y: 300 }]);
});

test("rail: a worktree folded under its project starts at the project's row", () => {
  const got = railStart(scene({ row: undefined, project: spot(110, -120), pc: spot(80) }));
  assert.equal(got?.lit, "project");
  assert.deepEqual(got?.pts[0], { x: -110, y: 130 });
});

test("rail: a folded PC starts at its head row", () => {
  const got = railStart(scene({ row: undefined, pc: spot(80, -170) }));
  assert.equal(got?.lit, "pc");
  assert.deepEqual(got?.pts[0], { x: -160, y: 100 });
});

test("rail: a row scrolled out of the list starts at the list's visible edge", () => {
  assert.deepEqual(railStart(scene({ row: spot(10) }))?.pts[0], { x: -140, y: 60 });
  assert.deepEqual(railStart(scene({ row: spot(700) }))?.pts[0], { x: -140, y: 560 });
});

test("rail: collapsed, the trail starts at the toggle, whatever rows were measured", () => {
  const got = railStart(scene({ collapsed: true, toggle: { left: -40, top: 8, right: -10, bottom: 28 } }));
  assert.equal(got?.lit, undefined);
  assert.deepEqual(got?.pts[0], { x: -25, y: 18 });
  // Beside the panes (Windows' 42px rail), it leaves sideways, never down over the rail's icons.
  assert.equal(got?.pts[1]?.y, 18);
  assertClear(got!.pts, quad);
  assert.deepEqual(got?.pts.at(-1), { x: 600, y: 300 });
});

test("rail: macOS collapsed, the toggle in the title bar drops straight down, clear of the window buttons", () => {
  // Panel at window (0, 32): rail width 0, « at window x 82-106, y 4-28; the traffic lights sit left of x 70, above y 40.
  const toggle = { left: 82, top: -28, right: 106, bottom: -4 };
  for (const reader of [{ box: quad[3]!, x: 600 }, { box: quad[1]!, x: 600 }, { box: quad[0]!, x: 100 }]) {
    const pts: Array<{ x: number; y: number }> = railStart(scene({ collapsed: true, toggle, reader, windowLeft: 0 }))?.pts ?? [];
    assert.deepEqual(pts[0], { x: 94, y: -16 });
    assertClear(pts, quad);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      if (Math.min(a.y, b.y) + 32 < 40) assert.ok(Math.min(a.x, b.x) >= 70, `segment ${JSON.stringify([a, b])} runs behind the window buttons`);
    }
  }
});

test("rail: collapsed with the toggle out of sight, the window's left edge", () => {
  const got = railStart(scene({ collapsed: true, row: undefined }));
  assert.equal(got?.lit, undefined);
  assert.deepEqual(got?.pts, [{ x: -244, y: 300 }, { x: 600, y: 300 }]);
});

test("rail: no trail without a folder, for the reader's own folder, a reader off screen, reduced motion, or no row at all", () => {
  assert.equal(railStart(scene({ source: false })), null);
  assert.equal(railStart(scene({ own: true })), null);
  assert.equal(railStart(scene({ reader: null })), null);
  assert.equal(railStart(scene({ calm: true })), null);
  assert.equal(railStart(scene({ row: undefined })), null);
});

test("tail time", () => {
  assert.equal(tailMs(0), 760);
  assert.equal(tailMs(5000), 1200);
});
