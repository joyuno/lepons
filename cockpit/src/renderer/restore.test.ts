import { test } from "node:test";
import assert from "node:assert/strict";

import { sessionKey } from "../shared/ipc.ts";
import { asClaude, highestPaneId, layoutOf, leaves, readLayout, restorable, terminalFolders, type SavedPane } from "./restore.ts";

const readme = { nodeId: "srv", path: "/x/readme.md", name: "readme.md" };
const tree: SavedPane = {
  kind: "split", id: "pane-1", direction: "row", sizes: [1, 1], children: [
    { kind: "leaf", id: "pane-root", project: "pc::a", tabs: [{ kind: "session", key: "pc::a" }], active: 0 },
    { kind: "split", id: "pane-2", direction: "column", sizes: [2, 1], children: [
      { kind: "leaf", id: "pane-3", project: "srv::b", tabs: [{ kind: "session", key: "srv::b::terminal" }, { kind: "file", file: readme }], active: 1 },
      { kind: "leaf", id: "pane-4", project: null, tabs: [], active: 0 },
    ] },
  ],
};
// The project of a file, as main.ts derives it from the listed folders.
const fileProject = (nodeId: string, path: string) => (path.startsWith("/x/") ? `${nodeId}::b` : nodeId);

test("keeps only the executors of sessions still open", () => {
  const saved = layoutOf(tree, { "pc::a": "claude", "pc::old": "codex" });
  assert.equal(saved.version, 2);
  assert.deepEqual(saved.executors, { "pc::a": "claude" });
});

test("writes no editor or overlay", () => {
  const live: SavedPane = { kind: "leaf", id: "pane-root", project: "srv::b", active: 0,
    tabs: [{ kind: "file", file: { ...readme, editing: {}, overlay: {} } as typeof readme }] };
  const saved = layoutOf(live, {});
  assert.deepEqual(saved.tree, { kind: "leaf", id: "pane-root", project: "srv::b", active: 0, tabs: [{ kind: "file", file: readme }] });
});

test("v2 round-trips through text", () => {
  const saved = layoutOf(tree, {}, ["pc::a", "pc::bg"]);
  assert.deepEqual(readLayout(JSON.stringify(saved), fileProject), saved);
});

test("a layout from before keeps no pane's own chat or terminal choice: 설정 → 화면 decides for all", () => {
  const saved = layoutOf(tree, {}, ["pc::a", "pc::bg"]);
  const old = JSON.stringify({ ...saved, views: { "pc::a": "terminal", "pc::bg": "chat" } });
  assert.deepEqual(readLayout(old, fileProject), saved);
  assert.equal("views" in saved, false);
});

test("garbage or a wrong shape reads as nothing", () => {
  assert.equal(readLayout("{not json", fileProject), null);
  assert.equal(readLayout("null", fileProject), null);
  assert.equal(readLayout(JSON.stringify({ tree: { kind: "split", id: "s", children: [] }, executors: {} }), fileProject), null);
  assert.equal(readLayout(JSON.stringify({ version: 2, tree: { kind: "leaf", id: "p" }, executors: {} }), fileProject), null);
});

test("1.7.5 layouts: one pane per old shape", () => {
  const v1 = (leaf: object) => JSON.stringify({ tree: leaf, executors: {} });
  const only = (text: string) => leaves(readLayout(text, fileProject)!.tree)[0];
  assert.deepEqual(only(v1({ kind: "leaf", id: "p", sessionKey: "pc::a" })),
    { kind: "leaf", id: "p", project: "pc::a", tabs: [{ kind: "session", key: "pc::a" }], active: 0 });
  assert.deepEqual(only(v1({ kind: "leaf", id: "p", sessionKey: null, file: readme })),
    { kind: "leaf", id: "p", project: "srv::b", tabs: [{ kind: "file", file: readme }], active: 0 });
  // Same project: both, the file shown, as it lay on top before.
  assert.deepEqual(only(v1({ kind: "leaf", id: "p", sessionKey: "srv::b::terminal", file: readme })),
    { kind: "leaf", id: "p", project: "srv::b", tabs: [{ kind: "session", key: "srv::b::terminal" }, { kind: "file", file: readme }], active: 1 });
  assert.deepEqual(only(v1({ kind: "leaf", id: "p", sessionKey: null })),
    { kind: "leaf", id: "p", project: null, tabs: [], active: 0 });
});

test("1.7.5: a session under another project's file goes to the background", () => {
  const text = JSON.stringify({ tree: { kind: "leaf", id: "p", sessionKey: "pc::a", file: readme }, executors: { "pc::a": "claude" }, background: ["pc::z"] });
  const saved = readLayout(text, fileProject)!;
  assert.deepEqual(saved.tree, { kind: "leaf", id: "p", project: "srv::b", tabs: [{ kind: "file", file: readme }], active: 0 });
  assert.deepEqual(saved.background, ["pc::z", "pc::a"]);
});

