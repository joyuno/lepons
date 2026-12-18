import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";

import { scratchDir } from "../scratch-dir.ts";
import { grepLocal } from "./grep-local.ts";

const root = scratchDir("grep-local-").replaceAll("\\", "/");
mkdirSync(`${root}/sub`);
writeFileSync(`${root}/a.txt`, "needle a\n");
writeFileSync(`${root}/sub/b.txt`, "needle b\n");
// Past a read stream's 64 KB chunks, a Korean character across the first boundary and the needle on line 3.
const lead = "x".repeat(65_535);
writeFileSync(`${root}/long.txt`, `${lead}한 line one\nline two\n두 needle three\n`);
writeFileSync(`${root}/big.txt`, `needle big\n${"z".repeat(3 << 20)}\n`);

const paths = async (request: Partial<Parameters<typeof grepLocal>[0]>) => {
  const found = await grepLocal({ root, pattern: "needle", salt: "s", ...request });
  assert.ok(found.ok, JSON.stringify(found));
  return found.matches.map((match) => `${match.path}:${match.line}:${match.text.slice(0, 20)}`).sort();
};

test("a file named as the path is searched alone", async () => {
  assert.deepEqual(await paths({ subPath: "a.txt" }), ["a.txt:1:needle a"]);
});

test("several paths are searched, and one gone since it was listed leaves the others", async () => {
  assert.deepEqual(await paths({ subPath: ["a.txt", "sub", "gone.txt"] }), ["a.txt:1:needle a", "sub/b.txt:1:needle b"]);
  const alone = await grepLocal({ root, pattern: "needle", salt: "s", subPath: "gone.txt" });
  assert.equal(alone.ok, false, "one path alone that is gone is still an error");
});

test("a file is read line by line across chunks, and over the cap only when the cap is raised", async () => {
  assert.deepEqual(await paths({ subPath: "long.txt" }), ["long.txt:3:두 needle three"]);
  const lines = await grepLocal({ root, pattern: "한 line one", salt: "s", subPath: "long.txt" });
  assert.ok(lines.ok && lines.matches[0]?.line === 1, "the character cut by the chunk is whole");
  assert.deepEqual(await paths({ subPath: "big.txt" }), [], "2 MB by default");
  assert.deepEqual(await paths({ subPath: "big.txt", maxFileBytes: 50 << 20 }), ["big.txt:1:needle big"]);
});
