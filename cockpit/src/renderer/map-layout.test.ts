import { test } from "node:test";
import assert from "node:assert/strict";

import { connectedFirst, firstFreeSlot, gridLayout, placeClear, lineCrossings, type Occupied } from "./map.ts";

const CARD_W = 224;

/** The grid renderMap generates: reading order, fixed pitch. */
function slots(columns: number, rows: number, height: number): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      out.push({ x: 28 + col * (CARD_W + 64), y: 26 + row * (height + 48) });
    }
  }
  return out;
}

function overlaps(a: Occupied, b: Occupied): boolean {
  return a.x < b.x + CARD_W && a.x + CARD_W > b.x && a.y < b.y + b.h && a.y + b.h > b.y;
}

// The bug this exists for: a machine was added, got a slot by index, and
// landed on top of a card already sitting there -- so the operator saw a
// stack and read it as "the machine was never added".
test("a new card never lands on one that is already there", () => {
  const grid = slots(3, 4, 120);
  const taken: Occupied[] = [{ ...grid[0]!, h: 120 }, { ...grid[1]!, h: 120 }];

  const spot = firstFreeSlot(grid, 120, taken);

  assert.deepEqual(spot, grid[2], "the first two slots are occupied, so the third is the answer");
  for (const other of taken) {
    assert.ok(!overlaps({ ...spot, h: 120 }, other), "placed card overlaps an existing one");
  }
});

test("placing every machine one after another leaves no two overlapping", () => {
  const grid = slots(3, 9, 120);
  const placed: Occupied[] = [];
  for (let i = 0; i < 9; i++) {
    const spot = firstFreeSlot(grid, 120, placed);
    placed.push({ ...spot, h: 120 });
  }
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      assert.ok(!overlaps(placed[i]!, placed[j]!), `cards ${i} and ${j} overlap at ${JSON.stringify(placed[i])}`);
    }
  }
});

// A card the operator dragged keeps its pixels, and the grid re-centres
// around it on the next render. The new card has to route around it rather
// than take the slot the grid nominally hands it.
test("a dragged card still blocks the slot it covers", () => {
  const grid = slots(3, 4, 120);
  const dragged: Occupied = { x: grid[0]!.x, y: grid[0]!.y, h: 300 };

  const spot = firstFreeSlot(grid, 120, [dragged]);

  assert.ok(!overlaps({ ...spot, h: 120 }, dragged), "took a slot the tall dragged card covers");
});

test("with every slot spoken for a card goes below the board, never on top", () => {
  const grid = slots(1, 2, 120);
  const taken: Occupied[] = grid.map((slot) => ({ ...slot, h: 120 }));

  const spot = firstFreeSlot(grid, 120, taken);

  for (const other of taken) {
    assert.ok(!overlaps({ ...spot, h: 120 }, other), "overflow card overlaps an existing one");
  }
  assert.ok(spot.y > taken[taken.length - 1]!.y, "overflow should go below, not above");
});

// The map filled the grid in list order, so two PCs sharing with each other
// could sit at opposite corners with their line drawn across every card in
// between. Linked PCs now come first and next to each other.
test("linked PCs are laid out first and next to each other; unlinked ones after", () => {
  const ids = ["local", "a", "b", "c", "d", "e"];
  // c <-> e share, local -> c; a, b and d share with nobody.
  const order = connectedFirst(ids, [["local", "c"], ["c", "e"], ["e", "c"]]);

  assert.deepEqual(order.slice(0, 3).sort(), ["c", "e", "local"], "the linked group fills the first slots");
  assert.equal(order[1], "c", "the busiest member sits between two of its neighbours");
  assert.deepEqual(order.slice(3), ["a", "b", "d"], "unlinked PCs follow in list order");
  assert.equal(new Set(order).size, ids.length, "every PC once");
});

test("a bigger linked group goes before a smaller one; no links keeps the list order", () => {
  const order = connectedFirst(["a", "b", "c", "d", "e"], [["a", "b"], ["c", "d"], ["d", "e"]]);
  assert.deepEqual(order.slice(0, 3).sort(), ["c", "d", "e"]);
  assert.deepEqual(order.slice(3).sort(), ["a", "b"]);
  assert.deepEqual(connectedFirst(["x", "y", "z"], []), ["x", "y", "z"]);
  assert.deepEqual(connectedFirst(["x", "y"], [["x", "gone"]]), ["x", "y"], "a line to a removed PC is ignored");
});

// Three PCs that all share with one another were laid out in one row, and the
// line between the two ends ran straight through the card in the middle.
test("lines between PCs never run through another PC's card", () => {
  const ids = ["gpu", "local", "staging"];
  const links: Array<[string, string]> = [["local", "gpu"], ["gpu", "local"], ["staging", "gpu"], ["local", "staging"]];
  const heights = new Map([["gpu", 290], ["local", 330], ["staging", 290]]);
  const placed = placeClear(ids, heights, slots(3, 3, 330), [], links);
  assert.ok(placed, "three cards is within the search");
  const boxes = new Map([...placed!].map(([id, at]) => [id, { ...at, h: heights.get(id)! }]));
  assert.equal(lineCrossings(boxes, links), 0);
});