test("1.7.5: splits keep their sizes", () => {
  const text = JSON.stringify({ tree: { kind: "split", id: "s", direction: "row", sizes: [3, 1], children: [
    { kind: "leaf", id: "a", sessionKey: null }, { kind: "leaf", id: "b", sessionKey: "pc::a" }] }, executors: {} });
  const saved = readLayout(text, fileProject)!;
  assert.equal(saved.tree.kind, "split");
  assert.deepEqual(saved.tree.kind === "split" && saved.tree.sizes, [3, 1]);
});

test("drops only the tabs whose machine or folder is gone, keeping every pane", () => {
  const saved = layoutOf(tree, {});
  const all = restorable(saved, () => true, () => true);
  assert.deepEqual(all.sessions, ["pc::a", "srv::b::terminal"]);
  assert.equal(all.files, 1);
  assert.deepEqual(all.gone, []);

  const noServer = restorable(saved, (key) => key.startsWith("pc::"), (id) => id === "pc");
  assert.deepEqual(noServer.sessions, ["pc::a"]);
  assert.equal(noServer.files, 0);
  assert.deepEqual(noServer.gone, ["srv::b::terminal", "/x/readme.md"]);
  const emptied = leaves(noServer.tree).find((leaf) => leaf.id === "pane-3")!;
  assert.deepEqual(emptied, { kind: "leaf", id: "pane-3", project: null, tabs: [], active: 0 });
  assert.equal(noServer.tree.kind, "split");
});

test("a partly gone pane keeps the rest, its shown tab in range", () => {
  const plan = restorable(layoutOf(tree, {}), () => true, (id) => id !== "srv");
  const pane = leaves(plan.tree).find((leaf) => leaf.id === "pane-3")!;
  assert.deepEqual(pane.tabs, [{ kind: "session", key: "srv::b::terminal" }]);
  assert.equal(pane.active, 0);
});

test("new pane ids start past the restored ones", () => {
  assert.equal(highestPaneId(tree), 4);
});

test("sessions running without a tab come back too, once", () => {
  const saved = layoutOf(tree, { "pc::a": "claude", "pc::bg": "codex", "pc::old": "codex" }, ["pc::a", "pc::bg"]);
  assert.deepEqual(saved.background, ["pc::bg"]);
  assert.deepEqual(saved.executors, { "pc::a": "claude", "pc::bg": "codex" });
  const plan = restorable({ ...saved, background: ["pc::bg", "pc::a"] }, (key) => key !== "srv::b::terminal", () => true);
  assert.deepEqual(plan.sessions, ["pc::a", "pc::bg"]);
  const gone = restorable({ ...saved, background: ["pc::bg", "pc::removed"] }, (key) => key !== "pc::removed", (id) => id === "pc");
  assert.ok(gone.gone.includes("pc::removed"));
});

test("a PC's own terminal is left out of a restore without counting as gone", () => {
  const own: SavedPane = { kind: "split", id: "pane-1", direction: "row", sizes: [1, 1], children: [
    { kind: "leaf", id: "pane-root", project: "pc", tabs: [{ kind: "session", key: "pc" }], active: 0 },
    { kind: "leaf", id: "pane-2", project: "pc::a", tabs: [{ kind: "session", key: "pc::a" }], active: 0 },
  ] };
  const saved = { ...layoutOf(own, { pc: "shell", "pc::a": "claude", srv: "shell" }), background: ["srv"] };
  // findByKey knows folders only; the node list knows both PCs.
  const plan = restorable(saved, (key) => key === "pc::a", (id) => id === "pc" || id === "srv");
  assert.deepEqual(plan.sessions, ["pc::a"]);
  assert.deepEqual(plan.gone, []);
  assert.deepEqual(leaves(plan.tree)[0], { kind: "leaf", id: "pane-root", project: null, tabs: [], active: 0 });
});

test("a changes tab is written without its view or overlay and reads back", () => {
  const tree = { kind: "leaf", id: "pane-root", project: "n::r", active: 0, tabs: [{ kind: "changes", changes: { nodeId: "n", repoId: "r", overlay: {}, view: {} } }] } as unknown as SavedPane;
  const text = JSON.stringify(layoutOf(tree, {}));
  assert.doesNotMatch(text, /overlay|view/);
  assert.deepEqual(readLayout(text, () => "")!.tree, { kind: "leaf", id: "pane-root", project: "n::r", active: 0, tabs: [{ kind: "changes", changes: { nodeId: "n", repoId: "r" } }] });
});

