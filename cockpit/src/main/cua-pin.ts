import type { ReleaseFile } from "./self-update.ts";

/**
 * The one Cua Driver release Lepons installs, checked by hand when pinned
 * (Task 1 of docs/superpowers/plans/2026-12-07-browser-tools.md: Sigstore,
 * checksums.txt, Authenticode). Only a Lepons release changes it.
 */
export const CUA_PIN = {
  version: "0.73.3",
  tag: "cua-driver-rs-v0.73.3",
  zip: {
    name: "cua-driver-rs-0.73.3-windows-x86_64.zip",
    url: "https://github.com/trycua/cua/releases/download/cua-driver-rs-v0.73.3/cua-driver-rs-0.73.3-windows-x86_64.zip",
    sha256: "c0ee69bde9d6c28b269b75863539708b2fed0dcefd8e3ce88e35bf06aae9c183",
    size: 33_123_061,
  } satisfies ReleaseFile,
  /** The entry in the zip, and its path under the install folder. */
  exe: "cua-driver-rs-0.73.3-windows-x86_64/cua-driver.exe",
  exeSha256: "e3197f3f9f2b0f3bede1e3fb2043d2ded0a849ab97bc9813214e73c14cb88c1b",
  /** The CN of the Authenticode signer; Windows prints it quoted: CN="Cua AI, Inc.", O=... */
  signer: "Cua AI, Inc.",
} as const;

/** Added to every `cua-driver mcp` spawn: no update check, no telemetry (on by default). */
export const CUA_NO_UPDATE: { args: string[]; env: Record<string, string> } = {
  args: [],
  env: { CUA_DRIVER_RS_UPDATE_CHECK: "false", CUA_DRIVER_RS_TELEMETRY_ENABLED: "false" },
};
