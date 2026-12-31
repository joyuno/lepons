import { strict as assert } from "node:assert";
import { test } from "node:test";

import { parseKey } from "./keys.ts";

test("parseKey: names, modifiers, unknown", () => {
  assert.deepEqual(parseKey("Enter"), { keyCode: "Enter", modifiers: [], char: true });
  assert.deepEqual(parseKey("ArrowDown"), { keyCode: "Down", modifiers: [], char: false });
  assert.deepEqual(parseKey("Control+a"), { keyCode: "a", modifiers: ["control"], char: false });
  assert.deepEqual(parseKey("Control+Shift+K")!.modifiers, ["control", "shift"]);
  assert.deepEqual(parseKey("Meta+v")!.modifiers, ["meta"]);
  assert.equal(parseKey("F12")!.keyCode, "F12");
  assert.equal(parseKey("Hyper+a"), undefined);
  assert.equal(parseKey("toString+a"), undefined);
  assert.equal(parseKey(""), undefined);
  assert.equal(parseKey("Control+Enter")!.char, false);
  assert.equal(parseKey("Tab")!.char, false);
  assert.equal(parseKey("Shift+Enter")!.char, true);
  assert.equal(parseKey("a")!.char, true);
});
