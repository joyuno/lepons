import { test } from "node:test";
import assert from "node:assert/strict";

import type { AgentAccount } from "../shared/ipc.ts";
import { bareButInstalledIsUnknown, hasSubscriptionLogin, LoginCache } from "./subscription-login.ts";

const acc = (kind: AgentAccount["kind"], rest: Partial<AgentAccount> = {}): AgentAccount => ({ kind, version: "1", ...rest });

test("hasSubscriptionLogin reads a Claude or Codex login, a definite none, or unknown", () => {
  assert.equal(hasSubscriptionLogin([acc("claude", { signedIn: true })]), true);
  assert.equal(hasSubscriptionLogin([acc("claude", { signedIn: false }), acc("codex", { signedIn: true })]), true);
  assert.equal(hasSubscriptionLogin([acc("claude", { signedIn: false }), acc("codex", { signedIn: false })]), false);
  assert.equal(hasSubscriptionLogin([acc("claude", { signedIn: false }), { kind: "codex" }]), false, "not installed is a definite none");
  assert.equal(hasSubscriptionLogin([acc("claude"), acc("codex", { signedIn: false })]), undefined, "a CLI that cannot say");
  assert.equal(hasSubscriptionLogin([acc("claude", { unknown: true }), acc("codex", { signedIn: false })]), undefined);
  assert.equal(hasSubscriptionLogin([{ kind: "claude" }, acc("codex", { signedIn: true })]), true, "codex alone, claude not installed");
  assert.equal(hasSubscriptionLogin([acc("grok", { signedIn: true })]), false);
});

function cache(answers: Array<AgentAccount[] | Error>) {
  let clock = 0;
  const probed: string[] = [];
  const c = new LoginCache(async (node) => {
    probed.push(node);
    await Promise.resolve();
    const next = answers.shift() ?? [];
    if (next instanceof Error) throw next;
    return next;
  }, () => clock);
  return { c, probed, advance: (ms: number) => (clock += ms) };
}
const yes = [acc("claude", { signedIn: true })];
const no = [acc("claude", { signedIn: false })];

test("a true is kept 60 s, a false 10 s, and concurrent checks share one probe", async () => {
  const t = cache([yes, yes, no, no]);
  assert.deepEqual(await Promise.all([t.c.check("n"), t.c.check("n")]), [true, true]);
  assert.equal(t.probed.length, 1);
  t.advance(59_000);
  assert.equal(await t.c.check("n"), true);
  assert.equal(t.probed.length, 1);
  t.advance(2_000);
  assert.equal(await t.c.check("n"), true);
  assert.equal(t.probed.length, 2);
  t.advance(61_000);
  assert.equal(await t.c.check("n"), false);
  t.advance(9_000);
  assert.equal(await t.c.check("n"), false);
  assert.equal(t.probed.length, 3);
  t.advance(2_000);
  await t.c.check("n");
  assert.equal(t.probed.length, 4);
});

test("an unknown or failed probe is kept only 5 s; get is the last known and refreshes when stale", async () => {
  const t = cache([[acc("claude")], new Error("ssh"), no]);
  assert.equal(await t.c.check("n"), undefined);
  assert.equal(await t.c.check("n"), undefined);
  assert.equal(t.probed.length, 1, "not asked again within 5 s");
  t.advance(6_000);
  assert.equal(await t.c.check("n"), undefined);
  assert.equal(t.probed.length, 2);
  t.advance(6_000);
  assert.equal(t.c.get("n"), undefined, "a stale unknown; kicks a refresh");
  await new Promise((r) => setImmediate(r));
  assert.equal(t.c.get("n"), false);
  assert.equal(t.probed.length, 3);
});

test("a bare kind whose binary exists is unknown when the answer would be a no", async () => {
  const bare: AgentAccount[] = [{ kind: "claude" }, { kind: "codex" }];
  const there = async (kind: string) => kind === "claude";
  assert.deepEqual(await bareButInstalledIsUnknown(bare, there), [{ kind: "claude", unknown: true }, { kind: "codex" }]);
  assert.equal(hasSubscriptionLogin(await bareButInstalledIsUnknown(bare, there)), undefined);
  assert.equal(hasSubscriptionLogin(await bareButInstalledIsUnknown(bare, async () => false)), false, "really not installed");
  const signed = [{ kind: "claude" as const }, acc("codex", { signedIn: true })];
  assert.deepEqual(await bareButInstalledIsUnknown(signed, async () => { throw new Error("not asked"); }), signed);
});
