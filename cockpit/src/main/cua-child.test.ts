import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

import { spawn } from "node:child_process";

import { childEnv, childIo, MAX_LINE, startCuaChild, type ChildIo } from "./cua-child.ts";

type Msg = { id?: number; method?: string; params?: { name?: string } };

/** A fake `cua-driver mcp`: records every stdin line, answers initialize itself, and leaves the rest to the test. */
function fake(answer: (m: Msg) => unknown = () => undefined) {
  const events = new EventEmitter();
  const io = {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 4242,
    once: (event: "exit", listener: (code: number | null) => void) => events.once(event, listener),
  } satisfies ChildIo;
  const seen: Msg[] = [];
  let buf = "";
  io.stdin.on("data", (d: Buffer) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const m = JSON.parse(buf.slice(0, i)) as Msg;
      buf = buf.slice(i + 1);
      seen.push(m);
      if (m.method === "initialize") reply(m.id!, { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "cua-driver", version: "0.73.3" } });
      else if (m.id !== undefined) { const r = answer(m); if (r !== undefined) reply(m.id, r); }
    }
  });
  const reply = (id: number, result: unknown) => io.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
  const kills: number[] = [];
  const killTree = async (pid: number) => { kills.push(pid); };
  const calls = () => seen.filter((m) => m.method === "tools/call");
  const tick = () => new Promise((r) => setImmediate(r));
  return { io, events, seen, calls, reply, kills, killTree, tick };
}

const text = (t: string) => ({ content: [{ type: "text", text: t }] });

test("initialize first, then calls one at a time in order", async () => {
  const f = fake();
  const child = await startCuaChild(() => f.io, f.killTree, { version: "9.9" });
  assert.equal(f.seen[0]!.method, "initialize");
  assert.deepEqual((f.seen[0] as { params: unknown }).params,
    { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "lepons", version: "9.9" } });
  assert.equal(f.seen[1]!.method, "notifications/initialized");
  assert.equal(f.seen[1]!.id, undefined);
  const a = child.call("list_apps", {}, 5000);
  const b = child.call("list_windows", { pid: 1 }, 5000);
  await f.tick();
  assert.deepEqual(f.calls().map((m) => m.params!.name), ["list_apps"]);
  f.reply(f.calls()[0]!.id!, text("apps"));
  assert.deepEqual(await a, { ok: true, content: [{ type: "text", text: "apps" }], isError: false });
  await f.tick();
  assert.deepEqual(f.calls().map((m) => m.params!.name), ["list_apps", "list_windows"]);
  assert.deepEqual(f.calls()[1]!.params, { name: "list_windows", arguments: { pid: 1 } });
  f.reply(f.calls()[1]!.id!, text("wins"));
  assert.deepEqual(await b, { ok: true, content: [{ type: "text", text: "wins" }], isError: false });
  assert.equal(child.alive, true);
});

test("replies split across chunks, two in one chunk, and log lines are all handled", async () => {
  const f = fake();
  const child = await startCuaChild(() => f.io, f.killTree);
  const a = child.call("a", {}, 5000);
  await f.tick();
  const idA = f.calls()[0]!.id!;
  f.io.stdout.write(`{"jsonrpc":"2.0","id":${idA},"res`);
  await f.tick();
  f.io.stdout.write('ult":{"content":[]}}\r\n');
  assert.deepEqual(await a, { ok: true, content: [], isError: false });

  const b = child.call("b", {}, 5000);
  const c = child.call("c", {}, 5000);
  await f.tick();
  const idB = f.calls()[1]!.id!;
  // A log line, a stray reply for an old id, then B's reply and the start of nothing else, all in one chunk.
  f.io.stdout.write(`INFO starting\n{"jsonrpc":"2.0","id":999,"result":{}}\n{"jsonrpc":"2.0","id":${idB},"result":${JSON.stringify(text("B"))}}\n`);
  assert.deepEqual(await b, { ok: true, content: [{ type: "text", text: "B" }], isError: false });
  await f.tick();
  const idC = f.calls()[2]!.id!;
  // C's reply and a notification in one chunk.
  f.io.stdout.write(`{"jsonrpc":"2.0","id":${idC},"result":${JSON.stringify(text("C"))}}\n{"jsonrpc":"2.0","method":"notifications/message"}\n`);
  assert.deepEqual(await c, { ok: true, content: [{ type: "text", text: "C" }], isError: false });
});

