/**
 * The 지휘실 tab: the room's record (the person's lines, bots' replies, handoffs), the 총괄's plan drawn from its
 * handoffs, the room's decision cards from the feed, and a composer that says who answers. Bot text is untrusted:
 * textContent everywhere, and a reply's markdown goes through renderAnswer as chat-view's answers do.
 */
import { formatDate, t } from "../i18n/i18n.ts";
import { botKey, type BotRow, type FeedItem, type RoomItem } from "../shared/ipc.ts";
import { askCard, botPic, handoffLine } from "./bot-cards.ts";
import { botColor } from "../agent/bot-pictures.ts";
import { botPicture, mentionNodes } from "./bot-picture.ts";
import { botsDeps, botsState, openRoute, setPlan } from "./bots-view.ts";
import { feedWords, handText, mentionRows, prefixed, quoteOf, type MentionRow } from "./bots-model.ts";
import { answerLink, composerKey, menuMove, suggestKey } from "./chat-view.ts";
import { lucideIcon } from "./lucide.ts";
import { renderAnswer } from "./markdown.ts";

export type PlanState = "done" | "working" | "waiting" | "failed";
export type PlanStep = { bot: string; task: string; state: PlanState };

/** The room's leader (never the helper): a line with no @ goes to it. */
export const roomChief = (bots: readonly BotRow[]): BotRow | undefined => bots.find((bot) => bot.chief && !bot.helper);

/**
 * The 총괄's handoffs for the person's message `userId`: those of its first turn (up to its own reply, before the next
 * message). Only a message the 총괄 took alone (`auto`, one bot) has a plan.
 */
function planHandoffs(items: readonly RoomItem[], userId: string): Array<Extract<RoomItem, { kind: "handoff" }>> {
  const start = items.findIndex((item) => item.id === userId);
  const user = items[start];
  if (user?.kind !== "user" || user.mode !== "auto" || user.to.length !== 1) return [];
  const chief = user.to[0];
  const out: Array<Extract<RoomItem, { kind: "handoff" }>> = [];
  for (const item of items.slice(start + 1)) {
    if (item.kind === "user" || (item.kind === "reply" && item.bot === chief)) break;
    if (item.kind === "handoff" && item.mode === "handoff" && item.from === chief) out.push(item);
  }
  return out;
}

/**
 * What each message or handoff to a bot came to, by its id. A bot takes them in order (collab queues work for a busy
 * bot), so each reply settles that bot's oldest one still open: a person's message to it, or a handoff.
 */
function settled(items: readonly RoomItem[]): Map<string, "done" | "failed"> {
  const open = new Map<string, string[]>();
  const wait = (bot: string, id: string) => open.set(bot, [...(open.get(bot) ?? []), id]);
  const out = new Map<string, "done" | "failed">();
  for (const item of items) {
    if (item.kind === "user") for (const bot of item.to) wait(bot, item.id);
    else if (item.kind === "handoff" && item.mode === "handoff") wait(item.to, item.id);
    else if (item.kind === "reply") {
      const id = open.get(item.bot)?.shift();
      if (id !== undefined) out.set(id, item.failed !== undefined ? "failed" : "done");
    }
  }
  return out;
}

function stepsOf(items: readonly RoomItem[], userId: string, working: (botId: string) => boolean, ends: ReadonlyMap<string, "done" | "failed">): PlanStep[] {
  return planHandoffs(items, userId).map((step) => ({ bot: step.to, task: step.text, state: ends.get(step.id) ?? (working(step.to) ? "working" : "waiting") }));
}

/**
 * The 총괄's plan, derived (the room keeps no plan): a step ends at the reply that settles it (failed when that reply
 * could not answer), whenever it came; until then it works while its bot works, else waits.
 */
export function planOf(items: readonly RoomItem[], userId: string, working: (botId: string) => boolean): PlanStep[] {
  return stepsOf(items, userId, working, settled(items));
}

