// Claude hook requests main is holding open, each until the window answers it, it is released, or its session goes.
import { hookCardOf, hookReply, RELEASE } from "../agent/claude-hooks.ts";
import type { HookAnswer, HookCard } from "../shared/ipc.ts";

/** PC idle this long: held questions are let go (the terminal asks instead). */
export const ASK_AWAY_S = 60;
export const RECHECK_MS = 5_000;

export interface HookHolds {
  hold(session: string, input: unknown, gone: AbortSignal): Promise<string>;
  /** false: no longer held. */
  answer(id: string, answer: HookAnswer): boolean;
  release(id: string): void;
  /** Sessions whose chat is on screen now. */
  views(sessions: readonly string[]): void;
  endSession(session: string): void;
  releaseAll(): void;
  /** Oldest first. */
  cards(): HookCard[];
}

export function hookHolds(deps: {
  changed(cards: HookCard[]): void;
  idleSeconds(): number;
  every(run: () => void, ms: number): void;
  newId(): string;
}): HookHolds {
  const held = new Map<string, { card: HookCard; input: unknown; resolve(reply: string): void }>();
  let shown = new Set<string>();

  const cards = () => [...held.values()].map((h) => h.card);
  const finish = (ids: string[], reply: (input: unknown) => string) => {
    const done = ids.flatMap((id) => { const h = held.get(id); return h ? [h] : []; });
    for (const id of ids) held.delete(id);
    if (done.length === 0) return false;
    deps.changed(cards());
    for (const h of done) h.resolve(reply(h.input));
    return true;
  };
  const idsWhere = (test: (card: HookCard) => boolean) => [...held].filter(([, h]) => test(h.card)).map(([id]) => id);
  const letGo = (ids: string[]) => finish(ids, () => RELEASE);

  deps.every(() => {
    if (deps.idleSeconds() >= ASK_AWAY_S) letGo(idsWhere((c) => c.kind === "ask"));
  }, RECHECK_MS);

  return {
    hold(session, input, gone) {
      const card = hookCardOf(input);
      if (!card) return Promise.resolve(RELEASE);
      if (card.kind === "ask" && (!shown.has(session) || deps.idleSeconds() >= ASK_AWAY_S)) return Promise.resolve(RELEASE);
      if (gone.aborted) return Promise.resolve(RELEASE);
      const id = deps.newId();
      return new Promise<string>((resolve) => {
        held.set(id, { card: { ...card, id, session }, input, resolve });
        deps.changed(cards());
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
    release: (id) => void letGo([id]),
    views(sessions) {
      shown = new Set(sessions);
      letGo(idsWhere((c) => c.kind === "ask" && !shown.has(c.session)));
    },
    endSession: (session) => void letGo(idsWhere((c) => c.session === session)),
    releaseAll: () => void letGo([...held.keys()]),
    cards,
  };
}
