import { t } from "../i18n/i18n.ts";
import { lampGlyph } from "../shared/lamp-glyph.ts";
import type { AppMetrics, KeepAwake, PcResources } from "../shared/ipc.ts";
import type { PcState, SessionStatus } from "../shared/status.ts";
import { bytesText, lidMemo, lidMemoOf, lidRow, resourceLine } from "./footer-format.ts";
import { lucideIcon } from "./lucide.ts";

/** What the window footer reads and does. It never reaches `window.cockpit` itself: main.ts hands everything in. */
export interface FooterDeps {
  /** `local`: this PC, whose load is always readable whatever its lamp says. */
  pcs(): Array<{ id: string; label: string; state: PcState; canConnect: boolean; local: boolean }>;
  /** reconnectPc */
  connect(nodeId: string): void;
  /** Scroll the rail to that PC. */
  reveal(nodeId: string): void;
  /** `closable`: it has an open tab, which is what × closes. */
  sessions(): Array<{ key: string; name: string; status: SessionStatus; finished: boolean; closable: boolean }>;
  focusSession(key: string): void;
  /** The same as the tab's ×. */
  closeSession(key: string): void;
  /** Any session working. */
  working(): boolean;
  /** A PC's load over its open link; null when it cannot be read. */
  pcResources(nodeId: string): Promise<PcResources | null>;
  appMetrics(): Promise<AppMetrics>;
  keepAwake(): Promise<KeepAwake>;
  setKeepAwake(mode: KeepAwake, busy: boolean): void | Promise<void>;
  /** Closing the lid leaves this PC awake, as the OS has it; undefined with no lid; rejects when the OS could not be read. */
  lidAwake(): Promise<boolean | undefined>;
  /** May show the OS admin prompt; resolves to what the OS then says. */
  setLidAwake(on: boolean): Promise<boolean | undefined>;
}

const POLL_MS = 5000;
const LID_KEY = "lidMemo";

/**
 * Reads each live PC's load: once when opened, then every 5 s until closed. A PC whose last read has not
 * come back is skipped; a remote PC that is not live is never asked (it would be dialled).
 */
export function pcResourcePoller(
  deps: Pick<FooterDeps, "pcs" | "pcResources">,
  onRead: (nodeId: string, resources: PcResources | null) => void,
): { open(): void; close(): void } {
  let timer: ReturnType<typeof setInterval> | undefined;
  const pending = new Set<string>();
  const poll = () => {
    for (const pc of deps.pcs()) {
      if ((pc.state !== "live" && !pc.local) || pending.has(pc.id)) continue;
      pending.add(pc.id);
      deps.pcResources(pc.id).catch(() => null).then((resources) => {
        pending.delete(pc.id);
        if (timer) onRead(pc.id, resources);
      });
    }
  };
  return {
    open() { if (timer) return; poll(); timer = setInterval(poll, POLL_MS); },
    close() { if (timer) clearInterval(timer); timer = undefined; },
  };
}

const awakeKey = { off: "footer.awakeOff", working: "footer.awakeWorking", on: "footer.awakeOn" } as const;

type Kind = "pcs" | "sessions" | "awake";

const node = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
};

