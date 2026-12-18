import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { CLOCK_HEADER, SESSION_HEADER, SESSION_VARIABLE } from "../mcp/caller.ts";
import { botCompactEnv, usageLimitAgents, type AgentKind } from "./agents.ts";
import { latestCodexRollout, onePathALine } from "../workflow/codex.ts";

/**
 * How much of each agent's plan limit is used, for the small readout above
 * ＋ PC 추가. Both agents already know it; neither has a command that prints it.
 *
 * - Claude Code passes `rate_limits` (five_hour / seven_day, each
 *   used_percentage and resets_at) to a status line command, on Pro and Max
 *   plans after the first reply (per the status line docs). Lepons gives the
 *   sessions it starts a status line that only saves that input to
 *   ~/.lepons-claude-usage.json, then hands it on to the operator's own
 *   status line if they have one.
 * - Codex writes `rate_limits` (primary and secondary, each with its length in
 *   window_minutes) into the token_count events of its session record.
 * Any of these may be missing: a plan can have a weekly limit and no 5-hour one.
 * - Antigravity passes `quota` (bucket id -> remaining_fraction, reset_time)
 *   to its status line command; Lepons adds one to its settings that saves
 *   the input to ~/.lepons-agy-usage.json (agyStatusLineWith).
 */
export interface UsageWindow {
  usedPercent: number;
  /** Epoch seconds. */
  resetsAt?: number;
}
export interface AgentUsage {
  /** Epoch seconds when the reading was taken, when known. */
  at?: number;
  /** Claude's: the conversation whose status line saved it (`session_id`), for one a `/login` moved (movedReadings). */
  session?: string;
  fiveHour?: UsageWindow;
  week?: UsageWindow;
}
export type Usage = Partial<Record<AgentKind, AgentUsage>> & {
  /** Claude's readings per account ("" the PC's own login; else the account's id): `claude` is the newest of them. */
  claudeByAccount?: Record<string, AgentUsage>;
};

export const claudeUsageFile = ".lepons-claude-usage.json";
/** Where an account's own reading is saved: the PC's login in claudeUsageFile, another account by its tag. */
export const claudeUsageFileOf = (account: string): string => (account === "" ? claudeUsageFile : `.lepons-claude-usage-${account}.json`);
/** The account a usage file is for, from its name; undefined: not a usage file. */
export function accountOfUsageFile(name: string): string | undefined {
  if (name === claudeUsageFile) return "";
  return /^\.lepons-claude-usage-([\w-]+)\.json$/.exec(name)?.[1];
}
export const agyUsageFile = ".lepons-agy-usage.json";
/**
 * The id a bot's context file goes by: short and hex, as a whole session key (a PC's id, a folder's, a Korean name,
 * encoded) could pass a file name's 255 bytes and the file would never be written.
 */
export const CONTEXT_ID_ENV = "LEPONS_CONTEXT_ID";
/**
 * Saves the status line input only when it carries rate_limits. Every open
 * session runs it, but one that has not replied yet has none -- and that
 * one, writing last, used to wipe the reading every other session had left.
 */
// Each account to its own file, by the tag its session was started with (LEPONS_CLAUDE_ACCOUNT): one file for all
// mixed the accounts, whichever replied last.
// A Claude bot's session (CONTEXT_ID_ENV set: botEnvOf) also keeps its own last input, for its context use
// (contextUsedIn): the account's file is whichever session redrew last.
export const claudeStatusLineCommand =
  `t=$(cat); case "$t" in *'"rate_limits"'*) printf '%s' "$t" > ~/.lepons-claude-usage\${LEPONS_CLAUDE_ACCOUNT:+-$LEPONS_CLAUDE_ACCOUNT}.json;; esac; ` +
  `case "$${CONTEXT_ID_ENV}" in ?*) { mkdir -p ~/.lepons/context && printf '%s' "$t" > ~/.lepons/context/"$${CONTEXT_ID_ENV}".json; } 2>/dev/null;; esac`;
export const contextIdOf = (key: string): string => createHash("sha256").update(key).digest("hex").slice(0, 16);
/** That file, from the home folder, for the session `key`. */
export const contextFileOf = (key: string): string => `.lepons/context/${contextIdOf(key)}.json`;
/** A bot session's own variables: its AI's early compaction (botCompactEnv), and for Claude its context file's id. */
export const botEnvOf = (agent: AgentKind, key: string): Record<string, string> =>
  ({ ...botCompactEnv[agent], ...(agent === "claude" ? { [CONTEXT_ID_ENV]: contextIdOf(key) } : {}) });
