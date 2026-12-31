/**
 * A web page in a pane tab: its overlay (toolbar, then the page), laid over the
 * pane's slot from outside the pane tree like a file's (main.ts positionFileOverlays),
 * so moving panes never reloads it. Only this file and main/pane-browser.ts touch <webview>.
 */
import type { WebviewTag } from "electron";
import { t } from "../i18n/i18n.ts";
import type { DriveBand } from "../main/browser-drive.ts";
import { FILE_SCHEME, fileAt } from "../shared/file-address.ts";
import type { RouteFailure } from "../shared/web-url.ts";
import { TYPED_MS } from "../shared/keys.ts";
import { fileKind } from "./file-view.ts";
import { attachHover } from "./hover.ts";
import { lucideIcon, type lucide } from "./lucide.ts";
import { addressText, enterAddress, failureCard, pickedBlock, type CardAction } from "./web-tab-rules.ts";
import type { PaneWeb } from "./workspace.ts";

export interface WebTabDeps {
  overlayHost: HTMLElement;
  machine(nodeId: string): { label: string; remote: boolean; live: boolean } | undefined;
  focusOwner(web: PaneWeb): void;
  changed(web: PaneWeb): void;
  reconnect(nodeId: string): void;
  /** A shot of the page or a picked element for the AI of the tab's folder: into its input, never sent. */
  handToAi(web: PaneWeb, picture: Uint8Array | undefined, text?: string): void;
  /** Whether handToAi has an AI to go to; false: it has said so. */
  hasAi(web: PaneWeb): boolean;
  /** The folder whose pane holds the tab, for the band's "이 폴더 항상 허용 취소". */
  project(web: PaneWeb): string | undefined;
  /** A file's tab whose file has an editor (HTML): that file in its editor tab. */
  edit(web: PaneWeb): void;
}

interface Tab {
  id: string;
  web: PaneWeb;
  bar: HTMLElement;
  body: HTMLElement;
  address: HTMLInputElement;
  back: HTMLButtonElement;
  forward: HTMLButtonElement;
  reload: HTMLButtonElement;
  pick: HTMLButtonElement;
  /** "Open in your browser": hidden on a file's address, which no outside browser can read. */
  external: HTMLButtonElement;
  /** "Edit": shown while the tab shows a file the editor opens. */
  edit: HTMLButtonElement;
  /** Over the page while it shows a file from the internet (files.fromInternet). */
  notice: HTMLElement;
  /** The last file address the tab showed and its file: coming back to its folder's addresses (Back) knows the file again. */
  lastFile?: { url: string; file: string };
  /** Over the page while an element pick runs. */
  hint: HTMLElement;
  picking: boolean;
  view?: WebviewTag;
  /** Counts main-frame navigations: a failure card that waited on webStatus is dropped if the page moved on. */
  nav: number;
  /** dom-ready seen: the webview's methods work from then on. */
  ready: boolean;
  contentsId?: number;
  loading: boolean;
  card?: HTMLElement;
  /** Remote PC not live: no webview yet. */
  waiting: boolean;
  /** The pcDown card is up, for wakeWebTabs to reload once the PC is back. */
  pcDown: boolean;
  wasLive: boolean;
  making: boolean;
  dropped: boolean;
  /** Counts sharpen calls: one overtaken while it waits does no more. */
  sharpened?: number;
  /** Drawn at full scale for a shot now (sharpen). */
  sharp?: boolean;
  /** An AI drives the tab: its band under the toolbar. */
  driving?: DriveBand;
  band?: HTMLElement;
  /** Waiting for the next dom-ready (an AI's open): the guest's id, or undefined if none came. */
  waiters: Array<(contentsId: number | undefined) => void>;
}

let deps: WebTabDeps;
const ids = new WeakMap<PaneWeb, string>();
let lastId = 0;
const tabs = new Map<string, Tab>();
const tabOf = (web: PaneWeb) => tabs.get(webTabId(web));

