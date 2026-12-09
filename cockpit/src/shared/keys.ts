// Key names an AI passes to the browser tools ("Enter", "Control+a") turned
// into the fields of a CDP Input.dispatchKeyEvent call.

export interface CdpKey { key: string; code: string; windowsVirtualKeyCode: number; modifiers: number; text?: string }

// CDP modifier bits.
const MODIFIERS: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

const NAMED: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  Enter: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", vk: 9 }, // no text, as in Playwright's key layout
  Space: { key: " ", code: "Space", vk: 32, text: " " },
  Escape: { key: "Escape", code: "Escape", vk: 27 },
  Backspace: { key: "Backspace", code: "Backspace", vk: 8 },
  Delete: { key: "Delete", code: "Delete", vk: 46 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  Home: { key: "Home", code: "Home", vk: 36 },
  End: { key: "End", code: "End", vk: 35 },
  PageUp: { key: "PageUp", code: "PageUp", vk: 33 },
  PageDown: { key: "PageDown", code: "PageDown", vk: 34 },
};
for (let n = 1; n <= 12; n++) NAMED[`F${n}`] = { key: `F${n}`, code: `F${n}`, vk: 111 + n };

export function parseKey(name: string): CdpKey | undefined {
  const parts = name.split("+");
  const main = parts.pop()!;
  let modifiers = 0;
  for (const m of parts) {
    const bit = MODIFIERS[m];
    if (bit === undefined) return undefined;
    modifiers |= bit;
  }
  const named = Object.hasOwn(NAMED, main) ? NAMED[main] : undefined;
  if (named) {
    const out: CdpKey = { key: named.key, code: named.code, windowsVirtualKeyCode: named.vk, modifiers };
    // Alt/Control/Meta + Enter must not also type a newline.
    if (named.text !== undefined && (modifiers & 7) === 0) out.text = named.text;
    return out;
  }
  if (!/^[a-zA-Z0-9]$/.test(main)) return undefined;
  const upper = main.toUpperCase();
  const out: CdpKey = { key: main, code: /\d/.test(main) ? `Digit${main}` : `Key${upper}`, windowsVirtualKeyCode: upper.charCodeAt(0), modifiers };
  if (modifiers === 0) out.text = main;
  return out;
}
