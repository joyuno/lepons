import { t } from "../i18n/i18n.ts";
import type { DecisionAnswer } from "../agent/bot-collab.ts";
import type { FeedItem, HookAnswer, HookCard } from "../shared/ipc.ts";
import type { CardAction, ChatCard } from "./chat-ask.ts";

/** Where a question set stands on the card: the tab shown and what was answered so far. */
export interface AskStep { tab: number; answers: Record<string, string> }

type PermissionCard = Extract<HookCard, { kind: "permission" }>;
type QuestionCard = Extract<HookCard, { kind: "ask" }>;

/** The chat's card for a hook; its id changes with each step, element 1 is the request's id. `bot`: a bot's chat, whose permission card asks for 승인. */
export function hookChatCard(card: PermissionCard | QuestionCard, step?: AskStep, bot = false): ChatCard {
  const id = JSON.stringify(["hook", card.id, step?.tab ?? 0, step?.answers ?? {}]);
  if (card.kind === "ask") {
    const tab = Math.min(Math.max(step?.tab ?? 0, 0), card.questions.length - 1);
    const q = card.questions[tab]!;
    const n = q.options.length;
    const options: ChatCard["options"] = q.options.map((o, i) => ({
      n: i + 1,
      label: o.label,
      ...(o.description ? { detail: o.description } : {}),
      ...(q.multiSelect ? { checked: false } : {}),
    }));
    options.push({ n: n + 1, label: t("chat.ask.other"), freeText: true }, { n: n + 2, label: t("chat.ask.chat"), chat: true });
    return {
      id,
      kind: "hook",
      question: q.question,
      options,
      ...(q.multiSelect ? { multi: { submit: "tab" as const } } : {}),
      ...(card.questions.length > 1 ? { tabs: card.questions.map((x) => ({ label: x.header, done: step?.answers[x.question] !== undefined })), tab } : {}),
    };
  }
  const keys = bot ? "bots.perm" : "chat.perm";
  const options: ChatCard["options"] = [{ n: 1, label: t(`${keys}.allow`) }];
  if (card.always) options.push({ n: 2, label: t(`${keys}.always`), detail: card.always });
  options.push({ n: 3, label: t(`${keys}.deny`) });
  return {
    id,
    kind: "hook",
    question: t(`${keys}.ask`, { tool: card.tool }),
    lines: [card.target],
    ...(card.why ? { why: card.why } : {}),
    options,
  };
}

type Decision = Extract<FeedItem, { kind: "decision" }>;

/** The option indexes in the order shown: the recommended one first, the rest as asked. */
const decisionOrder = (item: Decision): number[] => {
  const all = item.options.map((_, i) => i);
  return item.recommended === undefined ? all : [item.recommended, ...all.filter((i) => i !== item.recommended)];
};

/** The chat's card for a bot's ask_you; its text comes from the bot, so it is only ever set as text. */
export function decisionChatCard(item: Decision): ChatCard {
  const order = decisionOrder(item);
  const options: ChatCard["options"] = order.map((at, i) => {
    const o = item.options[at]!;
    const star = at === item.recommended;
    const detail = [star ? t("chat.decision.recommended") : "", o.detail ?? ""].filter(Boolean).join(" · ");
    return { n: i + 1, label: star ? `★ ${o.label}` : o.label, ...(detail ? { detail } : {}) };
  });
  const n = options.length;
  options.push({ n: n + 1, label: t("chat.ask.other"), freeText: true }, { n: n + 2, label: t("chat.ask.chat"), chat: true });
  return { id: JSON.stringify(["decision", item.id]), kind: "hook", question: item.question, ...(item.why ? { why: item.why } : {}), options };
}

/** The answer a press gives a decision card (undefined: nothing to send). */
export function decisionAction(item: Decision, action: CardAction): DecisionAnswer | undefined {
  const order = decisionOrder(item);
  const n = order.length;
  if (action.do === "pick") {
    if (action.n === n + 2) return { dismiss: true };
    return action.n >= 1 && action.n <= n ? { pick: order[action.n - 1]! } : undefined;
  }
  if (action.do === "write" && action.n === n + 1) return action.text.trim() ? { text: action.text.trim() } : undefined;
  return undefined;
}