export function initWebTabs(given: WebTabDeps): void {
  deps = given;
}

/** "web-N", stable while the tab lives: two tabs on one address, or a page navigating, stay told apart. */
export function webTabId(web: PaneWeb): string {
  let id = ids.get(web);
  if (!id) ids.set(web, (id = `web-${++lastId}`));
  return id;
}
export const webById = (id: string): PaneWeb | undefined => tabs.get(id)?.web;
export const webContentsIdOf = (web: PaneWeb): number | undefined => tabOf(web)?.contentsId;
export const webByContentsId = (id: number): PaneWeb | undefined => [...tabs.values()].find((tab) => tab.contentsId === id)?.web;
export const toolbarOf = (web: PaneWeb): HTMLElement | undefined => tabOf(web)?.bar;

const liveNow = (web: PaneWeb): boolean => {
  const machine = deps.machine(web.nodeId);
  return !machine?.remote || machine.live;
};

function barButton(icon: keyof typeof lucide, label: string, run: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "paneBtn";
  button.append(lucideIcon(icon));
  button.setAttribute("aria-label", label);
  attachHover(button, () => button.getAttribute("aria-label") ?? "");
  button.addEventListener("click", run);
  return button;
}

/** Another PC's name, for the address box; undefined on this PC. */
function pcOf(web: PaneWeb): string | undefined {
  const machine = deps.machine(web.nodeId);
  return machine?.remote ? machine.label : undefined;
}

/** What the address box shows without focus (addressText). */
function paintAddress(tab: Tab): void {
  if (document.activeElement === tab.address) return;
  tab.address.value = addressText(tab.web, false, pcOf(tab.web));
}

function paintButtons(tab: Tab): void {
  tab.back.disabled = !tab.ready || !tab.view!.canGoBack();
  tab.forward.disabled = !tab.ready || !tab.view!.canGoForward();
  tab.external.hidden = tab.web.file !== undefined || isFileAddress(tab.web.url);
  tab.edit.hidden = tab.web.file === undefined || fileKind(tab.web.file) !== "html";
  tab.reload.replaceChildren(lucideIcon(tab.loading ? "x" : "rotateCw"));
  tab.reload.setAttribute("aria-label", t(tab.loading ? "web.stop" : "web.reload"));
}

function setPicking(tab: Tab, on: boolean): void {
  tab.picking = on;
  tab.pick.setAttribute("aria-pressed", String(on));
  tab.hint.hidden = !on;
}

/** The person clicks an element in the page; Esc or a second press of the button gives up. */
function pick(tab: Tab): void {
  if (!tab.ready || tab.contentsId === undefined) return;
  // A page that swallows clicks and Esc still lets go here.
  if (tab.picking) return void window.cockpit.webPickCancel(tab.contentsId).catch(() => undefined);
  if (!deps.hasAi(tab.web)) return;
  setPicking(tab, true);
  // At the pane's size from here: the click takes the tab from an AI (browser-drive.ts), and the picture is of where it was.
  tab.web.overlay?.classList.remove("wide");
  // Keys to the page, so its Esc reaches the pick.
  tab.view!.focus();
  void window.cockpit.webPick(tab.contentsId).catch(() => null).then((picked) => {
    if (picked && !tab.dropped) deps.handToAi(tab.web, picked.image, pickedBlock(picked));
  }).finally(() => setPicking(tab, false));
}

function shoot(tab: Tab): void {
  // One shot at a time: the end of one would shrink the page under the other.
  if (tab.contentsId === undefined || tab.sharp) return;
  const id = tab.contentsId;
  void sharpen(tab.id, true).then(() => window.cockpit.webCapture(id)).catch(() => undefined).then((bytes) => {
    void sharpen(tab.id, false);
    if (bytes && !tab.dropped) deps.handToAi(tab.web, bytes);
  });
}

function go(tab: Tab, url: string): void {
  if (tab.view && tab.ready) void tab.view.loadURL(url).catch(() => undefined); // did-fail-load says why
  else if (tab.view) tab.view.src = url;
  else {
    tab.web.url = url;
    deps.changed(tab.web);
    void makeView(tab);
  }
}

