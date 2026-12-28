/**
 * The panes: the tree, each pane's tabs, which pane has focus, which is zoomed,
 * and where a tab lands. No DOM at run time, so `node --test` can walk the
 * sequences that keep breaking. main.ts draws this, and hands in what only a
 * window can answer (does a pane have the room to split) as callbacks. Nothing
 * here renders: every change is followed by main.ts's renderPanes().
 */
import type { EditorView } from "@codemirror/view";
import { gridOf, gridTree } from "./grid.ts";
import type { LapseView } from "./lapse-view.ts";
import { MAX_TABS } from "./pane-size.ts";
import { highestPaneId, type SavedPane } from "./restore.ts";
import { place, type LeafView, type Zone } from "./tabs.ts";

export type Direction = "row" | "column";

/** A file shown in a tab; its overlay lives outside the pane tree, see main.ts positionFileOverlays. */
export interface PaneFile {
  nodeId: string;
  path: string;
  name: string;
  /** Set while the tab is editing the file rather than viewing it. */
  editing?: { view: EditorView; hash: string; eol: "\n" | "\r\n"; bom: boolean; dirty: boolean };
  /** Made by mountFileTab; follows the file from pane to pane. */
  overlay?: HTMLElement;
}
/** `dial`: the read may open a connection to another PC (the operator asked for it); without, only a link already open. */
export interface ChangesView { element: HTMLElement; shown(dial?: boolean): void; refresh(dial?: boolean): Promise<void>; destroy(): void }
/** A folder's changes tab; its overlay lives outside the pane tree like a file's. The checks live in `view`, never saved. */
export interface PaneChanges { nodeId: string; repoId: string; overlay?: HTMLElement; view?: ChangesView }
/** A web page in a tab. `nodeId` (whose network it browses) never changes; `title` and `overlay` are runtime only, never saved. */
/** `file`: the path on `nodeId` a file's web tab shows; its `lepons-file:` address is asked for again after a restart. */
export interface PaneWeb { nodeId: string; url: string; file?: string; title?: string; overlay?: HTMLElement }
/** What a folder's AI did, one tab a folder (lapse-view.ts); never saved. `fresh`: it came by itself and was not looked at yet. */
export interface PaneLapse { nodeId: string; repoId: string; fresh?: boolean; overlay?: HTMLElement; view?: LapseView }
export type PaneTab = { kind: "session"; key: string } | { kind: "file"; file: PaneFile } | { kind: "changes"; changes: PaneChanges }
  | { kind: "web"; web: PaneWeb } | { kind: "lapse"; lapse: PaneLapse };
/** One project's pane: `project` is null exactly when it has no tabs. `grid`: the root of a picked 1×1 grid (see PaneSplit). */
export type PaneLeaf = { kind: "leaf"; id: string; project: string | null; tabs: PaneTab[]; active: number; grid?: true };
/** `grid`: on the root applyGrid built, so only a grid the operator picked is one (see isGrid); saved with the tree. */
export type PaneSplit = { kind: "split"; id: string; direction: Direction; children: PaneNode[]; sizes: number[]; grid?: true };
export type PaneNode = PaneLeaf | PaneSplit;

const leavesOf = (node: PaneNode): PaneLeaf[] => (node.kind === "leaf" ? [node] : node.children.flatMap(leavesOf));

export const shownTab = (leaf: PaneLeaf): PaneTab | undefined => leaf.tabs[leaf.active];
/** The session the pane shows, if it shows one. */
export function shownKey(leaf: PaneLeaf): string | null {
  const tab = shownTab(leaf);
  return tab?.kind === "session" ? tab.key : null;
}
export function shownFile(leaf: PaneLeaf): PaneFile | undefined {
  const tab = shownTab(leaf);
  return tab?.kind === "file" ? tab.file : undefined;
}
export function shownWeb(leaf: PaneLeaf): PaneWeb | undefined {
  const tab = shownTab(leaf);
  return tab?.kind === "web" ? tab.web : undefined;
}
export const leafView = (leaf: PaneLeaf): LeafView => ({ id: leaf.id, project: leaf.project, tabs: leaf.tabs.length });
const sameTab = (a: PaneTab, b: PaneTab) =>
  a.kind === "session" ? b.kind === "session" && b.key === a.key
    : a.kind === "file" ? b.kind === "file" && b.file.nodeId === a.file.nodeId && b.file.path === a.file.path
    : a.kind === "changes" ? b.kind === "changes" && b.changes.nodeId === a.changes.nodeId && b.changes.repoId === a.changes.repoId
    : a.kind === "lapse" ? b.kind === "lapse" && b.lapse.nodeId === a.lapse.nodeId && b.lapse.repoId === a.lapse.repoId
    // Two tabs may show the same address; only the tab itself is the same tab.
    : b.kind === "web" && b.web === a.web;

