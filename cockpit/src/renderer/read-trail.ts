/**
 * The read trail on the panes: while a pane's AI reads another PC's shared folder, a badge beside the reading
 * pane's name and the read one's, the reader's band in the source's colour, and per request a light tail run
 * through the gutters between them. State is `Reads`; renderPanes rebuilds every pane, so `paint()` puts the
 * marks back as they stand, without playing their entrance again.
 */
import { projectOf, type RepoRead } from "../shared/ipc.ts";
import { t } from "../i18n/i18n.ts";
import { attachHover, hideTip } from "./hover.ts";
import { EASE, stillWanted } from "./motion.ts";
import { Reads, gutterRoute, railStart, tailMs, type Box, type Pair, type RailSpot } from "./read-trail-model.ts";
import { shownKey, type PaneLeaf } from "./workspace.ts";

type Pt = { x: number; y: number };
const TAIL = 56;
const EASE_IN = "cubic-bezier(0.3, 0, 1, 1)";

export interface ReadTrailDeps {
  panel: HTMLElement;
  leaves(): PaneLeaf[];
  /** A worktree's project is its folder's: the key a shared read names. */
  bandKey(projectKey: string): string;
  hueOf(projectKey: string): number;
  focus(paneId: string): void;
  /** The PC and folder a session runs in, for "read by" text. */
  label(sessionKey: string): { node: string; name: string };
}

/** One pair's elements in the reader's pane; renderPanes drops them all, paint() makes them again. */
interface Marks { badge: HTMLButtonElement; tint?: HTMLElement }

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: Element): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag);
  element.className = className;
  parent?.append(element);
  return element;
};

