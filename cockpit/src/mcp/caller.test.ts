import { test } from "node:test";
import assert from "node:assert/strict";

import { callerSession, NO_SESSION_KEY, sessionHeaderValue } from "./caller.ts";

const unknown = "session_unknown: start this agent from a Lepons session";

test("the header names an open AI session of this PC", () => {
  assert.deepEqual(callerSession("local::r1", "local", ["local::r1", "local::r2"]), { ok: true, key: "local::r1" });
  assert.deepEqual(callerSession(["local::r1"], "local", ["local::r1"]), { ok: true, key: "local::r1" });
});

test("another PC's session, or one not open, is refused", () => {
  assert.deepEqual(callerSession("mac::r1", "local", ["local::r1", "mac::r1"]), { ok: false, error: unknown });
  assert.deepEqual(callerSession("local::gone", "local", ["local::r1"]), { ok: false, error: unknown });
  // A name that only starts like this PC's is not this PC's.
  assert.deepEqual(callerSession("localhost::r1", "local", ["local::r1", "localhost::r1"]), { ok: false, error: unknown });
});

test("no header, or one never expanded: one open session is it, two are unknown", () => {
  for (const h of [undefined, "", "{env:LEPONS_SESSION}", "${env:LEPONS_SESSION}", "$LEPONS_SESSION"]) {
    assert.deepEqual(callerSession(h, "local", ["local::r1"]), { ok: true, key: "local::r1" }, String(h));
    assert.deepEqual(callerSession(h, "local", ["local::r1", "local::r2"]), { ok: false, error: unknown }, String(h));
  }
  assert.deepEqual(callerSession(undefined, "local", []), { ok: false, error: unknown });
  // Another PC's open session does not make this PC's lone session ambiguous.
  assert.deepEqual(callerSession(undefined, "local", ["local::r1", "mac::r1"]), { ok: true, key: "local::r1" });
});

// Claude (and Grok) expand ${LEPONS_SESSION}: its text unexpanded is one started outside Lepons, e.g. typed in a terminal.
test("Claude's header unexpanded is no Lepons session, even with one open", () => {
  assert.deepEqual(callerSession("${LEPONS_SESSION}", "local", ["local::r1"]), { ok: false, error: unknown });
  assert.deepEqual(callerSession(["${LEPONS_SESSION}"], "local", ["local::r1"]), { ok: false, error: unknown });
});

// A delegated or scheduled run sends NO_SESSION_KEY: it is no session, not the PC's only one.
test("the no-session key is never a session, even with one open", () => {
  assert.equal(NO_SESSION_KEY, "-");
  assert.deepEqual(callerSession(NO_SESSION_KEY, "local", ["local::r1"]), { ok: false, error: unknown });
  assert.deepEqual(callerSession([NO_SESSION_KEY], "local", ["local::r1"]), { ok: false, error: unknown });
});

test("a key with letters a header cannot carry (a Korean folder) goes encoded, and is read back as the key", () => {
  const key = "mac::/Users/admin/Downloads/마케팅자동화";
  const sent = sessionHeaderValue(key);
  assert.match(sent, /^[\x21-\x7e]+$/, "only printable ASCII in the header");
  assert.deepEqual(callerSession(sent, "mac", [key]), { ok: true, key });
  // A session started before the encoding: its raw key still names it.
  assert.deepEqual(callerSession("local::r1", "local", ["local::r1", "local::r2"]), { ok: true, key: "local::r1" });
  assert.deepEqual(callerSession("local::100%", "local", ["local::100%", "local::r2"]), { ok: true, key: "local::100%" });
  assert.equal(sessionHeaderValue(NO_SESSION_KEY), NO_SESSION_KEY);
});
