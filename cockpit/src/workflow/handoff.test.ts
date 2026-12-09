import { test } from "node:test";
import assert from "node:assert/strict";

import { handoffFile, handoffPrompt, handoffSource, keepLeft, openedStamp } from "./handoff.ts";
import { dictionaries, inEnglish, t } from "../i18n/i18n.ts";

test("a handoff is one short line: the last three asks, the last word and the files by their names", () => {
  const text = handoffPrompt({
    title: "Login fix",
    events: [
      { kind: "prompt", at: 1, text: "fix the\nlogin" },
      { kind: "action", at: 2, text: "Edit", paths: ["C:\\work\\app\\src\\login.ts", "/elsewhere/x.ts"] },
      { kind: "note", at: 3, text: `Fixed the redirect. ${"n".repeat(400)}` },
      { kind: "action", at: 4, text: "Edit", paths: ["C:/work/app/src/login.ts"] },
      ...Array.from({ length: 6 }, (_, i) => ({ kind: "prompt" as const, at: 10 + i, text: `ask ${i} ${"a".repeat(300)}` })),
    ],
  }, "Claude", t)!;
  assert.ok(!text.includes("\n"));
  assert.ok(text.includes("Claude"));
  assert.ok(text.includes("Fixed the redirect."));
  assert.ok(text.includes("login.ts, x.ts"), "names only, each once");
  assert.ok(!text.includes("src/login.ts") && !text.includes("login.ts, x.ts, login.ts"));
  assert.ok(text.includes("ask 5") && text.includes("ask 3") && !text.includes("ask 2"), "only the last three asks");
  assert.ok(!text.includes("a".repeat(160)), "an ask is clipped");
  assert.ok(!text.includes("n".repeat(310)), "the last word is clipped");
  assert.ok(text.length < 1000, `short: ${text.length}`);
});

test("many files are capped", () => {
  const text = handoffPrompt({
    events: [
      { kind: "prompt", at: 1, text: "rename" },
      { kind: "action", at: 2, text: "Edit", paths: Array.from({ length: 30 }, (_, i) => `/r/f${i}.ts`) },
    ],
  }, "Codex", t)!;
  assert.ok(text.includes("f29.ts") && text.includes("f20.ts") && !text.includes("f19.ts"));
});

test("a conversation with nothing asked or done has nothing to hand over", () => {
  assert.equal(handoffPrompt({ events: [{ kind: "note", at: 1, text: "hello" }] }, "Codex", t), undefined);
});

test("an ask that was itself a handoff, in any language, is not handed on again", () => {
  const earlier = [
    // As typed by an older Lepons, the long intro.
    `Codex에서 이 폴더로 하던 작업을 이어서 맡아 주세요. 지금까지의 요약이에요. / 사용자 요청(오래된 순): (1) 로그인 고쳐 줘`,
    handoffPrompt({ events: [{ kind: "prompt", at: 1, text: "x" }] }, "Claude", t)!,
    inEnglish(() => handoffPrompt({ events: [{ kind: "prompt", at: 1, text: "x" }] }, "Claude", t)!),
    handoffPrompt({ events: [{ kind: "prompt", at: 1, text: "x" }] }, "Codex", t, 0)!,
  ];
  const zh = dictionaries.zh["handoff.intro"]!.replace("{agent}", "Codex");
  const text = handoffPrompt({
    events: [
      ...[...earlier, zh].map((said, i) => ({ kind: "prompt" as const, at: i, text: said })),
      { kind: "note", at: 20, text: "Done the login." },
      { kind: "action", at: 21, text: "Edit", paths: ["/r/login.ts"] },
    ],
  }, "Codex", t)!;
  assert.ok(!text.includes("(1)"), `no nested asks: ${text}`);
  assert.ok(text.includes("Done the login.") && text.includes("login.ts"), "the work done on a handed-over ask still goes");
});

test("handing back hands over only what was done since the switch", () => {
  const workflow = {
    events: [
      { kind: "prompt" as const, at: 100, text: "old ask" },
      { kind: "note" as const, at: 110, text: "old note" },
      { kind: "action" as const, at: 120, text: "Edit", paths: ["/r/old.ts"] },
      { kind: "prompt" as const, at: 200, text: "new ask" },
      { kind: "note" as const, at: 210, text: "new note" },
      { kind: "action" as const, at: 220, text: "Edit", paths: ["/r/new.ts"] },
    ],
  };
  const text = handoffPrompt(workflow, "Codex", t, 200)!;
  assert.ok(text.includes("new ask") && text.includes("new note") && text.includes("new.ts"));
  assert.ok(!text.includes("old"), text);
  assert.ok(text.startsWith(t("handoff.back", { agent: "Codex" })), "said as what happened meanwhile");
  assert.equal(handoffPrompt(workflow, "Codex", t, 300), undefined, "nothing since: nothing to say");
});

