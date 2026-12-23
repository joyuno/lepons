import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { agentKinds, agents, agentSpec, answerTrust, asksAtStart, trustKey, codexTokenVariable, programOf, delegateAgents, envPrefix, isAgentKind, isConversationId, botDenyFlag, launchFlags, launchResume, mcpCommandAgents, mcpFileAgents, mcpFileWith, mcpRegisterScript, mcpUnregisterScript, resumeLine, signedInFrom, startQuestion, toolsBridgeAgents, typeWhenSettled, usageLimitAgents, withUpdate, type AgentCapabilities, type AgentKind } from "./agents.ts";
import { posixQuote, startupLine, type Session } from "../session/state.ts";

/** The command that registers the endpoint with an agent that has one. */
function mcpAdd(kind: AgentKind, url: string, token: string): string {
  const mcp = agents[kind].can.mcp;
  if (!("add" in mcp)) throw new Error(`${kind} has no mcp add`);
  return mcp.add(url, token);
}

// These strings are the whole contract with two external CLIs. Flags and
// values verified against each CLI's current official docs (2026-08-04):
// Claude's --effort high, Codex's model_reasoning_effort via the generic -c
// override.
test("each agent starts in its own permission mode; skipping checks is a separate flag", () => {
  assert.equal(agents.claude.sessionCommand, "claude --effort high");
  assert.equal(agents.codex.sessionCommand, 'codex -c model_reasoning_effort="high" --dangerously-bypass-hook-trust');
  assert.equal(agents.claude.bypassFlag, "--dangerously-skip-permissions");
  assert.equal(agents.codex.bypassFlag, "--dangerously-bypass-approvals-and-sandbox");
  for (const kind of Object.keys(agents) as AgentKind[]) {
    for (const command of [agents[kind].sessionCommand, agents[kind].resumeCommand ?? ""]) {
      // Codex's hook-trust bypass runs the person's own hooks unreviewed; it skips no permission check.
      assert.doesNotMatch(command.replace("--dangerously-bypass-hook-trust", ""), /dangerously/, `${kind} skips checks unasked: ${command}`);
    }
  }
  const flags = launchFlags(agents.claude, "cmd", true);
  assert.equal(
    resumeLine(agents.claude, (command) => command, "cmd", flags),
    "claude --effort high --continue --dangerously-skip-permissions || claude --effort high --dangerously-skip-permissions",
    "a chosen bypass reaches the fallback too",
  );
});

// Without the bypass, Codex hands its approval prompts to its automatic
// reviewer (Claude Code's auto mode needs no flag); Claude names the session
// after its folder, quoted for whichever shell runs it.
test("launch flags: Codex reviews automatically unless bypassed, Claude names the session", () => {
  assert.equal(launchFlags(agents.codex, "posix", false, "app"), " --approve-for-me");
  assert.equal(launchFlags(agents.codex, "posix", true, "app"), " --dangerously-bypass-approvals-and-sandbox");
  assert.equal(launchFlags(agents.claude, "posix", false, "it's 앱"), ` --name 'it'\\''s 앱'`);
  assert.equal(launchFlags(agents.claude, "cmd", false, 'a "b" %PATH%'), ' --name "a b PATH"');
  assert.equal(launchFlags(agents.claude, "posix", false), "");
});

test("Claude takes the token in the header, and registers for the whole machine", () => {
  const command = mcpAdd("claude", "http://127.0.0.1:41880/", "tok-123");

  assert.match(command, /--scope user/, "a per-directory registration would not apply elsewhere");
  assert.match(command, /--transport http/);
  assert.match(command, /'Authorization: Bearer tok-123'/);
  assert.deepEqual(agents.claude.sessionEnv("tok-123"), {});
  assert.deepEqual(agents.claude.env, { CLAUDE_CODE_HORIZONTAL_SCROLL: "0" });
});

// Codex's mcp add takes the NAME of an environment variable, not the token, so
// the token has to reach the session's environment or the server is registered
// but unusable.
test("Codex takes a variable name, so the token goes in the environment", () => {
  const command = mcpAdd("codex", "http://127.0.0.1:41880/", "tok-123");

  assert.match(command, new RegExp(`--bearer-token-env-var ${codexTokenVariable}`));
  assert.doesNotMatch(command, /tok-123/, "the token must not be in the command line");
  assert.deepEqual(agents.codex.sessionEnv("tok-123"), { [codexTokenVariable]: "tok-123" });
});

// Verified against docs.x.ai/build/cli/reference (2026-10-29): the version
// is a subcommand, resume is -c with --fork-session, and there is no
// sign-in status command.
test("Grok's lines are the ones its docs name", () => {
  assert.equal(agents.grok.versionCommand, "grok version");
  assert.equal(agents.grok.sessionCommand, "grok");
  assert.equal(agents.grok.resumeCommand, "grok -c --fork-session");
  assert.equal(agents.grok.bypassFlag, "--always-approve");
  assert.equal(agents.grok.reviewFlag, "");
  assert.deepEqual(agents.grok.install, {
    posix: "curl -fsSL https://x.ai/cli/install.sh | bash",
    win32: "irm https://x.ai/cli/install.ps1 | iex",
  });
  assert.equal(agents.grok.loginCommand, "grok login");
  assert.equal(agents.grok.loginStatusCommand, undefined);
  assert.equal(agents.claude.loginCommand, "claude auth login");
  assert.equal(agents.claude.loginStatusCommand, "claude auth status");
  assert.equal(agents.codex.loginCommand, "codex login");
  assert.equal(agents.codex.loginStatusCommand, "codex login status");
  assert.equal(withUpdate("grok", "grok", "posix"), "{ grok update; grok; }");
});

// Verified against antigravity.google/docs (2026-10-29): no update, login,
// status or mcp subcommand; fork only from inside the conversation.
test("Antigravity's lines are the ones its docs name", () => {
  assert.equal(agents.agy.label, "Antigravity");
  assert.equal(agents.agy.short, "Antigravity");
  assert.equal(agents.agy.versionCommand, "agy --version");
  assert.equal(agents.agy.sessionCommand, "agy --effort high");
  assert.equal(agents.agy.resumeCommand, "agy --effort high -c");
  assert.equal(agents.agy.forkCommand, "/fork");
  assert.equal(agents.agy.bypassFlag, "--dangerously-skip-permissions");
  assert.equal(agents.agy.reviewFlag, "");
  assert.deepEqual(agents.agy.install, {
    posix: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
    win32: "irm https://antigravity.google/cli/install.ps1 | iex",
  });
  assert.equal(agents.agy.loginCommand, "agy");
  assert.equal(agents.agy.loginStatusCommand, undefined);
  assert.deepEqual(agents.agy.mcpServeCommand, []);
  assert.deepEqual(agents.agy.sessionEnv("tok"), {});
  assert.deepEqual(agents.agy.can.mcp, { file: ".gemini/config/mcp_config.json", urlKey: "serverUrl", session: null });
  assert.equal(agents.claude.forkCommand, undefined, "the others fork on their own launch line");
});

