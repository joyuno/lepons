import type { AgentUsage, Usage } from "./usage.ts";
import { limitOnScreen } from "../phone/push.ts";
/**
 * An AI's accounts, in the order the person set in 설정 → AI 계정. Claude's: the login `claude` has on each PC ("" here),
 * the sign-in tokens kept in 내 API 키 (`claude setup-token`), each by its key's id, and logins of their own
 * ("login-…"), each in a config folder of its own (CLAUDE_CONFIG_DIR) whose conversations folder is the PC's own.
 * Codex's: the PC's login and logins of their own (CODEX_HOME), sharing the PC's sessions the same way. Either way
 * every account goes on with the same conversations: moving to the next one is a resume, not a handoff.
 */
export const DEFAULT_LOGIN = "";

/** What `claude setup-token` prints: an Anthropic OAuth token. Checked only for its shape; Lepons never calls with it. */
export const CLAUDE_TOKEN = /^sk-ant-[\w-]{20,}$/;

/**
 * The AIs whose accounts Lepons can order and move between (by agent kind: "agent" is Cursor). Antigravity is not
 * one: its Google sign-in is one per PC user, with no folder or variable to keep another (AGY_ACCOUNT picks a
 * plugin's account, not its own).
 */
export type AccountAgent = "claude" | "codex" | "grok" | "agent";
export const ACCOUNT_AGENTS: readonly AccountAgent[] = ["claude", "codex", "grok", "agent"];
export const isAccountAgent = (kind: unknown): kind is AccountAgent => ACCOUNT_AGENTS.includes(kind as AccountAgent);
/** The AIs that keep a login of their own in a config folder of its own: Cursor keeps its sign-in by the home folder. */
export const LOGIN_AGENTS: readonly AccountAgent[] = ["claude", "codex", "grok"];
/**
 * The AIs that take a key from 내 API 키 as an account, the key's kind, and the variable it goes in: Claude's
 * setup-token, Cursor's user API key (CURSOR_API_KEY, which its CLI asks for by name when not signed in).
 */
export const TOKEN_KIND: Partial<Record<AccountAgent, "claude" | "cursor">> = { claude: "claude", agent: "cursor" };
export const TOKEN_ENV: Partial<Record<AccountAgent, string>> = { claude: "CLAUDE_CODE_OAUTH_TOKEN", agent: "CURSOR_API_KEY" };

export interface ClaudeAccounts {
  order: string[];
  /** On a limit hit, the folder's session moves to the next account by itself. */
  auto: boolean;
  /** Names the person gave: the PC's own login and logins of their own (a token's is its key's label). */
  names?: Record<string, string>;
  /** Logins of their own, by id ("login-<uuid>"), in the order added. */
  logins?: string[];
  /** Until when (epoch ms) an account is at its limit, or its sign-in failed: skipped until then. */
  spent?: Record<string, number>;
  /** Each PC's own login is left out of the order -- only while another account is there to use. */
  noDefault?: boolean;
  /** Logins of their own signed in on this PC, as read now (never kept): their sign-in file is in their folder. */
  signedIn?: string[];
}

/**
 * The file an AI keeps its sign-in in, inside its config folder: there once someone has signed in. Claude on a Mac
 * keeps it in the Keychain instead, and Grok's is not known, so for those no login reads as signed in.
 */
export const SIGN_IN_FILE: Partial<Record<AccountAgent, string>> = { claude: ".credentials.json", codex: "auth.json" };

/**
 * Whether an id is a login of its own, not a token or the PC's login: only as Lepons makes them (llm-host), so one
 * written into the settings by hand never names a folder to make, sign in to, or remove elsewhere.
 */
export const isLoginAccount = (id: string): boolean => /^login-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);

/**
 * The order as kept, less accounts since removed, with ones added since at the end. The PC's own login is in it
 * unless `noDefault`, and always when there is no other: an order is never empty.
 */
