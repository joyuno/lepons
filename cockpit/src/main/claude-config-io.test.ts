import { test } from "node:test";
import assert from "node:assert/strict";
import { editClaudeSettings, placeFor, readClaudeAgents, readClaudeSettings, registerClaudeConfig } from "./claude-config-io.ts";
import { channels } from "../shared/ipc.ts";
import type { SettingsEdit } from "../agent/claude-config.ts";

const fake = (files: Record<string, string>, reachable = true) => {
  const disk = new Map(Object.entries(files));
  const protects: string[] = [];
  const machine = {
    readText: async (p: string) => (reachable ? { ok: true as const, contents: disk.get(p) } : { ok: false as const, reason: "unreachable" as const }),
    overwrite: async (p: string, c: string) => (disk.set(p, c), { ok: true as const }),
    create: async (p: string, c: string | Buffer) => (disk.has(p) ? { ok: false as const, reason: "exists" as const } : (disk.set(p, String(c)), { ok: true as const })),
    makeDirs: async (): Promise<void> => undefined,
    allFiles: async (root: string) => [...disk.keys()].filter((k) => k.startsWith(`${root}/`)).map((k) => k.slice(root.length + 1)),
    read: async (p: string) => (disk.has(p) ? Buffer.from(disk.get(p)!) : undefined),
    protect: async (root: string, rel: string) => (protects.push(`${root}|${rel}`), { gitRepo: true, ignored: true, tracked: false }),
  };
  return { machine, disk, protects };
};
const place = { home: "/h", repo: "/h/app" };
const USER = "/h/.claude/settings.json", LOCAL = "/h/app/.claude/settings.local.json";
const BACKUP = "/h/.lepons/backups/claude-settings/_h_.claude_settings.json.2026-12-15.json";
const day = new Date(2026, 11, 15, 10);
const TOKENED = '{"permissions":{"allow":["Bash(curl -H \\"x-api-key: sk-abcdefghijklmnopqrstu\\")"]},"env":{"TOKEN":"secret-value-123"}}';

test("reads the three files and masks a token", async () => {
  const { machine } = fake({ [USER]: TOKENED, [LOCAL]: "{ bad" });
  const view = await readClaudeSettings(machine, place);
  assert.deepEqual(view.files.map((f) => f.state), ["ok", "absent", "unparsable"]);
  assert.ok(!view.files[0]!.rules.allow[0]!.shown.includes("sk-abcdefghijklmnopqrstu"));
  const text = JSON.stringify(view);
  assert.ok(!text.includes("secret-value-123"));
  assert.ok(!text.includes("TOKEN"));
});

test("adds to an absent local file, protects it, and backs nothing up", async () => {
  const { machine, disk, protects } = fake({});
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "local", list: "allow", add: "Bash(ls)" }, day), { ok: true });
  assert.equal(disk.get(LOCAL), '{\n  "permissions": {\n    "allow": [\n      "Bash(ls)"\n    ]\n  }\n}\n');
  assert.deepEqual(protects, ["/h/app|.claude/settings.local.json"]);
  assert.ok(![...disk.keys()].some((k) => k.startsWith("/h/.lepons")));
});

test("backs a file up once a day and keeps its other keys", async () => {
  const original = '{"env":{"A":"1"},"theme":"dark"}';
  const { machine, disk } = fake({ [USER]: original });
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", list: "allow", add: "Bash(ls)" }, day), { ok: true });
  assert.equal(disk.get(BACKUP), original);
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", list: "allow", add: "Bash(pwd)" }, day), { ok: true });
  assert.equal(disk.get(BACKUP), original);
  assert.deepEqual(JSON.parse(disk.get(USER)!), { env: { A: "1" }, theme: "dark", permissions: { allow: ["Bash(ls)", "Bash(pwd)"] } });
});

test("refuses to rewrite a file that does not parse", async () => {
  const original = '{ // mine\n "theme": "dark" }';
  const { machine, disk } = fake({ [USER]: original });
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", list: "allow", add: "Bash(ls)" }, day), { ok: false, error: "unparsable" });
  assert.equal(disk.get(USER), original);
  assert.equal(disk.has(BACKUP), false);
});