test("restorable keeps a changes tab whose folder is listed, counts it, drops one whose folder went", () => {
  const tree: SavedPane = { kind: "leaf", id: "pane-root", project: "n::r", active: 0, tabs: [
    { kind: "changes", changes: { nodeId: "n", repoId: "r" } },
    { kind: "changes", changes: { nodeId: "n", repoId: "x" } },
  ] };
  const plan = restorable(layoutOf(tree, {}), (key) => key === sessionKey("n", "r"), () => true);
  assert.deepEqual(leaves(plan.tree)[0]!.tabs, [{ kind: "changes", changes: { nodeId: "n", repoId: "r" } }]);
  assert.equal(plan.files, 1);
  assert.deepEqual(plan.sessions, []);
  assert.ok(plan.gone.includes(sessionKey("n", "x")));
});

test("a web tab is saved without credentials or runtime fields and read back", () => {
  const live: SavedPane = { kind: "leaf", id: "pane-root", project: "srv::b", active: 0,
    tabs: [{ kind: "web", web: { nodeId: "srv", url: "http://u:p@localhost:3000/a", title: "x", overlay: {} } as never }] };
  const saved = layoutOf(live, {});
  assert.deepEqual(saved.tree, { kind: "leaf", id: "pane-root", project: "srv::b", active: 0, tabs: [{ kind: "web", web: { nodeId: "srv", url: "http://localhost:3000/a" } }] });
  assert.deepEqual(readLayout(JSON.stringify(saved), fileProject)!.tree, saved.tree);
});

test("a saved web tab with a non-http address is dropped on read", () => {
  const urls = ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "about:blank", "https://example.com/", "not a url"];
  const text = JSON.stringify({ version: 2, executors: {}, tree: { kind: "leaf", id: "pane-root", project: "pc::a", active: 0,
    tabs: [...urls.map((url) => ({ kind: "web", web: { nodeId: "pc", url } })), { kind: "web", web: { nodeId: 1, url: "about:blank" } }, { kind: "web", web: { nodeId: "pc" } }] } });
  const tabs = leaves(readLayout(text, fileProject)!.tree)[0]!.tabs;
  assert.deepEqual(tabs, [{ kind: "web", web: { nodeId: "pc", url: "about:blank" } }, { kind: "web", web: { nodeId: "pc", url: "https://example.com/" } }]);
});

test("a web tab of a PC no longer listed is gone; the rest count as files", () => {
  const tree: SavedPane = { kind: "leaf", id: "pane-root", project: "pc::a", active: 0, tabs: [
    { kind: "web", web: { nodeId: "srv", url: "http://localhost:3000/" } },
    { kind: "web", web: { nodeId: "srv", url: "about:blank" } },
    { kind: "web", web: { nodeId: "pc", url: "http://localhost:5173/" } },
  ] };
  const plan = restorable(layoutOf(tree, {}), () => true, (id) => id === "pc");
  assert.deepEqual(leaves(plan.tree)[0]!.tabs, [{ kind: "web", web: { nodeId: "pc", url: "http://localhost:5173/" } }]);
  assert.equal(plan.files, 1);
  assert.deepEqual(plan.gone, ["localhost:3000", "about:blank"]);
});

test("a folder gone with both its session and its changes tab is named once", () => {
  const key = sessionKey("n", "r");
  const tree: SavedPane = { kind: "leaf", id: "pane-root", project: key, active: 0, tabs: [
    { kind: "session", key }, { kind: "changes", changes: { nodeId: "n", repoId: "r" } },
  ] };
  assert.deepEqual(restorable(layoutOf(tree, {}), () => false, (id) => id === "n").gone, [key]);
});

test("a picked grid's mark round-trips through text; a split without one gets none", () => {
  const grid: SavedPane = { ...tree, children: [tree.children[0]!, { ...tree.children[0]!, id: "pane-5" }], grid: true } as SavedPane;
  const saved = layoutOf(grid, {});
  assert.deepEqual(readLayout(JSON.stringify(saved), fileProject), saved);
  assert.equal("grid" in readLayout(JSON.stringify(layoutOf(tree, {})), fileProject)!.tree, false);
});

test("a picked 1×1's mark, on a lone pane, round-trips through text and a restore; a lone pane without one gets none", () => {
  const lone: SavedPane = { kind: "leaf", id: "pane-root", project: "n::r", tabs: [{ kind: "session", key: "n::r" }], active: 0, grid: true };
  const saved = layoutOf(lone, {});
  const read = readLayout(JSON.stringify(saved), fileProject)!;
  assert.deepEqual(read, saved);
  assert.equal(restorable(read, () => true, () => true).tree.grid, true);
  const { grid: _, ...plain } = lone;
  assert.equal("grid" in readLayout(JSON.stringify(layoutOf(plain, {})), fileProject)!.tree, false);
});

