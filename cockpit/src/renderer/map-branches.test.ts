import { test, mock } from "node:test";
import assert from "node:assert/strict";

import { shareLines, curve, bendAfterDrag, keptBends, fillGap, isDrag, DRAG_PX, tapKind, tapper, DOUBLE_TAP_MS, type Box } from "./map.ts";

// Three cards in a row, as the grid lays them out: macbook, this PC, 58.
const card = (x: number): Box & { headY: number } => ({ x, y: 20, w: 224, h: 300, headY: 36 });
const cards = new Map([["mac", card(20)], ["local", card(356)], ["58", card(692)]]);

type Repo = { wireId: string; ownerNodeId: string; label: string; kind: "folder"; root: string };
const repos: Repo[] = [];
const chips = new Map<string, Box>();
const add = (owner: string, labels: string[], kind: Repo["kind"] = "folder"): void => {
  for (const label of labels) {
    const wireId = `${owner}/${label}`;
    const box = cards.get(owner)!;
    repos.push({ wireId, ownerNodeId: owner, label, kind, root: `/${label}` });
    chips.set(wireId, { x: box.x + 12, y: box.y + 60 + chips.size * 30, w: 200, h: 26 });
  }
};
add("mac", ["lepons-mac", "사주", "마케팅자동화", "자동이력서지원"]);
add("local", ["lepons"]);
add("58", ["shop-api"]);

const grant = (repoWireId: string, consumerNodeId: string) => ({ repoWireId, consumerNodeId });
const run = (edges: Array<{ repoWireId: string; consumerNodeId: string }>) => shareLines({ cards, chips, repos, edges });
const cy = (wire: string) => chips.get(wire)!.y + chips.get(wire)!.h / 2;
/** The point of the trunk that carries the arrowhead. */
const arrowPoint = (trunk: { d: string; oneWay?: { at: "start" | "end" } }) => {
  const n = trunk.d.match(/-?[\d.]+/g)!.map(Number);
  return trunk.oneWay!.at === "start" ? { x: n[0]!, y: n[1]! } : { x: n.at(-2)!, y: n.at(-1)! };
};

test("a pair with no readable folder draws no line", () => {
  const lines = run([]);
  assert.equal(lines.trunks.length, 0);
  assert.equal(lines.branches.length, 0);
  // and every folder is marked unshared, for every reader
  assert.ok(lines.unshared.has("mac/사주"));
  assert.ok(lines.dimmed.get("local")!.has("mac/마케팅자동화"));
});

test("one readable folder: one straight line that lands on that folder", () => {
  const lines = run([grant("mac/마케팅자동화", "local")]);
  assert.equal(lines.trunks.length, 1);
  assert.equal(lines.branches.length, 1);
  const [branch] = lines.branches;
  assert.equal(branch!.grant.repoWireId, "mac/마케팅자동화");
  // on macbook's right edge, at the folder's own row -- not the middle of the card
  assert.deepEqual(branch!.end, { x: 20 + 224, y: cy("mac/마케팅자동화") });
  const [fan] = lines.fans;
  assert.equal(fan!.hub.y, branch!.end.y, "the hub sits on the folder's row, so the line runs straight");
  // one way: the arrow points at the reader
  assert.equal(lines.trunks[0]!.oneWay?.reader, "local");
  assert.deepEqual(arrowPoint(lines.trunks[0]!), { x: 356, y: 36 }, "the arrow lands on this PC's card head");
  // this PC cannot read 사주: no branch, dimmed for this PC
  assert.ok(!lines.branches.some((b) => b.grant.repoWireId === "mac/사주"));
  assert.ok(lines.dimmed.get("local")!.has("mac/사주"));
  assert.ok(!lines.dimmed.get("local")!.has("mac/마케팅자동화"));
});

