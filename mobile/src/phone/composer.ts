import type { Mood } from "./types.ts";

/**
 * A draft remains sendable even while an agent is working. A box just emptied by a send stays 보내기 until the PC answers: a second tap must not stop the agent.
 * `mainFree`: only background work or a workflow runs, so the main AI can answer and there is no turn to stop. An older PC never says so.
 */
export function composerAction(mood: Mood, draft: string, sending = false, mainFree = false): "stop" | "send" {
  return mood === "working" && !mainFree && !sending && draft.trim() === "" ? "stop" : "send";
}


/**
 * The keys a tap on a menu row sends: its digit, its one key, or an unnumbered picker's arrows and Enter (`keys`, in
 * turn). While the menu's text field is open a digit would be a letter of the answer, so the way out of it (Up) goes
 * first: the typing row only leaves, any other row leaves and then picks.
 */
export function menuKeys(option: { n: number; key?: string; keys?: readonly string[]; freeText?: boolean }, typing: boolean): string[] {
  const pick = option.keys ? [...option.keys] : [option.key ?? String(option.n)];
  if (!typing) return pick;
  return option.freeText ? ["up"] : ["up", ...pick];
}

/** One question's answer on the phone: its options' indexes, or (a single-select) words typed instead. */
export interface FormAnswer { picks: number[]; text?: string }

/** A question has its answer: a pick, a tick, or words. */
export const formAnswered = (answer: FormAnswer | undefined): boolean => (answer?.picks.length ?? 0) > 0 || !!answer?.text?.trim();

/**
 * Where words typed as a question's answer lead (Enter on the field, or a line sent from the bottom box): the next
 * question still unanswered (forward, wrapping), "send" when every other one has its answer, nothing for empty words. A multi-select keeps
 * its ticks open, so its words only move on (as the PC's card does) and never send by themselves.
 */
export function formNext(answers: ReadonlyArray<FormAnswer | undefined>, count: number, here: number, text: string, multiSelect: boolean): number | "send" | undefined {
  if (!text.trim()) return undefined;
  // Forward from this question and around, as the PC's card does.
  for (let k = 1; k < count; k++) if (!formAnswered(answers[(here + k) % count])) return (here + k) % count;
  return multiSelect ? undefined : "send";
}

/**
 * What 보내기 sends for a whole set (POST /api/answer), one per question: the PC types them and presses Submit. Ticks
 * with words go together: only a held card's multi-select has both (a single-select's words clear its pick).
 */
export const formAnswers = (count: number, answers: ReadonlyArray<FormAnswer | undefined>): Array<{ picks: number[] } | { text: string } | { picks: number[]; text: string }> =>
  Array.from({ length: count }, (_, i) => {
    const picks = [...(answers[i]?.picks ?? [])];
    const text = answers[i]?.text?.trim();
    return text ? (picks.length > 0 ? { picks, text } : { text }) : { picks };
  });

/** Each question's starting answer: its ★ option picked, on a single-select only and only when it is one of its options. */
export const recommendedStart = (questions: ReadonlyArray<{ multiSelect: boolean; options: readonly unknown[]; recommended?: number }>): Array<FormAnswer | undefined> =>
  questions.map((q) => (!q.multiSelect && Number.isInteger(q.recommended) && q.recommended! >= 0 && q.recommended! < q.options.length ? { picks: [q.recommended!] } : undefined));
