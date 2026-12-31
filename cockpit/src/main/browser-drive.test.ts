import { mock, test } from "node:test";
import assert from "node:assert/strict";

import { createBrowserHub, type BrowserHub, type Drive, type DriveBand, type TabInfo, type ToolResult } from "./browser-drive.ts";
import type { PageKey } from "../shared/keys.ts";
import { ONCE } from "./delegate-approval.ts";
import { createToolGate, type ToolGate, type TrustSet } from "./tool-gate.ts";

type Call = { id: number; method: string; params?: Record<string, unknown> };
const tab = (id: string, project: string, contentsId: number, active = false): TabInfo =>
  ({ tab: id, contentsId, title: `T ${id}`, url: `https://${id}.test/`, nodeId: project.split("::")[0]!, project, active });
const PAGE = { result: { value: { url: "https://x.test/done", title: "Done" } } };
const tick = () => new Promise((r) => setImmediate(r));
const never = () => new Promise<never>(() => undefined);

/** A fake Drive: records CDP calls and bands, answers with canned replies (`reply` may be swapped per test). */
function fakeDrive() {
  const tabs: Record<string, TabInfo[]> = {
    "local::a": [tab("t1", "local::a", 11, true), tab("t2", "local::a", 12), tab("stray", "local::b", 99)],
    "local::b": [tab("web-9", "local::b", 90)],
    "mac::a": [tab("mac-1", "mac::a", 80)],
  };
  const calls: Call[] = [];
  const bands: Array<[string, DriveBand | undefined]> = [];
  const opened: unknown[][] = [];
  const closed: string[] = [];
  const detached: string[] = [];
  const keys: Array<[number, PageKey]> = [];
  const refocused: string[] = [];
  const sized: Array<[string, boolean]> = [];
  let next = 3;
  const f = {
    calls, bands, opened, closed, detached, tabs, keys, refocused, sized,
    /** The person is typing in Lepons. */
    typing: false,
    /** The ref'd field: what execCommand and the guest's insertText type into, when each works. */
    field: { value: "", exec: true, insert: true },
    loader: "L1",
    /** The AX tree's backend node ids, per contentsId. */
    nodes: { 11: [5, 7, 812], 12: [5, 812] } as Record<number, number[]>,
    reply: (method: string, params: Record<string, unknown> | undefined, id: number): unknown => f.base(method, params, id),
    base: (method: string, params: Record<string, unknown> | undefined, id: number): unknown =>
      method === "DOM.getBoxModel" ? { model: { content: [10, 20, 110, 20, 110, 60, 10, 60], border: [10, 20, 110, 20, 110, 60, 10, 60] } }
        : method === "Page.getFrameTree" ? { frameTree: { frame: { id: "F1", loaderId: f.loader } } }
          : method === "Accessibility.getFullAXTree" ? { nodes: [{ nodeId: "root", role: { value: "RootWebArea" }, childIds: (f.nodes[id] ?? []).map(String) },
            ...(f.nodes[id] ?? []).map((n) => ({ nodeId: String(n), role: { value: "button" }, name: { value: `n${n}` }, backendDOMNodeId: n }))] }
            : method === "Runtime.evaluate" ? (/readyState|innerWidth/.test(String(params?.expression)) ? { result: { value: true } } : PAGE)
              : method === "Runtime.callFunctionOn" ? { result: { value: f.fieldCall(String(params?.functionDeclaration), (params?.arguments as Array<{ value: string }>)[0]?.value) } }
                : {},
    fieldCall: (fn: string, text?: string): unknown =>
      fn.includes("execCommand") ? (f.field.exec ? ((f.field.value += text), true) : false)
        : fn.includes("getSelection") ? JSON.stringify([f.field.value, null, null]) : undefined,
    capture: undefined as Awaited<ReturnType<Drive["capture"]>>,
    /** The net error did-fail-load gave per contentsId. */
    failed: {} as Record<number, string>,
    drive: undefined as unknown as Drive,
  };
  f.drive = {
    tabs: async (project) => tabs[project] ?? [],
    open: async (project, url, newTab, at) => {
      opened.push([project, url, newTab, at]);
      if (!newTab) return tabs[project]!.find((t) => t.tab === at)!;
      const t = { ...tab(`t${next++}`, project, 20 + next), url };
      tabs[project]!.push(t);
      return t;
    },
    close: async (id) => void closed.push(id),
    cdp: async (id, method, params) => { calls.push(params === undefined ? { id, method } : { id, method, params }); return f.reply(method, params, id); },
    capture: async () => f.capture,
    loadError: (id) => f.failed[id],
    band: (id, band) => void bands.push([id, band && structuredClone(band)]),
    detach: (id) => void detached.push(id),
    key: async (id, key) => void keys.push([id, key]),
    insert: async (_id, text) => void (f.field.insert && (f.field.value += text)),
    refocus: (id) => void refocused.push(id),
    sharpen: async (id, on) => void sized.push([id, on]),
    typing: async () => f.typing,
  };
  return f;
}

