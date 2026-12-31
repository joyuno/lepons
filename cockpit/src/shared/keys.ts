// Key names an AI passes to the browser tools ("Enter", "Control+a") turned
// into what webContents.sendInputEvent takes: its own names for the arrows.

/** This long after the person's last key they count as typing: an AI's click then leaves the keyboard alone. */
export const TYPED_MS = 5000;

/** `char`: the key also types a character (a second event, as from a keyboard). */
export interface PageKey { keyCode: string; modifiers: Array<"alt" | "control" | "meta" | "shift">; char: boolean }

const MODIFIERS: Record<string, PageKey["modifiers"][number]> = { Alt: "alt", Control: "control", Meta: "meta", Shift: "shift" };

const NAMED: Record<string, string> = { ArrowLeft: "Left", ArrowUp: "Up", ArrowRight: "Right", ArrowDown: "Down" };
for (const name of ["Enter", "Tab", "Space", "Escape", "Backspace", "Delete", "Home", "End", "PageUp", "PageDown"]) NAMED[name] = name;
for (let n = 1; n <= 12; n++) NAMED[`F${n}`] = `F${n}`;

export function parseKey(name: string): PageKey | undefined {
  const parts = name.split("+");
  const main = parts.pop()!;
  const modifiers: PageKey["modifiers"] = [];
  for (const part of parts) {
    if (!Object.hasOwn(MODIFIERS, part)) return undefined;
    modifiers.push(MODIFIERS[part]!);
  }
  // Alt/Control/Meta + Enter must not also type a newline.
  if (Object.hasOwn(NAMED, main)) return { keyCode: NAMED[main]!, modifiers, char: (main === "Enter" || main === "Space") && modifiers.every((each) => each === "shift") };
  return /^[a-zA-Z0-9]$/.test(main) ? { keyCode: main, modifiers, char: modifiers.length === 0 } : undefined;
}