export type Side = "left" | "right" | "top" | "bottom";
export type ProjectZone = "center" | Side;
/** Where a dropped project opens: in a pane, or in a new one split off beside it. */
export type Landing = { pane: string } | { split: string; side: Side };

/** Where over a pane a project dragged from the rail is: the edge within its outer quarter, else the middle. Null outside the pane. */
export function projectZone(rect: { left: number; top: number; width: number; height: number }, x: number, y: number): ProjectZone | null {
  if (x < rect.left || x > rect.left + rect.width || y < rect.top || y > rect.top + rect.height) return null;
  const across = (x - rect.left) / rect.width;
  const down = (y - rect.top) / rect.height;
  const gaps: Array<[Side, number]> = [["left", across], ["right", 1 - across], ["top", down], ["bottom", 1 - down]];
  const [side, gap] = gaps.reduce((near, next) => (next[1] < near[1] ? next : near));
  return gap < 0.25 ? side : "center";
}

/**
 * The session a tab's × stops, if any: a PC's home terminal (its key is the
 * bare node id) has no rail row to stop it from, so hiding it would leave it
 * running unseen. Every other session tab only hides.
 */
export function homeTerminal(tab: PaneTab, isNode: (id: string) => boolean): string | undefined {
  return tab.kind === "session" && isNode(tab.key) ? tab.key : undefined;
}

/** The tree as it is saved: without timelapse tabs, whose work is read again when asked for. A pane that held only one is empty. */
export function savable(node: PaneNode): SavedPane {
  if (node.kind === "split") return { ...node, children: node.children.map(savable) };
  const tabs = node.tabs.filter((tab) => tab.kind !== "lapse");
  const before = node.tabs.slice(0, node.active).filter((tab) => tab.kind !== "lapse").length;
  return { ...node, tabs, active: Math.max(0, Math.min(before, tabs.length - 1)), project: tabs.length > 0 ? node.project : null };
}

export class Workspace {
  tree: PaneNode = { kind: "leaf", id: "pane-root", project: null, tabs: [], active: 0 };
  focused = "pane-root";
  /** The pane shown alone over the whole area, the rest kept behind it; null for the layout. */
  zoomed: string | null = null;
  /** The pane enlarged by its timelapse being opened, until another tab is in front there. */
  private lapseZoom: string | null = null;
  private lastId = 0;

  private nextId(): string {
    this.lastId += 1;
    return `pane-${this.lastId}`;
  }

