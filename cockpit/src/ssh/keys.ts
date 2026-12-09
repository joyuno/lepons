// ssh2 is CommonJS; its named exports are not statically detectable.
import ssh2 from "ssh2";
import { posixQuote } from "../session/state.ts";
import type { ConnectFailure } from "./connect.ts";
import { isWindowsUname } from "./windows.ts";

const { utils } = ssh2;

/**
 * What a private key file can do right now.
 *
 * `needs_passphrase` is separated from `invalid` because they call for
 * different things: one asks the operator a question, the other says the file
 * is not a usable key at all. Collapsing them would make a mistyped path look
 * like a locked key.
 */
export type KeyState =
  | { kind: "usable" }
  | { kind: "needs_passphrase" }
  | { kind: "wrong_passphrase" }
  | { kind: "invalid"; detail: string };

export function inspectKey(data: Buffer, passphrase?: string): KeyState {
  const parsed = passphrase === undefined ? utils.parseKey(data) : utils.parseKey(data, passphrase);
  if (!(parsed instanceof Error)) return { kind: "usable" };

  const message = parsed.message.toLowerCase();
  if (message.includes("no passphrase given")) return { kind: "needs_passphrase" };
  if (message.includes("bad passphrase") || message.includes("integrity check failed")) {
    return { kind: "wrong_passphrase" };
  }
  return { kind: "invalid", detail: parsed.message };
}

/**
 * Passphrases held for this run only.
 *
 * Never written anywhere: the point of adding a passphrase is that possession
 * of the key file stops being enough, and persisting the passphrase beside it
 * would hand that back. Keyed by key path so several nodes sharing one key ask
 * once.
 */
export class PassphraseCache {
  readonly #entries = new Map<string, string>();

  get(keyPath: string): string | undefined {
    return this.#entries.get(keyPath);
  }

  remember(keyPath: string, passphrase: string): void {
    this.#entries.set(keyPath, passphrase);
  }

  forget(keyPath: string): void {
    this.#entries.delete(keyPath);
  }

  clear(): void {
    this.#entries.clear();
  }
}

/**
 * A new ed25519 pair ssh2 can read back. About one in 256 that ssh2 makes has
 * a leading zero byte dropped and will not parse, so those are made again.
 */
export function generateKeyPair(options: { comment?: string; passphrase?: string; cipher?: string; rounds?: number } = {}) {
  for (;;) {
    const pair = utils.generateKeyPairSync("ed25519", options);
    const parsed = utils.parseKey(Buffer.from(String(pair.private)), options.passphrase);
    if (!(parsed instanceof Error)) return pair;
  }
}

/**
 * The authorized_keys line for a private key, read from the key itself: a
 * `.pub` beside it may be missing or belong to an older key of the same name.
 */
export function publicKeyLine(data: Buffer, passphrase?: string): string | undefined {
  const parsed = passphrase === undefined ? utils.parseKey(data) : utils.parseKey(data, passphrase);
  const key = Array.isArray(parsed) ? parsed[0] : parsed;
  if (key === undefined || key instanceof Error) return undefined;
  return `${key.type} ${key.getPublicSSH().toString("base64")} lepons`;
}

/**
 * Adds a key to the node's authorized_keys once, with the permissions sshd
 * insists on -- the step the guide has the operator do by hand. Matched on
 * the whole line, as the guide does: a commented copy, one behind options
 * (`from=`) or one run into the line before it is not a key sshd takes, and
 * matching the body alone skipped the append and left the key unusable. The
 * file's last line is ended first so the key never joins it, and a copy
 * ending in CRLF counts as the same line. Only that append can fail the
 * install: the permissions and SELinux label are tried after, their errors
 * kept in the output, and the reconnect with the key says whether sshd took
 * it. The last line names the OS (`lepons-os:`), for what to check if not.
 */
export function authorizeKeyScript(line: string): string {
  const add = (file: string) => addKeyLine(line, file);
  return [
    "umask 077",
    `mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && ${add("~/.ssh/authorized_keys")} || exit 1`,
    // StrictModes refuses a key when the home, ~/.ssh or the file is writable by others. The home only
    // when it is (a shared group home is someone's choice), and said: group w is the 6th mode letter, other's the 9th.
    'case "$(ls -ld ~ 2>/dev/null)" in ?????w*|????????w*) echo "lepons: chmod go-w ~"; chmod go-w ~;; esac',
    "chmod 700 ~/.ssh",
    "chmod 600 ~/.ssh/authorized_keys",
    // SELinux (RHEL, Fedora) refuses a file without the ssh_home_t label.
    "command -v restorecon >/dev/null 2>&1 && restorecon -R ~/.ssh",
    windowsAdminKey(add),
    'echo "lepons-os:$(uname -s)"',
  ].join("; ");
}

