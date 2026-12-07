import type { SessionStatus } from "./status.ts";

/** What a session's lamp draws: one glyph per status, so the lamp reads without its colour. */
export type LampGlyph = "spinner" | "check" | "ask" | "cross" | "dot" | "ring" | "fresh";

/** `finished` splits done: a check after a finished turn, a plain green dot (fresh) for a session that never did any work. */
export function lampGlyph(status: SessionStatus, finished: boolean): LampGlyph {
  switch (status) {
    case "working": return "spinner";
    case "waiting": return "ask";
    case "failed": return "cross";
    case "idle": return "dot";
    case "shellOnly": return "ring";
    case "done": return finished ? "check" : "fresh";
  }
}