/** The footer's right side: PCs with their load, sessions with the app's memory, and keep-awake. `tick` is called each second and redraws numbers only. */
export function mountFooter(right: HTMLElement, deps: FooterDeps): { tick(): void } {
  const items = {
    pcs: node("button", "footItem"),
    sessions: node("button", "footItem"),
    awake: node("button", "footItem"),
  };
  const pcLabel = node("span", "");
  const sessionLabel = node("span", "");
  const awakeDot = node("span", "footDot");
  items.pcs.append(pcLabel);
  items.sessions.append(lucideIcon("terminal"), sessionLabel);
  items.awake.append(lucideIcon("coffee"), awakeDot);
  items.pcs.title = t("footer.pcsTip");
  items.sessions.title = t("footer.sessionsTip");
  items.awake.title = t("footer.awakeTip");
  items.awake.setAttribute("aria-label", t("footer.awakeTip"));
  for (const item of Object.values(items)) { item.type = "button"; item.setAttribute("aria-haspopup", "true"); item.setAttribute("aria-expanded", "false"); }
  right.append(items.pcs, items.sessions, items.awake);

  let metrics: AppMetrics | undefined;
  let metricsPending = false;
  let ticks = 0;
  let mode: KeepAwake = "off";
  let busy = false;
  let loaded = false; // until the saved mode is read, "off" is only a guess and must not be sent
  let lidMemoNow = lidMemo(localStorage.getItem(LID_KEY)); // this PC's lid as last read: shown at once, corrected quietly
  let lidReading = false;
  let lidRead = 0; // numbers each answer from the OS, read or switch: only the latest one is kept
  let lidBusy = false; // an admin prompt may be up
  const loads = new Map<string, PcResources | null>();

  const poller = pcResourcePoller(deps, (id, resources) => {
    loads.set(id, resources);
    const line = pop?.querySelector<HTMLElement>(`[data-load="${CSS.escape(id)}"]`);
    if (line) line.textContent = resourceLine(resources);
  });

  let pop: HTMLElement | undefined;
  let open: Kind | undefined;
  let shape = "";

  const blocking = () => mode === "on" || (mode === "working" && busy);

  const paintItems = () => {
    const pcs = deps.pcs();
    pcLabel.textContent = t("footer.pcs", { live: pcs.filter((pc) => pc.state === "live").length, total: pcs.length });
    sessionLabel.textContent = `${deps.sessions().length}${metrics ? ` · ${bytesText(metrics.memory)}` : ""}`;
    awakeDot.className = `footDot${blocking() ? " on" : ""}`;
    items.awake.title = items.awake.ariaLabel = `${t("footer.awakeTip")}: ${t(awakeKey[mode])}`;
  };

  const row = (): HTMLButtonElement => { const made = node("button", "footRow"); made.type = "button"; return made; };

  const fill = (): string => {
    if (!pop || !open) return "";
    pop.replaceChildren();
    if (open === "pcs") {
      const pcs = deps.pcs();
      if (!pcs.length) pop.append(node("div", "footNote", t("footer.noPcs")));
      for (const pc of pcs) {
        const line = row();
        line.append(node("span", `footPcDot ${pc.state}`), node("span", "footName", pc.label));
        const load = node("span", "footLoad", pc.state === "live" || pc.local ? resourceLine(loads.get(pc.id) ?? null) : "—");
        load.dataset.load = pc.id;
        line.append(load);
        line.onclick = () => deps.reveal(pc.id);
        if (pc.canConnect) {
          const connect = node("button", "footAct", t("footer.connect"));
          connect.type = "button";
          connect.onclick = (event) => { event.stopPropagation(); deps.connect(pc.id); };
          pop.append(wrap(line, connect));
        } else pop.append(line);
      }
      return sigOf("pcs");
    }
    if (open === "sessions") {
      const sessions = deps.sessions();
      if (!sessions.length) pop.append(node("div", "footNote", t("footer.noSessions")));
      for (const session of sessions) {
        const line = row();
        const lamp = node("span", "lamp");
        lamp.dataset.glyph = lampGlyph(session.status, session.finished);
        lamp.dataset.footKey = session.key;
        line.append(lamp, node("span", "footName", session.name));
        line.onclick = () => deps.focusSession(session.key);
        if (session.closable) {
          const close = node("button", "footAct", "×");
          close.type = "button";
          close.title = close.ariaLabel = t("footer.close");
          close.onclick = (event) => { event.stopPropagation(); deps.closeSession(session.key); };
          pop.append(wrap(line, close));
        } else pop.append(line);
      }
      const app = node("div", "footNote", "");
      app.dataset.app = "1";
      pop.append(app);
      paintApp();
      return sigOf("sessions");
    }
    pop.append(node("div", "footHead", t("footer.awakeTip")));
    for (const choice of ["off", "working", "on"] as const) {
      const line = row();
      line.setAttribute("aria-pressed", String(mode === choice));
      line.append(node("span", `footRadio${mode === choice ? " on" : ""}`), node("span", "footName", t(awakeKey[choice])));
      line.onclick = () => {
        mode = choice;
        void deps.setKeepAwake(mode, busy);
        paintItems();
        fill();
        pop?.querySelector<HTMLElement>(`.footRow[aria-pressed="true"]`)?.focus();
      };
      pop.append(line);
    }
    const lid = lidRow(lidMemoNow, lidReading);
    if (lid === "loading") {
      const spinner = node("span", "lamp");
      spinner.dataset.glyph = "spinner";
      const line = node("div", "footWait");
      line.setAttribute("aria-busy", "true");
      line.setAttribute("role", "status");
      line.append(node("span", "footName", t("footer.lidChecking")), spinner);
      pop.append(node("div", "footSep"), line);
    } else if (lid === "failed") {
      const line = row();
      line.append(node("span", "footName", t("footer.lidUnread")), node("span", "footAct", t("footer.lidAgain")));
      line.onclick = () => { readLid(); fill(); };
      pop.append(node("div", "footSep"), line);
    } else if (lid !== "hidden") {
      const line = row();
      line.setAttribute("role", "switch");
      line.setAttribute("aria-checked", String(lid === "on"));
      line.disabled = lidBusy;
      line.setAttribute("aria-busy", String(lidBusy));
      line.title = t("footer.lidTip");
      line.append(node("span", "footName", t("footer.lid")), node("span", "footSwitch"));
      line.onclick = () => {
        lidBusy = true;
        fill();
        const done = () => {
          lidBusy = false;
          refill();
          if (open === "awake" && !pop?.contains(document.activeElement)) pop?.querySelector<HTMLElement>('[role="switch"]')?.focus(); // it was disabled while waiting
        };
        const n = ++lidRead;
        deps.setLidAwake(lid !== "on").then((now) => { if (n === lidRead) rememberLid(now); }, () => {}).finally(done);
      };
      pop.append(node("div", "footSep"), line, node("div", "footNote footHint", t("footer.lidHint")));
    }
    return mode;
  };

  /** Redraws the awake menu if it is open, keeping the keyboard on the same button (a rebuild would drop it). */
  const refill = () => {
    if (open !== "awake" || !pop) return;
    const at = [...pop.querySelectorAll("button")].indexOf(document.activeElement as HTMLButtonElement);
    fill();
    if (at >= 0) pop.querySelectorAll<HTMLElement>("button")[at]?.focus();
  };

  const rememberLid = (read: boolean | undefined) => { lidMemoNow = lidMemoOf(read); localStorage.setItem(LID_KEY, lidMemoNow); };

  /** Asks the OS whether there is a lid and how it is set; a failed read leaves what is remembered alone. */
  const readLid = () => {
    if (lidReading || lidBusy) return;
    lidReading = true;
    const n = ++lidRead;
    deps.lidAwake().then((now) => { if (n === lidRead) rememberLid(now); }, () => {}).finally(() => { lidReading = false; refill(); });
  };

  const wrap = (line: HTMLElement, extra: HTMLElement): HTMLElement => {
    const holder = node("div", "footLine");
    holder.append(line, extra);
    return holder;
  };

  const paintApp = () => {
    const app = pop?.querySelector<HTMLElement>("[data-app]");
    if (app && metrics) app.textContent = t("footer.app", { cpu: Math.round(metrics.cpu), mem: bytesText(metrics.memory) });
  };

  const place = (anchor: HTMLElement) => {
    if (!pop) return;
    const at = anchor.getBoundingClientRect();
    pop.style.bottom = `${window.innerHeight - at.top + 4}px`;
    // Anchored by its right edge so it grows leftward as its text does, never past the window.
    const right = Math.max(8, window.innerWidth - at.right);
    pop.style.right = `${right}px`;
    pop.style.maxWidth = `${Math.max(120, window.innerWidth - right - 8)}px`; // never past the left edge
  };

  const onPointerDown = (event: PointerEvent) => {
    const target = event.target as Node;
    if (pop?.contains(target) || right.contains(target)) return; // an item's own click toggles
    close(false);
  };
  const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && open) { event.stopPropagation(); close(true); } };

  function close(refocus: boolean): void {
    if (!open) return;
    const was = open;
    poller.close();
    pop?.remove();
    pop = undefined;
    open = undefined;
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKey, true);
    items[was].setAttribute("aria-expanded", "false");
    if (refocus) items[was].focus();
  }

  const show = (kind: Kind) => {
    if (open === kind) return close(true);
    close(false);
    open = kind;
    pop = node("div", "footPop");
    pop.setAttribute("role", "group");
    pop.setAttribute("aria-label", items[kind].title);
    document.body.append(pop);
    shape = fill();
    place(items[kind]);
    items[kind].setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKey, true);
    if (kind === "pcs") poller.open();
    if (kind === "awake" && lidMemoNow !== "none") readLid(); // fresh on/off; a remembered desktop is not asked again
    (pop.querySelector<HTMLElement>(`.footRow[aria-pressed="true"]`) ?? pop.querySelector<HTMLElement>("button"))?.focus();
  };
  for (const kind of ["pcs", "sessions", "awake"] as const) items[kind].onclick = () => show(kind);

  const readMetrics = () => {
    if (metricsPending) return;
    metricsPending = true;
    deps.appMetrics().then((read) => { metrics = read; paintItems(); paintApp(); }, () => {}).finally(() => { metricsPending = false; });
  };

  busy = deps.working();
  deps.keepAwake().then((saved) => { mode = saved; loaded = true; void deps.setKeepAwake(mode, busy); paintItems(); }, () => {});
  paintItems();
  readLid(); // once per app start, menu or not: corrects what is remembered if this PC changed

  return {
    tick() {
      if (ticks++ % (POLL_MS / 1000) === 0) readMetrics();
      const now = deps.working();
      if (now !== busy) { busy = now; if (loaded) void deps.setKeepAwake(mode, busy); }
      paintItems();
      if (open === "sessions") {
        for (const session of deps.sessions()) {
          const lamp = pop?.querySelector<HTMLElement>(`[data-foot-key="${CSS.escape(session.key)}"]`);
          if (lamp) lamp.dataset.glyph = lampGlyph(session.status, session.finished);
        }
      }
      if (open && open !== "awake") {
        const next = sigOf(open);
        if (next !== shape) { shape = fill(); if (pop && open) place(items[open]); }
      }
    },
  };

  /** What a list is made of, so it is rebuilt only when that changes (a rebuild drops the keyboard's place). */
  function sigOf(kind: Kind): string {
    if (kind === "pcs") return deps.pcs().map((pc) => `${pc.id}:${pc.state}:${pc.canConnect}`).join("|");
    return deps.sessions().map((session) => `${session.key}:${session.closable}`).join("|");
  }
}