function fakeGate(allow = true) {
  const stops: Array<[string, boolean | undefined]> = [];
  const gate: ToolGate = {
    check: async () => (allow ? { ok: true } : { ok: false, error: "refused: the user declined this browser request" }),
    stop: (_kind, key, mark) => void stops.push([key, mark]),
    endSession: () => undefined,
    forget: () => undefined,
    always: () => false,
  };
  return { gate, stops };
}

function hub(f = fakeDrive(), g: { gate: ToolGate } = fakeGate(), now = () => 1000, stepMs?: number) {
  return { f, g, hub: createBrowserHub({ drive: f.drive, gate: g.gate, who: () => "Claude", now, stepMs }) };
}
const A = "local::a";
const textOf = (r: ToolResult) => {
  assert.ok(r.ok, JSON.stringify(r));
  return r.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
};
/** A snapshot of the tab, then a clean call log; gives the ref the snapshot shows for a backend node id. */
async function snap(h: BrowserHub, f: ReturnType<typeof fakeDrive>, args: Record<string, unknown> = {}) {
  const text = textOf(await h.run(A, "browser_snapshot", args));
  f.calls.length = 0;
  return (backend: number) => new RegExp(`"n${backend}" \\[ref=(e\\d+)\\]`).exec(text)![1]!;
}
/** Swaps `method`'s reply for one the test releases. */
function hold(f: ReturnType<typeof fakeDrive>, method: string) {
  const gate = { release: () => undefined as void };
  f.reply = (m, p, id) => m === method ? new Promise<unknown>((r) => { gate.release = () => { f.reply = f.base; r(f.base(m, p, id)); }; }) : f.base(m, p, id);
  return gate;
}
const methods = (f: ReturnType<typeof fakeDrive>) => f.calls.map((c) => c.method);

test("no approval, no movement", async () => {
  const { f, hub: h } = hub(undefined, fakeGate(false));
  assert.deepEqual(await h.run(A, "browser_click", { ref: "e5", element: "저장" }),
    { ok: false, error: "refused: the user declined this browser request" });
  assert.deepEqual(await h.run(A, "browser_open", { url: "https://a.test/" }),
    { ok: false, error: "refused: the user declined this browser request" });
  assert.equal(f.calls.length, 0);
  assert.equal(f.bands.length, 0);
  assert.equal(f.opened.length, 0);
});

test("tab choice: the arg, else this session's current, else the folder's most recent; never another folder's", async () => {
  const { f, hub: h } = hub();
  await h.run(A, "browser_snapshot", {});
  assert.ok(f.calls.length > 0 && f.calls.every((c) => c.id === 11), "acts on the active t1");
  await h.run(A, "browser_open", { url: "https://n.test/", newTab: true });
  assert.deepEqual(f.opened[0], [A, "https://n.test/", true, undefined]);
  f.calls.length = 0;
  await h.run(A, "browser_snapshot", {});
  assert.ok(f.calls.length > 0 && f.calls.every((c) => c.id === 24), "the new t3 is current");
  f.calls.length = 0;
  await h.run(A, "browser_snapshot", { tab: "t2" });
  assert.ok(f.calls.length > 0 && f.calls.every((c) => c.id === 12), "the arg wins");
  f.calls.length = 0;
  // A tab filed under this folder but on another PC is not this session's either.
  f.tabs[A]!.push({ ...tab("wrong-pc", A, 77), nodeId: "mac" });
  for (const other of ["web-9", "mac-1", "stray", "wrong-pc"]) {
    assert.deepEqual(await h.run(A, "browser_click", { ref: "e5", element: "저장", tab: other }),
      { ok: false, error: "unknown_tab: call browser_tabs" });
    assert.deepEqual(await h.run(A, "browser_close", { tab: other }), { ok: false, error: "unknown_tab: call browser_tabs" });
  }
  assert.equal(f.calls.length, 0);
  assert.deepEqual(f.closed, []);
  assert.ok(f.bands.every(([id]) => id.startsWith("t")), "no band on another folder's tab");
  const none = hub();
  none.f.tabs[A] = [];
  assert.deepEqual(await none.hub.run(A, "browser_snapshot", {}), { ok: false, error: "no_tab: open a page with browser_open" });
});

