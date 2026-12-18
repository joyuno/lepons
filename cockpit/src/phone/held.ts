import type { HookAnswer, HookCard, PhoneAnswer, PhoneAsk, PhoneAskForm } from "../shared/ipc.ts";
import { typedLine } from "./answer.ts";

/**
 * A question or permission main holds for Claude's hook (main/hook-holds.ts), as the phone gets it: a form it answers
 * whole (POST /api/answer), resolved on the PC through the same HookAnswer the chat card sends. Never keys: while held,
 * the terminal has no question to type into.
 */

/** A held card's form id: this and the hold's id, which the form id's `[\w-]{1,100}` takes. */
export const HELD = "hook-";

/** A held permission's words, in the PC's language (the bot chat's 승인 ones). */
export interface PermissionWords { ask(tool: string): string; allow: string; always: string; deny: string }

type Permission = Extract<HookCard, { kind: "permission" }>;
/** A permission's options in the order shown: 항상 승인 only when Claude offered rules to add. */
const permissionDos = (card: Permission): Array<"allow" | "always" | "deny"> => ["allow", ...(card.always ? ["always" as const] : []), "deny"];

/** Text cut to the phone's limit, whole in questionFull (2000) when longer: an older phone drops a set past them. */
const said = (text: string, max: number) => ({ question: text.slice(0, max), ...(text.length > max ? { questionFull: text.slice(0, 2000) } : {}) });

/** The card as the session's ask: its form, and its first question as the menu a widget or an older reader sees. */
export function heldAsk(card: HookCard, words: PermissionWords): PhoneAsk & { form: PhoneAskForm } {
  const option = (label: string, description?: string) => ({ label: label.slice(0, 120) || "…", ...(description ? { description: description.slice(0, 200) } : {}) });
  const questions: PhoneAskForm["questions"] = card.kind === "ask"
    ? card.questions.map((q, i) => ({ header: q.header.trim().slice(0, 40) || String(i + 1), ...said(q.question, 500), multiSelect: q.multiSelect, options: q.options.map((o) => option(o.label, o.description)) }))
    : [{
      header: card.tool.slice(0, 40) || "?", ...said([words.ask(card.tool), card.target, card.why].filter(Boolean).join("\n"), 500), multiSelect: false,
      options: permissionDos(card).map((one) => (one === "always" ? option(words.always, card.always) : option(one === "allow" ? words.allow : words.deny))),
    }];
  const first = questions[0]!;
  const whole = first.questionFull ?? first.question;
  return {
    // The phone takes a menu's id in hex only (validate.ts askOf).
    id: Buffer.from(card.id).toString("hex").slice(0, 64),
    question: whole.slice(0, 300), ...(whole.length > 300 ? { questionFull: whole } : {}),
    options: first.options.map((o, i) => ({ n: i + 1, label: o.label, ...(o.description ? { detail: o.description } : {}) })),
    form: { id: HELD + card.id, questions, ...(card.kind === "permission" ? { permission: true as const } : {}) },
  };
}

/**
 * The phone's answers as the chat card's HookAnswer (renderer hook-cards.ts hookAction), by index on the card itself (the
 * phone's text is cut): a pick's label, or the words; a multi-select's ticked labels with its words after them, joined
 * as the card joins them. Undefined when they do not fit: one per question, a single-select's one pick or words only.
 */
export function hookAnswerOf(card: HookCard, answers: readonly PhoneAnswer[]): HookAnswer | undefined {
  if (card.kind === "permission") {
    const one = answers.length === 1 && !("text" in answers[0]!) && answers[0]!.picks.length === 1 ? permissionDos(card)[answers[0]!.picks[0]!] : undefined;
    return one && { do: one };
  }
  if (answers.length !== card.questions.length) return undefined;
  const said = card.questions.map((q, i) => {
    const answer = answers[i]!;
    const picks = "picks" in answer ? answer.picks : [];
    const words = "text" in answer ? typedLine(answer.text) : "";
    if (picks.some((pick) => pick >= q.options.length) || new Set(picks).size !== picks.length) return undefined;
    if (!q.multiSelect && (picks.length + (words ? 1 : 0) !== 1)) return undefined;
    const text = [...[...picks].sort((a, b) => a - b).map((pick) => q.options[pick]!.label), ...(words ? [words] : [])].join(", ");
    return text === "" ? undefined : [q.question, text] as const;
  });
  return said.every((one) => one !== undefined) ? { do: "answers", answers: Object.fromEntries(said) } : undefined;
}

/**
 * What the phone is shown for one session -- one ask, so never two cards: its oldest held card over whatever the screen
 * reads (a held permission is drawn in the terminal too), waiting, its push line by kind. With none held, the screen's
 * ask, unless it is `answered`: the dialog a held card was just answered over, still drawn until the screen moves on
 * (the PC's own chat hides it so too, renderer hook-cards.ts screenCardShown).
 */
export function withHeld<T extends { key: string; mood: string; ask?: PhoneAsk; asks?: "approve" | "choose" }>(session: T, cards: readonly HookCard[], words: PermissionWords, answered?: string): T {
  const card = cards.find((one) => one.session === session.key);
  if (card) return { ...session, mood: "waiting", ask: heldAsk(card, words), asks: card.kind === "permission" ? "approve" : "choose" };
  if (session.ask === undefined || session.ask.id !== answered) return session;
  const { ask: _ask, ...rest } = session;
  return rest as T;
}
