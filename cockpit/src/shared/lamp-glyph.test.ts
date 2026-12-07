import assert from "node:assert/strict";
import { test } from "node:test";
import { lampGlyph } from "./lamp-glyph.ts";

test("each status draws its own glyph", () => {
  assert.equal(lampGlyph("working", true), "spinner");
  assert.equal(lampGlyph("working", false), "spinner");
  assert.equal(lampGlyph("waiting", false), "ask");
  assert.equal(lampGlyph("failed", false), "cross");
  assert.equal(lampGlyph("idle", false), "dot");
  assert.equal(lampGlyph("shellOnly", false), "ring");
});

test("done is a check only after a finished turn, else fresh", () => {
  assert.equal(lampGlyph("done", true), "check");
  assert.equal(lampGlyph("done", false), "fresh");
});
