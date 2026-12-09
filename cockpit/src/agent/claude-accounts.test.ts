import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { accountAfterLogin, accountBack, accountLines, accountTrouble, pastDrop, lastLogin, limitMark, loginEmail, loginEmailScript, ownScreenLine, claudeOrder, claudeReadings, usageWindows, DEFAULT_LOGIN, firstReady, isLoginAccount, limitUntil, loginDir, loginDirScript, moveAccount, nextAccount, spentNow, tokenDaysLeft } from "./claude-accounts.ts";
import { limitOnScreen } from "../phone/push.ts";

test("the order keeps what was set, drops removed tokens and adds new ones last, the PC's login always in it", () => {
  assert.deepEqual(claudeOrder(undefined, []), [DEFAULT_LOGIN]);
  assert.deepEqual(claudeOrder(["b", DEFAULT_LOGIN, "gone", "b"], ["a", "b"]), ["b", DEFAULT_LOGIN, "a"]);
  // Left out on request, but never to an empty order.
  assert.deepEqual(claudeOrder(["b", DEFAULT_LOGIN, "a"], ["a", "b"], true), ["b", "a"]);
  assert.deepEqual(claudeOrder([DEFAULT_LOGIN], [], true), [DEFAULT_LOGIN], "the only account stays");
});

test("the next account is the first after this one, wrapping, that has not hit its limit", () => {
  const order = [DEFAULT_LOGIN, "a", "b"];
  assert.equal(nextAccount(order, DEFAULT_LOGIN, new Set([DEFAULT_LOGIN])), "a");
  assert.equal(nextAccount(order, "a", new Set([DEFAULT_LOGIN, "a"])), "b");
  assert.equal(nextAccount(order, "b", new Set(["b"])), DEFAULT_LOGIN, "from the top again");
  assert.equal(nextAccount(order, "b", new Set(order)), undefined, "all spent");
  assert.equal(nextAccount([DEFAULT_LOGIN], DEFAULT_LOGIN, new Set([DEFAULT_LOGIN])), undefined, "only one account");
  assert.equal(nextAccount(order, "removed", new Set()), DEFAULT_LOGIN, "an account no longer in the order starts from the top");
});

test("an account moves one up or down, not past either end", () => {
  assert.deepEqual(moveAccount(["x", "a", "b"], "b", -1), ["x", "b", "a"]);
  assert.deepEqual(moveAccount(["x", "a"], "x", -1), ["x", "a"]);
  assert.deepEqual(moveAccount(["x", "a"], "a", 1), ["x", "a"]);
});

test("a new session starts with the first account not at its limit; all spent, the first", () => {
  const order = [DEFAULT_LOGIN, "a", "b"];
  assert.equal(firstReady(order, spentNow({ [DEFAULT_LOGIN]: 2_000, a: 500 }, 1_000)), "a", "a's limit is over at 1000");
  assert.equal(firstReady(order, new Set(order)), DEFAULT_LOGIN);
});

test("a limit holds until its full window resets, else five hours", () => {
  const now = 1_000_000_000;
  const reading = { fiveHour: { usedPercent: 100, resetsAt: now / 1000 + 600 }, week: { usedPercent: 96, resetsAt: now / 1000 + 9000 } };
  assert.equal(limitUntil(reading, now), now + 9_000_000, "the later of two full windows");
  assert.equal(limitUntil({ fiveHour: { usedPercent: 40, resetsAt: now / 1000 + 600 } }, now), now + 5 * 3_600_000, "no full window: five hours");
  assert.equal(limitUntil(undefined, now), now + 5 * 3_600_000);
});

test("a token's days left count down from a year after it went in", () => {
  const day = 86_400_000;
  assert.equal(tokenDaysLeft(0, 335 * day), 30);
  assert.equal(tokenDaysLeft(0, 366 * day), -1);
});

test("a gone sign-in and a barred model are read off the screen's foot, a usage readout is not", () => {
  assert.equal(accountTrouble(["", "API Error: 401 OAuth token has expired. Please obtain a new token."]), "auth");
  assert.equal(accountTrouble(["Invalid API key · Please run /login"]), "auth");
  // What Claude Code 2.1.333 printed on a Mac for a bad token (2026-12-01).
  assert.equal(accountTrouble(["⏺ Please run /login · API Error: 401 OAuth access token is invalid."]), "auth");
  assert.equal(accountTrouble(["There's an issue with the selected model (claude-opus-x). It may not exist or you may not have access to it."]), undefined, "no wording we know: left alone");
  assert.equal(accountTrouble(["API Error: 400 The model claude-opus-5-5 is not available on your plan"]), "model");
  assert.equal(accountTrouble(["5-hour limit 40%", "ready"]), undefined);
  // The AI's own prose about logins is not its CLI saying so.
  assert.equal(accountTrouble(["⏺ If you are not logged in, please run /login first, then retry."]), undefined);
  assert.equal(accountTrouble(["⏺ The model list shows that model is not available here."]), undefined);
});

