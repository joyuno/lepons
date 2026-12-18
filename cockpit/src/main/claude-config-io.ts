/**
 * Claude's settings files and agent files, read and edited on the PC where the
 * session runs. What leaves for the renderer is masked here.
 */
import { randomBytes } from "node:crypto";
import type { IpcMain } from "electron";
import type { Machine } from "../machine/machine.ts";
import { maskForEgress } from "../mask/mask.ts";
import { channels } from "../shared/ipc.ts";
import {
  addRule, agentList, backupPath, configOf, hooksOf, hooksOff, isSettingsEdit, parseSettings, printSettings, removeRule, ruleProblem, rulesOf, setDefaultMode,
  type ClaudeAgent, type ClaudeSettingsView, type SettingsEdit, type SettingsEditResult, type SettingsFileView, type SettingsScope,
} from "../agent/claude-config.ts";

export type ConfigMachine = Pick<Machine, "readText" | "overwrite" | "create" | "makeDirs" | "allFiles" | "read" | "protect">;
/** Forward-slash paths on the session's machine. */
export type Place = { home: string; repo: string };

// One per run, so the same rule masks the same way while Lepons runs (a remove names its rule by its masked text).
const SALT = randomBytes(16).toString("hex");
const mask = (text: string): string => maskForEgress("claude-settings.txt", Buffer.from(text), SALT).content.toString("utf8");
const plain = (path: string): string => path.replace(/\\/g, "/").replace(/\/+$/, "");
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf("/"));
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** Strict JSON whose `permissions` and rule lists, where present, are an object and arrays; anything else is the person's to fix. */
const usable = (text: string | undefined): Record<string, unknown> | undefined => {
  const settings = parseSettings(text);
  const permissions = settings?.permissions;
  if (permissions === undefined) return settings;
  if (!isObject(permissions)) return undefined;
  return (["allow", "ask", "deny"] as const).every((list) => permissions[list] === undefined || Array.isArray(permissions[list])) ? settings : undefined;
};

/**
 * The session's place as forward-slash paths, or undefined unless both are absolute: an SSH node that never said its
 * home, or a folder kept as a relative path, would write under that PC's root or wherever its shell starts.
 */
export function placeFor(home: string, repo: string): Place | undefined {
  const rooted = (path: string) => (/^(\/|[A-Za-z]:\/)/.test(path.replace(/\\/g, "/")) ? path.replace(/\\/g, "/") : undefined);
  const [h, r] = [rooted(home), rooted(repo)];
  return h !== undefined && r !== undefined ? { home: h, repo: r } : undefined;
}

export function settingsPaths(place: Place): Record<SettingsScope, string> {
  const home = plain(place.home), repo = plain(place.repo);
  return {
    // ponytail: the user file is `~/.claude`'s even for a login account. Its folder links that file (claude-accounts.ts
    // SHARED_FILES), so it is the same file unless the PC had none when the login was made. Upgrade path: read
    // loginDir's file when the session's account is a login.
    user: `${home}/.claude/settings.json`,
    project: `${repo}/.claude/settings.json`,
    // ponytail: the local file is read from the session folder, not the repository root Claude uses for a session
    // started in a subfolder.
    local: `${repo}/.claude/settings.local.json`,
  };
}

export async function readClaudeSettings(machine: ConfigMachine, place: Place): Promise<ClaudeSettingsView> {
  const paths = settingsPaths(place);
  const read = await Promise.all((["user", "project", "local"] as const).map(async (scope) => {
    const got = await machine.readText(paths[scope]);
    const settings = got.ok ? usable(got.contents) : undefined;
    const state: SettingsFileView["state"] = !got.ok ? "unreadable" : settings === undefined ? "unparsable" : got.contents === undefined ? "absent" : "ok";
    return { scope, settings, state };
  }));
  const files = read.map(({ scope, settings, state }): SettingsFileView => {
    const rules = rulesOf(settings ?? {});
    const shown = (list: keyof typeof rules) => rules[list].map(({ index, rule }) => ({ index, shown: mask(rule) }));
    return {
      scope, path: paths[scope], state,
      rules: { allow: shown("allow"), ask: shown("ask"), deny: shown("deny") },
      hooks: hooksOf(settings ?? {}).map((hook) => ({ ...hook, what: mask(hook.what) })),
    };
  });
  return { files, config: configOf(read), hooksOff: hooksOff(read) };
}

// ponytail: keyed by path alone (machineOf makes a new machine per call, so there is no identity to key on); the same path
// on two PCs queues needlessly, which is harmless.
// Edits to one file wait for each other, so two at once do not both read the old text and one lose to "changed".
const queues = new Map<string, Promise<unknown>>();

/** Every settings write goes through here: never over a file it could not read or parse, and backed up once a day first. */
export async function editClaudeSettings(machine: ConfigMachine, place: Place, edit: SettingsEdit, now = new Date()): Promise<SettingsEditResult> {
  if (!isSettingsEdit(edit)) return { ok: false, error: "bad_rule" };
  const path = settingsPaths(place)[edit.scope];
  return await queue(path, () => editOne(machine, place, edit, path, now));
}