/** A failed answer ("code: sentence" or a bare code): the card is gone for good when the code says so, and the note is the code's own copy (none if it has none). */
export function decisionFailure(error: string): { drop: boolean; note?: string } {
  const code = error.split(":")[0]!.trim();
  const note = t(`bot.err.${code}`);
  return { drop: code === "already" || code === "gone" || code === "unknown_feed", ...(note !== `bot.err.${code}` ? { note } : {}) };
}

/** What a press does: a step on a question set, an answer to send, a release, or nothing. */
export function hookAction(card: PermissionCard | QuestionCard, step: AskStep | undefined, action: CardAction): { step: AskStep } | { answer: HookAnswer } | { release: true } | undefined {
  if (card.kind === "permission") {
    if (action.do !== "pick") return undefined;
    if (action.n === 1) return { answer: { do: "allow" } };
    if (action.n === 2 && card.always) return { answer: { do: "always" } };
    if (action.n === 3) return { answer: { do: "deny" } };
    return undefined;
  }
  const tab = Math.min(Math.max(step?.tab ?? 0, 0), card.questions.length - 1);
  const q = card.questions[tab]!;
  const n = q.options.length;
  const kept = step?.answers ?? {};
  /** This question answered: on to the next one without an answer, or all of them to send. */
  const answered = (text: string): { step: AskStep } | { answer: HookAnswer } | undefined => {
    if (text === "") return undefined; // never an empty answer
    const answers = { ...kept, [q.question]: text };
    const next = [...card.questions.keys()].map((i) => (tab + 1 + i) % card.questions.length).find((i) => answers[card.questions[i]!.question] === undefined);
    return next === undefined ? { answer: { do: "answers", answers } } : { step: { tab: next, answers } };
  };
  switch (action.do) {
    case "tab":
      return action.to >= 0 && action.to < card.questions.length ? { step: { tab: action.to, answers: kept } } : undefined;
    case "pick":
      if (action.n === n + 2) return { release: true };
      return !q.multiSelect && action.n >= 1 && action.n <= n ? answered(q.options[action.n - 1]!.label) : undefined;
    case "write":
      // A multi-select's words go with its ticks when Next/Submit is pressed (ticks + write), not alone on Enter.
      return action.n === n + 1 && !q.multiSelect ? answered(action.text.trim()) : undefined;
    case "ticks": {
      if (!q.multiSelect || action.ticked.some((k) => k < 1 || k > n)) return undefined;
      const words = action.write?.n === n + 1 ? action.write.text.trim() : "";
      return answered([...[...new Set(action.ticked)].sort((a, b) => a - b).map((k) => q.options[k - 1]!.label), ...(words ? [words] : [])].join(", "));
    }
    default:
      return undefined;
  }
}

/**
 * A hook card pressed after main let its hook go (hook-holds.ts: the window lost focus, the PC sat idle, the chat left
 * the screen): Claude asks the same question in its terminal then, so the press goes there by keys -- as the screen
 * card's own action, its rows matched by their labels. Undefined: the screen asks another question, or none.
 */
export function screenAction(drawn: ChatCard, screen: ChatCard | undefined, action: CardAction): CardAction | undefined {
  if (!screen || screen.kind === "hook" || screen.kind === "raw" || screen.review || (drawn.multi === undefined) !== (screen.multi === undefined)) return undefined;
  if (screen.question === undefined || screen.question.trim() !== drawn.question?.trim()) return undefined;
  // The asked rows, without 직접 입력, "Chat about this" and a field the terminal has words in.
  const rows = (card: ChatCard) => card.options.filter((option) => !option.freeText && !option.chat && option.n !== card.field);
  const asked = rows(drawn);
  const shown = rows(screen);
  if (shown.length !== asked.length || asked.some((option, i) => option.label !== shown[i]!.label)) return undefined;
  const there = (n: number) => shown[asked.findIndex((option) => option.n === n)]?.n;
  const role = (n: number) => drawn.options.find((option) => option.n === n);
  const free = screen.options.find((option) => option.freeText || option.n === screen.field)?.n;
  const words = (write: { n: number; text: string }) => (role(write.n)?.freeText && free !== undefined ? { n: free, text: write.text } : undefined);
  switch (action.do) {
    case "pick": {
      const n = role(action.n)?.chat ? screen.options.find((option) => option.chat)?.n : there(action.n);
      return n === undefined ? undefined : { do: "pick", n };
    }
    case "write": {
      const write = words(action);
      return write && { do: "write", ...write };
    }
    case "ticks": {
      const ticked = action.ticked.map(there);
      const write = action.write && words(action.write);
      if (ticked.some((n) => n === undefined) || (action.write && !write)) return undefined;
      return { do: "ticks", ticked: ticked as number[], ...(write ? { write } : {}) };
    }
    default:
      return undefined;
  }
}

