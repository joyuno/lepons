import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { asideKeys, asideStep, ASK_GONE_MS, DRAFT_FORGET_MS, draftGone, KEYS_QUIET_MS, keysQuiet, MAIN_ESC_MS, mainGate, mayRestart, mayType, offMain, personTyping, PHONE_HOLD_MAX, phoneInput, phoneLine, phoneStep, promptHasWords, promptWords, startsDraft, typeWhenFree, untilFree } from "./auto-type.ts";

/** Rows as the screen shows them; `typed` defaults to the text (every cell plain). */
const rows = (...lines: Array<string | [string, string]>) => lines.map((line) => (typeof line === "string" ? { text: line, typed: line } : { text: line[0], typed: line[1] }));
const claude = (prompt: string | [string, string]) => rows("● Done.", "", "─".repeat(40), prompt, "─".repeat(40), "  ? for shortcuts");

test("the prompt's words are its typed cells after the mark: what a stop's put-back line is read from", () => {
  assert.equal(promptWords(claude("❯ fix the bug")), "fix the bug");
  assert.equal(promptWords(claude("❯ ")), "", "empty");
  assert.equal(promptWords(claude(['❯ Try "write a test"', "❯                 "])), "", "a placeholder is no words");
  assert.equal(promptWords(claude(["❯ 고쳐 줘", "  고쳐 줘"])), "고쳐 줘", "the mark itself in a colour");
  assert.equal(promptWords(claude(["❯ /mod", "❯     "])), "/mod", "a command, coloured as typed, is its words");
  assert.equal(promptWords(rows("│ > hello │")), "hello", "Gemini's box");
  assert.equal(promptWords(rows("Do you want to proceed?", "❯ 1. Yes", "  2. No")), undefined, "a menu row is no prompt");
  assert.equal(promptWords(rows("PS C:\\work> git status")), undefined, "a shell");
});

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

test("keys are quiet in a pane once none was pressed there for KEYS_QUIET_MS", () => {
  assert.equal(keysQuiet(undefined, 5), true, "never a key");
  assert.equal(keysQuiet(1000, 1000 + KEYS_QUIET_MS), true);
  assert.equal(keysQuiet(1000, 999 + KEYS_QUIET_MS), false, "a key just now: a remote screen may not show it yet");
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
  const quiet = { keyAt: undefined, now: 10_000, rows: empty, drafted: false };
  assert.equal(mayType({ ...quiet, ask: "", aimed: "" }), true, "a line for an empty prompt");
  assert.equal(mayType({ ...quiet, ask: "Yes|No", aimed: "" }), false, "a permission menu came up while it waited: its Enter would say yes");
  assert.equal(mayType({ ...quiet, ask: "Yes|No", aimed: "Yes|No" }), true, "keys for the menu that was there, still there");
  assert.equal(mayType({ ...quiet, ask: "Red|Blue", aimed: "Yes|No" }), false, "another question now");
  assert.equal(mayType({ ...quiet, ask: "", aimed: "Yes|No" }), false, "its question gone: the keys would reach the prompt");
  assert.equal(mayType({ ...quiet, ask: "", aimed: "", rows: claude("❯ half"), drafted: true }), false, "words the person typed in the prompt");
  assert.equal(mayType({ ...quiet, ask: "", aimed: "", rows: claude("❯ half") }), true, "words no key of the person's put there: Claude's own, as it draws them");
  assert.equal(mayType({ ...quiet, ask: "Yes|No", aimed: "Yes|No", keyAt: 9_000 }), false, "a key just now");
});

test("a phone line goes in at once while Claude works or compacts and nobody is at the PC's keys, whatever its screen draws (2026-12-18: held 5 minutes)", () => {
  const nobody = { ask: "", aimed: "", keyAt: undefined, now: 3_600_000, drafted: false };
  // Claude at work with lines queued, and compacting with its prompt box away: a "❯" row with plain words is the lowest.
  const working = rows("● Reading the logs…", "✻ Working… (esc to interrupt)", "❯ 이것도 확인해 줘", "─".repeat(40), "❯ 그 다음에 테스트", "─".repeat(40), "  Press up to edit queued messages");
  const compacting = rows("❯ 아까 보낸 질문", "● Done.", "", "✻ Compacting conversation… (esc to interrupt)");
  for (const screen of [working, compacting]) {
    assert.equal(mayType({ ...nobody, rows: screen }), true);
    assert.equal(phoneStep({ sent: 1, now: 1, first: true, ready: true, may: mayType({ ...nobody, rows: screen }) }), "go");
  }
  assert.equal(mayType({ ...nobody, rows: working, keyAt: 3_600_000 - 1 }), false, "a key just pressed in that pane: held");
  assert.equal(mayType({ ...nobody, rows: working, drafted: true }), false, "the person's own draft there: held");
  assert.equal(mayType({ ...nobody, rows: claude("❯ "), drafted: true }), true, "their draft cleared: nothing to wait for");
});