function hideCard(tab: Tab): void {
  tab.card?.remove();
  tab.card = undefined;
  tab.pcDown = false;
  tab.waiting = false;
}

function showCard(tab: Tab, text: string, actions: Array<[string, () => void]>): void {
  hideCard(tab);
  const card = document.createElement("div");
  card.className = "paneMessage webCard";
  const line = document.createElement("p");
  line.textContent = text;
  const row = document.createElement("div");
  row.className = "row";
  actions.forEach(([label, run], index) => {
    const button = document.createElement("button");
    button.type = "button";
    if (index === 0) button.className = "go";
    button.textContent = label;
    button.addEventListener("click", run);
    row.append(button);
  });
  card.append(line, row);
  tab.body.append(card);
  tab.card = card;
}

const isFileAddress = (url: string): boolean => url.toLowerCase().startsWith(`${FILE_SCHEME}://`);

function external(tab: Tab, url: string): void {
  if (isFileAddress(url)) return;
  void window.cockpit.openLink(tab.web.nodeId, url);
}

async function failed(tab: Tab, error: string, url: string): Promise<void> {
  const machine = deps.machine(tab.web.nodeId);
  const seen = tab.nav;
  // A file's tab never goes through the PC's link: no route to ask about.
  const route: RouteFailure | undefined = machine?.remote && tab.web.file === undefined ? await window.cockpit.webStatus(tab.web.nodeId, url) : undefined;
  if (tab.dropped || tab.nav !== seen) return;
  // Chromium's names come bare (ERR_...); strip a "net::" all the same.
  const card = failureCard({ error: error.replace(/^net::/, ""), url, ...(route ? { route } : {}), pc: machine?.label ?? tab.web.nodeId });
  if (!card) return;
  const runs: Record<CardAction, [string, () => void]> = {
    retry: [t("web.retry"), () => go(tab, url)],
    external: [t("web.external"), () => external(tab, url)],
    // Only the page's link went down while the PC stays live: going again dials a new link (main drops a dead one).
    // The PC itself down: connect it, and wakeWebTabs reloads the page once it is back.
    reconnect: [t("web.reconnect"), () => (liveNow(tab.web) ? go(tab, url) : deps.reconnect(tab.web.nodeId))],
    proceed: [t("web.proceed"), () => {
      if (tab.contentsId !== undefined) void window.cockpit.webGrantCert(tab.contentsId, url).then(() => go(tab, url));
    }],
  };
  showCard(tab, card.text, card.actions.filter((action) => action !== "external" || tab.web.file === undefined).map((action) => runs[action]));
  tab.pcDown = route === "down";
}

/** The internet file's notice, as main finds the file's Mark of the Web; hidden for any other page. */
function paintNotice(tab: Tab): void {
  const file = tab.web.file;
  if (file === undefined) return void (tab.notice.hidden = true);
  void window.cockpit.fileFromInternet(tab.web.nodeId, file).catch(() => false).then((marked) => {
    if (tab.web.file === file) tab.notice.hidden = !marked;
  });
}

/** A file's tab loads its file again at an address asked for anew (its PC may have been re-added, its token gone). */
function reloadFile(tab: Tab, file: string): void {
  void window.cockpit.fileAddress(tab.web.nodeId, file).catch(() => undefined).then((url) => {
    if (tab.dropped) return;
    if (!url) return fileFailed(tab, t("files.missing", { path: file }));
    tab.lastFile = { url, file };
    go(tab, url);
  });
}

/** A file's tab that could not show its file: gone (404), outside its folder, too big, or its PC's link down. */
function fileFailed(tab: Tab, text: string): void {
  showCard(tab, text, [[t("web.retry"), () => (tab.view ? go(tab, tab.web.url) : void makeView(tab))]]);
}

