import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { agentSpec, BOT_COMPACT_TOKENS, botCompactFlag, botDenyFlag, envPrefix, launchFlags, resumeLine, withUpdate } from "../agent/agents.ts";
import { codexStartFlag } from "../agent/session-start.ts";
import { ACCOUNT_TAG_ENV, API_KEY_ENV, clearEnvKeys, DEFAULT_LOGIN, isAccountAgent, isLoginAccount, LOGIN_AGENTS, pinnedStart, startAccount, TOKEN_ENV, withApiKeyHelper } from "../agent/claude-accounts.ts";
import { validModel } from "../agent/local-llm.ts";
import { botEnvOf, claudeAskHookSettings, claudeStatusLineSettings, CONTEXT_ID_ENV, contextIdOf } from "../agent/usage.ts";
import { SESSION_VARIABLE, sessionHeaderValue } from "../mcp/caller.ts";
import { botKey } from "../shared/ipc.ts";
import { readDarwin, readTmuxVersion, tmuxVersions } from "../ssh/capabilities.ts";
import { posixQuote, quitOnExit } from "../session/state.ts";
import { tmuxCommand, tmuxLoginCommand, tmuxPaneQuit, tmuxScope, tmuxSessionName } from "../session/tmux.ts";

// Execute the real callbacks without starting Electron or its IPC handlers.
const source = stripTypeScriptTypes(readFileSync(new URL("./index.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n"));
const watch = source.slice(source.indexOf("const watch = !plain"));
const start = watch.slice(watch.indexOf("start: ") + 7, watch.indexOf(",\n    } : undefined"))
  .replace("() => void (", "() => (");

for (const bot of [undefined, "helper"]) {
  test(`tmux relaunch opens a new channel without typing into the old pane (${bot ?? "person"})`, async () => {
    const opened: unknown[][] = [];
    const writes: string[] = [];
    const relaunch = runInNewContext(`(${start})`, {
      node: { kind: "ssh", useTmux: true, agent: "codex" }, nodeId: "pc", repoId: "repo", key: "pc::repo",
      screen: { cols: 132, rows: 47 }, bot, bypass: true, terminal: false, firstPrompt: "read profile",
      modelLaunches: new Map([["pc::repo", "gpt-5.4"]]),
      openOrRestart: async (...args: unknown[]) => { opened.push(args); },
      session: { write: (line: string) => { writes.push(line); } },
      llmLaunches: new Map(), plan: async () => ({ launch: true }), cwd: "/repo", repo: { label: "Repo" },
      launchLine: () => "LEPONS_START", agentSpec: () => ({}),
    });
    await relaunch();
    assert.deepEqual(writes, [], "an rc may have attached this channel to the operator's AI");
    assert.deepEqual(opened, [["pc", "repo", 132, 47, false, "codex", bot === undefined, true, false,
      bot === undefined ? undefined : "read profile", bot, "gpt-5.4"]]);
  });
}

for (const kind of ["local", "ssh"]) {
  test(`${kind} without tmux keeps its relaunch and refreshes its LLM`, async () => {
    const writes: string[] = [];
    const launches = new Map([["pc::repo", { port: 1 }]]);
    const relaunch = runInNewContext(`(${start})`, {
      node: { kind, useTmux: false, agent: "opencode" }, key: "pc::repo", cwd: undefined, repo: undefined,
      bot: undefined, bypass: false, skipAsking: false, carry: undefined, botLlmId: () => undefined, llmLaunches: launches, accountLaunches: new Map(),
      llmHost: { launchFor: async () => ({ port: 2 }) },
      session: { write: (line: string) => { writes.push(line); } },
      plan: async (resume: boolean, fresh: boolean) => {
        assert.equal(resume, true); assert.equal(fresh, false); return { launch: "own-conversation" };
      },
      launchLine: (_node: unknown, _key: string, _cwd: unknown, resume: string) => {
        assert.equal(resume, "own-conversation"); return "LEPONS_START";
      }, agentSpec: () => ({}),
    });
    await relaunch();
    assert.deepEqual(writes, ["LEPONS_START\r"]);
    assert.deepEqual(launches.get("pc::repo"), { port: 2 });
  });
}

test("an SSH Claude without tmux gets a new token file for the line typed again, the old one being read and gone", async () => {
  const writes: string[] = [];
  const accounts = new Map([["pc::repo", { flags: "", env: {}, keyFile: "/home/u/.lepons/llm/old.key", keyEnv: "CLAUDE_CODE_OAUTH_TOKEN" }]]);
  const asked: unknown[][] = [];
  const relaunch = runInNewContext(`(${start})`, {
    node: { kind: "ssh", useTmux: false, agent: "claude" }, key: "pc::repo", cwd: undefined, repo: undefined,
    bot: undefined, bypass: false, skipAsking: false, carry: undefined, botLlmId: () => undefined, llmLaunches: new Map(), accountLaunches: accounts,
    claudeAccountOf: new Map([["pc::repo", "token-b"]]), DEFAULT_LOGIN: "", CLAUDE_TOKEN_ENV: "CLAUDE_CODE_OAUTH_TOKEN",
    llmHost: { secretLaunch: async (...args: unknown[]) => (asked.push(args.slice(1)), { flags: "", env: {}, keyFile: "/home/u/.lepons/llm/new.key", keyEnv: "CLAUDE_CODE_OAUTH_TOKEN" }) },
    session: { write: (line: string) => { writes.push(line); } },
    plan: async () => ({ launch: true }),
    launchLine: () => "LEPONS_START", agentSpec: () => ({}),
  });
  await relaunch();
  assert.deepEqual(asked, [["token-b", "CLAUDE_CODE_OAUTH_TOKEN"]]);
  assert.equal(accounts.get("pc::repo")?.keyFile, "/home/u/.lepons/llm/new.key");
  assert.deepEqual(writes, ["LEPONS_START\r"]);
});

test("an SSH Cursor without tmux gets its API key again in Cursor's own variable, never Claude's", async () => {
  const accounts = new Map([["pc::repo", { flags: "", env: {}, keyFile: "/home/u/.lepons/llm/old.key", keyEnv: "CURSOR_API_KEY" }]]);
  const asked: unknown[][] = [];
  const relaunch = runInNewContext(`(${start})`, {
    node: { kind: "ssh", useTmux: false, agent: "agent" }, key: "pc::repo", cwd: undefined, repo: undefined,
    bot: undefined, bypass: false, skipAsking: false, carry: undefined, botLlmId: () => undefined, llmLaunches: new Map(), accountLaunches: accounts,
    claudeAccountOf: new Map([["pc::repo", "cursor-key"]]), DEFAULT_LOGIN: "", CLAUDE_TOKEN_ENV: "CLAUDE_CODE_OAUTH_TOKEN",
    llmHost: { secretLaunch: async (_node: unknown, id: string, name: string) => (asked.push([id, name]), { flags: "", env: {}, keyFile: "/home/u/.lepons/llm/new.key", keyEnv: name }) },
    session: { write: () => {} },
    plan: async () => ({ launch: true }),
    launchLine: () => "LEPONS_START", agentSpec: () => ({}),
  });
  await relaunch();
  assert.deepEqual(asked, [["cursor-key", "CURSOR_API_KEY"]]);
  assert.equal(accounts.get("pc::repo")?.keyEnv, "CURSOR_API_KEY");
});

test("an old destination's pending tmux reply cannot replace the new destination's version", async () => {
  let saved = { id: "pc", kind: "ssh", destination: "old", tmuxVersion: "1.8" };
  let reply!: (value: { output: string }) => void;
  const begin = source.indexOf("const tmuxVersionOf = tmuxVersions(");
  const code = source.slice(begin, source.indexOf("\n);", begin) + 3);
  const versions = runInNewContext(`${code}\ntmuxVersionOf`, {
    tmuxVersions, readTmuxVersion, readDarwin, probeTimeoutMs: 20_000,
    nodes: { list: () => [saved], save: (next: typeof saved) => { saved = next; } },
    machineOf: () => ({ run: () => new Promise((resolve) => { reply = resolve; }) }),
  });
  const pending = versions.ask("pc");
  saved = { ...saved, destination: "new", tmuxVersion: "3.2a" };
  reply({ output: "tmux 1.8\n" });
  assert.equal(await pending, undefined, "a stale reply must not reach an opening session either");
  assert.equal(saved.tmuxVersion, "3.2a");
  const current = versions.ask("pc");
  reply({ output: "tmux 3.3a\n" });
  assert.equal(await current, "3.3a");
  assert.equal(saved.tmuxVersion, "3.3a");
});

test("every Codex launch line carries SessionStart only when it can run", () => {
  const launchLine = runInNewContext(`(${source.slice(source.indexOf("function launchLine("), source.indexOf("\nfunction buildSession("))})`, {
    agentSpec, botDenyFlag, envPrefix, launchFlags, resumeLine, withUpdate, codexStartFlag, posixQuote, quitOnExit,
    llmLaunches: new Map(), accountLaunches: new Map(), modelLaunches: new Map(), shares: new Map([["pc", {}]]),
    isAccountAgent: () => false, usageFlag: () => "", sessionEnvFor: () => ({}), shareTokenRead: () => "",
    agentPath: "PATH=x", LLM_KEY_ENV: "K", nativeTheme: { shouldUseDarkColors: false },
    process: { platform: "win32" }, homedir: () => "C:\\Users\\Jane Doe",
  });
  const local = { id: "pc", kind: "local", agent: "codex" };
  const ssh = { id: "pc", kind: "ssh", agent: "codex", home: "/home/who/", useTmux: false };
  for (const resume of [false, true, "019a-id", { own: "019a-id" }]) {
    assert.ok(launchLine(local, "pc::repo", undefined, resume, false, false, false, undefined).includes(codexStartFlag("C:/Users/Jane Doe", "cmd")));
    assert.ok(launchLine(ssh, "pc::repo", undefined, resume, false, false, false, undefined).includes(codexStartFlag("/home/who", "posix")));
  }
  for (const node of [{ ...ssh, home: "" }, { ...ssh, home: "C:/Users/who" }, { ...ssh, id: "gone" }])
    assert.doesNotMatch(launchLine(node, "pc::repo", undefined, false, false, false, false, undefined), /hooks\./);
  assert.doesNotMatch(launchLine({ ...local, agent: "claude" }, "pc::repo", undefined, false, false, false, false, undefined), /hooks\./);
});

test("a moved terminal claude's own options go on its folder's Claude line, quoted for the shell; never on a bot's or another AI's", () => {
  const flags = ["--permission-mode", "plan", "--add-dir", "C:\\My Work\\", "--allowedTools", "Bash(git *)", "--tools", ""];
  const sandbox = (platform: string) => runInNewContext(`(${source.slice(source.indexOf("function launchLine("), source.indexOf("\nfunction buildSession("))})`, {
    agentSpec, botDenyFlag, envPrefix, launchFlags, resumeLine, withUpdate, codexStartFlag, posixQuote, quitOnExit, botEnvOf, botCompactFlag,
    llmLaunches: new Map(), accountLaunches: new Map(), modelLaunches: new Map(), shares: new Map(),
    isAccountAgent: () => false, usageFlag: () => "", sessionEnvFor: () => ({}), shareTokenRead: () => "",
    agentPath: "PATH=x", LLM_KEY_ENV: "K", nativeTheme: { shouldUseDarkColors: false },
    process: { platform }, homedir: () => "C:/u",
  });
  const local = { id: "pc", kind: "local", agent: "claude" };
  const cmd: string = sandbox("win32")(local, "pc::repo", undefined, { own: "0f0e0d0c-0b0a-4909-8807-060504030201" }, false, false, false, undefined, false, flags);
  assert.ok(cmd.includes(' --permission-mode plan --add-dir "C:\\My Work\\\\" --allowedTools "Bash(git *)" --tools ""'), cmd);
  const posix: string = sandbox("linux")(local, "pc::repo", undefined, false, false, false, false, undefined, false, flags);
  assert.ok(posix.includes(` --permission-mode plan --add-dir ${posixQuote("C:\\My Work\\")} --allowedTools ${posixQuote("Bash(git *)")} --tools ${posixQuote("")}`), posix);
  assert.doesNotMatch(sandbox("win32")(local, "pc::repo", undefined, false, false, false, false, undefined), /permission-mode/, "none taken: as before");
  assert.doesNotMatch(sandbox("win32")({ ...local, agent: "codex" }, "pc::repo", undefined, false, false, false, false, undefined, false, flags), /permission-mode/);
  assert.doesNotMatch(sandbox("win32")(local, "pc::repo", undefined, false, false, false, false, undefined, true, flags), /permission-mode/);
});

// A bot on an Anthropic API key: accountLaunch, usageFlag and launchLine as index.ts has them.
const cut = (from: string, end: string): string => {
  const at = source.indexOf(from);
  return source.slice(at, source.indexOf(end, at) + end.length);
};

// Claude Code 2.1.354 cuts a wide code block at the pane's edge, where a drag cannot copy it, unless this says to wrap.
test("every Claude session is told to wrap wide code, on this PC and another, in tmux or not, and no other AI is", () => {
  const order = ["main"];
  const parts = runInNewContext(`${cut("function sessionEnvFor(", "\n}\n")}\n${cut("function launchLine(", "\n}\n")}\n({ launchLine, sessionEnvFor })`, {
    agentSpec, botEnvOf, botCompactFlag, botDenyFlag, envPrefix, launchFlags, resumeLine, withUpdate, codexStartFlag, posixQuote, quitOnExit, tmuxPaneQuit,
    llmLaunches: new Map(), accountLaunches: new Map(), modelLaunches: new Map(), shares: new Map(), SESSION_VARIABLE, sessionHeaderValue,
    llmHost: { accounts: () => ({ order }) }, isAccountAgent: () => false, usageFlag: () => "", shareTokenRead: () => "",
    agentPath: "PATH=x", LLM_KEY_ENV: "K", nativeTheme: { shouldUseDarkColors: false }, t: (key: string) => key,
    tmuxCommand: (_name: string, _cwd: string, command: string) => `tmux new ${command}`, tmuxSessionName: (s: string) => s, tmuxScope: (s: string) => s,
    process: { platform: "win32" }, homedir: () => "C:/u",
  });
  const wrap = `CLAUDE_CODE_HORIZONTAL_SCROLL=${posixQuote("0")} `;
  for (const useTmux of [false, true]) {
    const ssh = { id: "pc", kind: "ssh", agent: "claude", useTmux, home: "/home/u" };
    assert.equal(parts.launchLine(ssh, "pc::r", "/w", false, false, false, false, undefined).split(wrap).length, 2);
    assert.equal(parts.launchLine(ssh, "pc::r", "/w", true, false, false, false, undefined).split(wrap).length, 3, "the resume and its fallback");
    assert.ok(!parts.launchLine({ ...ssh, agent: "codex" }, "pc::r", "/w", false, false, false, false, undefined).includes("HORIZONTAL"));
  }
  assert.equal(parts.sessionEnvFor({ id: "pc", kind: "local", agent: "claude" }, "pc::r").CLAUDE_CODE_HORIZONTAL_SCROLL, "0");
  // With another account to move to, Claude's own question on going on there would hold the session up.
  const dialog = (node: object) => parts.sessionEnvFor(node, "pc::r").CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG;
  assert.equal(dialog({ id: "pc", kind: "local", agent: "claude" }), undefined);
  order.push("two");
  assert.equal(dialog({ id: "pc", kind: "local", agent: "claude" }), "1");
  assert.equal(dialog({ id: "pc", kind: "local", agent: "codex" }), undefined);
});

// A bot's AI compacts early (botCompactEnv, botCompactFlag); a person's session is launched as before.
test("a bot's launch compacts early on this PC and another, by variable or flag, beside Claude's one --settings", () => {
  const parts = runInNewContext(`${cut("function launchLine(", "\n}\n")}\n${cut("function buildSession(", "\n}\n")}\n({ launchLine, buildSession })`, {
    agentSpec, botEnvOf, botCompactFlag, botDenyFlag, envPrefix, launchFlags, resumeLine, withUpdate, codexStartFlag, posixQuote, quitOnExit, tmuxPaneQuit,
    llmLaunches: new Map(), accountLaunches: new Map(), modelLaunches: new Map(), shares: new Map(),
    isAccountAgent: () => false, usageFlag: () => "--settings S", sessionEnvFor: () => ({ LEPONS_SESSION: "k" }), shareTokenRead: () => "",
    agentPath: "PATH=x", LLM_KEY_ENV: "K", nativeTheme: { shouldUseDarkColors: false }, t: (key: string) => key,
    tmuxCommand: (_name: string, _cwd: string, command: string) => `tmux new ${command}`, tmuxSessionName: (s: string) => s, tmuxScope: (s: string) => s,
    process: { platform: "win32" }, homedir: () => "C:/u", API_KEY_ENV, clearEnvKeys,
    LocalSession: class { options: unknown; constructor(options: unknown) { this.options = options; } },
  });
  const window = `CLAUDE_CODE_AUTO_COMPACT_WINDOW=${posixQuote(String(BOT_COMPACT_TOKENS))}`;
  for (const useTmux of [false, true]) {
    const ssh = { id: "pc", kind: "ssh", agent: "claude", useTmux, home: "/home/u" };
    for (const resume of [false, true]) {
      const line: string = parts.launchLine(ssh, "pc::r::bot:a", "/w", resume, false, false, true, undefined, true);
      assert.ok(line.includes(window) && line.includes(`${CONTEXT_ID_ENV}=${posixQuote(contextIdOf("pc::r::bot:a"))}`), line);
      assert.equal(line.match(/--settings/g)?.length, resume ? 3 : 1, "one --settings on each launch: resume, again after its background job, and its fallback");
      assert.ok(!parts.launchLine(ssh, "pc::r", "/w", resume, false, false, true, undefined, false).includes("COMPACT"), "a person's session is as before");
    }
    const codex: string = parts.launchLine({ ...ssh, agent: "codex" }, "pc::r::bot:a", "/w", false, false, false, true, undefined, true);
    assert.ok(codex.includes(` -c model_auto_compact_token_limit=${BOT_COMPACT_TOKENS}`), codex);
    assert.ok(!parts.launchLine({ ...ssh, agent: "codex" }, "pc::r", "/w", false, false, false, true, undefined, false).includes("compact"));
    assert.ok(!codex.includes(CONTEXT_ID_ENV), "only a Claude bot's status line keeps its context use");
    const opencode: string = parts.launchLine({ ...ssh, agent: "opencode" }, "pc::r::bot:a", "/w", false, false, false, true, undefined, true);
    assert.ok(opencode.includes(`OPENCODE_CONFIG_CONTENT=${posixQuote('{"compaction":{"buffer":"40%"}}')}`), opencode);
  }
  // This PC: the variable in the terminal's environment, not on its line.
  const local = { id: "here", kind: "local", agent: "claude" };
  const bot = parts.buildSession(local, "here::r::bot:a", "C:/w", 80, 24, false, false, false, true, undefined, true).session.options;
  assert.equal(bot.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, String(BOT_COMPACT_TOKENS));
  assert.equal(bot.env[CONTEXT_ID_ENV], contextIdOf("here::r::bot:a"));
  assert.equal(bot.command.match(/--settings/g)?.length, 1);
  const person = parts.buildSession(local, "here::r", "C:/w", 80, 24, false, false, false, true, undefined, false).session.options;
  assert.deepEqual({ ...person.env }, { LEPONS_SESSION: "k" });
  const shell = parts.buildSession(local, "here::r::bot:a", "C:/w", 80, 24, false, false, true, false, undefined, true).session.options;
  assert.equal(shell.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW, undefined, "a plain terminal runs no AI");
});

// An AI the person quits ends its session (quitOnExit, tmuxPaneQuit): launchLine and buildSession as index.ts has them,
// with the real tmux lines.
function quitParts(platform: string, llmLaunches = new Map()) {
  return runInNewContext(`${cut("function launchLine(", "\n}\n")}\n${cut("function buildSession(", "\n}\n")}\n({ launchLine, buildSession })`, {
    agentSpec, botEnvOf, botCompactFlag, botDenyFlag, envPrefix, launchFlags, resumeLine, withUpdate, codexStartFlag, posixQuote, quitOnExit,
    tmuxCommand, tmuxLoginCommand, tmuxPaneQuit, tmuxScope, tmuxSessionName,
    llmLaunches, accountLaunches: new Map(), modelLaunches: new Map(), shares: new Map(),
    isAccountAgent: () => false, usageFlag: () => "", sessionEnvFor: () => ({}), shareTokenRead: () => "",
    agentPath: "PATH=x", LLM_KEY_ENV: "K", nativeTheme: { shouldUseDarkColors: false }, t: (key: string) => key,
    process: { platform }, homedir: () => "C:/u", API_KEY_ENV, clearEnvKeys, sshOptions: () => ({}),
    LocalSession: class { options: unknown; constructor(options: unknown) { this.options = options; } },
    NodeSession: class { options: unknown; constructor(options: unknown) { this.options = options; } },
  });
}

test("a person's AI line ends its shell with the quit status, outside any group or key subshell; a bot's or a plain terminal's never", () => {
  const local = { id: "here", kind: "local", agent: "claude" };
  for (const resume of [false, true]) {
    const cmd: string = quitParts("win32").launchLine(local, "here::r", "C:/w", resume, false, false, false, undefined);
    assert.match(cmd, /^\(claude .*\) && exit 75$/, "cmd: `resume || new` grouped, the exit after it");
    if (resume) assert.match(cmd, /\|\| claude .*\) && exit 75$/);
    const posix: string = quitParts("linux").launchLine(local, "here::r", "/w", resume, false, false, false, undefined);
    assert.ok(posix.startsWith("PATH=x && ") && posix.endsWith(resume ? "; } && exit 75" : " && exit 75"), posix);
  }
  // Over SSH without tmux, its key read in a subshell of its own: the exit is the login shell's, after that subshell.
  const keyed = new Map([["pc::r", { flags: "", env: {}, keyFile: "/home/u/k.key", keyEnv: "K" }]]);
  const ssh = { id: "pc", kind: "ssh", agent: "opencode", useTmux: false, home: "/home/u" };
  const line: string = quitParts("win32", keyed).launchLine(ssh, "pc::r", "/w", false, false, false, false, undefined);
  assert.ok(line.includes("( export K=") && line.endsWith(" ) && exit 75"), line);
  assert.equal(line.match(/exit 75/g)?.length, 1, line);
  for (const [node, plain, bot] of [[local, false, true], [local, true, false], [{ ...ssh, agent: "claude" }, false, true], [{ ...ssh, agent: "claude" }, true, false]] as const) {
    for (const platform of ["win32", "linux"]) {
      assert.doesNotMatch(quitParts(platform).launchLine(node, "k::r", "/w", false, false, plain, false, undefined, bot) ?? "", /exit 75/);
    }
  }
});

