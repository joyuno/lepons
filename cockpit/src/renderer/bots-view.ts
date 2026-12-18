/**
 * The 봇 view: the bot list on the left (내가 볼 것 on top), the 지휘실 or one bot's chat in the middle, and the info
 * panel on the right (the 지휘실's work and schedules, or the bot's info and quick settings). The middle's screens are
 * drawn by their own modules, which register through setTab; this file routes, and draws the list, head and panel.
 */
import { agents } from "../agent/agents.ts";
import { botColor } from "../agent/bot-pictures.ts";
import type { ClaudeAccounts } from "../agent/claude-accounts.ts";
import { keyAiLabel, type LocalLlm } from "../agent/local-llm.ts";
import type { LlmKey } from "../main/llm-keys.ts";
import { describeWhen } from "../agent/schedule.ts";
import { t } from "../i18n/i18n.ts";
import { botKey, type AgentKind, type BotRow, type FeedItem } from "../shared/ipc.ts";
import type { SessionStatus } from "../shared/status.ts";
import { whenText } from "./automation.ts";
import { botPic, handoffLine, runLine } from "./bot-cards.ts";
import { botPicture } from "./bot-picture.ts";
import { drawCreate, madeOf, proposalCard } from "./bot-create.ts";
import { addLine as addMemoryLine, drawMemory, leaveMemory } from "./bot-memory.ts";
import { drawRoom, prefill, QUOTE_TYPE, roomItems, watchRoom } from "./bot-room.ts";
import { jobTitle, runWords, scheduleRows } from "./bot-schedules.ts";
import { accountName, aiOf, aiOptions, draftOf, drawSettings, oftenTo, pickInSettings, quickForm, type Draft } from "./bot-settings.ts";
import { escStep, feedExtras, feedWords, handText, listRows, needsOf, saveError, switchRows, unreadOf, type ListRow, type Need } from "./bots-model.ts";
import type { ChatView } from "./chat-view.ts";
import { lucideIcon } from "./lucide.ts";

export interface BotsDeps {
  pcs(): Array<{ nodeId: string; label: string; local?: true; folders: Array<{ id: string; label: string; path: string }> }>;
  /** Paints a session's lamp the way the rail does, and keeps it current. */
  lamp(el: HTMLElement, key: string): void;
  mood(key: string): SessionStatus;
  /** When the session's current turn started, while it works. */
  workingSince(key: string): number | undefined;
  /** The bot's session as a terminal tab. */
  goToBot(bot: BotRow): void;
  /**
   * The bot's session, opened if it is not running, as its chat (or its terminal, for an AI with no chat). `held`: an edit
   * (`retired`) waits for a restart the chat is too busy for; `restart` starts it again anyway.
   */
  openChat(bot: BotRow, firstPrompt?: string, restart?: true): Promise<{ chat: ChatView; held?: true } | { terminal: HTMLElement } | { error: string }>;
  openLlmSettings(): void;
  /** Shows the 예약 작업 view, at that bot's rows when given. */
  openSchedules(botId?: string): void;
  defaultAgent(): AgentKind;
  /** A link in a bot's 지휘실 reply, opened as that bot's chat opens it (`key`: the bot's session). */
  openLink(key: string, url: string, event: MouseEvent): void;
  openPath(key: string, printed: string, event: MouseEvent, folder?: boolean): void;
  /** The bots as last read, for the tabs that show a bot's name. */
  botsChanged(bots: BotRow[]): void;
}

/** `focus` "chief": the settings screen opens with the 총괄 checkbox focused (the 지휘실's "총괄 봇 만들기"). */
export type Route = { at: "room" } | { at: "bot"; id: string; tab: "chat" | "memory" | "settings"; focus?: "chief" } | { at: "create"; how: "helper" | "templates" | "blank" | "import" };
type TabName = "room" | "chat" | "memory" | "settings" | "create";

let host: HTMLElement | undefined;
let deps: BotsDeps | undefined;
let bots: BotRow[] = [];
let feed: FeedItem[] = [];
let loaded = false;
let route: Route = { at: "room" };
/** Where Esc on a create screen goes back to. */
let lastRoute: Route = route;
const drawers = new Map<TabName, (host: HTMLElement, route: Route) => void>([
  ["room", (into) => drawRoom(into)],
  ["memory", (into, r) => r.at === "bot" && drawMemory(into, r.id)],
  ["settings", (into, r) => r.at === "bot" && drawSettings(into, r.id, r.focus)],
  ["chat", (into, r) => r.at === "bot" && drawChat(into, r.id)],
  ["create", (into, r) => r.at === "create" && drawCreate(into, r.how)],
]);
/** The chat (or terminal) of a bot's page: put back as it is when the same bot's chat is drawn again, its draft kept. */
let mounted: { id: string; key: string; el: HTMLElement; chat?: ChatView } | undefined;
/** Bumped by each open of a bot's chat: an open that lands after a newer one is dropped. */
let chatSeq = 0;
/** The last read of each bot's memory, for the info panel: its lines. */
const memoryOf = new Map<string, string[]>();
/** 내 LLM names by id, for the head's AI chip; `llms` once read, for the info panel's AI picker (a save needs them). */
let llmNames = new Map<string, string>();
let llms: LocalLlm[] | undefined;
/** 내 API 키 without the keys, read with `llms`: the AI picker lists them. */
let llmKeys: LlmKey[] = [];
/** Claude's and Codex's accounts and 내 API 키's names, for the info panel's account picker. */
let accounts: { claude: ClaudeAccounts; codex: ClaudeAccounts; keys: Map<string, string> } | undefined;
/** The open tab's own Esc step (an @ menu, an inline form), set by the tab module. */
let escape: (() => boolean) | undefined;
/** The 지휘실's plan (Task 8): a working step names its task, a step not started makes its bot "기다림". */
let plan: ReadonlyArray<{ bot: string; task: string; state: "done" | "working" | "waiting" }> = [];
let listSig = "";
/** Bumped by each read: a read that lands after a newer one started is dropped. */
let loadSeq = 0;
/** The 내가 볼 것 cards already drawn once: only a new one rises in. */
const shownNeeds = new Set<string>();
let needCount = 0;
/** The info panel shown (wide windows, kept), the drawer open (narrow ones), the Ctrl+K switcher. */
let panelOn = true;
let drawerOn = false;
let switcher: { close(): void } | undefined;
/** When the person last looked at the 지휘실 ("room") and at each bot, by id: what came after is new. */
let seen: Record<string, number> = {};
/** What the info panel's 새 기억 field holds, by bot, across its redraws. */
const memDrafts = new Map<string, string>();
/** What the info panel last said (a refusal), by bot. */
const infoSaid = new Map<string, string>();
/** The route the middle, and the bot the panel, were last drawn for: a new one slides in. */
let bodyKey = "";
let asideKey = "";
/** A panel redraw put off while a field in it has the keyboard (an open select, Hangul being composed): done on leaving it. */
let asideStale = false;
/** The bot whose looked-at time was last written down, and when: written again on another bot or 30 s later. */
let seenWrote = { key: "", at: 0 };

