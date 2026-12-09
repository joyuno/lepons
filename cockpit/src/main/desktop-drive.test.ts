import { test } from "node:test";
import assert from "node:assert/strict";

import type { CallResult, CuaChild } from "./cua-child.ts";
import { createDesktopHub, DESKTOP_TIMEOUT_MS, type DesktopBarState } from "./desktop-drive.ts";
import type { ToolGate } from "./tool-gate.ts";

const BUSY = "desktop_busy: another session is controlling the desktop; ask the user";
const BROKEN = "desktop_broken: ask the user to turn desktop control off and on in Lepons settings";
const WINDOW_ONLY = "window_only: target a window from desktop_list_windows";
const NOT_LISTED = "not_listed: launch only an app that desktop_list_apps returned; call it first";
const WIN = { target: { kind: "window", pid: 10, window_id: 20 } };
const tick = () => new Promise((r) => setImmediate(r));
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const text = (t: string): CallResult => ({ ok: true, content: [{ type: "text", text: t }], isError: false });

/** A hub over a fake gate, exe check, child and release; `reply` answers every child call. */
function setup(opts: { allow?: boolean; exe?: { ok: true; path: string } | { ok: false; error: string }; own?: number[] } = {}) {
  const f = {
    enabled: true,
    gateChecks: 0,
    starts: [] as string[],
    exeChecks: 0,
    kills: 0,
    releases: 0,
    order: [] as string[],
    calls: [] as Array<[string, Record<string, unknown>, number]>,
    bars: [] as Array<DesktopBarState | undefined>,
    stops: [] as Array<[string, string, boolean | undefined]>,
    reply: (_name: string, _args: Record<string, unknown>): Promise<CallResult> => Promise.resolve(text("done")),
    /** Set to hold the next exe check, start or release until the test lets it go. */
    exeGate: undefined as Promise<unknown> | undefined,
    startGate: undefined as Promise<unknown> | undefined,
    releaseGate: undefined as Promise<unknown> | undefined,
    /** Ends the last child on its own, as a crash would: no kill. */
    die: () => undefined as void,
    /** Set to make the next kill throw. */
    killError: undefined as Error | undefined,
  };
  const child = (): CuaChild => {
    let alive = true;
    f.die = () => { alive = false; };
    return {
      call: (name, args, ms) => { f.calls.push([name, args, ms]); return f.reply(name, args); },
      kill: async () => {
        f.kills++;
        f.order.push("kill");
        alive = false;
        const error = f.killError;
        f.killError = undefined;
        if (error) throw error;
      },
      get alive() { return alive; },
    };
  };
  const gate: ToolGate = {
    check: async () => (f.gateChecks++, opts.allow === false ? { ok: false, error: "refused: the user declined this desktop control request" } : { ok: true }),
    stop: (kind, key, mark) => void f.stops.push([kind, key, mark]),
    endSession: () => undefined,
    forget: () => undefined,
    always: () => false,
  };
  const hub = createDesktopHub({
    gate,
    enabled: () => f.enabled,
    exe: async () => { f.exeChecks++; await f.exeGate; return opts.exe ?? { ok: true, path: "C:/cua/cua-driver.exe" }; },
    start: async (exe) => { f.starts.push(exe); f.order.push("start"); await f.startGate; return child(); },
    release: async () => { f.releases++; await f.releaseGate; f.order.push("release"); return []; },
    bar: (state) => { f.bars.push(state && structuredClone(state)); if (!state) f.order.push("hide"); },
    who: (key) => `${key}의 Claude`,
    ownPids: () => new Set(opts.own ?? []),
    now: () => 1000,
  });
  return { f, hub };
}

test("no approval: no exe check, no child, no bar", async () => {
  const { f, hub } = setup({ allow: false });
  assert.deepEqual(await hub.run("local::a", "click", WIN), { ok: false, error: "refused: the user declined this desktop control request" });
  assert.equal(f.exeChecks, 0);
  assert.equal(f.starts.length, 0);
  assert.equal(f.bars.length, 0);
});

test("feature off or exe changed: never started", async () => {
  const { f, hub } = setup({ exe: { ok: false, error: BROKEN } });
  assert.deepEqual(await hub.run("local::a", "click", WIN), { ok: false, error: BROKEN });
  assert.equal(f.starts.length, 0);
  assert.equal(f.bars.length, 0);
  // Nothing holds the desktop after a call that never started a child.
  const other = setup({ exe: { ok: false, error: BROKEN } });
  await other.hub.run("local::a", "click", WIN);
  assert.notEqual((await other.hub.run("local::b", "click", WIN) as { error?: string }).error, BUSY);
});