/** Every message's plan; only the newest reads live work, an older step not finished waits. */
export function plansOf(items: readonly RoomItem[], working: (botId: string) => boolean): Map<string, PlanStep[]> {
  const ends = settled(items);
  const users = items.filter((item) => item.kind === "user");
  return new Map(users.map((item, i) => [item.id, stepsOf(items, item.id, i === users.length - 1 ? working : () => false, ends)]));
}

/**
 * The bots still owing an answer to a message or handoff (each reply settles its oldest, as `settled` reads them) and
 * at work now: the room shows each one thinking at its end.
 */
export function thinkingBots(items: readonly RoomItem[], working: (botId: string) => boolean): string[] {
  const open = new Map<string, number>();
  const owe = (bot: string, n: number) => open.set(bot, Math.max(0, (open.get(bot) ?? 0) + n));
  for (const item of items) {
    if (item.kind === "user") for (const bot of item.to) owe(bot, 1);
    else if (item.kind === "handoff" && item.mode === "handoff") owe(item.to, 1);
    else if (item.kind === "reply") owe(item.bot, -1);
  }
  return [...open].filter(([bot, n]) => n > 0 && working(bot)).map(([bot]) => bot);
}

export const planStateText = (state: PlanState): string => (state === "failed" ? t("status.failed") : t(`bots.plan.${state}`));

/**
 * The room's cards to show: one unchanged since the last draw is the same element (its pick, typed words and folding
 * kept); a changed one is drawn again, `carry` moving what the person did to it (collapsed). Cards gone are dropped.
 */
export function keepCards<T>(kept: Map<string, { key: string; el: T }>, cards: readonly FeedItem[], draw: (card: FeedItem) => T, carry: (from: T, to: T) => void): T[] {
  const shown = new Set<string>();
  const out = cards.map((card) => {
    shown.add(card.id);
    const key = JSON.stringify(card);
    const before = kept.get(card.id);
    if (before?.key === key) return before.el;
    const el = draw(card);
    if (before) carry(before.el, el);
    kept.set(card.id, { key, el });
    return el;
  });
  for (const id of kept.keys()) if (!shown.has(id)) kept.delete(id);
  return out;
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
};
const hhmm = (at: number): string => formatDate(at, { hour: "2-digit", minute: "2-digit" });
/** A picture beside its own name: the name says it. */
const face = (picture: string, size: number): HTMLElement => {
  const pic = botPicture(picture, size);
  pic.setAttribute("aria-hidden", "true");
  return pic;
};
/** The bots standing together, looping; a still picture when the person asked for less motion. */
const GROUP = "bot-pics/group/bot-group";
function groupArt(): HTMLElement {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return Object.assign(make("img", "botGroup"), { src: `${GROUP}-still.png`, alt: "", width: 320, height: 180 });
  const video = Object.assign(make("video", "botGroup"), { src: `${GROUP}.webm`, poster: `${GROUP}-still.png`, autoplay: true, loop: true, muted: true, playsInline: true, width: 320, height: 180 });
  video.setAttribute("aria-hidden", "true");
  // Played only while on screen: another view, or the room scrolled away, pauses it.
  new IntersectionObserver(([at]) => {
    if (at?.isIntersecting) void video.play().catch(() => undefined);
    else video.pause();
  }).observe(video);
  return video;
}
/** The empty 지휘실: the bots together, what the room is for, and how to call one. */
const emptyNote = (chief: boolean): HTMLElement => {
  const box = make("div", "chatEmpty botRoomEmpty");
  box.dataset.chief = String(chief);
  box.append(groupArt(), make("p", "botRoomEmptyTitle", t("bots.room.emptyTitle")), make("p", "", t(chief ? "bots.room.emptyChief" : "bots.room.emptyAt")));
  return box;
};
const NEAR_BOTTOM = 60;
/** What a dragged answer carries, so only a bot answer (not a file, not text from elsewhere) is taken by the list. */
export const QUOTE_TYPE = "application/x-lepons-quote";
/** A card drawn this recently is not answered by an empty Enter: the person may not have read it. */
const CARD_READ_MS = 1000;