test("click: check the page, scroll into view, box centre, press and release", async () => {
  const { f, hub: h } = hub();
  const ref = await snap(h, f);
  const r = await h.run(A, "browser_click", { ref: ref(812), element: "저장" });
  assert.deepEqual(f.calls.slice(0, 5).map(({ method, params }) => [method, params]), [
    ["Page.getFrameTree", undefined],
    ["DOM.scrollIntoViewIfNeeded", { backendNodeId: 812 }],
    ["DOM.getBoxModel", { backendNodeId: 812 }],
    ["Input.dispatchMouseEvent", { type: "mousePressed", x: 60, y: 40, button: "left", clickCount: 1 }],
    ["Input.dispatchMouseEvent", { type: "mouseReleased", x: 60, y: 40, button: "left", clickCount: 1 }],
  ]);
  assert.equal(textOf(r), JSON.stringify({ url: "https://x.test/done", title: "Done" }));
  assert.equal(f.bands.at(-1)![1]!.recent[0]!.what, "저장");
});

test("a ref from before a navigation, from another tab, or gone is stale_ref", async () => {
  const stale = { ok: false, error: "stale_ref: the page changed; call browser_snapshot again" };
  const { f, hub: h } = hub();
  assert.deepEqual(await h.run(A, "browser_click", { ref: "e812", element: "저장" }), stale, "no snapshot yet");
  const before = await snap(h, f);
  f.loader = "L2";
  assert.deepEqual(await h.run(A, "browser_click", { ref: before(812), element: "저장" }), stale, "the page navigated");
  assert.deepEqual(methods(f), ["Page.getFrameTree"]);
  const t1 = await snap(h, f);
  const t2 = await snap(h, f, { tab: "t2" });
  // Both renderers number their nodes from 1: the same backend id in two tabs is two different refs.
  assert.notEqual(t1(5), t2(5));
  assert.notEqual(t1(812), t2(812));
  for (const ref of [t1(5), t1(812)]) {
    assert.deepEqual(await h.run(A, "browser_click", { ref, element: "저장", tab: "t2" }), stale, `${ref} is t1's`);
    assert.deepEqual(await h.run(A, "browser_type", { ref, element: "이름", text: "x", tab: "t2" }), stale);
  }
  assert.equal(f.calls.length, 0, "nothing in t2 moves");
  assert.ok((await h.run(A, "browser_click", { ref: t2(5), element: "저장", tab: "t2" })).ok);
  assert.deepEqual(f.calls[1]!.params, { backendNodeId: 5 });
  f.calls.length = 0;
  for (const message of ["No node with given id found", "Node is detached from document"]) {
    f.reply = (m, p, id) => { if (m === "DOM.scrollIntoViewIfNeeded") throw new Error(message); return f.base(m, p, id); };
    assert.deepEqual(await h.run(A, "browser_click", { ref: t1(812), element: "저장", tab: "t1" }), stale, message);
  }
  assert.equal(f.calls.filter((c) => c.method === "Input.dispatchMouseEvent").length, 0);
});

