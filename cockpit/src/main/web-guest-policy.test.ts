import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { admitAttach, allowNavigate, allowPermission, appShortcut, captureRect, CertGrants, cutText, dangerousDownload, freeDownloadPath, hardenGuestPrefs, pickedShape, popupDue, popupUrl, SaveDialogGate, savedName, saveFilters } from "./web-guest-policy.ts";

test("admitAttach: main window, known partition, http(s) or about:blank only", () => {
  const known = (p: string) => p === "persist:lepons-web-local";
  const ok = { fromMainWindow: true, partition: "persist:lepons-web-local", src: "http://localhost:3000/", knownPartition: known };
  assert.equal(admitAttach(ok), true);
  assert.equal(admitAttach({ ...ok, src: "about:blank" }), true);
  for (const bad of [{ fromMainWindow: false }, { partition: "persist:other" }, { partition: undefined }, { src: "file:///c:/x" },
    { src: "javascript:alert(1)" }, { src: "data:text/html,x" }, { src: 7 }]) assert.equal(admitAttach({ ...ok, ...bad }), false, JSON.stringify(bad));
});

test("hardenGuestPrefs forces the spec's values", () => {
  const prefs: Record<string, unknown> = { preload: "x", preloadURL: "y", additionalArguments: ["--a"], nodeIntegration: true, sandbox: false,
    contextIsolation: false, webSecurity: false, nodeIntegrationInSubFrames: true, allowRunningInsecureContent: true, webviewTag: true };
  hardenGuestPrefs(prefs);
  assert.deepEqual(prefs, { nodeIntegration: false, sandbox: true, contextIsolation: true, webSecurity: true,
    nodeIntegrationInSubFrames: false, allowRunningInsecureContent: false, webviewTag: false });
});

test("navigation and popups: http(s) only", () => {
  for (const url of ["http://localhost:3000/", "https://example.com/a?b"]) {
    assert.equal(allowNavigate(url), true, url);
    assert.equal(popupUrl(url), url);
  }
  assert.equal(allowNavigate("HTTPS://Example.com/"), true);
  assert.equal(popupUrl("HTTP://LocalHost:3000"), "http://localhost:3000/");
  assert.equal(popupUrl("https://user:pass@example.com/a"), "https://example.com/a");
  for (const url of ["file:///c:/x", "javascript:alert(1)", "JavaScript:alert(1)", "FILE:///c:/x", "data:text/html,x", "chrome://settings",
    "blob:https://example.com/0b1c", "view-source:https://example.com/", "not a url"]) {
    assert.equal(allowNavigate(url), false, url);
    assert.equal(popupUrl(url), undefined, url);
  }
});

test("a Lepons file address opens in a tab; no other non-web scheme does", () => {
  const file = "lepons-file://0123456789abcdef0123456789abcdef/docs/index.html";
  assert.equal(allowNavigate(file), true);
  assert.equal(allowNavigate("LEPONS-FILE://0123456789abcdef0123456789abcdef/a.pdf"), true);
  const known = (p: string) => p === "persist:lepons-web-local";
  assert.equal(admitAttach({ fromMainWindow: true, partition: "persist:lepons-web-local", src: file, knownPartition: known }), true);
  for (const url of ["file:///c:/x", "lepons-file:relative", "lepons-files://t/a", "x-lepons-file://t/a", "javascript:alert(1)"]) {
    assert.equal(allowNavigate(url), false, url);
    assert.equal(admitAttach({ fromMainWindow: true, partition: "persist:lepons-web-local", src: url, knownPartition: known }), false, url);
  }
  assert.equal(popupUrl(file), undefined, "a page's window.open still takes only http(s)");
});

