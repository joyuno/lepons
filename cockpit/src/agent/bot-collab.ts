// Pure helpers for bots talking to each other and looking around. No Node imports: the renderer and the phone host use this file.
import type { AgentKind } from "./agents.ts";
import type { BotProposal } from "../shared/ipc.ts";
import { handleProblem, leponsLine, MAX_BOT_NAME, parseLeponsLine, SCHEDULED_TAG, type Bot } from "./bots.ts";
import { MAX_SCHEDULE_TEXT } from "./schedule.ts";

export const MAX_HOPS = 3;
export const MAX_TEXT = MAX_SCHEDULE_TEXT;
export const LOOK_EVERY_MS = 4 * 3600_000;

export type LeponsLine =
  | { kind: "answer"; body: string }
  | { kind: "ask" | "reply" | "handoff"; from: string; body: string }
  | { kind: "room" | "start" | "scheduled" | "first" | "preamble"; body: string };

const PLAIN_TAGS = { answer: "답", room: "지휘실", start: "제안", scheduled: SCHEDULED_TAG, first: "첫 대화" } as const;
const FROM_TAGS = { ask: "질문", reply: "답", handoff: "넘김" } as const;
const KIND_OF_PLAIN = Object.fromEntries(Object.entries(PLAIN_TAGS).map(([k, v]) => [v, k])) as Record<string, "answer" | "room" | "start" | "scheduled" | "first">;
const KIND_OF_FROM = Object.fromEntries(Object.entries(FROM_TAGS).map(([k, v]) => [v, k])) as Record<string, "ask" | "reply" | "handoff">;

/** The typed text of a line; a preamble has no tag, so it is its body. */
export function leponsTag(line: LeponsLine): string {
  if (line.kind === "preamble") return line.body;
  if (line.kind === "ask" || line.kind === "reply" || line.kind === "handoff") return leponsLine(`@${line.from} ${FROM_TAGS[line.kind]}`, line.body);
  return leponsLine(PLAIN_TAGS[line.kind], line.body);
}

const TAG = /^(답|지휘실|제안|예약|첫 대화|@([가-힣a-z0-9_]{1,16}) (질문|답|넘김))$/u;

export function readLeponsLine(text: string): LeponsLine | undefined {
  const parsed = parseLeponsLine(text);
  if (!parsed) return /^너는 "[^"\n]*" 봇이다\./.test(text) ? { kind: "preamble", body: text } : undefined;
  const m = TAG.exec(parsed.tag);
  if (!m) return undefined;
  if (m[2]) return { kind: KIND_OF_FROM[m[3]!]!, from: m[2], body: parsed.text };
  return { kind: KIND_OF_PLAIN[m[1]!]!, body: parsed.text };
}

export const asciiLower = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** Bots called with @, in order, once each. A word takes the longest handle that starts it. */
export function mentionsIn(text: string, bots: readonly Bot[]): Bot[] {
  const found: Bot[] = [];
  for (const m of text.matchAll(/(^|[^\p{L}\p{N}_@.])@([\p{L}\p{N}_]+)/gu)) {
    const word = asciiLower(m[2]!);
    let best: Bot | undefined;
    for (const b of bots) {
      const h = asciiLower(b.handle);
      if (word.startsWith(h) && (!best || h.length > best.handle.length)) best = b;
    }
    if (best && !found.some((f) => f.id === best!.id)) found.push(best);
  }
  return found;
}

export const withMentionNote = (text: string, mentioned: readonly Bot[]): string =>
  [text, ...mentioned.map((b) => `(@${b.handle} is the bot "${b.name}"; reach it with message_bot.)`)].join(" ");

/** `withMentionNote` undone: the notes at the end come off, what was typed stays (shown, and kept in the history). */
export const withoutMentionNote = (text: string): string =>
  // A name never runs past its own note's end, so a lookalike earlier in the text is not taken with the real note.
  text.replace(/(?: \(@[가-힣a-z0-9_]+ is the bot "(?:(?!"; reach it with message_bot\.\)).)*"; reach it with message_bot\.\))+$/, "");

