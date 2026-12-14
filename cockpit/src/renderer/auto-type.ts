/**
 * Typing Lepons does into a person's session by itself -- a handoff, the phone's input, a chat line that waited, 자리
 * 비움 기본 답 -- goes in only while nobody is typing there: no key pressed in that pane for KEYS_QUIET_MS (real
 * keydowns, counted apart from main's lastInputAt, which Lepons' own pastes reach too), and the CLI's prompt line
 * holding none of their words. Else it waits, a bounded time.
 */
export const KEYS_QUIET_MS = 3000;
/** How long a held typing waits before it says so (the phone's request has 20 s before it gives up itself). */
export const AUTO_WAIT_MS = 15_000;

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
  const row = rows.findLast(({ text }) => PROMPT.test(text) && !MENU_ROW.test(text));
  if (row === undefined) return undefined;
  const cells = /^\s*❯\s*[/!]/.test(row.text) ? row.text : row.typed;
  return cells.replace(/^\s*(?:│\s*)?[❯›>]?/, "").replace(/│\s*$/, "").trim();
}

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

/**
 * Whether automatic typing may go now: the screen asks what it asked when the typing was meant (`aimed`: "" none -- a
 * line for the prompt; else that question, as askOnScreen names it -- keys for it), and nobody is typing (personTyping,
 * the prompt read only while no question is up). A question come up since, or gone, holds it: its keys, and an Enter
 * above all, would answer what nobody saw.
 */
export const mayType = (state: { ask: string; aimed: string; keyAt: number | undefined; now: number; rows: ReadonlyArray<{ text: string; typed: string }> }): boolean =>
  state.ask === state.aimed && !personTyping(state.keyAt, state.now, state.ask !== "", state.rows);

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
 * reconnect or a restart keeps it), else "go" when it is the oldest waiting there, the session takes typing, and
 * mayType says so.
 */
export const phoneStep = (state: { sent: number; now: number; first: boolean; ready: boolean; may: boolean }): "go" | "wait" | "gone" =>
  state.sent !== state.now ? "gone" : state.first && state.ready && state.may ? "go" : "wait";

/**
 * The phone's input, a person's own send there, held for the person at the PC: typed as soon as `io.step` says go; past
 * `ms` the phone is told it is kept (`io.queued`) and it goes on waiting, with no end but its session's (`io.dropped`).
 */
export async function phoneInput(
  io: { step(): "go" | "wait" | "gone"; type(): void; queued(): void; dropped(): void },
  ms = AUTO_WAIT_MS,
  sleep?: (ms: number) => Promise<void>,
  now?: () => number,
): Promise<"go" | "gone"> {
  let step = await untilFree(io.step, ms, sleep, now);
  if (step === "late") {
    io.queued();
    step = await untilFree(io.step, Infinity, sleep, now);
  }
  if (step === "go") io.type();
  else io.dropped();
  return step === "go" ? "go" : "gone";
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
