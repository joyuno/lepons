import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

import { claudeSessionHead, codexSessionHead, cursorFolders, destinationOf, loginName, remoteFoldersFromSshHistory, remoteFoldersFromStorage, scanImports } from "./import-scan.ts";
import type { NodeConfig } from "../shared/ipc.ts";

const hexAuthority = (value: object): string => Buffer.from(JSON.stringify(value)).toString("hex");

// What VS Code writes: an authority that is either user@host, an ssh-config
// alias, or -- once a user or port is involved -- hex-encoded JSON.
const storage = JSON.stringify({
  windowsState: {
    lastActiveWindow: { folder: `vscode-remote://ssh-remote%2B${hexAuthority({ hostName: "192.0.2.34", user: "dev" })}/project/svc` },
    openedWindows: [
      { folder: "vscode-remote://ssh-remote+dev@192.0.2.6/home/dev/api" },
      { folder: "vscode-remote://ssh-remote+192.0.2.18/home/dev/workspace/web" },
      { folder: `vscode-remote://ssh-remote%2B${hexAuthority({ hostName: "10.0.0.5", user: "ops", port: 2222 })}/srv/my%20app` },
      { workspace: { configPath: "vscode-remote://ssh-remote+dev@192.0.2.6/home/dev/x.code-workspace" } },
      { folder: "file:///c%3A/Users/admin/projects/local-only" },
    ],
  },
});

test("VS Code's remote folders are read in every authority form it writes", () => {
  assert.deepEqual(remoteFoldersFromStorage(storage), [
    { authority: "dev@192.0.2.34", path: "/project/svc" },
    { authority: "dev@192.0.2.6", path: "/home/dev/api" },
    { authority: "192.0.2.18", path: "/home/dev/workspace/web" },
    { authority: "ops@10.0.0.5:2222", path: "/srv/my app" },
  ]);
});

// The Remote-SSH extension's per-host history, keyed by the same authority forms.
const sshHistory = JSON.stringify({
  "remote.ssh.hints": [],
  "folder.history.v1": {
    [hexAuthority({ hostName: "192.0.2.40", user: "dev" })]: ["/data/project/box", "/home/dev/x.code-workspace"],
    "192.0.2.18": ["/home/dev/workspace/web", "/home/dev/other"],
  },
});

test("the Remote-SSH history adds hosts and folders no window has open", () => {
  assert.deepEqual(remoteFoldersFromSshHistory(sshHistory), [
    { authority: "dev@192.0.2.40", path: "/data/project/box" },
    { authority: "192.0.2.18", path: "/home/dev/workspace/web" },
    { authority: "192.0.2.18", path: "/home/dev/other" },
  ]);
  assert.deepEqual(remoteFoldersFromSshHistory("not json"), []);
  assert.deepEqual(remoteFoldersFromSshHistory("{}"), []);
});

test("an authority without a user takes the one ssh config names, if any", () => {
  const userFor = (host: string): string | undefined => (host === "192.0.2.18" ? "dev" : undefined);
  assert.equal(destinationOf("192.0.2.18", userFor), "dev@192.0.2.18");
  assert.equal(destinationOf("unknown-host", userFor), "unknown-host");
  assert.equal(destinationOf("ops@10.0.0.5:2222", userFor), "ops@10.0.0.5:2222");
});

test("a session record says where it ran, and who started it", () => {
  const claude = [
    JSON.stringify({ type: "summary", summary: "x" }),
    JSON.stringify({ type: "user", cwd: "C:\\Users\\admin\\projects\\lepons", sessionId: "s1", entrypoint: "cli" }),
  ].join("\n");
  assert.deepEqual(claudeSessionHead(claude), { cwd: "C:\\Users\\admin\\projects\\lepons", entrypoint: "cli" });
  assert.deepEqual(codexSessionHead(JSON.stringify({ type: "session_meta", payload: { id: "c1", cwd: "/home/u/app" } })), { cwd: "/home/u/app" });
  assert.deepEqual(codexSessionHead("not json"), {});
});