test("over tmux a person's pane marks its AI's quit under the very name its login reads; a bot's pane does not", () => {
  for (const darwin of [undefined, true]) {
    const ssh = { id: "pc", kind: "ssh", agent: "codex", useTmux: true, home: "/home/u", darwin };
    const name = tmuxSessionName(tmuxScope("pc::r", "codex"));
    const login: string = quitParts("win32").buildSession(ssh, "pc::r", "/w", 80, 24, false, false, false, false, undefined, false).session.options.ptyCommand;
    assert.ok(login.includes(`: > "$HOME/.lepons/quit-${name}"`), "the pane writes the mark");
    assert.ok(login.includes(`[ -e "$HOME/.lepons/quit-${name}" ] && rm -f "$HOME/.lepons/quit-${name}" && exit 75`), "the login reads the same mark");
    assert.deepEqual([...new Set(login.match(/quit-[\w-]+/g))], [`quit-${name}`], "one name, the session's own");
    const botName = tmuxSessionName(tmuxScope("pc::r::bot:a", "codex"));
    const bot: string = quitParts("win32").buildSession(ssh, "pc::r::bot:a", "/w", 80, 24, false, false, false, false, undefined, true).session.options.ptyCommand;
    assert.ok(!bot.includes(": > "), bot);
    assert.ok(bot.includes(`quit-${botName}`), "its login still clears and reads its own mark, which nothing writes");
  }
});