/**
 * Closes every line that ends with words someone else wrote (a bot's answer, a person's choice, a suggestion), so no
 * foreign text ends a Lepons line: owner.ts names a record's bot by a preamble at the end of its first Lepons line.
 */
export const LINE_END = " (Lepons relayed this.)";
export const CHIEF_NOTE = " (You are the chief of the group room: split the work with message_bot (list_bots names the bots). If no existing bot fits, make one with create_bot (list_repos gives the repo id; the person approves each new bot). Your last message is shown in the room.)";
export const ROOM_NOTE = " (From the group room; your last message is shown there.)";
export const askNote = (from: string): string => ` (Answer in this turn; Lepons passes your last message back to @${from}.)`;
export const handoffNote = (from: string): string => ` (@${from} handed this to you; it is yours now.)`;

/**
 * A Lepons line as the person reads it: the note for the AI that its tag's sender appends (above; a chief's mention
 * notes too) off its end, or off the end before a trailing preamble. Exact notes only, and only on Lepons lines: the
 * person's own words are never touched. A note reworded here leaves old records showing the old one: keep both.
 */
export function withoutAiNotes(text: string): string {
  const tag = parseLeponsLine(text)?.tag;
  if (tag === undefined) return text;
  const from = /^@([가-힣a-z0-9_]{1,16}) (질문|넘김|답)$/u.exec(tag);
  const notes = from?.[2] === "질문" ? [askNote(from[1]!)] : from?.[2] === "넘김" ? [handoffNote(from[1]!)]
    : from || tag === "답" || tag === "제안" ? [LINE_END] : tag === "지휘실" ? [CHIEF_NOTE, ROOM_NOTE] : [];
  const preamble = [...text.matchAll(/ 너는 "[^"\n]*" 봇이다\./g)].at(-1)?.index;
  for (const end of [text.length, ...(preamble === undefined ? [] : [preamble])]) {
    const head = text.slice(0, end);
    const note = notes.find((one) => head.endsWith(one));
    if (note) return (note === CHIEF_NOTE ? withoutMentionNote(head.slice(0, -note.length)) : head.slice(0, -note.length)) + text.slice(end);
  }
  return text;
}

/** Who a 지휘실 line goes to: the @-called bots that are not paused, else (no @) the leader alone. `chief`: the leader is the only target. */
export function roomTargets(text: string, bots: readonly Bot[]):
  { ok: true; targets: Bot[]; chief: boolean } | { ok: false; error: "no_target" | "chief_paused" | "paused" } {
  const called = mentionsIn(text, bots);
  if (!called.length) {
    const chief = bots.find((b) => b.chief);
    return !chief ? { ok: false, error: "no_target" } : chief.paused ? { ok: false, error: "chief_paused" } : { ok: true, targets: [chief], chief: true };
  }
  const targets = called.filter((b) => !b.paused);
  return !targets.length ? { ok: false, error: "paused" } : { ok: true, targets, chief: targets.length === 1 && !!targets[0]!.chief };
}

// ponytail: OpenCode cannot look around; add a line here once it has a mode that denies edits and shell.
export const LOOK_COMMANDS: Partial<Record<AgentKind, string>> = {
  claude: "claude --effort high --permission-mode plan -p",
  codex: 'codex exec -c model_reasoning_effort="high" --sandbox read-only -',
};

/** Undefined: this AI cannot look around. */
export const lookCommand = (executor: AgentKind): string | undefined => LOOK_COMMANDS[executor];

export const LOOK_TEXT = "Look around this folder and change nothing: read files, git log and status, open issues or TODOs. You run read-only; edits and commands that change anything are blocked. If you find up to 3 things worth doing, end your reply with one line each, exactly: SUGGEST: <title, at most 80 characters> :: <why, at most 300 characters>. If nothing is worth it, write no SUGGEST line.";

export function lookAroundDue(bot: Bot, lastAt: number | undefined, now: Date): boolean {
  const day = now.getDay();
  return bot.lookAround === true && !bot.paused && lookCommand(bot.executor) !== undefined && day >= 1 && day <= 5 &&
    (lastAt === undefined || now.getTime() - lastAt >= LOOK_EVERY_MS);
}

export function lookSuggestions(output: string): Array<{ title: string; why: string }> {
  const out: Array<{ title: string; why: string }> = [];
  for (const line of output.split("\n")) {
    const m = /^\s*(?:- )?SUGGEST:\s*(.+?)\s*::\s*(.+?)\s*$/.exec(line);
    if (m) out.push({ title: m[1]!, why: m[2]! });
  }
  return out.slice(0, 3);
}

export type AskYouRequest = { question: string; options: Array<{ label: string; detail?: string }>; recommended?: number; why?: string; proposal?: BotProposal[] };

/** The AIs ask_you's proposal takes. Each field is held to create_bot's limits (intro: main/bots.ts MAX_INTRO). */
const PROPOSAL_EXECUTORS: readonly string[] = ["claude", "codex", "opencode"];

function proposalProblem(p: BotProposal[]): string | undefined {
  if (p.length < 1 || p.length > 6) return "bad_proposal: propose 1 to 6 bots.";
  for (const [i, b] of p.entries()) {
    if (!b.name.trim() || b.name.length > MAX_BOT_NAME) return `bad_proposal: a name must be 1 to ${MAX_BOT_NAME} characters.`;
    const handle = handleProblem(b.handle, p.slice(0, i).map((other) => other.handle));
    if (handle) return `bad_proposal: ${handle}.`;
    if (b.intro.length > 120) return "bad_proposal: an intro is over 120 characters.";
    if (b.role.length > MAX_TEXT) return `bad_proposal: a role is over ${MAX_TEXT} characters.`;
    if (!PROPOSAL_EXECUTORS.includes(b.executor)) return "bad_proposal: executor must be claude, codex or opencode.";
    // ponytail: create_bot puts no limit on llm; 60 keeps a card readable.
    if ((b.llm?.length ?? 0) > 60) return "bad_proposal: llm is over 60 characters.";
    if (b.llm && b.executor !== "opencode") return "bad_proposal: llm (a 내 LLM) needs executor opencode.";
  }
  return undefined;
}

export function askYouProblem(r: AskYouRequest): string | undefined {
  if (!r.question.trim()) return "empty: the question is empty.";
  if (r.question.length > 500) return "too_long: the question is over 500 characters.";
  if ((r.why?.length ?? 0) > 500) return "too_long: why is over 500 characters.";
  for (const o of r.options) {
    if (o.label.length > 150) return "too_long: an option label is over 150 characters.";
    if ((o.detail?.length ?? 0) > 500) return "too_long: an option detail is over 500 characters.";
  }
  if (r.options.length < 1 || r.options.length > 6) return "bad_options: give 1 to 6 options.";
  if (r.options.some((o) => !o.label.trim())) return "empty: an option label is empty.";
  if (r.recommended !== undefined && !(Number.isInteger(r.recommended) && r.recommended >= 0 && r.recommended < r.options.length))
    return "bad_recommended: recommended must be the number of one of the options.";
  return r.proposal === undefined ? undefined : proposalProblem(r.proposal);
}

/** The person's answer to a card; `pick` is the 0-based option. */
export type DecisionAnswer = { pick: number } | { text: string } | { dismiss: true };

/** The `bot:feed-answer` choice: `pick:<n>`, `text:<words>` or `dismiss`. */
export const decisionChoice = (answer: DecisionAnswer): string =>
  "pick" in answer ? `pick:${answer.pick}` : "text" in answer ? `text:${answer.text}` : "dismiss";

export function choiceDecision(choice: string): DecisionAnswer | undefined {
  if (choice === "dismiss") return { dismiss: true };
  if (choice.startsWith("text:")) return { text: choice.slice(5) };
  const m = /^pick:(\d+)$/.exec(choice);
  return m ? { pick: Number(m[1]) } : undefined;
}

export function messageProblem(text: string): string | undefined {
  if (!text.trim()) return "empty: the message is empty.";
  if (text.length > MAX_TEXT) return `too_long: the message is over ${MAX_TEXT} characters.`;
  return undefined;
}

export const clip = (text: string, max = MAX_TEXT): string => (text.length <= max ? text : text.slice(0, max - 1) + "…");
