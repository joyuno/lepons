// The main-process side of a pane's web tab: one session partition per PC, a remote PC's partition behind
// its own SOCKS proxy (web-route.ts), and the rules every <webview> guest lives by (web-guest-policy.ts).
// Only this file and renderer web-tab.ts touch <webview>.
import { app, dialog, ipcMain, nativeImage, session as sessions, webContents, type BrowserWindow, type Session, type WebContents, type WebPreferences } from "electron";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, readdir, rename, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { connect, type ConnectOptions } from "../ssh/connect.ts";
import { forwardKeepalive } from "../ssh/tunnel.ts";
import { FILE_SCHEME } from "../shared/file-address.ts";
import { channels, localNodeId, machineLabel, type NodeConfig, type PickedElement } from "../shared/ipc.ts";
import { TYPED_MS } from "../shared/keys.ts";
import { partitionFor, withoutCredentials, type RouteFailure } from "../shared/web-url.ts";
import { t } from "../i18n/i18n.ts";
import type { BrowserHub, Drive, TabInfo } from "./browser-drive.ts";
import { shrinkTo } from "./browser-snapshot.ts";
import { startSocksServer } from "./socks5.ts";
import { createWebRoute, type WebRoute } from "./web-route.ts";
import {
  admitAttach, allowNavigate, allowPermission, appShortcut, captureRect, CertGrants, cutText, dangerousDownload, freeDownloadPath, hardenGuestPrefs, pickedShape, popupDue, popupUrl, SaveDialogGate, savedName, saveFilters,
  PICK_HTML_MAX, PICK_SELECTOR_MAX, PICK_STYLE_MAX, PICK_STYLES,
} from "./web-guest-policy.ts";

/** The element pick's own JavaScript world: the page's scripts cannot see or change it. */
const PICK_WORLD = 1001;
/**
 * Outlines the element under the mouse; the click picks it, Esc gives up (null). The page sees none of the press: it is
 * taken on window in the capture phase. Listeners and outline go before the answer, a frame before, so the shot is clean.
 * Only the person's own input counts: a page's synthetic click or Esc is ignored. PICK_CANCEL (the pick button again) ends it as Esc.
 */
const PICK_SCRIPT = `(() => new Promise((resolve) => {
  const cut = ${cutText.toString()};
  const box = document.createElement("div");
  Object.assign(box.style, { position: "fixed", pointerEvents: "none", zIndex: "2147483647", boxSizing: "border-box", display: "none",
    border: "2px solid #3b82f6", background: "rgba(59, 130, 246, 0.15)" });
  document.documentElement.append(box);
  const swallow = (event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  const move = (event) => {
    if (!(event.target instanceof Element)) return;
    const r = event.target.getBoundingClientRect();
    Object.assign(box.style, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
  };
  const selector = (element) => {
    const parts = [];
    for (let at = element; at; at = at.parentElement) {
      if (at.id) { parts.unshift("#" + CSS.escape(at.id)); break; }
      if (at === document.documentElement) { parts.unshift("html"); break; }
      let n = 1;
      for (let s = at.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === at.localName) n++;
      parts.unshift(CSS.escape(at.localName) + ":nth-of-type(" + n + ")");
    }
    return parts.join(" > ");
  };
  const pressTypes = ["pointerdown", "pointerup", "mousedown", "mouseup"];
  const finish = (value) => {
    for (const type of pressTypes) removeEventListener(type, swallow, true);
    removeEventListener("click", click, true);
    removeEventListener("mousemove", move, true);
    removeEventListener("keydown", key, true);
    delete globalThis.leponsPickCancel;
    box.remove();
    if (value === null) return resolve(null);
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(value)));
  };
  function click(event) {
    if (!event.isTrusted) return;
    swallow(event);
    const element = event.target;
    if (!(element instanceof Element)) return;
    const html = element.outerHTML;
    const computed = getComputedStyle(element);
    const styles = {};
    for (const name of ${JSON.stringify(PICK_STYLES)}) styles[name] = cut(computed.getPropertyValue(name), ${PICK_STYLE_MAX});
    const r = element.getBoundingClientRect();
    const x = Math.max(0, r.left), y = Math.max(0, r.top);
    finish({
      selector: cut(selector(element), ${PICK_SELECTOR_MAX}),
      html: cut(html, ${PICK_HTML_MAX}),
      truncated: html.length > ${PICK_HTML_MAX},
      styles,
      rect: { x, y, width: Math.max(0, Math.min(innerWidth, r.right) - x), height: Math.max(0, Math.min(innerHeight, r.bottom) - y) },
    });
  }
  function key(event) {
    if (!event.isTrusted || event.key !== "Escape") return;
    swallow(event);
    finish(null);
  }
  for (const type of pressTypes) addEventListener(type, swallow, true);
  addEventListener("click", click, true);
  addEventListener("mousemove", move, true);
  addEventListener("keydown", key, true);
  globalThis.leponsPickCancel = () => finish(null);
}))()`;
const PICK_CANCEL = "globalThis.leponsPickCancel?.()";

