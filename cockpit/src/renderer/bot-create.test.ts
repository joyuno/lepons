import assert from "node:assert/strict";
import { test } from "node:test";
import { TEMPLATES } from "../agent/bot-templates.ts";
import { setLocale } from "../i18n/i18n.ts";
import type { BotProposal, BotRow } from "../shared/ipc.ts";
import { helperAnswer, madeOf, proposalPick, templateForm, type HelperCache } from "./bot-create.ts";

setLocale("ko");

const bot = (over: Partial<BotRow>): BotRow => ({ id: "b", slug: "b", name: "봇", handle: "봇", picture: "pic:01", nodeId: "n", repoId: "r", folder: "/f", executor: "claude", role: "r", permit: { chat: "ask", scheduled: "auto" }, fresh: false, jobs: [], ...over });

test("a template becomes a bot form: asks in chat, its schedule made paused, the handle kept unless taken", () => {
  const f = templateForm(TEMPLATES[0]!, { nodeId: "n", repoId: "r" }, "claude", "pic:04", []);
  assert.equal(f.handle, "아침브리핑");
  assert.deepEqual(f.permit, { chat: "ask", scheduled: "auto" });
  assert.equal(f.jobs.length, 1);
  assert.equal(f.jobs[0]!.paused, true);
  assert.notEqual(templateForm(TEMPLATES[0]!, { nodeId: "n", repoId: "r" }, "claude", "pic:04", ["아침브리핑"]).handle, "아침브리핑");
  assert.equal(templateForm(TEMPLATES[1]!, { nodeId: "n", repoId: "r" }, "codex", "pic:01", []).jobs.length, 0);
});

test("a template form on another AI starts from that AI's default permit", () => {
  assert.deepEqual(templateForm(TEMPLATES[1]!, { nodeId: "n", repoId: "r" }, "codex", "pic:01", []).permit, { chat: "ask", scheduled: "ask" });
});

test("a proposal card knows which of its bots were made", () => {
  const p = [{ handle: "탐정" }, { handle: "검토봇" }] as BotProposal[];
  assert.deepEqual(madeOf(p, [bot({ handle: "검토봇" })]), [false, true]);
});

test("the hidden helper never counts as a made bot", () => {
  const p = [{ handle: "도우미" }] as BotProposal[];
  assert.deepEqual(madeOf(p, [bot({ handle: "도우미", helper: true })]), [false]);
});

test("a proposal's answers go by the option's label, by its place when no label matches", () => {
  const options = [{ label: "그만두기" }, { label: "모두 만들기" }, { label: "고쳐서 만들기" }];
  assert.equal(proposalPick(options, "모두 만들기", 0), "pick:1");
  assert.equal(proposalPick(options, "고쳐서 만들기", 1), "pick:2");
  assert.equal(proposalPick([{ label: "Make all" }, { label: "Change" }, { label: "Stop" }], "그만두기", 2), "pick:2");
});

test("the helper's answer: an ok one is kept, one under way is shared, a failed one is asked again only when the person acts", async () => {
  const cache: HelperCache = new Map();
  let asked = 0;
  const fail = async () => (asked++, { ok: false as const, error: "unreachable: down" });
  const ok = async () => (asked++, { ok: true as const, id: "h" });
  const first = helperAnswer(cache, "k", true, fail);
  assert.equal(helperAnswer(cache, "k", true, fail), first, "a second draw while asking shares the ask");
  assert.equal((await first).ok, false);
  await helperAnswer(cache, "k", false, ok);
  assert.equal(asked, 1, "a redraw alone does not ask again");
  assert.deepEqual(await helperAnswer(cache, "k", true, ok), { ok: true, id: "h" });
  assert.equal(asked, 2, "the person opening the tab or picking the folder asks again");
  await helperAnswer(cache, "k", true, fail);
  assert.equal(asked, 2, "an ok answer is kept for the run");
  cache.delete("k");
  await helperAnswer(cache, "k", false, ok);
  assert.equal(asked, 3, "a forgotten answer (the helper was removed) is asked again");
});
