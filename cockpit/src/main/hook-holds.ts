// Claude hook requests main is holding open, each until the window answers it, it is released, or its session goes.
import { hookCardOf, hookReply, RELEASE } from "../agent/claude-hooks.ts";
import type { HookAnswer, HookCard } from "../shared/ipc.ts";

/** PC idle this long: held questions are let go (the terminal asks instead), unless a phone that answers held cards is paired (keepAsks). */
export const ASK_AWAY_S = 60;
/** One the person began to answer goes only after this long idle: away for good, the phone can answer. */
export const ANSWERING_AWAY_S = 600;
export const RECHECK_MS = 5_000;

export interface HookHolds {
  hold(session: string, input: unknown, gone: AbortSignal): Promise<string>;
  /** false: no longer held. */
  answer(id: string, answer: HookAnswer): boolean;
  /** It went with an answer (the window's or the phone's), not let go: among the last ANSWERED_KEPT. */
  answered(id: string): boolean;
  release(id: string): void;
  /**
   * Sessions whose chat is on screen now; `answering`: those whose card the person has begun to answer (never let go for
   * idle). `open`: those whose chat view is on in a pane, shown or not -- what a question is kept for under keepAsks.
   */
  views(sessions: readonly string[], answering?: readonly string[], open?: readonly string[]): void;
  endSession(session: string): void;
  releaseAll(): void;
  /** Oldest first. */
  cards(): HookCard[];
}

/** How many answered ids are remembered, for "answered already" rather than "the question changed". */
const ANSWERED_KEPT = 50;

export function hookHolds(deps: {
  /** `answered`: the ids lately resolved with an answer, newest last. */
  changed(cards: HookCard[], answered: string[]): void;
  idleSeconds(): number;
  every(run: () => void, ms: number): void;
  newId(): string;
  /**
   * A paired phone answers held cards itself (phone/held.ts): no question is let go for idle, nor for the window or its
   * pane being away (`open` instead of on screen) -- only for its chat view going off, its pane closing, its session ending.
   */
  keepAsks?(): boolean;
}): HookHolds {
  const held = new Map<string, { card: HookCard; input: unknown; resolve(reply: string): void }>();
  let shown = new Set<string>();
  let answering = new Set<string>();
  let open = new Set<string>();
  const answered: string[] = [];
  /** Where a question may be held: its chat on screen, or under keepAsks, on in a pane at all. */
  const keeps = () => (deps.keepAsks?.() ? open : shown);
  const outside = () => letGo(idsWhere((c) => c.kind === "ask" && !keeps().has(c.session)));

  const cards = () => [...held.values()].map((h) => h.card);
  const finish = (ids: string[], reply: (input: unknown) => string) => {
    const done = ids.flatMap((id) => { const h = held.get(id); return h ? [{ h, out: reply(h.input) }] : []; });
    for (const id of ids) held.delete(id);
    if (done.length === 0) return false;
    // An answer that came out as RELEASE (none given, or one that did not fit) is a let-go: Claude asks in the terminal.
    for (const { h, out } of done) if (out !== RELEASE) answered.push(h.card.id);
    answered.splice(0, Math.max(0, answered.length - ANSWERED_KEPT));
    deps.changed(cards(), [...answered]);
    for (const { h, out } of done) h.resolve(out);
    return true;
  };
  const idsWhere = (test: (card: HookCard) => boolean) => [...held].filter(([, h]) => test(h.card)).map(([id]) => id);
  const letGo = (ids: string[]) => finish(ids, () => RELEASE);

  deps.every(() => {
    // A question the person is answering stays: let go, Claude asks it again from its first question in the terminal.
    // Kept for a phone that no longer is (signed out, unpaired): let go as views would have, then idle as before.
    outside();
    if (deps.keepAsks?.()) return;
    const idle = deps.idleSeconds();
    if (idle >= ASK_AWAY_S) letGo(idsWhere((c) => c.kind === "ask" && (!answering.has(c.session) || idle >= ANSWERING_AWAY_S)));
  }, RECHECK_MS);

  return {
    hold(session, input, gone) {
      const card = hookCardOf(input);
      if (!card) return Promise.resolve(RELEASE);
      if (card.kind === "ask" && (!keeps().has(session) || (!deps.keepAsks?.() && deps.idleSeconds() >= ASK_AWAY_S))) return Promise.resolve(RELEASE);
      if (gone.aborted) return Promise.resolve(RELEASE);
      const id = deps.newId();
      return new Promise<string>((resolve) => {
        held.set(id, { card: { ...card, id, session }, input, resolve });
        deps.changed(cards(), [...answered]);
        gone.addEventListener("abort", () => letGo([id]), { once: true });
      });
    },
    answer(id, answer) {
      // No answers (or a malformed answer from the IPC edge) is no answer: hookReply({}) would allow.
      return finish([id], (input) => {
        try {
          return answer.do === "answers" && Object.keys(answer.answers).length === 0 ? RELEASE : hookReply(input, answer);
        } catch {
          return RELEASE;
        }
      });
    },
    answered: (id) => answered.includes(id),
    release: (id) => void letGo([id]),
    views(sessions, busy = [], tabbed = sessions) {
      shown = new Set(sessions);
      answering = new Set(busy);
      open = new Set(tabbed);
      outside();
    },
    endSession: (session) => void letGo(idsWhere((c) => c.session === session)),
    releaseAll: () => void letGo([...held.keys()]),
    cards,
  };
}
