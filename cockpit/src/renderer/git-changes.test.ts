import { test } from "node:test";
import assert from "node:assert/strict";

import { diffDocument, initialChecks, memoText, parseDiff, pasteSafe } from "./git-changes.ts";

const sample = [" a.ts | 2 +-", " bin.dat | Bin 3 -> 5 bytes", " 2 files changed", "",
  "diff --git a/a.ts b/a.ts", "index 1..2 100644", "--- a/a.ts", "+++ b/a.ts", "@@ -40,2 +40,2 @@ fn",
  " function start() {", "-  const port = 3000;", "+  const port = env.PORT ?? 3000;", "\\ No newline at end of file",
  "diff --git a/bin.dat b/bin.dat", "index 1..2 100644", "Binary files a/bin.dat and b/bin.dat differ", ""].join("\n");

test("lines carry old and new numbers; hunk length comes from the @@ counts", () => {
  const [a, bin] = parseDiff(sample);
  assert.deepEqual(a!.lines.map((l) => [l.kind, l.old, l.new]), [["@", undefined, undefined], [" ", 40, 40], ["-", 41, undefined], ["+", undefined, 41], ["\\", undefined, undefined]]);
  assert.deepEqual(bin, { path: "bin.dat", binary: { before: 3, after: 5 }, lines: [], total: 0 });
});

test("a stat line after a hunk is not read as context", () => {
  const two = sample + [" n.txt | 1 +", "", "diff --git a/n.txt b/n.txt", "new file mode 100644", "--- /dev/null", "+++ b/n.txt", "@@ -0,0 +1 @@", "+x", ""].join("\n");
  assert.deepEqual(parseDiff(two).map((f) => [f.path, f.lines.length]), [["a.ts", 5], ["bin.dat", 0], ["n.txt", 2]]);
});

test("CRLF: no stray \\r in a line", () => {   // Review Focus 2
  const [f] = parseDiff("diff --git a/w.txt b/w.txt\n--- a/w.txt\n+++ b/w.txt\n@@ -1 +1 @@\n-a\r\n+b\r\n");
  assert.deepEqual(f!.lines.slice(1).map((l) => l.text), ["a", "b"]);
});

test("renames, deletions, spaces and Korean in names", () => {
  const text = [
    "diff --git a/old.ts b/new.ts", "similarity index 90%", "rename from old.ts", "rename to new.ts",
    "--- a/old.ts", "+++ b/new.ts", "@@ -1 +1 @@", "-a", "+b",
    "diff --git a/pure.txt b/moved.txt", "similarity index 100%", "rename from pure.txt", "rename to moved.txt",
    "diff --git a/gone.txt b/gone.txt", "deleted file mode 100644", "--- a/gone.txt", "+++ /dev/null", "@@ -1 +0,0 @@", "-bye",
    "diff --git a/한 글.md b/한 글.md", "--- a/한 글.md\t", "+++ b/한 글.md\t", "@@ -1 +1 @@", "-가", "+나",
    "diff --git a/e m.txt b/e m.txt", "new file mode 100644", "index 0000000..e69de29", "",
  ].join("\n");
  assert.deepEqual(parseDiff(text).map((f) => [f.path, f.from, f.lines.length]), [
    ["new.ts", "old.ts", 3], ["moved.txt", "pure.txt", 0], ["gone.txt", undefined, 2], ["한 글.md", undefined, 3], ["e m.txt", undefined, 0],
  ]);
});

test("a \\ line in the middle of a hunk and an untracked binary without a stat", () => {
  const text = ["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -1 +1 @@", "-a", "\\ No newline at end of file", "+a",
    "diff --git a/p.png b/p.png", "new file mode 100644", "Binary files /dev/null and b/p.png differ", ""].join("\n");
  const [x, p] = parseDiff(text);
  assert.deepEqual(x!.lines.map((l) => l.kind), ["@", "-", "\\", "+"]);
  assert.deepEqual(p, { path: "p.png", binary: {}, lines: [], total: 0 });
});

