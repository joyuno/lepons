import { handleMatches, type BotJob } from "../agent/bots.ts";
import { asciiLower } from "../agent/bot-collab.ts";
import { formatDate, t } from "../i18n/i18n.ts";
import { pictureProblem } from "../agent/bot-pictures.ts";
import type { OsJob } from "../agent/os-jobs.ts";
import { MAX_SCHEDULE_TEXT } from "../agent/schedule.ts";
import { botKey, type BotForm, type BotRow, type FeedItem, type RoomItem } from "../shared/ipc.ts";
import type { SessionStatus } from "../shared/status.ts";
import type { SuggestRow } from "./chat-view.ts";

export interface BotMention { handle: string; name: string; picture: string; chief?: boolean; paused?: boolean }

export type MentionRow = SuggestRow & { picture: string; dim?: true };

/** The @ list for `query` (the text after "@"): active before paused, then the 총괄 first, then handle matches before name matches. Each row is its picture, name and handle. `before` is the text up to the caret. */
export function mentionRows(bots: readonly BotMention[], query: string, before: string): MentionRow[] {
  const head = before.slice(0, before.length - query.length - 1);
  return bots
    .flatMap((b) => {
      const rank = handleMatches(query, b.handle) ? 0 : handleMatches(query, b.name.replace(/\s+/g, "").toLowerCase()) ? 1 : -1;
      return rank < 0 ? [] : [{ b, rank }];
    })
    .sort((x, y) => Number(!!x.b.paused) - Number(!!y.b.paused) || Number(!!y.b.chief) - Number(!!x.b.chief) || x.rank - y.rank || x.b.handle.localeCompare(y.b.handle))
    .map(({ b }): MentionRow => ({
      insert: `${head}@${b.handle} `,
      label: `@${b.handle}`,
      detail: b.name,
      picture: b.picture,
      ...(b.paused ? { dim: true as const } : {}),
    }));
}

/**
 * `text` cut at each "@handle" naming one of `bots` (read as bot-collab's mentionsIn: the longest handle the word
 * starts with), as `{ at, bot }` pieces of just the "@handle", so a particle after it ("@총괄에게") stays plain text.
 */
