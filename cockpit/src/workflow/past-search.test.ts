import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { zstdCompressSync } from "node:zlib";
import type { PastFound } from "../shared/ipc.ts";
import { parsePastSearch, remotePastSearchScript, searchPastLocal, searchPastRemote } from "./past-search.ts";
import { projectSlug } from "./transcript.ts";

const folder = "/home/u/app";
const uuid = (n: number) => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;
const user = (content: unknown, more: object = {}) => ({ parentUuid: null, isSidechain: false, type: "user", message: { role: "user", content }, entrypoint: "cli", ...more });
const reply = (...content: object[]) => ({ parentUuid: null, isSidechain: false, message: { model: "claude-x", id: "m", type: "message", role: "assistant", content }, type: "assistant" });
const words = (text: string) => ({ type: "text", text });
const title = (aiTitle: string) => ({ type: "ai-title", aiTitle });
const meta = (cwd: string, source: unknown = "cli") => ({ timestamp: "2026-10-28T00:00:00Z", ordinal: 0, type: "session_meta", payload: { id: "x", timestamp: "", cwd, source } });
const item = (type: string, text: string) => ({ timestamp: "2026-10-28T00:00:00Z", ordinal: 1, type: "event_msg", payload: { type: "item_completed", thread_id: "t", item: { type, id: "i", content: [{ type: type === "UserMessage" ? "text" : "Text", text }] } } });

/** A throwaway home; `at` counts seconds, so a later one is newer. */
function scene() {
  const home = mkdtempSync(join(tmpdir(), "past-search-")).replaceAll("\\", "/");
  const jsonl = (lines: unknown[]) => lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n") + "\n";
  const put = (path: string, data: string | Buffer, at: number) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, data); utimesSync(path, 1_700_000_000 + at, 1_700_000_000 + at); };
  const claudeDir = `${home}/.claude/projects/${projectSlug(folder)}`;
  const day = `${home}/.codex/sessions/2026/10/28`;
  return {
    home,
    claude: (n: number, ...lines: unknown[]) => put(`${claudeDir}/${uuid(n)}.jsonl`, jsonl(lines), n),
    codex: (n: number, ...lines: unknown[]) => put(`${day}/rollout-2026-10-28T00-00-00-${uuid(n)}.jsonl`, jsonl(lines), n),
    packed: (n: number, ...lines: unknown[]) => put(`${day}/rollout-2026-10-28T00-00-00-${uuid(n)}.jsonl.zst`, zstdCompressSync(jsonl(lines)), n),
    index: (...lines: unknown[]) => put(`${home}/.codex/session_index.jsonl`, jsonl(lines), 0),
    here: (query: string, signal = new AbortController().signal) => searchPastLocal(folder, "app", query, signal, home),
    there: async (query: string) => parsePastSearch((await promisify(execFile)("sh", ["-c", remotePastSearchScript(claudeDir, folder, query)], { env: { ...process.env, HOME: home }, maxBuffer: 1 << 26 })).stdout, "app", query),
  };
}
const ids = (found: PastFound[]) => found.map(({ past }) => Number(past.id.slice(0, 8)));
/** Both ways of searching give the same. */
async function both(at: ReturnType<typeof scene>, query: string): Promise<PastFound[]> {
  const here = await at.here(query);
  assert.deepEqual(await at.there(query), here, `the script differs for ${query}`);
  return here;
}

test("the person's and the AI's words are found, newest talk first, by either agent", async () => {
  const at = scene();
  at.claude(1, user("배포 절차를 정리해줘"), title("옛 대화"));
  at.claude(2, user("안녕"), reply(words("배포는 끝났어요")), title("새 대화"));
  at.codex(3, meta(folder), item("UserMessage", "배포 확인"), item("AgentMessage", "네"));
  at.codex(4, meta("/elsewhere"), item("UserMessage", "배포 확인"));
  at.index({ id: uuid(3), thread_name: "코덱스 대화" });
  const found = await both(at, "배포");
  assert.deepEqual(found.map(({ past }) => [past.agent, past.title]), [["codex", "코덱스 대화"], ["claude", "새 대화"], ["claude", "옛 대화"]]);
  assert.equal(found[1]!.snippet, "배포는 끝났어요");
  assert.equal(found[1]!.past.at, 1_700_000_002_000);
});

