import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentKind } from "../agent/agents.ts";
import type { LocalLlm } from "../agent/local-llm.ts";
import type { BotRow, FeedItem } from "../shared/ipc.ts";
import { aiOf, aiOptions, draftOf, formFrom, lookShown, modelProblem, oftenTo, permitOf, quickForm, removePress, sendable, settingsProblems } from "./bot-settings.ts";
import { formOf } from "./bots-model.ts";

const bot = (over: Partial<BotRow>): BotRow => ({ id: "b", slug: "b", name: "봇", handle: "봇", picture: "pic:01", nodeId: "n", repoId: "r", folder: "/f", executor: "claude", role: "r", permit: { chat: "ask", scheduled: "auto" }, fresh: false, jobs: [], ...over });

test("a handle that is taken, reserved, too long or has a space stops the save", () => {
  const others = [bot({ id: "o", handle: "검토봇" })];
  const f = (handle: string) => settingsProblems({ ...formOf(bot({ id: "me" }), []), name: "탐정", handle }, others).handle;
  assert.equal(f("검토봇"), "bots.handle.taken");
  assert.equal(f("모두"), "bots.handle.reserved");
  assert.equal(f("a".repeat(17)), "bots.handle.long");
  assert.equal(f("버그 탐정"), "bots.handle.chars");
  assert.equal(f("탐정"), undefined);
  assert.equal(f("Docs"), undefined);
});

test("the hidden helper's handle is free; an empty or too long name stops the save", () => {
  const others = [bot({ id: "h", handle: "도우미", helper: true })];
  const form = { ...formOf(bot({ id: "me" }), []), handle: "도우미" };
  assert.deepEqual(settingsProblems(form, others), {});
  assert.equal(settingsProblems({ ...form, name: "  " }, others).name, "bots.set.nameProblem");
  assert.equal(settingsProblems({ ...form, name: "가".repeat(61) }, others).name, "bots.set.nameProblem");
});

test("Claude bots keep two permissions; Codex and OpenCode bots have one that covers scheduled runs", () => {
  assert.deepEqual(permitOf("claude", "ask", "auto"), { chat: "ask", scheduled: "auto" });
  assert.deepEqual(permitOf("claude", "auto", "ask"), { chat: "auto", scheduled: "auto" });
  assert.deepEqual(permitOf("codex", "ask", "auto"), { chat: "ask", scheduled: "ask" });
  assert.deepEqual(permitOf("opencode", "auto", "ask"), { chat: "auto", scheduled: "auto" });
});

test("the 둘러보기 제안 toggle shows only for an AI that can run read-only", () => {
  assert.equal(lookShown("claude"), true);
  assert.equal(lookShown("codex"), true);
  assert.equal(lookShown("opencode"), false);
  assert.equal(lookShown((aiOf("llm:q") as { executor: AgentKind }).executor), false);
});

test("the AI list: three AIs, then 내 LLM models, then add", () => {
  const opts = aiOptions([{ id: "q", name: "GPU PC · Qwen Coder" } as LocalLlm]);
  assert.deepEqual(opts.map((o) => o.value), ["claude", "codex", "opencode", "llm:q", "add"]);
  assert.equal(opts[3]!.group, "llm");
  assert.deepEqual(aiOf("llm:q"), { executor: "opencode", llmId: "q" });
  assert.deepEqual(aiOf("codex"), { executor: "codex" });
  assert.equal(aiOf("add"), "add");
});

test("자주 넘기는 봇: this bot's handoffs counted, most first, three at most", () => {
  const h = (id: string, from: string, to: string): FeedItem => ({ id, botId: from, at: "2026-12-15T09:00:00Z", kind: "handoff", to, mode: "handoff", text: "" });
  const feed = [h("1", "me", "a"), h("2", "me", "b"), h("3", "me", "b"), h("4", "x", "c"), h("5", "me", "d"), h("6", "me", "e"), h("7", "me", "e"), h("8", "me", "e")];
  assert.deepEqual(oftenTo(feed, "me"), ["e", "b", "a"]);
});

test("a double click never deletes: the second press counts only 400 ms after arming, and never as a double click", () => {
  assert.equal(removePress(undefined, 1000, 2), "ignore");
  assert.equal(removePress(undefined, 1000, 1), "arm");
  assert.equal(removePress(1000, 1100, 1), "ignore");
  assert.equal(removePress(1000, 1500, 2), "ignore");
  assert.equal(removePress(1000, 1400, 1), "remove");
  assert.equal(removePress(1000, 1500, 0), "remove", "Enter or Space");
});