test("type: execCommand in an isolated world, Enter on submit given to the page itself; the audit keeps only the length", async () => {
  const { f, hub: h } = hub();
  const ref = await snap(h, f);
  assert.ok((await h.run(A, "browser_type", { ref: ref(7), element: "이름", text: "kim", submit: true })).ok);
  assert.equal(f.field.value, "kim");
  assert.deepEqual(methods(f).slice(1, 4), ["Page.getFrameTree", "Page.createIsolatedWorld", "DOM.resolveNode"]);
  assert.deepEqual(f.keys, [[11, { keyCode: "Enter", modifiers: [], char: true }]]);
  const band = f.bands.at(-1)![1]!;
  assert.deepEqual(band.recent[0], { at: 1000, tool: "browser_type", what: "이름 · 3자" });
  assert.ok(!JSON.stringify(f.bands).includes("kim"));
  await h.run(A, "browser_type", { ref: ref(7), element: "이름", text: "!" });
  assert.equal(methods(f).filter((m) => m === "Page.createIsolatedWorld").length, 1, "one world per document");
  f.loader = "L2";
  await h.run(A, "browser_type", { ref: (await snap(h, f))(7), element: "이름", text: "?" });
  assert.equal(methods(f).filter((m) => m === "Page.createIsolatedWorld").length, 1, "a new document, a new world (the snapshot cleared the calls)");
});

test("type: a detach (stop, DevTools) drops the isolated world; the next type makes a new one", async () => {
  const { f, hub: h } = hub();
  const worlds = () => methods(f).filter((m) => m === "Page.createIsolatedWorld").length;
  assert.ok((await h.run(A, "browser_type", { ref: (await snap(h, f))(7), element: "이름", text: "a" })).ok);
  assert.equal(worlds(), 1);
  h.stop("t1");
  await h.run(A, "browser_snapshot", {});
  assert.ok((await h.run(A, "browser_type", { ref: (await snap(h, f))(7), element: "이름", text: "b" })).ok);
  assert.equal(worlds(), 1, "same document, but a new debugger after the stop");
  const reply = f.reply;
  f.reply = () => Promise.reject({ devtools: true });
  await h.run(A, "browser_snapshot", {});
  f.reply = reply;
  assert.ok((await h.run(A, "browser_type", { ref: (await snap(h, f))(7), element: "이름", text: "c" })).ok);
  assert.equal(worlds(), 1, "same document, but a new debugger after DevTools");
  await h.run(A, "browser_type", { ref: (await snap(h, f))(7), element: "이름", text: "d" });
  assert.equal(worlds(), 0, "kept while nothing detached");
});

test("type: the guest's insertText when execCommand types nothing; nothing in at all is an error, never a success", async () => {
  const { f, hub: h } = hub();
  const ref = await snap(h, f);
  f.field.exec = false;
  assert.ok((await h.run(A, "browser_type", { ref: ref(7), element: "이름", text: "lee" })).ok);
  assert.equal(f.field.value, "lee");
  assert.ok(methods(f).includes("DOM.focus"));
  f.field.insert = false;
  assert.deepEqual(await h.run(A, "browser_type", { ref: ref(7), element: "이름", text: "park" }),
    { ok: false, error: "browser_failed: the text did not go in; click the field first" });
});

test("refocus: after each AI mouse step, never once the user took the tab", async () => {
  const { f, hub: h } = hub();
  const ref = await snap(h, f);
  assert.ok((await h.run(A, "browser_click", { ref: ref(5), element: "저장" })).ok);
  assert.deepEqual(f.refocused, ["t1"], "after the press only");
  f.refocused.length = 0;
  const press = hold(f, "Input.dispatchMouseEvent");
  const click = h.run(A, "browser_click", { ref: ref(5), element: "저장" });
  await tick(); await tick();
  h.userInput("t1", "key");
  press.release();
  await click;
  assert.deepEqual(f.refocused, [], "the user's keyboard is the user's");
});

test("press_key with an unknown name is an error without CDP", async () => {
  const { f, hub: h } = hub();
  const r = await h.run(A, "browser_press_key", { key: "Hyper+q" });
  assert.ok(!r.ok && r.error.startsWith("bad_key: "), JSON.stringify(r));
  assert.equal(f.calls.length, 0);
  await h.run(A, "browser_press_key", { key: "Control+a" });
  assert.deepEqual(f.keys, [[11, { keyCode: "a", modifiers: ["control"], char: false }]]);
});

