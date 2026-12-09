import { test } from "node:test";
import assert from "node:assert/strict";

import { awayClose, awayCloseMinutes } from "./away-close.ts";

test("away close is off unless 2h or 8h was picked", () => {
  assert.equal(awayCloseMinutes("2h"), 120);
  assert.equal(awayCloseMinutes("8h"), 480);
  for (const stored of [undefined, "", "off", "120", 120, "1h"]) {
    assert.equal(awayCloseMinutes(stored), 0, String(stored));
    assert.equal(awayClose(stored), "off", String(stored));
  }
});