test("several readable folders: one trunk, one branch per readable folder only", () => {
  const edges = [grant("mac/lepons-mac", "local"), grant("mac/마케팅자동화", "local")];
  const lines = run(edges);
  assert.equal(lines.trunks.length, 1);
  assert.deepEqual(lines.trunks[0]!.grants, edges, "the trunk carries every grant, for cutting them all");
  assert.deepEqual(lines.branches.map((b) => b.grant.repoWireId).sort(), ["mac/lepons-mac", "mac/마케팅자동화"]);
  for (const b of lines.branches) assert.equal(b.end.y, cy(b.grant.repoWireId));
  const [fan] = lines.fans;
  assert.equal(fan!.count, 2);
  assert.equal(fan!.hub.y, (cy("mac/lepons-mac") + cy("mac/마케팅자동화")) / 2);
  assert.ok(fan!.hub.x > 20 + 224, "the hub stands off the card edge, between the cards");
  // 사주 and 자동이력서지원 sit between the two: no branch lands on either
  assert.ok(lines.unshared.has("mac/사주"));
  assert.ok(lines.unshared.has("mac/자동이력서지원"));
});

test("a folder read elsewhere is not unshared, but is still dimmed for a PC that cannot read it", () => {
  const lines = run([grant("mac/마케팅자동화", "local"), grant("mac/자동이력서지원", "58")]);
  assert.ok(!lines.unshared.has("mac/자동이력서지원"));
  assert.ok(lines.dimmed.get("local")!.has("mac/자동이력서지원"));
  assert.ok(!lines.branches.some((b) => b.grant.repoWireId === "mac/자동이력서지원" && b.grant.consumerNodeId === "local"));
});

test("both directions between one pair: one trunk, a fan at each end, no arrowheads", () => {
  const lines = run([grant("58/shop-api", "local"), grant("local/lepons", "58")]);
  assert.equal(lines.trunks.length, 1);
  assert.equal(lines.trunks[0]!.oneWay, undefined);
  assert.equal(lines.trunks[0]!.grants.length, 2);
  assert.equal(lines.fans.length, 2);
  const local = lines.branches.find((b) => b.grant.repoWireId === "local/lepons")!;
  const far = lines.branches.find((b) => b.grant.repoWireId === "58/shop-api")!;
  assert.equal(local.end.x, 356 + 224, "this PC's folder is reached from its right edge, facing 58");
  assert.equal(far.end.x, 692, "58's folder is reached from its left edge, facing this PC");
  // the two labels sit on opposite sides of their hubs so they do not collide
  assert.notEqual(lines.fans[0]!.above, lines.fans[1]!.above);
});

test("a PC that only reads gets the arrow at its own end", () => {
  const lines = run([grant("local/lepons", "mac")]);
  assert.equal(lines.trunks[0]!.oneWay?.reader, "mac");
  assert.deepEqual(arrowPoint(lines.trunks[0]!), { x: 20 + 224, y: 36 });
});

test("cards stacked one above the other fan out on the same side", () => {
  const stacked = new Map([["local", card(356)], ["58", { ...card(356), y: 400, headY: 416 }]]);
  const lines = shareLines({
    cards: stacked,
    chips: new Map([["local/lepons", { x: 368, y: 100, w: 200, h: 26 }], ["58/shop-api", { x: 368, y: 480, w: 200, h: 26 }]]),
    repos: repos.filter((r) => r.ownerNodeId !== "mac"),
    edges: [grant("local/lepons", "58"), grant("58/shop-api", "local")],
  });
  assert.deepEqual(lines.branches.map((b) => b.end.x), [356 + 224, 356 + 224]);
});

test("a stale grant or a grant to an unknown PC draws nothing and shares nothing", () => {
  const lines = run([grant("mac/removed-folder", "local"), grant("mac/사주", "ssh:gone")]);
  assert.equal(lines.trunks.length, 0);
  assert.equal(lines.branches.length, 0);
  assert.ok(lines.unshared.has("mac/사주"), "a grant to a PC not on the map does not make 사주 shared");
  assert.ok(!lines.dimmed.has("ssh:gone"));
});