test("another folder's rollout that quotes a listing is not this folder's, and one is not listed twice", async () => {
  const at = scene();
  at.codex(1, meta(folder), { ...meta(folder), type: "turn_context" }, item("UserMessage", "needle"));
  at.codex(2, meta("/elsewhere"), item("UserMessage", "==> /home/u/app/x <== needle"));
  assert.deepEqual(ids(await both(at, "needle")), [1]);
});

test("one result a talk: its newest match, about 80 characters on one line", async () => {
  const at = scene();
  at.claude(1, user("needle first"), reply(words(`${"가나다 ".repeat(60)}\n\nthe Needle\tnow ${"라마바 ".repeat(60)}`)), user("bye"));
  const [only, ...rest] = await both(at, "needle");
  assert.equal(rest.length, 0);
  assert.match(only!.snippet, /^….*the Needle now.*…$/);
  assert.ok(only!.snippet.length < 110 && !/[\n\t]/.test(only!.snippet));
});

test("only words count: no tool input or output, thinking, sidechain, system or program text", async () => {
  const at = scene();
  at.claude(1,
    user([{ type: "tool_result", tool_use_id: "t", content: "needle" }], { toolUseResult: { content: "needle" } }),
    reply({ type: "tool_use", id: "t", name: "Write", input: { content: "needle", text: "needle", prompt: "needle" } }),
    reply({ type: "thinking", thinking: "needle" }),
    user("needle", { isSidechain: true }), user("needle", { isMeta: true }), user("needle", { isCompactSummary: true }),
    user("<task-notification>needle</task-notification>", { origin: { kind: "task-notification" } }),
    user("<local-command-stdout>needle</local-command-stdout>"),
    { type: "system", content: "needle" }, { type: "last-prompt", lastPrompt: "needle" },
    { type: "api-request-blob", message: { role: "user", content: [words("needle")] } },
    user("hello", { cwd: "/needle", gitBranch: "needle" }));
  at.claude(2, { ...user("needle"), entrypoint: "sdk-cli" });
  at.codex(3, meta(folder), item("Reasoning", "needle"), item("UserMessage", "<environment_context>needle"),
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "needle" }] } });
  at.codex(4, meta(folder, { subagent: { thread_spawn: {} } }), item("UserMessage", "needle"));
  assert.deepEqual(await both(at, "needle"), []);
});

test("quotes, backslashes, regex characters, apostrophes and other scripts' capitals", async () => {
  const at = scene();
  const texts = [`say "hi" to C:\\Users\\me`, "f(a[0]) = $x^2 | {y}*z?", "don't stop", "ÉCOLE Привет", "Claude 대화 [보기]", "plain text"];
  texts.forEach((text, index) => at.claude(index + 1, user(text)));
  await Promise.all(([[`SAY "hi"`, 1], ["c:\\users\\ME", 1], ["(A[0]) = $X^2 | {Y}*Z?", 2], ["DON'T", 3], ["école ПРИВЕТ", 4], ["claude 대화 [", 5], ["보기]", 5], [".*", 0], ["f.a", 0]] as const)
    .map(async ([query, n]) => assert.deepEqual(ids(await both(at, query)), n ? [n] : [], query)));
});

test("what was typed while the AI worked, and words beside a picture", async () => {
  const at = scene();
  at.claude(1, { parentUuid: null, isSidechain: false, attachment: { type: "queued_command", prompt: "needle", origin: { kind: "human" } }, type: "attachment" });
  const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD".repeat(900_000) } };
  at.claude(2, user("before"), user([picture, words("needle here")]), user("after"));
  assert.deepEqual(ids(await both(at, "needle")), [2, 1]);
  assert.deepEqual(ids(await both(at, "after")), [2]);
});

