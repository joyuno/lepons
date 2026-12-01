import { test } from "node:test";
import assert from "node:assert/strict";

import { KEYS_QUIET_MS, mayType, personTyping, phoneInput, phoneStep, promptHasWords, typeWhenFree, untilFree } from "./auto-type.ts";

/** Rows as the screen shows them; `typed` defaults to the text (every cell plain). */
const rows = (...lines: Array<string | [string, string]>) => lines.map((line) => (typeof line === "string" ? { text: line, typed: line } : { text: line[0], typed: line[1] }));
const claude = (prompt: string | [string, string]) => rows("● Done.", "", "─".repeat(40), prompt, "─".repeat(40), "  ? for shortcuts");

test("the prompt holds words only when the person's own (plain) cells sit after its mark", () => {
  assert.equal(promptHasWords(claude("❯ ")), false, "Claude, empty");
  assert.equal(promptHasWords(claude("❯ fix the bug")), true, "Claude, typed");
  assert.equal(promptHasWords(claude(['❯ Try "write a test"', "❯                 "])), false, "a placeholder is drawn grey or dim: not typed");
  assert.equal(promptHasWords(claude(["❯ 고쳐 줘", "  고쳐 줘"])), true, "the mark itself in a colour");
  assert.equal(promptHasWords(rows(["› Ask Codex to do anything", "›                         "])), false, "Codex's dim placeholder");
  assert.equal(promptHasWords(rows("› make it faster", "", "  ? for shortcuts")), true, "Codex, typed");
  assert.equal(promptHasWords(rows("│ >   Type your message │", ["│ >   Type your message │", "│ >                     │"])), false, "Gemini's placeholder in its box");
  assert.equal(promptHasWords(rows("│ > hello │")), true, "Gemini, typed");
  assert.equal(promptHasWords(claude(["❯ /mod", "❯     "])), true, "Claude colours a command as it is typed: still words");
  assert.equal(promptHasWords(claude(["❯ !ls", "❯    "])), true, "and its bash mode");
});

test("an older prompt in the talk above, a menu's rows, or a shell are no prompt with words", () => {
  assert.equal(promptHasWords(rows("❯ an old prompt in the talk", "● answer", "─".repeat(40), "❯ ", "─".repeat(40))), false, "the lowest prompt line is the one taking keys");
  assert.equal(promptHasWords(rows("Do you want to proceed?", "❯ 1. Yes", "  2. No")), false, "a menu row");
  assert.equal(promptHasWords(rows("PS C:\\work> git status")), false, "a shell: no prompt read, the keys alone decide");
});

test("the person is typing: a key within KEYS_QUIET_MS, or their words in the prompt while no menu is up", () => {
  const empty = claude("❯ ");
  const typed = claude("❯ half a sentence");
  assert.equal(personTyping(undefined, 10_000, false, empty), false, "never pressed a key, prompt empty");
  assert.equal(personTyping(10_000 - KEYS_QUIET_MS + 1, 10_000, false, empty), true, "a key just now");
  assert.equal(personTyping(10_000 - KEYS_QUIET_MS, 10_000, false, empty), false, "quiet long enough");
  assert.equal(personTyping(undefined, 10_000, false, typed), true, "words left in the prompt, hands off the keys");
  assert.equal(personTyping(undefined, 10_000, true, typed), false, "a menu up: the prompt under it takes no keys");
  assert.equal(personTyping(9_000, 10_000, true, empty), true, "a menu up, a key just now: still typing");
});

test("automatic typing goes only over the screen it was meant for: never onto a question come up since", () => {
  const empty = claude("❯ ");
  const quiet = { keyAt: undefined, now: 10_000, rows: empty };
  assert.equal(mayType({ ...quiet, ask: "", aimed: "" }), true, "a line for an empty prompt");
  assert.equal(mayType({ ...quiet, ask: "Yes|No", aimed: "" }), false, "a permission menu came up while it waited: its Enter would say yes");
  assert.equal(mayType({ ...quiet, ask: "Yes|No", aimed: "Yes|No" }), true, "keys for the menu that was there, still there");
  assert.equal(mayType({ ...quiet, ask: "Red|Blue", aimed: "Yes|No" }), false, "another question now");
  assert.equal(mayType({ ...quiet, ask: "", aimed: "Yes|No" }), false, "its question gone: the keys would reach the prompt");
  assert.equal(mayType({ ...quiet, ask: "", aimed: "", rows: claude("❯ half") }), false, "words in the prompt");
  assert.equal(mayType({ ...quiet, ask: "Yes|No", aimed: "Yes|No", keyAt: 9_000 }), false, "a key just now");
});

