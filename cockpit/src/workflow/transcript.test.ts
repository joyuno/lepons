import { test } from "node:test";
import assert from "node:assert/strict";

import { heldPictures, parseTranscript, projectSlug, transcriptId } from "./transcript.ts";
import type { WorkflowItem } from "../shared/ipc.ts";
import { compactLine } from "../agent/bots.ts";

// The slug rule was read off the real directory Claude Code created for this
// very repository, not inferred from documentation.
test("a working directory maps to its transcript directory name", () => {
  assert.equal(projectSlug("C:\\Users\\admin\\projects\\lepons"), "C--Users-admin-projects-lepons");
  assert.equal(
    projectSlug("C:\\Users\\admin\\projects\\lepons\\.worktrees\\m0-probes"),
    "C--Users-admin-projects-lepons--worktrees-m0-probes",
  );
});

const line = (entry: unknown): string => JSON.stringify(entry);

const user = (content: unknown, extra: object = {}) => line({ type: "user", timestamp: "2026-08-04T01:00:00.000Z", message: { role: "user", content }, ...extra });
const says = (text: string) => line({ type: "assistant", timestamp: "2026-08-04T01:00:01.000Z", message: { content: [{ type: "text", text }] } });
const agent = (id: string) => line({ type: "assistant", timestamp: "2026-08-04T01:00:01.000Z", message: { content: [{ type: "tool_use", id, name: "Agent", input: { description: "scan" } }] } });
const back = (id: string, text: string) => user([{ type: "tool_result", tool_use_id: id, content: text }]);
const LAUNCH = "Async agent launched successfully. agentId: a1b2 (internal ID, do not mention)\noutput_file: x";

test('a background subagent read "Async agent launched successfully." as done: it runs until its notification', () => {
  const flow = (...rows: string[]) => parseTranscript([user("go"), agent("t1"), back("t1", LAUNCH), ...rows].join("\n")).events.at(1);
  assert.equal((flow() as { result?: string }).result, undefined, "launched is not finished");
  assert.equal((flow() as { background?: true }).background, true, "marked, so a later prompt does not stop it (subState)");
  const byCall = flow(user("<task-notification><task-id>a1b2</task-id><tool-use-id>t1</tool-use-id><status>completed</status><summary>Agent done</summary><result>세 군데 찾았습니다.</result></task-notification>"));
  assert.deepEqual([(byCall as { result?: string }).result, typeof (byCall as { resultAt?: number }).resultAt], ["세 군데 찾았습니다.", "number"]);
  const byAgent = flow(user([{ type: "text", text: "<task-notification><task-id>a1b2</task-id><status>completed</status><result>찾았습니다.</result></task-notification>" }]));
  assert.equal((byAgent as { result?: string }).result, "찾았습니다.");
  const stopped = flow(user("<task-notification><task-id>a1b2</task-id><tool-use-id>t1</tool-use-id><status>killed</status><summary>Agent was stopped</summary></task-notification>"));
  assert.equal((stopped as { result?: string }).result, "Agent was stopped", "no result: what it says happened");
  const plain = flow(user("<task-notification><task-id>a1b2</task-id><status>completed</status><summary>Agent done</summary></task-notification>"));
  assert.equal((plain as { result?: string }).result, "", "finished, with nothing to say");
  const other = flow(user("<task-notification><task-id>zz</task-id><tool-use-id>t9</tool-use-id><result>not ours</result></task-notification>"));
  assert.equal((other as { result?: string }).result, undefined, "someone else's notification");
  assert.equal((parseTranscript([user("go"), agent("t1"), back("t1", "바로 끝났습니다.")].join("\n")).events.at(1) as { result?: string }).result, "바로 끝났습니다.", "one in the foreground comes back at once");
});

const queued = (prompt: unknown, origin: object | undefined) => line({ type: "attachment", timestamp: "2026-08-04T01:00:02.000Z", attachment: { type: "queued_command", prompt, ...(origin ? { origin } : {}) } });

