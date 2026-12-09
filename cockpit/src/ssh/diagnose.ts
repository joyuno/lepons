import { posixQuote } from "../session/state.ts";
import { addKeyLine } from "./keys.ts";

/**
 * Why sshd still refuses a key the password just put in, as one read-only
 * script reports it over that same password session. Each cause has its fix
 * (planFixes): the person's own files at once, root's only when asked, and
 * server rules that are someone's choice only named.
 */
export type Cause =
  /** The exact line is not in ~/.ssh/authorized_keys; `broken`, a damaged copy is (commented, glued, behind options). */
  | { kind: "keyLine"; broken: boolean }
  /** An Administrators account on Windows, whose key sshd reads from ProgramData alone. */
  | { kind: "windowsAdmin" }
  /** ~/.ssh or authorized_keys belongs to someone else (made with sudo, say). */
  | { kind: "owner" }
  | { kind: "homeWritable" }
  | { kind: "sshDirMode" }
  | { kind: "keysFileMode" }
  /** SELinux enforcing, and ~/.ssh without the ssh_home_t label. */
  | { kind: "selinuxLabel" }
  /** SELinux enforcing, the home on NFS, and use_nfs_home_dirs off. */
  | { kind: "nfsHome" }
  /** AuthorizedKeysFile names another file; `root`, one only root can write. */
  | { kind: "keysFileElsewhere"; path: string; root: boolean }
  /** PubkeyAuthentication no, set in `file`. */
  | { kind: "pubkeyOff"; file: string }
  | { kind: "notAllowed"; directive: "AllowUsers" | "AllowGroups" }
  | { kind: "oldOpenSsh"; version: string }
  /** PubkeyAcceptedAlgorithms leaves the key's type out. */
  | { kind: "keyType" }
  /** ~/.ssh or authorized_keys is a symbolic link (dotfiles, a shared key folder): not changed from here. */
  | { kind: "symlink" };

export interface Diagnosis {
  /** The script ran and answered; false for a shell that could not run it (a Windows cmd). */
  ran: boolean;
  causes: Cause[];
  user: string;
  home: string;
  /** The port this session reached sshd on (SSH_CONNECTION), what must answer again after a restart; 22 when unsaid. */
  port: number;
}

/**
 * The read-only script, for sh. `lepons-diag:<name>=<value>` lines: who and
 * where, the key line's state, then per OS: the modes, SELinux, NFS and the
 * sshd_config directives that decide a key (Include followed, Match blocks
 * left out, as their own rules), or on Windows the administrators' key file,
 * its ACL and whether the Match Group administrators block is on. `etc` is
 * /etc/ssh but for tests.
 */