/** A keydown as the pane's handler sees it. */
const press = (key: string, mods: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; isComposing?: boolean } = {}) =>
  ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, ...mods });

test("a draft starts with a key that can put words in the prompt while no question is up; only a read of it empty with the keys quiet ends it", () => {
  for (const one of [press("a"), press("ㅎ"), press("Process"), press("x", { isComposing: true }), press("Enter", { shiftKey: true }), press("Enter", { altKey: true }), press("ArrowUp"), press("ArrowDown"), press("Tab"), press("Escape")]) {
    assert.equal(startsDraft(one, false), true, JSON.stringify(one));
  }
  assert.equal(startsDraft(press("Enter"), false), false, "an Enter neither starts one nor ends it: a completion's Enter leaves the words");
  assert.equal(startsDraft(press("Backspace"), false), false);
  assert.equal(startsDraft(press("c", { ctrlKey: true }), false), false);
  for (const one of [press("1"), press("Escape"), press("ArrowDown"), press("Enter", { shiftKey: true }), press("y")]) {
    assert.equal(startsDraft(one, true), false, `${one.key} answering a question on screen`);
  }
  const now = 1_000_000;
  assert.equal(draftGone("", now - KEYS_QUIET_MS, now), true, "read empty, keys quiet");
  assert.equal(draftGone("", now - 10, now), false, "a key just now: the screen may not show it yet");
  assert.equal(draftGone("half a thought", now - 3_600_000, now), false, "words read there: kept, however long (the hold has its own end)");
  assert.equal(draftGone(undefined, now - DRAFT_FORGET_MS + 1, now), false, "no prompt line seen for a moment");
  assert.equal(draftGone(undefined, now - DRAFT_FORGET_MS, now), true, "none seen and no key for a minute");
});

test("the phone's line waits on the person's own draft -- after Shift+Enter, ↑, any key that leaves words -- and never on Claude's words after a menu's answer", () => {
  let drafted = false;
  let keyAt: number | undefined;
  let clock = 0;
  const key = (one: ReturnType<typeof press>, menu = false) => {
    keyAt = clock;
    if (startsDraft(one, menu)) drafted = true;
  };
  /** A read KEYS_QUIET_MS on, as the pane's check and mayTypeNow do; then may the phone's line go? */
  const later = (screen: ReturnType<typeof rows>) => {
    clock += KEYS_QUIET_MS + 250;
    if (draftGone(promptWords(screen), keyAt, clock)) drafted = false;
    return mayType({ ask: "", aimed: "", keyAt, now: clock, rows: screen, drafted });
  };
  const compacting = rows("❯ 아까 보낸 질문", "● Done.", "", "✻ Compacting conversation… (esc to interrupt)");
  key(press("로"));
  key(press("Enter", { shiftKey: true }));
  assert.equal(later(claude("❯ 로그 확인하고")), false, "a new line in the draft: still theirs");
  assert.equal(later(compacting), false, "and still, whatever the screen draws next");
  key(press("Enter"));
  assert.equal(later(claude("❯ ")), true, "sent: read empty, let go");
  assert.equal(later(compacting), true, "Claude compacting: typed at once");
  key(press("ArrowUp"));
  assert.equal(later(claude("❯ 지난번 프롬프트")), false, "a prompt called back with ↑");
  drafted = false;
  key(press("1"), true);
  key(press("Escape"), true);
  assert.equal(later(compacting), true, "a menu answered with 1, a question closed with Esc: no draft, no hold");
});

