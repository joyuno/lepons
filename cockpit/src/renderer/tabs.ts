/**
 * Which pane a tab goes to, and (phase 2) where a dragged tab may land. Pure,
 * so the rules are tested without a window; main.ts does the DOM.
 *
 * A project is a folder on a PC -- `sessionKey(node, repo)` -- or the PC alone
 * for a file outside every listed folder. A pane holds one project's tabs.
 */
import { projectOf, sessionKey } from "../shared/ipc.ts";
import { t } from "../i18n/i18n.ts";

export { projectOf };

/** A bot's session as its tab names it: "Bot · its name", so one in a pane is never taken for a person's. */
export const botTabName = (name: string | undefined): string => (name ? t("session.botNamed", { name }) : t("session.bot"));

export interface LeafView { id: string; project: string | null; tabs: number }
export type Placement = { pane: string } | { split: string } | { blocked: true };


/** The deepest listed folder holding `path`; the machine itself when none does. */
export function projectOfFile(repos: ReadonlyArray<{ id: string; path: string }>, nodeId: string, path: string): string {
  let best: { id: string; path: string } | undefined;
  for (const repo of repos) {
    const under = path === repo.path || path.startsWith(`${repo.path}/`);
    if (under && (!best || repo.path.length > best.path.length)) best = repo;
  }
  return sessionKey(nodeId, best?.id ?? null);
}

/**
 * Where a new tab of `project` goes, first match wins: the focused pane if it
 * is the project's and has room; another of its panes with room; the focused
 * pane if empty; any empty pane; a split beside the project's full pane, or
 * beside the focused one, else beside any pane that still has room. Never another project's pane.
 */
export function place(
  leaves: readonly LeafView[],
  focusedId: string,
  project: string,
  maxTabs: number,
  canSplit: (paneId: string) => boolean,
): Placement {
  const focused = leaves.find((leaf) => leaf.id === focusedId);
  const room = (leaf: LeafView) => leaf.project === project && leaf.tabs < maxTabs;
  if (focused && room(focused)) return { pane: focused.id };
  const same = leaves.find(room);
  if (same) return { pane: same.id };
  if (focused?.project === null) return { pane: focused.id };
  const empty = leaves.find((leaf) => leaf.project === null);
  if (empty) return { pane: empty.id };
  // Too small to split there, any other pane with room does: a crowded corner does not mean a full screen.
  const order = [leaves.find((leaf) => leaf.project === project)?.id, focused?.id, ...leaves.map((leaf) => leaf.id)];
  const beside = order.find((id) => id !== undefined && canSplit(id));
  return beside !== undefined ? { split: beside } : { blocked: true };
}

/** The band hues: as many as a screen has panes (MAX_PANES), so the projects on one screen never share one. */
export const BAND_HUES = [35, 190, 140, 275, 320, 60, 220, 0, 100, 250, 165, 300];

/**
 * A project's first choice of band. Mixed (FNV-1a, then an avalanche) rather than `hash * 31 + char`: that
 * one's parity was the parity of the name's letters, so half the names only ever got the even bands.
 */
export function bandOf(project: string): number {
  let hash = 0x811c9dc5;
  for (const char of project) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b) >>> 0;
  return ((hash ^ (hash >>> 16)) >>> 0) % BAND_HUES.length;
}

/**
 * Each project on screen (`onScreen`, in pane order) and its band: the one it had (`kept`) while no project
 * before it on screen wears it, else the least worn one, tried from its own first choice. `kept` learns the
 * new ones, so a project keeps its colour from one layout to the next.
 */
export function bands(onScreen: readonly string[], kept: Map<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  const worn = (band: number): number => [...out.values()].filter((each) => each === band).length;
  const projects = [...new Set(onScreen)];
  for (const project of projects) {
    const had = kept.get(project);
    if (had !== undefined && had < BAND_HUES.length && worn(had) === 0) out.set(project, had);
  }
  for (const project of projects) {
    if (out.has(project)) continue;
    const first = bandOf(project);
    let best = first;
    for (let step = 1; step < BAND_HUES.length; step++) {
      const band = (first + step) % BAND_HUES.length;
      if (worn(band) < worn(best)) best = band;
    }
    out.set(project, best);
    kept.set(project, best);
  }
  return out;
}

export type Zone = "center" | "right" | "bottom";

/**
 * Where over a pane a dragged tab is: on its tab strip (above `stripBottom`)
 * or in the middle it joins; in the right or bottom quarter it splits off
 * there. Null outside the pane.
 */
export function dropZone(rect: { left: number; top: number; width: number; height: number }, x: number, y: number, stripBottom: number): Zone | null {
  if (x < rect.left || x > rect.left + rect.width || y < rect.top || y > rect.top + rect.height) return null;
  if (y <= stripBottom) return "center";
  const right = (x - rect.left) / rect.width - 0.75;
  const bottom = (y - rect.top) / rect.height - 0.75;
  if (right <= 0 && bottom <= 0) return "center";
  return right > bottom ? "right" : "bottom";
}

/** Whether a tab of `project`, dragged out of `from`, may land in `target` at `zone`. */
export function dropAllowed(target: LeafView, zone: Zone, project: string, from: LeafView, maxTabs: number, canSplit: boolean): boolean {
  if (target.project !== null && target.project !== project) return false;
  if (zone === "center") return target.id === from.id || target.tabs < maxTabs;
  return canSplit && !(target.id === from.id && from.tabs === 1);
}