export function createReadTrail(deps: ReadTrailDeps): { onRead(read: RepoRead): void; paint(): void } {
  const reads = new Reads();
  const marks = new Map<Pair, Marks>();
  /** Pairs whose reader band has taken the colour: later arrivals only flash. */
  const arrived = new WeakSet<Pair>();
  /** When each pair last started a request: a read pane's one badge names the latest reader. */
  const lastStart = new WeakMap<Pair, number>();
  /** Which pair a read pane's badge names now, for its tip. */
  const named = new WeakMap<Element, Pair>();
  // Outside the panel: renderPanes empties that. It covers the window, so a trail can leave from the side panel.
  const layer = make("div", "readLayer", document.body);
  const litTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
  let route: { pair: Pair; element: HTMLElement } | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  const hue = (pair: Pair) => deps.hueOf(pair.source ?? `${pair.sourceNode}::${pair.sourceLabel}`);
  const colour = <E extends HTMLElement>(element: E, pair: Pair): E => (element.style.setProperty("--read-h", String(hue(pair))), element);
  const shellOf = (leaf: PaneLeaf | undefined): HTMLElement | null => {
    const shell = leaf ? deps.panel.querySelector<HTMLElement>(`.paneLeaf[data-pane-id="${CSS.escape(leaf.id)}"]`) : null;
    // A pane a zoom hides is display:none, as good as off screen.
    return shell && shell.getClientRects().length > 0 ? shell : null;
  };
  /** The pane showing the reading session, and the first pane of the folder read; null when not on screen. */
  const panes = (pair: Pair) => {
    const leaves = deps.leaves();
    const folder = pair.source === undefined ? undefined : deps.bandKey(pair.source);
    return {
      reader: shellOf(leaves.find((leaf) => shownKey(leaf) === pair.reader)),
      source: folder === undefined ? null : shellOf(leaves.find((leaf) => leaf.project !== null && deps.bandKey(leaf.project) === folder)),
    };
  };

  /** The badges' place in a head: right after the name, before the buttons. */
  function slotOf(shell: HTMLElement): HTMLElement {
    const header = shell.querySelector(".paneHeader")!;
    return header.querySelector<HTMLElement>(".readBadges") ?? (() => {
      const slot = make("span", "readBadges");
      header.querySelector(".name")!.after(slot);
      return slot;
    })();
  }

  /** Icon only when the name or the badge's own text no longer fits. */
  function fit(header: Element): void {
    const name = header.querySelector(".name")!;
    for (const badge of header.querySelectorAll(".readBadge")) {
      badge.classList.remove("mini");
      const text = badge.querySelector(".t")!;
      if (name.scrollWidth > name.clientWidth + 1 || text.scrollWidth > text.clientWidth + 1) badge.classList.add("mini");
    }
  }
  const fitAll = () => deps.panel.querySelectorAll(".paneHeader:has(.readBadge)").forEach(fit);
  new ResizeObserver(fitAll).observe(deps.panel);

  /** Out like the mockup's end(): fades (140ms), then leaves, taking an emptied slot with it. */
  function fadeOut(element: HTMLElement): void {
    // A removed element never gets its mouseleave.
    if (element.matches(":hover")) hideTip();
    element.classList.replace("on", "off");
    setTimeout(() => {
      const slot = element.parentElement;
      element.remove();
      if (slot?.classList.contains("readBadges") && slot.childElementCount === 0) slot.remove();
      fitAll();
    }, 300);
  }
  const shownOut = (source: HTMLElement) => source.querySelector<HTMLElement>(".readBadge.out:not(.off)");

  function setText(pair: Pair, badge: HTMLElement): void {
    const file = make("span", "f");
    file.textContent = pair.target;
    badge.querySelector(".t")!.replaceChildren(`${pair.sourceLabel} · `, file);
  }

  /**
   * The route in the window's coordinates (the layer covers the window): from the read pane's badge through the gutters,
   * or, with no such pane, from the folder's side-panel row (railStart); `lit` is the row to light. Null: badge only.
   */
  function routeOf(pair: Pair, mark: Marks, calm: boolean): { pts: Pt[]; lit?: HTMLElement } | null {
    const { reader, source } = panes(pair);
    if (!reader || reader === source) return null;
    const origin = deps.panel.getBoundingClientRect();
    const box = (element: Element): Box => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left: left - origin.left, top: top - origin.top, right: right - origin.left, bottom: bottom - origin.top };
    };
    const middle = (element: Element) => { const { left, right } = box(element); return (left + right) / 2; };
    const shown = [...deps.panel.querySelectorAll(".paneLeaf")].filter((shell) => shell.getClientRects().length > 0).map(box);
    const inWindow = (pts: Pt[]) => pts.map((p) => ({ x: p.x + origin.left, y: p.y + origin.top }));
    if (source) {
      const pts = gutterRoute(
        { box: box(source), x: middle(shownOut(source) ?? source.querySelector(".paneHeader .name")!) },
        { box: box(reader), x: middle(mark.badge) },
        shown,
        origin.width,
      );
      return pts && pts.length > 1 ? { pts: inWindow(pts) } : null;
    }
    // A rendered row, and where its name's text ends (an ellipsis cuts it at the name's box).
    const spot = (selector: string, name: string): { element: HTMLElement; spot: RailSpot } | undefined => {
      const element = document.querySelector<HTMLElement>(`#workspaces ${selector}`);
      const text = element?.querySelector(name);
      if (!element || !text || element.getClientRects().length === 0) return undefined;
      const range = document.createRange();
      range.selectNodeContents(text);
      return { element, spot: { box: box(element), textEnd: Math.min(range.getBoundingClientRect().right, text.getBoundingClientRect().right) - origin.left } };
    };
    const folder = pair.source;
    const project = folder === undefined ? folder : deps.bandKey(folder);
    const rows = folder === undefined ? {} : {
      row: spot(`.ws[data-place="${CSS.escape(folder)}"]`, ".wsName"),
      project: project === folder ? undefined : spot(`.ws[data-place="${CSS.escape(project!)}"]`, ".wsName"),
      pc: spot(`.machineHead[data-place="${CSS.escape(`pc:${folder.slice(0, folder.indexOf("::"))}`)}"]`, ".name"),
    };
    const list = document.getElementById("workspaces");
    const toggle = document.getElementById("railToggle");
    const got = railStart({
      source: folder !== undefined,
      own: project !== undefined && deps.bandKey(projectOf(pair.reader)) === project,
      calm,
      reader: { box: box(reader), x: middle(mark.badge) },
      panes: shown,
      width: origin.width,
      collapsed: document.body.classList.contains("railCollapsed"),
      row: rows.row?.spot,
      project: rows.project?.spot,
      pc: rows.pc?.spot,
      list: list && list.getClientRects().length > 0 ? box(list) : undefined,
      toggle: toggle && toggle.getClientRects().length > 0 ? box(toggle) : undefined,
      windowLeft: -origin.left,
    });
    return got ? { pts: inWindow(got.pts), lit: got.lit && rows[got.lit]?.element } : null;
  }

  /** The row the trail leaves from lights up once (~1.6s, the CSS animation); a new trail restarts it. */
  function light(element: HTMLElement, pair: Pair): void {
    clearTimeout(litTimers.get(element));
    colour(element, pair).classList.remove("readLit");
    void element.offsetWidth;
    element.classList.add("readLit");
    litTimers.set(element, setTimeout(() => element.classList.remove("readLit"), 1600));
  }

  /** One element per straight run, turned to its direction, so whatever runs inside moves by translateX alone. */
  function segments(pts: Array<{ x: number; y: number }>, parent: HTMLElement): Array<{ seg: HTMLElement; len: number; at: number }> {
    const out: Array<{ seg: HTMLElement; len: number; at: number }> = [];
    let at = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
      const angle = b.x > a.x ? 0 : b.x < a.x ? 180 : b.y > a.y ? 90 : -90;
      const seg = make("div", "readSeg", parent);
      Object.assign(seg.style, { left: `${a.x}px`, top: `${a.y - 4}px`, width: `${len + 2}px`, transform: `rotate(${angle}deg) translateX(-1px)` });
      out.push({ seg, len, at });
      at += len;
    }
    return out;
  }

  /** The tail reached the reader: its band takes the colour from there out, or flashes once it already has. */
  function arrive(pair: Pair, x?: number): void {
    const mark = marks.get(pair);
    const header = mark?.badge.isConnected ? mark.badge.closest(".paneHeader") : null;
    if (!mark || !header) return;
    const calm = stillWanted();
    const origin = x === undefined ? "50%" : `${x - header.getBoundingClientRect().left}px`;
    if (!arrived.has(pair)) {
      arrived.add(pair);
      mark.tint = colour(make("div", "readTint", header), pair);
      mark.tint.style.transformOrigin = `${origin} 0`;
      if (!calm) mark.tint.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: 450, easing: EASE });
    } else if (!calm) {
      const flash = colour(make("div", "readFlash", header), pair);
      flash.style.transformOrigin = `${origin} 0`;
      flash.animate([{ transform: "scaleX(0)", opacity: 1 }, { transform: "scaleX(1)", opacity: 0 }], { duration: 550, easing: EASE }).finished.then(() => flash.remove(), () => flash.remove());
    }
    if (!calm) mark.badge.animate([{ scale: 1 }, { scale: 1.1 }, { scale: 1 }], { duration: 220, easing: EASE });
  }

  /** One request: the light tail from the read pane, or its side-panel row, to the reader; else straight to the arrival. */
  function shoot(pair: Pair): void {
    const mark = marks.get(pair);
    if (!mark) return;
    const calm = stillWanted();
    const route = routeOf(pair, mark, calm);
    // Reduced motion: the arrival band alone, from either start.
    if (!route || calm) return arrive(pair);
    const { pts, lit } = route;
    if (lit) light(lit, pair);
    const group = colour(make("div", "readTail", layer), pair);
    const segs = segments(pts, group);
    const total = segs.reduce((sum, { len }) => sum + len, 0);
    const ms = tailMs(total), speed = total / ms;
    const runs = segs.map(({ seg, len, at }) => make("div", "readBeam", seg).animate(
      [{ transform: `translateX(${-TAIL - 4}px)` }, { transform: `translateX(${len + 2}px)` }],
      { duration: (len + TAIL + 6) / speed, delay: at / speed, easing: "linear", fill: "both" },
    ));
    setTimeout(() => arrive(pair, pts[pts.length - 1]!.x), ms);
    void Promise.allSettled(runs.map((run) => run.finished)).then(() => group.remove());
  }

  function showRoute(pair: Pair): void {
    hideRoute();
    const mark = marks.get(pair);
    // A still line, so reduced motion keeps it.
    const pts = mark && routeOf(pair, mark, false)?.pts;
    if (!pts) return;
    const element = colour(make("div", "readRoute", layer), pair);
    for (const { seg } of segments(pts, element)) make("div", "readHoverLine", seg);
    route = { pair, element };
  }
  function hideRoute(): void {
    route?.element.remove();
    route = undefined;
  }

  /**
   * Each read pane: one badge naming its latest reader, a breathing border for as long as any pair reads it, and the
   * band's sheen while a request is out. A pane no pair reads any more loses all three.
   */
  function markSources(entering: boolean): void {
    const latest = new Map<HTMLElement, Pair>();
    const sending = new Set<HTMLElement>();
    for (const pair of reads.pairs()) {
      const { reader, source } = panes(pair);
      if (!reader || !source) continue;
      const was = latest.get(source);
      if (!was || (lastStart.get(pair) ?? 0) >= (lastStart.get(was) ?? 0)) latest.set(source, pair);
      if (pair.inFlight > 0) sending.add(source);
    }
    for (const shell of deps.panel.querySelectorAll<HTMLElement>(".paneLeaf")) {
      const pair = latest.get(shell);
      shell.classList.toggle("readSource", pair !== undefined);
      shell.classList.toggle("readSending", sending.has(shell));
      let out = shownOut(shell);
      if (!pair) {
        if (out) fadeOut(out);
        continue;
      }
      colour(shell, pair);
      if (!out) {
        const badge = out = make("span", "readBadge out", slotOf(shell));
        make("span", "readPulse", badge);
        make("span", "t", badge);
        attachHover(badge, () => t("read.sourceTip", deps.label(named.get(badge)!.reader)));
        if (entering) requestAnimationFrame(() => badge.classList.add("on"));
        else badge.classList.add("on");
      }
      named.set(out, pair);
      colour(out, pair).querySelector(".t")!.textContent = t("read.by", { name: deps.label(pair.reader).name });
      fit(out.closest(".paneHeader")!);
    }
  }

  /** A pair's reader badge, and its tint once it has arrived; `entering` slides it in, a repaint just puts it back. */
  function mark(pair: Pair, entering: boolean): void {
    const { reader } = panes(pair);
    if (!reader) return;
    const badge = colour(make("button", "readBadge in", slotOf(reader)), pair);
    badge.type = "button";
    make("span", "readRun", badge);
    make("span", "t", badge);
    setText(pair, badge);
    // A click only goes somewhere when the read folder is on screen.
    attachHover(badge, () => t(panes(pair).source ? "read.readerTip" : "read.readerTipOff", { node: pair.sourceNode, folder: pair.sourceLabel, target: pair.target }));
    badge.addEventListener("mouseenter", () => {
      badge.style.cursor = panes(pair).source ? "" : "default";
      showRoute(pair);
    });
    badge.addEventListener("mouseleave", hideRoute);
    badge.addEventListener("click", (event) => {
      event.stopPropagation();
      const id = panes(pair).source?.dataset.paneId;
      if (id === undefined) return;
      deps.focus(id);
      // focus() may have rebuilt the panes.
      const shell = deps.panel.querySelector<HTMLElement>(`.paneLeaf[data-pane-id="${CSS.escape(id)}"]`);
      if (!shell || stillWanted()) return;
      shell.classList.remove("readJump");
      void shell.offsetWidth;
      shell.classList.add("readJump");
    });
    const mark: Marks = { badge };
    if (arrived.has(pair)) mark.tint = colour(make("div", "readTint", reader.querySelector(".paneHeader")!), pair);
    marks.set(pair, mark);
    if (entering) requestAnimationFrame(() => badge.classList.add("on"));
    else badge.classList.add("on");
    fit(badge.closest(".paneHeader")!);
  }

  /** Pairs two seconds past their last read fade out; the clock stops with the last one. */
  function expire(): void {
    for (const pair of reads.expire(performance.now())) {
      const mark = marks.get(pair);
      marks.delete(pair);
      if (route?.pair === pair) hideRoute();
      if (!mark) continue;
      fadeOut(mark.badge);
      const tint = mark.tint;
      tint?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: EASE_IN, fill: "forwards" }).finished.then(() => tint.remove(), () => tint.remove());
    }
    // A read pane's badge goes only when no pair reads it any more; else it names the reader left.
    markSources(true);
    if (reads.pairs().length === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  return {
    onRead(read) {
      const applied = reads.apply(read, performance.now());
      if (!applied) return;
      const { pair, started } = applied;
      if (read.phase === "start") lastStart.set(pair, performance.now());
      if (started) mark(pair, true);
      else if (read.phase === "start") {
        const badge = marks.get(pair)?.badge;
        if (badge) {
          setText(pair, badge);
          fit(badge.closest(".paneHeader")!);
        }
      }
      markSources(true);
      if (read.phase === "start") shoot(pair);
      timer ??= setInterval(expire, 500);
    },
    paint() {
      hideRoute();
      for (const old of deps.panel.querySelectorAll(".readBadges, .readTint")) old.remove();
      marks.clear();
      for (const pair of reads.pairs()) mark(pair, false);
      markSources(false);
    },
  };
}
