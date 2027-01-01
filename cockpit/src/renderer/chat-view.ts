import type { Translate } from "../shared/approval.ts";
import { screenAction, writeWaits } from "./hook-cards.ts";
import type { PastConversation, SessionWorkflowResult, ToolStep, WorkflowItem } from "../shared/ipc.ts";
import type { SessionStatus } from "../shared/status.ts";
import { formatDate, t } from "../i18n/i18n.ts";
import { renderAnswer } from "./markdown.ts";
import { oneLine } from "../phone/input.ts";
import { sameQuestion, type CardAction, type CardResult, type ChatCard } from "./chat-ask.ts";
import { agents, type AgentKind, type McpServer } from "../agent/agents.ts";
import { agentLogos } from "./agent-logos.ts";
import { pathsAt, urlsAt } from "./wrapped-url.ts";
import { fileLinkPath } from "../shared/term-paths.ts";
import { remotePath } from "../shared/image-path.ts";
import type { SendResult } from "./tmux-bar.ts";
import { typeWhenFree, untilFree } from "./auto-type.ts";
import type { ClaudeAgent, ClaudeSettingsView, SettingsEdit, SettingsEditResult } from "../agent/claude-config.ts";
import { readLeponsLine, withoutMentionNote, type LeponsLine } from "../agent/bot-collab.ts";
import { openConfigDialog, openPermissionsDialog } from "./claude-popups.ts";
import { mentionRows, type BotMention } from "./bots-model.ts";
import { botPic } from "./bot-cards.ts";
import { mentionNodes } from "./bot-picture.ts";
import { botColor } from "../agent/bot-pictures.ts";

/** The tool calls between two answers, folded into one row. */
export type WorkRow = { kind: "work"; at: number; steps: ToolStep[]; cancelled?: true };
/** A subagent (Agent/Task call): what it was given and what it gave back, folded into a row of its own. */
export type SubRow = { kind: "sub" } & Omit<Extract<WorkflowItem, { kind: "subagent" }>, "kind">;
export type ChatRow = { kind: "user"; at: number; text: string; images?: string[]; uuid?: string } | { kind: "agent"; at: number; text: string; cancelled?: true } | { kind: "lepons"; at: number; line: LeponsLine } | WorkRow | SubRow;

/** What a Lepons line says it is, in a few words. */
export function leponsLabel(line: LeponsLine): string {
  return t(`bot.line.${line.kind}`, "from" in line ? { from: line.from } : {});
}

/** The AIs whose record the chat draws: Claude's and Codex's. OpenCode's is read for the board and the phone, but its session shows its terminal. */
export const chatAgent = (kind: AgentKind): boolean => agents[kind].can.transcript === "claude" || agents[kind].can.transcript === "codex";

