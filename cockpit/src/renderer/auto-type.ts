import { taskList, withoutTasks } from "../phone/menu.ts";

/**
 * Typing Lepons does into a person's session by itself -- a handoff, the phone's input, a chat line that waited, 자리
 * 비움 기본 답 -- goes in only while nobody is typing there: no key pressed in that pane for KEYS_QUIET_MS (real
 * keydowns, counted apart from main's lastInputAt, which Lepons' own pastes reach too), and the CLI's prompt line
 * holding none of their words (for the phone's input and the like, mayType: only words their keys put there). Else it
 * waits, a bounded time.
 */
export const KEYS_QUIET_MS = 3000;
/** How long a held typing waits before it says so (the phone's request has 20 s before it gives up itself). */
export const AUTO_WAIT_MS = 15_000;
/** The longest the phone's input is held past AUTO_WAIT_MS: then it is dropped and said, never a wait without end. */
export const PHONE_HOLD_MAX = 10 * 60_000;
/** A question off the screen this long has gone, not been redrawn: two looks of untilFree's at least. */
export const ASK_GONE_MS = 500;

/** A prompt line: Claude's "❯", Codex's "›", Gemini's "│ >"; not a menu's numbered row ("❯ 1. Yes"). */
const PROMPT = /^\s*(?:│\s*)?[❯›>](?:\s|$)/;
const MENU_ROW = /^\s*(?:│\s*)?[❯›>]\s*\d[.)]\s/;

/**
 * The words in the CLI's prompt on screen: the lowest prompt line, its typed cells only (`typed`: the row with each
 * cell drawn dim, inverse or in a colour as a space -- a placeholder, the CLI's own cursor). Undefined: no prompt line
 * seen (a shell, an unknown CLI). Claude's "❯ /…" and "❯ !…" are words whatever their colour: it colours a command and
 * its bash mode as they are typed.
 * ponytail: one prompt row only; a multi-line draft whose first line is empty reads as empty.
 */
export function promptWords(rows: ReadonlyArray<{ text: string; typed: string }>): string | undefined {
  // Not the cursor in Claude's task list under the prompt ("❯ ⏺ main").
  const shown = withoutTasks(rows.map(({ text }) => text)).length;
  const row = rows.slice(0, shown).findLast(({ text }) => PROMPT.test(text) && !MENU_ROW.test(text));
  if (row === undefined) return undefined;
  const cells = /^\s*❯\s*[/!]/.test(row.text) ? row.text : row.typed;
  return cells.replace(/^\s*(?:│\s*)?[❯›>]?/, "").replace(/│\s*$/, "").trim();
}

/** The prompt of an agent's own conversation, empty: "❯ Message @general-purpose…". */
const AGENT_PROMPT = /^\s*[❯›>]\s+Message @\S+…\s*$/;
const agentPrompt = (lines: readonly string[]): boolean => AGENT_PROMPT.test(withoutTasks(lines).findLast((line) => /^\s*[❯›>](?:\s|$)/.test(line)) ?? "");
/** Whether an agent's own conversation is in view, not the main one. */
export const agentView = (lines: readonly string[]): boolean => taskList(lines)?.main === false || agentPrompt(lines);
/** The key that brings Claude back to its main conversation's prompt (taskList), one at a time; undefined: there already. */
const mainKey = (lines: readonly string[]): { key: string; at: string } | undefined => {
  // The agent's prompt says so by itself: a screen half drawn may have no list yet.
  const main = !agentView(lines);
  const cursor = taskList(lines)?.cursor;
  if (main && !cursor) return undefined;
  // A long list scrolls under a cursor that keeps its row.
  const above = lines.findLast((line) => /^\s*↑ \d+ more\s*$/.test(line))?.trim() ?? "";
  // In view, only the list is left (its Esc). Else to its row -- ↓ from the prompt lands on it -- and Enter.
  return { key: main ? "\x1b" : cursor?.main ? "\r" : cursor ? "\x1b[A" : "\x1b[B", at: `${main}:${cursor?.row}:${above}` };
};