test("however many PCs read one folder, every branch ends on its own folder's row, for a real grant", () => {
  const folders = ["mac/lepons-mac", "mac/마케팅자동화", "local/lepons", "58/shop-api"];
  const readers = ["mac", "local", "58"];
  // every non-empty subset of (folder, reader) pairs over these, minus a PC reading its own
  const pairs = folders.flatMap((f) => readers.filter((r) => !f.startsWith(r + "/")).map((r) => grant(f, r)));
  for (let mask = 1; mask < 1 << pairs.length; mask++) {
    const edges = pairs.filter((_, i) => mask & (1 << i));
    const lines = run(edges);
    assert.equal(lines.branches.length, edges.length);
    for (const b of lines.branches) {
      const chip = chips.get(b.grant.repoWireId)!;
      assert.ok(Math.abs(b.end.y - cy(b.grant.repoWireId)) <= chip.h / 2, `branch for ${b.grant.repoWireId} left its row`);
      const owner = cards.get(b.grant.repoWireId.split("/")[0]!)!;
      assert.ok(b.end.x === owner.x || b.end.x === owner.x + owner.w, "a branch ends on its own card's edge");
      assert.ok(edges.some((e) => e.repoWireId === b.grant.repoWireId && e.consumerNodeId === b.grant.consumerNodeId));
    }
  }
});

// The owner drags a line's handle to tidy overlapping lines; the bend is kept per line.
test("a bent line keeps both ends and moves its middle; the others stay as they were", () => {
  const edges = [grant("mac/lepons-mac", "local"), grant("mac/마케팅자동화", "local")];
  const plain = run(edges);
  const ends = (d: string) => { const n = d.match(/-?[\d.]+/g)!.map(Number); return [n[0], n[1], n.at(-2), n.at(-1)]; };
  const bendKey = plain.branches[0]!.bendKey;
  const bent = shareLines({ cards, chips, repos, edges, bends: new Map([["pair:local|mac", { x: 0, y: 40 }], [bendKey, { x: 8, y: 0 }]]) });
  assert.deepEqual(ends(bent.trunks[0]!.d), ends(plain.trunks[0]!.d), "the trunk still runs hub to card head");
  assert.equal(bent.trunks[0]!.mid.y, plain.trunks[0]!.mid.y + 30, "both control points moved 40: the middle moves 3/4 of that");
  assert.deepEqual(ends(bent.branches[0]!.d), ends(plain.branches[0]!.d), "the branch still lands on its folder");
  assert.equal(bent.branches[0]!.mid.x, plain.branches[0]!.mid.x + 6);
  assert.equal(bent.branches[1]!.d, plain.branches[1]!.d, "the other branch is not bent");
  assert.notEqual(plain.branches[0]!.bendKey, plain.branches[1]!.bendKey, "each branch has its own key");
});

test("a handle dragged by some distance moves the curve's middle by exactly that", () => {
  const p0 = { x: 0, y: 0 }, c1 = { x: 30, y: 0 }, c2 = { x: 70, y: 0 }, p3 = { x: 100, y: 0 };
  const start = { x: 3, y: -6 };
  const before = curve(p0, c1, c2, p3, start).mid;
  const after = curve(p0, c1, c2, p3, bendAfterDrag(start, { x: 12, y: 21 })).mid;
  assert.ok(Math.abs(after.x - before.x - 12) < 1e-9 && Math.abs(after.y - before.y - 21) < 1e-9);
  assert.deepEqual(curve(p0, c1, c2, p3).mid, { x: 50, y: 0 }, "unbent: the straight line's middle");
});

test("saved bends: only well-formed ones whose PCs are all still on the map", () => {
  const nodes = new Set(["a", "b"]);
  const kept = keptBends({
    "pair:a|b": { x: 4, y: -2, pcs: ["a", "b"] },
    "pair:a|gone": { x: 1, y: 1, pcs: ["a", "gone"] },
    "branch:x>y": { x: "1", y: 2, pcs: ["a"] },
    "branch:z>y": null,
    "pair:old": { x: 1, y: 1 },
    "pair:none": { x: 1, y: 1, pcs: [] },
  }, nodes);
  assert.deepEqual([...kept], [["pair:a|b", { x: 4, y: -2, pcs: ["a", "b"] }]]);
  assert.equal(keptBends("junk", nodes).size, 0);
  assert.equal(keptBends(null, nodes).size, 0);
});

