import { test } from "node:test";
import assert from "node:assert/strict";
import { pushBody } from "./push-body.ts";

test("the push-token body: a token, null with holds when refused, nothing when getting one failed", () => {
  const token = "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]";
  assert.deepEqual(pushBody(token, true), { token, prefs: { done: true, holds: true } });
  assert.deepEqual(pushBody(null, true), { token: null, prefs: { done: true, holds: true } }, "notifications refused: holds still sent");
  assert.equal(pushBody(undefined, true), undefined, "a failed token: the PC's own is kept");
});