/** How full a saved status-line input says the context is (context_window.used_percentage); none before a reply or after a compaction. */
export function contextUsedIn(text: string | undefined): number | undefined {
  try {
    const used = (JSON.parse(text ?? "") as { context_window?: { used_percentage?: unknown } }).context_window?.used_percentage;
    return typeof used === "number" ? used : undefined;
  } catch {
    return undefined;
  }
}
/**
 * A PreToolUse hook that saves a pending AskUserQuestion's input to ~/.lepons/asks (owner-only), so the phone gets the
 * whole question set (phone/ask.ts hookForm): Claude Code may write it to its record only once it is answered. Quiet
 * and always exit 0, so a failure here never blocks or shows; files older than a day go on the next run.
 */
export const askHookDir = ".lepons/asks";
/** Where ensureRegistered leaves the share's address and token for the hooks, 0600 (a curl config: the token never shows on a command line). */
export const HOOK_CURL_FILE = ".lepons/hook.curl";
/** How long a hook may wait for the person (Claude's own timeout is this plus 10 s). */
export const HOOK_WAIT_S = 3600;
export function hookCurlConfig(port: number, token: string): string {
  return `url = "http://127.0.0.1:${port}/hook"\nheader = "Authorization: Bearer ${token}"\n`;
}
// Hands the hook input ($t) to Lepons and prints its answer. Silent, exit 0 on any failure (no curl, no file, no
// session, refused, 4xx/5xx, proxy variables ignored by --noproxy): the terminal then asks as it always did.
const hookCurl = (maxTime: number) =>
  `f="$HOME/${HOOK_CURL_FILE}"; [ -n "$${SESSION_VARIABLE}" ] && [ -r "$f" ] && printf '%s' "$t" | curl -q -sf --connect-timeout 1 --noproxy '*' --max-time ${maxTime} -K "$f" -H "${SESSION_HEADER}: $${SESSION_VARIABLE}" -H 'content-type: application/json'`;
const hookTail = `${hookCurl(HOOK_WAIT_S)} --data-binary @- 2>/dev/null; exit 0`;
export const claudePermissionHookCommand = `t=$(cat); ${hookTail}`;
/**
 * A SessionStart hook that tells Lepons the session's record file (transcript_path in its input) and this machine's
 * clock. Prints nothing (its stdout would become model context) and never waits on the person; exit 0 always.
 */
export const claudeSessionStartCommand =
  `t=$(cat); ${hookCurl(2)} -H "${CLOCK_HEADER}: $(date +%s)" --data-binary @- >/dev/null 2>&1; exit 0`;
export const claudeAskHookCommand =
  `t=$(cat); { umask 077; d="$HOME/${askHookDir}"; mkdir -p "$d" && printf '%s' "$t" > "$d/$(date +%s)-$$.json"; find "$d" -name '*.json' -mtime +0 -delete; } 2>/dev/null; ${hookTail}`;
const claudeHooks = {
  PreToolUse: [{ matcher: "AskUserQuestion", hooks: [{ type: "command", command: claudeAskHookCommand, timeout: HOOK_WAIT_S + 10 }] }],
  PermissionRequest: [{ hooks: [{ type: "command", command: claudePermissionHookCommand, timeout: HOOK_WAIT_S + 10 }] }],
  SessionStart: [{ hooks: [{ type: "command", command: claudeSessionStartCommand, timeout: 5 }] }],
};
// Teammates in-process: inside Lepons' tmux, Claude would split its window for each, panes a click cannot reach.
const claudeOwn = { teammateMode: "in-process", hooks: claudeHooks };
/** The hook alone, for a PC whose own settings keep a status line Lepons leaves alone. */
export const claudeAskHookSettings = JSON.stringify(claudeOwn);
export const claudeStatusLineSettings = JSON.stringify({ statusLine: { type: "command", command: claudeStatusLineCommand }, ...claudeOwn });

export type StatusLine = { command: string } & Record<string, unknown>;