// The review: a share cut and made again keeps the shape it was given.
test("a bend outlives its line while both PCs stay, and comes back when the line does", () => {
  const edges = [grant("mac/lepons-mac", "local")];
  const key = run(edges).trunks[0]!.key;
  const saved = { [key]: { x: 0, y: 40, pcs: ["local", "mac"] } };
  // the share is cut: no line, but both PCs are still on the map
  assert.equal(run([]).trunks.length, 0);
  const kept = keptBends(saved, new Set(cards.keys()));
  assert.ok(kept.has(key), "kept while its line is gone");
  // made again: drawn with the same bend
  const again = shareLines({ cards, chips, repos, edges, bends: kept });
  assert.equal(again.trunks[0]!.mid.y, run(edges).trunks[0]!.mid.y + 30);
  // a PC removed from the map takes it with it
  assert.equal(keptBends(saved, new Set(["local", "58"])).size, 0);
});

test("a press is a drag from DRAG_PX on; under it, a tap that may cut", () => {
  const at = { x: 100, y: 100 };
  assert.equal(isDrag(at, at), false, "no movement: a tap");
  assert.equal(isDrag(at, { x: 102, y: 102 }), false, "2.8px of jitter is still a tap: no bend stored, nothing redrawn");
  assert.equal(isDrag(at, { x: 100 + DRAG_PX, y: 100 }), true);
  assert.equal(isDrag(at, { x: 60, y: 130 }), true, "a real drag never cuts");
  assert.ok(DRAG_PX < 4, "anything that moved 4px or more is a drag, never a cut");
});

test("the gap between cards grows to fill the view, within its bounds", () => {
  // 1920 window: three cards spread out instead of keeping 160px.
  assert.equal(fillGap(1620, 3 * 224, 3, 160, 400), (1620 - 672) / 3);
  // two cards on a wide view stop at the most, not a window apart
  assert.equal(fillGap(1620, 2 * 224, 2, 160, 400), 400);
  // a narrow view never goes under the least
  assert.equal(fillGap(500, 2 * 224, 2, 160, 400), 160);
  assert.equal(fillGap(500, 224, 0, 48, 160), 160, "no rows: no division by zero");
});

// The owner: the point where a trunk splits has to move too, or tidying stays limited.
test("a moved hub takes the trunk end, its branches and its label with it; a bent branch keeps its bend", () => {
  const edges = [grant("mac/lepons-mac", "local"), grant("mac/마케팅자동화", "local")];
  const plain = run(edges);
  const fanKey = plain.fans[0]!.bendKey;
  assert.equal(fanKey, "fan:pair:local|mac>mac");
  const branchKey = plain.branches[0]!.bendKey;
  const moved = shareLines({ cards, chips, repos, edges, bends: new Map([[fanKey, { x: 30, y: -50 }]]) });
  const both = shareLines({ cards, chips, repos, edges, bends: new Map([[fanKey, { x: 30, y: -50 }], [branchKey, { x: 8, y: 4 }]]) });
  const nums = (d: string) => d.match(/-?[\d.]+/g)!.map(Number);
  const hub = moved.fans[0]!.hub;
  assert.deepEqual(hub, { x: plain.fans[0]!.hub.x + 30, y: plain.fans[0]!.hub.y - 50 }, "the hub (and the label drawn at it) moved by the drag");
  // pair keys sort the ends: local first, so macbook's hub is the trunk's last point
  assert.deepEqual(nums(moved.trunks[0]!.d).slice(-2), [hub.x, hub.y], "the trunk ends at the moved hub");
  for (const branch of moved.branches) {
    assert.deepEqual(nums(branch.d).slice(0, 2), [hub.x, hub.y], "every branch leaves from the moved hub");
    assert.deepEqual(branch.end, plain.branches.find((b) => b.bendKey === branch.bendKey)!.end, "and still lands on its folder");
  }
  assert.deepEqual(nums(moved.trunks[0]!.d).slice(0, 2), nums(plain.trunks[0]!.d).slice(0, 2), "the other end stays on the reader's card");
  // the bend is relative to the moved hub: same control-point offset, same ends
  const m = nums(moved.branches[0]!.d);
  const b = nums(both.branches[0]!.d);
  assert.deepEqual([b[0], b[1], b[6], b[7]], [m[0], m[1], m[6], m[7]]);
  assert.deepEqual([b[2]! - m[2]!, b[3]! - m[3]!, b[4]! - m[4]!, b[5]! - m[5]!], [8, 4, 8, 4]);
});

