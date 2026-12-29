import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, readFileSync, readdirSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, resolve as absolute } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";

/**
 * An update that replaces only the app's own archive, resources/app.asar --
 * about 13 MB instead of the 126 MB installer, swapped in seconds, and
 * possible on a Mac that is not signed. It only fits an install whose
 * everything-else is what the new archive was built against: the Electron
 * runtime, the native modules unpacked beside the archive, the icons. Each
 * build stamps that in as a fingerprint, and a release that changes any of
 * it is installed in full instead.
 */

/**
 * What a patch must not change, read from the source tree at build time:
 * the locked dependencies (Electron and the native modules among them), the
 * electron-builder config and build/ -- but not the app's own version, which
 * is exactly what a patch changes, nor the Linux package's config: Linux has no
 * patches, and a change there must not cost Windows its own. From the lockfile rather than the built
 * files, so a rebuild of the same native modules (npm ci) still matches.
 */
export function runtimeFingerprint(root: string): string {
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  delete lock.version;
  delete lock.packages?.[""]?.version;
  const { linux: _linux, deb: _deb, ...build } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).build;
  const hash = createHash("sha256").update(JSON.stringify([lock, build]));
  // Dotfiles are not part of the build -- a .DS_Store Finder leaves, say.
  // Folders too (mac-strings/<lang>.lproj), by path with forward slashes.
  const names = (readdirSync(join(root, "build"), { recursive: true }) as string[])
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => !name.split("/").some((part) => part.startsWith(".")) && statSync(join(root, "build", name)).isFile());
  for (const name of names.sort()) {
    hash.update(`\n${name}\n`).update(readFileSync(join(root, "build", name)));
  }
  return hash.digest("hex").slice(0, 12);
}

/**
 * The release asset a build's patch is published as, and looked for under. On Windows the archive
 * travels inside a small NSIS exe (make-patch.mjs) that is code-signed with the installer, so an
 * update never runs code that skipped the release's signing; elsewhere it is the gzipped archive.
 */
export function patchAssetName(version: string, platform: string, arch: string, fingerprint: string): string {
  // "Update", after the installer's "Setup" by name: GitHub lists a release's files by name, and Lepons 1.12 and
  // older take the first .exe there for the installer -- named Lepons-Cockpit-<version>-…, the patch came first.
  return platform === "win32"
    ? `Lepons-Cockpit-Update-${version}-${platform}-${arch}-${fingerprint}-patch.exe`
    : `Lepons-Cockpit-${version}-${platform}-${arch}-${fingerprint}.asar.gz`;
}

/** Where a Windows patch exe writes the archive it carries: read by its script, so no path is quoted on a command line. */
export const PATCH_DIR_ENV = "LEPONS_PATCH_DIR";

/**
 * Whether a downloaded patch exe may run, from the Authenticode results of the running app and the patch.
 * A signed app takes only a patch validly signed by the same subject: a patch can never be how unsigned
 * code reaches a signed install. An app that is not signed (every build before signing) takes what it
 * takes today, a file matching the release's checksum.
 */
export function patchTrusted(app: { status: string; subject?: string }, patch: { status: string; subject?: string }): boolean {
  if (app.status === "NotSigned") return true;
  return app.status === "Valid" && patch.status === "Valid" && !!app.subject && patch.subject === app.subject;
}

/** Unpacks a downloaded, verified patch to `staged`; nothing is left half-written. */
export async function unpackPatch(gz: string, staged: string): Promise<void> {
  try {
    await pipeline(createReadStream(gz), createGunzip(), createWriteStream(staged));
  } catch (error) {
    await rm(staged, { force: true });
    throw error;
  } finally {
    // Best effort: a scanner still holding the download must not fail a patch
    // that is already staged; the folder is cleared at the next start anyway.
    await rm(gz, { force: true }).catch(() => undefined);
  }
}

// Waits for Lepons to exit -- Windows keeps a running app's archive locked --
// moves the staged archive over the old one, retrying while something still
// holds it, and starts Lepons again if asked. If the move never succeeds the
// old archive stays, and the update is simply offered again.
const SWAP = `
const [pid, staged, asar, ...relaunch] = process.argv.slice(1);
const { renameSync } = require("fs");
const { spawn } = require("child_process");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const alive = () => { try { process.kill(Number(pid), 0); return true; } catch { return false; } };
(async () => {
  for (let i = 0; i < 240 && alive(); i++) await sleep(500);
  for (let i = 0; i < 40; i++) {
    try { renameSync(staged, asar); break; } catch { await sleep(500); }
  }
  if (relaunch.length > 0) {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    spawn(relaunch[0], relaunch.slice(1), { detached: true, stdio: "ignore", env }).unref();
  }
})();
`;

/**
 * The arguments that run the swap in Lepons's own executable as plain Node
 * (with ELECTRON_RUN_AS_NODE=1): no shell or script host, so no path needs
 * quoting and nothing looks like an encoded script to a virus scanner.
 * `relaunch` is the command to start afterwards, empty for none.
 */
export function swapArgs(pid: number, staged: string, asar: string, relaunch: string[]): string[] {
  return ["-e", SWAP, String(pid), staged, asar, ...relaunch];
}

/** A file's Authenticode result, as Windows reads it: "Valid", "NotSigned", "HashMismatch"... ; "Unknown" when it could not be read. */
export function authenticodeOf(file: string): Promise<{ status: string; subject?: string }> {
  // The path goes in by environment, never into the command text.
  const script = "$s = Get-AuthenticodeSignature -LiteralPath $env:LEPONS_SIGNED_FILE; " +
    "ConvertTo-Json -Compress @{ status = [string]$s.Status; subject = [string]$s.SignerCertificate.Subject }";
  return new Promise((resolve) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
      { env: { ...process.env, LEPONS_SIGNED_FILE: file }, windowsHide: true, timeout: 30_000 }, (error, stdout) => {
        try {
          const read = JSON.parse(String(stdout)) as { status?: unknown; subject?: unknown };
          if (error || typeof read.status !== "string") throw error ?? new Error("no status");
          resolve({ status: read.status, ...(typeof read.subject === "string" && read.subject ? { subject: read.subject } : {}) });
        } catch {
          resolve({ status: "Unknown" });
        }
      });
  });
}

/**
 * Runs a verified Windows patch exe, silently, to write the archive it carries as `<dir>/app.asar.new`, and
 * resolves once it is there; the swap on quit (swapArgs) then moves it into place, as for a gzipped patch.
 */
export async function runPatchExe(exe: string, dir: string): Promise<string> {
  const staged = join(dir, "app.asar.new");
  await rm(staged, { force: true });
  await new Promise<void>((done, fail) => {
    // absolute(): backslashes, as NSIS's SetOutPath needs (it refused C:/a/b with exit 3).
    execFile(exe, ["/S"], { env: { ...process.env, [PATCH_DIR_ENV]: absolute(dir) }, windowsHide: true, timeout: 5 * 60_000 }, (error) =>
      (error ? fail(error) : done()));
  });
  // ponytail: size > 0 only; the exe's signature already vouches for what it wrote.
  if (!(statSync(staged, { throwIfNoEntry: false })?.size)) throw new Error("the patch wrote no archive");
  await rm(exe, { force: true }).catch(() => undefined);
  return staged;
}
