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
    assert.ok((again.host.accounts("claude").back?.[token.id] ?? 0) > 0, "a mark taken off by hand is noted as back now");
    assert.equal(again.host.accounts("claude").back?.[login], undefined);
    const byReading = await again.call(channels.claudeAccountsSet, { back: { [login]: 0 } }, "claude") as { back?: Record<string, number> };
    assert.ok((byReading.back?.[login] ?? 0) > 0, "an account full only by its reading is taken off by hand too");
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

test("a bot's 내 LLM goes by its own id; one removed since is unreachable, not another model", async () => {
  const dir = mkdtempSync(join(tmpdir(), "llm-host-"));
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const local = { id: "local", kind: "local" } as never;
  const host = startLlmHost({
    userData: dir,
    ipcMain: { handle: (channel: string, run: (event: unknown, ...args: unknown[]) => unknown) => void handlers.set(channel, run) } as never,
    nodes: () => [],
    machineOf: () => { throw new Error("no machine"); },
    sshOptions: () => { throw new Error("no ssh"); },
    vault: { isEncryptionAvailable: () => true, encryptString: (text) => Buffer.from(text).reverse(), decryptString: (data) => Buffer.from(data).reverse().toString() },
    twoFactor: { ready: () => false, check: () => false, onRenew: () => {} },
  });
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args);
  try {
    await call(channels.llmSave, { name: "GPU PC · Qwen", baseUrl: "http://127.0.0.1:1/v1", model: "qwen" });
    const [one] = host.llms();
    assert.deepEqual(host.llms().map((l) => l.name), ["GPU PC · Qwen"]);
    assert.deepEqual(Object.keys(one!).sort(), ["id", "name"], "never the URL or a key");
    await call(channels.setFolderLlm, "local", "r1", one!.id);
    assert.equal(await host.launchFor("local::r1::bot:리뷰어", local, "gone"), "unreachable");
    assert.equal(await host.launchFor("local::r1::bot:리뷰어", local), "", "a bot with no llmId has none: the folder's is not borrowed");
  } finally {
    host.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a bot's own LLM wins over its folder's; a folder keeps its own", async () => {
  const { createServer } = await import("node:http");
  const server = createServer((_req, res) => res.end(JSON.stringify({ data: [{ id: "qwen" }, { id: "llama" }] })));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
  const dir = mkdtempSync(join(tmpdir(), "llm-host-"));
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const local = { id: "local", kind: "local" } as never;
  const host = startLlmHost({
    userData: dir,
    ipcMain: { handle: (channel: string, run: (event: unknown, ...args: unknown[]) => unknown) => void handlers.set(channel, run) } as never,
    nodes: () => [],
    machineOf: () => { throw new Error("no machine"); },
    sshOptions: () => { throw new Error("no ssh"); },
    vault: { isEncryptionAvailable: () => true, encryptString: (text) => Buffer.from(text).reverse(), decryptString: (data) => Buffer.from(data).reverse().toString() },
    twoFactor: { ready: () => false, check: () => false, onRenew: () => {} },
  });
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args);
  try {
    await call(channels.llmSave, { name: "folder's", baseUrl: base, model: "qwen" });
    await call(channels.llmSave, { name: "bot's", baseUrl: base, model: "llama" });
    const [folderLlm, botLlm] = host.llms();
    await call(channels.setFolderLlm, "local", "r1", folderLlm!.id);
    const mine = await host.launchFor("local::r1::bot:리뷰어", local, botLlm!.id);
    const folders = await host.launchFor("local::r1", local);
    const bots = await host.launchFor("local::r1", local, botLlm!.id);
    assert.notEqual(typeof mine, "string");
    assert.notEqual(typeof folders, "string");
    assert.match((mine as { flags: string }).flags, /llama/);
    assert.match((folders as { flags: string }).flags, /qwen/, "a folder's own key keeps its folder binding");
    assert.match((bots as { flags: string }).flags, /llama/, "llmId wins over folders[key]");
    assert.notEqual((mine as { env: Record<string, string> }).env.OPENCODE_CONFIG, (folders as { env: Record<string, string> }).env.OPENCODE_CONFIG);
  } finally {
    host.stop();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
