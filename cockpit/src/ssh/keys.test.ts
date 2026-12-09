import { test } from "node:test";
import assert from "node:assert/strict";
import ssh2 from "ssh2";

import { authAdvice, authorizeKeyScript, keyFirst, generateKeyPair, inspectKey, PassphraseCache, publicKeyLine } from "./keys.ts";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "./connect.ts";
import { MemoryKnownHosts } from "./known-hosts.ts";

const { utils } = ssh2;

// Generated per run rather than committed: a private key in the repository is
// a bad habit even when it is only a test key.
const locked = Buffer.from(
  String(
    generateKeyPair({
      passphrase: "correct horse",
      cipher: "aes256-cbc",
      rounds: 16,
    }).private,
  ),
);
const open = Buffer.from(String(generateKeyPair().private));

test("an unencrypted key is usable as it is", () => {
  assert.deepEqual(inspectKey(open), { kind: "usable" });
});

test("an encrypted key asks for a passphrase", () => {
  assert.deepEqual(inspectKey(locked), { kind: "needs_passphrase" });
});

// A mistyped passphrase and a corrupt file need different answers: one is a
// question to re-ask, the other is a file to fix.
test("a wrong passphrase is distinguished from an unusable file", () => {
  assert.deepEqual(inspectKey(locked, "wrong"), { kind: "wrong_passphrase" });

  const notAKey = inspectKey(Buffer.from("this is not a key\n"));
  assert.equal(notAKey.kind, "invalid");
});

test("the right passphrase unlocks the key", () => {
  assert.deepEqual(inspectKey(locked, "correct horse"), { kind: "usable" });
});

test("a passphrase on an unencrypted key is harmless", () => {
  assert.deepEqual(inspectKey(open, "irrelevant"), { kind: "usable" });
});

test("the cache answers per key path and can be cleared", () => {
  const cache = new PassphraseCache();
  assert.equal(cache.get("/home/me/.ssh/id_ed25519"), undefined);

  cache.remember("/home/me/.ssh/id_ed25519", "secret");
  assert.equal(cache.get("/home/me/.ssh/id_ed25519"), "secret");
  assert.equal(cache.get("/home/me/.ssh/other"), undefined);

  cache.forget("/home/me/.ssh/id_ed25519");
  assert.equal(cache.get("/home/me/.ssh/id_ed25519"), undefined);
});

// The passphrase exists so that holding the key file is not enough. A cache
// that could be written out would give that back.
// ssh2 throws synchronously when it cannot parse the key, which for a locked
// key with no passphrase is the ordinary case. Every other failure in connect
// is reported, so this one must be too rather than escaping as a crash. No
// network is involved: the throw happens before any socket is opened.
test("connecting with a locked key fails closed instead of throwing", async () => {
  const result = await connect({
    host: "203.0.113.1",
    port: 22,
    username: "nobody",
    auth: { kind: "privateKey", privateKey: locked },
    knownHosts: new MemoryKnownHosts(),
    readyTimeoutMs: 500,
  });

  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.reason, "auth_failed");
});

test("the cache exposes no way to persist itself", () => {
  const cache = new PassphraseCache();
  cache.remember("/k", "secret");

  assert.doesNotMatch(JSON.stringify(cache), /secret/);
  assert.deepEqual(Object.keys(cache), []);
});

// ssh2 drops a leading zero byte from about one ed25519 key in 256 and then
// cannot read the key it wrote; a key nobody can parse locks the operator out.
test("a generated key is always one ssh2 can read back", () => {
  for (let i = 0; i < 1500; i++) {
    assert.ok(!(utils.parseKey(Buffer.from(String(generateKeyPair().private))) instanceof Error));
  }
});

// The line has to be the one ssh2 itself would offer, or the node would hold
// a key nobody connects with.
test("the public line comes from the private key, locked or not", () => {
  const pair = generateKeyPair();
  const line = publicKeyLine(Buffer.from(String(pair.private)));
  assert.equal(line?.split(" ").slice(0, 2).join(" "), String(pair.public).trim().split(" ").slice(0, 2).join(" "));
  assert.match(publicKeyLine(locked, "correct horse") ?? "", /^ssh-ed25519 \S+ lepons$/);
  assert.equal(publicKeyLine(locked), undefined);
});