test("first approved call starts one child and shows the bar; the result passes through", async () => {
  const { f, hub } = setup();
  f.reply = async () => ({ ok: true, content: [{ type: "text", text: "clicked" }, { type: "image", data: "AA", mimeType: "image/png" }], isError: false });
  assert.deepEqual(await hub.run("local::a", "click", WIN),
    { ok: true, content: [{ type: "text", text: "clicked" }, { type: "image", data: "AA", mimeType: "image/png" }] });
  await hub.run("local::a", "click", WIN);
  assert.deepEqual(f.starts, ["C:/cua/cua-driver.exe"]);
  assert.equal(f.exeChecks, 1);
  assert.deepEqual(f.calls[0], ["click", WIN, DESKTOP_TIMEOUT_MS]);
  assert.equal(f.bars[0]!.key, "local::a");
  assert.equal(f.bars[0]!.who, "local::a의 Claude");
  assert.equal(f.bars[0]!.last, "click");
  assert.deepEqual(f.bars[0]!.recent[0], { at: 1000, tool: "click", what: "" });
});

test("the driver's own error goes to the AI as an error", async () => {
  const { f, hub } = setup();
  f.reply = async () => ({ ok: true, content: [{ type: "text", text: "UIPI: target hwnd 0x1 is at High integrity" }], isError: true });
  assert.deepEqual(await hub.run("local::a", "click", WIN), { ok: false, error: "UIPI: target hwnd 0x1 is at High integrity" });
});

test("one session at a time", async () => {
  const { f, hub } = setup();
  await hub.run("local::a", "click", WIN);
  assert.deepEqual(await hub.run("local::b", "click", WIN), { ok: false, error: BUSY });
  await hub.stop();
  assert.equal((await hub.run("local::b", "click", WIN)).ok, true);
  assert.equal(f.starts.length, 2);
});

test("stop: running and queued calls end, the child is killed once, keys released once, gate told", async () => {
  const { f, hub } = setup();
  f.reply = () => new Promise<CallResult>(() => undefined);
  const a1 = hub.run("local::a", "click", WIN);
  await tick();
  const a2 = hub.run("local::a", "click", WIN);
  await tick();
  assert.equal(f.calls.length, 1);
  await hub.stop();
  assert.deepEqual(await a1, { ok: false, error: "stopped_by_user" });
  assert.deepEqual(await a2, { ok: false, error: "stopped_by_user" });
  assert.equal(f.calls.length, 1, "the queued call never reached the child");
  assert.equal(f.kills, 1);
  assert.equal(f.releases, 1);
  assert.deepEqual(f.order, ["start", "kill", "hide", "release"]);
  // A call in flight reports the stop itself.
  assert.deepEqual(f.stops, [["desktop", "local::a", false]]);
  assert.equal(f.bars.at(-1), undefined);
});

test("stop with no call running: the gate refuses the next one", async () => {
  const { f, hub } = setup();
  await hub.run("local::a", "click", WIN);
  await hub.stop();
  assert.deepEqual(f.stops, [["desktop", "local::a", true]]);
});

test("timeout: killed and released, approval kept", async () => {
  const { f, hub } = setup();
  f.reply = async () => ({ ok: false, error: "timeout" });
  assert.deepEqual(await hub.run("local::a", "click", WIN), { ok: false, error: "desktop_timeout: the action took too long and was stopped" });
  assert.equal(f.releases, 1);
  assert.deepEqual(f.order, ["start", "kill", "hide", "release"]);
  assert.equal(f.stops.length, 0);
  assert.equal(f.bars.at(-1), undefined);
  f.reply = async () => text("ok");
  assert.equal((await hub.run("local::a", "click", WIN)).ok, true);
  assert.equal(f.starts.length, 2);
  // With no child left and no call running, the desktop is free; the new holder's bar starts empty.
  f.reply = async () => ({ ok: false, error: "timeout" });
  await hub.run("local::a", "click", WIN);
  f.reply = async () => text("ok");
  assert.equal((await hub.run("local::b", "scroll", WIN)).ok, true);
  assert.deepEqual(f.bars.at(-1)!.recent.map((r) => r.tool), ["scroll"]);
});

