// The changes tab's diff, as data: parse git's unified diff, lay it out as one
// read-only document, and the small texts around it. No DOM, no CodeMirror.

export type DiffLine = { kind: "+" | "-" | " " | "@" | "\\"; old?: number; new?: number; text: string };
export interface DiffFile { path: string; from?: string; binary?: { before?: number; after?: number }; lines: DiffLine[]; total: number }

type Raw = { git: string; renameFrom?: string; renameTo?: string; minus?: string; plus?: string; binary: boolean; lines: DiffLine[]; total: number };

const statBin = /^ (.+?)\s+\|\s+Bin (\d+) -> (\d+) bytes$/;
const hunkHead = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
// git ends a ---/+++ name with a tab when the name holds a space.
const name = (s: string) => s.replace(/\t$/, "");

/** Splits `git diff --patch-with-stat` output into files. A file keeps its first
 *  `maxLines` lines; `total` counts them all. Binary sizes come from the stat. */
export function parseDiff(text: string, maxLines = 5000): DiffFile[] {
  const raws: Raw[] = [];
  const sizes = new Map<string, { before: number; after: number }>();
  let cur: Raw | undefined;
  let oldLeft = 0, newLeft = 0, oldNo = 0, newNo = 0;
  const push = (l: DiffLine) => {
    if (cur!.total++ < maxLines) cur!.lines.push(l);
  };
  for (const raw of text.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const c = line[0];
    if (cur && c === "\\" && cur.total > 0) { push({ kind: "\\", text: line.slice(1) }); continue; }
    if (oldLeft > 0 || newLeft > 0) {
      if (c === " " && oldLeft > 0 && newLeft > 0) { push({ kind: " ", old: oldNo++, new: newNo++, text: line.slice(1) }); oldLeft--; newLeft--; continue; }
      if (c === "-" && oldLeft > 0) { push({ kind: "-", old: oldNo++, text: line.slice(1) }); oldLeft--; continue; }
      if (c === "+" && newLeft > 0) { push({ kind: "+", new: newNo++, text: line.slice(1) }); newLeft--; continue; }
      oldLeft = newLeft = 0;   // a cut or broken hunk: read the line as a header
    }
    if (line.startsWith("diff --git ")) {
      cur = { git: line.slice(11), binary: false, lines: [], total: 0 };
      raws.push(cur);
      continue;
    }
    const h = cur && hunkHead.exec(line);
    if (h) {
      oldNo = Number(h[1]); oldLeft = Number(h[2] ?? 1);
      newNo = Number(h[3]); newLeft = Number(h[4] ?? 1);
      push({ kind: "@", text: line });
      continue;
    }
    const s = statBin.exec(line);
    if (s) { sizes.set(s[1]!.split(" => ").at(-1)!, { before: Number(s[2]), after: Number(s[3]) }); continue; }
    if (!cur || cur.total > 0) continue;
    if (line.startsWith("--- a/")) cur.minus = name(line.slice(6));
    else if (line.startsWith("+++ b/")) cur.plus = name(line.slice(6));
    else if (line.startsWith("rename from ")) cur.renameFrom = line.slice(12);
    else if (line.startsWith("rename to ")) cur.renameTo = line.slice(10);
    else if (line.startsWith("Binary files ") && line.endsWith(" differ")) cur.binary = true;
  }
  return raws.map((r) => {
    const f: DiffFile = { path: r.plus ?? r.minus ?? r.renameTo ?? gitPath(r.git), lines: r.lines, total: r.total };
    if (r.renameFrom !== undefined) f.from = r.renameFrom;
    if (r.binary) f.binary = { ...sizes.get(f.path) };
    return f;
  });
}

/** The name in `a/X b/X`; when the two differ, whatever follows the last ` b/`. */
function gitPath(rest: string): string {
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest.slice(2, half) === rest.slice(half + 3)) return rest.slice(half + 3);
  const i = rest.lastIndexOf(" b/");
  return i < 0 ? rest : rest.slice(i + 3);
}

export interface DiffWords { binary(before?: number, after?: number): string; folded: string; tooBig(total: number, shown: number): string; cut: string; notCommitted: string }
export type DiffRow = { kind: DiffLine["kind"] | "note"; old?: number; new?: number; path: string };
export type DiffHead = { line: number; path: string; label: string; dim: boolean };
/** rows[i] is doc line i + 1; a head sits above heads[k].line. */
export interface DiffDoc { text: string; rows: DiffRow[]; heads: DiffHead[] }

export function diffDocument(files: DiffFile[], o: { cut: boolean; excluded(path: string): boolean; folded: ReadonlySet<string>; words: DiffWords }): DiffDoc {
  const text: string[] = [], rows: DiffRow[] = [], heads: DiffHead[] = [];
  const note = (path: string, words: string) => { text.push(words); rows.push({ kind: "note", path }); };
  for (const f of files) {
    const dim = o.excluded(f.path);
    const label = (f.from !== undefined ? `${f.from} → ${f.path}` : f.path) + (dim ? ` ${o.words.notCommitted}` : "");
    heads.push({ line: rows.length + 1, path: f.path, label, dim });
    if (o.folded.has(f.path)) note(f.path, o.words.folded);
    else if (f.binary) note(f.path, o.words.binary(f.binary.before, f.binary.after));
    else if (!f.lines.length) note(f.path, "");   // a pure rename or an empty file: the head still needs a line
    else {
      for (const l of f.lines) {
        text.push(l.text);
        const row: DiffRow = { kind: l.kind, path: f.path };
        if (l.old !== undefined) row.old = l.old;
        if (l.new !== undefined) row.new = l.new;
        rows.push(row);
      }
      if (f.total > f.lines.length) note(f.path, o.words.tooBig(f.total, f.lines.length));
    }
  }
  if (o.cut) note("", o.words.cut);
  return { text: text.join("\n"), rows, heads };
}

/** Files git already has staged start checked, unless they look secret. */
export function initialChecks(files: ReadonlyArray<{ path: string; staged: boolean; secret: boolean }>): Set<string> {
  return new Set(files.filter((f) => f.staged && !f.secret).map((f) => f.path));
}

/** What a 💬 note puts into the AI's input: where, the line quoted, the note. */
export function memoText(path: string, row: DiffRow, line: string, memo: string, deletedLabel: string): string {
  const place = row.kind === "-" ? `${path}:${row.old} ${deletedLabel}` : `${path}:${row.new}`;
  return `${place}\n> ${row.kind} ${line}\n${memo}`;
}

/** A memo as it may be pasted: control characters out but the line break, so a quoted ESC[201~ cannot end a bracketed paste and a CR cannot press Enter. */
export function pasteSafe(text: string): string {
  return text.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, "");
}
