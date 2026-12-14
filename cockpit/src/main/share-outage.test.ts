import { test } from "node:test";
import assert from "node:assert/strict";

import { beginOutage, cutOff, failedTry, joinRunning, olderThanTunnel, quietRetry, retryable, tellAfterMs, type Outage } from "./share-outage.ts";

// A PC with no lines drawn still gets an endpoint (browser tools), but nobody asked it to share: its endpoint going
// down or not coming up is no share outage to show or tell about, only a quiet retry.
test("an endpoint down on a PC with no lines is no outage; one with lines is", () => {
  const outages = new Map<string, Outage>();
  assert.equal(beginOutage(outages, "pc", false, 5), false);
  assert.equal(outages.size, 0);
  assert.equal(beginOutage(outages, "pc", true, 5), true);
  assert.deepEqual(outages.get("pc"), { since: 5, attempts: 0, told: false });
});

// Without an outage to count in, a refusal that retrying cannot fix still stops the retries (fail2ban).
test("a hopeless reason stops retrying even with no outage", () => {
  for (const reason of ["auth_failed", "host_key_unknown", "host_key_changed", "forward_denied"]) assert.equal(retryable(reason), false, reason);
  assert.equal(retryable("connect_timeout"), true);
  assert.equal(retryable(undefined), true);
  // ensureKeyReady words a key problem as a sentence: no code to call transient, so no retry.
  assert.equal(retryable("The key file C:/x/id_ed25519 could not be read"), false);
});

// A PC with no lines whose tunnel dropped and which then went off is not dialled every minute while Lepons runs:
// only with a session there up, and a session coming up tries again by itself.
test("a PC with no lines and no session up stops retrying", () => {
  assert.equal(quietRetry("connect_timeout", false), false);
  assert.equal(quietRetry("connect_timeout", true), true);
  assert.equal(quietRetry("auth_failed", true), false);
});

test("a machine that is away is retried, and the operator hears once it lasts", () => {
  const outage: Outage = { since: 0, attempts: 0, told: false };
  assert.deepEqual(failedTry(outage, "connect_timeout", 10_000, true), { retry: true, tell: false }, "a hiccup is not worth a popup");
  assert.deepEqual(failedTry(outage, "no_route", tellAfterMs, true), { retry: true, tell: true });
  assert.deepEqual(failedTry(outage, "no_route", tellAfterMs * 3, true), { retry: true, tell: false }, "once per outage");
  assert.equal(outage.attempts, 3);
  assert.equal(outage.reason, "no_route");
});

// A machine that is off is not an MCP problem: nothing is said about it until
// a session there connects -- and the telling it would have had is kept for then.
test("with no session connected there, the outage is retried quietly", () => {
  const outage: Outage = { since: 0, attempts: 0, told: false };
  assert.deepEqual(failedTry(outage, "connect_timeout", tellAfterMs * 10, false), { retry: true, tell: false });
  assert.deepEqual(failedTry(outage, "auth_failed", 1, false), { retry: false, tell: false });
  assert.equal(outage.told, false);
  assert.deepEqual(failedTry(outage, "auth_failed", 2, true), { retry: false, tell: true });
});

// Failed logins repeated every minute get an address banned, and waiting
// cannot fix a key the node does not accept -- so this stops and says so.
test("a refusal that retrying cannot fix stops the retries and is told at once", () => {
  for (const reason of ["auth_failed", "host_key_unknown", "host_key_changed", "forward_denied"]) {
    const outage: Outage = { since: 0, attempts: 0, told: false };
    assert.deepEqual(failedTry(outage, reason, 1, true), { retry: false, tell: true }, reason);
  }
});

test("a failure with no reason keeps the last one it had", () => {
  const outage: Outage = { since: 0, attempts: 0, told: false };
  failedTry(outage, "refused", 1, true);
  failedTry(outage, undefined, 2, true);
  assert.equal(outage.reason, "refused");
});

test("only an agent older than the tunnel is offered the reconnect", () => {
  const listing = [
    "lepons-api-1a2b3c4d 1000", // started 1000s before the machine's now
    "lepons-web-5e6f7a8b 1990", // started 10s ago, after the tunnel came back
    "other-work 500",
    "Welcome to the node", // login noise the shell may print
    "@now 2000",
  ].join("\n");
  assert.deepEqual(olderThanTunnel(listing, ["lepons-api-1a2b3c4d", "lepons-web-5e6f7a8b", "lepons-gone-00000000"], 60), ["lepons-api-1a2b3c4d"]);
  assert.deepEqual(olderThanTunnel(listing.replace("@now 2000", ""), ["lepons-api-1a2b3c4d"], 60), [], "no clock reading, no claim");
});

test("a session not seen at its endpoint since the share came back is cut off; one seen since is not", () => {
  const seen = new Map([["pc::a", 900], ["pc::b", 1000], ["pc::c", 1500]]);
  assert.deepEqual(cutOff(["pc::a", "pc::b", "pc::c", "pc::never"], seen, 1000), ["pc::a", "pc::never"]);
});

test("a share asked for while one is opening joins it rather than opening a second", async () => {
  const running = new Map<string, Promise<number>>();
  let opened = 0;
  let finish!: (value: number) => void;
  const open = () => { opened += 1; return new Promise<number>((resolve) => { finish = resolve; }); };
  const first = joinRunning(running, "pc-b", open);
  const second = joinRunning(running, "pc-b", open);
  assert.equal(second, first);
  assert.equal(opened, 1);
  finish(1);
  assert.equal(await second, 1);
  // Settled, so the next ask is a new attempt -- a retry after a failure must still run.
  await joinRunning(running, "pc-b", async () => { opened += 1; return 2; });
  assert.equal(opened, 2);
});
