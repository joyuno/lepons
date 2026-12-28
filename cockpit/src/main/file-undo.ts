import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate as breathe } from "node:timers/promises";

import type { Machine } from "../machine/machine.ts";
import { stepsInside } from "../phone/docs.ts";
import { posixQuote } from "../session/state.ts";
import type { FileLeftWhy, FileUndoResult } from "../shared/ipc.ts";
import { saveEdited, type FileStore } from "./edit-file.ts";

/**
 * With /rewind: the files the AI changed since one of the person's messages, put back as they were at it.
 *
 * Claude keeps a file as it was before it changes it, and at every prompt after (file-history). What it did to the file
 * since is in the record. A file is put back only when doing those changes again, from the copy kept, gives exactly what
 * is on disk: then nobody else's work is in it. Anything less sure is left and named, for a file lost cannot be made
 * up for. And what is on disk is kept on this PC before the first write, to take the undo back.
 */
const FILE_LIMIT = 10 * 1024 * 1024;
const RECORD_LIMIT = 256 * 1024 * 1024;
const KEPT_UNDOS = 20;

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");
const slashes = (path: string, windows: boolean): string => (windows ? path.replace(/\\/g, "/") : path);

/** Strict UTF-8, its BOM and line endings in it, so writing the text again gives the same bytes; undefined for any other file. */
function textOf(bytes: Buffer): string | undefined {
  if (bytes.subarray(0, 8000).includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}
/** For comparing and for doing the changes again: Claude records its edits without the BOM and, mostly, without CR. */
const plain = (text: string): string => text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");

/** A file's text after a change, null when it is not there; undefined when the change does not fit what came before it. */
type Apply = (text: string | null) => string | null | undefined;
interface Change {
  path: string;
  at: number;
  /** Absent: the record names the file but not surely what was done to it, or by whom. */
  apply?: Apply;
  /** The person rewrote the AI's edit before allowing it. */
  person?: true;
  /** It wrote the file whole, so its line endings may be this change's. */
  whole?: true;
}
/** The copy Claude kept of a file (null: there was no file), the time it stands for, when it was made, and when Claude first kept the file if this is that copy. */
interface Backup { path: string; name: string | null; at: number; made: number; first?: number }

interface Hunk { oldStart: number; lines: string[] }
const isHunks = (value: unknown): value is Hunk[] =>
  Array.isArray(value) && value.every((hunk) => typeof hunk?.oldStart === "number" && Array.isArray(hunk.lines) && hunk.lines.every((line: unknown) => typeof line === "string"));

/** Every line a hunk removes or stands next to must be where it says; no searching for a near place. */
function patched(text: string, hunks: Hunk[]): string | undefined {
  const old = text.split("\n");
  let out: string[] = [];
  let at = 0;
  for (const { oldStart, lines } of hunks) {
    const start = Math.max(0, oldStart - 1);
    if (start < at || start > old.length) return undefined;
    out = out.concat(old.slice(at, start));
    at = start;
    for (const raw of lines) {
      const line = raw.slice(1).replace(/\r$/, "");
      if (raw[0] === "+") out.push(line);
      else if (raw[0] === "-" || raw[0] === " ") {
        if (old[at++] !== line) return undefined;
        if (raw[0] === " ") out.push(line);
      }
    }
  }
  return out.concat(old.slice(at)).join("\n");
}

/** For an edit whose hunks do not fit as written (some Claudes write a leading tab in them as spaces). */
function edited(text: string, from: string, to: string, all: boolean): string | undefined {
  const parts = text.split(from);
  if (from === "" || parts.length < 2 || (parts.length > 2 && !all)) return undefined;
  return parts.join(to);
}

/** The files one tool result changed. */
function changesOf(result: Record<string, unknown>, at: number): Change[] {
  const changes: Change[] = [];
  const { filePath, structuredPatch: hunks, content, oldString, newString } = result;
  if (typeof filePath === "string" && isHunks(hunks)) {
    const apply: Apply | undefined =
      typeof content === "string"
        // A Write over a file: its hunks must fit too, or the file held something the record does not know of.
        ? (text) => (text === null ? result["type"] === "create" : result["type"] !== "create" && patched(text, hunks) === plain(content)) ? plain(content) : undefined
        : typeof oldString === "string" && typeof newString === "string"
          ? (text) => oldString === "" ? (text === null || text === "" ? plain(newString) : undefined)
            : text === null ? undefined : patched(text, hunks) ?? edited(text, plain(oldString), plain(newString), result["replaceAll"] === true)
          : undefined;
    changes.push({ path: filePath, at, ...(apply ? { apply } : {}), ...(result["userModified"] === true ? { person: true } : {}), ...(typeof content === "string" ? { whole: true } : {}) });
  }
  const { notebook_path: notebook, original_file: before, updated_file: after } = result;
  if (typeof notebook === "string" && !result["error"]) {
    changes.push({ path: notebook, at, whole: true, ...(typeof before === "string" && typeof after === "string" ? { apply: (text) => (text === plain(before) ? plain(after) : undefined) } : {}) });
  }
  const diff = result["bashEditDiff"] as { files?: unknown; changedFiles?: unknown; shared?: unknown } | undefined;
  if (diff && typeof diff === "object") {
    const listed = Array.isArray(diff.files) ? diff.files as Array<{ filePath?: unknown; hunks?: unknown; created?: unknown; deleted?: unknown }> : [];
    for (const file of listed) {
      if (typeof file?.filePath !== "string") continue;
      const { hunks: lines } = file;
      // `shared`: others were writing in the folder meanwhile, so the change may be theirs.
      const apply: Apply | undefined = diff.shared === true || !isHunks(lines) ? undefined
        : file.created === true ? (text) => (text === null ? patched("", lines) : undefined)
          // Its hunks are the whole file: more in it than they take out was put there by someone else, and went with it.
          : file.deleted === true ? (text) => (text !== null && patched(text, lines) === "" ? null : undefined)
            : (text) => (text === null ? undefined : patched(text, lines));
      changes.push({ path: file.filePath, at, ...(apply ? { apply } : {}) });
    }
    // Past the few it shows whole, a command's files are only named.
    for (const path of Array.isArray(diff.changedFiles) ? diff.changedFiles : []) {
      if (typeof path === "string" && !listed.some((file) => file?.filePath === path)) changes.push({ path, at });
    }
  }
  return changes;
}

/** What a record's lines say: files changed, copies kept, and the subagents named, whose changes are in records of their own. */
class RecordRead {
  readonly changes: Change[] = [];
  readonly backups: Backup[] = [];
  readonly agents = new Set<string>();
  readonly runs = new Set<string>();

  async add(text: string, from: number): Promise<void> {
    let seen = 0;
    for (let start = from; start < text.length;) {
      const cut = text.indexOf("\n", start);
      const end = cut < 0 ? text.length : cut;
      this.line(text.slice(start, end));
      start = end + 1;
      // A long record is read on the main thread: let the window draw.
      if (++seen % 200 === 0) await breathe();
    }
  }

  line(line: string): void {
    for (const [, id] of line.matchAll(/(?:agentId(?:: |\\*":\\*")|<task-id>)([\w-]+)/g)) this.agents.add(id!);
    for (const [run] of line.matchAll(/\bwf_[\w-]+/g)) this.runs.add(run);
    if (!/"file-history-|"structuredPatch"|"bashEditDiff"|"notebook_path"/.test(line)) return;
    let entry: Record<string, any>;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    if (entry?.["type"] === "file-history-snapshot") {
      const taken = Date.parse(entry["snapshot"]?.timestamp);
      for (const [path, backup] of Object.entries(entry["snapshot"]?.trackedFileBackups ?? {})) this.backup(path, backup, taken);
    } else if (entry?.["type"] === "file-history-delta") {
      this.backup(entry["trackingPath"], entry["backup"], Date.parse(entry["timestamp"]));
    } else if (entry?.["toolUseResult"] && typeof entry["toolUseResult"] === "object") {
      this.changes.push(...changesOf(entry["toolUseResult"], Date.parse(entry["timestamp"])));
    }
  }

  private backup(tracked: unknown, backup: any, taken: number): void {
    if (typeof tracked !== "string" || !backup || (backup.backupFileName !== null && typeof backup.backupFileName !== "string")) return;
    // Tracked by a path relative to wherever Claude was started, so the folder it names is taken instead.
    if (typeof backup.realParentDir !== "string") return;
    const path = `${backup.realParentDir}/${tracked.split(/[\\/]/).pop()}`;
    const made = Date.parse(backup.backupTime);
    // One taken unchanged from an earlier prompt still stands for the file as it was at this one.
    this.backups.push({ path, name: backup.backupFileName, at: Math.max(taken, made), made, ...(backup.version === 1 ? { first: made } : {}) });
  }
}

/** Where the message is in the record: its line, and its own copies, whose line may come before it. */
function messageIn(text: string, uuid: string): { from: number; at: number; snapshots: string[] } | undefined {
  const linesWith = function* (needle: string): Generator<{ start: number; line: string; entry: any }> {
    for (let hit = text.indexOf(needle); hit >= 0;) {
      const start = text.lastIndexOf("\n", hit) + 1;
      const cut = text.indexOf("\n", hit);
      const end = cut < 0 ? text.length : cut;
      const line = text.slice(start, end);
      try {
        yield { start, line, entry: JSON.parse(line) };
      } catch { /* a line cut short */ }
      hit = text.indexOf(needle, end);
    }
  };
  for (const { start, entry } of linesWith(`"uuid":"${uuid}"`)) {
    if (entry?.uuid !== uuid) continue;
    const snapshots = [...linesWith(`"messageId":"${uuid}"`)].filter((each) => each.entry?.type === "file-history-snapshot" && each.entry.snapshot?.messageId === uuid);
    return { from: start, at: Date.parse(entry.timestamp), snapshots: snapshots.map((each) => each.line) };
  }
  return undefined;
}

const recordParts = (recordPath: string): { projects: string; id: string } | undefined => {
  const parts = recordPath.includes("..") ? null : /^(.*[\\/])projects[\\/][^\\/]+[\\/]([0-9a-f-]{36})\.jsonl$/i.exec(recordPath);
  return parts ? { projects: parts[1]!, id: parts[2]! } : undefined;
};

/** A file as it is on disk: null when it is not there, "outside" when a link leads to it, undefined when it is not a file of ours to touch. */
type Look = { bytes: Buffer; mode: number } | null | "outside" | undefined;
async function look(store: FileStore, folder: string, steps: string[]): Promise<Look> {
  let path = folder;
  for (const [index, step] of steps.entries()) {
    path += `/${step}`;
    const stat = await store.lstat(path);
    if (!stat) return null;
    if (stat.isSymlink) return "outside";
    if (index < steps.length - 1) {
      if (stat.isFile) return undefined;
    } else {
      if (!stat.isFile || stat.size > FILE_LIMIT) return undefined;
      return { bytes: await store.read(path), mode: stat.mode & 0o7777 };
    }
  }
  return undefined;
}

/** The folder's own place when it is reached through a link: Claude names its files by that. */
async function realFolder(machine: Machine, folder: string): Promise<string> {
  if (!machine.connection()) return slashes(await realpath(folder).catch(() => folder), machine.windows);
  // A Windows PC's shell says /c/…, which is no path Claude writes there.
  const found = machine.windows ? undefined : await machine.run(`cd ${posixQuote(folder)} && pwd -P`);
  return found?.code === 0 && found.output.startsWith("/") ? found.output.trim() : folder;
}

/**
 * One file from what it is known to be (its hash, null: not there) to `to` (null: removed). Undefined when done. Looked
 * at again right before, and swapped in whole or not at all: saveEdited's writing in place would leave half a file on a
 * full disk, or a dropped connection.
 */
async function put(machine: Machine, store: FileStore, folder: string, steps: string[], from: string | null, to: Buffer | null, mode: number): Promise<FileLeftWhy | undefined> {
  try {
    const path = `${folder}/${steps.join("/")}`;
    const now = await look(store, folder, steps);
    if (now === "outside" || now === undefined) return now ?? "unknown";
    if ((now && sha256(now.bytes)) !== from) return "person";
    if (to === null) {
      if (now === null) return undefined;
      // Another PC has no recycle bin to go to: at once, over the same connection, so that no save falls in between.
      if (machine.connection()) await store.remove(path);
      else if (!(await machine.remove(path)).ok) return "failed";
      return undefined;
    }
    const text = textOf(to);
    if (text === undefined) return "unknown";
    if (now === null) {
      await machine.makeDirs(path.slice(0, path.lastIndexOf("/")));
      // That took a command of its own: a file made meanwhile is someone's.
      if (await look(store, folder, steps) !== null) return "person";
    }
    const whole: FileStore = {
      ...store,
      create: (temp, data) => store.create(temp, data, now?.mode ?? mode).catch(async (error) => {
        await store.remove(temp).catch(() => undefined);
        throw error;
      }),
      // An SFTP server may know no rename over a file; its shell does, and as whole.
      replace: (temp, over) => store.replace(temp, over).catch(async (error) => {
        if (!machine.connection() || (await machine.run(`mv -f -- ${posixQuote(temp)} ${posixQuote(over)}`))?.code !== 0) throw error;
      }),
      overwrite: () => Promise.reject(new Error("could not be swapped in")),
    };
    // "\n" and no BOM of its own: the text carries both as they are, and goes out byte for byte.
    const saved = await saveEdited(whole, path, { text, eol: "\n", bom: false, hash: from ?? "" }, from === null);
    if (saved.ok) return undefined;
    return saved.reason === "write_failed" ? "failed" : saved.reason === "symlink" ? "outside" : "person";
  } catch {
    return "failed";
  }
}

/** What an undo keeps to be taken back: each file as it was just before it (base64, null: not there), and what it left. */
interface Kept { key: string; at: number; files: Array<{ path: string; before: string | null; mode: number; after: string | null }> }
const keyName = (key: string): string => createHash("sha256").update(key).digest("hex").slice(0, 16);
const undosOf = async (dir: string, key: string): Promise<string[]> =>
  (await readdir(dir).catch(() => [])).filter((name) => name.startsWith(`${keyName(key)}-`) && name.endsWith(".json")).sort().reverse();

async function keep(dir: string, kept: Kept, id = `${keyName(kept.key)}-${kept.at}-${randomBytes(4).toString("hex")}`): Promise<string> {
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `${id}.tmp`);
  try {
    await writeFile(temp, JSON.stringify(kept), { flag: "wx", mode: 0o600, flush: true });
    await rename(temp, join(dir, `${id}.json`));
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
  for (const old of (await undosOf(dir, kept.key)).slice(KEPT_UNDOS)) await rm(join(dir, old), { force: true }).catch(() => undefined);
  return id;
}

async function readKept(dir: string, key: string, id: string): Promise<Kept | undefined> {
  if (!/^[0-9a-f]{16}-\d+-[0-9a-f]{8}$/.test(id)) return undefined;
  try {
    const kept = JSON.parse(await readFile(join(dir, `${id}.json`), "utf8")) as Kept;
    return kept.key === key ? kept : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `store`: the folder on this PC undos are kept in; `key`: whose undo it is, one per PC and folder. `folder` is the
 * session's; `recordPath` must be the record its own SessionStart named, which only the caller can check.
 */
export async function undoFiles(machine: Machine, store: string, at: { key: string; folder: string; recordPath: string; userUuid: string }): Promise<FileUndoResult> {
  try {
    return await machine.withFiles<FileUndoResult>((files) => undoWith(machine, files, store, at));
  } catch {
    return { ok: false, reason: "failed" };
  }
}

async function undoWith(machine: Machine, files: FileStore, dir: string, { key, folder: root, recordPath, userUuid }: { key: string; folder: string; recordPath: string; userUuid: string }): Promise<FileUndoResult> {
  const parts = recordParts(recordPath);
  const text = parts && (await machine.read(recordPath, RECORD_LIMIT))?.toString("utf8");
  const message = text === undefined || !/^[\w-]+$/.test(userUuid) ? undefined : messageIn(text, userUuid);
  if (!parts || text === undefined || !message || Number.isNaN(message.at)) return { ok: false, reason: "failed" };

  const read = new RecordRead();
  for (const line of message.snapshots) read.line(line);
  const own = read.backups.length;
  await read.add(text, message.from);
  // A subagent writes to its own record, beside this one. One it started itself is named in it, so the set grows as it is read.
  const seen = new Set<string>();
  const beside = `${recordPath.slice(0, -".jsonl".length)}/subagents`;
  const add = async (path: string): Promise<boolean> => {
    const size = (await files.lstat(path))?.size ?? 0;
    // Over the connection already open: one of its own for each of dozens takes a minute.
    if (size > 0 && size <= RECORD_LIMIT) await read.add((await files.read(path)).toString("utf8"), 0);
    return size <= RECORD_LIMIT;
  };
  // What one that cannot be read changed would go unnamed. Each may name more, of either kind.
  for (let known = -1; known !== read.agents.size + read.runs.size;) {
    known = read.agents.size + read.runs.size;
    for (const id of read.agents) if (!seen.has(id) && seen.add(id) && !(await add(`${beside}/agent-${id}.jsonl`))) return { ok: false, reason: "failed" };
    // A workflow's agents are named nowhere but in its own folder.
    for (const run of read.runs) {
      const dir = `${beside}/workflows/${run}`;
      if (seen.has(run) || !seen.add(run) || !(await files.lstat(dir))) continue;
      const names = await machine.allFiles(dir);
      // None in a folder that is there: the listing failed.
      if (names.length === 0) return { ok: false, reason: "failed" };
      for (const name of names) if (/^agent-[\w-]+\.jsonl$/.test(name) && !(await add(`${dir}/${name}`))) return { ok: false, reason: "failed" };
    }
  }

  const folder = slashes(root, machine.windows).replace(/\/+$/, "");
  const fold = (path: string): string => (machine.windows ? path.toLowerCase() : path);
  const real = await realFolder(machine, folder);
  const spelled = (path: string): string => {
    const plainly = slashes(path, machine.windows).replace(/([^/])\/{2,}/g, "$1/");
    return fold(plainly).startsWith(`${fold(real)}/`) ? folder + plainly.slice(real.length) : plainly;
  };
  // The oldest copy since the message, its own first. An older prompt's, written out again, says nothing of this one.
  const backups = new Map<string, Backup>();
  for (const [index, backup] of read.backups.entries()) {
    const name = fold(spelled(backup.path));
    if (!backups.has(name) && (index < own || backup.at >= message.at)) backups.set(name, backup);
  }
  const changed = new Map<string, { path: string; changes: Change[] }>();
  for (const change of read.changes) {
    // A change with no readable time is not skipped here: it is found unsure below.
    if (change.at < message.at) continue;
    const path = spelled(change.path);
    const entry = changed.get(fold(path)) ?? { path, changes: [] };
    entry.changes.push(change);
    changed.set(fold(path), entry);
  }
  // First kept since the message, so the AI was about to change it, though no record here says how: named, not left out.
  for (const [name, backup] of backups) {
    if (!changed.has(name) && (backup.first ?? 0) > message.at) changed.set(name, { path: spelled(backup.path), changes: [{ path: backup.path, at: backup.at }] });
  }

  const done: string[] = [];
  const left: Array<{ path: string; why: FileLeftWhy }> = [];
  const plan: Array<{ path: string; steps: string[]; now: { bytes: Buffer; mode: number } | null; to: Buffer | null; mode: number }> = [];
  for (const [name, { path, changes }] of changed) {
    const inside = name.startsWith(`${fold(folder)}/`);
    const shown = inside ? path.slice(folder.length + 1) : path;
    const steps = inside ? stepsInside(shown) : undefined;
    if (!inside || !steps?.length) {
      left.push({ path: shown, why: inside && !shown.split("/").includes("..") ? "unknown" : "outside" });
      continue;
    }
    const backup = backups.get(name);
    // Made after the AI had changed the file already (a command's new file, kept only at its next edit): not how it was.
    if (backup && changes.some((change) => change.at < backup.made)) {
      left.push({ path: shown, why: "unknown" });
      continue;
    }
    const found = await judge(files, folder, steps, changes, backup, `${parts.projects}file-history/${parts.id}`).catch(() => "failed" as const);
    if (typeof found === "string") left.push({ path: shown, why: found });
    else if (found) plan.push({ path: shown, steps, ...found });
  }
  if (plan.length === 0) return changed.size > 0 && backups.size === 0 && message.snapshots.length === 0 ? { ok: false, reason: "no_backup" } : { ok: true, done, left };

  // Before the first write: when it cannot be kept, nothing is undone.
  let id: string;
  try {
    id = await keep(dir, {
      key, at: Date.now(),
      files: plan.map(({ path, now, to }) => ({ path, before: now && now.bytes.toString("base64"), mode: now?.mode ?? 0o644, after: to && sha256(to) })),
    });
  } catch {
    return { ok: false, reason: "failed" };
  }
  for (const { path, steps, now, to, mode } of plan) {
    const why = await put(machine, files, folder, steps, now && sha256(now.bytes), to, mode);
    if (why) left.push({ path, why });
    else done.push(path);
  }
  return { ok: true, id, done, left };
}

/** What a changed file goes back to, why it is left, or undefined when it is already as it was. */
async function judge(files: FileStore, folder: string, steps: string[], changes: Change[], backup: Backup | undefined, history: string): Promise<{ now: { bytes: Buffer; mode: number } | null; to: Buffer | null; mode: number } | FileLeftWhy | undefined> {
  const now = await look(files, folder, steps);
  if (now === "outside" || now === undefined) return now ?? "unknown";
  if (!backup) return "unknown";
  let to: { bytes: Buffer; mode: number } | null = null;
  if (backup.name !== null) {
    // Named by the record, so held to the shape Claude gives it: never a path out of that folder.
    const kept = /^[\w-]+@v\d+$/.test(backup.name) ? await look(files, history, [backup.name]) : undefined;
    if (!kept || kept === "outside") return "unknown";
    to = kept;
  }
  if (now === null ? to === null : to !== null && now.bytes.equals(to.bytes)) return undefined;
  const was = to && textOf(to.bytes);
  const is = now && textOf(now.bytes);
  if (was === undefined || is === undefined) return "unknown";
  // Changed before the copy was taken: the copy is not the file as it was at the message.
  if (changes.some((change) => !(change.at >= backup.at))) return "unknown";
  if (changes.some((change) => change.person)) return "person";
  let text: string | null | undefined = was === null ? null : plain(was);
  for (const { apply } of [...changes].sort((a, b) => a.at - b.at)) {
    if (!apply) continue;
    text = apply(text);
    if (text === undefined) return "unknown";
  }
  if (text !== (is === null ? null : plain(is))) return changes.some((change) => !change.apply) ? "unknown" : "person";
  // The same words with other line endings: no change the record shows did that.
  if (was != null && is != null && !changes.some((change) => change.whole) && (/\r\n/.test(was) !== /\r\n/.test(is) || /^\uFEFF/.test(was) !== /^\uFEFF/.test(is))) return "person";
  return { now, to: to && to.bytes, mode: to?.mode ?? 0o644 };
}

/** The folder's last undo that can still be taken back. */
export async function lastUndo(store: string, key: string): Promise<{ id: string; at: number; files: number } | undefined> {
  const id = (await undosOf(store, key))[0]?.slice(0, -".json".length);
  const kept = id === undefined ? undefined : await readKept(store, key, id);
  return kept && { id: id!, at: kept.at, files: kept.files.length };
}

/** Takes an undo back: each file as it was just before it. */
export async function redoFiles(machine: Machine, store: string, { key, folder: root, id }: { key: string; folder: string; id: string }): Promise<FileUndoResult> {
  const kept = await readKept(store, key, id);
  if (!kept) return { ok: false, reason: "no_backup" };
  const folder = slashes(root, machine.windows).replace(/\/+$/, "");
  try {
    return await machine.withFiles<FileUndoResult>(async (files) => {
      const done: string[] = [];
      const left: Array<{ path: string; why: FileLeftWhy }> = [];
      const still: Kept["files"] = [];
      for (const file of kept.files) {
        const steps = stepsInside(file.path);
        const before = file.before === null ? null : Buffer.from(file.before, "base64");
        const now = steps?.length ? await look(files, folder, steps).catch(() => undefined) : undefined;
        // The undo never got to this one.
        if (now !== undefined && now !== "outside" && (now === null ? before === null : before !== null && now.bytes.equals(before))) continue;
        const why = steps?.length ? await put(machine, files, folder, steps, file.after, before, file.mode) : "unknown";
        if (!why) done.push(file.path);
        else left.push({ path: file.path, why });
        if (why) still.push(file);
      }
      // What did not go back is kept, whatever the reason: this may be the only copy of it.
      // One only edited since goes behind the older undos (time 0), which it would keep out of reach.
      // Moved there, not written beside: one more than is kept would trim it, the last in line.
      const last = id.replace(/-\d+-/, "-0-");
      const as = still.length === 0 || last === id || left.some(({ why }) => why === "failed") ? id
        : await rename(join(store, `${id}.json`), join(store, `${last}.json`)).then(() => last, () => id);
      if (still.length > 0) await keep(store, { ...kept, files: still }, as).catch(() => undefined);
      else await rm(join(store, `${id}.json`), { force: true }).catch(() => undefined);
      return { ok: true, done, left };
    });
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** The copies Claude kept for a conversation, for its copy under a new id, which looks for them under its own. False when they could not be copied. */
export async function copyFileHistory(machine: Machine, recordPath: string, newId: string): Promise<boolean> {
  const parts = recordParts(recordPath);
  if (!parts || !/^[0-9a-f-]{36}$/i.test(newId)) return false;
  const history = slashes(`${parts.projects}file-history`, machine.windows);
  return (await machine.transfer(`${history}/${parts.id}`, `${history}/${newId}`, false)).ok;
}
