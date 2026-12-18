import { normalHandle } from "./mention.ts";
import type { Mood, PcState, PhoneBot, When } from "./types.ts";
import { memoryOf } from "./validate.ts";

/** The words these put together, from i18n.ts: kept out, so they read the same under any language in a test. */
export interface TimeWords {
  today: string;
  tomorrow: string;
  yesterday: string;
  /** "매시 {minute}분" */
  hourly: string;
  /** "매일 {time}" */
  daily: string;
  /** Sunday first, as When.days counts them. */
  weekdays: readonly string[];
}

const two = (n: number) => String(n).padStart(2, "0");
const clock = (at: Date) => `${two(at.getHours())}:${two(at.getMinutes())}`;
const dayOf = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();

/** "오늘 14:00", "내일 09:00", "월 08:30" within the week ahead, "11/23 09:00" further off. */
export function dayTime(iso: string, now: Date, words: TimeWords): string {
  const at = new Date(iso);
  const days = Math.round((dayOf(at) - dayOf(now)) / 86_400_000);
  const day = days === 0 ? words.today : days === 1 ? words.tomorrow : days === -1 ? words.yesterday
    : days > 1 && days < 7 ? words.weekdays[at.getDay()] : `${at.getMonth() + 1}/${at.getDate()}`;
  return `${day} ${clock(at)}`;
}

/** A job's time as the PC words it (cockpit agent/schedule.ts describeWhen): "매시 05분", "매일 09:00", "월, 수 09:00". */
export function whenText(when: When, words: TimeWords): string {
  const minute = two(when.minute);
  if (when.hour === undefined) return words.hourly.replace("{minute}", minute);
  const time = `${two(when.hour)}:${minute}`;
  if (when.days === undefined) return words.daily.replace("{time}", time);
  return `${when.days.map((day) => words.weekdays[day]).join(", ")} ${time}`;
}

/** The bot's lamp, as the app's one lamp shows a state: running breathes green, missed is amber, paused grey. */
export const botLamp = (bot: Pick<PhoneBot, "state">): Mood | PcState =>
  ({ running: "working", waiting: "live", idle: "live", missed: "waiting", paused: "done" } as const)[bot.state];

/** The card's second chip: what goes on now, else how the last run ended; which word (i18n key's tail) and colour. */
export function botStatus(bot: Pick<PhoneBot, "state" | "last">): { word: "running" | "waitingRun" | "paused" | "never" | "done" | "failed" | "skipped" | "missed"; at?: string; tone: "go" | "live" | "stop" | "muted" } {
  if (bot.state === "paused") return { word: "paused", tone: "muted" };
  if (bot.state === "running") return { word: "running", tone: "go" };
  if (bot.state === "waiting") return { word: "waitingRun", tone: "muted" };
  if (!bot.last) return { word: "never", tone: "muted" };
  return { word: bot.last.status, at: bot.last.at, tone: runTone(bot.last.status) };
}

/** The colour of a run's status word. */
export const runTone = (status: PhoneBot["runs"][number]["status"]): "go" | "live" | "stop" | "muted" =>
  status === "done" ? "go" : status === "missed" ? "live" : status === "failed" ? "stop" : "muted";

/** How a bot button's ask went (POST /api/bots/*): done, refused while a run is on or while paused, a bot gone, or not reached. */
export function botReply(reply: { status: number; body?: unknown } | undefined): "ok" | "busy" | "paused" | "gone" | "failed" {
  const error = typeof reply?.body === "object" && reply.body !== null ? (reply.body as { error?: unknown }).error : undefined;
  if (reply?.status === 200) return "ok";
  if (reply?.status === 409) return error === "paused" ? "paused" : "busy";
  return reply?.status === 404 && error === "bot" ? "gone" : "failed";
}

/** POST /api/bots/memory: the role and memory lines; "old": a PC without the route; "gone": the bot is not on the PC; else "failed". */
export function memoryReply(reply: { status: number; body?: unknown } | undefined): { status: "ok"; role: string; memory: string[] } | { status: "old" | "gone" | "failed" } {
  const error = typeof reply?.body === "object" && reply.body !== null ? (reply.body as { error?: unknown }).error : undefined;
  const got = reply?.status === 200 ? memoryOf(reply.body) : undefined;
  if (got) return { status: "ok", ...got };
  return { status: reply?.status === 404 ? (error === "bot" ? "gone" : error === "not found" ? "old" : "failed") : "failed" };
}

/** A line the bot wrote after work, `YYYY-MM-DD · what it learned` (same rule as the PC's memoryParts); any other line is to keep. */
const DATED = /^(\d{4}-\d{2}-\d{2})(?:\s*[·:-]\s*|\s+)(.+)$/;

