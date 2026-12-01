import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";

import type { AgentKind, ImportScan, LocalFind, NodeConfig, RemoteFind } from "../shared/ipc.ts";
import { configHosts, parseDestination, resolveHost } from "../ssh/ssh-config.ts";

/**
 * What can be brought into Lepons from where the operator already works:
 * the remote folders VS Code and Cursor remember connecting to (open windows
 * and the Remote-SSH extension's per-host history), the PCs ~/.ssh/config
 * names that neither has a folder on, and the
 * folders Claude Code and Codex have sessions in on this machine, and the
 * folders Cursor's editor lists as recently opened. All of it is read from
 * files those tools keep anyway -- nothing is asked of them, nothing of
 * theirs is written, and the scan runs only when asked.
 *
 * Left out, each for want of evidence of a folder record (no entry on the PC
 * this was built on, no official doc or source that states one):
 * - Cursor agent CLI (~/.cursor/projects): folder names are a lossy encoding of
 *   the path and the transcripts carry no folder field.
 * - OpenCode: `session list` only lists the current project, and its database
 *   schema is still changing upstream.
 * - Grok, Antigravity: no folder or CLI on this PC, no published record format.
 */

const remoteUri = /vscode-remote:\/\/ssh-remote(?:%2B|\+)([^/"\\]+)((?:\/[^"\\]*)?)/g;