test("an unreadable file is never written", async () => {
  const { machine, disk } = fake({}, false);
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "local", list: "allow", add: "Bash(ls)" }, day), { ok: false, error: "unreadable" });
  assert.equal(disk.size, 0);
});

test("masks a token in a rule and still removes it by its shown text", async () => {
  const { machine, disk } = fake({ [USER]: TOKENED });
  const view = await readClaudeSettings(machine, place);
  const result = await editClaudeSettings(machine, place, { scope: "user", list: "allow", remove: { index: 0, shown: view.files[0]!.rules.allow[0]!.shown } }, day);
  assert.deepEqual(result, { ok: true });
  const after = JSON.parse(disk.get(USER)!);
  assert.deepEqual(after.permissions.allow, []);
  assert.deepEqual(after.env, { TOKEN: "secret-value-123" });
});

test("a remove whose rule moved is refused as changed", async () => {
  const { machine, disk } = fake({ [USER]: '{"permissions":{"allow":["A","B"]}}' });
  await readClaudeSettings(machine, place);
  disk.set(USER, '{"permissions":{"allow":["Z","A","B"]}}');
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", list: "allow", remove: { index: 0, shown: "A" } }, day), { ok: false, error: "changed" });
  assert.deepEqual(JSON.parse(disk.get(USER)!).permissions.allow, ["Z", "A", "B"]);
});

test("a remove at an index that holds no string rule is refused as changed", async () => {
  const original = '{"permissions":{"allow":[5,"A"]}}';
  const { machine, disk } = fake({ [USER]: original });
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", list: "allow", remove: { index: 0, shown: "5" } }, day), { ok: false, error: "changed" });
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", list: "allow", remove: { index: 7, shown: "A" } }, day), { ok: false, error: "changed" });
  assert.equal(disk.get(USER), original);
});

test("a bad rule is refused before anything is read into a write", async () => {
  const original = '{"theme":"dark"}';
  const { machine, disk } = fake({ [USER]: original });
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", list: "allow", add: "Bash(ls) x" }, day), { ok: false, error: "bad_rule" });
  assert.deepEqual([...disk], [[USER, original]]);
});

test("an edit that is not a settings edit is refused before the file is read", async () => {
  const { machine, disk } = fake({}, false);
  const odd = { scope: "user", list: "allow", add: 5 } as unknown as SettingsEdit;
  assert.deepEqual(await editClaudeSettings(machine, place, odd, day), { ok: false, error: "bad_rule" });
  assert.equal(disk.size, 0);
});

test("a file whose permissions or rule list has the wrong type is never replaced", async () => {
  for (const original of ['{"permissions":"all"}', '{"permissions":["Bash(ls)"]}', '{"permissions":{"allow":"Bash(ls)"}}']) {
    const { machine, disk } = fake({ [USER]: original });
    assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", list: "allow", add: "Bash(pwd)" }, day), { ok: false, error: "unparsable" }, original);
    assert.deepEqual([...disk], [[USER, original]], original);
  }
  const { machine, disk } = fake({ [USER]: '{"permissions":"all"}' });
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", defaultMode: "plan" }, day), { ok: false, error: "unparsable" });
  assert.equal(disk.get(USER), '{"permissions":"all"}');
});

test("a home with a trailing slash or backslashes backs up beside the plain one", async () => {
  for (const home of ["/h/", "\\h\\"]) {
    const { machine, disk } = fake({ [USER]: "{}" });
    assert.deepEqual(await editClaudeSettings(machine, { home, repo: "/h/app" }, { scope: "user", list: "allow", add: "Bash(ls)" }, day), { ok: true }, home);
    assert.deepEqual([...disk.keys()].sort(), [BACKUP, USER].sort(), home);
  }
});

