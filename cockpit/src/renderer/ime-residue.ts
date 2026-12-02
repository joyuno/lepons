/**
 * Keeps xterm's hidden textarea empty while nothing is being typed.
 *
 * xterm 6.0 clears that textarea only on Enter, Ctrl+C and blur, so Hangul committed by the IME, capitals, spaces and
 * a native paste (cleared, then inserted by the browser after xterm's handler) stay in it. A later key the IME
 * handles (keyCode 229) outside a composition makes CompositionHelper diff against that leftover and send the whole of
 * it again: earlier typing, or the copied text, turning up in the prompt unasked (xtermjs/xterm.js#6078, #6012; open).
 *
 * Nothing typed waits on this: keys go out as before, and the clear comes only once the keys have stopped for
 * `idleMs`. xterm reads the textarea in two setTimeout(0) windows (after a 229 keydown, after compositionend); every
 * keydown and compositionend re-arms the clear, so it never lands inside one. Not while composing, nor while a
 * selection is parked there (a right-click copy). After openwong2kim/wmux#170.
 */
export interface ResidueField {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  addEventListener(type: string, listener: () => void): void;
}

// ponytail: a workaround for upstream xterm; drop it once a release clears the textarea itself (#6078).
export function clearImeResidue(field: ResidueField, idleMs = 150): void {
  let composing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (!composing && field.selectionStart === field.selectionEnd && field.value !== "") field.value = "";
    }, idleMs);
  };
  field.addEventListener("compositionstart", () => {
    composing = true;
    clearTimeout(timer);
  });
  field.addEventListener("compositionend", () => {
    composing = false;
    arm();
  });
  for (const type of ["keydown", "input", "paste"]) field.addEventListener(type, arm);
}