// Verified against cursor.com/docs/cli (2026-10-29): binary agent, no fork, no mcp add.
test("Cursor's lines are the ones its docs name", () => {
  assert.equal(agents.agent.label, "Cursor");
  assert.equal(agents.agent.short, "Cursor");
  assert.equal(agents.agent.versionCommand, "cursor-agent --version", "never the bare agent Grok also installs");
  assert.equal(agents.agent.sessionCommand, "cursor-agent");
  assert.equal(agents.agent.resumeCommand, undefined);
  assert.equal(agents.agent.forkCommand, undefined);
  assert.equal(agents.agent.bypassFlag, "--force");
  assert.equal(agents.agent.reviewFlag, "");
  assert.deepEqual(agents.agent.install, {
    posix: "curl https://cursor.com/install -fsS | bash",
    win32: "irm 'https://cursor.com/install?win32=true' | iex",
  });
  assert.equal(agents.agent.loginCommand, "cursor-agent login");
  assert.equal(agents.agent.loginStatusCommand, "cursor-agent status");
  assert.deepEqual(agents.agent.mcpServeCommand, []);
  assert.deepEqual(agents.agent.sessionEnv("tok"), {});
  assert.deepEqual(agents.agent.can.mcp, { file: ".cursor/mcp.json", urlKey: "url", session: "${env:LEPONS_SESSION}" });
  assert.deepEqual(agents.agent.remoteEnv, { NO_OPEN_BROWSER: "1" });
  assert.deepEqual(agents.claude.remoteEnv, { CLAUDE_CODE_DISABLE_AGENT_VIEW: "1" });
});

test("a Claude conversation left in the background on another PC has its job ended and is tried again, before a new one", () => {
  const id = "0f0e0d0c-0b0a-4909-8807-060504030201";
  const dir = mkdtempSync(join(tmpdir(), "lepons-claude-"));
  const run = (claude: string, line: string): string => {
    rmSync(join(dir, "ended"), { force: true });
    writeFileSync(join(dir, "claude"), `#!/bin/sh\ncd "$(dirname "$0")"\n${claude}\n`, { mode: 0o755 });
    writeFileSync(join(dir, "line"), `PATH="$(cd "$(dirname "$0")" && pwd):$PATH"; ${line}\n`);
    return execFileSync("bash", [`${dir.replaceAll("\\", "/")}/line`], { encoding: "utf8", input: "" });
  };
  const line = (remote: boolean, pick?: string, own = true) => resumeLine(agents.claude, (c) => `K=1 ${c}`, "posix", " --x", pick, own, remote);
  // Refuses to resume until its job is ended, by the account the line is for (K).
  const refuses = `case "$*" in stop*) [ "$K" = 1 ] && [ "$2" = 0f0e0d0c ] && touch ended;; *--resume*|*--continue*) [ -e ended ] && echo RESUMED || { echo "running in the background (session ${id}). Use"; exit 1; };; *) echo NEW;; esac`;
  assert.match(run(refuses, line(true, id)), /RESUMED\n$/);
  assert.match(run(refuses, line(true)), /RESUMED\n$/, "no id known, as after Lepons restarts");
  assert.match(run(refuses, line(false, id)), /NEW\n$/, "this PC is as before");
  // What is quoted already, a name or settings, reaches claude as it was; fish reads the line the same way with no \\' in it.
  const name = `Bob's "a" \\ $HOME\nb\\`;
  const named = resumeLine(agents.claude, (c) => c, "posix", ` --name ${posixQuote(name)}`, id, true, true);
  const says = `case "$*" in stop*) touch ended;; *) [ -e ended ] && printf '%s' "$6" || exit 1;; esac`;
  assert.equal(run(says, named), name);
  assert.doesNotMatch(named.slice(named.indexOf("sh -c"), named.lastIndexOf(" || ")), /\\'(?!')[^']*\\'/);
  const empty = `case "$*" in stop*) echo STOPPED;; *--resume*|*--continue*) echo "No conversation found"; exit 1;; *) echo NEW;; esac`;
  assert.doesNotMatch(run(empty, line(true)), /STOPPED/);
  assert.match(run(empty, line(true)), /NEW\n$/, "a folder with no talk yet");
  assert.doesNotMatch(resumeLine(agents.claude, (c) => c, "posix", ` ${"x".repeat(3000)}`, id, true, true), /claude stop/, "tmux takes 16 KB in one command");
  assert.doesNotMatch(line(true, id, false), /claude stop/, "a picked one is copied, its job left alone");
  rmSync(dir, { recursive: true, force: true });
});

test("an agent without a resume starts a new session instead", () => {
  assert.equal(resumeLine(agents.agent, (command) => command, "posix", " --force"), "cursor-agent --force");
  assert.equal(resumeLine(agents.agent, (command) => `T=1 ${command}`, "cmd"), "T=1 cursor-agent");
});

test("Grok reads the token from the environment, which the shell leaves for Grok to expand", () => {
  const command = mcpAdd("grok", "http://127.0.0.1:41880/", "tok-123");

  assert.match(command, /^grok mcp add --transport http lepons 'http:\/\/127\.0\.0\.1:41880\/' --header /);
  assert.doesNotMatch(command, /tok-123/, "the token must not be in the command line");
  const seen = execFileSync("sh", ["-c", `LEPONS_TOKEN=leak; LEPONS_SESSION=leak; printf '%s\\n' ${command.slice(command.indexOf("--header ") + 9)}`], { encoding: "utf8" });
  assert.equal(seen, "Authorization: Bearer ${LEPONS_TOKEN}\n--header\nx-lepons-session: ${LEPONS_SESSION}\n");
  assert.deepEqual(agents.grok.sessionEnv("tok-123"), { [codexTokenVariable]: "tok-123" });
  assert.deepEqual(agents.grok.mcpServeCommand, []);
});

test("only the table's kinds are agents", () => {
  for (const kind of ["claude", "codex", "grok", "agy", "agent"]) assert.equal(isAgentKind(kind), true, kind);
  for (const value of ["shell", "gemini", "__proto__", "toString", undefined, 3]) {
    assert.equal(isAgentKind(value), false, String(value));
  }
});

// Signed-in shapes recorded on this PC (2026-10-29); the signed-out ones
// were not observed.
// Cursor's only documented signed-out text is "Not authenticated".
test("signed in only when the status command says so", () => {
  assert.equal(signedInFrom(0, '{\n  "loggedIn": true,\n  "authMethod": "claude.ai"\n}'), true);
  assert.equal(signedInFrom(0, '{"loggedIn": false}'), false);
  assert.equal(signedInFrom(1, '{"loggedIn": false}'), false);
  assert.equal(signedInFrom(0, "Logged in using ChatGPT"), true);
  assert.equal(signedInFrom(1, "Not logged in"), false);
  assert.equal(signedInFrom(0, "Not logged in"), false);
  assert.equal(signedInFrom(0, "Not authenticated"), false);
  assert.equal(signedInFrom(1, "Not authenticated"), false);
});

// agy has no mcp add, so lepons is merged into its own file; a file this
// cannot read is left alone rather than rewritten without the operator's
// servers.
test("lepons goes into Antigravity's MCP file, beside the operator's own servers", () => {
  const entry = { url: "http://127.0.0.1:41880/", token: "tok-1" };
  const lepons = { serverUrl: "http://127.0.0.1:41880/", headers: { Authorization: "Bearer tok-1" } };
  assert.deepEqual(JSON.parse(mcpFileWith(undefined, entry, "serverUrl")!), { mcpServers: { lepons } });
  assert.ok(mcpFileWith(undefined, entry, "serverUrl")!.endsWith("}\n"));
  assert.equal(mcpFileWith("", entry, "serverUrl"), mcpFileWith(undefined, entry, "serverUrl"), "an empty file reads as none");

  const mine = { command: "node", args: ["x.js"] };
  const own = JSON.stringify({ mcpServers: { mine }, other: 1 });
  assert.deepEqual(JSON.parse(mcpFileWith(own, entry, "serverUrl")!), { mcpServers: { mine, lepons }, other: 1 });

  assert.equal(mcpFileWith(mcpFileWith(undefined, entry, "serverUrl"), entry, "serverUrl"), undefined, "nothing to write when nothing changed");
  assert.equal(
    JSON.parse(mcpFileWith(mcpFileWith(undefined, entry, "serverUrl"), { ...entry, token: "tok-2" }, "serverUrl")!).mcpServers.lepons.headers.Authorization,
    "Bearer tok-2",
  );

  assert.deepEqual(JSON.parse(mcpFileWith(mcpFileWith(own, entry, "serverUrl"), undefined, "serverUrl")!).mcpServers, { mine });
  assert.equal(mcpFileWith(own, undefined, "serverUrl"), undefined);
  assert.equal(mcpFileWith(undefined, undefined, "serverUrl"), undefined);

  for (const unsafe of ["{", "[]", '{"mcpServers":[]}']) assert.equal(mcpFileWith(unsafe, entry, "serverUrl"), undefined, unsafe);
});

