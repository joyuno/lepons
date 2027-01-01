/**
 * The numbered choice an agent is waiting on, read off the bottom of its
 * screen: Claude Code's and Codex's approval prompts ("❯ 1. Yes", "  2. Yes,
 * and don't ask again …", "  3. No …") and Claude's questions, so the phone
 * can show one button per option instead of a keypad.
 *
 * Strict on purpose -- a wrong button sends a digit into the agent:
 * the menu has to be the last thing on screen (only blank lines, rules and
 * a key-hint footer may follow it), numbered 1, 2, 3… with no gap, at least
 * two options. A numbered list in ordinary output is followed by the
 * agent's input box or more output, and so is not a menu.
 */
export interface MenuOption {
  n: number;
  label: string;
  /** The lines under it: a question option's description, or the rest of a wrapped label. */
  detail?: string;
  /**
   * Claude's "Type something." -- its digit puts the cursor in a text field
   * on that row; the answer is then typed and sent with Enter (checked
   * against Claude Code 2.1.308).
   */
  freeText?: boolean;
  /**
   * A multi-select question's row, "[ ] Red" / "[✔] Red": whether it is ticked.
   * Absent on any other menu. Its digit ticks or unticks it; Tab goes on to the
   * next question (checked against Claude Code 2.1.322).
   */
  checked?: boolean;
  /**
   * Pressed as this key rather than its digit: OpenCode's permission prompt
   * reads no digits, only Enter on what is chosen ("Allow once" when it opens)
   * and Esc to reject (checked against OpenCode 1.19.5).
   */
  key?: "enter" | "esc";
  /**
   * Pressed as these keys in turn: an unnumbered picker (Claude's "trust this
   * folder", a new MCP server) moves its cursor with the arrows and takes
   * Enter, so a row is reached from where the cursor is now, e.g.
   * ["down", "down", "enter"] (checked against Claude Code 2.1.327).
   */
  keys?: string[];
}

/** One question of several (Claude's AskUserQuestion): its header, and whether it has an answer. The last one is Submit. */
export interface MenuTab { label: string; done: boolean }

/** "←  ☐ Colors  ☒ Size  ✔ Submit  →": the questions above a menu, when it is one of several. */
const tabsLine = /^←\s+(.+?)\s+→$/;
/** 2.1.345's: "Ask  Color √   Size   Ship   Submit", a mark after each answered one. */
const askTabsLine = /^Ask\s{2,}(\S.*?)\s{2,}Submit$/;

/** A character two cells wide on a terminal: Hangul, CJK, full-width forms. */
const wide = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
/** The line up to `cells` columns, wide characters counted as two. */
function within(line: string, cells: number): string {
  let used = 0;
  let end = 0;
  for (const char of line) {
    used += wide.test(char) ? 2 : 1;
    if (used > cells) break;
    end += char.length;
  }
  return line.slice(0, end).trimEnd();
}

/**
 * The screen without OpenCode's sidebar: a wide pane gets a column on the
 * right (getting started, the folder, "• OpenCode 1.19.5" at its foot) whose
 * text shares rows with the conversation, so a menu would not be the last
 * thing on screen. Everything from the column the version line starts at goes.
 */
export function withoutSidebar(screen: readonly string[]): readonly string[] {
  const lines = withoutTasks(screen);
  const foot = lines.findLast((line) => /\s{4,}• OpenCode \d+\.\d+/.test(line));
  if (foot === undefined) return lines;
  const at = foot.indexOf("• OpenCode");
  const cells = [...foot.slice(0, at)].reduce((sum, char) => sum + (wide.test(char) ? 2 : 1), 0);
  return cells < 40 ? lines : lines.map((line) => within(line, cells));
}

/** A row of Claude's task list, "❯ ⏺ main" / "  ◯ second-review  ▰▰▱ ↓ 2.3m": the cursor, the mark (filled: the one in view), its words. */
const taskRow = /^(?:([❯›>])\s*)?([⏺●◯○])\s+(\S.*)$/;

