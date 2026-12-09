import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { diagnoseScript, globMatch, parseDiagnosis, planFixes, restartRestored, sudoRun, sudoVerdict, terminalFixLine } from "./diagnose.ts";

const line = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBODY lepons";
const body = "AAAAC3NzaC1lZDI1NTE5AAAAIBODY";
const diag = (lines: string[]) => lines.map((text) => `lepons-diag:${text}`).join("\n");
const linuxBase = [
  "keytype=ssh-ed25519",
  "os=Linux",
  "user=me",
  "uid=1000",
  "groups=me wheel",
  "home=/home/me",
  "key.intact=1",
  "key.any=1",
  "ls.home=drwxr-x--- 5 1000 1000 4096 Dec  8 10:00 /home/me",
  "ls.ssh=drwx------ 2 1000 1000 4096 Dec  8 10:00 /home/me/.ssh",
  "ls.keys=-rw------- 1 1000 1000 100 Dec  8 10:00 /home/me/.ssh/authorized_keys",
  "selinux=",
  "fs=ext4",
  "ssh=OpenSSH_8.9p1 Ubuntu-3ubuntu0.6, OpenSSL 3.0.2 15 Mar 2022",
];
const kinds = (output: string) => parseDiagnosis(output).causes.map((cause) => cause.kind);

test("a healthy home and config names no cause, and output that is not a diagnosis names none either", () => {
  assert.deepEqual(kinds(diag(linuxBase)), []);
  assert.deepEqual(parseDiagnosis("bash: sh: command not found").causes, []);
  assert.equal(parseDiagnosis("").ran, false);
});

test("the port sshd must answer on again is the one this session reached, else 22", () => {
  assert.equal(parseDiagnosis(diag([...linuxBase, "port=2222"])).port, 2222);
  for (const said of ["port=", "port=abc", "port=70000", "port=0"]) assert.equal(parseDiagnosis(diag([...linuxBase, said])).port, 22, said);
  assert.match(diagnoseScript(line), /d port "\$\{SSH_CONNECTION##\* \}"/);
});

test("modes, owner and a broken key line are read off the home", () => {
  const found = parseDiagnosis(diag([
    ...linuxBase.filter((text) => !/^(ls\.|key\.)/.test(text)),
    "ls.home=drwxrwxr-x 5 1000 1000 4096 Dec  8 10:00 /home/me",
    "ls.ssh=drwxr-xrwx. 2 0 0 4096 Dec  8 10:00 /home/me/.ssh",
    "ls.keys=-rw-rw-r--+ 1 1000 1000 100 Dec  8 10:00 /home/me/.ssh/authorized_keys",
    "key.intact=0",
    "key.any=1",
  ]));
  assert.deepEqual(found.causes, [
    { kind: "keyLine", broken: true },
    { kind: "owner" },
    { kind: "homeWritable" },
    { kind: "sshDirMode" },
    { kind: "keysFileMode" },
  ]);
  assert.equal(found.user, "me");
  assert.equal(found.home, "/home/me");
  // Missing outright: appended, nothing to clean.
  assert.deepEqual(parseDiagnosis(diag([...linuxBase, "key.intact=0", "key.any=0"])).causes, [{ kind: "keyLine", broken: false }]);
  // A good line with a damaged copy beside it: still cleaned.
  assert.deepEqual(parseDiagnosis(diag([...linuxBase, "key.intact=1", "key.any=2"])).causes, [{ kind: "keyLine", broken: true }]);
});

test("SELinux: a missing ssh_home_t label, or an NFS home the policy keeps sshd out of", () => {
  const enforcing = [...linuxBase.filter((text) => !text.startsWith("selinux=")), "selinux=Enforcing"];
  assert.deepEqual(kinds(diag([...enforcing, "ctx.ssh=unconfined_u:object_r:user_home_t:s0 /home/me/.ssh", "ctx.keys=unconfined_u:object_r:user_home_t:s0 /home/me/.ssh/authorized_keys", "sebool.nfs=use_nfs_home_dirs --> off"])), ["selinuxLabel"]);
  assert.deepEqual(kinds(diag([...enforcing, "ctx.ssh=unconfined_u:object_r:ssh_home_t:s0 /home/me/.ssh", "ctx.keys=unconfined_u:object_r:ssh_home_t:s0 /home/me/.ssh/authorized_keys"])), []);
  const nfs = [...enforcing.filter((text) => !text.startsWith("fs=")), "fs=nfs4", "ctx.ssh=system_u:object_r:nfs_t:s0 /home/me/.ssh"];
  assert.deepEqual(kinds(diag([...nfs, "sebool.nfs=use_nfs_home_dirs --> off"])), ["nfsHome"]);
  assert.deepEqual(kinds(diag([...nfs, "sebool.nfs=use_nfs_home_dirs --> on"])), []);
  // Permissive or off: labels do not matter.
  assert.deepEqual(kinds(diag([...linuxBase, "ctx.ssh=unconfined_u:object_r:user_home_t:s0 /home/me/.ssh"])), []);
});

