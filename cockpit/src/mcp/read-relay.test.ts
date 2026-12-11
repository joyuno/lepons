import { test } from "node:test";
import assert from "node:assert/strict";

import { readRelay } from "./read-relay.ts";
import type { RepoReadEvent } from "./server.ts";

const event = (id: string, phase: "start" | "end", wireId = "w1"): RepoReadEvent => ({ id, phase, reader: "r", wireId, kind: "file", target: "a.md" });
const source = { sourceNode: "PC", sourceLabel: "docs" };

test("a refused read (not granted) is not drawn, start or end", () => {
  const sent: unknown[] = [];
  const relay = readRelay(() => false, () => source, (read) => sent.push(read));
  relay(event("1", "start"));
  relay(event("1", "end"));
  assert.deepEqual(sent, []);
});

test("an end follows its start's source even when the folder is gone", () => {
  const sent: Array<{ id: string; phase: string; sourceLabel: string }> = [];
  let gone = false;
  const relay = readRelay(() => !gone, () => source, (read) => sent.push(read));
  relay(event("1", "start"));
  gone = true;
  relay(event("1", "end"));
  assert.deepEqual(sent.map((s) => [s.id, s.phase, s.sourceLabel]), [["1", "start", "docs"], ["1", "end", "docs"]]);
  relay(event("1", "end"));
  assert.equal(sent.length, 2);
});

test("a throwing resolver never escapes", () => {
  const relay = readRelay(() => true, () => { throw new Error("x"); }, () => {});
  assert.doesNotThrow(() => relay(event("1", "start")));
});