test("the child dying is driver_exited, and the next call starts again", async () => {
  const { f, hub } = setup();
  f.reply = async () => ({ ok: false, error: "exited", detail: "x" });
  assert.deepEqual(await hub.run("local::a", "click", WIN), { ok: false, error: "driver_exited: x" });
  f.reply = async () => text("ok");
  assert.equal((await hub.run("local::a", "click", WIN)).ok, true);
  assert.equal(f.starts.length, 2);
});

test("a reply over the line cap is a clear error and the child keeps going", async () => {
  const { f, hub } = setup();
  f.reply = async () => ({ ok: false, error: "too_large" });
  assert.deepEqual(await hub.run("local::a", "get_window_state", { pid: 10, window_id: 20 }),
    { ok: false, error: "desktop_too_large: the result was too big; read a smaller part of the window" });
  assert.equal(f.kills, 0);
  f.reply = async () => text("ok");
  await hub.run("local::a", "click", WIN);
  assert.equal(f.starts.length, 1);
});

test("typed text is never kept, only its length", async () => {
  const { f, hub } = setup();
  f.reply = async (name) => (name !== "set_value" ? text("typed") : { ok: true, content: [{ type: "text", text: "could not set secret" }], isError: true });
  await hub.run("local::a", "get_window_state", { pid: 10, window_id: 20 });
  await hub.run("local::a", "type_text", { ...WIN, text: "secret" });
  assert.equal(f.bars.at(-1)!.recent[0]!.what, "type_text · 6자");
  assert.equal(f.bars.at(-1)!.last, "type_text · 6자");
  const failed = await hub.run("local::a", "set_value", { pid: 10, window_id: 20, element_token: "s0000002a:3", value: "secret" });
  // The driver's whole text goes: it may quote the value in any form.
  assert.deepEqual(failed, { ok: false, error: "set_value · 6자 failed" });
  f.reply = async () => ({ ok: true, content: [{ type: "text", text: "no key S" }], isError: true });
  assert.deepEqual(await hub.run("local::a", "press_key", { ...WIN, key: "s" }), { ok: false, error: "press_key · 1자 failed" });
  f.reply = async () => text("ok");
  await hub.run("local::a", "press_key", { ...WIN, key: "s" });
  await hub.run("local::a", "press_key", { ...WIN, key: "return" });
  assert.equal(f.bars.at(-1)!.recent[1]!.what, "press_key · 1자");
  assert.equal(f.bars.at(-1)!.recent[0]!.what, "return");
  assert.ok(!JSON.stringify(f.bars).includes("secret"));
});

test("session end and turning off kill the child", async () => {
  const { f, hub } = setup();
  await hub.run("local::a", "click", WIN);
  await hub.endSession("local::b");
  assert.equal(f.kills, 0);
  await hub.endSession("local::a");
  assert.equal(f.kills, 1);
  assert.equal(f.bars.at(-1), undefined);
  assert.equal(f.stops.length, 0);
  assert.equal((await hub.run("local::b", "click", WIN)).ok, true);
  await hub.off();
  assert.equal(f.kills, 2);
  assert.equal(f.bars.at(-1), undefined);
});

test("launch only an app the session's last list returned", async () => {
  const { f, hub } = setup();
  const apps = { apps: [{ pid: 0, name: "Notepad", running: false, active: false, bundle_id: "Np!App", launch_path: "shell:appsFolder\\Np!App" }] };
  assert.deepEqual(await hub.run("local::a", "launch_app", { bundle_id: "Np!App" }), { ok: false, error: NOT_LISTED });
  f.reply = async (name) => (name === "list_apps" ? { ok: true, content: [{ type: "text", text: "Found 1 app(s)" }], isError: false, structured: apps } : text("launched"));
  await hub.run("local::a", "list_apps", {});
  assert.equal((await hub.run("local::a", "launch_app", { bundle_id: "Np!App" })).ok, true);
  assert.deepEqual(await hub.run("local::a", "launch_app", { launch_path: "C:\\Windows\\System32\\cmd.exe" }), { ok: false, error: NOT_LISTED });
  assert.deepEqual(f.calls.map((c) => c[0]), ["list_apps", "launch_app"]);
  // Stop forgets the list.
  await hub.stop();
  await hub.run("local::a", "click", WIN);
  assert.deepEqual(await hub.run("local::a", "launch_app", { bundle_id: "Np!App" }), { ok: false, error: NOT_LISTED });
});