test("a line longer than a read, and a last line with no end", async () => {
  const at = scene();
  at.claude(1, user([{ type: "tool_result", tool_use_id: "t", content: "x".repeat(3_000_000) }]), user("needle one"), JSON.stringify(user("y".repeat(2_500_000))), user("tail"));
  assert.deepEqual(ids(await at.here("needle")), [1]);
  assert.deepEqual(ids(await at.here("tail")), [1]);
  writeFileSync(join(at.home, ".claude", "projects", projectSlug(folder), `${uuid(2)}.jsonl`), JSON.stringify(user("no end needle")));
  assert.equal((await at.here("needle")).length, 2);
});

test("a rollout Codex packed is searched here, once if it is there twice", async () => {
  const at = scene();
  at.packed(1, meta(folder), item("AgentMessage", "packed needle"));
  at.packed(2, meta(folder), item("AgentMessage", "needle"));
  at.codex(2, meta(folder), item("AgentMessage", "needle"));
  const found = await at.here("needle");
  assert.deepEqual(ids(found), [2, 1]);
  assert.equal(found[1]!.snippet, "packed needle");
});

test("at most 30 a folder, the newest", async () => {
  const at = scene();
  for (let n = 1; n <= 33; n++) at.claude(n, user("needle"));
  assert.deepEqual(ids(await at.here("needle")), Array.from({ length: 30 }, (_, i) => 33 - i));
  // The script's own stop is only read here: thirty records through Git Bash take 18 s.
  assert.match(remotePastSearchScript("", folder, "needle"), /-lt 30 \]/);
});

test("a stopped search ends; a folder with no record finds nothing", async () => {
  const at = scene();
  assert.deepEqual(await both(at, "needle"), []);
  at.claude(1, user("needle"));
  assert.deepEqual(await at.here("needle", AbortSignal.abort()), []);
  const stop = new AbortController();
  at.claude(2, user("x".repeat(100)), ...Array.from({ length: 60_000 }, () => user("needle")));
  const going = at.here("needle", stop.signal);
  setTimeout(() => stop.abort(), 5);
  assert.ok((await going).length <= 1);
});

test("a reply cut off before its end is no answer", () => {
  assert.equal(parsePastSearch("motd\n", "app", "x"), null);
});

test("over SSH: the reply is read as it comes, and stopping drops the connection", async () => {
  const start = () => {
    const channel = Object.assign(new EventEmitter(), { setEncoding() {}, stderr: Object.assign(new EventEmitter(), { resume() {} }) });
    let ended = 0;
    return { channel, end: () => { ended++; channel.emit("close"); }, ended: () => ended };
  };
  const asked: string[] = [];
  const line = start();
  const answer = searchPastRemote(async (script) => { asked.push(script); return line; }, "/h/.claude/projects/-a", folder, "app", "needle", new AbortController().signal);
  await Promise.resolve();
  line.channel.emit("data", `@@ 1700000001 /h/${uuid(1)}.jsonl\n${JSON.stringify(user("a needle"))}\n@@cod`);
  line.channel.emit("data", "ex\n@@index\n");
  line.channel.emit("close");
  assert.deepEqual((await answer)?.map(({ snippet }) => snippet), ["a needle"]);
  assert.equal(asked.length, 1);

  const stop = new AbortController();
  const dropped = start();
  const stopped = searchPastRemote(async () => dropped, "", folder, "app", "needle", stop.signal);
  await Promise.resolve();
  stop.abort();
  assert.equal(await stopped, null);
  assert.equal(dropped.ended(), 1);
  assert.equal(await searchPastRemote(async () => undefined, "", folder, "app", "needle", new AbortController().signal), null);
});
