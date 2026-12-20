import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { localPath } from "../shared/image-path.ts";
import { fileLinkPath, resolvePath } from "../shared/term-paths.ts";
import { projectOf } from "../shared/ipc.ts";
import { isDevAddress, withoutCredentials } from "../shared/web-url.ts";
import { fileKind, webTabKinds } from "./file-view.ts";

// Exercise the shared terminal/chat routing without launching the desktop app.
const source = readFileSync(new URL("./main.ts", import.meta.url), "utf8");
const start = source.indexOf("function openPrinted(");
const end = source.indexOf("\n}", source.indexOf("function openPrintedUrl(", start)) + 2;
const routing = stripTypeScriptTypes(source.slice(start, end));
const key = "pc::repo";
const event = {};
const repo = { id: "repo", path: "C:/Users/admin/projects/lepons" };
const spec = "docs/superpowers/specs/2026-12-01-ai-account-failover-design.md";

function harness(kind: "local" | "ssh", actual: "file" | "folder") {
  const node = { id: "pc", kind, windows: kind === "ssh", home: "C:/Users/admin", repos: [repo] };
  const calls: unknown[][] = [];
  const { openPrinted, openPrintedUrl } = runInNewContext(routing + "\n({ openPrinted, openPrintedUrl })", {
    findByKey: () => ({ node, repo }), fileKind, webTabKinds, navigator: { platform: "Win32" }, localPath, fileLinkPath, resolvePath, isDevAddress, projectOf,
    openWebTab: (project: string, url: string) => calls.push(["pane", project, url]),
    sessionForwards: new Map(), renderPanes: () => {}, withoutCredentials, t: (id: string) => id,
    workspace: {
      leaves: () => [{ id: "other", tabs: [] }, { id: "source", tabs: [{ kind: "session", key }] }],
      focus: (id: string) => calls.push(["focus", id]),
    },
    cockpit: {
      async locateFile(id: string, path: string, _root: string, _folder?: boolean, anySize?: boolean) {
        calls.push(["locate", id, path, ...(anySize ? ["anySize"] : [])]);
        return { ok: true, path, ...(actual === "folder" ? { folder: true } : {}) };
      },
      async openLink(id: string, url: string) { calls.push(["browser", id, url]); },
      async openFolder() { calls.push(["file-manager"]); },
    },
    openFileInPane: (_node: unknown, path: string, _name: string, inRepo: unknown) => calls.push(["file", path, inRepo === repo]),
    revealFolder: (_node: unknown, root: unknown, path: string) => (calls.push(["rail", path, root === repo]), true),
    showTipAt: (text: string) => calls.push(["error", text]),
  });
  return { calls, openPrinted, openPrintedUrl };
}

test("the reported Windows link opens a file tab in the source pane", async () => {
  const { calls, openPrinted } = harness("local", "file");
  openPrinted(key, event, `/${repo.path}/${spec}`);
  await Promise.resolve();
  const path = `${repo.path}/${spec}`;
  assert.deepEqual(calls, [["locate", "pc", path], ["focus", "source"], ["file", path, true]]);
});

test("an existing folder is revealed in the rail on either machine", async () => {
  for (const kind of ["local", "ssh"] as const) {
    const { calls, openPrintedUrl } = harness(kind, "folder");
    openPrintedUrl(key, event, `file:///${repo.path}/docs`);
    await Promise.resolve();
    assert.deepEqual(calls, [["locate", "pc", `${repo.path}/docs`], ["rail", `${repo.path}/docs`, true]]);
  }
});

test("an HTTPS link goes straight to the browser route", async () => {
  const { calls, openPrintedUrl } = harness("ssh", "file");
  openPrintedUrl(key, event, "https://example.com/docs/file.md");
  await Promise.resolve();
  assert.deepEqual(calls, [["browser", "pc", "https://example.com/docs/file.md"]]);
});

