import { test } from "node:test";
import assert from "node:assert/strict";

import { paletteHits, type PaletteItem } from "./palette-hits.ts";

const past = { agent: "claude", id: "p1", title: "demo setup", at: 1 } as const;
const items: PaletteItem[] = [
  { kind: "past", nodeId: "n", repoId: "r", past, title: "demo setup", sub: "Claude" },
  { kind: "bot", botId: "b", title: "Nightly", sub: "PC · web-demo" },
  { kind: "session", key: "k", title: "pc · web-demo", sub: "" },
  { kind: "project", nodeId: "n", repoId: "r", title: "web-demo", sub: "pc" },
  { kind: "project", nodeId: "n", repoId: "r2", title: "Lepons", sub: "pc" },
];

test("empty query: projects, sessions, bots, no past", () => {
  assert.deepEqual(paletteHits("", items).map((item) => item.kind), ["project", "project", "session", "bot"]);
});

test("matches are case-insensitive", () => {
  const hits = paletteHits("DEMO", items);
  assert.ok(hits.some((item) => item.kind === "project" && item.title === "web-demo"));
  assert.ok(hits.some((item) => item.kind === "session"));
});

test("title start, then title inside, then sub only", () => {
  const hits = paletteHits("demo", items);
  assert.equal(hits[0]!.title, "demo setup"); // starts with it
  assert.equal(hits.at(-1)!.kind, "bot"); // only its sub holds it
  assert.deepEqual(hits.slice(1, 3).map((item) => item.kind), ["project", "session"]); // inside the title
});

test("limit defaults to 50", () => {
  const many: PaletteItem[] = Array.from({ length: 80 }, (_, i) => ({ kind: "project", nodeId: "n", repoId: String(i), title: `p${i}`, sub: "" }));
  assert.equal(paletteHits("", many).length, 50);
  assert.equal(paletteHits("p", many, 5).length, 5);
});
