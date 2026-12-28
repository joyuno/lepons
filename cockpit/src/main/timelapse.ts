/**
 * 타임랩스 (shared/timelapse.ts): what an AI did in a folder since its person last wrote, put together from its own
 * record, its subagents' records and the folder's git, here or over SSH. Reads only; no AI is asked.
 */
import { randomUUID } from "node:crypto";
import { lstat, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, posix } from "node:path";
import { setImmediate as nextTick } from "node:timers/promises";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

import type { AgentKind } from "../agent/agents.ts";
import { withoutAiNotes } from "../agent/bot-collab.ts";
import { maskForEgress } from "../mask/mask.ts";
import { leponsItem } from "../phone/chat.ts";
import { posixQuote } from "../session/state.ts";
import type { LapseDiff, LapseFailure, LapseFile, Timelapse, TimelapseResult } from "../shared/timelapse.ts";
import { parseCodexRollout } from "../workflow/codex.ts";
import type { HeldMiss, HeldText } from "../workflow/held-record.ts";
import { parseTranscript, projectSlug, transcriptId } from "../workflow/transcript.ts";
import { diffBase, isSecretFile, PANEL_FLAGS, type GitRead } from "./git-panel.ts";

type Row = Record<string, unknown>;
type Run = (script: string) => Promise<string | undefined>;

export interface LapseSource {
  /** The folder's own key: lapseDiff answers for the last read of it. */
  place: string;
  agent: AgentKind;
  folder: string;
  read: GitRead;
  /** Another PC's POSIX shell, a script's stdout or undefined when not reached; none: this PC. */
  run?: Run;
  /** The end of Claude's or Codex's own record, at least `bytes` of it; none for any other AI. */
  record?: (bytes: number) => Promise<HeldText | HeldMiss | undefined>;
  /** Claude's record file, when known: its subagents' records are beside it. */
  path?: string;
  /** Machine.read: a picture Codex looked at is a path in its record. */
  file?: (path: string, maxBytes: number) => Promise<Buffer | undefined>;
  /** For an AI with no record to read: when its person last wrote, and what. */
  from?: number;
  prompt?: string;
  /** The AI is still at it: the work runs to this time, not to its record's last word. */
  now?: number;
}

const MB = 1024 * 1024;
const RECORD_FIRST = 4 * MB, RECORD_MAX = 64 * MB;
const PATCH_LIMIT = 16 * MB, LAPSE_DIFF_LIMIT = 512 * 1024;
const SHOTS = 60, SHOT_BYTES = 40 * MB, SHOT_FILE = 5 * MB;
const MARKS = 40, FAILURES = 100, SAID = 1500;
/** Files only git names whose own time is asked for: a folder of loose files is not to cost thousands of looks. */
const LOOSE = 2000;
/** A file past this is named, its lines not counted. */
const COUNTED = 20 * MB;
/** What a finished work may still write after its last word. */
const AFTER_MS = 5000;

/** Lets the app's other work in: called per line, it gives way once this stretch has run 15 ms. */
function breather(): () => Promise<unknown> | undefined {
  let since = performance.now();
  return () => performance.now() - since < 15 ? undefined : nextTick().then(() => { since = performance.now(); });
}

const parsed = (line: string): Row | undefined => {
  try {
    const row = JSON.parse(line) as unknown;
    return row !== null && typeof row === "object" && !Array.isArray(row) ? row as Row : undefined;
  } catch {
    return undefined;   // the tail's first line is usually cut in two
  }
};
const timeOf = (row: Row): number => typeof row["timestamp"] === "string" ? Date.parse(row["timestamp"]) : NaN;
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter((one): one is Row => one !== null && typeof one === "object") : [];
const texts = (value: unknown): string[] => Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : [];

// ---- what the person wrote ----

/** The person's own words in a prompt; undefined for one Lepons typed (another bot's line, a scheduled job, a preamble alone). */
function person(text: string): string | undefined {
  const line = leponsItem(withoutAiNotes(text), 0);
  if (line === undefined) return text;
  // The group room's line is the person writing to a bot, and so is what follows a bot's preamble.
  return (line.tag === "지휘실" || line.tag === "preamble") && line.text.trim() !== "" ? line.text : undefined;
}

/** The prompt a Claude line is, if it began a turn: what is typed while Claude works is an attachment line, never a user one. */
function claudePrompt(line: string): { from: number; prompt: string } | undefined {
  if (!line.includes('"type":"user"') || line.includes('"type":"tool_result"')) return undefined;
  const row = parsed(line);
  if (row?.["type"] !== "user" || row["isMeta"] === true || row["isSidechain"] === true || row["isCompactSummary"] === true) return undefined;
  const content = (row["message"] as Row | undefined)?.["content"];
  const typed = typeof content === "string" ? content : rows(content).map((block) => block["text"]).find((text) => typeof text === "string");
  if (typeof typed === "string" && typed.trimStart().startsWith("<command-")) return undefined;
  const event = parseTranscript(line, true).events[0];
  const from = timeOf(row);
  const prompt = event?.kind === "prompt" ? person(event.text) : undefined;
  return prompt === undefined || Number.isNaN(from) ? undefined : { from, prompt };
}

type Start = { from: number; prompt: string; index: number };

/** The newest prompt that began a turn and where its line starts. `whole`: the text is the record from its beginning. */
async function findStart(agent: AgentKind, text: string, whole: boolean): Promise<Start | undefined> {
  const rest = breather();
  // Codex writes a prompt typed while it works as one more UserMessage of the same turn: the turn's first is the start.
  let steered: Start | undefined;
  for (let end = text.length; end > 0;) {
    const index = text.lastIndexOf("\n", end - 1) + 1;
    const line = text.slice(index, end);
    end = index - 1;
    await rest();
    if (agent !== "codex") {
      const found = claudePrompt(line);
      if (found) return { ...found, index };
    } else if (line.includes('"UserMessage"')) {
      const event = parseCodexRollout(line, true).events[0];
      const prompt = event?.kind === "prompt" && event.at > 0 ? person(event.text) : undefined;
      if (event && prompt !== undefined) steered = { from: event.at, prompt, index };
    } else if (steered && line.includes('"task_started"') && (parsed(line)?.["payload"] as Row | undefined)?.["type"] === "task_started") return steered;
  }
  return whole ? steered : undefined;
}