function queue(key: string, run: () => Promise<SettingsEditResult>): Promise<SettingsEditResult> {
  const result = (queues.get(key) ?? Promise.resolve()).then(run, run);
  const tail = result.catch(() => undefined).then(() => { if (queues.get(key) === tail) queues.delete(key); });
  queues.set(key, tail);
  return result;
}

async function editOne(machine: ConfigMachine, place: Place, edit: SettingsEdit, path: string, now: Date): Promise<SettingsEditResult> {
  const got = await machine.readText(path);
  if (!got.ok) return { ok: false, error: "unreadable" };
  // A `permissions` or rule list of another shape is the person's: refused, never replaced.
  const settings = usable(got.contents);
  if (settings === undefined) return { ok: false, error: "unparsable" };

  // The same order as isSettingsEdit's.
  if ("defaultMode" in edit) {
    setDefaultMode(settings, edit.defaultMode);
  } else if ("add" in edit) {
    if (ruleProblem(edit.add)) return { ok: false, error: "bad_rule" };
    if (!addRule(settings, edit.list, edit.add.trim())) return { ok: true };
  } else {
    const rule = ((settings.permissions as Record<string, unknown> | undefined)?.[edit.list] as unknown[] | undefined)?.[edit.remove.index];
    if (typeof rule !== "string" || mask(rule) !== edit.remove.shown) return { ok: false, error: "changed" };
    removeRule(settings, edit.list, edit.remove.index);
  }

  const existed = got.contents !== undefined;
  try {
    if (existed) {
      const backup = backupPath(plain(place.home), path, now);
      await machine.makeDirs(folderOf(backup));
      const saved = await machine.create(backup, got.contents!);
      if (!saved.ok && saved.reason !== "exists") return { ok: false, error: "write_failed" };
    } else {
      await machine.makeDirs(folderOf(path));
    }
  } catch {
    return { ok: false, error: "write_failed" };
  }
  // Claude may have written the file since it was read: its write wins, and the person tries again on a fresh view.
  // ponytail: a write in the moment between this read and the overwrite still loses; no lock is shared with Claude.
  const again = await machine.readText(path);
  if (!again.ok) return { ok: false, error: "unreadable" };
  if (again.contents !== got.contents) return { ok: false, error: "changed" };
  // ponytail: overwrite truncates, then writes, so a connection dropped mid-write can leave the file empty; the backup is
  // daily. Upgrade path: write a temp file, then rename it over this one.
  if (!(await machine.overwrite(path, printSettings(settings))).ok) return { ok: false, error: "write_failed" };
  // Claude's docs keep the local file out of git; the write has happened either way.
  if (!existed && edit.scope === "local") await machine.protect(plain(place.repo), ".claude/settings.local.json").catch(() => undefined);
  return { ok: true };
}

/** Undefined when the PC did not answer: allFiles gives [] for an unreachable PC, which is not "no agents". */
export async function readClaudeAgents(machine: ConfigMachine, place: Place): Promise<ClaudeAgent[] | undefined> {
  // ponytail: this only proves the PC answered at that moment; one that drops after it is caught by a read below
  // coming back undefined. Upgrade path: an allFiles that tells "unreachable" from "empty".
  if (!(await machine.readText(settingsPaths(place).user)).ok) return undefined;
  const roots = [{ scope: "user" as const, root: `${plain(place.home)}/.claude/agents` }, { scope: "project" as const, root: `${plain(place.repo)}/.claude/agents` }];
  const listed = (await Promise.all(roots.map(async ({ scope, root }) =>
    (await machine.allFiles(root)).filter((name) => name.toLowerCase().endsWith(".md")).slice(0, 100).map((name) => ({ scope, path: `${root}/${name}` }))))).flat();
  // Four reads at a time: on another PC each read is its own SSH connection, and sshd's MaxStartups drops a burst.
  const texts: Array<Buffer | undefined> = [];
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < listed.length) {
      const at = next++;
      texts[at] = await machine.read(listed[at]!.path, 64 * 1024);
    }
  }));
  // A listed file that did not read makes the list unchecked, never silently shorter.
  if (texts.some((text) => text === undefined)) return undefined;
  return agentList(listed.map(({ scope }, at) => ({ scope, text: texts[at]!.toString("utf8") })))
    .map((agent) => ({ ...agent, description: mask(agent.description) }));
}

export function registerClaudeConfig(
  ipc: Pick<IpcMain, "handle">,
  placeOf: (nodeId: string, repoId: string) => { machine: ConfigMachine; place: Place } | undefined,
): void {
  ipc.handle(channels.claudeSettings, async (_event, nodeId: string, repoId: string) => {
    const found = placeOf(nodeId, repoId);
    return found ? readClaudeSettings(found.machine, found.place) : undefined;
  });
  ipc.handle(channels.claudeSettingsEdit, async (_event, nodeId: string, repoId: string, edit: unknown): Promise<SettingsEditResult> => {
    if (!isSettingsEdit(edit)) return { ok: false, error: "bad_rule" };
    const found = placeOf(nodeId, repoId);
    return found ? editClaudeSettings(found.machine, found.place, edit) : { ok: false, error: "unreadable" };
  });
  ipc.handle(channels.claudeAgents, async (_event, nodeId: string, repoId: string) => {
    const found = placeOf(nodeId, repoId);
    return found ? readClaudeAgents(found.machine, found.place) : undefined;
  });
}
