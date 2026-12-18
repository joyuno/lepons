import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { startMcpEndpoint } from "./http.ts";
import type { RepoCatalog } from "./catalog.ts";
import type { DelegationHub } from "./server.ts";
import type { SessionRow } from "./sessions.ts";

const catalog: RepoCatalog = { list: () => [], find: () => undefined };
const nope = async () => ({ ok: false as const, error: "unused" });
const hub: DelegationHub = { delegate: nope, check: nope, schedule: nope, schedules: nope, unschedule: nope, bot: nope, bots: nope, updateBot: nope, messageBot: nope, askYou: nope, suggest: nope };
const rowA: SessionRow = { key: "local::a", pc: "PC", folder: "folder-a", agent: "Claude", mood: "working" };
const rowB: SessionRow = { key: "local::b", pc: "PC", folder: "folder-b", agent: "Codex", mood: "done", goal: "ship it" };

async function withClient<T>(sessions: (() => SessionRow[]) | undefined, run: (client: Client) => Promise<T>): Promise<T> {
  const endpoint = await startMcpEndpoint(catalog, hub, {}, { nodeId: "local", aiSessions: () => [rowA.key, rowB.key], ...(sessions ? { sessions } : {}) });
  try {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${endpoint.port}/`), {
      requestInit: { headers: { Authorization: `Bearer ${endpoint.token}`, "X-Lepons-Session": rowA.key } },
    }));
    try {
      return await run(client);
    } finally {
      await client.close();
    }
  } finally {
    await endpoint.close();
  }
}

test("list_sessions names the other sessions, not the caller's own", async () => {
  await withClient(() => [rowA, rowB], async (client) => {
    assert.ok((await client.listTools()).tools.some((t) => t.name === "list_sessions"));
    const result = await client.callTool({ name: "list_sessions", arguments: {} });
    const text = (result.content as Array<{ text: string }>)[0]!.text;
    assert.match(text, /folder-b/);
    assert.doesNotMatch(text, /folder-a|local::/);
  });
});

test("without sessions the tool is not listed", async () => {
  await withClient(undefined, async (client) => {
    assert.ok(!(await client.listTools()).tools.some((t) => t.name === "list_sessions"));
  });
});