test("what arrives while a turn runs is an attachment: a subagent read as running, and the goal stayed on the older ask", () => {
  const notification = "<task-notification><task-id>a1b2</task-id><status>completed</status><result>세 군데 찾았습니다.</result></task-notification>";
  const { events } = parseTranscript([user("go"), agent("t1"), back("t1", LAUNCH), queued(notification, { kind: "task-notification" }), says("끝.")].join("\n"));
  assert.equal((events.at(1) as { result?: string }).result, "세 군데 찾았습니다.");
  assert.deepEqual(events.map((e) => e.kind), ["prompt", "subagent", "note"], "a notification is no prompt");
  const asked = (...rows: string[]) => parseTranscript([user("옛 지시"), says("보고 있어요."), ...rows].join("\n")).events.filter((e) => e.kind === "prompt").map((e) => (e as { text: string }).text);
  assert.deepEqual(asked(queued("그거 말고 B로 해 줘", { kind: "human" })), ["옛 지시", "그거 말고 B로 해 줘"]);
  assert.deepEqual(asked(queued("다른 세션이 보낸 말", { kind: "peer" })), ["옛 지시"], "not the operator");
  assert.deepEqual(asked(line({ type: "attachment", attachment: { type: "todo_reminder" } })), ["옛 지시"]);
});

const PASTED = `<pasted_content id="p1">\n${"npm ERR! code 1\n".repeat(40)}</pasted_content id="p1">`;

test("what the operator said after a paste read as the paste, or went: the paste goes, and only a paste stays", () => {
  const prompt = (text: string, full = false) => (parseTranscript(user(text), full).events[0] as { text: string }).text;
  assert.equal(prompt(`${PASTED}\n\n이 오류 왜 나요?`), "이 오류 왜 나요?");
  assert.equal(prompt(`먼저 봐 줘\n${PASTED}\n그다음 고쳐 줘`), "먼저 봐 줘\n\n그다음 고쳐 줘");
  assert.ok(prompt(PASTED).startsWith('<pasted_content id="p1">\nnpm ERR!'), "only a paste: the paste, clipped");
  assert.ok(prompt(`${PASTED}\n\n이 오류 왜 나요?`, true).includes("npm ERR!"), "the phone's conversation keeps all of it");
  assert.ok(!prompt(`\n\n${PASTED}\n\n이 오류 왜 나요?`, true).includes("pasted_content"), "the chat shows the words, not the tags");
  assert.ok(prompt(`\n\n${PASTED}`, true).startsWith("npm ERR!"));
  assert.equal(prompt('\n\n<pasted_content id="4b">\ndrwx-\n</pasted_content id="4b">\n\n\n<pasted_content id="4b">\n-----\n</pasted_content id="4b">', true), "drwx------", "pieces join as typed");
});

test('the goal read "This session is being continued…" after a compaction: the summary is not a prompt', () => {
  const { events } = parseTranscript([user("장바구니 고쳐 줘"), user("This session is being continued from a previous conversation.", { isCompactSummary: true, isVisibleInTranscriptOnly: true }), says("고쳤습니다.")].join("\n"));
  assert.deepEqual(events.map((e) => [e.kind, (e as { text?: string }).text]), [["prompt", "장바구니 고쳐 줘"], ["note", "고쳤습니다."]]);
});

test("a slash command or a paste kept the last turn's goal: both are the operator speaking", () => {
  const prompts = (content: string) => parseTranscript([user("옛 지시"), says("끝."), user(content)].join("\n")).events.filter((e) => e.kind === "prompt").map((e) => (e as { text: string }).text);
  assert.deepEqual(prompts("<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>src/cart.ts</command-args>"), ["옛 지시", "/review src/cart.ts"]);
  assert.deepEqual(prompts("<command-message>review</command-message>\n<command-name>/review</command-name>"), ["옛 지시", "/review"]);
  assert.deepEqual(prompts('<pasted_content id="p1">\nnpm ERR!'), ["옛 지시", '<pasted_content id="p1">\nnpm ERR!']);
  assert.deepEqual(prompts("<command-name>/model</command-name>\n<command-message>model</command-message>"), ["옛 지시"], "a local command stays out");
  assert.deepEqual(prompts("<local-command-stdout>ok</local-command-stdout>"), ["옛 지시"]);
  // A bot's /compact Lepons typed (bot-scheduler.ts) is nobody's prompt, however Claude keeps it; one a person types is.
  const auto = compactLine({ slug: "리뷰어", folder: "/work/앱" });
  const args = auto.slice("/compact ".length);
  assert.deepEqual(prompts(`<command-message>compact</command-message>\n<command-name>/compact</command-name>\n<command-args>${args}</command-args>`), ["옛 지시"]);
  assert.deepEqual(prompts(auto), ["옛 지시"]);
  assert.deepEqual(prompts("<command-message>compact</command-message>\n<command-name>/compact</command-name>\n<command-args>표만 남겨</command-args>"), ["옛 지시", "/compact 표만 남겨"]);
});

