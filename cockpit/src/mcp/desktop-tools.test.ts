import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { DESKTOP_TOOLS, DROPPED, launchAllowed, windowOnly, type DesktopHub } from "./desktop-tools.ts";
import { startMcpEndpoint } from "./http.ts";
import { createMcpServer, type DelegationHub, type DriveTools } from "./server.ts";
import type { RepoCatalog } from "./catalog.ts";
import type { ToolResult } from "../main/browser-drive.ts";

type FixtureTool = { name: string; inputSchema: { properties?: Record<string, unknown>; required?: string[] } };
const fixture = JSON.parse(readFileSync(new URL("./cua-tools.fixture.json", import.meta.url), "utf8")) as { tools: FixtureTool[] };

const catalog: RepoCatalog = { list: () => [], find: () => undefined };
const nope = async () => ({ ok: false as const, error: "unused" });
const hub: DelegationHub = { delegate: nope, check: nope, schedule: nope, schedules: nope, unschedule: nope, bot: nope, bots: nope, updateBot: nope, messageBot: nope, askYou: nope, suggest: nope };

function fakeDesktop(answer: ToolResult = { ok: true, content: [{ type: "text", text: "{}" }] }) {
  const runs: Array<{ key: string; tool: string; args: Record<string, unknown> }> = [];
  const desktop: DesktopHub = { run: async (key, tool, args) => { runs.push({ key, tool, args }); return answer; } };
  return { runs, desktop };
}

async function inMemory(drive?: DriveTools): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(catalog, hub, drive).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return client;
}

/** One caller session, so no header is needed. */
const drive = (desktop: DesktopHub): DriveTools => ({ nodeId: "local", aiSessions: () => ["local::a"], desktop });
const win = { kind: "window", pid: 10, window_id: 20 };

test("every exposed tool exists in the pinned driver", () => {
  for (const t of DESKTOP_TOOLS) assert.ok(fixture.tools.some((f) => f.name === t.cua), t.cua);
  assert.equal(DESKTOP_TOOLS.length, 13);
});

test("each shape covers every property the driver takes, required ones required", async () => {
  const client = await inMemory(drive(fakeDesktop().desktop));
  const { tools } = await client.listTools();
  await client.close();
  for (const t of DESKTOP_TOOLS) {
    const ours = tools.find((tool) => tool.name === t.name)!.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
    const theirs = fixture.tools.find((f) => f.name === t.cua)!.inputSchema;
    const expected = Object.keys(theirs.properties ?? {}).filter((key) => !DROPPED.includes(key)).sort();
    assert.deepEqual(Object.keys(ours.properties ?? {}).sort(), expected, t.name);
    assert.deepEqual([...(ours.required ?? [])].sort(), [...(theirs.required ?? [])].sort(), t.name);
  }
});

test("hidden tools are never listed", async () => {
  const client = await inMemory(drive(fakeDesktop().desktop));
  const { tools } = await client.listTools();
  await client.close();
  const names = tools.map((tool) => tool.name);
  const hidden = ["set_config", "run_script", "install_extension", "check_for_update", "kill_app", "clipboard_read", "clipboard_write",
    "run_steps", "get_desktop_state", "start_session", "end_session", "zoom", "get_screen_size", "move_cursor",
    ...fixture.tools.map((f) => f.name).filter((n) => n.startsWith("set_agent_cursor_") || n.startsWith("browser_"))];
  for (const name of hidden) {
    assert.ok(!names.includes(name), name);
    assert.ok(!names.includes(`desktop_${name}`), `desktop_${name}`);
  }
  const listed = names.filter((n) => n.startsWith("desktop_"));
  assert.deepEqual(listed.sort(), DESKTOP_TOOLS.map((t) => t.name).sort());
});