test("a folder that cannot be made gives write_failed and writes nothing", async () => {
  const fails = async (): Promise<void> => { throw new Error("EACCES"); };
  const existing = fake({ [USER]: "{}" });
  existing.machine.makeDirs = fails;
  assert.deepEqual(await editClaudeSettings(existing.machine, place, { scope: "user", list: "allow", add: "Bash(ls)" }, day), { ok: false, error: "write_failed" });
  assert.deepEqual([...existing.disk], [[USER, "{}"]]);
  const absent = fake({});
  absent.machine.makeDirs = fails;
  assert.deepEqual(await editClaudeSettings(absent.machine, place, { scope: "local", list: "allow", add: "Bash(ls)" }, day), { ok: false, error: "write_failed" });
  assert.equal(absent.disk.size, 0);
  assert.deepEqual(absent.protects, []);
});

test("sets the default mode in user settings only", async () => {
  const { machine, disk } = fake({ [USER]: '{"permissions":{"allow":["Bash(ls)"]}}' });
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", defaultMode: "acceptEdits" }, day), { ok: true });
  assert.deepEqual(JSON.parse(disk.get(USER)!), { permissions: { allow: ["Bash(ls)"], defaultMode: "acceptEdits" } });
});

test("lists agents from both folders, project first", async () => {
  const agent = (name: string) => `---\nname: ${name}\ndescription: does ${name}\n---\nbody`;
  const { machine } = fake({
    "/h/.claude/agents/review/rev.md": agent("rev"),
    "/h/.claude/agents/b.md": agent("b"),
    "/h/app/.claude/agents/rev.md": agent("rev"),
    "/h/app/.claude/agents/notes.txt": agent("notes"),
  });
  const agents = await readClaudeAgents(machine, place);
  assert.equal(agents?.map((a) => `${a.scope}:${a.name}`).join(","), "project:rev,user:b");
});

test("an unreachable PC lists no agents as unchecked, not as none", async () => {
  const { machine } = fake({ "/h/.claude/agents/b.md": "---\nname: b\n---\n" }, false);
  assert.equal(await readClaudeAgents(machine, place), undefined);
});

test("a session's home is a rooted path or no place at all", () => {
  for (const home of ["", "home/me"]) assert.equal(placeFor(home, "/x/app"), undefined, home);
  assert.deepEqual(placeFor("/x", "/x/app"), { home: "/x", repo: "/x/app" });
  assert.deepEqual(placeFor("C:/x", "C:/x/app"), { home: "C:/x", repo: "C:/x/app" });
  assert.deepEqual(placeFor("C:\\x", "C:\\x\\app"), { home: "C:/x", repo: "C:/x/app" });
});

test("a session folder that is not an absolute path is no place either", () => {
  for (const repo of ["", "app", "./app"]) assert.equal(placeFor("/x", repo), undefined, repo);
});

test("a payload with more than one of defaultMode, add and remove is refused, whatever it holds", async () => {
  const mixed = [
    { scope: "user", defaultMode: "plan", list: "allow", add: "Bash(ls)" },
    { scope: "user", defaultMode: "plan", list: "allow", remove: { index: 0, shown: "A" } },
    { scope: "user", list: "allow", add: "Bash(ls)", remove: { index: 0, shown: "A" } },
    { scope: "user", defaultMode: "plan", list: "allow", add: "Bash(ls)", remove: { index: 0, shown: "A" } },
  ];
  for (const edit of mixed) {
    const { machine, disk } = fake({ [USER]: '{"permissions":{"allow":["A"]}}' });
    assert.deepEqual(await editClaudeSettings(machine, place, edit as unknown as SettingsEdit, day), { ok: false, error: "bad_rule" }, JSON.stringify(edit));
    assert.deepEqual([...disk], [[USER, '{"permissions":{"allow":["A"]}}']], JSON.stringify(edit));
  }
});