test("sshd_config: the first value wins, and AllowUsers, AllowGroups and key types are weighed", () => {
  const cfg = (...lines: string[]) => lines.map((text) => `cfg=${text}`);
  const pubkeyOff = parseDiagnosis(diag([...linuxBase, ...cfg("/etc/ssh/sshd_config.d/50-x.conf pubkeyauthentication no", "/etc/ssh/sshd_config pubkeyauthentication yes")]));
  assert.deepEqual(pubkeyOff.causes, [{ kind: "pubkeyOff", file: "/etc/ssh/sshd_config.d/50-x.conf" }]);
  assert.deepEqual(kinds(diag([...linuxBase, ...cfg("/etc/ssh/sshd_config pubkeyauthentication yes", "/etc/ssh/sshd_config pubkeyauthentication no")])), []);
  assert.deepEqual(parseDiagnosis(diag([...linuxBase, ...cfg("/etc/ssh/sshd_config allowusers admin deploy@10.0.0.*")])).causes, [{ kind: "notAllowed", directive: "AllowUsers" }]);
  assert.deepEqual(kinds(diag([...linuxBase, ...cfg("/etc/ssh/sshd_config allowusers admin", "/etc/ssh/sshd_config allowusers m?@*")])), []);
  assert.deepEqual(parseDiagnosis(diag([...linuxBase, ...cfg("/etc/ssh/sshd_config allowgroups sshusers")])).causes, [{ kind: "notAllowed", directive: "AllowGroups" }]);
  assert.deepEqual(kinds(diag([...linuxBase, ...cfg("/etc/ssh/sshd_config allowgroups wh*")])), []);
  assert.deepEqual(kinds(diag([...linuxBase, ...cfg("/etc/ssh/sshd_config pubkeyacceptedalgorithms rsa-sha2-512,rsa-sha2-256")])), ["keyType"]);
  assert.deepEqual(kinds(diag([...linuxBase, ...cfg("/etc/ssh/sshd_config pubkeyacceptedkeytypes -ssh-ed25519*")])), ["keyType"]);
  assert.deepEqual(kinds(diag([...linuxBase, ...cfg("/etc/ssh/sshd_config pubkeyacceptedalgorithms +ssh-rsa")])), []);
  assert.deepEqual(kinds(diag([...linuxBase, ...cfg("/etc/ssh/sshd_config pubkeyacceptedalgorithms ssh-ed25519,rsa-sha2-512")])), []);
});

test("sshd_config patterns match as globs in linear time, a server's run of stars included", () => {
  assert.equal(globMatch("m?", "me"), true);
  assert.equal(globMatch("wh*", "wheel"), true);
  assert.equal(globMatch("*e*l", "wheel"), true);
  assert.equal(globMatch("a*b?c", "aXXbYc"), true);
  assert.equal(globMatch("a*b?c", "aXXbc"), false);
  assert.equal(globMatch("", ""), true);
  assert.equal(globMatch("*", ""), true);
  assert.equal(globMatch("ssh-ed25519*", "ssh-ed25519-cert-v01@openssh.com"), true);
  const name = "a".repeat(30);
  const users = linuxBase.map((text) => (text.startsWith("user=") ? `user=${name}` : text));
  for (const stars of [12, 40]) {
    const started = performance.now();
    assert.deepEqual(kinds(diag([...users, `cfg=/etc/ssh/sshd_config allowusers ${"*".repeat(stars)}z`])), ["notAllowed"]);
    assert.deepEqual(kinds(diag([...users, `cfg=/etc/ssh/sshd_config allowgroups ${"*".repeat(stars)}z`].map((text) => (text.startsWith("groups=") ? `groups=${name} ${name}b` : text)))), ["notAllowed"]);
    assert.ok(performance.now() - started < 100, `${stars} stars took ${performance.now() - started} ms`);
  }
  // A list longer than any real one is not weighed past its cap: no cause claimed from it.
  const started = performance.now();
  const many = Array.from({ length: 5000 }, () => `${"*a".repeat(200)}z`).join(" ");
  kinds(diag([...users.map((text) => (text.startsWith("groups=") ? `groups=${Array.from({ length: 5000 }, () => "a".repeat(300)).join(" ")}` : text)), `cfg=/etc/ssh/sshd_config allowgroups ${many}`]));
  assert.ok(performance.now() - started < 1000, `a huge list took ${performance.now() - started} ms`);
});

