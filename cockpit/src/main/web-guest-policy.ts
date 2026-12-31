// What a guest page in a pane's <webview> may do. Pure rules; index.ts wires them to Electron.
import { basename, dirname, extname, join } from "node:path";

import { FILE_SCHEME } from "../shared/file-address.ts";
import { isDevAddress, withoutCredentials } from "../shared/web-url.ts";

const isWeb = (url: string): boolean => {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

// A file Lepons serves (main/file-address.ts): only its own token's root is readable through it.
const isFileAddress = (url: string): boolean => new RegExp(`^${FILE_SCHEME}://`, "i").test(url);

const hostOf = (url: string): string | undefined => {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
};

// will-attach-webview: only the main window, only into one of the app's partitions, only a web page or a Lepons file.
export function admitAttach(i: { fromMainWindow: boolean; partition: unknown; src: unknown; knownPartition(p: string): boolean }): boolean {
  return i.fromMainWindow && typeof i.partition === "string" && i.knownPartition(i.partition)
    && typeof i.src === "string" && (i.src === "about:blank" || isWeb(i.src) || isFileAddress(i.src));
}

// The guest never reaches Node, a preload or Lepons' IPC, whatever the page markup asked for.
export function hardenGuestPrefs(prefs: Record<string, unknown>): void {
  delete prefs.preload;
  delete prefs.preloadURL;
  delete prefs.additionalArguments;
  Object.assign(prefs, { nodeIntegration: false, sandbox: true, contextIsolation: true, webSecurity: true,
    nodeIntegrationInSubFrames: false, allowRunningInsecureContent: false, webviewTag: false });
}

export function allowNavigate(url: string): boolean {
  return isWeb(url) || isFileAddress(url);
}

// A window the page opens becomes a new tab in the same pane, if it is a web page. Normalised, no user:pass@.
export function popupUrl(url: string): string | undefined {
  return isWeb(url) ? withoutCredentials(url) : undefined;
}

// window.open without a user gesture could otherwise fill the pane with tabs: one popup tab per guest every 2 s.
// Electron's window-open details carry no user-gesture flag, so time is the only check here.
export const POPUP_GAP_MS = 2000;
export function popupDue(last: number | undefined, now: number): boolean {
  return last === undefined || now - last >= POPUP_GAP_MS;
}

export type AppKey = "zoomIn" | "zoomOut" | "zoomReset" | "forward";

// The app's own keys, caught in the guest's before-input-event. The predicates copy the
// renderer's listeners (main.ts: palette P, view toggle M, Backquote, Comma) and the main
// window's zoom handler in createWindow; change them together.
export function appShortcut(input: { type: string; key: string; code: string; control: boolean; meta: boolean; shift: boolean; alt: boolean }, mac: boolean): AppKey | undefined {
  if (input.type !== "keyDown") return undefined;
  const { key, code, control, meta, shift, alt } = input;
  const either = control || meta;
  if (code === "KeyP" && !alt && (mac ? meta && !control && !shift : control && shift && !meta)) return "forward";
  if (code === "KeyM" && either && shift && !alt) return "forward";
  if (code === "Backquote" && either) return "forward";
  if (key === "," && either) return "forward";
  if (!(mac ? meta : control) || alt) return undefined;
  return key === "0" ? "zoomReset" : key === "=" || key === "+" ? "zoomIn" : key === "-" ? "zoomOut" : undefined;
}

// "그래도 열기" on a certificate error: that tab, that host (any port), that certificate, dev addresses only.
// Held in memory for the app's life, never saved.
export class CertGrants {
  private seen = new Map<string, string>();
  private granted = new Set<string>();

  saw(contentsId: number, url: string, fingerprint: string): void {
    const host = hostOf(url);
    if (host !== undefined) this.seen.set(`${contentsId}|${host}`, fingerprint);
  }

  grant(contentsId: number, url: string): boolean {
    const host = hostOf(url);
    const fingerprint = host === undefined ? undefined : this.seen.get(`${contentsId}|${host}`);
    if (fingerprint === undefined || !isDevAddress(url)) return false;
    this.granted.add(`${contentsId}|${host}|${fingerprint}`);
    return true;
  }

  allowed(contentsId: number, url: string, fingerprint: string): boolean {
    return this.granted.has(`${contentsId}|${hostOf(url)}|${fingerprint}`);
  }

  drop(contentsId: number): void {
    for (const keys of [this.seen, this.granted]) {
      for (const key of keys.keys()) if (key.startsWith(`${contentsId}|`)) keys.delete(key);
    }
  }
}

export function allowPermission(permission: string): boolean {
  return permission === "clipboard-sanitized-write";
}

// A name the page suggested, made safe for Windows, kept inside dir and not over an existing file:
// "a.zip", "a (1).zip", ...
export function freeDownloadPath(dir: string, name: string, exists: (path: string) => boolean): string {
  let base = basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  if (base.length > 200) {
    const long = extname(base);
    base = long.length < 200 ? base.slice(0, 200 - long.length) + long : base.slice(0, 200);
  }
  base = base.replace(/[. ]+$/, "") || "download";
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base)) base = `_${base}`;
  const ext = extname(base);
  const stem = base.slice(0, base.length - ext.length);
  let path = join(dir, base);
  for (let n = 1; exists(path); n++) path = join(dir, `${stem} (${n})${ext}`);
  return path;
}