// A password SSH login on Windows gets a filtered token and an empty
// $PROGRAMDATA: the ProgramData copy is a try, never what fails the install.
test("an administrator's ProgramData key file is best-effort, found without $PROGRAMDATA", () => {
  const script = authorizeKeyScript("ssh-ed25519 AAAA lepons");
  assert.doesNotMatch(script, /\$PROGRAMDATA/);
  assert.ok(script.includes('d="$(cygpath -F 35 2>/dev/null)"; f="${d:-/c/ProgramData}/ssh/administrators_authorized_keys"'));
  assert.match(script, /\{ \{ grep -qxF 'ssh-ed25519 AAAA lepons' "\$f" .*tail -c1 "\$f" .*icacls .* >\/dev\/null; \} 2>\/dev\/null \|\| true; fi;; esac; echo "lepons-os:\$\(uname -s\)"$/);
  // The user's own file is still written, and still fails out loud.
  assert.ok(script.indexOf("~/.ssh/authorized_keys") < script.indexOf("administrators_authorized_keys"));
});

// Run for real in a POSIX shell where there is one: adds the key once however
// many times it runs, keeps lines already there, and leaves sshd's permissions.
test("authorizing a key adds it once and keeps what was there", { skip: process.platform === "win32" }, () => {
  const home = mkdtempSync(join(tmpdir(), "lepons-auth-"));
  try {
    const line = publicKeyLine(open)!;
    const run = () => execFileSync("sh", ["-c", authorizeKeyScript(line)], { env: { ...process.env, HOME: home } });
    execFileSync("sh", ["-c", "mkdir -p ~/.ssh && echo 'ssh-rsa AAAAold me@laptop' > ~/.ssh/authorized_keys"], { env: { ...process.env, HOME: home } });
    run();
    run();
    const lines = readFileSync(join(home, ".ssh", "authorized_keys"), "utf8").trim().split(String.fromCharCode(10));
    assert.deepEqual(lines, ["ssh-rsa AAAAold me@laptop", line]);
    assert.equal(statSync(join(home, ".ssh", "authorized_keys")).mode & 0o777, 0o600);
    assert.equal(statSync(join(home, ".ssh")).mode & 0o777, 0o700);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// What one server needed by hand: a match on the whole line (a commented,
// optioned or run-together copy of the key is not the key), a newline before
// the append, and the permissions and SELinux label sshd checks.
test("the install matches the whole line, ends the file's last line first, and sets what sshd checks", () => {
  const line = "ssh-ed25519 AAAA lepons";
  const script = authorizeKeyScript(line);
  assert.ok(script.includes(`grep -qxF 'ssh-ed25519 AAAA lepons' ~/.ssh/authorized_keys`));
  assert.doesNotMatch(script, /grep -qsF/);
  assert.ok(script.includes(`[ -z "$(tail -c1 ~/.ssh/authorized_keys 2>/dev/null)" ] || echo >> ~/.ssh/authorized_keys`));
  for (const step of ["umask 077", "mkdir -p ~/.ssh", "chmod 700 ~/.ssh", "chmod 600 ~/.ssh/authorized_keys", "chmod go-w ~", "restorecon -R ~/.ssh"]) {
    assert.ok(script.includes(step), step);
  }
  // A chmod sshd does not need (a home it may not change) is no reason to call the install failed: the key reconnect says.
  assert.ok(script.indexOf("authorized_keys || exit 1") < script.indexOf("chmod go-w ~"));
  // The home is changed only when others can write it, and says so; restorecon's own errors reach the output.
  assert.ok(script.includes(`case "$(ls -ld ~ 2>/dev/null)" in ?????w*|????????w*) echo "lepons: chmod go-w ~"; chmod go-w ~;; esac`));
  assert.ok(script.includes("command -v restorecon >/dev/null 2>&1 && restorecon -R ~/.ssh;"));
  assert.doesNotMatch(script, /restorecon -R ~\/\.ssh; \} 2>\/dev\/null/);
});

// Run for real in bash with a temp HOME and uname answering Linux, so the
// Windows branch (ProgramData) never runs against this PC: the broken copies
// sshd ignores get a clean line next to them; a CRLF copy is the same line.
test("a run-together, commented or optioned copy gets a clean line of its own; a CRLF copy counts", () => {
  const root = mkdtempSync(join(tmpdir(), "lepons-auth-"));
  try {
    const home = join(root, "home");
    const line = publicKeyLine(open)!;
    const body = line.split(" ")[1];
    const env = { ...process.env, HOME: home, "BASH_FUNC_uname%%": "() { echo Linux; }" };
    assert.equal(execFileSync("bash", ["-c", "uname -s"], { env, encoding: "utf8" }).trim(), "Linux", "refusing to run the Windows branch here");
    const run = () => execFileSync("bash", ["-c", authorizeKeyScript(line)], { env, encoding: "utf8" });
    const cases: Array<[string, string]> = [
      [`# ${line}`, `# ${line}\n${line}\n`],
      [`from="10.0.0.9" ${line}`, `from="10.0.0.9" ${line}\n${line}\n`],
      [`ssh-rsa AAAAold me@laptop ssh-ed25519 ${body} lepons`, `ssh-rsa AAAAold me@laptop ssh-ed25519 ${body} lepons\n${line}\n`],
      [`ssh-rsa AAAAold me@laptop\r\n${line}\r\n`, `ssh-rsa AAAAold me@laptop\r\n${line}\r\n`],
    ];
    for (const [existing, after] of cases) {
      rmSync(home, { recursive: true, force: true });
      mkdirSync(join(home, ".ssh"), { recursive: true });
      writeFileSync(join(home, ".ssh", "authorized_keys"), existing);
      run();
      const output = run();
      assert.equal(readFileSync(join(home, ".ssh", "authorized_keys"), "utf8"), after, existing);
      assert.match(output, /^lepons-os:Linux$/m);
      if (process.platform !== "win32") {
        assert.equal(statSync(join(home, ".ssh", "authorized_keys")).mode & 0o777, 0o600);
        assert.equal(statSync(join(home, ".ssh")).mode & 0o777, 0o700);
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// A home others can write is closed and the change is said; one that is not is left alone, silently.
test("the home loses group and other write only when it had them", { skip: process.platform === "win32" }, () => {
  const root = mkdtempSync(join(tmpdir(), "lepons-home-"));
  try {
    const home = join(root, "home");
    const env = { ...process.env, HOME: home, "BASH_FUNC_uname%%": "() { echo Linux; }" };
    const line = publicKeyLine(open)!;
    for (const [mode, changed] of [[0o775, true], [0o755, false]] as const) {
      rmSync(home, { recursive: true, force: true });
      mkdirSync(home);
      chmodSync(home, mode);
      const output = execFileSync("bash", ["-c", authorizeKeyScript(line)], { env, encoding: "utf8" });
      assert.equal(statSync(home).mode & 0o777, 0o755);
      assert.equal(output.includes("lepons: chmod go-w ~"), changed);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Each way the password step fails asks for a different move: retype it, use
// the key paste (the server takes no password), fix the network, or read the
// install's error. A key that went in and still is refused is a server
// setting -- asking for the password again there was the loop on 78.
test("each failure on the way to a working key says its own cause", () => {
  assert.deepEqual(authAdvice({ stage: "signIn", reason: "auth_failed", methods: ["publickey", "password"] }), { key: "auth.passwordRefused", askPassword: true });
  assert.deepEqual(authAdvice({ stage: "signIn", reason: "auth_failed", methods: ["keyboard-interactive"] }), { key: "auth.passwordRefused", askPassword: true });
  assert.deepEqual(authAdvice({ stage: "signIn", reason: "auth_failed" }), { key: "auth.passwordRefused", askPassword: true });
  assert.deepEqual(authAdvice({ stage: "signIn", reason: "auth_failed", methods: ["publickey"] }), { key: "auth.passwordOff" });
  assert.deepEqual(authAdvice({ stage: "signIn", reason: "connect_timeout" }), {});
  assert.deepEqual(authAdvice({ stage: "signIn", reason: "host_key_unknown" }), {});
  assert.deepEqual(authAdvice({ stage: "install", output: "\nmkdir: cannot create directory '/home/x/.ssh': Permission denied\nmore\n" }), {
    key: "auth.installFailed",
    detail: "mkdir: cannot create directory '/home/x/.ssh': Permission denied",
  });
  assert.deepEqual(authAdvice({ stage: "key", reason: "auth_failed", installed: true, output: "chmod: changing permissions of '/home/x': Operation not permitted\n" }), {
    key: "auth.keyRejected",
    detail: "chmod: changing permissions of '/home/x': Operation not permitted",
  });
  assert.deepEqual(authAdvice({ stage: "key", reason: "auth_failed", installed: true, output: "" }), { key: "auth.keyRejected" });
  // Where the key went decides what to check: an administrator on Windows, a Mac (no journalctl), or the rest.
  assert.deepEqual(authAdvice({ stage: "key", reason: "auth_failed", installed: true, output: "lepons-os:MINGW64_NT-10.0-26200\n" }), { key: "auth.keyRejected.windows" });
  assert.deepEqual(authAdvice({ stage: "key", reason: "auth_failed", installed: true, output: "lepons: chmod go-w ~\nlepons-os:Darwin\n" }), {
    key: "auth.keyRejected.mac",
    detail: "lepons: chmod go-w ~",
  });
  assert.deepEqual(authAdvice({ stage: "key", reason: "auth_failed", installed: true, output: "lepons-os:Linux\n" }), { key: "auth.keyRejected" });
  // An OTP or Duo question after (or instead of) the password: retyping the password cannot help.
  assert.deepEqual(authAdvice({ stage: "signIn", reason: "auth_failed", secondFactor: true, methods: ["keyboard-interactive"] }), { key: "auth.secondFactor" });
  assert.deepEqual(authAdvice({ stage: "key", reason: "auth_failed", installed: false }), { askPassword: true });
  assert.deepEqual(authAdvice({ stage: "key", reason: "connect_timeout", installed: true }), {});
});

// The key goes first: a PC it already reaches is added whatever the password
// step would have said (a keys-only server, an old password, a shell the
// install cannot run in), and nothing is changed there. The password is used
// only when the key was refused, and the key is tried again after it.
test("the key first, the password only when the key is refused, then the key again", async () => {
  const refused = { ok: false as const, reason: "auth_failed" as const };
  const run = async (keys: Array<{ ok: true } | { ok: false; reason: "auth_failed" | "connect_timeout" }>, password: string | undefined, install: { ok: true; output: string } | { ok: false; error: string }) => {
    const tries: boolean[] = [];
    let installs = 0;
    const result = await keyFirst(
      async (patient) => {
        tries.push(patient);
        return keys.shift()!;
      },
      password,
      async () => {
        installs++;
        return install;
      },
    );
    return { result, tries, installs };
  };
  const installed = { ok: true as const, output: "lepons-os:Linux\n" };
  const failed = { ok: false as const, error: "wrong password" };

  let r = await run([{ ok: true }], "pw", failed);
  assert.deepEqual([r.result, r.tries, r.installs], [{ probe: { ok: true } }, [false], 0]);
  r = await run([refused, { ok: true }], "pw", installed);
  assert.deepEqual([r.result, r.tries, r.installs], [{ probe: { ok: true }, installed: "lepons-os:Linux\n" }, [false, true], 1]);
  r = await run([refused, refused], "pw", failed);
  assert.deepEqual([r.result, r.tries], [{ probe: refused, failed }, [false, true]]);
  r = await run([refused, { ok: true }], "pw", failed);
  assert.deepEqual(r.result, { probe: { ok: true }, failed });
  r = await run([{ ok: false, reason: "connect_timeout" }], "pw", installed);
  assert.deepEqual([r.result.probe, r.installs], [{ ok: false, reason: "connect_timeout" }, 0]);
  r = await run([refused], undefined, installed);
  assert.deepEqual([r.result, r.installs], [{ probe: refused }, 0]);
  r = await run([refused], "", installed);
  assert.equal(r.installs, 0);
});
