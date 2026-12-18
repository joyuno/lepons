import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { IpcMain } from "electron";

import { isLlmPlatform, LLM_KEY_ENV, LLM_PLATFORMS, LLM_PORTS, llmBaseUrl, modelsFrom, opencodeLlm, platformHeaders, platformModels, validModel, type LlmPlatform, type LocalLlm } from "../agent/local-llm.ts";
import type { Machine } from "../machine/machine.ts";
import { BACK_KEEP_MS, CLAUDE_TOKEN, claudeOrder, CONFIG_ENV, isAccountAgent, isLoginAccount, LOGIN_AGENTS, loginDir, SIGN_IN_FILE, TOKEN_KIND, type AccountAgent, type ClaudeAccounts } from "../agent/claude-accounts.ts";
import { posixQuote } from "../session/state.ts";
import { channels, sessionKey, type LlmFound, type LlmSaved, type LlmState, type NodeConfig } from "../shared/ipc.ts";
import type { ConnectOptions } from "../ssh/connect.ts";
import { openForwardTunnel, openReverseTunnel } from "../ssh/tunnel.ts";
import { startLlmKeys, type LlmKey, type Vault } from "./llm-keys.ts";
import type { TwoFactor } from "./phone-host.ts";

/** What is kept: the connections registered, and which folder's OpenCode runs on which. */
interface Saved { llms: LocalLlm[]; folders: Record<string, string>; claude?: ClaudeAccounts; codex?: ClaudeAccounts; grok?: ClaudeAccounts; agent?: ClaudeAccounts }

/** An AI's accounts as kept, only in the shape Lepons writes them: the file can be edited by hand. */
function accountsRead(kept: Partial<ClaudeAccounts> | undefined): ClaudeAccounts | undefined {
  if (!kept || !Array.isArray(kept.order)) return undefined;
  const strings = (list: unknown): string[] => (Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : []);
  const record = <T>(value: unknown, keepOne: (one: unknown) => one is T): Record<string, T> =>
    value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, one]) => keepOne(one))) as Record<string, T> : {};
  return {
    order: strings(kept.order),
    auto: kept.auto === true,
    names: record(kept.names, (one): one is string => typeof one === "string"),
    logins: strings(kept.logins).filter(isLoginAccount),
    spent: record(kept.spent, (one): one is number => typeof one === "number"),
    back: record(kept.back, (one): one is number => typeof one === "number"),
    ...(kept.noDefault === true ? { noDefault: true } : {}),
  };
}

export interface LlmHostDeps {
  userData: string;
  ipcMain: Pick<IpcMain, "handle">;
  nodes(): NodeConfig[];
  machineOf(node: NodeConfig): Machine;
  sshOptions(node: Extract<NodeConfig, { kind: "ssh" }>): ConnectOptions;
  vault: Vault;
  /** The phone's Authenticator key: needed before a first key goes in, and its code to see a key again. */
  twoFactor: TwoFactor;
}

/** How long one Authenticator code shows the keys again. */
const UNLOCK_MS = 30 * 60_000;

/**
 * How a session with a connection starts: what follows `opencode`, and the
 * variables it needs. This PC's session gets them in its own environment,
 * the key with them. Another PC's gets them on its launch line, all but the
 * key: that waits in a file of this account's only, read into the variable
 * and removed by the line itself (`keyFile`), and removed by Lepons a minute
 * later in case the line never ran.
 */
/** `keyEnv`: the variable `keyFile` is read into; LEPONS_LLM_KEY unless named. */
export interface LlmLaunch { flags: string; env: Record<string, string>; keyFile?: string; keyEnv?: string }

export interface LlmHost {
  /**
   * The folder's connection, ready for a session on `node`: "" when it has
   * none, "unreachable" or "nokey" when it has one that cannot work from
   * there -- never a quiet fall back to another model. A bot's own `llmId`
   * wins over the folder's; one no longer registered is "unreachable".
   */
  launchFor(key: string, node: NodeConfig, llmId?: string): Promise<LlmLaunch | "" | "unreachable" | "nokey">;
  /** The registered connections, by id and name only: never a key or an address. */
  llms(): Array<{ id: string; name: string }>;
  /** Claude's accounts as set in 설정 → AI 계정 (agent/claude-accounts.ts), tokens removed since left out. */
  claudeAccounts(): ClaudeAccounts;
  /** An AI's accounts (Claude's or Codex's), as claudeAccounts. */
  accounts(agent: AccountAgent): ClaudeAccounts;
  /** Whether a login made inside Lepons (설정 → AI 계정) is signed in on this PC for that AI. */
  hasSignedInLogin(agent: AccountAgent): boolean;
  /** An account skipped until `until` (epoch ms): at its limit, or its sign-in failed. Kept across restarts. */
  markSpent(agent: AccountAgent, id: string, until: number): void;
  /** An account's name to show: the one given, a token's key label, or undefined for the default wording. */
  accountName(agent: AccountAgent, id: string): string | undefined;
  /** A key from 내 API 키 in a session's variable `name`: in its environment here, through a key file on another PC. */
  secretLaunch(node: NodeConfig, keyId: string, name: string): Promise<LlmLaunch | "unreachable" | "nokey">;
  /** The ids of 내 API 키's keys for `platform`. */
  keyIds(platform: LlmKey["platform"]): string[];
  stop(): void;
}