test("screenshot: JPEG under 1920 and the scale line", async () => {
  const { f, hub: h } = hub();
  f.capture = { jpeg: Buffer.from("jpeg!"), width: 3840, height: 2160 };
  const r = await h.run(A, "browser_screenshot", {});
  assert.deepEqual(r, { ok: true, content: [
    { type: "image", data: Buffer.from("jpeg!").toString("base64"), mimeType: "image/jpeg" },
    { type: "text", text: "1920×1080, 배율 0.5" },
  ] });
  assert.deepEqual(f.sized, [["t1", true], ["t1", false]], "drawn at full scale for the shot alone");
  f.capture = undefined;
  assert.deepEqual(await h.run(A, "browser_screenshot", {}), { ok: false, error: "tab_hidden: ask the user to show the tab" });
  assert.deepEqual(f.sized.at(-1), ["t1", false], "put back with no picture too");
});

test("screenshot: the page is laid out wide first, until the user takes the tab, a stop, or a minute with no call", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { f, hub: h } = hub();
    f.capture = { jpeg: Buffer.from("j"), width: 1920, height: 1080 };
    const wide = () => f.bands.at(-1)![1]?.wide;
    await h.run(A, "browser_snapshot", {});
    assert.equal(wide(), false, "a page opened to be read keeps the pane's size");
    f.calls.length = 0;
    await h.run(A, "browser_screenshot", {});
    assert.equal(wide(), true);
    assert.match(String(f.calls[0]?.params?.expression), /innerWidth - 1920/);
    mock.timers.tick(59_000);
    await h.run(A, "browser_snapshot", {});
    mock.timers.tick(59_000);
    assert.equal(wide(), true, "each call starts the minute over");
    mock.timers.tick(1000);
    assert.equal(wide(), false);
    await h.run(A, "browser_screenshot", {});
    h.userInput("t1", "mouse");
    assert.deepEqual([f.bands.at(-1)![1]!.paused, wide()], [true, false]);
    h.resume("t1");
    await h.run(A, "browser_screenshot", {});
    h.stop("t1");
    assert.equal(f.bands.at(-1)![1], undefined);
    await h.run(A, "browser_snapshot", {});
    assert.equal(wide(), false);
  } finally {
    mock.timers.reset();
  }
});

test("screenshot: a stop while the page is being drawn for it puts the page back", async () => {
  const { f, hub: h } = hub();
  let drawing = () => undefined as void;
  const begun = new Promise<void>((r) => (drawing = r));
  const plain = f.drive.sharpen;
  f.drive.sharpen = (id, on) => on ? (drawing(), new Promise(() => undefined)) : plain(id, on);
  const run = h.run(A, "browser_screenshot", {});
  await begun;
  h.stop("t1");
  assert.equal((await run).ok, false);
  assert.deepEqual(f.sized, [["t1", false]]);
});

test("while the person types a click is made inside the page, with no mouse press to take the keyboard, and no wait", async () => {
  const { f, hub: h } = hub();
  const ref = await snap(h, f);
  f.typing = true;
  const said = textOf(await h.run(A, "browser_click", { ref: ref(5), element: "저장", double: true }));
  assert.match(said, /clicked from inside the page/);
  assert.ok(!methods(f).includes("Input.dispatchMouseEvent"));
  const press = f.calls.find((c) => c.method === "Runtime.callFunctionOn")!.params!;
  assert.deepEqual([press.arguments, press.userGesture], [[{ value: 2 }], true]);
  assert.deepEqual(f.refocused, []);
  f.calls.length = 0;
  f.typing = false;
  assert.doesNotMatch(textOf(await h.run(A, "browser_click", { ref: ref(5), element: "저장" })), /inside the page/);
  assert.ok(methods(f).includes("Input.dispatchMouseEvent"));
});