test("only one named window goes through", () => {
  assert.equal(windowOnly({ target: win }), false);
  assert.equal(windowOnly({ pid: 10, window_id: 20 }), false);
  assert.equal(windowOnly({ pid: 10, window_id: 20, scope: "window" }), false);
  assert.equal(windowOnly({ target: { kind: "desktop" } }), true);
  assert.equal(windowOnly({ target: { kind: "desktop", display_id: "primary" } }), true);
  assert.equal(windowOnly({ target: { x: 1, y: 2 } }), true);
  assert.equal(windowOnly({ target: { kind: "window", pid: 10 } }), true);
  assert.equal(windowOnly({ target: win, pid: 10 }), true);
  assert.equal(windowOnly({ target: win, window_id: 20 }), true);
  assert.equal(windowOnly({ target: win, scope: "window" }), true);
  assert.equal(windowOnly({ x: 1, y: 2 }), true);
  assert.equal(windowOnly({ pid: 10, x: 1, y: 2 }), true);
  assert.equal(windowOnly({ element_token: "s0000002a:11" }), true);
  assert.equal(windowOnly({ pid: 10, window_id: 20, scope: "desktop" }), true);
  assert.equal(windowOnly({ keys: ["ctrl", "c"], scope: "desktop" }), true);
  assert.equal(windowOnly({}), true);
  assert.equal(windowOnly({ target: { kind: "window", pid: 0, window_id: 20 } }), true);
  assert.equal(windowOnly({ target: { kind: "window", pid: 10, window_id: 0 } }), true);
  assert.equal(windowOnly({ pid: 0, window_id: 20 }), true);
});