test("past maxLines a file keeps the first lines and the true total", () => {
  const bigDiff = (n: number) => ["diff --git a/b.txt b/b.txt", "--- /dev/null", "+++ b/b.txt", `@@ -0,0 +1,${n} @@`, ...Array.from({ length: n }, (_, i) => `+${i}`), ""].join("\n");
  const [f] = parseDiff(bigDiff(12), 5);
  assert.deepEqual([f!.lines.length, f!.total], [5, 13]);
  assert.equal(parseDiff(bigDiff(6000))[0]!.lines.length, 5000);
});

const words = { binary: (b?: number, a?: number) => `bin ${b}→${a}`, folded: "folded", tooBig: (t: number, s: number) => `${s}/${t}`, cut: "cut", notCommitted: "(not)" };

test("the document: one head per file, notes for binary, folded and too big, dim when excluded", () => {
  const doc = diffDocument(parseDiff(sample), { cut: true, excluded: (p) => p === "bin.dat", folded: new Set(), words });
  assert.deepEqual(doc.heads.map((h) => [h.line, h.label, h.dim]), [[1, "a.ts", false], [6, "bin.dat (not)", true]]);
  assert.equal(doc.text.split("\n")[5], "bin 3→5");
  assert.equal(doc.text.split("\n").at(-1), "cut");
  assert.equal(doc.rows.length, doc.text.split("\n").length);
  const folded = diffDocument(parseDiff(sample), { cut: false, excluded: () => false, folded: new Set(["a.ts"]), words });
  assert.equal(folded.text.split("\n")[0], "folded");
});

test("the document: rows carry numbers and paths, text drops the prefix, a cut file says how much", () => {
  const big = parseDiff(["diff --git a/b.txt b/b.txt", "--- /dev/null", "+++ b/b.txt", "@@ -0,0 +1,3 @@", "+x", "+y", "+z", ""].join("\n"), 2);
  const doc = diffDocument(parseDiff(sample).concat(big), { cut: false, excluded: () => false, folded: new Set(), words });
  assert.deepEqual(doc.text.split("\n").slice(0, 4), ["@@ -40,2 +40,2 @@ fn", "function start() {", "  const port = 3000;", "  const port = env.PORT ?? 3000;"]);
  assert.deepEqual(doc.rows[2], { kind: "-", old: 41, path: "a.ts" });
  assert.deepEqual(doc.heads.at(-1), { line: 7, path: "b.txt", label: "b.txt", dim: false });
  assert.deepEqual(doc.text.split("\n").slice(6), ["@@ -0,0 +1,3 @@", "x", "2/4"]);
  assert.equal(doc.rows.at(-1)!.kind, "note");
  const renamed = diffDocument(parseDiff("diff --git a/o b/n\nrename from o\nrename to n\n"), { cut: false, excluded: () => false, folded: new Set(), words });
  assert.deepEqual([renamed.heads[0]!.label, renamed.rows.length, renamed.text], ["o → n", 1, ""]);
});

test("first checks: staged outside and not secret", () => {
  const files = [{ path: "a", kind: "modified", staged: true, secret: false }, { path: ".env", kind: "added", staged: true, secret: true }, { path: "b", kind: "modified", staged: false, secret: false }];
  assert.deepEqual([...initialChecks(files)], ["a"]);
});

test("memo text: place, quoted line, note; a deleted line says so", () => {
  assert.equal(memoText("src/app.ts", { kind: "+", new: 41, path: "src/app.ts" }, "const port = env.PORT ?? 3000;", "왜 바꿨어?", "(지운 줄)"),
    "src/app.ts:41\n> + const port = env.PORT ?? 3000;\n왜 바꿨어?");
  assert.equal(memoText("src/app.ts", { kind: "-", old: 41, path: "src/app.ts" }, "const port = 3000;", "m", "(지운 줄)"),
    "src/app.ts:41 (지운 줄)\n> - const port = 3000;\nm");
});

test("a memo pasted keeps its line breaks and loses every other control character", () => {
  assert.equal(pasteSafe("a.ts:1\r\n> + x\x1b[201~y\tz\x7f\nnote"), "a.ts:1\n> + x[201~yz\nnote");
});