/** The webview, once its PC is reachable and main has readied its partition. Attributes go on before it is attached. */
async function makeView(tab: Tab): Promise<void> {
  if (tab.view || tab.making || tab.dropped) return;
  const machine = deps.machine(tab.web.nodeId);
  if (!liveNow(tab.web)) {
    showCard(tab, t("web.waiting", { pc: machine?.label ?? tab.web.nodeId }), [[t("web.reconnect"), () => deps.reconnect(tab.web.nodeId)]]);
    tab.waiting = true;
    return;
  }
  tab.making = true;
  const route = await window.cockpit.webRoute(tab.web.nodeId).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
  // A file's address after a restart (its old token died with the app): asked for again. An unknown PC rejects.
  const file = tab.web.file;
  const address = file === undefined || isFileAddress(tab.web.url) ? tab.web.url
    : await window.cockpit.fileAddress(tab.web.nodeId, file).catch(() => undefined);
  tab.making = false;
  if (tab.dropped) return;
  if (!route.ok) return showCard(tab, route.error, [[t("web.retry"), () => void makeView(tab)]]);
  if (!address) return fileFailed(tab, t("files.missing", { path: file ?? "" }));
  if (address !== tab.web.url) {
    tab.web.url = address;
    deps.changed(tab.web);
  }
  if (file !== undefined) tab.lastFile = { url: address, file };
  hideCard(tab);
  const view = document.createElement("webview");
  view.setAttribute("partition", route.partition);
  view.setAttribute("allowpopups", "");
  // admitAttach in main refuses a webview without src.
  view.setAttribute("src", tab.web.url || "about:blank");
  const navigated = (url: string): void => {
    tab.web.url = url;
    paintAddress(tab);
    paintButtons(tab);
    deps.changed(tab.web);
  };
  view.addEventListener("dom-ready", () => {
    tab.ready = true;
    tab.contentsId = view.getWebContentsId();
    paintButtons(tab);
    for (const waiter of tab.waiters.splice(0)) waiter(tab.contentsId);
  });
  view.addEventListener("did-start-loading", () => {
    tab.loading = true;
    paintButtons(tab);
  });
  view.addEventListener("did-stop-loading", () => {
    tab.loading = false;
    paintButtons(tab);
  });
  // A file's tab follows its page's links to other files under its folder. Any other address makes it a web page
  // until it comes back (Back) to its folder's addresses, whose file is known again from the last one it showed.
  const follow = (url: string): void => {
    const file = tab.lastFile && fileAt(tab.lastFile.url, tab.lastFile.file, url);
    if (file !== undefined) tab.lastFile = { url, file };
    tab.web.file = file;
  };
  view.addEventListener("did-navigate", (event) => {
    tab.nav++;
    hideCard(tab);
    tab.web.title = undefined;
    follow(event.url);
    navigated(event.url);
    paintNotice(tab);
    // The file's address answers 404/403/413/502 with no page: Chromium shows nothing and calls it no failure.
    // Electron sends the status with the event, but its types leave it out (checked on 43: 404 arrives as 404).
    const code = (event as typeof event & { httpResponseCode?: number }).httpResponseCode ?? 0;
    if (tab.web.file !== undefined && code >= 400) {
      fileFailed(tab, code === 404 ? t("files.missing", { path: tab.web.file }) : t("web.loadFailed", { code: `HTTP ${code}` }));
    }
  });
  view.addEventListener("did-navigate-in-page", (event) => {
    if (!event.isMainFrame) return;
    follow(event.url);
    navigated(event.url);
  });
  view.addEventListener("page-title-updated", (event) => {
    if (!event.explicitSet) return;
    tab.web.title = event.title;
    deps.changed(tab.web);
  });
  view.addEventListener("did-fail-load", (event) => {
    if (!event.isMainFrame) return;
    // Kept as the address, so the tab, the box and a restore name what was asked for.
    tab.web.url = event.validatedURL;
    paintAddress(tab);
    deps.changed(tab.web);
    void failed(tab, event.errorDescription, event.validatedURL);
  });
  view.addEventListener("focus", () => deps.focusOwner(tab.web));
  tab.view = view;
  tab.body.append(view);
}

