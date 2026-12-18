export type PictureShape = "bean" | "rounded square" | "tall capsule" | "wide horizontal pill" | "round soft blob" | "tall rounded square";

/** Folder under dist/ that holds pic-NN.webp. */
export const PICTURE_DIR = "bot-pics";

/** Index is n - 1. `top` is the percent of the image height where the body begins; everything above is the antenna. */
export const PICTURES: ReadonlyArray<{ n: number; shape: PictureShape; hue: number; top: number }> = [
  { n: 1, shape: "bean", hue: 191, top: 21 },
  { n: 2, shape: "rounded square", hue: 36, top: 21 },
  { n: 3, shape: "tall capsule", hue: 219, top: 19 },
  { n: 4, shape: "rounded square", hue: 11, top: 21 },
  { n: 5, shape: "wide horizontal pill", hue: 149, top: 33 },
  { n: 6, shape: "round soft blob", hue: 260, top: 21 },
  { n: 7, shape: "tall capsule", hue: 335, top: 18 },
  { n: 8, shape: "bean", hue: 212, top: 21 },
  { n: 9, shape: "tall rounded square", hue: 76, top: 18 },
  { n: 10, shape: "wide horizontal pill", hue: 36, top: 33 },
  { n: 11, shape: "round soft blob", hue: 285, top: 23 },
  { n: 12, shape: "rounded square", hue: 153, top: 21 },
  { n: 13, shape: "bean", hue: 29, top: 21 },
  { n: 14, shape: "tall capsule", hue: 2, top: 19 },
  { n: 15, shape: "round soft blob", hue: 45, top: 21 },
  { n: 16, shape: "tall rounded square", hue: 216, top: 21 },
  { n: 17, shape: "wide horizontal pill", hue: 177, top: 31 },
  { n: 18, shape: "rounded square", hue: 19, top: 21 },
  { n: 19, shape: "bean", hue: 235, top: 18 },
  { n: 20, shape: "tall capsule", hue: 22, top: 18 },
];

const PIC_RE = /^pic:(0[1-9]|1\d|20)(?::h([0-2]\d\d|3[0-5]\d))?$/;
const pad = (n: number, w: number) => String(n).padStart(w, "0");

export function pictureProblem(picture: string): string | undefined {
  return PIC_RE.test(picture) ? undefined : `bad_picture: ${picture}`;
}

/** The picture least like the ones in `worn` (what other bots wear). Bad entries are ignored. */
export function pickPicture(worn: readonly string[]): string {
  const used: { n: number; hue: number }[] = [];
  for (const w of worn) {
    const m = PIC_RE.exec(w);
    if (!m) continue;
    const n = Number(m[1]);
    used.push({ n, hue: m[2] !== undefined ? Number(m[2]) : PICTURES[n - 1]!.hue });
  }
  const count = (n: number) => used.filter((u) => u.n === n).length;
  const fewest = Math.min(...PICTURES.map((p) => count(p.n)));
  const pool = PICTURES.filter((p) => count(p.n) === fewest);
  const dist = (p: (typeof PICTURES)[number], u: { n: number; hue: number }) => {
    const d = Math.abs(p.hue - u.hue) % 360;
    return Math.min(d, 360 - d) / 180 + (p.shape === PICTURES[u.n - 1]!.shape ? 0 : 1);
  };
  const score = (p: (typeof PICTURES)[number]) => (used.length ? Math.min(...used.map((u) => dist(p, u))) : 0);
  let best = pool[0]!;
  for (const p of pool) if (score(p) > score(best)) best = p;
  if (fewest === 0) return `pic:${pad(best.n, 2)}`;
  // every picture is worn: take the least-worn shape (ties: lowest number) and recolour only the body
  const shapeUse = (p: (typeof PICTURES)[number]) => used.filter((u) => PICTURES[u.n - 1]!.shape === p.shape).length;
  best = pool.reduce((a, p) => (shapeUse(p) < shapeUse(a) ? p : a));
  const hues = used.map((u) => u.hue).sort((a, b) => a - b);
  let at = 0;
  let widest = -1;
  hues.forEach((h, i) => {
    const gap = (i + 1 < hues.length ? hues[i + 1]! : hues[0]! + 360) - h;
    if (gap > widest) { widest = gap; at = h; }
  });
  return `pic:${pad(best.n, 2)}:h${pad(Math.round(at + widest / 2) % 360, 3)}`;
}

/** `count` picks one after another, each added to `worn`. */
export function pickPictures(worn: readonly string[], count: number): string[] {
  const all = [...worn];
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const p = pickPicture(all);
    all.push(p);
    out.push(p);
  }
  return out;
}

/**
 * A bot's colour, from its picture's hue: the "hHHH" of "pic:NN:hHHH", else PICTURES[NN - 1].hue (picture 1's for a bad
 * one, as botPicture draws it). Saturation and lightness are the theme's: --bot-s / --bot-l (index.html), dark
 * hsl(h 75% 70%), light hsl(h 70% 28%), the phone's numbers.
 */
export function botColor(picture: string): string {
  const m = PIC_RE.exec(picture);
  const hue = m?.[2] !== undefined ? Number(m[2]) : PICTURES[m ? Number(m[1]) - 1 : 0]!.hue;
  return `hsl(${hue} var(--bot-s) var(--bot-l))`;
}

export function pictureLook(picture: string): { file: string; hueRotate: number; top: number } | undefined {
  const m = PIC_RE.exec(picture);
  if (!m) return undefined;
  const p = PICTURES[Number(m[1]) - 1]!;
  return {
    file: `${PICTURE_DIR}/pic-${m[1]}.webp`,
    hueRotate: m[2] === undefined ? 0 : (Number(m[2]) - p.hue + 360) % 360,
    top: p.top,
  };
}
