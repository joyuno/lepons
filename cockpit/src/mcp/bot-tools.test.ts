import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { startMcpEndpoint } from "./http.ts";
import type { RepoCatalog } from "./catalog.ts";
import type { DelegationHub } from "./server.ts";

const catalog: RepoCatalog = { list: () => [], find: () => undefined };
const nope = async () => ({ ok: false as const, error: "unused" });
const KEY = "local::r::bot:a";
const calls: Array<[string, string, unknown]> = [];
const hub: DelegationHub = {
  delegate: nope, check: nope, schedule: nope, schedules: nope, unschedule: nope, bot: nope, bots: nope, updateBot: nope,
  messageBot: async (caller, request) => { calls.push(["messageBot", caller, request]); return { ok: true, detail: "sent" }; },
  askYou: async (caller, request) => { calls.push(["askYou", caller, request]); return { ok: true, id: "c1" }; },
  suggest: async (caller, request) => { calls.push(["suggest", caller, request]); return { ok: true, id: "s1" }; },
};

async function withClient<T>(aiSessions: string[], header: boolean, run: (client: Client) => Promise<T>): Promise<T> {
  const endpoint = await startMcpEndpoint(catalog, hub, {}, { nodeId: "local", aiSessions: () => aiSessions });
  try {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${endpoint.port}/`), {
      requestInit: { headers: { Authorization: `Bearer ${endpoint.token}`, ...(header ? { "X-Lepons-Session": KEY } : {}) } },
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

const textOf = (r: unknown) => ((r as { content: Array<{ text: string }> }).content[0]!.text);

test("the bot tools are listed and pass the calling session's key to the hub", async () => {
  await withClient([KEY], true, async (client) => {
    const tools = (await client.listTools()).tools;
    const names = tools.map((t) => t.name);
    for (const n of ["message_bot", "ask_you", "suggest"]) assert.ok(names.includes(n), n);
    assert.match(tools.find((t) => t.name === "ask_you")!.description ?? "", /own free-text field.*no "직접 입력" or "기타" option/, "the card has its own box for other words");
    await client.callTool({ name: "message_bot", arguments: { to: "@b", text: "hi", mode: "ask" } });
    assert.deepEqual(calls[0], ["messageBot", KEY, { to: "@b", text: "hi", mode: "ask" }]);
    const card = await client.callTool({ name: "ask_you", arguments: { question: "q?", options: [{ label: "A" }] } });
    assert.match(textOf(card), /^card: c1\./);
    assert.equal(calls[1]![1], KEY);
    const s = await client.callTool({ name: "suggest", arguments: { title: "t", why: "w" } });
    assert.equal(textOf(s), "suggestion: s1.");
    assert.equal(calls[2]![1], KEY);
  });
});

test("without a known session the bot tools refuse", async () => {
  await withClient(["local::x", "local::y"], false, async (client) => {
    for (const [name, args] of [
      ["message_bot", { to: "@b", text: "hi", mode: "ask" }],
      ["ask_you", { question: "q?", options: [{ label: "A" }] }],
      ["suggest", { title: "t", why: "w" }],
    ] as const) {
      const r = await client.callTool({ name, arguments: args });
      assert.equal(r.isError, true, name);
      assert.match(textOf(r), /^session_unknown/);
    }
  });
});
