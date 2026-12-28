import type { AgentKind } from "../agent/agents.ts";

/**
 * 타임랩스: what an AI did in a folder since its person last wrote, read from the AI's own record and the folder's
 * git. No AI is asked, so it costs no tokens. Times are epoch ms; paths are the folder's own, forward slashes.
 */
export interface LapseFile {
  path: string;
  kind: "new" | "changed" | "deleted";
  added: number;
  removed: number;
  /** Lines the file has now (before, if deleted); 0 for a binary. */
  lines: number;
  /** Where it changed, for the tile's stripes: first line, how many, added or removed. At most 40, the largest kept. */
  marks: Array<[line: number, count: number, sign: 1 | -1]>;
  /** When it changed, oldest first; never empty. */
  times: number[];
  /** Found only in git (a command, another program or a person wrote it), not in the AI's record. */
  gitOnly?: true;
  binary?: true;
  /** `.env`, keys (isSecretFile): named, its lines never read out. */
  secret?: true;
}
export interface LapseFailure { at: number; what: string; why: string }
export interface Timelapse {
  /** What the person wrote that the work started from, and when. The same `from` is the same work, longer. */
  prompt: string;
  from: number;
  to: number;
  agent: AgentKind;
  /** False: no git here, so only what the AI's record names is shown. */
  git: boolean;
  files: LapseFile[];
  /** Files git tracks by folder ("" the root), changed ones included: the map's dots and "24/164". Empty without git. */
  folders: Record<string, number>;
  /** Commits made in that time, oldest first. */
  commits: number[];
  /** The AI's last words, whole paragraphs, capped at 1,500 characters; none for an AI whose record is not read. */
  said?: string;
  /** Pictures the AI took or looked at, oldest first, by id (timelapseShot); at most 60, the newest kept. */
  shots: Array<{ id: string; at: number }>;
  failures: LapseFailure[];
  /** Work too long to read whole: it starts later than `prompt`. */
  cut?: true;
}
export type TimelapseResult = { ok: true; lapse: Timelapse } | { ok: false; reason: "none" | "unreachable" | "failed" };
/** One file's changes since the start: a unified diff as git prints it, or why none is shown. */
export type LapseDiff = { ok: true; diff: string; cut?: true } | { ok: false; reason: "secret" | "binary" | "gone" | "failed" };

/** The tab comes by itself only for work this long, or this wide. */
export const LAPSE_MINUTES = 10;
export const LAPSE_FILES = 5;
export const lapseWorthy = (lapse: Pick<Timelapse, "from" | "to" | "files">): boolean =>
  lapse.files.length >= LAPSE_FILES || (lapse.files.length > 0 && lapse.to - lapse.from >= LAPSE_MINUTES * 60_000);