/** The operator's own status line, settings.local.json over settings.json. */
export async function ownStatusLine(home = homedir()): Promise<StatusLine | undefined> {
  for (const name of OWN_SETTINGS) {
    const line = statusLineIn(await readFile(join(home, ".claude", name), "utf8").catch(() => ""));
    if (line) return line;
  }
  return undefined;
}
/** Claude's settings files the operator's own status line is looked for in, the one that wins first. */
export const OWN_SETTINGS = ["settings.local.json", "settings.json"];
/** The status line a Claude settings file sets, if it sets one; missing or unreadable text, none. */
export function statusLineIn(text: string): StatusLine | undefined {
  try {
    const line = (JSON.parse(text) as { statusLine?: StatusLine }).statusLine;
    return typeof line?.command === "string" ? line : undefined;
  } catch {
    return undefined;
  }
}

/** Settings for the sessions Lepons starts: save the input, then run the operator's own status line on it. */
export function statusLineSettings(own: StatusLine | undefined): string {
  if (!own) return claudeStatusLineSettings;
  return JSON.stringify({ statusLine: { ...own, command: `${claudeStatusLineCommand}; printf '%s' "$t" | {\n${own.command}\n}` }, ...claudeOwn });
}
/** Where another PC keeps those settings: they have spaces, so they travel as a file. */
export const remoteStatusLineFile = "~/.lepons-statusline.json";

const window = (raw: unknown): UsageWindow | undefined => {
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as Record<string, unknown>;
  const used = value["used_percentage"] ?? value["used_percent"];
  if (typeof used !== "number") return undefined;
  const reset = value["resets_at"];
  return { usedPercent: used, ...(typeof reset === "number" ? { resetsAt: reset } : {}) };
};

/**
 * When a session last asked the API, which is when its rate_limits were true: its prompt cache expires one ttl after.
 * The file's own time will not do: an idle session's status line runs again (a redraw, a hook) and saves what it heard
 * hours ago as if now, over the reading of the session really using the account.
 */
const CACHE_TTL_S: Record<string, number> = { "5m": 300, "1h": 3600 };
function lastRequestAt(cache: unknown): number | undefined {
  const { ttl, expires_at: expiresAt } = (cache ?? {}) as { ttl?: unknown; expires_at?: unknown };
  const life = typeof ttl === "string" ? CACHE_TTL_S[ttl] : undefined;
  return life !== undefined && typeof expiresAt === "number" ? expiresAt - life : undefined;
}