export function mountWebTab(web: PaneWeb): void {
  if (web.overlay) return;
  const id = webTabId(web);
  const overlay = document.createElement("div");
  overlay.className = "fileOverlay webOverlay";
  overlay.hidden = true;
  const bar = document.createElement("div");
  bar.className = "webBar";
  const body = document.createElement("div");
  body.className = "webBody";
  const address = document.createElement("input");
  address.className = "webAddress";
  address.spellcheck = false;
  address.placeholder = t("web.address");
  address.setAttribute("aria-label", t("web.address"));
  const hint = document.createElement("div");
  hint.className = "webHint";
  hint.textContent = t("web.pickHint");
  hint.hidden = true;
  body.append(hint);
  const notice = document.createElement("div");
  notice.className = "webNotice";
  notice.textContent = t("files.fromInternet");
  notice.hidden = true;
  const tab: Tab = {
    id, web, bar, body, address,
    back: barButton("arrowLeft", t("web.back"), () => tab.ready && tab.view!.goBack()),
    forward: barButton("arrowRight", t("web.forward"), () => tab.ready && tab.view!.goForward()),
    reload: barButton("rotateCw", t("web.reload"), () => {
      if (!tab.view) return void makeView(tab);
      if (!tab.ready) return;
      if (tab.loading) tab.view.stop();
      else tab.view.reload();
    }),
    pick: barButton("crosshair", t("web.pick"), () => pick(tab)),
    external: barButton("externalLink", t("web.external"), () => external(tab, web.url)),
    edit: barButton("pencil", t("edit.edit"), () => deps.edit(web)),
    notice, hint, picking: false,
    nav: 0, ready: false, loading: false, waiting: false, pcDown: false, wasLive: liveNow(web), making: false, dropped: false,
    waiters: [],
  };
  setPicking(tab, false);
  address.addEventListener("focus", () => {
    address.value = addressText(web, true, pcOf(web));
    address.select();
  });
  address.addEventListener("blur", () => paintAddress(tab));
  address.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      address.blur();
      // Back to the page, not to the body where no key goes anywhere.
      tab.view?.focus();
    }
    if (event.key !== "Enter") return;
    const next = enterAddress(address.value, web, pcOf(web));
    if (!next) return;
    address.blur();
    if (next === "file") reloadFile(tab, web.file!);
    else go(tab, next.url);
  });
  bar.append(
    tab.back, tab.forward, tab.reload, address,
    barButton("camera", t("web.shot"), () => shoot(tab)), tab.pick, tab.external, tab.edit,
    barButton("code", t("web.devtools"), () => tab.ready && tab.view!.openDevTools()),
  );
  overlay.append(bar, notice, body);
  // Outside its pane: a press on the toolbar focuses the pane here; one in the page, by the webview's focus.
  overlay.addEventListener("pointerdown", () => deps.focusOwner(web));
  web.overlay = overlay;
  tabs.set(id, tab);
  paintAddress(tab);
  paintButtons(tab);
  deps.overlayHost.append(overlay);
  void makeView(tab);
}

export function dropWeb(web: PaneWeb): void {
  const tab = tabOf(web);
  if (tab) {
    tab.dropped = true;
    tabs.delete(tab.id);
    for (const waiter of tab.waiters.splice(0)) waiter(undefined);
  }
  web.overlay?.remove();
  web.overlay = undefined;
}

/** Each second: a waiting tab whose PC is live gets its page; one cut off loads again when its PC has just come back. */
export function wakeWebTabs(): void {
  for (const tab of tabs.values()) {
    const live = liveNow(tab.web);
    if (live && tab.waiting) {
      hideCard(tab);
      void makeView(tab);
    } else if (live && tab.pcDown && !tab.wasLive) go(tab, tab.web.url);
    tab.wasLive = live;
  }
}

