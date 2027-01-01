import { test } from "node:test";
import assert from "node:assert/strict";
import { RELEASE, hookCardOf, hookReply } from "./claude-hooks.ts";

const dirs = { type: "addDirectories", directories: ["C:\\proj"], destination: "session" };
const mode = { type: "setMode", mode: "acceptEdits", destination: "session" };
const rule = { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "touch:*" }], behavior: "allow", destination: "session" };
const sugg = [dirs, rule, mode];
const perm = (tool_name: string, tool_input: unknown, permission_suggestions?: unknown) =>
  ({ hook_event_name: "PermissionRequest", tool_name, tool_input, permission_suggestions });
const Q2 = '색은 "어느" 쪽?\n둘째 줄';
const askInput = () => ({
  hook_event_name: "PreToolUse",
  tool_name: "AskUserQuestion",
  tool_use_id: "t1",
  tool_input: {
    questions: [
      { question: "Which colors?", header: "Colors", multiSelect: true, options: [{ label: "Red", description: "Red" }, { label: "L".repeat(300), description: "x" }] },
      { question: Q2, header: "색", multiSelect: false, options: [{ label: "Purple", description: "p" }] },
    ],
  },
});

test("permission card for Bash shows the whole command", () => {
  const card = hookCardOf(perm("Bash", { command: "touch a.txt && rm -rf b", description: "x" }, sugg));
  assert.ok(card && card.kind === "permission");
  assert.equal(card.tool, "Bash");
  assert.equal(card.target, "touch a.txt && rm -rf b");
  assert.equal(card.always, "Bash(touch:*)");
});

test("file tools show the path", () => {
  for (const t of ["Edit", "Write", "Read"]) {
    const c = hookCardOf(perm(t, { file_path: "C:\\x\\a.ts" }));
    assert.ok(c && c.kind === "permission" && c.target === "C:\\x\\a.ts");
  }
  assert.equal((hookCardOf(perm("NotebookEdit", { notebook_path: "n.ipynb" })) as { target: string }).target, "n.ipynb");
  assert.equal((hookCardOf(perm("WebFetch", { url: "http://a" })) as { target: string }).target, "http://a");
  const o = hookCardOf(perm("Other", { a: "z".repeat(3000) })) as { target: string };
  assert.equal(o.target.length, 2000);
  assert.ok(o.target.startsWith('{"a":"zz'));
});

test("no suggestions, no always", () => {
  for (const s of [undefined, []]) {
    const c = hookCardOf(perm("Bash", { command: "ls" }, s)) as object;
    assert.ok(c && !("always" in c));
  }
});

test("always text lists rules only", () => {
  const c = hookCardOf(perm("Bash", { command: "ls" }, [
    { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "ls:*" }, { toolName: "Read" }] },
    { type: "addDirectories", directories: ["C:\\p"] },
  ])) as { always: string };
  assert.equal(c.always, "Bash(ls:*) · Read");
});

test("AskUserQuestion and ExitPlanMode never get a permission card", () => {
  assert.equal(hookCardOf(perm("AskUserQuestion", {})), undefined);
  assert.equal(hookCardOf(perm("ExitPlanMode", {})), undefined);
});

test("question card keeps exact strings", () => {
  const input = askInput();
  assert.deepEqual(hookCardOf(input), { kind: "ask", questions: input.tool_input.questions });
});

test("bad shapes release", () => {
  const q = (n: number) => Array.from({ length: n }, (_, i) => ({ question: `q${i}`, header: "h", multiSelect: false, options: [{ label: "a" }] }));
  const ask = (questions: unknown) => ({ hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions } });
  assert.equal(hookCardOf("x"), undefined);
  assert.equal(hookCardOf(null), undefined);
  assert.equal(hookCardOf({ hook_event_name: "Stop" }), undefined);
  assert.equal(hookCardOf(ask(q(0))), undefined);
  assert.equal(hookCardOf(ask(q(5))), undefined);
  assert.ok(hookCardOf(ask(q(4))));
  assert.equal(hookCardOf(ask([{ question: "q", header: "h", options: [] }])), undefined);
  assert.equal(hookCardOf(ask([{ question: "q", header: "h", options: [{ description: "d" }] }])), undefined);
});

test("replies", () => {
  const p = perm("Bash", { command: "ls" }, sugg);
  assert.deepEqual(JSON.parse(hookReply(p, { do: "allow" })), { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
  assert.deepEqual(JSON.parse(hookReply(p, { do: "deny" })), {
    hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "The user denied this in Lepons." } },
  });
  assert.deepEqual(JSON.parse(hookReply(p, { do: "always" })), {
    hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", updatedPermissions: [rule] } },
  });
});

test("question replies", () => {
  const input = askInput();
  const answers = { "Which colors?": "Red, Blue", [Q2]: "Purple, but darker" };
  assert.deepEqual(JSON.parse(hookReply(input, { do: "answers", answers })), {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: { questions: input.tool_input.questions, answers } },
  });
});

test("mismatched replies release", () => {
  const input = askInput();
  assert.equal(hookReply(input, { do: "allow" }), RELEASE);
  assert.equal(hookReply(perm("Bash", { command: "ls" }), { do: "answers", answers: {} }), RELEASE);
  assert.equal(hookReply(input, { do: "answers", answers: { nope: "x" } }), RELEASE);
  assert.equal(hookReply(input, { do: "answers", answers: { "Which colors?": 1 as unknown as string } }), RELEASE);
  assert.equal(hookReply(perm("Bash", { command: "ls" }), { do: "always" }), RELEASE);
  assert.equal(hookReply("x", { do: "allow" }), RELEASE);
});

test("measured [addDirectories, setMode]: no always, always reply releases", () => {
  const p = perm("Bash", { command: "ls" }, [dirs, mode]);
  assert.ok(!("always" in (hookCardOf(p) as object)));
  assert.equal(hookReply(p, { do: "always" }), RELEASE);
});

test("PermissionRequest with a description: card carries it as why; no suggestions, no always", () => {
  const input = { session_id: "s", turn_id: "t", cwd: "C:\\p", hook_event_name: "PermissionRequest", model: "gpt-6-luna", permission_mode: "default", tool_name: "Bash", tool_input: { command: 'node -e "1"', description: "May I run node?" } };
  assert.deepEqual(hookCardOf(input), { kind: "permission", tool: "Bash", target: 'node -e "1"', why: "May I run node?" });
  assert.equal(hookReply(input, { do: "always" }), RELEASE);
  assert.equal(hookReply(input, { do: "allow" }), JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } }));
  assert.equal(hookReply(input, { do: "deny" }), JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "The user denied this in Lepons." } } }));
});

test("a workflow's card names it as Claude's dialog does, never its script", () => {
  const card = (tool_input: object) => (hookCardOf({ hook_event_name: "PermissionRequest", tool_name: "Workflow", tool_input }) as { target: string }).target;
  assert.equal(card({ script: "export const meta = {\n  name: 'second-review',\n  description: 'It\\'s a fresh review',\n  phases: [{ title: 'Review' }] }\nphase('Review')" }), "second-review — It's a fresh review");
  assert.equal(card({ scriptPath: "/tmp/x/build-wave.js", args: { a: 1 } }), "build-wave.js");
  const from = Date.now();
  card({ script: `export const meta = { description: \`${"\\n".repeat(200)}\nmore` });
  assert.ok(Date.now() - from < 500, "an unclosed quote full of escapes is read at once");
  assert.equal(card({ args: 1 }), '{"args":1}');
});
