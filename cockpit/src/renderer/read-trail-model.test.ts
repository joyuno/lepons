import { test } from "node:test";
import assert from "node:assert/strict";

import type { RepoRead } from "../shared/ipc.ts";
import { gutterRoute, Reads, tailMs, type Box } from "./read-trail-model.ts";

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

test("tail time", () => {
  assert.equal(tailMs(0), 760);
  assert.equal(tailMs(5000), 1200);
});
