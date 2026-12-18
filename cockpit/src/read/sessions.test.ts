import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { after, before, describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { findGitBash } from "../main/allow-ssh.ts";
import { startMcpEndpoint } from "../mcp/http.ts";
import { wireRepoId, type SharedRepo } from "../mcp/catalog.ts";
import type { DelegationHub, RepoReadEvent } from "../mcp/server.ts";
import { scratchDir } from "../scratch-dir.ts";
import { generateHostKey, startFakeNode, type FakeNode } from "../ssh/fake-node.ts";
import { projectSlug } from "../workflow/transcript.ts";
import { maxReadBytes } from "./envelope.ts";
import { allowed, grepHistory, historyIndex, historyPath, lastPart, readHistory, within, type HistorySource, type Listing } from "./sessions.ts";

test("a session's folder: itself or under it, never a neighbour that only shares the start of its name", () => {
  assert.ok(within("/home/u/proj", "/home/u/proj"));
  assert.ok(within("/home/u/proj/sub/x", "/home/u/proj/"));
  assert.ok(!within("/home/u/proj-mac", "/home/u/proj"));
  assert.ok(!within("/home/u", "/home/u/proj"));
  assert.ok(!within("/Home/u/proj", "/home/u/proj"), "case counts off Windows");
  assert.ok(within("C:\\Users\\Admin\\proj\\.codex-context", "C:/Users/admin/proj"), "a Windows cwd: either slash, any case");
  assert.ok(!within("C:\\Users\\admin\\proj-mac", "C:/Users/admin/proj"));
  assert.ok(within("/Users/u/한글".normalize("NFD"), "/Users/u/한글"), "a Mac writes a Korean name decomposed");
});

test("only the folder's own HISTORY path is the history", () => {
  assert.equal(historyPath(".lepons-sessions"), "");
  assert.equal(historyPath(".lepons-sessions/"), "");
  assert.equal(historyPath(".lepons-sessions/codex/2026"), "codex/2026");
  assert.equal(historyPath(".lepons-sessionsX/a"), undefined);
  assert.equal(historyPath("src/.lepons-sessions"), undefined);
});

test("a record's end starts on a line, numbered as lineRange numbers them", () => {
  assert.deepEqual(lastPart("a\nb\nc\n", 100), { text: "a\nb\nc\n", from: 1, total: 3 }, "short: whole");
  assert.deepEqual(lastPart("aaaa\nbb\ncc\n", 6), { text: "bb\ncc", from: 2, total: 3 });
  assert.deepEqual(lastPart("aaaa\nbb\ncc", 5), { text: "bb\ncc", from: 2, total: 3 }, "no trailing newline");
  assert.deepEqual(lastPart("aaaa\nbbbbbbbbbb", 4), { text: "bbbb", from: 2, total: 2 }, "one line past the budget: its end");
});

// A slug maps every character but a-z and 0-9 to "-": one Claude folder can hold several folders' sessions.
test("a Claude folder is judged record by record: a foreign record stays out, and memory/ only when every record is the folder's", () => {
  const record = (path: string, cwd?: string) => ({ path, size: 1, at: 1, ...(cwd === undefined ? {} : { cwd }) });
  const listing: Listing = {
    claude: [
      { slug: "-w-lepons-pet", files: [record("a.jsonl", "/w/lepons_pet"), record("b.jsonl", "/w/lepons-pet"), record("c.jsonl")], dirs: ["a", "b", "c", "memory", "stray"] },
      { slug: "-w-lepons-pet-sub", files: [record("d.jsonl", "/w/lepons_pet/sub")], dirs: ["d", "memory"] },
      { slug: "-w-lepons-petx", files: [record("e.jsonl", "/w/lepons_pet")], dirs: [] },
    ],
    codex: [record("2026/12/16/rollout-a.jsonl", "/w/lepons_pet"), record("2026/12/16/rollout-a.jsonl", "/w/lepons_pet"), record("2026/12/16/rollout-b.jsonl", "/w/lepons-pet")],
  };
  assert.deepEqual(allowed(listing, "/w/lepons_pet"), {
    claude: [
      { slug: "-w-lepons-pet", files: [record("a.jsonl", "/w/lepons_pet")], dirs: ["a"] },
      { slug: "-w-lepons-pet-sub", files: [record("d.jsonl", "/w/lepons_pet/sub")], dirs: ["d", "memory"] },
    ],
    codex: [record("2026/12/16/rollout-a.jsonl", "/w/lepons_pet")],
  }, "a foreign or cwd-less record mixed in shuts memory/; a name only starting with the slug is no candidate; a rollout once");
  assert.deepEqual(allowed(listing, "/w/lepons-pet").claude.map((dir) => dir.files.map((file) => file.path)), [["b.jsonl"]], "the same slug from the other folder");
});

test("a Mac's decomposed Korean name slugs longer: its Claude folder is still found", () => {
  const folder = "/Users/u/한글";
  const slug = projectSlug(folder.normalize("NFD"));
  assert.notEqual(slug, projectSlug(folder));
  const listing: Listing = { claude: [{ slug, files: [{ path: "a.jsonl", size: 1, at: 1, cwd: folder.normalize("NFD") }], dirs: [] }], codex: [] };
  assert.equal(allowed(listing, folder).claude.length, 1);
});

// A home with a space, the folder, its records and its neighbours': what a PC really holds (formats checked on this PC).
const home = realpathSync(scratchDir("session home-")).replaceAll("\\", "/");
const folder = `${home}/work/proj`;
const native = (path: string) => (process.platform === "win32" ? path.replaceAll("/", "\\") : path);
const slug = projectSlug(folder);
const secret = "sk-live-0123456789abcdef0123456789abcdef";
const put = (relative: string, text: string) => {
  mkdirSync(dirname(`${home}/${relative}`), { recursive: true });
  writeFileSync(`${home}/${relative}`, text);
};
const claudeLine = (cwd: string, text: string) => `{"type":"custom-title","sessionId":"x"}\n${JSON.stringify({ type: "user", cwd: native(cwd), message: text })}\n`;
const rollout = (cwd: string, text: string) => `${JSON.stringify({ type: "session_meta", payload: { id: "x", cwd: native(cwd) } })}\n${JSON.stringify({ type: "event_msg", text })}\n`;
mkdirSync(folder, { recursive: true });
put(`.claude/projects/${slug}/s1.jsonl`, claudeLine(folder, `needle one API_KEY=${secret}`));
// Past both old limits (750 KB to read, 2 MB to search here): 3-6 MB, the needle and a secret on its last line.
const bigLines = Array.from({ length: 40_000 }, (_, n) => JSON.stringify({ type: "user", cwd: native(folder), n, pad: "x".repeat(40) }));
put(`.claude/projects/${slug}/big.jsonl`, `${bigLines.join("\n")}\n{"needle":"big end","key":"API_KEY=${secret}"}\n`);
put(`.claude/projects/${slug}/s1/subagents/agent-a.jsonl`, claudeLine(folder, "needle subagent"));
put(`.claude/projects/${slug}-sub/s2.jsonl`, claudeLine(`${folder}/sub`, "needle sub"));
put(`.claude/projects/${slug}-mac/s3.jsonl`, claudeLine(`${folder}-mac`, "needle neighbour"));
put(".claude/projects/other/s4.jsonl", claudeLine(`${home}/other`, "needle other"));
put(".claude/settings.json", '{"needle":"settings"}\n');
// Same slug, another folder (work_proj and work/proj): mixed into the folder's own Claude folder, which then shuts its memory/.
const twin = `${home}/work_proj`;
assert.equal(projectSlug(twin), slug);
mkdirSync(twin, { recursive: true });
put(`.claude/projects/${slug}/foreign.jsonl`, claudeLine(twin, "needle twin"));
put(`.claude/projects/${slug}/foreign/subagents/agent-b.jsonl`, claudeLine(twin, "needle twin subagent"));
put(`.claude/projects/${slug}/memory/note.md`, "needle shared memory\n");
put(`.claude/projects/${slug}-sub/memory/m.md`, "needle sub memory\n");
// Its cwd only after 2 MB with none: not looked for that far, so not the folder's (and not read to its end each time).
put(`.claude/projects/${slug}-late/late.jsonl`, `${JSON.stringify({ type: "snapshot", pad: "y".repeat(2_200_000) })}\n${claudeLine(folder, "needle late")}`);
// A link or junction named like a Claude folder of this folder, onto the real one: never read through.
let linked = true;
try {
  symlinkSync(`${home}/.claude/projects/${slug}`, `${home}/.claude/projects/${slug}-link`, "junction");
} catch {
  linked = false;
}
put(".codex/sessions/2026/12/15/rollout-2026-12-15T10-00-00-aaa.jsonl", rollout(folder, "needle codex"));
put(".codex/sessions/2026/12/16/rollout-2026-12-16T10-00-00-bbb.jsonl", rollout(`${folder}/deep`, "needle deep"));
put(".codex/sessions/2026/12/16/rollout-2026-12-16T11-00-00-ccc.jsonl", rollout(`${folder}-mac`, "needle neighbour codex"));
put(".codex/auth.json", '{"needle":"auth"}\n');

const shell = process.platform === "win32" ? findGitBash() : "bash";
const adapters: Array<{ name: string; skip: boolean; start(): Promise<{ connect?: FakeNode["options"]; stop(): Promise<void> }> }> = [
  { name: "this PC", skip: false, start: async () => ({ stop: async () => {} }) },
  {
    name: "over SSH",
    skip: shell === undefined,
    start: async () => {
      const node = await startFakeNode(generateHostKey(), { home, shell: shell! });
      return { connect: node.options, stop: () => node.close() };
    },
  },
];

for (const adapter of adapters) {
  describe(`a folder's session records: ${adapter.name}`, { skip: adapter.skip }, () => {
    let source: HistorySource;
    let stop: () => Promise<void>;
    before(async () => {
      const started = await adapter.start();
      stop = started.stop;
      source = { root: folder, home, salt: "s", ...(started.connect ? { connect: started.connect } : {}) };
    });
    after(() => stop());

    test("the list has the folder's records and those of sessions under it, not a neighbour's or another folder's", async () => {
      const index = (await historyIndex(source))!;
      const paths = index.split("\n").map((line) => line.split("  ")[0]!).filter((line) => line.startsWith(".lepons-sessions/"));
      assert.deepEqual(paths.sort(), [
        `.lepons-sessions/claude/${slug}-sub/s2.jsonl`,
        `.lepons-sessions/claude/${slug}/big.jsonl`,
        `.lepons-sessions/claude/${slug}/s1.jsonl`,
        ".lepons-sessions/codex/2026/12/15/rollout-2026-12-15T10-00-00-aaa.jsonl",
        ".lepons-sessions/codex/2026/12/16/rollout-2026-12-16T10-00-00-bbb.jsonl",
      ].sort());
      const twins = (await historyIndex({ ...source, root: twin }))!.split("\n").filter((line) => line.startsWith(".lepons-sessions/")).map((line) => line.split("  ")[0]);
      assert.deepEqual(twins, [`.lepons-sessions/claude/${slug}/foreign.jsonl`], "the twin folder gets its own record only");
    });

    test("a record reads masked, as any shared file; nothing else of ~/.claude or ~/.codex reads", async () => {
      const read = (rest: string) => readHistory(source, "t", rest);
      const s1 = await read(`claude/${slug}/s1.jsonl`);
      assert.equal(s1.entry?.fidelity, "masked");
      const body = Buffer.from(s1.entry!.content_base64, "base64").toString("utf8");
      assert.ok(body.includes("needle one") && !body.includes(secret));
      assert.equal((await read(`claude/${slug}/s1/subagents/agent-a.jsonl`)).entry?.kind, "file");
      assert.equal((await read("codex/2026/12/15/rollout-2026-12-15T10-00-00-aaa.jsonl")).entry?.kind, "file");
      const big = await read(`claude/${slug}/big.jsonl`);
      assert.equal(big.entry?.fidelity, "masked", "read whole past the usual limit, to be cut after masking");
      assert.ok(Buffer.from(big.entry!.content_base64, "base64").length > 2 << 20);
      assert.equal((await read(`claude/${slug}-sub/memory/m.md`)).entry?.kind, "file", "memory/ of a Claude folder that is all this folder's");
      for (const refused of [
        `claude/${slug}/foreign.jsonl`, `claude/${slug}/foreign/subagents/agent-b.jsonl`, `claude/${slug}/memory/note.md`, `claude/${slug}/stray.txt`,
        ...(linked ? [`claude/${slug}-link/s1.jsonl`] : []),
        `claude/${slug}-late/late.jsonl`, `claude/${slug}-mac/s3.jsonl`, "claude/other/s4.jsonl", "codex/2026/12/16/rollout-2026-12-16T11-00-00-ccc.jsonl",
        `claude/${slug}/../other/s4.jsonl`, "codex/../auth.json", "claude/../settings.json", "settings.json", "codex/auth.json",
      ]) assert.equal((await read(refused)).error?.code, "invalid_path", refused);
    });

    test("a search covers the folder's records only, and narrows to claude, one Claude folder or codex", async () => {
      const found = async (rest: string) => {
        const result = await grepHistory(source, rest, "needle");
        assert.ok(result.ok, JSON.stringify(result));
        return result.matches.map((match) => match.path).sort();
      };
      assert.deepEqual(await found(""), [
        `.lepons-sessions/claude/${slug}-sub/memory/m.md`,
        `.lepons-sessions/claude/${slug}-sub/s2.jsonl`,
        `.lepons-sessions/claude/${slug}/big.jsonl`,
        `.lepons-sessions/claude/${slug}/s1.jsonl`,
        `.lepons-sessions/claude/${slug}/s1/subagents/agent-a.jsonl`,
        ".lepons-sessions/codex/2026/12/15/rollout-2026-12-15T10-00-00-aaa.jsonl",
        ".lepons-sessions/codex/2026/12/16/rollout-2026-12-16T10-00-00-bbb.jsonl",
      ].sort());
      assert.deepEqual(await found("codex/2026/12/16"), [".lepons-sessions/codex/2026/12/16/rollout-2026-12-16T10-00-00-bbb.jsonl"]);
      assert.deepEqual(await found(`claude/${slug}`), [`.lepons-sessions/claude/${slug}/big.jsonl`, `.lepons-sessions/claude/${slug}/s1.jsonl`, `.lepons-sessions/claude/${slug}/s1/subagents/agent-a.jsonl`]);
      assert.deepEqual(await found(`claude/${slug}-mac`), []);
      assert.deepEqual(await found(`claude/${slug}/memory`), [], "memory/ of a mixed Claude folder");
      assert.deepEqual(await found(`claude/${slug}/foreign.jsonl`), []);
      assert.deepEqual(await found(`claude/${slug}-link`), []);
      const twin = await grepHistory({ ...source, root: `${home}/work_proj` }, "", "needle");
      assert.ok(twin.ok);
      assert.deepEqual(twin.matches.map((match) => match.path).sort(), [`.lepons-sessions/claude/${slug}/foreign.jsonl`, `.lepons-sessions/claude/${slug}/foreign/subagents/agent-b.jsonl`]);
      const masked = await grepHistory(source, "claude", "API_KEY");
      assert.ok(masked.ok && masked.matches.length === 2 && masked.matches.every((match) => match.masked && !match.text.includes(secret)), JSON.stringify(masked));
    });
  });
}

// Through the tools: the records come with the folder, and a read of them is a read of that folder for the trail.
test("read_file and search_repo reach the records under the folder's own repo id, reported as that folder's read", async () => {
  const repo: SharedRepo = { wireId: wireRepoId("pc", folder), label: "proj", nodeLabel: "PC", root: folder, salt: "s", kind: "folder", home };
  const nope = async () => ({ ok: false as const, error: "unused" });
  const hub: DelegationHub = { delegate: nope, check: nope, schedule: nope, schedules: nope, unschedule: nope, bot: nope, bots: nope, updateBot: nope, messageBot: nope, askYou: nope, suggest: nope };
  const events: RepoReadEvent[] = [];
  const endpoint = await startMcpEndpoint({ list: () => [repo], find: (id) => (id === repo.wireId ? repo : undefined) }, hub, {}, {
    nodeId: "local", aiSessions: () => ["local::a"], onRead: (event) => events.push(event),
  });
  try {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${endpoint.port}/`), {
      requestInit: { headers: { Authorization: `Bearer ${endpoint.token}`, "X-Lepons-Session": "local::a" } },
    }));
    const call = async (name: string, args: Record<string, unknown>) =>
      ((await client.callTool({ name, arguments: { repo: repo.wireId, ...args } })).content as Array<{ text: string }>)[0]!.text;
    assert.match(await call("list_repos", {}), /\.lepons-sessions/);
    const index = await call("read_file", { path: ".lepons-sessions" });
    assert.match(index, /^\[lepons\] PC\/proj\/\.lepons-sessions — /);
    assert.ok(index.includes(`.lepons-sessions/claude/${slug}/s1.jsonl`));
    const record = await call("read_file", { path: `.lepons-sessions/claude/${slug}/s1.jsonl` });
    assert.match(record, new RegExp(`^\\[lepons\\] PC/proj/\\.lepons-sessions/claude/${slug}/s1\\.jsonl — secrets masked`));
    const tail = await call("read_file", { path: `.lepons-sessions/claude/${slug}/big.jsonl` });
    const head = tail.split("\n")[0]!;
    assert.match(head, /secrets masked \(values shown as \*\*\*…\) · truncated: the last 750 KB of \d+\.\d MB, lines (\d+)-40001 of 40001; pass lines for an earlier part$/);
    const body = tail.slice(tail.indexOf("\n\n") + 2);
    assert.ok(Buffer.byteLength(body) <= maxReadBytes && body.startsWith('{"type"') && body.endsWith('"key":"API_KEY=***' + body.split("API_KEY=***")[1]!) && !body.includes(secret));
    assert.equal(Number(/lines (\d+)-/.exec(head)![1]) + body.split("\n").length - 1, 40001, "the first line's number fits the lines shown");
    assert.match(await call("read_file", { path: `.lepons-sessions/claude/${slug}/big.jsonl`, lines: "2-3" }), /· lines 2-3 of 40001\nsha256=\w+\n\n\{"type":"user".*"n":1,.*\n\{"type":"user".*"n":2,/);
    assert.match(await call("read_file", { path: `.lepons-sessions/claude/${slug}/big.jsonl`, lines: "1-" }), /^range_too_big: lines 1-40001 are over 750 KB; ask for fewer$/);
    assert.match(await call("search_repo", { pattern: "big end", path: ".lepons-sessions" }), /big\.jsonl:40001:/);
    assert.match(await call("search_repo", { pattern: "needle", path: ".lepons-sessions/codex" }), /\.lepons-sessions\/codex\/2026\/12\/15\/rollout-.*aaa\.jsonl:2:/);
    assert.match(await call("search_repo", { pattern: "needle" }), /^No matches/, "a plain search is the folder's files only");
    await client.close();
    assert.ok(events.length > 0 && events.every((event) => event.wireId === repo.wireId));
  } finally {
    await endpoint.close();
  }
});
