// Copied from cockpit/src/agent/bots.ts (handleMatches, normalHandle): the phone cannot import cockpit code. Keep both in step.
const CHO = [..."ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"];
const JUNG = [..."ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"];
const JONG = ["", ..."ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"];

const isSyllable = (c: string) => c >= "가" && c <= "힣";
const initial = (c: string) => CHO[Math.floor((c.charCodeAt(0) - 0xac00) / 588)];

/** A handle as the PC reads it: trimmed, one leading @ off, lower case. */
export function normalHandle(raw: string): string {
  const t = raw.trim();
  return (t.startsWith("@") ? t.slice(1) : t).toLowerCase();
}

function toJamo(s: string): string {
  let out = "";
  for (const c of s) {
    if (!isSyllable(c)) { out += c; continue; }
    const i = c.charCodeAt(0) - 0xac00;
    out += initial(c)! + JUNG[Math.floor((i % 588) / 28)]! + JONG[i % 28]!;
  }
  return out;
}

/** Prefix match on a handle or name: plain characters, 초성 (ㅇㅊ), or both mixed (아ㅊ); a half-typed last syllable still matches. */
export function handleMatches(query: string, handle: string): boolean {
  const qc = [...normalHandle(query)];
  const hc = [...handle];
  if (qc.length <= hc.length && qc.every((c, i) => { const h = hc[i]!; return CHO.includes(c) && isSyllable(h) ? initial(h) === c : h === c; })) return true;
  return toJamo(handle).startsWith(toJamo(normalHandle(query)));
}

/** Each syllable as its initial consonant; other characters as they are. */
export const choseong = (text: string): string => [...text].map((c) => (isSyllable(c) ? initial(c)! : c)).join("");

/**
 * The @ rows for the bots with a handle whose handle (first) or name (spaces out) `typed` begins, as the PC's list: the
 * chief first, paused ones last. Each row: the picture, `@handle` and the name, never the role. A typed path is files only.
 */
export function botMentions(bots: ReadonlyArray<{ name: string; handle?: string; picture?: string; paused?: boolean; chief?: true }>, typed: string, text: string): Array<{ insert: string; label: string; detail: string; bot: { picture?: string; paused?: true } }> {
  if (typed.includes("/")) return [];
  const head = text.slice(0, text.length - typed.length);
  return bots
    .flatMap((b) => {
      if (!b.handle) return [];
      const rank = handleMatches(typed, b.handle) ? 0 : handleMatches(typed, b.name.replace(/\s+/g, "").toLowerCase()) ? 1 : -1;
      return rank < 0 ? [] : [{ b: b as typeof b & { handle: string }, key: (b.paused ? 4 : 0) + (b.chief ? 0 : 2) + rank }];
    })
    // The chief first, then a handle match before a name match; paused ones after all of these.
    .sort((x, y) => x.key - y.key)
    .map(({ b }) => ({
      insert: `${head}${b.handle} `,
      label: `@${b.handle}`,
      detail: b.name,
      bot: { ...(b.picture ? { picture: b.picture } : {}), ...(b.paused ? { paused: true as const } : {}) },
    }));
}

/**
 * `text` in pieces, each "@handle" that calls a bot its own piece, as the PC reads a call (cockpit/src/agent/bot-collab.ts
 * mentionsIn): after a start, space or punctuation; a word takes the longest handle it begins with. Only the "@handle" is the piece.
 */
export function mentionRuns(text: string, handles: readonly string[]): Array<{ text: string; handle?: string }> {
  const lower = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const out: Array<{ text: string; handle?: string }> = [];
  let at = 0;
  for (const m of text.matchAll(/(^|[^\p{L}\p{N}_@.])@([\p{L}\p{N}_]+)/gu)) {
    const word = lower(m[2]!);
    const handle = handles.filter((h) => h && word.startsWith(lower(h))).sort((a, b) => b.length - a.length)[0];
    if (!handle) continue;
    const start = m.index! + m[1]!.length;
    if (start > at) out.push({ text: text.slice(at, start) });
    out.push({ text: text.slice(start, start + 1 + handle.length), handle });
    at = start + 1 + handle.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
