import { test } from "node:test";
import assert from "node:assert/strict";

import type { LapseFile } from "../shared/timelapse.ts";
import { layoutMap, nextTile, squarify, stripes } from "./lapse-map.ts";

const file = (path: string, added = 10, removed = 0, more: Partial<LapseFile> = {}): LapseFile =>
  ({ path, kind: "changed", added, removed, lines: 100, marks: [[1, added, 1]], times: [1], ...more });
type Box = { x: number; y: number; w: number; h: number };
const overlap = (a: Box, b: Box) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.01 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.01;
const inside = (a: Box, b: Box) => a.x >= b.x - 0.01 && a.y >= b.y - 0.01 && a.x + a.w <= b.x + b.w + 0.01 && a.y + a.h <= b.y + b.h + 0.01;

test("squarify fills the box by weight, nothing overlaps, no slivers", () => {
  const box = { x: 5, y: 7, w: 400, h: 300 };
  const out = squarify([6, 1, 3, 2, 2, 4, 6].map((w) => ({ w })), box);
  assert.equal(out.length, 7);
  for (const r of out) {
    assert.ok(inside(r, box));
    assert.ok(Math.abs(r.w * r.h - (r.it.w / 24) * 120_000) < 1);
    assert.ok(Math.max(r.w / r.h, r.h / r.w) < 4);
  }
  out.forEach((a, i) => out.slice(i + 1).forEach((b) => assert.ok(!overlap(a, b))));
  assert.deepEqual(squarify([], box), []);
  assert.deepEqual(squarify([{ w: 1 }], { x: 0, y: 0, w: 0, h: 9 }), []);
});

test("folders: changed of tracked, what no change touched counted apart", () => {
  const files = [file("a/x.ts"), file("a/y.ts"), file("a/b/z.ts"), file("top.md"), file("new/n.ts")];
  const map = layoutMap(files, { "": 3, a: 5, "a/b": 1, docs: 40, "docs/old": 2 }, 900, 600);
  assert.deepEqual(map.groups.map((g) => [g.folder, g.changed, g.total]).sort(), [["", 1, 3], ["a", 2, 5], ["a/b", 1, 1], ["new", 1, 1]]);
  assert.equal(map.quiet, 42);
  assert.equal(map.perDot, 1);
  map.groups.forEach((a, i) => map.groups.slice(i + 1).forEach((b) => assert.ok(!overlap(a, b))));
});

test("2,000 files in 500 folders: every file is in one tile, tiles and folders stay few, all inside their folder", () => {
  const files = Array.from({ length: 2000 }, (_, i) => file(`p${i % 5}/d${i % 500}/f${i}.ts`, 1 + (i * 37) % 900));
  const folders = Object.fromEntries(files.map((f) => [f.path.slice(0, f.path.lastIndexOf("/")), 30]));
  for (const [w, h] of [[960, 640], [296, 680]] as const) {
    const map = layoutMap(files, { ...folders, docs: 90_000 }, w, h);
    const tiles = map.groups.flatMap((g) => g.tiles);
    assert.ok(tiles.length <= 400, `${tiles.length} tiles`);
    assert.equal(new Set(tiles.flatMap((t) => t.files)).size, 2000);
    assert.equal(tiles.flatMap((t) => t.files).length, 2000);
    assert.equal(map.groups.reduce((n, g) => n + g.total, 0) + map.quiet, 500 * 30 + 90_000);
    for (const g of map.groups) for (const t of g.tiles) assert.ok(inside(t, g) && t.w > 0 && t.h > 0, `${g.folder}`);
    assert.ok(map.quietTop > h * 0.7, "the dots of a big folder leave the map its room");
  }
});

test("a folder that went into the one above and is needed again is counted once", () => {
  const files = [file("a/x.ts"), ...[1, 2, 3].map((n) => file(`a/b/${n}.ts`)), ...[1, 2, 3, 4].map((n) => file(`c/${n}.ts`))];
  const map = layoutMap(files, { a: 10, "a/b": 10, c: 10 }, 70, 100);
  assert.equal(map.groups.reduce((n, g) => n + g.total, 0) + map.quiet, 30);
});

test("without git there are no totals and no dots", () => {
  const map = layoutMap([file("a/x.ts")], {}, 500, 400);
  assert.equal(map.quiet, 0);
  assert.deepEqual(map.groups.map((g) => [g.total, g.dots]), [[1, 0]]);
  assert.deepEqual(layoutMap([], {}, 500, 400).groups, []);
});

test("stripes: a row per line of a short file, a share of the row for a long one", () => {
  assert.deepEqual(stripes({ lines: 4, marks: [[2, 1, 1], [4, 1, -1]] }, 50), [[0, 0], [1, 0], [0, 0], [0, 1]]);
  assert.deepEqual(stripes({ lines: 100, marks: [[1, 5, 1]] }, 10)[0], [0.5, 0]);
  // A line replaced is half and half, never wider than the row.
  assert.deepEqual(stripes({ lines: 1, marks: [[1, 1, 1], [1, 1, -1]] }, 10), [[0.5, 0.5]]);
  // Lines taken off the end of a file still show, on its last row.
  assert.deepEqual(stripes({ lines: 2, marks: [[9, 3, -1]] }, 10), [[0, 0], [0, 1]]);
  assert.deepEqual(stripes({ lines: 0, marks: [] }, 10), []);
});

test("arrow keys go to the nearest tile that way, or nowhere", () => {
  const at = (x: number, y: number) => ({ x, y, w: 10, h: 10 });
  const tiles = [at(0, 0), at(20, 0), at(0, 20), at(20, 22)];
  assert.equal(nextTile(tiles, 0, "ArrowRight"), 1);
  assert.equal(nextTile(tiles, 0, "ArrowDown"), 2);
  assert.equal(nextTile(tiles, 3, "ArrowLeft"), 2);
  assert.equal(nextTile(tiles, 3, "ArrowUp"), 1);
  assert.equal(nextTile(tiles, 0, "ArrowLeft"), undefined);
});
