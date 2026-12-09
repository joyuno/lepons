import { BlockType, Decoration, type DecorationSet, EditorView, GutterMarker, WidgetType, gutter } from "@codemirror/view";
import { EditorState, type Range, StateEffect, StateField, Text } from "@codemirror/state";
import { LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { classHighlighter, highlightTree } from "@lezer/highlight";
import { type DiffDoc, type DiffFile, type DiffHead, type DiffRow, type DiffWords, diffDocument, memoText } from "./git-changes.ts";
import { lucideIcon } from "./lucide.ts";

/**
 * The changes tab's diff: one read-only CodeMirror view holding every file top
 * to bottom (the document `diffDocument` lays out), old/new line numbers in two
 * gutters, file heads as block widgets, and a 💬 button for a note on a line.
 */
export type DiffViewWords = DiffWords & { memo: string; memoPlaceholder: string; deleted: string };
export interface DiffView {
  element: HTMLElement;
  show(files: DiffFile[], o: { cut: boolean; excluded(path: string): boolean; folded: ReadonlySet<string>; secret(path: string): boolean }): void;
  scrollTo(path: string): void;
  destroy(): void;
}

// The same values as editor.ts's theme, less what a read-only view never shows.
const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--ground)", color: "var(--text)" },
  ".cm-scroller": { fontFamily: "var(--code-font, var(--mono))", fontSize: "var(--code-size, 12.5px)", lineHeight: "1.55" },
  // No line after the numbers: the add/remove colours already end there, and a rule read as a second edge.
  ".cm-gutters": { backgroundColor: "var(--ground)", color: "var(--muted)", borderRight: "0" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "color-mix(in srgb, var(--link) 35%, transparent)",
  },
});

const MAX_HIGHLIGHT = 512 * 1024;
const lineClass: Partial<Record<DiffRow["kind"], Decoration>> = {
  "+": Decoration.line({ class: "gdAdd" }),
  "-": Decoration.line({ class: "gdDel" }),
  "@": Decoration.line({ class: "gdMute" }),
  "\\": Decoration.line({ class: "gdMute" }),
  note: Decoration.line({ class: "gdMute" }),
};
const isCode = (r: DiffRow | undefined) => r?.kind === "+" || r?.kind === "-" || r?.kind === " ";

class Num extends GutterMarker {
  n: string;
  constructor(n: string) { super(); this.n = n; }
  override eq(o: Num) { return o.n === this.n; }
  override toDOM() { return document.createTextNode(this.n); }
}

class Head extends WidgetType {
  head: DiffHead; secret: boolean; folded: boolean; fold: (path: string) => void;
  constructor(head: DiffHead, secret: boolean, folded: boolean, fold: (path: string) => void) {
    super(); this.head = head; this.secret = secret; this.folded = folded; this.fold = fold;
  }
  override eq(o: Head) {
    return o.head.label === this.head.label && o.head.path === this.head.path && o.head.dim === this.head.dim && o.secret === this.secret && o.folded === this.folded;
  }
  override get estimatedHeight() { return 30; }
  override toDOM() {
    const div = document.createElement("div");
    div.className = "gdHead" + (this.head.dim ? " gdDim" : "") + (this.secret ? " gdSecret" : "");
    div.textContent = this.head.label;
    if (this.secret) {
      // A secret file's diff starts folded: the head is its open/close button.
      div.tabIndex = 0;
      div.role = "button";
      div.ariaExpanded = String(!this.folded);
      div.addEventListener("click", () => this.fold(this.head.path));
      div.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        this.fold(this.head.path);
      });
    }
    return div;
  }
}

const markOf = new Map<string, Decoration>();
const mark = (cls: string) => {
  let m = markOf.get(cls);
  if (!m) markOf.set(cls, (m = Decoration.mark({ class: cls })));
  return m;
};

