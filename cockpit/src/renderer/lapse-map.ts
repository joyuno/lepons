// The timelapse's map, as numbers: which box each folder and file gets, how many dots, which stripes. No DOM.
import type { LapseFile } from "../shared/timelapse.ts";

export interface Rect { x: number; y: number; w: number; h: number }
/** One file, or a folder's smallest ones together ("+N"), largest first. */
export interface MapTile extends Rect { files: LapseFile[] }
export interface MapGroup extends Rect {
  /** "" the folder itself. */
  folder: string;
  changed: number;
  total: number;
  tiles: MapTile[];
  /** Dots under the tiles for the files left alone; 0 when there is no room for them (the label has the count). */
  dots: number;
}
export interface LapseMap {
  groups: MapGroup[];
  /** Tracked files in folders where nothing changed, and where their dots start. */
  quiet: number;
  quietTop: number;
  /** How many untouched files one dot stands for. */
  perDot: number;
}

/** Dots are 4px, this far apart. */
export const DOT = 6;
/** A folder's label above its tiles, and the space round it. */
export const LABEL = 17;
const GAP = 8, GAP_BELOW = 6;
const MAX_TILES = 400;
// The least room a tile or a folder can still be read and pressed in, on average.
const TILE_AREA = 900, GROUP_AREA = 7000;