/** How long a key of mainGate's may take to show on a slow remote screen before it goes again. */
export const MAIN_KEY_MS = 1500;
/** After its Esc no other this long, whatever the screen: a second one, the list left already, would stop the work. As long as a phone line is held. */
export const MAIN_ESC_MS = 10 * 60_000;
/**
 * Before a line or a stop meant for the main conversation: with an agent's in view it would go to that agent (its words
 * in no chat, its Esc ending the agent), and with the cursor in the list an "x" stops one. Each look presses at most one
 * key, and true once the main prompt takes the words. One gate a session, whoever asks: two would each press.
 */
export function mainGate(press: (key: string) => void, now: () => number = Date.now): (lines: readonly string[]) => boolean {
  let last: { at: string; when: number; key: string } | undefined;
  return (lines) => {
    const next = mainKey(lines);
    if (!next) {
      last = undefined;
      return true;
    }
    if (last && (last.key === "\x1b" ? next.key === "\x1b" && now() - last.when < MAIN_ESC_MS : last.at === next.at && now() - last.when < MAIN_KEY_MS)) return false;
    last = { ...next, when: now() };
    press(next.key);
    return false;
  };
}
export const offMain = (lines: readonly string[]): boolean => mainKey(lines) !== undefined;

/** Whether the CLI's prompt on screen holds words (promptWords). No prompt line seen: false, the keys alone decide. */
export const promptHasWords = (rows: ReadonlyArray<{ text: string; typed: string }>): boolean => (promptWords(rows) ?? "") !== "";

/**
 * Whether the person is typing in the pane: a key there under KEYS_QUIET_MS ago, or their words in its prompt. With a
 * menu on screen the prompt is not what takes keys, and is not read.
 */
export const personTyping = (keyAt: number | undefined, now: number, menu: boolean, rows: ReadonlyArray<{ text: string; typed: string }>): boolean =>
  !keysQuiet(keyAt, now) || (!menu && promptHasWords(rows));

/** No key pressed in the pane (`keyAt`, its last) for KEYS_QUIET_MS: a remote screen lags a key by a round trip. */
export const keysQuiet = (keyAt: number | undefined, now: number): boolean => now - (keyAt ?? -Infinity) >= KEYS_QUIET_MS;

/** How long with no key in a pane and no prompt line seen before a draft there is let go (draftGone): a pause mid-thought, a redraw, keep it. */
export const DRAFT_FORGET_MS = 60_000;

/**
 * Whether a key pressed in a pane may leave the person's words in its prompt (mayType's `drafted`): a letter, an IME's,
 * an Enter with a modifier (a new line in it), ↑/↓ (a prompt called back), Tab, Esc (a stop Claude answers by putting
 * lines back). A plain Enter neither starts nor ends one: a completion's or a menu's leaves the words. With a question on
 * screen (`menu`) the keys answer it: none of them is a draft. A paste is counted where it is pasted.
 */
export const startsDraft = (event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; isComposing: boolean }, menu: boolean): boolean =>
  !menu && (event.isComposing || event.key === "Process" || (event.key === "Enter" ? event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
    : ["ArrowUp", "ArrowDown", "Tab", "Escape"].includes(event.key) || (event.key.length === 1 && !event.ctrlKey && !event.metaKey)));

/**
 * Whether a draft is over by a read of the prompt (`words`, promptWords): empty, with the person's keys quiet (a remote
 * screen lags them); no prompt line seen and no key for DRAFT_FORGET_MS; or, while Claude works or compacts (`working`,
 * its working line on screen), the words the line the person sent with their last key, a plain Enter (`sent`, the
 * prompt's words at it): queued, or left above a compaction, not a draft. Any other words keep it, whoever drew them:
 * a hold PHONE_HOLD_MAX ends is better than a line typed into the person's words and sent with them. ponytail: words
 * grown since the Enter (a completion it picked, or the screen behind the last keys at it) keep it too.
 */
export function draftGone(words: string | undefined, keyAt: number | undefined, now: number, sent?: string, working = false): boolean {
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  if (words !== undefined && words !== "" && working && sent !== undefined) return flat(sent).startsWith(flat(words));
  return words === "" ? keysQuiet(keyAt, now) : words === undefined && now - (keyAt ?? -Infinity) >= DRAFT_FORGET_MS;
}

