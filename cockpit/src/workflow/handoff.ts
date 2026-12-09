import type { SessionWorkflow } from "../shared/ipc.ts";
import { dictionaries } from "../i18n/i18n.ts";
import { isAgentKind, type AgentKind } from "../agent/agents.ts";

/**
 * Whose conversation a handoff sums up: the AI the window names, else the one main launched there. Never the PC's
 * default AI: its newest record in the folder may be some months-old talk that has nothing to do with the work at hand.
 */
export const handoffSource = (named: unknown, launched: unknown): AgentKind | undefined =>
  isAgentKind(named) ? named : isAgentKind(launched) ? launched : undefined;

/**
 * Whether a conversation left is one to go back to: its record's last entry is from after its session opened in this
 * run, give or take two minutes of a remote clock. Either time unknown: no, a summary is safe and the wrong talk is not.
 */
export const keepLeft = (recordAt: number | undefined, openedAt: number | undefined): boolean =>
  recordAt !== undefined && openedAt !== undefined && recordAt >= openedAt - 2 * 60_000;

type Translate = (key: string, vars?: Record<string, string | number>) => string;

const clip = (text: string, max: number) => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

/** The start of a handoff this app typed, in every language it speaks: one typed into an AI is in its record as an ask. */
const handedOver = Object.values(dictionaries).flatMap((words) => ["handoff.intro", "handoff.back"].filter((key) => words[key]).map((key) => {
  const [before = "", after = ""] = words[key]!.split("{agent}");
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^\\s*(# )?${escape(before)}.{1,40}?${escape(after.trim())}`);
}));

/** The asks (handoffs typed earlier left out) and the files changed, whole, from `since` on. */
function handed(workflow: SessionWorkflow, since?: number) {
  const events = since === undefined ? workflow.events : workflow.events.filter((event) => event.at >= since);
  const asks = events.flatMap((event) => (event.kind === "prompt" && event.text.trim() && !handedOver.some((intro) => intro.test(event.text)) ? [event.text.trim()] : []));
  const files = [...new Set(events.flatMap((event) => (event.kind === "action" ? event.paths ?? [] : [])))];
  return { events, asks, files };
}

/**
 * What another AI is told when a folder's conversation moves to it: the last
 * asks, the last word and the files touched, read from the old AI's record.
 * No two CLIs read each other's conversations, so a summary is what can
 * cross. One short line: it is typed into the new AI's prompt box, where a
 * newline would send it half-written. A handoff typed earlier is no ask of
 * the person's, and is left out, or each move would carry all the ones
 * before it. `since`: going back to an AI's own conversation, only what was
 * done after the folder left it. Nothing to say with nothing asked: what
 * followed a handoff is still told, its ask left out. `file`: the whole of it
 * was written there (handoffFile), so the line only points to it.
 */
export function handoffPrompt(workflow: SessionWorkflow, from: string, t: Translate, since?: number, file?: string): string | undefined {
  const { events, asks, files } = handed(workflow, since);
  if (!events.some((event) => event.kind === "prompt")) return undefined;
  const intro = t(since === undefined ? "handoff.intro" : "handoff.back", { agent: from });
  if (file !== undefined) return [intro, t("handoff.read", { file }), t("handoff.next")].join(" / ");
  const last = events.findLast((event) => event.kind === "note" && event.text.trim());
  const names = [...new Set(files.map((path) => path.replace(/^.*[\\/]/, "")))];
  return [
    intro,
    ...(asks.length > 0 ? [t("handoff.asks", { asks: asks.slice(-3).map((ask, i) => `(${i + 1}) ${clip(ask, 150)}`).join(" ") })] : []),
    ...(last?.kind === "note" ? [t("handoff.last", { text: clip(last.text, 300) })] : []),
    ...(names.length > 0 ? [t("handoff.files", { files: names.slice(-10).join(", ") })] : []),
    t("handoff.next"),
  ].join(" / ");
}

/** Long enough for a real ask or answer, short enough that a pasted log does not bury the rest. */
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n…` : text);

/**
 * The same handoff in full, for the folder's `.lepons/handoff.md`: every ask in its own words, the old AI's last
 * answers, what it ran and the files it changed, by whole paths. The app reads it from the old AI's record, so it
 * costs that AI nothing and is there even once the AI hit its limit. Written over each time: the newest move is the
 * one to read.
 */
export function handoffFile(workflow: SessionWorkflow, from: string, t: Translate, since?: number): string | undefined {
  const { events, asks, files } = handed(workflow, since);
  if (!events.some((event) => event.kind === "prompt")) return undefined;
  const notes = events.flatMap((event) => (event.kind === "note" && event.text.trim() ? [event.text.trim()] : [])).slice(-3);
  const actions = events.flatMap((event) => (event.kind === "action" && event.text.trim() ? [event.text.trim()] : [])).slice(-15);
  const section = (title: string, lines: string[]) => (lines.length > 0 ? [`## ${title}`, "", ...lines, ""] : []);
  return [
    `# ${t(since === undefined ? "handoff.intro" : "handoff.back", { agent: from })}`,
    "",
    ...(workflow.title ? [workflow.title, ""] : []),
    ...section(t("handoff.fileAsks"), asks.slice(-20).map((ask, i) => `${i + 1}. ${cut(ask, 2000).replace(/\n/g, "\n   ")}`)),
    ...section(t("handoff.fileLast", { agent: from }), notes.map((note) => `${cut(note, 3000)}\n`)),
    ...section(t("handoff.fileActions"), actions.map((action) => `- ${clip(action, 200)}`)),
    ...section(t("handoff.fileFiles"), files.slice(-30).map((path) => `- ${path}`)),
    t("handoff.next"),
    "",
  ].join("\n");
}

/**
 * A session's open time as keepLeft reads it: kept while the same AI reopens (a reconnect); for an AI new to the
 * session, now -- or 0 when the open attached to one already at work, whose conversation is this session's too.
 */
export const openedStamp = <A extends string>(was: { agent: A; at: number } | undefined, agent: A, reattached: boolean, now: number): { agent: A; at: number } =>
  was?.agent === agent ? was : { agent, at: reattached ? 0 : now };