test("a chain stays in one row, in the order of its links", () => {
  const heights = new Map([["a", 120], ["b", 120], ["c", 120]]);
  const placed = placeClear(["a", "b", "c"], heights, slots(3, 3, 120), [], [["a", "b"], ["b", "c"]])!;
  const ys = new Set([...placed.values()].map((at) => at.y));
  assert.equal(ys.size, 1, "no second row for a chain that fits in one");
  assert.ok(placed.get("a")!.x < placed.get("b")!.x === placed.get("b")!.x < placed.get("c")!.x, "b sits between a and c");
});

test("a card the operator placed is never covered, and its lines count too", () => {
  const grid = slots(3, 3, 120);
  const fixed: Occupied[] = [{ ...grid[1]!, h: 120 }];
  const heights = new Map([["a", 120], ["b", 120]]);
  const placed = placeClear(["a", "b"], heights, grid, fixed, [["a", "b"]])!;
  for (const at of placed.values()) assert.ok(!overlaps({ ...at, h: 120 }, fixed[0]!), "landed on the placed card");
});

// The owner's map, as they arranged it by hand: three PCs with lines (this PC
// and macbook both ways, macbook to 58) and five with none. Linked cards are
// tall with their folder lists, the rest short.
const owner = {
  ids: ["58", "mac", "local", "t114", "t97", "t6", "t28", "t36"],
  heights: new Map([["58", 274], ["mac", 342], ["local", 274], ["t114", 113], ["t97", 113], ["t6", 113], ["t28", 79], ["t36", 79]]),
  links: [["mac", "local"], ["mac", "local"], ["local", "mac"], ["mac", "58"], ["mac", "58"]] as Array<[string, string]>,
};
const linkedIds = ["58", "mac", "local"];
const boxesOf = (at: Map<string, { x: number; y: number }>, heights: ReadonlyMap<string, number>) =>
  [...at].map(([id, pos]) => ({ id, ...pos, h: heights.get(id)! }));
const assertNoOverlap = (boxes: Array<Occupied & { id: string }>) => {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i]!, boxes[j]!];
      assert.ok(!(a.x < b.x + CARD_W && b.x < a.x + CARD_W && a.y < b.y + b.h && b.y < a.y + a.h), `${a.id} and ${b.id} overlap`);
    }
  }
};

test("PCs with lines go on top, a column apart, with the column between them left for the lines", () => {
  // 1280x800 at zoom 1: room for three columns.
  const at = gridLayout({ ...owner, fixed: [], availW: 970, availH: 688 });
  const boxes = boxesOf(at, owner.heights);
  assertNoOverlap(boxes);
  const xs = [...new Set(boxes.map((box) => box.x))].sort((a, b) => a - b);
  assert.equal(xs.length, 3, "three columns");
  assert.equal(xs[1]! - xs[0]!, xs[2]! - xs[1]!, "the columns line up on one pitch");
  const linked = boxes.filter((box) => linkedIds.includes(box.id));
  const bottom = Math.max(...linked.map((box) => box.y + box.h));
  for (const box of linked) assert.notEqual(box.x, xs[1], `${box.id} sits in the middle column`);
  for (const box of boxes.filter((b) => b.y < bottom)) assert.notEqual(box.x, xs[1], `${box.id} takes the channel column`);
  assert.equal(new Set(linked.map((box) => box.x)).size, 2, "linked PCs use both outer columns");
  // macbook has lines to both others: it faces them across the channel, not stacked on one of them
  const mac = at.get("mac")!;
  for (const id of ["58", "local"]) assert.notEqual(at.get(id)!.x, mac.x, `${id} stacked under macbook`);
});

test("PCs without lines are packed below the linked ones, on the same columns", () => {
  for (const availW of [970, 1620, 700]) {
    const at = gridLayout({ ...owner, fixed: [], availW, availH: 900 });
    const boxes = boxesOf(at, owner.heights);
    assertNoOverlap(boxes);
    const linked = boxes.filter((box) => linkedIds.includes(box.id));
    const bottom = Math.max(...linked.map((box) => box.y + box.h));
    const rest = boxes.filter((box) => !linkedIds.includes(box.id));
    for (const box of rest) assert.ok(box.y >= bottom, `${box.id} sits in the line area at width ${availW}`);
    const columns = new Set(boxes.map((box) => box.x));
    for (const box of rest) assert.ok(columns.has(box.x));
    // packed: consecutive rows of them only the plain row gap apart
    const rows = [...new Set(rest.map((box) => box.y))].sort((a, b) => a - b);
    for (let i = 1; i < rows.length; i++) {
      const above = Math.max(...rest.filter((box) => box.y === rows[i - 1]).map((box) => box.h));
      assert.equal(rows[i]! - rows[i - 1]! - above, 48, `row gap at width ${availW}`);
    }
  }
});