/** Every `ssh-remote` folder in a VS Code-family storage.json, in file order, once each. */
export function remoteFoldersFromStorage(json: string): Array<{ authority: string; path: string }> {
  const seen = new Set<string>();
  const found: Array<{ authority: string; path: string }> = [];
  for (const match of json.matchAll(remoteUri)) {
    let authority: string;
    let path: string;
    try {
      authority = readableAuthority(decodeURIComponent(match[1]!));
      path = decodeURIComponent(match[2] ?? "");
    } catch {
      continue;
    }
    // A workspace file is not a folder to open a session in.
    if (path === "" || path.endsWith(".code-workspace")) continue;
    const key = `${authority}\0${path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ authority, path });
  }
  return found;
}

/**
 * Once a user or port is involved, VS Code writes the authority as
 * hex-encoded JSON: {"hostName":"…","user":"…","port":…}. Made `user@host[:port]`.
 */
function readableAuthority(authority: string): string {
  if (!/^[0-9a-f]+$/i.test(authority) || authority.length % 2 !== 0) return authority;
  try {
    const decoded = JSON.parse(Buffer.from(authority, "hex").toString("utf8")) as { hostName?: string; user?: string; port?: number };
    if (decoded.hostName) return `${decoded.user ? `${decoded.user}@` : ""}${decoded.hostName}${decoded.port ? `:${decoded.port}` : ""}`;
  } catch {
    // Not JSON after all: a hostname that merely looks like hex.
  }
  return authority;
}

/**
 * The Remote-SSH extension's own per-host folder history (`folder.history.v1`
 * in its state.vscdb entry): every host and folder its recent list offers,
 * including ones no window has open, which storage.json alone misses.
 */
export function remoteFoldersFromSshHistory(json: string): Array<{ authority: string; path: string }> {
  let history: unknown;
  try {
    history = (JSON.parse(json) as { "folder.history.v1"?: unknown })["folder.history.v1"];
  } catch {
    return [];
  }
  if (!history || typeof history !== "object") return [];
  const found: Array<{ authority: string; path: string }> = [];
  for (const [raw, paths] of Object.entries(history)) {
    const authority = readableAuthority(raw);
    for (const path of Array.isArray(paths) ? paths : []) {
      if (typeof path === "string" && path.startsWith("/") && !path.endsWith(".code-workspace")) found.push({ authority, path });
    }
  }
  return found;
}

/** The values of a VS Code-family state.vscdb whose key is `key` (or LIKE it), read-only; none if missing, locked or unreadable. */
async function stateValues(db: string, key: string, like = false): Promise<string[]> {
  if (!existsSync(db)) return [];
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const open = new DatabaseSync(db, { readOnly: true });
    try {
      const rows = open.prepare(`SELECT value FROM ItemTable WHERE key ${like ? "LIKE" : "="} ?`).all(key) as Array<{ value?: unknown }>;
      return rows.flatMap((row) => (row.value === undefined || row.value === null ? [] : [String(row.value)]));
    } finally {
      open.close();
    }
  } catch {
    return [];
  }
}
const stateValue = async (db: string, key: string): Promise<string | undefined> => (await stateValues(db, key))[0];

/**
 * The VS Code family that keeps the same records (storage.json, state.vscdb): its folder under the app-data folder,
 * and the name it shows by. Each Remote-SSH extension (Microsoft's, Cursor's, Windsurf's...) keeps its own
 * `folder.history.v1` under a key with "remote" and "ssh" in it.
 */
const VSCODE_FAMILY = [["Code", "VS Code"], ["Code - Insiders", "VS Code"], ["Cursor", "Cursor"], ["Windsurf", "Windsurf"], ["VSCodium", "VSCodium"], ["Trae", "Trae"], ["Kiro", "Kiro"]] as const;

/** `user@host[:port]`, taking the user from ssh config when VS Code did not record one. */
export function destinationOf(authority: string, userFor: (host: string) => string | undefined): string {
  const parsed = parseDestination(authority);
  if (!parsed || parsed.user) return authority;
  const user = userFor(parsed.host);
  return user ? `${user}@${authority}` : authority;
}

/** The working folder and entry point a Claude Code transcript records, from its first lines. */
export function claudeSessionHead(text: string): { cwd?: string; entrypoint?: string } {
  for (const line of text.split("\n")) {
    if (!line.includes('"cwd"')) continue;
    try {
      const entry = JSON.parse(line) as { cwd?: unknown; entrypoint?: unknown };
      if (typeof entry.cwd === "string") {
        return { cwd: entry.cwd, ...(typeof entry.entrypoint === "string" ? { entrypoint: entry.entrypoint } : {}) };
      }
    } catch {
      // A line cut off by the read limit; the next one may be whole.
    }
  }
  return {};
}

/** The working folder a Codex rollout records in its first line. */
export function codexSessionHead(line: string): { cwd?: string } {
  try {
    const entry = JSON.parse(line) as { type?: string; payload?: { cwd?: unknown } };
    return entry.type === "session_meta" && typeof entry.payload?.cwd === "string" ? { cwd: entry.payload.cwd } : {};
  } catch {
    return {};
  }
}

/**
 * The local folders in Cursor's `history.recentlyOpenedPathsList` value. Shape
 * is VS Code's ISerializedRecentlyOpened (Cursor is a fork): `entries` of
 * `{ folderUri }`; workspace files, single files and remote folders are skipped.
 */
export function cursorFolders(text: string): Array<{ path: string; at?: number }> {
  let entries: unknown;
  try {
    entries = (JSON.parse(text) as { entries?: unknown }).entries;
  } catch {
    return [];
  }
  const found: Array<{ path: string }> = [];
  for (const entry of Array.isArray(entries) ? (entries as Array<{ folderUri?: unknown; remoteAuthority?: unknown }>) : []) {
    if (typeof entry?.folderUri !== "string" || entry.remoteAuthority || !entry.folderUri.startsWith("file:///")) continue;
    try {
      // file:///c%3A/x -> c:/x on Windows, file:///home/x -> /home/x elsewhere.
      const path = decodeURIComponent(entry.folderUri.slice("file://".length));
      found.push({ path: /^\/[A-Za-z]:/.test(path) ? path.slice(1) : path });
    } catch {
      // A malformed escape: skip this entry.
    }
  }
  return found;
}

/** The first `limit` bytes of a file, so a long transcript costs a page, not its size. */
function head(path: string, limit = 64 * 1024): string {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(limit);
    return buffer.subarray(0, readSync(fd, buffer, 0, limit, 0)).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/**
 * This PC's login name, which OpenSSH (and so VS Code) connects as when nothing names a user; undefined if it cannot
 * be read, or would not fit in user@host (a Windows name like "John Smith"): the host then comes in bare, as before.
 */
export function loginName(read: () => string = () => userInfo().username): string | undefined {
  try {
    const name = read();
    return name && !/[\s@]/.test(name) ? name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `localUser`: the user a host is reached as when neither VS Code nor ~/.ssh/config names one -- OpenSSH's own
 * default, this PC's login name, so a folder VS Code opens over `ssh era-dev` comes in as the same connection.
 */
export async function scanImports(where: { home: string; appData: string; nodes: NodeConfig[]; localUser?: string }): Promise<ImportScan> {
  const { home, appData, nodes } = where;
  const localUser = "localUser" in where ? where.localUser : loginName();
  let sshConfig = "";
  try {
    sshConfig = readFileSync(join(home, ".ssh", "config"), "utf8");
  } catch {
    // No config: every host is taken as written.
  }
  const userFor = (host: string): string | undefined => resolveHost(sshConfig, host).user ?? localUser;

  // Remote folders, from the VS Code family's own record of what it opened.
  const remote = new Map<string, RemoteFind>();
  const nodeFor = (destination: string) => {
    const target = parseDestination(destination);
    return nodes.find((candidate) => {
      if (candidate.kind !== "ssh") return false;
      if (candidate.id === destination) return true;
      const known = parseDestination(candidate.id);
      return !!known && !!target && known.host === target.host && (known.user ?? userFor(known.host)) === target.user;
    });
  };
  for (const [app, source] of VSCODE_FAMILY) {
    let json = "";
    try {
      json = readFileSync(join(appData, app, "User", "globalStorage", "storage.json"), "utf8");
    } catch {
      // No open-window record; the extension's history may still have some.
    }
    const histories = await stateValues(join(appData, app, "User", "globalStorage", "state.vscdb"), "%remote%ssh%", true);
    for (const { authority, path } of [...remoteFoldersFromStorage(json), ...histories.flatMap(remoteFoldersFromSshHistory)]) {
      const destination = destinationOf(authority, userFor);
      const node = nodeFor(destination);
      const found = remote.get(destination) ?? { destination, ...(node ? { nodeId: node.id } : {}), folders: [], sources: [] };
      if (!found.sources.includes(source)) found.sources.push(source);
      if (!found.folders.some((folder) => folder.path === path)) {
        found.folders.push({ path, known: !!node?.repos.some((repo) => repo.path === path) });
      }
      remote.set(destination, found);
    }
  }

  // The PCs ~/.ssh/config names that no folder above is on and Lepons does not have yet: the PC alone,
  // its folders picked once it is in. A git host (User git, or a known forge) is no PC to work on.
  for (const host of configHosts(sshConfig)) {
    const settings = resolveHost(sshConfig, host);
    if (settings.user === "git" || /(^|\.)(github\.com|gitlab\.com|bitbucket\.org)$/i.test(settings.hostName)) continue;
    const destination = destinationOf(host, userFor);
    if (remote.has(destination) || nodeFor(destination)) continue;
    remote.set(destination, { destination, folders: [], sources: ["SSH config"] });
  }

  // Local folders with sessions: where each one ran, and how recently.
  const local = new Map<string, LocalFind>();
  const windows = process.platform === "win32";
  const record = (cwd: string, tool: AgentKind, at: number): void => {
    const path = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
    const key = windows ? path.toLowerCase() : path;
    const found = local.get(key) ?? { path, tools: [], lastUsed: 0, known: false };
    if (!found.tools.includes(tool)) found.tools.push(tool);
    found.lastUsed = Math.max(found.lastUsed, at);
    local.set(key, found);
  };
  const claudeRoot = join(home, ".claude", "projects");
  if (isDirectory(claudeRoot)) {
    for (const project of readdirSync(claudeRoot)) {
      const dir = join(claudeRoot, project);
      if (!isDirectory(dir)) continue;
      for (const name of readdirSync(dir)) {
        if (!name.endsWith(".jsonl")) continue;
        const file = join(dir, name);
        try {
          const { cwd, entrypoint } = claudeSessionHead(head(file));
          // sdk-* runs are programs driving Claude headless, not sessions
          // anyone sat in -- Lepons' own delegated tasks among them.
          if (cwd && !entrypoint?.startsWith("sdk")) record(cwd, "claude", statSync(file).mtimeMs);
        } catch {
          // Unreadable transcript: skipped, the rest still count.
        }
      }
    }
  }
  const codexRoot = join(home, ".codex", "sessions");
  if (isDirectory(codexRoot)) {
    // Rollout names start with their timestamp, so a reverse sort is newest
    // first, and the cap keeps a years-long history from slowing the scan.
    // ponytail: newest 300 only; older folders need a deeper scan.
    const rollouts = (readdirSync(codexRoot, { recursive: true }) as string[])
      .filter((name) => /rollout-[^/\\]*\.jsonl$/.test(name))
      .sort((a, b) => b.split(/[/\\]/).pop()!.localeCompare(a.split(/[/\\]/).pop()!))
      .slice(0, 300);
    for (const name of rollouts) {
      const file = join(codexRoot, name);
      try {
        const { cwd } = codexSessionHead(head(file, 16 * 1024).split("\n")[0] ?? "");
        if (cwd) record(cwd, "codex", statSync(file).mtimeMs);
      } catch {
        // As above.
      }
    }
  }
  // Cursor's own recent-folders list. No per-folder time is kept, so the
  // file's own mtime stands in. Read-only; a locked or missing file is no record.
  const cursorDb = join(appData, "Cursor", "User", "globalStorage", "state.vscdb");
  const recent = await stateValue(cursorDb, "history.recentlyOpenedPathsList");
  if (recent) {
    const at = statSync(cursorDb).mtimeMs;
    for (const { path } of cursorFolders(recent)) record(path, "agent", at);
  }
  const localNode = nodes.find((node) => node.kind === "local");
  const sameFolder = (a: string, b: string): boolean => (windows ? a.toLowerCase() === b.toLowerCase() : a === b);
  const locals = [...local.values()]
    // A folder since deleted or moved has nothing left to open.
    .filter((found) => existsSync(found.path) && isDirectory(found.path))
    .map((found) => ({ ...found, known: !!localNode?.repos.some((repo) => sameFolder(repo.path, found.path)) }))
    .sort((a, b) => b.lastUsed - a.lastUsed);

  return {
    remote: [...remote.values()].sort((a, b) => a.destination.localeCompare(b.destination)),
    local: locals,
    home: home.replace(/\\/g, "/"),
  };
}