test("the file carries every ask whole, the last answers, the steps and whole paths; the line only points to it", () => {
  const workflow = {
    title: "Login fix",
    events: [
      { kind: "prompt" as const, at: 1, text: dictionaries.ko["handoff.intro"]!.replace("{agent}", "Codex") },
      ...Array.from({ length: 6 }, (_, i) => ({ kind: "prompt" as const, at: 10 + i, text: `ask ${i}\nsecond line ${"a".repeat(300)}` })),
      { kind: "action" as const, at: 20, text: "npm test", paths: ["C:/work/app/src/login.ts"] },
      { kind: "note" as const, at: 21, text: "Fixed the redirect." },
    ],
  };
  const file = handoffFile(workflow, "Claude", t)!;
  assert.ok(file.startsWith("# ") && file.includes("Login fix"));
  assert.ok(file.includes("ask 0") && file.includes("ask 5") && file.includes("a".repeat(300)), "every ask, unclipped");
  assert.ok(file.includes("\n   second line"), "an ask's own lines stay under it");
  assert.ok(file.includes("1. ask 0"), "the earlier handoff is no ask");
  assert.ok(file.includes("Fixed the redirect.") && file.includes("- npm test") && file.includes("- C:/work/app/src/login.ts"));
  const line = handoffPrompt(workflow, "Claude", t, undefined, ".lepons/handoff.md")!;
  assert.ok(!line.includes("\n") && line.includes(".lepons/handoff.md") && !line.includes("ask 5"));
  // The file itself, pasted back as an ask by a later move, is no ask either.
  const again = handoffFile({ events: [{ kind: "prompt", at: 1, text: file }, { kind: "prompt", at: 2, text: "next" }] }, "Codex", t)!;
  assert.ok(!again.includes("1. # ") && again.includes("1. next"));
});

test("a handoff sums up the AI that ran, never the PC's default: that one's newest record may be months old", () => {
  // A Codex PC where Claude ran and hit its limit: the window names Claude, whatever main remembers.
  assert.equal(handoffSource("claude", undefined), "claude");
  assert.equal(handoffSource("claude", "codex"), "claude");
  // Nothing named: what main launched there.
  assert.equal(handoffSource(undefined, "claude"), "claude");
  // Neither known: no summary at all (the window says it starts fresh), not the PC default's old talk.
  assert.equal(handoffSource(undefined, undefined), undefined);
  assert.equal(handoffSource("shell", "shell"), undefined);
  assert.equal(handoffSource("rm -rf", undefined), undefined);
});

test("a conversation left is gone back to only when this session wrote it: never the folder's months-old one", () => {
  const opened = Date.parse("2026-12-07T10:00:00Z");
  // Codex opened and left before it wrote a word: its newest record is months old.
  assert.equal(keepLeft(Date.parse("2026-09-01T10:00:00Z"), opened), false);
  assert.equal(keepLeft(opened + 60_000, opened), true);
  // A remote clock running a minute behind still counts; ten minutes before the open does not.
  assert.equal(keepLeft(opened - 60_000, opened), true);
  assert.equal(keepLeft(opened - 10 * 60_000, opened), false);
  // Either time unknown: a summary, never a guess.
  assert.equal(keepLeft(undefined, opened), false);
  assert.equal(keepLeft(opened, undefined), false);
});

test("an AI attached to again after a restart keeps its running conversation; one started now counts from now", () => {
  const now = Date.parse("2026-12-07T10:00:00Z");
  const before = Date.parse("2026-12-07T09:30:00Z");
  // Reattached to Claude still at work in tmux: what it wrote before the restart is this session's.
  const reattached = openedStamp(undefined, "claude", true, now);
  assert.equal(keepLeft(before, reattached.at), true);
  // Started now (Codex opened and left at once): its months-old record is not.
  const started = openedStamp(undefined, "codex", false, now);
  assert.equal(keepLeft(Date.parse("2026-09-01T10:00:00Z"), started.at), false);
  // A reconnect of the same AI keeps the first stamp; another AI gets its own.
  assert.equal(openedStamp(started, "codex", false, now + 60_000), started);
  assert.deepEqual(openedStamp(started, "claude", false, now + 60_000), { agent: "claude", at: now + 60_000 });
});
