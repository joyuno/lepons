import { botOfKey, projectOf } from "../shared/ipc.ts";
import { APPROVAL_WAIT_MS, REFUSE, approveDelegation } from "./delegate-approval.ts";

export type DriveKind = "browser" | "desktop";
/** The folders whose sessions may always drive this kind. IdSetStore fits. */
export interface TrustSet { has(id: string): boolean; set(id: string, present: boolean): void }
type Verdict = { ok: true } | { ok: false; error: string };
export interface ToolGate {
  /** `signal`: the MCP request's; once every call waiting on an open question is aborted (the client went), the question closes. */
  check(kind: DriveKind, sessionKey: string, signal?: AbortSignal): Promise<Verdict>;
  /** `markNext` false: a call in flight reports this stop itself, so the next call is not refused for it. */
  stop(kind: DriveKind, sessionKey: string, markNext?: boolean): void;
  endSession(sessionKey: string): void;
  /** "이 폴더 항상 허락 취소". */
  forget(kind: DriveKind, project: string): void;
  always(kind: DriveKind, project: string): boolean;
}

const OK: Verdict = { ok: true };
const STOPPED: Verdict = { ok: false, error: "stopped_by_user" };
const REFUSED: Record<DriveKind, Verdict> = {
  browser: { ok: false, error: "refused: the user declined this browser request" },
  desktop: { ok: false, error: "refused: the user declined this desktop control request" },
};
const NOT_FOR_BOTS: Record<DriveKind, Verdict> = {
  browser: { ok: false, error: "not_for_bots: this bot is not allowed to use the browser (bot settings)" },
  desktop: { ok: false, error: "not_for_bots: this bot is not allowed to control the desktop (bot settings)" },
};
const UNANSWERED: Verdict = { ok: false, error: "approval_needed: ask the user to answer the Lepons window" };
const NO_WINDOW: Verdict = { ok: false, error: "no_window: open the Lepons window" };
const KINDS: DriveKind[] = ["browser", "desktop"];

/**
 * Whether a session may drive the browser or the desktop now. The first call
 * of a session asks (`ask`, the same buttons as delegate approval); "once"
 * lasts until the session ends or is stopped, "always" is kept per folder.
 * Calls made while the question is open wait on that one question.
 *
 * Stop wins over everything: calls waiting on an open question are stopped
 * and its answer grants nothing; otherwise the next call is stopped. Either
 * way the call after that asks again. An answer after the wait grants nothing
 * either. Bots are never asked: only their own switch, off unless set.
 */
export function createToolGate(deps: {
  trust: Record<DriveKind, TrustSet>;
  /** The question; `signal` aborts once it no longer counts (answered, stopped, session ended, timed out), so a dialog can close. */
  ask(kind: DriveKind, sessionKey: string): ((signal: AbortSignal) => Promise<number>) | undefined;
  botAllows(sessionKey: string, kind: DriveKind): boolean | undefined;
  waitMs?: number;
}): ToolGate {
  const once = new Set<string>();
  const stopped = new Set<string>();
  const asking = new Map<string, { verdict: Promise<Verdict>; cancel(): void; waiters: number }>();
  const id = (kind: DriveKind, key: string) => `${kind}|${key}`;

  function question(kind: DriveKind, key: string, ask: (signal: AbortSignal) => Promise<number>): Promise<Verdict> {
    const k = id(kind, key);
    // Settled: stopped, or answered, or timed out. A later answer counts for nothing.
    let settled = false;
    const done = new AbortController();
    let cancel!: () => void;
    const cut = new Promise<Verdict>((resolve) => { cancel = () => { settled = true; done.abort(); resolve(STOPPED); }; });
    const safeAsk = () => Promise.resolve(done.signal).then(ask).catch(() => REFUSE);
    const answered = approveDelegation(false, safeAsk, () => {
      if (!settled) deps.trust[kind].set(projectOf(key), true);
    }, deps.waitMs ?? APPROVAL_WAIT_MS).then((result) => {
      if (result === "allowed" && !settled) once.add(k);
      return result === "allowed" ? OK : result === "refused" ? REFUSED[kind] : UNANSWERED;
    });
    const entry = { verdict: Promise.race([answered, cut]), cancel, waiters: 0 };
    asking.set(k, entry);
    void entry.verdict.finally(() => {
      settled = true;
      done.abort();
      if (asking.get(k) === entry) asking.delete(k);
    });
    return entry.verdict;
  }

  /** Ends an open question as stopped; true if there was one. */
  function cancelQuestion(k: string): boolean {
    const open = asking.get(k);
    if (!open) return false;
    asking.delete(k);
    open.cancel();
    return true;
  }

  /** Waits on the open question; the last waiting call aborted closes it (a call without a signal never lets go). */
  function wait(k: string, signal: AbortSignal | undefined): Promise<Verdict> {
    const entry = asking.get(k)!;
    entry.waiters++;
    signal?.addEventListener("abort", () => {
      if (--entry.waiters === 0 && asking.get(k) === entry) cancelQuestion(k);
    }, { once: true });
    return entry.verdict;
  }

  return {
    async check(kind, key, signal) {
      const k = id(kind, key);
      if (stopped.delete(k)) return STOPPED;
      if (botOfKey(key) !== undefined) return deps.botAllows(key, kind) === true ? OK : NOT_FOR_BOTS[kind];
      if (once.has(k) || deps.trust[kind].has(projectOf(key))) return OK;
      if (signal?.aborted) return STOPPED;
      if (asking.has(k)) return wait(k, signal);
      const ask = deps.ask(kind, key);
      if (!ask) return NO_WINDOW;
      void question(kind, key, ask);
      return wait(k, signal);
    },
    stop(kind, key, markNext = true) {
      const k = id(kind, key);
      once.delete(k);
      if (!cancelQuestion(k) && markNext) stopped.add(k);
    },
    endSession(key) {
      for (const kind of KINDS) {
        const k = id(kind, key);
        once.delete(k);
        stopped.delete(k);
        cancelQuestion(k);
      }
    },
    forget: (kind, project) => deps.trust[kind].set(project, false),
    always: (kind, project) => deps.trust[kind].has(project),
  };
}