/** A saved Claude status-line input, as JSON text: `at` only when the input says when it last asked (lastRequestAt). */
export function parseClaudeUsage(text: string): AgentUsage | undefined {
  try {
    const input = JSON.parse(text) as { rate_limits?: Record<string, unknown>; session_id?: unknown; prompt_cache?: unknown };
    const limits = input.rate_limits;
    if (!limits) return undefined;
    const fiveHour = window(limits["five_hour"]);
    const week = window(limits["seven_day"]);
    const session = typeof input.session_id === "string" ? { session: input.session_id } : {};
    const at = lastRequestAt(input.prompt_cache);
    return fiveHour || week ? { ...(at !== undefined ? { at } : {}), ...(fiveHour ? { fiveHour } : {}), ...(week ? { week } : {}), ...session } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A saved Antigravity status-line input, as JSON text. Buckets are per model
 * group; only "gemini-weekly" is documented, so a week is any id saying so
 * and five hours any other that resets within five hours.
 * ponytail: the most used bucket of each window stands for all; per-model
 * rows if someone mixes Gemini and Claude models in agy and finds it wrong.
 */
export function parseAgyUsage(text: string): AgentUsage | undefined {
  try {
    const quota = (JSON.parse(text) as { quota?: unknown }).quota;
    if (!quota || typeof quota !== "object") return undefined;
    const out: AgentUsage = {};
    for (const [id, raw] of Object.entries(quota as Record<string, unknown>)) {
      const bucket = (raw ?? {}) as { remaining_fraction?: unknown; reset_time?: unknown; reset_in_seconds?: unknown; disabled?: unknown };
      if (typeof bucket.remaining_fraction !== "number" || bucket.disabled === true) continue;
      const key = /week/i.test(id) ? "week"
        : typeof bucket.reset_in_seconds === "number" && bucket.reset_in_seconds <= 5 * 3600 ? "fiveHour" : undefined;
      if (!key) continue;
      const usedPercent = (1 - bucket.remaining_fraction) * 100;
      if ((out[key]?.usedPercent ?? -1) >= usedPercent) continue;
      const reset = typeof bucket.reset_time === "string" ? Math.floor(Date.parse(bucket.reset_time) / 1000) : NaN;
      out[key] = { usedPercent, ...(Number.isFinite(reset) ? { resetsAt: reset } : {}) };
    }
    return out.fiveHour || out.week ? out : undefined;
  } catch {
    return undefined;
  }
}

/** agy's settings, from the account home; it has no flag for another file. */
export const agySettingsFile = ".gemini/antigravity-cli/settings.json";
/**
 * Saves every input: one without quota parses as nothing, and the usage
 * readout keeps the last reading each place gave. findstr "^" copies stdin
 * unchanged in cmd.exe, which is what agy runs it with on Windows.
 */
export function agyStatusLineCommand(shell: "posix" | "cmd"): string {
  return shell === "cmd" ? `findstr "^" > "%USERPROFILE%/${agyUsageFile}"` : `cat > ~/${agyUsageFile}`;
}

/**
 * agy's settings with the saving status line, stacked under agy's own line
 * since it prints nothing. Undefined means write nothing: already there, a
 * file this did not understand, or a status line of the operator's own.
 * ponytail: their own line is left alone and Antigravity shows no usage;
 * chain it as statusLineSettings does for Claude when someone asks.
 */
export function agyStatusLineWith(existing: string | undefined, shell: "posix" | "cmd"): string | undefined {
  let config: unknown = {};
  if (existing !== undefined && existing.trim() !== "") {
    try { config = JSON.parse(existing); } catch { return undefined; }
  }
  if (typeof config !== "object" || config === null || Array.isArray(config)) return undefined;
  const file = config as Record<string, unknown>;
  const line = file["statusLine"] as { command?: unknown } | undefined;
  if (line && !(typeof line.command === "string" && line.command.includes(agyUsageFile))) return undefined;
  const next = { type: "command", command: agyStatusLineCommand(shell), stack_with_default: true };
  if (JSON.stringify(line) === JSON.stringify(next)) return undefined;
  return JSON.stringify({ ...file, statusLine: next }, null, 2) + "\n";
}

const WEEK_MINUTES = 7 * 24 * 60;

/** Codex's two slots as [5-hour, weekly]. A slot without a length is what it was named for, as older records have it. */
function codexWindows(limits: Record<string, unknown>): [UsageWindow | undefined, UsageWindow | undefined] {
  let fiveHour: UsageWindow | undefined;
  let week: UsageWindow | undefined;
  for (const slot of ["primary", "secondary"]) {
    const reading = window(limits[slot]);
    if (!reading) continue;
    const minutes = (limits[slot] as { window_minutes?: unknown }).window_minutes;
    if (typeof minutes !== "number") {
      if (slot === "primary") fiveHour = reading;
      else week = reading;
    } else if (minutes > 0 && minutes <= 12 * 60) fiveHour = reading;
    else if (minutes > 12 * 60 && minutes <= WEEK_MINUTES) week = reading;
    // ponytail: a longer window (a month) has no bar; add one when a plan shows it.
  }
  return [fiveHour, week];
}

/** The last rate_limits in a Codex session record (or its tail). */
export function parseCodexUsage(jsonl: string): AgentUsage | undefined {
  const lines = jsonl.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i]!.includes('"rate_limits"')) continue;
    try {
      const line = JSON.parse(lines[i]!) as { timestamp?: string; payload?: { rate_limits?: Record<string, unknown> } };
      const limits = line.payload?.rate_limits;
      if (!limits) continue;
      // Which is which goes by its length, not its slot: a plan with only a weekly limit has it as primary.
      const [fiveHour, week] = codexWindows(limits);
      const at = line.timestamp ? Math.floor(Date.parse(line.timestamp) / 1000) : NaN;
      if (fiveHour || week) return { ...(Number.isFinite(at) ? { at } : {}), ...(fiveHour ? { fiveHour } : {}), ...(week ? { week } : {}) };
    } catch {
      // A line cut by tail, or another shape: look further back.
    }
  }
  return undefined;
}

