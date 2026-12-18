import { test } from "node:test";
import assert from "node:assert/strict";

import { upgradeBots } from "./bots.ts";
import { botFileText, importInput, MAX_BOT_FILE, parseBotFile } from "./bot-file.ts";

const err = (text: string): string => String((parseBotFile(text) as { error: string }).error);
const place = { nodeId: "n", repoId: "r", folder: "/w" };
const good = { lepons: "bot", version: 1, name: "리뷰어", handle: "리뷰어", picture: "pic:07", role: "PR", executor: "claude", jobs: [{ when: "0 9 * * *", instructions: "본다" }], chief: true, permit: { chat: "auto", scheduled: "auto" } };

test("export leaves the PC, folder, 내 LLM, permit and chief out, and memory unless asked", () => {
  const [bot] = upgradeBots([{ id: "b1", name: "리뷰어", nodeId: "n", repoId: "r", folder: "/w", executor: "opencode", llmId: "l1", role: "PR", fresh: true, chief: true, jobs: [{ id: "j1", when: { minute: 0, hour: 9 }, cron: "0 9 * * *", instructions: "본다" }] }]).bots;
  const plain = JSON.parse(botFileText(bot!));
  assert.deepEqual(Object.keys(plain).sort(), ["executor", "handle", "jobs", "lepons", "name", "picture", "role", "version"]);
  assert.deepEqual(plain.jobs, [{ when: "0 9 * * *", instructions: "본다" }]);
  assert.deepEqual(JSON.parse(botFileText(bot!, ["a"])).memory, ["a"]);
  assert.ok(botFileText(bot!).includes("\n  "));
});

test("a hostile or broken file is refused, a good one comes in paused, asking first, never chief", () => {
  assert.match(err("x".repeat(MAX_BOT_FILE + 1)), /^too_big/);
  assert.match(err("{"), /^not_json/);
  assert.match(err("[]"), /^not_a_bot_file/);
  assert.match(err(JSON.stringify({ lepons: "x" })), /^not_a_bot_file/);
  assert.match(err(JSON.stringify({ lepons: "bot", version: 2 })), /^newer_version/);
  assert.match(err(JSON.stringify({ ...good, jobs: [{ when: "*/5 * * * *", instructions: "x" }] })), /^bad_field: jobs/);
  assert.match(err(JSON.stringify({ ...good, name: " " })), /^bad_field: name/);
  assert.match(err(JSON.stringify({ ...good, role: "r".repeat(4001) })), /^bad_field: role/);
  assert.match(err(JSON.stringify({ ...good, jobs: Array(21).fill(good.jobs[0]) })), /^bad_field: jobs/);
  assert.match(err(JSON.stringify({ ...good, jobs: [{ when: "0 9 * * *", instructions: "i".repeat(4001) }] })), /^bad_field: jobs/);
  assert.match(err(JSON.stringify({ ...good, memory: Array(201).fill("a") })), /^bad_field: memory/);
  assert.match(err(JSON.stringify({ ...good, memory: ["a".repeat(501)] })), /^bad_field: memory/);
  assert.match(err(JSON.stringify({ ...good, memory: [1] })), /^bad_field: memory/);
  const parsed = parseBotFile(JSON.stringify(good));
  assert.ok(parsed.ok);
  const input = importInput(parsed.file, place, ["리뷰어"]);
  assert.equal(input.handle, "리뷰어2");
  assert.deepEqual(input.permit, { chat: "ask", scheduled: "auto" });
  assert.equal(input.chief, undefined);
  assert.equal(input.jobs[0]!.paused, true);
  assert.equal(input.picture, "pic:07");
  assert.deepEqual([input.nodeId, input.repoId, input.folder, input.fresh], ["n", "r", "/w", false]);
});

test("odd executor, bad picture and bad handle are fixed, not trusted", () => {
  const p = parseBotFile(JSON.stringify({ ...good, executor: "/bin/sh", picture: "../x", handle: "a b!", llmId: "l1", memory: ["m"] }));
  assert.ok(p.ok);
  assert.equal(p.file.executor, "claude");
  assert.equal(p.file.picture, "");
  assert.deepEqual(p.file.memory, ["m"]);
  const input = importInput(p.file, place, []);
  assert.equal(input.picture, undefined);
  assert.equal(input.handle, "ab");
  assert.equal("llmId" in input, false);
  assert.equal(input.executor, "claude");
});

test("an intro goes through export, parse and import; prototype keys are ignored", () => {
  const [bot] = upgradeBots([{ id: "b1", name: "리뷰어", nodeId: "n", repoId: "r", folder: "/w", executor: "claude", role: "PR", intro: "PR을 봐요", jobs: [] }]).bots;
  const parsed = parseBotFile(botFileText(bot!));
  assert.ok(parsed.ok);
  assert.equal(importInput(parsed.file, place, []).intro, "PR을 봐요");
  assert.match(err(JSON.stringify({ ...good, intro: "😀".repeat(61) })), /^bad_field: intro/);
  const hostile = parseBotFile(`{"lepons":"bot","version":1,"name":"a","role":"r","jobs":[],"__proto__":{"chief":true},"constructor":{"x":1}}`);
  assert.ok(hostile.ok);
  assert.deepEqual(Object.keys(hostile.file).sort(), ["executor", "handle", "jobs", "lepons", "name", "picture", "role", "version"]);
  assert.equal(importInput(hostile.file, place, []).chief, undefined);
});