export function mentionPieces<T extends { handle: string }>(text: string, bots: readonly T[]): Array<string | { at: string; bot: T }> {
  const out: Array<string | { at: string; bot: T }> = [];
  let from = 0;
  for (const m of text.matchAll(/(^|[^\p{L}\p{N}_@.])@([\p{L}\p{N}_]+)/gu)) {
    const word = asciiLower(m[2]!);
    const bot = bots.reduce<T | undefined>((best, b) => (word.startsWith(asciiLower(b.handle)) && (!best || b.handle.length > best.handle.length) ? b : best), undefined);
    if (!bot) continue;
    const start = m.index! + m[1]!.length;
    const end = start + 1 + bot.handle.length;
    if (start > from) out.push(text.slice(from, start));
    out.push({ at: text.slice(start, end), bot });
    from = end;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

export type BotState = "ask" | "working" | "waiting" | "paused" | "idle";

export function botState(bot: BotRow, needs: number, mood: SessionStatus, waiting: boolean): BotState {
  return needs > 0 ? "ask" : bot.paused ? "paused" : mood === "working" ? "working" : waiting ? "waiting" : "idle";
}

const ORDER: Record<BotState, number> = { ask: 0, working: 1, waiting: 2, idle: 2, paused: 3 };

/** Asking first, then working, then the most recent talk; paused last. */
export function sortBots<T extends { bot: BotRow; state: BotState; lastAt: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.lastAt - a.lastAt);
}

export type Need = { id: string; bot: string; kind: "decision" | "missed" | "failed" | "suggestion"; text: string; at: number; item: FeedItem };

const DAY = 24 * 3600_000;

/**
 * 내가 볼 것: open decisions and suggestions (the rule of main/bot-collab's collabNeedsYou), open missed/failed runs of the last 24 h. Newest first.
 * `jobOf`: a run's job, so its line names it.
 */
export function needsOf(feed: readonly FeedItem[], now: number, jobOf: (botId: string, jobId: string) => BotJob | undefined = () => undefined): Need[] {
  const out: Need[] = [];
  for (const item of feed) {
    if (item.done || item.kind === "handoff") continue;
    const at = Date.parse(item.at);
    if ((item.kind === "missed" || item.kind === "failed") && now - at > DAY) continue;
    const text = item.kind === "decision" ? item.question : item.kind === "suggestion" ? item.title : runText(item, jobOf(item.botId, item.jobId));
    out.push({ id: item.id, bot: item.botId, kind: item.kind, text, at, item });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** A missed or failed run in words, as the bot's chat says it (bot-cards runLine): its time, its job, and why it failed. */
function runText(item: Extract<FeedItem, { kind: "missed" | "failed" }>, job: BotJob | undefined): string {
  const what = job ? job.instructions.trim().split("\n")[0]!.slice(0, 40) : t("bots.sched.gone");
  const time = formatDate(Date.parse(item.kind === "missed" ? item.due : item.at), { hour: "2-digit", minute: "2-digit" });
  if (item.kind === "missed") return t("bots.run.missed", { time, what });
  if (item.reason === "needs_approval") return t("bots.run.waiting", { time, what });
  return [t("bots.run.fail", { time, what }), ...(item.reason ? [feedWords(item.reason)] : [])].join(" · ");
}

/** A bot's chat's own lines: its open missed/failed runs and every handoff it sent or got. Decisions go to the ask slot, suggestions to the aside. */
export function feedExtras(feed: readonly FeedItem[], botId: string): FeedItem[] {
  return feed.filter((item) => item.kind === "handoff" ? item.botId === botId || item.to === botId
    : (item.kind === "missed" || item.kind === "failed") && item.botId === botId && !item.done);
}

/** A feed or room code ("code: detail" or bare) in words: a collaboration error, a run state, then a skip reason. */
export function feedWords(error: string): string {
  const code = error.split(":")[0]!.trim();
  for (const key of [`bot.err.${code}`, `bot.${code}`, `automation.skip.${code}`]) if (t(key) !== key) return t(key);
  return t("schedules.failed", { detail: error });
}

export type ListRow = { bot: BotRow; state: BotState; needs: number; lastAt: number };

/** The bot page's left list: every bot but the helper, with its open needs, state and last feed time, sorted. `waiting` holds bot ids. */
export function listRows(bots: readonly BotRow[], feed: readonly FeedItem[], mood: (key: string) => SessionStatus, waiting: ReadonlySet<string>, now: number): ListRow[] {
  const needs = needsOf(feed, now);
  return sortBots(bots.filter((bot) => !bot.helper).map((bot) => {
    const n = needs.filter((need) => need.bot === bot.id).length;
    const lastAt = Math.max(0, ...feed.filter((item) => item.botId === bot.id).map((item) => Date.parse(item.at)));
    return { bot, state: botState(bot, n, mood(botKey(bot)), waiting.has(bot.id)), needs: n, lastAt };
  }));
}

/** How many other bots wear each picture number (a recoloured one counts as its number). */
export function picUsage(bots: ReadonlyArray<{ id: string; picture: string }>, selfId?: string): Map<number, number> {
  const use = new Map<number, number>();
  for (const p of bots) {
    if (p.id === selfId || pictureProblem(p.picture) !== undefined) continue;
    const n = Number(p.picture.slice(4, 6));
    use.set(n, (use.get(n) ?? 0) + 1);
  }
  return use;
}

/** The edit form of a saved bot. A job's `when` is its cron word (what parseWhen takes); a 내 LLM that is gone, or on a non-OpenCode AI, is cleared with null. */
export function formOf(bot: BotRow, llmIds: readonly string[]): BotForm {
  const llmId = bot.executor !== "opencode" ? null : bot.llmId === undefined ? undefined : llmIds.includes(bot.llmId) ? bot.llmId : null;
  return {
    id: bot.id,
    nodeId: bot.nodeId,
    repoId: bot.repoId,
    name: bot.name,
    role: bot.role,
    executor: bot.executor,
    fresh: bot.fresh,
    jobs: bot.jobs.map((j) => ({ id: j.id, when: j.cron, instructions: j.instructions, ...(j.paused !== undefined ? { paused: j.paused } : {}) })),
    ...(bot.linked ? { linked: bot.linked } : {}),
    ...(bot.browser !== undefined ? { browser: bot.browser } : {}),
    ...(bot.desktop !== undefined ? { desktop: bot.desktop } : {}),
    handle: bot.handle,
    picture: bot.picture,
    ...(bot.intro !== undefined ? { intro: bot.intro } : {}),
    ...(llmId !== undefined ? { llmId } : {}),
    permit: bot.permit,
    ...(bot.chief !== undefined ? { chief: bot.chief } : {}),
    ...(bot.lookAround !== undefined ? { lookAround: bot.lookAround } : {}),
  };
}

/** Codes of a bot save, pause, remove or export refusal, and the key that says each in words. */
const SAVE_ERRORS: Record<string, string> = {
  needs_login: "bots.set.noteLlmLogin",
  no_login: "bots.set.noteLlmLogin",
  no_name: "bots.set.nameProblem",
  name_too_long: "bots.set.nameProblem",
  intro_long: "bots.set.introLong",
  unknown_llm: "bots.set.llmGoneNote",
  no_model: "bots.set.modelProblem",
  llm_needs_opencode: "bots.set.llmGoneNote",
  refused: "schedules.refused",
  approval_needed: "schedules.unanswered",
  schedules: "bots.set.madeSchedules",
  unsupported_schedule: "schedules.badWhen",
  too_often: "schedules.badWhen",
  no_tmux: "automation.form.noTmux",
  unknown_bot: "bot.err.unknown_bot",
  not_ready: "bot.err.not_ready",
  // Run now on a bot already on a run (bot-scheduler runNow). Not feedWords: there "busy" is a run skipped while the person typed.
  busy: "bots.sched.busy",
  // A bot file picked to import (agent/bot-file.ts), the export's write, and the profile file memory lives in.
  not_json: "bots.io.notBotFile",
  not_a_bot_file: "bots.io.notBotFile",
  newer_version: "bots.io.newer",
  bad_field: "bots.io.badField",
  too_big: "bots.io.tooBig",
  read_failed: "bots.io.readFailed",
  missing: "bots.io.readFailed",
  not_text: "bots.io.readFailed",
  symlink: "bots.io.readFailed",
  outside: "bots.io.readFailed",
  no_profile: "bots.io.noProfile",
  write_failed: "bots.io.writeFailed",
  unknown_repo: "bots.io.noFolder",
  unknown_node: "bots.io.noFolder",
  home_unknown: "bots.io.homeUnknown",
  unreachable: "bots.io.unreachable",
};

/** A bot save's (or pause, remove, export) refusal in words; a code not known here shows with its detail. */
export function saveError(error: string): string {
  const code = error.split(":")[0]!.trim();
  if (code.startsWith("handle_")) return t(`bots.handle.${code.slice("handle_".length)}`);
  if (code === "too_long") return t("schedules.tooLong", { max: MAX_SCHEDULE_TEXT });
  const key = SAVE_ERRORS[code];
  return key ? t(key) : t("schedules.failed", { detail: error });
}

/** OS jobs a bot may be linked to: its PC's own jobs (not Lepons'), less those another bot already claims. A copy of the old automation.ts helper. */
export function linkable(bots: readonly BotRow[], jobs: readonly OsJob[], botId: string): OsJob[] {
  const others = new Set(bots.filter((bot) => bot.id !== botId).flatMap((bot) => bot.linked ?? []));
  return jobs.filter((job) => job.source !== "lepons" && !others.has(job.id));
}

/**
 * New answers since `seenAt` (the person last looked): the 지휘실's replies, or one bot's room replies and its scheduled
 * runs that ended since. Never looked yet: none.
 */
export function unreadOf(items: readonly RoomItem[], seenAt: number | undefined, bot?: Pick<BotRow, "id" | "runs">): number {
  if (seenAt === undefined) return 0;
  const replies = items.filter((item) => item.kind === "reply" && item.at > seenAt && (!bot || item.bot === bot.id)).length;
  const runs = bot ? (bot.runs ?? []).filter((run) => run.state === "done" && run.endedAt !== undefined && Date.parse(run.endedAt) > seenAt).length : 0;
  return replies + runs;
}

/**
 * What one Esc does on the bot page, a step at a time: the switcher, then the drawer, then a create screen goes back,
 * a bot's 기억 or 설정 goes to its chat, a bot's chat to the 지휘실; on the 지휘실 it leaves the view.
 */
export function escStep(open: { switcher: boolean; drawer: boolean }, route: { at: "room" | "bot" | "create"; tab?: string }): "switcher" | "drawer" | "back" | "chat" | "room" | "leave" {
  if (open.switcher) return "switcher";
  if (open.drawer) return "drawer";
  if (route.at === "create") return "back";
  if (route.at === "bot") return route.tab === "chat" ? "room" : "chat";
  return "leave";
}

/** A reply's first sentence on one line, cut to 60 characters, to quote when handing it on. */
export function quoteOf(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const first = flat.split(/(?<=[.!?。])\s/)[0] ?? "";
  return first.length > 60 ? `${first.slice(0, 59)}…` : first;
}

/** The composer's words to hand a quote on: to `handle` (dropped on that bot), or with "@" last so the @ list opens. */
export function handText(quote: string, handle?: string): string {
  return handle ? `@${handle} › ${quote}\n` : `› ${quote}\n@`;
}

/** Handed-on words put in front of what is half written (`had`), which keeps its own line. */
export function prefixed(text: string, had: string): string {
  return text + (had && !text.endsWith("\n") ? `\n${had}` : had);
}

/**
 * The Ctrl+K switcher's rows for `query`: the 지휘실 (by `roomName`) then the bots, each kept when the query (an "@" in
 * front dropped) starts its handle or its name without spaces, as the @ list matches. Empty: all of them.
 */
export function switchRows<T extends { handle: string; name: string }>(bots: readonly T[], query: string, roomName: string): Array<"room" | T> {
  const q = query.trim().replace(/^@/, "").toLowerCase();
  const name = (s: string) => s.replace(/\s+/g, "").toLowerCase();
  if (!q) return ["room", ...bots];
  return [...(handleMatches(q, name(roomName)) ? ["room" as const] : []), ...bots.filter((b) => handleMatches(q, b.handle.toLowerCase()) || handleMatches(q, name(b.name)))];
}