let page: HTMLElement, side: HTMLElement, main: HTMLElement, head: HTMLElement, body: HTMLElement, aside: HTMLElement, scrim: HTMLElement;

const NARROW = "(max-width: 1180px)";
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
};
const button = (cls: string, click: () => void): HTMLButtonElement => {
  const b = make("button", cls);
  b.type = "button";
  b.addEventListener("click", click);
  return b;
};
const iconButton = (icon: Parameters<typeof lucideIcon>[0], label: string, focus: string, click: () => void): HTMLButtonElement => {
  const b = button("botIconBtn", click);
  b.title = label;
  b.setAttribute("aria-label", label);
  b.dataset.focus = focus;
  b.append(lucideIcon(icon));
  return b;
};
/** Whole minutes since `since`; undefined for a time that did not parse. */
const minutes = (since: number, now: number): number | undefined => (Number.isFinite(since) ? Math.max(0, Math.floor((now - since) / 60_000)) : undefined);
/** A picture beside its own name: the name says it, so screen readers skip it. */
const face = (picture: string, size: number): HTMLElement => {
  const pic = botPicture(picture, size);
  pic.setAttribute("aria-hidden", "true");
  return pic;
};
/** A few bots' pictures overlapping, the 총괄 first: transparent pictures, no backgrounds between them. */
const stack = (size: number, n: number): HTMLElement => {
  const box = make("span", "botStack");
  box.setAttribute("aria-hidden", "true");
  for (const bot of [...listed()].sort((a, b) => Number(!!b.chief) - Number(!!a.chief)).slice(0, n)) box.append(botPicture(bot.picture, size));
  return box;
};
const count = (n: number, cls = "botUnread"): HTMLElement[] => (n > 0 ? [make("span", cls, String(n))] : []);
/** A time that moves with the clock: botsTick rewrites it in place, by `data-at` and `data-say`. */
const clock = (cls: string, at: number, say: "bots.ago" | "bots.workingFor", before = ""): HTMLElement => {
  const span = make("span", cls);
  span.dataset.at = String(at);
  span.dataset.say = say;
  span.dataset.before = before;
  tellTime(span, Date.now());
  return span;
};
function tellTime(span: HTMLElement, now: number): void {
  const n = minutes(Number(span.dataset.at), now);
  const before = span.dataset.before ?? "";
  span.textContent = n === undefined ? before : `${before}${before && " · "}${t(span.dataset.say!, { n })}`;
}

export function initBots(element: HTMLElement, given: BotsDeps): void {
  host = element;
  deps = given;
  panelOn = localStorage.getItem("botPanel") !== "0";
  try {
    seen = JSON.parse(localStorage.getItem("botSeen") ?? "{}") as Record<string, number>;
  } catch {
    seen = {};
  }
  page = make("div", "botPage");
  side = make("aside", "botSide");
  side.setAttribute("aria-label", t("bots.title"));
  main = make("section", "botMain");
  head = make("header", "botHead");
  body = make("div", "botBody");
  body.id = "botsBody";
  main.append(head, body);
  aside = make("aside", "botAside");
  aside.setAttribute("aria-label", t("bots.panel.toggle"));
  // Put off while typing: drawn on leaving the panel (a click on one of its buttons is let be, not swapped out under it).
  aside.addEventListener("focusout", (event) => {
    if (aside.contains(event.relatedTarget as Node | null)) return;
    setTimeout(() => {
      if (asideStale && !fieldIn(aside)) drawAside();
    });
  });
  scrim = button("botScrim", () => setDrawer(false));
  scrim.tabIndex = -1;
  scrim.setAttribute("aria-hidden", "true");
  page.append(side, main, aside, scrim);
  syncPanel();
  host.replaceChildren(page);
  window.cockpit.onBotFeedChanged((items) => {
    const open = botPageChatKey() && mounted;
    const before = open && JSON.stringify(feedExtras(feed, open.id));
    feed = items;
    // The open chat's own lines changed: it draws them again (the same read is not redrawn otherwise).
    if (open && before !== JSON.stringify(feedExtras(feed, open.id))) void open.chat?.refresh();
    if (!host?.hidden) drawData();
    else paintBadge();
  });
  window.cockpit.onBotsChanged(() => {
    if (!host?.hidden) load();
  });
  // The rail's 봇 count is shown from the start, and the room is read for the new-answer counts.
  void Promise.allSettled([window.cockpit.botList(), window.cockpit.botFeed()]).then(([list, items]) => {
    if (loaded) return;
    if (list.status === "fulfilled") bots = list.value;
    if (items.status === "fulfilled") feed = items.value;
    paintBadge();
  });
  watchRoom();
  window.addEventListener("keydown", pageKey);
  matchMedia(NARROW).addEventListener("change", () => setDrawer(false));
}

/** The view came on screen: read the bots and the feed, and draw. */
export function showBots(): void {
  if (!deps) return;
  load();
  drawRoute();
}

function load(): void {
  const seq = ++loadSeq;
  // For the head's chip of a bot on a 내 LLM, and the info panel's pickers.
  void Promise.all([window.cockpit.llmList(), Promise.all([window.cockpit.claudeAccounts("claude"), window.cockpit.claudeAccounts("codex")]).catch(() => undefined)]).then(([list, both]) => {
    llms = list.llms;
    llmKeys = list.keys;
    llmNames = new Map(list.llms.map((llm) => [llm.id, llm.name]));
    accounts = both && { claude: both[0], codex: both[1], keys: new Map(list.keys.map((key) => [key.id, key.label])) };
    // The head too: a key bot's chip names its key.
    if (!host?.hidden && route.at === "bot") drawData();
  }, () => undefined);
  // Apart: a feed that fails to read still leaves the list.
  void Promise.allSettled([window.cockpit.botList(), window.cockpit.botFeed()]).then(([list, items]) => {
    if (seq !== loadSeq) return;
    if (items.status === "fulfilled") feed = items.value;
    if (list.status === "rejected") {
      drawData();
      return;
    }
    // A bot opened before this read had it (just made or imported): its screen is drawn again with it.
    const shown = route.at === "bot" ? route.id : undefined;
    const arrived = shown !== undefined && !bots.some((bot) => bot.id === shown);
    bots = list.value;
    // A bot never looked at starts with nothing new: what comes from now on is.
    const now = Date.now();
    for (const key of ["room", ...listed().map((bot) => bot.id)]) seen[key] ??= now;
    for (const key of Object.keys(seen)) if (key !== "room" && !bots.some((bot) => bot.id === key)) delete seen[key];
    localStorage.setItem("botSeen", JSON.stringify(seen));
    // The first read: a screen drawn before it (the settings screen needs its bot) is drawn again with it.
    const first = !loaded;
    loaded = true;
    deps?.botsChanged(bots);
    // The open bot was removed: back to the room.
    const open = route.at === "bot" ? route.id : undefined;
    if (open !== undefined && !bots.some((bot) => bot.id === open)) openRoute({ at: "room" });
    else {
      if (first || arrived) drawBody();
      drawData();
    }
  });
}

