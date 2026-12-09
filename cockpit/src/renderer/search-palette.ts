import { t } from "../i18n/i18n.ts";
import type { PastConversation } from "../shared/ipc.ts";
import { paletteHits, type PaletteItem } from "./palette-hits.ts";

/** What the search window reads and does. It never reaches `window.cockpit` itself: main.ts hands everything in. */
export interface PaletteDeps {
  /** Projects, sessions and bots. */
  items(): PaletteItem[];
  /** The folders of PCs that are live: only those are asked for past conversations. */
  folders(): Array<{ nodeId: string; repoId: string }>;
  pastConversations(nodeId: string, repoId: string): Promise<PastConversation[] | null>;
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

const groupKey = { address: "palette.address", project: "palette.projects", session: "palette.sessions", bot: "palette.bots", past: "palette.past" } as const;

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
  let selected = 0;
  let pending = 0;
  let closed = false;

  const paint = () => {
    const was = hits[selected];
    hits = paletteHits(input.value, items);
    // The address row is made anew on each draw: it is the same row if it is still there.
    selected = Math.max(0, was ? hits.findIndex((h) => h === was || (was.kind === "address" && h.kind === "address")) : 0);
    list.replaceChildren();
    let group: PaletteItem["kind"] | undefined;
    hits.forEach((item, index) => {
      if (item.kind !== group) {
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
      title.textContent = item.title;
      text.append(title);
      if (item.sub) {
        const sub = document.createElement("span");
        sub.className = "sub";
        sub.textContent = item.sub;
        text.append(sub);
      }
      row.append(text);
      row.addEventListener("click", () => choose(item));
      list.append(row);
    });
    mark();
    const typed = input.value.trim() !== "";
    const empty = typed && hits.length === 0 && pending === 0;
    status.classList.toggle("empty", empty);
    status.textContent = typed && pending > 0 ? t("palette.loadingPast") : empty ? t("palette.empty") : "";
  };
  const mark = () => {
    list.querySelectorAll<HTMLElement>(".listRow").forEach((row, index) => {
      row.classList.toggle("sel", index === selected);
      row.setAttribute("aria-selected", String(index === selected));
      if (index === selected) row.scrollIntoView({ block: "nearest" });
    });
    input.setAttribute("aria-activedescendant", hits.length > 0 ? `paletteRow${selected}` : "");
  };
  const choose = (item: PaletteItem) => {
    dialog.close();
    if (item.kind === "project") deps.open.project(item);
    else if (item.kind === "session") deps.open.session(item);
    else if (item.kind === "bot") deps.open.bot(item);
    else if (item.kind === "address") deps.open.address(item);
    else deps.open.past(item);
  };

  const onInput = () => { hits = []; paint(); };
  const onKey = (event: KeyboardEvent) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (hits.length > 0) selected = (selected + (event.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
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
  }, { once: true });

  // Past conversations come as each folder answers; one that fails, or answers after the window closed, adds nothing.
  // Two folders at a time per PC, so opening the window never floods a PC's link; none start once it closed.
  const byNode = new Map<string, string[]>();
  for (const { nodeId, repoId } of deps.folders()) byNode.set(nodeId, [...(byNode.get(nodeId) ?? []), repoId]);
  const next = async (nodeId: string, queue: string[]): Promise<void> => {
    const repoId = queue.shift();
    if (repoId === undefined || closed) return;
    const found = await deps.pastConversations(nodeId, repoId).catch(() => null);
    pending--;
    if (closed) return;
    for (const past of found ?? []) items.push({ kind: "past", nodeId, repoId, past, title: past.title || t("past.untitled"), sub: deps.pastSub(nodeId, repoId, past) });
    paint();
    return next(nodeId, queue);
  };
  for (const [nodeId, queue] of byNode) {
    pending += queue.length;
    void next(nodeId, queue);
    void next(nodeId, queue);
  }
  paint();
  dialog.showModal();
  input.focus();
}