  leaves(): PaneLeaf[] {
    return leavesOf(this.tree);
  }
  leaf(id: string): PaneLeaf | undefined {
    return this.leaves().find((leaf) => leaf.id === id);
  }
  focusedLeaf(): PaneLeaf | undefined {
    return this.leaf(this.focused);
  }
  /** Every file open in a tab, shown or not. */
  files(): PaneFile[] {
    return this.leaves().flatMap((leaf) => leaf.tabs.flatMap((tab) => (tab.kind === "file" ? [tab.file] : [])));
  }
  /** Every folder's changes tab, shown or not. */
  changes(): PaneChanges[] {
    return this.leaves().flatMap((leaf) => leaf.tabs.flatMap((tab) => (tab.kind === "changes" ? [tab.changes] : [])));
  }
  /** Every folder's timelapse tab, shown or not. */
  lapses(): PaneLapse[] {
    return this.leaves().flatMap((leaf) => leaf.tabs.flatMap((tab) => (tab.kind === "lapse" ? [tab.lapse] : [])));
  }
  /** Puts a tab right after a session's in its pane, the tab shown and the focus left as they are. False: that session has no tab, or its pane no room. */
  addBehind(key: string, tab: PaneTab): boolean {
    const leaf = this.leaves().find((each) => each.tabs.some((other) => other.kind === "session" && other.key === key));
    if (!leaf || leaf.tabs.length >= MAX_TABS) return false;
    const at = leaf.tabs.findIndex((other) => other.kind === "session" && other.key === key) + 1;
    leaf.tabs.splice(at, 0, tab);
    if (leaf.active >= at) leaf.active++;
    return true;
  }
  /** The pane a file's, changes or timelapse tab is in now; undefined once it is closed. */
  ownerOf(item: PaneFile | PaneChanges | PaneLapse): PaneLeaf | undefined {
    return this.leaves().find((leaf) => leaf.tabs.some((tab) => (tab.kind === "file" && tab.file === item) || (tab.kind === "changes" && tab.changes === item)
      || (tab.kind === "lapse" && tab.lapse === item)));
  }
  /** Every web tab, shown or not. */
  webs(): PaneWeb[] {
    return this.leaves().flatMap((leaf) => leaf.tabs.flatMap((tab) => (tab.kind === "web" ? [tab.web] : [])));
  }
  /** The pane a web tab is in now; undefined once it is closed. */
  ownerOfWeb(web: PaneWeb): PaneLeaf | undefined {
    return this.leaves().find((leaf) => leaf.tabs.some((tab) => tab.kind === "web" && tab.web === web));
  }
  /**
   * The sessions on screen: each pane's shown session tab. Unread tracking,
   * the workflow panel's "elsewhere" list and refitting go by this; a hidden
   * tab is elsewhere, and is never fitted.
   */
  visibleSessions(): Set<string> {
    return new Set(this.leaves().flatMap((leaf) => shownKey(leaf) ?? []));
  }
  /** The split a leaf sits in when that split runs the given way -- where a new pane joins as a sibling. */
  sameWaySplit(paneId: string, direction: Direction): PaneSplit | undefined {
    const find = (node: PaneNode): PaneSplit | undefined => {
      if (node.kind === "leaf") return undefined;
      if (node.direction === direction && node.children.some((child) => child.kind === "leaf" && child.id === paneId)) return node;
      for (const child of node.children) {
        const found = find(child);
        if (found) return found;
      }
      return undefined;
    };
    return find(this.tree);
  }
  /**
   * What splitting a pane has to fit in: the node to measure, the panes along
   * that way (equal siblings, see split), and how many divide it the other way.
   * With `moving`, that pane takes the new place, so it adds nothing where it
   * already sits, and the room it leaves beside this pane counts.
   */
  splitArea(paneId: string, direction: Direction, moving?: string): { area: string; parts: number; sharing: number } {
    const holdsMoving = (split: PaneSplit) => split.children.some((child) => child.id === moving);
    const parent = this.sameWaySplit(paneId, direction);
    if (parent) return { area: parent.id, parts: parent.children.length + (holdsMoving(parent) ? 0 : 1), sharing: 1 };
    const across = this.sameWaySplit(paneId, direction === "row" ? "column" : "row");
    if (across && holdsMoving(across)) return { area: across.id, parts: 2, sharing: across.children.length - 1 };
    return { area: paneId, parts: 2, sharing: 1 };
  }

  /** Moves focus. A zoomed pane other than this one lets go, or the focus would land behind it. */
  focus(paneId: string): void {
    if (this.zoomed !== null && this.zoomed !== paneId) this.zoomed = null;
    this.focused = paneId;
  }
  toggleZoom(paneId: string): void {
    this.zoomed = this.zoomed === paneId ? null : paneId;
    this.lapseZoom = null;
    this.settleZoom();
  }
  /** A timelapse its person opened gets the whole area: a map and code beside it are cramped in a cell. */
  zoomLapse(paneId: string): void {
    if (this.zoomed === paneId) return;
    this.zoomed = this.lapseZoom = paneId;
    this.settleZoom();
  }
  /** Asked before every draw: with another tab in front there now, the panes are as they were. A zoom made by hand stays. */
  settleLapseZoom(): void {
    if (this.lapseZoom === null) return;
    const leaf = this.leaf(this.lapseZoom);
    if (this.zoomed === this.lapseZoom && leaf?.tabs[leaf.active]?.kind === "lapse") return;
    if (this.zoomed === this.lapseZoom) this.zoomed = null;
    this.lapseZoom = null;
  }
  /** Zoom needs a second pane to hide, and its own pane still there. */
  private settleZoom(): void {
    if (this.leaves().length < 2 || !this.leaf(this.zoomed ?? "")) this.zoomed = null;
  }