/** The save dialog's file type: without one, a name typed anew is saved with no extension and nothing opens it. */
export function saveFilters(path: string): { name: string; extensions: string[] }[] {
  const ext = extname(path).slice(1);
  return ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : [];
}

/** The name the save dialog gave. Linux's adds no extension: `path`'s is added here, never over a file it did not ask about. */
export function savedName(to: string, path: string, exists: (path: string) => boolean, platform: string = process.platform): string {
  const ext = extname(path);
  const typed = extname(to);
  // The end of a date or a version ("v1.3", "2026.12.31 final") is no extension.
  const named = typed === ext || (typed !== "" && !/^\.(?:\d*|.*\s.*)$/.test(typed));
  return platform !== "linux" || !ext || named ? to : freeDownloadPath(dirname(to), basename(to) + ext, exists);
}

// Programs and shortcut-like files: these ask where to save (or cancel) instead of going straight to Downloads.
const DANGEROUS = new Set(["exe", "msi", "bat", "cmd", "com", "scr", "ps1", "vbs", "js", "jse", "wsf", "hta", "lnk", "url", "scf", "library-ms",
  "search-ms", "appref-ms", "reg", "cpl", "inf", "jar", "app", "command", "sh", "pkg"]);
export function dangerousDownload(name: string): boolean {
  return DANGEROUS.has(extname(name.replace(/[. ]+$/, "")).slice(1).toLowerCase());
}

// A page could start 50 .exe downloads and so open 50 save dialogs: one at a time per guest, and none for 2 s after
// it closes. "ask" shows the dialog; a download refused meanwhile is cancelled, the first of a burst with a toast.
export class SaveDialogGate {
  private open = new Set<number>();
  private closedAt = new Map<number, number>();
  private warned = new Set<number>();

  ask(contentsId: number, now: number): "ask" | "toast" | "quiet" {
    const last = this.closedAt.get(contentsId);
    if (this.open.has(contentsId) || (last !== undefined && now - last < 2000)) {
      if (this.warned.has(contentsId)) return "quiet";
      this.warned.add(contentsId);
      return "toast";
    }
    this.open.add(contentsId);
    this.warned.delete(contentsId);
    return "ask";
  }

  // Only for a dialog still marked open: a close after drop() (the tab went first) records nothing.
  closed(contentsId: number, now: number): void {
    if (!this.open.delete(contentsId)) return;
    this.closedAt.set(contentsId, now);
  }

  drop(contentsId: number): void {
    this.open.delete(contentsId);
    this.closedAt.delete(contentsId);
    this.warned.delete(contentsId);
  }
}

// The element's CSS-pixel rect in device pixels at the guest's zoom, grown to whole pixels.
export function captureRect(rect: { x: number; y: number; width: number; height: number }, zoom: number): { x: number; y: number; width: number; height: number } {
  const x = Math.floor(rect.x * zoom);
  const y = Math.floor(rect.y * zoom);
  return { x, y, width: Math.ceil((rect.x + rect.width) * zoom) - x, height: Math.ceil((rect.y + rect.height) * zoom) - y };
}

// An element pick (pane-browser.ts PICK_SCRIPT): what it reads and how much. The page's text is untrusted.
export const PICK_STYLES = ["display", "position", "box-sizing", "width", "height", "margin", "padding", "border", "border-radius", "color",
  "background-color", "font-family", "font-size", "font-weight", "line-height", "text-align", "flex-direction", "justify-content", "align-items",
  "gap", "z-index", "opacity"] as const;
export const PICK_HTML_MAX = 8192;
export const PICK_SELECTOR_MAX = 1024;
export const PICK_STYLE_MAX = 256;

/** The first `n` UTF-16 units of `s`, one fewer when the cut would split a surrogate pair. Runs inside the guest too (PICK_SCRIPT). */
export const cutText = (s: string, n: number): string => (s.length <= n ? s : s.slice(0, (s.charCodeAt(n - 1) & 0xfc00) === 0xd800 ? n - 1 : n));

export interface PickShape { selector: string; html: string; truncated: boolean; styles: Record<string, string>; rect: { x: number; y: number; width: number; height: number } }

/** The pick script's answer, if it has exactly the expected shape and limits; anything else (Esc's null included) is null. */
export function pickedShape(value: unknown): PickShape | null {
  if (typeof value !== "object" || value === null) return null;
  const { selector, html, truncated, styles, rect } = value as Record<string, unknown>;
  if (typeof selector !== "string" || selector.length > PICK_SELECTOR_MAX || typeof html !== "string" || html.length > PICK_HTML_MAX) return null;
  if (typeof truncated !== "boolean" || typeof styles !== "object" || styles === null || typeof rect !== "object" || rect === null) return null;
  const entries = Object.entries(styles);
  if (!entries.every(([name, v]) => (PICK_STYLES as readonly string[]).includes(name) && typeof v === "string" && v.length <= PICK_STYLE_MAX)) return null;
  const r = rect as Record<string, unknown>;
  const [x, y, width, height] = [r.x, r.y, r.width, r.height];
  if (![x, y, width, height].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0)) return null;
  return { selector, html, truncated, styles: Object.fromEntries(entries) as Record<string, string>, rect: { x: x as number, y: y as number, width: width as number, height: height as number } };
}
