import type { LapseDiff, LapseFile, Timelapse, TimelapseResult } from "../shared/timelapse.ts";
import { formatDate, t } from "../i18n/i18n.ts";
import { parseDiff } from "./git-changes.ts";
import { createDiffView, type DiffView } from "./git-diff-view.ts";
import { attachHover } from "./hover.ts";
import { DOT, LABEL, type LapseMap, type MapTile, layoutMap, nextTile, stripes } from "./lapse-map.ts";
import { lucideIcon } from "./lucide.ts";
import { renderAnswer } from "./markdown.ts";
import { stillWanted } from "./motion.ts";

/**
 * A folder's timelapse tab: a map of every file the AI changed since its person last wrote, a slider that replays
 * the order, and beside them what waits on the person, the AI's last words, its pictures and what failed; a file
 * pressed shows its changes there. It draws only while it is on screen (index.html takes `.lapse` out of the layout
 * in a hidden tab, so its size says so), and never reads by itself.
 */
export interface LapseDeps {
  diff(path: string): Promise<LapseDiff>;
  /** A data URL; undefined once it is gone. */
  shot(id: string): Promise<string | undefined>;
  /** What the AI asks and waits on, now. */
  turn(): string | undefined;
  toQuestion(): void;
  toAnswer(): void;
  reload(): void;
  focus(): void;
  openFile(path: string): void;
}
export type LapseShown = Timelapse | "loading" | Extract<TimelapseResult, { ok: false }>["reason"];
export interface LapseView { element: HTMLElement; show(what: LapseShown): void; destroy(): void }

/** The slider's steps, whatever the length of the work: an arrow key is half a percent. */
const STEPS = 200;
const ARRIVE = 1600, REPLAY = 14_000;
const FEW_SHOTS = 6;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", ...children: Array<string | Node>): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...children);
  return e;
}
function button(cls: string, label: Array<string | Node>, run: () => void): HTMLButtonElement {
  const b = el("button", cls, ...label);
  b.type = "button";
  b.addEventListener("click", run);
  return b;
}
const spinner = () => {
  const s = el("span", "lamp");
  s.dataset.glyph = "spinner";
  return s;
};
const num = (n: number) => n.toLocaleString("en-US");
/** "+12 −3", a side with none left out. */
const plusMinus = (f: { added: number; removed: number }): Array<string | Node> => [
  ...(f.added ? [el("span", "lapseAdd", `+${num(f.added)}`)] : []), ...(f.added && f.removed ? [" "] : []),
  ...(f.removed ? [el("span", "lapseDel", `−${num(f.removed)}`)] : []),
];
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** A file's name on up to three lines, broken after - or before a dot; null when a piece is wider than the tile. */
function wrapName(name: string, width: number, measure: (s: string) => number): string[] | null {
  const lines = [""];
  for (const part of name.split(/(?<=-)|(?=\.)/)) {
    if (measure(part) > width) return null;
    if (measure(lines.at(-1)! + part) <= width) lines[lines.length - 1] += part;
    else lines.push(part);
  }
  return lines.length < 4 ? lines : null;
}

