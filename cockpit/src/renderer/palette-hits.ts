import type { PastConversation } from "../shared/ipc.ts";
import { isDevAddress, typedToUrl } from "../shared/web-url.ts";

export type PaletteItem =
  | { kind: "address"; url: string; title: string; sub: string }
  | { kind: "project"; nodeId: string; repoId: string; title: string; sub: string }
  | { kind: "session"; key: string; title: string; sub: string }
  | { kind: "bot"; botId: string; title: string; sub: string }
  | { kind: "past"; nodeId: string; repoId: string; past: PastConversation; title: string; sub: string }
  /** The row that looks through what was said in past conversations, and one it found by its words. */
  | { kind: "words"; title: string; sub: string }
  | { kind: "said"; nodeId: string; repoId: string; past: PastConversation; title: string; sub: string; snippet: string };

/** The groups in the order they are listed; `words` and `said` come after them all (withWords). */
export const paletteKinds: ReadonlyArray<PaletteItem["kind"]> = ["address", "project", "session", "bot", "past"];

/**
 * What the search window lists for a query. Empty: projects, sessions, bots (past conversations only
 * appear once something is typed). Otherwise the items whose title or sub holds the query, a title
 * that starts with it first, then one that holds it, then one only the sub holds; ties keep their order.
 * A query that reads as an address adds a row to open it: first when it can only be one (a scheme, a port,
 * a path, a dev address), last otherwise, so a dotted folder name keeps its folder on top.
 */
export function paletteHits(query: string, items: PaletteItem[], limit = 50): PaletteItem[] {
  const needle = query.trim().toLowerCase();
  const order = (item: PaletteItem) => paletteKinds.indexOf(item.kind);
  if (!needle) return items.filter((item) => item.kind !== "past").sort((a, b) => order(a) - order(b)).slice(0, limit);
  const rank = (item: PaletteItem) => {
    const at = item.title.toLowerCase().indexOf(needle);
    return at === 0 ? 0 : at > 0 ? 1 : item.sub.toLowerCase().includes(needle) ? 2 : -1;
  };
  const hits = items
    .map((item, index) => ({ item, index, rank: rank(item) }))
    .filter((hit) => hit.rank >= 0)
    .sort((a, b) => a.rank - b.rank || order(a.item) - order(b.item) || a.index - b.index)
    .slice(0, limit)
    .map((hit) => hit.item);
  const typed = typedToUrl(query);
  if (!typed || typed.search) return hits;
  const row: PaletteItem = { kind: "address", url: typed.url, title: typed.url, sub: "" };
  // A scheme (typedToUrl takes only http:// and https://) brings its slash.
  return /\/|:\d/.test(query) || isDevAddress(typed.url) ? [row, ...hits] : [...hits, row];
}

/**
 * The list's end: the row that looks through what was said, offered from 2 characters on and not for an address; once
 * looked, what was found (`said`), without the conversations already listed by their title.
 */
export function withWords(query: string, hits: PaletteItem[], said?: Array<Extract<PaletteItem, { kind: "said" }>>): PaletteItem[] {
  if (said) {
    const listed = new Set(hits.map((hit) => hit.kind === "past" && hit.past.id));
    return [...hits, ...said.filter(({ past }) => !listed.has(past.id))];
  }
  return [...query.trim()].length >= 2 && typedToUrl(query)?.search ? [...hits, { kind: "words", title: "", sub: "" }] : hits;
}

/** A text cut at the query's first place in it, whatever the case: before, the match, after. */
export function marked(text: string, query: string): [string, string, string] {
  const hit = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu").exec(text);
  return hit ? [text.slice(0, hit.index), hit[0], text.slice(hit.index + hit[0].length)] : [text, "", ""];
}