test("a save sends only the fields the person changed, over the bot as it is now", () => {
  const then = bot({ id: "a", chief: true, role: "old", desktop: true, lookAround: true, permit: { chat: "ask", scheduled: "auto" } });
  const d = draftOf(then, []);
  d.name = "새 이름";
  // Meanwhile another bot became the chief and the role was edited elsewhere.
  const now: BotRow = { ...then, chief: undefined, role: "edited elsewhere" };
  const f = formFrom(now, d, [], false);
  assert.equal(f.name, "새 이름");
  assert.equal(f.chief, false);
  assert.equal(f.role, "edited elsewhere");
  assert.equal(f.executor, "claude");
  assert.equal(f.llmId, null);
  assert.deepEqual(f.permit, { chat: "ask", scheduled: "auto" });
  assert.equal(f.lookAround, true);
  assert.equal("desktop" in f, false, "the desktop box is not shown, so the bot keeps its value");
  d.ai = "llm:q";
  const g = formFrom(now, d, ["q"], true);
  assert.equal(g.executor, "opencode");
  assert.equal(g.llmId, "q");
  assert.equal(g.lookAround, false, "OpenCode cannot look around");
  assert.deepEqual(g.permit, { chat: "ask", scheduled: "ask" });
  assert.equal(g.desktop, true);
});

test("the account is sent only when the person picked one; 기본 sends null, which clears it", () => {
  const then = bot({ account: "login-1" });
  const d = draftOf(then, []);
  assert.equal(d.account, "login-1");
  assert.equal("account" in formFrom(then, d, [], false), false, "left alone: the bot keeps its own");
  d.account = null;
  assert.equal(formFrom(then, d, [], false).account, null);
  d.account = "";
  assert.equal(formFrom(then, d, [], false).account, "", "the PC's own login");
});

const keys = [
  { id: "or1", platform: "openrouter" as const, label: "개인" },
  { id: "ant1", platform: "anthropic" as const, label: "회사" },
  { id: "x", platform: "other" as const, label: "보관만" },
  { id: "s", platform: "server" as const, label: "GPU 서버" },
  { id: "tok", platform: "claude" as const, label: "구독 토큰" },
];

test("the AI list: the three, every LLM platform's key (not 기타, server or sign-in keys), the 내 LLMs, then the key settings", () => {
  const opts = aiOptions([{ id: "q", name: "GPU PC · Qwen Coder" } as LocalLlm], keys);
  assert.deepEqual(opts.map((o) => o.value), ["claude", "codex", "opencode", "key:openrouter:or1", "key:anthropic:ant1", "llm:q", "add"]);
  assert.deepEqual(opts.slice(3, 5).map((o) => [o.label, o.group]), [["OpenRouter · 개인", "key"], ["Anthropic · 회사", "key"]]);
  assert.equal(opts[5]!.group, "llm");
  assert.deepEqual(aiOf("key:anthropic:ant1"), { executor: "claude", key: { platform: "anthropic", id: "ant1" } });
  assert.deepEqual(aiOf("key:openrouter:or1"), { executor: "opencode", key: { platform: "openrouter", id: "or1" } });
});

test("a key's AI cannot be saved without a model from its platform's list", () => {
  assert.equal(modelProblem("claude", "", undefined), undefined, "no model field for a subscription");
  assert.equal(modelProblem("key:openrouter:or1", "", ["a/b"]), "bots.set.modelProblem");
  assert.equal(modelProblem("key:openrouter:or1", "x/y", ["a/b"]), "bots.set.modelProblem");
  assert.equal(modelProblem("key:openrouter:or1", "a/b", ["a/b"]), undefined);
  assert.equal(modelProblem("key:anthropic:ant1", "claude-sonnet-4-5", undefined), undefined, "the list not read (yet): the model as typed");
  assert.equal(modelProblem("key:anthropic:ant1", "claude-sonnet-4-5", "failed"), undefined, "no answer from the network: a valid typed model may go");
  assert.equal(modelProblem("key:anthropic:ant1", "claude-sonnet-4-5", "refused"), "keys.refused", "a refused key saves nothing, and says why");
  assert.equal(modelProblem("key:anthropic:ant1", "claude-sonnet-4-5", "nokey"), "llm.nokey");
  assert.equal(modelProblem("key:anthropic:ant1", "", undefined), "bots.set.modelTypeIt", "no list to pick from: not 'pick from the list'");
  assert.equal(modelProblem("key:anthropic:ant1", "bad model", "failed"), "bots.set.modelTypeIt");
});

test("an Anthropic key: shown as its key and model, saved as Claude on that key; a key deleted since is gone", () => {
  const plain = bot({ account: "login-1" });
  const d = draftOf(plain, [], keys);
  d.ai = "key:anthropic:ant1";
  d.model = "claude-sonnet-4-5";
  const f = formFrom(plain, d, [], false);
  assert.deepEqual([f.executor, f.account, f.model, f.llmId], ["claude", "ant1", "claude-sonnet-4-5", null]);
  const onKey = bot({ account: "ant1", model: "claude-sonnet-4-5" });
  const e = draftOf(onKey, [], keys);
  assert.deepEqual([e.ai, e.model], ["key:anthropic:ant1", "claude-sonnet-4-5"]);
  assert.equal("model" in formFrom(onKey, e, [], false), false, "left alone: nothing about the key is sent");
  e.model = "claude-opus-4-1";
  assert.deepEqual([formFrom(onKey, e, [], false).account, formFrom(onKey, e, [], false).model], ["ant1", "claude-opus-4-1"]);
  e.ai = "claude";
  const off = formFrom(onKey, e, [], false);
  assert.deepEqual([off.executor, off.account, off.model], ["claude", null, null], "back to the subscription: the key is no account of its order");
  assert.equal(draftOf(onKey, [], []).ai, "gone");
});