test("a linked ~/.ssh or authorized_keys is named as a link, never as its owner or mode, and gets no fix", () => {
  const unlinked = linuxBase.filter((text) => !/^ls\.(ssh|keys)=/.test(text));
  const sshLink = "ls.ssh=lrwxrwxrwx 1 0 0 4 Dec  8 10:00 /home/me/.ssh -> /etc";
  const keysLink = "ls.keys=lrwxrwxrwx 1 0 0 11 Dec  8 10:00 /home/me/.ssh/authorized_keys -> /etc/shadow";
  const found = parseDiagnosis(diag([...unlinked, sshLink, keysLink, "link.ssh=1", "link.keys=1"]));
  assert.deepEqual(found.causes, [{ kind: "symlink" }]);
  assert.deepEqual(planFixes(found, line), { fixes: [], explain: [{ kind: "symlink" }] });
  // Only the file linked: the folder is still weighed on its own.
  const folderOpen = "ls.ssh=drwxrwxrwx 2 1000 1000 4096 Dec  8 10:00 /home/me/.ssh";
  assert.deepEqual(kinds(diag([...unlinked, folderOpen, keysLink, "link.keys=1"])), ["symlink", "sshDirMode"]);
});

test("an OpenSSH older than 6.5 cannot take an ed25519 key", () => {
  const old = linuxBase.map((text) => (text.startsWith("ssh=") ? "ssh=OpenSSH_6.4p1, OpenSSL 1.0.1e-fips 11 Feb 2013" : text));
  assert.deepEqual(parseDiagnosis(diag(old)).causes, [{ kind: "oldOpenSsh", version: "6.4" }]);
  assert.deepEqual(kinds(diag(old.map((text) => (text.startsWith("keytype=") ? "keytype=ssh-rsa" : text)))), []);
});

test("AuthorizedKeysFile elsewhere: the user's own path or root's, unless the default or a path with the key is listed", () => {
  assert.deepEqual(parseDiagnosis(diag([...linuxBase, "akf=w 0 /home/me/.ssh/keys"])).causes, [{ kind: "keysFileElsewhere", path: "/home/me/.ssh/keys", root: false }]);
  assert.deepEqual(parseDiagnosis(diag([...linuxBase, "akf=r 0 /etc/ssh/authorized_keys/me"])).causes, [{ kind: "keysFileElsewhere", path: "/etc/ssh/authorized_keys/me", root: true }]);
  assert.deepEqual(kinds(diag([...linuxBase, "akf=w 1 /home/me/.ssh/authorized_keys", "akf=r 0 /etc/ssh/authorized_keys/me"])), []);
  assert.deepEqual(kinds(diag([...linuxBase, "akf=r 1 /etc/ssh/authorized_keys/me"])), []);
});

test("Windows: an administrator's key must be in administrators_authorized_keys while the Match block is on", () => {
  const windows = [
    "keytype=ssh-ed25519", "os=MINGW64_NT-10.0-26100", "user=me", "uid=197609", "groups=None", "home=/c/Users/me",
    "key.intact=1", "key.any=1", "ssh=OpenSSH_for_Windows_9.5p1, LibreSSL 3.8.2",
  ];
  assert.deepEqual(kinds(diag([...windows, "win.admin=1", "win.adminmatch=1", "win.adminkey=0"])), ["windowsAdmin"]);
  assert.deepEqual(kinds(diag([...windows, "win.admin=1", "win.adminmatch=1", "win.adminkey=1", "win.aclother=1"])), ["windowsAdmin"]);
  assert.deepEqual(kinds(diag([...windows, "win.admin=1", "win.adminmatch=1", "win.adminkey=1", "win.aclother=0"])), []);
  assert.deepEqual(kinds(diag([...windows, "win.admin=1", "win.adminmatch=0", "win.adminkey=0"])), []);
  assert.deepEqual(kinds(diag([...windows, "win.admin=0", "win.adminmatch=1", "win.adminkey=0"])), []);
  // Git Bash's ls makes up modes: they are not read on Windows.
  assert.deepEqual(kinds(diag([...windows, "win.admin=0", "ls.home=drwxrwxrwx 1 197609 197609 0 Dec  8 10:00 /c/Users/me"])), []);
});

