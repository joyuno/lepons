import type { BotJob } from "../agent/bots.ts";
import { formatDate, t } from "../i18n/i18n.ts";
import type { BotRow, FeedItem } from "../shared/ipc.ts";
import { botPicture } from "./bot-picture.ts";
import { feedWords } from "./bots-model.ts";

/** A bot's picture, read out as its name: no background, the recolour from bot-picture.ts. */
export function botPic(picture: string, size: number, label: string): HTMLElement {
  const pic = botPicture(picture, size);
  pic.setAttribute("role", "img");
  pic.setAttribute("aria-label", label);
  return pic;
}

// Bot and AI text is untrusted: every word below goes in as textContent.
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
};
const button = (cls: string, text: string, click: () => void): HTMLButtonElement => {
  const b = make("button", cls, text);
  b.type = "button";
  b.addEventListener("click", click);
  return b;
};
const hhmm = (at: number): string => formatDate(at, { hour: "2-digit", minute: "2-digit" });
/** A refusal (`{ ok: false, error }`) in words; undefined for anything else. */
const refusal = (done: unknown): string | undefined =>
  done && typeof done === "object" && (done as { ok?: unknown }).ok === false ? feedWords(String((done as { error?: unknown }).error ?? "")) : undefined;

/**
 * A bot's ask_you card (`.chatAsk`). The recommended option comes first and starts picked; 보내기 answers `pick:<n>` (its
 * index as asked) or, with words in the field, `text:<words>`. Answered (`done`), it folds to one line.
 */
export function askCard(card: FeedItem, by: string | undefined, answer: (choice: string) => Promise<unknown>): HTMLElement {
  const box = make("div", "chatAsk botAsk");
  if (card.kind !== "decision") return box;
  if (card.done) {
    const choice = card.done.choice ?? "";
    const label = choice.startsWith("pick:") ? card.options[Number(choice.slice(5))]?.label : choice.startsWith("text:") ? choice.slice(5) : undefined;
    box.classList.add("folded");
    box.append(make("p", "botAskDone", label === undefined ? card.question : t("bots.ask.picked", { label })));
    return box;
  }
  if (by !== undefined) box.append(make("p", "botAskBy", t("bots.ask.by", { name: by, time: hhmm(Date.parse(card.at)) })));
  const question = button("chatAskQuestion botAskToggle", card.question, () => {
    box.classList.toggle("collapsed");
    question.setAttribute("aria-expanded", String(!box.classList.contains("collapsed")));
  });
  question.setAttribute("aria-expanded", "true");
  box.append(question);
  if (card.why) box.append(make("p", "chatAskWhy", card.why));
  const order = card.options.map((_, i) => i);
  if (card.recommended !== undefined && card.options[card.recommended]) order.unshift(...order.splice(card.recommended, 1));
  let picked = order[0] ?? 0;
  const rows = make("div", "chatAskOptions");
  rows.setAttribute("role", "radiogroup");
  rows.setAttribute("aria-label", card.question);
  const rowOf = new Map<number, HTMLButtonElement>();
  // One Tab stop, the picked option: arrows move the pick, as in any radio group.
  const choose = (at: number) => {
    picked = at;
    for (const [n, each] of rowOf) {
      each.classList.toggle("picked", n === at);
      each.setAttribute("aria-checked", String(n === at));
      each.tabIndex = n === at ? 0 : -1;
    }
  };
  rows.addEventListener("keydown", (event) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const to = order[(order.indexOf(picked) + step + order.length) % order.length]!;
    choose(to);
    rowOf.get(to)?.focus();
  });
  order.forEach((at, i) => {
    const option = card.options[at]!;
    const row = button("listRow chatAskOption", "", () => {
      choose(at);
      row.classList.remove("autoFlash");
      void row.offsetWidth; // the flash starts again on a second pick
      row.classList.add("autoFlash");
    });
    row.setAttribute("role", "radio");
    row.setAttribute("aria-checked", String(at === picked));
    row.tabIndex = at === picked ? 0 : -1;
    if (at === picked) row.classList.add("picked");
    const words = make("span", "chatAskWords");
    words.append(make("span", "", option.label));
    const sub = [at === card.recommended ? t("bots.ask.recommended") : "", option.detail ?? ""].filter(Boolean).join(" · ");
    if (sub) words.append(make("span", "sub", sub));
    const key = make("span", "chatAskKey", String(i + 1));
    key.setAttribute("aria-hidden", "true");
    row.append(key, words);
    rowOf.set(at, row);
    rows.append(row);
  });
  const free = make("div", "chatAskFree");
  const field = make("input");
  field.type = "text";
  field.placeholder = t("chat.ask.yours");
  field.setAttribute("aria-label", t("chat.ask.yours"));
  free.append(field);
  const note = make("p", "chatAskWhy botAskNote");
  note.hidden = true;
  let busy = false;
  const send = button("chatAskCancel go", t("bots.ask.send"), () => {
    if (busy) return;
    busy = true;
    send.setAttribute("aria-disabled", "true");
    box.classList.add("sent");
    note.hidden = true;
    const words = field.value.trim();
    void answer(words ? `text:${words}` : `pick:${picked}`).then(refusal, (error: unknown) => feedWords(String(error))).then((why) => {
      busy = false;
      send.removeAttribute("aria-disabled");
      box.classList.remove("sent");
      if (why === undefined) return; // the feed settles it, and the card is drawn again folded
      note.textContent = why;
      note.hidden = false;
    });
  });
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) send.click();
  });
  const foot = make("div", "chatAskFoot");
  foot.append(button("chatAskAway", t("bots.ask.later"), () => {
    box.classList.add("collapsed");
    question.setAttribute("aria-expanded", "false");
    question.focus();
  }), send);
  box.append(rows, free, note, foot);
  return box;
}