/**
 * Claude's list of the agents and workflows at work, the last thing on screen under its prompt (2.1.358; ↓ in the prompt
 * goes into it): `main` whether the main conversation is the one in view -- an agent's takes what is typed otherwise --
 * and `cursor` the row it is on, if in it. Undefined: no list. Its first row is "main", unless a long one is scrolled past it.
 */
export function taskList(lines: readonly string[]): { start: number; main: boolean; cursor?: { row: number; main: boolean } } | undefined {
  const rows = lines.map((line) => unboxed(line).text);
  let end = rows.length;
  while (end > 0 && (rows[end - 1] === "" || tmuxBar.test(rows[end - 1]!))) end -= 1;
  let start = end;
  while (start > 0 && (taskRow.test(rows[start - 1]!) || moreRow.test(rows[start - 1]!))) start -= 1;
  const list = rows.slice(start, end).map((text) => taskRow.exec(text));
  const top = list.findIndex((row) => row?.[3] === "main");
  if (top > 0) start += top;
  else if (top < 0 && !/^↑ \d+ more$/.test(rows[start] ?? "")) return undefined;
  const tasks = list.slice(Math.max(0, top)).filter((row) => row !== null);
  if (tasks.length < (top < 0 ? 1 : 2)) return undefined;
  const at = tasks.findIndex((row) => row[1] !== undefined);
  const inView = tasks.find((row) => /[⏺●]/.test(row[2]!));
  return { start, main: inView === undefined ? top < 0 : inView[3] === "main", ...(at < 0 ? {} : { cursor: { row: at, main: tasks[at]![3] === "main" } }) };
}

/**
 * The screen without that list, nor the hints between it and the prompt ("↑/↓ to select"): its rows and its cursor read
 * as a picker's, and a session at work was said to wait on a question nobody asked.
 */
export function withoutTasks(lines: readonly string[]): readonly string[] {
  const list = taskList(lines);
  if (!list) return lines;
  const rows = lines.map((line) => unboxed(line).text);
  const under = rows.findLastIndex((text, i) => i < list.start && solidRule(text));
  const over = rows.findLastIndex((text, i) => i < under && (solidRule(text) || nameBar.test(text)));
  // Only the prompt's own box is cut under: a dialog between two rules stays whole.
  return lines.slice(0, over >= 0 && /^[❯›>](?:\s|$)/.test(rows[over + 1]!) ? under + 1 : list.start);
}

/** OpenCode's "Favorite color   Sizes   Confirm": no marks, so which have answers is not on screen. */
const opencodeTabsLine = /^(\S.*?\s{2,}\S.*?)\s{2,}Confirm$/;

/**
 * The tab line of the questions a menu belongs to: above the menu, under the rule Claude draws over its whole
 * dialog, so an older question's tabs further up are not read. Undefined for a lone question.
 */
export function menuTabs(screen: readonly string[]): MenuTab[] | undefined {
  const lines = withoutSidebar(screen);
  for (let i = (menuAt(lines)?.start ?? lines.length) - 1; i >= 0; i--) {
    if (solidRule(unboxed(lines[i]!).text)) return undefined;
    const opencode = opencodeTabsLine.exec(unboxed(lines[i]!).text);
    if (opencode) return [...opencode[1]!.split(/\s{2,}/), "Submit"].map((label) => ({ label: label.trim().slice(0, 40), done: false }));
    const asked = askTabsLine.exec(unboxed(lines[i]!).text);
    if (asked) {
      const tabs = asked[1]!.split(/\s{2,}/).map((part) => /^(.+?)(\s+[√✔✓])?$/.exec(part)!).map((tab) => ({ label: tab[1]!.slice(0, 40), done: tab[2] !== undefined }));
      return [...tabs, { label: "Submit", done: false }];
    }
    const match = tabsLine.exec(unboxed(lines[i]!).text);
    if (!match) continue;
    // Windows' Claude Code draws them in ASCII: "[ ] Colors  [×] Size  √ Submit".
    const tabs = match[1]!.split(/\s{2,}/).map((part) => /^([☐☒✔√]|\[[^\]]\])\s*(.+)$/.exec(part.trim())).filter((tab): tab is RegExpExecArray => tab !== null)
      .map((tab) => ({ label: tab[2]!.slice(0, 40), done: tab[1] === "☒" || /^\[[^ \]]\]$/.test(tab[1]!) }));
    return tabs.length >= 2 ? tabs : undefined;
  }
  return undefined;
}

