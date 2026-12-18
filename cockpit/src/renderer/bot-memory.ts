/**
 * A bot's 기억 tab: the lines of its "## 기억" section, which the person can
 * search, edit, forget (with 5 s to undo) and add to. A save waits while the
 * bot works, and is held here by bot id, so it still lands after the person
 * leaves the tab. Memory lines are written by the AI: textContent only.
 */
import { t } from "../i18n/i18n.ts";
import type { BotRow } from "../shared/ipc.ts";
import type { SessionStatus } from "../shared/status.ts";
import { saveError } from "./bots-model.ts";
import { botMood, botsState, openRoute } from "./bots-view.ts";
import { lucideIcon } from "./lucide.ts";

/** One line, wrapped so undo and an open edit can follow it by identity. */
export type MemoryLine = { text: string };
export const UNDO_MS = 5000;
export type MemState = { lines: MemoryLine[]; gone?: { line: MemoryLine; index: number; at: number } };

/** Memory is one line per item: the file keeps no line breaks inside one. */
const clean = (text: string) => text.replace(/\s+/g, " ").trim();

/** Hides line `index` for UNDO_MS. A forget still pending is saved now (`save`). */
export function forget(s: MemState, index: number, now: number): { state: MemState; save?: MemoryLine[] } {
  const line = s.lines[index];
  if (!line) return { state: s };
  return { state: { lines: s.lines.filter((_, i) => i !== index), gone: { line, index, at: now } }, ...(s.gone ? { save: s.lines } : {}) };
}

export function undo(s: MemState): MemState {
  if (!s.gone) return s;
  const lines = [...s.lines];
  lines.splice(s.gone.index, 0, s.gone.line);
  return { lines };
}

/** The lines to save once the forget's UNDO_MS has passed. */
export const due = (s: MemState, now: number): MemoryLine[] | undefined => (s.gone && now - s.gone.at >= UNDO_MS ? s.lines : undefined);

/** Ends a pending forget now (the person left): its lines are to be saved. */
export const flush = (s: MemState): { state: MemState; save?: MemoryLine[] } => (s.gone ? { state: { lines: s.lines }, save: s.lines } : { state: s });

export function edit(s: MemState, index: number, text: string): MemState {
  const next = clean(text);
  if (!next || !s.lines[index]) return s;
  return { ...s, lines: s.lines.map((line, i) => (i === index ? { text: next } : line)) };
}

export function add(s: MemState, text: string): MemState {
  const next = clean(text);
  return next ? { ...s, lines: [...s.lines, { text: next }] } : s;
}

/**
 * The person's change from `before` to `after` laid over `fresh`, the lines read again
 * after a `changed` refusal. Each changed run (from a line diff) replaces its old lines
 * where they now stand; a run with none left goes after the line it followed.
 */
