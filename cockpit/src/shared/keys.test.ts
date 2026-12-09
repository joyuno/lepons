import { strict as assert } from "node:assert";
import { test } from "node:test";

import { parseKey } from "./keys.ts";

test("parseKey: names, modifiers, unknown", () => {
  assert.deepEqual(parseKey("Enter"), { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 0, text: "\r" });
  assert.equal(parseKey("ArrowDown")!.windowsVirtualKeyCode, 40);
  assert.deepEqual(parseKey("Control+a"), { key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 });
  assert.equal(parseKey("Shift+Tab")!.modifiers, 8);
  assert.equal(parseKey("Control+Shift+K")!.modifiers, 10);
  assert.equal(parseKey("Meta+v")!.modifiers, 4);
  assert.equal(parseKey("Hyper+a"), undefined);
  assert.equal(parseKey(""), undefined);
  assert.equal(parseKey("Control+Enter")!.text, undefined);
  assert.equal(parseKey("Shift+Tab")!.text, undefined);
  assert.equal(parseKey("Tab")!.text, undefined);
  assert.equal(parseKey("Enter")!.text, "\r");
  assert.equal(parseKey("Shift+Enter")!.text, "\r");
});