const setDecos = StateEffect.define<DecorationSet>();
const addMarks = StateEffect.define<Range<Decoration>[]>();
const decos = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setDecos)) set = e.value;
      else if (e.is(addMarks)) set = set.update({ add: e.value, sort: true });
    }
    return set;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function createDiffView(on: { memo(text: string): void; canMemo(): boolean; toggleFold(path: string): void }, words: DiffViewWords): DiffView {
  let rows: DiffRow[] = [];
  let heads: DiffHead[] = [];
  let width = "000";
  let gen = 0;   // bumped by every show(): a language that loads late for an older doc is dropped
  const numGutter = (pick: (r: DiffRow) => number | undefined) => gutter({
    lineMarker(view, line) {
      const n = rows[view.state.doc.lineAt(line.from).number - 1];
      const v = n && pick(n);
      return v === undefined ? null : new Num(String(v));
    },
    lineMarkerChange: (u) => u.docChanged,
    initialSpacer: () => new Num(width),
    updateSpacer: (s, u) => (u.docChanged ? new Num(width) : s),
  });

  const element = document.createElement("div");
  element.className = "gitDiff";
  const view = new EditorView({
    parent: element,
    state: EditorState.create({
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        syntaxHighlighting(classHighlighter),
        theme,
        numGutter((r) => r.old),
        numGutter((r) => r.new),
        decos,
      ],
    }),
  });

  // 💬: one button following the hovered code row, one input under the row it was clicked on.
  const button = document.createElement("button");
  button.type = "button";
  button.className = "gdMemoBtn";
  button.title = words.memo;
  button.append(lucideIcon("messageSquare"), words.memo);
  button.hidden = true;
  const input = document.createElement("input");
  input.className = "gdMemo";
  input.placeholder = words.memoPlaceholder;
  input.hidden = true;
  element.append(button, input);
  let hovered: number | undefined;   // doc line under the pointer
  let memo: { line: number; row: DiffRow; text: string } | undefined;

  const topOf = (line: number, below: boolean) => {
    // A refresh may have shortened the doc under an open note.
    const block = view.lineBlockAt(view.state.doc.line(Math.min(line, view.state.doc.lines)).from);
    return view.documentTop + (below ? block.bottom : block.top) - element.getBoundingClientRect().top;
  };
  const hideButton = () => { button.hidden = true; hovered = undefined; };
  const closeMemo = () => { input.hidden = true; memo = undefined; };
  const placeMemo = () => {
    if (!memo) return;
    input.style.top = `${topOf(memo.line, true)}px`;
    // The gutters stay put when the view scrolls sideways; the content does not.
    input.style.left = `${view.dom.querySelector(".cm-gutters")!.getBoundingClientRect().right - element.getBoundingClientRect().left}px`;
  };

  view.dom.addEventListener("mousemove", (e) => {
    const block = view.elementAtHeight(e.clientY - view.documentTop);
    const line = block.type === BlockType.Text ? view.state.doc.lineAt(block.from).number : undefined;
    if (line === undefined || !isCode(rows[line - 1]) || !on.canMemo()) return hideButton();
    if (line === hovered && !button.hidden) return;
    hovered = line;
    button.style.top = `${topOf(line, false)}px`;
    button.hidden = false;
  });
  element.addEventListener("mouseleave", hideButton);
  view.scrollDOM.addEventListener("scroll", () => { hideButton(); placeMemo(); });
  button.addEventListener("click", () => {
    const row = hovered === undefined ? undefined : rows[hovered - 1];
    if (hovered === undefined || !row) return;
    memo = { line: hovered, row, text: view.state.doc.line(hovered).text };
    input.value = "";
    input.hidden = false;
    hideButton();
    placeMemo();
    input.focus();
  });
  input.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;   // Enter that ends a Korean syllable is not a send
    if (e.key === "Escape") closeMemo();
    else if (e.key === "Enter" && memo && input.value.trim()) {
      on.memo(memoText(memo.row.path, memo.row, memo.text, input.value, words.deleted));
      closeMemo();
    }
  });

  // ponytail: a file's old and new lines are parsed as one snippet, so colour can be slightly off across a hunk.
  const highlight = (doc: DiffDoc, text: Text) => {
    const g = gen;
    const loads = doc.heads.map(async (h, k): Promise<Range<Decoration>[]> => {
      const end = doc.heads[k + 1]?.line ?? doc.rows.length + 1;
      const lines: number[] = [];
      for (let n = h.line; n < end; n++) if (isCode(doc.rows[n - 1])) lines.push(n);
      if (!lines.length) return [];
      const texts = lines.map((n) => text.line(n).text);
      const snippet = texts.join("\n");
      if (snippet.length > MAX_HIGHLIGHT) return [];
      const desc = LanguageDescription.matchFilename(languages, h.path.slice(h.path.lastIndexOf("/") + 1));
      const support = await desc?.load().catch(() => undefined);
      if (!support || g !== gen) return [];
      const marks: Range<Decoration>[] = [];
      let i = 0, start = 0;   // snippet line i begins at offset `start`
      highlightTree(support.language.parser.parse(snippet), classHighlighter, (from, to, cls) => {
        const m = mark(cls);
        while (from < to) {
          while (from > start + texts[i]!.length) { start += texts[i]!.length + 1; i++; }
          const segEnd = Math.min(to, start + texts[i]!.length);
          const base = text.line(lines[i]!).from - start;
          if (segEnd > from) marks.push(m.range(base + from, base + segEnd));
          from = start + texts[i]!.length + 1;
        }
      });
      return marks;
    });
    // One dispatch once every language is in: each addMarks rebuilds the whole set.
    void Promise.all(loads).then((per) => {
      const marks = per.flat();
      if (g === gen && marks.length) view.dispatch({ effects: addMarks.of(marks) });
    });
  };

  return {
    element,
    show(files, o) {
      const doc = diffDocument(files, { ...o, words });
      gen++;
      rows = doc.rows;
      heads = doc.heads;
      let max = 0;
      for (const r of rows) max = Math.max(max, r.old ?? 0, r.new ?? 0);
      width = "9".repeat(String(max).length);
      const text = Text.of(doc.text.split("\n"));
      const ranges: Range<Decoration>[] = [];
      rows.forEach((r, i) => { const d = lineClass[r.kind]; if (d) ranges.push(d.range(text.line(i + 1).from)); });
      for (const h of heads) {
        const widget = new Head(h, o.secret(h.path), o.folded.has(h.path), (p) => on.toggleFold(p));
        ranges.push(Decoration.widget({ widget, block: true, side: -1 }).range(text.line(h.line).from));
      }
      hideButton();
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        effects: setDecos.of(Decoration.set(ranges, true)),
      });
      highlight(doc, text);
    },
    scrollTo(path) {
      const h = heads.find((x) => x.path === path);
      // CodeMirror scrolls to the line's glyphs, not the head above it, so leave the
      // head's height as margin: one text line, .gdHead's 13px of padding and border
      // in index.html, and ~3px for the glyph sitting inside its line box.
      if (h) view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.line(h.line).from, { y: "start", yMargin: view.defaultLineHeight + 16 }) });
    },
    destroy() {
      gen++;
      view.destroy();
    },
  };
}