test("a line over the cap fails that call, and the next call still works", async () => {
  const f = fake();
  const child = await startCuaChild(() => f.io, f.killTree);
  const a = child.call("get_window_state", {}, 5000);
  await f.tick();
  f.io.stdout.write(`{"jsonrpc":"2.0","id":${f.calls()[0]!.id},"result":{"content":[{"type":"image","data":"`);
  const mb = "A".repeat(1024 * 1024);
  for (let n = 0; n <= MAX_LINE / mb.length; n++) f.io.stdout.write(mb);
  assert.deepEqual(await a, { ok: false, error: "too_large" });
  const b = child.call("b", {}, 5000);
  await f.tick();
  // The rest of the huge line, then B's reply.
  f.io.stdout.write(`${mb}","mimeType":"image/png"}]}}\n{"jsonrpc":"2.0","id":${f.calls()[1]!.id},"result":${JSON.stringify(text("B"))}}\n`);
  assert.deepEqual(await b, { ok: true, content: [{ type: "text", text: "B" }], isError: false });
  assert.equal(child.alive, true);
  assert.deepEqual(f.kills, []);
});

test("a tool error comes back as content with isError; only text and image pass", async () => {
  const f = fake((m) => m.params!.name === "click"
    ? { content: [{ type: "text", text: "no such window" }], isError: true }
    : { content: [{ type: "image", data: "iVBO", mimeType: "image/png" }, { type: "resource", resource: { uri: "file:///x" } }, { type: "text", text: 5 }] });
  const child = await startCuaChild(() => f.io, f.killTree);
  assert.deepEqual(await child.call("click", {}, 5000), { ok: true, content: [{ type: "text", text: "no such window" }], isError: true });
  assert.deepEqual(await child.call("shot", {}, 5000), { ok: true, content: [{ type: "image", data: "iVBO", mimeType: "image/png" }], isError: false });
});

test("structuredContent comes back beside the content, untouched", async () => {
  const apps = { apps: [{ pid: 0, name: "Notepad", running: false, active: false, launch_path: "shell:appsFolder\\Np!App" }] };
  const f = fake((m) => (m.params!.name === "list_apps" ? { ...text("Found 1 app(s)"), structuredContent: apps } : text("clicked")));
  const child = await startCuaChild(() => f.io, f.killTree);
  assert.deepEqual(await child.call("list_apps", {}, 5000), { ok: true, content: [{ type: "text", text: "Found 1 app(s)" }], isError: false, structured: apps });
  assert.deepEqual(await child.call("click", {}, 5000), { ok: true, content: [{ type: "text", text: "clicked" }], isError: false });
});

test("a JSON-RPC error is a tool error the AI can read", async () => {
  const f = fake();
  const child = await startCuaChild(() => f.io, f.killTree);
  const a = child.call("nope", {}, 5000);
  await f.tick();
  f.io.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: f.calls()[0]!.id, error: { code: -32602, message: "unknown tool nope" } }) + "\n");
  assert.deepEqual(await a, { ok: true, content: [{ type: "text", text: "unknown tool nope" }], isError: true });
});

test("kill: the running call is stopped, queued calls never reach stdin", async () => {
  const f = fake();
  const child = await startCuaChild(() => f.io, f.killTree);
  const a = child.call("A", {}, 5000);
  const b = child.call("B", {}, 5000);
  await f.tick();
  await child.kill();
  assert.deepEqual(await a, { ok: false, error: "stopped" });
  assert.deepEqual(await b, { ok: false, error: "stopped" });
  await f.tick();
  assert.deepEqual(f.calls().map((m) => m.params!.name), ["A"]);
  assert.deepEqual(f.kills, [4242]);
  assert.equal(child.alive, false);
  await child.kill();
  f.events.emit("exit", 1);
  assert.deepEqual(f.kills, [4242]);
  assert.deepEqual(await child.call("C", {}, 5000), { ok: false, error: "stopped" });
});

test("timeout kills and says so", async () => {
  const f = fake();
  const child = await startCuaChild(() => f.io, f.killTree);
  const a = child.call("drag", {}, 50);
  const b = child.call("click", {}, 5000);
  assert.deepEqual(await a, { ok: false, error: "timeout" });
  assert.deepEqual(f.kills, [4242]);
  assert.deepEqual(await b, { ok: false, error: "stopped" });
  assert.equal(child.alive, false);
});