test("takeover: a user's mouse or key pauses the tab, even mid-run; only the AI's own mouse event is ignored; resume clears it", async () => {
  const took = { ok: false, error: "user_took_over: the user is using this tab; ask before continuing" };
  const { f, hub: h } = hub();
  const ref = await snap(h, f);
  h.userInput("t1", "mouse");
  assert.equal(f.bands.at(-1)![1]!.paused, true);
  assert.deepEqual(await h.run(A, "browser_click", { ref: ref(5), element: "저장" }), took);
  assert.deepEqual(await h.run(A, "browser_snapshot", {}), took);
  assert.equal(f.calls.length, 0);
  h.resume("t1");
  assert.equal(f.bands.at(-1)![1]!.paused, false);

  // The AI's own press fires the guest's mouse event (spike B): ignored while it is in flight.
  const press = hold(f, "Input.dispatchMouseEvent");
  const click = h.run(A, "browser_click", { ref: ref(5), element: "저장" });
  await tick(); await tick();
  assert.equal(methods(f).at(-1), "Input.dispatchMouseEvent");
  h.userInput("t1", "mouse");
  press.release();
  assert.ok((await click).ok);

  // A user's click during a wait is the user's: the run ends there.
  const waiting = h.run(A, "browser_wait_for", { time: 30 });
  await tick();
  h.userInput("t1", "mouse");
  assert.deepEqual(await waiting, took);
  h.resume("t1");

  // The AI's own keys never come here (pane-browser): a key always counts, even while a press is in flight.
  const slow = hold(f, "Input.dispatchMouseEvent");
  const again = h.run(A, "browser_click", { ref: ref(5), element: "저장" });
  await tick(); await tick();
  h.userInput("t1", "key");
  slow.release();
  assert.deepEqual(await again, took);
  h.resume("t1");
  assert.ok((await h.run(A, "browser_click", { ref: ref(5), element: "저장" })).ok);
});

test("stop: nothing after it runs; one press stops exactly one call (real gate)", async () => {
  const trust = (): TrustSet => ({ has: () => false, set: () => undefined });
  let asked = 0;
  const gate = createToolGate({ trust: { browser: trust(), desktop: trust() }, ask: () => async () => { asked++; return ONCE; }, botAllows: () => undefined });
  const { f, hub: h } = hub(undefined, { gate });
  const ref = await snap(h, f);
  const held = hold(f, "DOM.scrollIntoViewIfNeeded");
  const running = h.run(A, "browser_click", { ref: ref(5), element: "저장" });
  const queued = h.run(A, "browser_click", { ref: ref(5), element: "저장" });
  await tick(); await tick();
  h.stop("t1");
  held.release();
  assert.deepEqual(await running, { ok: false, error: "stopped_by_user" });
  assert.deepEqual(await queued, { ok: false, error: "stopped_by_user" }, "a queued call is dropped, not run");
  assert.deepEqual(methods(f), ["Page.getFrameTree", "DOM.scrollIntoViewIfNeeded"]);
  assert.deepEqual(f.bands.at(-1), ["t1", undefined]);
  assert.deepEqual(f.detached, ["t1"]);
  assert.ok((await h.run(A, "browser_snapshot", {})).ok, "the in-flight call took the stop: the next one asks again");
  assert.equal(asked, 2);

  // With nothing in flight, the next call is the stopped one, and the one after asks.
  h.stop("t1");
  assert.deepEqual(await h.run(A, "browser_snapshot", {}), { ok: false, error: "stopped_by_user" });
  assert.ok((await h.run(A, "browser_snapshot", {})).ok);
  assert.equal(asked, 3);
});

test("stop answers at once even when the page hangs (an alert)", async () => {
  const { f, hub: h } = hub();
  f.reply = (m, p, id) => m === "Runtime.evaluate" ? never() : f.base(m, p, id);
  const running = h.run(A, "browser_press_key", { key: "Enter" });
  await tick(); await tick();
  h.stop("t1");
  assert.deepEqual(await running, { ok: false, error: "stopped_by_user" });
});

test("a step with no answer times out, and takeover still works after it", async () => {
  const { f, hub: h } = hub(undefined, undefined, undefined, 30);
  f.reply = (m, p, id) => m === "Runtime.evaluate" ? never() : f.base(m, p, id);
  const r = await h.run(A, "browser_press_key", { key: "Enter" });
  assert.ok(!r.ok && r.error.startsWith("browser_failed: "), JSON.stringify(r));
  h.userInput("t1", "mouse");
  assert.equal(f.bands.at(-1)![1]!.paused, true);

  // A press that never answers (an alert) frees the mouse when its step ends: the user's click still counts.
  h.resume("t1");
  const ref = await snap(h, f);
  f.reply = (m, p, id) => m === "Input.dispatchMouseEvent" ? never() : f.base(m, p, id);
  const click = await h.run(A, "browser_click", { ref: ref(5), element: "저장" });
  assert.ok(!click.ok && click.error.startsWith("browser_failed: "), JSON.stringify(click));
  h.userInput("t1", "mouse");
  assert.equal(f.bands.at(-1)![1]!.paused, true);
});

