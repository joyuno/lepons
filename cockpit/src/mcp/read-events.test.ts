import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { startMcpEndpoint } from "./http.ts";
import { wireRepoId, type RepoCatalog, type SharedRepo } from "./catalog.ts";
import type { DelegationHub, RepoReadEvent } from "./server.ts";

const root = mkdtempSync(join(tmpdir(), "read-events-"));
mkdirSync(join(root, "routes"));
writeFileSync(join(root, "routes", "orders.ts"), "export const orders = [];\n");
const repo: SharedRepo = { wireId: wireRepoId("local", root), label: "api", nodeLabel: "PC", root, salt: "salt", kind: "folder" };
const catalog: RepoCatalog = { list: () => [repo], find: (id) => (id === repo.wireId ? repo : undefined) };
const nope = async () => ({ ok: false as const, error: "unused" });
const hub: DelegationHub = { delegate: nope, check: nope, schedule: nope, schedules: nope, unschedule: nope, bot: nope, bots: nope, updateBot: nope, messageBot: nope, askYou: nope, suggest: nope };

/** Calls one tool as `session` (or headerless) and returns the result with the events it caused. */
async function call(name: string, args: Record<string, unknown>, session?: string) {
  const events: RepoReadEvent[] = [];
  const endpoint = await startMcpEndpoint(catalog, hub, {}, { nodeId: "local", aiSessions: () => ["local::a", "local::b"], onRead: (e) => events.push(e) });
  try {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${endpoint.port}/`), {
      requestInit: { headers: { Authorization: `Bearer ${endpoint.token}`, ...(session ? { "X-Lepons-Session": session } : {}) } },
    }));
    const result = await client.callTool({ name, arguments: args });
    await client.close();
    return { result, events };
  } finally {
    await endpoint.close();
  }
}
const shape = (events: RepoReadEvent[]) => events.map((e) => [e.phase, e.reader, e.wireId, e.kind, e.target, e.ok]);

test("a shared read tells who read what, start then end", async () => {
  const { result, events } = await call("read_file", { repo: repo.wireId, path: "routes/orders.ts" }, "local::a");
  assert.equal(result.isError, undefined);
  assert.deepEqual(shape(events), [
    ["start", "local::a", repo.wireId, "file", "routes/orders.ts", undefined],
    ["end", "local::a", repo.wireId, "file", "routes/orders.ts", true],
  ]);
  assert.equal(events[0]!.id, events[1]!.id);
});

test("a search is reported as a search", async () => {
  const { events } = await call("search_repo", { repo: repo.wireId, pattern: "orders" }, "local::a");
  assert.deepEqual(events.map((e) => [e.kind, e.target]), [["search", "orders"], ["search", "orders"]]);
});

test("an unknown caller reads but reports nothing", async () => {
  const { result, events } = await call("read_file", { repo: repo.wireId, path: "routes/orders.ts" });
  assert.equal(result.isError, undefined);
  assert.deepEqual(events, []);
});

test("a refused read still ends", async () => {
  const { result, events } = await call("read_file", { repo: "r-000000000000", path: "x" }, "local::a");
  assert.equal(result.isError, true);
  assert.deepEqual(events.map((e) => [e.phase, e.ok]), [["start", undefined], ["end", false]]);
});