test("lepons goes into OpenCode's config under mcp, as a remote server, beside its other settings", () => {
  const entry = { url: "http://127.0.0.1:41880/", token: "tok-1" };
  const lepons = { type: "remote", url: "http://127.0.0.1:41880/", headers: { Authorization: "Bearer tok-1" }, enabled: true };
  const own = JSON.stringify({ $schema: "https://opencode.ai/config.json", model: "x/y", mcp: { mine: { type: "local", command: ["node", "x.js"] } } });
  assert.deepEqual(JSON.parse(mcpFileWith(own, entry, "url", true)!), { $schema: "https://opencode.ai/config.json", model: "x/y", mcp: { mine: { type: "local", command: ["node", "x.js"] }, lepons } });
  assert.equal(mcpFileWith(mcpFileWith(own, entry, "url", true), entry, "url", true), undefined, "nothing to write when nothing changed");
  assert.deepEqual(JSON.parse(mcpFileWith(mcpFileWith(own, entry, "url", true), undefined, "url", true)!).mcp, { mine: { type: "local", command: ["node", "x.js"] } });
  // JSONC with comments is OpenCode's too: not understood, so not rewritten.
  assert.equal(mcpFileWith('{ // mine\n "model": "x/y" }', entry, "url", true), undefined);
});

test("lepons goes into Cursor's MCP file as url and headers", () => {
  const entry = { url: "http://127.0.0.1:41880/", token: "tok-1" };
  assert.deepEqual(JSON.parse(mcpFileWith(undefined, entry, "url")!), {
    mcpServers: { lepons: { url: "http://127.0.0.1:41880/", headers: { Authorization: "Bearer tok-1" } } },
  });
  assert.equal(mcpFileWith(mcpFileWith(undefined, entry, "url"), entry, "url"), undefined);
});