/** Memory lines as the phone shows them: `recent`, dated, newest first (on one day, the later line first); `lasting`, the undated rest, in order. */
export function memoryParts(lines: readonly string[]): { recent: { date: string; text: string }[]; lasting: string[] } {
  const recent: { date: string; text: string }[] = [];
  const lasting: string[] = [];
  for (const line of lines) {
    const m = DATED.exec(line);
    if (m) recent.push({ date: m[1]!, text: m[2]! });
    else lasting.push(line);
  }
  return { recent: recent.reverse().sort((a, b) => b.date.localeCompare(a.date)), lasting };
}

/** The PC groups in the order saved on this phone: the saved ones as saved, then new ones in the PC's order. */
export function inPcOrder<G>(groups: readonly G[], keyOf: (group: G) => string, saved: readonly string[]): G[] {
  const rank = (group: G) => {
    const at = saved.indexOf(keyOf(group));
    return at < 0 ? saved.length : at;
  };
  return groups.map((group, i) => ({ group, i })).sort((a, b) => rank(a.group) - rank(b.group) || a.i - b.i).map(({ group }) => group);
}

/** The order to save once `key` moves up (−1) or down (+1): only the PCs shown now, so one gone from the list drops out. */
export function movedPc(keys: readonly string[], key: string, by: -1 | 1): string[] {
  const order = [...keys];
  const from = order.indexOf(key);
  const to = from + by;
  if (from < 0 || to < 0 || to >= order.length) return order;
  [order[from], order[to]] = [order[to]!, order[from]!];
  return order;
}

/** A job's time as the phone's simple form sets it: 매일, 평일, 매주 (one day, Sunday 0), 매시간; `time` as typed. */
export interface TimePick { every: "daily" | "weekdays" | "weekly" | "hourly"; day: number; time: string }
const dayNames = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** The form's start for a time the PC read; several days read as the first; none read, 매일 09:00. */
export function pickOf(at: When | undefined): TimePick {
  const time = at?.hour === undefined ? "09:00" : `${two(at.hour)}:${two(at.minute)}`;
  if (!at) return { every: "daily", day: 1, time };
  if (at.hour === undefined) return { every: "hourly", day: 1, time };
  if (!at.days) return { every: "daily", day: 1, time };
  if (at.days.join(",") === "1,2,3,4,5") return { every: "weekdays", day: 1, time };
  return { every: "weekly", day: at.days[0]!, time };
}

/** "9:05" or "0905" as "09:05"; undefined when it is no time of day. */
export function clockOf(text: string): string | undefined {
  const match = /^(\d{1,2}):?(\d{2})$/.exec(text.trim());
  if (!match) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 23 && minute <= 59 ? `${two(hour)}:${two(minute)}` : undefined;
}

/** What the PC's parseWhen takes for it ("daily 09:00", "weekdays 09:00", "weekly mon 09:00", "hourly"); undefined for a bad time. */
export function whenWords(pick: TimePick): string | undefined {
  if (pick.every === "hourly") return "hourly";
  const time = clockOf(pick.time);
  if (!time) return undefined;
  return pick.every === "weekly" ? `weekly ${dayNames[pick.day]} ${time}` : `${pick.every} ${time}`;
}

/** Those words read back as the PC reads them (hourly on the hour), for showing them; anything else, undefined. */
export function wordsWhen(text: string): When | undefined {
  const [every, a, b, ...rest] = text.trim().split(/\s+/);
  if (rest.length) return undefined;
  if (every === "hourly" && a === undefined) return { minute: 0 };
  const clock = clockOf((every === "weekly" ? b : a) ?? "");
  if (!clock || (every !== "weekly" && b !== undefined)) return undefined;
  const time = { hour: Number(clock.slice(0, 2)), minute: Number(clock.slice(3)) };
  if (every === "daily") return time;
  if (every === "weekdays") return { ...time, days: [1, 2, 3, 4, 5] };
  const day = dayNames.indexOf(a ?? "");
  return every === "weekly" && day >= 0 ? { ...time, days: [day] } : undefined;
}

/** Why the PC said no to a bot or a request's answer (its reason's code, before the colon), where the phone has words for it. */
export const botProblems = ["no_folder", "same_name", "no_name", "name_too_long", "no_role", "too_long", "unsupported_schedule", "too_often", "no_instructions", "no_jobs", "no_tmux", "handle_taken", "handle_reserved", "handle_empty", "handle_bad", "needs_login", "helper_file"] as const;
export type BotProblem = (typeof botProblems)[number];

/**
 * How POST /api/bots/new, /api/bots/helper or /api/approval went: done; "gone", the request no longer waits; "old", a PC without the
 * route; a reason the phone can word; else "failed" (refused for a reason it cannot, or not reached).
 */