test("each cause gets its fix: the user's own at once, sudo's by the person's choice, the rest only said", () => {
  const plan = planFixes({
    ran: true, user: "me", home: "/home/me", port: 22,
    causes: [
      { kind: "keyLine", broken: true }, { kind: "owner" }, { kind: "homeWritable" }, { kind: "sshDirMode" }, { kind: "keysFileMode" },
      { kind: "selinuxLabel" }, { kind: "nfsHome" }, { kind: "pubkeyOff", file: "/etc/ssh/sshd_config" },
      { kind: "keysFileElsewhere", path: "/home/me/keys", root: false }, { kind: "keysFileElsewhere", path: "/etc/ssh/keys/me", root: true },
      { kind: "notAllowed", directive: "AllowUsers" }, { kind: "oldOpenSsh", version: "6.4" }, { kind: "keyType" }, { kind: "windowsAdmin" },
    ],
  }, line);
  const of = (kind: string) => plan.fixes.filter((fix) => fix.cause.kind === kind);
  assert.deepEqual(plan.explain.map((cause) => cause.kind), ["notAllowed", "oldOpenSsh", "keyType"]);
  for (const kind of ["keyLine", "homeWritable", "sshDirMode", "keysFileMode", "selinuxLabel", "windowsAdmin"]) assert.equal(of(kind)[0]?.sudo, undefined, kind);
  for (const kind of ["owner", "nfsHome", "pubkeyOff"]) assert.equal(of(kind)[0]?.sudo, true, kind);
  // Whole-server policy, each behind its own unticked box; chown of the person's own files is not.
  assert.deepEqual(plan.fixes.filter((fix) => fix.server).map((fix) => fix.cause.kind), ["nfsHome", "keysFileElsewhere", "pubkeyOff"]);
  assert.equal(of("keysFileElsewhere")[1]!.server, true);
  assert.equal(of("keysFileElsewhere")[0]!.server, undefined);
  assert.equal(of("owner")[0]!.server, undefined);
  // Never touched from here, by any fix.
  for (const fix of plan.fixes) {
    assert.doesNotMatch(fix.command, /PasswordAuthentication|PermitRootLogin|ListenAddress|AllowUsers|AllowGroups|\bPort\b|ufw|firewall-cmd|iptables|setenforce/, fix.cause.kind);
  }
  assert.deepEqual(plan.fixes.filter((fix) => fix.cause.kind === "keysFileElsewhere").map((fix) => fix.sudo ?? false), [false, true]);
  assert.equal(of("homeWritable")[0]!.command, "chmod go-w ~");
  assert.equal(of("sshDirMode")[0]!.command, "chmod 700 ~/.ssh");
  assert.equal(of("keysFileMode")[0]!.command, "chmod 600 ~/.ssh/authorized_keys");
  assert.equal(of("selinuxLabel")[0]!.command, "restorecon -R ~/.ssh");
  // As root, ~ is root's: the person's home by name.
  const owner = of("owner")[0]!.command;
  assert.match(owner, /^u=\$\(id -u 'me'\) \|\| exit 1; for p in '\/home\/me\/.ssh'; do .*; done && chown -h 'me': '\/home\/me\/.ssh' && chmod 700 '\/home\/me\/.ssh' && u=.*; for p in '\/home\/me\/.ssh\/authorized_keys'; do .*; done && chown -h 'me': '\/home\/me\/.ssh\/authorized_keys' && chmod 600 '\/home\/me\/.ssh\/authorized_keys'$/);
  assert.ok(!owner.includes("chown -R"), "only the folder and the file, not whatever else is in it");
  assert.equal(of("nfsHome")[0]!.command, "setsebool -P use_nfs_home_dirs 1");
  const restart = of("pubkeyOff")[0]!;
  assert.equal(restart.restart, true, "the one that restarts sshd is asked on its own");
  assert.match(restart.command, /^u=.*; for p in '\/etc\/ssh\/sshd_config'; do .*; done && cp -p '\/etc\/ssh\/sshd_config' '\/etc\/ssh\/sshd_config.bak-lepons'/);
  assert.match(of("keysFileElsewhere")[1]!.command, /^mkdir -p '\/etc\/ssh\/keys' && u=.*; for p in '\/etc\/ssh\/keys\/me'; do .*; done && \{ grep/);
  assert.match(restart.command, /r\(\) \{ systemctl restart sshd \|\| systemctl restart ssh \|\| service ssh restart; \}/);
  assert.match(restart.command, /&& sshd -t; then r; up \|\| \{ cp -p '\/etc\/ssh\/sshd_config.bak-lepons' '\/etc\/ssh\/sshd_config'; r;/);
  assert.ok(plan.fixes.at(-1) === restart, "sshd restarts last, after every other fix");
  assert.equal(plan.fixes.filter((fix) => fix.restart).length, 1);
});

test("sudo gets the password on stdin, never on its command line", () => {
  const password = "s3cr3t pass'word";
  const run = sudoRun(["setsebool -P use_nfs_home_dirs 1", "chown -R 'me': '/home/me/.ssh'"], password);
  assert.equal(run.stdin, `${password}\n`);
  assert.ok(!run.command.includes("s3cr3t"), "the password stays off argv");
  assert.match(run.command, /^env LC_ALL=C sudo -S -p '' sh -c '/);
  assert.match(run.command, /\( setsebool -P use_nfs_home_dirs 1 \) \|\| e=1/);
});

// A sudo that asks nothing (NOPASSWD, a cached sign-in) leaves the password unread: root's script must not get it.
test("root's script reads nothing: the password sudo did not take is not its stdin", () => {
  const root = mkdtempSync(join(tmpdir(), "lepons-sudo-")).replaceAll("\\", "/");
  try {
    writeFileSync(`${root}/sudo`, '#!/bin/sh\n[ "$1 $2 $3" = "-S -p " ] && shift 3\nexec "$@"\n');
    chmodSync(`${root}/sudo`, 0o755);
    const run = sudoRun(["cat", "read -r x && echo \"got $x\""], "s3cr3t");
    const fake = `PATH="$(cd '${root}' && pwd):$PATH"; [ "$(command -v sudo)" = "$(cd '${root}' && pwd)/sudo" ] || { echo 'not the fake sudo'; exit 99; }; `;
    let output = "";
    try {
      output = execFileSync("bash", ["-c", fake + run.command], { input: run.stdin, encoding: "utf8" });
    } catch (error) {
      output = String((error as { stdout: string }).stdout);
      assert.notEqual((error as { status: number }).status, 99, output);
    }
    assert.ok(!output.includes("s3cr3t"), output);
    assert.match(run.command, /^env LC_ALL=C sudo -S -p '' sh -c 'exec <\/dev\/null/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("sudo's refusals stop the fix: a wrong password, or an account that cannot sudo", () => {
  assert.equal(sudoVerdict(0, ""), "ok");
  assert.equal(sudoVerdict(1, "Sorry, try again.\nsudo: no password was provided\nsudo: 1 incorrect password attempt\n"), "password");
  assert.equal(sudoVerdict(1, "me is not in the sudoers file.  This incident will be reported.\n"), "denied");
  assert.equal(sudoVerdict(1, "Sorry, user me is not allowed to execute '/bin/sh -c x' as root on box.\n"), "denied");
  assert.equal(sudoVerdict(1, "sudo: sorry, you must have a tty to run sudo\n"), "denied");
  // No sudo at all: env names it, as GNU, busybox and macOS each word it.
  assert.equal(sudoVerdict(127, "env: 'sudo': No such file or directory\n"), "denied");
  assert.equal(sudoVerdict(127, "env: can't execute 'sudo': No such file or directory\n"), "denied");
  assert.equal(sudoVerdict(127, "env: sudo: No such file or directory\n"), "denied");
  assert.equal(sudoVerdict(1, "lepons: sshd -t failed, sshd_config restored\n"), "failed");
});

// A server's output decides how long this runs on the main thread: it must stay linear in it.
test("sudo's verdict takes no longer on a server's endless output", () => {
  const flood = "env: sudo ".repeat(4_000); // 40k characters on one line
  const started = performance.now();
  assert.equal(sudoVerdict(1, flood), "failed");
  assert.equal(sudoVerdict(1, `${flood}No such file or directory\n`), "failed", "past the head it is not read");
  assert.ok(performance.now() - started < 100, `${performance.now() - started} ms`);
  assert.equal(sudoVerdict(127, `env: 'sudo': No such file or directory\n${flood}`), "denied");
});

test("the terminal line carries no password and survives cmd and sh quoting untouched", () => {
  const commands = ["setsebool -P use_nfs_home_dirs 1", `f='/etc/ssh/sshd_config'; awk '{print "x"}' "$f" > /dev/null`];
  const typed = terminalFixLine(commands, { username: "me", host: "10.0.0.5", port: 2222 });
  const found = /^ssh -t -p 2222 me@10\.0\.0\.5 "echo ([A-Za-z0-9+/=]+) \| base64 -d \| sudo sh"$/.exec(typed);
  assert.ok(found, typed);
  const script = Buffer.from(found[1]!, "base64").toString("utf8");
  assert.match(script, /\( setsebool -P use_nfs_home_dirs 1 \) \|\| e=1/);
  assert.ok(script.includes(commands[1]!));
});

// Run for real in bash, as keys.test.ts does: a temp HOME, uname answering Linux or Windows on request, and every
// system file (sshd_config, ProgramData) under a temp folder.
const fakeLinux = { "BASH_FUNC_uname%%": "() { echo Linux; }" };

test("the script reads a home and an sshd_config with an Include, and the key fix mends a glued line", () => {
  const root = mkdtempSync(join(tmpdir(), "lepons-diag-")).replaceAll("\\", "/");
  try {
    const home = `${root}/home`;
    const etc = `${root}/etc`;
    mkdirSync(`${home}/.ssh`, { recursive: true });
    mkdirSync(`${etc}/sshd_config.d`, { recursive: true });
    const me = execFileSync("bash", ["-c", "id -un"], { encoding: "utf8" }).trim();
    writeFileSync(`${etc}/sshd_config`, `# defaults\nInclude sshd_config.d/*.conf\nPubkeyAuthentication yes\n  AllowUsers ${me} other\nMatch User other\n  PubkeyAuthentication no\n`);
    writeFileSync(`${etc}/sshd_config.d/50-test.conf`, "PubkeyAuthentication no\n");
    const before = `ssh-rsa AAAAB3old me@laptop${line}\n# ${line}\nfrom="10.0.0.1" ${line}\nssh-ed25519 AAAAother other@pc\n`;
    writeFileSync(`${home}/.ssh/authorized_keys`, before);
    const env = { ...process.env, HOME: home, ...fakeLinux };
    assert.equal(execFileSync("bash", ["-c", "uname -s"], { env, encoding: "utf8" }).trim(), "Linux", "refusing to run the Windows branch here");
    const run = (script: string) => execFileSync("bash", ["-c", script], { env, encoding: "utf8" });

    const found = parseDiagnosis(run(diagnoseScript(line, etc)));
    assert.equal(found.ran, true);
    assert.equal(found.home, run('printf %s "$HOME"'), "HOME as the shell sees it (Git Bash: /tmp/...)");
    assert.deepEqual(found.causes.find((cause) => cause.kind === "keyLine"), { kind: "keyLine", broken: true });
    assert.deepEqual(found.causes.find((cause) => cause.kind === "pubkeyOff"), { kind: "pubkeyOff", file: `${etc}/sshd_config.d/50-test.conf` });
    assert.equal(found.causes.find((cause) => cause.kind === "notAllowed"), undefined, "me is in AllowUsers");

    const fix = planFixes(found, line).fixes.find((candidate) => candidate.cause.kind === "keyLine")!;
    run(fix.command);
    assert.equal(readFileSync(`${home}/.ssh/authorized_keys.bak-lepons`, "utf8"), before, "the file as it was is kept");
    assert.equal(
      readFileSync(`${home}/.ssh/authorized_keys`, "utf8"),
      `ssh-rsa AAAAB3old me@laptop\nssh-ed25519 AAAAother other@pc\n${line}\n`,
      "the other keys stay, the Lepons copies go, one clean line is added",
    );
    assert.equal(parseDiagnosis(run(diagnoseScript(line, etc))).causes.find((cause) => cause.kind === "keyLine"), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("sshd_config is edited only when sshd -t passes it, and restored when not", () => {
  const root = mkdtempSync(join(tmpdir(), "lepons-sshd-")).replaceAll("\\", "/");
  try {
    const file = `${root}/sshd_config`;
    const before = "Port 22\n#PubkeyAuthentication no\nPubkeyAuthentication no\nMatch User x\n  PubkeyAuthentication no\n";
    const me = execFileSync("bash", ["-c", "id -un"], { encoding: "utf8" }).trim();
    const command = planFixes({ ran: true, user: me, home: "/home/me", port: 2222, causes: [{ kind: "pubkeyOff", file }] }, line).fixes[0]!.command;
    const attempt = (sshdOk: boolean, listening = true) => {
      writeFileSync(file, before);
      const log = `${root}/log`;
      writeFileSync(log, "");
      const env = {
        ...process.env,
        "BASH_FUNC_sshd%%": `() { echo "sshd $*" >> '${log}'; ${sshdOk ? "true" : "false"}; }`,
        "BASH_FUNC_systemctl%%": `() { echo "systemctl $*" >> '${log}'; }`,
        // Listening on this session's port, or only on another one that merely starts the same (22 is not 2222).
        "BASH_FUNC_ss%%": `() { echo "LISTEN 0 128 0.0.0.0:${listening ? 2222 : 22} 0.0.0.0:*"; }`,
        "BASH_FUNC_netstat%%": "() { true; }",
        "BASH_FUNC_sleep%%": "() { true; }",
      };
      assert.equal(execFileSync("bash", ["-c", "type -t sshd systemctl ss netstat sleep"], { env, encoding: "utf8" }), "function\n".repeat(5), "refusing to run a real sshd");
      let code = 0;
      let output = "";
      try {
        output = execFileSync("bash", ["-c", command], { env, encoding: "utf8" });
      } catch (error) {
        code = (error as { status: number }).status;
        output = String((error as { stdout: string }).stdout);
      }
      return { code, output, log: readFileSync(log, "utf8"), config: readFileSync(file, "utf8") };
    };
    const passed = attempt(true);
    assert.equal(passed.code, 0);
    assert.equal(passed.config, "Port 22\n#PubkeyAuthentication no\nPubkeyAuthentication yes\nMatch User x\n  PubkeyAuthentication no\n");
    assert.equal(passed.log, "sshd -t\nsystemctl restart sshd\n");
    assert.equal(readFileSync(`${file}.bak-lepons`, "utf8"), before);
    const failed = attempt(false);
    assert.notEqual(failed.code, 0);
    assert.equal(failed.config, before, "a config sshd -t refuses is put back");
    assert.equal(failed.log, "sshd -t\n", "and sshd is never restarted on it");
    // sshd -t passed, and sshd did not come back on this session's port: the old config, restarted again, and said.
    const gone = attempt(true, false);
    assert.notEqual(gone.code, 0);
    assert.equal(gone.config, before);
    assert.equal(gone.log, "sshd -t\nsystemctl restart sshd\nsystemctl restart sshd\n");
    assert.ok(gone.output.split("\n").includes(restartRestored), gone.output);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the Windows branch reads the admin key file and the Match block, and its fix writes the file and its ACL", () => {
  const root = mkdtempSync(join(tmpdir(), "lepons-win-")).replaceAll("\\", "/");
  try {
    const home = `${root}/home`;
    const data = `${root}/ProgramData`;
    const bin = `${root}/System32`;
    mkdirSync(`${home}/.ssh`, { recursive: true });
    mkdirSync(`${data}/ssh`, { recursive: true });
    mkdirSync(bin, { recursive: true });
    writeFileSync(`${home}/.ssh/authorized_keys`, `${line}\n`);
    writeFileSync(`${data}/ssh/sshd_config`, "Match Group administrators\n       AuthorizedKeysFile __PROGRAMDATA__/ssh/administrators_authorized_keys\n");
    writeFileSync(`${bin}/whoami.exe`, "#!/bin/sh\necho 'BUILTIN\\Administrators  Alias  S-1-5-32-544  Group used for deny only'\n");
    chmodSync(`${bin}/whoami.exe`, 0o755);
    const log = `${root}/icacls.log`;
    const env = {
      ...process.env,
      HOME: home,
      "BASH_FUNC_uname%%": "() { echo MINGW64_NT-10.0-26100; }",
      "BASH_FUNC_cygpath%%": `() { case "$1" in -S) echo '${bin}';; -F) echo '${data}';; -w) echo "$2";; esac; }`,
      "BASH_FUNC_icacls%%": `() { echo "icacls $*" >> '${log}'; [ "$2" = /inheritance:r ] || printf '%s NT AUTHORITY\\\\SYSTEM:(F)\\n    BUILTIN\\\\Administrators:(F)\\n    BUILTIN\\\\Users:(RX)\\n' "$1"; }`,
    };
    const run = (script: string) => execFileSync("bash", ["-c", script], { env, encoding: "utf8" });
    assert.equal(run('cygpath -F 35'), `${data}\n`, "refusing to touch the real ProgramData");
    assert.equal(run("type -t uname cygpath icacls"), "function\nfunction\nfunction\n", "refusing to run a real icacls");

    const found = parseDiagnosis(run(diagnoseScript(line)));
    assert.deepEqual(found.causes, [{ kind: "windowsAdmin" }]);
    run(planFixes(found, line).fixes[0]!.command);
    assert.equal(readFileSync(`${data}/ssh/administrators_authorized_keys`, "utf8"), `${line}\n`);
    assert.match(readFileSync(log, "utf8"), /icacls .*administrators_authorized_keys \/inheritance:r \/grant \*S-1-5-32-544:F \/grant \*S-1-5-18:F/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("icacls' first entry, printed after the file's own path, is weighed like the rest", () => {
  const root = mkdtempSync(join(tmpdir(), "lepons-acl-")).replaceAll("\\", "/");
  try {
    const data = `${root}/ProgramData`;
    const bin = `${root}/System32`;
    mkdirSync(`${root}/home/.ssh`, { recursive: true });
    mkdirSync(`${data}/ssh`, { recursive: true });
    mkdirSync(bin, { recursive: true });
    writeFileSync(`${root}/home/.ssh/authorized_keys`, `${line}\n`);
    writeFileSync(`${data}/ssh/sshd_config`, "Match Group administrators\n");
    writeFileSync(`${data}/ssh/administrators_authorized_keys`, `${line}\n`);
    writeFileSync(`${bin}/whoami.exe`, "#!/bin/sh\necho 'BUILTIN\\Administrators  Alias  S-1-5-32-544'\n");
    chmodSync(`${bin}/whoami.exe`, 0o755);
    // As icacls prints it: the path, a space and the first entry on one line; the others under it, indented.
    const aclother = (first: string) => {
      const env = {
        ...process.env,
        HOME: `${root}/home`,
        "BASH_FUNC_uname%%": "() { echo MINGW64_NT-10.0-26100; }",
        "BASH_FUNC_cygpath%%": `() { case "$1" in -S) echo '${bin}';; -F) echo '${data}';; -w) echo "$2";; esac; }`,
        "BASH_FUNC_icacls%%": `() { printf '%s %s\\n      BUILTIN\\\\Administrators:(F)\\n\\nSuccessfully processed 1 files\\n' "$1" '${first}'; }`,
      };
      const run = (script: string) => execFileSync("bash", ["-c", script], { env, encoding: "utf8" });
      assert.equal(run("type -t uname cygpath icacls"), "function\nfunction\nfunction\n", "refusing to run a real icacls");
      assert.equal(run("cygpath -F 35"), `${data}\n`, "refusing to read the real ProgramData");
      return /lepons-diag:win\.aclother=(\d+)/.exec(run(diagnoseScript(line)))?.[1];
    };
    assert.equal(aclother("NT AUTHORITY\\Authenticated Users:(M)"), "1");
    assert.equal(aclother("NT AUTHORITY\\SYSTEM:(F)"), "0");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("root's fixes stop at a linked ~/.ssh, right before they act", () => {
  const root = mkdtempSync(join(tmpdir(), "lepons-link-")).replaceAll("\\", "/");
  try {
    const home = `${root}/home`;
    mkdirSync(`${home}/.ssh`, { recursive: true });
    mkdirSync(`${root}/elsewhere`);
    writeFileSync(`${home}/.ssh/authorized_keys`, "");
    writeFileSync(`${root}/elsewhere/authorized_keys`, "");
    const me = execFileSync("bash", ["-c", "id -un"], { encoding: "utf8" }).trim();
    const log = `${root}/log`;
    // chown and chmod only say what they would do.
    const env = { ...process.env, "BASH_FUNC_chown%%": `() { echo "chown $*" >> '${log}'; }`, "BASH_FUNC_chmod%%": `() { echo "chmod $*" >> '${log}'; }` };
    const run = (script: string) => {
      writeFileSync(log, "");
      assert.equal(execFileSync("bash", ["-c", "type -t chown chmod"], { env, encoding: "utf8" }), "function\nfunction\n", "refusing to run a real chown");
      try {
        return { code: 0, output: execFileSync("bash", ["-c", script], { env, encoding: "utf8" }), log: readFileSync(log, "utf8") };
      } catch (error) {
        return { code: (error as { status: number }).status, output: String((error as { stdout: string }).stdout), log: readFileSync(log, "utf8") };
      }
    };
    const owner = () => planFixes({ ran: true, user: me, home, port: 22, causes: [{ kind: "owner" }] }, line).fixes[0]!.command;
    const plain = run(owner());
    assert.equal(plain.code, 0, plain.output);
    assert.equal(plain.log, `chown -h ${me}: ${home}/.ssh\nchmod 700 ${home}/.ssh\nchown -h ${me}: ${home}/.ssh/authorized_keys\nchmod 600 ${home}/.ssh/authorized_keys\n`);

    // Swapped for a link after the diagnosis (a junction here, which Git Bash calls a link): nothing is touched.
    rmSync(`${home}/.ssh`, { recursive: true });
    symlinkSync(`${root}/elsewhere`, `${home}/.ssh`, "junction");
    assert.equal(execFileSync("bash", ["-c", `[ -L '${home}/.ssh' ] && echo link`], { encoding: "utf8" }), "link\n");
    const linked = run(owner());
    assert.notEqual(linked.code, 0);
    assert.equal(linked.log, "", "neither chown nor chmod ran");
    assert.match(linked.output, /lepons: .*\.ssh is a link/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