test("the child dying mid-call is exited with its last stderr line", async () => {
  const f = fake();
  const child = await startCuaChild(() => f.io, f.killTree);
  const a = child.call("A", {}, 5000);
  const b = child.call("B", {}, 5000);
  await f.tick();
  f.io.stderr.write("boom\nlast words\n");
  await f.tick();
  f.events.emit("exit", 3);
  assert.deepEqual(await a, { ok: false, error: "exited", detail: "last words" });
  assert.deepEqual(await b, { ok: false, error: "exited", detail: "last words" });
  assert.equal(child.alive, false);
  assert.deepEqual(f.kills, []);
});

test("a child that dies or stays silent before initialize rejects the start", async () => {
  const dead = fake();
  dead.io.stdin.removeAllListeners("data");
  const started = startCuaChild(() => dead.io, dead.killTree);
  dead.io.stderr.write("cannot start\n");
  await dead.tick();
  dead.events.emit("exit", 1);
  await assert.rejects(started, /exited: cannot start/);

  const mute = fake();
  mute.io.stdin.removeAllListeners("data");
  await assert.rejects(startCuaChild(() => mute.io, mute.killTree, { initTimeoutMs: 30 }), /timeout/);
  assert.deepEqual(mute.kills, [4242]);
});

test("requests from the child are answered: ping with {}, anything else Method not found", async () => {
  const f = fake();
  await startCuaChild(() => f.io, f.killTree);
  f.io.stdout.write('{"jsonrpc":"2.0","id":"p1","method":"ping"}\n{"jsonrpc":"2.0","id":7,"method":"roots/list","params":{}}\n');
  await f.tick();
  await f.tick();
  const answers = f.seen.filter((m) => m.method === undefined);
  assert.deepEqual(answers, [
    { jsonrpc: "2.0", id: "p1", result: {} },
    { jsonrpc: "2.0", id: 7, error: { code: -32601, message: "Method not found" } },
  ] as unknown[]);
});

test("a real child that replies and exits at once: the reply is not lost", async () => {
  // A 1 MB reply flushed, then exit: Node's "exit" can come before stdout is read; "close" cannot.
  const script = `let b = ""; process.stdin.on("data", (d) => { b += d; let i; while ((i = b.indexOf("\\n")) >= 0) {
    const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1);
    if (m.method === "initialize") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: {} }) + "\\n");
    if (m.method === "tools/call") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "x".repeat(1 << 20) }] } }) + "\\n", () => process.exit(0));
  } });`;
  const child = await startCuaChild(() => childIo(spawn(process.execPath, ["-e", script], { stdio: "pipe", windowsHide: true })), async () => {});
  const r = await child.call("bye", {}, 10_000);
  assert.equal(r.ok && r.content[0]?.type === "text" && r.content[0].text.length, 1 << 20);
});

test("childEnv drops CUA_DRIVER_* and sets standard mode", () => {
  const env = childEnv({ PATH: "p", CUA_DRIVER_PERMISSION_MODE: "unrestricted", CUA_DRIVER_POLICY_FILE: "x" });
  assert.equal(env.CUA_DRIVER_PERMISSION_MODE, "standard");
  assert.equal(env.CUA_DRIVER_POLICY_FILE, undefined);
  assert.equal(env.PATH, "p");
});

test("childEnv passes only the few system variables, whatever their case", () => {
  const env = childEnv({
    Path: "p", SystemRoot: "C:\\Windows", TEMP: "t", TMP: "t2", USERPROFILE: "u", LOCALAPPDATA: "l", APPDATA: "a",
    GITHUB_TOKEN: "secret", ANTHROPIC_API_KEY: "secret", HOME: "h",
  });
  assert.deepEqual(env, {
    PATH: "p", SystemRoot: "C:\\Windows", TEMP: "t", TMP: "t2", USERPROFILE: "u", LOCALAPPDATA: "l", APPDATA: "a",
    CUA_DRIVER_RS_UPDATE_CHECK: "false", CUA_DRIVER_RS_TELEMETRY_ENABLED: "false", CUA_DRIVER_PERMISSION_MODE: "standard",
  });
});