/** Lays items out by weight, largest first, in rows as near to squares as they come. */
export function squarify<T extends { w: number }>(items: readonly T[], box: Rect): Array<Rect & { it: T }> {
  const out: Array<Rect & { it: T }> = [];
  const all = [...items].sort((a, b) => b.w - a.w);
  let { x, y, w, h } = box;
  let left = all.reduce((n, i) => n + i.w, 0);
  for (let i = 0; i < all.length && w > 0.5 && h > 0.5;) {
    const k = (w * h) / left, side = Math.min(w, h), big = all[i]!.w * k;
    let n = 0, sum = 0, best = Infinity;
    while (i + n < all.length) {
      const small = all[i + n]!.w * k, s = sum + small;
      const worst = Math.max((side * side * big) / (s * s), (s * s) / (side * side * small));
      if (worst > best) break;
      best = worst;
      sum = s;
      n++;
    }
    const thick = sum / side;
    let at = 0;
    for (const it of all.slice(i, i + n)) {
      const long = (it.w * k) / thick;
      out.push(w >= h ? { it, x, y: y + at, w: thick, h: long } : { it, x: x + at, y, w: long, h: thick });
      at += long;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    left -= sum / k;
    i += n;
  }
  return out;
}

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const weigh = (files: readonly LapseFile[]): number =>
  Math.max(files.every((f) => f.binary) ? 7 : 6, Math.sqrt(files.reduce((n, f) => n + f.added + f.removed, 0)));

export function layoutMap(files: readonly LapseFile[], folders: Readonly<Record<string, number>>, width: number, height: number): LapseMap {
  const groups = new Map<string, { files: LapseFile[]; total: number }>();
  const counted = new Set<string>();
  const groupOf = (folder: string) => {
    let g = groups.get(folder);
    if (!g) groups.set(folder, (g = { files: [], total: counted.has(folder) ? 0 : folders[folder] ?? 0 }));
    counted.add(folder);
    return g;
  };
  for (const f of files) groupOf(folderOf(f.path)).files.push(f);
  for (const g of groups.values()) g.total = Math.max(g.total, g.files.length);   // a new folder, a deleted file

  // More folders than can be read: the ones side by side with the fewest changes each go into the folder above them,
  // all together, so what stays apart is of one kind.
  const most = Math.max(1, Math.floor((width * height) / GROUP_AREA));
  while (groups.size > most) {
    const above = new Map<string, { names: string[]; files: number }>();
    for (const [name, g] of groups) {
      if (!name) continue;
      const of = above.get(folderOf(name)) ?? { names: [], files: 0 };
      of.names.push(name);
      of.files += g.files.length;
      above.set(folderOf(name), of);
    }
    const [parent, { names }] = [...above].reduce((a, b) => (b[1].files / b[1].names.length < a[1].files / a[1].names.length ? b : a));
    const into = groupOf(parent);
    for (const name of names) {
      const from = groups.get(name)!;
      groups.delete(name);
      into.files.push(...from.files);
      into.total += from.total;
    }
  }

  const still = [...groups.values()].reduce((n, g) => n + g.total - g.files.length, 0);
  const quiet = Object.entries(folders).reduce((n, [folder, c]) => (counted.has(folder) ? n : n + c), 0);
  const perDot = Math.max(1, Math.ceil(((still + quiet) * DOT * DOT) / (width * height * 0.15)));
  const quietRows = Math.ceil(Math.ceil(quiet / perDot) / Math.max(1, Math.floor(width / DOT)));
  const quietTop = height - (quiet ? LABEL + 1 + quietRows * DOT : 0);

  // Past the tile limit, each folder's smallest files share one tile.
  const tileMost = Math.min(MAX_TILES, Math.max(1, Math.floor((width * height) / TILE_AREA)));
  const bySize = [...files].sort((a, b) => b.added + b.removed - a.added - a.removed);
  const own = new Set(files.length > tileMost ? bySize.slice(0, Math.max(0, tileMost - groups.size)) : files);
  const items = [...groups].map(([folder, g]) => {
    const rest = g.files.filter((f) => !own.has(f)).sort((a, b) => b.added + b.removed - a.added - a.removed);
    const tiles = [...g.files.filter((f) => own.has(f)).map((f) => [f]), ...(rest.length ? [rest] : [])].map((of) => ({ files: of, w: weigh(of) }));
    const sum = tiles.reduce((n, i) => n + i.w, 0);
    return { folder, g, tiles, w: sum + 30 + Math.min(sum, ((g.total - g.files.length) / perDot) * 0.2) };
  });
  return {
    quiet, quietTop, perDot,
    // Each folder keeps a gap at its right and below, so the last column's gap hangs over the edge.
    groups: squarify(items, { x: 0, y: 0, w: width + GAP, h: quietTop - 2 }).map(({ it, x, y, w, h }) => {
      const dots = Math.ceil((it.g.total - it.g.files.length) / perDot);
      const need = dots ? Math.ceil(dots / Math.max(1, Math.floor((w - GAP) / DOT))) * DOT + 3 : 0;
      const fits = need < (h - LABEL - GAP_BELOW) * 0.45;
      const tiles = squarify(it.tiles, { x, y: y + LABEL, w: w - GAP + 2, h: h - LABEL - GAP_BELOW - (fits ? need : 0) });
      return {
        folder: it.folder, changed: it.g.files.length, total: it.g.total, x, y, w: w - GAP + 2, h,
        dots: fits ? dots : 0,
        tiles: tiles.map((r) => ({ files: r.it.files, x: r.x, y: r.y, w: Math.max(1, r.w - 2), h: Math.max(1, r.h - 2) })),
      };
    }),
  };
}

/** How much of each of `rows` stretches of the file was added and removed, 0 to 1 together; a short file gets a row a line. */
export function stripes(file: Pick<LapseFile, "lines" | "marks">, rows: number): Array<[added: number, removed: number]> {
  const lines = Math.max(file.lines, file.marks.length ? 1 : 0);
  const out = Array.from({ length: Math.max(0, Math.min(Math.floor(rows), lines)) }, (): [number, number] => [0, 0]);
  const per = lines / out.length;
  for (const [line, count, sign] of file.marks) {
    // Removed lines past the file's end now show on its last line.
    const from = Math.min(Math.max(0, line - 1), lines - 1), to = Math.min(from + count, lines);
    for (let i = Math.floor(from / per); i < out.length && i * per < to; i++) {
      out[i]![sign === 1 ? 0 : 1] += (Math.min(to, (i + 1) * per) - Math.max(from, i * per)) / per;
    }
  }
  return out.map(([a, d]): [number, number] => (a + d > 1 ? [a / (a + d), d / (a + d)] : [a, d]));
}

/** The nearest tile in an arrow key's direction, one straight ahead before one to the side. */
export function nextTile(tiles: readonly Rect[], from: number, key: string): number | undefined {
  const at = tiles[from];
  if (!at) return undefined;
  const across = key === "ArrowLeft" || key === "ArrowRight", sign = key === "ArrowRight" || key === "ArrowDown" ? 1 : -1;
  let best: number | undefined, least = Infinity;
  tiles.forEach((r, i) => {
    const dx = r.x + r.w / 2 - at.x - at.w / 2, dy = r.y + r.h / 2 - at.y - at.h / 2;
    const ahead = (across ? dx : dy) * sign, aside = Math.abs(across ? dy : dx);
    if (i === from || ahead < 1) return;
    if (ahead + aside * 3 < least) { least = ahead + aside * 3; best = i; }
  });
  return best;
}