export function focusWeb(web: PaneWeb): void {
  tabOf(web)?.view?.focus();
}

/** How long an AI's open waits for the page's dom-ready before answering without it ("still loading"). */
const READY_MS = 15_000;

/** The guest's id once the next document's dom-ready comes; `url` first navigates there. Undefined after READY_MS. */
export function nextDomReady(web: PaneWeb, url?: string): Promise<number | undefined> {
  const tab = tabOf(web);
  if (!tab) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      tab.waiters = tab.waiters.filter((each) => each !== settle);
      resolve(undefined);
    }, READY_MS);
    const settle = (id: number | undefined) => {
      clearTimeout(timer);
      resolve(id);
    };
    tab.waiters.push(settle);
    if (url !== undefined) go(tab, url);
  });
}

/** An AI drives the tab: band, border, and the tab's badge; also kept painting behind the front tab (positionFileOverlays). */
export const drivenWeb = (web: PaneWeb): boolean => tabOf(web)?.driving !== undefined;
/** Its person has it for now, until they give it back. */
export const takenOver = (web: PaneWeb): boolean => tabOf(web)?.driving?.paused === true;

/** The band of web tab `id`, or none. */
export function driveBand(id: string, band: DriveBand | null): void {
  const tab = tabs.get(id);
  if (!tab) return;
  tab.driving = band ?? undefined;
  // The list stays open across the band's updates.
  const open = tab.band?.querySelector<HTMLElement>(".webBandList")?.hidden === false;
  tab.band?.remove();
  tab.band = undefined;
  tab.web.overlay?.classList.toggle("driving", band !== null);
  tab.web.overlay?.classList.toggle("wide", band?.wide === true);
  // The user has the tab now: a focus it gets is theirs.
  if (band?.paused) took = pressed = undefined;
  if (band) tab.bar.after((tab.band = bandRow(tab, band, open)));
  deps.changed(tab.web);
}

/** Two frames drawn, or 100 ms: a minimized window draws none. */
const drawn = () => Promise.race([
  new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  new Promise<void>((resolve) => setTimeout(resolve, 100)),
]);

/**
 * Drive.sharpen: a page shown shrunk (.wide) is drawn at that few pixels too, so for a shot it is drawn at full scale
 * (index.html .shooting). The person sees a picture of it as it was, laid over it, not the jump.
 */
export async function sharpen(id: string, on: boolean): Promise<void> {
  const tab = tabs.get(id);
  const overlay = tab?.web.overlay;
  if (!tab?.view || !overlay) return;
  const turn = (tab.sharpened = (tab.sharpened ?? 0) + 1);
  tab.sharp = on;
  if (!on) {
    const covers = tab.body.querySelectorAll(".webCover");
    overlay.classList.remove("shooting");
    await drawn();
    return covers.forEach((cover) => cover.remove());
  }
  // Behind the front tab it is drawn so already (index.html).
  if (!overlay.classList.contains("wide") || overlay.classList.contains("underlay")) return;
  const cover = document.createElement("img");
  cover.className = "webCover";
  cover.alt = "";
  cover.style.width = `${tab.view.getBoundingClientRect().width}px`;
  // None in time (a minimized window may give none): shot without it, and nobody is looking.
  const picture = await Promise.race([tab.view.capturePage().catch(() => undefined), new Promise<undefined>((resolve) => setTimeout(resolve, 500))]);
  if (picture) {
    cover.src = picture.toDataURL();
    await cover.decode().catch(() => undefined);
    if (tab.sharpened !== turn) return;
    tab.body.append(cover);
    await drawn();
  }
  if (tab.sharpened !== turn) return;
  overlay.classList.add("shooting");
  await drawn();
}