export function openBot(id: string, tab: "chat" | "memory" | "settings" = "chat"): void {
  openRoute({ at: "bot", id, tab });
}

export function openRoute(next: Route): void {
  if (next.at === "create" && route.at !== "create") lastRoute = route;
  // A forget still in its 5 s is saved when the person goes elsewhere; the same route drawn again keeps it.
  if (JSON.stringify(next) !== JSON.stringify(route)) leaveMemory();
  route = next;
  drawerOn = false;
  switcher?.close();
  drawRoute();
}

/** A tab module draws its screen here; until one does, it is an empty muted line. */
export function setTab(name: TabName, draw: (host: HTMLElement, route: Route) => void): void {
  drawers.set(name, draw);
  if (tabOf(route) === name) drawBody();
}

export function setEscape(fn: (() => boolean) | undefined): void {
  escape = fn;
}

/** For the 지휘실 (Task 8): its plan, so the list says who waits and 진행 중 says what each works on. */
export function setPlan(steps: typeof plan): void {
  plan = steps;
  if (!host?.hidden) drawData();
}

export function botsState(): { bots: BotRow[]; feed: FeedItem[] } {
  return { bots, feed };
}

/**
 * The session key of the chat (or, for an AI with none, the terminal) the bot page shows now: main reads it, holds its
 * questions as for a pane's, and leaves it out of the grid's panes meanwhile.
 */
export function botPageChatKey(): string | undefined {
  if (!host || host.hidden || !mounted) return undefined;
  // The 만들기 도우미's chat on the 봇 만들기 screen counts as the bot page's.
  const shown = route.at === "bot" ? route.tab === "chat" && mounted.id === route.id : route.at === "create" && route.how === "helper" && body.contains(mounted.el);
  return shown ? mounted.key : undefined;
}

/** What the page holds, laid out in it: a terminal comes parked off screen (or as a pane left it). */
function laidOut(held: NonNullable<typeof mounted>): HTMLElement {
  if (!held.chat) Object.assign(held.el.style, { position: "relative", left: "", top: "" });
  return held.el;
}

/**
 * Lets go of what the page held, unless a pane has taken it back. A terminal is parked off screen as main parks it (never
 * detached: the phone and the chat read its screen); a chat just leaves the page.
 */
function release(held: NonNullable<typeof mounted>): void {
  if (!body.contains(held.el)) return;
  if (held.chat) return held.el.remove();
  Object.assign(held.el.style, { position: "absolute", left: "-9999px", top: "0" });
  document.body.append(held.el);
}

/** The handoff pills already drawn once: only a new one rises in, not each redraw of the chat. */
const drawnPills = new Set<string>();
const fresh = (id: string, el: HTMLElement): HTMLElement => {
  if (!drawnPills.has(id)) el.classList.add("fresh");
  drawnPills.add(id);
  return el;
};

/** A bot chat's own lines (its runs that need the person, its handoffs), for chat-view's `extras`; `id` changes when one does. */
export function chatExtras(botId: string): Array<{ id: string; at: number; draw(): HTMLElement }> {
  const byId = new Map(bots.map((bot) => [bot.id, bot]));
  // The 만들기 도우미's proposals (bot-create.ts): the id changes as the card is answered or its bots are made.
  const proposals = feed.flatMap((item) => item.kind === "decision" && item.proposal && item.botId === botId
    ? [{ id: `${item.id}:${item.done ? "done" : ""}:${madeOf(item.proposal, bots).map(Number).join("")}`, at: Date.parse(item.at), draw: () => proposalCard(item) }] : []);
  return [...proposals, ...feedExtras(feed, botId).flatMap((item) => {
    const at = Date.parse(item.at);
    if (item.kind === "handoff") {
      const from = byId.get(item.botId);
      const to = byId.get(item.to);
      return from && to ? [{ id: item.id, at, draw: () => fresh(item.id, handoffLine(from, to, at, item.mode, () => openRoute({ at: "room" }))) }] : [];
    }
    if (item.kind !== "missed" && item.kind !== "failed") return [];
    const job = byId.get(item.botId)?.jobs.find((each) => each.id === item.jobId);
    return [{ id: `${item.id}:${item.failed ?? ""}`, at, draw: () => runLine(item, job) }];
  })];
}

/** Main's hooks, for the tab modules (PCs, 내 LLM settings, the 예약 view). */
export function botsDeps(): BotsDeps | undefined {
  return deps;
}

/** A bot's session mood, for the tabs (the 기억 screen holds its save while the bot works). */
export function botMood(bot: BotRow): SessionStatus {
  return deps ? deps.mood(botKey(bot)) : "idle";
}

/**
 * Esc, one step at a time: the switcher, the drawer, the screen's own menu or form, then a create screen goes back, a
 * bot's 기억 or 설정 goes to its chat, and its chat to the 지휘실. False: on the 지휘실, leave the view.
 */
export function botsEscape(): boolean {
  if (switcher || drawerOn) {
    const step = escStep({ switcher: !!switcher, drawer: drawerOn }, route);
    if (step === "switcher") switcher?.close();
    else setDrawer(false);
    return true;
  }
  if (escape?.()) return true;
  const step = escStep({ switcher: false, drawer: false }, route);
  if (step === "leave") return false;
  if (step === "back") openRoute(lastRoute);
  else if (step === "chat" && route.at === "bot") openRoute({ at: "bot", id: route.id, tab: "chat" });
  else openRoute({ at: "room" });
  return true;
}

/**
 * Main's 1 s tick: the list, head and panel are built again only when what they show changed (a row's state or count,
 * the open needs, who works, a new answer); otherwise only their times move. The open screen counts as looked at.
 */
export function botsTick(): void {
  if (!host || host.hidden || !loaded) return;
  markSeen();
  if (signature() !== listSig) return drawData();
  const now = Date.now();
  for (const span of page.querySelectorAll<HTMLElement>("[data-say]")) tellTime(span, now);
}

const tabOf = (r: Route): TabName => (r.at === "bot" ? r.tab : r.at);
const listed = () => bots.filter((bot) => !bot.helper);
const rowsNow = (): ListRow[] => listRows(bots, feed, deps!.mood, new Set(plan.filter((s) => s.state === "waiting").map((s) => s.bot)), Date.now());
const working = () => listed().filter((bot) => deps!.mood(botKey(bot)) === "working");
const needsNow = (): Need[] => {
  const byId = new Map(listed().map((bot) => [bot.id, bot]));
  return needsOf(feed, Date.now(), (botId, jobId) => byId.get(botId)?.jobs.find((job) => job.id === jobId)).filter((need) => byId.has(need.bot));
};
const unread = (bot?: BotRow) => unreadOf(roomItems(), seen[bot?.id ?? "room"], bot);
const signature = () => JSON.stringify([
  rowsNow().map((r) => [r.bot.id, r.state, r.needs, unread(r.bot)]), needsNow().map((n) => n.id), working().map((b) => b.id), unread(), roomItems().length,
]);
const shownBot = (): BotRow | undefined => (route.at === "bot" ? bots.find((bot) => route.at === "bot" && bot.id === route.id) : undefined);