/** The room's record as last read, and the drawn room (one at a time: the tab is drawn again on each route). */
let items: RoomItem[] = [];
let room: { log: HTMLElement; refresh(): void } | undefined;
let listening = false;
let sentPlan = "[]";
/** What is typed in the composer and not sent: the room is drawn anew on each route, and this goes back in. */
let draft = "";
/** Words just sent from here: their row rises in once when it comes back in the record. */
let sentText: string | undefined;
/** Puts words in the drawn room's composer, the caret at their end, the @ list open when they end in "@". */
let fill: ((text: string) => void) | undefined;

/** The room's record as last read (bots-view counts its new replies). */
export const roomItems = (): readonly RoomItem[] => items;

/** Starts reading the room and keeping it current, once; bots-view calls it at start, for the counts. */
export function watchRoom(): void {
  if (listening) return;
  listening = true;
  window.cockpit.onBotRoomChanged((next) => {
    items = next;
    room?.refresh();
  });
  // bots-view's own handler ran first (it registered at init): botsState has the new feed.
  window.cockpit.onBotFeedChanged(() => room?.refresh());
  // A bot starting or ending work moves a plan step; refresh draws only when what it shows changed.
  setInterval(() => room?.refresh(), 1000);
  void window.cockpit.botRoomList().then((list) => {
    items = list;
    room?.refresh();
  }, () => undefined);
}

/** Hands words to the 지휘실's composer (넘기기, an answer dropped on a bot): kept as the draft until the room is drawn. */
export function prefill(text: string): void {
  if (fill && room) return fill(text);
  draft = prefixed(text, draft);
}

const working = (id: string): boolean => {
  const deps = botsDeps();
  const bot = botsState().bots.find((each) => each.id === id);
  return !!deps && !!bot && deps.mood(botKey(bot)) === "working";
};