const keyParts = `${cut("function usageFlag(", "\n}\n")}\n${cut("function launchLine(", "\n}\n")}\n${cut("  const accountLaunch = async", "\n  };\n")}\n({ usageFlag, launchLine, accountLaunch })`;
const SECRET = "sk-ant-api03-SECRET-never-on-a-line";
function keyBot(node: Record<string, unknown>, remoteReady: boolean, platform = "linux") {
  const accountLaunches = new Map();
  const asked: string[] = [];
  const parts = runInNewContext(keyParts, {
    // usageFlag
    agentSpec, posixQuote, withApiKeyHelper, claudeAskHookSettings, claudeStatusLineSettings,
    localStatusLine: "C:/u/claude-statusline.json", localKeyStatusLine: "C:/u/claude-statusline-key.json",
    remoteStatusLineFile: "~/.lepons-statusline.json", remoteKeyStatusLineFile: "~/.lepons-statusline-key.json",
    remoteStatusLines: new Set(remoteReady ? [node.id] : []), app: undefined, join: undefined, writeFileSync: undefined,
    // launchLine
    llmLaunches: new Map(), accountLaunches, modelLaunches: new Map(), isAccountAgent, homedir: () => "C:/u", shares: new Map(), codexStartFlag,
    API_KEY_ENV, clearEnvKeys, LLM_KEY_ENV: "LEPONS_LLM_KEY", botEnvOf, botCompactFlag, botDenyFlag, launchFlags, resumeLine, withUpdate, envPrefix, agentPath: "PATH=x",
    sessionEnvFor: () => ({}), shareTokenRead: () => "", nativeTheme: { shouldUseDarkColors: true }, t: (key: string) => key, process: { platform },
    tmuxCommand: (_name: string, _cwd: string, command: string) => `tmux new ${command}`, tmuxSessionName: (s: string) => s, tmuxScope: (s: string) => s,
    // accountLaunch
    llmHost: {
      accounts: () => ({ order: [""], spent: {} }),
      // As llm-host's: the key in the variable named, here; through a file read into it, on another PC.
      secretLaunch: async (at: { kind: string }, _id: string, name: string) => (asked.push(name),
        at.kind === "local" ? { flags: "", env: { [name]: SECRET } } : { flags: "", env: {}, keyFile: "/home/u/.lepons/llm/k.key", keyEnv: name }),
    },
    claudeMoving: new Map(), claudeAccountOf: new Map(), claudeSpent: new Map(), claudeLaunched: new Map(), claudeDirectOf: new Map(), loginMoves: new Map(),
    spentAccounts: async () => new Set(), pinOf: () => undefined, pinnedStart, startAccount, isLoginAccount, LOGIN_AGENTS, TOKEN_ENV, DEFAULT_LOGIN,
    ACCOUNT_TAG_ENV, validModel, botKey, bots: { list: () => [{ nodeId: node.id, repoId: "r", slug: "api", account: "ant1", model: "claude-sonnet-4-5", executor: "claude" }] },
    window: { isDestroyed: () => false, webContents: { send: () => {} } }, channels: {},
  });
  return { parts, accountLaunches, asked };
}

