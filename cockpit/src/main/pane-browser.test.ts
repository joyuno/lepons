// pane-browser.ts against a fake "electron": the hub's Drive (CDP, capture, detach, band) and guest input.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import type { Drive, TabInfo } from "./browser-drive.ts";

const handlers = new Map<string, (...args: unknown[]) => unknown>();
const sent: unknown[][] = [];
const sessions = new Map<string, EventEmitter>();
const guests = new Map<number, Guest>();
/** The pixels a picture was made a JPEG from, and the picture they came from. */
let flat: number[] = [];
let toFlat: Image | undefined;
const fake = {
  app: { getPath: () => tmpdir(), on() {}, once() {} },
  dialog: {},
  nativeImage: { createFromBitmap: (pixels: Buffer) => ((flat = [...pixels]), toFlat) },
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => void handlers.set(channel, fn) },
  session: {
    fromPartition(partition: string) {
      let s = sessions.get(partition);
      if (!s) sessions.set(partition, (s = Object.assign(new EventEmitter(), { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, protocol: { handle() {} } })));
      return s;
    },
  },
  webContents: { fromId: (id: number) => guests.get(id), getAllWebContents: () => [...guests.values()] },
};
(globalThis as Record<string, unknown>).fakeElectron = fake;
registerHooks({
  resolve: (specifier, context, next) => specifier === "electron"
    ? { url: `data:text/javascript,const f = globalThis.fakeElectron; export const { app, dialog, ipcMain, nativeImage, session, webContents } = f;`, shortCircuit: true }
    : next(specifier, context),
});
const { registerPaneBrowser } = await import("./pane-browser.ts");
const { channels } = await import("../shared/ipc.ts");
const { partitionFor } = await import("../shared/web-url.ts");

type Image = { isEmpty(): boolean; getSize(): { width: number; height: number }; resize(o: { width: number; height: number }): Image; toJPEG(q: number): Buffer; toBitmap(): Buffer };
/** A captured picture: its JPEG is `bytes(quality)` long, and it remembers what it was resized to. */
function image(width: number, height: number, bytes: (quality: number) => number = () => 10): Image & { resized?: { width: number; height: number } } {
  const img: Image & { resized?: { width: number; height: number } } = {
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    resize: (o) => Object.assign(image(o.width, o.height, bytes), { resized: o }),
    toJPEG: (q) => Buffer.alloc(bytes(q), q),
    // One see-through pixel, one half see-through black, one solid.
    toBitmap: () => ((toFlat = img), Buffer.from([0, 0, 0, 0, 0, 0, 0, 128, 10, 20, 30, 255])),
  };
  return img;
}

class Guest extends EventEmitter {
  devtools = false;
  attached = false;
  commands: Array<[string, unknown]> = [];
  shot: Promise<Image> = Promise.resolve(image(10, 10));
  clips: unknown[] = [];
  readonly debugger = {
    isAttached: () => this.attached,
    attach: (version: string) => { assert.equal(version, "1.3"); this.attached = true; },
    detach: () => { this.attached = false; },
    sendCommand: async (method: string, params?: unknown) => { this.commands.push([method, params]); return { method }; },
  };
  readonly hostWebContents = { id: 1 };
  readonly id: number;
  readonly session: EventEmitter;
  constructor(id: number, session: EventEmitter) {
    super();
    this.id = id;
    this.session = session;
  }
  isDestroyed() { return false; }
  getType() { return "webview"; }
  isDevToolsOpened() { return this.devtools; }
  getZoomFactor() { return 1; }
  capturePage(clip?: unknown) { this.clips.push(clip); return this.shot; }
  setWindowOpenHandler() {}
  setWebRTCIPHandlingPolicy() {}
  sentKeys: Array<{ type: string; keyCode: string }> = [];
  onSend: (event: { type: string }) => void = () => undefined;
  sendInputEvent(event: { type: string; keyCode: string }) { this.sentKeys.push(event); this.onSend(event); }
  inserted = "";
  async insertText(text: string) { this.inserted += text; }
}