test("appShortcut mirrors the renderer's keys", () => {
  const k = (o: object, mac = false) => appShortcut({ type: "keyDown", key: "", code: "", control: false, meta: false, shift: false, alt: false, ...o }, mac);
  assert.equal(k({ code: "KeyP", key: "P", control: true, shift: true }), "forward");
  assert.equal(k({ code: "KeyP", key: "p", control: true }), undefined);
  assert.equal(k({ code: "KeyP", key: "p", meta: true }, true), "forward");
  assert.equal(k({ code: "KeyM", key: "M", control: true, shift: true }), "forward");
  assert.equal(k({ code: "Backquote", key: "`", control: true }), "forward");
  // Comma goes by key, as the renderer's settings listener does: other layouts put "," on other keys.
  assert.equal(k({ code: "Semicolon", key: ",", control: true }), "forward");
  assert.equal(k({ code: "Comma", key: "<", control: true }), undefined);
  assert.equal(k({ key: "=", control: true }), "zoomIn");
  assert.equal(k({ key: "+", control: true, shift: true }), "zoomIn");
  assert.equal(k({ key: "-", control: true }), "zoomOut");
  assert.equal(k({ key: "0", meta: true }, true), "zoomReset");
  assert.equal(k({ key: "=", control: true, alt: true }), undefined);
  assert.equal(k({ key: "c", control: true }), undefined);
  assert.equal(k({ type: "keyUp", key: "=", control: true }), undefined);
});

test("CertGrants: one tab, one host (any port), one fingerprint, dev addresses only", () => {
  const g = new CertGrants();
  g.saw(7, "https://localhost:8443/", "fp1");
  assert.equal(g.grant(7, "https://localhost:3000/"), true);
  assert.equal(g.allowed(7, "https://localhost:9999/x", "fp1"), true);
  assert.equal(g.allowed(7, "https://localhost/", "fp2"), false);
  assert.equal(g.allowed(8, "https://localhost/", "fp1"), false);
  g.saw(7, "https://example.com/", "fp3");
  assert.equal(g.grant(7, "https://example.com/"), false);
  assert.equal(g.grant(9, "https://localhost/"), false); // never saw an error there
  g.saw(7, "https://localhost@evil.com/", "fp4"); // userinfo, the host is evil.com
  assert.equal(g.grant(7, "https://localhost@evil.com/"), false);
  g.drop(7);
  assert.equal(g.allowed(7, "https://localhost/", "fp1"), false);
});

test("permissions: only clipboard-sanitized-write", () => {
  assert.equal(allowPermission("clipboard-sanitized-write"), true);
  for (const p of ["media", "geolocation", "notifications", "clipboard-read"]) assert.equal(allowPermission(p), false, p);
});

test("freeDownloadPath picks a free name in the folder", () => {
  const taken = new Set([join("D", "a.zip"), join("D", "a (1).zip")]);
  assert.equal(freeDownloadPath("D", "a.zip", (p) => taken.has(p)), join("D", "a (2).zip"));
  assert.equal(freeDownloadPath("D", "../x.txt", () => false), join("D", "x.txt"));
  assert.equal(freeDownloadPath("D", "", () => false), join("D", "download"));
  assert.equal(freeDownloadPath("D", "..", () => false), join("D", "download"));
});

test("the save dialog knows the file's type, so a name typed anew keeps the extension", () => {
  assert.deepEqual(saveFilters(join("D", "제안서 v1.2.pptx")), [{ name: "PPTX", extensions: ["pptx"] }]);
  assert.deepEqual(saveFilters(join("D", "Makefile")), []);
  assert.deepEqual(saveFilters(join("D", ".env")), []);
});

test("on Linux a name typed without the extension gets it, never over another file", () => {
  const at = (name: string) => join("D", name);
  const named = (to: string, path = "/r/a.pptx", platform = "linux") => savedName(at(to), path, (p) => p === at("taken.pptx"), platform);
  assert.equal(named("new"), at("new.pptx"));
  assert.equal(named("taken"), at("taken (1).pptx"));
  assert.equal(named("taken.pptx"), at("taken.pptx")); // the dialog itself asked about this one
  assert.equal(named("b.zip"), at("b.zip"));
  assert.equal(named("회의록 2026.12.31"), at("회의록 2026.12.31.pptx"));
  assert.equal(named("v1.3 final"), at("v1.3 final.pptx"));
  assert.equal(named("b.001", "/r/a.001"), at("b.001"));
  assert.equal(named("new", "/r/Makefile"), at("new"));
  assert.equal(named("new", "/r/a.pptx", "win32"), at("new"));
});

