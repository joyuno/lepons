import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { authenticodeOf } from "./app-patch.ts";
import { CUA_PIN } from "./cua-pin.ts";
import { downloadVerified, type ReleaseFile } from "./self-update.ts";

export type CuaFailure = "unsupported" | "download" | "unzip" | "exe_hash" | "signature" | "install";

export interface InstallDeps {
  download(file: ReleaseFile, dest: string, onProgress: (fraction: number) => void): Promise<void>;
  /** Writes the zip's CUA_PIN.exe entry, and nothing else, to join(dir, CUA_PIN.exe). */
  unzip(zip: string, dir: string): Promise<void>;
  signature(file: string): Promise<{ status: string; subject?: string }>;
  hash(file: string): Promise<string>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

/**
 * Whether a certificate Subject, as Windows prints it, names `name` as its
 * CN. The CN must come first -- Windows prints it there -- so a quoted O
 * holding ", CN=..." cannot pass. The value may be quoted (Cua's is).
 */
export function signedBy(subject: string | undefined, name: string): boolean {
  if (!subject) return false;
  return [`CN="${name}"`, `CN=${name}`].some((cn) => subject === cn || subject.startsWith(`${cn},`));
}

export function cuaDir(userData: string): string {
  return join(userData, "cua-driver", CUA_PIN.version);
}

/** Checked before every start too: the folder is the user's, so anything may have changed the exe. */
export function exeIntact(exe: string, hash: InstallDeps["hash"]): Promise<boolean> {
  return hash(exe).then((h) => h === CUA_PIN.exeSha256, () => false);
}

/**
 * Installs the pinned Cua Driver to `dir`. Everything is checked in `<dir>.new`
 * and renamed into place only once the exe's hash and signature pass, so `dir`
 * never holds a half-finished install; on any failure both go. So callers run
 * it only once exeIntact has failed: a failed reinstall deletes a working `dir`.
 * "install" is the verified exe that could not be moved into place (locked, scanned).
 */
export async function installCua(
  dir: string,
  deps: InstallDeps,
  onProgress: (fraction: number) => void,
  host = `${process.platform}-${process.arch}`,
): Promise<{ ok: true; exe: string } | { ok: false; error: CuaFailure }> {
  if (host !== "win32-x64") return { ok: false, error: "unsupported" };
  const zip = `${dir}.zip`;
  const stage = `${dir}.new`;
  const staged = join(stage, CUA_PIN.exe);
  const check = async (): Promise<CuaFailure | null> => {
    try { await deps.download(CUA_PIN.zip, zip, onProgress); } catch { return "download"; }
    try { await deps.unzip(zip, stage); } catch { return "unzip"; }
    if (!(await exeIntact(staged, deps.hash))) return "exe_hash";
    const sig = await deps.signature(staged).catch(() => ({ status: "Unknown", subject: undefined }));
    return sig.status === "Valid" && signedBy(sig.subject, CUA_PIN.signer) ? null : "signature";
  };
  const drop = (path: string) => deps.remove(path).catch(() => {});
  try {
    await drop(stage);
    const failed = await check();
    if (failed) {
      await drop(stage);
      await drop(dir);
      return { ok: false, error: failed };
    }
    try {
      await deps.remove(dir);
      // A scanner may still hold the new exe for a moment after the checks read it.
      for (let tries = 1; ; tries++) {
        try { await deps.rename(stage, dir); break; } catch (error) { if (tries === 3) throw error; await sleep(300); }
      }
    } catch {
      await drop(stage);
      return { ok: false, error: "install" };
    }
    return { ok: true, exe: join(dir, CUA_PIN.exe) };
  } finally {
    await drop(zip);
  }
}

// Takes the one entry by its pinned name and writes it to a path of ours: no entry name ever becomes a path.
const UNZIP = "Add-Type -AssemblyName System.IO.Compression.FileSystem; " +
  "$z = [IO.Compression.ZipFile]::OpenRead($env:LEPONS_ZIP); " +
  "try { $e = $z.GetEntry($env:LEPONS_ENTRY); if (-not $e) { exit 3 }; " +
  "[IO.Compression.ZipFileExtensions]::ExtractToFile($e, $env:LEPONS_OUT, $false) } finally { $z.Dispose() }";

export const realInstallDeps: InstallDeps = {
  async download(file, dest, onProgress) {
    await mkdir(dirname(dest), { recursive: true });
    await downloadVerified(file, dest, onProgress);
  },
  async unzip(zip, dir) {
    const out = join(dir, CUA_PIN.exe);
    await mkdir(dirname(out), { recursive: true });
    await new Promise<void>((done, fail) => {
      // Paths go in by environment, never into the command text, as in authenticodeOf.
      execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", UNZIP],
        { env: { ...process.env, LEPONS_ZIP: zip, LEPONS_ENTRY: CUA_PIN.exe, LEPONS_OUT: out }, windowsHide: true, timeout: 2 * 60_000 },
        (error) => (error ? fail(error) : done()));
    });
  },
  signature: authenticodeOf,
  async hash(file) {
    const h = createHash("sha256");
    for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
    return h.digest("hex");
  },
  remove: (path) => rm(path, { recursive: true, force: true }),
  rename: (from, to) => rename(from, to),
};
