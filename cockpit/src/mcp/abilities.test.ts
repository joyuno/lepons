import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { ownedRunValue, runOwner } from "./caller.ts";
import { startMcpEndpoint } from "./http.ts";
import type { RepoCatalog } from "./catalog.ts";
import type { DelegationHub } from "./server.ts";

const catalog: RepoCatalog = { list: () => [], find: () => undefined };
const LEADER = "local::r::bot:lead";
const BOT = "local::r::bot:a";
const PLAIN = "local::r";
const made: unknown[] = [];
const scheduled: Array<{ owner?: string }> = [];
const hub: DelegationHub = {
  delegate: async () => ({ ok: false, error: "reached_hub" }), check: async () => ({ ok: false, error: "unused" }),
  schedule: async (request) => { scheduled.push(request); return { ok: true, id: "s1", detail: "set" }; },
  schedules: async () => ({ ok: false, error: "unused" }), unschedule: async () => ({ ok: false, error: "unused" }), bots: async () => ({ ok: false, error: "unused" }),
  bot: async (request) => { made.push(request); return { ok: true, id: "b1", detail: "made" }; },
  updateBot: async (request) => { made.push(request); return { ok: true, detail: "changed" }; },
  messageBot: async () => ({ ok: true, detail: "sent" }),
  askYou: async () => ({ ok: false, error: "unused" }), suggest: async () => ({ ok: false, error: "unused" }),
  botOf: (caller) => (caller === BOT ? { handle: "a", chief: false } : caller === LEADER ? { handle: "lead", chief: true } : undefined),
};
const creates: Array<[string, Record<string, unknown>]> = [
  ["create_bot", { repo: "r", name: "n", role: "r", jobs: [] }],
  ["update_bot", { id: "b1", name: "n2" }],
];
const others: Array<[string, Record<string, unknown>]> = [
  ["message_bot", { to: "@b", text: "hi", mode: "ask" }],
  ["delegate_task", { repo: "r", instructions: "do" }],
];

/** `header`: the session header sent; undefined sends none. */
async function as<T>(header: string | undefined, run: (client: Client) => Promise<T>): Promise<T> {
  const endpoint = await startMcpEndpoint(catalog, hub, {}, { nodeId: "local", aiSessions: () => [LEADER, BOT, PLAIN] });
  try {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${endpoint.port}/`), {
      requestInit: { headers: { Authorization: `Bearer ${endpoint.token}`, ...(header === undefined ? {} : { "X-Lepons-Session": header }) } },
    }));
    try { return await run(client); } finally { await client.close(); }
  } finally { await endpoint.close(); }
}
const textOf = (r: unknown) => (r as { content: Array<{ text: string }> }).content[0]!.text;
const refused = (r: unknown) => /^not_allowed: only the leader can make or change bots; @a should ask the leader/.test(textOf(r));

test("a non-leader bot is refused create_bot and update_bot, with a reason that names the leader", async () => {
  made.length = 0;
  await as(BOT, async (client) => {
    for (const [name, args] of creates) {
      const r = await client.callTool({ name, arguments: args });
      assert.equal(r.isError, true, name);
      assert.ok(refused(r), textOf(r));
    }
  });
  assert.equal(made.length, 0, "the hub heard of none");
});

test("the leader may use all four tools; a non-leader still has message_bot and delegate_task", async () => {
  made.length = 0;
  for (const [key, tools] of [[LEADER, [...creates, ...others]], [BOT, others], [PLAIN, [...creates, ...others]]] as const) {
    await as(key, async (client) => {
      for (const [name, args] of tools) {
        const r = await client.callTool({ name, arguments: args });
        assert.doesNotMatch(textOf(r), /^not_allowed/, `${key} ${name}`);
      }
    });
  }
  assert.equal(made.length, 4, "the leader's and the plain session's create_bot and update_bot reached the hub");
});

test("a scheduled run made by a bot counts as that bot, open session or not", async () => {
  assert.equal(runOwner(ownedRunValue(BOT)), BOT);
  assert.equal(runOwner("-"), undefined, "a plain run names no bot");
  assert.equal(runOwner(BOT), undefined, "an open session is not a run");
  for (const open of [[BOT, PLAIN], []]) {
    const endpoint = await startMcpEndpoint(catalog, hub, {}, { nodeId: "local", aiSessions: () => open });
    try {
      const client = new Client({ name: "test", version: "0.0.0" });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${endpoint.port}/`), {
        requestInit: { headers: { Authorization: `Bearer ${endpoint.token}`, "X-Lepons-Session": ownedRunValue(BOT) } },
      }));
      for (const [name, args] of creates) assert.ok(refused(await client.callTool({ name, arguments: args })), name);
      await client.close();
    } finally { await endpoint.close(); }
  }
});

test("a scheduled run made by the leader may create and update bots", async () => {
  made.length = 0;
  const endpoint = await startMcpEndpoint(catalog, hub, {}, { nodeId: "local", aiSessions: () => [] });
  try {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${endpoint.port}/`), {
      requestInit: { headers: { Authorization: `Bearer ${endpoint.token}`, "X-Lepons-Session": ownedRunValue(LEADER) } },
    }));
    for (const [name, args] of creates) assert.doesNotMatch(textOf(await client.callTool({ name, arguments: args })), /^not_allowed/, name);
    await client.close();
  } finally { await endpoint.close(); }
  assert.equal(made.length, 2);
});

test("a plain scheduled run, and an unknown caller (two sessions, no header), are not limited; schedule_task passes its bot", async () => {
  scheduled.length = 0;
  const when = { instructions: "x", repo: "r", when: "daily 09:00" };
  await as("-", async (client) => {
    for (const [name, args] of creates) assert.doesNotMatch(textOf(await client.callTool({ name, arguments: args })), /^not_allowed/, name);
    await client.callTool({ name: "schedule_task", arguments: when });
  });
  await as(undefined, async (client) => {
    for (const [name, args] of [...creates, ...others]) assert.doesNotMatch(textOf(await client.callTool({ name, arguments: args })), /^not_allowed/, name);
  });
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0]!.owner, undefined, "no bot, no owner");
  await as(BOT, async (client) => { await client.callTool({ name: "schedule_task", arguments: when }); });
  assert.equal(scheduled[1]!.owner, BOT, "a schedule made by a bot belongs to it");
});
