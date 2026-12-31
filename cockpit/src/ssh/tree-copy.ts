import { chmod, lstat, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";

import { t } from "../i18n/i18n.ts";
import { connect, type ConnectOptions } from "./connect.ts";

type Attrs = { mode: number; isDirectory(): boolean; isFile(): boolean };

/** The few SFTP calls a copy between PCs needs; ssh2's SFTPWrapper has them all. */
export interface TreeSftp {
  mkdir(path: string, done: (error?: Error | null) => void): void;
  fastPut(local: string, remote: string, done: (error?: Error | null) => void): void;
  fastGet(remote: string, local: string, done: (error?: Error | null) => void): void;
  chmod(path: string, mode: number, done: (error?: Error | null) => void): void;
  lstat(path: string, done: (error: Error | undefined | null, attrs: Attrs) => void): void;
  readdir(path: string, done: (error: Error | undefined | null, list: Array<{ filename: string }>) => void): void;
}

/** What a copy left behind: links and anything not a file or folder. A move must not remove a source it did not carry whole. */
export type Skipped = string[];

const call = <T = void>(start: (done: (error?: Error | null, value?: T) => void) => void) =>
  new Promise<T>((resolve, reject) => start((error, value) => (error ? reject(error) : resolve(value as T))));

/** A name taken is refused, however it was missed (a list that failed, A.txt over a.txt): fastPut and fastGet replace. */
const refuseTaken = async (there: Promise<unknown>): Promise<void> => {
  if (await there.then(() => true, () => false)) throw new Error(t("files.nameTaken"));
};

/**
 * A file or folder of this PC to `remote`, which must not be there yet: a
 * folder is made new (mkdir refuses one already there), so nothing inside it
 * can be written over. Modes go along (a script stays runnable); links do not,
 * and are listed in `skipped`. From Windows they do not: it reports 0666 for
 * every file and folder, and a folder without x on a Mac or Linux PC cannot be
 * entered or written into. The other PC's own defaults (umask) apply instead.
 */
export async function putWith(sftp: TreeSftp, local: string, remote: string, carryModes = process.platform !== "win32"): Promise<Skipped> {
  await refuseTaken(call<Attrs>((done) => sftp.lstat(remote, (error, attrs) => done(error, attrs))));
  return put(sftp, local, remote, [], carryModes);
}

async function put(sftp: TreeSftp, local: string, remote: string, skipped: Skipped, carryModes: boolean): Promise<Skipped> {
  const info = await lstat(local);
  if (info.isDirectory()) {
    await call((done) => sftp.mkdir(remote, done));
    // NFC: a Mac's decomposed Korean names would show as loose jamo on Windows.
    for (const name of await readdir(local)) await put(sftp, join(local, name), `${remote}/${name.normalize("NFC")}`, skipped, carryModes);
  } else if (info.isFile()) {
    // fastPut replaces: the top name was looked at first, and below it every folder is new.
    await call((done) => sftp.fastPut(local, remote, done));
  } else {
    skipped.push(local);
    return skipped;
  }
  if (carryModes) await call((done) => sftp.chmod(remote, info.mode & 0o7777, done));
  return skipped;
}

/** The other way: a PC's file or folder to `local` on this one, new as above. */
export async function getWith(sftp: TreeSftp, remote: string, local: string): Promise<Skipped> {
  await refuseTaken(lstat(local));
  return get(sftp, remote, local, []);
}

async function get(sftp: TreeSftp, remote: string, local: string, skipped: Skipped): Promise<Skipped> {
  const info = await call<Attrs>((done) => sftp.lstat(remote, (error, attrs) => done(error, attrs)));
  if (info.isDirectory()) {
    await mkdir(local);
    const list = await call<Array<{ filename: string }>>((done) => sftp.readdir(remote, (error, items) => done(error, items)));
    for (const { filename } of list) {
      if (filename === "." || filename === "..") continue;
      // The other PC names these: one that is a path here (a\..\x on Windows) would land outside the copy.
      if (/[\\/:]/.test(filename)) throw new Error(`unsafe name: ${filename}`);
      await get(sftp, `${remote}/${filename}`, join(local, filename), skipped);
    }
  } else if (info.isFile()) {
    await call((done) => sftp.fastGet(remote, local, done));
  } else {
    skipped.push(remote);
    return skipped;
  }
  await chmod(local, info.mode & 0o7777);
  return skipped;
}

/** One SFTP session for `use`: what it skipped, or why it failed. */
async function withSftp(options: ConnectOptions, use: (sftp: TreeSftp) => Promise<Skipped>): Promise<{ skipped: Skipped } | { failed: string }> {
  const result = await connect(options);
  if (!result.ok) return { failed: result.detail ?? result.reason };
  const { client } = result.connection;
  try {
    const sftp = await call<TreeSftp>((done) => client.sftp((error, opened) => done(error, opened as unknown as TreeSftp)));
    return { skipped: await use(sftp) };
  } catch (error) {
    return { failed: error instanceof Error ? error.message : String(error) };
  } finally {
    client.end();
  }
}

export const putTree = (options: ConnectOptions, local: string, remote: string) => withSftp(options, (sftp) => putWith(sftp, local, remote));
export const getTree = (options: ConnectOptions, remote: string, local: string) => withSftp(options, (sftp) => getWith(sftp, remote, local));