/** "user@host:2222" → "host"; "[::1]:22" → "::1". */
export const hostOf = (destination: string): string =>
  destination.replace(/^[^@]*@/, "").replace(/^\[([^\]]+)\](?::\d+)?$/, "$1").replace(/:\d+$/, "");

/**
 * How long a key file on another PC may wait for the line that reads it: the
 * agent's update runs first on a PC's first session (withUpdate), and can be slow.
 */
const KEY_FILE_MS = 10 * 60_000;

/**
 * 내 LLM: registered once, offered in the AI picker while it can answer, run
 * in OpenCode (agent/local-llm.ts). A server on another PC is reached at its
 * network address, or through an SSH tunnel to that PC -- from this PC, and
 * from any other through a second tunnel back here. A platform is reached by
 * each PC itself, with a key from 내 API 키 (llm-keys.ts).
 */
export function startLlmHost(deps: LlmHostDeps): LlmHost {
  const keys = startLlmKeys(deps.userData, deps.vault);
  const path = join(deps.userData, "local-llms.json");
  const read = (): Saved => {
    try {
      const saved = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as Partial<Saved> : {};
      // Only entries as llmSave makes them: the file can be edited by hand.
      const llms = (Array.isArray(saved.llms) ? saved.llms : []).filter((llm): llm is LocalLlm =>
        typeof llm?.id === "string" && typeof llm.name === "string" && typeof llm.model === "string" && validModel(llm.model)
        && (llm.platform === undefined ? typeof llm.baseUrl === "string" && llmBaseUrl(llm.baseUrl) === llm.baseUrl : isLlmPlatform(llm.platform))
        && (llm.keyId === undefined || typeof llm.keyId === "string")
        && (llm.tunnel === undefined || (typeof llm.tunnel.nodeId === "string" && Number.isInteger(llm.tunnel.port))));
      const folders = saved.folders && typeof saved.folders === "object" ? Object.fromEntries(Object.entries(saved.folders).filter(([, id]) => typeof id === "string")) : {};
      const accounts = Object.fromEntries((["claude", "codex", "grok", "agent"] as const).flatMap((agent) => {
        const kept = accountsRead(saved[agent]);
        return kept ? [[agent, kept]] : [];
      }));
      return { llms, folders, ...accounts };
    } catch {
      return { llms: [], folders: {} };
    }
  };
  let saved = read();
  const write = (next: Saved) => {
    saved = next;
    writeFileSync(path, JSON.stringify(next, null, 2), { mode: 0o600 });
  };
  /** Until when a code typed in 내 API 키 shows the keys themselves; kept here, so the window cannot extend it. */
  let unlockedUntil = 0;
  // Not while the Authenticator is being registered anew, nor ever for a code it no longer makes.
  const unlocked = (): boolean => Date.now() < unlockedUntil && deps.twoFactor.ready();
  // A new Authenticator key with no code from the old one: what was kept is never shown again.
  deps.twoFactor.onRenew(() => {
    unlockedUntil = 0;
    keys.sealAll();
  });
  const view = (): LlmSaved => ({ llms: saved.llms, folders: saved.folders, keys: keys.list(), ...(unlocked() ? { unlockedUntil } : {}) });

  /** One tunnel per tunnelled server, kept while it holds: its local port, and how to close it. */
  const tunnels = new Map<string, Promise<{ port: number; close(): void } | undefined>>();
  /** A tunnel from another PC back to that one, per server and PC: the port there, and which port here it reaches. */
  const backs = new Map<string, Promise<{ port: number; to: number; close(): void } | undefined>>();
  /** Closes it, one still opening too, once it is open; and every tunnel back to it. */
  const dropTunnel = (id: string): void => {
    const held = tunnels.get(id);
    tunnels.delete(id);
    void held?.then((tunnel) => tunnel?.close());
    for (const [key, back] of [...backs]) {
      if (!key.startsWith(`${id}>`)) continue;
      backs.delete(key);
      void back.then((tunnel) => tunnel?.close());
    }
  };
  const tunnelPort = async (llm: LocalLlm): Promise<number | undefined> => {
    const node = deps.nodes().find((candidate) => candidate.id === llm.tunnel?.nodeId);
    if (!llm.tunnel || node?.kind !== "ssh") return undefined;
    const kept = tunnels.get(llm.id);
    if (kept) return (await kept)?.port;
    const opening: Promise<{ port: number; close(): void } | undefined> = openForwardTunnel(deps.sshOptions(node), llm.tunnel.port, () => {
      if (tunnels.get(llm.id) === opening) tunnels.delete(llm.id);
    }).then((forward) => {
      if (forward.ok) return { port: forward.localPort, close: forward.close };
      if (tunnels.get(llm.id) === opening) tunnels.delete(llm.id);
      return undefined;
    });
    tunnels.set(llm.id, opening);
    return (await opening)?.port;
  };
  /** The port on `node` that reaches this PC's `to`, opened on its connection. */
  const backPort = async (llm: LocalLlm, node: Extract<NodeConfig, { kind: "ssh" }>, to: number): Promise<number | undefined> => {
    const key = `${llm.id}>${node.id}`;
    const held = backs.get(key);
    const kept = held && await held;
    // Another asker may have opened one meanwhile.
    if (backs.get(key) !== held) return (await backs.get(key))?.port;
    // The tunnel here may have opened again on another port: the old way back leads nowhere.
    if (kept && kept.to === to) return kept.port;
    kept?.close();
    const opening: Promise<{ port: number; to: number; close(): void } | undefined> = openReverseTunnel(deps.sshOptions(node), to, 0, () => {
      if (backs.get(key) === opening) backs.delete(key);
    }).then((back) => {
      if (back.ok) return { port: back.tunnel.remotePort, to, close: () => back.tunnel.close() };
      if (backs.get(key) === opening) backs.delete(key);
      return undefined;
    });
    backs.set(key, opening);
    return (await opening)?.port;
  };
  /** The address a session on `node` reaches a server of one's own at; undefined where it cannot. */
  const reachFrom = async (llm: LocalLlm, node: NodeConfig): Promise<string | undefined> => {
    if (!llm.tunnel) return llm.baseUrl;
    const path = llm.baseUrl.replace(/^https?:\/\/[^/]+/, "");
    // On the server's own PC it is right there.
    if (node.kind === "ssh" && node.id === llm.tunnel.nodeId) return `http://127.0.0.1:${llm.tunnel.port}${path}`;
    const port = await tunnelPort(llm);
    if (port === undefined) return undefined;
    if (node.kind === "local") return `http://127.0.0.1:${port}${path}`;
    const back = await backPort(llm, node, port);
    return back === undefined ? undefined : `http://127.0.0.1:${back}${path}`;
  };

  /**
   * The models a server lists, asked from `node`; undefined when it does not
   * answer. null: another PC's server that wants a key answered, but its list
   * was not asked for -- a key never goes on another PC's command line.
   * ponytail: the list itself is skipped there; ask for it when curl -H @- can be fed the key.
   */
  const models = async (node: NodeConfig, base: string, secret?: string): Promise<string[] | undefined | null> => {
    const url = `${base}/models`;
    if (node.kind === "local") {
      const reply = await fetch(url, { signal: AbortSignal.timeout(3000), ...(secret ? { headers: { authorization: `Bearer ${secret}` } } : {}) }).catch(() => undefined);
      const body = reply?.ok ? await reply.json().catch(() => undefined) : undefined;
      return body === undefined ? undefined : modelsFrom(body);
    }
    if (secret !== undefined) {
      const status = await deps.machineOf(node).run(`curl -s -m 3 -o /dev/null -w '%{http_code}' ${posixQuote(url)}`, { timeoutMs: 6000 }).catch(() => undefined);
      return status?.code === 0 && /^(200|401|403)$/.test(status.output.trim()) ? null : undefined;
    }
    const ran = await deps.machineOf(node).run(`curl -s -m 3 ${posixQuote(url)}`, { timeoutMs: 6000 }).catch(() => undefined);
    if (ran?.code !== 0) return undefined;
    try {
      return modelsFrom(JSON.parse(ran.output));
    } catch {
      return undefined;
    }
  };
  /**
   * Whether the model can call tools, as an Ollama server says: OpenCode can
   * do nothing with one that cannot. True for any other server, which does not say.
   */
  const takesTools = async (node: NodeConfig, base: string, model: string): Promise<boolean> => {
    const url = `${base.replace(/\/v1$/, "")}/api/show`;
    const body = JSON.stringify({ model });
    let answer: unknown;
    if (node.kind === "local") {
      const reply = await fetch(url, { method: "POST", body, signal: AbortSignal.timeout(3000) }).catch(() => undefined);
      answer = reply?.ok ? await reply.json().catch(() => undefined) : undefined;
    } else {
      const ran = await deps.machineOf(node).run(`curl -s -m 3 -d ${posixQuote(body)} ${posixQuote(url)}`, { timeoutMs: 6000 }).catch(() => undefined);
      try {
        answer = ran?.code === 0 ? JSON.parse(ran.output) : undefined;
      } catch {
        answer = undefined;
      }
    }
    const capabilities = (answer as { capabilities?: unknown } | undefined)?.capabilities;
    return !Array.isArray(capabilities) || capabilities.includes("tools");
  };
  /** A platform's chat models, asked from here with the key. "refused": the platform turned the key down. */
  const listPlatform = async (platform: LlmPlatform, secret: string): Promise<string[] | "refused" | undefined> => {
    const reply = await fetch(LLM_PLATFORMS[platform].models, { headers: platformHeaders(platform, secret), signal: AbortSignal.timeout(8000) }).catch(() => undefined);
    if (reply?.status === 401 || reply?.status === 403 || (platform === "google" && reply?.status === 400)) return "refused";
    const body = reply?.ok ? await reply.json().catch(() => undefined) : undefined;
    return body === undefined ? undefined : platformModels(platform, body).sort();
  };
  /** OpenRouter lists its models to anyone, so its key is checked where it says whose it is. */
  const keyRefused = async (platform: LlmPlatform, secret: string): Promise<boolean> => {
    if (platform !== "openrouter") return (await listPlatform(platform, secret)) === "refused";
    const reply = await fetch("https://openrouter.ai/api/v1/key", { headers: platformHeaders(platform, secret), signal: AbortSignal.timeout(8000) }).catch(() => undefined);
    return reply?.status === 401 || reply?.status === 403;
  };

  /** Key files on other PCs not yet read and removed by their line, and how to remove each. */
  const pending = new Map<string, () => void>();

  /**
   * Another PC's key, in a file only this account reads, gone once the launch line has read it; removed here too
   * after KEY_FILE_MS in case the line never ran. Undefined when it could not be written.
   */
  const keyFileOn = async (node: NodeConfig, dir: string, secret: string): Promise<string | undefined> => {
    const machine = deps.machineOf(node);
    // One left by a line that never ran (a reattach, a quit, a dropped link) goes now.
    await machine.run(`find ${posixQuote(dir)} -maxdepth 1 -name '*.key' -mmin +${KEY_FILE_MS / 60_000} -exec rm -f {} +`, { timeoutMs: 6000 }).catch(() => undefined);
    const keyFile = `${dir}/${randomUUID()}.key`;
    if (!(await machine.create(keyFile, secret)).ok) return undefined;
    const drop = () => {
      pending.delete(keyFile);
      void machine.remove(keyFile).catch(() => undefined);
    };
    pending.set(keyFile, drop);
    setTimeout(drop, KEY_FILE_MS).unref();
    return keyFile;
  };

  /**
   * An AI's accounts: the order kept, against what there is now -- Claude's tokens in 내 API 키 and its logins of
   * their own; Codex's logins. Limits past are dropped as they are read.
   */
  const accountsOf = (agent: AccountAgent): ClaudeAccounts => {
    let kept = saved[agent];
    const tokens = TOKEN_KIND[agent] ? keys.list().filter((key) => key.platform === TOKEN_KIND[agent]).map((key) => key.id) : [];
    const logins = kept?.logins ?? [];
    // Its last other account gone, the PC's own login is back for good: a token added later does not hide it again.
    if (kept?.noDefault && tokens.length + logins.length === 0) {
      const { noDefault: _gone, ...rest } = kept;
      write({ ...saved, [agent]: rest });
      kept = rest;
    }
    const now = Date.now();
    const spent = Object.fromEntries(Object.entries(kept?.spent ?? {}).filter(([id, until]) => until > now && (id === "" || tokens.includes(id) || logins.includes(id))));
    return {
      order: claudeOrder(kept?.order, [...tokens, ...logins], kept?.noDefault === true),
      auto: kept?.auto === true,
      names: kept?.names ?? {},
      logins,
      spent,
      back: Object.fromEntries(Object.entries(kept?.back ?? {}).filter(([id, at]) => at > now - BACK_KEEP_MS && (id === "" || tokens.includes(id) || logins.includes(id)))),
      ...(kept?.noDefault === true ? { noDefault: true } : {}),
    };
  };
  /** accountsOf, with which of its logins are signed in on this PC: for the settings view, never stored. */
  const accountsShown = (agent: AccountAgent): ClaudeAccounts => {
    const accounts = accountsOf(agent);
    const file = SIGN_IN_FILE[agent];
    const signedIn = file ? (accounts.logins ?? []).filter((id) => existsSync(join(loginDir(agent, homedir(), id), file))) : [];
    return { ...accounts, signedIn };
  };
  const agentOf = (input: unknown): AccountAgent => (isAccountAgent(input) ? input : "claude");
  const keep = (agent: AccountAgent, change: Partial<ClaudeAccounts>): ClaudeAccounts => {
    write({ ...saved, [agent]: { ...accountsOf(agent), ...change } });
    return accountsOf(agent);
  };
  const accountName = (agent: AccountAgent, id: string): string | undefined =>
    saved[agent]?.names?.[id] ?? (TOKEN_KIND[agent] ? keys.list().find((key) => key.id === id)?.label : undefined);
  deps.ipcMain.handle(channels.claudeAccounts, (_event, agent?: unknown) => accountsShown(agentOf(agent)));
  deps.ipcMain.handle(channels.claudeAccountsSet, (_event, input: unknown, agent?: unknown): ClaudeAccounts => {
    const given = (input ?? {}) as Partial<ClaudeAccounts>;
    const which = agentOf(agent);
    const order = Array.isArray(given.order) ? given.order.filter((id): id is string => typeof id === "string") : accountsOf(which).order;
    // A limit mark is only ever taken off here (the operator saw it lifted), never put on: kept are those still given.
    const still = given.spent && typeof given.spent === "object" ? given.spent : undefined;
    const spent = still ? { spent: Object.fromEntries(Object.entries(accountsOf(which).spent ?? {}).filter(([id]) => id in still)) } : {};
    // Taken off by hand (a mark dropped, or ↺ on an account full only by its reading): its older readings stop counting.
    const gone = Object.keys(accountsOf(which).spent ?? {}).filter((id) => still && !(id in still));
    const asked = given.back && typeof given.back === "object" ? Object.keys(given.back) : [];
    const back = gone.length + asked.length > 0 ? { back: { ...accountsOf(which).back, ...Object.fromEntries([...gone, ...asked].map((id) => [id, Date.now()])) } } : {};
    return keep(which, { order, ...spent, ...back, ...(typeof given.auto === "boolean" ? { auto: given.auto } : {}), ...(typeof given.noDefault === "boolean" ? { noDefault: given.noDefault } : {}) });
  });
  // A login of its own: made here, signed in on each PC the first time a session there starts with it.
  deps.ipcMain.handle(channels.accountAdd, (_event, agent: unknown, label: unknown): ClaudeAccounts => {
    const which = agentOf(agent);
    // Cursor keeps its sign-in by the home folder, not a config folder: its accounts are API keys only.
    if (!LOGIN_AGENTS.includes(which)) return accountsOf(which);
    const id = `login-${randomUUID()}`;
    const now = accountsOf(which);
    const name = typeof label === "string" && label.trim() ? label.trim().slice(0, 40) : undefined;
    return keep(which, { logins: [...now.logins ?? [], id], order: [...now.order, id], names: { ...now.names, ...(name ? { [id]: name } : {}) } });
  });
  deps.ipcMain.handle(channels.accountRename, (_event, agent: unknown, id: unknown, label: unknown): ClaudeAccounts => {
    const which = agentOf(agent);
    if (typeof id !== "string" || typeof label !== "string") return accountsOf(which);
    const name = label.trim().slice(0, 40);
    // A token's name is its key's, so 내 API 키 says the same.
    if (TOKEN_KIND[which] && keys.list().some((key) => key.id === id)) {
      keys.rename(id, name);
      return accountsOf(which);
    }
    const names = { ...accountsOf(which).names };
    if (name) names[id] = name;
    else delete names[id];
    return keep(which, { names });
  });
  deps.ipcMain.handle(channels.accountRemove, (_event, agent: unknown, id: unknown): ClaudeAccounts => {
    const which = agentOf(agent);
    const now = accountsOf(which);
    if (typeof id !== "string" || !now.logins?.includes(id)) return now;
    const { [id]: _gone, ...names } = now.names ?? {};
    forgetLogin(which, id);
    return keep(which, { logins: now.logins.filter((one) => one !== id), order: now.order.filter((one) => one !== id), names });
  });
  /**
   * A login taken off the list: signed out (which also drops a Mac's Keychain entry for it) and its folder removed --
   * its sign-in and Lepons' MCP token file go with it -- here and on every PC reachable now. Best effort: a PC off now
   * keeps its folder, unused.
   * ponytail: a PC that was unreachable is not cleaned later; sweep ~/.lepons/accounts when that matters.
   */
  const forgetLogin = (agent: AccountAgent, id: string): void => {
    const logout = { claude: "claude auth logout", codex: "codex logout", grok: "grok logout", agent: "cursor-agent logout" }[agent];
    for (const node of deps.nodes()) {
      if (node.kind === "local") {
        const dir = loginDir(agent, homedir(), id);
        execFile(logout.split(" ")[0]!, logout.split(" ").slice(1), { env: { ...process.env, [CONFIG_ENV[agent]]: dir }, shell: process.platform === "win32", windowsHide: true, timeout: 20_000 },
          () => rm(dir, { recursive: true, force: true }).catch(() => undefined));
      } else if (node.kind === "ssh") {
        const dir = posixQuote(loginDir(agent, node.home, id));
        void deps.machineOf(node).run(`${CONFIG_ENV[agent]}=${dir} ${logout} >/dev/null 2>&1; rm -rf ${dir}`, { login: true, timeoutMs: 30_000 }).catch(() => undefined);
      }
    }
  };

  /** The key a connection names, if it is still in 내 API 키. */
  const secretOf = (llm: LocalLlm): string | undefined => (llm.keyId ? keys.secret(llm.keyId) : undefined);

  /**
   * Where OpenCode's settings for `llm` are written on `node`, written now: a
   * file of Lepons' own, never the operator's opencode.json.
   */
  const writeSettings = async (llm: LocalLlm, node: NodeConfig, config: string): Promise<string | undefined> => {
    if (node.kind === "local") {
      const dir = join(deps.userData, "opencode-llm");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${llm.id}.json`);
      writeFileSync(file, config, { mode: 0o600 });
      return file;
    }
    const machine = deps.machineOf(node);
    const dir = `${node.home.replace(/\/+$/, "")}/.lepons/llm`;
    await machine.makeDirs(dir);
    const file = `${dir}/${llm.id}.json`;
    return (await machine.overwrite(file, config)).ok ? file : undefined;
  };

  deps.ipcMain.handle(channels.llmList, () => view());
  deps.ipcMain.handle(channels.llmSave, (_event, input: unknown): LlmSaved | string => {
    const given = (input ?? {}) as Partial<LocalLlm>;
    const name = typeof given.name === "string" ? given.name.trim().slice(0, 60) : "";
    const model = typeof given.model === "string" ? given.model.trim() : "";
    const platform = isLlmPlatform(given.platform) ? given.platform : undefined;
    const key = typeof given.keyId === "string" ? keys.list().find((one) => one.id === given.keyId) : undefined;
    // A platform's key is that platform's; a server of one's own takes one made for a server.
    if (given.keyId !== undefined && (!key || key.platform !== (platform ?? "server"))) return "invalid";
    if (platform && !key) return "invalid";
    const baseUrl = platform ? "" : typeof given.baseUrl === "string" ? llmBaseUrl(given.baseUrl) : undefined;
    if (!name || baseUrl === undefined || !validModel(model)) return "invalid";
    const tunnel = !platform && given.tunnel && deps.nodes().some((node) => node.id === given.tunnel!.nodeId && node.kind === "ssh") && Number.isInteger(given.tunnel.port) && given.tunnel.port > 0 && given.tunnel.port < 65536
      ? { nodeId: given.tunnel.nodeId, port: given.tunnel.port } : undefined;
    const id = typeof given.id === "string" && saved.llms.some((llm) => llm.id === given.id) ? given.id : randomUUID();
    const llm: LocalLlm = { id, name, ...(platform ? { platform } : {}), baseUrl, model, ...(tunnel ? { tunnel } : {}), ...(key ? { keyId: key.id } : {}), ...(given.light === true ? { light: true as const } : {}) };
    // A changed server or tunnel is opened afresh.
    dropTunnel(id);
    write({ ...saved, llms: [...saved.llms.filter((one) => one.id !== id), llm] });
    return view();
  });
  deps.ipcMain.handle(channels.llmRemove, (_event, id: string): LlmSaved => {
    dropTunnel(id);
    write({ ...saved, llms: saved.llms.filter((llm) => llm.id !== id), folders: Object.fromEntries(Object.entries(saved.folders).filter(([, llm]) => llm !== id)) });
    return view();
  });
  deps.ipcMain.handle(channels.setFolderLlm, (_event, nodeId: string, repoId: string, id: string | null) => {
    const key = sessionKey(nodeId, repoId);
    const { [key]: _old, ...rest } = saved.folders;
    if (id === null || !saved.llms.some((llm) => llm.id === id)) {
      if (_old !== undefined) write({ ...saved, folders: rest });
      return;
    }
    write({ ...saved, folders: { ...rest, [key]: id } });
  });
  // The models at an address, asked from the PC the session would run on (or through a tunnel, from this one).
  deps.ipcMain.handle(channels.llmModels, async (_event, nodeId: string, typed: string, tunnel?: { nodeId: string; port: number }, keyId?: string): Promise<string[] | undefined> => {
    const base = llmBaseUrl(typed);
    // A key goes only to a server it was made for.
    if (keyId !== undefined && keys.list().find((one) => one.id === keyId)?.platform !== "server") return undefined;
    const secret = keyId ? keys.secret(keyId) : undefined;
    // With a key the list is asked from here: it never goes on another PC's line.
    const node = deps.nodes().find((candidate) => (secret === undefined ? candidate.id === nodeId : candidate.kind === "local"));
    if (!node || !base) return undefined;
    if (!tunnel) return (await models(node, base, secret)) ?? undefined;
    const probe: LocalLlm = { id: `probe:${tunnel.nodeId}:${tunnel.port}`, name: "probe", baseUrl: base, model: "x", tunnel };
    const reach = await reachFrom(probe, node);
    const found = reach === undefined ? undefined : await models(node, reach, secret);
    dropTunnel(probe.id);
    return found ?? undefined;
  });
  // Servers at the usual ports: on the session's PC itself, and at every registered PC's address.
  deps.ipcMain.handle(channels.llmFind, async (_event, nodeId: string): Promise<LlmFound[]> => {
    const node = deps.nodes().find((candidate) => candidate.id === nodeId);
    if (!node) return [];
    const hosts = [...new Set(["127.0.0.1", ...deps.nodes().flatMap((other) => (other.kind === "ssh" ? [hostOf(other.destination)] : []))])];
    const tries = hosts.flatMap((host) => LLM_PORTS.map((port) => llmBaseUrl(`http://${host.includes(":") ? `[${host}]` : host}:${port}`)).filter((base): base is string => base !== undefined));
    const answers = await Promise.all(tries.map(async (base) => ({ baseUrl: base, models: await models(node, base) })));
    return answers.filter((answer): answer is LlmFound => Array.isArray(answer.models) && answer.models.length > 0);
  });
  // Can it work, as seen from this folder's PC: the picker dims it when not, and says why.
  deps.ipcMain.handle(channels.llmUp, async (_event, nodeId: string, id: string): Promise<LlmState> => {
    const node = deps.nodes().find((candidate) => candidate.id === nodeId);
    const llm = saved.llms.find((one) => one.id === id);
    if (!node || !llm) return "down";
    const secret = secretOf(llm);
    if (llm.keyId && secret === undefined) return "nokey";
    // A platform answers whoever holds the key: asking it from every PC would cost a request each opening.
    if (llm.platform) return "up";
    const reach = await reachFrom(llm, node);
    if (reach === undefined) return "down";
    const listed = await models(node, reach, secret);
    if (listed !== null && !listed?.includes(llm.model)) return "down";
    return (await takesTools(node, reach, llm.model)) ? "up" : "notools";
  });
  // 내 API 키: the list never carries a key, and a key goes in once, checked with its platform first.
  deps.ipcMain.handle(channels.llmKeyAdd, async (_event, platform: unknown, label: unknown, key: unknown): Promise<LlmKey | "invalid" | "locked" | "refused"> => {
    if (isLlmPlatform(platform) && typeof key === "string" && await keyRefused(platform, key.trim())) return "refused";
    // A Claude sign-in token (claude setup-token) is not checked by a call: only that it is one.
    if (platform === "claude" && (typeof key !== "string" || !CLAUDE_TOKEN.test(key.trim()))) return "invalid";
    // With no Authenticator the key still goes in and works, but nothing could ever show it again behind a second check.
    return keys.add(platform, label, key, !deps.twoFactor.ready());
  });
  // A key goes with the connections that use it: they could not open without it.
  deps.ipcMain.handle(channels.llmKeyRemove, (_event, id: string): LlmSaved => {
    keys.remove(id);
    const gone = saved.llms.filter((llm) => llm.keyId === id).map((llm) => llm.id);
    for (const one of gone) dropTunnel(one);
    write({ ...saved, llms: saved.llms.filter((llm) => !gone.includes(llm.id)), folders: Object.fromEntries(Object.entries(saved.folders).filter(([, llm]) => !gone.includes(llm))) });
    return view();
  });
  // The keys themselves: one Authenticator code shows them for 30 minutes.
  deps.ipcMain.handle(channels.llmKeyUnlock, (_event, code: unknown): number | "wrong" | "nototp" => {
    if (!deps.twoFactor.ready()) return "nototp";
    if (typeof code !== "string" || !deps.twoFactor.check(code)) return "wrong";
    unlockedUntil = Date.now() + UNLOCK_MS;
    return unlockedUntil;
  });
  deps.ipcMain.handle(channels.llmKeyLock, () => {
    unlockedUntil = 0;
  });
  deps.ipcMain.handle(channels.llmKeyReveal, (_event, id: string): string | "locked" =>
    unlocked() && keys.list().some((key) => key.id === id && !key.sealed) ? keys.secret(id) ?? "locked" : "locked");
  deps.ipcMain.handle(channels.llmPlatformModels, async (_event, platform: unknown, keyId: string): Promise<string[] | "refused" | "nokey" | undefined> => {
    if (!isLlmPlatform(platform)) return undefined;
    const secret = keys.secret(keyId);
    return secret === undefined ? "nokey" : listPlatform(platform, secret);
  });

  return {
    llms: () => saved.llms.map(({ id, name }) => ({ id, name })),
    launchFor: async (key, node, llmId) => {
      const llm = saved.llms.find((one) => one.id === (llmId ?? saved.folders[key]));
      if (!llm) return llmId === undefined ? "" : "unreachable";
      const secret = secretOf(llm);
      if (llm.keyId && secret === undefined) return "nokey";
      let reach: string | undefined;
      if (!llm.platform) {
        reach = await reachFrom(llm, node);
        // Answering with its model, as the picker asked: else OpenCode would open on nothing.
        const listed = reach === undefined ? undefined : await models(node, reach, secret);
        if (listed !== null && !listed?.includes(llm.model)) return "unreachable";
      }
      const built = opencodeLlm(llm, reach);
      const settings = built && await writeSettings(llm, node, built.config);
      if (!built || !settings) return "unreachable";
      const env: Record<string, string> = { OPENCODE_CONFIG: settings, ...(llm.light ? { OPENCODE_DISABLE_CLAUDE_CODE: "1" } : {}) };
      const launch: LlmLaunch = { flags: `-m ${built.model}`, env };
      if (secret === undefined) return launch;
      if (node.kind === "local") return { ...launch, env: { ...env, [LLM_KEY_ENV]: secret } };
      const keyFile = await keyFileOn(node, settings.slice(0, settings.lastIndexOf("/")), secret);
      return keyFile ? { ...launch, keyFile } : "unreachable";
    },
    claudeAccounts: () => accountsOf("claude"),
    accounts: (agent) => accountsOf(agent),
    hasSignedInLogin: (agent) => (accountsShown(agent).signedIn?.length ?? 0) > 0,
    markSpent: (agent, id, until) => {
      // until 0: taken off by hand, so the account's older readings stop counting too.
      keep(agent, { spent: { ...accountsOf(agent).spent, [id]: until }, ...(until === 0 ? { back: { ...accountsOf(agent).back, [id]: Date.now() } } : {}) });
    },
    accountName,
    secretLaunch: async (node, keyId, name) => {
      const secret = keys.secret(keyId);
      if (secret === undefined) return "nokey";
      if (node.kind === "local") return { flags: "", env: { [name]: secret } };
      if (node.kind !== "ssh") return "unreachable";
      const dir = `${node.home.replace(/\/+$/, "")}/.lepons/llm`;
      await deps.machineOf(node).makeDirs(dir).catch(() => undefined);
      const keyFile = await keyFileOn(node, dir, secret);
      return keyFile ? { flags: "", env: {}, keyFile, keyEnv: name } : "unreachable";
    },
    keyIds: (platform) => keys.list().filter((key) => key.platform === platform).map((key) => key.id),
    stop: () => {
      for (const drop of [...pending.values()]) drop();
      for (const id of [...tunnels.keys()]) dropTunnel(id);
      for (const back of backs.values()) void back.then((tunnel) => tunnel?.close());
      backs.clear();
    },
  };
}
