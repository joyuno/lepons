import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { botPreamble, leponsLine, SCHEDULED_TAG } from "../agent/bots.ts";
import { findGitBash } from "../main/allow-ssh.ts";
import { latestCodexRollout, remoteRolloutScript } from "./codex.ts";
import { heldRecord } from "./held-record.ts";
import { owns, ownsScript } from "./owner.ts";
import { latestTranscript, projectSlug, remoteTranscriptTailScript } from "./transcript.ts";

// What each side's first prompt is: a bot's is its preamble, as the scheduler and a hand-opened bot session type it.
const preamble = (slug: string) => `${botPreamble({ slug, name: slug, handle: "봇", folder: "/work/app" })} 오늘 할 일 정리`;
// Shaped after Claude Code 2.1 transcripts: hook output and a command's caveat come before the first prompt.
const claude = (prompt: string, said: string, ...more: string[]) =>
  [
    JSON.stringify({ type: "attachment", attachment: { type: "hook_success", content: "x".repeat(30_000) } }),
    JSON.stringify({ type: "user", message: { role: "user", content: "<local-command-caveat>Caveat</local-command-caveat>" }, isMeta: true }),
    JSON.stringify({ type: "user", message: { role: "user", content: prompt } }),
    ...more,
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: said }] } }),
  ].join("\n") + "\n";
/** A person asking to see what a bot was sent: the tool's output quotes the preamble, as Claude keeps it. */
const quoted = (name: string) =>
  JSON.stringify({ type: "user", message: { role: "user", content: [{ tool_use_id: "t1", type: "tool_result", content: preamble(name) }] }, toolUseResult: { stdout: preamble(name), stderr: "" } });
/** Files written in this order, each a minute newer than the one before. */
function write(dir: string, files: Array<[string, string]>): void {
  mkdirSync(dir, { recursive: true });
  files.forEach(([name, text], index) => {
    writeFileSync(join(dir, name), text);
    const at = new Date(Date.now() - (files.length - index) * 60_000);
    utimesSync(join(dir, name), at, at);
  });
}

