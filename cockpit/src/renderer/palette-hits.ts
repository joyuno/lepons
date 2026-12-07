import type { PastConversation } from "../shared/ipc.ts";

export type PaletteItem =
  | { kind: "project"; nodeId: string; repoId: string; title: string; sub: string }
  | { kind: "session"; key: string; title: string; sub: string }
  | { kind: "bot"; botId: string; title: string; sub: string }
  | { kind: "past"; nodeId: string; repoId: string; past: PastConversation; title: string; sub: string };

/** The groups in the order they are listed. */
export const paletteKinds: ReadonlyArray<PaletteItem["kind"]> = ["project", "session", "bot", "past"];

/**
 * What the search window lists for a query. Empty: projects, sessions, bots (past conversations only
 * appear once something is typed). Otherwise the items whose title or sub holds the query, a title
 * that starts with it first, then one that holds it, then one only the sub holds; ties keep their order.
 */
export function paletteHits(query: string, items: PaletteItem[], limit = 50): PaletteItem[] {
  const needle = query.trim().toLowerCase();
  const order = (item: PaletteItem) => paletteKinds.indexOf(item.kind);
  if (!needle) return items.filter((item) => item.kind !== "past").sort((a, b) => order(a) - order(b)).slice(0, limit);
  const rank = (item: PaletteItem) => {
    const at = item.title.toLowerCase().indexOf(needle);
    return at === 0 ? 0 : at > 0 ? 1 : item.sub.toLowerCase().includes(needle) ? 2 : -1;
  };
  return items
    .map((item, index) => ({ item, index, rank: rank(item) }))
    .filter((hit) => hit.rank >= 0)
    .sort((a, b) => a.rank - b.rank || order(a.item) - order(b.item) || a.index - b.index)
    .slice(0, limit)
    .map((hit) => hit.item);
}