/** Spike A: a guest that is not on screen never answers capturePage; after this the hub says tab_hidden. */
const CAPTURE_MS = 3000;
/** The CDP methods the browser hub sends (browser-drive.ts), and the focus emulation sent here; no other goes to a guest. */
const CDP_METHODS = new Set([
  "Emulation.setFocusEmulationEnabled", "Page.getFrameTree", "Page.getLayoutMetrics", "Page.createIsolatedWorld", "Page.getNavigationHistory",
  "Page.navigateToHistoryEntry", "Accessibility.getFullAXTree", "DOM.scrollIntoViewIfNeeded", "DOM.getBoxModel", "DOM.focus",
  "Input.dispatchMouseEvent", "Runtime.evaluate", "DOM.resolveNode", "Runtime.callFunctionOn",
]);
/** A screenshot JPEG over this is made again at a lower quality, once. */
const JPEG_MAX = 1 << 20;

/** A dangerous download's file before it moves to where the user chose (pane-browser will-download). */
const TEMP_PREFIX = "lepons-download-";

type SshNode = Extract<NodeConfig, { kind: "ssh" }>;
type RouteResult = { ok: true; partition: string } | { ok: false; error: string };

export interface PaneBrowser {
  admitWebview(host: WebContents, prefs: WebPreferences, params: Record<string, string>): boolean;
  guestCreated(guest: WebContents): void;
  /** A main-window webview guest on one of our partitions, or undefined. */
  guestFor(webContentsId: number): WebContents | undefined;
  nodeOfGuest(guest: WebContents): string | undefined;
  syncZoom(): void;
  forgetNode(nodeId: string): Promise<void>;
  /**
   * The browser hub's Drive: CDP, capture, detach and the band are done here; tabs, open and close are the renderer's
   * answers, and a TabInfo keeps its contentsId only for a pane guest of its own PC. `hub` is read when a guest's input
   * or end comes, so the hub may be made from this Drive.
   */
  drive(renderer: Pick<Drive, "tabs" | "open" | "close" | "typing" | "sharpen">, hub: () => Pick<BrowserHub, "userInput" | "closed"> | undefined): Drive;
}