test("a file's web tab is saved as its file, not its address, and comes back to be given a new one", () => {
  const live: SavedPane = { kind: "leaf", id: "pane-root", project: "pc::a", active: 0, tabs: [
    { kind: "web", web: { nodeId: "pc", url: "lepons-file://0123456789abcdef0123456789abcdef/docs/a.html", file: "C:/p/docs/a.html", title: "A" } as never }] };
  const saved = layoutOf(live, {});
  assert.deepEqual(saved.tree, { kind: "leaf", id: "pane-root", project: "pc::a", active: 0,
    tabs: [{ kind: "web", web: { nodeId: "pc", url: "about:blank", file: "C:/p/docs/a.html" } }] });
  const read = readLayout(JSON.stringify(saved), fileProject)!;
  assert.deepEqual(read.tree, saved.tree);
  assert.equal(restorable(read, () => true, (id) => id === "pc").files, 1);
  assert.deepEqual(restorable(read, () => true, () => false).gone, ["C:/p/docs/a.html"], "a PC gone names the file");
});

test("a saved file address, or a web tab's file that is not a path, is dropped on read", () => {
  const text = JSON.stringify({ version: 2, executors: {}, tree: { kind: "leaf", id: "pane-root", project: "pc::a", active: 0, tabs: [
    { kind: "web", web: { nodeId: "pc", url: "lepons-file://0123456789abcdef0123456789abcdef/a.html" } },
    { kind: "web", web: { nodeId: "pc", url: "about:blank", file: 3 } },
    { kind: "web", web: { nodeId: "pc", url: "about:blank", file: "" } },
    { kind: "web", web: { nodeId: "pc", url: "about:blank", file: "/home/u/a.pdf" } },
  ] } });
  assert.deepEqual(leaves(readLayout(text, fileProject)!.tree)[0]!.tabs, [{ kind: "web", web: { nodeId: "pc", url: "about:blank", file: "/home/u/a.pdf" } }]);
});

test("folders with only a terminal are where a Claude may have been cut off; one with an AI or a bot is not", () => {
  const pane = (tabs: string[]): SavedPane => ({ kind: "leaf", id: "pane-root", project: "pc::a", active: 0, tabs: tabs.map((key) => ({ kind: "session", key })) });
  const saved = layoutOf(pane(["pc::a::terminal", "pc::b", "pc::c", "pc::c::terminal", "pc::d::terminal", "pc::d::bot:x", "pc"]), { "pc::b": "shell", "pc::c": "codex", "pc::d::bot:x": "claude" }, ["pc::e::terminal"]);
  assert.deepEqual(terminalFolders(saved), ["pc::a", "pc::b", "pc::e"]);
  const turned = asClaude(saved, ["pc::a", "pc::b", "pc::e"]);
  assert.deepEqual(leaves(turned.tree)[0]!.tabs.map((tab) => tab.kind === "session" && tab.key), ["pc::a", "pc::b", "pc::c", "pc::c::terminal", "pc::d::terminal", "pc::d::bot:x", "pc"]);
  assert.deepEqual(turned.background, ["pc::e"]);
  assert.deepEqual([turned.executors["pc::a"], turned.executors["pc::b"], turned.executors["pc::c"]], ["claude", "claude", "codex"]);
});

test("a folder's own plain tab becomes the Claude Code tab, its terminal tab beside it stays one", () => {
  const saved = layoutOf({ kind: "leaf", id: "pane-root", project: "pc::a", active: 1, tabs: [{ kind: "session", key: "pc::a" }, { kind: "session", key: "pc::a::terminal" }] }, { "pc::a": "shell" });
  const turned = asClaude(saved, ["pc::a"]);
  assert.deepEqual(turned.tree, saved.tree);
  assert.equal(turned.executors["pc::a"], "claude");
});

test("a folder's own plain session running without a tab: its terminal tab on screen is the one that becomes Claude Code", () => {
  const saved = layoutOf({ kind: "leaf", id: "pane-root", project: "pc::a", active: 0, tabs: [{ kind: "session", key: "pc::a::terminal" }] }, { "pc::a": "shell" }, ["pc::a"]);
  const back = restorable(asClaude(saved, ["pc::a"]), () => true, () => true);
  assert.deepEqual(back.sessions, ["pc::a"]);
  assert.deepEqual(leaves(back.tree)[0]!.tabs, [{ kind: "session", key: "pc::a" }]);
  const hidden = layoutOf({ kind: "leaf", id: "pane-root", project: null, active: 0, tabs: [] }, { "pc::a": "shell" }, ["pc::a", "pc::a::terminal"]);
  assert.deepEqual(asClaude(hidden, ["pc::a"]).background, ["pc::a"]);
});
