import { test } from "node:test";
import assert from "node:assert/strict";
import { addRule, agentList, agentOf, backupPath, configEditable, configLine, configOf, hooksOf, hooksOff, isSettingsEdit, parseSettings, printSettings, removeRule, ruleProblem, rulesOf, setDefaultMode } from "./claude-config.ts";

test("parseSettings takes strict JSON objects only, a BOM allowed, and an absent file as empty", () => {
  assert.deepEqual(parseSettings(undefined), {});
  assert.deepEqual(parseSettings("\uFEFF{\"a\":1}"), { a: 1 });
  assert.equal(parseSettings("{ // note\n }"), undefined);
  assert.equal(parseSettings("{\"a\":1,}"), undefined);
  assert.equal(parseSettings("[1]"), undefined);
  assert.equal(parseSettings("null"), undefined);
});

test("a rule added and removed keeps every other key, env included", () => {
  const settings = parseSettings('{"env":{"API_KEY":"sk-x"},"model":"opus","permissions":{"allow":["Bash(ls)",7]}}')!;
  assert.equal(addRule(settings, "allow", "Bash(ls)"), false, "already there");
  assert.equal(addRule(settings, "deny", "Read(./.env)"), true);
  assert.deepEqual(rulesOf(settings).allow, [{ index: 0, rule: "Bash(ls)" }], "the number stays in the file, out of the view");
  removeRule(settings, "allow", 0);
  setDefaultMode(settings, "plan");
  assert.deepEqual(JSON.parse(printSettings(settings)), { env: { API_KEY: "sk-x" }, model: "opus", permissions: { allow: [7], deny: ["Read(./.env)"], defaultMode: "plan" } });
  assert.ok(printSettings(settings).endsWith("}\n"));
});

test("ruleProblem takes Tool or Tool(content) only", () => {
  for (const ok of ["Bash", "Bash(npm run test *)", "WebFetch(domain:example.com)", "mcp__github__get_me", "Read(./.env)"]) assert.equal(ruleProblem(ok), undefined, ok);
  assert.equal(ruleProblem("  "), "empty");
  for (const bad of ["Bash(ls) x", "Bash(ls", "two words"]) assert.equal(ruleProblem(bad), "shape", bad);
});

test("hooksOf skips what is not a hook", () => {
  const settings = { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "lint.sh" }, { type: "command" }] }], Stop: "nope", PostToolUse: [{ hooks: [{ type: "http", url: "https://h.example/x" }, { type: "mcp_tool", server: "s", tool: "t" }] }] } };
  assert.deepEqual(hooksOf(settings), [
    { event: "PreToolUse", matcher: "Bash", what: "lint.sh" },
    { event: "PostToolUse", what: "https://h.example/x" },
    { event: "PostToolUse", what: "s/t" },
  ]);
  assert.deepEqual(hooksOf({ hooks: 3 }), []);
});

test("configOf takes each key from the highest file that sets it, and editability follows where /config writes", () => {
  const config = configOf([
    { scope: "user", settings: { autoCompactEnabled: false, language: "Korean", permissions: { defaultMode: "acceptEdits" } } },
    { scope: "project", settings: { permissions: { defaultMode: "plan" } } },
    { scope: "local", settings: { outputStyle: "Concise" } },
  ]);
  assert.deepEqual(config, { defaultMode: { value: "plan", from: "project" }, autoCompact: { value: "false", from: "user" }, outputStyle: { value: "Concise", from: "local" }, language: { value: "Korean", from: "user" } });
  assert.equal(configEditable("defaultMode", "project"), false, "a user write would not win");
  assert.equal(configEditable("outputStyle", "local"), true);
  assert.equal(configEditable("autoCompact", undefined), true);
  assert.equal(hooksOff([{ scope: "user", settings: { disableAllHooks: true } }, { scope: "project", settings: { disableAllHooks: false } }]), false);
});

test("configLine types only what /config takes", () => {
  assert.equal(configLine("autoCompact", "false"), "/config autoCompact=false");
  assert.equal(configLine("outputStyle", "Explanatory"), "/config outputStyle=Explanatory");
  assert.equal(configLine("outputStyle", "My Style"), undefined);
  assert.equal(configLine("language", "korean"), "/config language=korean");
  for (const bad of ["", "two words", "a=b", "x".repeat(41)]) assert.equal(configLine("language", bad), undefined, bad);
});

test("agentOf needs a name; agentList puts the project's first and lets it hide a user one of the same name", () => {
  const file = (name: string, extra = "") => `---\nname: ${name}\ndescription: Reviews ${name}\n${extra}---\nbody`;
  assert.deepEqual(agentOf(file("rev", "model: sonnet\n")), { name: "rev", description: "Reviews rev", model: "sonnet" });
  assert.equal(agentOf("---\ndescription: x\n---\n"), undefined);
  const list = agentList([{ scope: "user", text: file("b") }, { scope: "user", text: file("rev") }, { scope: "project", text: file("rev") }, { scope: "user", text: "no frontmatter" }]);
  assert.deepEqual(list.map((a) => `${a.scope}:${a.name}`), ["project:rev", "user:b"]);
});

test("backupPath is one file per settings file per day, under ~/.lepons", () => {
  assert.equal(backupPath("/home/u", "/home/u/work/app/.claude/settings.local.json", new Date(2026, 11, 15, 23, 59)), "/home/u/.lepons/backups/claude-settings/_home_u_work_app_.claude_settings.local.json.2026-12-15.json");
});

test("isSettingsEdit refuses anything main should not act on", () => {
  assert.equal(isSettingsEdit({ scope: "local", list: "allow", add: "Bash(ls)" }), true);
  assert.equal(isSettingsEdit({ scope: "user", list: "deny", remove: { index: 2, shown: "Read" } }), true);
  assert.equal(isSettingsEdit({ scope: "user", defaultMode: "plan" }), true);
  for (const bad of [{ scope: "user", defaultMode: "plan", list: "allow", add: "Bash(ls)" }, { scope: "user", defaultMode: "plan", list: "allow", remove: { index: 0, shown: "A" } }, { scope: "user", list: "allow", add: "Bash(ls)", remove: { index: 0, shown: "A" } }, { scope: "user", defaultMode: "plan", list: "allow", add: "Bash(ls)", remove: { index: 0, shown: "A" } }, { scope: "project", defaultMode: "plan" }, { scope: "user", defaultMode: "bypassPermissions" }, { scope: "managed", list: "allow", add: "x" }, { scope: "user", list: "allow", add: "x".repeat(1001) }, { scope: "user", list: "allow", remove: { index: -1, shown: "" } }, null]) assert.equal(isSettingsEdit(bad), false, JSON.stringify(bad));
});
