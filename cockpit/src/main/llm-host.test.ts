import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { channels } from "../shared/ipc.ts";
import { startLlmHost } from "./llm-host.ts";

test("a key goes in only behind the Authenticator, and one code shows the keys for 30 minutes", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "llm-host-"));
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  let ready = false;
  const used = new Set<string>();
  let renew = () => {};
  const host = startLlmHost({
    userData: dir,
    ipcMain: { handle: (channel: string, run: (event: unknown, ...args: unknown[]) => unknown) => void handlers.set(channel, run) } as never,
    nodes: () => [],
    machineOf: () => { throw new Error("no machine"); },
    sshOptions: () => { throw new Error("no ssh"); },
    vault: { isEncryptionAvailable: () => true, encryptString: (text) => Buffer.from(text).reverse(), decryptString: (data) => Buffer.from(data).reverse().toString() },
    // The phone's check, as phone-host gives it: one code, once.
    twoFactor: { ready: () => ready, check: (code) => !used.has(code) && /^(123456|654321)$/.test(code) && Boolean(used.add(code)), onRenew: (listener) => (renew = listener) },
  });
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args);
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  try {
    const early = await call(channels.llmKeyAdd, "server", "a", "token-for-vllm-0000") as { id: string; sealed?: true };
    assert.equal(early.sealed, true, "no Authenticator: kept and used, never shown");
    assert.equal(await call(channels.llmKeyUnlock, "123456"), "nototp");
    ready = true;
    const made = await call(channels.llmKeyAdd, "server", "a", "token-for-vllm-1234") as { id: string };
    assert.equal(await call(channels.llmKeyReveal, made.id), "locked", "masked until a code is typed");
    assert.equal(await call(channels.llmKeyUnlock, "000000"), "wrong");
    assert.equal(await call(channels.llmKeyUnlock, "123456"), 1_000_000 + 30 * 60_000);
    assert.equal(await call(channels.llmKeyReveal, made.id), "token-for-vllm-1234");
    assert.equal(await call(channels.llmKeyReveal, early.id), "locked", "a key put in with no Authenticator stays hidden");
    assert.equal(((await call(channels.llmList)) as { unlockedUntil?: number }).unlockedUntil, 1_000_000 + 30 * 60_000);
    assert.equal(await call(channels.llmKeyUnlock, "123456"), "wrong", "a code opens once");
    t.mock.timers.tick(30 * 60_000);
    assert.equal(await call(channels.llmKeyReveal, made.id), "locked", "hidden again after 30 minutes");
    assert.equal(((await call(channels.llmList)) as { unlockedUntil?: number }).unlockedUntil, undefined);

    // Registered anew mid-window: shut at once, and the key kept from before is never shown again.
    assert.equal(typeof await call(channels.llmKeyUnlock, "654321"), "number");
    renew();
    assert.equal(await call(channels.llmKeyReveal, made.id), "locked");
    assert.equal(((await call(channels.llmList)) as { keys: Array<{ id: string; sealed?: true }> }).keys.find((key) => key.id === made.id)!.sealed, true);
  } finally {
    host.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("accounts: a login of its own is added, renamed and removed; a token's name is its key's; a limit outlives a restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "llm-host-"));
  const start = () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const host = startLlmHost({
      userData: dir,
      ipcMain: { handle: (channel: string, run: (event: unknown, ...args: unknown[]) => unknown) => void handlers.set(channel, run) } as never,
      nodes: () => [],
      machineOf: () => { throw new Error("no machine"); },
      sshOptions: () => { throw new Error("no ssh"); },
      vault: { isEncryptionAvailable: () => true, encryptString: (text) => Buffer.from(text), decryptString: (data) => Buffer.from(data).toString() },
      twoFactor: { ready: () => false, check: () => false, onRenew: () => {} },
    });
    return { host, call: (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args) as Promise<unknown> };
  };
  try {
    const first = start();
    const token = await first.call(channels.llmKeyAdd, "claude", "업무", `sk-ant-oat01-${"x".repeat(30)}`) as { id: string };
    let accounts = await first.call(channels.accountAdd, "claude", "개인") as { order: string[]; names: Record<string, string>; logins: string[] };
    const login = accounts.logins[0]!;
    assert.match(login, /^login-/);
    assert.deepEqual(accounts.order, ["", token.id, login], "the PC's login, then the token, then the new login");
    assert.equal(accounts.names[login], "개인");
    await first.call(channels.accountRename, "claude", token.id, "회사");
    assert.equal(((await first.call(channels.llmList)) as { keys: Array<{ label: string }> }).keys[0]!.label, "회사", "the token's key is renamed, so 내 API 키 agrees");
    accounts = await first.call(channels.accountRename, "claude", "", "집 PC") as typeof accounts;
    assert.equal(accounts.names[""], "집 PC", "the PC's own login can be named too");
    first.host.markSpent("claude", login, Date.now() + 60_000);
    first.host.markSpent("claude", "", Date.now() - 1);
    first.host.stop();

    const again = start();
    const kept = again.host.accounts("claude");
    assert.ok(kept.spent?.[login], "a limit is kept across a restart");
    assert.equal(kept.spent?.[""], undefined, "one already over is dropped");
    again.host.markSpent("claude", token.id, Date.now() + 60_000);
    const cleared = await again.call(channels.claudeAccountsSet, { spent: { [login]: 0, [token.id + "x"]: Date.now() + 9e9 } }, "claude") as { spent?: Record<string, number> };
    assert.deepEqual(Object.keys(cleared.spent ?? {}), [login], "a mark is taken off by hand, and none is put on");
    accounts = await again.call(channels.accountRemove, "claude", login) as typeof accounts;
    assert.deepEqual(accounts.order, ["", token.id]);
    assert.equal(accounts.names[login], undefined);
    assert.deepEqual((await again.call(channels.accountRemove, "claude", token.id) as typeof accounts).order, ["", token.id], "a token goes from 내 API 키, not from here");
    assert.deepEqual(again.host.accounts("codex").order, [""], "Codex's accounts are its own");
    again.host.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Cursor's accounts are its API keys in 내 API 키, and it takes no login of its own", async () => {
  const dir = mkdtempSync(join(tmpdir(), "llm-host-"));
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const host = startLlmHost({
    userData: dir,
    ipcMain: { handle: (channel: string, run: (event: unknown, ...args: unknown[]) => unknown) => void handlers.set(channel, run) } as never,
    nodes: () => [],
    machineOf: () => { throw new Error("no machine"); },
    sshOptions: () => { throw new Error("no ssh"); },
    vault: { isEncryptionAvailable: () => true, encryptString: (text) => Buffer.from(text), decryptString: (data) => Buffer.from(data).toString() },
    twoFactor: { ready: () => false, check: () => false, onRenew: () => {} },
  });
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args) as Promise<unknown>;
  try {
    const key = await call(channels.llmKeyAdd, "cursor", "", "key_0123456789abcdef0123456789") as { id: string; label: string };
    assert.equal(key.label, "Cursor");
    assert.deepEqual(host.accounts("agent").order, ["", key.id]);
    assert.deepEqual(host.accounts("claude").order, [""], "a Cursor key is not a Claude account");
    assert.deepEqual((await call(channels.accountAdd, "agent", "개인") as { order: string[] }).order, ["", key.id], "no login of its own for Cursor");
    assert.equal((await call(channels.accountAdd, "grok", "개인") as { logins: string[] }).logins.length, 1, "Grok takes one");
  } finally {
    host.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