export function drawRoom(host: HTMLElement): void {
  watchRoom();
  const view = make("div", "botRoom");
  const log = make("div", "chatList botRoomLog");
  log.tabIndex = 0;
  // A bot's new reply is read out here: the log itself is built again on each change, which a live region would read whole.
  const heard = make("p", "srOnly");
  heard.setAttribute("role", "status");
  let lastHeard: string | undefined;
  // A reply's link opens as that bot's chat opens one, never inside this page.
  log.addEventListener("click", (event) => {
    const link = (event.target as Element).closest("a[href]");
    if (!link) return;
    event.preventDefault();
    const bot = botsState().bots.find((each) => each.id === link.closest<HTMLElement>("[data-bot]")?.dataset.bot);
    const target = answerLink(link.getAttribute("href") ?? "");
    const deps = botsDeps();
    if (!bot || !target || !deps) return;
    if ("path" in target) deps.openPath(botKey(bot), target.path, event, /[\\/]$/.test(target.path) || undefined);
    else deps.openLink(botKey(bot), target.url, event);
  });

  // The composer: who answers, the field with its @ list, and send.
  const composer = make("div", "chatComposer");
  const note = make("p", "chatNote");
  note.setAttribute("role", "alert");
  note.hidden = true;
  const tell = (text: string) => {
    note.textContent = text;
    note.hidden = text === "";
  };
  const noChief = make("p", "botRoomNoChief");
  noChief.hidden = true;
  const box = make("div", "chatInput");
  const input = make("textarea");
  input.rows = 1;
  input.value = draft;
  input.placeholder = t("bots.room.placeholder");
  input.setAttribute("aria-label", t("bots.room.send"));
  const syncChief = () => {
    noChief.hidden = !!roomChief(botsState().bots);
  };
  const makeChief = make("button", "botRoomMakeChief", t("bots.room.makeChief"));
  makeChief.type = "button";
  makeChief.addEventListener("click", () => {
    const first = botsState().bots.find((bot) => !bot.helper);
    openRoute(first ? { at: "bot", id: first.id, tab: "settings", focus: "chief" } : { at: "create", how: "helper" });
  });
  noChief.append(make("span", "", t("bots.room.noChief")), makeChief);

  const send = make("button", "chatSend");
  send.type = "button";
  send.setAttribute("aria-label", t("chat.send"));
  send.title = t("chat.send");
  send.append(lucideIcon("arrowUp"));
  const bar = make("div", "chatBar");
  bar.append(send);

  // The @ list: the room's bots (never the helper), with chat-view's keys.
  const suggest = make("div", "chatSuggest");
  suggest.id = "botRoomSuggest";
  suggest.setAttribute("role", "listbox");
  suggest.setAttribute("aria-label", t("bots.mention.head"));
  suggest.hidden = true;
  suggest.addEventListener("mousedown", (event) => event.preventDefault());
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", suggest.id);
  input.setAttribute("aria-expanded", "false");
  let rows: MentionRow[] = [];
  let picked = 0;
  const closeSuggest = () => {
    rows = [];
    suggest.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  };
  const showPicked = () => {
    const options = suggest.querySelectorAll('[role="option"]');
    options.forEach((option, i) => option.setAttribute("aria-selected", String(i === picked)));
    const on = options[picked];
    if (!on) return;
    input.setAttribute("aria-activedescendant", on.id);
    on.scrollIntoView({ block: "nearest" });
  };
  const pickRow = (row: MentionRow) => {
    input.setRangeText(row.insert, 0, input.selectionStart, "end");
    draft = input.value;
    input.focus();
    closeSuggest();
  };
  const updateSuggest = () => {
    const before = input.value.slice(0, input.selectionStart);
    const query = input.selectionStart === input.selectionEnd ? /(?:^|\s)@(\S*)$/.exec(before)?.[1] : undefined;
    const bots = botsState().bots.filter((bot) => !bot.helper).map((bot) => ({
      handle: bot.handle, name: bot.name, picture: bot.picture,
      ...(bot.chief ? { chief: true } : {}), ...(bot.paused ? { paused: true } : {}),
    }));
    rows = query === undefined ? [] : mentionRows(bots, query, before);
    if (rows.length === 0) return closeSuggest();
    picked = 0;
    const head = make("div", "chatSuggestHead", t("bots.mention.head"));
    head.setAttribute("aria-hidden", "true");
    suggest.replaceChildren(head, ...rows.map((row, i) => {
      const option = make("div", row.dim ? "chatSuggestRow dim" : "chatSuggestRow");
      option.id = `${suggest.id}-${i}`;
      option.setAttribute("role", "option");
      option.title = row.detail ?? row.label;
      const name = make("span", "chatSuggestName", row.label);
      name.style.color = botColor(row.picture);
      option.append(botPic(row.picture, 22, row.label), name, ...(row.detail ? [make("span", "chatSuggestDetail", row.detail)] : []));
      option.addEventListener("click", () => pickRow(row));
      return option;
    }));
    suggest.hidden = false;
    input.setAttribute("aria-expanded", "true");
    showPicked();
  };
  input.addEventListener("input", () => {
    draft = input.value;
    updateSuggest();
  });
  input.addEventListener("blur", closeSuggest);

  let sending = false;
  const submit = () => {
    const text = input.value.trim();
    if (sending || !text) return;
    sending = true;
    send.setAttribute("aria-disabled", "true");
    tell("");
    void window.cockpit.botRoomSend(text).then((done) => (done.ok ? undefined : feedWords(done.error)), (error: unknown) => feedWords(String(error))).then((why) => {
      sending = false;
      send.removeAttribute("aria-disabled");
      if (why !== undefined) return tell(why);
      sentText = text;
      // Cleared only if the words are still what was sent.
      if (input.value.trim() === text) draft = input.value = "";
    });
  };
  send.addEventListener("click", submit);
  input.addEventListener("keydown", (event) => {
    const move = suggest.hidden ? undefined : suggestKey(event);
    if (move) {
      event.preventDefault();
      event.stopPropagation();
      if (move === "close") return closeSuggest();
      if (move === "pick") return pickRow(rows[picked]!);
      picked = menuMove(move === "down" ? "ArrowDown" : "ArrowUp", picked, rows.length)!;
      return showPicked();
    }
    if (composerKey(event) !== "send") return;
    event.preventDefault();
    if (input.value.trim() !== "") return submit();
    // Empty: Enter answers the newest open card with what is picked on it, only one the person can see whole and has
    // had a second to read; a held Enter answers nothing.
    if (event.repeat) return;
    const seen = log.getBoundingClientRect();
    const now = Date.now();
    const card = [...log.querySelectorAll<HTMLElement>(".botRoomAsk")].filter((row) => {
      const box = row.querySelector(".botAsk");
      if (!box || box.matches(".folded, .collapsed") || now - Number(row.dataset.drawnAt) < CARD_READ_MS) return false;
      const at = box.getBoundingClientRect();
      return at.top >= seen.top && at.bottom <= seen.bottom;
    }).at(-1);
    card?.querySelector<HTMLButtonElement>(".chatAskCancel.go")?.click();
  });
  // Put in front of what is half written, not over it; the caret just after the new words.
  fill = (text: string) => {
    draft = input.value = prefixed(text, input.value);
    input.focus();
    input.setSelectionRange(text.length, text.length);
    updateSuggest();
  };
  box.append(suggest, input, bar);
  composer.append(noChief, note, box);
  view.append(log, heard, composer);
  host.append(view);

  let drawn = "";
  let empty: HTMLElement | undefined;
  /** The open cards as drawn, by id: put back as they are while unchanged. */
  const kept = new Map<string, { key: string; el: HTMLElement }>();
  const refresh = () => {
    const plans = plansOf(items, working);
    // The newest message's plan tells the bot list who waits; passed on only when it changed (setPlan redraws the list).
    // A failed step is over, as a done one is: the list reads only who waits or works. Off screen too: the list shows on a bot's page.
    const newest = ([...plans.values()].at(-1) ?? []).map((step) => ({ ...step, state: step.state === "failed" ? "done" as const : step.state }));
    if (JSON.stringify(newest) !== sentPlan) {
      sentPlan = JSON.stringify(newest);
      setPlan(newest);
    }
    // Off screen (another tab, another view): nothing more to do until it shows.
    if (!log.isConnected || log.closest("[hidden]")) return;
    syncChief();
    const { bots, feed } = botsState();
    const decisions = feed.filter((item) => item.kind === "decision" && item.room === true);
    const thinking = thinkingBots(items, working);
    const sig = JSON.stringify([items, decisions, [...plans], thinking, !!roomChief(botsState().bots), bots.map((bot) => [bot.id, bot.name, bot.handle, bot.picture])]);
    if (sig === drawn) return;
    drawn = sig;
    const stuck = log.scrollHeight - log.scrollTop - log.clientHeight < NEAR_BOTTOM;
    // A kept card's field loses the keyboard as its row moves: given back where the caret was.
    const field = document.activeElement instanceof HTMLInputElement && log.contains(document.activeElement) ? document.activeElement : undefined;
    const caret = field && [field.selectionStart, field.selectionEnd] as const;
    // The newest message, when it is the words just sent here, rises in.
    const lastSaid = items.findLast((item) => item.kind === "user");
    const risen = lastSaid?.kind === "user" && lastSaid.text.trim() === sentText ? lastSaid.id : undefined;
    if (risen) sentText = undefined;
    const rows = rowsOf(bots, decisions, plans, kept, thinking, risen);
    // The empty room's picture is kept while it stays empty, so its loop is not started again.
    const chief = !!roomChief(botsState().bots);
    if (!rows.length) empty = empty?.dataset.chief === String(chief) ? empty : emptyNote(chief);
    else empty = undefined;
    log.replaceChildren(...(rows.length ? rows : [empty!]));
    if (field?.isConnected && caret) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(caret[0], caret[1]);
    }
    if (stuck) log.scrollTop = log.scrollHeight;
    const last = items.at(-1);
    const by = last?.kind === "reply" ? bots.find((bot) => bot.id === last.bot) : undefined;
    if (lastHeard !== undefined && last?.kind === "reply" && last.id !== lastHeard && by) {
      heard.textContent = `${by.name}: ${last.failed !== undefined ? t("bots.room.failed", { reason: feedWords(last.failed) }) : (last.text ?? "").slice(0, 200)}`;
    }
    if (last) lastHeard = last.id;
  };
  room = { log, refresh };
  syncChief();
  void window.cockpit.botRoomList().then((list) => {
    items = list;
    refresh();
    log.scrollTop = log.scrollHeight;
  }, () => refresh());
}