/** A multi-select row's box: "[ ]" or "[✔]" (or "[x]"), before its label. */
const box = /^\[([ ✔✓×xX√])\]\s*/;

const rule = /^[\s─━═╌╍┄┅╭╮╰╯┌┐└┘├┤┬┴┼│┃║]*$/;
/** A rule that is drawn, not a blank line. */
const solidRule = (text: string) => text !== "" && rule.test(text);
// "↑"/"↓": Claude's mark on the first or last option a short pane's window shows, when more are past it (2.1.346).
const option = /^((?:[❯›>▶➜→*↑↓]\s*)?)(\d)[.)]\s+(\S.*)$/;
/** Claude's rows for the options a short pane's window hides: "↑ 1 more" over the first one shown, "↓ 3 more" under the last (2.1.346). */
const moreRow = /^[↑↓] (\d+) more$/;
/** Or its key hint's count of them, above and below: "↑ 6 more lines · +1 more option". */
const moreHint = /\+(\d+) more options?\b/;
/** A multi-select's Submit/Next row with the cursor on it: its mark left of the options' text ("  >    Submit" in 2.1.345). */
const markedGoesOn = /^[❯›>]\s*(?:Submit|Next|Review)$/;
/** "Esc to cancel · Tab to amend", "Enter to select · ↑/↓ to navigate", "enter confirm · esc skip", "ctrl+g to edit in Notepad · …". */
const footer = /\b(esc|enter|cancel|confirm|navigate)\b|↑|↓|\bctrl\+\w\b/i;
/** Claude Code's bar under a named session (`--name`): a rule with the name in it. */
const nameBar = /^[─━═╌╍┄┅-]{3,}\s+\S.*?(?:\s+[─━═╌╍┄┅-]+)?$/;
/** tmux's status line, which a session in tmux has under everything: `[name] 0:bash* "title" 13:50 05-Nov-26`. */
const tmuxBar = /^\[.*"[^"]*"\s+\d{1,2}:\d{2}\b/;
/** A row whose digit opens a text field: Claude's "Type something." ("Type something else" from 2.1.345) and its plan's "Tell Claude what to change", OpenCode's. */
const freeText = /^(type something(?: else)?|something else|type your own answer|tell claude what to change|other|직접 입력|기타)\.?$/i;
/** OpenCode's permission prompt: a row of three buttons, the screen's last, under "△ Permission required". */
const permissionRow = /^Allow once\s{2,}Allow always\s{2,}Reject\b/;

/** A screen line without its box's side borders: the text, and how far it is indented. */
function unboxed(line: string): { text: string; indent: number } {
  const inner = line.replace(/^\s*[│┃║]/, "").replace(/[│┃║]\s*$/, "").trimEnd();
  const text = inner.trimStart();
  return { text, indent: inner.length - text.length };
}

/**
 * OpenCode's permission prompt as two buttons: once (Enter, as it opens on
 * it) and reject (Esc). "Allow always" asks again before it takes, and only
 * arrow keys reach it, so it stays the PC's. The request is the first line
 * under the title: "→ Edit a.txt", "# Shell command".
 */
