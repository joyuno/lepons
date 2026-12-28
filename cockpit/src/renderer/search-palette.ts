import { t } from "../i18n/i18n.ts";
import type { PastConversation, PastFound } from "../shared/ipc.ts";
import { marked, paletteHits, withWords, type PaletteItem } from "./palette-hits.ts";

/** What the search window reads and does. It never reaches `window.cockpit` itself: main.ts hands everything in. */
export interface PaletteDeps {
  /** Projects, sessions and bots. */
  items(): PaletteItem[];
  /** The folders of PCs that are live: only those are asked for past conversations. */
  folders(): Array<{ nodeId: string; repoId: string }>;
  pastConversations(nodeId: string, repoId: string): Promise<PastConversation[] | null>;
  /** A folder's past conversations whose own words hold `query`. `run` is the same for every folder of one search. */
  searchPast(nodeId: string, repoId: string, query: string, run: number): Promise<PastFound[] | null>;
  /** Ends the search still going, on every PC. */
  searchPastStop(): void;
  /** The second line of a past conversation's row. */
  pastSub(nodeId: string, repoId: string, past: PastConversation): string;
  open: {
    project(item: Extract<PaletteItem, { kind: "project" }>): void;
    session(item: Extract<PaletteItem, { kind: "session" }>): void;
    bot(item: Extract<PaletteItem, { kind: "bot" }>): void;
    past(item: Extract<PaletteItem, { kind: "past" }>): void;
    address(item: Extract<PaletteItem, { kind: "address" }>): void;
  };
}

type Said = Extract<PaletteItem, { kind: "said" }>;
const groupKey = { address: "palette.address", project: "palette.projects", session: "palette.sessions", bot: "palette.bots", past: "palette.past", said: "palette.said" } as const;