test("a turn longer than the kept story still has its prompt", () => {
  const { events } = parseTranscript([user("긴 작업"), ...Array.from({ length: 100 }, (_, i) => says(`step ${i}.`))].join("\n"));
  assert.deepEqual([events[0]?.kind, (events[0] as { text?: string }).text, events.length], ["prompt", "긴 작업", 81]);
});

test("prompts, narration, and subagent dispatch/result come through in order", () => {
  const jsonl = [
    line({ type: "ai-title", aiTitle: "테스트 세션" }),
    line({
      type: "user",
      timestamp: "2026-08-04T01:00:00.000Z",
      message: { role: "user", content: "지도를 고쳐줘" },
    }),
    line({
      type: "assistant",
      timestamp: "2026-08-04T01:00:05.000Z",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "코드부터 읽겠습니다." },
          {
            type: "tool_use",
            id: "toolu_1",
            name: "Agent",
            input: { description: "QA 검증", prompt: "지도를 실제로 클릭해서 검증해라", subagent_type: "general-purpose" },
          },
        ],
      },
    }),
    line({
      type: "user",
      timestamp: "2026-08-04T01:02:00.000Z",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "검증 완료, 이상 없음" }],
      },
    }),
  ].join("\n");

  const flow = parseTranscript(jsonl);
  assert.equal(flow.title, "테스트 세션");
  assert.equal(flow.events.length, 3);

  const [prompt, note, agent] = flow.events;
  assert.deepEqual(prompt, { kind: "prompt", at: Date.parse("2026-08-04T01:00:00.000Z"), text: "지도를 고쳐줘" });
  assert.equal(note!.kind, "note");
  assert.equal((note as { text: string }).text, "코드부터 읽겠습니다.");
  assert.equal(agent!.kind, "subagent");
  const dispatched = agent as { description: string; instructions: string; agentType?: string; result?: string; resultAt?: number };
  assert.equal(dispatched.description, "QA 검증");
  assert.equal(dispatched.instructions, "지도를 실제로 클릭해서 검증해라");
  assert.equal(dispatched.agentType, "general-purpose");
  assert.equal(dispatched.result, "검증 완료, 이상 없음");
  assert.equal(dispatched.resultAt, Date.parse("2026-08-04T01:02:00.000Z"));
});

test("tag-shaped user entries and sidechain turns are not part of the story", () => {
  const jsonl = [
    line({ type: "user", message: { content: "<task-notification>...</task-notification>" } }),
    line({ type: "user", isSidechain: true, message: { content: "서브에이전트 내부 프롬프트" } }),
    line({
      type: "assistant",
      isSidechain: true,
      message: { content: [{ type: "text", text: "서브에이전트 내부 응답" }] },
    }),
    line({ type: "queue-operation", operation: "enqueue", content: "무관한 큐 항목" }),
  ].join("\n");

  assert.deepEqual(parseTranscript(jsonl).events, []);
});

test("a result arriving as text blocks is flattened; a missing result stays open", () => {
  const jsonl = [
    line({
      type: "assistant",
      timestamp: "2026-08-04T01:00:00.000Z",
      message: {
        role: "assistant",
        content: [
          { type: "tool_use", id: "toolu_a", name: "Task", input: { description: "빌드", prompt: "빌드해라" } },
          { type: "tool_use", id: "toolu_b", name: "Task", input: { description: "테스트", prompt: "테스트해라" } },
        ],
      },
    }),
    line({
      type: "user",
      timestamp: "2026-08-04T01:01:00.000Z",
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_a",
            content: [{ type: "text", text: "빌드 성공" }, { type: "text", text: "0 warnings" }],
          },
        ],
      },
    }),
  ].join("\n");

  const events = parseTranscript(jsonl).events as Array<{ description: string; result?: string }>;
  assert.equal(events.length, 2);
  assert.equal(events[0]!.result, "빌드 성공\n0 warnings");
  assert.equal(events[1]!.result, undefined);
});