  /** Splits a pane and focuses the new one (a fresh one, or one being moved here), after it or with `before` ahead of it. Whether it has the room is the caller's to ask first. */
  split(paneId: string, direction: Direction, newLeaf: PaneLeaf = { kind: "leaf", id: this.nextId(), project: null, tabs: [], active: 0 }, before = false): PaneLeaf {
    const parent = this.sameWaySplit(paneId, direction);
    const replace = (node: PaneNode): PaneNode => {
      if (node.kind === "leaf") {
        if (node.id !== paneId) return node;
        return { kind: "split", id: this.nextId(), direction, children: before ? [newLeaf, node] : [node, newLeaf], sizes: [1, 1] };
      }
      if (node === parent) {
        const at = node.children.findIndex((child) => child.id === paneId) + (before ? 0 : 1);
        const children = [...node.children.slice(0, at), newLeaf, ...node.children.slice(at)];
        return { ...node, children, sizes: children.map(() => 1) };
      }
      return { ...node, children: node.children.map(replace) };
    };
    this.tree = replace(this.tree);
    this.focus(newLeaf.id);
    return newLeaf;
  }

  /** Puts a tab last in a pane and shows it. */
  addTab(leaf: PaneLeaf, project: string | null, tab: PaneTab): void {
    leaf.project = project;
    leaf.tabs.push(tab);
    leaf.active = leaf.tabs.length - 1;
  }

  /** Brings a tab to the front of its pane, and the pane into focus. */
  showTab(leaf: PaneLeaf, index: number): void {
    leaf.active = index;
    this.focus(leaf.id);
  }

  /**
   * Puts a tab where tabs.ts place() says, or shows the one already open:
   * never into another project's pane. False when there is no room; then
   * nothing has changed. `splitWay` says how a pane could split, if it can.
   */
  placeTab(project: string, tab: PaneTab, splitWay: (paneId: string) => Direction | null): boolean {
    for (const leaf of this.leaves()) {
      const index = leaf.tabs.findIndex((other) => sameTab(tab, other));
      if (index >= 0) {
        this.showTab(leaf, index);
        return true;
      }
    }
    const where = place(this.leaves().map(leafView), this.focused, project, MAX_TABS, (id) => splitWay(id) !== null);
    if ("blocked" in where) return false;
    const leaf = "split" in where ? this.split(where.split, splitWay(where.split)!) : this.leaf(where.pane)!;
    this.addTab(leaf, project, tab);
    this.focus(leaf.id);
    return true;
  }

  /**
   * Where a project dropped on a pane opens. A tab already open stays where it
   * is, wherever the drop was. An empty pane takes it. An edge splits there. The
   * middle joins the project's own pane with room, else splits the way `splitWay`
   * says. Null when there is no room for that.
   */
  landing(project: string, tab: PaneTab, toId: string, zone: ProjectZone, canSplit: (paneId: string, direction: Direction) => boolean, splitWay: (paneId: string) => Direction | null): Landing | null {
    const open = this.leaves().find((leaf) => leaf.tabs.some((other) => sameTab(tab, other)));
    if (open) return { pane: open.id };
    const to = this.leaf(toId);
    if (!to) return null;
    if (to.project === null) return { pane: toId };
    if (zone === "center") {
      if (to.project === project && to.tabs.length < MAX_TABS) return { pane: toId };
      const way = splitWay(toId);
      return way && { split: toId, side: way === "row" ? "right" : "bottom" };
    }
    return canSplit(toId, zone === "left" || zone === "right" ? "row" : "column") ? { split: toId, side: zone } : null;
  }

  /** Opens a tab where landing() said, and focuses it. */
  openAt(project: string, tab: PaneTab, landing: Landing): void {
    const leaf = "pane" in landing ? this.leaf(landing.pane)!
      : this.split(landing.split, landing.side === "left" || landing.side === "right" ? "row" : "column", undefined, landing.side === "left" || landing.side === "top");
    const open = leaf.tabs.findIndex((other) => sameTab(tab, other));
    if (open >= 0) leaf.active = open;
    else this.addTab(leaf, project, tab);
    this.focus(leaf.id);
  }