/** A full read's events as the conversation's rows: actions in a run fold into one work row, each subagent is its own. */
export function chatRows(events: readonly WorkflowItem[]): ChatRow[] {
  const rows: ChatRow[] = [];
  for (const event of events) {
    if (event.kind === "prompt") {
      const line = readLeponsLine(event.text);
      if (line) {
        // The receiver's preamble trails the line that opened its session: not part of what Lepons said.
        const cut = [...line.body.matchAll(/ 너는 "[^"\n]*" 봇이다\./g)].at(-1)?.index ?? -1;
        rows.push({ kind: "lepons", at: event.at, line: cut > 0 && line.kind !== "preamble" ? { ...line, body: line.body.slice(0, cut) } : line });
        continue;
      }
      rows.push({ kind: "user", at: event.at, text: event.text, ...(event.images ? { images: event.images } : {}), ...(event.uuid ? { uuid: event.uuid } : {}) });
      continue;
    }
    if (event.kind === "note") {
      rows.push({ kind: "agent", at: event.at, text: event.text, ...(event.cancelled ? { cancelled: true as const } : {}) });
      continue;
    }
    if (event.kind === "subagent") {
      const { kind: _kind, ...sub } = event;
      rows.push({ kind: "sub", ...sub });
      continue;
    }
    let work = rows.at(-1);
    if (work?.kind !== "work") rows.push((work = { kind: "work", at: event.at, steps: [] }));
    work.steps.push(...(event.steps ?? []));
    if (event.cancelled) work.cancelled = true;
  }
  return rows;
}

/**
 * `extras` (a bot chat's own lines) put among `rows` by `at`, each after rows of the same `at`; extras of one `at` keep
 * their order. One with no real time (NaN, Infinity) is left out: it would put the others out of order.
 */
export function interleave<R extends { at: number }, E extends { at: number }>(rows: readonly R[], extras: readonly E[]): Array<R | E> {
  const sorted = extras.filter((extra) => Number.isFinite(extra.at)).sort((a, b) => a.at - b.at);
  const out: Array<R | E> = [];
  let next = 0;
  for (const row of rows) {
    while (next < sorted.length && sorted[next]!.at < row.at) out.push(sorted[next++]!);
    out.push(row);
  }
  return [...out, ...sorted.slice(next)];
}

/**
 * A subagent's state: done once its result is in; stopped when the turn was cut short, or, the session not at work
 * (`working`), a later prompt came with no result (its session went away under it); running otherwise -- a background
 * one too, whose notification may come after any number of later prompts, and one under a line typed meanwhile
 * (Claude queues it as a prompt).
 */
export function subState(rows: readonly ChatRow[], index: number, working: boolean): "running" | "done" | "stopped" {
  const row = rows[index] as SubRow;
  if (row.result !== undefined) return "done";
  return row.cancelled || (!working && !row.background && rows.slice(index + 1).some((later) => later.kind === "user" || later.kind === "lepons")) ? "stopped" : "running";
}

/** The subagents at work now, for the line over the composer. */
export const runningSubs = (rows: readonly ChatRow[], working: boolean): SubRow[] =>
  rows.flatMap((row, index) => row.kind === "sub" && subState(rows, index, working) === "running" ? [row] : []);

/** A call's output folded: two lines, each cut at 300 characters, and whether there is more behind "더 보기". */
export function outputPreview(output: string): { preview: string; more: boolean } {
  const lines = output.split("\n");
  const shown = lines.slice(0, 2).map((line) => line.length > 300 ? `${line.slice(0, 300)}…` : line);
  return { preview: shown.join("\n"), more: lines.length > 2 || shown.some((line, i) => line !== lines[i]) };
}

/** Explicit Markdown links may point at a path relative to the session, or use the same addresses as terminal links. */
export function answerLink(href: string): { url: string } | { path: string } | undefined {
  if (/^https?:\/\//i.test(href)) return { url: href };
  try {
    const target = href.split("#", 1)[0]!.replace(/(\.[A-Za-z0-9]{1,10}):\d+(?::\d+)?$/, "$1");
    const path = fileLinkPath(target) ?? decodeURIComponent(target);
    return path && !/[\x00-\x1f\x7f]/.test(path) && !remotePath(path) ? { path } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The web address or file path at `offset` in a block of the chat's text, found as the terminal's Ctrl+click finds
 * them (wrapped-url.ts): its lines as rows, so one broken at a box's side is joined.
 */
export function linkAt(text: string, offset: number): { url: string } | { path: string; folder?: true } | undefined {
  const lines = text.split("\n");
  let row = 0;
  let col = offset;
  while (row < lines.length - 1 && col > lines[row]!.length) col -= lines[row++]!.length + 1;
  const rowAt = (index: number) => lines[index] === undefined ? undefined : { text: lines[index]!, wrapped: false };
  // The click's own row; at the end of a word is on it (a click on its last letter's right half).
  const hit = (parts: Array<{ row: number; index: number; length: number }>) =>
    parts.some((part) => part.row === row && part.index <= col && col <= part.index + part.length);
  // No terminal width: a line is broken only where a box's side says so.
  const url = urlsAt(rowAt, row, Infinity).find((match) => hit(match.parts))?.url;
  if (url !== undefined) return { url };
  const path = pathsAt(rowAt, row, Infinity).find((match) => hit(match.parts));
  return path && { path: path.path, ...(path.folder ? { folder: true as const } : {}) };
}

/** A line sent from the composer, shown until the record has it: `after`, the record's newest prompt then. */
/** `typed`: in the prompt with its Enter held back (a menu came up), so the record takes it once the person presses Enter there. */
/** `queued`: not one key of it typed yet (a remote pane leaving copy mode first): it can still be taken back. */
export type Pending = { id: number; text: string; after: number; failed?: true; typed?: true; queued?: true };

/** The sent lines still to show: each one not failed is taken by the first prompt newer than its `after` not taken yet. */
export function settlePending(pending: readonly Pending[], promptAts: readonly number[]): Pending[] {
  const taken = new Set<number>();
  return pending.filter((one) => {
    if (one.failed) return true;
    const at = promptAts.findIndex((when, i) => when > one.after && !taken.has(i));
    if (at < 0) return true;
    taken.add(at);
    return false;
  });
}

/** A work row's fold: how long it took (or has run), its commands and the distinct files it read or changed. */
export function workSummary(row: WorkRow, running: boolean, now: number): { seconds?: number; commands: number; files: number } {
  const commands = row.steps.filter((step) => step.tool === "command").length;
  const files = new Set(row.steps.filter((step) => step.tool === "read" || step.tool === "edit").map((step) => step.target)).size;
  const end = row.steps.reduce((last, step) => Math.max(last, step.endAt ?? -Infinity), -Infinity);
  const ms = (running ? now : end) - row.at;
  // Ended the instant it started: a record that wrote only the end (a Codex call with no duration), so no length is known.
  return { ...((running ? ms >= 0 : ms > 0) ? { seconds: Math.round(ms / 1000) } : {}), commands, files };
}

/** The last row's calls with no result yet: the turn's, if it has not ended. */
const openSteps = (rows: readonly ChatRow[]): ToolStep[] => {
  const last = rows.at(-1);
  return last?.kind === "work" && !last.cancelled ? last.steps.filter((step) => step.result === undefined) : [];
};

/**
 * Whether the terminal's screen shows this call now: its command's first line (or its file's name), spaces and line
 * breaks aside, as the screen wraps them anywhere. A call the record left unanswered by an earlier run is not on the
 * screen of this one -- its start's trust question, say -- and so is not waited on.
 */
const onScreen = (step: ToolStep, screen: string): boolean => {
  const flat = (text: string) => text.replace(/\s+/g, "");
  const key = flat((step.command ?? step.target).split("\n")[0] ?? "").slice(0, 40);
  return key !== "" && flat(screen).includes(key);
};

/**
 * The call a question on screen asks about, to show with it: the turn's one unfinished call, while the screen shows
 * it. Two at once (parallel calls) give none: the CLI asks about them in turn, and which turn it is cannot be told.
 */
export function askedStep(rows: readonly ChatRow[], screen: string): ToolStep | undefined {
  const open = openSteps(rows);
  return open.length === 1 && onScreen(open[0]!, screen) ? open[0] : undefined;
}

/** The turn is still at work while a question on screen holds one of its unfinished calls. */
export const heldOnScreen = (rows: readonly ChatRow[], screen: string): boolean => openSteps(rows).some((step) => onScreen(step, screen));

/** "45초", "1분 15초". */
export const durationWords = (seconds: number, t: Translate): string =>
  seconds < 60 ? t("chat.seconds", { n: seconds }) : t("chat.minutesSeconds", { m: Math.floor(seconds / 60), s: seconds % 60 });

/** Whether a read is of the record the view holds: another one named replaces it; none named (the folder's newest, its own forgotten after a drop) is most likely the same file. */
export const sameRecord = (held: string | undefined, read: string | undefined): boolean => read === undefined || read === held;

/**
 * What the view holds after a read: a full read is the record's last stretch, so what slid out of it since is kept
 * from before, and from the newest read's first event on, that read is taken as it is. A read of another record than
 * the last one's (`same` false: a /clear, a /resume, a new CLI's own once it reports) is that record's talk alone.
 */
export function mergeEvents(kept: readonly WorkflowItem[], latest: readonly WorkflowItem[], same = true): WorkflowItem[] {
  const from = latest[0]?.at;
  return !same ? [...latest] : from === undefined ? [...kept] : [...kept.filter((event) => event.at < from), ...latest];
}

/** An older read (`before` the view's first event) in front of what the view holds; what it holds already is not doubled. */
export function olderEvents(kept: readonly WorkflowItem[], older: readonly WorkflowItem[]): WorkflowItem[] {
  const first = kept[0]?.at ?? Infinity;
  return [...older.filter((event) => event.at < first), ...kept];
}

/**
 * What a key in the composer does: Enter sends, Shift+Enter breaks the line. Any key while an IME composes (Korean)
 * is the IME's -- the Enter that ends a word's composition must not send it half-typed. Chromium marks that Enter
 * with keyCode 229, sometimes without isComposing. Esc in a field left `empty` is the stop button's (composerAction).
 */
export function composerKey(event: { key: string; shiftKey: boolean; isComposing: boolean; keyCode?: number }, empty = false): "send" | "newline" | "stop" | "none" {
  if (event.isComposing || event.keyCode === 229) return "none";
  if (event.key === "Escape") return empty ? "stop" : "none";
  if (event.key !== "Enter") return "none";
  return event.shiftKey ? "newline" : "send";
}

/**
 * What the send button does: takes back the lines still waiting to be typed; else stops the AI while its CLI's own
 * working line is on screen (`line`, liveLine; the lamp stays lit seconds past a turn's end, and an Esc to a CLI at
 * rest is no stop); else sends. None of it over a question (`asking`): the card answers that.
 */
export const composerAction = (queued: boolean, line: string | undefined, asking = false): "cancel" | "stop" | "send" =>
  queued ? "cancel" : line !== undefined && !asking ? "stop" : "send";

/** How long a stop's Esc may go unanswered (its working line still up) before it is given up as not taken. */
export const STOP_WAIT_MS = 5000;

/**
 * A stop pressed here, as the CLI's working line (`working`) goes: `asked` until the line goes (`ended`: the work is
 * over, `over` from then), or given up when it stays past STOP_WAIT_MS (`failed`: the CLI did not take the Esc);
 * `over` until the line comes back (the AI at work again).
 */
export function stopState(state: { asked: boolean; over: boolean; at: number }, working: boolean, now: number): { asked: boolean; over: boolean; ended?: true; failed?: true } {
  if (state.asked && !working) return { asked: false, over: true, ended: true };
  if (state.asked && now - state.at > STOP_WAIT_MS) return { asked: false, over: state.over, failed: true };
  return { asked: state.asked, over: state.over && !working };
}

/** The rows the record marks cut short, each by its kind and start. */
export const cutRows = (rows: readonly ChatRow[]): Set<string> =>
  new Set(rows.flatMap((row) => "cancelled" in row && row.cancelled ? [`${row.kind}:${row.at}`] : []));

/**
 * 멈췄어요 at the end of the talk: a stop pressed here ended the work (the live state says so, `over`) and the record
 * marks no row cut short since the press (`before`, cutRows then) -- a turn stopped before its first word, whose
 * prompt the record drops. A row the record marks says it under itself.
 */
export const stoppedEnd = (rows: readonly ChatRow[], over: boolean, before: ReadonlySet<string>): boolean =>
  over && [...cutRows(rows)].every((cut) => before.has(cut));

/**
 * The pane's focus into its chat: the list, unless the keyboard is already somewhere in the chat. A press anywhere in
 * the pane asks this first (main.ts focusPane), and taking the focus away then closed the chip's menu and the "/" list
 * before the press's click reached the row.
 */
export function focusChat(view: { contains(node: never): boolean }, list: { focus(): void }, active: unknown): void {
  if (!view.contains(active as never)) list.focus();
}

/**
 * What a paste into the composer attaches, as the terminal's paste does: files (each with its path), pictures copied
 * with no file and no words beside them (their indexes in `files`), else a file copied in Explorer or Finder (`copied`,
 * asked only when the paste has no text). Undefined: text, the field's own paste.
 */
export function pastedFiles(files: ReadonlyArray<{ path: string; type: string }>, text: string, copied: () => string): { paths: string[]; pictures: number[] } | undefined {
  const paths = files.map((file) => file.path).filter((path) => path !== "");
  // With words beside it (Excel cells, a Word copy) the picture is only another form of them: the words paste.
  const pictures = text !== "" ? [] : files.flatMap((file, at) => (file.path === "" && file.type.startsWith("image/") ? [at] : []));
  if (paths.length || pictures.length) return { paths, pictures };
  const file = text === "" ? copied() : "";
  return file ? { paths: [file], pictures: [] } : undefined;
}

/**
 * A line that is one of the AI's "/" commands (its first word "/name", not a path): it shows as sent once typed, as
 * Claude keeps a local one (/model, /clear…) out of its record and Codex keeps none, so no record line would take it.
 */
export const settlesOnSend = (line: string): boolean => /^\/[^\s/]+(\s|$)/.test(line.trim());

/** The line sent: each attachment's path as the session types it (ending in a space), then the words. */
export const withAttached = (typed: readonly string[], text: string): string => `${typed.join("")}${text}`.trim();

/**
 * One row of the composer's suggestions: what the text before the caret becomes when it is picked. `picture`: a bot's
 * (the @ list's bots), drawn before the name; `dim`: a paused bot's.
 */
export interface SuggestRow { insert: string; label: string; detail?: string; picture?: string; dim?: true }

/**
 * What the text before the caret asks to be suggested, as the phone's composer reads it: a lone "/word" the AI's
 * commands, and a word at the end starting "@" one folder of files ("@src/" goes into src). Undefined: nothing.
 */
export function suggestAsk(before: string): { slash: string } | { skill: string } | { folder: string; typed: string } | undefined {
  const slash = /^\/(\S*)$/.exec(before);
  if (slash) return { slash: slash[1]!.toLowerCase() };
  // Codex's skill mention, as its own "$" popup: a word starting with "$", anywhere (the caller asks Codex's only).
  const skill = /(?:^|\s)\$(\S*)$/.exec(before);
  if (skill) return { skill: skill[1]!.toLowerCase() };
  const at = /(?:^|\s)@(\S*)$/.exec(before);
  if (!at) return undefined;
  const folder = at[1]!.slice(0, at[1]!.lastIndexOf("/") + 1);
  // Inside the session's folder only, as the phone's listing is.
  if (folder.startsWith("/") || folder.split("/").includes("..")) return undefined;
  return { folder, typed: at[1]!.slice(folder.length) };
}

/** The commands whose name holds what was typed after "/", those that start with it first; every one, as the terminal's list (it scrolls). */
export function slashRows(commands: ReadonlyArray<{ name: string; description: string }>, query: string): SuggestRow[] {
  const hits = commands.filter((command) => command.name.slice(1).toLowerCase().includes(query));
  const starts = (name: string) => Number(!name.slice(1).toLowerCase().startsWith(query));
  return hits.sort((a, b) => starts(a.name) - starts(b.name))
    .map((command) => ({ insert: `${command.name} `, label: command.name, detail: command.description }));
}

/** The "$" skills whose name holds what was typed after "$", those that start with it first. The word becomes `$<name> `. */
export function skillRows(commands: ReadonlyArray<{ name: string; description: string }>, before: string, query: string): SuggestRow[] {
  const head = before.slice(0, before.length - query.length - 1);
  return slashRows(commands.filter((command) => command.name.startsWith("$")), query).map((row) => ({ ...row, insert: `${head}${row.insert}` }));
}

/** One folder's entries matching the word after "@" and its folder; a folder's row goes into it, a file's ends the word. */
export function fileRows(entries: ReadonlyArray<{ name: string; directory: boolean }>, before: string, folder: string, typed: string): SuggestRow[] {
  const head = before.slice(0, before.length - typed.length);
  return entries.filter((entry) => entry.name.toLowerCase().includes(typed.toLowerCase())).slice(0, 40).map((entry) => ({
    insert: `${head}${entry.name}${entry.directory ? "/" : " "}`,
    label: `@${folder}${entry.name}${entry.directory ? "/" : ""}`,
  }));
}

/**
 * The composer's ↑ history (Claude's sessions), newest first: the record's prompts and the drafts Esc Esc cleared, each
 * draft after the prompts the record had when it was cleared (`after`, as Pending's); then, newer than all of them,
 * the lines sent from here not in the record yet, a draft cleared since the record's newest prompt among them by the
 * pending lines it came after (`behind`, the last pending id then). None twice in a row, none without words.
 */
export function promptHistory(
  prompts: ReadonlyArray<{ at: number; text: string }>,
  pending: ReadonlyArray<{ id: number; text: string }>,
  cleared: ReadonlyArray<{ text: string; after: number; behind: number }>,
): string[] {
  const newest = prompts.reduce((last, prompt) => Math.max(last, prompt.at), -Infinity);
  const said = [...prompts.map((prompt) => ({ at: prompt.at, draft: 0, text: prompt.text })), ...cleared.filter((one) => one.after < newest).map((one) => ({ at: one.after, draft: 1, text: one.text }))]
    .sort((a, b) => a.at - b.at || a.draft - b.draft);
  const sent = [...pending.map((one) => ({ at: one.id, text: one.text })), ...cleared.filter((one) => one.after >= newest).map((one) => ({ at: one.behind + 0.5, text: one.text }))]
    .sort((a, b) => a.at - b.at);
  const texts = [...said, ...sent].map((one) => one.text.trim()).filter((text) => text !== "").reverse();
  return texts.filter((text, at) => text !== texts[at - 1]);
}

/** Where ↑ ("older") or ↓ ("newer") goes from history entry `at` of `count` (-1: the draft); undefined: nowhere, the caret's own move. */
export function historyStep(at: number, count: number, key: "older" | "newer"): number | undefined {
  if (key === "older") return at + 1 < count ? at + 1 : undefined;
  return at >= 0 ? at - 1 : undefined;
}

/**
 * What ↑/↓ in the composer does, as in Claude Code's prompt (the suggestions closed): ↑ with the caret on the first line
 * recalls the previous prompt, or takes back the lines still queued (`queued`) as Claude's ↑ edits a queued message; ↓
 * on the last line goes to the next. Nothing with a modifier (a selection) or while an IME composes.
 */
export function historyKey(
  event: { key: string; shiftKey: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; isComposing: boolean; keyCode?: number },
  caret: { first: boolean; last: boolean },
  queued: boolean,
): "back" | "older" | "newer" | undefined {
  if (event.isComposing || event.keyCode === 229 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return undefined;
  if (event.key === "ArrowUp" && caret.first) return queued ? "back" : "older";
  if (event.key === "ArrowDown" && caret.last) return "newer";
  return undefined;
}

/** How soon a second Esc must follow the first to clear the composer's words, as Claude Code's Esc Esc. */
export const ESC_CLEAR_MS = 800;
/** Whether an Esc now, the last at `lastAt`, is the second of Esc Esc. */
export const escClears = (lastAt: number, now: number): boolean => now - lastAt <= ESC_CLEAR_MS;

/** Ctrl+R's rows: the history entries holding the composer's words, any case, newest first; a pick puts the entry in whole. */
export const historyRows = (history: readonly string[], query: string): SuggestRow[] =>
  history.filter((entry) => entry.toLowerCase().includes(query.trim().toLowerCase())).map((entry) => ({ insert: entry, label: entry.replace(/\s+/g, " ") }));

/**
 * Whether the CLI's prompt row (auto-type.ts promptWords) holds the line the chat sent last, put back there by Claude
 * Code after a stop: spaces collapsed, the row's words the line or its start (the row wraps or cuts it); or the row
 * only Claude's placeholder for a paste, "[Pasted text #1 +12 lines]", when the line sent was several (a chat line goes in
 * as one paste; not seen on a live CLI yet; safe with the keys quiet and the watch's short window). Anything else in it is the person's own words.
 */
export function restoredPrompt(row: string | undefined, sent: string): boolean {
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  const typed = flat(row ?? "");
  const line = flat(sent);
  return typed !== "" && line !== "" && (line.startsWith(typed) || (sent.includes("\n") && /^\[Pasted text #\d+[^\]]*\]$/.test(typed)));
}

/** Which of `lines` (sent lately, from the chat or the phone) the prompt row holds as put back after a stop (restoredPrompt); none: the person's own words. */
export const restoredLine = (row: string | undefined, lines: readonly string[]): string | undefined => lines.find((line) => restoredPrompt(row, line));

/** The composer's text with the put-back line (`put`, its line break too) taken out of its front again; edited since: as it is. */
export const restoredOut = (value: string, put: string): string => value.startsWith(put) ? value.slice(put.length) : value;

/**
 * Where the caret is for ↑/↓ (historyKey): on the first and last line; in a text that wraps (`wraps`), ↑ and ↓ move
 * between its rows, so only its very start is first and its very end last.
 */
export function historyCaret(value: string, start: number, end: number, wraps: boolean): { first: boolean; last: boolean } {
  if (wraps) return { first: start === 0 && end === 0, last: start === value.length && end === value.length };
  return { first: !value.slice(0, start).includes("\n"), last: !value.slice(end).includes("\n") };
}
/** How long after a stop the prompt is watched for the line put back, and how often. */
export const RESTORE_WAIT_MS = 3000;
export const RESTORE_EVERY_MS = 150;
/** How long after a line's Enter the "send now" chord follows, so Claude has queued the line first. */
const SEND_NOW_MS = 300;

/** A key while the suggestions are open: ↑/↓ move, Enter or Tab puts the row in, Esc closes. None while an IME composes. */
export function suggestKey(event: { key: string; shiftKey: boolean; isComposing: boolean; keyCode?: number }): "up" | "down" | "pick" | "close" | undefined {
  if (event.isComposing || event.keyCode === 229) return undefined;
  if (event.key === "ArrowDown") return "down";
  if (event.key === "ArrowUp") return "up";
  if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) return "pick";
  if (event.key === "Escape") return "close";
  return undefined;
}

/**
 * The CLIs whose model is switched in place by a line typed into the session, each checked on this PC; any other
 * changes its model in the terminal. Claude Code 2.1.332: `/model <model>` (argumentHint "[model]") switches with no
 * picker when given a name, and `claude --help` names the aliases (fable, opus, sonnet; haiku is in its alias list
 * too). Codex 0.172.0's `/model` opens a picker ("choose what model and reasoning effort to use"); its binary has a
 * "Usage: /…" line for every command that takes words (/goal, /permissions, /raw, …) and none for /model: not here.
 * `alsoDefault`: the CLI saves the pick as the default for new sessions too (Claude's interactive /model does), and
 * the menu says so. `midTurn`: the CLI runs the line at once even while it works, not queued behind the turn (Claude
 * Code 2.1.332 declares /model `immediate: true`).
 */
type ModelCommand = { line(model: string): string; models: string[]; alsoDefault?: true; midTurn?: true };
export const MODEL_COMMANDS: Partial<Record<AgentKind, ModelCommand>> = {
  claude: { line: (model) => `/model ${model}`, models: ["fable", "opus", "sonnet", "haiku"], alsoDefault: true, midTurn: true },
};

/**
 * Why a model switch cannot go now, or undefined when it can: never over a question on screen, read (its card) or not
 * ("터미널에서 답해 주세요", mood waiting) -- its Enter would pick the menu's choice; nor into an AI at work unless its
 * line runs mid-turn (`midTurn`; Codex's switch opens the session again, so it waits for the work to end).
 */
export function modelBlock(canType: boolean, ask: ChatCard | undefined, mood: SessionStatus, midTurn: boolean): "offline" | "question" | "working" | undefined {
  if (!canType) return "offline";
  if (ask !== undefined || mood === "waiting") return "question";
  return mood === "working" && !midTurn ? "working" : undefined;
}
/** The note for each: said as a model's, not "지금은 보낼 수 없어요". */
const MODEL_BLOCKED = { offline: "chat.modelOffline", question: "chat.modelAfterAnswer", working: "chat.modelAfterWork" } as const;

/** How long the chip says "적용 중" after the first answer begun since the pick names another model (pickNow). */
export const PICK_WAIT_MS = 30_000;
/** A model picked from the chip and typed: shown as "Sonnet · 적용 중" until the record names it. */
export interface Picked {
  kind: AgentKind;
  name: string;
  /** When its line was typed. */
  at: number;
  /** When (here) the first answer begun after it was first read. */
  answeredAt?: number;
}
/**
 * A pick at a read: "on" once the record names its model; "late" PICK_WAIT_MS after the first answer of a turn begun
 * after the pick (a prompt the person sent after it, not a "/" command such as the /model line itself) still names
 * another; else the pick, that answer's time noted. By the record's times, never by counting rows: older talk loaded
 * above, or the answer already on its way when it was typed, decides nothing.
 */
export function pickNow(pick: Picked, model: string | undefined, rows: readonly ChatRow[], now: number): Picked | "on" | "late" {
  if (model?.toLowerCase().includes(pick.name) === true) return "on";
  const turn = rows.find((row) => (row.kind === "lepons" || (row.kind === "user" && !row.text.trimStart().startsWith("/"))) && row.at > pick.at);
  const answered = turn !== undefined && rows.some((row) => row.kind === "agent" && row.at > turn.at);
  const answeredAt = pick.answeredAt ?? (answered ? now : undefined);
  if (answeredAt !== undefined && now - answeredAt >= PICK_WAIT_MS) return "late";
  return answeredAt === pick.answeredAt ? pick : { ...pick, answeredAt };
}

/** Where an arrow, Home or End moves in a menu of `count` items from item `at` (-1: the menu itself); undefined: not a move. */
export function menuMove(key: string, at: number, count: number): number | undefined {
  if (count === 0) return undefined;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return at < 0 ? 0 : (at + 1) % count;
  if (key === "ArrowUp") return at < 0 ? count - 1 : (at - 1 + count) % count;
  return undefined;
}

/** The model chip's menu: this AI's models when its CLI takes them as a line, and the other AIs here to carry the talk to. */
export function modelMenu(current: AgentKind, installed: readonly AgentKind[]): {
  same?: ModelCommand;
  others: Array<{ kind: AgentKind; terminalOnly: boolean }>;
} {
  const same = MODEL_COMMANDS[current];
  return {
    ...(same ? { same } : {}),
    others: installed.filter((kind) => kind !== current).map((kind) => ({ kind, terminalOnly: !chatAgent(kind) })),
  };
}

/**
 * "Claude 대화 이어받기": its summary sent (`send`, false when a menu came up just then: `blocked`) once nobody is typing
 * in the terminal and no menu is on its screen (`busy`), as the model line waits (typeWhenFree); past the wait a note
 * with 다시 시도 (`held`); nothing once the session went to another AI (`gone`). The summary takes seconds to read, and
 * sendFromChat looks at the person's typing only in a tmux pane.
 */
export function takeOverWhenFree(
  io: { busy(): boolean; gone(): boolean; send(): boolean; held(): void; blocked(): void },
  ms?: number,
  sleep?: (ms: number) => Promise<void>,
  now?: () => number,
): Promise<"go" | "gone" | "late"> {
  return typeWhenFree({ typing: io.busy, gone: io.gone, type: () => void (io.send() || io.blocked()), held: io.held }, ms, sleep, now);
}

/** Ids for the menu's note under a model list, one per menu drawn. */
let noteIds = 0;

/**
 * Types a line as the phone's /api/input does: the text pasted (a bracketed paste keeps its lines in the prompt), then
 * Enter once it has landed, or the agent reads the Enter as part of the paste. Nothing while `blocked` (any menu on
 * the screen read right then: its Enter would pick the highlighted choice), and no Enter if a menu came up meanwhile.
 * With no bracketed paste each line break would be an Enter: they are folded as the phone folds them. False: nothing
 * was typed. `enterMs`: how long Enter waits (a handoff into a starting Codex: agents.ts ENTER_AFTER_MS).
 */
export function typeLine(text: string, io: { blocked(): boolean; bracketed: boolean; paste(text: string): void; enter(): void; later(run: () => void, ms: number): void }, enterMs = 300): boolean {
  if (io.blocked()) return false;
  io.paste(io.bracketed ? text : oneLine(text));
  io.later(() => {
    if (!io.blocked()) io.enter();
  }, enterMs);
  return true;
}

/**
 * Whether a pane sent to its terminal to answer goes back to its chat: never while a menu is on its screen (read just
 * now) nor within 1.5 s of the person's last key there (or of arriving) -- one keypress never flips it; then once the
 * question it went there for is gone: a menu seen there since has left the screen, or (one no card could read) the AI
 * works again on work begun after the person's Enter there (`sentAt`). The person's own typing echoes as output, which
 * the lamp reads as work, so work older than that Enter, or with none yet, is not the answer taken.
 */
export const leaveTerminal = (state: { menuNow: boolean; menuSeen: boolean; working: boolean; workSince: number; sentAt?: number; quietMs: number }): boolean =>
  !state.menuNow && state.quietMs >= 1500 &&
  (state.menuSeen || (state.working && state.sentAt !== undefined && state.workSince > state.sentAt));

/**
 * The "/" commands that take the CLI's whole screen when given nothing after them -- a picker, a list, a dialog the
 * chat cannot draw. Sent from the composer, the pane shows its terminal for them and comes back by itself (main.ts
 * takeScreen, leaveTakenScreen) once its dialog closed. One here that only prints waits for "대화로 돌아가기".
 */
const SCREEN_COMMANDS: Partial<Record<AgentKind, ReadonlySet<string>>> = {
  claude: new Set(["add-dir", "agents", "bug", "config", "doctor", "effort", "export", "feedback", "help", "hooks", "mcp", "memory", "model", "output-style", "permissions", "plugin", "plugins", "privacy-settings", "resume", "rewind", "settings", "skills", "status", "tasks", "theme", "usage"]),
  codex: new Set(["agents", "apps", "approvals", "config", "experimental", "feedback", "fork", "hooks", "memories", "mention", "model", "permissions", "plugins", "presets", "resume", "review", "skills", "subagents", "worktree"]),
};

/** Whether a composer line is one of those commands, alone: with words after it (`/model sonnet`) it takes no screen. */
export const takesScreen = (kind: AgentKind | undefined, line: string): boolean => {
  const name = /^\/([\w-]+)$/.exec(line.trim())?.[1]?.toLowerCase();
  return name !== undefined && kind !== undefined && SCREEN_COMMANDS[kind]?.has(name) === true;
};

/**
 * A composer line the chat answers itself instead of sending: `/model` alone opens the chip's menu, `/resume` alone
 * Lepons' own past-conversation list (Claude's and Codex's, the ones it lists), `/mcp` alone Claude's MCP servers in
 * that menu, `/rewind` alone Claude's earlier messages there. Claude's `/config` (`/settings`), `/status` (`/usage`,
 * `/cost`), `/permissions` (`/allowed-tools`), `/agents` and `/hooks` alone open the chat's own popups; Codex has only
 * `/status` of those. With words after it, or a file, it goes.
 */
type OwnCommand = "model" | "resume" | "mcp" | "rewind" | "config" | "status" | "permissions" | "agents" | "hooks";
const CLAUDE_OWN = new Map<string, OwnCommand>([["mcp", "mcp"], ["rewind", "rewind"], ["config", "config"], ["settings", "config"], ["status", "status"], ["usage", "status"], ["cost", "status"], ["permissions", "permissions"], ["allowed-tools", "permissions"], ["agents", "agents"], ["hooks", "hooks"]]);
export const chatCommand = (kind: AgentKind | undefined, line: string, files = 0): OwnCommand | undefined => {
  const name = files === 0 ? /^\/([\w-]+)$/.exec(line.trim())?.[1]?.toLowerCase() : undefined;
  if (name === undefined || kind === undefined) return undefined;
  if (name === "model") return "model";
  if (name === "resume") return kind === "claude" || kind === "codex" ? "resume" : undefined;
  if (kind === "claude") return CLAUDE_OWN.get(name);
  return kind === "codex" && name === "status" ? "status" : undefined;
};

/** What the chat's /status shows of a session, read in main.ts; `unread`: its AI's limits not read yet. */
export interface StatusFacts { account?: string; version?: string; pc: string; folder: string; windows: Array<{ label: string; usedPercent: number; resetsAt?: number }>; unread?: true }

/** /status's rows, each one known: account, model, CLI version, where, and the conversation by its record's id cut to 8. */
export function statusRows(facts: StatusFacts, model: string | undefined, record: string | undefined): Array<{ name: string; value: string }> {
  const id = record === undefined ? undefined : /([0-9a-f-]{36})\.jsonl/.exec(record)?.[1]?.slice(0, 8);
  const rows: Array<[string, string | undefined]> = [["chat.status.account", facts.account], ["chat.status.model", model], ["chat.status.version", facts.version], ["chat.status.where", `${facts.pc} · ${facts.folder}`], ["chat.status.session", id]];
  return rows.filter((row): row is [string, string] => row[1] !== undefined && row[1] !== "").map(([key, value]) => ({ name: t(key), value }));
}

/** One line per usage window, its reset written as the usage bar's hover writes it. */
export const limitRows = (windows: StatusFacts["windows"]): string[] => windows.map(({ label, usedPercent, resetsAt }) => {
  const used = Math.round(usedPercent);
  return resetsAt
    ? t("chat.status.window", { label, used, reset: formatDate(resetsAt * 1000, { month: "short", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit" }) })
    : t("chat.status.windowNoReset", { label, used });
});

/** /agents' rows: each subagent's name, where it applies and its model, its description for the row's hover. */
export const agentRows = (agents: readonly ClaudeAgent[]): Array<{ name: string; note: string; title: string }> => agents.map(({ scope, name, description, model }) => {
  const where = t(scope === "user" ? "chat.agents.user" : "chat.agents.project");
  return { name, note: model ? `${where} · ${model}` : where, title: description };
});

/** /hooks' rows: every hook of each settings file that parses, in file order; a file that does not, one row saying so. */
export const hookRows = (view: ClaudeSettingsView): Array<{ name: string; note: string }> => view.files.flatMap((file) => {
  const scope = t(`chat.scope.${file.scope}`);
  if (file.state === "unparsable") return [{ name: t("chat.rules.unparsable"), note: scope }];
  if (file.state === "unreadable") return [{ name: t("chat.mcpUnread"), note: scope }];
  if (file.state !== "ok") return [];
  return file.hooks.map(({ event, matcher, what }) => ({ name: matcher ? `${event} · ${matcher}` : event, note: `${scope} · ${what}` }));
});

/** The past conversations a chat's /resume lists: its AI's, not the one it reads now (its record's file is named for it). */
export const resumable = (found: readonly PastConversation[], agent: AgentKind, record?: string): PastConversation[] =>
  found.filter((past) => past.agent === agent && !record?.includes(past.id));

/**
 * The screen's last line of words (no drawn rule), digits as "#", its right-hand part (after a wide gap: a tip, a
 * warning count) left out: the CLI's prompt footer while its prompt shows, a dialog's own key hints while one is up.
 */
export function bottomLine(lines: readonly string[]): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    const text = lines[i]!.trim();
    if (text !== "" && !/^[\s─━═╌╍┄┅╭╮╰╯┌┐└┘├┤┬┴┼│┃║-]*$/.test(text)) return text.split(/\s{3,}/)[0]!.replace(/\d+/g, "#");
  }
  return "";
}

/**
 * Whether the screen's last line is the prompt's footer read before the command: one of its " · " parts the same.
 * Claude 2.1.334's reads "⏵⏵ don't ask on (shift+tab to cycle) · ← # agents" (" · esc to interrupt" while it works);
 * Codex 0.172.0's "? for shortcuts", then "← for agents · ? for shortcuts"; their dialogs' hints share none of it
 * ("…· Esc to close", "enter select · esc back"). Or the words only a prompt's footer has, whatever was read before
 * (sent while it worked, its mode changed in the dialog): else the pane would wait there for good.
 */
export function promptBack(bottom: string, before: string): boolean {
  if (/\? for shortcuts|shift\+tab to cycle|esc to interrupt/i.test(bottom)) return true;
  const parts = new Set(before.split(" · ").map((part) => part.trim()).filter(Boolean));
  return bottom.split(" · ").some((part) => parts.has(part.trim()));
}

/**
 * Whether a pane sent to its terminal by a screen-taking command goes back to its chat: never over a menu, nor within
 * 1.5 s of the person's last key there; then only once the screen changed and its last line is the prompt's again (the
 * dialog closed). A screen that never changed stays: a picker can keep the prompt's footer, and a chat back over it
 * types into its search box -- the bar's "대화로 돌아가기" brings it back. `changed` counts only from 1 s on
 * (TAKEN_SETTLE_MS): the "/" list the paste opens before its Enter is no dialog.
 */
export const leaveTakenScreen = (state: { menuNow: boolean; quietMs: number; changed: boolean; promptBack: boolean }): boolean =>
  !state.menuNow && state.quietMs >= 1500 && state.changed && state.promptBack;
/** How long after a screen-taking command is sent its screen is not yet read as changed. */
export const TAKEN_SETTLE_MS = 1000;

/** The bar's "대화로 돌아가기" closing a panel (closePanelStep): when it began, the panel's looks in a row, its Escs, the last one's time and screen. */
export interface PanelClose { started: number; reads: number; escapes: number; escAt: number; atEsc: string }
export const panelClose = (now: number): PanelClose => ({ started: now, reads: 0, escapes: 0, escAt: -Infinity, atEsc: "" });

/**
 * The bar's "대화로 돌아가기" over a screen-taking command's pane, at each look at its screen (PANEL_LOOK_MS apart).
 * The prompt shows (promptBack) -- back, no key, as before; a question or permission on screen -- back with no key
 * ever, the chat's card has it (an Esc would cancel it). Else a panel: its 1st Esc only on two looks in a row (one
 * redraw caught half done is no panel); each next only once the screen moved since the last and still is no prompt,
 * and past ESC_CLEAR_MS (escClears): an Esc landing on a prompt that just came is never the 2nd of Esc Esc. Claude's
 * /config takes one per sub-menu open, Codex's panels close on Esc too. Past PANEL_ESCAPES Escs, or PANEL_GIVE_UP_MS,
 * given up: back all the same, the chat taking no line until the prompt shows (else it waits in the panel for good).
 */
export function closePanelStep(state: PanelClose, look: { screen: string; prompt: boolean; asking: boolean }, now: number): { step: "back" | "wait" | "escape" | "giveUp"; next: PanelClose } {
  if (look.prompt || look.asking) return { step: "back", next: state };
  const next = { ...state, reads: state.reads + 1 };
  if (now - state.started >= PANEL_GIVE_UP_MS) return { step: "giveUp", next };
  // The last Esc not on the screen yet (a slow connection): no other on top of it.
  if (state.escapes > 0 && look.screen === state.atEsc) return { step: "wait", next };
  if (state.escapes >= PANEL_ESCAPES) return { step: "giveUp", next };
  if (next.reads < 2 || escClears(state.escAt, now)) return { step: "wait", next };
  return { step: "escape", next: { ...next, escapes: state.escapes + 1, escAt: now, atEsc: look.screen } };
}
export const PANEL_ESCAPES = 3;
export const PANEL_LOOK_MS = 150;
export const PANEL_GIVE_UP_MS = 4000;

/** A session's chat let go (opened again, or closed): the next draw makes a new one, reading its talk afresh. */
export function dropChat(views: Map<string, ChatView>, key: string): void {
  views.get(key)?.dispose();
  views.delete(key);
}

/** The model the chip shows: the one last read, only while the session still runs the AI it was read for. */
export const shownModel = (read: { kind: AgentKind; model?: string } | undefined, now: AgentKind): string | undefined =>
  read?.kind === now ? read.model : undefined;

/** A session moved at `at` to another AI, or its AI to another model (main.ts `switching`). */
export interface Switch {
  to: AgentKind;
  at: number;
  /** Opened again: its AI's record is the one read now. Until then the chat reads none (it would be the last AI's). */
  up: boolean;
  /** It went on with a conversation of its own; else a new one began. */
  resume: boolean;
  /** A handoff is typed into the new one. */
  typed: boolean;
  /** The model picked, until a turn of the record names one. */
  model?: string;
}

/** How long a move is waited on for its record before the chat shows what it reads: another PC's clock may be behind. */
const SWITCH_WAIT_MS = 120_000;

/**
 * A read once the session is up after a move: a new conversation shows nothing of that AI's older ones (its newest
 * record is one until the new one writes), and "starting" while a handoff is on its way; a conversation it went on
 * with shows as read, with the picked model. `done`: the record has caught up with the move, or it is long ago.
 */
export function readAfterSwitch(move: Switch, read: SessionWorkflowResult, now: number): { read: SessionWorkflowResult; done: boolean } {
  if (now - move.at > SWITCH_WAIT_MS || (read.ok && read.workflow.events.some((event) => event.at >= move.at))) return { read, done: true };
  if (move.resume) return read.ok && move.model ? { read: { ok: true, workflow: { ...read.workflow, model: move.model } }, done: false } : { read, done: !move.model };
  return { read: move.typed ? { ok: false, reason: "no_transcript", why: "starting" } : { ok: true, workflow: { events: [] } }, done: false };
}

/** "Claude · claude-opus-5-5", or the AI's name alone while the record names no model. */
export const chipLabel = (kind: AgentKind, model?: string): string => model ? `${agents[kind].short} · ${model}` : agents[kind].short;

/** Claude's spinner line ("✶ Onioning… (17s · thinking)", or a still "● Onioning… (17s · …"), Codex's ("• Working (5s • esc to interrupt)"). */
const SPINNER = /^(?:[✻✶✳✢✽·*]|●(?=\s+[^…]+…\s*\(\d+[hms]\b))\s+(\S.*….*)$|^[•◦]\s+(\S.*\besc to interrupt\b.*)$/i;
/** A Claude tool line still at work: "● Searching for 1 pattern…" (done, it reads "Searched for 1 pattern"). */
const TOOL_AT_WORK = /^●\s+(\S.*…)(?:\s*\(ctrl\+o to expand\))?$/i;

/**
 * The CLI's own line for what it is doing now, read off the screen as it is, or undefined when it shows none: its
 * spinner line, or else a tool line still at work. In its brackets only the first part stays, the counter as a
 * rule: "Onioning… (17s · thinking)" is "Onioning… (17s)", "Working (5s • esc to interrupt)" is "Working (5s)".
 */
export function liveLine(screen: string): string | undefined {
  const lines = screen.split("\n").map((line) => line.replace(/\s+/g, " ").trim());
  let tool: string | undefined;
  for (let i = lines.length - 1; i >= 0; i--) {
    const spin = SPINNER.exec(lines[i]!);
    if (spin) return (spin[1] ?? spin[2]!).replace(/\s*\(([^()]*?)\s*[·•][^()]*\)/, (_, first: string) => first ? ` (${first})` : "");
    tool ??= TOOL_AT_WORK.exec(lines[i]!)?.[1];
  }
  return tool;
}

/** A prompt's words and the pictures sent with it: Claude's record writes "[image]" for a picture alone, "[Image #1]" among words. */
export const promptParts = (text: string): Array<string | { photo: true }> =>
  text.split(/(\[image\]|\[Image #\d+\])/).filter((part) => part !== "").map((part) => /^\[(?:image|Image #\d+)\]$/.test(part) ? { photo: true as const } : part);

/** An agent's mark once more on the page: its gradient ids made its own, or a second copy draws with the first's. */
const logo = (kind: AgentKind): HTMLElement => {
  const mark = document.createElement("span");
  mark.className = "chatLogo";
  mark.innerHTML = agentLogos[kind].replace(/id="([^"]+)"/g, 'id="$1-chat"').replace(/url\(#([^)]+)\)/g, "url(#$1-chat)");
  return mark;
};

/** A file attached in the composer: its name for its chip, and its path as the session types it. */
/** `preview`: a picture's own bytes on this PC (an object URL), shown small over the field until it is sent. */
export interface Attached { name: string; text: string; preview?: string }

export interface ChatViewDeps {
  read(before?: number): Promise<SessionWorkflowResult>;
  /** The session's AI now: it may have been opened again with another. */
  agent(): AgentKind | undefined;
  /** The AIs this session's PC has; none for a bot's session, which stays with its own. */
  installed(): Promise<AgentKind[]>;
  /** Opens the folder's session again with this AI, told what was said so far (the "AI 바꾸기" handoff). */
  continueWith(kind: AgentKind): void;
  /** The AI's accounts to move this session onto (more than one), the one it is on marked; none: no choice to give. */
  accounts(): Array<{ id: string; label: string; on: boolean }> | undefined;
  /** This session onto that account, its conversation going on (the terminal menu's 계정 바꾸기). */
  switchAccount(id: string): void;
  /** The way back to the default order while the session's account is pinned: its label and the move; none: not pinned. */
  unpin(): { label: string; run: () => void } | undefined;
  /** The folder has a conversation of Claude's (its past list) for the AI here to take up; false for a bot's session. */
  claudeTalk(): Promise<boolean>;
  /** That conversation summed up for the AI here (main's handoffText with `asked`); undefined: nothing to hand over. */
  claudeHandoff(): Promise<string | undefined>;
  /** Codex's own model list on the session's PC (codexModelList); undefined when it cannot be read there. */
  codexModels(): Promise<Array<{ slug: string; name: string }> | undefined>;
  /** Opens the session again with Codex on this model, going on with the same conversation. */
  useCodexModel(slug: string): void;
  /** Reads the terminal's screen now, so ask() and mood() say what is on it this moment; true: a menu is on it, read as a card or not. */
  readScreen(): boolean;
  /** The terminal's screen as it is now, its rows joined. */
  screen(): string;
  /** The person is typing in the session's terminal (auto-type.ts personTyping), its screen read now. */
  typing(): boolean;
  /** A picture an answer names by its path on the session's PC (relative to its folder), as a data URL; undefined: none there. */
  image(path: string): Promise<string | undefined>;
  /** A prompt's picture by the name a read gave it, as a data URL, from main (chatPhoto); undefined: no longer held there. */
  photo(name: string): Promise<string | undefined>;
  /**
   * Types this into the session (typeLine). False: nothing was typed, a menu is on screen. A promise: on its way, and
   * how it went: "notSent" shows "보내지 못했어요 · 다시 보내기", "typed" (in the prompt, its Enter held back) says so with no resend.
   * `typing` is asked just before its first key (chatLine): false, it was taken back meanwhile and nothing is typed.
   */
  send(text: string, typing?: () => boolean): boolean | Promise<SendResult>;
  /** The AI's turn stopped with its CLI's own interrupt key (chatStop): never over a question on screen ("asking"), nor with no working line ("idle"). */
  stop(): Promise<"stopped" | "asking" | "idle" | "notSent">;
  /** The words in the CLI's prompt on screen now (auto-type.ts promptWords); undefined: no prompt line on it. */
  prompt(): string | undefined;
  /** The phone's lines typed into the session lately: a stop may put one of them back in Claude's prompt too (restoreStopped). */
  phoneLines?(): readonly string[];
  /** Claude's prompt cleared with one Ctrl+C (tmux-bar.ts chatKey): never over a question, nor while it works, and only while `still` holds right before the key. */
  clearPrompt(still: () => boolean): Promise<boolean>;
  /** Claude Code's "send now" chord (Ctrl+X Ctrl+S), typed only while its working line is on screen: the queued lines go at once. */
  sendNow(): Promise<boolean>;
  /** The "/" list for this session with that AI: from its files, or (`own`) Claude's own where it gives one (the phone's /api/commands list). */
  commands(kind: AgentKind, own: boolean): Promise<Array<{ name: string; description: string }>>;
  /** One folder of the session's (relative to it, "" for itself, ending "/"); empty when it cannot be read. */
  folder(relative: string): Promise<Array<{ name: string; directory: boolean }>>;
  /** Files as the session reads them, each its name and path as typed (copied to its PC first when that is another one). */
  attach(paths: string[]): Promise<{ ok: true; items: Attached[] } | { ok: false; error: string }>;
  /** A picture with no file (pasted, or dragged from a browser), saved on the session's PC as the terminal's paste does. */
  picture(bytes: Uint8Array, type: string): Promise<{ ok: true; items: Attached[] } | { ok: false; error: string }>;
  /** A file copied in Explorer or Finder, its path; empty when none. */
  copiedFile(): string;
  /** The session takes typing now: up, and its AI not gone. */
  canType(): boolean;
  /**
   * Its connection dropped: the talk so far stays, under a line that says so -- being made again, or why that stopped
   * with `retry` (a button) to try once more. Undefined while it is up.
   */
  lost(): { text: string; retry?: () => void } | undefined;
  /** A drag the app started itself (out of its file tree): not files coming in. */
  appDrag(): boolean;
  mood(): SessionStatus;
  /** The question on the session's terminal as a card (chat-ask.ts chatCard); undefined when none is on it. */
  ask(): ChatCard | undefined;
  /** Answers the card drawn as `card` (chat-ask.ts answerCard): "busy" while other keys for the session are on their way. */
  answer(card: ChatCard, action: CardAction): Promise<CardResult | "busy" | { note: string }>;
  /** The record reads further back (`before`): only Claude's. */
  older: boolean;
  icon(name: string): HTMLElement;
  copy(text: string): void;
  /** A web address, opened as the terminal's Ctrl+click opens it. */
  openLink(url: string, event: MouseEvent): void;
  /** A path printed in the talk (relative to the session's folder), opened as the terminal's Ctrl+click opens it. */
  openPath(printed: string, event: MouseEvent, folder?: boolean): void;
  /** Right-click: the terminal's menu, with `words` to copy, the address under the pointer, and the field a paste goes into. */
  menu?(words: string, url: string | undefined, field: () => HTMLInputElement | HTMLTextAreaElement, event: MouseEvent): void;
  toTerminal(): void;
  /** A "/" command that takes the CLI's screen (takesScreen): `send` types it, and the pane shows its terminal until it is done. False: nothing sent. */
  takeScreen(send: () => boolean): boolean;
  /**
   * The folder's past conversations of this AI to pick from (chatCommand's /resume), `record` (the one read now) left
   * out. Claude's pick comes to `pick`; Codex's (its /resume is a picker) opens the session again on it, forked. False:
   * no list for this session, the line goes as typed.
   */
  resume(pick: (id: string) => void, record?: string): boolean;
  /**
   * The session's MCP servers, read off its PC (`claude mcp list`, seconds); undefined: no answer. `ownHidden`: it runs
   * on a login of its own, whose lepons that list cannot show.
   */
  mcp(): Promise<{ servers: McpServer[]; ownHidden: boolean } | undefined>;
  /** Claude started again with its conversation, to reach lepons afresh (the pane's lepons button does the same). */
  restartForMcp(): void;
  /** /rewind's pick: `record` copied up to just before the message `uuid`, and Claude started again on the copy; false: no copy. `files`: those the AI changed since go back too. */
  rewind(record: string, uuid: string, files: boolean): Promise<boolean>;
  /** The folder's last such change of files that can still be taken back, and taking it back. */
  lastUndo(): Promise<{ id: string; at: number; files: number } | undefined>;
  redoFiles(id: string): void;
  /** What /status shows, read for the session now; undefined: no answer. Absent: /status goes to the terminal. */
  status?(): Promise<StatusFacts | undefined>;
  /** The session's Claude settings files on its PC (claude-config-io); undefined: no answer. */
  claudeSettings?(): Promise<ClaudeSettingsView | undefined>;
  /** One change to them, the file read again first (claude-config-io editClaudeSettings). */
  editClaudeSettings?(edit: SettingsEdit): Promise<SettingsEditResult>;
  /** The session's Claude subagents, the user's and the folder's; undefined: no answer. */
  claudeAgents?(): Promise<ClaudeAgent[] | undefined>;
  /** A bot chat's own lines (missed runs, handoffs, ...), drawn among the rows by `at` (ms); `id` says when one changed. */
  extras?(): Array<{ id: string; at: number; draw(): HTMLElement }>;
  /** The bots to offer in the "@" list, before the folder's files. */
  mentions?(): BotMention[];
  /** The line as it is typed to the session (a bot chat adds the mention note); shown and kept in the history without it. */
  beforeSend?(text: string): string;
  /** In place of chat.placeholder and chat.empty. */
  placeholder?: string;
  emptyText?: string;
}
export interface ChatView {
  element: HTMLElement;
  refresh(): Promise<void>;
  /** A line sent from outside the composer, shown at once as "보내는 중" until the record has it; its id. */
  pending(text: string): number;
  /** That line could not be sent: "보내지 못했어요 · 다시 보내기". */
  failed(id: number): void;
  /** The card for the menu on the terminal, drawn again if it changed: no read of the record. */
  showAsk(): void;
  /** The card on show has boxes ticked or words being written here, not sent yet: main holds its question meanwhile. */
  answering(): boolean;
  /** A note over the composer with 다시 시도, which clears it and runs `retry`; with no `retry`, the note alone. */
  notice(text: string, retry?: () => void): void;
  focus(): void;
  /** Puts `text` at the end of the composer, a blank line after what is there, and focuses it; never sends. */
  draft(text: string): void;
  /** Adds chips to go with the next line, as a picked file does, and focuses the composer; never sends. */
  attach(items: Attached[]): void;
  /** The subagents running as last read (the line over the composer counts them): a restart waits for them. */
  subsRunning(): number;
  /** Words or chips in the composer, or a line sent from here not in the record yet: a restart (dropChat) would lose them. */
  hasDraft(): boolean;
  /** The model on now: the pick on its way (picked), else the one last read of the record. */
  model(): string | undefined;
  /** A model picked for this session elsewhere (the phone), its line typed: shown as the chip's own pick is. */
  picked(name: string): void;
  /** Lets go of what it watches: the view is not used again. */
  dispose(): void;
}

/** The largest picture attached from a paste or a drop (main's pasteImage refuses past it too: its dropLimitMb). */
const PICTURE_MB = 200;

/** Within this of the bottom, the list follows what is added. */
const NEAR_BOTTOM = 60;
/** Within this of the top, older talk is read. */
const NEAR_TOP = 40;
/** After an older read that threw, none for this long. */
const OLDER_REST_MS = 5000;

/**
 * The scrolling list as an element that hears being put into the page. A pane redraw takes it out and puts it
 * back, and an element taken out of the page loses where it was scrolled: it is put back there on arrival.
 */
function scrollingList(): HTMLElement & { arrived?: () => void } {
  if (!customElements.get("chat-list")) {
    customElements.define("chat-list", class extends HTMLElement {
      arrived?: () => void;
      connectedCallback() { this.arrived?.(); }
    });
  }
  return document.createElement("chat-list");
}

/** A multi-select card's ticks: the screen's boxes, with the ones the person changed on the card (`picked`, by number) over them. */
export function cardTicks(card: ChatCard, picked: ReadonlyMap<number, boolean>): Set<number> {
  const ticked = new Set(card.options.filter((option) => option.checked).map((option) => option.n));
  for (const [n, on] of picked) {
    if (on) ticked.add(n);
    else ticked.delete(n);
  }
  return ticked;
}

/** The boxes changed on one question's card, by number (cardTicks); a hook card's own card, and since when it is gone. */
export type CardPicks = { key: string; picked: Map<number, boolean>; hook?: ChatCard; goneAt?: number };

/**
 * The picks the card on show keeps (`card`), or none once no card shows (past CARD_GONE_MS): a question asked again
 * after it went -- answered in the terminal, Esc, "Chat about this" -- starts from its own boxes. A hook card's id is
 * its step; a screen card's moves with the cursor and the words typed, its question and tab do not. A hook card's go on
 * to its question on the screen, numbered there (screenAction), when main lets the hook go and Claude asks it in the
 * terminal instead (0.6 s after on 2.1.348): only within HOOK_MOVE_MS of the hook card going.
 */
export function cardPicks(kept: CardPicks | undefined, card: ChatCard | undefined, now = Date.now()): CardPicks | undefined {
  if (!card) return kept?.hook && { ...kept, goneAt: kept.goneAt ?? now };
  const key = card.kind === "hook" ? `${card.id}|${card.question ?? ""}` : `${card.kind}|${card.question ?? ""}|${card.tab ?? ""}`;
  if (kept?.key === key) {
    delete kept.goneAt;
    return kept;
  }
  const fresh = { key, picked: new Map<number, boolean>(), ...(card.kind === "hook" ? { hook: card } : {}) };
  if (!kept?.hook || card.kind === "hook" || now - (kept.goneAt ?? now) > HOOK_MOVE_MS) return fresh;
  const picked = new Map<number, boolean>();
  for (const [n, on] of kept.picked) {
    const there = screenAction(kept.hook, card, { do: "pick", n });
    if (there?.do !== "pick") return fresh;
    picked.set(there.n, on);
  }
  return { key, picked };
}

/** What a card's answer says when it did not go in. */
const cardNotes: Record<Exclude<CardResult, "ok"> | "busy", string> = { moved: "chat.ask.moved", stuck: "chat.ask.stuck", busy: "chat.ask.busy" };

/** The note once a press went nowhere ("moved") and the card was drawn again: for the question shown now, or none on screen. */
export const movedNote = (now: ChatCard | undefined): string => (now ? "chat.ask.again" : cardNotes.moved);

/** How long after "moved" the card drawn for the screen still gets its note ("다시 띄웠어요"): Claude redraws in ~0.6 s. */
export const MOVED_WAIT_MS = 2000;

/**
 * The note as the card is drawn after "moved" at `at`: "다시 띄웠어요" with a card, the note alone with none -- and
 * `wait` then, for the card to come and take the note over (each draw clears it, cardNoteStale). None past MOVED_WAIT_MS.
 */
export function afterMoved(at: number, card: ChatCard | undefined, now: number): { note: string; wait: boolean } | undefined {
  if (now - at >= MOVED_WAIT_MS) return undefined;
  return card ? { note: movedNote(card), wait: false } : { note: movedNote(undefined), wait: true };
}

/** The card on show has boxes ticked here or its 직접 입력 open, not sent yet (ChatView.answering). */
export const cardAnswering = (shown: ChatCard | undefined, writing: boolean, picks: CardPicks | undefined): boolean =>
  shown !== undefined && (writing || [...(picks?.picked.values() ?? [])].some(Boolean));

/**
 * Whether the note goes as the card changes or goes: what a card's answer said ("stuck", "moved") was about that card,
 * and "answer it first" about a question now gone.
 */
export function cardNoteStale(note: string, asking: boolean): boolean {
  return (!asking && note === t("chat.answerFirst")) || [...Object.values(cardNotes), "chat.ask.again"].some((key) => note === t(key));
}

/**
 * A card takes no press this soon after it came to show another question than before (the next of a set, the review):
 * a click or Enter meant for the last one never answers one not seen yet.
 */
export const CARD_SETTLE_MS = 500;
/** How long a card stays on show while the screen shows none (a redraw caught half done) before it goes. */
const CARD_GONE_MS = 400;
/** A hook card's picks wait this long for its question on the screen once main let the hook go (cardPicks). */
export const HOOK_MOVE_MS = 3000;
/** The card comes to show another question than `shown` (none: the last card went): its presses wait CARD_SETTLE_MS. */
export const newQuestion = (shown: ChatCard | undefined, next: ChatCard): boolean => !shown || !sameQuestion(shown, next);

/**
 * Where the keyboard goes as a card is drawn again with the keyboard in it: the words being written; on Claude's
 * review its title, never 제출 (an Enter carried over would send the set); else its first row; else its first button.
 */
export function cardFocus(card: ChatCard, writing: boolean): "words" | "title" | "row" | "button" {
  if (writing) return "words";
  if (card.review) return "title";
  return card.options.some((option) => !option.chat) ? "row" : "button";
}

/**
 * A handoff main gave back (its AI never marked its prompt up after a question) on one look at the screen (main.ts
 * typeHandoff): a menu holds it, and its wait starts again once the menu goes; a plain prompt -- no menu, no work, the
 * AI there, nobody typing in it (auto-type.ts personTyping) -- takes it; past the wait, a note says so.
 */
export function handoffStep(screen: { menu: boolean; working: boolean; up: boolean; typing: boolean }, now: number, until: number): "hold" | "type" | "wait" | "stuck" {
  if (screen.menu) return "hold";
  if (screen.up && !screen.working && !screen.typing) return "type";
  return now >= until ? "stuck" : "wait";
}

/** How a chat shows a line it sent: a bot chat's (beforeSend) without the mention note; any other's as it is. */
export const unnoteFor = (deps: Pick<ChatViewDeps, "beforeSend">): ((text: string) => string) =>
  deps.beforeSend ? withoutMentionNote : (text) => text;

/** One session's conversation, read from its record: what was said, and what was done between, folded. */
export function createChatView(deps: ChatViewDeps): ChatView {
  const unnote = unnoteFor(deps);
  const element = document.createElement("div");
  element.className = "chatView";
  // The column's first part; what is typed to the session goes under it.
  const list = scrollingList();
  list.className = "chatList";
  list.tabIndex = 0;

  // Under the list: what is typed to the session, with files attached and the model chip beside.
  const composer = document.createElement("div");
  composer.className = "chatComposer";
  const note = document.createElement("p");
  note.className = "chatNote";
  note.setAttribute("role", "alert");
  note.hidden = true;
  const tell = (message: string) => {
    note.textContent = message;
    note.hidden = message === "";
  };
  /** A note with 다시 시도, which clears it and runs `retry`; with no `retry`, the note alone. */
  const noticeWith = (text: string, retry?: () => void) => {
    tell(text);
    if (!retry) return;
    const again = document.createElement("button");
    again.type = "button";
    again.className = "chatNoteRetry";
    again.textContent = t("chat.retry");
    again.addEventListener("click", () => {
      tell("");
      retry();
    });
    note.append(" · ", again);
  };
  const box = document.createElement("div");
  box.className = "chatInput";
  const input = document.createElement("textarea");
  input.rows = 1;
  input.setAttribute("aria-label", deps.placeholder ?? t("chat.placeholder"));
  const bar = document.createElement("div");
  bar.className = "chatBar";
  const iconButton = (className: string, label: string, icon: string): HTMLButtonElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.setAttribute("aria-label", label);
    button.title = label;
    button.append(deps.icon(icon));
    return button;
  };
  const attach = iconButton("paneBtn chatAttach", t("chat.attach"), "plus");
  const picker = document.createElement("input");
  picker.type = "file";
  picker.multiple = true;
  picker.hidden = true;
  // The model chip: the AI and its model, and above it a menu to switch the model in place or carry the talk to another AI.
  const chip = document.createElement("span");
  chip.className = "chatChip";
  const chipButton = document.createElement("button");
  chipButton.type = "button";
  chipButton.className = "chatChipButton";
  chipButton.setAttribute("aria-haspopup", "menu");
  chipButton.setAttribute("aria-expanded", "false");
  const chipText = document.createElement("span");
  const menu = document.createElement("div");
  menu.className = "chatMenu";
  menu.setAttribute("role", "menu");
  // A click on its headings keeps the keyboard inside, so the menu stays open.
  menu.tabIndex = -1;
  menu.hidden = true;
  chip.append(chipButton, menu);
  /** The model the record named at the last read, and the AI it was read for; none when that read failed. */
  let modelRead: { kind: AgentKind; model?: string } | undefined;
  /** The model picked from the chip and typed, until the record names it (pickNow). */
  let modelPick: Picked | undefined;
  /** Bumped by each model pick (switchModel): a wait for the person's typing that is no longer the newest gives up. */
  let modelWait = 0;
  const pickedName = (pick: Picked) => pick.name.charAt(0).toUpperCase() + pick.name.slice(1);
  let chipDrawn = "";
  const syncChip = () => {
    const kind = deps.agent();
    chip.hidden = kind === undefined;
    const label = kind === undefined ? "" : modelPick?.kind === kind ? t("chat.modelApplying", { model: pickedName(modelPick) }) : chipLabel(kind, shownModel(modelRead, kind));
    if (kind === undefined || label === chipDrawn) return;
    chipDrawn = label;
    chipText.textContent = label;
    chipButton.title = label;
    chipButton.replaceChildren(logo(kind), chipText, deps.icon("chevronUp"));
  };
  /** Bumped as the menu opens and closes: the list of other AIs, read slowly, lands only in the menu that asked. */
  let menuRun = 0;
  const menuItems = () => [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  const closeMenu = (toChip: boolean) => {
    if (menu.hidden) return;
    menu.hidden = true;
    menuRun++;
    chipButton.setAttribute("aria-expanded", "false");
    if (toChip) chipButton.focus();
  };
  const menuGroup = (heading: string, rows: HTMLElement[]): HTMLElement => {
    const group = document.createElement("div");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", heading);
    const head = document.createElement("span");
    head.className = "chatMenuHead";
    head.setAttribute("aria-hidden", "true");
    head.textContent = heading;
    group.append(head, ...rows);
    return group;
  };
  const words = (text: string, className: string): HTMLElement => {
    const span = document.createElement("span");
    span.className = className;
    span.textContent = text;
    return span;
  };
  /** One row; with nothing to do it is only read out. */
  const menuRow = (role: "menuitem" | "menuitemradio", parts: Node[], pick?: () => void): HTMLElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "listRow chatMenuItem";
    button.setAttribute("role", role);
    button.tabIndex = -1;
    button.append(...parts);
    if (!pick) button.setAttribute("aria-disabled", "true");
    else {
      button.addEventListener("click", () => {
        closeMenu(true);
        pick();
      });
    }
    return button;
  };
  /** Why a switch for `kind` cannot go now (modelBlock), the screen read right now; a menu on it is a question. */
  const modelBlocked = (kind: AgentKind) => {
    const menuUp = deps.readScreen();
    return menuUp ? "question" : modelBlock(deps.canType(), deps.ask(), deps.mood(), MODEL_COMMANDS[kind]?.midTurn === true);
  };
  /**
   * The model line for the menu opened on `kind`, typed only as modelBlock allows, on the screen as read right now
   * (as a card's press is): a question that came up since the last read takes no Enter. The session opened again
   * with another AI meanwhile takes nothing: the line was that AI's. send() reads the screen once more before the
   * paste and again before its Enter. Never onto what the person is typing in the terminal: it waits for them
   * (auto-type.ts), and past the wait says so with 다시 시도. Typed, the chip shows the pick at once, "적용 중" until
   * the record names it.
   */
  const switchModel = (kind: AgentKind, name: string, line: string): void => {
    // A newer pick takes over a wait still on its way: one line typed, never two run together.
    const run = ++modelWait;
    const blocked = modelBlocked(kind);
    if (deps.agent() !== kind) return;
    if (blocked) return tell(t(MODEL_BLOCKED[blocked]));
    // Looked at all over again once they stop: the screen may show a question by then.
    if (deps.typing()) {
      tell(t("chat.modelWaiting"));
      return void typeWhenFree({
        typing: deps.typing,
        gone: () => run !== modelWait || deps.agent() !== kind,
        type: () => switchModel(kind, name, line),
        held: () => noticeWith(t("chat.modelTyping"), () => switchModel(kind, name, line)),
      });
    }
    const at = Date.now();
    if (!deps.send(line)) return tell(t(MODEL_BLOCKED.question));
    tell("");
    modelPick = { kind, name, at };
    syncChip();
  };
  /** Codex on another model: the session opened again, so not over its work or a question, as a model line is not. */
  const useCodexModel = (slug: string) => {
    const blocked = modelBlocked("codex");
    if (deps.agent() !== "codex") return;
    if (blocked) return tell(t(MODEL_BLOCKED[blocked]));
    deps.useCodexModel(slug);
  };
  /**
   * Rows that come after the menu is up go above the ones there. The menu opens upward from the chip, so rows added
   * below pushed up the one the pointer was on and put a new one under it (a click meant for a model started Grok).
   */
  const addAbove = (...nodes: Node[]) => {
    const atEnd = menu.scrollTop + menu.clientHeight >= menu.scrollHeight - 1;
    menu.prepend(...nodes);
    if (atEnd) menu.scrollTop = menu.scrollHeight;
  };
  const openMenu = (kind: AgentKind) => {
    const run = ++menuRun;
    const { same } = modelMenu(kind, []);
    const heading = t("chat.sameAi", { agent: agents[kind].short });
    // A pick on its way is the one now.
    const model = modelPick?.kind === kind ? modelPick.name : shownModel(modelRead, kind);
    // Said under the list, and read out with each of its models.
    const noteId = `chatModelNote${++noteIds}`;
    const alsoDefault = same?.alsoDefault ? [Object.assign(words(t("chat.modelDefaultToo"), "chatMenuNote chatMenuAside"), { id: noteId })] : [];
    menu.replaceChildren(menuGroup(heading, same
      ? [...same.models.map((name) => {
        const on = model?.includes(name) === true;
        const item = menuRow("menuitemradio", [words(name.charAt(0).toUpperCase() + name.slice(1), "chatMenuName"), ...(on ? [words(t("chat.now"), "chatMenuNow")] : [])], () => switchModel(kind, name, same.line(name)));
        item.setAttribute("aria-checked", String(on));
        if (alsoDefault.length) item.setAttribute("aria-describedby", noteId);
        return item;
      }), ...alsoDefault]
      : [menuRow("menuitem", [words(t("chat.modelInTerminal"), "chatMenuName")])]));
    const sameGroup = menu.firstElementChild;
    // Its accounts, under its models: the same session on another of them.
    const accounts = deps.accounts();
    const release = deps.unpin();
    if (accounts && accounts.length > 1) {
      const line = document.createElement("div");
      line.className = "chatMenuLine";
      line.setAttribute("role", "separator");
      menu.append(line, menuGroup(t("accounts.switchTo"), accounts.map(({ id, label, on }) => {
        const item = menuRow("menuitemradio", [words(label, "chatMenuName"), ...(on ? [words(t("chat.now"), "chatMenuNow")] : [])], on ? undefined : () => deps.switchAccount(id));
        item.setAttribute("aria-checked", String(on));
        return item;
      })));
      // Back to the default order: a plain item below the accounts, only while the session is pinned.
      if (release) menu.append(line.cloneNode() as HTMLElement, menuRow("menuitem", [words(release.label, "chatMenuName")], release.run));
    }
    menu.setAttribute("aria-label", chipText.textContent ?? "");
    menu.hidden = false;
    chipButton.setAttribute("aria-expanded", "true");
    const items = menuItems();
    (items.find((item) => item.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
    // Codex's /model is a picker, no line: its list read off its PC, a pick opening the session again on that model.
    if (kind === "codex") void deps.codexModels().then((list) => {
      if (run !== menuRun || !list) return;
      const had = menu.contains(document.activeElement);
      const old = sameGroup;
      const group = menuGroup(heading, list.map(({ slug, name }) => {
        const on = model === slug;
        const item = menuRow("menuitemradio", [words(name, "chatMenuName"), ...(on ? [words(t("chat.now"), "chatMenuNow")] : [])], on ? undefined : () => useCodexModel(slug));
        item.setAttribute("aria-checked", String(on));
        return item;
      }));
      // The keyboard onto the new rows before the old ones go: a focused row taken out of the page drops the focus
      // with nowhere inside the chip to go, and the chip's focusout closed the menu the moment the list came.
      old?.before(group);
      const now = [...group.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
      if (had) (now.find((item) => item.getAttribute("aria-checked") === "true") ?? now[0])?.focus();
      old?.remove();
    }, () => undefined);
    void deps.installed().then((installed) => {
      const { others } = modelMenu(kind, installed);
      if (run !== menuRun || others.length === 0) return;
      const line = document.createElement("div");
      line.className = "chatMenuLine";
      line.setAttribute("role", "separator");
      addAbove(menuGroup(t("chat.otherAi"), others.map(({ kind: other, terminalOnly }) =>
        menuRow("menuitem", [logo(other), words(agents[other].short, "chatMenuName"), ...(terminalOnly ? [words(t("chat.terminalOnly"), "chatMenuNote")] : [])], () => deps.continueWith(other)))), line);
    }, () => undefined);
    // The other way round: the folder's Claude talk taken up by the AI here, its summary sent as a line.
    if (kind !== "claude") void deps.claudeTalk().then((has) => {
      if (run !== menuRun || !has) return;
      const line = document.createElement("div");
      line.className = "chatMenuLine";
      line.setAttribute("role", "separator");
      addAbove(menuGroup(t("chat.fromOtherAi"), [menuRow("menuitem", [logo("claude"), words(t("chat.takeClaude"), "chatMenuName")], () => takeClaude(kind))]), line);
    }, () => undefined);
  };
  /** A failed server's row: `/mcp reconnect <name>` sent as a line (with a name it opens no dialog). */
  const reconnectMcp = (name: string) => {
    if (!deps.canType()) return tell(t("chat.cannotType"));
    if (!sendLine(`/mcp reconnect ${name}`)) tell(t("chat.answerFirst"));
  };
  const mcpStatus: Record<string, string> = { connected: "chat.mcpConnected", failed: "chat.mcpFailed", "needs-auth": "chat.mcpNeedsAuth" };
  /**
   * The chat's /mcp, in the chip's menu (its Esc, outside click and keys): the session's servers as its PC reads them,
   * "확인하는 중…" till then. A failed one's row reconnects it; lepons' own restarts Claude instead, as their
   * reconnect does nothing for a Claude that lost them (spec A).
   */
  const openMcp = () => {
    const run = ++menuRun;
    const heading = t("chat.mcpHeading");
    menu.replaceChildren(menuGroup(heading, [menuRow("menuitem", [words(t("chat.mcpChecking"), "chatMenuName")])]));
    menu.setAttribute("aria-label", heading);
    menu.hidden = false;
    chipButton.setAttribute("aria-expanded", "true");
    menuItems()[0]?.focus();
    void deps.mcp().then((read) => {
      if (run !== menuRun) return;
      const servers = read?.servers;
      const rows = !servers ? [menuRow("menuitem", [words(t("chat.mcpUnread"), "chatMenuName")])]
        : servers.length === 0 ? [menuRow("menuitem", [words(t("chat.mcpNone"), "chatMenuName")])]
        : servers.map(({ name, status }) => {
          const leponsOwn = name === "lepons" || name === "lepons-tools";
          // Opened again with another AI meanwhile: the row was Claude's.
          const fix = status !== "failed" ? undefined : () => {
            if (deps.agent() !== "claude") return;
            if (leponsOwn) deps.restartForMcp();
            else reconnectMcp(name);
          };
          const said = mcpStatus[status] ? t(mcpStatus[status]) : status;
          return menuRow("menuitem", [words(name, "chatMenuName"), words(said, "chatMenuNote"), ...(fix ? [words(t(leponsOwn ? "chat.mcpRestart" : "chat.mcpReconnect"), "chatMenuNow")] : [])], fix);
        });
      // As the Codex list lands: the keyboard onto the new rows before the old one goes, or the chip's focusout closes it.
      const hidden = read?.ownHidden && !servers!.some(({ name }) => name === "lepons") ? [words(t("chat.mcpOwnHidden"), "chatMenuNote chatMenuAside")] : [];
      const old = menu.firstElementChild;
      const group = menuGroup(heading, [...rows, ...hidden]);
      const had = menu.contains(document.activeElement);
      old?.before(group);
      if (had) (rows.find((row) => !row.hasAttribute("aria-disabled")) ?? rows[0])?.focus();
      old?.remove();
    });
  };
  /** A command as typed (`/usage`, `/settings`) sent to the CLI's own screen, for what the chat's popup leaves out. */
  const openInTerminal = (name: string) => {
    if (!deps.canType()) return tell(t("chat.cannotType"));
    if (!deps.takeScreen(() => sendLine(`/${name}`))) tell(t("chat.answerFirst"));
  };
  /**
   * The chat's /config, its settings read first (unread: Claude's own screen). Its lines go as the person's would, but
   * never over a question, nor into work: Claude queues /config until the turn ends.
   */
  const openConfig = (name: string, load: () => Promise<ClaudeSettingsView | undefined>, edit: (edit: SettingsEdit) => Promise<SettingsEditResult>) => {
    const run = ++menuRun;
    void load().catch(() => undefined).then((view) => {
      // Typed again, another popup opened, or the pane closed while it loaded: no dialog.
      if (run !== menuRun || disposed) return;
      if (!view) {
        tell(t("chat.mcpUnread"));
        return openInTerminal(name);
      }
      openConfigDialog({
        view,
        send: (line) => {
          if (deps.agent() !== "claude") return t("chat.cannotType");
          if (deps.readScreen()) return t("chat.answerFirst");
          const blocked = modelBlock(deps.canType(), deps.ask(), deps.mood(), false);
          if (blocked) return t(blocked === "offline" ? "chat.cannotType" : blocked === "question" ? "chat.answerFirst" : "chat.cfg.afterWork");
          return sendLine(line) ? undefined : t("chat.answerFirst");
        },
        setMode: (mode) => edit({ scope: "user", defaultMode: mode }),
        restart: () => deps.agent() !== "claude" ? t("chat.cannotType") : deps.mood() === "working" ? t("chat.cfg.restartAfterWork") : (deps.restartForMcp(), undefined),
        terminal: () => openInTerminal(name),
      });
    });
  };
  const terminalRow = (name: string) => menuRow("menuitem", [words(t("chat.openTerminal"), "chatMenuName")], () => openInTerminal(name));
  /**
   * The chat's /status (Claude's /usage and /cost too), in the chip's menu: what is known of the session, read-only,
   * then its usage limits, "확인하는 중…" till main answers. Cost and activity stay behind 터미널에서 열기, which sends
   * the command as typed (`name`).
   */
  const openStatus = (kind: AgentKind, name: string) => {
    const run = ++menuRun;
    const heading = t("chat.status.heading");
    menu.replaceChildren(menuGroup(heading, [menuRow("menuitem", [words(t("chat.mcpChecking"), "chatMenuName")])]));
    menu.setAttribute("aria-label", heading);
    menu.hidden = false;
    chipButton.setAttribute("aria-expanded", "true");
    menuItems()[0]?.focus();
    void deps.status!().catch(() => undefined).then((facts) => {
      if (run !== menuRun) return;
      const model = modelPick?.kind === kind ? modelPick.name : shownModel(modelRead, kind);
      const limits = !facts ? [] : facts.unread ? [words(t("usage.unread"), "chatMenuNote chatMenuAside")]
        : limitRows(facts.windows).map((line) => menuRow("menuitem", [words(line, "chatMenuName")]));
      const groups = !facts ? [menuGroup(heading, [menuRow("menuitem", [words(t("chat.mcpUnread"), "chatMenuName")])])]
        : [menuGroup(heading, statusRows(facts, model, record).map((row) => menuRow("menuitem", [words(row.name, "chatMenuNote"), words(row.value, "chatMenuName")]))),
          ...(limits.length ? [menuGroup(t("chat.status.limits"), limits)] : [])];
      const old = menu.firstElementChild;
      const had = menu.contains(document.activeElement);
      // As openMcp's list lands: the keyboard onto the new rows before the old one goes, or the chip's focusout closes it.
      old?.before(...groups, terminalRow(name));
      if (had) menuItems().find((item) => !old?.contains(item) && !item.hasAttribute("aria-disabled"))?.focus();
      old?.remove();
    });
  };
  /** Puts `text` at the end of the composer, a blank line after what is there, and focuses it; never sends. */
  const draftText = (text: string) => {
    // field-sizing grows the box to fit.
    input.value = [input.value.trimEnd(), text].filter((part) => part !== "").join("\n\n");
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  };
  /**
   * A read-only list in the chip's menu, "확인하는 중…" till `read` answers, as openStatus's lands: `rows` for an
   * answer, 확인하지 못했어요 for none (a rejection too), then `last`.
   */
  const openRead = <T>(heading: string, read: Promise<T | undefined>, rows: (got: T) => HTMLElement[], last: () => HTMLElement[]) => {
    const run = ++menuRun;
    menu.replaceChildren(menuGroup(heading, [menuRow("menuitem", [words(t("chat.mcpChecking"), "chatMenuName")])]));
    menu.setAttribute("aria-label", heading);
    menu.hidden = false;
    chipButton.setAttribute("aria-expanded", "true");
    menuItems()[0]?.focus();
    void read.catch(() => undefined).then((got) => {
      if (run !== menuRun) return;
      const group = menuGroup(heading, got === undefined ? [menuRow("menuitem", [words(t("chat.mcpUnread"), "chatMenuName")])] : rows(got));
      const old = menu.firstElementChild;
      const had = menu.contains(document.activeElement);
      old?.before(group, ...last());
      if (had) menuItems().find((item) => !old?.contains(item) && !item.hasAttribute("aria-disabled"))?.focus();
      old?.remove();
    });
  };
  /**
   * The chat's /agents: the session's subagents, read-only, each one's description on hover. Last, 새 서브에이전트
   * 만들기 puts a request for one in the composer, never sent. An unreachable PC or a file that would not read is
   * 확인하지 못했어요, not "none".
   */
  const openAgents = () => openRead(t("chat.agents.heading"), deps.claudeAgents!(), (agents) => agents.length === 0
    ? [menuRow("menuitem", [words(t("chat.agents.none"), "chatMenuName")])]
    : agentRows(agents).map(({ name, note, title }) => {
      const row = menuRow("menuitem", [words(name, "chatMenuName"), words(note, "chatMenuNote")]);
      row.title = title;
      return row;
    }), () => [menuRow("menuitem", [words(t("chat.agents.create"), "chatMenuName")], () => draftText(t("chat.agents.createText")))]);
  /**
   * The chat's /hooks: every hook in the session's settings files, read-only. Lepons' own come by `--settings`, in
   * no file, so a note says they are not listed.
   */
  const openHooks = () => openRead(t("chat.hooks.heading"), deps.claudeSettings!(), (view) => {
    const rows = hookRows(view).map(({ name, note }) => menuRow("menuitem", [words(name, "chatMenuName"), words(note, "chatMenuNote")]));
    return [...(rows.length ? rows : [menuRow("menuitem", [words(t("chat.hooks.none"), "chatMenuName")])]), ...(view.hooksOff ? [words(t("chat.hooks.off"), "chatMenuNote chatMenuAside")] : [])];
  }, () => [words(t("chat.hooks.leponsOwn"), "chatMenuNote chatMenuAside"), terminalRow("hooks")]);
  /**
   * The chat's /rewind, in the chip's menu: the person's own messages in this talk, newest first, as the chat shows
   * them. One picked goes on from just before it in a copy (main's rewoundRecord); not over work, which it would cut.
   * False with no record or no message to cut at: the line goes to the CLI's own.
   */
  let rewinding = false;
  const openRewind = (): boolean => {
    // Off each time the menu opens: files go back only when asked for.
    let files = false;
    const from = record;
    const said = chatRows(events).filter((row): row is ChatRow & { kind: "user"; uuid: string } => row.kind === "user" && row.uuid !== undefined).reverse();
    if (from === undefined || said.length === 0) return false;
    menuRun++;
    const heading = t("chat.rewindHeading");
    const rows = said.map(({ text, at, uuid }) => menuRow("menuitem", [words(oneLine(text).slice(0, 80), "chatMenuName"), words(formatDate(at, { hour: "2-digit", minute: "2-digit" }), "chatMenuNote")], () => {
      if (deps.agent() !== "claude") return;
      if (deps.mood() === "working") return tell(t("chat.rewindAfterWork"));
      // One copy at a time: a second pick while the first is on its way does nothing.
      if (rewinding) return;
      rewinding = true;
      void deps.rewind(from, uuid, files).then((done) => done || tell(t("chat.rewindFailed")), () => tell(t("chat.rewindFailed"))).finally(() => (rewinding = false));
    }));
    const box = document.createElement("button");
    box.type = "button";
    box.className = "listRow chatMenuItem chatMenuCheck";
    box.setAttribute("role", "menuitemcheckbox");
    box.setAttribute("aria-checked", "false");
    box.tabIndex = -1;
    box.append(words(t("chat.rewindFiles"), "chatMenuName"));
    const aside = words(t("chat.rewindFilesNote"), "chatMenuNote chatMenuAside");
    aside.hidden = true;
    box.addEventListener("click", () => {
      files = !files;
      box.setAttribute("aria-checked", String(files));
      aside.hidden = !files;
    });
    const run = menuRun;
    menu.replaceChildren(menuGroup(heading, [words(t("chat.rewindNote"), "chatMenuNote chatMenuAside"), box, aside, ...rows]));
    void deps.lastUndo().catch(() => undefined).then((last) => {
      if (!last || run !== menuRun || menu.hidden) return;
      aside.after(menuRow("menuitem", [words(t("chat.redoFiles", { n: last.files }), "chatMenuName"), words(formatDate(last.at, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }), "chatMenuNote")], () => {
        if (deps.mood() === "working") return tell(t("chat.rewindAfterWork"));
        deps.redoFiles(last.id);
      }));
    });
    menu.setAttribute("aria-label", heading);
    menu.hidden = false;
    chipButton.setAttribute("aria-expanded", "true");
    menuItems()[0]?.focus();
    return true;
  };
  const takeClaude = (kind: AgentKind) => {
    if (!deps.canType()) return tell(t("chat.cannotType"));
    void deps.claudeHandoff().then((text) => {
      if (deps.agent() !== kind) return;
      if (!text) return tell(t("chat.noClaudeTalk"));
      // The screen read now: a menu on it is a question the summary's Enter would answer.
      const busy = () => deps.readScreen() || deps.typing();
      if (busy()) tell(t("chat.takeWaiting"));
      void takeOverWhenFree({
        busy,
        gone: () => deps.agent() !== kind,
        send: () => (tell(""), sendLine(text)),
        held: () => noticeWith(t("chat.takeTyping"), () => takeClaude(kind)),
        blocked: () => tell(t("chat.answerFirst")),
      });
    }, () => tell(t("chat.noClaudeTalk")));
  };
  chipButton.addEventListener("click", () => {
    if (!menu.hidden) return closeMenu(true);
    const kind = deps.agent();
    if (kind) openMenu(kind);
  });
  chipButton.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowUp" || !menu.hidden) return;
    event.preventDefault();
    chipButton.click();
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      // The menu's, not the pane's or a dialog's under it.
      event.preventDefault();
      event.stopPropagation();
      return closeMenu(true);
    }
    const items = menuItems();
    const to = menuMove(event.key, items.indexOf(document.activeElement as HTMLElement), items.length);
    if (to === undefined) return;
    event.preventDefault();
    items[to]!.focus();
  });
  // A click outside or a Tab away takes the keyboard out of the chip: the menu closes.
  chip.addEventListener("focusout", (event) => {
    if (!chip.contains(event.relatedTarget as Node | null)) closeMenu(false);
  });
  const sendButton = iconButton("chatSend", t("chat.send"), "arrowUp");
  /** The CLI's own working line at the live line's last look (syncLive), none over a question: the button stops it then. */
  let workLine: string | undefined;
  let buttonDoes: ReturnType<typeof composerAction> = "send";
  const syncButton = () => {
    const does = composerAction(pending.some((one) => one.queued), workLine);
    if (does === buttonDoes) return;
    buttonDoes = does;
    const label = t(does === "send" ? "chat.send" : does === "stop" ? "chat.stop" : "chat.cancelSend");
    sendButton.setAttribute("aria-label", label);
    sendButton.title = label;
    sendButton.classList.toggle("stop", does !== "send");
    sendButton.replaceChildren(deps.icon(does === "send" ? "arrowUp" : does === "stop" ? "square" : "x"));
  };
  bar.append(attach, picker, chip, sendButton);
  // Over the field while "/" or "@" is typed: the AI's commands or one folder's files, as its terminal and the phone offer them.
  const suggest = document.createElement("div");
  suggest.className = "chatSuggest";
  suggest.id = `chatSuggest${++noteIds}`;
  suggest.setAttribute("role", "listbox");
  suggest.hidden = true;
  // The field keeps the keyboard on a press anywhere in the list -- a row, the gap between rows, its scrollbar (which
  // still scrolls): a blur would close it.
  suggest.addEventListener("mousedown", (event) => event.preventDefault());
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", suggest.id);
  input.setAttribute("aria-expanded", "false");
  let rows: SuggestRow[] = [];
  let picked = 0;
  let suggestRun = 0;
  /** The list for the AI the session runs: the files' at once, then Claude's own when it gives one. */
  let commandsAsked: { kind: AgentKind; list: Promise<Array<{ name: string; description: string }>> } | undefined;
  const commandsOf = (kind: AgentKind) => {
    if (commandsAsked?.kind !== kind) commandsAsked = { kind, list: deps.commands(kind, false).catch(() => []) };
    return commandsAsked.list;
  };
  /** Claude's own list, asked as a "/" list opens (main asks Claude only when what shapes it moved): it replaces the files'. */
  let ownAsking = false;
  const askOwn = (kind: AgentKind) => {
    if (kind !== "claude" || ownAsking) return;
    ownAsking = true;
    void deps.commands(kind, true).then((list) => {
      if (list.length && deps.agent() === kind) {
        commandsAsked = { kind, list: Promise.resolve(list) };
        if (!suggest.hidden && suggestAsk(input.value.slice(0, input.selectionStart)) !== undefined) void updateSuggest();
      }
    }, () => undefined).finally(() => (ownAsking = false));
  };
  /** Each folder listed once while the list is up. */
  const listed = new Map<string, Promise<Array<{ name: string; directory: boolean }>>>();
  /** The list is Ctrl+R's (historyRows): the composer's words search the history until it closes. */
  let searching = false;
  const closeSuggest = () => {
    searching = false;
    suggestRun++;
    rows = [];
    listed.clear();
    // Its rows stay while it fades out (index.html); the next showRows replaces them.
    suggest.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  };
  const showPicked = () => {
    const options = suggest.querySelectorAll('[role="option"]');
    options.forEach((option, at) => option.setAttribute("aria-selected", String(at === picked)));
    const on = options[picked];
    if (!on) return;
    input.setAttribute("aria-activedescendant", on.id);
    on.scrollIntoView({ block: "nearest" });
  };
  const updateSuggest = async () => {
    const run = ++suggestRun;
    if (searching) return showRows(historyRows(historyNow(), input.value), t("chat.suggestHistory"));
    const before = input.value.slice(0, input.selectionStart);
    const ask = input.selectionStart === input.selectionEnd ? suggestAsk(before) : undefined;
    const kind = deps.agent();
    // "$" is Codex's: in another AI's prompt it is only a letter.
    if (!ask || ("slash" in ask && !kind) || ("skill" in ask && kind !== "codex")) return closeSuggest();
    let next: SuggestRow[];
    if ("slash" in ask) {
      if (suggest.hidden) askOwn(kind!);
      next = slashRows((await commandsOf(kind!)).filter((command) => command.name.startsWith("/")), ask.slash);
    } else if ("skill" in ask) {
      next = skillRows(await commandsOf(kind!), before, ask.skill);
    } else {
      if (!listed.has(ask.folder)) listed.set(ask.folder, deps.folder(ask.folder).catch(() => []));
      next = fileRows(await listed.get(ask.folder)!, before, ask.folder, ask.typed);
      // A bot chat's "@" at the top of the folder: its bots first.
      if (ask.folder === "" && deps.mentions) next = [...mentionRows(deps.mentions(), ask.typed, before), ...next];
    }
    if (run !== suggestRun) return;
    const bots = next.some((row) => row.picture !== undefined);
    showRows(next, bots ? t("bots.mention.head") : "slash" in ask ? t("chat.suggestCommands") : "skill" in ask ? t("chat.suggestSkills") : t("chat.suggestFiles"), bots);
  };
  /** `headed`: the label shows over the rows too (the @ list's bots). */
  const showRows = (next: SuggestRow[], label: string, headed = false) => {
    if (next.length === 0) return closeSuggest();
    rows = next;
    picked = 0;
    suggest.setAttribute("aria-label", label);
    // What was sent before (Ctrl+R): smaller, up to three lines of each, not one cut short.
    suggest.classList.toggle("history", searching);
    const head = headed ? [words(label, "chatSuggestHead")] : [];
    head[0]?.setAttribute("aria-hidden", "true");
    suggest.replaceChildren(...head, ...next.map((row, at) => {
      const option = document.createElement("div");
      option.id = `${suggest.id}-${at}`;
      option.className = row.dim ? "chatSuggestRow dim" : "chatSuggestRow";
      option.setAttribute("role", "option");
      const name = words(row.label, "chatSuggestName");
      // A bot's row: its @handle in the bot's colour.
      if (row.picture !== undefined) name.style.color = botColor(row.picture);
      option.append(
        ...(row.picture !== undefined ? [botPic(row.picture, 22, row.label)] : []),
        name,
        ...(row.detail ? [words(row.detail, "chatSuggestDetail")] : []),
      );
      option.title = row.detail ?? row.label;
      option.addEventListener("click", () => pickRow(row));
      return option;
    }));
    suggest.hidden = false;
    input.setAttribute("aria-expanded", "true");
    showPicked();
  };
  /** The text before the caret becomes the row's (a history entry: the whole text); a folder's row lists that folder next. */
  const pickRow = (row: SuggestRow) => {
    input.setRangeText(row.insert, 0, searching ? input.value.length : input.selectionStart, "end");
    input.focus();
    if (searching) return closeSuggest();
    void updateSuggest();
  };
  input.addEventListener("input", () => void updateSuggest());
  input.addEventListener("blur", closeSuggest);
  // Over the field: what goes with the next line, each removable, until it is sent.
  const attached: Attached[] = [];
  const chips = document.createElement("div");
  chips.className = "chatAttached";
  chips.setAttribute("role", "list");
  chips.setAttribute("aria-label", t("chat.attached"));
  chips.hidden = true;
  const drawAttached = () => {
    chips.hidden = attached.length === 0;
    chips.replaceChildren(...attached.map((one, at) => {
      const chip = document.createElement("span");
      chip.className = "chatAttachedItem";
      chip.setAttribute("role", "listitem");
      chip.title = one.text.trim();
      const remove = iconButton("chatAttachedRemove", t("chat.removeAttached", { name: one.name }), "x");
      remove.addEventListener("click", () => {
        const [gone] = attached.splice(at, 1);
        if (gone?.preview) URL.revokeObjectURL(gone.preview);
        drawAttached();
        input.focus();
      });
      // A picture shows itself, small, and opens larger as the conversation's do; any other file, its kind and name.
      if (one.preview) {
        chip.classList.add("picture");
        const open = document.createElement("button");
        open.type = "button";
        open.className = "chatAttachedThumb";
        open.setAttribute("aria-label", `${t("chat.photoOpen")}: ${one.name}`);
        const image = document.createElement("img");
        image.alt = "";
        image.src = one.preview;
        open.append(image);
        open.addEventListener("click", () => viewPhoto(one.preview!));
        chip.append(open, remove);
      } else chip.append(deps.icon("fileText"), words(one.name, "chatAttachedName"), remove);
      return chip;
    }));
  };
  box.append(suggest, chips, input, bar);
  // Over the composer while subagents run: how many, unfolding to each one's name and time.
  const subs = document.createElement("div");
  subs.className = "chatSubs";
  subs.hidden = true;
  const subsHead = document.createElement("button");
  subsHead.type = "button";
  subsHead.className = "chatSubsHead";
  subsHead.setAttribute("aria-expanded", "false");
  const subsList = document.createElement("ul");
  subsList.className = "chatSubsList";
  subsList.hidden = true;
  subsHead.addEventListener("click", () => {
    subsList.hidden = !subsList.hidden;
    subsHead.setAttribute("aria-expanded", String(!subsList.hidden));
  });
  subs.append(subsHead, subsList);
  composer.append(subs, note, box);
  // Over the talk while the connection is made again: it stays as it was, and says why nothing moves.
  const lostLine = document.createElement("p");
  lostLine.className = "chatLost";
  lostLine.setAttribute("role", "status");
  lostLine.hidden = true;
  const lostText = document.createElement("span");
  const lostRetry = document.createElement("button");
  lostRetry.type = "button";
  lostRetry.className = "chatLostRetry";
  lostRetry.textContent = t("chat.reconnect");
  lostLine.append(lostText, lostRetry);
  let retryLost: (() => void) | undefined;
  lostRetry.addEventListener("click", () => retryLost?.());
  const syncLost = () => {
    const lost = deps.lost();
    lostLine.hidden = lost === undefined;
    lostText.textContent = lost?.text ?? "";
    retryLost = lost?.retry;
    lostRetry.hidden = retryLost === undefined;
  };
  element.append(lostLine, list, composer);

  /** Not `disabled`: a disabled field drops the keyboard to the page, and what was typed stays put to send later. */
  const syncInput = () => {
    syncLost();
    const can = deps.canType();
    box.classList.toggle("locked", !can);
    input.readOnly = !can;
    input.placeholder = can ? deps.placeholder ?? t("chat.placeholder") : t("chat.cannotType");
    for (const button of [attach, sendButton]) {
      if (can) button.removeAttribute("aria-disabled");
      else button.setAttribute("aria-disabled", "true");
    }
  };
  /**
   * Opens the chat's own answer to a line chatCommand named (`line` as typed: its 터미널에서 열기 sends that command).
   * False: none here -- no list, or the popup's dep absent -- and the line goes as typed.
   */
  const openOwn = (own: OwnCommand, line: string, resume: (id: string) => void): boolean => {
    // chatCommand names none without an AI.
    const kind = deps.agent()!;
    if (own === "model") openMenu(kind);
    else if (own === "mcp") openMcp();
    else if (own === "resume") return deps.resume(resume, record);
    else if (own === "rewind") return openRewind();
    else if (own === "status" && deps.status) openStatus(kind, line.trim().slice(1).toLowerCase());
    else if (own === "agents" && deps.claudeAgents) openAgents();
    else if (own === "hooks" && deps.claudeSettings) openHooks();
    else if (own === "permissions" && deps.claudeSettings && deps.editClaudeSettings) {
      openPermissionsDialog({ load: deps.claudeSettings, edit: deps.editClaudeSettings, terminal: () => openInTerminal(line.trim().slice(1).toLowerCase()) });
    }
    else if (own === "config" && deps.claudeSettings && deps.editClaudeSettings) openConfig(line.trim().slice(1).toLowerCase(), deps.claudeSettings, deps.editClaudeSettings);
    else return false;
    return true;
  };
  /** `now`: Ctrl+Enter, Claude's "send now" after the line's Enter (sendLine). */
  const submit = (now = false) => {
    syncInput();
    const text = withAttached(attached.map((one) => one.text), input.value.trim());
    if (text === "") return;
    // The chat's own: the chip's menu, or Lepons' list. Claude's pick goes as `/resume <id>`, which switches with no
    // picker; sent as a screen-taker all the same, so a screen that does come up gets the terminal, not the next line.
    const own = chatCommand(deps.agent(), input.value, attached.length);
    const resume = (id: string) => {
      if (!deps.canType()) return tell(t("chat.cannotType"));
      if (!deps.takeScreen(() => sendLine(`/resume ${id}`))) tell(t("chat.answerFirst"));
    };
    if (own !== undefined && openOwn(own, input.value, resume)) {
      historyAt = -1;
      input.value = "";
      closeSuggest();
      tell("");
      return;
    }
    // Kept as typed while the session cannot take it, or while a question waits on screen.
    if (!deps.canType()) return tell(t("chat.cannotType"));
    // A bot chat's mention note goes on the typed line only: the record has it, the bubble and the history take it off.
    const line = deps.beforeSend?.(text) ?? text;
    const sent = takesScreen(deps.agent(), text) ? deps.takeScreen(() => sendLine(line)) : sendLine(line, now);
    if (!sent) return tell(t("chat.answerFirst"));
    historyAt = -1;
    input.value = "";
    for (const one of attached.splice(0)) if (one.preview) URL.revokeObjectURL(one.preview);
    drawAttached();
    closeSuggest();
    tell("");
  };
  /** Lines taken back before their first key (takeBack), by id: the wait's end types nothing. */
  const takenBack = new Set<number>();
  /** The line sent last: after a stop, Claude may put it back in its prompt (restoreStopped). */
  let lastSent: string | undefined;
  /** Bumped by each line sent and each watch begun (restoreStopped): a watch no longer the newest ends. */
  let restoreRun = 0;
  /**
   * Sends `text` and shows it at once as "보내는 중"; false: nothing was typed (a menu on screen). `now`: once its Enter
   * went, Claude's "send now" chord (deps.sendNow, only while it works), so it does not wait in Claude's queue.
   */
  const sendLine = (text: string, now = false): boolean => {
    let id: number | undefined;
    let typed = false;
    // With nothing to wait for (a local pane), chatLine asks this before deps.send returns, `id` not yet given: the
    // line is drawn as on its way, never as waiting (chatLine's own test pins it).
    const sent = deps.send(text, () => {
      if (id !== undefined && takenBack.delete(id)) return false;
      typed = true;
      const one = pending.find((other) => other.id === id);
      if (one?.queued) {
        delete one.queued;
        drawPending();
      }
      return true;
    });
    if (sent === false) return false;
    lastSent = text;
    // A watch for the line before (restoreStopped) is over: a prompt row now is not that line's.
    restoreRun++;
    // A line after a stop: the stop's mark and its wait are over.
    stopAsked = false;
    stopOver = false;
    syncStopped();
    id = addPending(text, !typed);
    const sentOut = () => {
      if (now) setTimeout(() => void deps.sendNow().catch(() => false), SEND_NOW_MS);
      if (!settlesOnSend(text)) return;
      pending = pending.filter((one) => one.id !== id);
      drawPending();
    };
    if (sent === true) sentOut();
    else void sent.then((result) => (result === "sent" ? sentOut() : markFailed(id, result === "typed")), () => markFailed(id, false)).finally(() => takenBack.delete(id));
    return true;
  };
  /** ↑/↓ through the history (historyStep): the entry shown (-1: the draft), the entries as the first ↑ read them, and that draft. */
  let historyAt = -1;
  let historyList: string[] = [];
  let historyDraft = "";
  /** Drafts Esc Esc cleared, kept in the history (promptHistory). */
  const cleared: Array<{ text: string; after: number; behind: number }> = [];
  let escAt = -Infinity;
  const historyNow = () => promptHistory(
    events.flatMap((event) => event.kind === "prompt" ? [{ at: event.at, text: unnote(event.text) }] : []),
    pending.map((one) => ({ ...one, text: unnote(one.text) })),
    cleared,
  );
  /**
   * Whether the composer's text takes more rows than it has lines: a line wrapped. Its 2-row min-height lifted for the
   * read, or a one-line text wrapped once measures as tall as one that is not.
   */
  const wraps = (): boolean => {
    const min = input.style.minHeight;
    input.style.minHeight = "0";
    const style = getComputedStyle(input);
    const rows = Math.round((input.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / parseFloat(style.lineHeight));
    input.style.minHeight = min;
    return rows > input.value.split("\n").length;
  };
  /** The keys Claude Code's prompt has that the composer takes too: Ctrl+R, ↑/↓ history, Esc Esc. True: the key was one. */
  const claudeKey = (event: KeyboardEvent): boolean => {
    if (deps.agent() !== "claude" || event.isComposing || event.keyCode === 229) return false;
    // By the key's place, as main's shortcuts: with Korean input on, its letter is "ㄱ".
    if (event.code === "KeyR" && event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
      searching = true;
      void updateSuggest();
      return true;
    }
    if (event.key === "Escape" && input.value.trim() !== "") {
      if (!escClears(escAt, Date.now())) {
        // The first: Esc stays the pane's, as before.
        escAt = Date.now();
        return false;
      }
      escAt = -Infinity;
      cleared.push({ text: input.value, after: promptAts().reduce((last, at) => Math.max(last, at), -Infinity), behind: pendingIds });
      input.value = "";
      historyAt = -1;
      return true;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
    const arrow = historyKey(event, historyCaret(input.value, input.selectionStart, input.selectionEnd, wraps()), pending.some((one) => one.queued));
    if (arrow === "back") {
      takeBack(pending);
      return true;
    }
    if (arrow === undefined) return false;
    if (historyAt < 0) {
      historyList = historyNow();
      historyDraft = input.value;
    }
    const to = historyStep(historyAt, historyList.length, arrow);
    if (to === undefined) return false;
    historyAt = to;
    input.value = to < 0 ? historyDraft : historyList[to]!;
    input.setSelectionRange(input.value.length, input.value.length);
    return true;
  };
  input.addEventListener("keydown", (event) => {
    const move = suggest.hidden ? undefined : suggestKey(event);
    if (move) {
      // The list's, not the composer's nor the pane's.
      event.preventDefault();
      event.stopPropagation();
      if (move === "close") return closeSuggest();
      if (move === "pick") return pickRow(rows[picked]!);
      picked = menuMove(move === "down" ? "ArrowDown" : "ArrowUp", picked, rows.length)!;
      return showPicked();
    }
    if (claudeKey(event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const key = composerKey(event, input.value === "" && attached.length === 0);
    if (key === "stop") {
      syncButton();
      // Nothing to stop: Esc is the pane's, as before.
      if (buttonDoes === "send") return;
      event.preventDefault();
      event.stopPropagation();
      return press();
    }
    if (key !== "send") return;
    event.preventDefault();
    // Ctrl+Enter (Cmd+Enter on a Mac): Claude's "send now".
    submit(deps.agent() === "claude" && (event.ctrlKey || event.metaKey));
  });
  sendButton.addEventListener("click", () => press());
  attach.addEventListener("click", () => {
    if (deps.canType()) picker.click();
  });
  /** Files picked, pasted or dropped: each a chip until sent. Pictures with no file are saved on the session's PC first. */
  const attachFiles = async (files: readonly File[], found: { paths: string[]; pictures: number[] }) => {
    if (!deps.canType()) return tell(t("chat.cannotType"));
    // Not read whole into the page and sent over first, to be refused there (main's limit is the same).
    if (found.pictures.some((at) => files[at]!.size > PICTURE_MB * 1024 * 1024)) return tell(t("err.dropTooBig", { mb: PICTURE_MB }));
    // A copy to another PC takes a moment: said, so a line sent meanwhile is known to go without it.
    tell(t("chat.attaching"));
    const results = await Promise.all([
      ...(found.paths.length ? [deps.attach(found.paths)] : []),
      ...found.pictures.map(async (at) => deps.picture(new Uint8Array(await files[at]!.arrayBuffer()), files[at]!.type)),
    ]);
    // Closed meanwhile: nothing to show them on.
    if (disposed) return;
    const failed = results.find((result) => !result.ok);
    tell(failed && !failed.ok ? failed.error : "");
    // A picture from this PC (picked, pasted or dropped) keeps its bytes here for its preview: items come back one per path, in order.
    const shown = (file: File | undefined, item: Attached): Attached => file?.type.startsWith("image/") ? { ...item, preview: URL.createObjectURL(file) } : item;
    const byPath = new Map(files.map((file) => [window.cockpit.pathForFile(file), file]));
    const sources = [...(found.paths.length ? [found.paths.map((path) => byPath.get(path))] : []), ...found.pictures.map((at) => [files[at]])];
    results.forEach((result, which) => {
      // A count that does not match (not seen): no previews rather than one on the wrong chip.
      const from = result.ok && result.items.length === sources[which]?.length ? sources[which] : [];
      if (result.ok) attached.push(...result.items.map((item, at) => shown(from[at], item)));
    });
    drawAttached();
    input.focus();
  };
  const fileList = (files: FileList | null | undefined) => [...(files ?? [])];
  const withPaths = (files: readonly File[]) => files.map((file) => ({ path: window.cockpit.pathForFile(file), type: file.type }));
  picker.addEventListener("change", () => {
    const files = fileList(picker.files);
    // The same file picked again is a change again.
    picker.value = "";
    const found = pastedFiles(withPaths(files), "", () => "");
    if (found) void attachFiles(files, found);
  });
  // A paste with files or a picture in it attaches them, as the terminal's does; plain text pastes as text.
  input.addEventListener("paste", (event) => {
    const files = fileList(event.clipboardData?.files);
    const found = pastedFiles(withPaths(files), event.clipboardData?.getData("text/plain") ?? "", deps.copiedFile);
    if (!found) return;
    event.preventDefault();
    void attachFiles(files, found);
  });
  // Files dragged in from Explorer or Finder (or a picture from a browser), anywhere on the chat.
  const filesIn = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true && !deps.appDrag();
  for (const type of ["dragenter", "dragover"] as const) {
    element.addEventListener(type, (event) => {
      if (!filesIn(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer!.dropEffect = "copy";
      box.classList.add("filesOver");
    });
  }
  element.addEventListener("dragleave", (event) => {
    if (!element.contains(event.relatedTarget as Node | null)) box.classList.remove("filesOver");
  });
  element.addEventListener("drop", (event) => {
    box.classList.remove("filesOver");
    if (!filesIn(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const files = fileList(event.dataTransfer?.files);
    const found = pastedFiles(withPaths(files), "", () => "");
    if (found) void attachFiles(files, found);
  });

  let events: WorkflowItem[] = [];
  /** The record file the last read came from (SessionWorkflowResult's `record`). */
  let record: string | undefined;
  /** At work, or held on a call (a permission question): the last work row is not done, and its time goes on. */
  const runningNow = () => {
    const mood = deps.mood();
    return mood === "working" || (mood === "waiting" && heldOnScreen(chatRows(events), deps.screen()));
  };
  let drawn: string | undefined;
  /** The first row drawn, to tell older rows put in front. */
  let drawnFirst: string | undefined;
  let reading = false;
  /** Asked while a read was on its way (the record changed again): one more read after it. */
  let readAgain = false;
  /** Work rows unfolded, by when they began: a redraw keeps them open. */
  const open = new Set<number>();
  /** The row still running, whose time moves on without a redraw. */
  let live: { label: HTMLElement; row: WorkRow } | undefined;
  let stuck = true;
  let top = 0;
  const shown = () => list.isConnected && list.clientHeight > 0;
  /** Text being selected in the list would come undone: a redraw waits for a moment with no selection. */
  const selecting = () => {
    const selection = document.getSelection();
    return selection !== null && !selection.isCollapsed && list.contains(selection.anchorNode);
  };
  /** Reading older talk, whether the record has none left to give, and until when a read that threw is not tried again. */
  let readingOlder = false;
  let oldest = false;
  let restUntil = 0;
  const loadOlder = async () => {
    const first = events[0]?.at;
    if (!deps.older || oldest || readingOlder || Date.now() < restUntil || first === undefined || list.scrollTop >= NEAR_TOP) return;
    readingOlder = true;
    try {
      const result = await deps.read(first);
      const before = events.length;
      if (result.ok) events = olderEvents(events, result.workflow.events);
      if (!result.ok || result.workflow.more !== true || events.length === before) oldest = true;
      // Drawn now, or by the next refresh once nothing is selected (its read differs from what was drawn).
      if (events.length === before || selecting()) return;
      const running = runningNow();
      drawn = JSON.stringify([events, running]);
      draw(running);
    } catch {
      // Unreadable for now (the PC went away mid-read): a scroll up a few seconds on tries again, not every scroll.
      restUntil = Date.now() + OLDER_REST_MS;
    } finally {
      readingOlder = false;
    }
  };
  list.addEventListener("scroll", () => {
    if (!shown()) return;
    stuck = list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_BOTTOM;
    top = list.scrollTop;
    void loadOlder();
  });
  // A list too short to scroll hears no scroll: a wheel turned up asks too.
  list.addEventListener("wheel", (event) => {
    if (event.deltaY < 0 && shown()) void loadOlder();
  }, { passive: true });
  const place = () => {
    if (shown()) list.scrollTop = stuck ? list.scrollHeight : top;
  };
  list.arrived = place;
  // Shown again after the panel was hidden, or the pane resized: still at the bottom if it was.
  const resized = new ResizeObserver(place);
  resized.observe(list);

  // Links open the way the terminal's do, never inside this page: an answer's own link on a click, and with Ctrl
  // (Cmd) held any address or path in the talk's text -- a code block's and inline code's too.
  list.addEventListener("click", (event) => {
    const link = (event.target as Element).closest("a[href]");
    if (link) {
      event.preventDefault();
      const href = link.getAttribute("href") ?? "";
      const target = answerLink(href);
      if (target && "path" in target) deps.openPath(target.path, event, /[\\/]$/.test(target.path) || undefined);
      else if (target) deps.openLink(target.url, event);
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || (event.target as Element).closest("button")) return;
    const found = linkUnder(event);
    if (!found) return;
    event.preventDefault();
    if ("url" in found) deps.openLink(found.url, event);
    else deps.openPath(found.path, event, found.folder);
  });
  /** The address or path in the talk's text under the pointer. */
  const linkUnder = (event: MouseEvent) => {
    const caret = document.caretRangeFromPoint(event.clientX, event.clientY);
    const node = caret?.startContainer;
    if (!caret || node?.nodeType !== Node.TEXT_NODE || !list.contains(node)) return undefined;
    // The text the click is in, whole: the line it is on is read as the terminal reads a row.
    const block = node.parentElement!.closest<HTMLElement>("pre, p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, .chatBubble, code") ?? node.parentElement!;
    const before = document.createRange();
    before.setStart(block, 0);
    before.setEnd(node, caret.startOffset);
    return linkAt(block.textContent ?? "", before.toString().length);
  };
  // Right-click: the terminal's own menu -- the words selected (in a field, its selected part) to copy, an address under
  // the pointer, and a paste that goes into the field right-clicked, else the composer.
  element.addEventListener("contextmenu", (event) => {
    if (!deps.menu) return;
    event.preventDefault();
    const target = event.target as Element;
    const field = target.closest<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
    // The page's selection only when it is the talk's: not the card's or the composer's words left selected elsewhere.
    const selection = getSelection();
    const words = field ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0) : selection && list.contains(selection.anchorNode) ? selection.toString() : "";
    const href = target.closest("a[href]")?.getAttribute("href");
    const link = href ? answerLink(href) : linkUnder(event);
    // A card's field may be drawn away while the menu is open: the composer then.
    deps.menu(words, link && "url" in link ? link.url : undefined, () => (field?.isConnected ? field : input), event);
  });

  const workWords = (row: WorkRow, running: boolean): string => {
    const sum = workSummary(row, running, Date.now());
    if (running) return t("chat.working", { time: durationWords(sum.seconds ?? 0, t) });
    const counts = { commands: sum.commands, files: sum.files };
    return sum.seconds === undefined ? t("chat.workDoneBare", counts) : t("chat.workDone", { time: durationWords(sum.seconds, t), ...counts });
  };

  /** Calls' outputs opened whole ("더 보기"), by their row's start and place in it: a redraw keeps them open. */
  const wholeOutput = new Set<string>();
  /** What a call gave back: two lines, and "더 보기" for the rest. */
  const outputBlock = (output: string, key: string): HTMLElement => {
    const box = document.createElement("div");
    box.className = "chatStepOut";
    const text = document.createElement("pre");
    const { preview, more } = outputPreview(output);
    box.append(text);
    const toggle = more ? document.createElement("button") : undefined;
    const show = () => {
      const whole = wholeOutput.has(key);
      text.textContent = whole ? output : preview;
      if (!toggle) return;
      toggle.textContent = t(whole ? "chat.less" : "chat.more");
      toggle.setAttribute("aria-expanded", String(whole));
    };
    if (toggle) {
      toggle.type = "button";
      toggle.className = "chatMore";
      toggle.addEventListener("click", () => {
        if (!wholeOutput.delete(key)) wholeOutput.add(key);
        show();
      });
      box.append(toggle);
    }
    show();
    return box;
  };

  const stepLine = (step: ToolStep, running: boolean, key: string): HTMLElement => {
    const line = document.createElement("div");
    line.className = "chatStep";
    const kind = document.createElement("span");
    kind.className = "chatStepKind";
    kind.textContent = t(`chat.step.${step.tool}`);
    const target = document.createElement("code");
    target.textContent = step.target;
    target.title = step.target;
    const result = document.createElement("span");
    result.className = `chatStepResult ${step.result ?? (running ? "running" : "")}`;
    result.textContent = step.result ? t(`chat.result.${step.result}`) : running ? t("chat.result.running") : "";
    line.append(kind, target, result);
    if (step.output) line.append(outputBlock(step.output, key));
    return line;
  };

  /** A subagent's fold: its name, and how it is going. */
  const subWords = (row: SubRow, state: ReturnType<typeof subState>): string => t("chat.sub", {
    name: row.description || row.agentType || t("chat.sub.unnamed"),
    state: state === "running" ? t("chat.sub.running", { time: durationWords(Math.max(0, Math.round((Date.now() - row.at) / 1000)), t) })
      : t(state === "done" ? "chat.sub.done" : "chat.sub.stopped"),
  });
  /** Subagent rows unfolded, by when they began (apart from work rows: a call and a subagent can share a time). */
  const subOpen = new Set<number>();
  /** The subagent rows still running, whose time moves on without a redraw. */
  let liveSubs: Array<{ label: HTMLElement; row: SubRow }> = [];
  const subRow = (row: SubRow, state: ReturnType<typeof subState>): HTMLElement => {
    const box = document.createElement("div");
    box.className = "chatWork chatSub";
    const head = document.createElement("button");
    head.type = "button";
    head.className = state === "running" ? "chatWorkHead live" : "chatWorkHead";
    const label = document.createElement("span");
    label.textContent = subWords(row, state);
    const chevron = document.createElement("span");
    chevron.className = "chatChevron";
    chevron.textContent = "›";
    chevron.setAttribute("aria-hidden", "true");
    head.append(label, chevron);
    const body = document.createElement("div");
    body.className = "chatSubBody";
    const part = (heading: string, text: string) => {
      const name = document.createElement("span");
      name.className = "chatSubHead";
      name.textContent = heading;
      const words = document.createElement("pre");
      words.textContent = text;
      body.append(name, words);
    };
    if (row.instructions) part(t("chat.sub.given"), row.instructions);
    if (row.result) part(t("chat.sub.result"), row.result);
    if (!row.instructions && !row.result) {
      const none = document.createElement("span");
      none.className = "chatSubHead";
      none.textContent = t("chat.sub.none");
      body.append(none);
    }
    const fold = (unfolded: boolean) => {
      body.hidden = !unfolded;
      head.setAttribute("aria-expanded", String(unfolded));
      if (unfolded) subOpen.add(row.at);
      else subOpen.delete(row.at);
    };
    fold(subOpen.has(row.at));
    head.addEventListener("click", () => fold(!subOpen.has(row.at)));
    if (state === "running") liveSubs.push({ label, row });
    box.append(head, body);
    return box;
  };

  /** Over the composer: the subagents running now, by name and time; gone when none run. */
  const syncSubs = (rows: readonly ChatRow[], working: boolean) => {
    const running = runningSubs(rows, working);
    const was = subs.hidden;
    subs.hidden = running.length === 0;
    const chevron = deps.icon("chevronDown");
    subsHead.replaceChildren(t("chat.subs", { n: running.length }), chevron);
    subsList.replaceChildren(...running.map((row) => {
      const item = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = row.description || row.agentType || t("chat.sub.unnamed");
      const time = document.createElement("span");
      time.className = "chatSubsTime";
      time.textContent = durationWords(Math.max(0, Math.round((Date.now() - row.at) / 1000)), t);
      item.append(name, time);
      return item;
    }));
    // The list got shorter or taller over the composer: one kept at the bottom stays there.
    if (was !== subs.hidden) place();
  };

  const workRow = (row: WorkRow, running: boolean): HTMLElement => {
    const box = document.createElement("div");
    box.className = "chatWork";
    const head = document.createElement("button");
    head.type = "button";
    head.className = running ? "chatWorkHead live" : "chatWorkHead";
    const label = document.createElement("span");
    label.textContent = workWords(row, running);
    const chevron = document.createElement("span");
    chevron.className = "chatChevron";
    chevron.textContent = "›";
    chevron.setAttribute("aria-hidden", "true");
    head.append(label, chevron);
    const steps = document.createElement("div");
    steps.className = "chatSteps";
    // Built when first unfolded: a long talk's folded rows cost nothing to draw.
    let built = false;
    const fold = (unfolded: boolean) => {
      if (unfolded && !built) {
        built = true;
        steps.append(...row.steps.map((step, index) => stepLine(step, running, `${row.at}:${index}`)));
      }
      steps.hidden = !unfolded;
      head.setAttribute("aria-expanded", String(unfolded));
      if (unfolded) open.add(row.at);
      else open.delete(row.at);
    };
    fold(open.has(row.at));
    head.addEventListener("click", () => fold(!open.has(row.at)));
    if (running) live = { label, row };
    box.append(head, steps, ...(row.cancelled ? [stoppedMark()] : []));
    return box;
  };
  /** 멈췄어요 under a row the record says the turn was stopped at. */
  const stoppedMark = (): HTMLElement => words(t("chat.stopped"), "chatStopped");

  /** Each path's picture, read once for this view. */
  const images = new Map<string, Promise<string | undefined>>();
  const showImages = (body: HTMLElement) => {
    for (const label of body.querySelectorAll<HTMLElement>("span.chatImage[data-path]")) {
      const path = label.dataset.path!;
      let read = images.get(path);
      // Not there (yet): forgotten, so the next draw -- the record changed -- asks again.
      if (!read) {
        images.set(path, (read = deps.image(path).catch(() => undefined).then((src) => {
          if (src === undefined) images.delete(path);
          return src;
        })));
      }
      void read.then((src) => {
        if (!src || !label.isConnected) return;
        const image = document.createElement("img");
        image.className = "chatImage";
        image.alt = label.textContent ?? "";
        image.title = path;
        image.src = src;
        // Taller once it has loaded: a list kept at the bottom stays there.
        image.addEventListener("load", place, { once: true });
        label.replaceWith(image);
      });
    }
  };

  const answerRow = (text: string, cancelled?: true): HTMLElement => {
    const box = document.createElement("div");
    box.className = "chatAgent";
    const body = document.createElement("div");
    body.className = "chatAnswer";
    body.innerHTML = renderAnswer(text);
    showImages(body);
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "paneBtn chatCopy";
    copy.setAttribute("aria-label", t("chat.copy"));
    copy.title = t("chat.copy");
    copy.append(deps.icon("copy"));
    copy.addEventListener("click", () => {
      deps.copy(text);
      copy.classList.add("copied");
      setTimeout(() => copy.classList.remove("copied"), 1200);
    });
    box.append(body, ...(cancelled ? [stoppedMark()] : []), copy);
    return box;
  };

  /** A picture opened larger, over the app: one for the view, in the page's top layer (a pane redraw cannot take it out). */
  let viewer: HTMLDialogElement | undefined;
  const viewPhoto = (src: string) => {
    if (!viewer) {
      viewer = document.createElement("dialog");
      viewer.className = "chatPhotoView";
      viewer.setAttribute("aria-label", t("chat.photo"));
      const close = iconButton("paneBtn chatPhotoClose", t("chat.photoClose"), "x");
      close.addEventListener("click", () => viewer!.close());
      // A click beside the picture closes it, as Esc does.
      viewer.addEventListener("click", (event) => {
        if (event.target === viewer) viewer.close();
      });
      viewer.append(close, document.createElement("img"));
      document.body.append(viewer);
    }
    const image = viewer.querySelector("img")!;
    image.src = src;
    image.alt = t("chat.photo");
    viewer.showModal();
  };
  const photoChip = () => {
    const chip = document.createElement("span");
    chip.className = "chatPhoto";
    chip.append(deps.icon("image"), t("chat.photo"));
    return chip;
  };
  /** Each picture's thumbnail by its name, asked of main once and moved into each draw as it is, not decoded again. */
  const thumbs = new Map<string, HTMLButtonElement>();
  /**
   * A picture from the record as a thumbnail, by the name a read gave it; one not kept (too big, an address) stays
   * the "사진" chip, as does one main no longer holds (asked again at the next draw).
   */
  const photo = (name: string | undefined): HTMLElement => {
    if (!name) return photoChip();
    const held = thumbs.get(name);
    if (held) return held;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chatThumb";
    button.setAttribute("aria-label", t("chat.photoOpen"));
    button.title = t("chat.photoOpen");
    const image = document.createElement("img");
    image.alt = "";
    image.decoding = "async";
    // Taller once it has loaded: a list kept at the bottom stays there.
    image.addEventListener("load", place, { once: true });
    button.append(image);
    thumbs.set(name, button);
    void deps.photo(name).catch(() => undefined).then((src) => {
      if (thumbs.get(name) !== button) return;
      if (!src) {
        thumbs.delete(name);
        return button.replaceWith(photoChip());
      }
      image.src = src;
      button.addEventListener("click", () => viewPhoto(src));
    });
    return button;
  };

  const leponsRow = (row: ChatRow & { kind: "lepons" }): HTMLElement => {
    const box = document.createElement("details");
    box.className = "chatLepons";
    const head = document.createElement("summary");
    head.textContent = leponsLabel(row.line);
    const body = document.createElement("p");
    body.textContent = row.line.body;
    box.append(head, body);
    return box;
  };
  const userRow = (text: string, at: number, images: readonly string[] = []): HTMLElement => {
    const box = document.createElement("div");
    box.className = "chatUser";
    const bubble = document.createElement("div");
    bubble.className = "chatBubble";
    // The words name the pictures in order; any the words do not name follow them.
    let shown = 0;
    const bots = deps.mentions?.() ?? [];
    bubble.append(...promptParts(unnote(text)).flatMap((part) => typeof part === "string" ? mentionNodes(part, bots) : [photo(images[shown++])]));
    bubble.append(...images.slice(shown).filter((name) => name !== "").map((name) => photo(name)));
    const time = document.createElement("time");
    time.dateTime = new Date(at).toISOString();
    time.textContent = formatDate(at, { hour: "2-digit", minute: "2-digit" });
    box.append(bubble, time);
    return box;
  };

  /** Why the last read had nothing, when main knows (another PC's record not found, not connected, ...). */
  let whyEmpty: Extract<SessionWorkflowResult, { ok: false }>["why"];
  const emptyNote = (): HTMLElement => {
    const box = document.createElement("div");
    box.className = "chatEmpty";
    const text = document.createElement("p");
    text.textContent = whyEmpty ? t(`chat.why.${whyEmpty}`) : deps.emptyText ?? t("chat.empty");
    box.append(text);
    return box;
  };

  /**
   * Under the last row: the menu on the terminal as buttons, or, waiting with no menu read, a way to the terminal.
   * Its own part, drawn again when the menu changes, not when the record does.
   */
  const askBox = document.createElement("div");
  askBox.className = "chatAsk";
  askBox.hidden = true;
  /**
   * While the AI works, under the last row: "작업 중", with the CLI's own line off the screen (liveLine), until the record
   * has a work row of its own going; from then on that row says 작업 중, and this the CLI's line only. Its own part,
   * as the card is: changed in place, its words at most once a second, never while text is being selected.
   */
  const liveBox = document.createElement("div");
  liveBox.className = "chatLive";
  liveBox.setAttribute("role", "status");
  liveBox.hidden = true;
  const liveText = document.createElement("span");
  // The CLI's counter, "(17s)": shown, not read out each second by a screen reader.
  const liveCount = document.createElement("span");
  liveCount.setAttribute("aria-hidden", "true");
  liveBox.append(liveText, liveCount);
  /** Lines sent from here and not in the record yet (settlePending), under the last row. */
  const pendingBox = document.createElement("div");
  pendingBox.className = "chatPending";
  let pending: Pending[] = [];
  let pendingIds = 0;
  const promptAts = () => events.flatMap((event) => event.kind === "prompt" ? [event.at] : []);
  const drawPending = () => {
    pending = settlePending(pending, promptAts());
    if (pending.length) list.querySelector(".chatEmpty")?.remove();
    pendingBox.replaceChildren(...pending.map((one) => {
      const box = document.createElement("div");
      box.className = one.failed ? "chatUser failed" : one.typed ? "chatUser typed" : "chatUser sending";
      const bubble = document.createElement("div");
      bubble.className = "chatBubble";
      bubble.append(...mentionNodes(unnote(one.text), deps.mentions?.() ?? []));
      const state = document.createElement("span");
      state.className = "chatSendState";
      if (one.failed) {
        const again = document.createElement("button");
        again.type = "button";
        again.textContent = t("chat.resend");
        again.addEventListener("click", () => {
          if (!deps.canType()) return tell(t("chat.cannotType"));
          pending = pending.filter((other) => other !== one);
          if (!sendLine(one.text)) {
            pending.push(one);
            tell(t("chat.answerFirst"));
          }
          drawPending();
        });
        state.append(t("chat.sendFailed"), " · ", again);
      } else if (one.typed) {
        // Sending it again would type it twice into the same prompt.
        state.textContent = t("chat.typedNotSent");
      } else {
        state.setAttribute("role", "status");
        state.textContent = t("chat.sending");
        if (one.queued) {
          const back = iconButton("chatTakeBack", t("chat.cancelSend"), "x");
          back.addEventListener("click", () => takeBack([one]));
          state.append(back);
        }
      }
      box.append(bubble, state);
      return box;
    }));
    syncButton();
    place();
  };
  const addPending = (text: string, queued = false): number => {
    const id = ++pendingIds;
    pending.push({ id, text, after: promptAts().reduce((last, at) => Math.max(last, at), -Infinity), ...(queued ? { queued: true as const } : {}) });
    stuck = true;
    drawPending();
    return id;
  };
  /** Lines not typed yet, taken back: never typed, and their words back in the composer to edit, after any there. */
  const takeBack = (ones: readonly Pending[]) => {
    const back = ones.filter((one) => one.queued);
    for (const one of back) takenBack.add(one.id);
    pending = pending.filter((one) => !back.includes(one));
    input.value = [input.value, ...back.map((one) => unnote(one.text))].filter((text) => text !== "").join("\n");
    drawPending();
    input.focus();
  };
  /**
   * The stop pressed (its key typed) and not yet seen to end the work, and seen to: 멈췄어요 at the end while the
   * record marks no row (stoppedEnd). One stop at a time: a second Esc on a prompt at rest opens the CLI's rewind.
   */
  let stopAsked = false;
  let stopOver = false;
  let stopAt = -Infinity;
  let cutBefore = new Set<string>();
  const stopBox = document.createElement("p");
  stopBox.className = "chatStopped";
  stopBox.setAttribute("role", "status");
  stopBox.textContent = t("chat.stopped");
  stopBox.hidden = true;
  const syncStopped = () => {
    const hidden = !stoppedEnd(chatRows(events), stopOver, cutBefore);
    if (stopBox.hidden === hidden) return;
    stopBox.hidden = hidden;
    place();
  };
  const stopTurn = () => {
    // One at a time: while one's Esc is on its way or unanswered, a second would land on a prompt at rest.
    if (stopAsked || Date.now() - stopAt < 1500) return;
    stopAt = Date.now();
    cutBefore = cutRows(chatRows(events));
    void deps.stop().catch(() => "notSent" as const).then((how) => {
      if (how !== "stopped") stopAt = -Infinity;
      stopAsked = how === "stopped";
      // Its working line gone by the press (the turn ended meanwhile): nothing typed, nothing to say.
      tell(how === "stopped" || how === "idle" ? "" : t(how === "asking" ? "chat.stopAsking" : "chat.stopFailed"));
      liveAt = 0;
      syncLive();
      if (how === "stopped" && deps.agent() === "claude") restoreStopped([...(lastSent === undefined ? [] : [lastSent]), ...deps.phoneLines?.() ?? []]);
    });
  };
  /**
   * Claude Code puts the prompt it was answering back into its input on a stop, read then as the person typing there
   * (every chat line held). Watched for RESTORE_WAIT_MS: the moment its prompt row holds a line sent (restoredLine: the
   * chat's last, or one of the phone's), the line goes to the front of the composer and one Ctrl+C clears Claude's
   * input, neither waiting on the other. Nothing else in its prompt is touched: that is the person's own words.
   */
  const restoreStopped = (lines: readonly string[]) => {
    if (lines.length === 0) return;
    // One watch at a time: a later stop's, or a line sent since (sendLine), ends this one.
    const run = ++restoreRun;
    const back = () => restoredLine(deps.prompt(), lines) !== undefined;
    void untilFree(() => (disposed || run !== restoreRun || deps.agent() !== "claude" ? "gone" : back() ? "go" : "wait"), RESTORE_WAIT_MS, undefined, undefined, RESTORE_EVERY_MS).then((step) => {
      const sent = restoredLine(deps.prompt(), lines);
      if (step !== "go" || sent === undefined) return;
      // Without a bot chat's mention note, as takeBack: sent again, it gets its note once.
      const put = input.value === "" ? unnote(sent) : `${unnote(sent)}\n`;
      // Its Ctrl+C did not go (the person's keys, a menu, work again): the line is still in Claude's prompt, and comes out
      // of the composer again unless the person changed it there meanwhile.
      void deps.clearPrompt(back).catch(() => false).then((went) => {
        if (!went) input.value = restoredOut(input.value, put);
      });
      input.value = put + input.value;
      if (element.contains(document.activeElement)) input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  };
  const press = () => {
    syncButton();
    if (buttonDoes === "send") return submit();
    if (buttonDoes === "cancel") return takeBack(pending);
    stopTurn();
  };
  const markFailed = (id: number, typed = false) => {
    const one = pending.find((other) => other.id === id);
    if (!one) return;
    if (typed) one.typed = true;
    else one.failed = true;
    drawPending();
  };
  list.append(pendingBox, stopBox, liveBox, askBox);
  /** The record's last row is a work row not cut short: drawn as 작업 중 while the AI works. */
  let recordAtWork = false;
  let liveAt = 0;
  let liveLater: ReturnType<typeof setTimeout> | undefined;
  /** Asked again too soon, or over a selection: once more later, so the last word (work over) is not lost. */
  const liveAgain = (ms: number) => {
    liveLater ??= setTimeout(() => {
      liveLater = undefined;
      syncLive();
    }, ms);
  };
  const syncLive = () => {
    if (selecting()) return liveAgain(1000);
    const mood = deps.mood();
    // A question on screen is the card's: nothing is at work while it waits.
    const asking = mood === "waiting" || deps.ask() !== undefined;
    const now = Date.now();
    if (!asking && now - liveAt < 1000) return liveAgain(1000 - (now - liveAt));
    liveAt = now;
    const line = asking ? undefined : liveLine(deps.screen());
    // The CLI's line shows the work before the lamp turns (it waits for output to keep coming).
    // After a stop, the CLI's own line is what says the work ended or began again: the lamp stays lit a few seconds
    // past the last output, and a second Esc on a prompt at rest is the CLI's rewind, not a stop.
    const working = !asking && (line !== undefined || (mood === "working" && !stopAsked && !stopOver));
    workLine = line;
    const next = stopState({ asked: stopAsked, over: stopOver, at: stopAt }, line !== undefined, now);
    stopAsked = next.asked;
    stopOver = next.over;
    if (next.ended) {
      // The stop ended the work: lines sent before it and not in the record are gone with its turn (the record drops
      // a prompt stopped before its first word); 멈췄어요 says where it stopped.
      pending = pending.filter((one) => one.failed || one.typed || one.queued);
      drawPending();
    }
    if (next.failed) tell(t("chat.stopFailed"));
    syncStopped();
    syncButton();
    const text = !working ? "" : recordAtWork ? line ?? "" : line ? t("chat.workingLine", { line }) : t("chat.workingBare");
    const [, words = text, count = ""] = /^(.*?)(\s*\([^()]*\))?$/.exec(text) ?? [];
    if (liveText.textContent !== words) liveText.textContent = words;
    if (liveCount.textContent !== count) liveCount.textContent = count;
    if (liveBox.hidden !== (text === "")) {
      liveBox.hidden = text === "";
      place();
    }
  };
  let asked = "";
  /** A card's keys are on their way: it takes no other press until they are done (a digit would land in the prompt). */
  let busy = false;
  /** Not `disabled`: a disabled control drops the keyboard to the page. */
  const lock = (on: boolean, look: "sent" | "settling" = "sent") => {
    askBox.classList.toggle(look, on);
    for (const control of askBox.querySelectorAll("button, input")) {
      if (on) control.setAttribute("aria-disabled", "true");
      else control.removeAttribute("aria-disabled");
    }
  };
  /** Words being written for a free-text row (bound to its question and number, not its label, which the words replace), or for a raw card. */
  let draft: { question?: string; n: number; text: string } | undefined;
  let rawText = "";
  /**
   * The boxes changed on a multi-select card, kept over its redraws (cardTicks): a hook card's options always arrive
   * unticked, and a screen card's are the screen's, still empty while nothing is pressed. One question's at a time.
   */
  let picks: CardPicks | undefined;
  /** The card on show (none once its card went past CARD_GONE_MS), and since when its question has been (newQuestion). */
  let shownCard: ChatCard | undefined;
  let shownAt = 0;
  let settleLater: ReturnType<typeof setTimeout> | undefined;
  const settling = () => Date.now() - shownAt < CARD_SETTLE_MS;
  /** Another question on show, or rows moved under the pointer: no press for CARD_SETTLE_MS, and the card looks it. */
  const settle = () => {
    shownAt = Date.now();
    if (!busy) lock(true, "settling");
    clearTimeout(settleLater);
    settleLater = setTimeout(() => {
      askBox.classList.remove("settling");
      if (!busy) lock(false);
    }, CARD_SETTLE_MS);
  };
  /** When a press went nowhere ("moved"): the note waits for the card drawn for the screen now (afterMoved). */
  let movedAt: number | undefined;
  /** Since when the screen has shown no card while one is on show, and the look again after CARD_GONE_MS. */
  let goneSince: number | undefined;
  let goneLater: ReturnType<typeof setTimeout> | undefined;
  /** Dropped (dispose): its pane may still show it until redrawn (restartPaneSession), so no card on it, nor again. */
  let disposed = false;
  const act =(card: ChatCard, action: CardAction, done?: () => void) => {
    if (busy || settling()) return;
    busy = true;
    lock(true);
    tell("");
    void deps.answer(card, action).catch(() => "stuck" as const).then((result) => {
      busy = false;
      lock(false);
      if (settling()) lock(true, "settling");
      if (result === "ok") done?.();
      else if (result === "moved") {
        // Not only the note: the question the screen shows now, drawn again (the same one keeps its boxes and words);
        // a screen caught empty (Claude redrawing) waits CARD_GONE_MS, and the note goes with the card that comes.
        movedAt = Date.now();
        asked = "card:";
        syncAsk();
      } else tell(typeof result === "object" ? result.note : t(cardNotes[result]));
    });
  };
  const piece = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    if (element instanceof HTMLButtonElement) element.type = "button";
    return element;
  };
  /** A line for words and its send button: Enter sends (not while an IME composes), Esc lets go. */
  const wordsField = (label: string, value: string, typed: (text: string) => void, send: (text: string) => void, close?: () => void): HTMLElement => {
    const row = piece("div", "chatAskFree");
    const field = piece("input", "");
    field.type = "text";
    field.value = value;
    field.placeholder = label;
    field.setAttribute("aria-label", label);
    field.maxLength = 2000;
    // The composer's own send button (arrow up), not a word button beside it.
    const go = iconButton("chatSend", t("chat.send"), "arrowUp");
    const sendIt = () => {
      const text = field.value.trim();
      if (text !== "" && !busy) send(text);
    };
    field.addEventListener("input", () => typed(field.value));
    field.addEventListener("keydown", (event) => {
      if (composerKey(event) === "send") {
        event.preventDefault();
        sendIt();
      } else if (event.key === "Escape" && close) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    });
    go.addEventListener("click", sendIt);
    row.append(field, go);
    return row;
  };
  const keyWords = (name: string): string => name === "up" ? "↑" : name === "down" ? "↓" : name === "enter" ? "Enter" : name === "esc" ? "Esc" : name === "tab" ? "Tab" : name;
  /** Under the card's question: the call it is about, from the record, as the record catches up with the screen. */
  const askCode = document.createElement("code");
  askCode.className = "chatAskCode";
  const syncAskCode = () => {
    const step = deps.ask()?.kind === "menu" ? askedStep(chatRows(events), deps.screen()) : undefined;
    const target = step?.command ?? step?.target;
    askCode.textContent = target ?? "";
    askCode.hidden = !target;
  };
  /** The card's parts for `card`, drawn again as a free-text row opens or closes. */
  const drawCard = (card: ChatCard) => {
    const parts: HTMLElement[] = [];
    if (card.tabs) {
      const tabs = piece("div", "chatAskTabs");
      tabs.setAttribute("role", "tablist");
      tabs.setAttribute("aria-label", t("chat.ask.questions"));
      card.tabs.forEach((tab, i) => {
        // The set's last tab is Claude's own "Submit": in the app's words, as the card's button says it.
        const label = i === card.tabs!.length - 1 && /^submit$/i.test(tab.label) ? t("chat.ask.submit") : tab.label;
        const button = piece("button", "chatAskTab", `${tab.done ? "✓ " : ""}${label}`);
        button.title = label;
        button.setAttribute("role", "tab");
        button.setAttribute("aria-selected", String(card.tab === i));
        button.tabIndex = card.tab === i || (card.tab === undefined && i === 0) ? 0 : -1;
        button.addEventListener("click", () => {
          if (card.tab !== undefined && card.tab !== i) act(card, { do: "tab", to: i });
        });
        tabs.append(button);
      });
      parts.push(tabs);
    }
    const question = piece("p", "chatAskQuestion", card.review ? t("chat.ask.review") : card.question ?? (card.kind === "raw" ? t("chat.ask.unread") : t("chat.asks")));
    // The review's title takes the keyboard as it comes (cardFocus).
    if (card.review) question.tabIndex = -1;
    parts.push(question);
    if (card.kind === "menu") parts.push(askCode);
    if (card.lines?.length) parts.push(piece("pre", "chatAskLines", card.lines.join("\n")));
    if (card.why) parts.push(piece("p", "chatAskWhy", card.why));
    picks = cardPicks(picks, card)!;
    const { picked } = picks;
    const ticked = cardTicks(card, picked);
    // Claude's "Chat about this" is no answer: it ends the whole set. Its own button, at the foot, never among the rows.
    const chat = card.options.find((option) => option.chat);
    const rows = card.options.filter((option) => !option.chat);
    // The review's Submit and Cancel are the card's buttons at its foot, not rows to pick among.
    if (rows.length > 0 && !card.review) {
      const options = piece("div", "chatAskOptions");
      options.setAttribute("role", "group");
      options.setAttribute("aria-label", question.textContent ?? "");
      for (const option of rows) {
        const button = piece("button", "listRow chatAskOption");
        const box = card.multi !== undefined && option.checked !== undefined && !option.freeText;
        const mark = piece("span", "chatAskKey");
        mark.setAttribute("aria-hidden", "true");
        const tick = (on: boolean) => {
          mark.classList.toggle("checked", on);
          mark.textContent = on ? "✓" : option.typed ?? String(option.n);
          if (box) button.setAttribute("aria-checked", String(on));
        };
        if (box) button.setAttribute("role", "checkbox");
        tick(ticked.has(option.n));
        const words = piece("span", "chatAskWords");
        words.append(piece("span", "", option.typed ? t(option.typed === "y" ? "chat.ask.yes" : "chat.ask.no") : option.freeText && !/^tell claude/i.test(option.label) ? t("chat.ask.other") : option.label));
        if (option.detail && option.detail !== option.label) words.append(piece("span", "sub", option.detail));
        button.append(mark, words);
        // Open only on the question it was written for (a moment with no card keeps it, but not for another question).
        const open = draft?.n === option.n && draft.question === card.question;
        if (open) button.setAttribute("aria-expanded", "true");
        button.addEventListener("click", () => {
          if (busy) return;
          // Its words are written here, then typed into the CLI's own field (answerCard "write").
          if (option.freeText) {
            draft = open ? undefined : { ...(card.question === undefined ? {} : { question: card.question }), n: option.n, text: "" };
            drawCard(card);
            (askBox.querySelector<HTMLElement>(".chatAskFree input") ?? button).focus();
            return;
          }
          // Ticked here; Submit presses the boxes that differ from the screen's, then goes on.
          if (box) {
            const on = !ticked.has(option.n);
            picked.set(option.n, on);
            if (on) ticked.add(option.n);
            else ticked.delete(option.n);
            return tick(on);
          }
          act(card, { do: "pick", n: option.n });
        });
        options.append(button);
        if (open && draft) {
          const at = option.n;
          options.append(wordsField(t("chat.ask.yours"), draft.text, (text) => {
            if (draft) draft.text = text;
          }, (text) => writeWaits(card) ? undefined : act(card, { do: "write", n: at, text }, () => {
            // The field folds away and the rows under it move up (a multi-select's question stays): a moment's wait.
            draft = undefined;
            settle();
            const now = deps.ask();
            if (now) drawCard(now);
          }), () => {
            draft = undefined;
            drawCard(card);
            button.focus();
          }));
        }
      }
      parts.push(options);
    }
    // One foot under the rows: the way out at its start, the card's own action (다음, 제출) at its end.
    const foot = piece("div", "chatAskFoot");
    if (chat) {
      const away = piece("button", "chatAskAway", t("chat.ask.chat"));
      away.title = t("chat.ask.chatHint");
      away.addEventListener("click", () => act(card, { do: "pick", n: chat.n }));
      foot.append(away);
    }
    if (card.multi) {
      const submit = piece("button", "go chatAskSubmit", t(card.tabs && !(card.kind === "hook" && card.tabs.every((tab, i) => tab.done || i === card.tab)) ? "chat.ask.next" : "chat.ask.submit"));
      submit.addEventListener("click", () => {
        // Words left in an open field go too, as its own send would have sent them, rather than being dropped.
        const words = draft && draft.question === card.question ? draft.text.trim() : "";
        act(card, { do: "ticks", ticked: [...ticked], ...(draft && words ? { write: { n: draft.n, text: words } } : {}) }, () => {
          // An empty 직접 입력 left open goes too: it is no answer under way for a next question of the same words.
          draft = undefined;
          // Answered: the same question asked again later starts from its own boxes.
          picks = undefined;
        });
      });
      foot.append(submit);
    }
    if (card.review) {
      for (const option of [...rows].sort((a, b) => b.n - a.n)) {
        const button = piece("button", option.n === 1 ? "go chatAskSubmit" : "chatAskCancel", t(option.n === 1 ? "chat.ask.submit" : "common.cancel"));
        button.addEventListener("click", () => act(card, { do: "pick", n: option.n }));
        foot.append(button);
      }
    }
    if (foot.childElementCount > 0) parts.push(foot);
    if (card.kind === "raw") {
      const keys = piece("div", "chatAskKeys");
      keys.setAttribute("role", "group");
      keys.setAttribute("aria-label", t("chat.ask.keys"));
      for (const name of card.keys ?? []) {
        const said = name === "up" ? t("chat.key.up") : name === "down" ? t("chat.key.down") : keyWords(name);
        const button = piece("button", "chatAskKeyButton", keyWords(name));
        button.setAttribute("aria-label", t("chat.key.press", { key: said }));
        button.title = t("chat.key.press", { key: said });
        button.addEventListener("click", () => act(card, { do: "key", name }));
        keys.append(button);
      }
      parts.push(keys, wordsField(t("chat.ask.typeHere"), rawText, (text) => {
        rawText = text;
      }, (text) => act(card, { do: "line", text }, () => {
        rawText = "";
      })));
      const away = piece("button", "chatAskAway", t("chat.showTerminal"));
      away.addEventListener("click", () => deps.toTerminal());
      parts.push(away);
    }
    const had = askBox.contains(document.activeElement);
    askBox.replaceChildren(...parts);
    if (busy) lock(true);
    else if (settling()) lock(true, "settling");
    // Taller with a free-text row open: a list kept at the bottom stays there.
    place();
    // Never a tab (an Enter there would step back to the question before), nor the review's 제출.
    if (had) {
      const words = askBox.querySelector<HTMLElement>(".chatAskFree input");
      const target = { words, title: question, row: askBox.querySelector<HTMLElement>(".chatAskOption"), button: askBox.querySelector<HTMLElement>("button") }[cardFocus(card, words !== null)];
      (target ?? list).focus({ preventScroll: true });
    }
  };
  // ←/→ on the card move between a question set's questions, as the CLI's own keys do.
  askBox.addEventListener("keydown", (event) => {
    const card = deps.ask();
    if (!card?.tabs || (event.key !== "ArrowLeft" && event.key !== "ArrowRight") || event.target instanceof HTMLInputElement) return;
    event.preventDefault();
    const forward = event.key === "ArrowRight";
    if (card.tab === undefined) act(card, { do: "key", name: forward ? "tab" : card.back ?? "left" });
    else if (forward ? card.tab < card.tabs.length - 1 : card.tab > 0) act(card, { do: "tab", to: card.tab + (forward ? 1 : -1) });
  });
  const syncAsk = () => {
    if (disposed) return;
    // As the session comes and goes, and its AI with it: asked as often as the card is.
    syncInput();
    syncChip();
    syncLive();
    const ask = deps.ask();
    const state = ask ? `card:${ask.id}` : deps.mood() === "waiting" ? "terminal" : "";
    if (ask) goneSince = undefined;
    if (state === asked) return;
    // A card's screen being redrawn shows none for a moment (Ink erases, then draws): the card stays that long, so
    // nothing else (the terminal's button) comes up under the pointer. Pressed meanwhile, it types nothing (answerCard).
    if (!ask && asked.startsWith("card:")) {
      goneSince ??= Date.now();
      if (Date.now() - goneSince < CARD_GONE_MS) {
        clearTimeout(goneLater);
        goneLater = setTimeout(syncAsk, CARD_GONE_MS);
        return;
      }
    }
    goneSince = undefined;
    asked = state;
    // The card gone for good (a redraw's blink returned above): its boxes with it.
    picks = cardPicks(picks, ask);
    // A card back after none (gone past the wait) is a new question too: its rows came up where something else was.
    const fresh = ask !== undefined && newQuestion(shownCard, ask);
    shownCard = ask;
    if (cardNoteStale(note.textContent ?? "", ask !== undefined)) tell("");
    if (movedAt !== undefined) {
      const after = afterMoved(movedAt, ask, Date.now());
      if (after) tell(t(after.note));
      if (!after?.wait) movedAt = undefined;
    }
    // Words written for another question are not this one's (a moment with no card on the screen is no other question:
    // they stay, and the rows under them do not move up); a raw card's stay while the screen shows one.
    if (draft && ask && ask.question !== draft.question) draft = undefined;
    if (ask?.kind !== "raw") rawText = "";
    const had = askBox.contains(document.activeElement);
    askBox.hidden = state === "";
    if (fresh) settle();
    if (ask) {
      drawCard(ask);
      syncAskCode();
    } else if (state === "terminal") {
      const note = document.createElement("p");
      note.className = "chatAskQuestion";
      note.textContent = t("chat.answerInTerminal");
      const back = document.createElement("button");
      back.type = "button";
      back.textContent = t("chat.showTerminal");
      back.addEventListener("click", () => deps.toTerminal());
      askBox.replaceChildren(note, back);
    } else {
      askBox.replaceChildren();
    }
    place();
    // A card puts the keyboard back itself (drawCard).
    if (had && !ask) (askBox.querySelector("button") ?? list).focus({ preventScroll: true });
  };

  const draw = (running: boolean) => {
    live = undefined;
    liveSubs = [];
    // The keyboard was in the list: after the rebuild it goes back to the same row's button, or else to the list.
    const had = document.activeElement instanceof HTMLElement && list.contains(document.activeElement) ? document.activeElement : undefined;
    const where = had?.closest<HTMLElement>("[data-row]")?.dataset.row;
    const part = had?.matches(".chatCopy") ? ".chatCopy" : had?.matches(".chatWorkHead") ? ".chatWorkHead" : had?.matches(".chatThumb") ? ".chatThumb" : undefined;
    const rows = chatRows(events);
    // Older rows put in front (loadOlder) push the rest down: what was in view stays there.
    const first = rows[0] && `${rows[0].kind}:${rows[0].at}`;
    const keep = !stuck && shown() && drawnFirst !== undefined && first !== drawnFirst ? list.scrollHeight - list.scrollTop : undefined;
    drawnFirst = first;
    const drawnRows = rows.map((row, index) => {
      const box = row.kind === "user" ? userRow(row.text, row.at, row.images)
        : row.kind === "lepons" ? leponsRow(row)
        : row.kind === "agent" ? answerRow(row.text, row.cancelled)
          : row.kind === "sub" ? subRow(row, subState(rows, index, running))
            : workRow(row, running && index === rows.length - 1);
      box.dataset.row = `${row.kind}:${row.at}`;
      return { at: row.at, box };
    });
    // One extra that cannot be drawn is left out, not the whole redraw.
    const extras = (deps.extras?.() ?? []).flatMap((extra) => {
      try {
        const box = extra.draw();
        box.dataset.row = `extra:${extra.id}`;
        return [{ at: extra.at, box }];
      } catch {
        return [];
      }
    });
    list.replaceChildren(...interleave(drawnRows, extras).map((one) => one.box));
    if (rows.length === 0 && extras.length === 0 && pending.length === 0) list.append(emptyNote());
    // Moved, not rebuilt: a key on one of its buttons is put back on the same one.
    list.append(pendingBox, stopBox, liveBox, askBox);
    drawPending();
    syncStopped();
    syncSubs(rows, running);
    if (keep === undefined) place();
    else top = list.scrollTop = list.scrollHeight - keep;
    if (had) (askBox.contains(had) ? had : where && part ? list.querySelector<HTMLElement>(`[data-row="${where}"] ${part}`) ?? list : list).focus({ preventScroll: true });
  };

  return {
    element,
    async refresh() {
      // Before the read, and whether or not one is on its way: a question shows as it comes.
      syncAsk();
      if (reading) {
        readAgain = true;
        return;
      }
      reading = true;
      // The AI this read is for: the session may be opened again with another while it is on its way.
      const kind = deps.agent();
      try {
        const result = await deps.read();
        if (result.ok) {
          events = mergeEvents(events, result.workflow.events, sameRecord(record, result.record));
          record = result.record ?? record;
        }
        whyEmpty = result.ok ? undefined : result.why;
        const last = chatRows(events).at(-1);
        recordAtWork = last?.kind === "work" && !last.cancelled;
        // The record caught up (or fell behind): the live line says so now, not a second on.
        liveAt = 0;
        syncLive();
        // Moving to another AI: "Codex · 켜는 중…" until its record is read.
        const model = result.ok ? result.workflow.model : result.why === "starting" ? t("chat.starting") : undefined;
        modelRead = kind === undefined ? undefined : { kind, ...(model === undefined ? {} : { model }) };
        if (modelPick) {
          const now = modelPick.kind === kind && result.ok ? pickNow(modelPick, model, chatRows(events), Date.now()) : modelPick;
          if (now === "late") tell(t("chat.modelNotApplied", { model: pickedName(modelPick) }));
          modelPick = now === "on" || now === "late" || modelPick.kind !== kind ? undefined : now;
        }
        syncChip();
        syncAskCode();
        const running = runningNow();
        const read = JSON.stringify([events, running, whyEmpty, deps.extras?.().map((extra) => extra.id).join()]);
        if (read !== drawn && !selecting()) {
          drawn = read;
          draw(running);
        } else {
          if (live) live.label.textContent = workWords(live.row, true);
          for (const sub of liveSubs) sub.label.textContent = subWords(sub.row, "running");
          syncSubs(chatRows(events), running);
        }
      } catch {
        // Unreadable for now (the PC went away mid-read): the view keeps what it had, the chip the AI's name only.
        modelRead = undefined;
        syncChip();
      } finally {
        reading = false;
        if (readAgain) {
          readAgain = false;
          void this.refresh();
        }
      }
    },
    pending: addPending,
    failed: markFailed,
    showAsk: syncAsk,
    answering: () => cardAnswering(shownCard, draft !== undefined, picks),
    notice: noticeWith,
    focus: () => focusChat(element, list, document.activeElement),
    draft: draftText,
    attach(items) {
      attached.push(...items);
      drawAttached();
      input.focus();
    },
    subsRunning: () => runningSubs(chatRows(events), runningNow()).length,
    // One typed but not entered is in the prompt itself (typedRows), its words perhaps deleted there since.
    hasDraft: () => input.value.trim() !== "" || attached.length > 0 || pending.some((one) => !one.typed),
    model() {
      const kind = deps.agent();
      return kind === undefined ? undefined : modelPick?.kind === kind ? modelPick.name : shownModel(modelRead, kind);
    },
    picked(name) {
      const kind = deps.agent();
      if (kind === undefined) return;
      modelPick = { kind, name, at: Date.now() };
      syncChip();
    },
    dispose() {
      // Its gone-card look (goneLater) is cleared below: a card left up would stay until the pane is redrawn.
      disposed = true;
      for (const one of attached.splice(0)) if (one.preview) URL.revokeObjectURL(one.preview);
      askBox.hidden = true;
      resized.disconnect();
      thumbs.clear();
      clearTimeout(liveLater);
      clearTimeout(goneLater);
      clearTimeout(settleLater);
      viewer?.remove();
    },
  };
}