test("another platform's key is saved as its 내 LLM: the one made for that key and model, else one made now", async () => {
  const made: unknown[] = [];
  const there = { id: "m1", name: "OpenRouter · a/b", platform: "openrouter", baseUrl: "", model: "a/b", keyId: "or1" } as LocalLlm;
  const save = async (llm: Partial<LocalLlm>) => {
    made.push(llm);
    return { llms: [there, { ...llm, id: "m2" } as LocalLlm], folders: {}, keys: [] };
  };
  const d = draftOf(bot({}), [], keys);
  d.ai = "key:openrouter:or1";
  d.model = "a/b";
  const reused = await sendable(d, [there], save);
  assert.equal(reused.fields.ai, "llm:m1");
  assert.equal(reused.made, undefined, "one already there is never removed after a refused save");
  assert.deepEqual(made, []);
  d.model = "c/d";
  const fresh = await sendable(d, [there], save);
  assert.equal(fresh.fields.ai, "llm:m2");
  assert.equal(fresh.made, "m2", "made for this save: removed again if the bot is not saved");
  assert.deepEqual(made, [{ name: "OpenRouter · c/d", platform: "openrouter", keyId: "or1", baseUrl: "", model: "c/d" }]);
  const f = formFrom(bot({}), { ...d, ...fresh.fields }, fresh.llms.map((m) => m.id), false);
  assert.deepEqual([f.executor, f.llmId], ["opencode", "m2"]);
  const ant = { ...d, ai: "key:anthropic:ant1" };
  assert.equal((await sendable(ant, [there], save)).fields, ant, "Anthropic's goes to Claude as it is");
});

test("a bot on another platform's key reopens as that key and its model", () => {
  const there = { id: "m1", name: "OpenRouter · a/b", platform: "openrouter", baseUrl: "", model: "a/b", keyId: "or1" } as LocalLlm;
  const plain = { id: "m2", name: "Mine", baseUrl: "http://x", model: "q" } as LocalLlm;
  const or = [{ id: "or1", platform: "openrouter", label: "Mine" }] as typeof keys;
  const onIt = bot({ executor: "opencode", llmId: "m1" });
  const d = draftOf(onIt, ["m1", "m2"], or, [there, plain]);
  assert.deepEqual([d.ai, d.model], ["key:openrouter:or1", "a/b"]);
  assert.equal(formFrom(onIt, d, ["m1"], false).llmId, "m1", "left alone: still its 내 LLM");
  assert.equal(draftOf(onIt, ["m1"], [], [there]).ai, "llm:m1", "its key deleted: the 내 LLM entry as before");
  assert.equal(draftOf(bot({ executor: "opencode", llmId: "m2" }), ["m2"], or, [plain]).ai, "llm:m2", "no key: a plain 내 LLM");
});

test("a key and model as saved never block the save; a changed model is still checked", () => {
  const base = { ai: "key:anthropic:ant1", model: "retired-model" };
  assert.equal(modelProblem(base.ai, base.model, ["a/b"], base), undefined, "retired model, renamed bot");
  assert.equal(modelProblem(base.ai, base.model, "refused", base), undefined, "refused key, renamed bot");
  assert.equal(modelProblem(base.ai, "other-model", ["a/b"], base), "bots.set.modelProblem");
  assert.equal(modelProblem(base.ai, "other-model", "refused", base), "keys.refused");
  assert.equal(modelProblem("key:openrouter:or1", "retired-model", ["a/b"], base), "bots.set.modelProblem", "another key, same model");
});

test("the info panel's quick save is built on the bot as it is now, not on the row the panel was drawn from", () => {
  const drawn = bot({ executor: "claude", jobs: [] });
  const job = { id: "j1", instructions: "매일 확인", cron: "0 9 * * *" } as BotRow["jobs"][number];
  const now = bot({ executor: "codex", permit: { chat: "ask", scheduled: "ask" }, jobs: [job] });
  const f = quickForm([now], drawn, (d) => { d.chat = "auto"; }, [], keys, [], false);
  assert.equal(f.executor, "codex", "the AI changed meanwhile is kept");
  assert.equal(f.permit?.chat, "auto");
  assert.deepEqual(f.jobs?.map((each) => each.id), ["j1"], "a job added meanwhile is kept");
  assert.equal(quickForm([], drawn, (d) => { d.chat = "auto"; }, [], keys, [], false).executor, "claude", "a bot not listed: the row drawn");
});