test("a url or token with shell metacharacters cannot break out", () => {
  const command = mcpAdd("claude", "http://x/'; touch /tmp/pwn; echo '", "a'b");
  const quoted = command.slice(command.indexOf("lepons ") + 7);
  const seen = execFileSync("sh", ["-c", `printf '%s\\n' ${quoted}`], { encoding: "utf8" });

  assert.match(seen, /^http:\/\/x\/'; touch \/tmp\/pwn; echo '$/m);
  assert.match(seen, /^Authorization: Bearer a'b$/m);
});

test("the environment prefix quotes its values", () => {
  assert.equal(envPrefix({}), "");
  assert.equal(envPrefix({ A: "b c" }), "A='b c' ");
  assert.equal(envPrefix({ A: "it's" }), `A='it'\\''s' `);
});

test("every agent is reachable by kind", () => {
  for (const kind of Object.keys(agents) as AgentKind[]) {
    assert.equal(agentSpec(kind).kind, kind);
    // Cursor is the one whose program is not its kind: cursor-agent, so Grok's own `agent` is never taken for it.
    assert.ok(agentSpec(kind).versionCommand.startsWith(kind === "agent" ? "cursor-agent " : `${kind} `));
    assert.equal(programOf(kind), kind === "agent" ? "cursor-agent" : kind);
    assert.ok(agentSpec(kind).install.posix.length > 0);
    assert.ok(agentSpec(kind).install.win32.length > 0);
  }
});

// One table per capability, so a new agent fails here until it answers each,
// and a partial one is written down as partial. Whoever flips the transcript
// column has to come here and read why it is not a preference: the workflow
// view and check_delegation narrate from it, so a wrong format makes them
// replay some earlier session's steps under this session's name.
const capabilities: Array<[string, (can: AgentCapabilities) => unknown, Record<AgentKind, unknown>]> = [
  ["transcript", (can) => can.transcript, { claude: "claude", codex: "codex", grok: null, agy: null, agent: null, opencode: "opencode" }],
  ["status", (can) => can.status, { claude: "record", codex: "record", grok: "rhythm", agy: "rhythm", agent: "rhythm", opencode: "record" }],
  ["mcp", (can) => ("add" in can.mcp ? "command" : "file"), { claude: "command", codex: "command", grok: "command", agy: "file", agent: "file", opencode: "file" }],
  ["commands", (can) => can.commands?.builtins ?? null, { claude: "claude", codex: "codex", grok: null, agy: null, agent: null, opencode: "opencode" }],
  ["delegate", (can) => can.delegate, {
    claude: "claude --effort high --dangerously-skip-permissions -p",
    codex: 'codex exec -c model_reasoning_effort="high" --dangerously-bypass-approvals-and-sandbox -',
    grok: null,
    agy: null,
    agent: null,
    opencode: "opencode run --auto",
  }],
  ["usage", (can) => can.usage, {
    claude: { tokens: true, limits: "statusLineFlag" },
    codex: { tokens: true, limits: "record" },
    grok: { tokens: true, limits: null },
    agy: { tokens: true, limits: "statusLineFile" },
    agent: { tokens: false, limits: null },
    opencode: { tokens: true, limits: null },
  }],
];
for (const [name, read, expected] of capabilities) {
  test(`capability ${name}: every agent declares it, partial ones as none`, () => {
    for (const kind of agentKinds) assert.deepEqual(read(agents[kind].can), expected[kind], kind);
  });
}

test("the lists callers ask come from the declarations", () => {
  assert.deepEqual(delegateAgents, ["claude", "codex", "opencode"]);
  assert.deepEqual(usageLimitAgents, ["claude", "codex", "agy"]);
  assert.deepEqual(mcpCommandAgents.map(({ kind }) => kind), ["claude", "codex", "grok"]);
  assert.deepEqual(mcpFileAgents.map(({ kind }) => kind), ["agy", "agent", "opencode"]);
  assert.deepEqual(toolsBridgeAgents, ["claude"]);
});

test("each agent with commands names its own folders", () => {
  assert.deepEqual(agents.claude.can.commands!.folders("/repo", "/home/me").map((one) => "dir" in one ? `${one.kind} ${one.dir}` : one.kind), [
    "commands /repo/.claude/commands",
    "commands /home/me/.claude/commands",
    "skills /repo/.claude/skills",
    "skills /home/me/.claude/skills",
    "plugins",
  ]);
  assert.deepEqual(agents.claude.can.commands!.folders("/repo", "/home/me").at(-1), { kind: "plugins", home: "/home/me", repo: "/repo" });
  assert.deepEqual(agents.codex.can.commands!.folders("/repo", "/home/me"), []);
});

// Run for real, with shell functions standing in for every CLI so nothing real
// is ever registered: which ones were called is the whole contract, and a wrong
// one writes to the wrong agent.
const fakeClis = ["claude", "codex", "grok"].map((cli) => `${cli}() { echo "${cli} $*" >&3; }`).join("; ");
function mcpCalls(script: string, stubs = ""): string[] {
  const output = execFileSync("sh", ["-c", `${fakeClis}; ${stubs} { ${script}; } 3>&1 >/dev/null`], { encoding: "utf8" });
  return output.split("\n").filter((line) => line !== "");
}
const url = "http://127.0.0.1:41880/";

test("registering: a chosen agent is written, an unchosen one taken off, each its own way", () => {
  assert.deepEqual(mcpCalls(mcpRegisterScript("lepons", url, "t", ["claude", "codex", "grok"])).filter((call) => !call.startsWith("claude mcp get")), [
    "claude mcp remove lepons -s user",
    `claude mcp add --scope user --transport http lepons ${url} --header Authorization: Bearer t --header x-lepons-session: \${LEPONS_SESSION}`,
    `codex mcp add lepons --url ${url} --bearer-token-env-var LEPONS_TOKEN`,
    "grok mcp remove lepons",
    `grok mcp add --transport http lepons ${url} --header Authorization: Bearer \${LEPONS_TOKEN} --header x-lepons-session: \${LEPONS_SESSION}`,
  ]);
  assert.deepEqual(mcpCalls(mcpRegisterScript("lepons", url, "t", [])), ["claude mcp remove lepons -s user", "codex mcp remove lepons", "grok mcp remove lepons"]);
});

test("registering: a registration that agrees is left alone", () => {
  const agrees = `claude() { case "$*" in "mcp get"*) printf 'URL: ${url}\nAuthorization: Bearer t\nx-lepons-session: \${LEPONS_SESSION}\n';; *) echo "claude $*" >&3;; esac; };`;
  assert.deepEqual(mcpCalls(mcpRegisterScript("lepons", url, "t", ["claude"]), agrees), ["codex mcp remove lepons", "grok mcp remove lepons"]);
  // One written before the session header is rewritten once.
  const old = `claude() { case "$*" in "mcp get"*) printf 'URL: ${url}\nAuthorization: Bearer t\n';; *) echo "claude $*" >&3;; esac; };`;
  assert.ok(mcpCalls(mcpRegisterScript("lepons", url, "t", ["claude"]), old).some((call) => call.startsWith("claude mcp add ")));
});

// Outcome C (task-0 spike): which form of the variable each CLI expands in an MCP header.
test("claude and grok registrations carry the session header for the CLI to expand", () => {
  for (const kind of ["claude", "grok"] as const) assert.match(mcpAdd(kind, url, "tok"), / --header 'x-lepons-session: \$\{LEPONS_SESSION\}'/, kind);
  assert.doesNotMatch(mcpAdd("codex", url, "tok"), /lepons-session/i, "codex mcp add has no header flag");
});

test("codex gets the session header in its config.toml, under the table mcp add wrote", () => {
  const mcp = agents.codex.can.mcp;
  assert.ok("add" in mcp && mcp.sessionFile);
  assert.equal(mcp.sessionFile.file, ".codex/config.toml");
  const added = 'model = "x"\n\n[mcp_servers.lepons]\nurl = "u"\nbearer_token_env_var = "LEPONS_TOKEN"\n\n[mcp_servers.other]\ncommand = "a"\n';
  const edited = mcp.sessionFile.edit(added)!;
  assert.equal(edited, added.replace("[mcp_servers.lepons]\n", '[mcp_servers.lepons]\nenv_http_headers = { "x-lepons-session" = "LEPONS_SESSION" }\n'));
  assert.equal(mcp.sessionFile.edit(edited), undefined, "nothing to write when it is there");
  assert.equal(mcp.sessionFile.edit('model = "x"\n'), undefined, "no lepons table: not registered, nothing to add to");
  assert.equal(mcp.sessionFile.edit(undefined), undefined);
  // A quoted table name is the same table.
  assert.match(mcp.sessionFile.edit('[mcp_servers."lepons"]\nurl = "u"\n')!, /^\[mcp_servers\."lepons"\]\nenv_http_headers = /);
  // Some other form already there: a second key would be invalid TOML, and Codex would not start.
  for (const there of [
    '[mcp_servers.lepons]\nurl = "u"\nenv_http_headers = { "X-Other" = "OTHER" }\n',
    '[mcp_servers.lepons]\nurl = "u"\n"env_http_headers" = {}\n',
    '[mcp_servers.lepons]\nurl = "u"\nenv_http_headers.x = "Y"\n',
    '[mcp_servers.lepons]\nurl = "u"\n[mcp_servers.lepons.env_http_headers]\nx = "Y"\n',
  ]) assert.equal(mcp.sessionFile.edit(there), undefined, there);
});

test("file-registered agents carry the session header in their own variable syntax; agy, which sends it literally, none", () => {
  const entry = { url: "u", token: "t" };
  const header = (kind: "agy" | "agent" | "opencode") => {
    const mcp = agents[kind].can.mcp;
    assert.ok("file" in mcp);
    const file = JSON.parse(mcpFileWith(undefined, entry, mcp.urlKey, mcp.opencode === true, mcp.session)!);
    return (mcp.opencode ? file.mcp : file.mcpServers).lepons.headers["x-lepons-session"];
  };
  assert.equal(header("agent"), "${env:LEPONS_SESSION}");
  assert.equal(header("opencode"), "{env:LEPONS_SESSION}");
  assert.equal(header("agy"), undefined);
});

test("registering: the tools bridge reaches only the agents that can hold it", () => {
  const calls = mcpCalls(mcpRegisterScript("lepons-tools", url, "t", ["claude", "codex", "grok"]));
  assert.ok(calls.some((call) => call.startsWith("claude mcp add --scope user --transport http lepons-tools ")));
  assert.equal(calls.some((call) => /^(codex|grok) /.test(call)), false);
  assert.deepEqual(mcpCalls(mcpRegisterScript("lepons-tools", "", "", [])), ["claude mcp remove lepons-tools -s user"]);
});

test("a failed registration names the agent that refused, and the script fails", () => {
  const refuses = 'codex() { echo "no thanks"; return 1; };';
  const run = spawnSync("sh", ["-c", `${fakeClis}; ${refuses} { ${mcpRegisterScript("lepons", url, "t", ["codex"])}; } 3>/dev/null`], { encoding: "utf8" });
  assert.equal(run.stdout, "Codex: no thanks\n");
  assert.equal(run.status, 1);
});

test("leaving a PC takes every command-held registration off", () => {
  assert.deepEqual(mcpCalls(mcpUnregisterScript()), [
    "claude mcp remove lepons -s user",
    "claude mcp remove lepons-tools -s user",
    "codex mcp remove lepons",
    "grok mcp remove lepons",
  ]);
});

// Claude continues the conversation itself: Lepons reopens its own sessions this way, and a fork each time piled up
// copies. Codex still forks (`fork --last`).
test("each agent can continue a folder's last conversation", () => {
  assert.equal(agents.claude.resumeCommand, `${agents.claude.sessionCommand} --continue`);
  assert.equal(agents.codex.resumeCommand, agents.codex.sessionCommand.replace(/^codex /, "codex fork --last "));
});

// The model follows each CLI's own default, so an update to the CLI is what
// moves a session onto a newer model -- nothing here pins an older one.
// Effort stays fixed at high: the floor, raised per session if wanted.
test("no session names a model; both start at high effort", () => {
  for (const kind of Object.keys(agents) as AgentKind[]) {
    for (const command of [agents[kind].sessionCommand, agents[kind].resumeCommand ?? ""]) {
      assert.doesNotMatch(command, /--model |\s-m\s/, `${kind} pins a model: ${command}`);
    }
  }
  assert.match(agents.claude.sessionCommand, /--effort high$/);
  assert.match(agents.codex.sessionCommand, /model_reasoning_effort="high"/);
});

// Once per machine per run, the first session updates the CLI first, with
// its own updater, and launches whatever it ends up with -- an update that
// fails (no network, no rights) must not keep the session from starting.
test("the first launch updates the CLI, then starts it either way", () => {
  assert.equal(withUpdate("codex", agents.codex.sessionCommand, "posix"), `{ codex update; ${agents.codex.sessionCommand}; }`);
  assert.equal(withUpdate("claude", "claude -x", "cmd"), "claude update & claude -x", "cmd.exe chains with &");
  assert.equal(withUpdate("agy", "agy --effort high", "posix"), "agy --effort high", "Antigravity updates itself");
  assert.equal(withUpdate("agy", "agy --effort high", "cmd"), "agy --effort high", "Antigravity updates itself");
  assert.equal(withUpdate("agent", "cursor-agent", "posix"), "{ cursor-agent update; cursor-agent; }", "Cursor updates by its own program, not Grok's agent");

  // Run for real, with a shell function standing in for the CLI so nothing
  // is actually updated: a failing updater still starts the agent, and a
  // failed cd still starts nothing.
  const run = (cwd: string) => execFileSync("sh", ["-c",
    `claude() { echo "claude $*"; return 1; }; ${startupLine(cwd, withUpdate("claude", "echo started", "posix"))}; echo end`,
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  assert.equal(run("/"), "claude update\nstarted\nend\n");
  assert.equal(run("/no/such/folder"), "end\n");
});

// Claude exits with "No conversation found to continue" in a folder with
// none, which closed the session as it opened; it now starts fresh there.
// Run for real, with a shell function standing in for the CLI.
test("continuing where there is nothing to continue starts a new conversation", () => {
  const run = (cwd: string, line: string) => execFileSync("sh", ["-c",
    `claude() { case "$*" in *--continue*) echo "none to continue"; return 1;; *) echo "fresh";; esac; }; ` +
    `codex() { echo "codex $1"; }; ${startupLine(cwd, line)}; echo end`,
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const claude = resumeLine(agents.claude, (command) => command, "posix");
  assert.equal(run("/", claude), "none to continue\nfresh\nend\n");
  assert.equal(run("/no/such/folder", claude), "end\n", "a failed cd still starts nothing");
  assert.equal(run("/", resumeLine(agents.codex, (command) => command, "posix")), "codex fork\nend\n", "Codex starts fresh on its own");

  const prefixed = resumeLine(agents.codex, (command) => `T=1 ${command}`, "posix");
  assert.equal(prefixed, `T=1 ${agents.codex.resumeCommand}`);
  assert.equal(
    resumeLine(agents.claude, (command) => `T=1 ${command}`, "cmd"),
    `T=1 ${agents.claude.resumeCommand} || T=1 ${agents.claude.sessionCommand}`,
    "the prefix reaches the fallback too; cmd.exe has no braces",
  );
});

test("a resumed Antigravity is told to fork once its screen settles", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const fake = () => Object.assign(new EventEmitter(), { written: [] as string[], write(data: string) { this.written.push(data); } });
    const session = fake();
    typeWhenSettled(session as unknown as Session, "/fork");
    session.emit("data", Buffer.from("a"));
    mock.timers.tick(1000);
    session.emit("data", Buffer.from("b"));
    mock.timers.tick(1000);
    assert.deepEqual(session.written, [], "not quiet yet");
    mock.timers.tick(500);
    assert.deepEqual(session.written, ["/fork"]);
    mock.timers.tick(150);
    assert.deepEqual(session.written, ["/fork"], "not yet: Codex reads an Enter within 120 ms of the last key it took in as part of a paste");
    mock.timers.tick(850);
    assert.deepEqual(session.written, ["/fork", "\r"], "Enter goes apart");
    session.emit("data", Buffer.from("c"));
    mock.timers.tick(5000);
    assert.deepEqual(session.written, ["/fork", "\r"], "it types once");

    const s2 = fake();
    typeWhenSettled(s2 as unknown as Session, "/fork");
    s2.emit("data", Buffer.from("a"));
    s2.emit("state", { kind: "closed", reason: "node_ended" });
    mock.timers.tick(5000);
    assert.deepEqual(s2.written, [], "a closed session is not typed into");
    assert.equal(s2.listenerCount("data"), 0);
    assert.equal(s2.listenerCount("state"), 0);

    const s3 = fake();
    typeWhenSettled(s3 as unknown as Session, "hand over", 1500, startQuestion);
    s3.emit("data", Buffer.from("Do you \x1b[1mtrust\x1b[0m the files in this folder? 1. Yes"));
    mock.timers.tick(5000);
    assert.deepEqual(s3.written, [], "a question on screen is left to the operator");
    s3.emit("data", Buffer.from("> "));
    mock.timers.tick(1500);
    assert.deepEqual(s3.written, ["hand over"], "typed once what follows the answer settles");

    let up = false;
    const s4 = fake();
    typeWhenSettled(s4 as unknown as Session, "봇 머리말", 1500, startQuestion, () => up);
    s4.emit("data", Buffer.from("$ "));
    mock.timers.tick(60_000);
    assert.deepEqual(s4.written, [], "an AI not known to be up gets nothing: it may be a bare shell");
    up = true;
    mock.timers.tick(1500);
    assert.deepEqual(s4.written, ["봇 머리말"], "typed at the first quiet after it is known up, with no new output needed");
  } finally {
    mock.timers.reset();
  }
});

test("a folder-trust question's key goes to its yes; no other question gets one", () => {
  // Claude 2.1.327: unnumbered, its cursor on "No, exit" first.
  const picker = readFileSync(new URL("../phone/fixtures/claude-trust.txt", import.meta.url), "utf8");
  assert.equal(trustKey(picker), "\x1b[B");
  assert.equal(trustKey(picker.replace(" ❯ No, exit", "   No, exit").replace("   Yes, I trust this folder", " ❯ Yes, I trust this folder")), "\r");
  assert.equal(trustKey("\x1b[1mDo you trust the files in this folder?\x1b[0m\r\n\x1b[36m❯ 1. Yes, proceed\x1b[0m\r\n  2. No, exit"), "\r");
  // Codex: a folder that is no repository opens on its no.
  assert.equal(trustKey("Do you trust the contents of this directory?\r\n  1. Yes, continue\r\n› 2. No, quit\r\n Press enter to continue"), "1");
  assert.equal(trustKey("you may wish to allow Codex to work in this folder without asking for approval.\r\n› 1. Yes, allow Codex to work in this folder\r\n  2. No, ask me"), "\r");
  // Whose default is No, or that is no folder's trust: left alone.
  assert.equal(trustKey("Do you want to use this API key?\r\n  1. Yes\r\n❯ 2. No (recommended)"), undefined);
  assert.equal(trustKey("Bypass Permissions mode\r\n❯ 1. No, exit\r\n  2. Yes, I accept"), undefined);
  assert.equal(trustKey("Hooks need review\r\n› 2. Trust all and continue"), undefined);
  // A trust screen still in the tail (a title OSC in it) and an API key question drawn after it: not answered as trust.
  const stale = "Quick safety check: Is this a project you created or one you trust?\r\n\x1b]0;Claude\x07❯ No, exit\r\n   Yes, I trust this folder\r\n";
  assert.equal(trustKey(`${stale} Do you want to use this API key?\r\n  1. Yes\r\n❯ 2. No (recommended)`), undefined);
  assert.equal(trustKey(stale), "\x1b[B", "the OSC is no text");
  // Wrapped on a narrow pane; Claude's ">" cursor as menu.ts reads it.
  assert.equal(trustKey(" Quick safety check: Is this a project you created or one you\r\n trust?\r\n ❯ No, exit\r\n   Yes, I trust this folder"), "\x1b[B");
  assert.equal(trustKey("Do you trust the files in this folder?\r\n> 1. Yes, proceed\r\n  2. No, exit"), "\r");
  // A redraw of the cursor's cells alone is no question.
  assert.equal(trustKey("\x1b[14;2H \x1b[15;2H❯"), undefined);
});

test("a bot's folder-trust question is answered, then its line typed; an API key question still holds it", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const fake = () => Object.assign(new EventEmitter(), { written: [] as string[], screen: "", write(data: string) { this.written.push(data); } });
    const s = fake();
    s.on("data", (chunk: Buffer) => void (s.screen += String(chunk)));
    answerTrust(s as unknown as Session, agents.claude.readyMark);
    typeWhenSettled(s as unknown as Session, "봇 머리말", 3000, startQuestion, undefined, agents.claude.readyMark);
    const picker = readFileSync(new URL("../phone/fixtures/claude-trust.txt", import.meta.url), "utf8");
    s.emit("data", Buffer.from(picker));
    mock.timers.tick(500);
    assert.deepEqual(s.written, ["\x1b[B"], "to the yes row first");
    assert.equal(asksAtStart(s.screen, agents.claude.readyMark), true, "a scheduled run still waits");
    s.emit("data", Buffer.from(picker.replace(" ❯ No, exit", "   No, exit").replace("   Yes, I trust this folder", " ❯ Yes, I trust this folder")));
    mock.timers.tick(500);
    assert.deepEqual(s.written, ["\x1b[B", "\r"], "Enter once the cursor is seen on it");
    s.emit("data", Buffer.from("\x1b[2J❯ \r\n  ? for shortcuts"));
    assert.equal(asksAtStart(s.screen, agents.claude.readyMark), false, "and a scheduled run goes on");
    mock.timers.tick(400);
    mock.timers.tick(1000);
    assert.deepEqual(s.written, ["\x1b[B", "\r", "봇 머리말", "\r"]);
    s.emit("data", Buffer.from(picker));
    mock.timers.tick(60_000);
    assert.equal(s.written.length, 4, "answered once");

    // A terminal that redraws only the cells that changed: the cursor's, after the arrow.
    const cells = fake();
    answerTrust(cells as unknown as Session, agents.claude.readyMark);
    cells.emit("data", Buffer.from(`\x1b]0;Claude\x07${picker}`));
    mock.timers.tick(500);
    assert.deepEqual(cells.written, ["\x1b[B"]);
    cells.emit("data", Buffer.from("\x1b[14;2H \x1b[15;2H\x1b[36m❯\x1b[0m"));
    mock.timers.tick(500);
    assert.deepEqual(cells.written, ["\x1b[B", "\r"]);
    assert.equal(cells.listenerCount("data"), 0, "done at its Enter");

    // A digit that only moved the cursor: Enter once the question shows it on the yes; one that answered: nothing more.
    const codex = "Do you trust the contents of this directory?\r\n  1. Yes, continue\r\n› 2. No, quit\r\n Press enter to continue";
    const moved = fake();
    answerTrust(moved as unknown as Session, agents.codex.readyMark);
    moved.emit("data", Buffer.from(codex));
    mock.timers.tick(500);
    assert.deepEqual(moved.written, ["1"]);
    moved.emit("data", Buffer.from(codex.replace("  1. Yes", "› 1. Yes").replace("› 2. No", "  2. No")));
    mock.timers.tick(500);
    assert.deepEqual(moved.written, ["1", "\r"]);
    const answered = fake();
    answerTrust(answered as unknown as Session, agents.codex.readyMark);
    answered.emit("data", Buffer.from(codex));
    mock.timers.tick(500);
    answered.emit("data", Buffer.from("› Ask Codex to do anything"));
    mock.timers.tick(500);
    assert.deepEqual(answered.written, ["1"], "an arrow's cell rule is not a digit's");
    assert.equal(answered.listenerCount("data"), 1, "still listening until the prompt's mark");
    answered.emit("data", Buffer.from("\x1b]7501;state=idle:app=codex\x1b\\"));
    mock.timers.tick(500);
    assert.equal(answered.listenerCount("data"), 0);

    const key = fake();
    answerTrust(key as unknown as Session, agents.claude.readyMark);
    typeWhenSettled(key as unknown as Session, "봇 머리말", 3000, startQuestion, undefined, agents.claude.readyMark);
    key.emit("data", Buffer.from("Do you want to use this API key?\r\n  1. Yes\r\n❯ 2. No (recommended)"));
    mock.timers.tick(60_000);
    assert.deepEqual(key.written, [], "held for the person");
    mock.timers.tick(120_000);
    assert.equal(key.listenerCount("state"), 1, "the answerer gone after its while; the line still waits");
  } finally {
    mock.timers.reset();
  }
});

test("Claude 2.1.348's trust screen as Windows' ConPTY draws it: answered, and no line typed into it meanwhile", () => {
  // Its words apart by ESC[1C, its rows by ESC[r;cH; after Down only the two rows' changed cells come again.
  const captured = JSON.parse(readFileSync(new URL("./claude-trust-conpty.json", import.meta.url), "utf8")) as Record<string, { start: string[]; afterDown: string[] }>;
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const fake = () => Object.assign(new EventEmitter(), { written: [] as string[], write(data: string) { this.written.push(data); } });
    for (const [cols, { start, afterDown }] of Object.entries(captured)) {
      assert.equal(trustKey(start.join("")), "\x1b[B", `${cols} columns`);
      assert.equal(asksAtStart(start.join(""), agents.claude.readyMark), true, `${cols} columns`);
      const s = fake();
      answerTrust(s as unknown as Session, agents.claude.readyMark);
      typeWhenSettled(s as unknown as Session, "봇 머리말", 3000, startQuestion, () => true, agents.claude.readyMark);
      for (const chunk of start) s.emit("data", Buffer.from(chunk));
      mock.timers.tick(5000);
      assert.deepEqual(s.written, ["\x1b[B"], `${cols} columns: Down, nothing typed`);
      for (const chunk of afterDown) s.emit("data", Buffer.from(chunk));
      mock.timers.tick(5000);
      assert.deepEqual(s.written, ["\x1b[B", "\r"], `${cols} columns: Enter once the cursor is drawn on the yes`);
      s.emit("data", Buffer.from("\x1b[2J❯ \r\n  ? for shortcuts"));
      mock.timers.tick(400);
      mock.timers.tick(1000);
      assert.deepEqual(s.written, ["\x1b[B", "\r", "봇 머리말", "\r"], `${cols} columns: then the line`);

      // Nobody answering: the line never goes in, nor its Enter, while the cursor is on "No, exit".
      const alone = fake();
      typeWhenSettled(alone as unknown as Session, "봇 머리말", 3000, startQuestion, () => true, agents.claude.readyMark);
      for (const chunk of start) alone.emit("data", Buffer.from(chunk));
      mock.timers.tick(60_000);
      assert.deepEqual(alone.written, [], `${cols} columns`);
    }
  } finally {
    mock.timers.reset();
  }
});