export function reapply(fresh: readonly string[], before: readonly string[], after: readonly string[]): string[] {
  const n = before.length;
  const m = after.length;
  // lcs[i][j]: the longest common run of before[i..] and after[j..].
  const lcs = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = before[i] === after[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out = [...fresh];
  let i = 0;
  let j = 0;
  let anchor: string | undefined;
  const same = () => i < n && j < m && before[i] === after[j];
  while (i < n || j < m) {
    if (same()) {
      anchor = before[i++];
      j++;
      continue;
    }
    const gone: string[] = [];
    const added: string[] = [];
    while ((i < n || j < m) && !same()) {
      if (j >= m || (i < n && lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) gone.push(before[i++]!);
      else added.push(after[j++]!);
    }
    let at = -1;
    for (const line of gone) {
      const k = out.indexOf(line);
      if (k < 0) continue;
      out.splice(k, 1);
      at = at < 0 || k < at ? k : at;
    }
    if (at < 0) {
      const k = anchor === undefined ? -1 : out.indexOf(anchor);
      at = anchor === undefined ? 0 : k < 0 ? out.length : k + 1;
    }
    out.splice(at, 0, ...added);
  }
  return out;
}

/** A line the bot wrote after work, `YYYY-MM-DD · what it learned` (agent/bots.ts botPreamble); any other line is to keep. */
const DATED = /^(\d{4}-\d{2}-\d{2})(?:\s*[·:-]\s*|\s+)(.+)$/;

/**
 * The lines as the tab shows them, by index: `recent`, dated, newest first (on one day, the later line first),
 * and `lasting`, the undated rest, in file order. Older files' undated lines are all lasting.
 */
export function memoryParts(lines: readonly MemoryLine[]): { recent: { index: number; date: string; text: string }[]; lasting: number[] } {
  const recent: { index: number; date: string; text: string }[] = [];
  const lasting: number[] = [];
  lines.forEach((line, index) => {
    const m = DATED.exec(line.text);
    if (m) recent.push({ index, date: m[1]!, text: m[2]! });
    else lasting.push(index);
  });
  return { recent: recent.reverse().sort((a, b) => b.date.localeCompare(a.date)), lasting };
}

/** The indexes of the lines holding `query`, ignoring case; all of them for an empty query. */
export function search(lines: readonly MemoryLine[], query: string): number[] {
  const q = query.trim().toLowerCase();
  return lines.flatMap((line, i) => (!q || line.text.toLowerCase().includes(q) ? [i] : []));
}

// --- saving: held by bot id, outside any tab, until the bot's turn ends.

/** A save that failed waits this long before the poll tries it again; the person's 다시 해 보기 tries at once. */
const RETRY_MS = 10_000;
/** `failed`: why the last try did not land, shown when that bot's tab is (or next is) open. */
type Hold = { before: string[]; after: string[]; saving?: boolean; failed?: string; triedAt?: number };
const holds = new Map<string, Hold>();
let poll: ReturnType<typeof setInterval> | undefined;

/** Where the tab learns a bot's row and mood: bots-view in the app, a fake in the tests. */
export const memoryDeps: { bot(id: string): BotRow | undefined; mood(bot: BotRow): SessionStatus } = {
  bot: (id) => botsState().bots.find((bot) => bot.id === id),
  mood: (bot) => botMood(bot),
};
const botOf = (id: string) => memoryDeps.bot(id);
const busy = (id: string) => {
  const bot = botOf(id);
  return bot !== undefined && memoryDeps.mood(bot) === "working";
};
const errorText = (error: string) => (error.startsWith("changed:") ? t("bots.mem.changed") : error.startsWith("too_long:") ? t("bots.mem.tooLong") : saveError(error));

/** The person's lines for bot `id`: held on top of any save still waiting, and saved when the bot is free. */
export function commit(id: string, base: string[], after: MemoryLine[]): void {
  const hold = holds.get(id) ?? { before: base, after: [] };
  hold.after = after.map((line) => line.text);
  holds.set(id, hold);
  void trySave(id, true);
}

/**
 * A line added outside the tab (the info panel) to `base`, the lines it shows; returns them with it. With that bot's
 * tab open it goes into the tab's list, as the tab's own add does (a forget in its 5 s is saved with it). Otherwise it
 * is laid over a save still held, never replacing it.
 */
export function addLine(id: string, base: string[], text: string): string[] {
  const v = view?.id === id ? view : undefined;
  if (v?.state) {
    clearTimeout(v.timer);
    v.state = add(flush(v.state).state, text);
    v.flash = v.state.lines.at(-1);
    v.error = undefined;
    commit(id, v.base, v.state.lines);
    render(v);
    return v.state.lines.map((line) => line.text);
  }
  const after = add({ lines: base.map((line) => ({ text: line })) }, text).lines.map((line) => line.text);
  const hold = holds.get(id);
  if (!hold) {
    commit(id, base, after.map((line) => ({ text: line })));
    return after;
  }
  hold.after = reapply(hold.after, base, after);
  void trySave(id, true);
  return hold.after;
}

/** `now`: the person asked (a new change, 다시 해 보기), so a failed save does not wait out RETRY_MS. */
async function trySave(id: string, now = false): Promise<void> {
  const hold = holds.get(id);
  if (!hold || hold.saving) return;
  if (!botOf(id)) {
    holds.delete(id);
    return;
  }
  if (busy(id)) return keepPolling();
  if (hold.failed && !now && Date.now() - (hold.triedAt ?? 0) < RETRY_MS) return;
  hold.saving = true;
  hold.triedAt = Date.now();
  const { before, after } = hold;
  let done = await window.cockpit.botMemorySave(id, before, after).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
  // The bot wrote meanwhile: read again and lay the person's change over it, once.
  if (!done.ok && done.error.startsWith("changed:")) {
    const fresh = await window.cockpit.botMemory(id).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
    if (fresh.ok) done = await window.cockpit.botMemorySave(id, fresh.lines, reapply(fresh.lines, before, after)).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
  }
  hold.saving = false;
  if (!done.ok) {
    if (done.error.startsWith("changed:") && view?.id === id) {
      // Still moved on after the one reapply: never overwritten. The person sees the file as it is now, with why.
      holds.delete(id);
      view.error = errorText(done.error);
      view.state = undefined;
      read(view);
      return;
    }
    // Kept, never dropped unseen: the tab shows why with 다시 해 보기, and the poll tries again after RETRY_MS.
    hold.failed = done.error;
    keepPolling();
    if (view?.id === id) render(view);
    return;
  }
  hold.failed = undefined;
  if (hold.after !== after) {
    // More changes came while saving: they go on top of what was just saved.
    hold.before = done.lines;
    hold.after = reapply(done.lines, after, hold.after);
    return trySave(id);
  }
  holds.delete(id);
  if (view?.id === id) {
    view.base = done.lines;
    // A forget still in its 5 s keeps the list as drawn; its own save brings the file's lines.
    if (view.state && !view.state.gone) view.state = { lines: wrap(done.lines, view.state.lines) };
    render(view);
  }
}

/** One check a second while a save waits on a working bot, or the tab shows whether it works. */
function keepPolling(): void {
  poll ??= setInterval(() => {
    for (const id of holds.keys()) if (!busy(id)) void trySave(id);
    if (view && view.busy !== busy(view.id)) render(view);
    if (!view && holds.size === 0) {
      clearInterval(poll);
      poll = undefined;
    }
  }, 1000);
}

/** Lines as strings, reusing the old wrappers of the same text so an open edit keeps its line. */
function wrap(lines: readonly string[], old: readonly MemoryLine[]): MemoryLine[] {
  const free = [...old];
  return lines.map((text) => {
    const k = free.findIndex((line) => line.text === text);
    return k < 0 ? { text } : free.splice(k, 1)[0]!;
  });
}

// --- the tab. Its state is kept here, so a redraw of the same route keeps an open edit, the draft and the search.

type View = {
  id: string;
  /** The lines as last read or saved: a new save's `before`. */
  base: string[];
  state?: MemState;
  readError?: string;
  error?: string;
  query: string;
  draft: string;
  editing?: { line: MemoryLine; text: string };
  flash?: MemoryLine;
  timer?: ReturnType<typeof setTimeout>;
  busy: boolean;
  parts?: { list: HTMLElement; note: HTMLElement; error: HTMLElement; toast: HTMLElement };
};
let view: View | undefined;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
};
const button = (cls: string, text: string, click: () => void): HTMLButtonElement => {
  const b = make("button", cls, text);
  b.type = "button";
  b.addEventListener("click", click);
  return b;
};
const iconButton = (icon: "pencil" | "trash2", label: string, focus: string, click: () => void): HTMLButtonElement => {
  const b = button("botMemIcon", "", click);
  b.setAttribute("aria-label", label);
  b.title = label;
  b.dataset.focus = focus;
  b.append(lucideIcon(icon));
  return b;
};

function read(v: View): void {
  v.readError = undefined;
  render(v);
  void window.cockpit.botMemory(v.id).then(
    (got) => {
      if (view !== v) return;
      if (!got.ok) {
        v.readError = got.error;
      } else {
        v.base = got.lines;
        // A save still held (the bot works) is what the person last saw: show it, not the file.
        v.state = { lines: wrap(holds.get(v.id)?.after ?? got.lines, v.state?.lines ?? []) };
      }
      render(v);
    },
    (error: unknown) => {
      if (view !== v) return;
      v.readError = String(error);
      render(v);
    },
  );
}

/** Draws bot `botId`'s 기억 tab into `host`; the same bot again keeps what the person had open. */
export function drawMemory(host: HTMLElement, botId: string): void {
  if (view?.id !== botId) {
    leaveMemory();
    view = { id: botId, base: [], query: "", draft: "", busy: false };
    read(view);
  }
  const v = view!;
  const bot = botOf(botId);
  const root = make("div", "botMem");

  // No picture: the bot page's head right above already shows it beside the name.
  const head = make("header", "botMemHead");
  const names = make("div", "botMemNames");
  names.append(make("div", "botMemTitle", t("bots.mem.title", { name: bot?.name ?? "" })), make("div", "botMemSub", t("bots.mem.sub")));
  const searchBox = make("label", "botMemSearch");
  const field = make("input");
  field.type = "search";
  field.placeholder = t("bots.mem.search");
  field.setAttribute("aria-label", t("bots.mem.search"));
  field.value = v.query;
  field.addEventListener("input", () => {
    v.query = field.value;
    render(v);
  });
  searchBox.append(lucideIcon("search"), field);
  head.append(names, searchBox);

  const cols = make("div", "botMemCols");
  const main = make("div", "botMemMain");
  const note = make("p", "botMemBusy");
  note.append(make("span", "botMemDot"), document.createTextNode(t("bots.mem.busy")));
  const error = make("p", "botMemError");
  error.setAttribute("role", "alert");
  const list = make("section", "botMemList");
  const addBox = make("div", "botMemAdd");
  const draft = make("textarea");
  draft.rows = 2;
  draft.placeholder = t("bots.mem.addPlaceholder");
  draft.setAttribute("aria-label", t("bots.mem.addTitle"));
  draft.value = v.draft;
  draft.addEventListener("input", () => (v.draft = draft.value));
  const addIt = () => {
    if (!v.state || !clean(draft.value)) return;
    const was = flush(v.state);
    v.state = add(was.state, draft.value);
    v.flash = v.state.lines.at(-1);
    v.draft = draft.value = "";
    clearTimeout(v.timer);
    v.error = undefined;
    commit(v.id, v.base, v.state.lines);
    render(v);
  };
  draft.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      addIt();
    }
  });
  addBox.append(draft, button("autoBtn", t("bots.mem.add"), addIt));
  main.append(note, error, list, addBox);

  const how = make("aside", "botMemHow");
  how.append(make("h2", "", t("bots.mem.howTitle")), make("p", "", t("bots.mem.how1")), make("p", "", t("bots.mem.how2")), make("p", "", t("bots.mem.how3")));
  how.append(button("botMemLink", t("bots.mem.roleLink"), () => openRoute({ at: "bot", id: botId, tab: "settings" })));
  cols.append(main, how);

  const toast = make("div", "botMemToast");
  toast.setAttribute("role", "status");
  root.append(head, cols, toast);
  host.replaceChildren(root);
  v.parts = { list, note, error, toast };
  render(v);
  keepPolling();
}

