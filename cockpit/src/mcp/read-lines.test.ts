import { test } from "node:test";
import assert from "node:assert/strict";

import { lineRange } from "./read-lines.ts";

test("lineRange cuts an inclusive 1-based range", () => {
  const body = "a\nb\nc\nd\n";
  assert.deepEqual(lineRange(body, "2-3"), { ok: true, text: "b\nc", from: 2, to: 3, total: 4 });
  assert.deepEqual(lineRange(body, "3-"), { ok: true, text: "c\nd", from: 3, to: 4, total: 4 });
  assert.deepEqual(lineRange(body, "3-99"), { ok: true, text: "c\nd", from: 3, to: 4, total: 4 });
  assert.deepEqual(lineRange("a\nb", "2-2"), { ok: true, text: "b", from: 2, to: 2, total: 2 });
});

test("lineRange refuses a start past the end and a malformed range", () => {
  const body = "a\nb\nc\nd\n";
  assert.deepEqual(lineRange(body, "5-"), { ok: false, error: "lines_out_of_range: file has 4 lines" });
  assert.deepEqual(lineRange("", "1-"), { ok: false, error: "lines_out_of_range: file has 0 lines" });
  for (const bad of ["3", "0-2", "4-2", "a-b", "-3", "2-3-4", " 2-3"]) {
    assert.deepEqual(lineRange(body, bad), { ok: false, error: 'bad_lines: use "120-180" or "120-"' });
  }
});