test("tool calls pool into one action row, flushed when narration resumes", () => {
  const jsonl = [
    line({
      type: "assistant",
      timestamp: "2026-08-04T01:00:00.000Z",
      message: {
        role: "assistant",
        content: [
          { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "C:\\repo\\src\\map.ts" } },
          { type: "tool_use", id: "t2", name: "Bash", input: { command: "npm test", description: "테스트 실행" } },
          { type: "tool_use", id: "t3", name: "Edit", input: { file_path: "C:\\repo\\src\\map.ts" } },
          { type: "tool_use", id: "t4", name: "TaskUpdate", input: { taskId: 1 } },
        ],
      },
    }),
    line({
      type: "assistant",
      timestamp: "2026-08-04T01:01:00.000Z",
      message: { role: "assistant", content: [{ type: "text", text: "수정 완료." }] },
    }),
  ].join("\n");

  const events = parseTranscript(jsonl).events;
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], {
    kind: "action",
    at: Date.parse("2026-08-04T01:00:00.000Z"),
    text: "Edit map.ts  ·  Bash · 테스트 실행",
    labels: ["Edit map.ts", "Bash · 테스트 실행", "Edit map.ts"],
    paths: ["C:\\repo\\src\\map.ts"],
  });
  assert.equal(events[1]!.kind, "note");
  // The phone's read keeps base names only.
  assert.equal("paths" in parseTranscript(jsonl, true).events[0]!, false);
});

test("Lepons shared reads get a label, its other tools stay unlabelled", () => {
  const jsonl = line({
    type: "assistant",
    timestamp: "2026-08-04T01:00:00.000Z",
    message: {
      role: "assistant",
      content: [
        { type: "tool_use", id: "t1", name: "mcp__lepons__read_file", input: { repo: "r", path: "src/api/orders.ts" } },
        { type: "tool_use", id: "t2", name: "mcp__lepons__search_repo", input: { repo: "r", pattern: "orders" } },
        { type: "tool_use", id: "t3", name: "mcp__lepons__list_repos", input: {} },
      ],
    },
  });
  assert.deepEqual((parseTranscript(jsonl).events[0] as { labels: string[] }).labels, ["Lepons read orders.ts", "Lepons search orders"]);
});

test("long text clips at a sentence boundary, not mid-word", () => {
  const first = "이 문장은 온전히 살아남아야 한다.";
  const jsonl = line({
    type: "assistant",
    timestamp: "2026-08-04T01:00:00.000Z",
    message: { role: "assistant", content: [{ type: "text", text: first + " " + "긴 설명 ".repeat(60) }] },
  });
  const note = parseTranscript(jsonl).events[0] as { text: string };
  assert.ok(note.text.startsWith(first), "the first full sentence survives");
  assert.ok(note.text.endsWith("…"));
  assert.ok(note.text.length <= 221);
});

test("malformed lines are skipped without losing the rest", () => {
  const jsonl = [
    "not json at all {",
    line({ type: "user", timestamp: "2026-08-04T01:00:00.000Z", message: { content: "정상 프롬프트" } }),
  ].join("\n");
  const flow = parseTranscript(jsonl);
  assert.equal(flow.events.length, 1);
  assert.equal((flow.events[0] as { text: string }).text, "정상 프롬프트");
});

test("metadata strings are not shown as user messages", () => {
  const at = "2026-08-04T01:00:00.000Z";
  const jsonl = [
    line({ type: "user", timestamp: at, isMeta: true, message: { content: "Automatically injected instructions" } }),
    line({ type: "user", timestamp: at, message: { content: "An actual user request" } }),
  ].join("\n");
  assert.deepEqual(parseTranscript(jsonl, true).events.map((e) => e.kind === "prompt" ? e.text : ""), ["An actual user request"]);
});

test("a prompt sent with an image starts a turn; tool results and interruptions do not", () => {
  const at = "2026-08-04T01:00:00.000Z";
  const jsonl = [
    line({ type: "user", timestamp: at, message: { content: [{ type: "image", source: {} }, { type: "text", text: "이 화면 고쳐 줘" }] } }),
    line({ type: "user", timestamp: at, message: { content: [{ type: "image", source: {} }] } }),
    line({ type: "user", timestamp: at, message: { content: [{ type: "text", text: "[Request interrupted by user]" }] } }),
    line({ type: "user", timestamp: at, isMeta: true, message: { content: [{ type: "text", text: "Caveat: meta" }] } }),
    line({ type: "user", timestamp: at, message: { content: [{ type: "tool_result", tool_use_id: "x", content: "ok" }] } }),
  ].join("\n");
  // The image-only prompt was cancelled before any answer: it goes.
  assert.deepEqual(parseTranscript(jsonl).events.map((e) => (e as { text: string }).text), ["이 화면 고쳐 줘"]);
});

