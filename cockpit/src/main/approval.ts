import { randomUUID } from "node:crypto";

import { replyOf, type ApprovalAsk, type ApprovalReply, type ApprovalRequest } from "../shared/approval.ts";
import { APPROVAL_WAIT_MS } from "./delegate-approval.ts";

/** The longest a request is held, edits or not, from when it was asked: an AI's call does not wait for ever. */
export const APPROVAL_CEILING_MS = 10 * 60_000;

interface Waiting { ask: ApprovalAsk; settle(reply: ApprovalReply): void }

/**
 * The AI requests waiting for the person at this PC, shown one at a time in
 * the order they came. `send` puts one on screen (false: no window, which
 * answers unanswered). The wait starts when it is shown and starts again
 * while the person edits it, up to `ceilingMs` from the ask; silence, the
 * ceiling, or the window going away, is unanswered. `waitMs` is read as each
 * one is asked (a paired phone may answer too, and is given longer), and
 * `changed` hears each time the request on screen comes or goes.
 */
export function approvalLine(send: (ask: ApprovalAsk) => boolean, waitMs: number | (() => number) = APPROVAL_WAIT_MS, ceilingMs = APPROVAL_CEILING_MS, changed: (closed?: string) => void = () => {}) {
  const queue: Waiting[] = [];
  let shown: Waiting | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => answer({ answer: "unanswered" }), shown?.ask.waitMs ?? APPROVAL_WAIT_MS);
  };
  const answer = (reply: ApprovalReply) => {
    clearTimeout(timer);
    const done = shown;
    shown = undefined;
    done?.settle(reply);
    next();
    if (!shown) changed(done?.ask.requestId);
  };
  const next = () => {
    while (!shown && queue.length > 0) {
      const item = queue.shift()!;
      if (send(item.ask)) {
        shown = item;
        wait();
        changed();
      } else item.settle({ answer: "unanswered" });
    }
  };
  return {
    ask(request: ApprovalRequest): Promise<ApprovalReply> {
      return new Promise((resolve) => {
        const item: Waiting = {
          ask: { ...request, requestId: randomUUID(), until: Date.now() + ceilingMs, waitMs: Math.min(typeof waitMs === "number" ? waitMs : waitMs(), ceilingMs) },
          settle: (reply) => {
            clearTimeout(ceiling);
            resolve(reply);
          },
        };
        const ceiling = setTimeout(() => {
          if (shown === item) answer({ answer: "unanswered" });
          else if (queue.includes(item)) {
            queue.splice(queue.indexOf(item), 1);
            item.settle({ answer: "unanswered" });
          }
        }, ceilingMs);
        queue.push(item);
        next();
      });
    },
    /** False when that request is no longer the one waiting (answered elsewhere, or timed out). */
    reply(requestId: string, raw: unknown): boolean {
      if (shown?.ask.requestId !== requestId) return false;
      answer(replyOf(shown.ask, raw));
      return true;
    },
    editing(requestId: string): boolean {
      if (shown?.ask.requestId !== requestId) return false;
      wait();
      return true;
    },
    /** The request on screen now, if any. */
    current(): ApprovalAsk | undefined {
      return shown?.ask;
    },
    gone(): void {
      clearTimeout(timer);
      const was = shown?.ask.requestId;
      const all = [...(shown ? [shown] : []), ...queue.splice(0)];
      shown = undefined;
      for (const item of all) item.settle({ answer: "unanswered" });
      // The phone's card goes too, not only at the next change it happens to hear of.
      if (was !== undefined) changed(was);
    },
  };
}