test("a file Claude rewrites between the read and the write is left as Claude wrote it", async () => {
  const { machine, disk } = fake({ [USER]: '{"theme":"dark"}' });
  const create = machine.create;
  machine.create = async (p: string, c: string | Buffer) => (disk.set(USER, '{"theme":"light"}'), create(p, c));
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", list: "allow", add: "Bash(ls)" }, day), { ok: false, error: "changed" });
  assert.equal(disk.get(USER), '{"theme":"light"}');
});

test("the view calls a file of the wrong shape unparsable, as the edit does", async () => {
  const { machine } = fake({ [USER]: '{"permissions":"all"}', "/h/app/.claude/settings.json": '{"permissions":{"deny":"Read"}}', [LOCAL]: '{"permissions":{"allow":["A"]}}' });
  const view = await readClaudeSettings(machine, place);
  assert.deepEqual(view.files.map((f) => f.state), ["unparsable", "unparsable", "ok"]);
  const { machine: other } = fake({ [USER]: '{"permissions":{"deny":"Read"}}' });
  assert.deepEqual(await editClaudeSettings(other, place, { scope: "user", list: "allow", add: "Bash(ls)" }, day), { ok: false, error: "unparsable" });
});

test("agent files are read four at a time, and one that cannot be read leaves the list unchecked", async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 10; i++) files[`/h/.claude/agents/a${i}.md`] = `---\nname: a${i}\n---\n`;
  const { machine, disk } = fake(files);
  let open = 0, most = 0;
  const read = machine.read;
  machine.read = async (p: string) => {
    most = Math.max(most, ++open);
    await new Promise((resolve) => setImmediate(resolve));
    open--;
    return read(p);
  };
  assert.equal((await readClaudeAgents(machine, place))?.length, 10);
  assert.ok(most <= 4 && most > 1, String(most));
  machine.read = async (p: string) => (p.endsWith("a7.md") ? undefined : read(p));
  assert.equal(await readClaudeAgents(machine, place), undefined);
  assert.equal(disk.size, 10);
});

test("with no place for the session, every channel gives its no-answer value", async () => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  registerClaudeConfig({ handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => void handlers.set(channel, listener) } as never, () => undefined);
  assert.equal(await handlers.get(channels.claudeSettings)!({}, "n", "r"), undefined);
  assert.equal(await handlers.get(channels.claudeAgents)!({}, "n", "r"), undefined);
  assert.deepEqual(await handlers.get(channels.claudeSettingsEdit)!({}, "n", "r", { scope: "user", list: "allow", add: "Bash(ls)" }), { ok: false, error: "unreadable" });
});

test("refuses a file that was not UTF-8 (U+FFFD in what was read) rather than writing the replacements back", async () => {
  const original = '{"theme":"d\uFFFDrk"}';
  const { machine, disk } = fake({ [USER]: original });
  assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", list: "allow", add: "Bash(ls)" }, day), { ok: false, error: "unparsable" });
  assert.equal(disk.get(USER), original);
});

test("an empty or blank file counts as {} so a rule can be added", async () => {
  for (const blank of ["", "  \n"]) {
    const { machine, disk } = fake({ [USER]: blank });
    assert.deepEqual((await readClaudeSettings(machine, place)).files[0]!.state, "ok");
    assert.deepEqual(await editClaudeSettings(machine, place, { scope: "user", list: "allow", add: "Bash(ls)" }, day), { ok: true });
    assert.deepEqual(JSON.parse(disk.get(USER)!), { permissions: { allow: ["Bash(ls)"] } });
  }
});

test("two edits to one file at once both land", async () => {
  const { machine, disk } = fake({ [USER]: "{}" });
  const slow = { ...machine, readText: async (p: string) => (await new Promise((r) => setTimeout(r, 5)), machine.readText(p)) };
  const [a, b] = await Promise.all(["Bash(ls)", "Bash(pwd)"].map((add) => editClaudeSettings(slow, place, { scope: "user", list: "allow", add }, day)));
  assert.deepEqual([a, b], [{ ok: true }, { ok: true }]);
  assert.deepEqual(JSON.parse(disk.get(USER)!).permissions.allow.sort(), ["Bash(ls)", "Bash(pwd)"]);
});