  /** Takes a tab out, keeping the shown one where it was. Ending a file's view is the caller's. */
  removeTab(leaf: PaneLeaf, index: number): PaneTab | undefined {
    const [tab] = leaf.tabs.splice(index, 1);
    if (index < leaf.active || leaf.active >= leaf.tabs.length) leaf.active = Math.max(leaf.active - 1, 0);
    if (leaf.tabs.length === 0) leaf.project = null;
    return tab;
  }

  /** Takes the matching tabs out of every pane; emptied panes stay, empty. */
  removeTabs(matches: (tab: PaneTab) => boolean): PaneTab[] {
    const removed: PaneTab[] = [];
    for (const leaf of this.leaves())
      for (let i = leaf.tabs.length - 1; i >= 0; i--) {
        if (!matches(leaf.tabs[i]!)) continue;
        removed.push(this.removeTab(leaf, i)!);
      }
    return removed;
  }

  /**
   * Whether the panes are a grid the operator picked (applyGrid) and still that shape -- 1×1 too, once picked. A split
   * shaped like one but made by splitting, and a lone pane never picked, are not: they close as they always have.
   */
  isGrid(): boolean {
    return this.tree.grid === true && gridOf(this.tree) !== null;
  }

  /**
   * Lays the panes out as cols × rows, sizes even. The panes with tabs keep their order (reading order) and their
   * leaf objects, so nothing reopens; empty ones are dropped as needed, fresh empty ones fill the rest. False when
   * more panes have tabs than there are cells; then nothing has changed.
   */
  applyGrid(cols: number, rows: number): boolean {
    const cells = cols * rows;
    const panes = gridOf(this.tree)?.cells ?? this.leaves();
    const open = panes.filter((leaf) => leaf.tabs.length > 0).length;
    if (open > cells) return false;
    let spare = cells - open;
    const kept = panes.filter((leaf) => leaf.tabs.length > 0 || spare-- > 0);
    while (kept.length < cells) kept.push({ kind: "leaf", id: this.nextId(), project: null, tabs: [], active: 0 });
    // The mark goes on the new root only: a 1×1's leaf, grown into a cell, lets go of it.
    for (const leaf of kept) delete leaf.grid;
    this.tree = gridTree(kept, cols, rows, () => this.nextId());
    this.tree.grid = true;
    if (!kept.some((leaf) => leaf.id === this.focused)) this.focus(kept[0]!.id);
    this.settleZoom();
    return true;
  }

  /** Whether a pane closes now that its tabs are gone: any but the last one, and none in a grid. */
  emptied(leaf: PaneLeaf): boolean {
    return leaf.tabs.length === 0 && this.tree.kind !== "leaf" && !this.isGrid();
  }

  /**
   * Closes a pane. In a grid it stays, emptied, so the grid keeps its shape; else unlink() takes it out.
   * Undefined when nothing closed (the one remaining pane cannot be); else the tabs that went with it, and
   * the pane focus moved to if it had to -- in a grid the focused pane itself, now empty, so what it showed is let go.
   */
  closePane(paneId: string): { tabs: PaneTab[]; refocused?: PaneLeaf } | undefined {
    if (this.tree.kind === "leaf") return undefined;
    if (!this.isGrid()) return this.unlink(paneId);
    const leaf = this.leaf(paneId);
    const tabs = leaf?.tabs ?? [];
    if (leaf) Object.assign(leaf, { tabs: [], project: null, active: 0 });
    return leaf && leaf.id === this.focused ? { tabs, refocused: leaf } : { tabs };
  }