/**
 * Whether automatic typing may go now: the screen asks what it asked when the typing was meant (`aimed`: "" none -- a
 * line for the prompt; else that question, as askOnScreen names it -- keys for it), no key pressed in the pane for
 * KEYS_QUIET_MS, and, while no question is up, no draft of the person's in the prompt: words on screen there only with
 * `drafted`, a key of theirs that can leave words there (startsDraft), a paste, a stop, or Lepons' own line left without
 * its Enter, since a read found the prompt empty (draftGone). Words alone are not enough: Claude draws
 * its own there (queued lines, a prompt above a compaction), and a line held on them waited minutes for nobody. A
 * question come up since, or gone, holds it: its keys, and an Enter above all, would answer what nobody saw.
 */
export const mayType = (state: { ask: string; aimed: string; keyAt: number | undefined; now: number; rows: ReadonlyArray<{ text: string; typed: string }>; drafted: boolean }): boolean =>
  state.ask === state.aimed && keysQuiet(state.keyAt, state.now) && (state.ask !== "" || !(state.drafted && promptHasWords(state.rows)));

/** Claude Code's mark while a prompt is stashed (Ctrl+S), at the right end of its row above or below the prompt. */
const STASHED = /(?:^|·|\s{2})\s*draft stashed\s*$/;
export const draftStashed = (rows: ReadonlyArray<{ text: string }>): boolean => rows.some(({ text }) => STASHED.test(text));

/**
 * The keys that put the person's draft aside so a phone line can go in, and those that bring it back (tried on Claude
 * Code 2.1.358, Codex 0.180.0). Claude's stash comes back by itself once a line is sent, except one starting with "/" or
 * "!"; a second stash drops the first, so none while one is there. Codex cuts and pastes one line: a draft with anything
 * on the row under it stays, and the phone's line waits as before. Any other CLI: undefined, likewise.
 */
export function asideKeys(agent: string | undefined, rows: ReadonlyArray<{ text: string }>): { away: string; back: string } | undefined {
  if (agent === "claude") return draftStashed(rows) ? undefined : { away: "\x13", back: "\x13" };
  if (agent !== "codex") return undefined;
  const at = rows.findLastIndex(({ text }) => PROMPT.test(text) && !MENU_ROW.test(text));
  // Codex draws a line under its prompt: a blank row with that line further down is the draft's own second line.
  const under = rows.slice(at + 1, at + 9).map(({ text }) => text.trim());
  return at >= 0 && (/^─+$/.test(under[0] ?? "") || ((under[0] ?? "") === "" && !under.some((text) => /^─{10,}$/.test(text)))) ? { away: "\x05\x15", back: "\x19" } : undefined;
}

/**
 * Whether a draft put aside is to be brought back now ("go": press its key), later, or is back already ("gone"). Not
 * over a question, a key just pressed, no prompt on screen, or words in it -- there Claude brings its own back with that line.
 */
export const asideStep = (state: { claude: boolean; ready: boolean; menu: boolean; keyAt: number | undefined; now: number; rows: ReadonlyArray<{ text: string; typed: string }> }): "go" | "wait" | "gone" =>
  !state.ready || state.menu ? "wait"
    : state.claude && !draftStashed(state.rows) ? "gone"
      : !keysQuiet(state.keyAt, state.now) || promptWords(state.rows) !== "" ? "wait" : "go";

/**
 * Whether a Claude cut off from lepons may be restarted now (main.ts restartWhenIdle): up, not at work, no question on
 * screen, nobody typing (keys, or words left in its prompt or the chat's composer: `draft`), no phone line waiting to
 * go in, no subagent running.
 */
export const mayRestart = (state: { ready: boolean; working: boolean; menu: boolean; keyAt: number | undefined; now: number; rows: ReadonlyArray<{ text: string; typed: string }>; draft: boolean; phoneWaiting: boolean; subs: number }): boolean =>
  state.ready && !state.working && !state.menu && !personTyping(state.keyAt, state.now, false, state.rows) && !state.draft && !state.phoneWaiting && state.subs === 0;