/** The record and the room's cards, by time; a plan of two or more steps folds its handoffs into one card. */
function rowsOf(bots: readonly BotRow[], decisions: readonly FeedItem[], plans: ReadonlyMap<string, PlanStep[]>, kept: Map<string, { key: string; el: HTMLElement }>, thinking: readonly string[], risen?: string): HTMLElement[] {
  // The helper is never in the room.
  const byId = new Map(bots.filter((bot) => !bot.helper).map((bot) => [bot.id, bot]));
  const folded = new Set<string>();
  const rows: Array<{ at: number; el: HTMLElement }> = [];
  for (const item of items) {
    if (item.kind === "user") {
      const row = userRow(item.text, item.at, [...byId.values()]);
      if (item.id === risen) row.classList.add("sent");
      rows.push({ at: item.at, el: row });
      const steps = plans.get(item.id) ?? [];
      const chief = byId.get(item.to[0] ?? "");
      if (steps.length < 2 || !chief) continue;
      const handoffs = planHandoffs(items, item.id);
      for (const h of handoffs) folded.add(h.id);
      rows.push({ at: handoffs[0]!.at, el: planCard(chief, handoffs[0]!.at, steps, byId) });
    } else if (item.kind === "reply") {
      const bot = byId.get(item.bot);
      if (bot) rows.push({ at: item.at, el: replyRow(bot, item) });
    } else if (!folded.has(item.id)) {
      const from = byId.get(item.from);
      const to = byId.get(item.to);
      if (!from || !to) continue;
      rows.push({ at: item.at, el: item.mode === "answer" ? make("p", "botRoomAnswered", t("bots.room.answered", { from: from.handle })) : handoffLine(from, to, item.at, item.mode) });
    }
  }
  const cards = decisions.filter((card) => byId.has(card.botId));
  keepCards(kept, cards, (card) => {
    const bot = byId.get(card.botId)!;
    const row = make("div", "botRoomBot botRoomAsk");
    row.dataset.drawnAt = String(Date.now());
    row.append(face(bot.picture, 32), askCard(card, bot.name, (choice) => window.cockpit.botFeedAnswer(card.id, choice)));
    return row;
  }, (from, to) => {
    // 나중에 볼게요 holds while the card is open.
    const box = to.querySelector(".botAsk");
    if (!from.querySelector(".botAsk.collapsed") || !box || box.classList.contains("folded")) return;
    box.classList.add("collapsed");
    box.querySelector(".botAskToggle")?.setAttribute("aria-expanded", "false");
  }).forEach((el, i) => rows.push({ at: Date.parse(cards[i]!.at), el }));
  // Who still owes an answer and works on it: its name and three dots, last.
  const think = thinking.flatMap((id) => {
    const bot = byId.get(id);
    if (!bot) return [];
    const row = make("div", "botRoomBot botThink");
    const name = make("span", "botRoomName", bot.name);
    name.style.color = botColor(bot.picture);
    const dots = make("span", "botDots");
    dots.setAttribute("role", "img");
    dots.setAttribute("aria-label", t("bots.room.thinking", { name: bot.name }));
    dots.append(make("i"), make("i"), make("i"));
    row.append(face(bot.picture, 32), name, dots);
    return [row];
  });
  return [...rows.sort((a, b) => a.at - b.at).map((row) => row.el), ...think];
}