/** This PC's readings. */
export async function localUsage(home = homedir()): Promise<Usage> {
  // A saved status line input, stamped with when it was saved.
  const saved = async (file: string, parse: (text: string) => AgentUsage | undefined) => {
    const text = await readFile(join(home, file), "utf8").catch(() => undefined);
    const reading = text === undefined ? undefined : parse(text);
    const mtime = await stat(join(home, file)).then((info) => Math.floor(info.mtimeMs / 1000), () => undefined);
    // The reading's own time when it has one (parseClaudeUsage), never past the file's.
    return reading && mtime !== undefined ? { ...reading, at: Math.min(mtime, reading.at ?? mtime) } : reading;
  };
  // Every account's own file: the PC's login, and each account a session was started with (claudeStatusLineCommand).
  const names = await readdir(home).catch(() => [] as string[]);
  const byAccount: Record<string, AgentUsage> = {};
  for (const name of names) {
    const account = accountOfUsageFile(name);
    const reading = account === undefined ? undefined : await saved(name, parseClaudeUsage);
    if (account !== undefined && reading) byAccount[account] = reading;
  }
  const agy = await saved(agyUsageFile, parseAgyUsage);
  const codex = await newestCodexRolloutTail(home).then((tail) => (tail ? parseCodexUsage(tail) : undefined));
  return { ...claudeOf(byAccount), ...(codex ? { codex } : {}), ...(agy ? { agy } : {}) };
}

/**
 * Claude's readings per account, with those a `/login` moved: a conversation's (`session`) saved under the account its
 * session was started on (`from`, the tag its file is named by) since that login (`since`, epoch ms by the clock of the
 * PC that saved it) goes to the account it is on now (`to`), or nowhere for a login set up as no account. One saved
 * before stays: the account it was started on said it. The newer reading of an account wins.
 */
export function movedReadings(byAccount: Record<string, AgentUsage>, moves: ReadonlyArray<{ session: string; from: string; since: number; to: string | null }>): Record<string, AgentUsage> {
  if (moves.length === 0) return byAccount;
  const out: Record<string, AgentUsage> = {};
  for (const [account, one] of Object.entries(byAccount)) {
    const move = moves.find((each) => each.from === account && each.session === one.session && (one.at ?? 0) * 1000 >= each.since);
    const to = move ? move.to : account;
    if (to !== null) out[to] = newerReading(out[to], one);
  }
  return out;
}

/** `claude`, the newest account's reading, beside every account's own; nothing when no account has one. */
function claudeOf(byAccount: Record<string, AgentUsage>): Pick<Usage, "claude" | "claudeByAccount"> {
  const readings = Object.values(byAccount);
  if (readings.length === 0) return {};
  const claude = readings.reduce((newest, one) => ((one.at ?? -1) > (newest.at ?? -1) ? one : newest));
  return { claude, claudeByAccount: byAccount };
}

// Any folder will do: the limit is the account's, not the session's.
// A `codex exec` run records no limits, so the newest record that has them.
const newestCodexRolloutTail = (home: string) =>
  latestCodexRollout("", home, true, (tail) => parseCodexUsage(tail) !== undefined);

/** The same readings on another PC, in one SSH command; split with splitRemoteUsage. */
// One block per account's file: "@@claude <file name> <mtime>", then what it holds.
export const remoteUsageScript =
  `for f in "$HOME"/.lepons-claude-usage*.json; do [ -f "$f" ] || continue; ` +
  `echo "@@claude $(basename "$f") $(stat -c %Y "$f" 2>/dev/null || stat -f %m "$f" 2>/dev/null)"; cat "$f"; echo; done; ` +
  `echo @@agy; stat -c %Y ~/${agyUsageFile} 2>/dev/null || stat -f %m ~/${agyUsageFile} 2>/dev/null; cat ~/${agyUsageFile} 2>/dev/null; echo; ` +
  `echo @@codex; ` +
  `${onePathALine}for f in $(ls -t "$HOME"/.codex/sessions/*/*/*/rollout-*.jsonl 2>/dev/null | head -30); do ` +
  `l=$(tail -c 200000 "$f" | grep '"rate_limits"' | tail -1); [ -n "$l" ] && { echo "$l"; break; }; done`;

