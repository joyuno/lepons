import { test } from "node:test";
import assert from "node:assert/strict";

import { chatViewOn, desktopSwitch, fontFamily, fontSize, fontStack, isThemeChoice, resolveTheme, settingsTabs, tabSections } from "./settings-tabs.ts";

test("the chat view is on only when the person turned it on: never set, or turned off, is off", () => {
  assert.equal(chatViewOn(null), false);
  assert.equal(chatViewOn("0"), false);
  assert.equal(chatViewOn(""), false);
  assert.equal(chatViewOn("1"), true);
});

test("eight tabs under three headings hold every setting, each once; only Windows lets other PCs in or AI control its desktop", () => {
  assert.deepEqual(settingsTabs(), ["agents", "llmKeys", "tokens", "remotes", "phone", "display", "general", "update"]);
  const all = (platform: string) => settingsTabs().flatMap((tab) => tabSections(tab, platform));
  const every = ["agents", "claudeAccounts", "codexAccounts", "grokAccounts", "cursorAccounts", "desktop", "llmKeys", "tokens", "remotes", "allow", "key", "phone", "theme", "font", "pet", "startup", "language", "update", "tour", "about"];
  assert.deepEqual([...all("win32")].sort(), [...every].sort());
  assert.deepEqual(all("darwin"), all("win32").filter((section) => section !== "allow" && section !== "desktop"));
  assert.deepEqual(tabSections("remotes", "linux"), ["remotes", "key"]);
});

test("the system theme follows the OS, a fixed theme ignores it", () => {
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("system", false), "light");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
});

test("only the three theme choices are accepted", () => {
  assert.equal(isThemeChoice("system"), true);
  assert.equal(isThemeChoice("blue"), false);
  assert.equal(isThemeChoice(null), false);
});

test("font size is clamped to 10..24 and falls back to 13", () => {
  assert.equal(fontSize("16"), 16);
  assert.equal(fontSize(8), 10);
  assert.equal(fontSize(99), 24);
  assert.equal(fontSize(null), 13);
  assert.equal(fontSize("abc"), 13);
});

test("only preset font families are kept, and they go in front of the base stack", () => {
  assert.equal(fontFamily("D2Coding"), "D2Coding");
  assert.equal(fontFamily("Fira Code"), "Fira Code");
  assert.equal(fontFamily("Comic Sans"), "");
  // Dropped presets a saved setting may still hold go back to the default.
  assert.equal(fontFamily("Menlo"), "");
  assert.equal(fontFamily("SF Mono"), "");
  assert.equal(fontStack("", "monospace"), "monospace");
  assert.equal(fontStack("Menlo", "Consolas, monospace"), '"Menlo", Consolas, monospace');
});

test("the desktop section is under AI, on Windows only", () => {
  assert.ok(tabSections("agents", "win32").includes("desktop"));
  assert.ok(!tabSections("agents", "darwin").includes("desktop"));
  assert.ok(!tabSections("agents", "linux").includes("desktop"));
});

test("데스크톱 조작's switch: on while on or turning on, and not pressable while that runs, unread or unsupported", () => {
  assert.deepEqual(desktopSwitch(undefined), { checked: false, disabled: true });
  assert.deepEqual(desktopSwitch({ kind: "off" }), { checked: false, disabled: false });
  assert.deepEqual(desktopSwitch({ kind: "on" }), { checked: true, disabled: false });
  assert.deepEqual(desktopSwitch({ kind: "installing", fraction: 0.42 }), { checked: true, disabled: true });
  assert.deepEqual(desktopSwitch({ kind: "failed", error: "download" }), { checked: false, disabled: false }, "a failed one can be tried again");
  assert.deepEqual(desktopSwitch({ kind: "unsupported" }), { checked: false, disabled: true });
});