function userRow(text: string, at: number, bots: readonly BotRow[]): HTMLElement {
  const box = make("div", "chatUser");
  const time = make("time", "", hhmm(at));
  time.dateTime = new Date(at).toISOString();
  const bubble = make("div", "chatBubble");
  bubble.append(...mentionNodes(text, bots));
  box.append(bubble, time);
  return box;
}

/** A bot's picture, then its name and time over what it said. */
function botRow(bot: BotRow, name: string, at: number): { row: HTMLElement; col: HTMLElement } {
  const row = make("div", "botRoomBot");
  const col = make("div", "botRoomCol");
  const head = make("div", "botRoomWho");
  const who = make("span", "botRoomName", name);
  who.style.color = botColor(bot.picture);
  head.append(who, " ", make("span", "botRoomTime", hhmm(at)));
  col.append(head);
  row.append(face(bot.picture, 32), col);
  return { row, col };
}

function replyRow(bot: BotRow, item: Extract<RoomItem, { kind: "reply" }>): HTMLElement {
  const { row, col } = botRow(bot, bot.name, item.at);
  row.dataset.bot = bot.id;
  if (item.failed !== undefined) {
    col.append(make("p", "chatNote botRoomFailed", t("bots.room.failed", { reason: feedWords(item.failed) })));
    return row;
  }
  const body = make("div", "chatAnswer");
  body.innerHTML = renderAnswer(item.text ?? "");
  col.append(body);
  // Its picture and name dragged onto a bot in the list, or 넘기기: the composer gets its first sentence to hand on.
  // Only those are dragged, so the answer's words can still be selected.
  const quote = () => quoteOf(body.textContent ?? "");
  for (const grip of [row.firstElementChild, col.firstElementChild] as HTMLElement[]) {
    grip.draggable = true;
    grip.classList.add("botGrip");
    grip.addEventListener("dragstart", (event) => {
      event.dataTransfer?.setData(QUOTE_TYPE, quote());
      event.dataTransfer?.setData("text/plain", quote());
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
      row.classList.add("dragging");
    });
    grip.addEventListener("dragend", () => row.classList.remove("dragging"));
  }
  // The session chat's own copy button, and one like it that hands the answer on.
  const act = (icon: "copy" | "forward", label: string, click: (b: HTMLButtonElement) => void) => {
    const b = make("button", "paneBtn chatCopy");
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.append(lucideIcon(icon));
    b.addEventListener("click", () => click(b));
    return b;
  };
  const acts = make("div", "botRoomActs");
  col.append(acts);
  acts.append(
    act("copy", t("chat.copy"), (b) => {
      void navigator.clipboard.writeText(item.text ?? "");
      b.classList.add("copied");
      setTimeout(() => b.classList.remove("copied"), 1200);
    }),
    act("forward", t("bots.room.handTitle"), () => prefill(handText(quote()))),
  );
  return row;
}

function planCard(chief: BotRow, at: number, steps: readonly PlanStep[], byId: ReadonlyMap<string, BotRow>): HTMLElement {
  const { row, col } = botRow(chief, t("bots.room.chief"), at);
  const list = make("ol", "botPlan");
  steps.forEach((step, i) => {
    const bot = byId.get(step.bot);
    const li = make("li", "botPlanStep");
    li.append(make("span", "botPlanN", String(i + 1)), ...(bot ? [face(bot.picture, 22)] : []), make("span", "botPlanWho", `@${bot?.handle ?? step.bot}`), make("span", "botPlanTask", step.task), make("span", `botPlanState ${step.state}`, planStateText(step.state)));
    list.append(li);
  });
  col.append(make("p", "botPlanHead", t("bots.room.planHead", { n: steps.length })), list);
  return row;
}