const pane = registerPaneBrowser({
  mainWindow: () => ({ isDestroyed: () => false, webContents: { id: 1, send: (...args: unknown[]) => void sent.push(args) } }) as never,
  node: (id) => ({ id, kind: "local" }) as never,
  ensureKeyReady: async () => ({ ok: true }),
  sshOptions: () => { throw new Error("unused"); },
  zoom() {},
  fileRequest: async () => new Response(null),
});
await handlers.get(channels.webRoute)!({}, "local");
await handlers.get(channels.webRoute)!({}, "mac");
let nextId = 10;
function guest(nodeId = "local"): Guest {
  const g = new Guest(++nextId, fake.session.fromPartition(partitionFor(nodeId)));
  guests.set(g.id, g);
  pane.guestCreated(g as never);
  return g;
}

const info = (tab: string, contentsId: number, nodeId = "local"): TabInfo =>
  ({ tab, contentsId, title: "", url: "https://x.test/", nodeId, project: `${nodeId}::/p`, active: true });
const inputs: Array<[string, string]> = [];
const closedTabs: string[] = [];
let listed: TabInfo[] = [];
const drive: Drive = pane.drive({
  tabs: async () => listed,
  open: async (_project, _url, _newTab, tab) => info(tab ?? "web-new", 999),
  close: async () => undefined,
  typing: async () => false,
  sharpen: async () => undefined,
}, () => ({ userInput: (tab, kind) => void inputs.push([tab, kind]), closed: (tab) => void closedTabs.push(tab) }));

test("cdp attaches once with focus emulation, and refuses while DevTools is open", async () => {
  const g = guest();
  assert.deepEqual(await drive.cdp(g.id, "Page.getFrameTree"), { method: "Page.getFrameTree" });
  await drive.cdp(g.id, "Runtime.evaluate", { expression: "1" });
  assert.deepEqual(g.commands, [
    ["Emulation.setFocusEmulationEnabled", { enabled: true }], ["Page.getFrameTree", undefined], ["Runtime.evaluate", { expression: "1" }],
  ]);
  g.devtools = true;
  await assert.rejects(drive.cdp(g.id, "Page.getFrameTree"), (err: unknown) => (err as { devtools?: boolean }).devtools === true);
  await assert.rejects(drive.cdp(12345, "Page.getFrameTree"), "not one of our guests");
});

test("capture shrinks to 1920, drops to quality 60 over 1 MB, and gives up after 3 s", async () => {
  const g = guest();
  g.shot = Promise.resolve(image(3840, 2160, (q) => (q === 80 ? 2 << 20 : 300_000)));
  const shot = await drive.capture(g.id, { x: 1, y: 2, width: 3, height: 4 });
  assert.equal(shot?.width, 3840);
  assert.equal(shot?.height, 2160);
  assert.equal(shot?.jpeg.length, 300_000);
  assert.equal(shot?.jpeg[0], 60);
  assert.deepEqual(flat, [255, 255, 255, 255, 127, 127, 127, 255, 10, 20, 30, 255], "white behind a page with no background");
  assert.deepEqual(g.clips, [{ x: 1, y: 2, width: 3, height: 4 }]);

  g.shot = Promise.resolve(image(800, 600));
  assert.equal((await drive.capture(g.id))?.jpeg[0], 80);

  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    g.shot = new Promise(() => undefined); // a hidden tab: capturePage never answers (spike A)
    const hung = drive.capture(g.id);
    mock.timers.tick(3000);
    assert.equal(await hung, undefined);
  } finally {
    mock.timers.reset();
  }
});