test("on a wide view the linked PCs share one row, still a column apart", () => {
  const at = gridLayout({ ...owner, fixed: [], availW: 1620, availH: 968 });
  const linked = linkedIds.map((id) => at.get(id)!);
  assert.equal(new Set(linked.map((pos) => pos.y)).size, 1);
  const xs = linked.map((pos) => pos.x).sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i++) {
    const gap = xs[i]! - (xs[i - 1]! + CARD_W);
    assert.ok(gap >= CARD_W, "a card's width or more between them");
    assert.ok(gap <= 400, `gap between linked cards is ${gap}, over 400`);
  }
});

// Room for four columns: linked PCs at the two outer ones had two empty
// columns between them, twice the hand layout's distance.
test("where four columns fit, linked PCs are still one empty column apart", () => {
  for (const availW of [1100, 1250, 1376]) {
    const at = gridLayout({ ...owner, fixed: [], availW, availH: 900 });
    const linked = boxesOf(at, owner.heights).filter((box) => linkedIds.includes(box.id));
    for (const row of new Set(linked.map((box) => box.y))) {
      const xs = linked.filter((box) => box.y === row).map((box) => box.x).sort((a, b) => a - b);
      for (let i = 1; i < xs.length; i++) {
        const gap = xs[i]! - (xs[i - 1]! + CARD_W);
        assert.ok(gap <= 400, `gap between linked cards is ${gap} at width ${availW}`);
      }
    }
    assert.ok(linked.some((box) => linked.filter((other) => other.y === box.y).length >= 2), "two linked PCs share a row");
  }
});

test("two linked PCs: an empty column between them when it fits, the wide gap when it does not", () => {
  const two = { ids: ["a", "b"], heights: new Map([["a", 200], ["b", 200]]), links: [["a", "b"]] as Array<[string, string]>, fixed: [] };
  const wide = gridLayout({ ...two, availW: 1620, availH: 900 });
  assert.equal(wide.get("a")!.y, wide.get("b")!.y);
  assert.ok(Math.abs(wide.get("a")!.x - wide.get("b")!.x) >= 2 * CARD_W);
  // 2 columns only: side by side, the gap at least the 160 the lines need
  const narrow = gridLayout({ ...two, availW: 700, availH: 900 });
  assert.ok(Math.abs(narrow.get("a")!.x - narrow.get("b")!.x) >= CARD_W + 160);
});

test("cards the operator placed stay theirs: never moved, never covered", () => {
  const fixed = [{ id: "mac", x: 1300, y: 60, h: 342 }];
  const at = gridLayout({ ...owner, fixed, availW: 1620, availH: 968 });
  assert.ok(!at.has("mac"));
  assertNoOverlap([...boxesOf(at, owner.heights), fixed[0]!]);
  const bottom = Math.max(...linkedIds.filter((id) => id !== "mac").map((id) => at.get(id)!.y + owner.heights.get(id)!));
  for (const id of owner.ids.filter((id) => !linkedIds.includes(id))) assert.ok(at.get(id)!.y >= bottom, `${id} sits among the linked`);
});

test("every linked PC placed by hand: the unlinked ones go under them, not among them", () => {
  // the owner's hand layout for the three linked PCs
  const fixed = [{ id: "58", x: 67, y: 74, h: 274 }, { id: "mac", x: 672, y: 50, h: 342 }, { id: "local", x: 56, y: 492, h: 274 }];
  const at = gridLayout({ ...owner, fixed, availW: 1960, availH: 1110 });
  assertNoOverlap([...boxesOf(at, owner.heights), ...fixed]);
  for (const id of owner.ids.filter((id) => !linkedIds.includes(id))) assert.ok(at.get(id)!.y >= 492 + 274, `${id} sits among the placed cards`);
});

test("a linked card placed far down does not drag the unlinked ones down with it", () => {
  const fixed = [{ id: "mac", x: 100, y: 3000, h: 342 }];
  const at = gridLayout({ ...owner, fixed, availW: 970, availH: 688 });
  assertNoOverlap([...boxesOf(at, owner.heights), fixed[0]!]);
  for (const id of owner.ids.filter((id) => !linkedIds.includes(id))) assert.ok(at.get(id)!.y < 3000, `${id} went below the placed card`);
});

test("no PC with lines: everything packed in reading order, rows as tall as their cards", () => {
  const ids = ["a", "b", "c", "d", "e"];
  const heights = new Map([["a", 80], ["b", 300], ["c", 80], ["d", 120], ["e", 80]]);
  const at = gridLayout({ ids, heights, links: [], fixed: [], availW: 970, availH: 600 });
  assertNoOverlap(boxesOf(at, heights));
  assert.equal(at.get("a")!.y, at.get("c")!.y, "a, b and c share the first row");
  assert.equal(at.get("d")!.y - at.get("a")!.y, 300 + 48, "the next row starts under the tallest card");
});
