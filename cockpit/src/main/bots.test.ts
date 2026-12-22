import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import type { Machine } from "../machine/machine.ts";
import { scratchDir } from "../scratch-dir.ts";
import { currentLocale, setLocale } from "../i18n/i18n.ts";
import type { ApprovalAsk } from "../shared/approval.ts";
import { approvalLine } from "./approval.ts";
import { answerFeed, approveInDialog, defaultChiefInput, leaderRename, importMemoryNote, botAllowsKey, botLaunchBypass, botReport, feedOfRun, noteRun, readMemory, removeBot, resolveAccount, resolveLlm, retiredDone, retiredKillCommand, saveMemory, runAllows, saveBot, saveBotJob, scheduledAllow, schedulesInstead, settingNotes, settleApprovalWaits, type BotDeps, type BotInput } from "./bots.ts";
import { BotFeedStore, BotStore } from "./stores.ts";
import { CHIEF_REPO, botProfilePath, botRepo, upgradeBots } from "../agent/bots.ts";
import { botKey, sessionKey } from "../shared/ipc.ts";
import { tmuxKillCommand } from "../session/tmux.ts";

const input: BotInput = {
  name: "리뷰어", nodeId: "n1", repoId: "r1", folder: "/work/app", executor: "claude", role: "PR을 살핀다", fresh: false,
  jobs: [{ when: "daily 9:00", instructions: "어제 PR을 본다" }],
};
const profile = "/work/app/.lepons/bots/리뷰어.md";

function setup(answer: "allowed" | "refused" | "unanswered", files: Record<string, string> = {}) {
  const store = new BotStore(join(scratchDir("lepons-bots-"), "bots.json"));
  const written: string[] = [];
  const dirs = new Set<string>();
  const shown: Array<string | undefined> = [];
  // Like the real one: no parent folders are made by create, and create refuses a name that is taken.
  const machine = {
    ready: async (): Promise<{ ok: true } | { ok: false; reason: string }> => ({ ok: true }),
    checkAgent: async (_kind: string) => {},
    makeDirs: async (path: string) => { dirs.add(path); },
    readText: async (path: string) => ({ ok: true as const, contents: files[path] }),
    create: async (path: string, contents: string) => {
      if (!dirs.has(path.slice(0, path.lastIndexOf("/")))) return { ok: false as const, reason: "write_failed" as const };
      if (path in files) return { ok: false as const, reason: "exists" as const };
      written.push(path);
      files[path] = contents;
      return { ok: true as const };
    },
    overwrite: async (path: string, contents: string) => {
      written.push(path);
      files[path] = contents;
      return { ok: true as const };
    },
  } as unknown as Machine;
  const deps: BotDeps = {
    store, machine: () => machine, watched: (nodeId: string) => nodeId !== "plain-ssh",
    approve: async (_bot: unknown, existing?: string) => { shown.push(existing); return answer; },
  };
  return { store, written, files, shown, deps, machine };
}

test("a refused bot writes no profile and is not stored", async () => {
  const { store, written, deps } = setup("refused");
  const saved = await saveBot(deps, input);
  assert.equal(saved.ok, false);
  assert.deepEqual(written, []);
  assert.deepEqual(store.list(), []);
});