test("freeDownloadPath makes the name safe on Windows", () => {
  const long = "a".repeat(300);
  for (const [name, want] of [["CON", "_CON"], ["nul.txt", "_nul.txt"], ["ab:c.txt", "ab_c.txt"], ["x.exe.", "x.exe"], ["x. ", "x"],
    ["a*b?.txt", "a_b_.txt"], [`${long}.txt`, `${"a".repeat(196)}.txt`], [long, "a".repeat(200)], [" . ", "download"]] as const) {
    assert.equal(freeDownloadPath("D", name, () => false), join("D", want), name);
  }
});

test("dangerousDownload: programs and shortcuts ask where to save, the rest does not", () => {
  for (const name of ["a.exe", "A.EXE", "setup.msi", "x.bat", "x.cmd", "x.com", "x.scr", "x.ps1", "x.vbs", "x.js", "x.jse", "x.wsf", "x.hta",
    "x.lnk", "x.url", "x.scf", "x.library-ms", "x.search-ms", "x.appref-ms", "x.reg", "x.cpl", "x.inf", "x.jar", "x.app", "x.command", "x.sh",
    "x.pkg", "x.exe.", "x.exe "]) assert.equal(dangerousDownload(name), true, name);
  for (const name of ["a.zip", "a.pdf", "a.txt", "exe", "a.exe.txt", "a.json", "download", ""]) assert.equal(dangerousDownload(name), false, name);
});

test("SaveDialogGate: one save dialog per guest, none for 2 s after it closes, one toast per refused burst", () => {
  const gate = new SaveDialogGate();
  assert.equal(gate.ask(1, 0), "ask");
  assert.equal(gate.ask(2, 0), "ask"); // another guest has its own
  assert.equal(gate.ask(1, 100), "toast");
  assert.equal(gate.ask(1, 200), "quiet");
  gate.closed(1, 5000);
  assert.equal(gate.ask(1, 6999), "quiet");
  assert.equal(gate.ask(1, 7000), "ask");
  assert.equal(gate.ask(1, 7001), "toast"); // a new burst toasts again
  gate.drop(1);
  assert.equal(gate.ask(1, 7002), "ask");
  gate.drop(1); // the tab closed while its dialog was open: the late close must not bring the guest back
  gate.closed(1, 7003);
  assert.equal(gate.ask(1, 7004), "ask");
});

test("popupDue: one popup tab per guest every 2 s", () => {
  assert.equal(popupDue(undefined, 0), true);
  assert.equal(popupDue(1000, 2999), false);
  assert.equal(popupDue(1000, 3000), true);
});

test("captureRect scales by zoom and rounds outward", () =>
  assert.deepEqual(captureRect({ x: 10.4, y: 5.6, width: 100.2, height: 50 }, 1.5), { x: 15, y: 8, width: 151, height: 76 }));

test("cutText never splits a surrogate pair", () => {
  assert.equal(cutText("abc", 5), "abc");
  assert.equal(cutText("ab😀c", 3), "ab");
  assert.equal(cutText("ab😀c", 4), "ab😀");
});

test("pickedShape: only the expected shape within its limits", () => {
  const ok = { selector: "#a", html: "<a id=\"a\"></a>", truncated: false, styles: { color: "red" }, rect: { x: 0, y: 1, width: 2, height: 3 }, extra: 1 };
  assert.deepEqual(pickedShape(ok), { selector: "#a", html: "<a id=\"a\"></a>", truncated: false, styles: { color: "red" }, rect: { x: 0, y: 1, width: 2, height: 3 } });
  assert.equal(pickedShape(null), null);
  assert.equal(pickedShape({ ...ok, html: "x".repeat(8193) }), null);
  assert.equal(pickedShape({ ...ok, selector: "x".repeat(1025) }), null);
  assert.equal(pickedShape({ ...ok, styles: { "background-image": "url(x)" } }), null);
  assert.equal(pickedShape({ ...ok, styles: { color: "x".repeat(257) } }), null);
  assert.equal(pickedShape({ ...ok, rect: { x: Number.NaN, y: 0, width: 1, height: 1 } }), null);
});
