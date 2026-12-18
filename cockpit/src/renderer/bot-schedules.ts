import type { BotJob } from "../agent/bots.ts";
import { t } from "../i18n/i18n.ts";
import { nextRunOf } from "../main/bot-scheduler.ts";
import type { BotRow, BotRun, FeedItem } from "../shared/ipc.ts";

/** The 예약 작업 page's bot rows, pure so they are tested under node; automation.ts draws them. */

/**
 * One bot schedule: paused when it or its bot is; `next` only while neither is; its own runs, newest first.
 * `first`: the bot's first row, which carries the bot's own controls and is the scroll target.
 */
export type SchedRow = { bot: BotRow; job: BotJob; first: boolean; paused: boolean; next?: string; last?: BotRun; runs: BotRun[] };

/** Every job of every bot (or only bot `only`'s), in bot order then job order. The hidden helper has none. */
export function scheduleRows(bots: readonly BotRow[], only?: string, now = new Date()): SchedRow[] {
  return bots.filter((bot) => !bot.helper && (only === undefined || bot.id === only)).flatMap((bot) => bot.jobs.map((job, at) => {
    const runs = (bot.runs ?? []).filter((run) => run.jobId === job.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    const paused = bot.paused === true || job.paused === true;
    const next = paused ? undefined : nextRunOf({ jobs: [job] }, now);
    return { bot, job, first: at === 0, paused, ...(next ? { next } : {}), ...(runs[0] ? { last: runs[0] } : {}), runs };
  }));
}

/** A bot's missed-run notice; `job` absent when that job has been edited away since. */
export type Missed = { bot: BotRow; job?: BotJob; at: string };

export function missedRows(bots: readonly BotRow[], only?: string): Missed[] {
  return bots.flatMap((bot) => {
    if (!bot.missed || bot.helper || (only !== undefined && bot.id !== only)) return [];
    const job = bot.jobs.find((each) => each.id === bot.missed!.jobId);
    return [{ bot, ...(job ? { job } : {}), at: bot.missed.at }];
  });
}

/** A job as a title: its first line, cut to 40 characters; one gone is "지운 예약". */
export function jobTitle(job: BotJob | undefined): string {
  return job ? job.instructions.trim().split("\n")[0]!.slice(0, 40) : t("bots.sched.gone");
}

/** Why a run was skipped, in words (main/bot-scheduler.ts #skip's reasons). */
export const skipText = (reason?: string): string =>
  t(`automation.skip.${["busy", "unreachable", "timeout", "open_failed", "paused", "interrupted", "no_folder", "edited", "no_login"].includes(reason ?? "") ? reason : "other"}`);

/** A run's line after its time: how it went, how long (at least a minute), the answer's first line; a missed or skipped one says why. */
export function runWords(run: BotRun): string[] {
  // bots.sched.done, .failed, .skipped, .missed
  const state = t(`bots.sched.${run.state}`);
  if (run.state === "missed") return [state, t("bots.sched.offline")];
  if (run.state === "skipped") return [state, skipText(run.reason)];
  const took = run.endedAt ? t("bots.sched.minutes", { n: Math.max(1, Math.round((Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 60_000)) }) : undefined;
  const answer = run.answer?.trim().split("\n")[0];
  return [state, ...(took ? [took] : []), ...(answer ? [answer] : [])];
}

/** The 누가 choices of a new schedule: "" is the folder AI, else a bot's id. */
export function whoOptions(bots: readonly BotRow[]): Array<[value: string, text: string]> {
  return [["", t("bots.sched.folderAi")], ...bots.filter((bot) => !bot.helper).map((bot): [string, string] => [bot.id, `@${bot.handle}`])];
}

/** Jobs whose run waits at an approval prompt (open `needs_approval` items), as `${botId}\n${jobId}`. */
export function approvalWaits(feed: readonly FeedItem[]): Set<string> {
  return new Set(feed.flatMap((item) => (item.kind === "failed" && item.reason === "needs_approval" && !item.done ? [`${item.botId}\n${item.jobId}`] : [])));
}