test("the line the person just sent, still drawn while Claude works or compacts, is no draft of theirs: the phone's line goes in at once", () => {
  let drafted = false;
  let sent: string | undefined;
  let keyAt: number | undefined;
  let clock = 0;
  /** A key in the pane, the screen at its press: a plain Enter (no question up) sends what the prompt holds. */
  const key = (one: ReturnType<typeof press>, before: ReturnType<typeof rows>) => {
    keyAt = clock;
    if (startsDraft(one, false)) {
      drafted = true;
      sent = undefined;
    } else if (one.key === "Enter") sent = promptWords(before);
  };
  const later = (screen: ReturnType<typeof rows>, working: boolean) => {
    clock += KEYS_QUIET_MS + 250;
    if (draftGone(promptWords(screen), keyAt, clock, sent, working)) drafted = false;
    return mayType({ ask: "", aimed: "", keyAt, now: clock, rows: screen, drafted });
  };
  const working = (row: string) => rows("● Reading the logs…", "✻ Working… (esc to interrupt)", "─".repeat(40), row, "─".repeat(40));
  key(press("그"), claude("❯ 그"));
  key(press("Enter"), claude("❯ 그 다음에 테스트"));
  assert.equal(later(working("❯ 그 다음에 테스트"), true), true, "queued while Claude works, drawn in its prompt row: typed at once");
  const compacting = rows("❯ 아까 보낸 질문", "● Done.", "", "✻ Compacting conversation… (esc to interrupt)");
  key(press("아"), claude("❯ 아"));
  key(press("Enter"), claude("❯ 아까 보낸 질문"));
  assert.equal(later(compacting, true), true, "the question just sent, left above a compaction: typed at once");
  key(press("로"), claude("❯ 로"));
  key(press("Enter", { shiftKey: true }), claude("❯ 로그 확인하고"));
  assert.equal(later(working("❯ 로그 확인하고"), true), false, "a draft of several lines while Claude works: held");
  key(press("@"), claude("❯ @"));
  key(press("Enter"), claude("❯ @sr"));
  assert.equal(later(working("❯ @src/cart.ts"), true), false, "an Enter that picked a completion: the words grew, a draft still");
  key(press("다"), claude("❯ 다"));
  key(press("Enter"), claude("❯ 다시 봐 줘"));
  assert.equal(later(claude("❯ 다시 봐 줘"), false), false, "still in the prompt with Claude at rest: not sent, a draft");
});

test("a line main gave up on (and gave back to the phone) is gone at its next look, never typed, even with its pane free just then", async () => {
  let clock = 0;
  let cancelled = false;
  const said: string[] = [];
  const end = await phoneInput({
    step: () => phoneStep({ sent: 1, now: 1, first: true, ready: true, may: cancelled, drop: cancelled }),
    type: () => void said.push("typed"),
    queued: () => {
      said.push("queued");
      cancelled = true;
    },
    dropped: (why) => void said.push(why),
  }, 1000, async (ms) => void (clock += ms), () => clock);
  assert.deepEqual([end, ...said], ["gone", "queued", "gone"]);
});

test("the person's draft is put aside for a phone line: Claude's stash, never over one there; Codex's cut, one line only", () => {
  const rows = (...texts: string[]) => texts.map((text) => ({ text, typed: text }));
  const line = "─".repeat(40);
  assert.deepEqual(asideKeys("claude", rows("● done", "      ◐ medium · /effort", line, "❯ half a thought", line)), { away: "\x13", back: "\x13" });
  // As Claude Code 2.1.358 draws it: above the prompt, or below it in a narrow pane. A second stash would drop the first.
  assert.equal(asideKeys("claude", rows("      ◐ medium · /effort · draft stashed", line, "❯ new words", line)), undefined);
  assert.equal(asideKeys("claude", rows(line, "❯ new words", line, "                 draft stashed")), undefined);
  // Said in the talk, it is no mark.
  assert.ok(asideKeys("claude", rows("● Your draft stashed earlier is back", line, "❯ x", line)));
  assert.deepEqual(asideKeys("codex", rows("› half a thought", "", "  ? for shortcuts")), { away: "\x05\x15", back: "\x19" });
  assert.ok(asideKeys("codex", rows(line, "› half a thought", line)));
  assert.equal(asideKeys("codex", rows("› one", "  two", "")), undefined);
  // A draft with a blank second line: Codex's own line comes only after it.
  assert.equal(asideKeys("codex", rows(line, "› one", "", "  three", line)), undefined);
  assert.equal(asideKeys("codex", rows("no prompt")), undefined);
  assert.equal(asideKeys("opencode", rows("> x", "")), undefined);
});