export function splitRemoteUsage(output: string): Usage {
  const [head = "", codexText = ""] = output.split("@@codex");
  const [claudePart = "", agyPart = ""] = head.split("@@agy");
  const stamped = (atText: string, reading: AgentUsage | undefined) => {
    const at = Number.parseInt(atText.trim(), 10);
    return reading && Number.isFinite(at) ? { ...reading, at: Math.min(at, reading.at ?? at) } : reading;
  };
  const byAccount: Record<string, AgentUsage> = {};
  for (const block of claudePart.split("@@claude ").slice(1)) {
    const [first = "", ...rest] = block.split("\n");
    const [name = "", at = ""] = first.trim().split(/\s+/);
    const account = accountOfUsageFile(name);
    const reading = account === undefined ? undefined : stamped(at, parseClaudeUsage(rest.join("\n").trim()));
    if (account !== undefined && reading) byAccount[account] = reading;
  }
  // The time on its own line, then the saved input.
  const [agyAt = "", ...agyText] = agyPart.trim().split("\n");
  const agy = stamped(agyAt, parseAgyUsage(agyText.join("\n")));
  const codex = parseCodexUsage(codexText);
  return { ...claudeOf(byAccount), ...(codex ? { codex } : {}), ...(agy ? { agy } : {}) };
}

/**
 * One reading per agent from several places (this PC, others): the account
 * is the same, so the newest wins. One without a time loses to one with.
 */
export function newestUsage(readings: Usage[], back?: Readonly<Record<string, number>>): Usage {
  const out: Usage = {};
  for (const agent of usageLimitAgents) {
    for (const reading of readings) {
      const candidate = reading[agent];
      if (candidate) out[agent] = newerReading(out[agent], candidate);
    }
  }
  // Each account likewise: a token's account reads the same on every PC it runs on.
  const byAccount: Record<string, AgentUsage> = {};
  for (const reading of readings) {
    for (const [account, candidate] of Object.entries(reading.claudeByAccount ?? {})) byAccount[account] = newerReading(byAccount[account], candidate, undefined, back?.[account] === undefined ? undefined : back[account]! / 1000);
  }
  // Claude's own reading is the newest account's, taken from those: raised across places it mixed two accounts that
  // share a reset time (a company's weekly), one showing the other's use.
  return Object.keys(byAccount).length > 0 ? { ...out, ...claudeOf(byAccount) } : out;
}

/**
 * The newer of two readings of one account, window by window. A window the newer one does not name, or names at an
 * earlier reset than the older one's still running, is not news: the older one's stays until it resets (another PC's
 * reading of an hour ago, or one that carries only the week, read as 100% left over an account at its limit). One that
 * shares the older's reset is never dropped to 0 below it: a session started after the limit was hit writes 0, a bad
 * reading. A drop to any other percent is real -- a company admin's credit reset keeps the reset time -- and so is a
 * later reset, a start-over. `now`: epoch seconds. `since` (epoch seconds): the account was taken off its limit by hand
 * then, so an older reading from before it is dropped, not kept against a newer one.
 */
export function newerReading(a: AgentUsage | undefined, b: AgentUsage, now = Date.now() / 1000, since?: number): AgentUsage {
  if (!a) return b;
  const [older, newer] = (b.at ?? -1) >= (a.at ?? -1) ? [a, b] : [b, a];
  if (since !== undefined && (older.at ?? -1) < since) return newer;
  const running = (window?: UsageWindow) => window?.resetsAt !== undefined && window.resetsAt > now;
  const pick = (fresh?: UsageWindow, was?: UsageWindow): UsageWindow | undefined => {
    if (!fresh) return running(was) ? was : undefined;
    if (!was || fresh.resetsAt === undefined || was.resetsAt === undefined) return fresh;
    if (fresh.resetsAt !== was.resetsAt) return was.resetsAt > fresh.resetsAt && running(was) ? was : fresh;
    return fresh.usedPercent === 0 && was.usedPercent > 0 ? was : fresh;
  };
  const fiveHour = pick(newer.fiveHour, older.fiveHour);
  const week = pick(newer.week, older.week);
  return fiveHour === newer.fiveHour && week === newer.week
    ? newer
    : { ...newer, ...(fiveHour ? { fiveHour } : {}), ...(week ? { week } : {}) };
}

/**
 * A PC's usage script output: through the pool while the workflow view holds
 * it open, else (pool off, or its read failed) one SSH exec of its own. Gives
 * up after `ms` either way, so a stuck read never holds that PC's gate.
 */
