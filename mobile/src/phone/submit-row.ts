/**
 * Whether a multi-select's cursor is on its Submit/Next row, as Claude 2.1.345 draws it ("  >    Submit", the
 * screen's last content above the key hints). There Enter sends the answer; Tab only moves the cursor.
 */
export function cursorOnSubmit(lines: readonly string[]): boolean {
  const rows = lines.map((line) => line.trim()).filter((text) => text !== "");
  // The row sits right above the key-hint footer (and the rule under the dialog, if any).
  const tail = rows.slice(-4);
  return tail.some((text) => /^[❯›>]\s*(?:Submit|Next|Review)$/.test(text));
}