test("a saved hub position is kept while its two PCs are on the map", () => {
  const saved = { "fan:pair:local|mac>mac": { x: 5, y: 5, pcs: ["mac", "local"] }, "fan:pair:58|local>58": { x: 9, y: 9, pcs: ["58", "local"] } };
  assert.deepEqual([...keptBends(saved, new Set(["mac", "local"])).keys()], ["fan:pair:local|mac>mac"]);
});

// The re-review: a double tap on a line meant as a reset cut every share on its first tap.
test("a second still tap on the same line within the window is a double (reset, cut called off); otherwise a first (cut, held)", () => {
  const key = "pair:local|mac";
  assert.equal(tapKind(undefined, key, 1000), "first", "nothing before: a first tap, its cut held");
  assert.equal(tapKind({ key, at: 1000 }, key, 1000 + DOUBLE_TAP_MS - 1), "double", "soon after on the same line: a reset, no cut");
  assert.equal(tapKind({ key, at: 1000 }, key, 1000 + DOUBLE_TAP_MS), "double", "the window's own edge still counts");
  assert.equal(tapKind({ key, at: 1000 }, key, 1001 + DOUBLE_TAP_MS), "first", "too late: a new first tap");
  assert.equal(tapKind({ key: "pair:58|local", at: 1000 }, key, 1100), "first", "another line's tap is not half of a double");
});

// The re-check: a jittery tap queued a cut, a real drag on the same line followed, and the cut went off mid-bend.
test("a press on a line calls off its held cut; only a still tap left alone cuts, and a double tap never does", (t) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => mock.timers.reset());
  const key = "pair:local|mac";
  let cuts = 0;
  const cut = () => void cuts++;

  // tap, then press the same line again (a drag starts): no cut, ever
  const a = tapper();
  assert.equal(a.tap(key, 0, cut), "first");
  mock.timers.tick(100);
  a.press(key);
  mock.timers.tick(DOUBLE_TAP_MS * 2);
  assert.equal(cuts, 0, "the drag that followed the tap cut nothing");

  // a still tap left alone cuts once the window has passed
  const b = tapper();
  b.tap(key, 0, cut);
  mock.timers.tick(DOUBLE_TAP_MS - 1);
  assert.equal(cuts, 0, "held while it could still be a double tap");
  mock.timers.tick(1);
  assert.equal(cuts, 1);

  // a double tap: press, tap, press, tap -- a reset, no cut
  const c = tapper();
  c.press(key);
  c.tap(key, 0, cut);
  c.press(key);
  assert.equal(c.tap(key, 200, cut), "double");
  mock.timers.tick(DOUBLE_TAP_MS * 2);
  assert.equal(cuts, 1, "no cut from the double tap");

  // a press on another line leaves this one's cut held; a tap there lets it go at once
  const d = tapper();
  d.tap(key, 0, cut);
  d.press("pair:58|local");
  d.tap("pair:58|local", 50);
  assert.equal(cuts, 2, "the held cut went when another line was tapped");
});