test("a bot on an Anthropic key: its key only in its own variable, read by the apiKeyHelper of Claude's one --settings", async () => {
  const node = { id: "here", kind: "local", agent: "claude" };
  const { parts, accountLaunches, asked } = keyBot(node, false);
  const key = botKey({ nodeId: "here", repoId: "r", slug: "api" });
  const launch = await parts.accountLaunch("claude", key, node, false);
  assert.deepEqual(asked, [API_KEY_ENV]);
  assert.deepEqual(JSON.parse(JSON.stringify(launch.env)), { [API_KEY_ENV]: SECRET, [ACCOUNT_TAG_ENV]: "ant1" }, "never ANTHROPIC_API_KEY: an interactive Claude stops to ask about it");
  assert.equal(launch.flags, "--model claude-sonnet-4-5");
  accountLaunches.set(key, launch);
  const line: string = parts.launchLine(node, key, "C:/work", false, false, false, false, undefined, true);
  assert.equal(line.match(/--settings/g)?.length, 1, line);
  assert.match(line, /--settings (?:"C:\/u\/claude-statusline-key\.json"|'C:\/u\/claude-statusline-key\.json')/);
  assert.match(line, /--model claude-sonnet-4-5/);
  assert.ok(!line.includes(SECRET) && !/\bANTHROPIC_/.test(line.replace(clearEnvKeys("posix"), "")), line);
  // Any other Claude session keeps the plain file.
  accountLaunches.delete(key);
  assert.match(parts.launchLine(node, key, "C:/work", false, false, false, false, undefined, true), /claude-statusline\.json/);
});

