import { test } from "node:test";
import assert from "node:assert/strict";

import { setLocale } from "../i18n/i18n.ts";
import { bytesText, lidMemo, lidMemoOf, lidRow, resourceLine } from "./footer-format.ts";

const GB = 1024 ** 3;

test("bytesText: whole MB under 1 GB, one decimal under 10 GB, whole GB above", () => {
  assert.equal(bytesText(312 * 1024 ** 2), "312 MB");
  assert.equal(bytesText(6.1 * GB), "6.1 GB");
  assert.equal(bytesText(112 * GB), "112 GB");
});

test("resourceLine leaves out what could not be read, and shows a dash for nothing", () => {
  setLocale("ko");
  assert.equal(resourceLine(null), "—");
  assert.equal(resourceLine({}), "—");
  assert.equal(resourceLine({ cpu: 7 }), "CPU 7%");
  // CPU is a percent since the last read: the first read holds its place with a dash.
  assert.equal(resourceLine({ memory: { used: 6.1 * GB, total: 15.6 * GB } }), "메모리 6.1/15.6 GB · CPU —");
  assert.equal(resourceLine({ diskFree: 112 * GB }), "CPU — · 디스크 남음 112 GB");
  assert.equal(
    resourceLine({ memory: { used: 6.1 * GB, total: 15.6 * GB }, cpu: 23.4, diskFree: 112 * GB, gpu: { used: 3.2 * GB, total: 24 * GB } }),
    "메모리 6.1/15.6 GB · CPU 23% · 디스크 남음 112 GB · GPU 3.2/24 GB",
  );
});

test("lid memo: only the three stored words are kept; a read of undefined means no lid", () => {
  assert.equal(lidMemo("on"), "on");
  assert.equal(lidMemo("none"), "none");
  assert.equal(lidMemo(null), undefined);
  assert.equal(lidMemo("true"), undefined);
  assert.equal(lidMemoOf(undefined), "none");
  assert.equal(lidMemoOf(true), "on");
  assert.equal(lidMemoOf(false), "off");
});

test("lid row: what is remembered shows at once; only a PC never read spins, and only while reading", () => {
  assert.equal(lidRow("none", true), "hidden", "a remembered desktop never sees the row or a spinner");
  assert.equal(lidRow("none", false), "hidden");
  assert.equal(lidRow("on", true), "on", "a remembered laptop shows its switch while the quiet read runs");
  assert.equal(lidRow("off", false), "off");
  assert.equal(lidRow(undefined, true), "loading");
  assert.equal(lidRow(undefined, false), "failed", "a failed first read says so: hidden, a laptop looked as if it had no lid setting");
});
