import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cursorOnSubmit } from "./submit-row.ts";

const fixture = (name: string) => readFileSync(new URL(`../../../cockpit/src/phone/fixtures/${name}`, import.meta.url), "utf8").split("\n");

test("Enter is for the Submit row only when the cursor is drawn on it", () => {
  assert.equal(cursorOnSubmit(fixture("claude-345-ask-multi-submit.txt")), true);
  assert.equal(cursorOnSubmit(fixture("claude-345-ask-multi.txt")), false);
});