test("a draft put aside comes back once the prompt is free, and not a second time when Claude brought it back itself", () => {
  const now = 100_000;
  const rows = (...texts: string[]) => texts.map((text) => ({ text, typed: text }));
  const look = { claude: true, ready: true, menu: false, keyAt: undefined, now, rows: rows("  · draft stashed", "❯ ") };
  assert.equal(asideStep(look), "go");
  assert.equal(asideStep({ ...look, rows: rows("❯ half a thought") }), "gone");
  assert.equal(asideStep({ ...look, menu: true }), "wait");
  assert.equal(asideStep({ ...look, ready: false }), "wait");
  assert.equal(asideStep({ ...look, keyAt: now - 100 }), "wait");
  assert.equal(asideStep({ ...look, rows: rows("  · draft stashed", "❯ new words") }), "wait");
  assert.equal(asideStep({ ...look, claude: false, rows: rows("› ") }), "go");
  // No prompt on screen (a picker, a screen just attached): its key would go elsewhere.
  assert.equal(asideStep({ ...look, claude: false, rows: rows("  Select a model") }), "wait");
  assert.equal(asideStep({ ...look, claude: false, rows: rows("› new words") }), "wait");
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

test("the phone's input goes in as soon as it may, is kept past the wait, and is dropped with its session or past its hold", async () => {
  let clock = 0;
  const sleep = async (ms: number) => void (clock += ms);
  const now = () => clock;
  const run = async (steps: Array<"go" | "wait" | "gone">) => {
    clock = 0;
    const said: string[] = [];
    const end = await phoneInput({ step: () => steps.shift() ?? "wait", type: () => void said.push(`typed@${clock}`), queued: () => void said.push(`queued@${clock}`), dropped: (why) => void said.push(`dropped:${why}@${clock}`) }, 1000, sleep, now, 5000);
    return [end, ...said];
  };
  assert.deepEqual(await run(["go"]), ["go", "typed@0"]);
  assert.deepEqual(await run(["wait", "wait", "go"]), ["go", "typed@500"]);
  const kept: Array<"go" | "wait" | "gone"> = [...Array(5).fill("wait"), "wait", "wait", "go"];
  assert.deepEqual(await run(kept), ["go", "queued@1000", "typed@1500"], "kept past the wait, typed later all the same");
  assert.deepEqual(await run([...Array(6).fill("wait"), "gone"]), ["gone", "queued@1000", "dropped:gone@1250"], "its session closed for good: said so");
  assert.deepEqual(await run([]), ["gone", "queued@1000", "dropped:late@6000"], "held past its hold: dropped and said, never a wait without end");
  assert.equal(PHONE_HOLD_MAX, 10 * 60_000);
});

test("whatever holds the phone's line -- a put-back prompt, a question gone, a session down, a stuck line ahead -- it ends by PHONE_HOLD_MAX", async () => {
  for (const look of [{ may: false }, { ready: false }, { first: false }]) {
    let clock = 0;
    const said: string[] = [];
    const end = await phoneInput({
      step: () => phoneStep({ sent: 1, now: 1, first: true, ready: true, may: true, ...look }),
      type: () => void said.push("typed"),
      queued: () => void said.push("queued"),
      dropped: (why) => void said.push(why),
    }, 15_000, async (ms) => void (clock += ms), () => clock);
    assert.deepEqual([end, ...said], ["gone", "queued", "late"], JSON.stringify(look));
    assert.ok(clock <= 15_000 + PHONE_HOLD_MAX + 250, `${clock}`);
  }
});

test("the phone's input is bound to the session it was sent to: kept through a reconnect, never typed into a later one", async () => {
  const look = { sent: 1, now: 1, first: true, ready: true, may: true };
  assert.equal(phoneStep(look), "go");
  assert.equal(phoneStep({ ...look, ready: false }), "wait", "reconnecting or restarting: kept");
  assert.equal(phoneStep({ ...look, may: false }), "wait", "someone typing, or a question it was not meant for");
  assert.equal(phoneStep({ ...look, first: false }), "wait", "an older one goes first");
  assert.equal(phoneStep({ ...look, now: 2 }), "gone", "closed (forgotten), however it was closed");
  assert.equal(phoneStep({ ...look, now: 2, ready: true, may: true }), "gone", "a new session in the same folder, ready and empty: still not its own");
  assert.equal(phoneStep({ ...look, may: false, askOff: ASK_GONE_MS }), "gone", "the question it was meant for gone from the screen: its keys would reach the prompt");
  assert.equal(phoneStep({ ...look, may: false, askOff: ASK_GONE_MS - 1 }), "wait", "gone for a moment only: a redraw");
  assert.equal(phoneStep({ ...look, drop: true }), "gone", "버리기 on the PC's note");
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

test("a cut-off Claude is restarted only when idle, nobody at it and nothing of its own still running", () => {
  const idle = { ready: true, working: false, menu: false, keyAt: 0, now: KEYS_QUIET_MS, rows: claude("❯ "), draft: false, phoneWaiting: false, subs: 0 };
  assert.equal(mayRestart(idle), true);
  assert.equal(mayRestart({ ...idle, ready: false }), false, "not up");
  assert.equal(mayRestart({ ...idle, working: true }), false, "at work");
  assert.equal(mayRestart({ ...idle, menu: true }), false, "a question up");
  assert.equal(mayRestart({ ...idle, now: KEYS_QUIET_MS - 1 }), false, "a key just now");
  assert.equal(mayRestart({ ...idle, rows: claude("❯ half a thought") }), false, "words left in the prompt");
  assert.equal(mayRestart({ ...idle, draft: true }), false, "words, chips or an unsent line in the chat");
  assert.equal(mayRestart({ ...idle, phoneWaiting: true }), false, "a phone line waiting");
  assert.equal(mayRestart({ ...idle, subs: 1 }), false, "a subagent running");
});

test("the phone's lines go one at a time per session, and each leaves the line however it ended, an error too", async () => {
  const waits = new Map<string, string[]>();
  const said: string[] = [];
  let free!: () => void;
  const held = new Promise<void>((done) => (free = done));
  const first = phoneLine(waits, "k", "a", {
    run: async () => {
      await held;
      return "go";
    },
    reply: (end) => void said.push(`a:${end}`),
    settle: (end) => void said.push(`a settled ${end}`),
  });
  const second = phoneLine(waits, "k", "b", {
    run: async () => {
      throw new Error("a screen read failed");
    },
    reply: (end) => void said.push(`b:${end}`),
    settle: () => void said.push(`b settled with ${waits.get("k")?.join()}`),
  });
  assert.deepEqual(waits.get("k"), ["a", "b"], "oldest first");
  assert.equal(await second, "gone");
  assert.deepEqual(said, ["b:gone", "b settled with a,b"], "an error is a drop, said to main, and its line left");
  assert.deepEqual(waits.get("k"), ["a"]);
  free();
  assert.equal(await first, "go");
  assert.deepEqual(said.slice(2), ["a:go", "a settled go"]);
  assert.equal(waits.has("k"), false, "none left: the key goes too (a restart waits on it)");
});

const tasks = (name: string) => readFileSync(join(import.meta.dirname, "../phone/fixtures", `claude-358-tasks${name}.txt`), "utf8").split("\n");

test("promptWords: the cursor in Claude's task list is no draft", () => {
  assert.equal(promptWords(tasks("-cursor").map((text) => ({ text, typed: text }))), "");
});

test("mainGate: back to the main conversation, a key at a time, the Esc once", () => {
  const keys: string[] = [];
  let now = 0;
  const gate = mainGate((key) => keys.push(key), () => now);
  assert.equal(gate(tasks("")), true, "there already");
  assert.equal(gate(tasks("-agent-view-out")), false);
  assert.equal(gate(tasks("-agent-view-out")), false, "not shown yet: no second key");
  assert.deepEqual(keys, ["\x1b[B"]);
  assert.equal(gate(tasks("-agent-view")), false, "the cursor on an agent: up");
  const onMain = tasks("-agent-view").map((line) => (/◯ main/.test(line) ? "❯ ◯ main" : line.replace("❯ ⏺", "  ⏺")));
  assert.equal(gate(onMain), false);
  assert.deepEqual(keys, ["\x1b[B", "\x1b[A", "\r"]);
  assert.equal(gate(tasks("-cursor")), false, "in view, the cursor still in the list");
  now += MAIN_ESC_MS - 1;
  assert.equal(gate(tasks("-cursor")), false);
  assert.deepEqual(keys, ["\x1b[B", "\x1b[A", "\r", "\x1b"], "no second Esc on a slow screen: it would stop the work");
  assert.equal(gate(tasks("")), true);
  // The same row with its timer gone on is the same place: ↑ once.
  keys.length = 0;
  gate(tasks("-agent-view"));
  now += 500;
  gate(tasks("-agent-view").map((line) => line.replace("9s", "10s")));
  assert.deepEqual(keys, ["\x1b[A"]);
  // An agent above done meanwhile, the Esc not shown yet: still no second one.
  keys.length = 0;
  gate(tasks("-cursor"));
  gate(tasks("-cursor").flatMap((line) => (/❯ \S main/.test(line) ? ["  ⏺ main", line.replace("⏺ main", "◯ other")] : [line])));
  assert.deepEqual(keys, ["\x1b"]);
  // The agent's prompt quoted higher up is not in view.
  assert.equal(offMain(["❯ Message @general-purpose…", "● Said so.", ...tasks("")]), false);
  // A screen half drawn: no list yet, but the agent's prompt.
  const half = tasks("-agent-view-out");
  assert.equal(offMain(half.slice(0, half.findIndex((line) => /◯ main/.test(line)))), true);
});