test("a login's own folder links the PC's conversations, never making the PC's other folders", () => {
  const script = loginDirScript("claude", "/home/u/.lepons/accounts/claude/login-1");
  assert.match(script, /^d='\/home\/u\/\.lepons\/accounts\/claude\/login-1'; s="\$HOME"\/\.claude; mkdir -p "\$d" "\$s\/projects";/, "only the conversations are made where missing");
  assert.match(script, /for n in projects /);
  assert.match(script, /\[ -d "\$s\/\$n" \] && \{ \[ -e "\$d\/\$n" \] \|\| \[ -L "\$d\/\$n" \] \|\| ln -s/, "the rest linked only where the PC has them");
  assert.equal(loginDir("codex", "C:\\Users\\me\\", "login-2"), "C:\\Users\\me/.lepons/accounts/codex/login-2");
  assert.ok(isLoginAccount("login-0f8c2a1e-5b3d-4c7e-9a10-2b4c6d8e0f12") && !isLoginAccount("4f1c"));
  for (const bad of ["login-2", "login-../../x", "login-0f8c2a1e-5b3d-4c7e-9a10-2b4c6d8e0f12/..", "login-0F8C2A1E-5B3D-4C7E-9A10-2B4C6D8E0F12"]) {
    assert.equal(isLoginAccount(bad), false, bad);
  }
});

test("Grok keeps a login of its own in GROK_HOME; Cursor's other accounts are API keys; Antigravity has none", async () => {
  const { CONFIG_ENV, isAccountAgent, LOGIN_AGENTS, TOKEN_ENV } = await import("./claude-accounts.ts");
  const grok = loginDirScript("grok", "/home/u/.lepons/accounts/grok/login-1");
  assert.match(grok, /s="\$HOME"\/\.grok; mkdir -p "\$d" "\$s\/sessions";/, "Grok's sessions shared, so a move resumes");
  assert.equal(CONFIG_ENV.grok, "GROK_HOME");
  assert.ok(!LOGIN_AGENTS.includes("agent"), "Cursor keeps its sign-in by the home folder");
  assert.equal(TOKEN_ENV.agent, "CURSOR_API_KEY");
  assert.ok(!isAccountAgent("agy"), "Antigravity takes one Google sign-in per PC");
});

test("the battery shows the accounts that are set, in their order: the PC's login taken out never shows from the file it left", () => {
  const read = (used: number, resetsAt?: number) => ({ at: 1, fiveHour: { usedPercent: used, ...(resetsAt ? { resetsAt } : {}) } });
  const usage = { claude: read(5), claudeByAccount: { [DEFAULT_LOGIN]: read(5), personal: read(25) } };
  // Two accounts set, the PC's login not one: it is left out; the one with no reading (company) is there, unread.
  assert.deepEqual(claudeReadings(usage, ["personal", "company"]), [{ account: "personal", reading: read(25) }, { account: "company" }]);
  assert.deepEqual(claudeReadings({ ...usage, claudeByAccount: { ...usage.claudeByAccount, company: read(40) } }, ["company", "personal"]).map(({ account }) => account), ["company", "personal"]);
  // One account set: its reading, unnamed -- never the newest of a file left by another.
  assert.deepEqual(claudeReadings(usage, ["personal"]), [{ reading: read(25) }]);
  assert.deepEqual(claudeReadings(usage, ["company"]), []);
  // Not read yet: the newest, as before.
  assert.deepEqual(claudeReadings(usage, []), [{ reading: read(5) }]);
  assert.deepEqual(claudeReadings({}, ["personal", "company"]), [{ account: "personal" }, { account: "company" }]);
});

test("the PC's own login still in the list, reading the very windows of another account, is that account: shown once", () => {
  const read = (used: number, resetsAt: number) => ({ at: 1, fiveHour: { usedPercent: used, resetsAt } });
  const usage = { claudeByAccount: { [DEFAULT_LOGIN]: read(25, 100), personal: read(25, 100), company: read(3, 900) } };
  assert.deepEqual(claudeReadings(usage, [DEFAULT_LOGIN, "personal", "company"]).map(({ account }) => account), ["personal", "company"]);
  // Another account's windows: its own row.
  const apart = { claudeByAccount: { ...usage.claudeByAccount, [DEFAULT_LOGIN]: read(60, 500) } };
  assert.deepEqual(claudeReadings(apart, [DEFAULT_LOGIN, "personal"]).map(({ account }) => account), [DEFAULT_LOGIN, "personal"]);
});

test("a window read before and left out now stays as unused; one never read (a 7-day-only plan) gets no bar", () => {
  const week = { usedPercent: 12, resetsAt: 900 };
  const five = { usedPercent: 30, resetsAt: 100 };
  // A 7-day-only plan: only 7d, read after read.
  assert.deepEqual(usageWindows({ week }, []), { windows: [{ label: "7d", window: week }], seen: ["7d"] });
  assert.deepEqual(usageWindows({ week }, ["7d"]).windows.map(({ label }) => label), ["7d"]);
  // Both read once; then 5h left out after its reset: still drawn, with no reading (0%).
  const both = usageWindows({ fiveHour: five, week }, []);
  assert.deepEqual(both.seen, ["5h", "7d"]);
  assert.deepEqual(usageWindows({ week }, both.seen).windows, [{ label: "5h" }, { label: "7d", window: week }]);
  // Nothing read now at all, both seen before: two empty bars.
  assert.deepEqual(usageWindows({}, both.seen).windows, [{ label: "5h" }, { label: "7d" }]);
});

test("after a move, the resumed screen's limit line is the last account's until the new one has had a turn, or 30 s", () => {
  const moved = 1_000_000;
  const idle = { working: false, workSince: 0 };
  assert.equal(ownScreenLine(undefined, idle, moved), true, "no move: the screen is the account's own");
  assert.equal(ownScreenLine(moved, idle, moved + 9_000), false, "just restarted, the old words still showing");
  assert.equal(ownScreenLine(moved, { working: true, workSince: moved + 5_000 }, moved + 9_000), false, "its first turn under way");
  assert.equal(ownScreenLine(moved, { working: false, workSince: moved + 5_000 }, moved + 12_000), true, "its first turn over");
  assert.equal(ownScreenLine(moved, idle, moved + 30_000), true, "a refusal too short to read as a turn");
});

test("back after a drop, the limit and sign-in lines it showed when cut off are not read again; new ones are", () => {
  const before = ["⏺ Done.", "  5-hour limit reached ∙ resets 3pm  ", "Invalid API key · Please run /login", "5-hour limit 40%", "> "];
  const stale = accountLines(before);
  assert.deepEqual(stale, ["5-hour limit reached ∙ resets 3pm", "Invalid API key · Please run /login"], "the account's lines, trimmed; a usage readout is none");
  assert.deepEqual(accountLines(["⏺ Done.", "> "]), [], "nothing to keep out");
  // The same screen redrawn by tmux: nothing new to read, the old lines still there.
  const redrawn = pastDrop([...before.slice(0, 4), "> hi"], stale);
  assert.equal(limitOnScreen(redrawn.lines), false);
  assert.equal(accountTrouble(redrawn.lines), undefined);
  assert.equal(redrawn.still, true);
  // A limit the AI hit while the link was down, in words it had not shown before: read.
  const meanwhile = pastDrop([...before, "5-hour limit reached ∙ resets 8pm"], stale);
  assert.equal(limitOnScreen(meanwhile.lines), true);
  // The old lines scrolled away: the screen is read whole again.
  assert.deepEqual(pastDrop(["⏺ Sure.", "> "], stale), { lines: ["⏺ Sure.", "> "], still: false });
});

test("an account a limit moved a session off waits while marked, is back once the mark is gone, and is no news once the session is up there again", () => {
  const order = ["personal", "company"];
  assert.equal(accountBack(order, { personal: 1000 }, "personal", "company", 500), "waiting");
  assert.equal(accountBack(order, { personal: 1000 }, "personal", "company", 1500), "back", "ended (main keeps it until read)");
  assert.equal(accountBack(order, {}, "personal", "company", 1500), "back", "dropped by main, or cleared by hand");
  assert.equal(accountBack(order, {}, "personal", "personal", 1500), undefined, "already back on it");
  assert.equal(accountBack(order, {}, "company", "personal", 1500), undefined, "above it: nothing to go back to");
  assert.equal(accountBack(order, {}, "gone", "company", 1500), undefined, "an account no longer in the order");
});

test("a limit mark says when it ends, and whether that is only a guess: no window of its own reading resets then", () => {
  const now = 1_000_000_000;
  const until = now + 3_600_000;
  assert.equal(limitMark(undefined, [], now), undefined, "no mark");
  assert.equal(limitMark(now - 1, [], now), undefined, "a mark past its end");
  assert.deepEqual(limitMark(until, [{ resetsAt: until / 1000 }, undefined], now), { until, guessed: false }, "its own window resets then");
  assert.deepEqual(limitMark(until, [{ resetsAt: until / 1000 + 60 }], now), { until, guessed: true }, "another time: limitUntil's five hours");
  assert.deepEqual(limitMark(until, [], now), { until, guessed: true }, "no reading at all");
});

// As Claude Code 2.1.333 wrote them (2026-12-01), the env-token note cut short.
const entry = (content: unknown, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: "user", isSidechain: false, message: { role: "user", content }, timestamp: "2026-12-01T01:02:55.521Z", sessionId: "s-1", ...extra });
const loginAsked = entry("<command-name>/login</command-name>\n            <command-message>login</command-message>\n            <command-args></command-args>");
const loginDone = entry("<local-command-stdout>Login successful\n\nCLAUDE_CODE_OAUTH_TOKEN was set in your environment when /login started.</local-command-stdout>");