test("guest input, detach and the guest's end reach the hub under the renderer's tab id", async () => {
  const g = guest();
  const other = guest("mac");
  listed = [info("web-3", g.id), info("web-4", other.id)];
  const tabs = await drive.tabs("local::/p");
  assert.deepEqual(tabs.map((t) => t.contentsId), [g.id, undefined], "a guest on another PC's partition is not that tab's");

  g.emit("before-mouse-event", {}, { type: "mouseMove" });
  g.emit("before-mouse-event", {}, { type: "mouseDown" });
  g.emit("before-input-event", { preventDefault() {} }, { type: "keyUp", key: "a" });
  g.emit("before-input-event", { preventDefault() {} }, { type: "keyDown", key: "a" });
  assert.deepEqual(inputs, [["web-3", "mouse"], ["web-3", "key"]]);
  assert.equal(await drive.typing(), true, "the person's keys in a page count as typing");

  // The AI's own key: before-input-event fires inside sendInputEvent, and never as the person's, nor as an app shortcut.
  let kept = false;
  g.onSend = (event) => void (event.type === "keyDown" && g.emit("before-input-event", { preventDefault() { kept = true; } }, { type: "keyDown", key: "p", code: "KeyP", control: true, shift: true }));
  await drive.key(g.id, { keyCode: "p", modifiers: ["control", "shift"], char: false });
  await drive.key(g.id, { keyCode: "Enter", modifiers: [], char: true });
  assert.deepEqual(g.sentKeys.map((key) => key.type), ["keyDown", "keyUp", "keyDown", "char", "keyUp"]);
  assert.equal(inputs.length, 2);
  assert.equal(kept, false);
  await drive.insert(g.id, "한글");
  assert.equal(g.inserted, "한글");


  await drive.cdp(g.id, "Page.getFrameTree");
  drive.detach("web-3");
  assert.equal(g.attached, false);

  drive.band("web-3", undefined);
  assert.deepEqual(sent.at(-1), [channels.driveBand, "web-3", null]);
  drive.refocus("web-3");
  assert.deepEqual(sent.at(-1), [channels.driveRefocus, "web-3"]);

  g.emit("destroyed");
  assert.deepEqual(closedTabs, ["web-3"]);
});

test("cdp sends only the hub's methods", async () => {
  const g = guest();
  for (const method of ["Runtime.compileScript", "Network.getCookies", "Page.navigate", "Debugger.enable"]) {
    await assert.rejects(drive.cdp(g.id, method), /not allowed/, method);
  }
  assert.deepEqual(g.commands, [], "nothing reached the guest, not even the attach");
  assert.equal(g.attached, false);
});

test("a clip that is no real area gives no picture, never the whole page", async () => {
  const g = guest();
  for (const clip of [{ x: 0, y: 0, width: 0, height: 10 }, { x: 0, y: 0, width: 10, height: 0.5 }, { x: Number.NaN, y: 0, width: 10, height: 10 },
    { x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 10 }, { x: -20, y: 0, width: 10, height: 10 }]) {
    assert.equal(await drive.capture(g.id, clip), undefined, JSON.stringify(clip));
  }
  assert.deepEqual(g.clips, []);
  await drive.capture(g.id, { x: -5, y: -1, width: 10, height: 4 });
  assert.deepEqual(g.clips, [{ x: 0, y: 0, width: 5, height: 3 }], "x and y from 0, the far edges kept");
});

test("a tab that moves to another guest lets the old one go", async () => {
  const g = guest();
  listed = [info("web-7", g.id)];
  await drive.tabs("local::/p");
  await drive.cdp(g.id, "Page.getFrameTree");
  await drive.tabs("local::/p");
  assert.equal(g.attached, true, "the same guest again keeps its debugger");
  const next = guest();
  listed = [info("web-7", next.id)];
  await drive.tabs("local::/p");
  assert.equal(g.attached, false);
});

test("a download with no Downloads folder asks where to save, from the home folder, and never throws", async () => {
  const g = guest();
  const asked: Array<{ defaultPath: string }> = [];
  const getPath = fake.app.getPath;
  fake.app.getPath = ((name: string) => { if (name === "downloads") throw new Error("Failed to get 'downloads' path"); return tmpdir(); }) as never;
  (fake.dialog as Record<string, unknown>).showSaveDialog = async (...args: unknown[]) => { asked.push(args.at(-1) as { defaultPath: string }); return { canceled: true }; };
  try {
    const item = Object.assign(new EventEmitter(), { getFilename: () => "a.txt", setSavePath() {}, cancel() {} });
    g.session.emit("will-download", { preventDefault() {} }, item, g);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(asked.length, 1);
    assert.equal(asked[0]!.defaultPath, join(homedir(), "a.txt"));
  } finally {
    fake.app.getPath = getPath;
  }
});

test("a main-frame load failure is kept for the hub until the next navigation; an aborted one is none", () => {
  const g = guest();
  g.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", "https://nowhere.test/", true);
  assert.equal(drive.loadError(g.id), "ERR_NAME_NOT_RESOLVED (-105)");
  g.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  assert.equal(drive.loadError(g.id), undefined);
  g.emit("did-fail-load", {}, -3, "ERR_ABORTED", "https://x.test/", true);
  g.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", "https://ad.test/", false);
  assert.equal(drive.loadError(g.id), undefined);
});