function bandRow(tab: Tab, band: DriveBand, open: boolean): HTMLElement {
  const row = document.createElement("div");
  row.className = "webBand";
  const text = document.createElement("span");
  text.className = "webBandText";
  // Taken over: the user is the one at the tab now, the AI waits.
  text.textContent = t(band.paused ? "drive.bandPaused" : "drive.band", { who: band.who, last: band.last });
  const list = document.createElement("div");
  list.className = "webBandList";
  list.hidden = !open;
  for (const one of band.recent) {
    const line = document.createElement("div");
    line.textContent = [new Date(one.at).toLocaleTimeString(), t(`drive.tool.${one.tool.replace(/^browser_/, "")}`), one.what].filter(Boolean).join(" · ");
    list.append(line);
  }
  const project = deps.project(tab.web);
  if (band.always && project !== undefined) {
    const forget = document.createElement("button");
    forget.type = "button";
    forget.textContent = t("drive.forget");
    forget.addEventListener("click", () => {
      window.cockpit.driveForget(project);
      forget.remove();
    });
    list.append(forget);
  }
  const more = document.createElement("button");
  more.type = "button";
  more.className = "webBandMore";
  more.textContent = "▾";
  more.setAttribute("aria-expanded", String(open));
  more.addEventListener("click", () => {
    list.hidden = !list.hidden;
    more.setAttribute("aria-expanded", String(!list.hidden));
  });
  const button = (label: string, run: () => void, go = false) => {
    const b = document.createElement("button");
    b.type = "button";
    if (go) b.className = "go";
    b.textContent = label;
    b.addEventListener("click", run);
    return b;
  };
  row.append(text, more);
  if (band.paused) row.append(button(t("drive.resume"), () => window.cockpit.driveResume(tab.id), true));
  row.append(button(t("drive.stop"), () => window.cockpit.driveStop(tab.id)), list);
  return row;
}

/** What had the keyboard before a guest took it: an AI's click gives it back there. */
let lastFocus: Element | null = null;
document.addEventListener("focusout", (event) => {
  if (event.target instanceof Element && event.target.tagName !== "WEBVIEW") lastFocus = event.target;
}, true);

function giveBack(to: Element | null): void {
  if (to instanceof HTMLElement && to.isConnected) to.focus({ preventScroll: true });
  else if (document.activeElement instanceof HTMLElement && document.activeElement.tagName === "WEBVIEW") document.activeElement.blur();
}

/**
 * The person is typing in Lepons: a key in the last TYPED_MS, or a Hangul syllable still open. An AI's click is then made
 * inside the page, since a real press takes the keyboard for a moment, which cuts the syllable off.
 */
let typedAt = -Infinity;
let composing = false;
document.addEventListener("keydown", () => (typedAt = performance.now()), true);
document.addEventListener("compositionupdate", () => (composing = true), true);
for (const type of ["compositionend", "focusout"]) document.addEventListener(type, () => (composing = false), true);
export const typingHere = (): boolean => composing || performance.now() - typedAt < TYPED_MS;

/**
 * An AI's press focuses the guest, which shows here only as the window's blur with the webview as activeElement.
 * Main says when a press ended (driveRefocus); a guest that took the keyboard within REFOCUS_MS of it gives it back,
 * whichever of the two comes first.
 */
const REFOCUS_MS = 500;
let took: { view: Element; at: number } | undefined;
let pressed: { view: Element; at: number } | undefined;
const recent = (mark: { view: Element; at: number } | undefined, view: Element) => mark?.view === view && performance.now() - mark.at < REFOCUS_MS;
window.addEventListener("blur", () => {
  const view = document.activeElement;
  if (!view || view.tagName !== "WEBVIEW") return;
  if (recent(pressed, view)) {
    pressed = undefined;
    giveBack(lastFocus);
  } else took = { view, at: performance.now() };
});

/** An AI's press on web tab `id` just ended: a keyboard it took into the page goes back to what the user had. */
export function driveRefocus(id: string): void {
  const view = tabs.get(id)?.view;
  if (!view) return;
  if (document.activeElement === view) {
    // Taken by this press: given back. Already in the page before it: the user's, left alone.
    if (recent(took, view)) giveBack(lastFocus);
    took = undefined;
  } else pressed = { view, at: performance.now() };
}