test("in one folder a person's Claude record and each bot's read apart, whichever is newer", async () => {
  const home = mkdtempSync(join(tmpdir(), "lepons-owner-"));
  try {
    const dir = join(home, ".claude", "projects", projectSlug("/work/app"));
    write(dir, [
      ["a.jsonl", claude("로그인 버그 고쳐줘", "PERSON-OLD")],
      ["b.jsonl", claude(preamble("정리 봇"), "TIDY")],
      ["c.jsonl", claude("봇이 받은 지시 보여줘", "PERSON-NEW", quoted("정리 봇"))],
      // A whole paste keeps the text inside a tag in Claude's record, after two line breaks.
      ["d.jsonl", claude(`\n\n<pasted_content id="0851">\n${preamble('뉴스 "아침"')}\n</pasted_content id="0851">`, "NEWS")],
    ]);
    const read = (bot?: string) => latestTranscript("/work/app", home, bot);
    assert.match((await read()) ?? "", /PERSON-NEW/);
    assert.match((await read("정리 봇")) ?? "", /TIDY/);
    assert.match((await read('뉴스 "아침"')) ?? "", /NEWS/);
    assert.equal(await read("없는 봇"), undefined);

    // The person's newer than the bot's, then the bot's newer than the person's: each still gets its own.
    appendFileSync(join(dir, "a.jsonl"), JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "PERSON-LATEST" }] } }) + "\n");
    assert.match((await read()) ?? "", /PERSON-LATEST/);
    assert.match((await read("정리 봇")) ?? "", /TIDY/);

    // A bot's new file before its preamble is in reads as nobody's bot yet; once it is in, the bot's.
    writeFileSync(join(dir, "e.jsonl"), JSON.stringify({ type: "session-owner" }) + "\n");
    assert.match((await read("정리 봇")) ?? "", /TIDY/);
    appendFileSync(join(dir, "e.jsonl"), claude(preamble("정리 봇"), "TIDY-CLEARED"));
    assert.match((await read("정리 봇")) ?? "", /TIDY-CLEARED/);
    assert.match((await read()) ?? "", /PERSON-LATEST/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// Over SSH a shell runs these; the Windows runners have it with Git.
const shell = process.platform === "win32" ? findGitBash() : "bash";
test("a bot's records from before slug, under its name, stay its own, and so does a first chat after its preamble", async () => {
  const home = mkdtempSync(join(tmpdir(), "lepons-owner-"));
  try {
    const dir = join(home, ".claude", "projects", projectSlug("/work/app"));
    const bot = { slug: "아침-정리", name: "아침 정리", handle: "아침", folder: "/work/app" };
    const names = [bot.slug, bot.name];
    write(dir, [
      // The preamble before slug named the bot by its name.
      ["a.jsonl", claude('너는 "아침 정리" 봇이다. 먼저 /work/app/.lepons/bots/아침-정리.md 파일을 읽고 따른다.', "OLD")],
      ["b.jsonl", claude("로그인 버그 고쳐줘", "PERSON")],
    ]);
    const read = (owner?: string | string[]) => latestTranscript("/work/app", home, owner);
    assert.match((await read(names)) ?? "", /OLD/);
    assert.equal(await read(bot.slug), undefined, "by the slug alone the old record is no one's");
    assert.match((await read()) ?? "", /PERSON/);
    // A first chat the window hands over: the preamble first, its own text after.
    writeFileSync(join(dir, "c.jsonl"), claude(`${botPreamble(bot)} 처음 인사해 줘`, "FIRST"));
    assert.match((await read(names)) ?? "", /FIRST/);
    assert.match((await read()) ?? "", /PERSON/);
    if (shell) {
      const sh = (script: string) => spawnSync(shell, ["-c", script], { encoding: "utf8", env: { ...process.env, HOME: home.replaceAll("\\", "/"), LC_ALL: "en_US.UTF-8" } }).stdout;
      rmSync(join(dir, "c.jsonl"));
      assert.match(sh(remoteTranscriptTailScript("/work/app", names)), /OLD/);
      assert.equal(sh(remoteTranscriptTailScript("/work/app", bot.slug)), "");
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a name with quotes, $(…) and a leading - stays text in the remote script", { skip: !shell }, async () => {
  const home = mkdtempSync(join(tmpdir(), "lepons-owner-"));
  try {
    const sh = (script: string) => spawnSync(shell!, ["-c", script], { cwd: home, encoding: "utf8", env: { ...process.env, HOME: home.replaceAll("\\", "/"), LC_ALL: "en_US.UTF-8" } }).stdout;
    const name = `-e x 'a' "b" $(touch ran)`;
    write(join(home, ".claude", "projects", projectSlug("/work/app")), [
      ["a.jsonl", claude(preamble(name), "ODD")],
      ["b.jsonl", claude("로그인 버그 고쳐줘", "PERSON")],
    ]);
    assert.match(sh(remoteTranscriptTailScript("/work/app", ["slug", name])), /ODD/);
    assert.equal(sh(remoteTranscriptTailScript("/work/app", "slug")), "", "a leading - is a pattern, not grep's option");
    assert.ok(!existsSync(join(home, "ran")), "$(…) in a name never runs");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

const rollout = (cwd: string, prompt: string, said: string, ...more: string[]) =>
  [
    JSON.stringify({ timestamp: "t", type: "session_meta", payload: { cwd, source: "cli", base_instructions: { text: "x".repeat(20_000) } } }),
    JSON.stringify({ timestamp: "t", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions" }] } }),
    JSON.stringify({ timestamp: "t", type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "u1", content: [{ type: "text", text: prompt }] } } }),
    ...more,
    JSON.stringify({ timestamp: "t", type: "event_msg", payload: { type: "item_completed", item: { type: "AgentMessage", content: [{ type: "Text", text: said }] } } }),
  ].join("\n") + "\n";

const codexQuoted = (name: string) =>
  JSON.stringify({ timestamp: "t", type: "event_msg", payload: { type: "item_completed", item: { type: "CommandExecution", command: ["sh", "-c", "cat"], aggregated_output: preamble(name) } } });

test("in one folder a person's Codex rollout and a bot's read apart", async () => {
  const home = mkdtempSync(join(tmpdir(), "lepons-owner-"));
  try {
    const repo = process.platform === "win32" ? "C:\\work\\app" : "/work/app";
    write(join(home, ".codex", "sessions", "2026", "11", "24"), [
      ["rollout-a.jsonl", rollout(repo, "로그인 버그 고쳐줘", "PERSON")],
      ["rollout-b.jsonl", rollout(repo, preamble("정리 봇"), "TIDY")],
      ["rollout-c.jsonl", rollout(repo, preamble("뉴스 봇"), "NEWS")],
    ]);
    // The person's older than the bots'.
    assert.match((await latestCodexRollout(repo, home)) ?? "", /PERSON/);
    assert.match((await latestCodexRollout(repo, home, false, undefined, "정리 봇")) ?? "", /TIDY/);
    assert.match((await latestCodexRollout(repo, home, false, undefined, "뉴스 봇")) ?? "", /NEWS/);
    // Then newer, and quoting a bot's preamble in a command's output: still the person's, and the bots keep theirs.
    const day = join(home, ".codex", "sessions", "2026", "11", "24");
    writeFileSync(join(day, "rollout-d.jsonl"), rollout(repo, "봇이 받은 지시 보여줘", "PERSON-NEW", codexQuoted("정리 봇")));
    assert.match((await latestCodexRollout(repo, home)) ?? "", /PERSON-NEW/);
    assert.match((await latestCodexRollout(repo, home, false, undefined, "정리 봇")) ?? "", /TIDY/);
    assert.match((await latestCodexRollout(repo, home, false, undefined, "뉴스 봇")) ?? "", /NEWS/);
    // The plan readout reads any folder's, anyone's.
    assert.match((await latestCodexRollout("", home, true)) ?? "", /PERSON-NEW/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("on another machine the same lookups pick the same records", { skip: !shell }, async () => {
  const home = mkdtempSync(join(tmpdir(), "lepons owner-")).replaceAll("\\", "/");
  try {
    const sh = (script: string) => spawnSync(shell!, ["-c", script], { encoding: "utf8", env: { ...process.env, HOME: home, LC_ALL: "en_US.UTF-8" } }).stdout;
    const dir = `${home}/.claude/projects/${projectSlug("/work/app")}`;
    write(dir, [
      ["a.jsonl", claude(preamble("정리 봇"), "TIDY")],
      ["b.jsonl", claude("봇이 받은 지시 보여줘", "PERSON", quoted("정리 봇"))],
      ["c.jsonl", claude(`\n\n<pasted_content id="3d2d">\n${preamble("뉴스 봇")}\n</pasted_content id="3d2d">`, "NEWS")],
    ]);
    assert.match(sh(remoteTranscriptTailScript("/work/app")), /PERSON/);
    assert.match(sh(remoteTranscriptTailScript("/work/app", "정리 봇")), /TIDY/);
    assert.match(sh(remoteTranscriptTailScript("/work/app", "뉴스 봇")), /NEWS/);
    assert.equal(sh(remoteTranscriptTailScript("/work/app", "없는 봇")), "");

    const held = async (bot?: string) => { const got = await heldRecord(dir, bot)(1_000_000, async (script) => sh(script)); return typeof got === "object" ? got : undefined; };
    assert.match((await held())?.text ?? "", /PERSON/);
    assert.match((await held("정리 봇"))?.text ?? "", /TIDY/);

    write(`${home}/.codex/sessions/2026/11/24`, [
      ["rollout-a.jsonl", rollout("/work/app", preamble("정리 봇"), "TIDY")],
      ["rollout-b.jsonl", rollout("/work/app", "봇이 받은 지시 보여줘", "PERSON", codexQuoted("정리 봇"))],
      ["rollout-c.jsonl", rollout("/work/app", preamble("뉴스 봇"), "NEWS")],
    ]);
    assert.match(sh(remoteRolloutScript("/work/app")), /PERSON/);
    assert.match(sh(remoteRolloutScript("/work/app", "정리 봇")), /TIDY/);
    assert.doesNotMatch(sh(remoteRolloutScript("/work/app", "정리 봇")), /NEWS|PERSON/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("over SSH a night of bot runs does not hide an idle person's record", { skip: !shell }, async () => {
  const home = mkdtempSync(join(tmpdir(), "lepons owner-")).replaceAll("\\", "/");
  try {
    const sh = (script: string) => spawnSync(shell!, ["-c", script], { encoding: "utf8", env: { ...process.env, HOME: home, LC_ALL: "en_US.UTF-8" } }).stdout;
    write(`${home}/.claude/projects/${projectSlug("/work/app")}`, [
      ["person.jsonl", claude("로그인 버그 고쳐줘", "PERSON")],
      ...Array.from({ length: 12 }, (_, index): [string, string] => [`bot-${index}.jsonl`, claude(preamble("정리 봇"), `TIDY-${index}`)]),
    ]);
    assert.match(sh(remoteTranscriptTailScript("/work/app")), /PERSON/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a scheduled run that opened the bot's session is the bot's: its tagged line first, the preamble after", async () => {
  const home = mkdtempSync(join(tmpdir(), "lepons owner-"));
  try {
    const bot = { slug: "정리-봇", name: "정리 봇", handle: "정리", folder: "/work/app" };
    // As the scheduler types it into a session it opened: the tag leads, the preamble follows the instructions.
    const run = `${leponsLine(SCHEDULED_TAG, '어제 "PR"을 본다')} ${botPreamble(bot)}`;
    const dir = join(home, ".claude", "projects", projectSlug("/work/app"));
    write(dir, [
      ["a.jsonl", claude(run, "TIDY")],
      ["b.jsonl", claude("로그인 버그 고쳐줘", "PERSON")],
      // A tagged line with no preamble after it (a later run in an open session, a room message) names no bot.
      ["c.jsonl", claude(leponsLine(SCHEDULED_TAG, "어제 PR을 본다"), "UNNAMED")],
    ]);
    assert.match((await latestTranscript("/work/app", home, bot.slug)) ?? "", /TIDY/);
    assert.equal(await latestTranscript("/work/app", home, "다른 봇"), undefined);
    assert.match((await latestTranscript("/work/app", home)) ?? "", /UNNAMED/);
    const repo = process.platform === "win32" ? "C:\\work\\app" : "/work/app";
    write(join(home, ".codex", "sessions", "2026", "11", "24"), [
      ["rollout-a.jsonl", rollout(repo, run, "TIDY")],
      ["rollout-b.jsonl", rollout(repo, "로그인 버그 고쳐줘", "PERSON")],
    ]);
    assert.match((await latestCodexRollout(repo, home, false, undefined, bot.slug)) ?? "", /TIDY/);
    assert.match((await latestCodexRollout(repo, home)) ?? "", /PERSON/);
    if (shell) {
      const unix = home.replaceAll("\\", "/");
      const sh = (script: string) => spawnSync(shell, ["-c", script], { encoding: "utf8", env: { ...process.env, HOME: unix, LC_ALL: "en_US.UTF-8" } }).stdout;
      rmSync(join(dir, "c.jsonl"));
      assert.match(sh(remoteTranscriptTailScript("/work/app", bot.slug)), /TIDY/);
      assert.match(sh(remoteTranscriptTailScript("/work/app")), /PERSON/);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("only the first Lepons-line prompt names a bot, by the preamble that closes it; one quoted inside names no one", async () => {
  const home = mkdtempSync(join(tmpdir(), "lepons owner-"));
  try {
    const tidy = botPreamble({ slug: "정리", name: "정리", handle: "정리", folder: "/work/app" });
    const lead = botPreamble({ slug: "총괄", name: "총괄", handle: "총괄", folder: "/work/app" });
    const review = botPreamble({ slug: "리뷰", name: "리뷰", handle: "리뷰", folder: "/work/app" });
    const user = (prompt: string) => JSON.stringify({ type: "user", message: { role: "user", content: prompt } });
    const records: Record<string, string[]> = {
      // The room's message opened 총괄's session: it quotes 정리's preamble, and 총괄's own closes it.
      quoting: [user(`${leponsLine("지휘실", `정리에게: ${tidy}`)} ${lead}`)],
      // A person's record whose first tagged line quotes a preamble inside it.
      inside: [user("로그인 버그 고쳐줘"), user(leponsLine("@정리 답", `${tidy} 이렇게 받았어`))],
      // A later tagged line with a preamble at its end claims nothing.
      later: [user("로그인 버그 고쳐줘"), user(leponsLine("@정리 답", "안녕")), user(`${leponsLine(SCHEDULED_TAG, "정리")} ${tidy}`)],
      // A long run text Claude kept as a paste, closed as Claude 2.1 closes one.
      pasted: [user(`\n\n<pasted_content id="ab12">\n${leponsLine(SCHEDULED_TAG, "긴 지시")} ${tidy}\n</pasted_content id="ab12">`)],
      // Claude 2.1.358 ends the line after the closing tag too (a bot's scheduled run came back as the person's, 2027-01-01).
      pastedEnd: [user(`\n\n<pasted_content id="ab12">\n${leponsLine(SCHEDULED_TAG, "긴 지시")} ${tidy}\n</pasted_content id="ab12">\n`)],
      // 정리's session opened by hand; a reply line ending in 리뷰's preamble claims nothing.
      reply: [user(`${tidy} 리뷰한테 물어봐`), user(leponsLine("@리뷰 답", `내 첫 지시는 이거야: ${review}`))],
      // A preamble prompt quoting another: the leading one names the bot, in sh as in JS.
      quotesAnother: [user(`${tidy} 이걸 봐: ${review}`)],
      // A tagged line that ends `너는 "…" … 덧붙인다.` without `봇이다.` is no preamble: it claims no bot.
      noBot: [user(`${leponsLine(SCHEDULED_TAG, "정리")} ${tidy.replace(" 봇이다.", " 일꾼이다.")}`)],
    };
    for (const [name, lines] of Object.entries(records)) writeFileSync(join(home, `${name}.jsonl`), lines.join("\n") + "\n");
    const sh = (file: string, bot?: string) =>
      shell ? spawnSync(shell, ["-c", `f=${JSON.stringify(join(home, file).replaceAll("\\", "/"))}; ${ownsScript(bot)} && echo yes`], { encoding: "utf8", env: { ...process.env, LC_ALL: "en_US.UTF-8" } }).stdout.trim() === "yes" : undefined;
    const check = async (file: string, bot: string | undefined, expected: boolean) => {
      assert.equal(await owns(join(home, file), bot), expected, `${file} ${bot ?? "person"}`);
      if (shell) assert.equal(sh(file, bot), expected, `sh ${file} ${bot ?? "person"}`);
    };
    await check("quoting.jsonl", "총괄", true);
    await check("quoting.jsonl", "정리", false);
    await check("inside.jsonl", "정리", false);
    await check("inside.jsonl", undefined, true);
    await check("later.jsonl", "정리", false);
    await check("later.jsonl", undefined, true);
    await check("pasted.jsonl", "정리", true);
    await check("pasted.jsonl", undefined, false);
    await check("pastedEnd.jsonl", "정리", true);
    await check("pastedEnd.jsonl", undefined, false);
    await check("reply.jsonl", "정리", true);
    await check("reply.jsonl", "리뷰", false);
    await check("quotesAnother.jsonl", "정리", true);
    await check("quotesAnother.jsonl", "리뷰", false);
    await check("noBot.jsonl", "정리", false);
    await check("noBot.jsonl", undefined, true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
