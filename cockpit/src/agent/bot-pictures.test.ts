import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { PICTURES, pickPicture, pickPictures, pictureLook, pictureProblem } from "./bot-pictures.ts";

test("20 pictures, each a small transparent webp on disk with its shape, hue and body top", () => {
  assert.equal(PICTURES.length, 20);
  PICTURES.forEach((p, i) => {
    assert.equal(p.n, i + 1);
    assert.ok(p.hue >= 0 && p.hue < 360 && p.top > 0 && p.top < 50);
    const file = readFileSync(new URL(`../renderer/bot-pics/pic-${String(p.n).padStart(2, "0")}.webp`, import.meta.url));
    assert.ok(file.length < 40_000, `pic-${p.n} is ${file.length} bytes`);
    assert.equal(file.toString("latin1", 0, 4) + file.toString("latin1", 8, 16), "RIFFWEBPVP8X");
    assert.ok((file[20]! & 0x10) !== 0, "has alpha");
  });
  assert.equal(new Set(PICTURES.map((p) => p.shape)).size, 6);
});

test("pickPicture: the first 20 are all different, in pick.mjs's order", () => {
  const worn: string[] = [];
  for (let i = 0; i < 20; i++) worn.push(pickPicture(worn));
  assert.deepEqual(worn, ["01", "04", "11", "09", "05", "07", "13", "12", "16", "15", "03", "10", "20", "19", "17", "02", "06", "08", "14", "18"].map((n) => `pic:${n}`));
  const firstSix = worn.slice(0, 6).map((p) => PICTURES[Number(p.slice(4, 6)) - 1]!.shape);
  assert.equal(new Set(firstSix).size, 6, "the first six span six shapes");
});

test("past 20 the least-used shape comes back with its body in the middle of the widest hue gap", () => {
  const worn = pickPictures([], 20);
  assert.equal(pickPicture(worn), "pic:09:h113");
  assert.deepEqual(pickPictures(worn, 2), ["pic:09:h113", "pic:05:h310"]);
});

test("past 20 the least-worn shape wins over a lower-numbered picture of a busier shape", () => {
  // every shape is worn 4 times except the wide pill and the blob (3); pic:01 (bean) is the lowest number in the pool
  const next = pickPicture([...pickPictures([], 20), "pic:09", "pic:16"]);
  assert.match(next, /^pic:05:h\d{3}$/);
});

test("an unused picture is preferred over recolouring, and a hand-picked duplicate counts as worn", () => {
  assert.equal(pickPicture(["pic:01", "pic:01"]), "pic:04");
});

test("pictureProblem and pictureLook", () => {
  for (const ok of ["pic:01", "pic:20", "pic:07:h000", "pic:07:h359"]) assert.equal(pictureProblem(ok), undefined, ok);
  for (const bad of ["pic:00", "pic:21", "pic:7", "pic:07:h360", "file:a.png", ""]) assert.match(pictureProblem(bad) ?? "", /^bad_picture/, bad);
  assert.deepEqual(pictureLook("pic:01"), { file: "bot-pics/pic-01.webp", hueRotate: 0, top: PICTURES[0]!.top });
  assert.deepEqual(pictureLook("pic:01:h113"), { file: "bot-pics/pic-01.webp", hueRotate: 282, top: PICTURES[0]!.top });
  assert.equal(pictureLook("nope"), undefined);
});