test("an approved bot gets its profile from the template", async () => {
  const s = setup("allowed");
  const saved = await saveBot(s.deps, input);
  assert.ok(saved.ok);
  assert.deepEqual(s.written, [profile]);
  assert.match(s.files[profile]!, /## 역할\n\nPR을 살핀다\n/);
  assert.equal(s.store.get(saved.bot.id)?.jobs[0]?.cron, "0 9 * * *");
});

test("an edit rewrites the profile's role and keeps the memory byte for byte", async () => {
  const memory = "## 기억\n\n- 금요일엔 짧게 쓴다\r\n- 표는 쓰지 않는다\n\n## 메모\n손으로 적은 줄\n";
  const s = setup("allowed", { [profile]: `# 리뷰어\n\n## 역할\n\n옛 역할\n\n옛 규칙 줄\n\n${memory}` });
  const first = await saveBot(setup("allowed").deps, input);
  assert.ok(first.ok);
  s.store.set(first.bot);
  const again = await saveBot(s.deps, { ...input, role: "새 역할" }, first.bot.id);
  assert.ok(again.ok);
  const text = s.files[profile]!;
  assert.ok(text.startsWith("# 리뷰어\n\n## 역할\n\n새 역할\n"), text);
  assert.ok(!text.includes("옛 역할"));
  assert.ok(text.endsWith(memory), "the memory and everything after it are untouched");
  assert.equal(s.store.get(first.bot.id)?.role, "새 역할");
});

test("an edit that leaves the role alone leaves the role section's hand edits alone", async () => {
  const s = setup("allowed");
  const first = await saveBot(s.deps, input);
  assert.ok(first.ok);
  const edited = s.files[profile]!.replace("PR을 살핀다\n", "PR을 살핀다\n손으로 더한 줄\n");
  s.files[profile] = edited;
  assert.ok((await saveBot(s.deps, { ...input, jobs: [{ when: "daily 10:00", instructions: "다른 일" }] }, first.bot.id)).ok);
  assert.equal(s.files[profile], edited);
  assert.ok((await saveBot(s.deps, { ...input, role: "새 역할" }, first.bot.id)).ok);
  assert.ok(!s.files[profile]!.includes("손으로 더한 줄"), "a changed role is written");
});

test("a refused edit changes neither the bot nor its profile", async () => {
  const before = "# 리뷰어\n\n## 역할\n\n옛 역할\n\n## 기억\n\n- 하나\n";
  const s = setup("refused", { [profile]: before });
  const first = await saveBot(setup("allowed").deps, input);
  assert.ok(first.ok);
  s.store.set(first.bot);
  const again = await saveBot(s.deps, { ...input, role: "새 역할", executor: "codex" }, first.bot.id);
  assert.equal(again.ok, false);
  assert.equal(s.files[profile], before);
  assert.deepEqual(s.store.get(first.bot.id), first.bot);
});

test("a profile already in the folder is shown in the question, and used only after a yes", async () => {
  const old = `# 리뷰어\n\n## 역할\n\n누가 쓰던 역할\n\n## 기억\n\n- 쌓인 기억\n${"긴 줄\n".repeat(1000)}`;
  const refused = setup("refused", { [profile]: old });
  assert.equal((await saveBot(refused.deps, input)).ok, false);
  assert.equal(refused.files[profile], old);
  assert.ok(refused.shown[0]?.includes("누가 쓰던 역할"), "the question shows what is in the file");
  assert.ok(refused.shown[0]!.length < 2100, "clipped to what a dialog can show");

  const allowed = setup("allowed", { [profile]: old });
  assert.ok((await saveBot(allowed.deps, input)).ok);
  assert.ok(allowed.files[profile]!.includes("## 역할\n\nPR을 살핀다\n"));
  assert.ok(allowed.files[profile]!.includes("- 쌓인 기억\n"), "its memory is kept");

  const none = setup("allowed");
  assert.ok((await saveBot(none.deps, input)).ok);
  assert.deepEqual(none.shown, [undefined], "nothing to show for a new file");
});

test("two bots of one name in a folder get their own slug and handle", async () => {
  const s = setup("allowed");
  const a = await saveBot(s.deps, input);
  const b = await saveBot(s.deps, input);
  assert.ok(a.ok && b.ok);
  assert.deepEqual([a.bot.slug, b.bot.slug], ["리뷰어", "리뷰어-2"]);
  assert.deepEqual([a.bot.handle, b.bot.handle], ["리뷰어", "리뷰어2"]);
  assert.notEqual(a.bot.picture, b.bot.picture);
});

test("two bots of one name in a folder get their own session and profile file", async () => {
  const s = setup("allowed");
  const a = await saveBot(s.deps, input);
  const b = await saveBot(s.deps, input);
  assert.ok(a.ok && b.ok);
  assert.deepEqual([botKey(a.bot), botKey(b.bot)], ["n1::r1::bot:리뷰어", "n1::r1::bot:리뷰어-2"]);
  assert.deepEqual([botProfilePath(a.bot.folder, a.bot.slug), botProfilePath(b.bot.folder, b.bot.slug)], [profile, "/work/app/.lepons/bots/리뷰어-2.md"]);
  assert.deepEqual(s.written, [profile, "/work/app/.lepons/bots/리뷰어-2.md"]);
});

test("a rename keeps the slug, profile file and handle", async () => {
  const s = setup("allowed");
  const made = await saveBot(s.deps, input);
  assert.ok(made.ok);
  const renamed = await saveBot(s.deps, { ...input, name: "꼼꼼한 리뷰어" }, made.bot.id);
  assert.ok(renamed.ok);
  assert.equal(renamed.bot.slug, "리뷰어");
  assert.equal(renamed.bot.handle, made.bot.handle);
  assert.deepEqual(s.written, [profile], "the same profile file, written once at create");
});

test("a taken handle, a bad picture or a 내 LLM on Claude is refused before the question", async () => {
  const s = setup("allowed");
  await saveBot(s.deps, { ...input, handle: "rev" });
  const asked = s.shown.length;
  assert.match(String((await saveBot(s.deps, { ...input, name: "b", handle: "REV" }) as { error: string }).error), /^handle_taken/);
  assert.match(String((await saveBot(s.deps, { ...input, name: "c", picture: "pic:99" }) as { error: string }).error), /^bad_picture/);
  assert.match(String((await saveBot(s.deps, { ...input, name: "d", llmId: "l1" }) as { error: string }).error), /^llm_needs_opencode/);
  assert.match(String((await saveBot({ ...s.deps, llmIds: () => ["l1"] }, { ...input, name: "e", executor: "opencode", llmId: "gone" }) as { error: string }).error), /^unknown_llm/);
  assert.equal(s.shown.length, asked, "no question was asked for any of them");
});

test("one chief per PC; a permit change retires the running session", async () => {
  const s = setup("allowed");
  const a = await saveBot(s.deps, { ...input, chief: true });
  const b = await saveBot(s.deps, { ...input, name: "b", chief: true });
  assert.ok(a.ok && b.ok);
  assert.equal(s.store.get(a.bot.id)!.chief, undefined);
  assert.equal(s.store.get(b.bot.id)!.chief, true);
  const ask = await saveBot(s.deps, { ...input, permit: { chat: "auto", scheduled: "auto" } }, a.bot.id);
  assert.ok(ask.ok);
  assert.equal(ask.bot.retired, "claude");
});

test("a long intro is refused; chief false is no key; a helper's handle is not compared; Codex gets one permit", async () => {
  const s = setup("allowed");
  assert.match(String((await saveBot(s.deps, { ...input, intro: "가".repeat(121) }) as { error: string }).error), /^intro_long/);
  const helper = await saveBot(s.deps, { ...input, name: "도우미", handle: "help", helper: true, chief: false });
  assert.ok(helper.ok);
  assert.ok(!("chief" in s.store.get(helper.bot.id)!), "chief: false is written as the key left out");
  const codex = await saveBot(s.deps, { ...input, name: "c", handle: "help", executor: "codex", permit: { chat: "ask", scheduled: "auto" } });
  assert.ok(codex.ok, JSON.stringify(codex));
  assert.deepEqual(codex.bot.permit, { chat: "ask", scheduled: "ask" });
});

test("control and direction characters are taken out; line breaks stay in the long fields", async () => {
  const s = setup("allowed");
  const saved = await saveBot(s.deps, {
    ...input, name: "리뷰‮어\x07", role: "첫 줄\n둘째⁦ 줄\x1b[31m",
    jobs: [{ when: "daily 9:00", instructions: "본다‏\n그리고\x00 적는다" }],
  });
  assert.ok(saved.ok);
  assert.equal(saved.bot.name, "리뷰어");
  assert.equal(saved.bot.role, "첫 줄\n둘째 줄[31m");
  assert.equal(saved.bot.jobs[0]?.instructions, "본다\n그리고 적는다");
});

test("a bot on an SSH PC without tmux is refused before the question", async () => {
  const s = setup("allowed");
  const saved = await saveBot(s.deps, { ...input, nodeId: "plain-ssh" });
  assert.match(saved.ok ? "" : saved.error, /^no_tmux/);
  assert.equal(s.shown.length, 0);
  assert.deepEqual(s.store.list(), []);
});

test("quotes and shell characters are taken out of the name", async () => {
  const s = setup("allowed");
  const saved = await saveBot(s.deps, { ...input, name: 'a"b`c$d;e\\f' });
  assert.ok(saved.ok);
  assert.equal(saved.bot.name, "abcdef");
  assert.equal((await saveBot(s.deps, { ...input, name: '"$;' })).ok, false, "nothing left is no name");
});

test("a name over 60 characters is refused before the question", async () => {
  const s = setup("allowed");
  assert.equal((await saveBot(s.deps, { ...input, name: "가".repeat(61) })).ok, false);
  assert.equal(s.shown.length, 0);
  assert.ok((await saveBot(s.deps, { ...input, name: "가".repeat(60) })).ok);
});

test("changing the AI marks the old one to be closed on the next run; changing back clears it", async () => {
  const s = setup("allowed");
  const first = await saveBot(s.deps, input);
  assert.ok(first.ok);
  assert.ok((await saveBot(s.deps, { ...input, executor: "codex" }, first.bot.id)).ok);
  assert.equal(s.store.get(first.bot.id)?.retired, "claude");
  assert.ok((await saveBot(s.deps, { ...input, executor: "opencode" }, first.bot.id)).ok);
  assert.equal(s.store.get(first.bot.id)?.retired, "claude", "the one still running is the first");
  assert.ok((await saveBot(s.deps, { ...input }, first.bot.id)).ok);
  assert.equal(s.store.get(first.bot.id)?.retired, undefined);
});

test("removing a bot stops its session first; one that cannot be stopped stays", async () => {
  const s = setup("allowed");
  const saved = await saveBot(s.deps, input);
  assert.ok(saved.ok);
  const stopped: string[] = [];
  assert.equal((await removeBot(s.store, saved.bot.id, async () => { throw new Error("그 PC에 연결하지 못했어요"); })).ok, false);
  assert.ok(s.store.get(saved.bot.id), "kept: its session may still be running there");
  assert.ok((await removeBot(s.store, saved.bot.id, async (bot) => void stopped.push(bot.id))).ok);
  assert.deepEqual(stopped, [saved.bot.id]);
  assert.equal(s.store.get(saved.bot.id), undefined);
});

test("text over the limit and a too-frequent timetable are refused before the question", async () => {
  const { deps } = setup("allowed");
  let asked = 0;
  deps.approve = async () => { asked += 1; return "allowed"; };
  assert.equal((await saveBot(deps, { ...input, role: "가".repeat(4001) })).ok, false);
  assert.equal((await saveBot(deps, { ...input, jobs: [{ when: "*/5 * * * *", instructions: "x" }] })).ok, false);
  assert.equal(asked, 0);
});

test("an edit keeps each kept job's id, in the new order; new rows and another bot's ids get new ones", async () => {
  const s = setup("allowed");
  const first = await saveBot(s.deps, { ...input, jobs: [{ when: "daily 9:00", instructions: "가" }, { when: "daily 9:00", instructions: "나" }] });
  assert.ok(first.ok);
  const [a, b] = first.bot.jobs;
  // Only the role changes: the same ids.
  const roleOnly = await saveBot(s.deps, { ...input, role: "새 역할", jobs: first.bot.jobs.map((job) => ({ id: job.id, when: job.cron, instructions: job.instructions })) }, first.bot.id);
  assert.ok(roleOnly.ok);
  assert.deepEqual(roleOnly.bot.jobs.map((job) => job.id), [a!.id, b!.id]);
  // Reordered: the ids go with their jobs.
  const reordered = await saveBot(s.deps, { ...input, jobs: [{ id: b!.id, when: "daily 9:00", instructions: "나" }, { id: a!.id, when: "daily 9:00", instructions: "가" }] }, first.bot.id);
  assert.ok(reordered.ok);
  assert.deepEqual(reordered.bot.jobs.map((job) => [job.id, job.instructions]), [[b!.id, "나"], [a!.id, "가"]]);
  // A new row, an id used twice, and an id that is not this bot's: new ids.
  const mixed = await saveBot(s.deps, { ...input, jobs: [{ id: a!.id, when: "daily 9:00", instructions: "가" }, { id: a!.id, when: "daily 9:00", instructions: "복사" }, { id: "j-other", when: "daily 9:00", instructions: "남의 것" }, { when: "daily 9:00", instructions: "새 일" }] }, first.bot.id);
  assert.ok(mixed.ok);
  const ids = mixed.bot.jobs.map((job) => job.id);
  assert.equal(ids[0], a!.id);
  assert.equal(new Set(ids).size, 4);
  assert.ok(!ids.includes("j-other"));
  // A new bot never takes a given id.
  const fresh = await saveBot(s.deps, { ...input, name: "다른 봇", jobs: [{ id: a!.id, when: "daily 9:00", instructions: "가" }] });
  assert.ok(fresh.ok && fresh.bot.jobs[0]!.id !== a!.id);
});

test("an edited approval is checked again before it is saved", async () => {
  const late = setup("allowed");
  late.deps.approve = async () => ({ edited: { ...input, jobs: [{ when: "daily 25:00", instructions: "x" }] } });
  const bad = await saveBot(late.deps, input);
  assert.ok(!bad.ok && bad.error.startsWith("unsupported_schedule"), JSON.stringify(bad));
  assert.deepEqual(late.store.list(), []);
  assert.deepEqual(late.written, []);
  for (const [edited, error] of [[{ ...input, role: "  " }, /^no_role/], [{ ...input, jobs: [{ when: "daily 9:00", instructions: " " }] }, /^no_instructions/]] satisfies Array<[BotInput, RegExp]>) {
    late.deps.approve = async () => ({ edited });
    const saved = await saveBot(late.deps, input);
    assert.match(saved.ok ? "" : saved.error, error);
  }
  assert.deepEqual(late.store.list(), []);
  assert.deepEqual(late.written, []);

  const role = setup("allowed");
  role.deps.approve = async () => ({ edited: { ...input, role: "새 역할" } });
  const saved = await saveBot(role.deps, input);
  assert.ok(saved.ok);
  assert.equal(role.store.get(saved.bot.id)?.role, "새 역할");
  assert.ok(role.files[profile]!.includes("새 역할"));
});

test("a PC that cannot run the bot's AI is refused before an AI's question, and again for an edited AI", async () => {
  const canRun = (machine: Machine, kind: string) => machine.ready().then(async (ready) => {
    if (!ready.ok) return { ok: false as const, error: ready.reason };
    try {
      await machine.checkAgent(kind as "claude");
      return { ok: true as const };
    } catch (error) {
      return { ok: false as const, error: (error as Error).message };
    }
  });
  const down = setup("allowed");
  down.deps.ready = canRun;
  down.machine.ready = async () => ({ ok: false, reason: "unreachable" });
  assert.deepEqual(await saveBot(down.deps, input), { ok: false, error: "unreachable" });
  assert.equal(down.shown.length, 0);

  const s = setup("allowed");
  s.deps.ready = canRun;
  s.machine.checkAgent = async (kind) => { if (kind === "codex") throw new Error("codex is not installed there"); };
  let asked = 0;
  s.deps.approve = async () => (asked += 1, { edited: { ...input, executor: "codex" } });
  assert.deepEqual(await saveBot(s.deps, input), { ok: false, error: "codex is not installed there" });
  assert.equal(asked, 1);
  assert.deepEqual(s.store.list(), []);
  assert.deepEqual(s.written, []);
});

test("the settings form saves as it did: no AI check without `ready`", async () => {
  const s = setup("allowed");
  s.machine.ready = async () => ({ ok: false, reason: "unreachable" });
  s.machine.checkAgent = async () => { throw new Error("not installed"); };
  const saved = await saveBot(s.deps, { ...input, executor: "codex" });
  assert.ok(saved.ok);
  assert.equal(s.store.get(saved.bot.id)?.executor, "codex");
});

/** The hub's path for create_bot: the approval line, the dialog's raw reply, then saveBot. */
function dialog(s: ReturnType<typeof setup>, editing = false) {
  const asks: ApprovalAsk[] = [];
  let wake = () => {};
  const line = approvalLine((ask) => { asks.push(ask); wake(); return true; });
  const inDialog = approveInDialog(line.ask, (_bot, existing) => ({ source: "laptop", machine: "laptop", editing, notes: existing === undefined ? [] : [existing], canSchedule: !editing }));
  s.deps.approve = inDialog.approve;
  const nth = async (count: number) => {
    while (asks.length < count) await new Promise<void>((resolve) => { wake = resolve; });
    return asks[count - 1]!;
  };
  return { line, nth, note: inDialog.note, schedules: inDialog.schedules };
}
const allowBot = (fields: Record<string, unknown>) => ({
  answer: "allowed", as: "bot", name: input.name, executor: "claude", role: input.role, jobs: [{ when: "0 9 * * *", instructions: input.jobs[0]!.instructions }], ...fields,
});

test("an AI's bot request saves only what the person allowed, checked again", async () => {
  for (const no of ["refused", "gone"] as const) {
    const s = setup("allowed");
    const { line, nth } = dialog(s);
    const saving = saveBot(s.deps, input);
    const ask = await nth(1);
    if (no === "gone") line.gone();
    else line.reply(ask.requestId, { answer: "refused" });
    const saved = await saving;
    assert.match(saved.ok ? "" : saved.error, no === "gone" ? /^approval_needed/ : /^refused/);
    assert.deepEqual(s.store.list(), []);
    assert.deepEqual(s.written, []);
  }

  for (const [fields, error] of [[{ name: "가".repeat(61) }, /^name_too_long/], [{ jobs: [{ when: "daily 25:00", instructions: "x" }] }, /^unsupported_schedule/]] as const) {
    const s = setup("allowed");
    const { line, nth } = dialog(s);
    const saving = saveBot(s.deps, input);
    line.reply((await nth(1)).requestId, allowBot(fields));
    const saved = await saving;
    assert.match(saved.ok ? "" : saved.error, error);
    assert.deepEqual(s.store.list(), []);
    assert.deepEqual(s.written, []);
  }

  const s = setup("allowed");
  const { line, nth, note } = dialog(s);
  const saving = saveBot(s.deps, input);
  const ask = await nth(1);
  assert.ok(ask.kind === "bot" && ask.jobs[0]!.when === "0 9 * * *" && ask.role === input.role, "the request shows the bot as saveBot made it");
  line.reply(ask.requestId, allowBot({ role: "새 역할" }));
  const saved = await saving;
  assert.ok(saved.ok);
  assert.equal(s.store.get(saved.bot.id)?.role, "새 역할");
  assert.equal(note(), "allowed, edited by the user: role PR을 살핀다→새 역할");
});

test("the note for the AI is English while the window is Korean", async () => {
  setLocale("ko");
  const s = setup("allowed");
  const { line, nth, note } = dialog(s);
  const saving = saveBot(s.deps, input);
  line.reply((await nth(1)).requestId, allowBot({ jobs: [{ when: "daily 10:00", instructions: input.jobs[0]!.instructions }] }));
  assert.ok((await saving).ok);
  assert.equal(currentLocale(), "ko");
  assert.match(note(), /^allowed, edited by the user: task list Every day at .*→Every day at /);
  assert.ok(!note().includes("매일"), note());
});

test("an edited name that finds a profile file asks again, showing it; the note runs from the first ask to the last answer", async () => {
  const other = "/work/app/.lepons/bots/다른-봇.md";
  for (const last of ["refused", "allowed"] as const) {
    const s = setup("allowed", { [other]: "# 다른 봇\n\n## 역할\n\n남의 역할\n\n## 기억\n\n- 남의 기억\n" });
    const { line, nth, note } = dialog(s);
    const saving = saveBot(s.deps, input);
    line.reply((await nth(1)).requestId, allowBot({ name: "다른 봇", role: "역할1" }));
    const second = await nth(2);
    assert.ok(second.kind === "bot" && second.notes[0]?.includes("남의 기억"));
    line.reply(second.requestId, last === "refused" ? { answer: "refused" } : allowBot({ name: "다른 봇", role: "역할2" }));
    const saved = await saving;
    if (last === "refused") {
      assert.equal(saved.ok, false);
      assert.deepEqual(s.store.list(), []);
      assert.deepEqual(s.written, []);
      continue;
    }
    assert.ok(saved.ok);
    assert.ok(s.files[other]!.includes("역할2") && s.files[other]!.includes("- 남의 기억"));
    assert.equal(note(), "allowed, edited by the user: name 리뷰어→다른 봇, role PR을 살핀다→역할2");
  }
});

test("settingNotes word the handle, 내 LLM, both permits and a chief move", () => {
  setLocale("ko");
  const bot = { handle: "리뷰어", llmId: "l1", permit: { chat: "ask", scheduled: "auto" } as const, chief: true };
  assert.deepEqual(settingNotes({ ...bot, executor: "claude" }, "GPU PC · Qwen", { id: "b0", handle: "아침" }), [
    "부르는 이름: @리뷰어", "내 LLM: GPU PC · Qwen", "대화: 물어보고 하기 · 예약 실행: 알아서 하기 (위험한 명령은 막아요)", "리더 봇이 돼요 (@아침에서 옮겨요)",
  ]);
  assert.deepEqual(settingNotes({ handle: "a", permit: { chat: "ask", scheduled: "ask" }, executor: "claude" }), ["부르는 이름: @a", "대화: 물어보고 하기 · 예약 실행: 물어보고 하기"]);
  assert.equal(settingNotes({ ...bot, executor: "opencode", chief: false })[2], "대화·예약 실행: 물어보고 하기", "Codex and OpenCode have one permit");
  assert.equal(settingNotes({ ...bot, executor: "codex" }, undefined, undefined)[3], "리더 봇이 돼요");
  setLocale(currentLocale());
});

test("allowed with an edited role in the dialog keeps every field the person did not change", async () => {
  const cases: Array<[string, BotInput]> = [
    ["claude", { ...input, handle: "rev", picture: "pic:07:h120", intro: "PR 담당", chief: true, lookAround: true, permit: { chat: "ask", scheduled: "auto" } }],
    ["opencode", { ...input, executor: "opencode", llmId: "l1", handle: "rev", picture: "pic:07", permit: { chat: "auto", scheduled: "auto" } }],
  ];
  for (const [executor, made] of cases) {
    const s = setup("allowed");
    s.deps.llmIds = () => ["l1"];
    const { line, nth } = dialog(s);
    const saving = saveBot(s.deps, { ...made, jobs: [{ when: "daily 9:00", instructions: "어제 PR을 본다", paused: true }] });
    const ask = await nth(1);
    assert.ok(ask.kind === "bot");
    line.reply(ask.requestId, allowBot({ executor, role: "새 역할", jobs: [{ id: ask.jobs[0]!.id, when: "0 9 * * *", instructions: input.jobs[0]!.instructions }] }));
    const saved = await saving;
    assert.ok(saved.ok, JSON.stringify(saved));
    const { bot } = saved;
    assert.equal(bot.role, "새 역할");
    assert.equal(bot.handle, "rev");
    assert.equal(bot.picture, made.picture);
    assert.deepEqual(bot.permit, made.permit);
    assert.equal(bot.llmId, made.llmId);
    assert.equal(bot.intro, made.intro);
    assert.equal(bot.chief, made.chief);
    assert.equal(bot.lookAround, made.lookAround);
    assert.equal(bot.jobs[0]!.paused, true, "a paused job stays paused");
  }
});

test("an edited name with no profile file there is not asked again", async () => {
  const s = setup("allowed", { [profile]: "# 리뷰어\n\n## 역할\n\n옛 역할\n\n## 기억\n\n" });
  const { line, nth } = dialog(s);
  const saving = saveBot(s.deps, input);
  const first = await nth(1);
  assert.ok(first.kind === "bot" && first.notes.length === 1, "the file under the asked name was shown");
  line.reply(first.requestId, allowBot({ name: "새 봇" }));
  const saved = await saving;
  assert.ok(saved.ok);
  assert.equal(saved.bot.name, "새 봇");
  assert.deepEqual(s.written, ["/work/app/.lepons/bots/새-봇.md"]);
});

test("an AI's bot request made schedules instead: no bot, no profile file, each job one schedule with the role in front", async () => {
  // Refused or never answered: no schedule is made either.
  for (const no of ["refused", "gone"] as const) {
    const s = setup("allowed");
    const { line, nth, schedules } = dialog(s);
    const saving = saveBot(s.deps, input);
    const ask = await nth(1);
    assert.ok(ask.kind === "bot" && ask.canSchedule);
    if (no === "gone") line.gone();
    else line.reply(ask.requestId, { answer: "refused" });
    assert.match((await saving as { error: string }).error, no === "gone" ? /^approval_needed/ : /^refused/);
    assert.equal(schedules(), undefined);
  }

  const s = setup("allowed");
  const { line, nth, schedules, note } = dialog(s);
  const saving = saveBot(s.deps, { ...input, jobs: [...input.jobs, { when: "daily 18:00", instructions: "정리한다" }] });
  line.reply((await nth(1)).requestId, allowBot({ as: "schedules", jobs: [{ when: "0 9 * * *", instructions: input.jobs[0]!.instructions }, { when: "daily 18:00", instructions: "정리한다" }] }));
  const saved = await saving;
  assert.match(saved.ok ? "" : saved.error, /^schedules/);
  assert.deepEqual(s.store.list(), [], "no bot");
  assert.deepEqual(s.written, [], "no profile file");
  const instead = schedules();
  assert.ok(instead);
  assert.equal(note(), "");
  const made: Array<{ cron: string; instructions: string; name: string }> = [];
  const result = await schedulesInstead(instead, async ({ cron, instructions, name }) => (made.push({ cron, instructions, name }), { ok: true, id: `s-${made.length}` }));
  assert.deepEqual(result, { ok: true, ids: ["s-1", "s-2"] });
  assert.deepEqual(made, [
    { cron: "0 9 * * *", instructions: `${input.role}\n\n${input.jobs[0]!.instructions}`, name: `${input.name} 1` },
    { cron: "0 18 * * *", instructions: `${input.role}\n\n정리한다`, name: `${input.name} 2` },
  ]);
});

test("schedulesInstead checks every job again before it makes the first", async () => {
  const reply = { answer: "allowed", as: "schedules", name: "봇", executor: "claude", role: "역할", jobs: [{ when: "daily 09:00", instructions: "a" }, { when: "daily 25:00", instructions: "b" }] } as const;
  let saves = 0;
  const save = async () => (saves++, { ok: true as const, id: "s" });
  const bad = await schedulesInstead({ ...reply, jobs: [...reply.jobs] }, save);
  assert.match(bad.ok ? "" : bad.error, /^unsupported_schedule/);
  assert.match(await schedulesInstead({ ...reply, role: " ", jobs: [reply.jobs[0]] }, save).then((r) => r.ok ? "" : r.error), /^no_role/);
  assert.match(await schedulesInstead({ ...reply, jobs: [{ when: "daily 09:00", instructions: "  " }] }, save).then((r) => r.ok ? "" : r.error), /^no_instructions/);
  assert.equal(saves, 0);
  const one = await schedulesInstead({ ...reply, jobs: [reply.jobs[0]] }, async ({ name }) => ({ ok: true, id: name }));
  assert.deepEqual(one, { ok: true, ids: ["봇"] }, "one job keeps the bot's name");
  const half = await schedulesInstead({ ...reply, jobs: [reply.jobs[0], reply.jobs[0]] }, async ({ name }) => name.endsWith("1") ? { ok: true, id: "s-1" } : { ok: false, error: "unreachable" });
  assert.deepEqual(half, { ok: false, error: "unreachable (made before it: schedule ids s-1)" });
});

test("a new bot has both switches off; an edit keeps or changes them", async () => {
  const s = setup("allowed");
  const made = await saveBot(s.deps, input);
  assert.ok(made.ok);
  assert.equal(made.bot.browser, undefined);
  assert.equal(made.bot.desktop, undefined);
  s.store.set(made.bot);
  const on = await saveBot(s.deps, { ...input, desktop: true }, made.bot.id);
  assert.ok(on.ok);
  assert.equal(on.bot.desktop, true);
  assert.equal(on.bot.browser, undefined);
  s.store.set(on.bot);
  const kept = await saveBot(s.deps, { ...input, role: "새 역할" }, made.bot.id);
  assert.ok(kept.ok);
  assert.equal(kept.bot.desktop, true);
  const off = await saveBot(s.deps, { ...input, desktop: false }, made.bot.id);
  assert.ok(off.ok);
  assert.equal(off.bot.desktop, false);
});

test("an old row with a stale `can` still loads and edits as the leader, and the field changes nothing", async () => {
  const s = setup("allowed");
  const leader = await saveBot(s.deps, { ...input, name: "리더", handle: "lead", chief: true });
  assert.ok(leader.ok);
  s.store.set({ ...leader.bot, can: { makeBots: false, askBots: false, delegate: false } } as never);
  const edited = await saveBot(s.deps, { ...input, name: "리더", handle: "lead", role: "새 역할", chief: true }, leader.bot.id);
  assert.ok(edited.ok);
  assert.equal(edited.bot.chief, true);
  assert.equal(botReport([edited.bot], []).includes("may:"), false);
});

test("the approval shows a switch that is on", async () => {
  for (const [fields, wanted] of [[{}, false], [{ desktop: true }, true], [{ browser: true }, false]] as const) {
    const s = setup("allowed");
    const { line, nth } = dialog(s);
    const saving = saveBot(s.deps, { ...input, ...fields });
    const ask = await nth(1);
    assert.ok(ask.kind === "bot");
    assert.equal(ask.notes.some((note) => note.includes("허용: 데스크톱 조작 허용")), wanted);
    assert.equal(ask.notes.some((note) => note.includes("허용: 브라우저 쓰기 허용")), "browser" in fields);
    line.reply(ask.requestId, { answer: "refused" });
    await saving;
  }
});

test("a bot's key reads its own switch, and anything else is false", () => {
  const bot = { id: "b1", ...input, slug: "리뷰어", handle: "리뷰어", picture: "pic:01", permit: { chat: "ask", scheduled: "auto" } as const, jobs: [], desktop: true };
  const key = "n1::r1::bot:리뷰어";
  assert.equal(botAllowsKey([bot], key, "desktop"), true);
  assert.equal(botAllowsKey([bot], key, "browser"), false);
  assert.equal(botAllowsKey([bot], "n1::r1::bot:다른", "desktop"), false);
  assert.equal(botAllowsKey([bot], "n2::r1::bot:리뷰어", "desktop"), false);
  assert.equal(botAllowsKey([bot], "n1::r1", "desktop"), false);
});

test("a renamed bot keeps its session key and its browser/desktop switch", () => {
  const bot = { ...upgradeBots([{ id: "b1", name: "리뷰어", nodeId: "n1", repoId: "r1", folder: "/w", executor: "claude", role: "r", fresh: false, jobs: [], desktop: true }]).bots[0]!, name: "다른 이름" };
  assert.equal(botKey(bot), "n1::r1::bot:리뷰어");
  assert.equal(botAllowsKey([bot], "n1::r1::bot:리뷰어", "desktop"), true);
});

test("an upgraded bot keeps the session key its name gave it before slug", () => {
  const [bot] = upgradeBots([{ id: "b1", name: "Morning Brief!", nodeId: "n1", repoId: "r1", folder: "/w", executor: "claude", role: "r", fresh: false, jobs: [] }]).bots;
  assert.equal(botKey(bot!), sessionKey("n1", "r1", false, "Morning Brief!"));
});

test("a permit change's retired survives a later edit that changes nothing else", async () => {
  const s = setup("allowed");
  const made = await saveBot(s.deps, input);
  assert.ok(made.ok);
  assert.ok((await saveBot(s.deps, { ...input, permit: { chat: "auto", scheduled: "auto" } }, made.bot.id)).ok);
  const roleOnly = await saveBot(s.deps, { ...input, role: "새 역할" }, made.bot.id);
  assert.ok(roleOnly.ok);
  assert.equal(roleOnly.bot.retired, "claude");
});

test("the intro is cleaned and trimmed; a given handle is stored without @ in lowercase", async () => {
  const s = setup("allowed");
  const saved = await saveBot(s.deps, { ...input, intro: "  PR‮을 본다\x07 ", handle: "@Rev" });
  assert.ok(saved.ok);
  assert.equal(saved.bot.intro, "PR을 본다");
  assert.equal(saved.bot.handle, "rev");
});

test("an edit keeps its slug even when an older twin in the folder has the same one", async () => {
  const s = setup("allowed");
  const made = await saveBot(s.deps, input);
  assert.ok(made.ok);
  s.store.set({ ...made.bot, id: "b-twin", handle: "twin", picture: "pic:02" });
  const edited = await saveBot(s.deps, { ...input, role: "새 역할" }, made.bot.id);
  assert.ok(edited.ok);
  assert.equal(edited.bot.slug, "리뷰어");
  assert.deepEqual(s.written, [profile, profile], "the same file, created once then its role rewritten");
});

test("a 내 LLM carries over when left out and is cleared by undefined", async () => {
  const s = setup("allowed");
  const deps = { ...s.deps, llmIds: () => ["l1"] };
  const made = await saveBot(deps, { ...input, executor: "opencode", llmId: "l1" });
  assert.ok(made.ok);
  const kept = await saveBot(deps, { ...input, executor: "opencode", role: "새 역할" }, made.bot.id);
  assert.ok(kept.ok);
  assert.equal(kept.bot.llmId, "l1");
  const cleared = await saveBot(deps, { ...input, executor: "opencode", llmId: undefined }, made.bot.id);
  assert.ok(cleared.ok);
  assert.equal(cleared.bot.llmId, undefined);
});

test("chat asks, a Claude bot's scheduled run acts alone only while it runs; Codex is never auto-allowed", () => {
  const claude = { executor: "claude" as const, permit: { chat: "ask" as const, scheduled: "auto" as const } };
  assert.equal(botLaunchBypass(claude), false);
  assert.equal(runAllows(claude, true), true);
  assert.equal(runAllows(claude, false), false, "outside a run the person is asked");
  assert.equal(runAllows({ ...claude, permit: { chat: "ask", scheduled: "ask" } }, true), false);
  assert.equal(runAllows({ ...claude, executor: "codex" }, true), false);
  assert.equal(botLaunchBypass({ permit: { chat: "auto", scheduled: "auto" } }), true);
});

test("a scheduled run's permission is allowed only for a Claude bot's own run, never past the person's input", () => {
  const bot = { executor: "claude" as const, permit: { chat: "ask" as const, scheduled: "auto" as const } };
  const card = { kind: "permission" };
  const ok = { bot, card, typedAt: 100, lastInput: 50 };
  assert.equal(scheduledAllow(ok), true, "the run typed after the person's last key");
  assert.equal(scheduledAllow({ ...ok, lastInput: undefined }), true, "nobody typed there yet");
  assert.equal(scheduledAllow({ ...ok, bot: undefined }), false, "a key that is no bot's");
  assert.equal(scheduledAllow({ ...ok, card: { kind: "ask" } }), false, "a question waits for the person");
  assert.equal(scheduledAllow({ ...ok, card: undefined }), false, "a plan or other hook makes no card: released");
  assert.equal(scheduledAllow({ ...ok, bot: { ...bot, executor: "codex" } }), false);
  assert.equal(scheduledAllow({ ...ok, bot: { ...bot, permit: { chat: "ask", scheduled: "ask" } } }), false);
  assert.equal(scheduledAllow({ ...ok, lastInput: 150 }), false, "the person typed into the run: their turn asks");
  assert.equal(scheduledAllow({ ...ok, typedAt: undefined }), false, "no run typed");
});

test("a missed run answered from the feed runs once and settles every miss of that bot", async () => {
  const feed = new BotFeedStore(join(scratchDir("lepons-feed-"), "bot-feed.json"));
  const a = feed.add("b1", feedOfRun("missed", { jobId: "j1", at: "2026-12-15T00:00:00Z" })!);
  feed.add("b1", feedOfRun("missed", { jobId: "j1", at: "2026-12-16T00:00:00Z" })!);
  const calls: string[] = [];
  // As index.ts's: the one place missed items settle, for 내가 볼 것 and the 자동화 view's button alike.
  const settleMissed = async (id: string, run: boolean) => {
    calls.push(`${id}:${run}`);
    feed.settleWhere((i) => i.botId === id && i.kind === "missed" && !i.done);
  };
  const deps = { settleMissed, runNow: async () => {}, decide: () => ({ ok: true as const }), suggestion: () => ({ ok: true as const }) };
  assert.deepEqual(await answerFeed(feed, a.id, "run", deps), { ok: true });
  assert.deepEqual(calls, ["b1:true"]);
  assert.deepEqual(feed.open(), []);
  assert.match(String((await answerFeed(feed, a.id, "run", deps) as { error: string }).error), /^already/);
  assert.equal(feedOfRun("skipped", { jobId: "j1", at: "x", reason: "paused" }), undefined);
  assert.equal(feedOfRun("skipped", { jobId: "j1", at: "x", reason: "edited" }), undefined, "an edited-away job makes no card");
  assert.equal(feedOfRun("done", { jobId: "j1", at: "x" }), undefined);
});

test("a failed run is retried or dismissed from the feed; any other answer is unsupported", async () => {
  const feed = new BotFeedStore(join(scratchDir("lepons-feed-"), "bot-feed.json"));
  const ran: string[] = [];
  const deps = {
    settleMissed: async () => {}, runNow: async (botId: string, jobId: string) => void ran.push(`${botId}:${jobId}`),
    decide: () => ({ ok: true as const }), suggestion: () => ({ ok: true as const }),
  };
  const failed = feed.add("b1", feedOfRun("skipped", { jobId: "j1", at: "x", reason: "busy" })!);
  assert.deepEqual(failed, { ...failed, kind: "failed", jobId: "j1", reason: "busy" });
  assert.match(String((await answerFeed(feed, failed.id, "run", deps) as { error: string }).error), /^unsupported/);
  assert.deepEqual(await answerFeed(feed, failed.id, "retry", deps), { ok: true });
  assert.deepEqual(ran, ["b1:j1"]);
  assert.equal(feed.list()[0]!.done?.choice, "retry");
  const busy = feed.add("b1", { kind: "failed", jobId: "j1", reason: "busy" });
  const refuse = { ...deps, runNow: async () => { throw new Error("busy: this bot is already on a run"); } };
  assert.deepEqual(await answerFeed(feed, busy.id, "retry", refuse), { ok: false, error: "busy: this bot is already on a run" });
  assert.equal(feed.open().length, 1, "a retry that could not start stays open");
  const note = feed.add("b1", { kind: "handoff", to: "b2", mode: "ask", text: "x" });
  assert.match(String((await answerFeed(feed, note.id, "start", deps) as { error: string }).error), /^unsupported/);
});

test("a decision or suggestion answered from the feed goes to its handler, which settles it", async () => {
  const feed = new BotFeedStore(join(scratchDir("lepons-feed-"), "bot-feed.json"));
  const calls: unknown[] = [];
  const deps = {
    settleMissed: async () => {}, runNow: async () => {},
    // As BotCollab's: it finds the item still open, and settles it itself.
    decide: (id: string, answer: unknown) => {
      calls.push(["decide", feed.list().find((i) => i.id === id)!.done, answer]);
      feed.settle(id, "pick:1");
      return { ok: true as const };
    },
    suggestion: (id: string, start: boolean) => {
      calls.push(["suggestion", feed.list().find((i) => i.id === id)!.done, start]);
      return id === "x" ? { ok: true as const } : { ok: false as const, error: "paused: @b1 is paused" };
    },
  };
  const card = feed.add("b1", { kind: "decision", question: "q", options: [{ label: "A" }, { label: "B" }] });
  const idea = feed.add("b1", { kind: "suggestion", title: "t", why: "w" });
  assert.deepEqual(await answerFeed(feed, card.id, "pick:1", deps), { ok: true });
  assert.deepEqual(await answerFeed(feed, idea.id, "start", deps), { ok: false, error: "paused: @b1 is paused" });
  assert.deepEqual(calls, [["decide", undefined, { pick: 1 }], ["suggestion", undefined, true]]);
  assert.equal(feed.list().find((i) => i.id === idea.id)!.done, undefined, "a refused start stays open");
  assert.match(String((await answerFeed(feed, card.id, "pick:0", deps) as { error: string }).error), /^already/);
  const other = feed.add("b1", { kind: "decision", question: "q", options: [{ label: "A" }] });
  assert.match(String((await answerFeed(feed, other.id, "run", deps) as { error: string }).error), /^unsupported/);
  assert.match(String((await answerFeed(feed, idea.id, "pick:0", deps) as { error: string }).error), /^unsupported/);
  assert.equal(calls.length, 2);
});

test("a Codex run waiting at an approval prompt is in the feed until the run ends", () => {
  const feed = new BotFeedStore(join(scratchDir("lepons-feed-"), "bot-feed.json"));
  noteRun(feed, "b1", "needs_approval", { jobId: "j1", at: "x" });
  noteRun(feed, "b2", "needs_approval", { jobId: "j9", at: "x" });
  assert.deepEqual(feed.open().map((i) => i.kind === "failed" && [i.botId, i.jobId, i.reason]), [["b1", "j1", "needs_approval"], ["b2", "j9", "needs_approval"]]);
  noteRun(feed, "b1", "skipped", { jobId: "j2", at: "x", reason: "busy" });
  noteRun(feed, "b1", "skipped", { jobId: "j3", at: "x", reason: "edited" });
  assert.deepEqual(feed.open().map((i) => i.kind === "failed" && [i.botId, i.reason]), [["b1", "needs_approval"], ["b2", "needs_approval"], ["b1", "busy"]],
    "a job skipped as busy or edited away never ran: the waiting run goes on");
  noteRun(feed, "b1", "done", { jobId: "j1", at: "x" });
  assert.deepEqual(feed.open().map((i) => i.botId), ["b2", "b1"], "b1's run ended: its card settles, b2's waits on");
  feed.settleWhere((i) => i.botId === "b1");
  noteRun(feed, "b2", "skipped", { jobId: "j9", at: "x", reason: "timeout" });
  assert.deepEqual(feed.open().map((i) => i.kind === "failed" && i.reason), ["timeout"], "a run that ended skipped leaves only why");
});

test("at start every bot's open approval wait settles, and nothing else", () => {
  const path = join(scratchDir("lepons-feed-"), "bot-feed.json");
  const before = new BotFeedStore(path);
  noteRun(before, "b1", "needs_approval", { jobId: "j1", at: "x" });
  noteRun(before, "b2", "needs_approval", { jobId: "j2", at: "x" });
  const kept = before.add("b1", { kind: "failed", jobId: "j1", reason: "busy" });
  const feed = new BotFeedStore(path);
  settleApprovalWaits(feed);
  assert.deepEqual(feed.open().map((i) => i.id), [kept.id]);
  assert.equal(feed.list().filter((i) => i.done).length, 2);
});

test("memory saves only over what was read; a line the bot added meanwhile is never lost", async () => {
  const s = setup("allowed", { [profile]: "# 리뷰어\n\n## 역할\n\nr\n\n## 기억\n\n- a\n" });
  const bot = { ...upgradeBots([{ ...input, id: "b1", jobs: [] }]).bots[0]! };
  assert.deepEqual(await readMemory(s.machine, bot), { ok: true, lines: ["a"] });
  s.files[profile] += "- 봇이 덧붙임\n";
  const stale = await saveMemory(s.machine, bot, ["a"], []);
  assert.match(stale.ok ? "" : stale.error, /^changed/);
  assert.ok(s.files[profile]!.includes("봇이 덧붙임"));
  assert.deepEqual(await saveMemory(s.machine, bot, ["a", "봇이 덧붙임"], ["봇이 덧붙임"]), { ok: true, lines: ["봇이 덧붙임"] });
  assert.ok(s.files[profile]!.startsWith("# 리뷰어\n\n## 역할\n\nr\n\n"));
});

test("memory refuses a missing profile and an oversize memory", async () => {
  const s = setup("allowed", { [profile]: "# 리뷰어\n\n## 기억\n\n- a\n" });
  const bot = { ...upgradeBots([{ ...input, id: "b1", jobs: [] }]).bots[0]! };
  const gone = setup("allowed");
  assert.match((await saveMemory(gone.machine, bot, [], ["x"]) as { error: string }).error, /^no_profile/);
  assert.match((await readMemory(gone.machine, bot) as { error: string }).error, /^no_profile/);
  const many = await saveMemory(s.machine, bot, ["a"], Array.from({ length: 201 }, (_, i) => `l${i}`));
  assert.match(many.ok ? "" : many.error, /^too_long/);
  const wide = await saveMemory(s.machine, bot, ["a"], ["x".repeat(501)]);
  assert.match(wide.ok ? "" : wide.error, /^too_long/);
  assert.equal(s.files[profile], "# 리뷰어\n\n## 기억\n\n- a\n");
});

test("a 내 LLM bot is refused as needs_login only on a definite no login", async () => {
  const s = setup("allowed");
  const llm = { ...input, executor: "opencode" as const, llmId: "l1" };
  const withLogin = (answer: boolean | undefined) => ({ ...s.deps, llmIds: () => ["l1"], subscription: async () => answer });
  const refused = await saveBot(withLogin(false), llm);
  assert.match(String((refused as { error: string }).error), /^needs_login/);
  assert.deepEqual(s.written, [], "nothing was written");
  assert.ok((await saveBot(withLogin(undefined), llm)).ok, "unknown allows");
  assert.ok((await saveBot(withLogin(true), { ...llm, name: "둘째" })).ok);
  assert.ok((await saveBot(withLogin(false), { ...input, name: "셋째" })).ok, "no llmId: not asked");
});

test("resolveLlm by id then name; botReport lists handles, permits and my LLMs", () => {
  const llms = [{ id: "l1", name: "GPU PC · Qwen" }];
  assert.deepEqual(resolveLlm(llms, "GPU PC · Qwen"), { ok: true, id: "l1" });
  assert.deepEqual(resolveLlm(llms, "l1"), { ok: true, id: "l1" });
  assert.match(String((resolveLlm(llms, "gpu") as { error: string }).error), /^unknown_llm/);
  const { bots } = upgradeBots([
    { id: "b1", name: "리뷰어", nodeId: "n", repoId: "r", folder: "/w", executor: "opencode", llmId: "l1", role: "PR", fresh: false, jobs: [] },
    { id: "b2", name: "정리", nodeId: "n", repoId: "r", folder: "/w", executor: "claude", role: "청소", fresh: false, paused: true, chief: true, jobs: [{ id: "j", when: { minute: 0 }, cron: "0 * * * *", instructions: "치운다", paused: true }] },
  ]);
  const report = botReport(bots, llms);
  assert.ok(report.startsWith("b1  리뷰어  @리뷰어  /w  opencode (GPU PC · Qwen)  permit:auto\n  role: PR"), report);
  assert.match(report, /b2  정리  @정리  \/w  claude  chat:auto scheduled:auto  chief  \(paused\)\n  role: 청소\n  0 \* \* \* \*: 치운다  \(paused\)/);
  assert.match(report, /b1 .*\n  role: PR$/m);
  assert.ok(report.endsWith("\n\nMy LLMs (create_bot llm): l1 GPU PC · Qwen"));
  assert.equal(botReport([], []), "No bots.");
  assert.equal(botReport([{ ...bots[0]!, helper: true }], llms), "No bots.\n\nMy LLMs (create_bot llm): l1 GPU PC · Qwen");
});

test("saveBotJob: a new or reworded job asks only for itself; a time edit and a removal ask nothing", async () => {
  const s = setup("allowed");
  const made = await saveBot(s.deps, { ...input, handle: "rev", chief: true, intro: "소개", jobs: [{ when: "daily 9:00", instructions: "가" }, { when: "daily 10:00", instructions: "나" }] });
  assert.ok(made.ok);
  const [a, b] = made.bot.jobs;
  const asked: string[] = [];
  let whole = 0;
  const deps = { ...s.deps, approve: async () => { whole++; return "allowed" as const; }, approveJob: async (_bot: unknown, job: { instructions: string }) => { asked.push(job.instructions); return "allowed" as const; } };

  const added = await saveBotJob(deps, made.bot.id, { job: { when: "daily 11:00", instructions: "다" } });
  assert.ok(added.ok);
  assert.deepEqual(asked, ["다"]);
  assert.equal(added.bot.jobs.length, 3);
  assert.deepEqual(added.bot.jobs.slice(0, 2).map((job) => job.id), [a!.id, b!.id]);

  const timed = await saveBotJob(deps, made.bot.id, { job: { id: a!.id, when: "daily 7:30", instructions: "가" } });
  assert.ok(timed.ok);
  assert.deepEqual(asked, ["다"], "time only: nothing asked");
  assert.equal(timed.bot.jobs[0]!.id, a!.id);
  assert.equal(timed.bot.jobs[0]!.cron, "30 7 * * *");

  const reworded = await saveBotJob(deps, made.bot.id, { job: { id: b!.id, when: "daily 10:00", instructions: "나 다시" } });
  assert.ok(reworded.ok);
  assert.deepEqual(asked, ["다", "나 다시"]);
  assert.equal(reworded.bot.jobs[1]!.id, b!.id);

  const removed = await saveBotJob(deps, made.bot.id, { remove: a!.id });
  assert.ok(removed.ok);
  assert.deepEqual(asked, ["다", "나 다시"]);
  assert.deepEqual(removed.bot.jobs.map((job) => job.id), [b!.id, added.bot.jobs[2]!.id]);
  assert.equal(whole, 0, "the whole-bot approval never opened");
  const kept = s.store.get(made.bot.id)!;
  assert.deepEqual([kept.handle, kept.chief, kept.intro, kept.slug, kept.picture], [made.bot.handle, true, "소개", made.bot.slug, made.bot.picture]);
});

test("saveBotJob: a refusal, a bad time and an unknown bot or job change nothing", async () => {
  const s = setup("allowed");
  const made = await saveBot(s.deps, input);
  assert.ok(made.ok);
  const before = JSON.stringify(s.store.get(made.bot.id));
  const no = { ...s.deps, approveJob: async () => "refused" as const };
  assert.deepEqual(await saveBotJob(no, made.bot.id, { job: { when: "daily 12:00", instructions: "새 일" } }), { ok: false, error: "refused" });
  const bad = await saveBotJob({ ...s.deps, approveJob: async () => { throw new Error("must not ask"); } }, made.bot.id, { job: { when: "whenever", instructions: "새 일" } });
  assert.match(String((bad as { error: string }).error), /^unsupported_schedule/);
  assert.match(String((await saveBotJob(no, "nope", { remove: "j" }) as { error: string }).error), /^unknown_bot/);
  assert.match(String((await saveBotJob(no, made.bot.id, { remove: "j-none" }) as { error: string }).error), /^unknown_job/);
  assert.equal(JSON.stringify(s.store.get(made.bot.id)), before);
});

test("saveBotJob: what changed while the question was open survives; the job itself gone or reworded is refused as changed", async () => {
  const s = setup("allowed");
  const made = await saveBot(s.deps, { ...input, handle: "rev", jobs: [{ when: "daily 9:00", instructions: "가" }, { when: "daily 10:00", instructions: "나" }] });
  assert.ok(made.ok);
  const [a, b] = made.bot.jobs;
  const during = (change: (bot: NonNullable<ReturnType<typeof s.store.get>>) => NonNullable<ReturnType<typeof s.store.get>>) => ({
    ...s.deps, approveJob: async () => { s.store.set(change(s.store.get(made.bot.id)!)); return "allowed" as const; },
  });
  const saved = await saveBotJob(during((bot) => ({ ...bot, paused: true, permit: { chat: "ask", scheduled: "ask" }, jobs: bot.jobs.map((job) => (job.id === b!.id ? { ...job, instructions: "나 손봄" } : job)) })),
    made.bot.id, { job: { id: a!.id, when: "daily 9:00", instructions: "가 다시" } });
  assert.ok(saved.ok);
  const now = s.store.get(made.bot.id)!;
  assert.equal(now.paused, true);
  assert.deepEqual(now.permit, { chat: "ask", scheduled: "ask" });
  assert.deepEqual(now.jobs.map((job) => job.instructions), ["가 다시", "나 손봄"]);

  const gone = await saveBotJob(during((bot) => ({ ...bot, jobs: bot.jobs.filter((job) => job.id !== a!.id) })), made.bot.id, { job: { id: a!.id, when: "daily 9:00", instructions: "또 다시" } });
  assert.match(String((gone as { error: string }).error), /^changed/);
  const reworded = await saveBotJob(during((bot) => ({ ...bot, jobs: bot.jobs.map((job) => (job.id === b!.id ? { ...job, instructions: "남이 고침" } : job)) })), made.bot.id, { job: { id: b!.id, when: "daily 10:00", instructions: "나 또" } });
  assert.match(String((reworded as { error: string }).error), /^changed/);
  assert.equal(s.store.get(made.bot.id)!.jobs.find((job) => job.id === b!.id)!.instructions, "남이 고침");
});

test("saveBotJob: an id the bot doesn't have, or one removed and brought back, asks; every other field stays", async () => {
  const s = setup("allowed");
  const made = await saveBot(s.deps, {
    ...input, name: "오픈", executor: "opencode", llmId: "l1", handle: "rev", paused: true, lookAround: true, browser: true, desktop: true,
    permit: { chat: "ask", scheduled: "ask" }, jobs: [{ when: "daily 9:00", instructions: "가" }],
  });
  assert.ok(made.ok);
  const asked: string[] = [];
  const deps = { ...s.deps, llmIds: () => ["l1"], approveJob: async (_bot: unknown, job: { instructions: string }) => { asked.push(job.instructions); return "allowed" as const; } };
  const id = made.bot.jobs[0]!.id;
  assert.ok((await saveBotJob(deps, made.bot.id, { job: { id: "j-none", when: "daily 8:00", instructions: "없던 것" } })).ok);
  assert.deepEqual(asked, ["없던 것"]);
  assert.ok((await saveBotJob(deps, made.bot.id, { remove: id })).ok);
  assert.ok((await saveBotJob(deps, made.bot.id, { job: { id, when: "daily 9:00", instructions: "가" } })).ok);
  assert.deepEqual(asked, ["없던 것", "가"], "same id after a removal is a new job");
  const kept = s.store.get(made.bot.id)!;
  assert.notEqual(kept.jobs.at(-1)!.id, id);
  assert.deepEqual([kept.paused, kept.lookAround, kept.browser, kept.desktop, kept.llmId, kept.permit], [true, true, true, true, "l1", { chat: "ask", scheduled: "ask" }]);
});

test("a restart from the window clears the edit it was for; a later edit retires again", async () => {
  const s = setup("allowed");
  const made = await saveBot(s.deps, input);
  assert.ok(made.ok);
  assert.ok((await saveBot(s.deps, { ...input, permit: { chat: "auto", scheduled: "auto" } }, made.bot.id)).ok);
  retiredDone(s.store, made.bot.id, "claude");
  assert.equal(s.store.get(made.bot.id)?.retired, undefined);
  // A second edit after the restart sets it again, so the next open restarts again.
  assert.ok((await saveBot(s.deps, { ...input, permit: { chat: "ask", scheduled: "auto" } }, made.bot.id)).ok);
  assert.equal(s.store.get(made.bot.id)?.retired, "claude");
});

test("after a restart onto Codex, going back to Claude reopens: Codex is what runs now", async () => {
  const s = setup("allowed");
  const made = await saveBot(s.deps, input);
  assert.ok(made.ok);
  assert.ok((await saveBot(s.deps, { ...input, executor: "codex" }, made.bot.id)).ok);
  retiredDone(s.store, made.bot.id, "claude");
  assert.equal(s.store.get(made.bot.id)?.retired, undefined);
  assert.ok((await saveBot(s.deps, { ...input }, made.bot.id)).ok);
  assert.equal(s.store.get(made.bot.id)?.retired, "codex");
});

test("a restart for an older edit leaves a newer one's retired alone", async () => {
  const s = setup("allowed");
  const made = await saveBot(s.deps, input);
  assert.ok(made.ok);
  assert.ok((await saveBot(s.deps, { ...input, executor: "codex" }, made.bot.id)).ok);
  retiredDone(s.store, made.bot.id, "codex");
  assert.equal(s.store.get(made.bot.id)?.retired, "claude");
  retiredDone(s.store, "gone", "claude");
});

test("the replaced AI's tmux session is closed by its own name, only on an SSH PC in tmux, and only with an AI retired", () => {
  const bot = { nodeId: "n1", repoId: "r1", slug: "sleuth", retired: "codex" as const };
  const ssh = { kind: "ssh", useTmux: true };
  assert.equal(retiredKillCommand(bot, ssh), tmuxKillCommand(botKey(bot), "codex"));
  assert.match(retiredKillCommand(bot, ssh)!, /^tmux kill-session -t 'lepons-[^' ]+'$/, "one named session, never the server");
  assert.notEqual(retiredKillCommand(bot, ssh), tmuxKillCommand(botKey(bot), "claude"), "not the new AI's session");
  assert.equal(retiredKillCommand(bot, { ...ssh, darwin: true }), tmuxKillCommand(botKey(bot), "codex", true), "on a Mac, on its own server");
  assert.equal(retiredKillCommand(bot, { kind: "local" }), undefined);
  assert.equal(retiredKillCommand(bot, { kind: "ssh" }), undefined);
  assert.equal(retiredKillCommand({ ...bot, retired: undefined }, ssh), undefined);
});

const settle = async (until: () => boolean) => { while (!until()) await new Promise((resolve) => setImmediate(resolve)); };

test("saves whose questions overlap never share a handle, slug or picture: checked again after the yes", async () => {
  const s = setup("allowed");
  const gates: Array<() => void> = [];
  const deps: BotDeps = { ...s.deps, approve: () => new Promise((resolve) => void gates.push(() => resolve("allowed"))) };
  const one = saveBot(deps, { ...input, handle: "rev" });
  const two = saveBot(deps, { ...input, handle: "rev2" });
  const three = saveBot(deps, { ...input, handle: "rev" });
  await settle(() => gates.length === 3);
  gates[0]!();
  const first = await one;
  gates[1]!();
  const second = await two;
  gates[2]!();
  const third = await three;
  assert.ok(first.ok && second.ok);
  assert.deepEqual([first.bot.slug, second.bot.slug], ["리뷰어", "리뷰어-2"]);
  assert.notEqual(first.bot.picture, second.bot.picture);
  assert.deepEqual(s.written, [profile, "/work/app/.lepons/bots/리뷰어-2.md"], "each its own profile file");
  assert.ok(!third.ok && third.error.startsWith("handle_taken"), JSON.stringify(third));
  assert.equal(s.store.list().length, 2);
});

test("a pause, a job's pause and a restart done while the question was open survive the save", async () => {
  const s = setup("allowed");
  const made = await saveBot(s.deps, input);
  assert.ok(made.ok);
  s.store.set({ ...made.bot, retired: "claude" });
  let open: (() => void) | undefined;
  const deps: BotDeps = { ...s.deps, approve: () => new Promise((resolve) => void (open = () => resolve("allowed"))) };
  // As update_bot passes it: the bot as it was at call time.
  const { id: _id, slug: _slug, ...rest } = { ...made.bot, retired: "claude" as const };
  const saving = saveBot(deps, { ...rest, role: "새 역할", jobs: made.bot.jobs.map((job) => ({ id: job.id, when: job.cron, instructions: job.instructions })) }, made.bot.id);
  await settle(() => open !== undefined);
  s.store.set({ ...made.bot, paused: true, jobs: made.bot.jobs.map((job) => ({ ...job, paused: true })) });
  open!();
  const saved = await saving;
  assert.ok(saved.ok);
  const stored = s.store.get(made.bot.id)!;
  assert.equal(stored.role, "새 역할");
  assert.equal(stored.paused, true);
  assert.equal(stored.jobs[0]!.paused, true);
  assert.equal(stored.retired, undefined, "the restart done meanwhile is not asked for again");
});

test("an imported bot's question shows its memory: the first 20 lines, each cut at 200, cleaned, then how many more", () => {
  const was = currentLocale();
  setLocale("ko");
  try {
    assert.equal(importMemoryNote([]), "");
    const lines = ["짧게 써\u202e", "x".repeat(250), ...Array.from({ length: 20 }, (_, i) => `줄 ${i}`)];
    const note = importMemoryNote(lines);
    assert.ok(note.startsWith("\n\n이 파일의 기억 22줄"), note);
    const shown = note.split("\n").slice(3);
    assert.equal(shown.length, 21);
    assert.equal(shown[0], "짧게 써");
    assert.equal(shown[1], `${"x".repeat(200)}…`);
    assert.equal(shown[19], "줄 17");
    assert.equal(shown[20], "+2개 더");
  } finally {
    setLocale(was);
  }
});

test("the default chief is made once, in Lepons' own folder kept off node.repos, and never while a bot is chief", async () => {
  const was = currentLocale();
  setLocale("ko");
  try {
    const node = { id: "n1", agent: "codex" as const, repos: [{ id: "r1", label: "app", path: "/work/app" }] };
    const s = setup("allowed");
    const made = defaultChiefInput(node, "/data/chief", s.store.list());
    assert.ok(made);
    assert.equal(made.repoId, CHIEF_REPO);
    assert.equal(made.handle, "리더");
    assert.equal(made.executor, "codex");
    assert.equal(made.chief, true);
    const saved = await saveBot(s.deps, made);
    assert.ok(saved.ok);
    assert.ok(s.files["/data/chief/.lepons/bots/리더.md"]);
    assert.deepEqual(node.repos.map((repo) => repo.id), ["r1"], "never added to the PC's folders");
    // Its session resolves the reserved folder to its own; another bot's unknown folder stays unknown.
    assert.equal(botRepo(node.repos, saved.bot)?.path, "/data/chief");
    assert.equal(botRepo(node.repos, { repoId: "gone", folder: "/x" }), undefined);
    assert.equal(defaultChiefInput(node, "/data/chief", s.store.list()), undefined, "made once");
    // The 총괄 moved away: still none, the default one is there.
    s.store.set({ ...saved.bot, chief: undefined });
    assert.equal(defaultChiefInput(node, "/data/chief", s.store.list()), undefined);
    // An install with a chief of its own gets none; a taken 리더 handle gives leader; an AI that takes no bots gives Claude.
    assert.equal(defaultChiefInput(node, "/d", [{ ...saved.bot, repoId: "r1", chief: true }]), undefined);
    const other = defaultChiefInput({ id: "n1", agent: "agy" as never }, "/d", [{ ...saved.bot, repoId: "r1", chief: undefined }]);
    assert.equal(other?.handle, "leader");
    assert.equal(other?.executor, "claude");
  } finally {
    setLocale(was);
  }
});

test("an old default leader still called 총괄 becomes 리더; a renamed one, or a taken handle, is left alone", async () => {
  const s = setup("allowed");
  const old = await saveBot(s.deps, { ...input, name: "총괄", handle: "총괄", repoId: CHIEF_REPO, folder: "/data/chief", chief: true });
  assert.ok(old.ok);
  assert.equal(leaderRename([{ ...old.bot, name: "내 대장" }]), undefined, "named by the person");
  assert.equal(leaderRename([{ ...old.bot, handle: "대장" }]), undefined);
  assert.equal(leaderRename([old.bot, { ...old.bot, id: "x", repoId: "r1", handle: "리더" }]), undefined, "handle taken");
  const rename = leaderRename([old.bot]);
  assert.ok(rename);
  const saved = await saveBot(s.deps, rename.input, rename.id);
  assert.ok(saved.ok);
  assert.deepEqual([saved.bot.name, saved.bot.handle, saved.bot.slug, saved.bot.chief], ["리더", "리더", old.bot.slug, true]);
  assert.equal(leaderRename([saved.bot]), undefined, "done once");
  // The other default names rename too, to the word the default creator now uses in that language.
  const was = currentLocale();
  setLocale("en");
  try {
    const en = leaderRename([{ ...old.bot, name: "Chief" }]);
    assert.equal(en?.input.name, "Leader");
    assert.equal(en?.input.handle, "리더");
    assert.ok(leaderRename([{ ...old.bot, name: "总管" }]));
  } finally {
    setLocale(was);
  }
});

test("the default chief cannot be removed; its session is never stopped for it", async () => {
  const s = setup("allowed");
  const saved = await saveBot(s.deps, { ...input, repoId: CHIEF_REPO, folder: "/data/chief", chief: true });
  assert.ok(saved.ok);
  const stopped: string[] = [];
  const removed = await removeBot(s.store, saved.bot.id, async (bot) => void stopped.push(bot.id));
  assert.equal(removed.ok, false);
  assert.match(removed.ok ? "" : removed.error, /^default_chief/);
  assert.deepEqual(stopped, []);
  assert.ok(s.store.get(saved.bot.id));
});

test("a bot's account is saved, kept through an edit, cleared by undefined, and named in the question", async () => {
  const s = setup("allowed");
  const saved = await saveBot(s.deps, { ...input, account: "login-1" });
  assert.ok(saved.ok);
  assert.equal(s.store.get(saved.bot.id)?.account, "login-1");
  const { id: _id, slug: _slug, jobs: _jobs, account: _account, ...rest } = saved.bot;
  const kept = await saveBot(s.deps, { ...rest, role: "새 역할", jobs: [] }, saved.bot.id);
  assert.ok(kept.ok);
  assert.equal(kept.bot.account, "login-1");
  const cleared = await saveBot(s.deps, { ...rest, account: undefined, jobs: [] }, saved.bot.id);
  assert.ok(cleared.ok);
  assert.equal(s.store.get(saved.bot.id)?.account, undefined);
  assert.ok(settingNotes({ ...saved.bot, account: "login-1" }, undefined, undefined, "업무").some((line) => line.includes("업무")));
});

test("update_bot's account: by id, else by name; \"\" goes back to the order; an unknown one is refused", () => {
  const list = [{ id: "", name: "각 PC의 기본 로그인" }, { id: "login-1", name: "업무" }];
  assert.deepEqual(resolveAccount(list, "업무"), { ok: true, id: "login-1" });
  assert.deepEqual(resolveAccount(list, "login-1"), { ok: true, id: "login-1" });
  assert.deepEqual(resolveAccount(list, "각 PC의 기본 로그인"), { ok: true, id: "" });
  assert.deepEqual(resolveAccount(list, ""), { ok: true, id: undefined });
  assert.equal(resolveAccount(list, "개인").ok, false);
});

test("an account follows its AI: another AI drops it unless one came with it, and a new one must be the PC's", async () => {
  const s = setup("allowed");
  const deps: BotDeps = { ...s.deps, accountIds: (agent) => (agent === "claude" ? ["", "login-1"] : ["", "login-2"]) };
  const bad = await saveBot(deps, { ...input, account: "nope" });
  assert.match(bad.ok ? "" : bad.error, /^unknown_account/);
  const saved = await saveBot(deps, { ...input, account: "login-1" });
  assert.ok(saved.ok);
  const { id: _id, slug: _slug, jobs: _jobs, ...rest } = saved.bot;
  const codex = await saveBot(deps, { ...rest, executor: "codex", jobs: [] }, saved.bot.id);
  assert.ok(codex.ok);
  assert.equal(codex.bot.account, undefined, "Claude's account is not Codex's");
  const picked = await saveBot(deps, { ...rest, executor: "codex", account: "login-2", jobs: [] }, saved.bot.id);
  assert.ok(picked.ok);
  assert.equal(picked.bot.account, "login-2");
  // One removed from 설정 since stays through an unrelated edit: only a newly set one is checked.
  const stale = await saveBot({ ...deps, accountIds: () => [""] }, { ...rest, executor: "codex", account: "login-2", role: "새 역할", jobs: [] }, saved.bot.id);
  assert.ok(stale.ok);
  const opencode = await saveBot(deps, { ...rest, executor: "opencode", jobs: [] }, saved.bot.id);
  assert.ok(opencode.ok);
  assert.equal(opencode.bot.account, undefined);
});

test("a Claude bot on an Anthropic key keeps its model; none, or another AI, is refused or dropped; a key gone since stays", async () => {
  const s = setup("allowed");
  const deps: BotDeps = { ...s.deps, accountIds: () => [""], anthropicKeys: () => ["k-ant"] };
  const bare = await saveBot(deps, { ...input, account: "k-ant" });
  assert.match(bare.ok ? "" : bare.error, /^no_model/, "an API key needs a model");
  const saved = await saveBot(deps, { ...input, account: "k-ant", model: "claude-sonnet-4-5" });
  assert.ok(saved.ok);
  assert.equal(saved.bot.model, "claude-sonnet-4-5");
  const { id: _id, slug: _slug, jobs: _jobs, ...rest } = saved.bot;
  // An unrelated edit keeps both, even once the key is gone: the run then says so rather than use the account order.
  const kept = await saveBot({ ...deps, anthropicKeys: () => [] }, { ...rest, role: "새 역할", jobs: [] }, saved.bot.id);
  assert.ok(kept.ok);
  assert.deepEqual([kept.bot.account, kept.bot.model, kept.bot.retired], ["k-ant", "claude-sonnet-4-5", undefined]);
  const moved = await saveBot(deps, { ...rest, model: "claude-opus-4-1", jobs: [] }, saved.bot.id);
  assert.ok(moved.ok);
  assert.equal(moved.bot.retired, "claude", "another model: the running session closes first");
  const codex = await saveBot(deps, { ...rest, executor: "codex", jobs: [] }, saved.bot.id);
  assert.ok(codex.ok);
  assert.deepEqual([codex.bot.account, codex.bot.model], [undefined, undefined], "a key and model only with Claude");
  const back = await saveBot(deps, { ...rest, account: undefined, model: undefined, jobs: [] }, saved.bot.id);
  assert.ok(back.ok);
  assert.deepEqual([back.bot.executor, back.bot.account, back.bot.model], ["claude", undefined, undefined]);
  const login = await saveBot({ ...deps, subscription: async () => false }, { ...input, account: "k-ant", model: "claude-sonnet-4-5" });
  assert.match(login.ok ? "" : login.error, /^needs_login/, "an API-key bot runs only with a Claude or Codex sign-in, as a 내 LLM bot");
});