// Two PCs reading one PC's folders from the same side of its card: their
// hubs sat on the folders' middle rows, which could be one spot, and the
// trunk to the higher PC could leave from the lower hub and cross the other.
const side = new Map([
  ["owner", { x: 692, y: 20, w: 224, h: 300, headY: 36 }],
  ["up", { x: 20, y: 0, w: 224, h: 300, headY: 16 }],
  ["down", { x: 20, y: 420, w: 224, h: 300, headY: 436 }],
]);
const own = (label: string) => ({ wireId: `owner/${label}`, ownerNodeId: "owner", label, kind: "folder" as const, root: `/${label}` });
const sideRepos = [own("a"), own("b"), own("c")];
const sideChips = new Map(sideRepos.map((repo, i) => [repo.wireId, { x: 704, y: 80 + i * 30, w: 200, h: 26 }]));
// "down" reads the upper folders, "up" the lower ones: left alone, the hubs would cross over
const sideEdges = [grant("owner/a", "down"), grant("owner/b", "down"), grant("owner/a", "up"), grant("owner/c", "up")];

test("two fans on one side of a card: apart, in the order their trunks go, labels clear of each other", () => {
  const lines = shareLines({ cards: side, chips: sideChips, repos: sideRepos, edges: sideEdges });
  const fanTo = (reader: string) => lines.fans.find((fan) => fan.reader === reader)!;
  const [up, down] = [fanTo("up"), fanTo("down")];
  assert.equal(up.side, "left");
  assert.equal(down.side, "left");
  assert.ok(up.hub.y < down.hub.y, "the hub to the higher PC is the higher one");
  assert.ok(down.hub.y - up.hub.y >= 26, "a label's height apart at least");
  assert.ok(!down.above, "the lower hub's label below it, clear of the upper one's");
  // every branch still lands on its own folder's row (a folder read by both: 3px either side)
  for (const branch of lines.branches) assert.ok(Math.abs(branch.end.y - (sideChips.get(branch.grant.repoWireId)!.y + 13)) <= 3);
});

// A saved hub move is an offset from where the hub was when it was made: its
// folders' middle row, 46px off the card. Re-ordering the other hubs on that
// side must not make it jump.
test("a hub the operator moved keeps its exact place when the cards around it are re-ordered", () => {
  const moved = new Map([["fan:pair:owner|up>owner", { x: -10, y: 5 }]]);
  const swapped = new Map([...side, ["up", { ...side.get("down")!, headY: 436 }], ["down", { ...side.get("up")!, headY: 16 }]]);
  for (const layout of [side, swapped]) {
    const lines = shareLines({ cards: layout, chips: sideChips, repos: sideRepos, edges: sideEdges, bends: moved });
    const up = lines.fans.find((fan) => fan.reader === "up")!;
    assert.deepEqual(up.hub, { x: 692 - 46 - 10, y: (93 + 153) / 2 + 5 });
  }
});

test("the top hub on a side has its label above, counting where a moved hub now sits", () => {
  // the "up" hub dragged 100px down: "down"'s is the top one now
  const lines = shareLines({ cards: side, chips: sideChips, repos: sideRepos, edges: sideEdges, bends: new Map([["fan:pair:owner|up>owner", { x: 0, y: 100 }]]) });
  const fanTo = (reader: string) => lines.fans.find((fan) => fan.reader === reader)!;
  assert.ok(fanTo("down").hub.y < fanTo("up").hub.y);
  assert.ok(fanTo("down").above, "top label above");
  assert.ok(!fanTo("up").above, "the one under it below");

  // "up" shares a folder back, high on its card: the pair alone would put the
  // label of owner's hub to "up" below it, on top of the hub under it
  const u = { wireId: "up/u", ownerNodeId: "up", label: "u", kind: "folder" as const, root: "/u" };
  const both = shareLines({
    cards: side, chips: new Map([...sideChips, [u.wireId, { x: 32, y: 40, w: 200, h: 26 }]]),
    repos: [...sideRepos, u], edges: [...sideEdges, grant("up/u", "owner")],
  });
  const ownerTo = (reader: string) => both.fans.find((fan) => fan.owner === "owner" && fan.reader === reader)!;
  assert.ok(ownerTo("up").hub.y < ownerTo("down").hub.y);
  assert.ok(ownerTo("up").above && !ownerTo("down").above);
});
