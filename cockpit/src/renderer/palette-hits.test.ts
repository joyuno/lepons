import { test } from "node:test";
import assert from "node:assert/strict";

import { marked, paletteHits, withWords, type PaletteItem } from "./palette-hits.ts";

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

test("an address query adds an address row first; words and empty do not", () => {
  assert.deepEqual(paletteHits("localhost:3000", [])[0], { kind: "address", url: "http://localhost:3000/", title: "http://localhost:3000/", sub: "" });
  assert.ok(!paletteHits("react", items).some((i) => i.kind === "address"));
  assert.ok(!paletteHits("", items).some((i) => i.kind === "address"));
});

test("a dotted folder name keeps its folder first, the address row last", () => {
  const dotted: PaletteItem[] = [...items, { kind: "project", nodeId: "n", repoId: "r3", title: "my.app", sub: "pc" }];
  const hits = paletteHits("my.app", dotted);
  assert.equal(hits[0]!.kind, "project");
  assert.equal(hits.at(-1)!.kind, "address");
});

const said = (id: string): Extract<PaletteItem, { kind: "said" }> => ({ kind: "said", nodeId: "n", repoId: "r", past: { ...past, id }, title: "t", sub: "", snippet: "a demo" });

test("the row that looks through what was said is the last, from 2 characters on, and not for an address", () => {
  const kinds = (query: string) => withWords(query, paletteHits(query, items)).map((item) => item.kind);
  assert.equal(kinds("demo").at(-1), "words");
  assert.deepEqual(kinds("없는 말"), ["words"]);
  assert.deepEqual(kinds("말 "), []);
  assert.ok(!kinds("").includes("words"));
  assert.ok(!kinds("localhost:3000").includes("words"));
});

test("once looked, what was found takes that row's place, a talk listed by its title left out", () => {
  const hits = paletteHits("demo", items);
  assert.deepEqual(withWords("demo", hits, []), hits);
  assert.deepEqual(withWords("demo", hits, [said("p1"), said("p2")]).slice(hits.length), [said("p2")]);
});

test("a match is marked whatever its case or characters; none is no mark", () => {
  assert.deepEqual(marked("…see F(A) here", "f(a)"), ["…see ", "F(A)", " here"]);
  assert.deepEqual(marked("배포 끝", "배포"), ["", "배포", " 끝"]);
  assert.deepEqual(marked("a b", "a  b"), ["a b", "", ""]);
});
