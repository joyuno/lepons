import type { RepoRead } from "../shared/ipc.ts";

/** One reader reading one shared folder: the trail and badges are drawn per pair, not per request. */
export interface Pair { reader: string; source?: string; sourceNode: string; sourceLabel: string; target: string; inFlight: number; lastEnd: number }

const KEEP_MS = 2000;

export class Reads {
  private byKey = new Map<string, Pair>();
  /** In-flight request id -> its pair's key, so an end finds its pair. */
  private open = new Map<string, string>();

  /** Null for an end whose start was never seen. */
  apply(read: RepoRead, now: number): { pair: Pair; started: boolean } | null {
    if (read.phase === "end") {
      const key = this.open.get(read.id);
      const pair = key === undefined ? undefined : this.byKey.get(key);
      if (!pair) return null;
      this.open.delete(read.id);
      pair.inFlight = Math.max(0, pair.inFlight - 1);
      pair.lastEnd = now;
      return { pair, started: false };
    }
    const key = `${read.reader}\0${read.sourceNode}\0${read.sourceLabel}`;
    let pair = this.byKey.get(key);
    const started = !pair;
    if (!pair) {
      pair = { reader: read.reader, source: read.source, sourceNode: read.sourceNode, sourceLabel: read.sourceLabel, target: read.target, inFlight: 0, lastEnd: now };
      this.byKey.set(key, pair);
    }
    pair.target = read.target;
    pair.inFlight++;
    this.open.set(read.id, key);
    return { pair, started };
  }

  /** Removes and returns pairs idle for two seconds; a pair still reading never expires. */
  expire(now: number): Pair[] {
    const gone: Pair[] = [];
    for (const [key, pair] of this.byKey) {
      if (pair.inFlight > 0 || now - pair.lastEnd < KEEP_MS) continue;
      this.byKey.delete(key);
      gone.push(pair);
    }
    return gone;
  }

  pairs(): Pair[] {
    return [...this.byKey.values()];
  }
}

export interface Box { left: number; top: number; right: number; bottom: number }
type Pt = { x: number; y: number };

/** True when segment a-b stays out of every pane's interior (half a pixel of slack for rounding). */
function clear(a: Pt, b: Pt, panes: readonly Box[]): boolean {
  const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
  return panes.every((q) => x2 <= q.left + 0.5 || x1 >= q.right - 0.5 || y2 <= q.top + 0.5 || y1 >= q.bottom - 0.5);
}

/** Drops repeated points and the middle of any three in a line. */
function tidy(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1], r = out[out.length - 2];
    if (q && p.x === q.x && p.y === q.y) continue;
    if (q && r && ((r.x === q.x && q.x === p.x) || (r.y === q.y && q.y === p.y))) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

const overlaps = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1;
const middle = (a: number, b: number) => Math.round((a + b) / 2);

/** The middle of the free space above a pane's head: down from the nearest pane above it, or from the container's top (0). */
function headY(box: Box, panes: readonly Box[]): number {
  const above = panes.filter((q) => q.bottom <= box.top && overlaps(q.left, q.right, box.left, box.right)).map((q) => q.bottom);
  return middle(box.top, Math.max(0, ...above));
}

/**
 * Right-angle polyline through the gutters from `from` (source head) to `to` (reader head); null when none avoids every pane.
 * Every leg runs down the middle of the free space it is in, whatever the gaps are; `width` is the container's, for its right margin.
 */
export function gutterRoute(from: { box: Box; x: number }, to: { box: Box; x: number }, panes: readonly Box[], width: number): Array<{ x: number; y: number }> | null {
  // Heads sit at the top of a pane, so both ends ride the gutter above it (the outer margin for the top row).
  const start = { x: from.x, y: headY(from.box, panes) }, end = { x: to.x, y: headY(to.box, panes) };
  const tries: Pt[][] = [];
  if (start.y === end.y) tries.push([start, { x: end.x, y: start.y }, end]);
  // Or one vertical run down a column gutter.
  for (const x of columnGutters(panes, width)) tries.push([start, { x, y: start.y }, { x, y: end.y }, end]);
  return shortest(tries, panes);
}

/** Beside each pane edge, halfway to the pane facing it or to the container's edge (0 or `width`). */
function columnGutters(panes: readonly Box[], width: number): Set<number> {
  const facing = (q: Box, side: "left" | "right") => panes.filter((o) => overlaps(o.top, o.bottom, q.top, q.bottom)
    && (side === "left" ? o.right <= q.left : o.left >= q.right)).map((o) => (side === "left" ? o.right : o.left));
  return new Set(panes.flatMap((q) => [middle(q.left, Math.max(0, ...facing(q, "left"))), middle(q.right, Math.min(width, ...facing(q, "right")))]));
}

