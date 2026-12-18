import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { startMcpEndpoint } from "./http.ts";
import { wireRepoId, type RepoCatalog, type SharedRepo } from "./catalog.ts";
import type { DelegationHub } from "./server.ts";

const root = mkdtempSync(join(tmpdir(), "read-file-"));
writeFileSync(join(root, "notes.txt"), "one\ntwo\nthree\nfour\n");
writeFileSync(join(root, ".env"), "NAME=app\nAPI_KEY=sk-live-0123456789abcdef0123456789abcdef\nPORT=3000\n");
const repo: SharedRepo = { wireId: wireRepoId("local", root), label: "api", nodeLabel: "PC", root, salt: "salt", kind: "folder" };
const catalog: RepoCatalog = { list: () => [repo], find: (id) => (id === repo.wireId ? repo : undefined) };
const nope = async () => ({ ok: false as const, error: "unused" });
const hub: DelegationHub = { delegate: nope, check: nope, schedule: nope, schedules: nope, unschedule: nope, bot: nope, bots: nope, updateBot: nope, messageBot: nope, askYou: nope, suggest: nope };

async function read(args: Record<string, unknown>) {
  const endpoint = await startMcpEndpoint(catalog, hub, {}, { nodeId: "local", aiSessions: () => [] });
  try {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${endpoint.port}/`), {
      requestInit: { headers: { Authorization: `Bearer ${endpoint.token}` } },
    }));
    const result = await client.callTool({ name: "read_file", arguments: { repo: repo.wireId, ...args } });
    await client.close();
    const first = (result.content as { type: string; text: string }[])[0]!;
    return { isError: result.isError, text: first.text };
  } finally {
    await endpoint.close();
  }
}

test("read_file with neither new input replies as before", async () => {
  const { text } = await read({ path: "notes.txt" });
  const m = /^\[lepons\] PC\/api\/notes\.txt — exact\nsha256=([0-9a-f]{64})\n\none\ntwo\nthree\nfour\n$/.exec(text);
  assert.ok(m, text);
});

test("lines returns the range with the whole file's hash; if_hash skips an unchanged file", async () => {
  const full = await read({ path: "notes.txt" });
  const hash = /sha256=([0-9a-f]{64})/.exec(full.text)![1]!;

  const ranged = await read({ path: "notes.txt", lines: "2-3" });
  assert.equal(ranged.text, `[lepons] PC/api/notes.txt — exact · lines 2-3 of 4\nsha256=${hash}\n\ntwo\nthree`);

  const same = await read({ path: "notes.txt", if_hash: hash });
  assert.equal(same.text, `[lepons] PC/api/notes.txt — unchanged since sha256=${hash}`);

  const stale = await read({ path: "notes.txt", if_hash: "0".repeat(64), lines: "4-" });
  assert.match(stale.text, /^\[lepons\] PC\/api\/notes\.txt — exact · lines 4-4 of 4\n/);
  assert.ok(stale.text.endsWith("\n\nfour"));
});

test("a bad or out-of-range lines is an error", async () => {
  const far = await read({ path: "notes.txt", lines: "9-" });
  assert.equal(far.isError, true);
  assert.equal(far.text, "lines_out_of_range: file has 4 lines");
  const bad = await read({ path: "notes.txt", lines: "x" });
  assert.equal(bad.isError, true);
  assert.equal(bad.text, 'bad_lines: use "120-180" or "120-"');
});

test("a range of a masked file stays masked and keeps the whole file's hash", async () => {
  const full = await read({ path: ".env" });
  const ranged = await read({ path: ".env", lines: "2-2" });
  assert.match(ranged.text.split("\n")[0]!, /secrets masked/);
  assert.ok(!ranged.text.includes("sk-live-0123456789abcdef"));
  assert.equal(/sha256=(\w+)/.exec(ranged.text)![1], /sha256=(\w+)/.exec(full.text)![1]);
});