test("a dev address opens in a pane; Shift opens it outside", async () => {
  for (const kind of ["local", "ssh"] as const) {
    const { calls, openPrintedUrl } = harness(kind, "file");
    openPrintedUrl(key, {}, "http://localhost:3000/");
    openPrintedUrl(key, { shiftKey: true }, "http://localhost:3000/");
    await Promise.resolve();
    assert.deepEqual(calls, [["pane", "pc::repo", "http://localhost:3000/"], ["browser", "pc", "http://localhost:3000/"]]);
  }
});

test("another site opens outside; Shift opens it in a pane", async () => {
  const { calls, openPrintedUrl } = harness("ssh", "file");
  openPrintedUrl(key, {}, "https://example.com/");
  openPrintedUrl(key, { shiftKey: true }, "https://example.com/");
  await Promise.resolve();
  assert.deepEqual(calls, [["browser", "pc", "https://example.com/"], ["pane", "pc::repo", "https://example.com/"]]);
});

test("the menu's choice overrides the address's own way", async () => {
  const { calls, openPrintedUrl } = harness("local", "file");
  openPrintedUrl(key, {}, "https://example.com/", true);
  openPrintedUrl(key, {}, "http://localhost:3000/", false);
  await Promise.resolve();
  assert.deepEqual(calls, [["pane", "pc::repo", "https://example.com/"], ["browser", "pc", "http://localhost:3000/"]]);
});

test("a pane tab gets no credentials and no address it cannot show", () => {
  const { calls, openPrintedUrl } = harness("local", "file");
  openPrintedUrl(key, {}, "http://user:pass@localhost:3000/");
  openPrintedUrl(key, { shiftKey: true }, "file:///%E0");
  assert.deepEqual(calls, [["pane", "pc::repo", "http://localhost:3000/"], ["error", "link.bad"]]);
});

test("a Windows folder link expands the existing row despite case differences and a trailing slash", () => {
  const start = source.indexOf("function revealFolder(");
  const body = stripTypeScriptTypes(source.slice(start, source.indexOf("\n}", start) + 2));
  const openTrees = new Set<string>();
  const { revealed, row } = runInNewContext(body + `
    let revealKey;
    const revealed = revealFolder(node, repo, path);
    ({ revealed, row: revealKey })
  `, {
    node: { id: "pc", repos: [repo] }, repo, path: "c:/Users/admin/Projects/lepons/DOCS/sUb/",
    document: { body: { classList: { contains: () => false } } },
    foldedNodes: new Set(), openTrees, closeSearch: () => {},
  });
  assert.equal(revealed, true);
  assert.equal(row, `pc\0${repo.path}/DOCS/sUb`);
  assert.ok(openTrees.has(row));

  // The listing then draws `docs/sub`: its spelling takes over, so the rows expand and the folder is scrolled to.
  const adopt = source.indexOf("function adoptTreeSpelling(");
  const adoptBody = stripTypeScriptTypes(source.slice(adopt, source.indexOf("\n}", adopt) + 2));
  const context = { openTrees, revealKey: row, result: "" };
  runInNewContext(adoptBody + `
    adoptTreeSpelling("pc\\0${repo.path}/docs");
    adoptTreeSpelling("pc\\0${repo.path}/docs/sub");
    result = revealKey;
  `, context);
  assert.deepEqual([...openTrees].sort(), [`pc\0${repo.path}/docs`, `pc\0${repo.path}/docs/sub`, "pc\0repo"]);
  assert.equal(context.result, `pc\0${repo.path}/docs/sub`);
});

test("a printed page, PDF, video, sound, picture or Office file is looked up at any size; what the overlay reads keeps the cap", async () => {
  const cases: Array<[string, boolean]> = [["a.html", true], ["b.PDF", true], ["c.mp4", true], ["d.flac", true], ["e.png", true],
    ["f.md", false], ["g.csv", false], ["h.docx", true], ["j.XLSX", true], ["i.log", false]];
  for (const [name, anySize] of cases) {
    const { calls, openPrinted } = harness("local", "file");
    openPrinted(key, event, `${repo.path}/${name}`);
    await Promise.resolve();
    assert.deepEqual(calls[0], ["locate", "pc", `${repo.path}/${name}`, ...(anySize ? ["anySize"] : [])], name);
  }
});