/** The pill of one bot messaging another: two small faces joined by a line, what happened, and the 지휘실 link when given. */
export function handoffLine(from: BotRow, to: BotRow, at: number, mode: "ask" | "handoff", link?: () => void): HTMLElement {
  const line = make("div", "botHandoff");
  const toFace = botPicture(to.picture, 18);
  // The receiver is named in the words; the sender only by its picture.
  toFace.setAttribute("aria-hidden", "true");
  const text = make("span", "botHandoffText", t(mode === "ask" ? "bots.handoff.ask" : "bots.handoff.to", { to: to.handle, time: hhmm(at) }));
  line.append(botPic(from.picture, 18, from.name), make("i"), toFace, text);
  if (link) text.append(" · ", button("botHandoffLink", t("bots.handoff.inRoom"), link));
  return line;
}

/**
 * A scheduled run that needs the person: missed (지금 실행 / 이번엔 넘기기), failed (다시 해 보기, its reason in words), or
 * waiting at an approval prompt (no retry: that would start a second run; the prompt is answered in this chat).
 */
export function runLine(item: FeedItem, job: BotJob | undefined): HTMLElement {
  const line = make("div", "botRun");
  if (item.kind !== "missed" && item.kind !== "failed") return line;
  const what = (job?.instructions ?? "").split("\n")[0]!.slice(0, 60);
  const waiting = item.kind === "failed" && item.reason === "needs_approval";
  const time = hhmm(Date.parse(item.kind === "missed" ? item.due : item.at));
  line.classList.add(item.kind === "missed" ? "missed" : waiting ? "waiting" : "fail");
  const dot = make("span", "botRunDot");
  dot.setAttribute("aria-hidden", "true");
  line.append(dot, make("span", "botRunText", t(item.kind === "missed" ? "bots.run.missed" : waiting ? "bots.run.waiting" : "bots.run.fail", { time, what })));
  if (item.kind === "failed" && !waiting && item.reason) line.append(make("span", "botRunWhy", feedWords(item.reason)));
  // An answer's refusal: "busy" here is the bot on another run, not a run's own skip reason (someone was typing there).
  const said = (error: string) => (/^busy\b/.test(error) ? t("bots.run.busy") : feedWords(error));
  const note = make("span", "botRunWhy");
  // An answer that could not be delivered last time (main sets `failed`).
  if (item.failed) note.textContent = said(item.failed);
  const choices: Array<[string, string]> = item.kind === "missed" ? [["run", "bots.run.runNow"], ["skip", "bots.run.skip"]] : waiting ? [] : [["retry", "bots.run.retry"]];
  const acts = make("span", "botRunActs");
  for (const [choice, key] of choices) {
    const b = button("autoBtn", t(key), () => {
      for (const each of acts.querySelectorAll("button")) each.disabled = true;
      void window.cockpit.botFeedAnswer(item.id, choice).then((done) => (refusal(done) === undefined ? undefined : said(String((done as { error?: unknown }).error ?? ""))), (error: unknown) => said(String(error))).then((why) => {
        for (const each of acts.querySelectorAll("button")) each.disabled = false;
        note.textContent = why ?? "";
      });
    });
    acts.append(b);
  }
  line.append(acts, note);
  return line;
}