// Rows in the order real records have them, as counted across local Claude Code
// 2.1.268-2.1.317 records (row types and fields only); the words are made up.
const row = (type: string, at: number, fields: object) => line({ parentUuid: "p", isSidechain: false, version: "2.1.317", type, timestamp: new Date(1_800_000_000_000 + at * 1000).toISOString(), ...fields });
const said = (at: number, text: string, fields: object = {}) => row("user", at, { message: { role: "user", content: text }, promptId: "x", origin: { kind: "human" }, promptSource: "typed", ...fields });
const mark = (at: number, text = "[Request interrupted by user]") => row("user", at, { message: { role: "user", content: [{ type: "text", text }] } });
const replied = (at: number, content: object[], stop = "end_turn") => row("assistant", at, { message: { role: "assistant", content, stop_reason: stop } });
const paperwork = (at: number) => [
  row("attachment", at, { attachment: { type: "x" } }),
  line({ type: "last-prompt", lastPrompt: "x", sessionId: "s" }),
  line({ type: "file-history-snapshot" }),
  line({ type: "api-request", id: "r", timestamp: new Date(1_800_000_000_000 + at * 1000).toISOString() }),
];
const texts = (jsonl: string) => parseTranscript(jsonl, true).events.map((e) => (e as { text: string }).text);

test("a prompt cancelled before any answer goes, and the corrected one stands alone", () => {
  assert.deepEqual(texts([said(0, "틀린 지시", { uuid: "a" }), ...paperwork(0), mark(2), line({ type: "cost-state" }), said(9, "고친 지시"), replied(12, [{ type: "text", text: "네." }])].join("\n")), ["고친 지시", "네."]);
  assert.deepEqual(texts([said(0, "틀린 지시"), replied(1, [{ type: "thinking", thinking: "" }], "tool_use"), mark(2)].join("\n")), [], "thinking is no answer");
});