// ---- what the AI did ----

interface Hunk { oldStart: number; newStart: number; lines: string[] }
/** One change to one file, as a record tells it. */
interface Op { path: string; at: number; created: boolean; deleted: boolean; hunks: Hunk[] }
interface Shot { id: string; at: number; /** A data URL, or a file on that PC. */ picture: string | { path: string } }
interface Work { ops: Op[]; patches: Op[]; failures: LapseFailure[]; shots: Shot[]; said: string; last: number; calls: Map<string, Row> }

const splitLines = (text: string): string[] => text === "" ? [] : text.replace(/\n$/, "").split("\n");
const wholeHunk = (text: string, sign: "+" | "-"): Hunk[] =>
  text === "" ? [] : [{ oldStart: sign === "+" ? 0 : 1, newStart: sign === "+" ? 1 : 0, lines: splitLines(text).map((line) => sign + line) }];
const hunksIn = (value: unknown): Hunk[] =>
  rows(value).map((hunk) => ({ oldStart: Number(hunk["oldStart"]) || 0, newStart: Number(hunk["newStart"]) || 0, lines: texts(hunk["lines"]) }));

/** The hunks of a unified diff. */
function diffHunks(diff: string): Hunk[] {
  const hunks: Hunk[] = [];
  for (const line of splitLines(diff)) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (head) hunks.push({ oldStart: Number(head[1]), newStart: Number(head[2]), lines: [] });
    else if (/^[ +\-\\]/.test(line)) hunks.at(-1)?.lines.push(line);
  }
  return hunks;
}

/** The files a Claude tool's result says it changed. */
function claudeOps(result: Row, at: number): Op[] {
  const diff = result["bashEditDiff"] as Row | undefined;
  if (diff && typeof diff === "object") {
    const created = texts(diff["createdFiles"]), deleted = texts(diff["deletedFiles"]);
    const shown = rows(diff["files"]).filter((file) => typeof file["filePath"] === "string").map((file): Op => {
      const path = file["filePath"] as string;
      return { path, at, created: file["created"] === true || created.includes(path), deleted: file["deleted"] === true || deleted.includes(path), hunks: hunksIn(file["hunks"]) };
    });
    // More changed than it shows: the others by name only.
    const named = [...new Set([...texts(diff["changedFiles"]), ...created, ...deleted])].filter((path) => !shown.some((op) => op.path === path));
    return [...shown, ...named.map((path): Op => ({ path, at, created: created.includes(path), deleted: deleted.includes(path), hunks: [] }))];
  }
  const path = result["filePath"] ?? result["notebook_path"];
  if (typeof path !== "string" || result["error"] || !("structuredPatch" in result || "notebook_path" in result)) return [];
  const created = result["type"] === "create";
  return [{ path, at, created, deleted: false, hunks: created ? wholeHunk(String(result["content"] ?? ""), "+") : hunksIn(result["structuredPatch"]) }];
}

/** A Codex FileChange: a rollout keys the changes by path, its history database lists them (codex.ts changesOf). */
function codexOps(item: Row, at: number): Op[] {
  const changes = item["changes"];
  const list = Array.isArray(changes)
    ? rows(changes).map((one) => ({ path: String(one["path"] ?? ""), type: (one["kind"] as Row | undefined)?.["type"], to: (one["kind"] as Row | undefined)?.["move_path"], text: String(one["diff"] ?? "") }))
    : Object.entries((changes ?? {}) as Record<string, Row | null>).map(([path, one]) => ({ path, type: one?.["type"], to: one?.["move_path"], text: String(one?.["unified_diff"] ?? one?.["content"] ?? "") }));
  return list.flatMap(({ path, type, to, text }): Op[] => {
    const created = type === "add", deleted = type === "delete";
    const hunks = created ? wholeHunk(text, "+") : deleted ? wholeHunk(text, "-") : diffHunks(text);
    return typeof to === "string"
      ? [{ path, at, created: false, deleted: true, hunks: [] }, { path: to, at, created: true, deleted: false, hunks }]
      : [{ path, at, created, deleted, hunks }];
  });
}

/** An apply_patch call's text, for a record with no FileChange. It has no line numbers: each hunk stands at line 1. */
function patchOps(patch: string, at: number): Op[] {
  const ops: Op[] = [];
  for (const line of patch.split("\n")) {
    const head = /^\*\*\* (Add|Update|Delete) File: (.+?)\s*$/.exec(line);
    const op = ops.at(-1);
    if (head) ops.push({ path: head[2]!, at, created: head[1] === "Add", deleted: head[1] === "Delete", hunks: [] });
    else if (op && line.startsWith("*** Move to: ")) {
      op.deleted = true;
      ops.push({ path: line.slice(13).trim(), at, created: true, deleted: false, hunks: [] });
    }
    else if (op && line.startsWith("@@")) op.hunks.push({ oldStart: 1, newStart: 1, lines: [] });
    else if (op && /^[ +-]/.test(line)) {
      if (op.hunks.length === 0) op.hunks.push({ oldStart: op.created ? 0 : 1, newStart: 1, lines: [] });
      op.hunks.at(-1)!.lines.push(line);
    }
  }
  return ops;
}