test("on another PC the key comes from its file into the same variable; the settings carry the helper for that PC's shell", async () => {
  for (const windows of [false, true]) {
    const node = { id: "pc", kind: "ssh", agent: "claude", useTmux: false, windows, home: "/home/u" };
    const { parts, accountLaunches } = keyBot(node, false);
    const key = botKey({ nodeId: "pc", repoId: "r", slug: "api" });
    const launch = await parts.accountLaunch("claude", key, node, false);
    assert.equal(launch.keyEnv, API_KEY_ENV);
    accountLaunches.set(key, launch);
    const line: string = parts.launchLine(node, key, "/work", false, false, false, false, undefined, true);
    assert.ok(line.includes(`export ${API_KEY_ENV}="$(cat '/home/u/.lepons/llm/k.key'`), line);
    assert.equal(line.match(/echo --settings/g)?.length, 1);
    assert.ok(line.includes("> ~/.lepons-statusline-key.json"), line);
    // Claude on a Windows PC runs the helper in cmd, elsewhere in /bin/sh.
    const shell = windows ? "cmd" : "posix";
    assert.ok(line.includes(posixQuote(withApiKeyHelper(claudeAskHookSettings, shell))) && line.includes(posixQuote(withApiKeyHelper(claudeStatusLineSettings, shell))), line);
    assert.equal(JSON.parse(withApiKeyHelper(claudeAskHookSettings, shell)).apiKeyHelper, windows ? `echo %${API_KEY_ENV}%` : `printf '%s' "$${API_KEY_ENV}"`);
    assert.ok(!line.includes(SECRET) && !/\bANTHROPIC_/.test(line.replace(clearEnvKeys("posix"), "")), line);
  }
  const ready = keyBot({ id: "pc", kind: "ssh", agent: "claude", useTmux: false }, true);
  assert.equal(ready.parts.usageFlag({ id: "pc", kind: "ssh", agent: "claude" }, "posix", true), "--settings ~/.lepons-statusline-key.json");
});