test("tools the story leaves out are still work: the prompt stays, and the mark has a row to sit on", () => {
  const events = parseTranscript([
    said(0, "돌려 줘"),
    replied(1, [{ type: "tool_use", id: "t", name: "PowerShell", input: { command: "npm test" } }], "tool_use"),
    row("user", 2, { message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", is_error: true, content: "x" }] } }),
    mark(2, "[Request interrupted by user for tool use]"),
    said(3, "다시"),
  ].join("\n"), true).events;
  assert.deepEqual(events.map((e) => [e.kind, (e as { text: string }).text, e.kind !== "prompt" && e.cancelled === true]), [
    ["prompt", "돌려 줘", false], ["action", "PowerShell", true], ["prompt", "다시", false],
  ]);
  assert.deepEqual(texts([said(0, "먼저"), replied(1, [{ type: "tool_use", id: "t", name: "PowerShell", input: {} }], "tool_use"), said(2, "다음", { parentUuid: "t" }), mark(3)].join("\n")), ["먼저"], "the work was the turn before");
});

test("cancelled so soon that no mark is written: the next prompt takes the same parent, and the first goes", () => {
  const corrected = [said(0, "틀린 지시", { uuid: "a", parentUuid: "root" }), ...paperwork(0), said(7, "고친 지시", { parentUuid: "root" }), replied(9, [{ type: "text", text: "네." }])];
  assert.deepEqual(texts(corrected.join("\n")), ["고친 지시", "네."]);
  assert.deepEqual(texts([said(0, "첫 지시", { uuid: "a", parentUuid: null }), said(7, "고친 지시", { parentUuid: null })].join("\n")), ["고친 지시"], "the first of a session has no parent");
  assert.deepEqual(texts([said(0, "첫째", { uuid: "a", parentUuid: "root" }), said(7, "둘째", { parentUuid: "a" })].join("\n")), ["첫째", "둘째"], "one after the other: both were sent");
  assert.deepEqual(texts(said(0, "아직 답이 없는 지시", { parentUuid: "root" })), ["아직 답이 없는 지시"], "nothing after it yet");
});

test("what a cancelled turn did stays, marked on its last row; the turn before it is untouched", () => {
  const events = parseTranscript([
    said(0, "먼저"), replied(1, [{ type: "text", text: "끝났습니다." }]),
    said(2, "이어서"), replied(3, [{ type: "text", text: "보는 중." }], "tool_use"), mark(4),
    said(5, "다시"), replied(6, [{ type: "tool_use", id: "t", name: "Read", input: { file_path: "C:/a.ts" } }], "tool_use"),
    row("user", 7, { message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", is_error: true, content: "x" }] } }),
    mark(7, "[Request interrupted by user for tool use]"),
    said(8, "또"), replied(9, [{ type: "tool_use", id: "a", name: "Agent", input: { description: "조사", prompt: "해" } }], "tool_use"), mark(10),
  ].join("\n"), true).events;
  assert.deepEqual(events.map((e) => [e.kind, e.kind !== "prompt" && e.cancelled === true]), [
    ["prompt", false], ["note", false], ["prompt", false], ["note", true], ["prompt", false], ["action", true], ["prompt", false], ["subagent", true],
  ]);
});

const call = (id: string, name: string, input: object) =>
  line({ type: "assistant", timestamp: "2026-08-04T01:00:01.000Z", message: { content: [{ type: "tool_use", id, name, input }] } });
const answered = (id: string, at: string, failed = false) =>
  line({ type: "user", timestamp: at, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "x", ...(failed ? { is_error: true } : {}) }] } });
const calls = [
  user("go"),
  call("b", "Bash", { command: "npm test\nmore", description: "run the tests" }),
  answered("b", "2026-08-04T01:00:05.000Z", true),
  call("r", "Read", { file_path: "/a/b/c.ts" }),
  answered("r", "2026-08-04T01:00:06.000Z"),
  call("e", "Edit", { file_path: "/a/b/d.ts" }),
  call("t", "TodoWrite", { todos: [] }),
].join("\n");

test("a full read keeps each tool call's kind, target and result", () => {
  const action = parseTranscript(calls, true).events.find((event) => event.kind === "action");
  assert.deepEqual(action?.kind === "action" && action.steps, [
    { tool: "command", target: "npm test", result: "failed", endAt: Date.parse("2026-08-04T01:00:05.000Z"), output: "x" },
    { tool: "read", target: "c.ts", result: "done", endAt: Date.parse("2026-08-04T01:00:06.000Z"), output: "x" },
    { tool: "edit", target: "d.ts" },
  ]);
});

test("an unfinished command keeps its whole text, capped, for the chat's question card; its target stays the first line", () => {
  const steps = (record: string) => {
    const action = parseTranscript(record, true).events.find((event) => event.kind === "action");
    return action?.kind === "action" ? action.steps : undefined;
  };
  assert.deepEqual(steps([user("go"), call("b", "Bash", { command: "npm test" }), answered("b", "2026-08-04T01:00:05.000Z"), call("p", "Bash", { command: "cd build\nrm -rf dist" })].join("\n")), [
    { tool: "command", target: "npm test", result: "done", endAt: Date.parse("2026-08-04T01:00:05.000Z"), output: "x" },
    { tool: "command", target: "cd build", command: "cd build\nrm -rf dist" },
  ]);
  const long = steps([user("go"), call("p", "Bash", { command: "x".repeat(3000) })].join("\n"))?.[0]?.command;
  assert.equal(long, `${"x".repeat(2000)}…`, "cut with a visible mark");
});

test("a full read keeps what each call gave back, capped, for the chat's preview; a board read none", () => {
  const record = [user("go"), call("b", "Bash", { command: "ls" }), line({ type: "user", timestamp: "2026-08-04T01:00:05.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "b", content: [{ type: "text", text: `a\n${"y".repeat(5000)}` }] }] } })].join("\n");
  const step = (full: boolean) => {
    const action = parseTranscript(record, full).events.find((event) => event.kind === "action");
    return action?.kind === "action" ? action.steps?.[0] : undefined;
  };
  assert.equal(step(true)?.output, `a\n${"y".repeat(3998)}…`);
  assert.equal(step(false), undefined);
});

test("a full read keeps a prompt's pictures as data URLs, none over 5 MB nor from an address", () => {
  const picture = (data: string, media = "image/png") => ({ type: "image", source: { type: "base64", media_type: media, data } });
  const record = user([
    { type: "text", text: "[Image #1] [Image #2] look" },
    picture("iVBORw0KGgo="),
    picture("A".repeat(7_000_000)),
    { type: "image", source: { type: "url", url: "https://example.com/a.png" } },
    picture("PHN2Zz4=", "image/svg+xml"),
  ]);
  const prompt = (full: boolean) => parseTranscript(record, full).events[0] as { text: string; images?: string[] };
  // One for each picture, in order as the words name them: one not shown is empty, its chip stays.
  assert.deepEqual(prompt(true).images, ["data:image/png;base64,iVBORw0KGgo=", "", "", ""]);
  assert.equal(prompt(false).images, undefined);
});

test("a read crosses to the page with its pictures' names only, each held once to be asked for", () => {
  const src = `data:image/png;base64,${"A".repeat(1000)}`;
  const events: WorkflowItem[] = [{ kind: "prompt", at: 7, text: "[Image #1] [Image #2]", images: [src, ""] }, { kind: "note", at: 8, text: "ok" }];
  const held = new Map<string, string>();
  const sent = heldPictures(events, "pc::repo", held);
  assert.deepEqual(sent[0], { kind: "prompt", at: 7, text: "[Image #1] [Image #2]", images: ["7:0:1022", ""] });
  assert.equal(sent[1], events[1]);
  assert.ok(JSON.stringify(sent).length < 200, "megabytes stay in main");
  assert.equal(held.get("pc::repo\x007:0:1022"), src);
  heldPictures(events, "pc::repo", held);
  assert.equal(held.size, 1, "read again: held once");
  for (let at = 0; at < 5; at++) heldPictures([{ kind: "prompt", at, text: "", images: [src] }], "pc::repo", held, 3);
  assert.deepEqual([...held.keys()], ["pc::repo\x002:0:1022", "pc::repo\x003:0:1022", "pc::repo\x004:0:1022"], "the newest kept");
});

test("a board read has no steps", () => {
  const action = parseTranscript(calls).events.find((event) => event.kind === "action");
  assert.equal(action?.kind === "action" && "steps" in action, false);
});

test("the record names the model", () => {
  const answer = (model: string, at: string) => line({ type: "assistant", timestamp: at, message: { model, content: [{ type: "text", text: "ok" }] } });
  const sub = line({ type: "assistant", isSidechain: true, timestamp: "2026-08-04T01:00:04.000Z", message: { model: "claude-haiku-5-5", content: [{ type: "text", text: "sub" }] } });
  const jsonl = [user("hi"), answer("claude-opus-5-5", "2026-08-04T01:00:01.000Z"), answer("claude-sonnet-5-5", "2026-08-04T01:00:02.000Z"), answer("<synthetic>", "2026-08-04T01:00:03.000Z"), sub].join("\n");
  assert.equal(parseTranscript(jsonl).model, "claude-sonnet-5-5", "the newest, neither <synthetic> nor a subagent's");
  assert.equal("model" in parseTranscript([user("hi"), says("ok")].join("\n")), false);
});

test("a transcript's conversation id is the one its newest lines are written under", () => {
  const id = "2fcfc66f-d6c7-416f-abcc-ad85b5f4f9bf";
  const lines = [
    JSON.stringify({ type: "user", sessionId: "11111111-2222-4333-8444-555555555555", timestamp: "2026-11-01T00:00:00Z", message: { role: "user", content: "hi" } }),
    JSON.stringify({ type: "assistant", sessionId: id, timestamp: "2026-11-01T00:00:01Z", message: { role: "assistant", content: [{ type: "text", text: "hello" }] } }),
  ];
  assert.equal(transcriptId(lines.join("\n")), id);
  assert.equal(transcriptId(""), undefined);
});

import { rewoundRecord } from "./transcript.ts";
test("/rewind copies the chosen message's ancestors under the new id; lines with no uuid, or unreadable, stay", () => {
  const old = "95c7d9d4-d741-4643-9f06-2e0f431f1a40";
  const id = "01a18035-32ea-7882-aea8-6af87bac56f9";
  const at = (uuid: string, parentUuid: string | null, more: object = {}) => JSON.stringify({ type: "user", uuid, parentUuid, sessionId: old, ...more });
  const record = [
    JSON.stringify({ type: "file-history-snapshot", messageId: "m" }),
    at("a", null, { message: { content: "첫째" } }),
    "{not json",
    at("x", "a", { message: { content: "보내다 만 지시" } }), // cancelled before a reply, resent from the same parent
    at("b", "a", { type: "assistant" }),
    at("s", "b", { isSidechain: true }), // a subagent's
    at("p", "b", { type: "progress" }),
    at("c", "b", { message: { content: "둘째" } }),
    at("d", "c", { type: "assistant" }),
    at("e", "b", { message: { content: "되돌린 뒤의 갈래" } }), // an earlier rewind's branch from b
    at("f", "e", { message: { content: "셋째" } }),
    "",
  ].join("\n");
  const kept = (uuid: string) => rewoundRecord(record, uuid, id).split("\n");
  const copy = kept("c");
  assert.equal(copy[0], JSON.stringify({ type: "file-history-snapshot", messageId: "m" }), "no uuid: as it was");
  assert.deepEqual(copy.slice(1, -1).map((line) => (line.startsWith("{not") ? line : JSON.parse(line).uuid)), ["a", "{not json", "b"], "x, s, p and what follows c go");
  assert.equal(JSON.parse(copy[1]!).sessionId, id);
  assert.equal(copy.at(-1), "", "ends with a newline");
  assert.ok(!copy.join("\n").includes(old));
  assert.deepEqual(kept("f").slice(1, -1).map((line) => (line.startsWith("{not") ? line : JSON.parse(line).uuid)), ["a", "{not json", "b", "e"], "the later branch keeps its own ancestors, not c's turn");
  // A compaction's boundary has no parent: what came before it is not on the chain.
  assert.deepEqual(rewoundRecord([at("a", null), at("k", null, { subtype: "compact_boundary" }), at("c", "k")].join("\n"), "c", id).split("\n").map((line) => line && JSON.parse(line).uuid), ["k", ""]);
  assert.throws(() => rewoundRecord(record, "zz", id), /zz/);
  // The chat's prompt rows carry the uuid it cuts at, in a full read; a queued line (an attachment) carries none.
  const queued = JSON.stringify({ type: "attachment", uuid: "q", parentUuid: "a", attachment: { type: "queued_command", prompt: "도중에 보낸 말", origin: { kind: "human" } } });
  const prompts = parseTranscript([record, queued].join("\n"), true).events.flatMap((e) => (e.kind === "prompt" ? [[e.text, e.uuid]] : []));
  assert.deepEqual(prompts.find(([text]) => text === "도중에 보낸 말"), ["도중에 보낸 말", undefined]);
  assert.ok(prompts.some(([, uuid]) => uuid === "f"));
});

test("messages from other Claude sessions are not the operator's chat lines", () => {
  const teammate = 'Another Claude session sent a message:\n<teammate-message teammate_id="plan-b" color="green" summary="idle">\n{"type":"idle_notification"}\n</teammate-message>\n\nThis came from another Claude session.';
  const agentMsg = 'Another Claude session sent a message:\n<agent-message from="a45ba8cdcf1846e8a">done</agent-message>';
  const row = (content: unknown, origin?: unknown) => line({ type: "user", isSidechain: false, message: { role: "user", content }, ...(origin ? { origin } : {}) });
  const asked = (...rows: string[]) => parseTranscript(rows.join("\n")).events.filter((e) => e.kind === "prompt").map((e) => (e as { text: string }).text);
  assert.deepEqual(asked(row(teammate)), [], "no origin");
  assert.deepEqual(asked(row(agentMsg, { kind: "human" })), [], "labelled human");
  assert.deepEqual(asked(row([{ type: "text", text: teammate }])), [], "block content");
  assert.deepEqual(asked(row("sent by a task", { kind: "task-notification" })), [], "origin not human");
  assert.deepEqual(asked(queued(teammate, { kind: "human" })), [], "queued");
  assert.deepEqual(asked(row("직접 친 말", { kind: "human" })), ["직접 친 말"]);
  assert.deepEqual(asked(row("옛 기록")), ["옛 기록"], "no origin stays typed");
});