test("a handoff is typed soon after the AI's own prompt is up, not after seconds of quiet", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const fake = () => Object.assign(new EventEmitter(), { written: [] as string[], write(data: string) { this.written.push(data); } });
    // Codex 0.172 measured here: its prompt is drawn while it loads, its "idle" comes once it takes input, and then it
    // goes on drawing (MCP servers starting) for seconds, which a long quiet would wait out.
    const codex = fake();
    typeWhenSettled(codex as unknown as Session, "hand over", 3000, startQuestion, undefined, agents.codex.readyMark);
    codex.emit("data", Buffer.from("C:\\work> codex\r\n> Ask Codex to do anything  ? for shortcuts"));
    mock.timers.tick(1000);
    assert.deepEqual(codex.written, [], "no sign of the AI yet: the long quiet still holds");
    // In the middle of a long chunk, as its first full draw comes.
    codex.emit("data", Buffer.from(`${"x".repeat(300)}\x1b]7501;state=idle:app=codex\x1b\\${"y".repeat(300)}`));
    mock.timers.tick(500);
    assert.deepEqual(codex.written, ["hand over"]);

    const asking = fake();
    typeWhenSettled(asking as unknown as Session, "hand over", 3000, startQuestion, undefined, agents.claude.readyMark);
    asking.emit("data", Buffer.from("(shift+tab to cycle)"));
    asking.emit("data", Buffer.from("Do you trust the files in this folder?"));
    mock.timers.tick(5000);
    assert.deepEqual(asking.written, [], "a question after the prompt is still left to the operator");
    asking.emit("data", Buffer.from("❯ "));
    mock.timers.tick(500);
    assert.deepEqual(asking.written, ["hand over"], "and the answer's quiet is the short one");

    // Going back to an AI's own conversation: it redraws the old talk, questions in it and all, above its prompt.
    const resumed = fake();
    typeWhenSettled(resumed as unknown as Session, "hand over", 3000, startQuestion, undefined, agents.claude.readyMark);
    resumed.emit("data", Buffer.from("● Do you want me to run the tests too?\r\n"));
    resumed.emit("data", Buffer.from("❯ \r\n  ? for shortcuts"));
    mock.timers.tick(500);
    assert.deepEqual(resumed.written, ["hand over"], "a question above the AI's prompt is the old talk's, not one asked now");
    const forked = fake();
    typeWhenSettled(forked as unknown as Session, "hand over", 3000, startQuestion, undefined, agents.codex.readyMark);
    forked.emit("data", Buffer.from("Do you trust this folder? was answered long ago\r\n\x1b]7501;state=idle:app=codex\x1b\\"));
    mock.timers.tick(500);
    assert.deepEqual(forked.written, ["hand over"]);

    const plain = fake();
    typeWhenSettled(plain as unknown as Session, "hand over", 3000, startQuestion);
    plain.emit("data", Buffer.from("\x1b]7501;state=idle:app=codex\x1b\\"));
    mock.timers.tick(2900);
    assert.deepEqual(plain.written, [], "no mark asked for: the quiet given");
    mock.timers.tick(100);
    assert.deepEqual(plain.written, ["hand over"]);
  } finally {
    mock.timers.reset();
  }
});