/**
 * The same question on the screen and the press for it (screenAction), read again every 100 ms up to 2 s: Claude draws
 * it a moment after the let-go (0.6 s on 2.1.348), and a frame caught half drawn, or another menu, is not it yet.
 * Only a question's card waits; a permission's (no 직접 입력 row) has nothing to go to.
 */
export async function screenInstead(drawn: ChatCard, action: CardAction, read: () => ChatCard | undefined, wait: (ms: number) => Promise<void>): Promise<[ChatCard, CardAction] | undefined> {
  if (!drawn.options.some((option) => option.freeText)) return undefined;
  for (let waited = 0; ; waited += 100) {
    const screen = read();
    const todo = screenAction(drawn, screen, action);
    if (screen && todo) return [screen, todo];
    if (waited >= 2000) return undefined;
    await wait(100);
  }
}

/** A multi-select hook card's free-text field: Enter there sends nothing (its words go with the ticks on Next/Submit). */
export const writeWaits = (card: ChatCard): boolean => card.kind === "hook" && card.multi !== undefined;

/**
 * The sessions whose chat is on screen now: what main may hold a question for. With the window away (`hidden`), only
 * those whose card the person has begun to answer (`answering`): let go, Claude asks it again in the terminal from
 * the set's first question, the boxes and words given here lost (a later press on the card: "moved").
 */
export function chatViewsNow(visible: Iterable<string>, showsChat: (key: string) => boolean, hidden: boolean, answering: (key: string) => boolean = () => false): string[] {
  return [...visible].filter((key) => showsChat(key) && (!hidden || answering(key)));
}

/**
 * A question held for `key` that the person has begun to answer on a card laid out on screen (sendHookViews): a step
 * of its set taken, or the card's boxes or 직접 입력 (ChatView.answering). A pane behind a zoom or another view counts as
 * visible (workspace.visibleSessions) but lays out nothing (`offsetParent` null): not answering, let go as before.
 */
export function answeringHere(key: string, hooks: readonly HookCard[], steps: ReadonlyMap<string, unknown>, view: { answering(): boolean; element: { offsetParent: unknown } } | undefined): boolean {
  return view !== undefined && view.element.offsetParent != null && hooks.some((hook) => hook.session === key && hook.kind === "ask" && (steps.has(hook.id) || view.answering()));
}

/**
 * Held questions newly come, in sight or not (a chat behind the workflow map or in a split pane is "seen" yet marks
 * nothing): the terminal draws nothing for them, so they are rung for here as its question would be. Permissions are drawn there, and ring so.
 */
export function newAsks(before: readonly HookCard[], after: readonly HookCard[]): HookCard[] {
  return after.filter((card) => card.kind === "ask" && !before.some((one) => one.id === card.id));
}

/** The screen's dialog must be gone this long to count as answered in the terminal (a redraw flicker is not). */
export const GONE_MS = 400;

/** The terminal's dialog was seen, then gone for GONE_MS: it was answered there. Mutates `track`. */
export function terminalAnswered(track: { seen: boolean; goneAt?: number }, screenAsks: boolean, now: number): boolean {
  if (screenAsks) {
    track.seen = true;
    track.goneAt = undefined;
    return false;
  }
  if (!track.seen) return false;
  track.goneAt ??= now;
  return now - track.goneAt >= GONE_MS;
}

/** After a read that first saw the dialog gone: how long until one more read decides (undefined: nothing to wait for). */
export function recheckIn(track: { seen: boolean; goneAt?: number }, now: number): number | undefined {
  // +50: a timer that fires a hair early must still find the dialog gone for GONE_MS.
  return track.goneAt === now ? GONE_MS + 50 : undefined;
}

/** The screen's card, unless it is the dialog whose hook card the person just answered (it reads the same until the screen moves on). */
export const screenCardShown = (card: ChatCard | undefined, answeredId: string | undefined): ChatCard | undefined =>
  card !== undefined && card.id === answeredId ? undefined : card;