test("an element_token acts only on the window the last read named", async () => {
  const { f, hub } = setup();
  const token = { element_token: "s0000002a:3" };
  assert.deepEqual(await hub.run("local::a", "click", { ...WIN, ...token }), { ok: false, error: WINDOW_ONLY });
  await hub.run("local::a", "get_window_state", { pid: 10, window_id: 20 });
  assert.equal((await hub.run("local::a", "click", { ...WIN, ...token })).ok, true);
  assert.equal((await hub.run("local::a", "set_value", { pid: 10, window_id: 20, ...token, value: "x" })).ok, true);
  assert.deepEqual(await hub.run("local::a", "click", { target: { kind: "window", pid: 10, window_id: 21 }, ...token }), { ok: false, error: WINDOW_ONLY });
  assert.deepEqual(await hub.run("local::a", "right_click", { pid: 11, window_id: 20, ...token }), { ok: false, error: WINDOW_ONLY });
  // Without a token, pixels on another window go through (the driver checks its own screenshot).
  assert.equal((await hub.run("local::a", "click", { target: { kind: "window", pid: 10, window_id: 21 }, x: 1, y: 2 })).ok, true);
  assert.equal(f.calls.filter((c) => c[0] === "click").length, 2);
});

test("list_apps and list_windows: the AI sees the driver's data, only the fields it needs", async () => {
  const { f, hub } = setup();
  const apps = { apps: [{ pid: 0, name: "Notepad", running: false, active: false, kind: "uwp", last_used: "2026-12-01T00:00:00Z", bundle_id: "Np!App", launch_path: "shell:appsFolder\\Np!App" }] };
  const windows = { windows: [{ window_id: 20, pid: 10, app_name: "Notepad", title: "a.txt", bounds: { x: 0, y: 0, width: 9, height: 9 }, is_on_screen: true, z_index: 3 }] };
  f.reply = async (name) => ({ ok: true, content: [{ type: "text", text: "Found 1" }], isError: false, structured: name === "list_apps" ? apps : windows });
  // The driver's own summary is left out: its counts include Lepons's windows, which the list does not.
  assert.deepEqual(await hub.run("local::a", "list_apps", {}), { ok: true, content: [
    { type: "text", text: JSON.stringify({ apps: [{ name: "Notepad", bundle_id: "Np!App", launch_path: "shell:appsFolder\\Np!App" }] }) }] });
  assert.deepEqual(await hub.run("local::a", "list_windows", {}), { ok: true, content: [
    { type: "text", text: JSON.stringify({ windows: [{ app_name: "Notepad", pid: 10, window_id: 20, title: "a.txt" }] }) }] });
  // Other tools' structured data stays out.
  assert.deepEqual(await hub.run("local::a", "click", WIN), { ok: true, content: [{ type: "text", text: "Found 1" }] });
});

test("a finished call's result is not kept alive by the hub", async () => {
  const v8 = await import("node:v8");
  const vm = await import("node:vm");
  v8.setFlagsFromString("--expose-gc");
  const gc = vm.runInNewContext("gc") as () => void;
  const { f, hub } = setup();
  let ref: WeakRef<object> | undefined;
  f.reply = async () => {
    const shot = { ok: true as const, content: [{ type: "image" as const, data: "A".repeat(1 << 20), mimeType: "image/png" }], isError: false };
    ref = new WeakRef(shot.content);
    return shot;
  };
  await hub.run("local::a", "get_window_state", { pid: 10, window_id: 20 });
  for (let i = 0; i < 3; i++) { await tick(); gc(); }
  assert.equal(ref!.deref(), undefined);
});

test("a new child waits until the old one's keys are released", async () => {
  const { f, hub } = setup();
  await hub.run("local::a", "click", WIN);
  const release = deferred<void>();
  f.releaseGate = release.promise;
  const stopping = hub.stop();
  const b = hub.run("local::b", "click", WIN);
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(f.starts.length, 1, "no start while release runs");
  release.resolve();
  await stopping;
  assert.equal((await b).ok, true);
  assert.deepEqual(f.order, ["start", "kill", "hide", "release", "start"]);
});

test("stop while the exe check or the start is pending: stopped, no call", async () => {
  const { f, hub } = setup();
  const exe = deferred<void>();
  f.exeGate = exe.promise;
  const a = hub.run("local::a", "click", WIN);
  await tick();
  await hub.stop();
  exe.resolve();
  assert.deepEqual(await a, { ok: false, error: "stopped_by_user" });
  assert.equal(f.starts.length, 0);

  f.exeGate = undefined;
  const start = deferred<void>();
  f.startGate = start.promise;
  const b = hub.run("local::a", "click", WIN);
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(f.starts.length, 1);
  await hub.stop();
  start.resolve();
  assert.deepEqual(await b, { ok: false, error: "stopped_by_user" });
  assert.equal(f.kills, 1);
  assert.equal(f.calls.length, 0);
});

