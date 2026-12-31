import { test } from "node:test";
import assert from "node:assert/strict";
import { playVersion, shouldAsk } from "./update-ask.ts";

test("a newer store version asks", () => {
  assert.equal(shouldAsk("1.0.14", "1.0.15", undefined), true);
});

test("the same or an older store version does not ask", () => {
  assert.equal(shouldAsk("1.0.15", "1.0.15", undefined), false);
  assert.equal(shouldAsk("1.0.16", "1.0.15", undefined), false);
});

test("the declined version does not ask again", () => {
  assert.equal(shouldAsk("1.0.14", "1.0.15", "1.0.15"), false);
});

test("a version newer than the declined one asks", () => {
  assert.equal(shouldAsk("1.0.14", "1.0.16", "1.0.15"), true);
});

test("Play's page says its version; any other page says none", () => {
  assert.equal(playVersion('x,[[["1.0.16"]],[[[35]],[[[24,"7.0"]]]]'), "1.0.16");
  assert.equal(playVersion("<html>not found</html>"), undefined);
});

test("no store version does not ask", () => {
  assert.equal(shouldAsk("1.0.14", undefined, undefined), false);
});