test("a stop while the gate or the tab list is pending also holds", async () => {
  const f = fakeDrive();
  let release!: () => void;
  const tabs = f.drive.tabs;
  f.drive.tabs = (p) => new Promise((r) => { release = () => r(tabs(p)); });
  const g = fakeGate();
  const { hub: h } = hub(f, g);
  const first = h.run(A, "browser_snapshot", {}); await tick(); release(); assert.ok((await first).ok);
  const running = h.run(A, "browser_click", { ref: "e5", element: "저장" });
  await tick();
  h.stop("t1");
  release();
  assert.deepEqual(await running, { ok: false, error: "stopped_by_user" });
  assert.equal(f.calls.filter((c) => c.method !== "Accessibility.getFullAXTree" && c.method !== "Page.getFrameTree").length, 0);
  assert.deepEqual(g.stops, [[A, false]], "the call in flight reports the stop: no mark at the gate");

  const second = h.run(A, "browser_snapshot", {}); await tick(); release(); await second;
  const opening = h.run(A, "browser_open", { url: "https://n.test/", newTab: true });
  await tick();
  h.stop("t1");
  release();
  assert.deepEqual(await opening, { ok: false, error: "stopped_by_user" });
  assert.deepEqual(f.opened, [], "no new tab after a stop");
});

test("calls on one tab run one after another", async () => {
  const { f, hub: h } = hub();
  await snap(h, f);
  const held = hold(f, "Accessibility.getFullAXTree");
  const first = h.run(A, "browser_snapshot", {});
  const second = h.run(A, "browser_press_key", { key: "Enter" });
  await tick(); await tick(); await tick();
  assert.deepEqual(methods(f), ["Page.getFrameTree", "Accessibility.getFullAXTree"], "the key waits for the snapshot");
  held.release();
  assert.ok((await first).ok && (await second).ok);
  assert.equal(f.keys.length, 1);
});

test("a tab the user closes ends its running step", async () => {
  const { f, hub: h } = hub();
  f.reply = (m, p, id) => m === "Runtime.evaluate" ? never() : f.base(m, p, id);
  const running = h.run(A, "browser_press_key", { key: "Enter" });
  await tick(); await tick();
  h.closed("t1");
  assert.deepEqual(await running, { ok: false, error: "unknown_tab: call browser_tabs" });
});

test("DevTools open is reported", async () => {
  const { f, hub: h } = hub();
  f.reply = () => Promise.reject({ devtools: true });
  assert.deepEqual(await h.run(A, "browser_snapshot", {}), { ok: false, error: "devtools_open: close DevTools on that tab first" });
});

test("snapshot is the AX tree as text", async () => {
  const { hub: h } = hub();
  const text = textOf(await h.run(A, "browser_snapshot", {}));
  assert.ok(text.includes('- button "n5" [ref=e1]') && text.includes('- button "n812" [ref=e3]'), text);
});

test("wait_for: text appears, or time runs out at 30 s cap", async () => {
  let clock = 0;
  const { f, hub: h } = hub(undefined, undefined, () => clock);
  let shown = false;
  f.reply = (method, params, id) => {
    if (method === "Page.createIsolatedWorld") return { executionContextId: 5 };
    if (method === "Runtime.evaluate") { assert.equal(params!.contextId, 5); clock += 10_000; const v = shown; shown = true; return { result: { value: v } }; }
    return f.base(method, params, id);
  };
  assert.equal(textOf(await h.run(A, "browser_wait_for", { text: "완료" })), 'text appeared: "완료"');
  assert.ok(String(f.calls.find((c) => c.method === "Runtime.evaluate")!.params!.expression).includes('"완료"'));

  clock = 0; f.calls.length = 0;
  f.reply = (method, params, id) => method === "Runtime.evaluate" ? (clock += 10_000, { result: { value: false } })
    : method === "Page.createIsolatedWorld" ? { executionContextId: 5 } : f.base(method, params, id);
  assert.equal(textOf(await h.run(A, "browser_wait_for", { text: "완료", time: 99 })), "timed out after 30 s");
  assert.equal(f.calls.filter((c) => c.method === "Runtime.evaluate").length, 3);
});