function opencodePermission(rows: ReadonlyArray<{ text: string }>): { options: MenuOption[]; start: number } | undefined {
  const last = rows.findLastIndex(({ text }) => text !== "" && !rule.test(text));
  if (last < 0 || !permissionRow.test(rows[last]!.text)) return undefined;
  const title = rows.findLastIndex(({ text }) => /^△\s*Permission required$/.test(text));
  if (title < 0 || last - title > 30) return undefined;
  const request = rows.slice(title + 1, last).map(({ text }) => text).find((text) => text !== "" && !rule.test(text));
  return {
    options: [
      { n: 1, label: "Allow once", ...(request ? { detail: request.slice(0, 200) } : {}), key: "enter" },
      { n: 2, label: "Reject", key: "esc" },
    ],
    start: last,
  };
}

/** "❯ No, exit": the cursor's row of an unnumbered picker. */
const cursorRow = /^[❯>]\s+(\S.*)$/;

/** What Claude keeps on a short pane's last row while it asks about a folder (2.1.358): under the key hints, part of no menu. */
export const trustBar = /^Trusting: \S/;

/**
 * An unnumbered picker's rows with each label a narrow pane wrapped made one again: its second line starts in the
 * labels' column, as another option would ("Yes, I trust this repository and my home" / "folder"). One it is when its
 * first word had no room on the row over it -- `screen`'s width by the rule the dialog opens with, of which some keep
 * two columns free -- and it does not start as an option does, with a capital (all capitals is a name inside one:
 * "MCP"). Undefined when a short pane has the rule scrolled off and a row may be such a second line: a choice that is
 * none would send the arrows to the wrong one.
 */
