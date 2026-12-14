import { t } from "../i18n/i18n.ts";
import type { HookAnswer, HookCard } from "../shared/ipc.ts";
import type { CardAction, ChatCard } from "./chat-ask.ts";

/** Where a question set stands on the card: the tab shown and what was answered so far. */
export interface AskStep { tab: number; answers: Record<string, string> }

type PermissionCard = Extract<HookCard, { kind: "permission" }>;
type QuestionCard = Extract<HookCard, { kind: "ask" }>;

/** The chat's card for a hook; its id changes with each step, element 1 is the request's id. */
export function hookChatCard(card: PermissionCard | QuestionCard, step?: AskStep): ChatCard {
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
  const options: ChatCard["options"] = [{ n: 1, label: t("chat.perm.allow") }];
  if (card.always) options.push({ n: 2, label: t("chat.perm.always"), detail: card.always });
  options.push({ n: 3, label: t("chat.perm.deny") });
  return {
    id,
    kind: "hook",
    question: t("chat.perm.ask", { tool: card.tool }),
    lines: [card.target],
    ...(card.why ? { why: card.why } : {}),
    options,
  };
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

/** A multi-select hook card's free-text field: Enter there sends nothing (its words go with the ticks on Next/Submit). */
export const writeWaits = (card: ChatCard): boolean => card.kind === "hook" && card.multi !== undefined;

/** The sessions whose chat is on screen now: what main may hold a question for. */
export function chatViewsNow(visible: Iterable<string>, showsChat: (key: string) => boolean, hidden: boolean): string[] {
  return hidden ? [] : [...visible].filter(showsChat);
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
