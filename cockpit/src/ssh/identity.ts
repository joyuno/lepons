import { t } from "../i18n/i18n.ts";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { defaultIdentityNames, parseDestination, resolveHost, type HostSettings } from "./ssh-config.ts";

export interface ResolvedIdentity {
  host: string;
  port: number;
  username: string;
  /** Key files to try, in the order OpenSSH would. */
  identityFiles: string[];
  /** Agent endpoint, when one is running. */
  agent?: string;
}

export type IdentityResult =
  | { ok: true; identity: ResolvedIdentity }
  | { ok: false; reason: "unparsable" | "no_user" | "no_credential"; detail: string };

function expandHome(path: string, home: string): string {
  if (path === "~") return home;
  if (path.startsWith("~/") || path.startsWith("~\\")) return join(home, path.slice(2));
  return resolve(path);
}

/** The agent endpoint OpenSSH would use, if one is actually there. */
export function agentEndpoint(): string | undefined {
  const socket = process.env["SSH_AUTH_SOCK"];
  if (socket) return socket;
  if (process.platform === "win32") {
    const pipe = "\\\\.\\pipe\\openssh-ssh-agent";
    // The pipe only exists while the service runs; a stopped agent must not be
    // offered, or every connection waits on something that will never answer.
    if (existsSync(pipe)) return pipe;
  }
  return undefined;
}

/**
 * Works out how to reach a host without asking the operator for a key.
 *
 * The answer already exists in ~/.ssh/config and the default key locations,
 * which is where OpenSSH looks; collecting it again in a form would create a
 * second copy of the same fact, and the two disagree the day a key is rotated.
 * A missing username is reported rather than guessed, because guessing produces
 * an authentication failure that looks like a wrong key.
 */
export function resolveIdentity(
  destination: string,
  options: { configText?: string; home?: string; agent?: string } = {},
): IdentityResult {
  const parsed = parseDestination(destination);
  if (!parsed) {
    return { ok: false, reason: "unparsable", detail: `"${destination}" is not user@host` };
  }
  const home = options.home ?? homedir();
  const configText = options.configText ?? readConfig(home);
  // A name ~/.ssh/config gives no address to: where VS Code or OpenSSH itself finds one (aliasSettings).
  const own = resolveHost(configText, parsed.host);
  const alias = own.hostName === parsed.host && options.configText === undefined ? aliasSettings(parsed.host, home) : undefined;
  // What the alias source gives wins; the rest (user, key) still comes from ~/.ssh/config's own block for the name.
  const settings: HostSettings = alias
    ? { hostName: alias.hostName, user: alias.user ?? own.user, port: alias.port ?? own.port, identityFiles: alias.identityFiles.length > 0 ? alias.identityFiles : own.identityFiles, identitiesOnly: alias.identitiesOnly || own.identitiesOnly }
    : own;

  const username = parsed.user ?? settings.user;
  if (username === undefined) {
    return {
      ok: false,
      reason: "no_user",
      detail: t("err.noUser", { host: parsed.host }),
    };
  }

  const declared = settings.identityFiles.map((file) => expandHome(file, home));
  // Only fall back to the default key names when the config did not pin the
  // identity; IdentitiesOnly means the operator already decided.
  const fallbacks = settings.identitiesOnly
    ? []
    : defaultIdentityNames.map((name) => join(home, ".ssh", name));
  const identityFiles = [...declared, ...fallbacks].filter((file) => existsSync(file));

  const agent = options.agent ?? agentEndpoint();
  if (identityFiles.length === 0 && agent === undefined) {
    return {
      ok: false,
      reason: "no_credential",
      detail: t("err.noKey"),
    };
  }

  return {
    ok: true,
    identity: {
      host: settings.hostName,
      port: parsed.port ?? settings.port ?? 22,
      username,
      identityFiles,
      ...(agent === undefined ? {} : { agent }),
    },
  };
}

function readConfig(home: string): string {
  try {
    return readFileSync(join(home, ".ssh", "config"), "utf8");
  } catch {
    return "";
  }
}

/** Editors whose Remote-SSH may be pointed at a config file of its own (`remote.SSH.configFile`), by their app-data folder. */
const EDITORS = ["Code", "Code - Insiders", "Cursor", "Windsurf", "VSCodium"];

/** `remote.SSH.configFile` from an editor's settings.json (JSONC: the one string read by itself), else undefined. */
export function remoteSshConfigFile(settingsText: string): string | undefined {
  const raw = /"remote\.SSH\.configFile"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(settingsText)?.[1];
  try {
    return raw === undefined ? undefined : (JSON.parse(raw) as string) || undefined;
  } catch {
    return undefined;
  }
}

/** The address `ssh -G` printed for `host`, when it names another than the alias itself. */
export function hostNameFromG(output: string, host: string): { hostName: string; port?: number } | undefined {
  const name = /^hostname\s+(\S+)/m.exec(output)?.[1];
  if (!name || name.toLowerCase() === host.toLowerCase()) return undefined;
  // Its port is the config's answer for the name (22 when none says); its user and keys are only defaults: not taken.
  const port = Number(/^port\s+(\d+)/m.exec(output)?.[1]);
  return { hostName: name, ...(port > 0 && port < 65536 ? { port } : {}) };
}

const answered = new Map<string, HostSettings | undefined>();
/**
 * An alias ~/.ssh/config has no HostName for, as VS Code's Remote-SSH would reach it: the config file an editor is
 * set to use (`remote.SSH.configFile`), then OpenSSH's own answer (`ssh -G`: Include, Match and the system file, read
 * as ssh.exe reads them). Undefined when neither knows another address: the name goes to the OS resolver as typed.
 * Asked once per name for the run: `ssh -G` is a process.
 */
function aliasSettings(host: string, home: string): HostSettings | undefined {
  // Only a plain name goes to ssh's command line: never one it could read as an option.
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(host) || /^[\d.]+$/.test(host)) return undefined;
  if (answered.has(host)) return answered.get(host);
  const appData = process.env["APPDATA"] ?? (process.platform === "darwin" ? join(home, "Library", "Application Support") : join(home, ".config"));
  const files = [...new Set(EDITORS.flatMap((editor) => {
    try {
      const file = remoteSshConfigFile(readFileSync(join(appData, editor, "User", "settings.json"), "utf8"));
      return file !== undefined && existsSync(expandHome(file, home)) ? [expandHome(file, home)] : [];
    } catch {
      return [];
    }
  }))];
  let found: HostSettings | undefined;
  for (const file of files) {
    try {
      const there = resolveHost(readFileSync(file, "utf8"), host);
      if (there.hostName !== host) found = there;
    } catch {
      // Unreadable: the next.
    }
    if (found) break;
  }
  for (const file of [...files, undefined]) {
    if (found) break;
    try {
      const output = execFileSync("ssh", [...(file ? ["-F", file] : []), "-G", host], { encoding: "utf8", timeout: 3000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
      const named = hostNameFromG(output, host);
      if (named) found = { ...named, identityFiles: [], identitiesOnly: false };
    } catch {
      // No ssh on this PC, or it refused the name: nothing more to learn there.
    }
  }
  answered.set(host, found);
  return found;
}