test("a key bot's line clears an ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN the PC already has, before Claude; no other launch does", async () => {
  const cases = [
    { node: { id: "here", kind: "local", agent: "claude" }, platform: "win32", shell: "cmd" as const },
    { node: { id: "here", kind: "local", agent: "claude" }, platform: "linux", shell: "posix" as const },
    ...[false, true].flatMap((windows) => [false, true].map((useTmux) =>
      ({ node: { id: "pc", kind: "ssh", agent: "claude", useTmux, windows, home: "/home/u" }, platform: "win32", shell: "posix" as const }))),
  ];
  for (const { node, platform, shell } of cases) {
    const { parts, accountLaunches } = keyBot(node, false, platform);
    const key = botKey({ nodeId: node.id, repoId: "r", slug: "api" });
    accountLaunches.set(key, await parts.accountLaunch("claude", key, node, false));
    for (const resume of [false, true]) {
      const line: string = parts.launchLine(node, key, "/work", resume, false, false, false, undefined, true);
      const at = line.indexOf(clearEnvKeys(shell));
      assert.ok(at >= 0 && line.indexOf(clearEnvKeys(shell), at + 1) < 0, line);
      // Before Claude, and on another PC inside the subshell that has the key, so the tmux server's environment cannot bring them back.
      assert.ok(at < line.indexOf("claude "), line);
      if (node.kind === "ssh") assert.ok(line.indexOf(`export ${API_KEY_ENV}=`) < at, line);
      // Not ahead of a resume alone: `resume || new` must stay one command after it.
      if (resume) assert.ok(!line.includes(`|| ${clearEnvKeys(shell)}`), line);
    }
    // A session on the PC's login or token is as before.
    accountLaunches.delete(key);
    assert.ok(!parts.launchLine(node, key, "/work", false, false, false, false, undefined, true).includes("ANTHROPIC_"));
  }
});