/** The shortest try clear of every pane, a bend counting 40px; null when none is. */
function shortest(tries: Pt[][], panes: readonly Box[]): Pt[] | null {
  let best: { pts: Pt[]; score: number } | null = null;
  for (const raw of tries) {
    const pts = tidy(raw.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })));
    let ok = true, len = 0, prev: Pt | undefined;
    for (const p of pts) {
      if (prev) {
        ok &&= clear(prev, p, panes);
        len += Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
      }
      prev = p;
    }
    const score = len + (pts.length - 2) * 40;
    if (ok && (!best || score < best.score)) best = { pts, score };
  }
  return best?.pts ?? null;
}

/** A side-panel row the trail can start from: its box, and where its name's text ends. */
export interface RailSpot { box: Box; textEnd: number }

/** What railStart needs, in the panel's coordinates (the side panel sits at negative x). */
export interface RailScene {
  /** False for a read with no folder of its own on the rail. */
  source: boolean;
  /** The folder read is the reader's own. */
  own: boolean;
  /** prefers-reduced-motion. */
  calm: boolean;
  /** The reading pane and its badge's middle; null when off screen. */
  reader: { box: Box; x: number } | null;
  panes: readonly Box[];
  width: number;
  /** body.railCollapsed. */
  collapsed: boolean;
  /** The folder's row, a worktree's project row, the PC's head row: each when rendered. */
  row?: RailSpot;
  project?: RailSpot;
  pc?: RailSpot;
  /** #workspaces' visible box: a row scrolled out starts at its edge. */
  list?: Box;
  /** #railToggle when on screen. */
  toggle?: Box;
  /** The window's left edge. */
  windowLeft: number;
}

/**
 * The trail for a read folder with no pane: from its side-panel row (else the folded project's or PC's, the list's edge
 * when scrolled out of it, the rail toggle when collapsed, the window's edge without one) along to the lane left of the
 * panes, then through the gutters to the reader's head. `lit` names the row that lights; null: badge only.
 */
export function railStart(scene: RailScene): { pts: Pt[]; lit?: "row" | "project" | "pc" } | null {
  const { reader, panes } = scene;
  if (!scene.source || scene.own || scene.calm || !reader || panes.length === 0) return null;
  const end = { x: reader.x, y: headY(reader.box, panes) };
  let start: Pt, lit: "row" | "project" | "pc" | undefined;
  if (scene.collapsed) {
    const toggle = scene.toggle;
    start = toggle ? { x: middle(toggle.left, toggle.right), y: middle(toggle.top, toggle.bottom) } : { x: scene.windowLeft, y: end.y };
  } else {
    lit = scene.row ? "row" : scene.project ? "project" : scene.pc ? "pc" : undefined;
    const at = lit && scene[lit];
    if (!at) return null;
    const y = middle(at.box.top, at.box.bottom);
    start = { x: at.textEnd + 10, y: scene.list ? Math.min(scene.list.bottom, Math.max(scene.list.top, y)) : y };
  }
  // Down the middle of the left margin, then into the panes along whichever gutter row reaches the reader's column gutter.
  const lane = middle(0, Math.min(...panes.map((q) => q.left)));
  const rows = new Set([end.y, ...panes.map((q) => headY(q, panes))]);
  // A collapsed rail's toggle in the title bar (macOS: above the panes, right of the window buttons) may also drop straight
  // down first, so the tail need not run left behind those buttons. Not when expanded or beside the panes: it would cross the rail.
  const drop = scene.collapsed && start.y < Math.min(...panes.map((q) => q.top));
  const tries: Pt[][] = [];
  for (const y of rows) for (const x of columnGutters(panes, scene.width)) {
    tries.push([start, { x: lane, y: start.y }, { x: lane, y }, { x, y }, { x, y: end.y }, end]);
    if (drop) tries.push([start, { x: start.x, y }, { x, y }, { x, y: end.y }, end]);
  }
  const pts = shortest(tries, panes);
  return pts && pts.length > 1 ? { pts, lit } : null;
}

/** How long the light tail takes to run a route of `length` pixels. */
export const tailMs = (length: number): number => Math.min(1200, 760 + length * 0.24);