export function unwrapRows<Row extends { text: string; indent: number }>(block: readonly Row[], screen: ReadonlyArray<{ text: string; indent: number }>, start: number): Row[] | undefined {
  const drawn = ruleOver(screen, start);
  // The pane is at least as wide as its longest row.
  const width = drawn ?? Math.max(...screen.map(({ text, indent }) => indent + text.length));
  const whole: Row[] = [];
  let ends = 0;
  for (const row of block) {
    const over = whole.at(-1);
    if (over && ends + 1 + row.text.split(" ")[0]!.length >= width - 1 && /^(?:[a-z(]|[A-Z]{2,}\b)/.test(row.text)) {
      if (drawn === undefined) return undefined;
      whole[whole.length - 1] = { ...over, text: `${over.text} ${row.text}` };
    } else whole.push(row);
    ends = row.indent + row.text.length;
  }
  return whole;
}

/** How wide the pane's dialog is: the rule drawn close over row `at`. */
const ruleOver = (rows: ReadonlyArray<{ text: string }>, at: number): number | undefined =>
  rows.slice(Math.max(0, at - 30), at).findLast(({ text }) => /^[─━═]{10,}$/.test(text))?.text.length;

/**
 * Claude's unnumbered pickers ("❯ No, exit" / "  Yes, I trust this folder" over "Enter to confirm · Esc to
 * cancel"). Only with a key-hint footer under them (`end`: where that tail starts), as 2 to 6 rows right above it
 * with a blank line over them -- a short pane has no room for one: its rows are the last in the cursor's column, in a
 * dialog under its rule -- one of them the cursor's, none numbered, every label starting in the same column.
 * Each option carries the arrows from the cursor's row to its own, then Enter.
 */
function cursorMenu(rows: ReadonlyArray<{ text: string; indent: number }>, end: number): { options: MenuOption[]; start: number } | undefined {
  let start = end;
  while (start > 0 && !rule.test(rows[start - 1]!.text)) start -= 1;
  if (start === 0) return undefined;
  const columnOf = ({ text, indent }: { text: string; indent: number }) => indent + text.length - (cursorRow.exec(text)?.[1] ?? text).length;
  if (rows[start - 1]!.text !== "") {
    const marked = rows.findLast(({ text }, i) => i >= start && i < end && cursorRow.test(text));
    if (!marked) return undefined;
    let first = end;
    while (first > start && columnOf(rows[first - 1]!) === columnOf(marked)) first -= 1;
    if (first === start) return undefined;
    start = first;
  }
  const block = unwrapRows(rows.slice(start, end), rows, start);
  if (!block || block.length < 2 || block.length > 6) return undefined;
  const cursor = block.findIndex(({ text }) => cursorRow.test(text));
  if (cursor < 0 || block.filter(({ text }) => cursorRow.test(text)).length !== 1 || block.some(({ text }) => option.test(text))) return undefined;
  const labels = block.map(({ text, indent }) => {
    const label = cursorRow.exec(text)?.[1] ?? text;
    return { label, column: indent + text.length - label.length };
  });
  if (labels.some(({ column }) => column !== labels[0]!.column)) return undefined;
  return {
    options: labels.map(({ label }, i) => ({
      n: i + 1,
      label: label.replace(/\s+/g, " ").slice(0, 120),
      keys: [...Array<string>(Math.abs(i - cursor)).fill(i > cursor ? "down" : "up"), "enter"],
    })),
    start,
  };
}

export function menuFrom(lines: readonly string[]): MenuOption[] | undefined {
  return menuAt(lines)?.options;
}

/**
 * How many of the menu's options a short pane's window hides: Claude 2.1.346 scrolls a menu taller than the pane, and
 * menuFrom reads only the ones shown. 0 when all show.
 */
export function menuHidden(lines: readonly string[]): number {
  return menuAt(lines)?.hidden ?? 0;
}

/** menuFrom's reading, with the row its first option is on (in withoutSidebar(lines)) and how many it hides (menuHidden). */
function menuAt(lines: readonly string[]): { options: MenuOption[]; start: number; hidden: number } | undefined {
  const rows = withoutSidebar(lines).map(unboxed);
  const permission = opencodePermission(rows);
  if (permission) return { ...permission, hidden: 0 };
  // The tail: blank lines, rules, what Lepons' own sessions have below everything, and at most two key-hint lines.
  let end = rows.length;
  let hints = 0;
  let hinted = 0;
  while (end > 0) {
    const { text } = rows[end - 1]!;
    if (text === "" || rule.test(text) || nameBar.test(text) || tmuxBar.test(text) || trustBar.test(text)) end -= 1;
    else if (!option.test(text) && !moreRow.test(text) && footer.test(text) && hints < 2) {
      hints += 1;
      hinted = Math.max(hinted, Number(moreHint.exec(text)?.[1] ?? 0));
      end -= 1;
    } else break;
  }
  // From the last "1." above that -- or in a window, from the first option it shows, or the "↑ 1 more" over it --
  // everything down to the tail must be the menu.
  let found: { options: MenuOption[]; start: number; hidden: number } | undefined;
  for (let i = end - 1; i >= 0; i--) {
    const { text } = rows[i]!;
    const n = option.exec(text)?.[2];
    if (n === undefined && !moreRow.test(text)) continue;
    const numbered = numberedMenu(rows, i, end, hinted);
    if (numbered) found = { ...numbered, start: i };
    else if (found) break;
    if (n === "1") break;
  }
  if (found) return found;
  const picker = hints > 0 ? cursorMenu(rows, end) : undefined;
  return picker && { ...picker, hidden: 0 };
}

function numberedMenu(rows: ReadonlyArray<{ text: string; indent: number }>, start: number, end: number, hinted: number): { options: MenuOption[]; hidden: number } | undefined {
  const options: MenuOption[] = [];
  let indent = 0;
  let more = 0;
  for (let i = start; i < end; i++) {
    const row = rows[i]!;
    const match = option.exec(row.text);
    const past = moreRow.exec(row.text);
    if (match) {
      const n = Number(match[2]);
      // 1, 2, 3…; a window's first one shown may be any, with what it hides counted above it or in the hint.
      if (options.length > 0 ? n !== options[options.length - 1]!.n + 1 : n !== 1 && more === 0 && hinted === 0) return undefined;
      options.push({ n, label: match[3]!.trim() });
      indent = row.indent + match[1]!.length;
    } else if (past) {
      more += Number(past[1]);
    } else if (row.text === "" || rule.test(row.text)) {
      // Claude sets its last options apart with a rule; a blank line may sit between options.
      continue;
    } else if ((row.indent > indent || markedGoesOn.test(row.text)) && options.length > 0) {
      const last = options[options.length - 1]!;
      last.detail = last.detail === undefined ? row.text : `${last.detail} ${row.text}`;
    } else {
      return undefined;
    }
  }
  const hidden = Math.max(more, hinted);
  // A window may show one option alone.
  if (options.length < (hidden > 0 ? 1 : 2)) return undefined;
  const multi = options.some(({ label }) => box.test(label));
  return { hidden, options: options.map(({ n, label, detail }) => {
    const ticked = multi ? box.exec(label) : null;
    const name = (ticked ? label.slice(ticked[0].length) : label).trim();
    // Under a multi-select's last row: its button, "Next" (or "Submit" on the last question, "Review"), no description.
    const said = multi && detail !== undefined ? detail.replace(/(?:^|\s)(?:[❯›>]\s*)?(?:Next|Submit|Review)$/, "").trim() : detail;
    return {
      n,
      label: name.replace(/\s+/g, " ").slice(0, 120),
      ...(said === undefined || said === "" ? {} : { detail: said.replace(/\s+/g, " ").slice(0, 200) }),
      ...(freeText.test(name) ? { freeText: true } : {}),
      ...(ticked ? { checked: ticked[1] !== " " } : {}),
    };
  }) };
}

/**
 * Whether the screen asks `aimed` still (menus as labels joined by "|", activity.menu's): the same, or the same but
 * for its free-text row, which typing an answer renames to the words typed (fixtures claude-345-ask-field, -typed).
 */
export function sameAsk(aimed: string, now: string): boolean {
  if (now === aimed) return true;
  const labels = aimed.split("|");
  const at = labels.findIndex((label) => freeText.test(label));
  if (at < 0) return false;
  const before = labels.slice(0, at).map((label) => `${label}|`).join("");
  const after = labels.slice(at + 1).map((label) => `|${label}`).join("");
  // As many rows: with the free-text row last, a longer menu would start the same.
  return now.split("|").length === labels.length && now.startsWith(before) && now.endsWith(after);
}

/**
 * What the menu at the foot of the screen asks: the paragraph right over its first option (up to two blank lines or
 * rules between), its lines joined. It ends at a blank line, a rule, a tab line or an older list's option, and holds
 * 20 lines at most, so Claude's header chip ("☐ Color", a blank line over the question) is no part of it.
 */
export function menuQuestion(screen: readonly string[]): string | undefined {
  const lines = withoutSidebar(screen);
  const found = menuAt(lines);
  if (!found) return undefined;
  const rows = lines.map(unboxed);
  // Claude's workflow approval: what it asks is over the workflow's own words, not right over the options.
  const flow = rows.findLastIndex(({ text }, at) => at < found.start && text === "Run a dynamic workflow?");
  if (flow >= 0 && !rows.slice(flow, found.start).some(({ text }) => solidRule(text))) {
    const about = rows.slice(flow + 1, found.start).findIndex(({ text }) => text !== "");
    const words = about < 0 ? [] : rows.slice(flow + 1 + about, found.start).map(({ text }) => text);
    const over = words.indexOf("");
    return [rows[flow]!.text, ...(over < 0 ? words : words.slice(0, over))].join(" ").replace(/\s+/g, " ").slice(0, 2000);
  }
  let i = found.start - 1;
  for (let skipped = 0; i >= 0 && skipped < 2 && rule.test(rows[i]!.text); skipped++) i -= 1;
  const said: string[] = [];
  for (; i >= 0 && said.length < 20; i--) {
    const { text } = rows[i]!;
    if (rule.test(text) || tabsLine.test(text) || askTabsLine.test(text) || opencodeTabsLine.test(text) || option.test(text)) break;
    said.unshift(text);
  }
  const text = said.join(" ").replace(/\s+/g, " ").trim().slice(0, 2000);
  return text === "" ? undefined : text;
}
