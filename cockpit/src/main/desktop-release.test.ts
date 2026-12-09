import { test } from "node:test";
import assert from "node:assert/strict";

import { releaseScript, releaseStuckInput, WATCHED } from "./desktop-release.ts";

test("releases exactly what the script reports", async () => {
  let seen = "";
  const out = await releaseStuckInput(async (s) => { seen = s; return '["Ctrl","LButton"]'; });
  assert.deepEqual(out, ["Ctrl", "LButton"]);
  for (const w of WATCHED) assert.ok(seen.includes(`0x${w.vk.toString(16).toUpperCase().padStart(2, "0")}`), w.name);
});

test("the right-hand modifiers are watched too", () => {
  assert.deepEqual(WATCHED.filter((w) => w.vk >= 0xa0).map((w) => [w.name, w.vk]), [["RShift", 0xa1], ["RCtrl", 0xa3], ["RAlt", 0xa5]]);
});

test("the script lifts keys with KEYEVENTF_KEYUP (plus EXTENDEDKEY for RCtrl/RAlt) and each button with its own up flag", () => {
  const s = releaseScript();
  for (const w of WATCHED) {
    const vk = `0x${w.vk.toString(16).toUpperCase().padStart(2, "0")}`;
    const flags = w.name === "RCtrl" || w.name === "RAlt" ? "0x03" : "0x02";
    const up = w.mouse ? `mouse_event(${{ left: "0x04", right: "0x10", middle: "0x40" }[w.mouse]},` : `keybd_event(${vk},0,${flags},`;
    assert.match(s, new RegExp(`GetAsyncKeyState\\(${vk}\\) -band 0x8000\\) \\{ \\[Lepons\\.User32\\]::${up.replace(/[()]/g, "\\$&")}.*'${w.name}'`), w.name);
  }
});

test("nothing down, bad output, or no PowerShell is an empty list", async () => {
  assert.deepEqual(await releaseStuckInput(async () => "[]"), []);
  assert.deepEqual(await releaseStuckInput(async () => "garbage"), []);
  assert.deepEqual(await releaseStuckInput(async () => { throw new Error("ENOENT powershell.exe"); }), []);
  assert.deepEqual(await releaseStuckInput(async () => '["Ctrl","Nope",3]'), ["Ctrl"]);
});
