/** A tracking mode without drag reports could not follow a drag handed to the program. */
export function reportsDrags(tracking: string): boolean {
  return tracking === "drag" || tracking === "any";
}

/**
 * xterm can only select what is on its screen. While a program tracks the mouse
 * (tmux, Claude Code's fullscreen view) the text beyond that screen is the
 * program's, so a drag that goes looking for it -- past the top or bottom, or
 * by the wheel -- has to be handed to the program, which can scroll and select it.
 * Only a full row past the text, and a cell from the press: the hand drifting a
 * few px under the last line, or a click's slip, stays xterm's selection. Handed
 * over, Claude Code copied the few cells it was given on the release (seen 11/30
 * as text copied out of nowhere while typing in its prompt).
 */
export function handsOver(
  tracking: string,
  press: { x: number; y: number },
  at: { x: number; y: number },
  box: { left: number; right: number; top: number; bottom: number },
  cols: number,
  rows: number,
): boolean {
  const cell = (box.right - box.left) / cols;
  const row = (box.bottom - box.top) / rows;
  const past = at.y < box.top - row || at.y >= box.bottom + row;
  const moved = Math.abs(at.x - press.x) >= cell || Math.abs(at.y - press.y) >= row;
  return reportsDrags(tracking) && past && moved;
}

/**
 * A key that types (a letter, a space, Enter, Backspace, the IME composing Korean: keyCode 229) lets go of a
 * selection left on the screen, so a later Ctrl+C interrupts instead of copying it. xterm lets go only once typing
 * reaches the program, which a syllable still composing never does. Moving, Ctrl/Cmd/Alt chords (Ctrl+C itself) and
 * Shift with the arrows keep it.
 */
export function clearsSelection(event: { type: string; key: string; keyCode: number; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean {
  if (event.type !== "keydown" || event.ctrlKey || event.metaKey || event.altKey) return false;
  return event.key.length === 1 || event.key === "Enter" || event.key === "Backspace" || event.key === "Process" || event.keyCode === 229;
}

/**
 * Ctrl+C (Cmd+C on a Mac: `ctrl` false) with `selection` on the screen: copies it when it holds more than blanks;
 * does nothing within a second of a drag the program took and copied itself (handsOver), where habit brings a Ctrl+C
 * that must not interrupt the agent; otherwise it is the program's -- SIGINT, the clipboard left as it was.
 */
export function ctrlCDoes(selection: string, ctrl: boolean, sinceHandOffMs: number): "copy" | "swallow" | "pass" {
  if (selection.trim() !== "") return "copy";
  return ctrl && sinceHandOffMs < 1000 ? "swallow" : "pass";
}

/**
 * Where a handed-over drag is reported, held above the last `statusRows` rows.
 * Those are tmux's status line: a drag there neither scrolls, nor copies when
 * it ends there. The row above is where tmux keeps scrolling down. Lepons' own
 * tmux sessions turn the status line off (0); a program off tmux keeps the
 * one-row margin it always had.
 *
 * ponytail: assumes a status line, when there is one, is one row at the
 * bottom; with `status-position top`, releasing above the screen would not
 * copy. Ask tmux for its layout if an operator's configuration ever needs it.
 */
export function reportedY(y: number, top: number, bottom: number, rows: number, statusRows = 1): number {
  return Math.min(y, bottom - (statusRows * (bottom - top)) / rows - 1);
}

/**
 * Beside the press, on its row: tmux ignores a first drag that stays in the
 * pressed cell, and takes the selection's start from the press regardless. More
 * than one cell away, as a mouse event's coordinates are cut to whole pixels.
 */
export function firstDragX(x: number, left: number, right: number, cols: number): number {
  const away = (1.5 * (right - left)) / cols;
  return x < left + (right - left) / 2 ? x + away : x - away;
}