test("a /login that went through is found in a Claude record: when, and in which conversation", () => {
  assert.deepEqual(lastLogin([entry("hi"), loginAsked, loginDone, entry("go on")].join("\n")), { at: Date.parse("2026-12-01T01:02:55.521Z"), session: "s-1" });
  const later = entry("<command-name>/login</command-name>", { timestamp: "2026-12-01T02:00:00.000Z" });
  const laterDone = entry("<local-command-stdout>Login successful</local-command-stdout>", { timestamp: "2026-12-01T02:00:01.000Z" });
  assert.equal(lastLogin([loginAsked, loginDone, later, laterDone].join("\n"))?.at, Date.parse("2026-12-01T02:00:01.000Z"), "the newest");
  assert.equal(lastLogin([loginAsked, entry("<local-command-stdout>Login interrupted</local-command-stdout>")].join("\n")), undefined, "given up");
  assert.equal(lastLogin(loginDone), undefined, "no /login before it");
  // Words about /login in the talk or a tool's output are not one.
  assert.equal(lastLogin([entry([{ type: "tool_result", content: "<command-name>/login</command-name>" }]), loginDone].join("\n")), undefined);
  assert.equal(lastLogin([loginAsked.replace('"isSidechain":false', '"isSidechain":true'), loginDone].join("\n")), undefined, "a subagent's");
  assert.equal(lastLogin(`{"cut`), undefined);
});