/** The 지휘실 or the bot on screen is looked at now: its new answers are seen. */
function markSeen(): void {
  const key = route.at === "room" ? "room" : route.at === "bot" ? route.id : undefined;
  if (!key) return;
  const now = Date.now();
  seen[key] = now;
  if (key === seenWrote.key && now - seenWrote.at < 30_000) return;
  seenWrote = { key, at: now };
  localStorage.setItem("botSeen", JSON.stringify(seen));
}

/** The rail's 봇 tab carries how many things wait for the person, from any view. */
function paintBadge(): void {
  const badge = document.getElementById("botsBadge");
  if (!badge) return;
  const n = needsNow().length;
  badge.hidden = n === 0;
  badge.textContent = String(n);
}

function drawRoute(): void {
  if (!host || !deps) return;
  escape = undefined;
  markSeen();
  drawBody();
  drawData();
}

/** Builds the list, head and panel again; the keyboard stays on the control it was on (by `data-focus`). */
function drawData(): void {
  listSig = signature();
  const at = document.activeElement;
  const focus = at instanceof HTMLElement && (side.contains(at) || head.contains(at) || aside.contains(at)) ? at.dataset.focus : undefined;
  drawSide();
  drawHead();
  drawAside();
  paintBadge();
  syncPanel();
  if (focus) page.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`)?.focus();
}

// --- the panel and its drawer

const narrow = (): boolean => matchMedia(NARROW).matches;

/** Ctrl+I and the head's buttons: the info panel on a wide window, its drawer on a narrow one. */
function togglePanel(): void {
  if (narrow()) return setDrawer(!drawerOn);
  panelOn = !panelOn;
  localStorage.setItem("botPanel", panelOn ? "1" : "0");
  syncPanel();
}

function setDrawer(on: boolean): void {
  if (drawerOn === on) return;
  drawerOn = on;
  const inside = aside.contains(document.activeElement);
  syncPanel();
  if (on) aside.querySelector<HTMLElement>("button, select, input")?.focus();
  // Closed from inside: the keyboard goes back to the head's button that opens it, not to the page's body.
  else if (inside) head.querySelector<HTMLElement>("[data-panel]")?.focus();
}

function syncPanel(): void {
  page.classList.toggle("noPanel", !panelOn);
  page.classList.toggle("drawerOn", drawerOn);
  const shown = narrow() ? drawerOn : panelOn;
  for (const b of head.querySelectorAll("[data-panel]")) b.setAttribute("aria-expanded", String(shown));
}

// --- the list

function drawSide(): void {
  const rows = rowsNow();
  const top = make("div", "botSideTop");
  const find = button("botKbtn", () => openSwitcher());
  find.title = t("bots.switch.title");
  find.setAttribute("aria-label", t("bots.switch.title"));
  find.dataset.focus = "switch";
  find.append(lucideIcon("search"), make("kbd", "", navigator.platform.startsWith("Mac") ? "⌘K" : "Ctrl K"));
  const create = button("botCreate", () => openRoute({ at: "create", how: "helper" }));
  create.textContent = t("bots.create");
  create.dataset.focus = "create";
  top.append(make("h2", "botSideTitle", t("bots.title")), find, create);

  const scroll = make("div", "botSideScroll");
  const room = button(`botSideRow botRoomRow${route.at === "room" ? " active" : ""}`, () => openRoute({ at: "room" }));
  room.dataset.focus = "room";
  if (route.at === "room") room.setAttribute("aria-current", "page");
  const last = roomItems().at(-1);
  const lastLine = !last ? t("bots.roomSub") : last.kind === "user" ? last.text : last.kind === "reply" ? `${bots.find((b) => b.id === last.bot)?.name ?? ""}: ${last.text ?? ""}` : last.text || t("bots.roomSub");
  const end = make("span", "botRowEnd");
  end.append(...count(unread()));
  room.append(stack(26, 3), names(t("bots.room"), lastLine.replace(/\s+/g, " ")), end);

  // 내가 볼 것, on top whatever is open.
  const needs = needsNow();
  const needHead = make("h3", `botSecHead${needs.length ? " ask" : ""}`, t("bots.needsTitle"));
  if (needs.length) {
    const n = make("span", `botSecCount${needs.length > needCount ? " pop" : ""}`, String(needs.length));
    needHead.append(n);
  }
  needCount = needs.length;
  const byId = new Map(listed().map((bot) => [bot.id, bot]));
  const needBox = make("div", "botNeeds");
  if (needs.length === 0) needBox.append(make("p", "autoMuted botNeedsNone", t("bots.needsNone")));
  for (const need of needs) needBox.append(needRow(need, byId.get(need.bot)!));

  const list = make("div", "botSideList");
  for (const row of rows) list.append(sideRow(row, needs));
  scroll.append(room, needHead, needBox, make("h3", "botSecHead", t("bots.mine", { n: rows.length })), list);

  const foot = make("div", "botSideFoot");
  const sched = button("botSideLink", () => deps!.openSchedules());
  sched.dataset.focus = "schedules";
  sched.append(lucideIcon("clock"), make("span", "", t("bots.side.toSchedules")));
  foot.append(sched, make("p", "autoMuted botSideNote", t("bots.onlyWhenOn")));
  side.replaceChildren(top, scroll, foot);
}

function names(name: string | HTMLElement, sub: string, subCls = ""): HTMLElement {
  const box = make("span", "botNames");
  box.append(typeof name === "string" ? make("span", "botName", name) : name, make("span", `botSub${subCls ? ` ${subCls}` : ""}`, sub));
  return box;
}

const stateText = (row: ListRow) => (row.state === "ask" ? t("bots.state.ask", { n: row.needs }) : t(`bots.state.${row.state}`));

/** What a bot is about, under its name: what it asks, what it works on, its intro, or its next schedule. */
function subOf(row: ListRow, needs: readonly Need[]): { text: string; cls: string } {
  const { bot } = row;
  if (row.state === "ask") return { text: needs.find((need) => need.bot === bot.id)?.text ?? "", cls: "ask" };
  const task = plan.find((step) => step.bot === bot.id && step.state === "working")?.task;
  if (row.state === "working" && task) return { text: task, cls: "go" };
  if (bot.intro) return { text: bot.intro, cls: "" };
  const next = scheduleRows(bots, bot.id).map((r) => r.next).filter((n): n is string => !!n).sort()[0];
  return { text: next ? t("bots.sched.next", { when: whenText(next) }) : `@${bot.handle}`, cls: "" };
}

function sideRow(row: ListRow, needs: readonly Need[]): HTMLElement {
  const { bot } = row;
  const open = route.at === "bot" && route.id === bot.id;
  const b = button(`botSideRow${open ? " active" : ""}${bot.paused ? " paused" : ""}`, () => openBot(bot.id));
  if (open) b.setAttribute("aria-current", "page");
  b.dataset.focus = `bot:${bot.id}`;
  b.title = bot.name;
  b.style.setProperty("--bot", botColor(bot.picture));
  const name = make("span", "botName");
  name.append(make("span", "botNameText", bot.name), ...(bot.chief ? [make("span", "botChip", t("bots.room.chief"))] : []));
  const sub = subOf(row, needs);
  const state = make("span", `botState ${row.state}`);
  const lamp = make("span", "lamp");
  deps!.lamp(lamp, botKey(bot));
  state.append(lamp, make("span", "", stateText(row)));
  const end = make("span", "botRowEnd");
  end.append(state, ...count(unread(bot)));
  b.append(face(bot.picture, 30), names(name, sub.text, sub.cls), end);
  // A bot's answer dragged here is handed to this bot in the 지휘실.
  b.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types.includes(QUOTE_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    b.classList.add("drop");
  });
  b.addEventListener("dragleave", () => b.classList.remove("drop"));
  b.addEventListener("drop", (event) => {
    const quote = event.dataTransfer?.getData(QUOTE_TYPE);
    b.classList.remove("drop");
    if (!quote) return;
    event.preventDefault();
    if (route.at !== "room") openRoute({ at: "room" });
    prefill(handText(quote, bot.handle));
  });
  return b;
}

function needRow(need: Need, bot: BotRow): HTMLElement {
  const row = make("div", shownNeeds.has(need.id) ? "botNeed" : "botNeed fresh");
  shownNeeds.add(need.id);
  // A decision asked in the 지휘실 (plan 2 marks it `room`) is answered there.
  const inRoom = need.item.kind === "decision" && (need.item as { room?: boolean }).room === true;
  const open = button("botNeedOpen", () => openRoute(inRoom ? { at: "room" } : { at: "bot", id: bot.id, tab: "chat" }));
  open.dataset.focus = `need:${need.id}`;
  const text = make("span", "botNeedText");
  text.append(make("span", "", need.text), clock("botSub", need.at, "bots.ago", `@${bot.handle}`));
  open.append(face(bot.picture, 22), text);
  row.append(open);
  if (need.kind === "suggestion") {
    const acts = make("div", "botNeedActs");
    // A refusal (paused, gone) says why; an answer that lands takes the card away with the next feed.
    const why = make("p", "botSub");
    why.setAttribute("role", "status");
    for (const choice of ["skip", "start"] as const) {
      const b = button(choice === "start" ? "autoBtn botNeedStart" : "autoBtn", () => {
        why.textContent = "";
        void window.cockpit.botFeedAnswer(need.id, choice).then((done) => (done.ok ? "" : feedWords(done.error)), (error: unknown) => feedWords(String(error))).then((said) => {
          why.textContent = said;
        });
      });
      b.textContent = t(`bots.suggest.${choice}`);
      b.dataset.focus = `need:${need.id}:${choice}`;
      acts.append(b);
    }
    row.append(acts, why);
  }
  return row;
}

// --- the head over the middle

function drawHead(): void {
  head.hidden = route.at === "create";
  if (head.hidden) return;
  const panel = iconButton("panelRight", `${t("bots.panel.toggle")} (${navigator.platform.startsWith("Mac") ? "⌘I" : "Ctrl+I"})`, "panel", togglePanel);
  panel.dataset.panel = "";
  const acts = make("div", "botHeadActs");
  if (route.at === "room") {
    acts.append(panel);
    const who = make("div", "botHeadWho");
    who.append(stack(28, 4), names(t("bots.room"), t("bots.room.headSub", { n: listed().length, m: working().length })));
    head.replaceChildren(who, acts);
    return;
  }
  const bot = shownBot();
  if (!bot) return head.replaceChildren(acts);
  const row = rowsNow().find((r) => r.bot.id === bot.id);
  const who = button("botHeadWho", togglePanel);
  who.dataset.focus = "who";
  who.dataset.panel = "";
  who.title = t("bots.panel.toggle");
  const title = make("b", "botName");
  title.append(make("span", "", bot.name), lucideIcon("chevronRight"));
  const sub = make("small", "botHeadSub");
  const lamp = make("span", "lamp");
  deps!.lamp(lamp, botKey(bot));
  const handle = make("span", "", `@${bot.handle}`);
  handle.style.color = botColor(bot.picture);
  sub.append(lamp, handle, ...(row ? [` · ${stateText(row)}`] : []));
  const words = make("span", "botNames");
  words.append(title, sub);
  who.append(face(bot.picture, 34), words);
  const ai = keyAiLabel(bot, llmKeys, llms ?? []) ?? (bot.llmId !== undefined ? t("bots.llm", { name: llmNames.get(bot.llmId) ?? "" }) : agents[bot.executor]?.short ?? bot.executor);
  const chips = make("span", "botHeadChips");
  chips.append(make("span", "botChip", ai), make("span", "botChip", t(bot.permit.chat === "auto" ? "bots.permit.auto" : "bots.permit.ask")));
  acts.append(iconButton("terminal", t("bots.head.view"), "view", () => deps!.goToBot(bot)), panel);
  head.replaceChildren(who, chips, acts);
}

/** A bot's chat: opened (or started again for an edit) by main; why not, when it could not start. */
function drawChat(into: HTMLElement, id: string): void {
  const bot = bots.find((each) => each.id === id);
  // Not read yet: the first read draws the screen again.
  if (!bot) return;
  const frame = make("div", "botChatFrame");
  // The same bot's chat drawn again: it goes back as it was, words in the composer and all.
  if (mounted?.id === id) frame.append(laidOut(mounted));
  into.append(frame);
  readMemory(id);
  void openChatIn(frame, bot);
}

function readMemory(id: string): void {
  void window.cockpit.botMemory(id).then((got) => {
    if (!got.ok) return;
    memoryOf.set(id, got.lines);
    if (route.at === "bot" && route.id === id) drawAside();
  }, () => undefined);
}

/** Opens `bot`'s chat into `frame` and holds it as the page's (a bot's chat, the 만들기 도우미); why not, when it could not start. */
export async function openChatIn(frame: HTMLElement, bot: BotRow, restart?: true): Promise<void> {
  const seq = ++chatSeq;
  const done = await deps!.openChat(bot, undefined, restart).catch((error: unknown) => ({ error: String(error) }));
  if (seq !== chatSeq || !frame.isConnected) return;
  frame.querySelector(".botNotice")?.remove();
  if ("error" in done) {
    if (mounted) release(mounted);
    mounted = undefined;
    const fail = make("div", "botChatFail");
    const again = button("autoBtn", () => {
      const now = bots.find((each) => each.id === bot.id);
      if (now) void openChatIn(frame, now);
    });
    again.textContent = t("bots.run.retry");
    const settings = button("autoBtn", () => openRoute({ at: "bot", id: bot.id, tab: "settings" }));
    settings.textContent = t("bots.chat.openSettings");
    const acts = make("div", "botChatFailActs");
    // The hidden 만들기 도우미 has no settings to show.
    acts.append(again, ...(bot.helper ? [] : [settings]));
    fail.append(make("p", "botChatFailTitle", t("bots.chat.failed")), ...(done.error ? [make("p", "autoMuted", done.error)] : []), acts);
    frame.replaceChildren(fail);
    return;
  }
  const el = "chat" in done ? done.chat.element : done.terminal;
  if (mounted && mounted.el !== el) release(mounted);
  mounted = { id: bot.id, key: botKey(bot), el, ...("chat" in done ? { chat: done.chat } : {}) };
  if (el.parentElement !== frame) frame.replaceChildren(laidOut(mounted));
  if ("chat" in done && done.held) {
    // An edit waits for a restart, and the chat is busy (a turn at work, words not sent): the person picks the moment.
    const notice = make("div", "botNotice");
    const restartNow = button("autoBtn", () => {
      const now = bots.find((each) => each.id === bot.id);
      if (now) void openChatIn(frame, now, true);
    });
    restartNow.textContent = t("bots.chat.restart");
    notice.append(make("span", "", t("bots.chat.retired")), restartNow);
    frame.prepend(notice);
  }
}

function drawBody(): void {
  const draw = drawers.get(tabOf(route));
  // A terminal the page held is parked, not dropped with the screen; the same bot's chat takes it back at once.
  if (mounted) release(mounted);
  body.replaceChildren();
  if (draw) draw(body, route);
  else body.append(make("p", "autoMuted botSoon", t("bots.soon")));
  // A route of its own slides in; the same one drawn again does not move.
  const key = JSON.stringify(route);
  if (key !== bodyKey) {
    bodyKey = key;
    body.classList.remove("swapIn");
    void body.offsetWidth;
    body.classList.add("swapIn");
  }
  if (route.at === "bot" && route.tab !== "chat") readMemory(route.id);
}

// --- the info panel

/** A field in `box` has the keyboard: drawing it again would close its list or break the word being composed. */
const fieldIn = (box: HTMLElement): boolean => {
  const at = document.activeElement;
  return at instanceof HTMLElement && box.contains(at) && at.matches("input, select, textarea");
};

/** `now`: drawn even with a field in it (the field's own save, which puts the keyboard back). */
function drawAside(now = false): void {
  if (!now && fieldIn(aside)) {
    asideStale = true;
    return;
  }
  asideStale = false;
  aside.hidden = route.at === "create";
  if (aside.hidden) return;
  const bot = shownBot();
  const inner = make("div", "botAsideIn");
  const key = route.at === "bot" ? route.id : route.at;
  if (key !== asideKey) inner.classList.add("swapIn");
  asideKey = key;
  if (route.at === "bot" && !bot) return aside.replaceChildren(inner);
  if (!bot) {
    inner.append(...roomInfo());
    return aside.replaceChildren(inner);
  }
  const [parts, foot] = botInfo(bot);
  inner.append(...parts);
  aside.replaceChildren(inner, foot);
}

const section = (title: string, link?: HTMLElement): HTMLElement => {
  const box = make("section", "botAsideSection");
  const h = make("h3", "", title);
  if (link) h.append(link);
  box.append(h);
  return box;
};
const link = (text: string, focus: string, click: () => void): HTMLButtonElement => {
  const b = button("botMemLink", click);
  b.textContent = text;
  b.dataset.focus = focus;
  return b;
};

/** The 지휘실's panel: who works on what (the 총괄's step), the next schedules, the latest runs. */
function roomInfo(): HTMLElement[] {
  const busy = working();
  const work = section(busy.length ? `${t("bots.working")} ${busy.length}` : t("bots.working"));
  if (busy.length === 0) work.append(make("p", "autoMuted", t("bots.aside.noWork")));
  for (const bot of busy) {
    const line = make("div", "botWork");
    const since = deps!.workingSince(botKey(bot));
    const at = plan.findIndex((step) => step.bot === bot.id && step.state === "working");
    const words = make("span", "botWorkWords");
    words.append(make("span", "botWorkText", plan[at]?.task ?? bot.intro ?? ""), make("small", "", at < 0 ? `@${bot.handle}` : `@${bot.handle} · ${t("bots.aside.chiefStep", { i: at + 1, n: plan.length })}`));
    // No name beside this picture, so it keeps its label.
    line.append(botPic(bot.picture, 28, bot.name), words);
    if (since !== undefined) line.append(clock("botWorkFor", since, "bots.workingFor"));
    work.append(line);
  }
  const rows = scheduleRows(listed());
  const byName = (row: (typeof rows)[number]) => jobTitle(row.job);
  const next = section(t("bots.aside.next"), link(t("bots.aside.all"), "allSchedules", () => deps!.openSchedules()));
  const upcoming = [...rows.filter((row) => row.next).sort((a, b) => a.next!.localeCompare(b.next!)), ...rows.filter((row) => row.paused)].slice(0, 3);
  if (upcoming.length === 0) next.append(make("p", "autoMuted", t("bots.aside.noNext")));
  for (const row of upcoming) next.append(nextRow(row.bot, byName(row), row.next ? whenText(row.next) : t("bots.sched.paused")));
  const runs = rows.flatMap((row) => row.runs.map((run) => ({ row, run }))).sort((a, b) => b.run.startedAt.localeCompare(a.run.startedAt)).slice(0, 3);
  const recent = section(t("bots.sched.recent"));
  for (const { row, run } of runs) {
    const [how, took] = runWords(run);
    recent.append(nextRow(row.bot, byName(row), [whenText(run.startedAt), how, ...(took && run.state === "done" ? [took] : [])].join(" · "), run.state === "done" ? "ok" : run.state === "skipped" ? "" : "bad"));
  }
  return [work, next, ...(runs.length ? [recent] : [])];
}

function nextRow(bot: BotRow, title: string, when: string, tone = ""): HTMLElement {
  const row = make("div", "botNextRow");
  row.append(botPic(bot.picture, 20, bot.name), make("span", "botNextText", title), make("small", tone, when));
  return row;
}

/** One bot's panel: who and where, its AI, account and chat permission, role, memory, schedules, often handed to; pause and all settings at the foot. */
function botInfo(bot: BotRow): [HTMLElement[], HTMLElement] {
  const said = make("p", "botInfoSaid");
  said.setAttribute("role", "status");
  said.textContent = infoSaid.get(bot.id) ?? "";
  const say = (text: string) => {
    infoSaid.set(bot.id, text);
    said.textContent = text;
  };
  /** A change the panel makes, through main as the settings screen's are; a refusal stays said under it. */
  const act = (run: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    say("");
    void run().then((done) => say(done.ok ? "" : saveError(done.error)), (error: unknown) => say(saveError(String(error))));
  };

  const who = make("div", "botWho");
  const words = make("div", "botWhoWords");
  const handle = make("small", "", `@${bot.handle}`);
  handle.style.color = botColor(bot.picture);
  words.append(make("b", "", bot.name), handle);
  who.append(face(bot.picture, 56), words);
  const pc = deps!.pcs().find((each) => each.nodeId === bot.nodeId);
  const folder = pc?.folders.find((each) => each.id === bot.repoId)?.label ?? bot.folder.split(/[\\/]/).filter(Boolean).pop() ?? bot.folder;
  const where = make("p", "botWhere", [pc?.label, t("bots.head.folder", { folder })].filter(Boolean).join(" · "));

  // AI, account and 대화할 때: one value changed on the bot as it is, saved as the settings screen saves it.
  const fields = make("div", "botFields");
  const quick = (change: (d: Draft) => void) => {
    if (!llms) return;
    const desktopShown = navigator.platform.startsWith("Win") && pc?.local === true;
    const form = quickForm(bots, bot, change, llms.map((llm) => llm.id), llmKeys, llms, desktopShown);
    act(() => window.cockpit.botSave(form));
  };
  const label = (text: string, control: HTMLElement) => {
    const l = make("label", "botField");
    l.append(make("span", "", text), control);
    return l;
  };
  if (llms) {
    const ai = make("select");
    ai.dataset.focus = "ai";
    const now = draftOf(bot, llms.map((llm) => llm.id), llmKeys, llms).ai;
    const options = aiOptions(llms, llmKeys);
    if (!options.some((o) => o.value === now)) ai.append(Object.assign(new Option(t(bot.model !== undefined ? "bots.set.keyGone" : "bots.set.llmGone"), now, true, true), { disabled: true }));
    for (const o of options) ai.append(new Option(o.label, o.value));
    ai.value = now;
    ai.addEventListener("change", () => {
      if (ai.value === "add") {
        ai.value = now;
        return deps!.openLlmSettings();
      }
      // A key needs its model: the 설정 tab finishes the pick.
      const picked = aiOf(ai.value);
      if (picked !== "add" && picked.key) {
        pickInSettings(bot.id, ai.value);
        ai.value = now;
        return openRoute({ at: "bot", id: bot.id, tab: "settings" });
      }
      quick((d) => { d.ai = ai.value; });
    });
    fields.append(label(t("bots.set.ai"), ai));
  }
  // A bot on an Anthropic key has its key for an account: no order to pick from.
  const list = (bot.executor === "claude" || bot.executor === "codex") && bot.model === undefined ? accounts?.[bot.executor] : undefined;
  if (list && llms) {
    const account = make("select");
    account.dataset.focus = "account";
    account.append(new Option(t("bots.set.accountOrder"), ""), ...list.order.map((id) => new Option(accountName(list, accounts?.keys, bot.executor, id), id)));
    account.value = bot.account && list.order.includes(bot.account) ? bot.account : "";
    account.addEventListener("change", () => quick((d) => { d.account = account.value || null; }));
    fields.append(label(t("bots.set.account"), account));
  }
  const seg = make("span", "botSeg");
  seg.setAttribute("role", "group");
  for (const value of ["ask", "auto"] as const) {
    const b = button("", () => {
      if (bot.permit.chat !== value) quick((d) => { d.chat = value; });
    });
    b.textContent = t(value === "ask" ? "bots.permit.ask" : "bots.permit.auto");
    b.setAttribute("aria-pressed", String(bot.permit.chat === value));
    b.dataset.focus = `permit:${value}`;
    seg.append(b);
  }
  const permit = make("div", "botField");
  permit.append(make("span", "", t("bots.set.chat")), seg);
  fields.append(permit);

  const role = section(t("bots.aside.role"), link(t("bots.aside.editRole"), "editRole", () => openRoute({ at: "bot", id: bot.id, tab: "settings" })));
  role.append(make("p", "botAsideRole", bot.role.split("\n").filter((line) => line.trim()).slice(0, 3).join("\n")));

  const lines = memoryOf.get(bot.id);
  const memory = section(t("bots.aside.memory"), link(t("bots.aside.allMemory", { n: lines?.length ?? 0 }), "allMemory", () => openRoute({ at: "bot", id: bot.id, tab: "memory" })));
  for (const line of (lines ?? []).slice(-3)) memory.append(make("p", "botAsideMem", line));
  const add = make("input", "botAddMem");
  add.type = "text";
  add.placeholder = t("bots.mem.addTitle");
  add.setAttribute("aria-label", t("bots.mem.addTitle"));
  add.dataset.focus = "addMemory";
  add.value = memDrafts.get(bot.id) ?? "";
  add.addEventListener("input", () => memDrafts.set(bot.id, add.value));
  add.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || !lines || !add.value.trim()) return;
    event.preventDefault();
    // Saved as the 기억 screen saves: held while the bot works, laid over a change the bot made meanwhile, and into
    // the 기억 tab's list when it is open beside, so neither save undoes the other.
    memoryOf.set(bot.id, addMemoryLine(bot.id, lines, add.value));
    memDrafts.delete(bot.id);
    drawAside(true);
    aside.querySelector<HTMLElement>('[data-focus="addMemory"]')?.focus();
  });
  if (lines) memory.append(add);

  const jobs = scheduleRows(bots, bot.id);
  const sched = section(jobs.length ? t("bots.info.sched", { n: jobs.length }) : t("bots.info.schedNone"), link(t("bots.side.toSchedules"), "schedules", () => deps!.openSchedules(bot.id)));
  if (jobs.length === 0) sched.append(make("p", "autoMuted", t("bots.info.noJobs")));
  for (const row of jobs) {
    const job = make("div", `botJob${row.paused ? " paused" : ""}`);
    const text = make("span", "botJobText");
    text.append(make("span", "", jobTitle(row.job)), make("small", "", [describeWhen(row.job.when), row.paused ? t("bots.sched.paused") : row.next ? t("bots.sched.next", { when: whenText(row.next) }) : ""].filter(Boolean).join(" · ")));
    if (row.last) {
      const [how, took] = runWords(row.last);
      text.append(make("small", row.last.state === "done" ? "ok" : row.last.state === "skipped" ? "" : "bad", [whenText(row.last.startedAt), how, ...(took && row.last.state === "done" ? [took] : [])].join(" · ")));
    }
    job.append(text);
    // A paused bot runs nothing: 다시 켜기 at the foot turns it back on.
    if (!bot.paused) {
      const acts = make("span", "botJobActs");
      const run = button("autoBtn", () => act(() => window.cockpit.botRunNow(bot.id, row.job.id)));
      run.append(lucideIcon("play"), make("span", "", t("bots.sched.runNow")));
      run.dataset.focus = `run:${row.job.id}`;
      const pause = button("autoBtn", () => act(() => window.cockpit.botJobPause(bot.id, row.job.id, !row.job.paused)));
      pause.append(lucideIcon(row.job.paused ? "play" : "pause"));
      pause.title = t(row.job.paused ? "bots.sched.resume" : "bots.sched.pause");
      pause.setAttribute("aria-label", pause.title);
      pause.dataset.focus = `pause:${row.job.id}`;
      acts.append(run, pause);
      job.append(acts);
    }
    sched.append(job);
  }

  const often = oftenTo(feed, bot.id).flatMap((id) => bots.filter((each) => each.id === id));
  const oftenBox = section(t("bots.set.often"));
  const chips = make("div", "botOften");
  for (const other of often) {
    const chip = make("span", "botSetChip");
    chip.append(face(other.picture, 18), `@${other.handle}`);
    chips.append(chip);
  }
  oftenBox.append(chips);

  const foot = make("div", "botAsideFoot");
  const pause = button("autoBtn", () => act(() => window.cockpit.botPause(bot.id, !bot.paused)));
  pause.textContent = t(bot.paused ? "bots.set.resume" : "bots.set.pause");
  pause.dataset.focus = "pauseBot";
  const all = link("", "allSettings", () => openRoute({ at: "bot", id: bot.id, tab: "settings" }));
  all.append(lucideIcon("settings"), make("span", "", t("bots.info.allSettings")));
  foot.append(pause, all);
  return [[who, where, fields, role, memory, sched, ...(often.length ? [oftenBox] : []), said], foot];
}

// --- Ctrl+K: the switcher

function openSwitcher(): void {
  if (switcher) return switcher.close();
  const box = make("div", "botSwitch");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", t("bots.switch.title"));
  const field = make("div", "botSwitchField");
  const input = make("input");
  input.type = "text";
  input.placeholder = t("bots.switch.placeholder");
  input.setAttribute("aria-label", t("bots.switch.placeholder"));
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-controls", "botSwitchList");
  input.setAttribute("aria-expanded", "true");
  field.append(lucideIcon("search"), input, make("kbd", "", "Esc"));
  const list = make("div", "botSwitchList");
  list.id = "botSwitchList";
  list.setAttribute("role", "listbox");
  list.addEventListener("mousedown", (event) => event.preventDefault());
  const foot = make("div", "botSwitchFoot", t("bots.switch.keys"));
  box.append(field, list, foot);
  let rows: Array<{ el: HTMLElement; go(): void }> = [];
  let picked = 0;
  const mark = () => rows.forEach((row, i) => {
    row.el.setAttribute("aria-selected", String(i === picked));
    if (i === picked) {
      input.setAttribute("aria-activedescendant", row.el.id);
      row.el.scrollIntoView({ block: "nearest" });
    }
  });
  const option = (go: () => void, ...parts: Array<string | HTMLElement>) => {
    const el = make("div", "botSwitchRow");
    el.id = `botSwitch-${rows.length}`;
    el.setAttribute("role", "option");
    el.append(...parts);
    el.addEventListener("click", go);
    rows.push({ el, go });
    return el;
  };
  const paint = () => {
    rows = [];
    picked = 0;
    const q = input.value;
    const out: HTMLElement[] = [];
    const needs = q.trim() ? [] : needsNow().slice(0, 3);
    const byId = new Map(listed().map((bot) => [bot.id, bot]));
    if (needs.length) out.push(make("div", "botSwitchHead", t("bots.needsTitle")));
    for (const need of needs) {
      const bot = byId.get(need.bot)!;
      const inRoom = need.item.kind === "decision" && (need.item as { room?: boolean }).room === true;
      out.push(option(() => openRoute(inRoom ? { at: "room" } : { at: "bot", id: bot.id, tab: "chat" }), face(bot.picture, 22), make("span", "botSwitchName", need.text), make("span", "botSub", `@${bot.handle}`)));
    }
    const ordered = rowsNow();
    const found = switchRows(ordered.map((row) => row.bot), q, t("bots.room"));
    if (needs.length && found.length) out.push(make("div", "botSwitchHead", t("bots.title")));
    for (const hit of found) {
      if (hit === "room") {
        out.push(option(() => openRoute({ at: "room" }), stack(22, 2), make("span", "botSwitchName", t("bots.room")), make("span", "botSub", t("bots.switch.escBack"))));
        continue;
      }
      const row = ordered.find((each) => each.bot.id === hit.id)!;
      const handle = make("span", "botSwitchHandle", `@${hit.handle}`);
      handle.style.color = botColor(hit.picture);
      out.push(option(() => openBot(hit.id), face(hit.picture, 22), make("span", "botSwitchName", hit.name), handle, make("span", "botSub", stateText(row))));
    }
    if (rows.length === 0) out.push(make("p", "autoMuted botSwitchNone", t("palette.empty")));
    list.replaceChildren(...out);
    mark();
  };
  input.addEventListener("input", paint);
  input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length) picked = (picked + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length;
      mark();
    } else if (event.key === "Enter") {
      event.preventDefault();
      rows[picked]?.go();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  const before = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  const close = () => {
    if (switcher !== handle) return;
    switcher = undefined;
    // Closed from inside (Esc, a pick): the keyboard goes back where it was; a click elsewhere keeps its own focus.
    const inside = box.contains(document.activeElement);
    box.remove();
    if (inside && before?.isConnected) before.focus();
  };
  // Clicking elsewhere closes it, as the search window does.
  box.addEventListener("focusout", (event) => {
    if (!box.contains(event.relatedTarget as Node | null)) close();
  });
  const handle = { close };
  switcher = handle;
  paint();
  main.append(box);
  input.focus();
}

// --- keys on the page

/** Ctrl+K the switcher, Ctrl+I the panel, Alt+↑/↓ the bot above or below, 1-9 an option of the question card on screen. */
function pageKey(event: KeyboardEvent): void {
  if (!host || host.hidden || event.isComposing || event.defaultPrevented || document.querySelector("dialog[open]")) return;
  const mod = event.ctrlKey || event.metaKey;
  const only = mod && !event.shiftKey && !event.altKey;
  if (only && event.code === "KeyK") {
    event.preventDefault();
    return openSwitcher();
  }
  if (only && event.code === "KeyI") {
    event.preventDefault();
    return togglePanel();
  }
  const typing = (event.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false]), .xterm");
  // Esc in a field of the drawer: main leaves a field's Esc to it, but the drawer still closes.
  if (event.key === "Escape" && drawerOn && typing && aside.contains(typing)) {
    event.preventDefault();
    return setDrawer(false);
  }
  if (typing && !only) return;
  if (event.altKey && !mod && !event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
    event.preventDefault();
    const order = ["room", ...rowsNow().map((row) => row.bot.id)];
    const at = order.indexOf(route.at === "bot" ? route.id : "room");
    const to = order[(Math.max(0, at) + (event.key === "ArrowDown" ? 1 : order.length - 1)) % order.length]!;
    return to === "room" ? openRoute({ at: "room" }) : openBot(to);
  }
  if (mod || event.altKey || !/^[1-9]$/.test(event.key)) return;
  // The newest open card wholly on screen: the digit picks its option, as its number shows.
  const seen = body.getBoundingClientRect();
  const card = [...body.querySelectorAll<HTMLElement>(".botAsk:not(.folded):not(.collapsed)")].filter((each) => {
    const at = each.getBoundingClientRect();
    return at.height > 0 && at.top >= seen.top && at.bottom <= seen.bottom;
  }).at(-1);
  const pick = card?.querySelectorAll<HTMLButtonElement>(".chatAskOption")[Number(event.key) - 1];
  if (!pick) return;
  event.preventDefault();
  pick.click();
  pick.focus();
}
