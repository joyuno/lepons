export type LineRange =
  | { ok: true; text: string; from: number; to: number; total: number }
  | { ok: false; error: string };

/** Cuts a 1-based inclusive "from-to" or "from-" range out of a body. Lines split on \n only, so \r stays. */
export function lineRange(body: string, lines: string): LineRange {
  const m = /^(\d+)-(\d*)$/.exec(lines);
  const from = m ? Number(m[1]) : 0;
  const end = m && m[2] ? Number(m[2]) : Infinity;
  if (!m || from < 1 || end < from) return { ok: false, error: 'bad_lines: use "120-180" or "120-"' };
  const all = body.split("\n");
  // A trailing newline ends the last line; it does not start another.
  if (all[all.length - 1] === "") all.pop();
  const total = all.length;
  if (from > total) return { ok: false, error: `lines_out_of_range: file has ${total} lines` };
  const to = Math.min(end, total);
  return { ok: true, text: all.slice(from - 1, to).join("\n"), from, to, total };
}