// Shape per VS Code's ISerializedRecentlyOpened, as Cursor (a fork) writes it
// under `history.recentlyOpenedPathsList`; the paths are made up.
const recentList = JSON.stringify({
  entries: [
    { folderUri: "file:///c%3A/Users/someone/work/app", label: "app" },
    { folderUri: "file:///home/someone/my%20proj" },
    { folderUri: "vscode-remote://ssh-remote%2Bdev/home/dev/api", remoteAuthority: "ssh-remote+dev" },
    { workspace: { id: "w", configPath: "file:///c%3A/x/team.code-workspace" } },
    { fileUri: "file:///c%3A/Users/someone/notes.txt" },
  ],
});

test("cursorFolders reads local folders from the recent list and nothing else", () => {
  assert.deepEqual(cursorFolders(recentList), [{ path: "c:/Users/someone/work/app" }, { path: "/home/someone/my proj" }]);
  assert.deepEqual(cursorFolders('{"entries":[]}'), []);
  assert.deepEqual(cursorFolders("not json"), []);
});

test("a scan merges sources, skips what is gone or automated, and marks what Lepons already has", async () => {
  const root = mkdtempSync(join(tmpdir(), "lepons-import-")).replace(/\\/g, "/");
  try {
    const home = `${root}/home`;
    const appData = `${root}/appdata`;
    const projectA = `${root}/projects/a`;
    const projectB = `${root}/projects/b`;
    mkdirSync(projectA, { recursive: true });
    mkdirSync(projectB, { recursive: true });
    mkdirSync(`${appData}/Code/User/globalStorage`, { recursive: true });
    writeFileSync(`${appData}/Code/User/globalStorage/storage.json`, storage);
    const code = new DatabaseSync(`${appData}/Code/User/globalStorage/state.vscdb`);
    code.exec("CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
    code.prepare("INSERT INTO ItemTable VALUES (?, ?)").run("ms-vscode-remote.remote-ssh", sshHistory);
    code.close();
    // Another of the family, its Remote-SSH extension under its own key.
    mkdirSync(`${appData}/Windsurf/User/globalStorage`, { recursive: true });
    const surf = new DatabaseSync(`${appData}/Windsurf/User/globalStorage/state.vscdb`);
    surf.exec("CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
    surf.prepare("INSERT INTO ItemTable VALUES (?, ?)").run("codeium.windsurf-remote-openssh", JSON.stringify({ "folder.history.v1": { "dev@192.0.2.77": ["/srv/surf"], "era-dev": ["/home/kmkim/app"] } }));
    surf.close();
    const session = (cwd: string, entrypoint: string) => JSON.stringify({ type: "user", cwd, sessionId: "s", entrypoint }) + "\n";
    mkdirSync(`${home}/.claude/projects/p1`, { recursive: true });
    writeFileSync(`${home}/.claude/projects/p1/s1.jsonl`, session(projectA.replace(/\//g, "\\"), "cli"));
    writeFileSync(`${home}/.claude/projects/p1/s2.jsonl`, session(`${root}/projects/automated`, "sdk-cli"));
    writeFileSync(`${home}/.claude/projects/p1/s3.jsonl`, session(`${root}/projects/deleted`, "cli"));
    mkdirSync(`${home}/.codex/sessions/2026/10/08`, { recursive: true });
    writeFileSync(`${home}/.codex/sessions/2026/10/08/rollout-2026-10-08T10-00-00-x.jsonl`,
      JSON.stringify({ type: "session_meta", payload: { id: "c1", cwd: projectA } }) + "\n");
    writeFileSync(`${home}/.codex/sessions/2026/10/08/rollout-2026-10-08T11-00-00-y.jsonl`,
      JSON.stringify({ type: "session_meta", payload: { id: "c2", cwd: projectB } }) + "\n");
    // "Newest" is by mtime, and files written back to back can share a
    // millisecond -- so the order is set here, not left to the clock.
    utimesSync(`${home}/.claude/projects/p1/s1.jsonl`, 1_000, 1_000);
    utimesSync(`${home}/.codex/sessions/2026/10/08/rollout-2026-10-08T10-00-00-x.jsonl`, 2_000, 2_000);
    utimesSync(`${home}/.codex/sessions/2026/10/08/rollout-2026-10-08T11-00-00-y.jsonl`, 3_000, 3_000);
    const projectC = `${root}/projects/c`;
    mkdirSync(projectC, { recursive: true });
    mkdirSync(`${appData}/Cursor/User/globalStorage`, { recursive: true });
    const db = new DatabaseSync(`${appData}/Cursor/User/globalStorage/state.vscdb`);
    db.exec("CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)");
    db.prepare("INSERT INTO ItemTable VALUES (?, ?)").run("history.recentlyOpenedPathsList",
      JSON.stringify({ entries: [projectC, projectA].map((path) => ({ folderUri: `file:///${path.replace(/^\//, "")}` })) }));
    db.close();
    utimesSync(`${appData}/Cursor/User/globalStorage/state.vscdb`, 4_000, 4_000);
    mkdirSync(`${home}/.ssh`, { recursive: true });
    writeFileSync(`${home}/.ssh/config`, "Host 192.0.2.18\n  User dev\nHost spare\n  HostName 192.0.2.50\n  User ops\n" +
      "Host 192.0.2.6\n  User dev\nHost github.com gh-work\n  HostName github.com\n  User git\nHost *\n  ServerAliveInterval 30\n");

    const nodes: NodeConfig[] = [
      { kind: "ssh", id: "dev@192.0.2.6", label: "6", agent: "claude", home: "/home/dev", destination: "dev@192.0.2.6", useTmux: true,
        repos: [{ id: "/home/dev/api", label: "api", path: "/home/dev/api" }] },
      { kind: "local", id: "local", label: "local", agent: "claude", home, repos: [{ id: projectB, label: "b", path: projectB }] },
    ];
    const scan = await scanImports({ home, appData, nodes, localUser: "kmkim" });

    const byDest = Object.fromEntries(scan.remote.map((found) => [found.destination, found]));
    assert.deepEqual(Object.keys(byDest).sort(), ["dev@192.0.2.18", "dev@192.0.2.34", "dev@192.0.2.40", "dev@192.0.2.6", "dev@192.0.2.77", "kmkim@era-dev", "ops@10.0.0.5:2222", "ops@spare"]);
    assert.deepEqual(byDest["kmkim@era-dev"]!.folders, [{ path: "/home/kmkim/app", known: false }],
      "a host neither VS Code nor ssh config names a user for is reached as this PC's login, as OpenSSH does");
    assert.deepEqual(byDest["dev@192.0.2.77"], { destination: "dev@192.0.2.77", folders: [{ path: "/srv/surf", known: false }], sources: ["Windsurf"] });
    assert.deepEqual(byDest["ops@spare"], { destination: "ops@spare", folders: [], sources: ["SSH config"] },
      "a PC only ssh config names comes alone; a git host, a pattern and a PC Lepons has do not");
    assert.deepEqual(byDest["dev@192.0.2.18"]!.folders.map((folder) => folder.path), ["/home/dev/workspace/web", "/home/dev/other"],
      "a folder both records name is listed once");
    assert.deepEqual(byDest["dev@192.0.2.40"]!.folders, [{ path: "/data/project/box", known: false }]);
    assert.equal(byDest["dev@192.0.2.6"]!.nodeId, "dev@192.0.2.6", "an existing machine is recognised");
    assert.deepEqual(byDest["dev@192.0.2.6"]!.folders, [{ path: "/home/dev/api", known: true }]);
    assert.equal(byDest["dev@192.0.2.34"]!.nodeId, undefined);
    assert.deepEqual(byDest["dev@192.0.2.34"]!.sources, ["VS Code"]);

    assert.deepEqual(scan.local.map((found) => [found.path, found.tools.join("+"), found.known]), [
      [projectA, "claude+codex+agent", false], // Cursor's file time (4000) ties with C; A was seen first
      [projectC, "agent", false],
      [projectB, "codex", true],
    ], "newest first; automated runs and folders that are gone are left out");
    assert.equal(scan.home, home);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("this PC's login name stands in for a user only when it fits in user@host", () => {
  assert.equal(loginName(() => "kmkim"), "kmkim");
  assert.equal(loginName(() => "John Smith"), undefined, "a Windows name with a space: the host comes in bare");
  assert.equal(loginName(() => "a@b"), undefined);
  assert.equal(loginName(() => ""), undefined);
  assert.equal(loginName(() => { throw new Error("no passwd entry"); }), undefined);
});