/** Appends `line` to `file` (a shell word) unless it is there, LF or CRLF, ending a last line first. */
export function addKeyLine(line: string, file: string): string {
  const quoted = posixQuote(line);
  return `{ grep -qxF ${quoted} ${file} 2>/dev/null || grep -qxF "$(printf '%s\\r' ${quoted})" ${file} 2>/dev/null || { [ -z "$(tail -c1 ${file} 2>/dev/null)" ] || echo >> ${file}; printf '%s\\n' ${quoted} >> ${file}; }; }`;
}

/**
 * Adding a PC: the key first, so one it already reaches is added untouched
 * whatever the password would have met. The password only when the key was
 * refused and one was typed; then the key again, `patient` (the server just
 * took its time over a password). A password step that failed is the answer
 * only when the key is still refused.
 */
export async function keyFirst<T extends { ok: true } | { ok: false; reason: ConnectFailure }, F extends { ok: false }>(
  tryKey: (patient: boolean) => Promise<T>,
  password: string | undefined,
  install: (password: string) => Promise<{ ok: true; output: string } | F>,
): Promise<{ probe: T; installed?: string; failed?: F }> {
  const first = await tryKey(false);
  if (first.ok || first.reason !== "auth_failed" || !password) return { probe: first };
  const authorized = await install(password);
  const probe = await tryKey(true);
  return authorized.ok ? { probe, installed: authorized.output } : { probe, failed: authorized as F };
}

/** One step on the way to a working key that did not get there. */
export type AuthStep =
  /** Signing in with the password; `methods` is what the server last said it takes, `secondFactor` that it asked more (an OTP). */
  | { stage: "signIn"; reason: ConnectFailure; methods?: readonly string[]; secondFactor?: boolean }
  /** Signed in, and the install command failed. */
  | { stage: "install"; output: string }
  /** Connecting with the key; `installed` when the password step just put it there, with what that printed. */
  | { stage: "key"; reason: ConnectFailure; installed: boolean; output?: string };

/**
 * What to tell the operator: the message `key`, the line of output behind it,
 * and whether typing the password (again) is the move. No `key` means a
 * connection failure, said the way any other connection's is.
 */
export function authAdvice(step: AuthStep): { key?: string; detail?: string; askPassword?: true } {
  const lines = (output = "") => output.split("\n").map((text) => text.trim());
  const firstLine = (output?: string) => lines(output).find((text) => text !== "" && !text.startsWith("lepons-os:"));
  const withDetail = (key: string, output?: string) => {
    const detail = firstLine(output);
    return detail === undefined ? { key } : { key, detail };
  };
  switch (step.stage) {
    case "signIn":
      if (step.reason !== "auth_failed") return {};
      if (step.secondFactor) return { key: "auth.secondFactor" };
      // A server that takes only keys never asked for the password: retyping it cannot help.
      if (step.methods && !step.methods.includes("password") && !step.methods.includes("keyboard-interactive")) return { key: "auth.passwordOff" };
      return { key: "auth.passwordRefused", askPassword: true };
    case "install":
      return withDetail("auth.installFailed", step.output);
    case "key":
      if (step.reason !== "auth_failed") return {};
      // The key is there and sshd still says no: a server setting, which the same password would only loop on.
      if (step.installed) {
        const os = lines(step.output).find((text) => text.startsWith("lepons-os:"))?.slice("lepons-os:".length) ?? "";
        return withDetail(isWindowsUname(os) ? "auth.keyRejected.windows" : os === "Darwin" ? "auth.keyRejected.mac" : "auth.keyRejected", step.output);
      }
      return { askPassword: true };
  }
}

/**
 * Windows' default sshd_config reads an Administrators-group account's keys
 * from C:\ProgramData\ssh\administrators_authorized_keys alone (writable by
 * Administrators and SYSTEM only). Writing there needs an elevated token,
 * and Windows OpenSSH gives an administrator's session its full (elevated)
 * one -- the reason that file exists -- so the password session writes it.
 * Its errors are swallowed: the reconnect with the key says whether it took,
 * and diagnose.ts' windowsAdmin fix tries again.
 * Asked of `whoami /groups`, which lists the group even when UAC has
 * filtered it out of the token. ProgramData comes from `cygpath -F 35`
 * (CSIDL_COMMON_APPDATA): $PROGRAMDATA is empty in the session sshd starts.
 * A no-op anywhere but Git Bash/MSYS/Cygwin. MSYS_NO_PATHCONV keeps Git Bash
 * from rewriting `/groups` and `/grant` into paths.
 */
function windowsAdminKey(add: (file: string) => string): string {
  return (
    'case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ' +
    'if MSYS_NO_PATHCONV=1 "$(cygpath -S)/whoami.exe" /groups | grep -q S-1-5-32-544; then ' +
    'd="$(cygpath -F 35 2>/dev/null)"; f="${d:-/c/ProgramData}/ssh/administrators_authorized_keys"; ' +
    `{ ${add('"$f"')} && MSYS_NO_PATHCONV=1 icacls "$(cygpath -w "$f")" /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F' >/dev/null; } 2>/dev/null || true; ` +
    "fi;; esac"
  );
}