export async function readRemoteUsage(
  pooled: () => Promise<string | undefined>,
  oneShot: () => Promise<string | undefined>,
  ms: number,
): Promise<string | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((done) => { timer = setTimeout(() => done(undefined), ms); });
  try {
    return await Promise.race([pooled().then((output) => output ?? oneShot()), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One usage read per PC at a time, and at most one every `ms`: a read asked
 * for while one runs gets that one; one asked for too soon after is put off
 * once, to the end of the window (so a turn that ends just after a read is
 * still counted), and undefined is returned meanwhile. A read that resolves
 * to undefined read nothing, so it gives the window back.
 */
export class UsageGate {
  #started = new Map<string, number>();
  #running = new Map<string, Promise<unknown>>();
  #later = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #ms: number;
  readonly #now: () => number;
  constructor(ms: number, now: () => number = Date.now) {
    this.#ms = ms;
    this.#now = now;
  }

  run<T>(key: string, read: () => Promise<T>, later: () => void): Promise<T> | undefined {
    const running = this.#running.get(key);
    if (running) return running as Promise<T>;
    const wait = (this.#started.get(key) ?? -Infinity) + this.#ms - this.#now();
    if (wait > 0) {
      if (!this.#later.has(key)) this.#later.set(key, setTimeout(() => { this.#later.delete(key); later(); }, wait));
      return undefined;
    }
    this.#started.set(key, this.#now());
    const done = read()
      .then((value) => {
        if (value === undefined) this.#started.delete(key);
        return value;
      })
      .finally(() => this.#running.delete(key));
    this.#running.set(key, done);
    return done;
  }

  /** Drops the put-off reads (on quit). */
  clear(): void {
    for (const timer of this.#later.values()) clearTimeout(timer);
    this.#later.clear();
  }
}

/**
 * Claude Code's own `/usage` (`claude -p "/usage"`), read without a
 * conversation: "Current session: 12% used · resets 5pm (Asia/Seoul)" and
 * "Current week (all models): 74% used · resets Nov 10, 12:59pm (Asia/Seoul)".
 * Not a documented format: undefined when neither line reads, and the status
 * line's readings carry on. Reset times are in this PC's own time zone, the one
 * Claude printed them in; one with no date is the next such time.
 */
export function parseUsageCommand(text: string, now = new Date()): AgentUsage | undefined {
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const resetOf = (rest: string): number | undefined => {
    const m = /resets\s+(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(rest);
    if (!m) return undefined;
    const hour = (Number(m[3]) % 12) + (m[5]!.toLowerCase() === "pm" ? 12 : 0);
    const month = m[1] ? months.indexOf(m[1].toLowerCase()) : now.getMonth();
    if (month < 0) return undefined;
    const at = new Date(now.getFullYear(), month, m[2] ? Number(m[2]) : now.getDate(), hour, Number(m[4] ?? 0));
    // A time with no date that has passed today is tomorrow's; a date well behind us is next year's.
    if (!m[1] && at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
    if (m[1] && at.getTime() < now.getTime() - 2 * 86_400_000) at.setFullYear(at.getFullYear() + 1);
    return Math.floor(at.getTime() / 1000);
  };
  const windowOf = (label: RegExp): UsageWindow | undefined => {
    for (const line of text.split(/\r?\n/)) {
      const m = label.exec(line);
      if (!m) continue;
      const reset = resetOf(line);
      return { usedPercent: Number(m[1]), ...(reset === undefined ? {} : { resetsAt: reset }) };
    }
    return undefined;
  };
  const fiveHour = windowOf(/^\s*Current session\b[^\d%]*?(\d{1,3})% used/i);
  const week = windowOf(/^\s*Current week \(all models\)[^\d%]*?(\d{1,3})% used/i);
  return fiveHour || week ? { ...(fiveHour ? { fiveHour } : {}), ...(week ? { week } : {}) } : undefined;
}

/** A reading in the status line's own shape, so the usage file takes it as one of Claude's (parseClaudeUsage). */
export function asStatusLineInput(usage: AgentUsage): string {
  const window = (w: UsageWindow | undefined) => (w ? { used_percentage: w.usedPercent, ...(w.resetsAt === undefined ? {} : { resets_at: w.resetsAt }) } : undefined);
  return JSON.stringify({ rate_limits: { ...(usage.fiveHour ? { five_hour: window(usage.fiveHour) } : {}), ...(usage.week ? { seven_day: window(usage.week) } : {}) }, source: "usage-command" });
}