export function registerPaneBrowser(deps: {
  mainWindow(): BrowserWindow | undefined;
  node(id: string): NodeConfig | undefined;
  ensureKeyReady(node: SshNode): Promise<{ ok: true } | { ok: false; reason: string }>;
  sshOptions(node: SshNode): ConnectOptions;
  zoom(kind: "zoomIn" | "zoomOut" | "zoomReset"): void;
  /** Answers a `lepons-file://` request (main/file-address.ts). */
  fileRequest(request: Request): Promise<Response>;
}): PaneBrowser {
  const mac = process.platform === "darwin";
  // A partition is here only once it is safe to load in: a remote one only after its proxy is in place, so a
  // webview can never attach to a remote partition that would still go out from this PC.
  const prepared = new Map<string, { nodeId: string; session: Session; route?: WebRoute; socks?: { port: number; close(): void } }>();
  const routing = new Map<string, Promise<RouteResult>>();
  const hooked = new WeakSet<Session>();
  const certs = new CertGrants();
  const saveDialogs = new SaveDialogGate();
  const loadErrors = new Map<number, string>();
  // app.getPath throws when it cannot find the folder (a deleted Downloads): a throw here would be a main-process error.
  const tempDir = () => { try { return app.getPath("temp"); } catch { return tmpdir(); } };
  // A crash between download and move leaves a temp file: those a day old go at startup.
  void readdir(tempDir()).then((names) => Promise.all(names.filter((n) => n.startsWith(TEMP_PREFIX)).map(async (n) => {
    const file = join(tempDir(), n);
    if (Date.now() - (await stat(file)).mtimeMs > 86_400_000) await rm(file, { force: true });
  }))).catch(() => undefined);
  const send = (channel: string, ...args: unknown[]) => {
    const window = deps.mainWindow();
    if (window && !window.isDestroyed()) window.webContents.send(channel, ...args);
  };

  const entryOf = (s: Session) => [...prepared.values()].find((entry) => entry.session === s);
  const nodeOfGuest = (guest: WebContents) => entryOf(guest.session)?.nodeId;
  const liveGuests = (s: Session) => webContents.getAllWebContents().some((wc) => !wc.isDestroyed() && wc.getType() === "webview" && wc.session === s);

  const hookSession = (s: Session) => {
    if (hooked.has(s)) return;
    hooked.add(s);
    s.protocol.handle(FILE_SCHEME, deps.fileRequest);
    s.setPermissionRequestHandler((_wc, permission, callback) => callback(allowPermission(permission)));
    s.setPermissionCheckHandler((_wc, permission) => allowPermission(permission));
    s.on("will-download", (event, item, wc) => {
      const id = wc.id; // the guest may be gone by the time the dialog answers
      let downloads: string | undefined;
      try { downloads = app.getPath("downloads"); } catch { /* no Downloads folder: the save dialog asks, from home */ }
      const path = freeDownloadPath(downloads ?? homedir(), item.getFilename(), existsSync);
      const name = basename(path);
      // Anything but a program or shortcut saves straight to Downloads and says so.
      if (downloads && !dangerousDownload(name)) {
        item.setSavePath(path);
        send(channels.webDownloaded, "started", name, dirname(path));
        item.once("done", (_e, state) => {
          if (state !== "cancelled") send(channels.webDownloaded, state, name, dirname(path));
        });
        return;
      }
      // A program or shortcut asks where to save, in a dialog on the app's window, one at a time per page.
      const verdict = saveDialogs.ask(id, Date.now());
      if (verdict !== "ask") {
        event.preventDefault();
        if (verdict === "toast") send(channels.webDownloaded, "refused", name, dirname(path));
        return;
      }
      // The save path must be set here, before the answer: it goes to a nameless temp file and moves once both are in.
      const temp = join(tempDir(), `${TEMP_PREFIX}${randomUUID()}`);
      item.setSavePath(temp);
      const window = deps.mainWindow();
      const options = { defaultPath: path, filters: saveFilters(path) };
      const asked = (window && !window.isDestroyed() ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options))
        .then((r) => (r.canceled || !r.filePath ? undefined : savedName(r.filePath, path, existsSync)), () => undefined)
        .finally(() => saveDialogs.closed(id, Date.now()));
      void asked.then((to) => {
        if (!to) item.cancel();
      });
      item.once("done", (_e, state) => void asked.then(async (to) => {
        if (state === "completed" && to) {
          try {
            await rename(temp, to).catch(async () => {
              await copyFile(temp, to); // another drive, or the temp file held (antivirus scan)
              await rm(temp, { force: true }).catch(() => undefined); // the file is at `to`: a stuck temp is no failure
            });
            return send(channels.webDownloaded, "completed", basename(to), dirname(to));
          } catch {
            state = "interrupted";
          }
        }
        await rm(temp, { force: true }).catch(() => undefined);
        if (state === "interrupted" && to) send(channels.webDownloaded, "interrupted", basename(to), dirname(to));
      }));
    });
  };

  const prepare = async (nodeId: string, token: Promise<RouteResult>): Promise<RouteResult> => {
    const node = deps.node(nodeId);
    if (!node) return { ok: false, error: t("web.routeFailed", { pc: nodeId, detail: "unknown PC" }) };
    const partition = partitionFor(nodeId);
    const s = sessions.fromPartition(partition);
    hookSession(s);
    if (node.kind !== "ssh") {
      prepared.set(partition, { nodeId, session: s });
      return { ok: true, partition };
    }
    const fail = (detail: string): RouteResult => ({ ok: false, error: t("web.routeFailed", { pc: machineLabel(node), detail }) });
    const key = await deps.ensureKeyReady(node);
    if (!key.ok) return fail(key.reason);
    const route = createWebRoute({
      dial: async () => {
        const now = deps.node(nodeId);
        if (now?.kind !== "ssh") return { ok: false, detail: "unknown PC" };
        let options: ConnectOptions;
        try {
          options = deps.sshOptions(now);
        } catch (e) {
          return { ok: false, detail: e instanceof Error ? e.message : String(e) };
        }
        const r = await connect({ ...options, keepalive: forwardKeepalive });
        if (!r.ok) return { ok: false, detail: r.detail };
        // An error on a link nobody is waiting on would otherwise be thrown in main.
        r.connection.client.on("error", () => undefined);
        return { ok: true, client: r.connection.client };
      },
      hasTabs: () => liveGuests(s),
    });
    let socks: { port: number; close(): void };
    try {
      socks = await startSocksServer(route.open);
    } catch (e) {
      route.drop();
      return fail(e instanceof Error ? e.message : String(e));
    }
    const undo = (detail: string) => {
      route.drop();
      socks.close();
      return fail(detail);
    };
    // Everything goes to our SOCKS server, loopback included; it sends dev addresses over SSH to the PC and the
    // rest straight out from this PC (spike B: PAC cannot route loopback; the user's split lives in web-route).
    try {
      await s.setProxy({ mode: "fixed_servers", proxyRules: `socks5://127.0.0.1:${socks.port}`, proxyBypassRules: "<-loopback>" });
      const resolved = await s.resolveProxy("http://localhost/");
      if (!resolved.toLowerCase().includes(`socks5 127.0.0.1:${socks.port}`)) return undo(`proxy not applied (${resolved})`);
    } catch (e) {
      return undo(e instanceof Error ? e.message : String(e));
    }
    if (routing.get(nodeId) !== token) return undo("PC removed"); // forgotten while this was being set up
    prepared.set(partition, { nodeId, session: s, route, socks });
    return { ok: true, partition };
  };

  const webRoute = (nodeId: string): Promise<RouteResult> => {
    const cached = routing.get(nodeId);
    if (cached) return cached;
    let token!: Promise<RouteResult>;
    token = Promise.resolve()
      .then(() => prepare(nodeId, token))
      .catch((e: unknown) => {
        const node = deps.node(nodeId);
        return { ok: false as const, error: t("web.routeFailed", { pc: node ? machineLabel(node) : nodeId, detail: String(e) }) };
      })
      .then((r) => {
        if (!r.ok && routing.get(nodeId) === token) routing.delete(nodeId); // a failure is not kept: the next call tries again
        return r;
      });
    routing.set(nodeId, token);
    return token;
  };

  const guestFor = (id: number): WebContents | undefined => {
    const wc = webContents.fromId(id);
    if (!wc || wc.isDestroyed() || wc.getType() !== "webview") return undefined;
    const host = deps.mainWindow()?.webContents;
    return host && wc.hostWebContents?.id === host.id && nodeOfGuest(wc) !== undefined ? wc : undefined;
  };

  // The renderer's tab id ("web-N") of each guest the hub was told of, from the TabInfo it got.
  const tabOfGuest = new Map<number, string>();
  let driven: (() => Pick<BrowserHub, "userInput" | "closed"> | undefined) | undefined;
  /** An AI's key is on its way to a page: before-input-event fires inside sendInputEvent, and that one is not the person's. */
  let sending = false;
  /** When the person last typed in any page of a pane: their keys there never reach the renderer. */
  let guestTypedAt = -Infinity;
  const guestInput = (id: number, kind: "mouse" | "key") => {
    const tab = tabOfGuest.get(id);
    if (tab !== undefined) driven?.()?.userInput(tab, kind);
  };
  const learn = (info: TabInfo): TabInfo => {
    const found = info.contentsId === undefined ? undefined : guestFor(info.contentsId);
    const guest = found && nodeOfGuest(found) === info.nodeId ? found : undefined;
    for (const [id, tab] of tabOfGuest) {
      if (tab !== info.tab || id === guest?.id) continue;
      // A link dropped: that guest is no longer driven as this tab.
      tabOfGuest.delete(id);
      const old = guestFor(id);
      if (old?.debugger.isAttached()) old.debugger.detach();
    }
    if (!guest) return { ...info, contentsId: undefined };
    tabOfGuest.set(guest.id, info.tab);
    return info;
  };
  const guestOfTab = (tab: string) => {
    const id = [...tabOfGuest].find(([, t]) => t === tab)?.[0];
    return id === undefined ? undefined : guestFor(id);
  };
  /** One debugger per guest, attached on first use and kept; none while DevTools holds the guest. */
  const attached = async (contentsId: number): Promise<WebContents> => {
    const guest = guestFor(contentsId);
    if (!guest) throw new Error("the tab is gone");
    if (guest.isDevToolsOpened()) throw { devtools: true };
    const debug = guest.debugger;
    try {
      if (!debug.isAttached()) {
        debug.attach("1.3");
        // The page believes it has focus, so typing works without taking the user's keyboard focus.
        await debug.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true }).catch((err: unknown) => {
          debug.detach();
          throw err;
        });
      }
      return guest;
    } catch (err) {
      if (!guest.isDestroyed() && guest.isDevToolsOpened()) throw { devtools: true };
      throw err;
    }
  };
  /** Only the hub's methods. */
  const cdp = async (contentsId: number, method: string, params?: Record<string, unknown>): Promise<unknown> => {
    if (!CDP_METHODS.has(method)) throw new Error(`CDP method not allowed: ${method}`);
    const guest = await attached(contentsId);
    try {
      return await guest.debugger.sendCommand(method, params);
    } catch (err) {
      // DevTools opened meanwhile and took the guest from us.
      if (!guest.isDestroyed() && guest.isDevToolsOpened()) throw { devtools: true };
      throw err;
    }
  };
  const capture = async (contentsId: number, clip?: { x: number; y: number; width: number; height: number }) => {
    const guest = guestFor(contentsId);
    if (!guest) return undefined;
    let rect: typeof clip;
    if (clip) {
      // As the pick does: x and y from 0, keeping the far edges; anything not a real area is no picture, never the whole page.
      if (![clip.x, clip.y, clip.width, clip.height].every(Number.isFinite)) return undefined;
      const x = Math.max(0, clip.x), y = Math.max(0, clip.y);
      rect = { x, y, width: clip.x + clip.width - x, height: clip.y + clip.height - y };
      if (rect.width < 1 || rect.height < 1) return undefined;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A back tab is made visible under the front one by the renderer while it is driven (Task 7); if not, no answer.
    const image = await Promise.race([
      (rect ? guest.capturePage(captureRect(rect, guest.getZoomFactor())) : guest.capturePage()).catch(() => undefined),
      new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), CAPTURE_MS); }),
    ]);
    clearTimeout(timer);
    if (!image || image.isEmpty()) return undefined;
    const { width, height } = image.getSize();
    const size = shrinkTo(width, height);
    const small = size.scale < 1 ? image.resize({ width: size.width, height: size.height, quality: "good" }) : image;
    // A page with no background of its own is see-through here, white on screen (the webview's), and came out black in the JPEG.
    const pixels = small.toBitmap();
    for (let i = 0; i < pixels.length; i += 4) {
      const lack = 255 - pixels[i + 3]!;
      if (lack) for (let c = i; c < i + 4; c++) pixels[c]! += lack; // premultiplied
    }
    const solid = nativeImage.createFromBitmap(pixels, small.getSize());
    const jpeg = solid.toJPEG(80);
    return { jpeg: jpeg.length > JPEG_MAX ? solid.toJPEG(60) : jpeg, width, height };
  };

  const closeRoute = (entry: { route?: WebRoute; socks?: { close(): void } }) => {
    entry.route?.drop();
    entry.socks?.close();
  };

  app.on("certificate-error", (event, wc, url, _error, certificate, callback) => {
    if (!guestFor(wc.id)) return; // not ours: Electron's default refusal stands
    event.preventDefault();
    const allowed = certs.allowed(wc.id, url, certificate.fingerprint);
    if (!allowed) certs.saw(wc.id, url, certificate.fingerprint);
    callback(allowed);
  });
  // With no handler Electron hands any https site that asks the first matching certificate in the OS store (a
  // corporate VPN or Wi-Fi one on Windows). A pane page gets none.
  app.on("select-client-certificate", (event, wc, _url, _list, callback) => {
    if (!guestFor(wc.id)) return;
    event.preventDefault();
    callback();
  });
  app.once("will-quit", () => {
    for (const entry of prepared.values()) closeRoute(entry);
  });

  ipcMain.handle(channels.webRoute, (_event, nodeId: unknown) =>
    typeof nodeId === "string" ? webRoute(nodeId) : { ok: false, error: t("web.routeFailed", { pc: "", detail: "bad request" }) });
  ipcMain.handle(channels.webStatus, (_event, nodeId: unknown, url: unknown): RouteFailure | undefined => {
    if (typeof nodeId !== "string" || typeof url !== "string") return undefined;
    const route = prepared.get(partitionFor(nodeId))?.route;
    if (!route) return undefined;
    try {
      const parsed = new URL(url);
      return route.failure(parsed.hostname.replace(/^\[|\]$/g, ""), Number(parsed.port) || (parsed.protocol === "https:" ? 443 : 80));
    } catch {
      return undefined;
    }
  });
  ipcMain.handle(channels.webGrantCert, (_event, contentsId: unknown, url: unknown): boolean =>
    typeof contentsId === "number" && typeof url === "string" && guestFor(contentsId) !== undefined && certs.grant(contentsId, url));
  ipcMain.handle(channels.webCapture, async (_event, contentsId: unknown): Promise<Uint8Array | undefined> => {
    const guest = typeof contentsId === "number" ? guestFor(contentsId) : undefined;
    const image = await guest?.capturePage().catch(() => undefined);
    return image && !image.isEmpty() ? image.toPNG() : undefined;
  });
  ipcMain.handle(channels.webPickCancel, async (_event, contentsId: unknown): Promise<void> => {
    const guest = typeof contentsId === "number" ? guestFor(contentsId) : undefined;
    await guest?.executeJavaScriptInIsolatedWorld(PICK_WORLD, [{ code: PICK_CANCEL }]).catch(() => undefined);
  });
  ipcMain.handle(channels.webPick, async (_event, contentsId: unknown): Promise<PickedElement | null> => {
    const guest = typeof contentsId === "number" ? guestFor(contentsId) : undefined;
    if (!guest) return null;
    // A page left mid-pick never answers (its world is gone): as Esc, then.
    let stopWatching = () => {};
    const left = new Promise<null>((resolve) => {
      const gone = () => resolve(null);
      guest.once("did-navigate", gone).once("destroyed", gone).once("render-process-gone", gone);
      stopWatching = () => guest.off("did-navigate", gone).off("destroyed", gone).off("render-process-gone", gone);
    });
    const answer = await Promise.race([guest.executeJavaScriptInIsolatedWorld(PICK_WORLD, [{ code: PICK_SCRIPT }], true).catch(() => null), left]);
    stopWatching();
    const picked = pickedShape(answer);
    if (!picked || guest.isDestroyed()) return null;
    const { rect, ...element } = picked;
    const image = rect.width >= 1 && rect.height >= 1 ? await guest.capturePage(captureRect(rect, guest.getZoomFactor())).catch(() => undefined) : undefined;
    return { ...element, url: cutText(withoutCredentials(guest.getURL()), 2048), ...(image && !image.isEmpty() ? { image: image.toPNG() } : {}) };
  });

  return {
    admitWebview(host, prefs, params) {
      const ok = admitAttach({
        fromMainWindow: host === deps.mainWindow()?.webContents,
        partition: prefs.partition,
        src: params.src,
        knownPartition: (p) => prepared.has(p),
      });
      if (ok) {
        hardenGuestPrefs(prefs as Record<string, unknown>);
        delete params.preload;
        // Without the allowpopups attribute Chromium drops window.open before setWindowOpenHandler sees it; that
        // handler always denies and offers the page as a new tab instead, so nothing real ever opens.
        (prefs as Record<string, unknown>).disablePopups = false;
      }
      return ok;
    },

    guestCreated(guest) {
      const id = guest.id;
      const s = guest.session;
      guest.on("will-navigate", (event, url) => {
        if (!allowNavigate(url)) event.preventDefault();
      });
      guest.on("will-attach-webview", (event) => event.preventDefault());
      // The last main-frame load's net error, for the hub (ERR_ABORTED is a load another one replaced, no failure).
      guest.on("did-start-navigation", (details) => {
        if (details.isMainFrame && !details.isSameDocument) loadErrors.delete(id);
      });
      guest.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
        if (isMainFrame && code !== -3) loadErrors.set(id, `${description} (${code})`);
      });
      let lastPopup: number | undefined;
      guest.setWindowOpenHandler(({ url }) => {
        const open = popupUrl(url);
        const now = Date.now();
        if (open && popupDue(lastPopup, now)) {
          lastPopup = now;
          send(channels.webPopup, id, open);
        }
        return { action: "deny" };
      });
      // A real press is the user taking the tab back (the hub ignores the mouse events its own CDP clicks fire, spike B).
      guest.on("before-mouse-event", (_event, mouse) => {
        if (mouse.type === "mouseDown") guestInput(id, "mouse");
      });
      guest.on("before-input-event", (event, input) => {
        if (sending) return;
        if (input.type === "keyDown") {
          guestTypedAt = Date.now();
          guestInput(id, "key");
        }
        const kind = appShortcut(input, mac);
        if (!kind) return;
        event.preventDefault();
        if (kind === "forward") {
          send(channels.webKey, { key: input.key, code: input.code, ctrlKey: input.control, shiftKey: input.shift, altKey: input.alt, metaKey: input.meta });
        } else deps.zoom(kind);
      });
      const nodeId = nodeOfGuest(guest);
      if (nodeId !== undefined && nodeId !== localNodeId) guest.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
      guest.once("destroyed", () => {
        loadErrors.delete(id);
        certs.drop(id);
        saveDialogs.drop(id);
        // The web tab closed (its webview lives as long as the tab).
        const tab = tabOfGuest.get(id);
        tabOfGuest.delete(id);
        if (tab !== undefined) driven?.()?.closed(tab);
        // The PC's last remote tab closed: its SSH link goes too (the SOCKS port stays, so setProxy holds).
        setImmediate(() => {
          if (!liveGuests(s)) entryOf(s)?.route?.drop();
        });
      });
    },

    guestFor,
    nodeOfGuest,

    // Spike C: a guest follows its host's zoom by itself, so there is nothing to push.
    syncZoom() {},

    async forgetNode(nodeId) {
      routing.delete(nodeId);
      const partition = partitionFor(nodeId);
      const entry = prepared.get(partition);
      prepared.delete(partition);
      if (entry) closeRoute(entry);
      // A PC added back under the same id does not inherit the old logins, or the old pages from the HTTP cache.
      const s = sessions.fromPartition(partition);
      await Promise.all([s.clearStorageData(), s.clearCache()]).catch(() => undefined);
    },

    drive(renderer, hub) {
      driven = hub;
      return {
        tabs: async (project) => (await renderer.tabs(project)).map(learn),
        open: async (project, url, newTab, tab) => {
          const opened = await renderer.open(project, url, newTab, tab);
          return "error" in opened ? opened : learn(opened);
        },
        close: (tab) => renderer.close(tab),
        async key(contentsId, { keyCode, modifiers, char }) {
          const guest = await attached(contentsId);
          sending = true;
          try {
            for (const type of char ? ["keyDown", "char", "keyUp"] as const : ["keyDown", "keyUp"] as const) guest.sendInputEvent({ type, keyCode, modifiers });
          } finally {
            sending = false;
          }
        },
        insert: async (contentsId, text) => (await attached(contentsId)).insertText(text),
        typing: async () => Date.now() - guestTypedAt < TYPED_MS || renderer.typing(),
        sharpen: async (tab, on) => {
          await renderer.sharpen(tab, on);
          // Minimized, Lepons draws nothing, and the page never heard of its new scale: a picture of the window draws it once.
          if (on && deps.mainWindow()?.isMinimized()) {
            await Promise.race([
              deps.mainWindow()?.webContents.capturePage({ x: 0, y: 0, width: 1, height: 1 }, { stayHidden: false }).catch(() => undefined),
              new Promise((resolve) => setTimeout(resolve, 500)),
            ]);
          }
        },
        cdp,
        capture,
        loadError: (contentsId) => loadErrors.get(contentsId),
        band: (tab, band) => send(channels.driveBand, tab, band ?? null),
        refocus: (tab) => send(channels.driveRefocus, tab),
        detach(tab) {
          const guest = guestOfTab(tab);
          if (guest?.debugger.isAttached()) guest.debugger.detach();
        },
      };
    },
  };
}