// A key bot's look-around: runLook and lookOnKey as index.ts has them.
const lookParts = `${cut("async function runLook(", "\n}\n")}\n${cut("async function lookOnKey(", "\n}\n")}\n({ runLook })`;
function looker(node: Record<string, unknown>, platform = "linux") {
  const ran: Array<{ command: string; env: Record<string, string> }> = [];
  const written: Record<string, string> = {};
  const { runLook } = runInNewContext(lookParts, {
    nodes: { list: () => [node] }, runReadOnly: async (_kind: string, _folder: string, _text: string, command: string, _connect: unknown, env: Record<string, string>) => (ran.push({ command, env }), ""),
    machineOf: () => ({ connection: () => undefined }), LOOK_TEXT: "look", botPreamble: () => "",
    sanitizedRunEnv: () => ({ PATH: "p", ANTHROPIC_API_KEY: "the-PCs-own", ANTHROPIC_AUTH_TOKEN: "the-PCs-own" }), sessionEnvFor: () => ({}),
    delegateAccountEnv: async () => ({ CLAUDE_CODE_OAUTH_TOKEN: "sub" }),
    validModel, API_KEY_ENV, clearEnvKeys, withApiKeyHelper, posixQuote, process: { platform },
    app: { getPath: () => "C:/u" }, join: (...p: string[]) => p.join("/"), writeFileSync: (path: string, text: string) => { written[path] = text; },
    llmHost: {
      secretLaunch: async (at: { kind: string }, _id: string, name: string) =>
        at.kind === "local" ? { flags: "", env: { [name]: SECRET } } : { flags: "", env: {}, keyFile: "/home/u/.lepons/llm/k.key", keyEnv: name },
    },
  });
  return { runLook, ran, written };
}
const lookBot = { nodeId: "here", folder: "/work", executor: "claude", account: "ant1", model: "claude-sonnet-4-5" };
const LOOK = "claude --effort high --permission-mode plan -p";