/**
 * `io.type()` now, or once nobody is typing (`io.typing`) within `ms`; past it `io.held()` instead (a note with 다시
 * 시도); nothing once `io.gone()` says what it was for went meanwhile.
 */
export async function typeWhenFree(
  io: { typing(): boolean; gone(): boolean; type(): void; held(): void },
  ms = AUTO_WAIT_MS,
  sleep?: (ms: number) => Promise<void>,
  now?: () => number,
): Promise<"go" | "gone" | "late"> {
  const step = await untilFree(() => (io.gone() ? "gone" : io.typing() ? "wait" : "go"), ms, sleep, now);
  if (step === "go") io.type();
  if (step === "late") io.held();
  return step;
}

/**
 * One look for the phone's input: "gone" once the session it was sent to is no more (`sent`, that session's instance;
 * `now`, the one under its key now -- a session closed and one opened again in the folder are not the same, a
 * reconnect or a restart keeps it), once the question it was meant for has been off the screen ASK_GONE_MS (`askOff`),
 * or once the PC's note dropped it (`drop`); else "go" when it is the oldest waiting there, the session takes typing,
 * and mayType says so.
 */
export const phoneStep = (state: { sent: number; now: number; first: boolean; ready: boolean; may: boolean; askOff?: number; drop?: boolean }): "go" | "wait" | "gone" =>
  state.sent !== state.now || state.drop || (state.askOff ?? 0) >= ASK_GONE_MS ? "gone" : state.first && state.ready && state.may ? "go" : "wait";

/**
 * The phone's input, a person's own send there, held for the person at the PC: typed as soon as `io.step` says go; past
 * `ms` the phone is told it is kept (`io.queued`) and it waits on, `max` at most: dropped and said (`io.dropped`, "late"),
 * as when `io.step` says gone ("gone").
 */
export async function phoneInput(
  io: { step(): "go" | "wait" | "gone"; type(): void; queued(): void; dropped(why: "gone" | "late"): void },
  ms = AUTO_WAIT_MS,
  sleep?: (ms: number) => Promise<void>,
  now?: () => number,
  max = PHONE_HOLD_MAX,
): Promise<"go" | "gone"> {
  let step = await untilFree(io.step, ms, sleep, now);
  if (step === "late") {
    io.queued();
    step = await untilFree(io.step, max, sleep, now);
  }
  if (step === "go") io.type();
  else io.dropped(step);
  return step === "go" ? "go" : "gone";
}

/**
 * The phone's input through its session's line (`waits`, ids oldest first, the key gone with the last): `io.run` it
 * (phoneInput), then, however it ended -- an error is "gone" -- `io.reply` main and `io.settle` (its note off, the pause
 * before the next), and only then off the line, so the next waits for all of it.
 */
export async function phoneLine(
  waits: Map<string, string[]>,
  key: string,
  id: string,
  io: { run(): Promise<"go" | "gone">; reply(end: "go" | "gone"): void; settle(end: "go" | "gone"): unknown },
): Promise<"go" | "gone"> {
  waits.set(key, [...waits.get(key) ?? [], id]);
  const end = await io.run().catch(() => "gone" as const);
  try {
    io.reply(end);
    await io.settle(end);
  } finally {
    const left = waits.get(key)?.filter((one) => one !== id) ?? [];
    if (left.length) waits.set(key, left);
    else waits.delete(key);
  }
  return end;
}

/**
 * Looks at `step` now and every `every` ms after until it says "go" or "gone", or `ms` has passed ("late").
 */
export async function untilFree(
  step: () => "go" | "wait" | "gone",
  ms: number,
  sleep: (ms: number) => Promise<void> = (wait) => new Promise((done) => setTimeout(done, wait)),
  now: () => number = Date.now,
  every = 250,
): Promise<"go" | "gone" | "late"> {
  const until = now() + ms;
  for (;;) {
    const at = step();
    if (at !== "wait") return at;
    if (now() >= until) return "late";
    await sleep(every);
  }
}