test("a handoff held by a question with no prompt mark after it is handed back after a while, never typed blind", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const fake = () => Object.assign(new EventEmitter(), { written: [] as string[], write(data: string) { this.written.push(data); } });
    // The question and the answer's redraw in one quiet, then nothing more: no "idle" mark ever comes (OSC 7501 off).
    const quiet = fake();
    let handed = 0;
    typeWhenSettled(quiet as unknown as Session, "hand over", 3000, startQuestion, undefined, agents.codex.readyMark, { ms: 20_000, gaveUp: () => void handed++ });
    quiet.emit("data", Buffer.from("Hooks need review\r\n› 2. Trust all and continue"));
    mock.timers.tick(1000);
    quiet.emit("data", Buffer.from("› Ask Codex to do anything"));
    mock.timers.tick(3000);
    assert.deepEqual(quiet.written, []);
    mock.timers.tick(19_999);
    assert.equal(handed, 0, "20 s after the question was last seen, not before");
    mock.timers.tick(1);
    assert.equal(handed, 1);
    assert.deepEqual(quiet.written, [], "handed back (main.ts types it where the screen shows a prompt), not typed here");
    assert.equal(quiet.listenerCount("data"), 0);

    // The mark after all, before the while is up: typed as before, nothing handed back.
    const marked = fake();
    let back = 0;
    typeWhenSettled(marked as unknown as Session, "hand over", 3000, startQuestion, undefined, agents.codex.readyMark, { ms: 20_000, gaveUp: () => void back++ });
    marked.emit("data", Buffer.from("Hooks need review"));
    mock.timers.tick(5000);
    marked.emit("data", Buffer.from("\x1b]7501;state=idle:app=codex\x1b\\"));
    mock.timers.tick(30_000);
    assert.deepEqual(marked.written, ["hand over", "\r"]);
    assert.equal(back, 0);

    // Someone typed into the new session before its quiet: handed back at that quiet, never typed over their words.
    const typedIn = fake();
    let given = 0;
    typeWhenSettled(typedIn as unknown as Session, "hand over", 3000, startQuestion, () => false, agents.claude.readyMark, { ms: 20_000, gaveUp: () => void given++ });
    typedIn.emit("data", Buffer.from("❯ \r\n  ? for shortcuts"));
    mock.timers.tick(400);
    assert.deepEqual(typedIn.written, []);
    assert.equal(given, 1, "at once, not after a 20 s wait");
    assert.equal(typedIn.listenerCount("data"), 0);

    // Someone typed there between the text and its Enter: their words are not sent with it.
    const between = fake();
    let typed = false;
    typeWhenSettled(between as unknown as Session, "hand over", 3000, startQuestion, () => true, agents.claude.readyMark, { ms: 20_000, gaveUp: () => {}, typedSince: () => typed });
    between.emit("data", Buffer.from("❯ \r\n  ? for shortcuts"));
    mock.timers.tick(400);
    assert.deepEqual(between.written, ["hand over"]);
    typed = true;
    mock.timers.tick(1000);
    assert.deepEqual(between.written, ["hand over"], "Enter left to them");

    // Antigravity's /fork into a person's session (index.ts typeFork): no question to hold for, the same hand-back.
    const forkedIn = fake();
    let forks = 0;
    typeWhenSettled(forkedIn as unknown as Session, "/fork", 1500, undefined, () => false, undefined, { ms: 20_000, gaveUp: () => void forks++ });
    forkedIn.emit("data", Buffer.from("> "));
    mock.timers.tick(1500);
    assert.deepEqual(forkedIn.written, []);
    assert.equal(forks, 1);
  } finally {
    mock.timers.reset();
  }
});