test("turned off (or turning off, or installing): desktop_off before any question, exe check or start", async () => {
  const { f, hub } = setup();
  f.enabled = false;
  assert.deepEqual(await hub.run("local::a", "click", WIN), { ok: false, error: "desktop_off: ask the user to turn on desktop control in Lepons settings" });
  assert.equal(f.gateChecks, 0);
  assert.equal(f.exeChecks, 0);
  assert.equal(f.starts.length, 0);
});

test("off waits for a key release still under way, even with no session holding the desktop", async () => {
  const { f, hub } = setup();
  await hub.run("local::a", "click", WIN);
  const release = deferred<void>();
  f.releaseGate = release.promise;
  // A stop pressed just before quitting: the desktop is free at once, its release is not done.
  void hub.stop();
  let done = false;
  const off = hub.off().then(() => { done = true; });
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(done, false);
  release.resolve();
  await off;
  assert.deepEqual(f.order.slice(-3), ["kill", "hide", "release"]);
});

test("a child that died while idle: its bar goes and keys are released before the next one starts", async () => {
  const { f, hub } = setup();
  await hub.run("local::a", "click", WIN);
  f.die();
  assert.equal((await hub.run("local::a", "click", WIN)).ok, true);
  assert.deepEqual(f.order, ["start", "kill", "hide", "release", "start"]);
  assert.equal(f.calls.length, 2);
});

test("a kill that throws still hides the bar and releases the keys", async () => {
  const { f, hub } = setup();
  await hub.run("local::a", "click", WIN);
  f.killError = new Error("access denied");
  await hub.endSession("local::a");
  assert.deepEqual(f.order, ["start", "kill", "hide", "release"]);
});

// Lepons's own windows (main window, approval dialogs, settings, other sessions' terminals) are never a target.
test("Lepons's own processes: refused as window_only and left out of the lists", async () => {
  const { f, hub } = setup({ own: [10, 11] });
  assert.deepEqual(await hub.run("local::a", "click", WIN), { ok: false, error: WINDOW_ONLY });
  assert.deepEqual(await hub.run("local::a", "get_window_state", { pid: 11, window_id: 5 }), { ok: false, error: WINDOW_ONLY });
  assert.deepEqual(await hub.run("local::a", "right_click", { pid: 10, window_id: 20, x: 1, y: 1 }), { ok: false, error: WINDOW_ONLY });
  assert.deepEqual(f.calls, []);
  const lepons = String.raw`C:\Lepons\Lepons.exe`;
  const notepad = String.raw`shell:appsFolder\Np!App`;
  const apps = { apps: [
    { pid: 10, name: "Lepons", bundle_id: null, launch_path: lepons },
    { pid: 0, name: "Notepad", bundle_id: "Np!App", launch_path: notepad },
  ] };
  const windows = { windows: [
    { window_id: 20, pid: 10, app_name: "Lepons", title: "Lepons" },
    { window_id: 21, pid: 11, app_name: "Lepons", title: "Settings" },
    { window_id: 30, pid: 30, app_name: "Notepad", title: "a.txt" },
  ] };
  // The driver's summary counts Lepons too: only Lepons's own list reaches the AI.
  f.reply = async (name) => ({ ok: true, content: [{ type: "text", text: "Found 3 window(s) across 2 app(s)" }], isError: false,
    structured: name === "list_apps" ? apps : windows });
  assert.deepEqual(await hub.run("local::a", "list_windows", {}), { ok: true, content: [
    { type: "text", text: JSON.stringify({ windows: [{ app_name: "Notepad", pid: 30, window_id: 30, title: "a.txt" }] }) }] });
  assert.deepEqual(await hub.run("local::a", "list_apps", {}), { ok: true, content: [
    { type: "text", text: JSON.stringify({ apps: [{ name: "Notepad", bundle_id: "Np!App", launch_path: notepad }] }) }] });
  // Nor launched from the list: Lepons's row was never listed.
  assert.deepEqual(await hub.run("local::a", "launch_app", { launch_path: lepons }), { ok: false, error: NOT_LISTED });
});
