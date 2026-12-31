import assert from "node:assert/strict";
import { test } from "node:test";

import { atClose } from "./layout-file.ts";

test("a close keeps what is open, and a restart into an update says to reopen it unasked", () => {
  assert.deepEqual(atClose("now", { layout: "last", clean: true }, 5, false), { layout: "now", clean: true });
  assert.deepEqual(atClose("now", { clean: true }, undefined, true), { layout: "now", clean: true, resume: true });
});

test("a close with the restore question unanswered never loses the last layout", () => {
  assert.equal(atClose(undefined, { layout: "last", clean: true }, 5, false), undefined);
  assert.deepEqual(atClose(undefined, { layout: "last", clean: true }, 5, true), { layout: "last", clean: true, resume: true, at: 5 });
  assert.equal(atClose(undefined, { layout: "last", clean: false }, undefined, true), undefined); // a crash is asked about again
  assert.equal(atClose(undefined, { clean: true }, undefined, true), undefined);
});