test("an app launches only from the list desktop_list_apps returned", () => {
  const listed = [
    { name: "Notepad", bundle_id: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App", launch_path: String.raw`shell:appsFolder\Microsoft.WindowsNotepad_8wekyb3d8bbwe!App` },
    { name: "Paint.NET", bundle_id: null, launch_path: String.raw`"C:\Program Files\paint.net\paintdotnet.exe"` },
  ];
  assert.equal(launchAllowed({ aumid: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App" }, listed), true);
  assert.equal(launchAllowed({ bundle_id: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App", start_minimized: true }, listed), true);
  assert.equal(launchAllowed({ launch_path: String.raw`"C:\Program Files\paint.net\paintdotnet.exe"` }, listed), true);
  assert.equal(launchAllowed({ launch_path: String.raw`C:\Windows\System32\cmd.exe` }, listed), false);
  // Exactly the listed text: another case or slash is another path.
  for (const variant of [String.raw`"c:\program files\paint.net\paintdotnet.exe"`, `"C:/Program Files/paint.net/paintdotnet.exe"`,
    String.raw`C:\Program Files\paint.net\paintdotnet.exe`]) {
    assert.equal(launchAllowed({ launch_path: variant }, listed), false, variant);
  }
  assert.equal(launchAllowed({ bundle_id: "Notepad" }, listed), false);
  assert.equal(launchAllowed({ aumid: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App", launch_path: listed[1]!.launch_path }, listed), false);
  assert.equal(launchAllowed({ start_minimized: true }, listed), false);
  assert.equal(launchAllowed({ aumid: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App" }, []), false);
});

test("launch_app takes no path, name, arguments or addresses", async () => {
  const client = await inMemory(drive(fakeDesktop().desktop));
  const { tools } = await client.listTools();
  await client.close();
  const keys = Object.keys((tools.find((tool) => tool.name === "desktop_launch_app")!.inputSchema as { properties: object }).properties);
  for (const key of ["path", "name", "additional_arguments", "urls"]) assert.ok(!keys.includes(key), key);
  for (const key of ["aumid", "bundle_id", "launch_path", "start_minimized", "session"]) assert.ok(keys.includes(key), key);
});

const WINDOW_ONLY = "window_only: target a window from desktop_list_windows";

test("anything but one window is refused before the hub", async () => {
  const { runs, desktop } = fakeDesktop();
  const client = await inMemory(drive(desktop));
  const calls: Array<[string, Record<string, unknown>]> = [
    ["desktop_click", { target: { kind: "desktop" }, x: 1, y: 2 }],
    ["desktop_click", { x: 1, y: 2 }],
    ["desktop_click", { x: 1, y: 2, scope: "desktop" }],
    ["desktop_click", { target: win, pid: 10, x: 1, y: 2 }],
    ["desktop_hotkey", { keys: ["ctrl", "c"], scope: "desktop" }],
    ["desktop_type_text", { text: "hi" }],
    ["desktop_drag", { from_x: 0, from_y: 0, to_x: 5, to_y: 5, scope: "desktop" }],
    ["desktop_double_click", { pid: 10, x: 1, y: 2 }],
    ["desktop_right_click", { element_token: "s0000002a:11" }],
    ["desktop_set_value", { value: "a", window_id: 20 }],
  ];
  for (const [name, args] of calls) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.deepEqual(result.content, [{ type: "text", text: WINDOW_ONLY }], `${name} ${JSON.stringify(args)}`);
  }
  // A zero id fails the schema (ids are 1 or more), so the SDK refuses it with its own text.
  for (const args of [{ target: { kind: "window", pid: 0, window_id: 20 } }, { target: { kind: "window", pid: 10, window_id: 0 } }]) {
    const result = await client.callTool({ name: "desktop_click", arguments: { ...args, x: 1, y: 2 } });
    assert.equal(result.isError, true, JSON.stringify(args));
  }
  const zero = await client.callTool({ name: "desktop_window_state", arguments: { pid: 0, window_id: 20 } });
  assert.equal(zero.isError, true);
  await client.close();
  assert.deepEqual(runs, []);
});

test("foreground delivery is refused before the hub", async () => {
  const { runs, desktop } = fakeDesktop();
  const client = await inMemory(drive(desktop));
  const result = await client.callTool({ name: "desktop_click", arguments: { target: win, x: 1, y: 2, delivery_mode: "foreground" } });
  await client.close();
  assert.equal(result.isError, true);
  assert.deepEqual(result.content, [{ type: "text", text: "background_only: Lepons sends input in the background only; if the window ignores it, tell the user" }]);
  assert.deepEqual(runs, []);
});

test("reads and launches need no window; the rest pass with one", async () => {
  const { runs, desktop } = fakeDesktop();
  const client = await inMemory(drive(desktop));
  const calls: Array<[string, Record<string, unknown>]> = [
    ["desktop_list_apps", {}],
    ["desktop_list_windows", { app: "notepad" }],
    ["desktop_launch_app", { aumid: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App" }],
    ["desktop_window_state", { pid: 10, window_id: 20 }],
    ["desktop_click", { target: win, element_token: "s0000002a:11" }],
    ["desktop_double_click", { pid: 10, window_id: 20, x: 1, y: 2 }],
    ["desktop_set_value", { pid: 10, window_id: 20, value: "a", delivery_mode: "background" }],
  ];
  for (const [name, args] of calls) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, undefined, name);
  }
  await client.close();
  assert.deepEqual(runs.map((r) => r.tool), ["list_apps", "list_windows", "launch_app", "get_window_state", "click", "double_click", "set_value"]);
});

test("the session reaches the hub with the driver's tool name", async () => {
  const { runs, desktop } = fakeDesktop();
  const endpoint = await startMcpEndpoint(catalog, hub, {}, { nodeId: "local", aiSessions: () => ["local::a", "local::b"], desktop });
  try {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${endpoint.port}/`), {
      requestInit: { headers: { Authorization: `Bearer ${endpoint.token}`, "X-Lepons-Session": "local::a" } },
    }));
    const args = { target: win, x: 3, y: 4 };
    const result = await client.callTool({ name: "desktop_click", arguments: args });
    await client.close();
    assert.equal(result.isError, undefined);
    assert.deepEqual(runs, [{ key: "local::a", tool: "click", args }]);
  } finally {
    await endpoint.close();
  }
});

test("a hub error reaches the AI as a tool error", async () => {
  const { desktop } = fakeDesktop({ ok: false, error: "desktop_busy: another session is controlling the desktop; ask the user" });
  const client = await inMemory(drive(desktop));
  const result = await client.callTool({ name: "desktop_list_apps", arguments: {} });
  await client.close();
  assert.equal(result.isError, true);
  assert.deepEqual(result.content, [{ type: "text", text: "desktop_busy: another session is controlling the desktop; ask the user" }]);
});

test("no desktop hub, no desktop tools", async () => {
  const client = await inMemory({ nodeId: "local", aiSessions: () => ["local::a"] });
  const { tools } = await client.listTools();
  await client.close();
  assert.ok(!tools.some((tool) => tool.name.startsWith("desktop_")));
});