test("the e-mail a Claude config folder is signed in with, and nothing else", () => {
  assert.equal(loginEmail(JSON.stringify({ oauthAccount: { emailAddress: "me@corp.com", organizationName: "Corp" }, mcpServers: {} })), "me@corp.com");
  assert.equal(loginEmail(JSON.stringify({ oauthAccount: {} })), undefined);
  assert.equal(loginEmail("{not json"), undefined);
});

test("after a /login a session is on the account its e-mail names, else the one its config folder now holds", () => {
  const login = "login-11111111-2222-3333-4444-555555555555";
  const labels = { [DEFAULT_LOGIN]: "개인", "tok-1": "Me@Corp.com " };
  assert.deepEqual(accountAfterLogin("tok-2", "me@corp.com", labels, {}), { id: "tok-1" }, "a name that is the e-mail");
  assert.deepEqual(accountAfterLogin("tok-2", "boss@corp.com", labels, { [login]: "boss@corp.com" }), { id: login }, "an e-mail known");
  // Unknown: a token's session now runs on the PC's own login; a login's own folder keeps its id.
  assert.deepEqual(accountAfterLogin("tok-2", "new@corp.com", labels, {}), { id: DEFAULT_LOGIN, direct: "new@corp.com" });
  assert.deepEqual(accountAfterLogin(login, "new@corp.com", labels, {}), { id: login, direct: "new@corp.com" });
  assert.deepEqual(accountAfterLogin(DEFAULT_LOGIN, undefined, labels, {}), { id: DEFAULT_LOGIN, direct: "" }, "its e-mail unread");
});

test("a PC prints a config folder's sign-in e-mail and nothing else of the file", () => {
  const dir = mkdtempSync(join(tmpdir(), "lepons-email-"));
  try {
    const file = join(dir, "it's .claude.json").replace(/\\/g, "/");
    writeFileSync(file, JSON.stringify({ mcpServers: { x: { env: { TOKEN: "secret-123" } } }, oauthAccount: { emailAddress: "me@corp.com" } }, null, 2));
    assert.equal(execFileSync("sh", ["-c", loginEmailScript(file)]).toString().trim(), "me@corp.com");
    assert.equal(execFileSync("sh", ["-c", loginEmailScript(`${file}.gone`)]).toString(), "", "no file: nothing");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
