// The browser hub: an AI's browser_* calls turned into CDP steps on a pane's web tab, behind the approval gate,
// with the user's stop and takeover and a short in-memory audit per tab. Electron stays behind `Drive`
// (pane-browser.ts and the renderer); this file never touches a guest itself.
import { t } from "../i18n/i18n.ts";
import { projectOf } from "../shared/ipc.ts";
import { parseKey, type PageKey } from "../shared/keys.ts";
import { typedToUrl } from "../shared/web-url.ts";
import { refOf, shrinkTo, snapshotText, type AxNode } from "./browser-snapshot.ts";
import type { McpContent } from "./mcp-content.ts";
import type { ToolGate } from "./tool-gate.ts";

export type { McpContent };
export type ToolResult = { ok: true; content: McpContent[] } | { ok: false; error: string };
export interface TabInfo { tab: string; contentsId?: number; title: string; url: string; nodeId: string; project: string; active: boolean }
/** pane-browser.ts surface (Task 6) + renderer requests. */
export interface Drive {
  /** The folder's web tabs; `active` marks the one in view. */
  tabs(project: string): Promise<TabInfo[]>;
  /** Resolves once the new document is committed (dom-ready), so the hub's load wait sees the new page, not the old. */
  open(project: string, url: string, newTab: boolean, tab?: string): Promise<TabInfo | { error: string }>;
  close(tab: string): Promise<void>;
  /** Rejects `{ devtools: true }` while DevTools holds the guest. */
  cdp(contentsId: number, method: string, params?: Record<string, unknown>): Promise<any>;
  /** `jpeg` is already shrunk to `shrinkTo(width, height)`; width and height are the captured size. Undefined: no picture. */
  capture(contentsId: number, clip?: { x: number; y: number; width: number; height: number }): Promise<{ jpeg: Buffer; width: number; height: number } | undefined>;
  band(tab: string, band: DriveBand | undefined): void;
  /** The net error ("ERR_NAME_NOT_RESOLVED (-105)") the guest's last main-frame load failed with; undefined when it did not. */
  loadError(contentsId: number): string | undefined;
  /** A key, or text into the focused field, given to the page itself: CDP's go to whatever has the keyboard, the person's own field. */
  key(contentsId: number, key: PageKey): Promise<void>;
  insert(contentsId: number, text: string): Promise<void>;
  /** An AI mouse step just ended: a keyboard focus it moved into the guest goes back where the user had it. */
  refocus(tab: string): void;
  /** A wide tab shown shrunk is drawn at full scale (`on`) for a shot, a picture of it over it meanwhile; then as before. */
  sharpen(tab: string, on: boolean): Promise<void>;
  /** The person is typing in Lepons now: a real mouse press, which always takes the keyboard, would cut into it. */
  typing(): Promise<boolean>;
  /** Lets the guest go (debugger detach): on stop, on close and when the driving session ends. */
  detach(tab: string): void;
}
/** `wide`: the page is laid out on a WIDE screen, shown shrunk to its pane, so a screenshot is the same whatever the pane's size. */
export interface DriveBand { who: string; last: string; paused: boolean; wide: boolean; recent: Array<{ at: number; tool: string; what: string }>; always: boolean }
export type BrowserTool = "browser_open" | "browser_snapshot" | "browser_screenshot" | "browser_click" | "browser_type" | "browser_press_key"
  | "browser_scroll" | "browser_wait_for" | "browser_tabs" | "browser_close" | "browser_back" | "browser_forward";