test("tabs lists only this folder's tabs, titles and addresses cut", async () => {
  const { f, hub: h } = hub();
  f.tabs[A]![1]!.title = "가".repeat(300);
  f.tabs[A]![1]!.url = `https://t2.test/${"a".repeat(3000)}`;
  await h.run(A, "browser_snapshot", {});
  assert.deepEqual(JSON.parse(textOf(await h.run(A, "browser_tabs", {}))), [
    { tab: "t1", title: "T t1", url: "https://t1.test/", pc: "local", active: true, driving: true },
    { tab: "t2", title: "가".repeat(200), url: `https://t2.test/${"a".repeat(3000)}`.slice(0, 2000), pc: "local", active: false, driving: false },
  ]);
  f.reply = (m, p, id) => m === "Runtime.evaluate" ? { result: { value: { url: "https://x.test/" + "b".repeat(3000), title: "T".repeat(300) } } } : f.base(m, p, id);
  const page = JSON.parse(textOf(await h.run(A, "browser_press_key", { key: "Enter" })));
  assert.equal(page.url.length, 2000);
  assert.equal(page.title.length, 200);
});

test("open: http(s) only, waits for the load, else says still loading; close detaches and closes", async () => {
  let clock = 0;
  const { f, hub: h } = hub(undefined, undefined, () => clock);
  for (const url of ["javascript:alert(1)", "file:///C:/Windows/win.ini", "about:blank", "", "two words"]) {
    const r = await h.run(A, "browser_open", { url });
    assert.ok(!r.ok && r.error.startsWith("bad_args: "), `${url}: ${JSON.stringify(r)}`);
  }
  assert.deepEqual(f.opened, []);
  const r = textOf(await h.run(A, "browser_open", { url: "localhost:3000" }));
  assert.deepEqual(f.opened[0], [A, "http://localhost:3000/", false, "t1"]);
  assert.equal(r, JSON.stringify({ tab: "t1", url: "https://x.test/done", title: "Done" }));
  f.reply = (method, params, id) => method === "Runtime.evaluate" && String(params!.expression).includes("readyState")
    ? (clock += 5_000, { result: { value: false } }) : f.base(method, params, id);
  assert.equal(textOf(await h.run(A, "browser_open", { url: "https://b.test/" })),
    `${JSON.stringify({ tab: "t1", url: "https://x.test/done", title: "Done" })}\nstill loading`);
  assert.equal(textOf(await h.run(A, "browser_close", {})), JSON.stringify({ closed: "t1" }));
  assert.deepEqual(f.closed, ["t1"]);
  assert.deepEqual(f.detached, ["t1"]);
});

test("a load that ends on an error page is a failure with the net error, never a success", async () => {
  const { f, hub: h } = hub();
  f.failed[11] = "ERR_NAME_NOT_RESOLVED (-105)";
  assert.deepEqual(await h.run(A, "browser_open", { url: "https://nowhere.test/" }), { ok: false, error: "load_failed: ERR_NAME_NOT_RESOLVED (-105)" });
  delete f.failed[11];
  // No did-fail-load heard, but the page is Chromium's error page.
  f.reply = (method, params, id) => method === "Page.getNavigationHistory" ? { currentIndex: 1, entries: [{ id: 1, url: "https://a.test/" }, { id: 2, url: "https://b.test/" }] }
    : method === "Runtime.evaluate" && !String(params!.expression).includes("readyState")
      ? { result: { value: { url: "chrome-error://chromewebdata/", title: "" } } } : f.base(method, params, id);
  assert.deepEqual(await h.run(A, "browser_back", {}), { ok: false, error: "load_failed: ERR_FAILED" });
});

test("a session's end hides its bands and detaches its tabs", async () => {
  const { f, hub: h } = hub();
  await snap(h, f);
  h.endSession(A);
  assert.deepEqual(f.bands.at(-1), ["t1", undefined]);
  assert.deepEqual(f.detached, ["t1"]);
});

test("the band names the step in words, never the tool's name", async () => {
  const { f, hub: h } = hub();
  await h.run(A, "browser_snapshot", {});
  assert.equal(f.bands.at(-1)![1]!.last, "읽기");
  await h.run(A, "browser_click", { ref: "e1", element: "저장" });
  assert.equal(f.bands.at(-1)![1]!.last, "클릭 · 저장");
});