export function makeReply(reply: { status: number; body?: unknown } | undefined): "ok" | "gone" | "old" | BotProblem | "failed" {
  const error = typeof reply?.body === "object" && reply.body !== null ? (reply.body as { error?: unknown }).error : undefined;
  if (reply?.status === 200) return "ok";
  if (reply?.status === 409 && error === "gone") return "gone";
  // POST /api/bots/helper: an old bot's profile file is where the helper's goes, asked about on the PC only.
  if (reply?.status === 409 && error === "helper_file") return "helper_file";
  if (reply?.status === 404 && error === "not found") return "old";
  // A folder taken off the PC's list since it was read answers 404 "folder".
  const said = reply?.status === 400 && typeof error === "string" ? error.split(":")[0]! : reply?.status === 404 && error === "folder" ? "no_folder" : "";
  // A 부르는 이름 taken, reserved or empty has its own words; the rest (chars, length) is one "can't be used".
  const code = said.startsWith("handle_") && !["handle_taken", "handle_reserved", "handle_empty"].includes(said) ? "handle_bad" : said;
  return (botProblems as readonly string[]).includes(code) ? (code as BotProblem) : "failed";
}

const PIC_RE = /^pic:(0[1-9]|1\d|20)(?::h([0-2]\d\d|3[0-5]\d))?$/;

/** The 1-20 of a bot's picture id ("pic:07", or "pic:07:h300" recoloured), else undefined. */
// ponytail: the phone draws a recoloured picture (pic:NN:hHHH) in its base colour; tint the body when two look alike in practice
export const pictureNumber = (picture: string | undefined): number | undefined => {
  const m = picture === undefined ? null : PIC_RE.exec(picture);
  return m ? Number(m[1]) : undefined;
};

/** Each picture's body hue, pic:01 first: copied from cockpit/src/agent/bot-pictures.ts PICTURES (a test keeps them in step). */
export const PICTURE_HUES: readonly number[] = [191, 36, 219, 11, 149, 260, 335, 212, 76, 36, 285, 153, 29, 2, 45, 216, 177, 19, 235, 22];

/**
 * A bot's own colour, as the PC picks it: its picture's hue, or the hue it was recoloured to (pic:NN:hHHH). `darkGround`:
 * drawn on a dark ground (dark mode's page, light mode's ink bubble), so lighter. Undefined without a picture the phone knows.
 */
export function botColor(picture: string | undefined, darkGround: boolean): string | undefined {
  const m = picture === undefined ? null : PIC_RE.exec(picture);
  if (!m) return undefined;
  const hue = m[2] !== undefined ? Number(m[2]) : PICTURE_HUES[Number(m[1]) - 1]!;
  return darkGround ? `hsl(${hue}, 75%, 70%)` : `hsl(${hue}, 70%, 28%)`;
}

/** The 대화 list: a bot waiting on you first, then working ones, the rest in the PC's order. Preview: its open session's, else its role's first line. */
export function botRows<B extends { id: string; sessionId: string | null; state: PhoneBot["state"]; role?: string }>(
  bots: readonly B[],
  sessions: ReadonlyArray<{ id: string; mood: Mood; preview?: string }>,
): Array<{ bot: B; preview: string; badge?: "turn" | "working" | "missed" | "paused" }> {
  const rank = { turn: 0, working: 1, paused: 3 } as const;
  return bots
    .map((bot) => {
      const session = bot.sessionId === null ? undefined : sessions.find((s) => s.id === bot.sessionId);
      const badge: "turn" | "working" | "missed" | "paused" | undefined =
        session?.mood === "waiting" ? "turn" : session?.mood === "working" || bot.state === "running" ? "working"
          : bot.state === "missed" || bot.state === "paused" ? bot.state : undefined;
      return { bot, preview: session?.preview ?? bot.role?.split("\n")[0] ?? "", badge };
    })
    .map((row, i) => ({ row, i }))
    .sort((a, b) => (rank[a.row.badge as keyof typeof rank] ?? 2) - (rank[b.row.badge as keyof typeof rank] ?? 2) || a.i - b.i)
    .map(({ row }) => row.badge ? row : { bot: row.bot, preview: row.preview });
}

/** The 부르는 이름 prefilled from a name, as the PC's defaultHandle starts: lower case, Hangul/a-z/0-9/_ only, 16 characters, else "bot". */
export const handleFrom = (name: string): string => [...normalHandle(name).replace(/[^가-힣a-z0-9_]/gu, "")].slice(0, 16).join("") || "bot";

/**
 * The bot just made, in the list read after: by its 부르는 이름 when one was sent, else by its name as the PC's saveBot
 * keeps it: its clean() (control characters, bidi marks) and then " ` $ ; \ and line breaks removed, trimmed.
 */
export function madeBot<B extends { pc: string; folder: string; name: string; handle?: string }>(
  bots: readonly B[], place: { pc: string; folder: string }, name: string, handle?: string,
): B | undefined {
  const saved = name.replace(/[\x00-\x1f\x7f-\x9f‎‏‪-‮⁦-⁩"`$;\\]/g, "").trim();
  const sent = handle === undefined ? undefined : normalHandle(handle);
  return bots.find((bot) => bot.pc === place.pc && bot.folder === place.folder
    && (sent === undefined ? bot.name === saved : normalHandle(bot.handle ?? "") === sent));
}

/** The templates whose bot gets the browser (cockpit agent/bot-templates.ts `browser: true`; PhoneTemplate does not carry it). */
export const templateBrowses = (id: string | undefined): boolean => id === "research";
