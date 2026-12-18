import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { DRIVE_RULES } from "./browser-tools.ts";
import { startMcpEndpoint } from "./http.ts";
import { createMcpServer, type DelegationHub, type DriveTools } from "./server.ts";
import type { RepoCatalog } from "./catalog.ts";
import type { BrowserHub, BrowserTool, ToolResult } from "../main/browser-drive.ts";

const catalog: RepoCatalog = { list: () => [], find: () => undefined };
const nope = async () => ({ ok: false as const, error: "unused" });
const hub: DelegationHub = { delegate: nope, check: nope, schedule: nope, schedules: nope, unschedule: nope, bot: nope, bots: nope, updateBot: nope, messageBot: nope, askYou: nope, suggest: nope };

const TOOLS: BrowserTool[] = ["browser_open", "browser_snapshot", "browser_screenshot", "browser_click", "browser_type", "browser_press_key",
  "browser_scroll", "browser_wait_for", "browser_tabs", "browser_close", "browser_back", "browser_forward"];
const EXISTING = ["ask_you", "check_delegation", "create_bot", "delegate_task", "list_bots", "list_repos", "list_schedules", "message_bot", "read_file", "remove_schedule", "schedule_task", "search_repo", "suggest", "update_bot"];

/** A hub that records each run and answers `answer`. */
function fakeHub(answer: ToolResult = { ok: true, content: [{ type: "text", text: "{}" }] }) {
  const runs: Array<{ key: string; tool: BrowserTool; args: Record<string, unknown> }> = [];
  const browser: BrowserHub = {
    run: async (key, tool, args) => { runs.push({ key, tool, args }); return answer; },
    userInput() {}, resume() {}, stop() {}, closed() {}, endSession() {},
  };
  return { runs, browser };
}

async function inMemory(drive?: DriveTools): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(catalog, hub, drive).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return client;
}

test("the twelve browser tools are listed with the spec's arguments", async () => {
  const client = await inMemory({ nodeId: "local", aiSessions: () => ["local::a"], browser: fakeHub().browser });
  const { tools } = await client.listTools();
  await client.close();
  const names = tools.map((tool) => tool.name);
  assert.deepEqual(names.filter((n) => n.startsWith("browser_")).sort(), [...TOOLS].sort());
  assert.deepEqual(names.filter((n) => !n.startsWith("browser_")).sort(), EXISTING);
  const schema = (name: string) => tools.find((tool) => tool.name === name)!.inputSchema as { required?: string[]; properties: Record<string, { maximum?: number }> };
  assert.deepEqual(schema("browser_click").required?.sort(), ["element", "ref"]);
  assert.deepEqual(schema("browser_type").required?.sort(), ["element", "ref", "text"]);
  assert.deepEqual(schema("browser_open").required, ["url"]);
  assert.equal(schema("browser_wait_for").properties.time?.maximum, 30);
  for (const name of TOOLS.filter((n) => n !== "browser_tabs")) assert.ok(schema(name).properties.tab, `${name} takes a tab`);
});

test("no drive tools, no browser tools", async () => {
  const client = await inMemory();
  const { tools } = await client.listTools();
  const instructions = client.getInstructions() ?? "";
  await client.close();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), EXISTING);
  assert.ok(!instructions.includes(DRIVE_RULES));
});

test("the session header reaches the hub", async () => {
  const { runs, browser } = fakeHub();
  const endpoint = await startMcpEndpoint(catalog, hub, {}, { nodeId: "local", aiSessions: () => ["local::a", "local::b"], browser });
  try {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${endpoint.port}/`), {
      requestInit: { headers: { Authorization: `Bearer ${endpoint.token}`, "X-Lepons-Session": "local::a" } },
    }));
    const result = await client.callTool({ name: "browser_click", arguments: { ref: "e5", element: "저장" } });
    await client.close();
    assert.equal(result.isError, undefined);
    assert.deepEqual(runs, [{ key: "local::a", tool: "browser_click", args: { ref: "e5", element: "저장" } }]);
  } finally {
    await endpoint.close();
  }
});

test("an unknown caller never reaches the hub", async () => {
  const { runs, browser } = fakeHub();
  const client = await inMemory({ nodeId: "local", aiSessions: () => ["local::a", "local::b"], browser });
  const result = await client.callTool({ name: "browser_tabs", arguments: {} });
  await client.close();
  assert.equal(result.isError, true);
  assert.deepEqual(result.content, [{ type: "text", text: "session_unknown: start this agent from a Lepons session" }]);
  assert.equal(runs.length, 0);
});

test("a hub error is an MCP error; an image passes through", async () => {
  const failing = fakeHub({ ok: false, error: "stale_ref: the page changed; call browser_snapshot again" });
  let client = await inMemory({ nodeId: "local", aiSessions: () => ["local::a"], browser: failing.browser });
  const bad = await client.callTool({ name: "browser_click", arguments: { ref: "e1", element: "x" } });
  await client.close();
  assert.equal(bad.isError, true);
  assert.deepEqual(bad.content, [{ type: "text", text: "stale_ref: the page changed; call browser_snapshot again" }]);
  assert.equal(failing.runs[0]?.key, "local::a", "the one open session is the caller");

  const content = [{ type: "image" as const, data: "AAAA", mimeType: "image/jpeg" }, { type: "text" as const, text: "1280×800, 배율 0.5" }];
  client = await inMemory({ nodeId: "local", aiSessions: () => ["local::a"], browser: fakeHub({ ok: true, content }).browser });
  const shot = await client.callTool({ name: "browser_screenshot", arguments: {} });
  await client.close();
  assert.equal(shot.isError, undefined);
  assert.deepEqual(shot.content, content);
});

test("instructions and action tool descriptions carry the rules", async () => {
  const client = await inMemory({ nodeId: "local", aiSessions: () => [], browser: fakeHub().browser });
  const instructions = client.getInstructions() ?? "";
  const { tools } = await client.listTools();
  await client.close();
  assert.ok(instructions.includes(DRIVE_RULES));
  assert.ok(instructions.includes("list_repos"), "the existing instructions stay");
  for (const name of ["browser_open", "browser_click", "browser_type", "browser_press_key"]) {
    assert.match(tools.find((tool) => tool.name === name)!.description ?? "", /ask in the chat first/, name);
  }
});