export function claudeOrder(kept: readonly string[] | undefined, others: readonly string[], noDefault = false): string[] {
  const all = noDefault && others.length > 0 ? [...others] : [DEFAULT_LOGIN, ...others];
  const known = new Set(all);
  const order = [...new Set((kept ?? []).filter((id) => known.has(id)))];
  return [...order, ...all.filter((id) => !order.includes(id))];
}

/** Accounts still at their limit at `now`. */
export function spentNow(spent: Readonly<Record<string, number>> | undefined, now: number): Set<string> {
  return new Set(Object.entries(spent ?? {}).filter(([, until]) => until > now).map(([id]) => id));
}

/** The account a new session starts with: the first not at its limit, else the first (it may be back by then). */
export function firstReady(order: readonly string[], spent: ReadonlySet<string>): string {
  return order.find((id) => !spent.has(id)) ?? order[0] ?? DEFAULT_LOGIN;
}

/**
 * Where an account a limit moved a session off (`left`) stands for that session on `current`: still marked at its
 * limit ("waiting"), no longer ("back": a mark main drops once it has ended, or one cleared by hand), or nothing to
 * tell -- the session is at or above it again, or it left the order.
 */
export function accountBack(order: readonly string[], spent: Readonly<Record<string, number>> | undefined, left: string, current: string, now: number): "waiting" | "back" | undefined {
  const at = order.indexOf(left);
  if (at < 0 || at >= order.indexOf(current)) return undefined;
  return (spent?.[left] ?? 0) > now ? "waiting" : "back";
}

/** The first account after `current`, then from the top, that has not hit its limit; none: all have. */
export function nextAccount(order: readonly string[], current: string, spent: ReadonlySet<string>): string | undefined {
  const at = order.indexOf(current);
  const around = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))];
  return around.find((id) => id !== current && !spent.has(id));
}

/** One account up (-1) or down (+1); the order unchanged at either end. */
export function moveAccount(order: readonly string[], id: string, by: -1 | 1): string[] {
  const at = order.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= order.length) return [...order];
  const next = [...order];
  [next[at], next[to]] = [next[to]!, next[at]!];
  return next;
}

interface Window { usedPercent: number; resetsAt?: number }

/**
 * Until when an account that hit its limit stays skipped (epoch ms): the reset of the window it filled, as its own
 * last reading says (the later of the two when both are full); five hours when no reading says.
 */
export function limitUntil(reading: { fiveHour?: Window; week?: Window } | undefined, now: number): number {
  const full = [reading?.fiveHour, reading?.week].filter((window): window is Window => !!window && window.usedPercent >= 95 && !!window.resetsAt);
  const until = Math.max(0, ...full.map((window) => window.resetsAt! * 1000));
  return until > now ? until : now + 5 * 60 * 60 * 1000;
}

/**
 * An account's limit mark as the account picker shows it: none once past its end, else its end and whether that is only
 * a guess -- no window of the account's own reading resets then (limitUntil's five hours, or a failed sign-in's hour).
 */
export function limitMark(until: number | undefined, windows: ReadonlyArray<{ resetsAt?: number } | undefined>, now: number): { until: number; guessed: boolean } | undefined {
  if (until === undefined || until <= now) return undefined;
  return { until, guessed: !windows.some((window) => window?.resetsAt !== undefined && window.resetsAt * 1000 === until) };
}

/** A failed sign-in is not a limit: tried again in an hour, in case it was fixed meanwhile. */
export const SIGN_IN_RETRY_MS = 60 * 60 * 1000;

/** When a `claude setup-token` token stops working: a year after it was made, taken as when it went into 내 API 키. */
export const tokenExpiry = (added: number): number => added + 365 * 24 * 60 * 60 * 1000;

/** Days left before a token stops working, rounded up; shown once 30 or fewer. */
export function tokenDaysLeft(added: number, now: number): number {
  return Math.ceil((tokenExpiry(added) - now) / (24 * 60 * 60 * 1000));
}

/** The name in the environment that tags a session's account, for its own usage file (agent/usage.ts). */
export const ACCOUNT_TAG_ENV = "LEPONS_CLAUDE_ACCOUNT";