test("a picked conversation continues as a new one, with the last one's fallback", () => {
  const id = "95c7d9d4-d741-4643-9f06-2e0f431f1a40";
  const same = (command: string) => command;
  assert.equal(
    resumeLine(agents.claude, same, "posix", " --x", id),
    `{ claude --effort high --resume ${id} --fork-session --x || claude --effort high --x; }`,
  );
  assert.equal(resumeLine(agents.codex, same, "posix", "", id), `codex fork ${id} -c model_reasoning_effort="high" --dangerously-bypass-hook-trust`);
  assert.equal(resumeLine(agents.codex, same, "posix"), agents.codex.resumeCommand, "no id: the last one, as before");
  // A model pick in the chat: the folder's own conversation by its id (main's conversationOf), on the model picked.
  assert.equal(resumeLine(agents.codex, same, "cmd", " -m gpt-5.5", id), `codex fork ${id} -c model_reasoning_effort="high" --dangerously-bypass-hook-trust -m gpt-5.5`);
  for (const kind of ["grok", "agy", "agent"] as const) assert.equal(agents[kind].resumeIdCommand, undefined, kind);
});

test("a person's own conversation by id continues in place for Claude (no copy per open), and as fork --last does for Codex", () => {
  const id = "95c7d9d4-d741-4643-9f06-2e0f431f1a40";
  const same = (command: string) => command;
  assert.equal(resumeLine(agents.claude, same, "posix", " --x", id, true), `{ claude --effort high --resume ${id} --x || claude --effort high --x; }`);
  assert.equal(resumeLine(agents.codex, same, "posix", "", id, true), `codex fork ${id} -c model_reasoning_effort="high" --dangerously-bypass-hook-trust`);
});