test("typeWhenFree types at once or as the person stops, else holds back with a note; nothing once it is gone", async () => {
  let clock = 0;
  const sleep = async (ms: number) => void (clock += ms);
  const now = () => clock;
  const run = async (typing: () => boolean, gone = () => false) => {
    const done: string[] = [];
    const step = await typeWhenFree({ typing, gone, type: () => void done.push("typed"), held: () => void done.push("note") }, 1000, sleep, now);
    return [step, ...done];
  };
  assert.deepEqual(await run(() => false), ["go", "typed"]);
  clock = 0;
  assert.deepEqual(await run(() => clock < 500), ["go", "typed"], "typed once the person stopped");
  clock = 0;
  assert.deepEqual(await run(() => true), ["late", "note"], "still typing past the wait: a note, never their line");
  assert.deepEqual(await run(() => true, () => true), ["gone"]);
});

test("the phone's input goes in as soon as it may, is kept past the wait, and is dropped only with its session", async () => {
  let clock = 0;
  const sleep = async (ms: number) => void (clock += ms);
  const now = () => clock;
  const run = async (steps: Array<"go" | "wait" | "gone">) => {
    clock = 0;
    const said: string[] = [];
    const end = await phoneInput({ step: () => steps.shift() ?? "wait", type: () => void said.push(`typed@${clock}`), queued: () => void said.push(`queued@${clock}`), dropped: () => void said.push("dropped") }, 1000, sleep, now);
    return [end, ...said];
  };
  assert.deepEqual(await run(["go"]), ["go", "typed@0"]);
  assert.deepEqual(await run(["wait", "wait", "go"]), ["go", "typed@500"]);
  const kept: Array<"go" | "wait" | "gone"> = [...Array(5).fill("wait"), "wait", "wait", "go"];
  assert.deepEqual(await run(kept), ["go", "queued@1000", "typed@1500"], "kept past the wait, typed later all the same");
  assert.deepEqual(await run([...Array(6).fill("wait"), "gone"]), ["gone", "queued@1000", "dropped"], "its session closed for good: said so");
});

test("the phone's input is bound to the session it was sent to: kept through a reconnect, never typed into a later one", async () => {
  const look = { sent: 1, now: 1, first: true, ready: true, may: true };
  assert.equal(phoneStep(look), "go");
  assert.equal(phoneStep({ ...look, ready: false }), "wait", "reconnecting or restarting: kept");
  assert.equal(phoneStep({ ...look, may: false }), "wait", "someone typing, or a question it was not meant for");
  assert.equal(phoneStep({ ...look, first: false }), "wait", "an older one goes first");
  assert.equal(phoneStep({ ...look, now: 2 }), "gone", "closed (forgotten), however it was closed");
  assert.equal(phoneStep({ ...look, now: 2, ready: true, may: true }), "gone", "a new session in the same folder, ready and empty: still not its own");
  // Through phoneInput: a reconnect, then typed; a close meanwhile, dropped and said, never typed.
  let clock = 0;
  const sleep = async (ms: number) => void (clock += ms);
  const run = async (looks: Array<Partial<typeof look>>) => {
    clock = 0;
    const said: string[] = [];
    const end = await phoneInput({ step: () => phoneStep({ ...look, ...(looks.shift() ?? {}) }), type: () => void said.push("typed"), queued: () => void said.push("queued"), dropped: () => void said.push("dropped") }, 1000, sleep, () => clock);
    return [end, ...said];
  };
  assert.deepEqual(await run([{ ready: false }, { ready: false }, {}]), ["go", "typed"], "back after a reconnect: delivered");
  assert.deepEqual(await run([{ may: false }, { ready: false }, { now: 2 }]), ["gone", "dropped"], "closed while it waited");
  assert.deepEqual(await run([...Array(5).fill({ may: false }), { ready: false }, { now: 2 }]), ["gone", "queued", "dropped"], "closed after the phone was told it is kept: dropped and said, never typed");
});

test("untilFree looks at once, then again until go or gone, and is late past its time", async () => {
  let clock = 0;
  const sleep = async (ms: number) => void (clock += ms);
  const now = () => clock;
  assert.equal(await untilFree(() => "go", 1000, sleep, now), "go");
  assert.equal(clock, 0, "no wait when free at once");
  const steps: Array<"go" | "wait" | "gone"> = ["wait", "wait", "go"];
  assert.equal(await untilFree(() => steps.shift()!, 1000, sleep, now), "go");
  assert.equal(clock, 500, "two waits of 250 ms");
  clock = 0;
  assert.equal(await untilFree(() => "wait", 1000, sleep, now), "late");
  assert.equal(clock, 1000);
  assert.equal(await untilFree(() => "gone", 1000, sleep, now), "gone");
});