/**
 * Trouble an account's session shows that only another account fixes, from the foot of its screen: its sign-in is
 * gone ("auth"), or its plan has no access to the model asked for ("model"). Claude Code's own words, and Codex's.
 */
// Only the CLI's own error lines: an "API Error: 401", or its own "· Please run /login" hint after the reason. The
// AI's prose ("run /login if you are not logged in") must never move a healthy account.
const signInGone = /\bAPI Error: 401\b|\b(?:oauth (?:access )?token (?:has )?(?:expired|is invalid)|invalid (?:api key|bearer token)|not logged in|login (?:expired|reached its time limit))\b.{0,20}·\s*please run \/login/i;
const modelBarred = /\bAPI Error\b.{0,80}\bmodel\b.{0,60}\b(?:not available|isn't available|is not available|not supported on your|do(?:es)? not have access|not found)\b/i;
/**
 * Whether a limit or sign-in line on a session's screen is said by the account it runs on now: after a move to
 * another account (at `movedAt`), only once that account has had a turn of its own -- the resumed talk still shows
 * the last account's last words, and read as the new one's they mark it spent before it has said a thing. Or 30 s on:
 * a refusal at once is too short to read as a turn (pet.ts WORK_MS), and by then the go-on line is past the old words.
 */
// ponytail: a fixed 30 s, not the turn's own end in its record; a move whose go-on line is typed later than that may misread.
export const ownScreenLine = (movedAt: number | undefined, activity: { working: boolean; workSince: number }, now: number): boolean =>
  movedAt === undefined || (activity.workSince > movedAt && !activity.working) || now - movedAt >= 30_000;

/** The limit and sign-in lines on a screen (limitOnScreen, accountTrouble), trimmed: what a session showed when the network cut it off. */
export const accountLines = (lines: readonly string[]): string[] =>
  lines.map((line) => line.trim()).filter((line) => limitOnScreen([line]) || accountTrouble([line]) !== undefined);

/**
 * The screen a session came back to after a drop, without the lines accountLines took when it was cut off: those are
 * news already had, however long ago. `still`: whether any of them is on it yet; once none is, it is read whole again.
 */
// ponytail: by text; the same words again while the old ones show (same limit, same reset time) are taken as the old ones.
export function pastDrop(lines: readonly string[], stale: readonly string[]): { lines: string[]; still: boolean } {
  const kept = lines.filter((line) => !stale.includes(line.trim()));
  return { lines: kept, still: kept.length < lines.length };
}

export function accountTrouble(lines: readonly string[]): "auth" | "model" | undefined {
  const foot = lines.filter((line) => line.trim() !== "").slice(-8);
  if (foot.some((line) => signInGone.test(line))) return "auth";
  if (foot.some((line) => modelBarred.test(line))) return "model";
  return undefined;
}

/** Where a login of its own keeps its config on a PC, under that PC's home. */
export const loginDir = (agent: AccountAgent, home: string, id: string): string =>
  `${home.replace(/[\\/]+$/, "")}/.lepons/accounts/${agent}/${id}`;

/**
 * What a login's own folder takes from the PC's: Claude's conversations and the person's own setup, Codex's sessions
 * and config; everything else (the login itself, its account state) stays its own. The first folder (the
 * conversations) is made where missing, so a move between accounts always finds the talk; the rest are linked only
 * where the PC has them, and nothing of the PC's own is made or changed.
 */
// Grok (GROK_HOME, xAI's settings reference): its sessions, skills and plugins shared, its auth.json its own.
// Cursor has none: logins of its own are not offered for it (LOGIN_AGENTS).
export const SHARED_DIRS: Record<AccountAgent, readonly string[]> = {
  claude: ["projects", "skills", "agents", "commands", "plugins", "rules", "output-styles", "workflows", "agent-memory", "plans", "file-history"],
  codex: ["sessions", "prompts", "skills"],
  grok: ["sessions", "skills", "plugins"],
  agent: [],
};
export const SHARED_FILES: Record<AccountAgent, readonly string[]> = {
  claude: ["CLAUDE.md", "settings.json", "keybindings.json"],
  codex: ["config.toml", "AGENTS.md"],
  grok: ["config.toml"],
  agent: [],
};
/** The PC's own config folder of each AI, under its home. */
export const HOME_DIR: Record<AccountAgent, string> = { claude: ".claude", codex: ".codex", grok: ".grok", agent: ".cursor" };
/** The variable that points each AI at a config folder of its own. */
export const CONFIG_ENV: Record<AccountAgent, string> = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME", grok: "GROK_HOME", agent: "CURSOR_CONFIG_DIR" };

/**
 * The POSIX lines that make a login's own folder on a PC, linking in what it shares; run every launch, so what the
 * PC gains later is linked too. Nothing of the PC's own is changed but its folders made where missing.
 */
export function loginDirScript(agent: AccountAgent, dir: string): string {
  const q = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;
  const home = `"$HOME"/${HOME_DIR[agent]}`;
  return [
    `d=${q(dir)}; s=${home}; mkdir -p "$d" "$s/${SHARED_DIRS[agent][0]}"`,
    `for n in ${SHARED_DIRS[agent].join(" ")}; do [ -d "$s/$n" ] && { [ -e "$d/$n" ] || [ -L "$d/$n" ] || ln -s "$s/$n" "$d/$n"; }; done`,
    `for f in ${SHARED_FILES[agent].join(" ")}; do [ -e "$s/$f" ] && { [ -e "$d/$f" ] || [ -L "$d/$f" ] || ln -s "$s/$f" "$d/$f"; }; done`,
    "true",
  ].join("; ");
}

/**
 * The Claude readings to show, for the accounts set in 설정 → AI 계정 (`order`, empty until they are read): one per
 * account in that order when there are several -- one with no reading yet too (`reading` undefined), so it is seen as
 * waiting -- so a login taken out of the list never shows from the file it left behind, and one account's bars never
 * stand for another's. The PC's own login that reads the very windows (same reset times) of another account is that
 * account: shown once. A lone account's reading is shown unnamed.
 */
export function claudeReadings(usage: Usage, order: readonly string[]): Array<{ account?: string; reading?: AgentUsage }> {
  const by = usage.claudeByAccount ?? {};
  if (order.length <= 1) {
    const one = order[0] === undefined ? usage.claude : by[order[0]];
    return one ? [{ reading: one }] : [];
  }
  const same = (a: AgentUsage, b: AgentUsage) =>
    (a.week?.resetsAt !== undefined && a.week.resetsAt === b.week?.resetsAt) || (a.fiveHour?.resetsAt !== undefined && a.fiveHour.resetsAt === b.fiveHour?.resetsAt);
  return order
    .filter((account) => account !== DEFAULT_LOGIN || !by[account] || !order.some((other) => other !== account && by[other] && same(by[account]!, by[other]!)))
    .map((account) => (by[account] ? { account, reading: by[account]! } : { account }));
}

/**
 * The windows to draw for one account's reading, and every window it has now been read with. One read before and left
 * out now is unused (Claude leaves one out from its reset until the next reply): drawn, with no reading (0%). One never
 * read is a plan without it -- a 7-day-only plan, Claude's or Codex's -- and gets no bar.
 */
export function usageWindows(reading: AgentUsage, seenBefore: readonly string[]): { windows: Array<{ label: "5h" | "7d"; window?: AgentUsage["week"] }>; seen: string[] } {
  const seen = new Set(seenBefore);
  const windows: Array<{ label: "5h" | "7d"; window?: AgentUsage["week"] }> = [];
  for (const [label, window] of [["5h", reading.fiveHour], ["7d", reading.week]] as const) {
    if (window) seen.add(label);
    if (window || seen.has(label)) windows.push({ label, ...(window ? { window } : {}) });
  }
  return { windows, seen: [...seen] };
}

/**
 * The newest `/login` that went through in a Claude record (or its tail): when, and the conversation's id -- the
 * `session_id` its status line saves. Claude Code writes the command as a user entry, then its own output as the next:
 * "<local-command-stdout>Login successful". The talk, a tool's output or a subagent saying so is not one.
 */
export function lastLogin(tail: string): { at: number; session: string } | undefined {
  let asked = false;
  let found: { at: number; session: string } | undefined;
  for (const line of tail.split("\n")) {
    if (!line.includes("/login</command-name>") && !line.includes("<local-command-stdout>Login successful")) continue;
    let entry: { type?: unknown; isSidechain?: unknown; message?: { content?: unknown }; timestamp?: unknown; sessionId?: unknown };
    try {
      entry = JSON.parse(line) as typeof entry;
    } catch {
      continue;
    }
    const text = entry.message?.content;
    if (entry.type !== "user" || entry.isSidechain === true || typeof text !== "string") continue;
    if (text.trimStart().startsWith("<command-name>/login</command-name>")) asked = true;
    else if (asked && text.startsWith("<local-command-stdout>Login successful")) {
      asked = false;
      const at = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : NaN;
      if (Number.isFinite(at) && typeof entry.sessionId === "string") found = { at, session: entry.sessionId };
    }
  }
  return found;
}

/** The e-mail a Claude config folder's `.claude.json` is signed in with (oauthAccount.emailAddress); nothing else is read. */
export function loginEmail(text: string): string | undefined {
  try {
    const email = (JSON.parse(text) as { oauthAccount?: { emailAddress?: unknown } }).oauthAccount?.emailAddress;
    return typeof email === "string" && email !== "" ? email : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The account a Claude session is on after a `/login` in it, which wins over the token it was started with (Claude
 * Code's auth precedence). One whose name (`labels`, by id) or known e-mail (`emails`) is that e-mail, else the one its
 * config folder now holds: a login's own folder keeps its id, a token's or the PC login's session is on the PC's own
 * login (`/login` wrote there). That one is then a login by hand (`direct`: its e-mail, "" unread), no account set up.
 */
export function accountAfterLogin(launched: string, email: string | undefined, labels: Readonly<Record<string, string>>, emails: Readonly<Record<string, string>>): { id: string; direct?: string } {
  const same = (one: string | undefined) => email !== undefined && one !== undefined && one.trim().toLowerCase() === email.trim().toLowerCase();
  const named = Object.keys(labels).find((id) => same(labels[id])) ?? Object.keys(emails).find((id) => same(emails[id]));
  if (named !== undefined) return { id: named };
  return { id: isLoginAccount(launched) ? launched : DEFAULT_LOGIN, direct: email ?? "" };
}

/**
 * The POSIX line that prints the e-mail a Claude config folder's `.claude.json` (`file`) is signed in with, and nothing
 * else of it: the file may hold an MCP server's secrets, so only that one value ever leaves the PC. By the first of
 * python3, node or plutil there, else by its key's own line (the file is written one key a line); nothing without one.
 */
export function loginEmailScript(file: string): string {
  const q = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;
  const py = `import json,sys\ntry: print((json.load(open(sys.argv[1])).get("oauthAccount") or {}).get("emailAddress") or "")\nexcept Exception: pass`;
  const js = `try{const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).oauthAccount;console.log(a&&a.emailAddress||"")}catch(e){}`;
  const sed = String.raw`s/^[[:space:]]*"emailAddress"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p`;
  return [
    `f=${q(file)}`,
    `[ -f "$f" ] || exit 0`,
    `if command -v python3 >/dev/null 2>&1; then python3 -c ${q(py)} "$f"`,
    `elif command -v node >/dev/null 2>&1; then node -e ${q(js)} "$f"`,
    `elif command -v plutil >/dev/null 2>&1; then plutil -extract oauthAccount.emailAddress raw -o - "$f"`,
    `else sed -n ${q(sed)} "$f" | head -n 1`,
    `fi 2>/dev/null`,
  ].join("\n");
}