test("with a bot in the folder a person's session takes their own conversation, or a new one; a reattach never replaces tmux's", async () => {
  const human = "95c7d9d4-d741-4643-9f06-2e0f431f1a40";
  const ask = { fresh: false, resume: true, person: true, botHere: true };
  for (const agent of ["claude", "codex"] as const) {
    // A reattach, a reconnect, the app's restore: an open, so tmux keeps the AI running.
    assert.deepEqual(await launchResume(agent, ask, async () => human), { launch: { own: human }, replace: false }, agent);
    assert.deepEqual(await launchResume(agent, ask, async () => undefined), { launch: false, replace: false }, `${agent}: no person's talk yet`);
    assert.deepEqual(await launchResume(agent, ask, async () => { throw new Error("unreadable"); }), { launch: false, replace: false }, `${agent}: undecided`);
    assert.deepEqual(await launchResume(agent, ask, async () => "not-an-id"), { launch: false, replace: false }, agent);
    // A restart starts the AI again: replaced, still on the person's own.
    assert.deepEqual(await launchResume(agent, { ...ask, fresh: true }, async () => human), { launch: { own: human }, replace: true }, agent);
  }
  let read = 0;
  const reader = async (): Promise<string | undefined> => {
    read++;
    return human;
  };
  assert.deepEqual(await launchResume("claude", { ...ask, botHere: false }, reader), { launch: true, replace: false }, "no bot: --continue as before");
  assert.deepEqual(await launchResume("claude", { ...ask, person: false, resume: false }, reader), { launch: false, replace: false }, "a bot's own pane");
  assert.deepEqual(await launchResume("claude", { ...ask, resume: human }, reader), { launch: human, replace: true }, "a pick stays a pick");
  assert.deepEqual(await launchResume("claude", { ...ask, resume: { own: human } }, reader), { launch: { own: human }, replace: true }, "a copy made to go on with (/rewind): in place, not forked");
  assert.deepEqual(await launchResume("grok", ask, reader), { launch: true, replace: false }, "no id resume: as before");
  assert.equal(read, 0, "nothing read where nothing changes");
});

test("a person's Claude whose own record is known continues that conversation by id, never the folder's newest", async () => {
  const mine = "95c7d9d4-d741-4643-9f06-2e0f431f1a40";
  const ask = { fresh: true, resume: true, person: true, botHere: false, recorded: mine };
  const none = async () => undefined;
  assert.deepEqual(await launchResume("claude", ask, none), { launch: { own: mine }, replace: true });
  assert.deepEqual(await launchResume("claude", { ...ask, recorded: undefined }, none), { launch: true, replace: true }, "no record: --continue");
  assert.deepEqual(await launchResume("claude", { ...ask, person: false, resume: false }, none), { launch: false, replace: true }, "a bot's pane");
  assert.deepEqual(await launchResume("codex", ask, none), { launch: true, replace: true }, "no in-place resume by id: as before");
});

test("only a UUID is taken as a conversation id", () => {
  assert.equal(isConversationId("01a18035-32ea-7882-aea8-6af87bac56f9"), true);
  assert.equal(isConversationId("01A18035-32EA-7882-AEA8-6AF87BAC56F9"), true);
  for (const bad of ["", "x; rm -rf ~", "01a18035-32ea-7882-aea8-6af87bac56f9 && x", "../01a18035", 42]) {
    assert.equal(isConversationId(bad), false, String(bad));
  }
});

// A bot runs with the checks skipped, so its Claude is told what it may never run; nobody else is.
test("a Claude bot's launch denies the hard-to-undo commands, quoted for each shell", () => {
  const posix = botDenyFlag(agents.claude, "posix", true);
  assert.match(posix, /^--disallowedTools 'Bash\(rm \*\)' /);
  assert.ok(posix.includes("'PowerShell(Remove-Item *)'") && posix.includes("'Bash(git push *--force*)'") && posix.includes("'Bash(git reset --hard*)'"));
  const cmd = botDenyFlag(agents.claude, "cmd", true);
  assert.ok(cmd.includes('"Bash(rm *)"') && cmd.includes('"PowerShell(git clean*)"') && !cmd.includes("'"));
  assert.equal(botDenyFlag(agents.codex, "posix", true), "", "Codex has no such flag");
  assert.equal(botDenyFlag(agents.claude, "posix", false), "", "a person's Claude session is unchanged");
});

// --disallowedTools takes every word after it: on the composed line (launchFlags + extra, then resume) nothing may follow it.
test("the deny flag stays last on a bot's launch line, new or resumed", () => {
  for (const shell of ["posix", "cmd"] as const) {
    const deny = botDenyFlag(agents.claude, shell, true);
    const flags = launchFlags(agents.claude, shell, true, "정리 봇", `--settings x ${deny}`);
    assert.ok(flags.endsWith(` ${deny}`), shell);
    const line = resumeLine(agents.claude, (command) => command, shell, flags, "01a18035-32ea-7882-aea8-6af87bac56f9");
    for (const launch of line.replace(/^\{ |; \}$/g, "").split(" || ")) assert.ok(launch.endsWith(deny), `${shell}: ${launch.slice(0, 60)}`);
  }
});

import { parseMcpList } from "./agents.ts";
test("claude mcp list is read as each server and how it is", () => {
  // Claude 2.1.x on Windows, 12/14; a failed line as it prints one.
  const output = [
    "Checking MCP server health…",
    "",
    "claude.ai Notion: https://mcp.notion.com/mcp - ✔ Connected",
    "plugin:context7:context7: https://mcp.context7.com/mcp?client=claude-code-plugin (HTTP) - ! Needs authentication",
    "aside: C:\\Users\\admin\\AppData\\Local\\Aside\\CLI\\current\\aside.exe mcp - ✔ Connected",
    "lepons: http://127.0.0.1:49663/ (HTTP) - ✗ Failed to connect",
    "tools: npx -y some - thing - ⏸ Pending approval",
  ].join("\r\n");
  assert.deepEqual(parseMcpList(output), [
    { name: "claude.ai Notion", status: "connected", detail: "https://mcp.notion.com/mcp" },
    { name: "plugin:context7:context7", status: "needs-auth", detail: "https://mcp.context7.com/mcp?client=claude-code-plugin (HTTP)" },
    { name: "aside", status: "connected", detail: "C:\\Users\\admin\\AppData\\Local\\Aside\\CLI\\current\\aside.exe mcp" },
    { name: "lepons", status: "failed", detail: "http://127.0.0.1:49663/ (HTTP)" },
    { name: "tools", status: "Pending approval", detail: "npx -y some - thing" },
  ]);
  assert.deepEqual(parseMcpList("No MCP servers configured. Use `claude mcp add` to add a server."), []);
  // Only the CLI's own words: "Not connected" is not Connected; colours taken off; a name with " - " kept whole.
  assert.deepEqual(parseMcpList("a: x - ✗ Not connected\nb: y - Disconnected\n\x1b[32mmy - tool: z - \x1b[1m✔ Connected\x1b[0m"), [
    { name: "a", status: "Not connected", detail: "x" },
    { name: "b", status: "Disconnected", detail: "y" },
    { name: "my - tool", status: "connected", detail: "z" },
  ]);
});
