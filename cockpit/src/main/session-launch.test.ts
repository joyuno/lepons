import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { agentSpec, botDenyFlag, envPrefix, launchFlags, resumeLine, withUpdate } from "../agent/agents.ts";
import { codexStartFlag } from "../agent/session-start.ts";
import { readTmuxVersion, tmuxVersions } from "../ssh/capabilities.ts";
import { posixQuote } from "../session/state.ts";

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
      bot: undefined, bypass: false, llmLaunches: launches, accountLaunches: new Map(),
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
    bot: undefined, bypass: false, llmLaunches: new Map(), accountLaunches: accounts,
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
    bot: undefined, bypass: false, llmLaunches: new Map(), accountLaunches: accounts,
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
    tmuxVersions, readTmuxVersion, probeTimeoutMs: 20_000,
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
    agentSpec, botDenyFlag, envPrefix, launchFlags, resumeLine, withUpdate, codexStartFlag, posixQuote,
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