/** The person left the tab: a forget still in its 5 s is saved now, and any held save stays held. */
export function leaveMemory(): void {
  if (!view) return;
  const v = view;
  view = undefined;
  clearTimeout(v.timer);
  if (!v.state) return;
  const { save } = flush(v.state);
  if (save) commit(v.id, v.base, save);
}

/** Redraws the parts that change; the search field and the draft stay as they are. */
function render(v: View): void {
  if (!v.parts || view !== v) return;
  const { list, note, error, toast } = v.parts;
  v.busy = busy(v.id);
  note.hidden = !v.busy;
  // A held save that did not land says why, with 다시 해 보기, even when it failed while the tab was closed.
  const failed = holds.get(v.id)?.failed;
  const said = failed !== undefined ? errorText(failed) : v.error;
  error.hidden = !said;
  error.textContent = said ?? "";
  if (failed !== undefined) error.append(" ", button("autoBtn", t("bots.mem.retry"), () => void trySave(v.id, true)));

  // The keyboard stays on the control it was on (by `data-focus`), caret and all.
  const at = document.activeElement;
  const focus = at instanceof HTMLElement && list.contains(at) ? at.dataset.focus : undefined;
  const caret = at instanceof HTMLInputElement ? ([at.selectionStart, at.selectionEnd] as const) : undefined;
  list.replaceChildren();
  if (v.readError !== undefined) {
    const retry = button("autoBtn", t("bots.mem.retry"), () => read(v));
    list.append(make("p", "botMemError", errorText(v.readError)), retry);
  } else if (v.state) {
    const { lines, gone } = v.state;
    const found = new Set(search(lines, v.query));
    const { recent, lasting } = memoryParts(lines);
    const group = (title: string, empty: string, rows: { index: number; date?: string; text: string }[]) => {
      const h = make("h2", "", `${title} `);
      h.append(make("span", "botMemCount", String(rows.length)));
      list.append(h);
      if (rows.length === 0 && !gone) list.append(make("p", "autoMuted", empty));
      for (const row of rows) if (found.has(row.index)) list.append(lineRow(v, lines[row.index]!, row.index, row.date, row.text));
    };
    group(t("bots.mem.recent"), t("bots.mem.recentEmpty"), recent);
    group(t("bots.mem.lasting"), t("bots.mem.empty"), lasting.map((index) => ({ index, text: lines[index]!.text })));
  }
  if (focus) {
    const el = list.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`);
    el?.focus();
    if (el instanceof HTMLInputElement && caret) el.setSelectionRange(caret[0], caret[1]);
  }
  v.flash = undefined;

  toast.replaceChildren();
  const gone = v.state?.gone;
  if (gone) {
    const text = gone.line.text.length > 18 ? `${gone.line.text.slice(0, 18)}…` : gone.line.text;
    toast.append(
      make("span", "", t("bots.mem.forgot", { text })),
      button("botMemUndo", t("bots.mem.undo"), () => {
        clearTimeout(v.timer);
        if (v.state) v.state = undo(v.state);
        render(v);
      }),
      make("span", "botMemSecs", t("bots.mem.seconds", { n: UNDO_MS / 1000 })),
    );
  }
}

/** `date` and `text`: a dated line shown apart; its edit still opens on the whole line, so the date stays unless removed. */
function lineRow(v: View, line: MemoryLine, index: number, date: string | undefined, text: string): HTMLElement {
  const row = make("div", line === v.flash ? "botMemLine autoFlash" : "botMemLine");
  if (v.editing?.line === line) {
    const open = v.editing;
    const input = make("input", "botMemEdit");
    input.value = open.text;
    input.setAttribute("aria-label", t("bots.mem.edit"));
    input.dataset.focus = "edit";
    input.addEventListener("input", () => (open.text = input.value));
    input.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        const k = v.state?.lines.indexOf(line) ?? -1;
        v.editing = undefined;
        if (v.state && k >= 0 && clean(open.text) && clean(open.text) !== line.text) {
          const was = flush(v.state);
          clearTimeout(v.timer);
          v.state = edit(was.state, was.state.lines.indexOf(line), open.text);
          v.error = undefined;
          commit(v.id, v.base, v.state.lines);
        }
        render(v);
        v.parts?.list.querySelector<HTMLElement>(`[data-focus="edit:${index}"]`)?.focus();
      } else if (event.key === "Escape") {
        event.preventDefault();
        v.editing = undefined;
        render(v);
        v.parts?.list.querySelector<HTMLElement>(`[data-focus="edit:${index}"]`)?.focus();
      }
    });
    row.append(input);
    return row;
  }
  if (date) row.append(make("span", "botMemDate", date));
  row.append(make("span", "botMemText", text));
  const acts = make("span", "botMemActs");
  acts.append(
    iconButton("pencil", t("bots.mem.edit"), `edit:${index}`, () => {
      v.editing = { line, text: line.text };
      render(v);
      v.parts?.list.querySelector<HTMLInputElement>('[data-focus="edit"]')?.focus();
    }),
    iconButton("trash2", t("bots.mem.forget"), `forget:${index}`, () => forgetLine(v, line, row)),
  );
  row.append(acts);
  return row;
}

function forgetLine(v: View, line: MemoryLine, row: HTMLElement): void {
  if (!v.state) return;
  const index = v.state.lines.indexOf(line);
  if (index < 0) return;
  const done = forget(v.state, index, Date.now());
  v.state = done.state;
  v.error = undefined;
  if (done.save) commit(v.id, v.base, done.save);
  clearTimeout(v.timer);
  v.timer = setTimeout(() => {
    // Its UNDO_MS is up (a newer forget clears this timer): flush, which cannot miss by a millisecond as `due` could.
    if (!v.state) return;
    const { state, save } = flush(v.state);
    v.state = state;
    if (save) commit(v.id, v.base, save);
    render(v);
  }, UNDO_MS);
  // It fades out over 120 ms first; under reduced motion it goes at once.
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) render(v);
  else {
    row.classList.add("leaving");
    setTimeout(() => render(v), 120);
  }
}