/** Opens the search window: type to narrow, ↑/↓ to pick, Enter to open, Esc to close. */
export function openPalette(deps: PaletteDeps): void {
  const dialog = document.getElementById("paletteDialog") as HTMLDialogElement;
  if (dialog.open) return;
  const input = document.getElementById("paletteInput") as HTMLInputElement;
  const list = document.getElementById("paletteList") as HTMLDivElement;
  const status = document.getElementById("paletteStatus") as HTMLParagraphElement;
  input.value = "";
  input.placeholder = t("palette.placeholder");
  input.setAttribute("aria-label", t("palette.placeholder"));

  const items = deps.items();
  let hits: PaletteItem[] = [];
  /** -1: none, while a search has nothing yet. */
  let selected = 0;
  let pending = 0;
  /** The search through what was said, for the text as it is now; typing again lets go of it. */
  let words: { run: number; query: string; left: number; failed: boolean; said: Said[] } | undefined;
  let closed = false;

  const paint = () => {
    const was = hits[selected];
    hits = withWords(input.value, paletteHits(input.value, items), words?.said);
    // The address row and the one that searches are made anew on each draw: the same row if it is still there.
    // Once searched, the first found is picked, never a row above it.
    selected = was
      ? Math.max(0, hits.findIndex((h) => h === was || (h.kind === was.kind && (h.kind === "address" || h.kind === "words"))))
      : words ? hits.findIndex((h) => h.kind === "said") : 0;
    list.replaceChildren();
    let group: PaletteItem["kind"] | undefined;
    hits.forEach((item, index) => {
      if (item.kind !== group && item.kind !== "words") {
        group = item.kind;
        const head = document.createElement("div");
        head.className = "palGroup";
        head.setAttribute("role", "presentation");
        head.textContent = t(groupKey[group]);
        list.append(head);
      }
      const row = document.createElement("button");
      row.type = "button";
      row.tabIndex = -1;
      row.id = `paletteRow${index}`;
      row.className = "listRow";
      row.setAttribute("role", "option");
      const text = document.createElement("span");
      text.className = "rowText";
      const title = document.createElement("b");
      title.textContent = item.kind === "words" ? t("palette.searchSaid", { query: input.value.trim() }) : item.title;
      text.append(title);
      if (item.sub) {
        const sub = document.createElement("span");
        sub.className = "sub";
        sub.textContent = item.sub;
        text.append(sub);
      }
      if (item.kind === "said" && words) {
        const said = document.createElement("span");
        said.className = "sub";
        const [before, match, after] = marked(item.snippet, words.query);
        const mark = document.createElement("mark");
        mark.textContent = match;
        said.append(before, mark, after);
        text.append(said);
      }
      row.append(text);
      row.addEventListener("click", () => choose(item));
      list.append(row);
    });
    mark();
    const typed = input.value.trim() !== "";
    const empty = typed && hits.every((hit) => hit.kind === "words") && pending === 0 && !words?.left;
    status.classList.toggle("empty", empty);
    status.textContent = words?.left ? t("palette.searchingSaid")
      : words?.failed ? t("palette.saidFailed")
      : words?.said.length === 0 ? t("palette.saidNone")
      : typed && pending > 0 ? t("palette.loadingPast") : empty ? t("palette.empty") : "";
  };
  const mark = () => {
    list.querySelectorAll<HTMLElement>(".listRow").forEach((row, index) => {
      row.classList.toggle("sel", index === selected);
      row.setAttribute("aria-selected", String(index === selected));
      if (index === selected) row.scrollIntoView({ block: "nearest" });
    });
    input.setAttribute("aria-activedescendant", hits[selected] ? `paletteRow${selected}` : "");
  };
  const choose = (item: PaletteItem) => {
    if (item.kind === "words") {
      input.focus();
      return search();
    }
    dialog.close();
    if (item.kind === "project") deps.open.project(item);
    else if (item.kind === "session") deps.open.session(item);
    else if (item.kind === "bot") deps.open.bot(item);
    else if (item.kind === "address") deps.open.address(item);
    else deps.open.past({ ...item, kind: "past" });
  };
  const stopSearch = () => {
    if (words?.left) deps.searchPastStop();
    words = undefined;
  };
  /** Looks through what was said in every folder's past conversations; what each finds is listed as it answers. */
  const search = () => {
    stopSearch();
    const mine: NonNullable<typeof words> = { run: Date.now(), query: input.value.trim(), left: 0, failed: false, said: [] };
    words = mine;
    mine.left = eachFolder(() => words === mine, async (nodeId, repoId) => {
      const found = await deps.searchPast(nodeId, repoId, mine.query, mine.run).catch(() => null);
      if (words !== mine) return;
      mine.left--;
      mine.failed ||= found === null;
      for (const { past, snippet } of found ?? []) mine.said.push({ kind: "said", nodeId, repoId, past, title: past.title || t("past.untitled"), sub: deps.pastSub(nodeId, repoId, past), snippet });
      paint();
    });
    hits = [];
    paint();
  };

  const onInput = () => { stopSearch(); hits = []; paint(); };
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (hits.length > 0) selected = event.key === "ArrowDown" ? (selected + 1) % hits.length : (Math.max(selected, 0) + hits.length - 1) % hits.length;
      mark();
    } else if (event.key === "Enter") {
      event.preventDefault();
      const item = hits[selected];
      if (item) choose(item);
    } else if (event.key === "Escape") {
      // The search field's own Esc only empties it; the header says Esc closes.
      event.preventDefault();
      dialog.close();
    }
  };
  (document.getElementById("paletteClose") as HTMLButtonElement).onclick = () => dialog.close();
  input.addEventListener("input", onInput);
  input.addEventListener("keydown", onKey);
  dialog.addEventListener("close", () => {
    input.removeEventListener("input", onInput);
    input.removeEventListener("keydown", onKey);
    closed = true;
    stopSearch();
  }, { once: true });

  /** Asks every live PC's folders, two at a time per PC so its link is never flooded; none start once `on` is false. How many there are. */
  const eachFolder = (on: () => boolean, ask: (nodeId: string, repoId: string) => Promise<void>): number => {
    const folders = deps.folders();
    const byNode = new Map<string, string[]>();
    for (const { nodeId, repoId } of folders) byNode.set(nodeId, [...(byNode.get(nodeId) ?? []), repoId]);
    const next = async (nodeId: string, queue: string[]): Promise<void> => {
      const repoId = queue.shift();
      if (repoId === undefined || !on()) return;
      await ask(nodeId, repoId);
      return next(nodeId, queue);
    };
    for (const [nodeId, queue] of byNode) {
      void next(nodeId, queue);
      void next(nodeId, queue);
    }
    return folders.length;
  };
  // Past conversations come as each folder answers; one that fails, or answers after the window closed, adds nothing.
  pending = eachFolder(() => !closed, async (nodeId, repoId) => {
    const found = await deps.pastConversations(nodeId, repoId).catch(() => null);
    pending--;
    if (closed) return;
    for (const past of found ?? []) items.push({ kind: "past", nodeId, repoId, past, title: past.title || t("past.untitled"), sub: deps.pastSub(nodeId, repoId, past) });
    paint();
  });
  paint();
  dialog.showModal();
  input.focus();
}