export function diagnoseScript(line: string, etc = "/etc/ssh"): string {
  const [type = "", body = ""] = line.split(" ");
  return [
    `d() { printf 'lepons-diag:%s=%s\\n' "$1" "$2"; }`,
    `k=${posixQuote(line)}; b=${posixQuote(body)}; f="$HOME/.ssh/authorized_keys"; e=${posixQuote(etc)}`,
    `d keytype ${posixQuote(type)}`,
    `d os "$(uname -s)"; d user "$(id -un)"; d uid "$(id -u)"; d groups "$(id -Gn 2>/dev/null)"; d home "$HOME"; d port "\${SSH_CONNECTION##* }"`,
    `i=$(grep -cxF "$k" "$f" 2>/dev/null); j=$(grep -cxF "$(printf '%s\\r' "$k")" "$f" 2>/dev/null); d key.intact "$((\${i:-0} + \${j:-0}))"`,
    `n=$(grep -cF "$b" "$f" 2>/dev/null); d key.any "\${n:-0}"`,
    `d ssh "$(ssh -V 2>&1 | head -n 1)"`,
    'case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*)',
    // As keys.ts' windowsAdminKey: whoami lists the group even when UAC filtered it out of the token.
    ' if MSYS_NO_PATHCONV=1 "$(cygpath -S)/whoami.exe" /groups | grep -q S-1-5-32-544; then d win.admin 1; else d win.admin 0; fi',
    ' p="$(cygpath -F 35 2>/dev/null)"; p="${p:-/c/ProgramData}/ssh"; a="$p/administrators_authorized_keys"',
    " if grep -qiE '^[[:space:]]*Match[[:space:]]+Group[[:space:]]+administrators' \"$p/sshd_config\" 2>/dev/null; then d win.adminmatch 1; else d win.adminmatch 0; fi",
    ' if grep -qxF "$k" "$a" 2>/dev/null || grep -qxF "$(printf \'%s\\r\' "$k")" "$a" 2>/dev/null; then d win.adminkey 1; else d win.adminkey 0; fi',
    // ponytail: the two allowed principals by their English names, as icacls prints them on most Windows; a localized
    // name counts as another, and the fix (idempotent) is offered again. The first entry shares a line with the path,
    // which holds "administrators" itself: the path is cut off first.
    ` [ ! -f "$a" ] || { w="$(cygpath -w "$a")"; d win.aclother "$(MSYS_NO_PATHCONV=1 icacls "$w" 2>/dev/null | P="$w" awk 'index($0, ENVIRON["P"]) == 1 { $0 = substr($0, length(ENVIRON["P"]) + 1) } index($0, ":(")' | grep -viE 'Administrators|SYSTEM' | grep -c .)"; };;`,
    '*)',
    // The home as sshd weighs it, through a link; ~/.ssh and authorized_keys as they are, a link said as one.
    ' d ls.home "$(ls -ldnL "$HOME" 2>/dev/null)"; d ls.ssh "$(ls -ldn "$HOME/.ssh" 2>/dev/null)"; d ls.keys "$(ls -ldn "$f" 2>/dev/null)"',
    ' [ ! -L "$HOME/.ssh" ] || d link.ssh 1; [ ! -L "$f" ] || d link.keys 1',
    ' s=$(getenforce 2>/dev/null); d selinux "$s"',
    ' if [ "$s" = Enforcing ]; then d ctx.ssh "$(ls -Zd "$HOME/.ssh" 2>/dev/null)"; d ctx.keys "$(ls -Z "$f" 2>/dev/null)"; d sebool.nfs "$(getsebool use_nfs_home_dirs 2>/dev/null)"; fi',
    ' d fs "$(findmnt -n -o FSTYPE -T "$HOME" 2>/dev/null || stat -f -c %T "$HOME" 2>/dev/null)"',
    // sshd reads the file top down, an Include in its place, and the first value of a directive wins.
    " cfg() { [ -r \"$1\" ] || return 0; awk 'tolower($1)==\"match\"{exit} tolower($1)~/^(pubkeyauthentication|authorizedkeysfile|allowusers|allowgroups|pubkeyaccepted(algorithms|keytypes)|include)$/{k=tolower($1); $1=\"\"; sub(/^ +/, \"\"); print k \" \" $0}' \"$1\" | while IFS= read -r l; do case \"$l\" in \"include \"*) for g in ${l#include }; do case \"$g\" in /*) ;; *) g=\"$e/$g\";; esac; for i in $g; do cfg \"$i\"; done; done;; *) d cfg \"$1 $l\";; esac; done; }",
    ' c=$(cfg "$e/sshd_config"); [ -z "$c" ] || printf \'%s\\n\' "$c"',
    // Each AuthorizedKeysFile path as sshd expands it, whether the person can write it, and whether the key is in it.
    " set -f; for p in $(printf '%s\\n' \"$c\" | awk '$2==\"authorizedkeysfile\"{$1=\"\"; $2=\"\"; print; exit}'); do [ \"$p\" = none ] && continue; p=$(printf '%s' \"$p\" | sed \"s|%h|$HOME|g; s|%u|$(id -un)|g; s|%U|$(id -u)|g; s|%%|%|g\"); case \"$p\" in /*) ;; *) p=\"$HOME/$p\";; esac; case \"$p\" in \"$HOME\"/*) w=w;; *) if [ -w \"$p\" ] || { [ ! -e \"$p\" ] && [ -w \"${p%/*}\" ]; }; then w=w; else w=r; fi;; esac; if grep -qxF \"$k\" \"$p\" 2>/dev/null; then h=1; else h=0; fi; d akf \"$w $h $p\"; done; set +f;;",
    "esac",
  ].join("\n");
}

/**
 * `*` and `?` as sshd_config patterns mean them, without a regex: `.*` runs
 * from a server's `***...` backtracked exponentially. One star to go back
 * to, so pattern × name steps at the most.
 */