const salt = randomUUID();
/** Secrets out of a command's words or output: the shapes mask.ts knows, then any value given to a name that sounds like one. */
function unsecret(line: string): string {
  return maskForEgress("line.conf", Buffer.from(line.replaceAll("\0", "")), salt).content.toString("utf8")
    .replace(/((?:token|secret|passw(?:or)?d|passphrase|api[_-]?key|authorization|credentials?)["']?\s*[:=]\s*["']?(?:(?:bearer|basic)\s+)?|\b(?:bearer|basic)\s+|--?[\w-]*(?:token|secret|password|api-?key)\s+)[^\s"',;]+/gi, "$1***")
    .replace(/\b([A-Z][A-Z0-9_]{2,}=)[^\s"']+/g, "$1***");
}
const clipped = (text: string, max: number): string => text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** A line that is an error by itself, then one that only speaks of a failure. */
const ERROR_LINE = /^(?:[\w.]*(?:Error|Exception)\b|error\b|fatal\b)|: (?:fatal )?error\b/i;
const TELLING = /\b(?:error|fail(?:ed|ure)?|cannot|can't|could not|couldn't|unable to|not found|no such|not recognized|denied|refused|timed? ?out|does not exist)\b|\w(?:Error|Exception)\b|오류|실패|없습니다|못했|错误|失败|找不到/i;
/** Counts of none ("0 failed"), the lines of a Python stack, a match printed by a search, a list's or a comment's line. */
const NOT_TELLING = /^(?:[*+|#>-]|\/[/*])+\s|\b(?:0|no) (?:errors?|fail)|\bfail(?:ed|ures?)?:? 0\b|^(?:File "|raise |\d+[:-])/i;
/** The line of a failed call's output that says why; a command that printed no such line, by its exit code. */
function whyOf(output: string): string {
  const lines = output.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/<\/?tool_use_error>/g, "").split(/\r?\n/).map((line) => line.trim()).filter((line) => /[\p{L}\p{N}]/u.test(line));
  const exit = /^Exit code (\d+)$/.exec(lines[0] ?? "")?.[1];
  const said = lines.filter((line) => !/^(?:Exit code \d+$|#+ |Traceback )/.test(line));
  const line = said.find((one) => ERROR_LINE.test(one) && !NOT_TELLING.test(one)) ?? said.find((one) => TELLING.test(one) && !NOT_TELLING.test(one) && !/^\S+:\d+[:-]/.test(one))
    ?? (exit === undefined ? said[0] : `exit ${exit}`) ?? "";
  // Masked before the cut: half a token no longer looks like one.
  return clipped(unsecret(line.slice(0, 2000)), 120);
}
/** The person said no, or a sibling call's failure took it along: nothing failed by itself. */
const NOT_FAILED = /^(?:<tool_use_error>)?(?:The user doesn't want to|\[Request interrupted|\[Tool call interrupted|Cancelled: parallel tool call)/;

/** What a tool call is called on the board (transcript.ts actionLabel); a tool it leaves out, by its own name. */
function callLabel(block: Row): string {
  const event = parseTranscript(JSON.stringify({ type: "assistant", message: { content: [block] } }), true).events[0];
  const input = (block["input"] ?? {}) as Row;
  const name = String(block["name"] ?? "").split("__").at(-1) ?? "";
  const label = event?.kind === "action" ? event.labels?.[0] : event?.kind === "subagent" ? event.description : undefined;
  return clipped(unsecret(label ?? (typeof input["description"] === "string" ? `${name} · ${input["description"]}` : name)), 80);
}

/** The newest pictures that fit, oldest first. */
function newestShots(shots: Shot[]): Shot[] {
  let room = SHOT_BYTES;
  const kept: Shot[] = [];
  for (const shot of shots.sort((a, b) => b.at - a.at).slice(0, SHOTS)) {
    room -= typeof shot.picture === "string" ? shot.picture.length : 0;
    if (room < 0) break;
    kept.push(shot);
  }
  return kept.reverse();
}
function addShot(work: Work, shot: Shot): void {
  work.shots.push(shot);
  if (work.shots.length >= SHOTS * 2) work.shots = newestShots(work.shots);
}
const dataUrl = (media: unknown, data: unknown): string | undefined =>
  typeof media === "string" && /^image\/(?:png|jpeg|gif|webp)$/.test(media) && typeof data === "string" && data !== "" ? `data:${media};base64,${data}` : undefined;

/** One line of Claude's record from `from` on. `sub`: a subagent's, whose words are not the AI's to its person. */
function claudeLine(work: Work, line: string, from: number, sub: boolean): void {
  const row = parsed(line);
  if (!row || (row["type"] !== "assistant" && row["type"] !== "user")) return;
  const side = sub || row["isSidechain"] === true;
  const at = timeOf(row);
  const blocks = rows((row["message"] as Row | undefined)?.["content"]);
  if (row["type"] === "assistant") {
    for (const block of blocks) if (block["type"] === "tool_use" && typeof block["id"] === "string") work.calls.set(block["id"], block);
    if (!(at >= from)) return;
    work.last = Math.max(work.last, at);
    const said = side ? undefined : blocks.findLast((block) => block["type"] === "text" && typeof block["text"] === "string" && block["text"].trim() !== "");
    if (said) work.said = said["text"] as string;
    return;
  }
  const results = blocks.filter((block) => block["type"] === "tool_result");
  if (results.length === 0 || !(at >= from)) return;
  work.last = Math.max(work.last, at);
  for (const result of results) {
    const id = String(result["tool_use_id"]);
    const call = work.calls.get(id);
    work.calls.delete(id);
    const content = result["content"];
    rows(content).filter((block) => block["type"] === "image").forEach((block, index) => {
      const source = block["source"] as Row | undefined;
      const picture = dataUrl(source?.["media_type"], source?.["data"]);
      if (picture) addShot(work, { id: `${id}:${index}`, at, picture });
    });
    if (result["is_error"] !== true) continue;
    const output = typeof content === "string" ? content : rows(content).map((block) => block["text"]).filter((text) => typeof text === "string").join("\n");
    if (!NOT_FAILED.test(output.trimStart())) work.failures.push({ at, what: call ? callLabel(call) : "", why: whyOf(output) });
  }
  const result = row["toolUseResult"];
  if (result !== null && typeof result === "object") work.ops.push(...claudeOps(result as Row, at));
}

/** Codex names a picture by a file:// address; by hand, as node's own reading of one takes only this PC's kind of path. */
function fromUrl(path: string): string {
  try {
    return path.startsWith("file://") ? decodeURIComponent(new URL(path).pathname).replace(/^\/(?=[a-z]:)/i, "") : path;
  } catch {
    return path;
  }
}

/** One line of a Codex rollout, or of its history database written as one (codexRecordFromDb). */
function codexLine(work: Work, line: string, from: number): void {
  if (!line.includes('"item_completed"') && !line.includes('"apply_patch"')) return;
  const row = parsed(line);
  const at = row ? timeOf(row) : NaN;
  if (!row || !(at >= from)) return;
  const payload = (row["payload"] ?? {}) as Row;
  if (payload["type"] === "custom_tool_call" && payload["name"] === "apply_patch") work.patches.push(...patchOps(String(payload["input"] ?? ""), at));
  if (payload["type"] !== "item_completed") return;
  work.last = Math.max(work.last, at);
  const item = (payload["item"] ?? {}) as Row;
  const id = String(item["id"] ?? at);
  const failed = item["status"] === "failed" || (typeof item["exit_code"] === "number" && item["exit_code"] !== 0);
  switch (item["type"]) {
    case "AgentMessage": {
      const text = rows(item["content"]).map((block) => String(block["text"] ?? "")).join("\n");
      if (text.trim() !== "") work.said = text;
      return;
    }
    case "FileChange":
      if (!failed && item["status"] !== "declined") work.ops.push(...codexOps(item, at));
      break;
    case "ImageView":
      if (typeof item["path"] === "string") addShot(work, { id, at, picture: { path: fromUrl(item["path"]) } });
      return;
    case "ImageGeneration": {
      const made = typeof item["result"] === "string" ? dataUrl(imageType(Buffer.from(item["result"].slice(0, 64), "base64")), item["result"]) : undefined;
      if (made) addShot(work, { id, at, picture: made });
      break;
    }
    case "McpToolCall":
      rows((item["result"] as Row | null | undefined)?.["content"]).filter((block) => block["type"] === "image").forEach((block, index) => {
        const picture = dataUrl(block["mimeType"], block["data"]);
        if (picture) addShot(work, { id: `${id}:${index}`, at, picture });
      });
  }
  if (!failed) return;
  const error = (item["error"] ?? item["failure"]) as Row | string | null | undefined;
  const output = String(item["aggregated_output"] ?? (typeof error === "string" ? error : error?.["message"]) ?? item["stderr"] ?? "");
  // A search that found nothing ends with 1 and no word: no failure to a person.
  if (output.trim() === "" && item["exit_code"] === 1) return;
  const event = parseCodexRollout(line, true).events[0];
  const why = whyOf(output);
  work.failures.push({ at, what: unsecret((event?.kind === "action" ? event.labels?.[0] : undefined) ?? String(item["type"])), why: why || `exit ${String(item["exit_code"] ?? 1)}` });
}

// ---- subagents' records ----

/** What a subagent's line must hold to matter here: a change, or a failure. */
const CHANGE_MARKS = ['"structuredPatch"', '"bashEditDiff"', '"notebook_path"', '"is_error":true'];

/** The subagents' lines that matter, on this PC, a file at a time: whole records are often 150 MB together, a few MB of it these. */
async function* agentLinesHere(dir: string, from: number): AsyncGenerator<string> {
  for (const name of await readdir(dir, { recursive: true }).catch(() => [] as string[])) {
    if (!/(?:^|[\\/])agent-[^\\/]*\.jsonl$/.test(name)) continue;
    const path = join(dir, name);
    const info = await stat(path).catch(() => undefined);
    if (!info || info.mtimeMs < from) continue;
    const bytes = await readFile(path).catch(() => undefined);
    if (!bytes) continue;
    const starts = new Set<number>();
    const lineAt = (at: number): [number, number] => {
      const end = bytes.indexOf(10, at);
      return [bytes.lastIndexOf(10, at) + 1, end < 0 ? bytes.length : end];
    };
    const collect = (mark: string, also?: string) => {
      for (let at = bytes.indexOf(mark); at >= 0;) {
        const [start, end] = lineAt(at);
        if (also === undefined || bytes.subarray(start, end).includes(also)) starts.add(start);
        at = bytes.indexOf(mark, end);
      }
    };
    for (const mark of CHANGE_MARKS) collect(mark);
    collect('"type":"image"', '"type":"tool_result"');
    const lines = [...starts].sort((a, b) => a - b).map((start) => bytes.toString("utf8", ...lineAt(start)));
    // A failure's own call, for its label: first, so it is known when the failure is read.
    for (const line of lines) {
      if (!line.includes('"is_error":true')) continue;
      for (const [, id] of line.matchAll(/"tool_use_id":"([\w-]+)"/g)) {
        const at = bytes.indexOf(`"id":"${id}"`);
        if (at >= 0) yield bytes.toString("utf8", ...lineAt(at));
      }
    }
    yield* lines;
  }
}

/** The same on another PC, in one command, packed; pictures are left there. `dir` is already quoted for the shell. */
export function agentLinesScript(dir: string, from: number): string {
  const marks = CHANGE_MARKS.map((mark) => `-e ${posixQuote(mark)}`).join(" ");
  return [
    `cd ${dir} 2>/dev/null || exit 0; export LC_ALL=C`,
    `set -- $(find . -name 'agent-*.jsonl' -mmin -$(( ($(date +%s) - ${Math.floor(from / 1000)}) / 60 + 2 )))`,
    `[ $# -gt 0 ] || exit 0`,
    `ids=$(grep -hF '"is_error":true' "$@" | grep -oE '"tool_use_id":"[A-Za-z0-9_-]+"' | cut -d'"' -f4 | sort -u | head -n 300)`,
    `{ [ -z "$ids" ] || grep -hF '"type":"tool_use"' "$@" | grep -F "$ids"; grep -hF ${marks} "$@" | grep -vF '"type":"image"'; } | head -c ${32 * MB} | gzip -c | base64`,
  ].join("\n");
}

async function* agentLinesThere(run: Run, dir: string, from: number): AsyncGenerator<string> {
  const packed = await run(agentLinesScript(dir, from));
  if (!packed?.trim()) return;
  const text = await promisify(gunzip)(Buffer.from(packed, "base64")).then((bytes) => bytes.toString("utf8"), () => "");
  yield* linesOf(text, 0);
}

function* linesOf(text: string, from: number): Generator<string> {
  for (let at = from; at < text.length;) {
    const cut = text.indexOf("\n", at);
    const end = cut < 0 ? text.length : cut;
    if (end > at) yield text.slice(at, end);
    at = end + 1;
  }
}

async function readWork(source: LapseSource, text: string, start: Pick<Start, "from" | "index">): Promise<Work> {
  const work: Work = { ops: [], patches: [], failures: [], shots: [], said: "", last: start.from, calls: new Map() };
  const rest = breather();
  for (const line of linesOf(text, start.index)) {
    if (source.agent === "codex") codexLine(work, line, start.from);
    else claudeLine(work, line, start.from, false);
    await rest();
  }
  // Codex keeps a patch both as the call and as what it changed: the call only when there is nothing else.
  if (work.ops.length === 0) work.ops = work.patches;
  const id = source.agent === "claude" ? transcriptId(text) : undefined;
  if (source.path?.endsWith(".jsonl") || id !== undefined) {
    const beside = source.path?.replace(/\.jsonl$/, "/subagents");
    const usual = `.claude/projects/${projectSlug(source.folder)}/${id}/subagents`;
    const lines = source.run ? agentLinesThere(source.run, beside === undefined ? `"$HOME"/${posixQuote(usual)}` : posixQuote(beside), start.from) : agentLinesHere(beside ?? join(homedir(), usual), start.from);
    if (source.agent === "claude") for await (const line of lines) { claudeLine(work, line, start.from, true); await rest(); }
  }
  work.shots = newestShots(work.shots);
  return work;
}

// ---- the folder: git, and the files themselves ----

/** A path as git prints it outside -z: quoted, C style, when it holds a quote, a backslash or a control character. */
const ESCAPES: Record<string, string> = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };
const unquoted = (path: string): string =>
  !path.startsWith('"') ? path : path.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_all, code: string) => code.length === 3 ? String.fromCharCode(parseInt(code, 8)) : ESCAPES[code] ?? code);

type Mark = [line: number, count: number, sign: 1 | -1];
interface Entry { path: string; kind: LapseFile["kind"]; added: number; removed: number; binary: boolean; marks: Mark[] }

/** The 40 largest, in the file's order. */
const topMarks = (marks: Mark[]): Mark[] => (marks.length <= MARKS ? marks : [...marks].sort((a, b) => b[1] - a[1]).slice(0, MARKS)).sort((a, b) => a[0] - b[0]);

/** `git diff --raw --numstat -p -U0 --no-prefix`: every file with its counts, then where each changed. */
export function parseLapsePatch(out: string): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  let current: Entry | undefined;
  for (let at = 0; at < out.length;) {
    let end = out.indexOf("\n", at);
    if (end < 0) end = out.length;
    const line = out.slice(at, end);
    at = end + 1;
    const hunk = current && /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      const [removed, added, first] = [Number(hunk[1] ?? 1), Number(hunk[3] ?? 1), Math.max(1, Number(hunk[2]))];
      if (removed > 0) current!.marks.push([first, removed, -1]);
      if (added > 0) current!.marks.push([first, added, 1]);
      // Its lines are the file's own words, which can look like anything here: passed over by count.
      for (let skip = removed + added; skip > 0 && at < out.length; skip--) at = (out.indexOf("\n", at) + 1) || out.length;
      continue;
    }
    if (line.startsWith("diff --git ")) { current = undefined; continue; }
    const named = /^(?:---|\+\+\+) (.+?)\t?$/.exec(line);
    if (named) { current = entries.get(unquoted(named[1]!)) ?? current; continue; }
    const raw = /^:\d+ \d+ \S+ \S+ ([A-Z])\d*\t(.+)$/.exec(line);
    if (raw) {
      const path = unquoted(raw[2]!);
      if (raw[1] !== "U") entries.set(path, { path, kind: raw[1] === "A" ? "new" : raw[1] === "D" ? "deleted" : "changed", added: 0, removed: 0, binary: false, marks: [] });
      continue;
    }
    const stat = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
    const entry = stat && entries.get(unquoted(stat[3]!));
    if (entry) Object.assign(entry, stat[1] === "-" ? { binary: true } : { added: Number(stat[1]), removed: Number(stat[2]) });
  }
  return entries;
}

/** A file as it is now: when it was last written, and its lines. */
interface Look { at: number; lines: number; binary: boolean }

async function lookHere(folder: string, paths: string[], since: number): Promise<Map<string, Look>> {
  const looks = new Map<string, Look>();
  const one = async (path: string) => {
    const full = join(folder, path);
    const info = await lstat(full).catch(() => undefined);
    if (!info || info.isDirectory()) return;
    const look: Look = { at: info.mtimeMs, lines: info.isSymbolicLink() ? 1 : 0, binary: false };
    looks.set(path, look);
    const bytes = info.isFile() && info.size <= COUNTED && info.mtimeMs >= since ? await readFile(full).catch(() => undefined) : undefined;
    if (!bytes) return;
    look.binary = bytes.subarray(0, 8000).includes(0);
    if (look.binary) return;
    for (let at = bytes.indexOf(10); at >= 0; at = bytes.indexOf(10, at + 1)) look.lines++;
    if (bytes.length > 0 && bytes.at(-1) !== 10) look.lines++;
  };
  for (let at = 0; at < paths.length; at += 8) await Promise.all(paths.slice(at, at + 8).map(one));
  return looks;
}

/** lookHere on another PC: `mtime size ./path` lines (GNU stat, else BSD's), a line apart from grep's `./path:lines`. */
export function lookScript(folder: string, paths: string[], since = 0): string {
  return [
    `cd ${posixQuote(folder)} || exit 0; export LC_ALL=C`,
    `set -- ${paths.map((path) => posixQuote(`./${path}`)).join(" ")}`,
    `if stat -c %Y . >/dev/null 2>&1; then find "$@" ! -type d -exec stat -c '%Y %s %n' {} + ; else find "$@" ! -type d -exec stat -f '%m %z %N' {} + ; fi 2>/dev/null`,
    `echo; find "$@" -type f ${since > 0 ? `-mmin -$(( ($(date +%s) - ${Math.floor(since / 1000)}) / 60 + 2 )) ` : ""}-size -${COUNTED / 1024}k -exec grep -cHI '' {} + 2>/dev/null; true`,
  ].join("\n");
}
export function parseLook(output: string): Map<string, Look> {
  const looks = new Map<string, Look>();
  const sizes = new Map<string, number>();
  for (const line of output.split("\n")) {
    const seen = /^(\d+) (\d+) \.\/(.+)$/.exec(line);
    if (seen) {
      looks.set(seen[3]!, { at: Number(seen[1]) * 1000, lines: 0, binary: false });
      sizes.set(seen[3]!, Number(seen[2]));
    }
    const counted = /^\.\/(.+):(\d+)$/.exec(line);
    const look = counted && looks.get(counted[1]!);
    // grep -I counts none in a binary file; a text with any byte has a line.
    if (look) Object.assign(look, { lines: Number(counted[2]), binary: counted[2] === "0" && sizes.get(counted[1]!)! > 0 });
  }
  return looks;
}

/** Undefined: the PC was not reached. `since`: the lines of a file last written before it are not counted. */
async function look(source: LapseSource, paths: string[], since = 0): Promise<Map<string, Look> | undefined> {
  if (!source.run) return lookHere(source.folder, paths, since);
  const looks = new Map<string, Look>();
  for (let at = 0; at < paths.length;) {
    // A command line holds about 128 KB on Linux.
    const some: string[] = [];
    for (let room = 60_000; at < paths.length && (room -= Buffer.byteLength(paths[at]!) + 6) > 0;) some.push(paths[at++]!);
    if (some.length === 0) { at++; continue; }
    const output = await source.run(lookScript(source.folder, some, since));
    if (output === undefined) return undefined;
    for (const [path, one] of parseLook(output)) looks.set(path, one);
  }
  return looks;
}

/** The folder's own path for one a record names, or undefined outside it; `roots`: the folder, as named and as git resolves it. */
function insideOf(path: string, roots: string[], windows: boolean): string | undefined {
  const plain = posix.normalize(windows ? path.replaceAll("\\", "/") : path);
  if (!/^(?:[a-z]:)?\//i.test(plain)) return plain.startsWith("../") ? undefined : plain;
  for (const root of roots) {
    const clean = posix.normalize(windows ? root.replaceAll("\\", "/") : root).replace(/\/$/, "");
    // By segments: a name composed one way and the other differ in length.
    const depth = clean.split("/").length;
    const parts = plain.split("/");
    if (parts.length > depth && nameKey(parts.slice(0, depth).join("/"), windows) === nameKey(clean, windows)) return parts.slice(depth).join("/");
  }
  return undefined;
}
const nameKey = (path: string, windows: boolean): string => (windows ? path.toLowerCase() : path).normalize("NFC");

/** The record's changes by file, oldest first, under the folder's own names. */
function byFile(ops: Op[], roots: string[], windows: boolean): Map<string, { path: string; ops: Op[] }> {
  const files = new Map<string, { path: string; ops: Op[] }>();
  for (const op of ops.sort((a, b) => a.at - b.at)) {
    const path = insideOf(op.path, roots, windows);
    if (path === undefined || path === ".") continue;
    const key = nameKey(path, windows);
    const file = files.get(key) ?? { path, ops: [] };
    file.ops.push(op);
    files.set(key, file);
  }
  return files;
}

const uniqueTimes = (times: number[]): number[] => [...new Set(times)].sort((a, b) => a - b);

// ---- one read ----

interface Shown { secret: boolean; binary: boolean; untracked: boolean; /** Without git: the record's own diff. */ diff?: string }
/** What lapseDiff may answer for: per folder, its last read. */
const lastReads = new Map<string, { folder: string; start?: string; files: Map<string, Shown> }>();
/** The pictures of the last few folders read: up to 40 MB each. */
const lastShots = new Map<string, Map<string, { picture: Shot["picture"]; file: LapseSource["file"] }>>();

const DIFF = ["--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--ignore-submodules=all"];

type Folder = { git: boolean; start?: string; files: LapseFile[]; shown: Map<string, Shown>; folders: Record<string, number>; commits: number[] };

/** The folder's changes since `from` by git, the record's times on them; "none" without git, undefined when not reached. */
async function gitFolder(source: LapseSource, ops: Op[], from: number, to: number): Promise<Folder | "none" | undefined> {
  const { folder, read } = source;
  const git = (args: string[], limit?: number) => read(folder, [...PANEL_FLAGS, ...args], limit);
  const since = new Date(Math.floor(from / 1000) * 1000).toISOString().replace(".000", "");
  // Side by side: over SSH each is a round trip, and none needs another's answer.
  const [top, reflog, listed, logged] = await Promise.all([
    git(["rev-parse", "--show-toplevel", "--show-prefix", "HEAD"]),
    git(["log", "-g", "-n", "5000", "--date=unix", "--format=%H %gd", "HEAD"]),
    git(["ls-files", "-z", "-t", "-c", "-o", "--exclude-standard"]),
    git(["log", `--since=${since}`, "--no-color", "--no-ext-diff", "--no-renames", "--relative", "--name-only", "--format=%x01%ct", "HEAD", "--", "."]),
  ]);
  if (!top || !reflog || !listed || !logged) return undefined;
  const [root = "", prefix = "", head = ""] = top.out.split("\n");
  if (root === "") return "none";

  const hasHead = /^[0-9a-f]{40,}$/.test(head.trim());
  let start = hasHead ? reflog.out.split("\n").map((line) => /^(\S+) .*@\{(\d+)\}$/.exec(line)).find((entry) => entry && Number(entry[2]) * 1000 <= from)?.[1] : undefined;
  if (start === undefined && hasHead) start = (await git(["rev-list", "-1", `--before=${since}`, "HEAD"]))?.out.trim() || undefined;
  start ??= await diffBase(read, root, null);   // nothing was committed yet then: everything is new

  const patch = await git(["diff", ...DIFF, "--relative", "--raw", "--numstat", "-p", "-U0", "--inter-hunk-context=0", "--no-prefix", start, "--", "."], PATCH_LIMIT);
  if (!patch) return undefined;
  if (patch.code !== 0) throw new Error("git diff failed");
  const entries = parseLapsePatch(patch.out);

  const inWork = (at: number) => at + 999 >= from && at <= to + (source.now === undefined ? AFTER_MS : 0);
  const within = (at: number) => Math.min(Math.max(at, from), to);
  const commits: number[] = [];
  const committed = new Map<string, number[]>();
  let at = 0;
  for (const line of logged.out.split("\n")) {
    if (line.startsWith("\x01")) {
      at = Number(line.slice(1)) * 1000;
      if (inWork(at)) commits.push(within(at));
    } else if (line !== "" && inWork(at)) {
      const path = unquoted(line);
      committed.set(path, [...(committed.get(path) ?? []), within(at)]);
    }
  }

  const folders = new Map<string, number>();
  const count = (path: string) => { const dir = path.slice(0, Math.max(0, path.lastIndexOf("/"))); folders.set(dir, (folders.get(dir) ?? 0) + 1); };
  const tracked = new Set<string>();
  const untracked = new Set<string>();
  for (const item of listed.out.split("\0")) {
    const path = item.slice(2);
    if (item.startsWith("? ")) { if (!path.endsWith("/")) untracked.add(path); }   // "nested/": another repository, not this one's files
    else if (path !== "" && !tracked.has(path)) { tracked.add(path); count(path); }
  }

  const windows = /^[a-z]:/i.test(root);
  const recorded = byFile(ops, [folder, `${root}/${prefix}`], windows);
  const opsOf = (path: string) => recorded.get(nameKey(path, windows))?.ops;
  for (const path of untracked) if (!entries.has(path)) entries.set(path, { path, kind: "new", added: 0, removed: 0, binary: false, marks: [] });
  // Neither the record nor a commit says when: only the file's own time can. A deleted one has none.
  const known = [...entries.values()].filter(({ path }) => opsOf(path) || committed.has(path));
  const loose = [...entries.values()].filter(({ path, kind }) => !opsOf(path) && !committed.has(path) && kind !== "deleted").slice(0, LOOSE);
  const there = (some: Entry[]) => some.filter(({ kind }) => kind !== "deleted").map(({ path }) => path);
  const [looks, others] = await Promise.all([look(source, there(known)), look(source, there(loose), from)]);
  if (!looks || !others) return undefined;
  for (const [path, one] of others) looks.set(path, one);

  const files: LapseFile[] = [];
  const shown = new Map<string, Shown>();
  for (const entry of [...known, ...loose]) {
    const { path } = entry;
    const seen = looks.get(path);
    const mine = opsOf(path);
    const times = mine?.map((op) => op.at) ?? committed.get(path) ?? (seen && inWork(seen.at) ? [within(Math.round(seen.at))] : []);
    // Gone since git listed it: nothing to show.
    if (times.length === 0 || (untracked.has(path) && !seen)) continue;
    const secret = isSecretFile(path);
    // Git tells of all since the last commit: what was changed before the prompt too. More than the AI's own changes come
    // to is that, and then they are told as the record has them. Not one the AI made or took away, all its own; nor one
    // written after its last recorded change, by a formatter say: that is the work's too.
    // ponytail: by count, so lines rewritten often can hide a few from before; a copy at the prompt would tell.
    const told = seen && mine && !mine[0]!.created && mine.every((op) => op.hunks.length > 0) ? fromRecord(path, mine, seen, secret) : undefined;
    const loner = untracked.has(path);
    const more = told && (entry.added > told.added || entry.removed > told.removed) && seen!.at <= mine!.at(-1)!.at + 2000;
    const own = told && !entry.binary && !seen!.binary && (loner || more) ? told : undefined;
    const kind = own && entry.kind === "new" ? "changed" : entry.kind;
    const binary = entry.binary || (loner && seen!.binary);
    const lines = binary ? 0 : kind === "deleted" ? entry.removed : seen?.lines ?? 0;
    files.push({
      path, kind, added: own?.added ?? (loner ? lines : entry.added), removed: own?.removed ?? entry.removed, lines,
      marks: own ? topMarks(own.marks) : loner ? (lines > 0 ? [[1, lines, 1]] : []) : topMarks(entry.marks), times: uniqueTimes(times),
      ...(mine ? {} : { gitOnly: true as const }), ...(binary ? { binary: true as const } : {}), ...(secret ? { secret: true as const } : {}),
    });
    shown.set(path, { secret, binary, untracked: loner, ...(own ? { diff: own.diff } : {}) });
    if (!tracked.has(path)) count(path);
  }
  return { git: true, start, files, shown, folders: Object.fromEntries(folders), commits: commits.sort((a, b) => a - b) };
}

/** A file's changes as the record has them, each counted as it was made. */
function fromRecord(path: string, mine: Op[], seen: Look | undefined, secret: boolean): Pick<Entry, "kind" | "added" | "removed" | "marks"> & { diff: string } {
  let added = 0, removed = 0;
  const marks: Mark[] = [];
  const kind = !seen ? "deleted" : mine[0]!.created ? "new" : "changed";
  const body: string[] = [];
  for (const { oldStart, newStart, lines } of mine.flatMap((op) => op.hunks)) {
    let line = Math.max(1, newStart), olds = 0, news = 0;
    for (const text of lines) {
      const sign = text[0] === "+" ? 1 : text[0] === "-" ? -1 : 0;
      if (sign === 1) added++, news++;
      else if (sign === -1) removed++, olds++;
      else if (text[0] !== "\\") olds++, news++;
      const last = marks.at(-1);
      if (sign !== 0 && last?.[2] === sign && (sign === 1 ? last[0] + last[1] === line : last[0] === line)) last[1]++;
      else if (sign !== 0) marks.push([line, 1, sign]);
      if (sign !== -1 && text[0] !== "\\") line++;
    }
    if (!secret) body.push(`@@ -${oldStart},${olds} +${newStart},${news} @@`, ...lines);
  }
  const header = [`diff --git a/${path} b/${path}`, ...(kind === "new" ? ["new file mode 100644"] : kind === "deleted" ? ["deleted file mode 100644"] : []), `--- ${kind === "new" ? "/dev/null" : `a/${path}`}`, `+++ ${kind === "deleted" ? "/dev/null" : `b/${path}`}`];
  return { kind, added, removed, marks, diff: body.length > 0 ? `${[...header, ...body].join("\n")}\n` : "" };
}

/** Without git: what the record names, each change counted as it was made. Undefined when the PC was not reached. */
async function recordFolder(source: LapseSource, ops: Op[]): Promise<Folder | undefined> {
  const windows = /^[a-z]:/i.test(source.folder);
  const recorded = [...byFile(ops, [source.folder], windows).values()];
  const looks = await look(source, recorded.map(({ path }) => path));
  if (!looks) return undefined;
  const files: LapseFile[] = [];
  const shown = new Map<string, Shown>();
  for (const { path, ops: mine } of recorded) {
    const seen = looks.get(path);
    const created = mine[0]!.created;
    if (created && !seen) continue;   // made and gone again
    const secret = isSecretFile(path);
    const { kind, added, removed, marks, diff } = fromRecord(path, mine, seen, secret);
    const binary = seen?.binary === true;
    files.push({
      path, kind, added, removed, lines: seen ? (binary ? 0 : seen.lines) : removed, marks: topMarks(marks), times: uniqueTimes(mine.map((op) => op.at)),
      ...(binary ? { binary: true as const } : {}), ...(secret ? { secret: true as const } : {}),
    });
    shown.set(path, { secret, binary, untracked: false, diff });
  }
  return { git: false, files, shown, folders: {}, commits: [] };
}

/** The AI's last words: whole paragraphs from their start, as many as fit. */
function lastWords(text: string): string {
  const whole = text.trim();
  if (whole.length <= SAID) return whole;
  const cut = whole.lastIndexOf("\n\n", SAID);
  return cut > 0 ? whole.slice(0, cut).trimEnd() : `${whole.slice(0, SAID - 1)}…`;
}

export async function readTimelapse(source: LapseSource): Promise<TimelapseResult> {
  try {
    let start: Start | undefined;
    let text = "";
    let cut = false;
    if (source.record) {
      for (let bytes = RECORD_FIRST; ; bytes *= 2) {
        const held = await source.record(bytes);
        if (held === "unreachable") return { ok: false, reason: "unreachable" };
        if (held === undefined || held === "denied") break;
        text = held.text;
        start = await findStart(source.agent, text, held.whole);
        if (start || held.whole) break;
        if (bytes < RECORD_MAX) continue;
        // Longer than is read: from the first line there is. Claude writes the newest prompt down again as it goes.
        const first = [...linesOf(text.slice(0, MB), 0)].map(parsed).find((row) => row && !Number.isNaN(timeOf(row)));
        const again = text.lastIndexOf('{"type":"last-prompt","lastPrompt"');
        const prompt = again < 0 ? undefined : parsed(text.slice(again, text.indexOf("\n", again) >>> 0))?.["lastPrompt"];
        if (first) start = { from: timeOf(first), index: 0, prompt: typeof prompt === "string" ? person(prompt) ?? "" : "" };
        cut = true;
        break;
      }
    }
    if (!start && source.from !== undefined) { start = { from: source.from, prompt: source.prompt ?? "", index: 0 }; text = ""; }
    if (!start) return { ok: false, reason: "none" };
    const { from, prompt } = start;
    const work = await readWork(source, text, start);
    const to = Math.max(work.last, source.now ?? (text === "" ? Date.now() : 0));
    let folder = await gitFolder(source, work.ops, from, to);
    if (folder === "none") folder = text === "" ? "none" : await recordFolder(source, work.ops);
    if (folder === undefined) return { ok: false, reason: "unreachable" };
    if (folder === "none") return { ok: false, reason: "none" };

    lastReads.delete(source.place);
    lastReads.set(source.place, { folder: source.folder, files: folder.shown, ...(folder.start === undefined ? {} : { start: folder.start }) });
    for (const old of lastReads.keys()) if (lastReads.size > 20) lastReads.delete(old);
    lastShots.delete(source.place);
    if (work.shots.length > 0) lastShots.set(source.place, new Map(work.shots.map(({ id, picture }) => [id, { picture, file: source.file }])));
    for (const old of lastShots.keys()) if (lastShots.size > 3) lastShots.delete(old);

    const lapse: Timelapse = {
      prompt, from, to, agent: source.agent, git: folder.git,
      files: folder.files.sort((a, b) => (a.path < b.path ? -1 : 1)), folders: folder.folders, commits: folder.commits,
      ...(work.said === "" ? {} : { said: lastWords(work.said) }),
      shots: work.shots.map(({ id, at }) => ({ id, at })),
      failures: work.failures.sort((a, b) => a.at - b.at).slice(-FAILURES),
      ...(cut ? { cut: true as const } : {}),
    };
    return { ok: true, lapse };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** One file's changes since the work of the folder's last read began; only a file that read listed. */
export async function lapseDiff(place: string, path: string, read: GitRead): Promise<LapseDiff> {
  const last = lastReads.get(place);
  const file = last?.files.get(path);
  if (!last || !file) return { ok: false, reason: "gone" };
  if (file.secret) return { ok: false, reason: "secret" };
  if (file.binary) return { ok: false, reason: "binary" };
  let out: string, cut: boolean;
  if (file.diff !== undefined || last.start === undefined) {
    const bytes = Buffer.from(file.diff ?? "");
    cut = bytes.length > LAPSE_DIFF_LIMIT;
    out = cut ? bytes.toString("utf8", 0, bytes.lastIndexOf(10, LAPSE_DIFF_LIMIT - 1) + 1) : file.diff ?? "";
  } else {
    const what = file.untracked ? ["--no-index", "--", "/dev/null", path] : ["--relative", last.start, "--", path];
    const ran = await read(last.folder, [...PANEL_FLAGS, "diff", ...DIFF, "--src-prefix=a/", "--dst-prefix=b/", "-U3", ...what], LAPSE_DIFF_LIMIT);
    if (!ran) return { ok: false, reason: "failed" };
    cut = (ran.bytes ?? Buffer.byteLength(ran.out)) >= LAPSE_DIFF_LIMIT;
    out = ran.out;
    // With --no-index 1 is "they differ"; over SSH the code is the pipe's.
    if (out === "" && ran.code !== 0) return { ok: false, reason: "failed" };
  }
  return out === "" ? { ok: false, reason: "gone" } : { ok: true, diff: out, ...(cut ? { cut: true as const } : {}) };
}

/** A picture's type by its first bytes; undefined for anything else. */
function imageType(bytes: Buffer): string | undefined {
  const head = bytes.toString("latin1", 0, 12);
  return head.startsWith("\x89PNG") ? "image/png" : head.startsWith("\xff\xd8\xff") ? "image/jpeg" : head.startsWith("GIF8") ? "image/gif"
    : head.startsWith("RIFF") && head.slice(8) === "WEBP" ? "image/webp" : undefined;
}

/** One picture of the folder's last read, as a data URL. */
export async function lapseShot(place: string, id: string): Promise<string | undefined> {
  const shot = lastShots.get(place)?.get(id);
  if (!shot) return undefined;
  if (typeof shot.picture === "string") return shot.picture;
  // Only what is a picture by its bytes: the record names the path, and any file could be named.
  const bytes = await shot.file?.(shot.picture.path, SHOT_FILE).catch(() => undefined);
  return bytes && dataUrl(imageType(bytes), bytes.toString("base64"));
}