export interface BrowserHub {
  /** `signal`: the MCP request's, so an approval question nobody waits on any more closes. */
  run(sessionKey: string, tool: BrowserTool, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult>;
  /** A real mouseDown (before-mouse-event) or keyDown (before-input-event) on a guest. */
  userInput(tab: string, kind: "mouse" | "key"): void;
  /** 계속하게 하기. */
  resume(tab: string): void;
  /** 멈추기. */
  stop(tab: string): void;
  /** The user closed the tab in the pane. */
  closed(tab: string): void;
  endSession(sessionKey: string): void;
}

const UNKNOWN_TAB = "unknown_tab: call browser_tabs";
const NO_TAB = "no_tab: open a page with browser_open";
const TOOK_OVER = "user_took_over: the user is using this tab; ask before continuing";
const STOPPED = "stopped_by_user";
const STALE = "stale_ref: the page changed; call browser_snapshot again";
const DEVTOOLS = "devtools_open: close DevTools on that tab first";
const HIDDEN = "tab_hidden: ask the user to show the tab";
const NOT_WEB = "bad_args: url must be an http or https address";
const SILENT = "browser_failed: the page did not answer in time; a page dialog may be open";
const NOT_IN = "browser_failed: the text did not go in; click the field first";
// Run on the ref'd element in an isolated world: page scripts cannot fake these.
const FOCUS_FN = "function () { this.focus(); }";
const STATE_FN = "function () { const s = getSelection(); return JSON.stringify([this.value, this.isContentEditable ? this.textContent : null, this.isContentEditable && s ? [s.anchorOffset, s.focusOffset] : null]); }";
const INSERT_FN = "function (text) { return document.execCommand(\"insertText\", false, text); }";
/**
 * The mouse press of a click made inside the page, which leaves the keyboard where it is: the same events on whatever
 * is at the element's centre, and what a press focuses. Links, forms and boxes answer it as they do a mouse's.
 */
const PRESS_FN = `function (count) {
  const el = this.nodeType === 1 ? this : this.parentElement;
  const view = el.ownerDocument.defaultView;
  const box = el.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, composed: true, view, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  const hit = el.getRootNode().elementFromPoint(at.clientX, at.clientY) ?? el;
  for (let detail = 1; detail <= count; detail++) {
    const pointer = { ...at, detail, pointerId: 1, pointerType: "mouse", isPrimary: true };
    hit.dispatchEvent(new view.PointerEvent("pointerdown", { ...pointer, buttons: 1 }));
    if (hit.dispatchEvent(new view.MouseEvent("mousedown", { ...at, detail, buttons: 1 }))) {
      for (let each = hit; each; each = each.parentElement ?? each.getRootNode().host) {
        each.focus?.({ preventScroll: true });
        if (each.matches(":focus")) break;
      }
    }
    hit.dispatchEvent(new view.PointerEvent("pointerup", pointer));
    hit.dispatchEvent(new view.MouseEvent("mouseup", { ...at, detail }));
    hit.dispatchEvent(new view.MouseEvent("click", { ...at, detail }));
  }
  if (count === 2) hit.dispatchEvent(new view.MouseEvent("dblclick", { ...at, detail: 2 }));
}`;
const LOAD_MS = 15_000;
const STEP_MS = 30_000;
const POLL_MS = 250;
const WAIT_CAP_S = 30;
/** The screen a tab's page is laid out on from the AI's first screenshot on (index.html .webOverlay.wide has the same size). */
export const WIDE = { width: 1920, height: 1080 };
/** How long that layout and its paint may take before the shot goes on without them. */
const WIDE_MS = 3000;
/** With no call for this long, the page is the pane's size again: the person reads it there. */
const WIDE_IDLE_MS = 60_000;
const RECENT_MAX = 20;
const TITLE_MAX = 200;
const URL_MAX = 2000;
// CDP's answers for a backend node id that is no longer in the document.
const GONE = /No node with given id|does not belong to the document|Could not find node with given id|Node is detached/;

interface TabState {
  /** The session that last drove the tab; a stop ends its approval. */
  driver?: string;
  shown: boolean;
  paused: boolean;
  /** Its page is laid out WIDE (DriveBand); `idle` ends that once the calls stop. */
  wide: boolean;
  idle?: ReturnType<typeof setTimeout>;
  /** Input.dispatchMouseEvent calls in flight: the guest's mouse event they fire is not the user's. */
  mouse: number;
  /** Bumped by stop and close: steps check it before and after each call. */
  generation: number;
  /** Rejects when the running step must end now (stop, close, pause); re-armed after. */
  halt: Promise<never>;
  cut(): void;
  /** Calls on this tab, one after another. */
  queue: Promise<void>;
  /** The main frame's loaderId and the last snapshot's refs (hub-wide numbers) to backend node ids: a ref counts only on that tab and document. */
  loader?: string;
  refs: Map<number, number>;
  /** browser_type's isolated world, made once per document. */
  world?: { loader: string | undefined; id: number | undefined };
  recent: DriveBand["recent"];
  last: string;
}

/** A tool error carried through a throw. */
class Failure { error: string; constructor(error: string) { this.error = error; } }

const str = (v: unknown) => (typeof v === "string" ? v : "");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (text: string): ToolResult => ({ ok: true, content: [{ type: "text", text }] });
const fail = (error: string): ToolResult => ({ ok: false, error });
const shown = (v: { url: string; title: string }) => ({ url: v.url.slice(0, URL_MAX), title: v.title.slice(0, TITLE_MAX) });
const isDevtools = (err: unknown) => (err as { devtools?: unknown } | undefined)?.devtools === true;

function errorText(err: unknown): string {
  if (err instanceof Failure) return err.error;
  if (isDevtools(err)) return DEVTOOLS;
  const message = err instanceof Error ? err.message : String(err);
  return GONE.test(message) ? STALE : `browser_failed: ${message.slice(0, 200)}`;
}

/** The address the AI gave, as the address bar would take it; only http(s). */
function webUrl(text: string): string | undefined {
  const typed = typedToUrl(text);
  return typed && !typed.search && /^https?:/i.test(typed.url) ? typed.url : undefined;
}

/** What the audit and the band show for a call: the element, address or key; typed text only by its length. */
function whatOf(tool: BrowserTool, args: Record<string, unknown>): string {
  switch (tool) {
    case "browser_open": return str(args.url);
    case "browser_type": return t("drive.typed", { element: str(args.element), count: [...str(args.text)].length });
    case "browser_press_key": return str(args.key);
    case "browser_scroll": return str(args.element) || str(args.ref) || `${Number(args.dy) || 0}px`;
    case "browser_wait_for": return str(args.text) || str(args.textGone) || `${Number(args.time) || 0} s`;
    default: return str(args.element);
  }
}

export function createBrowserHub(deps: {
  drive: Drive; gate: ToolGate; who(sessionKey: string): string; now?: () => number;
  /** How long one CDP step may take; tests shorten it. */
  stepMs?: number;
}): BrowserHub {
  const now = deps.now ?? Date.now;
  const stepMs = deps.stepMs ?? STEP_MS;
  const states = new Map<string, TabState>();
  const current = new Map<string, string>();
  // Bumped per session by a stop of a tab it drives or its end: catches calls still waiting on the gate or the tab list.
  const epochs = new Map<string, number>();
  const epochOf = (key: string) => epochs.get(key) ?? 0;
  // Calls of a session that have started and not returned: each of them reports a stop itself.
  const inflight = new Map<string, number>();
  // Ref numbers for the whole hub, never reused: every renderer numbers its nodes from 1, so a backend id is no ref.
  let lastRef = 0;
  const arm = (st: TabState) => {
    st.halt = new Promise<never>((_, reject) => { st.cut = () => reject(new Failure(STOPPED)); });
    st.halt.catch(() => undefined);
  };
  /** Ends whatever step runs on the tab now, and every later one of the calls already started. */
  const end = (st: TabState) => {
    st.generation++;
    st.cut();
    arm(st);
  };
  const stateOf = (tab: string) => {
    let st = states.get(tab);
    if (!st) {
      st = { shown: false, paused: false, wide: false, mouse: 0, generation: 0, halt: undefined!, cut: undefined!, queue: Promise.resolve(), refs: new Map(), recent: [], last: "" };
      arm(st);
      states.set(tab, st);
    }
    return st;
  };
  const showBand = (tab: string, st: TabState) => {
    if (!st.shown || st.driver === undefined) return;
    deps.drive.band(tab, { who: deps.who(st.driver), last: st.last, paused: st.paused, wide: st.wide, recent: st.recent,
      always: deps.gate.always("browser", projectOf(st.driver)) });
  };
  const letGo = (tab: string, st: TabState) => {
    st.shown = false;
    st.paused = false;
    st.wide = false;
    st.driver = undefined;
    // The next debugger has new execution contexts.
    st.world = undefined;
    deps.drive.band(tab, undefined);
    deps.drive.detach(tab);
  };

  async function run(key: string, tool: BrowserTool, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    const epoch = epochOf(key);
    inflight.set(key, (inflight.get(key) ?? 0) + 1);
    try {
      return await drive(key, epoch, tool, args, signal);
    } finally {
      inflight.set(key, inflight.get(key)! - 1);
    }
  }

  async function drive(key: string, epoch: number, tool: BrowserTool, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    const verdict = await deps.gate.check("browser", key, signal);
    if (!verdict.ok) return verdict;
    const project = projectOf(key);
    const pc = key.split("::")[0];
    const list = (await deps.drive.tabs(project)).filter((t) => t.project === project && t.nodeId === pc);
    if (epochOf(key) !== epoch) return fail(STOPPED);
    if (tool === "browser_tabs") {
      return ok(JSON.stringify(list.map((t) => ({ tab: t.tab, ...shown(t), pc: t.nodeId, active: t.active,
        driving: states.get(t.tab)?.shown === true }))));
    }
    const named = args.tab === undefined ? undefined : str(args.tab);
    let info = named !== undefined ? list.find((t) => t.tab === named)
      : list.find((t) => t.tab === current.get(key)) ?? list.find((t) => t.active) ?? list[0];
    if (named !== undefined && !info) return fail(UNKNOWN_TAB);

    const url = tool === "browser_open" ? webUrl(str(args.url)) : undefined;
    if (tool === "browser_open" && url === undefined) return fail(NOT_WEB);
    const fresh = tool === "browser_open" && (args.newTab === true || !info);
    if (fresh) {
      const opened = await deps.drive.open(project, url!, true);
      if ("error" in opened) return fail(opened.error);
      info = opened;
    }
    if (!info) return fail(NO_TAB);
    const tab = info.tab;
    let contentsId = info.contentsId;
    let head = { tab, url: info.url, title: info.title };
    const st = stateOf(tab);
    const generation = st.generation;
    const alive = () => states.get(tab) === st && st.generation === generation && epochOf(key) === epoch && !st.paused;
    const why = () => (states.get(tab) !== st ? UNKNOWN_TAB : st.paused ? TOOK_OVER : STOPPED);

    // One call at a time per tab; the generation was taken on joining, so a stop also drops the calls waiting here.
    const before = st.queue;
    let leave!: () => void;
    st.queue = new Promise<void>((r) => { leave = r; });
    try {
      await before;
      if (!alive()) return fail(why());

      clearTimeout(st.idle);
      current.set(key, tab);
      st.driver = key;
      st.shown = true;
      st.last = [t(`drive.tool.${tool.replace(/^browser_/, "")}`), whatOf(tool, args)].filter(Boolean).join(" · ");
      st.recent.unshift({ at: now(), tool, what: whatOf(tool, args) });
      st.recent.length = Math.min(st.recent.length, RECENT_MAX);
      showBand(tab, st);
      return await act();
    } catch (err) {
      return fail(errorText(err));
    } finally {
      if (st.wide) {
        clearTimeout(st.idle);
        st.idle = setTimeout(() => {
          st.wide = false;
          showBand(tab, st);
        }, WIDE_IDLE_MS);
        st.idle.unref();
      }
      leave();
    }

    async function act(): Promise<ToolResult> {
      /** One call out of the hub: ends early on stop, close or pause, and after `ms` without an answer. */
      const step = async <T>(fn: () => Promise<T>, ms = stepMs): Promise<T> => {
        if (!alive()) throw new Failure(why());
        let timer: ReturnType<typeof setTimeout> | undefined;
        let out: T;
        try {
          out = await Promise.race([fn(), st.halt, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Failure(SILENT)), ms); })]);
        } catch (err) {
          if (!alive()) throw new Failure(why());
          throw err;
        } finally {
          clearTimeout(timer);
        }
        if (!alive()) throw new Failure(why());
        return out;
      };
      const send = async (method: string, params?: Record<string, unknown>, ms?: number) => {
        // Counted for the step, not the CDP answer: a press an alert never answers frees the mouse when its step ends.
        const mouse = method === "Input.dispatchMouseEvent";
        const press = mouse && params?.type === "mousePressed";
        if (mouse) st.mouse++;
        try {
          return await step(async () => {
            if (contentsId === undefined) throw new Failure(HIDDEN);
            return deps.drive.cdp(contentsId, method, params).catch((err: unknown) => {
              // DevTools took the debugger: the one attached after it has new execution contexts.
              if (isDevtools(err)) st.world = undefined;
              throw err;
            });
          }, ms);
        } finally {
          if (mouse) {
            st.mouse--;
            // The press focused the guest, taking the keyboard from the user's terminal: given back (a user's own press paused the tab).
            if (press && st.mouse === 0 && !st.paused) deps.drive.refocus(tab);
          }
        }
      };
      const page = async () => {
        const r = await send("Runtime.evaluate", { expression: "({ url: location.href, title: document.title })", returnByValue: true });
        const v = (r?.result?.value ?? {}) as { url?: unknown; title?: unknown };
        return shown({ url: str(v.url), title: str(v.title) });
      };
      const done = async (note = "") => ok(JSON.stringify(await page()) + note);
      /** A load that ended on an error page is no success: did-fail-load's net error, else the error page's own address. */
      const failedLoad = (url: string) => {
        const error = (contentsId === undefined ? undefined : deps.drive.loadError(contentsId)) ?? (url.startsWith("chrome-error://") ? "ERR_FAILED" : undefined);
        return error === undefined ? undefined : fail(`load_failed: ${error}`);
      };
      /** Polls until `test` is true or `ms` pass (each poll may take what is left); false if time ran out. */
      const until = async (ms: number, test: (left: number) => Promise<boolean>) => {
        const deadline = now() + ms;
        for (;;) {
          if (await test(Math.max(deadline - now(), POLL_MS))) return true;
          if (now() >= deadline) return false;
          await step(() => sleep(POLL_MS));
        }
      };
      const loaded = (href?: string) => until(LOAD_MS, async (left) => {
        const check = `document.readyState === "complete"${href === undefined ? "" : ` && location.href === ${JSON.stringify(href)}`}`;
        return (await send("Runtime.evaluate", { expression: check, returnByValue: true }, left))?.result?.value === true;
      });
      const frame = async (ms?: number) => (await send("Page.getFrameTree", undefined, ms))?.frameTree?.frame as { id?: string; loaderId?: string } | undefined;
      /** A ref of this tab's last snapshot, while the same document is loaded; otherwise stale. */
      const node = async (ref: unknown) => {
        const n = refOf(str(ref));
        const id = n === undefined ? undefined : st.refs.get(n);
        if (id === undefined || st.loader === undefined) throw new Failure(STALE);
        if ((await frame())?.loaderId !== st.loader) throw new Failure(STALE);
        return { backendNodeId: id };
      };
      const quad = async (ref: unknown, which: "content" | "border") => {
        const target = await node(ref);
        await send("DOM.scrollIntoViewIfNeeded", target);
        const q = ((await send("DOM.getBoxModel", target))?.model?.[which] ?? []) as number[];
        const xs = [q[0] ?? 0, q[2] ?? 0, q[4] ?? 0, q[6] ?? 0];
        const ys = [q[1] ?? 0, q[3] ?? 0, q[5] ?? 0, q[7] ?? 0];
        return { xs, ys };
      };
      const onGuest = (fn: (contentsId: number) => Promise<void>) => step(async () => {
        if (contentsId === undefined) throw new Failure(HIDDEN);
        return fn(contentsId);
      });
      const pressKey = async (name: string) => {
        const k = parseKey(name);
        if (!k) throw new Failure(`bad_key: ${JSON.stringify(name.slice(0, 40))} is not a key name; use names like Enter, ArrowDown, Control+a`);
        await onGuest((id) => deps.drive.key(id, k));
      };

      switch (tool) {
        case "browser_open": {
          if (!fresh) {
            const opened = await step(() => deps.drive.open(project, url!, false, tab));
            if ("error" in opened) return fail(opened.error);
            contentsId = opened.contentsId;
            head = { tab, url: opened.url, title: opened.title };
          }
          if (contentsId === undefined) return ok(`${JSON.stringify({ tab, ...shown(head) })}\nstill loading`);
          const complete = await loaded();
          const now = await page();
          return failedLoad(now.url) ?? ok(JSON.stringify({ tab, ...now }) + (complete ? "" : "\nstill loading"));
        }
        case "browser_snapshot": {
          // The loader first: a navigation between the two leaves the refs stale, never pointing into the new page.
          const loader = (await frame())?.loaderId;
          const nodes = ((await send("Accessibility.getFullAXTree"))?.nodes ?? []) as AxNode[];
          st.loader = loader;
          st.refs = new Map();
          const numbered = nodes.map((n) => {
            if (n.backendDOMNodeId === undefined) return n;
            st.refs.set(++lastRef, n.backendDOMNodeId);
            return { ...n, backendDOMNodeId: lastRef };
          });
          return ok(snapshotText(numbered));
        }
        case "browser_screenshot": {
          if (!st.wide) {
            st.wide = true;
            showBand(tab, st);
          }
          // Laid out and painted at that size; a page that cannot say so in time is shot as it is.
          const wide = `Math.abs(innerWidth - ${WIDE.width}) < 3 && new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`;
          const painted = () => until(WIDE_MS, async (left) => (await send("Runtime.evaluate", { expression: wide, awaitPromise: true, returnByValue: true }, left))?.result?.value === true)
            .catch((err: unknown) => { if (!(err instanceof Failure) || err.error !== SILENT) throw err; });
          await painted();
          let clip: { x: number; y: number; width: number; height: number } | undefined;
          if (args.ref !== undefined) {
            const { xs, ys } = await quad(args.ref, "border");
            const x = Math.min(...xs), y = Math.min(...ys);
            clip = { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
          }
          // Shown shrunk, a page is also drawn at that few pixels: its words came out a blur.
          let shot;
          try {
            await step(() => deps.drive.sharpen(tab, true));
            await painted();
            shot = await step(async () => contentsId === undefined ? undefined : deps.drive.capture(contentsId, clip));
          } finally {
            await deps.drive.sharpen(tab, false).catch(() => undefined);
          }
          if (!shot) return fail(HIDDEN);
          const size = shrinkTo(shot.width, shot.height);
          return { ok: true, content: [
            { type: "image", data: shot.jpeg.toString("base64"), mimeType: "image/jpeg" },
            { type: "text", text: `${size.width}×${size.height}, 배율 ${Number(size.scale.toFixed(2))}` },
          ] };
        }
        case "browser_click": {
          const { xs, ys } = await quad(args.ref, "content");
          // Asked last, right before the press: finding the element can take a busy page seconds.
          if (await step(() => deps.drive.typing())) {
            const objectId = (await send("DOM.resolveNode", await node(args.ref)))?.object?.objectId;
            await send("Runtime.callFunctionOn", { objectId, functionDeclaration: PRESS_FN, arguments: [{ value: args.double === true ? 2 : 1 }], userGesture: true });
            return done("\nclicked from inside the page, as the user is typing in Lepons; if nothing changed, browser_press_key Enter presses the same element");
          }
          const x = xs.reduce((a, b) => a + b) / 4, y = ys.reduce((a, b) => a + b) / 4;
          for (const clickCount of args.double === true ? [1, 2] : [1]) {
            await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount });
            await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount });
          }
          return done();
        }
        case "browser_type": {
          const target = await node(args.ref);
          const text = str(args.text);
          if (text) {
            // execCommand first: its input events are the ones a page expects of typing.
            const main = await frame();
            if (!st.world || st.world.loader !== main?.loaderId) {
              st.world = { loader: main?.loaderId, id: (await send("Page.createIsolatedWorld", { frameId: main?.id, worldName: "lepons-type" }))?.executionContextId };
            }
            const objectId = (await send("DOM.resolveNode", { ...target, executionContextId: st.world.id }))?.object?.objectId;
            const call = async (fn: string, arg?: string) => (await send("Runtime.callFunctionOn", {
              objectId, functionDeclaration: fn, arguments: arg === undefined ? [] : [{ value: arg }], returnByValue: true,
            }))?.result?.value;
            await call(FOCUS_FN);
            const before = await call(STATE_FN);
            if ((await call(INSERT_FN, text)) !== true || (await call(STATE_FN)) === before) {
              await send("DOM.focus", target);
              await onGuest((id) => deps.drive.insert(id, text));
              // Never a success unless something went in.
              if ((await call(STATE_FN)) === before) return fail(NOT_IN);
            }
          }
          if (args.submit === true) await pressKey("Enter");
          return done();
        }
        case "browser_press_key":
          await pressKey(str(args.key));
          return done();
        case "browser_scroll": {
          if (args.ref !== undefined) await send("DOM.scrollIntoViewIfNeeded", await node(args.ref));
          else if (typeof args.dy === "number") {
            const view = (await send("Page.getLayoutMetrics"))?.cssLayoutViewport ?? {};
            await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: (view.clientWidth ?? 0) / 2, y: (view.clientHeight ?? 0) / 2, deltaX: 0, deltaY: args.dy });
          } else return fail("bad_args: give ref or dy");
          return done();
        }
        case "browser_wait_for": {
          const seconds = Math.max(0, Math.min(typeof args.time === "number" ? args.time : WAIT_CAP_S, WAIT_CAP_S));
          const text = str(args.text), gone = str(args.textGone);
          if (!text && !gone) {
            await until(seconds * 1000, async () => false);
            return ok(`waited ${seconds} s`);
          }
          const has = (s: string) => `document.body.innerText.includes(${JSON.stringify(s)})`;
          const expression = `!!document.body && ${[text && has(text), gone && `!${has(gone)}`].filter(Boolean).join(" && ")}`;
          // The page's own scripts cannot fake the answer from an isolated world; a navigation drops it, so make it again.
          let world: number | undefined;
          const met = await until(seconds * 1000, async (left) => {
            if (world === undefined) {
              const frameId = (await frame(left))?.id;
              world = (await send("Page.createIsolatedWorld", { frameId, worldName: "lepons-wait" }, left))?.executionContextId;
            }
            try {
              return (await send("Runtime.evaluate", { expression, contextId: world, returnByValue: true }, left))?.result?.value === true;
            } catch (err) {
              if (err instanceof Failure || isDevtools(err)) throw err;
              world = undefined;
              return false;
            }
          });
          if (!met) return ok(`timed out after ${seconds} s`);
          return ok([text && `text appeared: ${JSON.stringify(text)}`, gone && `text gone: ${JSON.stringify(gone)}`].filter(Boolean).join("\n"));
        }
        case "browser_close":
          deps.drive.detach(tab);
          await step(() => deps.drive.close(tab));
          states.delete(tab);
          return ok(JSON.stringify({ closed: tab }));
        case "browser_back":
        case "browser_forward": {
          const history = await send("Page.getNavigationHistory");
          const back = tool === "browser_back";
          const to = history?.entries?.[(history?.currentIndex ?? 0) + (back ? -1 : 1)] as { id: number; url: string } | undefined;
          if (!to) return done(`\nnothing to go ${back ? "back" : "forward"} to`);
          await send("Page.navigateToHistoryEntry", { entryId: to.id });
          const complete = await loaded(to.url);
          const now = await page();
          return failedLoad(now.url) ?? ok(JSON.stringify(now) + (complete ? "" : "\nstill loading"));
        }
        default:
          return fail(`unknown_tool: ${String(tool)}`);
      }
    }
  }

  return {
    run,
    userInput(tab, kind) {
      const st = states.get(tab);
      // The AI's own mouse events fire the guest's mouse event; its keys are told apart where they are sent (pane-browser).
      if (!st || !st.shown || st.paused || (kind === "mouse" && st.mouse > 0)) return;
      st.paused = true;
      // Theirs now, at the pane's own size.
      st.wide = false;
      st.cut();
      arm(st);
      showBand(tab, st);
    },
    resume(tab) {
      const st = states.get(tab);
      if (!st?.paused) return;
      st.paused = false;
      showBand(tab, st);
    },
    stop(tab) {
      const st = states.get(tab);
      if (!st) return void deps.drive.band(tab, undefined);
      end(st);
      const driver = st.driver;
      if (driver !== undefined) {
        epochs.set(driver, epochOf(driver) + 1);
        // One press, one stopped call: a call in flight reports it, else the gate refuses the next one.
        deps.gate.stop("browser", driver, (inflight.get(driver) ?? 0) === 0);
      }
      letGo(tab, st);
    },
    closed(tab) {
      const st = states.get(tab);
      if (!st) return;
      states.delete(tab);
      end(st);
    },
    endSession(key) {
      epochs.set(key, epochOf(key) + 1);
      current.delete(key);
      for (const [tab, st] of states) {
        if (st.driver !== key) continue;
        end(st);
        letGo(tab, st);
      }
    },
  };
}