export function globMatch(pattern: string, name: string): boolean {
  let p = 0;
  let n = 0;
  let star = -1;
  let from = 0;
  while (n < name.length) {
    if (pattern[p] === "*") {
      star = p++;
      from = n;
    } else if (p < pattern.length && (pattern[p] === "?" || pattern[p] === name[n])) {
      p++;
      n++;
    } else if (star >= 0) {
      p = star + 1;
      n = ++from;
    } else return false;
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}

/**
 * Whether any name matches any pattern, within a cap on the work (pattern ×
 * name steps for each pair) so a server's huge lists can not hold the app
 * up: past it, taken as a match, so no cause is claimed from them.
 */
function anyMatch(patterns: string[], names: string[]): boolean {
  let budget = 10_000_000;
  for (const name of names) {
    for (const pattern of patterns) {
      budget -= (pattern.length + 1) * (name.length + 1);
      if (budget < 0 || globMatch(pattern, name)) return true;
    }
  }
  return false;
}

/** The script's output as causes, in the order they are fixed. Pure. */
export function parseDiagnosis(output: string): Diagnosis {
  const values = new Map<string, string>();
  const cfg: Array<{ file: string; key: string; value: string }> = [];
  const akf: Array<{ writable: boolean; has: boolean; path: string }> = [];
  for (const raw of output.split("\n")) {
    const found = /^lepons-diag:([\w.]+)=(.*)$/.exec(raw.replace(/\r$/, ""));
    if (!found) continue;
    const [, name = "", value = ""] = found;
    if (name === "cfg") {
      const [file = "", key = "", ...rest] = value.split(" ");
      cfg.push({ file, key, value: rest.join(" ") });
    } else if (name === "akf") {
      const [writable, has, ...path] = value.split(" ");
      akf.push({ writable: writable === "w", has: has === "1", path: path.join(" ") });
    } else values.set(name, value);
  }
  const user = values.get("user") ?? "";
  const home = values.get("home") ?? "";
  const said = Number(values.get("port"));
  const port = Number.isInteger(said) && said > 0 && said < 65536 ? said : 22;
  if (!values.has("os")) return { ran: false, causes: [], user, home, port };

  const causes: Cause[] = [];
  const intact = Number(values.get("key.intact") ?? 0);
  const any = Number(values.get("key.any") ?? 0);
  if (intact === 0 || any > intact) causes.push({ kind: "keyLine", broken: any > intact });

  if (/^(MINGW|MSYS|CYGWIN)/.test(values.get("os")!)) {
    const adminKeyOff = values.get("win.adminkey") !== "1" || Number(values.get("win.aclother") ?? 0) > 0;
    if (values.get("win.admin") === "1" && values.get("win.adminmatch") === "1" && adminKeyOff) causes.push({ kind: "windowsAdmin" });
    return { ran: true, causes, user, home, port };
  }

  // `ls -ldn`: the mode, then links, then the owner's uid. sshd refuses group or other write (StrictModes).
  const ls = (name: string) => {
    const [mode = "", , uid] = (values.get(name) ?? "").split(/\s+/);
    return { mode, uid, open: mode[5] === "w" || mode[8] === "w" };
  };
  // A link's own mode and owner are not what sshd weighs, and no fix acts through one: a link is its own cause, and
  // what is behind it (a linked ~/.ssh: the file too) is not read.
  const sshLinked = values.get("link.ssh") === "1";
  const keysLinked = sshLinked || values.get("link.keys") === "1";
  const unread = { mode: "", uid: undefined, open: false };
  const homeDir = ls("ls.home");
  const sshDir = sshLinked ? unread : ls("ls.ssh");
  const keysFile = keysLinked ? unread : ls("ls.keys");
  if (keysLinked) causes.push({ kind: "symlink" });
  const uid = values.get("uid");
  if ([sshDir, keysFile].some((entry) => entry.uid !== undefined && entry.uid !== uid)) causes.push({ kind: "owner" });
  if (homeDir.open) causes.push({ kind: "homeWritable" });
  if (sshDir.open) causes.push({ kind: "sshDirMode" });
  if (keysFile.open) causes.push({ kind: "keysFileMode" });

  if (values.get("selinux") === "Enforcing") {
    if (/^nfs/.test(values.get("fs") ?? "")) {
      if (/-->\s*off/.test(values.get("sebool.nfs") ?? "")) causes.push({ kind: "nfsHome" });
    } else if (!["ctx.ssh", "ctx.keys"].every((name) => (values.get(name) ?? "ssh_home_t").includes("ssh_home_t"))) {
      causes.push({ kind: "selinuxLabel" });
    }
  }

  // Not the default path, and the key in none of the listed ones: put it there too.
  const own = `${home}/.ssh/authorized_keys`;
  if (akf.length > 0 && !akf.some((entry) => entry.path === own || entry.has)) {
    for (const entry of akf) causes.push({ kind: "keysFileElsewhere", path: entry.path, root: !entry.writable });
  }

  const first = (key: string) => cfg.find((entry) => entry.key === key);
  const pubkey = first("pubkeyauthentication");
  if (pubkey?.value.toLowerCase() === "no") causes.push({ kind: "pubkeyOff", file: pubkey.file });

  // Every AllowUsers and AllowGroups line counts (they add up); a user@host pattern is weighed by its user.
  const listed = (key: string) => cfg.filter((entry) => entry.key === key).flatMap((entry) => entry.value.split(/\s+/)).filter(Boolean);
  const users = listed("allowusers").map((pattern) => pattern.split("@")[0]!);
  if (users.length > 0 && !anyMatch(users, [user])) causes.push({ kind: "notAllowed", directive: "AllowUsers" });
  const groups = listed("allowgroups");
  if (groups.length > 0 && !anyMatch(groups, (values.get("groups") ?? "").split(/\s+/).filter(Boolean))) {
    causes.push({ kind: "notAllowed", directive: "AllowGroups" });
  }

  const type = values.get("keytype") ?? "";
  const version = /OpenSSH_(?:for_Windows_)?(\d+)\.(\d+)/.exec(values.get("ssh") ?? "");
  if (version && type.includes("ed25519") && Number(version[1]) * 100 + Number(version[2]) < 605) {
    causes.push({ kind: "oldOpenSsh", version: `${version[1]}.${version[2]}` });
  }

  // + appends and ^ puts first: the defaults, ed25519 among them, stay. - takes out; a bare list is all there is.
  const algorithms = (first("pubkeyacceptedalgorithms") ?? first("pubkeyacceptedkeytypes"))?.value.trim();
  if (algorithms && !/^[+^]/.test(algorithms)) {
    const named = anyMatch(algorithms.replace(/^-/, "").split(","), [type]);
    if (algorithms.startsWith("-") ? named : !named) causes.push({ kind: "keyType" });
  }
  return { ran: true, causes, user, home, port };
}

/** One cause's fix: a shell command, run as the person, or as root (`sudo`) only when they say so. */
export interface Fix {
  cause: Cause;
  command: string;
  sudo?: true;
  /**
   * It changes the server's policy for every account (a setting, an SELinux
   * boolean, a root-owned key file someone manages): each asked on its own,
   * unticked, never under the plain fix of the person's own files.
   */
  server?: true;
  /** It restarts sshd: run last. */
  restart?: true;
}

/**
 * Before root acts on these paths, in the same shell just before: none is a
 * symbolic link or a hard-linked file, and each one's folder (through a
 * link: where it leads) is root's or the person's and nobody else's to
 * write, so no one can swap a link in meanwhile. Otherwise that fix stops
 * there, saying why.
 */
const unlinked = (user: string, paths: string[]) =>
  `u=$(id -u ${posixQuote(user)}) || exit 1; for p in ${paths.map(posixQuote).join(" ")}; do d="\${p%/*}"; ` +
  `if [ -L "$p" ] || ! ls -ldnL "\${d:-/}" | awk -v u="$u" '{ ok = ($3 == 0 || $3 == u) && substr($1, 6, 1) substr($1, 9, 1) == "--" } END { exit !ok }' || ` +
  `{ [ -f "$p" ] && ! ls -ldn "$p" | awk '{ n = $2 } END { exit n != 1 }'; }; ` +
  `then echo "lepons: $p is a link, or someone else can change it or its folder; left as it is"; exit 1; fi; done`;

/**
 * Each cause's fix, in order, sshd's restart last; and the causes no command
 * should change (who may log in, an old sshd, which key types it takes). As
 * root, ~ is root's home: the person's home is named. Never changed from
 * here: PasswordAuthentication, PermitRootLogin, ListenAddress, Port,
 * AllowUsers/AllowGroups, a firewall, SELinux's mode.
 */
export function planFixes(found: Diagnosis, line: string): { fixes: Fix[]; explain: Cause[] } {
  const [type = "", body = ""] = line.split(" ");
  const q = posixQuote;
  const ssh = `${found.home}/.ssh`;
  const keys = `${ssh}/authorized_keys`;
  const fixes: Fix[] = [];
  const explain: Cause[] = [];
  for (const cause of found.causes) {
    const user = (command: string) => fixes.push({ cause, command });
    const root = (command: string) => fixes.push({ cause, command, sudo: true });
    const server = (command: string) => fixes.push({ cause, command, sudo: true, server: true });
    switch (cause.kind) {
      case "keyLine":
        if (!cause.broken) {
          user(`mkdir -p "$HOME/.ssh" && ${addKeyLine(line, '"$HOME/.ssh/authorized_keys"')}`);
          break;
        }
        // Kept as it was beside it. A line holding the key body loses the Lepons key, and what is left stays only if it
        // is a key of its own (one run into ours); a comment or options alone are dropped. Then one clean line.
        user(
          `f="$HOME/.ssh/authorized_keys"; cp -p "$f" "$f.bak-lepons" && ` +
          `awk -v k=${q(line)} -v t=${q(`${type} ${body}`)} -v b=${q(body)} '{ s = $0; sub(/\\r$/, "", s); if (s == k || !index(s, b)) { print; next } ` +
          `i = index(s, t " lepons"); n = length(t " lepons"); if (!i) { i = index(s, t); n = length(t) } if (!i) { i = index(s, b); n = length(b) } ` +
          `r = substr(s, 1, i - 1) substr(s, i + n); gsub(/^[ \\t]+|[ \\t]+$/, "", r); if (r ~ /(^|[ \\t])(ssh-|ecdsa-|sk-)[^ \\t]+[ \\t]+AAAA/) print r }' ` +
          `"$f.bak-lepons" > "$f.lepons-new" && cat "$f.lepons-new" > "$f"; rm -f "$f.lepons-new"; ${addKeyLine(line, '"$f"')}`,
        );
        break;
      case "windowsAdmin":
        // The password session of an administrator is elevated: ProgramData is writable from it.
        user(
          `p="$(cygpath -F 35 2>/dev/null)"; f="\${p:-/c/ProgramData}/ssh/administrators_authorized_keys"; ${addKeyLine(line, '"$f"')} && ` +
          `MSYS_NO_PATHCONV=1 icacls "$(cygpath -w "$f")" /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F'`,
        );
        break;
      case "owner":
        // The folder, then the file in it once nobody else can change the folder. Not -R: nothing else in it is sshd's.
        root(
          `${unlinked(found.user, [ssh])} && chown -h ${q(found.user)}: ${q(ssh)} && chmod 700 ${q(ssh)} && ` +
          `${unlinked(found.user, [keys])} && chown -h ${q(found.user)}: ${q(keys)} && chmod 600 ${q(keys)}`,
        );
        break;
      case "homeWritable":
        user("chmod go-w ~");
        break;
      case "sshDirMode":
        user("chmod 700 ~/.ssh");
        break;
      case "keysFileMode":
        user("chmod 600 ~/.ssh/authorized_keys");
        break;
      case "selinuxLabel":
        user("restorecon -R ~/.ssh");
        break;
      case "nfsHome":
        server("setsebool -P use_nfs_home_dirs 1");
        break;
      case "keysFileElsewhere": {
        const folder = `mkdir -p ${q(cause.path.slice(0, cause.path.lastIndexOf("/")) || "/")}`;
        if (cause.root) server(`${folder} && ${unlinked(found.user, [cause.path])} && ${addKeyLine(line, q(cause.path))}`);
        else user(`${folder} && ${addKeyLine(line, q(cause.path))}`);
        break;
      }
      case "pubkeyOff": {
        // Only the first PubkeyAuthentication no in the file sshd took it from; a config sshd -t refuses is put back,
        // and sshd restarts only on one it passed. Then sshd must be listening on this session's port again within
        // 10 s (ss, else netstat; neither there, not checked); if not, the old config goes back and sshd restarts on it.
        const file = q(cause.file);
        const backup = q(`${cause.file}.bak-lepons`);
        fixes.push({
          cause,
          sudo: true,
          server: true,
          restart: true,
          command:
            `${unlinked(found.user, [cause.file])} && cp -p ${file} ${backup} || exit 1; ` +
            "r() { systemctl restart sshd || systemctl restart ssh || service ssh restart; }; " +
            "up() { command -v ss >/dev/null 2>&1 || command -v netstat >/dev/null 2>&1 || return 0; for i in 1 2 3 4 5 6 7 8 9 10; do " +
            `{ ss -Hltn 2>/dev/null; netstat -an 2>/dev/null | grep LISTEN; } | grep -qE '[:.]${found.port}[[:space:]]' && return 0; sleep 1; done; return 1; }; ` +
            `if awk '!d && tolower($1) == "pubkeyauthentication" && tolower($2) == "no" { print "PubkeyAuthentication yes"; d = 1; next } { print }' ${backup} > ${file} && sshd -t; ` +
            `then r; up || { cp -p ${backup} ${file}; r; echo '${restartRestored}'; exit 1; }; ` +
            `else cp -p ${backup} ${file}; echo 'lepons: sshd -t failed, sshd_config restored'; exit 1; fi`,
        });
        break;
      }
      default:
        explain.push(cause);
    }
  }
  return { fixes: [...fixes.filter((fix) => !fix.restart), ...fixes.filter((fix) => fix.restart)], explain };
}

/** What the pubkeyOff fix prints when sshd did not come back on the new config and the old one was put back. */
export const restartRestored = "lepons: sshd did not answer after the restart; sshd_config restored and sshd restarted";

/** Commands as one sh script: each in its own subshell, so one that fails or exits does not stop the next. */
const script = (commands: string[]) => ["e=0", ...commands.map((command) => `( ${command} ) || e=1`), "exit $e"].join("\n");

/** POSIX commands, each on its own, whatever login shell the PC has (zsh, fish). */
export const inSh = (commands: string[]) => `sh -c ${posixQuote(script(commands))}`;

/**
 * Root's fixes over the password session: sudo reads the same password from
 * stdin (-S) and prints no prompt (-p ''); it is never on a command line, in
 * the environment or in a file. Messages in English, to be told apart.
 * Root's script reads nothing: a sudo that asked nothing (NOPASSWD, a
 * sign-in still cached) left the password unread on stdin.
 */
export function sudoRun(commands: string[], password: string): { command: string; stdin: string } {
  return { command: `env LC_ALL=C sudo -S -p '' sh -c ${posixQuote(`exec </dev/null\n${script(commands)}`)}`, stdin: `${password}\n` };
}

/**
 * What sudo made of it: done, the password refused, the account not let in
 * (or no sudo, which env names as GNU, busybox and macOS each word it, or a
 * tty demanded), or a fix failed.
 */
export function sudoVerdict(code: number, output: string): "ok" | "password" | "denied" | "failed" {
  // The server's output is unbounded and sudo speaks first: its head only, a line at a time, so the work is linear.
  const lines = output.slice(0, 4096).split("\n");
  const said = (pattern: RegExp) => lines.some((line) => pattern.test(line));
  if (said(/incorrect password|no password was provided|Sorry, try again/i)) return "password";
  if (
    said(/not in the sudoers|not allowed to (execute|run)|may not run sudo|must have a tty|a terminal is required|sudo: (command )?not found/i) ||
    lines.some((line) => line.startsWith("env: ") && line.includes("sudo") && /No such file|not found/i.test(line))
  ) return "denied";
  return code === 0 ? "ok" : "failed";
}

/**
 * The same fixes for the person to finish in a terminal here: ssh asks for
 * their password and sudo for theirs. The script goes as base64, which needs
 * no quoting in cmd or sh.
 */
export function terminalFixLine(commands: string[], at: { username: string; host: string; port: number }): string {
  const encoded = Buffer.from(script(commands), "utf8").toString("base64");
  return `ssh -t -p ${at.port} ${at.username}@${at.host} "echo ${encoded} | base64 -d | sudo sh"`;
}
