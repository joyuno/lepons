import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { fileKind, webTabKinds } from "./file-view.ts";

// "Open with Lepons" and the file menu's "옆에 열기" (openInNewPane), run from main.ts's own source with the pane
// tree stubbed: which tab goes where, without launching the app.
const source = readFileSync(new URL("./main.ts", import.meta.url), "utf8");
const start = source.indexOf("function openWithLepons(");
const end = source.indexOf("\n}", source.indexOf("function tabBeside(", start)) + 2;
const routing = stripTypeScriptTypes(source.slice(start, end));

function harness(address: string | undefined) {
  const calls: unknown[][] = [];
  const node = { id: "local", kind: "local", repos: [{ id: "r", path: "C:/proj" }] };
  const side = { id: "side", project: null as string | null, tabs: [] as unknown[] };
  const context = {
    nodes: [], localNodeId: "local", activeView: "terminal", activeKey: "x", fileKind, webTabKinds,
    baseName: (path: string) => path.slice(path.lastIndexOf("/") + 1),
    isUnder: (path: string, folder: string) => path.startsWith(`${folder}/`),
    projectOfFile: (_repos: unknown, nodeId: string, path: string) => (path.startsWith("C:/proj/") ? `${nodeId}::r` : nodeId),
    fileAddress: async () => address,
    workspace: {
      files: () => [], leaves: () => [side], focused: "side",
      split: () => assert.fail("an empty pane is there"),
      addTab: (leaf: typeof side, project: string, tab: unknown) => calls.push(["add", leaf.id, project, tab]),
      focus: (id: string) => calls.push(["focus", id]),
    },
    growGrid: () => false, autoSplitWay: () => null, showToast: (text: string) => calls.push(["toast", text]), t: (id: string) => id,
    showView: () => {}, renderPanes: () => {}, renderRail: () => {}, activate: () => {},
    openFileInPane: (_node: unknown, path: string) => calls.push(["pane", path]),
    mountFileTab: () => calls.push(["mountFile"]), mountWebTab: () => calls.push(["mountWeb"]),
  };
  const { openWithLepons, openInNewPane } = runInNewContext(`${routing}\n({ openWithLepons, openInNewPane })`, context);
  return { calls, node, openWithLepons, openInNewPane };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
// The tabs are built in the vm's realm: compared as plain data.
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

test("옆에 열기 on a page, PDF, video or sound opens a web tab in the pane beside", async () => {
  for (const name of ["a.html", "b.pdf", "c.mp4", "d.mp3"]) {
    const { calls, node, openInNewPane } = harness(`lepons-file://t/${name}`);
    openInNewPane(node, `C:/proj/${name}`);
    await settle();
    assert.deepEqual(plain(calls), [["add", "side", "local::r", { kind: "web", web: { nodeId: "local", url: `lepons-file://t/${name}`, file: `C:/proj/${name}` } }],
      ["focus", "side"], ["mountWeb"]], name);
  }
});

test("옆에 열기 with no address, and on any other file, opens the file tab beside as before", async () => {
  for (const [name, address] of [["a.html", undefined], ["notes.md", "unused"]] as const) {
    const { calls, node, openInNewPane } = harness(address);
    openInNewPane(node, `C:/proj/${name}`);
    await settle();
    assert.deepEqual(plain(calls), [["add", "side", "local::r", { kind: "file", file: { nodeId: "local", path: `C:/proj/${name}`, name } }],
      ["focus", "side"], ["mountFile"]], name);
  }
});

test("Open with Lepons sends a page outside the listed folders to the opener, other files beside", async () => {
  const { calls, node, openWithLepons } = harness("lepons-file://t/x.html");
  const nodes = [node];
  openWithLepons([{ folder: false, path: "D:/free/x.html", nodes }, { folder: false, path: "D:/free/y.txt", nodes }]);
  await settle();
  assert.deepEqual(plain(calls.slice(0, 2)), [["pane", "D:/free/x.html"], ["add", "side", "local", { kind: "file", file: { nodeId: "local", path: "D:/free/y.txt", name: "y.txt" } }]]);
});