/** The canvas at its size on screen, drawn in CSS pixels. */
function pen(canvas: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D {
  const d = devicePixelRatio || 1;
  canvas.width = Math.round(w * d);
  canvas.height = Math.round(h * d);
  const c = canvas.getContext("2d")!;
  c.scale(d, d);
  return c;
}

export function createLapseView(deps: LapseDeps): LapseView {
  let lapse: Timelapse | undefined;
  let state: Exclude<LapseShown, Timelapse> | null = "loading";   // what came last, when it was no timelapse
  let arrived = false;                  // the map has filled in once for this work
  let picked: LapseFile | null = null;  // the file whose changes are open
  let many: LapseFile[] | null = null;  // the files of a "+N" tile, listed
  let visible = false, stale = true, dead = false;
  let playing = 0;                      // the frame asked for, while the slider moves by itself
  let drawn = "", homeKey = "", diffKey = "";
  let allShots = false;
  let tiles: Array<{ tile: MapTile; box: HTMLButtonElement; state: string }> = [];
  let resizing: ReturnType<typeof setTimeout> | undefined;
  let diff: DiffView | undefined;
  let viewer: HTMLDialogElement | undefined;
  const pictures = new Map<string, Promise<string | undefined>>();

  const element = el("div", "lapse");
  element.setAttribute("role", "region");
  element.setAttribute("aria-label", t("lapse.tab"));
  const notice = el("div", "paneNotice bad");
  notice.setAttribute("role", "status");
  const message = el("div", "paneMessage");
  const body = el("div", "lapseBody");
  const left = el("div", "lapseLeft");
  const sum = el("div", "lapseSum");
  const map = el("div", "lapseMap");
  map.setAttribute("role", "group");
  map.setAttribute("aria-label", t("lapse.map"));
  const name = el("div", "lapseName");
  const time = el("div", "lapseTime");
  const playButton = button("lapsePlay", [lucideIcon("play")], () => {
    if (playing) return stop();
    play(REPLAY, Number(range.value) < STEPS ? Number(range.value) : 0);
  });
  const track = el("div", "lapseTrack");
  const ticks = el("canvas");
  const range = el("input");
  range.type = "range";
  range.max = String(STEPS);
  range.value = String(STEPS);
  range.setAttribute("aria-label", t("lapse.time"));
  const clock = el("div", "lapseClock");
  track.append(ticks, range);
  attachHover(ticks, () => (lapse?.commits.length ? t("lapse.commits", { n: lapse.commits.length }) : ""));
  time.append(playButton, track, clock);
  left.append(sum, map, name, time);
  const side = el("div", "lapseSide");
  const home = el("div", "lapseHome");
  const file = el("div", "lapseFile");
  const fileHead = el("div", "lapseFileHead");
  const fileBody = el("div", "lapseFileBody");
  file.append(fileHead, fileBody);
  side.append(home, file);
  body.append(left, side);
  element.append(notice, body, message);
  element.addEventListener("pointerdown", () => deps.focus());

  // --- Time. ---

  const spansDays = (l: Timelapse) => new Date(l.from).toDateString() !== new Date(l.to).toDateString();
  const clockAt = (at: number) => formatDate(at, {
    ...(lapse && spansDays(lapse) ? { month: "numeric", day: "numeric" } : {}), hour: "numeric", minute: "2-digit",
  });

  function stop(): void {
    cancelAnimationFrame(playing);
    playing = 0;
    syncPlay();
  }
  function syncPlay(): void {
    const label = t(playing ? "lapse.pause" : "lapse.play");
    if (playButton.getAttribute("aria-label") === label) return;
    playButton.setAttribute("aria-label", label);
    playButton.replaceChildren(lucideIcon(playing ? "pause" : "play"));
  }
  attachHover(playButton, () => t(playing ? "lapse.pause" : "lapse.play"));

  function play(ms: number, from: number): void {
    cancelAnimationFrame(playing);
    const start = performance.now() - (from / STEPS) * ms;
    const step = (now: number) => {
      const done = Math.min(1, Math.max(0, (now - start) / ms));
      range.value = String(Math.round(done * STEPS));
      mark();
      if (done < 1) playing = requestAnimationFrame(step);
      else stop();
    };
    playing = requestAnimationFrame(step);
    syncPlay();
  }
  function toEnd(): void {
    stop();
    range.value = String(STEPS);
    mark();
  }
  range.addEventListener("input", () => { stop(); mark(); });

  /** The map as it was at the slider's time: a tile lit once its file was first changed, brighter just after a change. */
  function mark(): void {
    if (!lapse) return;
    const end = Number(range.value) === STEPS;
    const span = lapse.to - lapse.from;
    const at = end ? Infinity : lapse.from + (span * Number(range.value)) / STEPS;
    for (const one of tiles) {
      const files = one.tile.files;
      const on = files.some((f) => f.times[0]! <= at);
      const hot = !end && files.some((f) => f.times.some((x) => x <= at && x > at - span * 0.03));
      const open = picked ? files.some((f) => f.path === picked!.path) : many !== null && files.length > 1 && many.includes(files[0]!);
      const next = `${on ? "" : " off"}${hot ? " hot" : ""}${open ? " open" : ""}`;
      if (next === one.state) continue;
      one.state = next;
      for (const c of ["off", "hot", "open"]) one.box.classList.toggle(c, next.includes(c));
      if (open) one.box.setAttribute("aria-current", "true"); else one.box.removeAttribute("aria-current");
    }
    const n = end ? lapse.files.length : lapse.files.filter((f) => f.times[0]! <= at).length;
    const clockText = clockAt(end ? lapse.to : at), count = t("lapse.files", { n: num(n) });
    clock.replaceChildren(el("b", "", clockText), count);
    range.setAttribute("aria-valuetext", `${clockText}, ${count}`);
  }

  // --- The map. ---

  const color = (name: string) => getComputedStyle(element).getPropertyValue(name).trim();

  function drawSum(l: Timelapse, perDot: number): void {
    const key = (cls: string, text: string) => el("span", "", el("i", `lapseKey ${cls}`), text);
    const total = { added: 0, removed: 0 }, of = { new: 0, changed: 0, deleted: 0 };
    for (const f of l.files) { total.added += f.added; total.removed += f.removed; of[f.kind]++; }
    const again = button("paneBtn", [state === "loading" ? spinner() : lucideIcon("rotateCw")], () => deps.reload());
    again.disabled = state === "loading";
    again.setAttribute("aria-label", t("compare.refresh"));
    attachHover(again, () => t("compare.refresh"));
    const had = sum.contains(document.activeElement);
    sum.replaceChildren(
      el("b", "", t("lapse.files", { n: num(l.files.length) })),
      ...(["new", "changed", "deleted"] as const).filter((k) => of[k]).map((k) => key(k, `${t(`lapse.kind.${k}`)} ${num(of[k])}`)),
      ...(l.files.length && Object.keys(l.folders).length ? [key("same", perDot > 1 ? t("lapse.sameMany", { n: num(perDot) }) : t("lapse.same"))] : []),
      el("span", "", ...plusMinus(total)),
      again,
      ...(l.cut ? [el("p", "", t("lapse.cut"))] : []),
      ...(l.git ? [] : [el("p", "", t("lapse.noGit"))]),
    );
    if (had && !again.disabled) again.focus();
  }

  const say = (files: readonly LapseFile[] | null) => {
    const f = files?.[0];
    name.replaceChildren(...(!f ? [] : files!.length > 1 ? [t("lapse.others", { n: num(files!.length) })] : [`${f.path}  `, ...plusMinus(f)]));
  };
  const sayOpen = () => say(picked ? [picked] : null);

  function drawMap(): void {
    if (!lapse) return;
    const l = lapse;
    const W = map.clientWidth;
    if (!W) return;   // a narrow pane reading a file: drawn when it is back
    // A few files on a large pane stay tiles, not walls; stacked, this is the map's height (index.html).
    map.style.setProperty("--lapseMap", `${Math.round(Math.max(240, 110 + (Math.min(400, l.files.length) * 20_000) / W))}px`);
    map.style.setProperty("--lapseMapStacked", `${Math.round(Math.min(680, Math.max(240, 130 + (l.files.length * 1500) / W)))}px`);
    const H = map.clientHeight;
    drawn = `${W}x${H}`;
    const focused = tiles.find((o) => o.box === document.activeElement)?.tile.files[0]?.path;
    const plan: LapseMap = l.files.length ? layoutMap(l.files, l.folders, W, H) : { groups: [], quiet: 0, quietTop: H, perDot: 1 };
    drawSum(l, plan.perDot);
    const canvas = el("canvas");
    const c = pen(canvas, W, H);
    c.fillStyle = color("--idle");
    const dots = (n: number, x: number, y: number, w: number) => {
      const across = Math.max(1, Math.floor(w / DOT));
      for (let i = 0; i < n; i++) c.fillRect(x + (i % across) * DOT, y + Math.floor(i / across) * DOT, 4, 4);
    };
    const add = color("--go"), del = color("--stop"), mono = color("--mono"), sans = color("--sans");
    const ruler = document.createElement("canvas").getContext("2d")!;
    const measure = (s: string) => ruler.measureText(s).width;
    const parts: HTMLElement[] = [];
    tiles = [];
    for (const g of plan.groups) {
      const count = ` ${num(g.changed)}${Object.keys(l.folders).length ? `/${num(g.total)}` : ""}`;
      ruler.font = `600 11.5px ${sans}`;
      // As much of the path's end as fits, its last folder at least; the count goes before that does.
      const steps = g.folder.split("/"), last = steps.pop() || t("lapse.root");
      const fits = (s: string) => measure(s) + 4 < g.w;
      while (steps.length && !fits([...steps, last].join("/") + count)) steps.shift();
      const label = el("div", "lapseFolder", steps.map((s) => `${s}/`).join(""), el("b", "", last), ...(fits(last + count) ? [count] : []));
      label.style.cssText = `left:${g.x}px;top:${g.y}px;width:${g.w}px`;
      attachHover(label, () => `${g.folder || t("lapse.root")}${count}`);
      parts.push(label);
      ruler.font = `11px ${mono}`;
      for (const tile of g.tiles) {
        const box = tileBox(tile, measure, add, del);
        parts.push(box);
        tiles.push({ tile, box, state: "" });
      }
      if (g.dots) dots(g.dots, g.x, g.y + g.h - 6 - Math.ceil(g.dots / Math.max(1, Math.floor((g.w - 2) / DOT))) * DOT + 3, g.w - 2);
    }
    if (plan.quiet) {
      const label = el("div", "lapseFolder", t("lapse.rest", { n: num(plan.quiet) }));
      label.style.cssText = `left:0;top:${plan.quietTop}px;max-width:100%`;
      parts.push(label);
      dots(Math.ceil(plan.quiet / plan.perDot), 0, plan.quietTop + LABEL + 1, W);
    }
    map.replaceChildren(canvas, ...parts, ...(l.files.length ? [] : [el("p", "lapseNone", t("changes.none"))]));
    // One tab stop for the whole map; the arrow keys go from tile to tile.
    const stopAt = Math.max(0, tiles.findIndex((o) => o.tile.files[0]!.path === focused));
    tiles.forEach((o, i) => { o.box.tabIndex = i === stopAt ? 0 : -1; });
    if (focused !== undefined) tiles[stopAt]?.box.focus({ preventScroll: true });
    drawTicks(l);
    mark();
  }

  function tileBox(tile: MapTile, measure: (s: string) => number, add: string, del: string): HTMLButtonElement {
    const f = tile.files[0]!, alone = tile.files.length === 1;
    const box = button(`lapseTile ${alone ? f.kind : "many"}`, [], () => (alone ? pick(f, null) : list(tile.files)));
    box.style.cssText = `left:${tile.x}px;top:${tile.y}px;width:${tile.w}px;height:${tile.h}px`;
    box.setAttribute("aria-label", alone
      ? [f.path, t(`lapse.kind.${f.kind}`), el("span", "", ...plusMinus(f)).textContent].filter(Boolean).join(", ")
      : t("lapse.others", { n: num(tile.files.length) }));
    if (!alone) {
      const text = `+${num(tile.files.length)}`;
      if (measure(text) + 4 < tile.w && tile.h > 14) box.append(el("span", "lapseMore", text));
      return box;
    }
    const full = baseName(f.path), stem = full.replace(/(?<=.)(\.test)?\.\w+$/, "$1");
    const lines = [full, stem].map((n) => wrapName(n, tile.w - 10, measure)).find((n) => n && n.length * 13 + 5 < tile.h) ?? [];
    if (lines.length) box.append(el("span", "lapseTileName", lines.join("\n")));
    const top = lines.length ? lines.length * 13 + 6 : 4, wide = tile.w - 10;
    const rows = stripes(f, Math.floor((tile.h - top - 3) / 3));
    if (wide < 4 || !rows.some(([a, d]) => a + d > 0)) return box;
    const canvas = el("canvas");
    canvas.style.cssText = `width:${tile.w}px;height:${tile.h}px`;
    const c = pen(canvas, tile.w, tile.h);
    c.globalAlpha = 0.5;
    rows.forEach(([a, d], i) => {
      // A single line of a long file still shows.
      const dw = d && Math.max(2, d * wide), aw = a && Math.max(2, a * wide);
      c.fillStyle = del;
      if (dw) c.fillRect(5, top + i * 3, dw, 1.6);
      c.fillStyle = add;
      if (aw) c.fillRect(5 + dw, top + i * 3, Math.min(aw, wide - dw), 1.6);
    });
    box.append(canvas);
    return box;
  }

  const tileOf = (target: EventTarget | null) => tiles.find((o) => o.box === target || o.box.contains(target as Node));
  map.addEventListener("pointerover", (e) => { const o = tileOf(e.target); if (o) say(o.tile.files); else sayOpen(); });
  map.addEventListener("pointerleave", sayOpen);
  map.addEventListener("focusin", (e) => {
    const o = tileOf(e.target);
    if (!o) return;
    for (const x of tiles) x.box.tabIndex = x === o ? 0 : -1;
    say(o.tile.files);
  });
  map.addEventListener("focusout", sayOpen);
  map.addEventListener("keydown", (e) => {
    if (!e.key.startsWith("Arrow") || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const o = tileOf(e.target);
    if (!o) return;
    e.preventDefault();
    const to = nextTile(tiles.map((x) => x.tile), tiles.indexOf(o), e.key);
    if (to !== undefined) tiles[to]!.box.focus();
  });

  /** The commits, as bars over the slider. */
  function drawTicks(l: Timelapse): void {
    const w = ticks.clientWidth, h = ticks.clientHeight;
    if (!w) return;
    const c = pen(ticks, w, h), n = Math.max(1, Math.min(66, Math.floor(w / 5))), bins = new Array<number>(n).fill(0);
    for (const at of l.commits) bins[Math.min(n - 1, Math.max(0, Math.floor(((at - l.from) / Math.max(1, l.to - l.from)) * n)))]!++;
    const most = Math.max(...bins);
    c.fillStyle = color("--idle");
    bins.forEach((b, i) => { if (b) c.fillRect((i / n) * w, h - 2 - (b / most) * (h - 3), Math.max(1.5, w / n - 2), 2 + (b / most) * (h - 3)); });
  }

  // --- Beside it: what happened, or one file. ---

  function drawHome(l: Timelapse): void {
    const turn = deps.turn();
    const key = JSON.stringify([l.from, turn, l.said, l.shots, l.failures, allShots]);
    if (key === homeKey) return;
    homeKey = key;
    const wasOpen = home.querySelector("details")?.open ?? false;
    const parts: HTMLElement[] = [];
    if (turn !== undefined) {
      parts.push(el("h2", "lapseTurnHead", t("lapse.turn")), el("div", "lapseTurn", el("p", "", turn), button("lapseLink", [t("lapse.toQuestion")], () => deps.toQuestion())));
    }
    if (l.said) {
      const said = el("div", "chatAnswer");
      said.innerHTML = renderAnswer(l.said);
      // Only its words here: the links and pictures work in the conversation.
      for (const a of said.querySelectorAll("a")) a.replaceWith(...a.childNodes);
      parts.push(el("h2", "", t("lapse.said")), said, button("lapseLink", [t("lapse.toAnswer")], () => deps.toAnswer()));
    }
    if (l.shots.length) {
      const grid = el("div", "lapseShots");
      // The newest: the last pictures are of the finished thing.
      for (const s of allShots ? l.shots : l.shots.slice(-FEW_SHOTS)) grid.append(shotButton(s));
      parts.push(el("h2", "", `${t("lapse.shots")} ${num(l.shots.length)}`), grid);
      if (!allShots && l.shots.length > FEW_SHOTS) {
        parts.push(button("lapseLink", [t("lapse.allShots")], () => { allShots = true; drawHome(l); home.querySelector<HTMLElement>(".lapseShots button")?.focus({ preventScroll: true }); }));
      }
    }
    if (l.failures.length) {
      const rows = l.failures.map((f) => el("li", "", el("time", "", clockAt(f.at)), el("span", "", f.what), el("small", "", f.why)));
      const details = el("details", "", el("summary", "", `${t("lapse.failures")} ${num(l.failures.length)}`), el("ul", "", ...rows));
      details.open = wasOpen;
      parts.push(details);
    }
    const at = side.scrollTop;
    home.replaceChildren(...parts);
    side.scrollTop = at;
  }

  function shotButton(s: Timelapse["shots"][number]): HTMLButtonElement {
    const label = t("lapse.shot", { time: clockAt(s.at) });
    const image = el("img");
    image.alt = "";
    image.decoding = "async";
    const b = button("", [image], () => view(image.src, label));
    b.setAttribute("aria-label", label);
    b.disabled = true;
    // The time too: an id may stand for another picture after the next read.
    const key = `${s.id}\n${s.at}`;
    let picture = pictures.get(key);
    if (!picture) pictures.set(key, (picture = deps.shot(s.id).catch(() => undefined)));
    void picture.then((url) => {
      if (url) { image.src = url; b.disabled = false; }
      else { pictures.delete(key); homeKey = ""; b.replaceChildren(lucideIcon("image")); }
    });
    return b;
  }

  /** One picture, large: the chat's own photo dialog. */
  function view(src: string, label: string): void {
    if (!viewer) {
      viewer = el("dialog", "chatPhotoView");
      const close = button("paneBtn chatPhotoClose", [lucideIcon("x")], () => viewer!.close());
      close.setAttribute("aria-label", t("common.close"));
      viewer.addEventListener("click", (e) => { if (e.target === viewer) viewer!.close(); });
      viewer.append(close, el("img"));
      document.body.append(viewer);
    }
    viewer.setAttribute("aria-label", label);
    const image = viewer.querySelector("img")!;
    image.src = src;
    image.alt = label;
    viewer.showModal();
  }

  /** Shows the open file, the open list, or neither. */
  function drawSide(): void {
    const reading = picked !== null || many !== null;
    element.classList.toggle("reading", reading);
    element.classList.toggle("mapOnly", !reading && !home.childElementCount);
    home.hidden = reading;
    file.hidden = !reading;
    if (!reading) return void (diffKey = "");
    const back = button("lapseBack", [lucideIcon("arrowLeft"), t("lapse.back")], goBack);
    const had = fileHead.contains(document.activeElement);
    if (picked) {
      const f = picked;
      const about: Array<string | Node> = [t(`lapse.kind.${f.kind}`)];
      if (f.added || f.removed) about.push(" · ", ...plusMinus(f));
      about.push(" · ", f.times.length > 1 ? t("lapse.since", { time: clockAt(f.times[0]!), n: f.times.length }) : clockAt(f.times[0]!));
      if (f.gitOnly) about.push(` · ${t("lapse.gitOnly")}`);
      const row = el("div", "lapseFileActs", back);
      if (f.kind !== "deleted") row.append(button("lapseBack", [lucideIcon("fileText"), t("lapse.open")], () => deps.openFile(f.path)));
      fileHead.replaceChildren(row, el("b", "", f.path), el("span", "", ...about));
      void readDiff(f);
    } else {
      diffKey = "";
      fileHead.replaceChildren(el("div", "lapseFileActs", back), el("strong", "", t("lapse.others", { n: num(many!.length) })));
      fileBody.replaceChildren(el("div", "lapseList", ...many!.map((f) => {
        const b = button("lapseRow", [el("span", "", f.path), el("span", "", ...plusMinus(f))], () => pick(f, many));
        b.dataset.path = f.path;
        return b;
      })));
    }
    if (had) back.focus();
  }

  async function readDiff(f: LapseFile): Promise<void> {
    const key = [f.path, f.added, f.removed, f.times.at(-1)].join("\n");
    if (key === diffKey) return;
    const other = diffKey.split("\n")[0] !== f.path;
    diffKey = key;
    const note = (text: string | Node) => fileBody.replaceChildren(el("p", "lapseNote", text));
    if (f.secret) return note(t("lapse.secret"));
    if (other) note(spinner());
    const got = await deps.diff(f.path).catch((): LapseDiff => ({ ok: false, reason: "failed" }));
    if (dead || key !== diffKey) return;
    if (!got.ok) return note(t(`lapse.${got.reason}`));
    const files = parseDiff(got.diff);
    if (!files.length) return note(t("lapse.unchanged"));
    diff ??= createDiffView({ memo() {}, canMemo: () => false, toggleFold() {} }, {
      binary: (before, after) => (before === undefined && after === undefined ? t("lapse.binary") : t("changes.binary", { before: before ?? "?", after: after ?? "?" })),
      folded: "",
      tooBig: (total, shown) => t("changes.tooBig", { total, shown }),
      cut: t("changes.cut"),
      notCommitted: "",
      memo: "",
      memoPlaceholder: "",
      deleted: "",
    });
    fileBody.replaceChildren(diff.element);
    diff.show(files, { cut: got.cut === true, excluded: () => false, folded: new Set(), secret: () => false });
    if (other) diff.scrollTo(files[0]!.path);
  }

  function pick(f: LapseFile, from: LapseFile[] | null): void {
    picked = f;
    many = from;
    opened();
  }
  function list(files: LapseFile[]): void {
    picked = null;
    many = files;
    opened();
  }
  /** What is open is told from the start of the work until now, so the slider goes there. */
  function opened(): void {
    drawSide();
    toEnd();
    sayOpen();
    side.scrollTop = 0;
    // Stacked, the pressed tile is gone from the screen (index.html); from a list, the pressed row is.
    if (!map.clientWidth || !document.activeElement || document.activeElement === document.body) fileHead.querySelector("button")?.focus();
  }
  function goBack(): void {
    const was = picked?.path ?? many?.[0]?.path;
    const toList = picked !== null && many !== null;
    picked = null;
    if (!toList) many = null;
    drawSide();
    if (toList) return void fileBody.querySelector<HTMLElement>(`[data-path="${CSS.escape(was!)}"]`)?.focus();
    if (`${map.clientWidth}x${map.clientHeight}` !== drawn) drawMap();
    mark();
    sayOpen();
    tiles.find((o) => o.tile.files.some((f) => f.path === was))?.box.focus();
  }

  // --- What is shown. ---

  function render(): void {
    stale = false;
    const words = state === "failed" ? "lapse.readFailed" : state === "unreachable" ? "changes.unreachable" : state === "none" ? "lapse.none" : null;
    const retry = (cls: string) => button(cls, [t("changes.retry")], () => deps.reload());
    element.setAttribute("aria-busy", String(state === "loading"));
    // A read that failed or is on its way leaves the last one on screen, as the Git tab does.
    body.hidden = !lapse;
    message.hidden = !!lapse;
    notice.hidden = !lapse || words === null;
    if (!lapse) {
      message.replaceChildren(el("p", "", ...(words ? [t(words)] : [spinner(), ` ${t("lapse.loading")}`])));
      if (words && state !== "none") message.append(el("div", "row", retry("go")));
      return;
    }
    if (words) notice.replaceChildren(t(words), retry("railBtn"));
    time.hidden = name.hidden = !lapse.files.length;
    drawHome(lapse);
    drawSide();
    drawMap();
    if (arrived) return;
    arrived = true;
    if (lapse.files.length && !stillWanted()) play(ARRIVE, 0);
  }

  const sizes = new ResizeObserver(() => {
    const was = visible;
    visible = element.clientWidth > 0;
    if (!visible) {
      clearTimeout(resizing);
      if (playing) toEnd();
      return;
    }
    // Back on screen: the question may have been answered since.
    if (!was || stale) return render();
    if (!lapse || !map.clientWidth || `${map.clientWidth}x${map.clientHeight}` === drawn) return;
    clearTimeout(resizing);
    resizing = setTimeout(drawMap, 60);
  });
  sizes.observe(element);
  sizes.observe(map);
  // Canvases hold their colours.
  const theme = new MutationObserver(() => { if (visible) drawMap(); else stale = true; });
  theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });

  return {
    element,
    show(what) {
      if (typeof what === "string") {
        state = what;
        if (what === "none") lapse = undefined;
      } else {
        const same = lapse?.from === what.from;
        state = null;
        lapse = what;
        if (!same) {
          stop();
          range.value = String(STEPS);
          arrived = allShots = false;
          picked = many = null;
          pictures.clear();
          side.scrollTop = 0;
        } else {
          const now = new Map(what.files.map((f) => [f.path, f]));
          picked = (picked && now.get(picked.path)) ?? null;
          many = many && many.flatMap((f) => now.get(f.path) ?? []);
          if (!many?.length) many = null;
          if (!playing) range.value = String(STEPS);
        }
      }
      if (visible) render(); else stale = true;
    },
    destroy() {
      dead = true;
      stop();
      clearTimeout(resizing);
      sizes.disconnect();
      theme.disconnect();
      diff?.destroy();
      viewer?.remove();
    },
  };
}