  /**
   * Removes a leaf. If that leaves its parent split with one child, the split
   * node is replaced by that remaining child -- this is what unwinds a 4-pane
   * layout back down to a single leaf with no special-cased "last pane" path.
   */
  private unlink(paneId: string): { tabs: PaneTab[]; refocused?: PaneLeaf } | undefined {
    const tabs = this.leaf(paneId)?.tabs ?? [];
    const remove = (node: PaneNode): PaneNode | null => {
      if (node.kind === "leaf") return node.id === paneId ? null : node;
      const children = node.children.map(remove).filter((child): child is PaneNode => child !== null);
      if (children.length === 1) return children[0]!;
      if (children.length === node.children.length) return { ...node, children };
      return { ...node, children, sizes: children.map(() => 1) };
    };
    const next = remove(this.tree);
    if (!next) return undefined;
    this.tree = next;
    this.settleZoom();
    if (this.focusedLeaf()) return { tabs };
    const refocused = this.leaves()[0]!;
    this.focus(refocused.id);
    return { tabs, refocused };
  }

  /**
   * A tab moved within its own pane to just before the tab at `to` (`to` = length: last). The tab on show stays on show.
   */
  reorderTab(leaf: PaneLeaf, from: number, to: number): void {
    const shown = leaf.tabs[leaf.active];
    const [tab] = leaf.tabs.splice(from, 1);
    if (!tab) return;
    leaf.tabs.splice(to > from ? to - 1 : to, 0, tab);
    if (shown) leaf.active = leaf.tabs.indexOf(shown);
  }

  /**
   * Lands a dragged tab: into `to` (last, when it is the same pane), or a new
   * pane split off at that edge. A pane it leaves empty closes. Returns where it landed.
   */
  moveTab(from: PaneLeaf, index: number, to: PaneLeaf, zone: Zone, tab: PaneTab, canSplit: (paneId: string, direction: Direction) => boolean): PaneLeaf {
    const project = from.project;
    this.removeTab(from, index);
    let landing = to;
    if (zone !== "center") {
      const direction = zone === "right" ? "row" : "column";
      if (canSplit(to.id, direction)) this.split(to.id, direction);
      landing = this.focusedLeaf()!;
    }
    this.addTab(landing, project, tab);
    if (from.tabs.length === 0 && from !== landing) this.closePane(from.id);
    this.focus(landing.id);
    return landing;
  }

  /** A pane can be picked up when there is another to drop it on, and none is zoomed over the rest. */
  canDragPane(): boolean {
    return this.zoomed === null && this.tree.kind !== "leaf";
  }

  /** Whether a dragged pane may land on another. `canSplit` is the room at that edge; the pane count does not change. */
  paneDropAllowed(paneId: string, toId: string, zone: Zone, canSplit: (paneId: string, direction: Direction) => boolean): boolean {
    if (!this.canDragPane() || paneId === toId || !this.leaf(paneId) || !this.leaf(toId)) return false;
    if (zone === "center") return true;
    const direction = zone === "right" ? "row" : "column";
    // Already right after it: the only change would be losing the split's sizes.
    const parent = this.sameWaySplit(toId, direction);
    if (parent?.children[parent.children.findIndex((child) => child.id === toId) + 1]?.id === paneId) return false;
    return canSplit(toId, direction);
  }

  /**
   * Lands a dragged pane: on another's middle the two change places, sizes
   * staying with the place; on its edge it moves there, as moveTab splits. The
   * leaf itself moves, tabs and all, so nothing is reopened and a file's overlay
   * finds it by id. False when not allowed; then nothing has changed.
   */
  dropPane(paneId: string, toId: string, zone: Zone, canSplit: (paneId: string, direction: Direction) => boolean): boolean {
    if (!this.paneDropAllowed(paneId, toId, zone, canSplit)) return false;
    const moved = this.leaf(paneId)!;
    if (zone === "center") {
      const other = this.leaf(toId)!;
      const swap = (node: PaneNode): PaneNode =>
        node.kind === "split" ? { ...node, children: node.children.map(swap) } : node === moved ? other : node === other ? moved : node;
      this.tree = swap(this.tree);
    } else {
      // unlink, never closePane: in a grid that empties the pane in place, and this one moves tabs and all.
      this.unlink(paneId);
      this.split(toId, zone === "right" ? "row" : "column", moved);
    }
    this.focus(paneId);
    return true;
  }

  /** Takes over a saved tree; new panes never reuse its ids. */
  restore(tree: PaneNode): void {
    this.tree = tree;
    this.lastId = highestPaneId(savable(tree));
    this.focused = this.leaves()[0]!.id;
    this.settleZoom();
  }
}