test("a key bot looks around on its key and model, by the same apiKeyHelper, with the PC's own ANTHROPIC_ variables left out", async () => {
  for (const [platform, shell] of [["win32", "cmd"], ["linux", "posix"]] as const) {
    const { runLook, ran, written } = looker({ id: "here", kind: "local" }, platform);
    await runLook(lookBot, LOOK);
    const { command, env } = JSON.parse(JSON.stringify(ran[0]));
    assert.ok(command.startsWith(`${LOOK} --model claude-sonnet-4-5 --settings `) && command.includes("C:/u/claude-key-helper.json"), command);
    assert.deepEqual(JSON.parse(written["C:/u/claude-key-helper.json"]!), JSON.parse(withApiKeyHelper("{}", shell)));
    assert.equal(env[API_KEY_ENV], SECRET);
    assert.ok(!("ANTHROPIC_API_KEY" in env) && !("ANTHROPIC_AUTH_TOKEN" in env) && !("CLAUDE_CODE_OAUTH_TOKEN" in env), JSON.stringify(Object.keys(env)));
    assert.ok(!command.includes(SECRET));
  }
  for (const windows of [false, true]) {
    const { runLook, ran } = looker({ id: "pc", kind: "ssh", windows, home: "/home/u" });
    await runLook({ ...lookBot, nodeId: "pc" }, LOOK);
    const { command } = ran[0]!;
    const file = posixQuote("/home/u/.lepons/llm/k.key");
    assert.equal(command, `{ ${clearEnvKeys("posix")}${API_KEY_ENV}="$(cat ${file} 2>/dev/null; rm -f ${file})" ${LOOK} --model claude-sonnet-4-5 --settings ${posixQuote(withApiKeyHelper("{}", windows ? "cmd" : "posix"))}; }`);
  }
  // A bot on its subscription is as before.
  const { runLook, ran } = looker({ id: "here", kind: "local" });
  await runLook({ ...lookBot, model: undefined }, LOOK);
  assert.equal(ran[0]!.command, LOOK);
  assert.equal(ran[0]!.env.CLAUDE_CODE_OAUTH_TOKEN, "sub");
  assert.equal(ran[0]!.env.ANTHROPIC_API_KEY, "the-PCs-own");
  // A model no launch line may carry is never run.
  await assert.rejects(looker({ id: "here", kind: "local" }).runLook({ ...lookBot, model: "x; rm -rf /" }, LOOK), /badmodel/);
});
