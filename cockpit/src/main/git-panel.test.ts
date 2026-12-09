import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ChangedFile, ChangeKind } from "../shared/ipc.ts";
import { afterDraftMark, badgeCount, BRANCH_FORMAT, classifyGit, cleanDraft, commitChanges, commitPaths, createBranch, deleteBranch, discardFile, draftInput, draftLine, draftPrompt, draftSet, fetchOnce, isSecretFile, localRead, parseBranches, parseExitMark, parseStatus, parseWorktrees, pullChanges, pushChanges, readAsGit, readAuthor, readBranches, readChanges, readLine, readWorktrees, remoteRead, setAuthor, switchBranch, type GitRead } from "./git-panel.ts";
import { localHost, noDevTools, pendingWork, remoteHost, same } from "./worktree.ts";

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const shRun = (line: string) => new Promise<string>((resolve, reject) =>
  execFile("sh", ["-c", line], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(stdout))));
const noSh = spawnSync("sh", ["-c", "true"]).status !== 0;

function tmp(): { top: string; done: () => void } {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "lepons-gp-"))).replaceAll("\\", "/");
  return { top, done: () => rmSync(top, { recursive: true, force: true }) };
}

/** A temp repository on `main`; with `commit`, a.txt in one commit. A quote and a dollar in its path pin the remote line's quoting. */
function repo(commit = true): { folder: string; done: () => void } {
  const { top, done } = tmp();
  const folder = `${top}/pro'ject $x`;
  execFileSync("git", ["init", "-q", "-b", "main", folder]);
  sh(folder, "config", "user.email", "t@example.com");
  sh(folder, "config", "user.name", "T");
  sh(folder, "config", "core.autocrlf", "false");
  writeFileSync(`${folder}/a.txt`, "one\n");
  if (commit) { sh(folder, "add", "a.txt"); sh(folder, "commit", "-q", "-m", "first"); }
  return { folder, done };
}

/** sub/x.ts changed, "sub/새 파일.txt" untracked, out.txt changed outside sub. */
function subRepo(): { folder: string; done: () => void } {
  const made = repo();
  const { folder } = made;
  mkdirSync(`${folder}/sub`);
  writeFileSync(`${folder}/sub/x.ts`, "x\n");
  writeFileSync(`${folder}/out.txt`, "o\n");
  sh(folder, "add", ".");
  sh(folder, "commit", "-q", "-m", "second");
  writeFileSync(`${folder}/sub/x.ts`, "x2\n");
  writeFileSync(`${folder}/sub/새 파일.txt`, "new\n");
  writeFileSync(`${folder}/out.txt`, "o2\n");
  return made;
}

test("secret names: the .env family, keys and credentials", () => {
  for (const p of [".env", "a/.env.local", "server.pem", "x.key", "id_rsa", "id_rsa.pub", "c.p12", "credentials.json", "sub/credentials-prod.json"]) assert.equal(isSecretFile(p), true, p);
  for (const p of ["env.ts", ".envrc", "keys.ts", "monkey.txt", "credentials.md", "a.keystore"]) assert.equal(isSecretFile(p), false, p);
});
test("status v2 -z: branch, kinds, renames, conflicts, odd names", () => {
  const z = ["# branch.oid abc1234def", "# branch.head main", "# branch.upstream origin/main", "# branch.ab +2 -1",
    "1 M. N... 100644 100644 100644 h1 h2 src/a b.ts", "1 .M N... 100644 100644 100644 h1 h2 한글.md",
    "1 A. N... 000000 100644 100644 h0 h2 new.ts", "1 .D N... 100644 100644 000000 h1 h1 gone.ts",
    "1 AD N... 000000 100644 000000 h0 h2 k ad.txt",
    "2 R. N... 100644 100644 100644 h1 h1 R100 to.ts", "from.ts",
    "u UU N... 100644 100644 100644 100644 h1 h2 h3 both.ts", "? .env", ""].join("\0");
  const s = parseStatus(z);
  assert.deepEqual([s.oid, s.head, s.upstream, s.ahead, s.behind], ["abc1234def", "main", "origin/main", 2, 1]);
  assert.deepEqual(s.files.map((f) => [f.path, f.kind, f.staged]), [
    ["src/a b.ts", "modified", true], ["한글.md", "modified", false], ["new.ts", "added", true], ["gone.ts", "deleted", false],
    ["to.ts", "renamed", true], ["both.ts", "conflict", false], [".env", "untracked", false]]);
  assert.equal(s.files.find((f) => f.kind === "renamed")!.from, "from.ts");
  assert.equal(s.files.find((f) => f.path === ".env")!.secret, true);
});
test("status v2: no commit yet, detached, no upstream, the cap", () => {
  assert.equal(parseStatus("# branch.oid (initial)\0# branch.head main\0").oid, null);
  const d = parseStatus("# branch.oid abc\0# branch.head (detached)\0");
  assert.deepEqual([d.head, d.upstream, d.ahead], [null, undefined, undefined]);
  const many = parseStatus(Array.from({ length: 5 }, (_, i) => `? f${i}`).join("\0") + "\0", 3);
  assert.deepEqual([many.files.length, many.more], [3, 2]);
  const renamed = parseStatus(Array.from({ length: 3 }, (_, i) => `? f${i}`).join("\0") + "\0" +
    "2 R. N... 100644 100644 100644 h1 h1 R100 to.ts\0" + "2024.txt\0", 3);
  assert.deepEqual([renamed.files.length, renamed.more], [3, 1]);   // the rename's from field is not read as an entry
});
test("commit paths: checked ones (renames both ways), else all but secrets and conflicts", () => {
  const f = (path: string, kind: ChangeKind, extra: Partial<ChangedFile> = {}): ChangedFile => ({ path, kind, staged: false, secret: isSecretFile(path), ...extra });
  const files = [f("a.ts", "modified"), f("to.ts", "renamed", { from: "from.ts" }), f(".env", "untracked"), f("id_rsa", "untracked"), f("c.ts", "conflict")];
  assert.deepEqual(commitPaths(files, ["to.ts"]), ["to.ts", "from.ts"]);
  assert.deepEqual(commitPaths(files, [".env", "outside.txt"]), [".env"]);   // confirmed secret goes; a path not in status never does
  assert.deepEqual(commitPaths(files, []), ["a.ts", "to.ts", "from.ts"]);
});
test("a secret renamed to a plain name is still a secret: marked, and left out by default", () => {
  const s = parseStatus("2 R. N... 100644 100644 100644 h1 h1 R100 env.bak\0.env\0");
  assert.equal(s.files[0]!.secret, true);
  assert.deepEqual(commitPaths(s.files, []), []);
});
test("git's words map to the spec's reasons", () => {
  assert.equal(classifyGit("", 127), "no_git");
  assert.equal(classifyGit("", -1), "unreachable");
  assert.equal(classifyGit("fatal: not a git repository (or any", 128), "not_repo");
  for (const out of ["fatal: Authentication failed for", "could not read Username for 'https://x'", "Permission denied (publickey).", "fatal: terminal prompts disabled"]) assert.equal(classifyGit(out, 128), "auth", out);
  assert.equal(classifyGit("", 1, true), "auth");
  for (const out of [" ! [rejected]        main -> main (fetch first)", "hint: Updates were rejected because the tip... non-fast-forward"]) assert.equal(classifyGit(out, 1), "rejected");
  assert.equal(classifyGit("fatal: Not possible to fast-forward, aborting.", 128), "not_ff");
  assert.equal(classifyGit("error: Your local changes to the following files would be overwritten by merge:", 1), "would_overwrite");
  assert.equal(classifyGit("fatal: Unable to create '/r/.git/index.lock': File exists.", 128), "locked");
  assert.equal(classifyGit("There is no tracking information for the current branch.\nPlease specify which branch you want to merge with.", 1), "no_upstream");
  assert.equal(classifyGit("remote: Permission to a/b.git denied to c.\nfatal: unable to access 'https://github.com/a/b.git/': The requested URL returned error: 403", 128), "auth");
  assert.equal(classifyGit("something else", 1), "failed");
  // git before 2.25 has no --pathspec-from-file; its usage text must not read as a hook or anything else.
  assert.equal(classifyGit("error: unknown option `pathspec-from-file=-'\nusage: git commit [<options>] [--] <pathspec>...", 129), "old_git");
});

test("readLine quotes every word, drops stderr, marks the exit", () => {
  const git = `cd '/p q' && GIT_TERMINAL_PROMPT='0' GCM_INTERACTIVE='never' LC_ALL='C' GIT_LITERAL_PATHSPECS='1' git 'status' '-z' 2>/dev/null`;
  const mark = `; c=$?; [ $c = 0 ] || ! git --version 2>&1 | grep -q 'xcrun: error: invalid active developer path' || c=127; printf '\\n@exit %d' $c`;
  assert.equal(readLine("/p q", ["status", "-z"]), `${git}${mark}`);
  assert.equal(readLine("/p q", ["status", "-z"], 10), `${git} | head -c 10 | base64${mark}`);
  assert.deepEqual(parseExitMark("a\0b\0\n@exit 0"), { code: 0, out: "a\0b\0" });
  assert.equal(parseExitMark("cut off mid-wa"), undefined);
});
test("remoteRead: undefined when the PC is not reached", async () => {
  assert.equal(await remoteRead(async () => undefined)("/p", ["status"]), undefined);
});
const XCRUN = "xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun at: /Library/Developer/CommandLineTools/usr/bin/xcrun";
test("a Mac's git shim without its developer tools reads as no git, not as no repository", { skip: noSh }, async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "lepons-xcrun-"))).replaceAll("\\", "/");
  try {
    writeFileSync(join(dir, "git"), `#!/bin/sh\necho '${XCRUN}' >&2\nexit 1\n`, { mode: 0o755 });
    const inStub = (line: string) => new Promise<{ code: number; output: string }>((resolve) =>
      execFile("sh", ["-c", `PATH="$PWD:$PATH"; ${line}`], { cwd: dir, encoding: "utf8" }, (error, stdout) =>
        resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, output: stdout })));
    assert.deepEqual(await readChanges(remoteRead(async (line) => (await inStub(line)).output), dir), { ok: false, reason: "no_git" });
    assert.equal((await remoteHost(inStub).git(dir, ["status"])).code, 127);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test("the shim's message means no git on this PC too; other failures keep their code", () => {
  assert.equal(noDevTools(1, `${XCRUN}\n`), 127);
  assert.equal(noDevTools(128, "fatal: not a git repository"), 128);
  assert.equal(noDevTools(0, XCRUN), 0);
});
test("a subfolder lists only its own files, paths from the root", async () => {
  const { folder, done } = subRepo();
  try {
    const got = await readChanges(localRead, `${folder}/sub`);
    assert.ok(got.ok);
    assert.equal(got.root, folder);
    assert.equal(got.sub, true);
    assert.deepEqual(got.status.files.map((f) => f.path).sort(), ["sub/x.ts", "sub/새 파일.txt"]);
    assert.match(got.diff, /\+\+\+ b\/sub\/x\.ts/);
    assert.match(got.diff, /\+\+\+ b\/sub\/새 파일\.txt/);   // the untracked file as a new-file diff
    assert.doesNotMatch(got.diff, /out\.txt/);
    assert.equal(got.cut, false);
  } finally { done(); }
});
test("a binary file's sizes come with the diff", async () => {
  const { folder, done } = repo();
  try {
    writeFileSync(`${folder}/bin.dat`, Buffer.from([0, 1, 2]));
    sh(folder, "add", "bin.dat");
    sh(folder, "commit", "-q", "-m", "bin");
    writeFileSync(`${folder}/bin.dat`, Buffer.from([0, 1, 2, 3, 4]));
    const got = await readChanges(localRead, folder);
    assert.ok(got.ok); assert.match(got.diff, /Bin 3 -> 5 bytes/);
  } finally { done(); }
});
test("no commit yet: diffed against the empty tree", async () => {
  const { folder, done } = repo(false);
  try {
    sh(folder, "add", "a.txt");
    const got = await readChanges(localRead, folder);
    assert.ok(got.ok); assert.equal(got.status.oid, null); assert.match(got.diff, /\+\+\+ b\/a\.txt/);
  } finally { done(); }
});
test("the diff stops at the byte limit and says so", async () => {
  const { folder, done } = repo();
  try {
    writeFileSync(`${folder}/a.txt`, "a line of text\n".repeat(3500));
    const got = await readChanges(localRead, folder, { limit: 1000 });
    assert.ok(got.ok); assert.equal(got.cut, true); assert.ok(Buffer.byteLength(got.diff) <= 1000);
  } finally { done(); }
});
test("bytes that are not UTF-8 count as git sent them, on this PC and through sh", async () => {
  const { folder, done } = repo();
  try {
    writeFileSync(`${folder}/l1.txt`, "plain\n");
    sh(folder, "add", "l1.txt");
    sh(folder, "commit", "-q", "-m", "l1");
    writeFileSync(`${folder}/l1.txt`, Buffer.from(`${"\xe9".repeat(20)}\n`.repeat(30), "latin1"));   // each byte grows to 3 as U+FFFD
    writeFileSync(`${folder}/u.txt`, "new\n");
    for (const read of noSh ? [localRead] : [localRead, remoteRead(shRun)]) {
      const all = await readChanges(read, folder, { limit: 4000 });   // git sends ~1 KB, ~2.2 KB decoded
      assert.ok(all.ok);
      assert.equal(all.cut, false);
      assert.ok(Buffer.byteLength(all.diff) > 1500);
      assert.match(all.diff, /\+\+\+ b\/u\.txt/);
      const grown = await readChanges(read, folder, { limit: 1500 });   // git's bytes fit, the decoded text does not
      assert.ok(grown.ok);
      assert.equal(grown.cut, true);
      assert.ok(Buffer.byteLength(grown.diff) <= 1500);
      const cut = await readChanges(read, folder, { limit: 300 });
      assert.ok(cut.ok);
      assert.equal(cut.cut, true);
      assert.ok(Buffer.byteLength(cut.diff) <= 300);
      assert.doesNotMatch(cut.diff, /u\.txt/);
    }
  } finally { done(); }
});
test("reads do not take or wait on index.lock", async () => {
  const { folder, done } = subRepo();
  try {
    writeFileSync(`${folder}/.git/index.lock`, "held");
    assert.ok((await readChanges(localRead, folder)).ok);
    assert.equal(readFileSync(`${folder}/.git/index.lock`, "utf8"), "held");
  } finally { done(); }
});
test("no git, not a repository, unreachable", async () => {
  const { top, done } = tmp();
  try {
    assert.deepEqual(await readChanges(async () => ({ code: 127, out: "" }), "/x"), { ok: false, reason: "no_git" });
    assert.deepEqual(await readChanges(localRead, top), { ok: false, reason: "not_repo" });
    assert.deepEqual(await readChanges(async () => undefined, "/x"), { ok: false, reason: "unreachable" });
  } finally { done(); }
});
test("a worktree says how far it is past its base", async () => {
  const { folder, done } = repo();
  try {
    sh(folder, "checkout", "-q", "-b", "task");
    for (const n of [1, 2]) sh(folder, "commit", "-q", "--allow-empty", "-m", `c${n}`);
    const got = await readChanges(localRead, folder, { base: "main" });
    assert.ok(got.ok); assert.equal(got.baseAhead, 2);
  } finally { done(); }
});
test("badge: the folder's entry count; null when unreachable", async () => {
  const { folder, done } = subRepo();
  try {
    assert.equal(await badgeCount(localRead, `${folder}/sub`), 2);
    assert.equal(await badgeCount(async () => undefined, folder), null);
  } finally { done(); }
});
test("the remote line read through sh matches the local read", { skip: noSh }, async () => {
  const { folder, done } = subRepo();
  try {
    const local = await readChanges(localRead, `${folder}/sub`);
    const remote = await readChanges(remoteRead(shRun), `${folder}/sub`);
    assert.ok(local.ok && remote.ok);
    assert.deepEqual([remote.root, remote.sub, remote.status], [local.root, local.sub, local.status]);
    // Raw diffs are not compared: Git Bash rewrites /dev/null to nul for git.exe, which changes the stat line.
    const heads = (d: string) => d.split("\n").filter((l) => l.startsWith("+++ "));
    assert.deepEqual(heads(remote.diff), heads(local.diff));
  } finally { done(); }
});

// ---- writes ----

const git = localHost.git;
/** Another PC played by sh here: the line through `sh -c`, the paths on its stdin. */
const shHost = remoteHost((command, timeoutMs, stdin) => new Promise((resolve) => {
  const child = execFile("sh", ["-c", command], { encoding: "utf8", timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (error, stdout) =>
    resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, output: stdout }));
  child.stdin?.end(stdin ?? "");
}));
const commitFile = (cwd: string, name: string, text: string) => { writeFileSync(`${cwd}/${name}`, text); sh(cwd, "add", name); sh(cwd, "commit", "-q", "-m", name); };
const quiet = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });

/** A bare repository and two clones of it, A and B, on `main`, with no commit yet. */
function withRemotes(): { a: string; b: string; done: () => void } {
  const { top, done } = tmp();
  quiet(top, "init", "-q", "--bare", "-b", "main", "bare.git");
  for (const name of ["a", "b"]) {
    quiet(top, "clone", "-q", `${top}/bare.git`, name);
    for (const [key, value] of [["user.email", "t@example.com"], ["user.name", "T"], ["core.autocrlf", "false"]]) sh(`${top}/${name}`, "config", key!, value!);
  }
  return { a: `${top}/a`, b: `${top}/b`, done };
}

test("commits only the checked files, with their content now", async () => {
  const { folder, done } = repo();
  try {
    commitFile(folder, "b.txt", "b\n");
    commitFile(folder, "c.txt", "c\n");
    writeFileSync(`${folder}/a.txt`, "staged");
    sh(folder, "add", "a.txt");
    writeFileSync(`${folder}/a.txt`, "now");
    writeFileSync(`${folder}/b.txt`, "b2");
    sh(folder, "add", "b.txt");
    writeFileSync(`${folder}/c.txt`, "c2");
    const got = await commitChanges(localRead, git, { folder, message: "m", checked: ["a.txt"] });
    assert.deepEqual(got, { ok: true });
    assert.equal(sh(folder, "show", "HEAD:a.txt"), "now");
    assert.equal(sh(folder, "show", "--name-only", "--format=", "HEAD"), "a.txt");
    assert.equal(sh(folder, "diff", "--cached", "--name-only"), "b.txt");   // the outside stage stays
  } finally { done(); }
});
test("전부 커밋 leaves out .env and id_rsa, and everything outside the folder", async () => {
  const { folder: top, done } = repo();
  try {
    mkdirSync(`${top}/sub`);
    for (const name of ["x.ts", ".env", "id_rsa"]) writeFileSync(`${top}/sub/${name}`, name);
    writeFileSync(`${top}/a.txt`, "changed outside");
    assert.deepEqual(await commitChanges(localRead, git, { folder: `${top}/sub`, message: "m", checked: [] }), { ok: true });
    assert.equal(sh(top, "show", "--name-only", "--format=", "HEAD"), "sub/x.ts");
  } finally { done(); }
});
test("a checked path outside the folder is never committed", async () => {
  const { folder: top, done } = repo();
  try {
    mkdirSync(`${top}/sub`);
    writeFileSync(`${top}/sub/x.ts`, "x");
    writeFileSync(`${top}/out.txt`, "o");
    assert.deepEqual(await commitChanges(localRead, git, { folder: `${top}/sub`, message: "m", checked: ["out.txt"] }), { ok: false, reason: "nothing" });
  } finally { done(); }
});
test("bracket names are literal paths", async () => {
  const { folder, done } = repo();
  try {
    for (const dir of ["app/[id]", "app/i"]) { mkdirSync(`${folder}/${dir}`, { recursive: true }); writeFileSync(`${folder}/${dir}/page.tsx`, "1"); }
    sh(folder, "add", "app");
    sh(folder, "commit", "-q", "-m", "app");
    for (const dir of ["app/[id]", "app/i"]) writeFileSync(`${folder}/${dir}/page.tsx`, "2");
    assert.deepEqual(await commitChanges(localRead, git, { folder, message: "m", checked: ["app/[id]/page.tsx"] }), { ok: true });
    assert.equal(sh(folder, "show", "--name-only", "--format=", "HEAD"), "app/[id]/page.tsx");
    writeFileSync(`${folder}/app/[id]/page.tsx`, "3");
    assert.deepEqual(await discardFile(localRead, git, { folder, path: "app/[id]/page.tsx" }), { ok: true });
    assert.equal(readFileSync(`${folder}/app/[id]/page.tsx`, "utf8"), "2");
    assert.equal(readFileSync(`${folder}/app/i/page.tsx`, "utf8"), "2");   // a glob would have taken it back to "1"
  } finally { done(); }
});
test("a staged rename commits both its paths, an unstaged deletion goes too", async () => {
  const { folder, done } = repo();
  try {
    commitFile(folder, "b.txt", "b\n");
    rmSync(`${folder}/b.txt`);
    sh(folder, "mv", "a.txt", "z.txt");
    assert.deepEqual(await commitChanges(localRead, git, { folder, message: "m", checked: [] }), { ok: true });
    assert.equal(sh(folder, "show", "--name-status", "--format=", "HEAD"), "D\tb.txt\nR100\ta.txt\tz.txt");
  } finally { done(); }
});
test("a commit stopped at its time limit is a hook, never auth", async () => {
  const { folder, done } = repo();
  try {
    writeFileSync(`${folder}/a.txt`, "two\n");
    const slow: typeof git = (cwd, args, options) => (args.includes("commit") ? Promise.resolve({ code: 1, out: "", timedOut: true }) : git(cwd, args, options));
    const got = await commitChanges(localRead, slow, { folder, message: "m", checked: [] });
    assert.ok(!got.ok && got.reason === "hook" && /limit/.test(got.detail ?? ""), JSON.stringify(got));
  } finally { done(); }
});
test("no user.email: blocked, and no stand-in author", async () => {
  const { folder, done } = repo();
  const saved = { global: process.env.GIT_CONFIG_GLOBAL, nosystem: process.env.GIT_CONFIG_NOSYSTEM };
  try {
    writeFileSync(`${folder}/../empty.gitconfig`, "");
    process.env.GIT_CONFIG_GLOBAL = `${folder}/../empty.gitconfig`;
    process.env.GIT_CONFIG_NOSYSTEM = "1";
    sh(folder, "config", "--unset", "user.email");
    sh(folder, "config", "--unset", "user.name");
    writeFileSync(`${folder}/a.txt`, "two\n");
    const before = sh(folder, "rev-list", "--count", "HEAD");
    assert.deepEqual(await commitChanges(localRead, git, { folder, message: "m", checked: [] }), { ok: false, reason: "no_email" });
    assert.equal(sh(folder, "rev-list", "--count", "HEAD"), before);
    assert.doesNotMatch(sh(folder, "log", "--format=%an %ae"), /Lepons|lepons@localhost/);
  } finally {
    for (const [key, value] of [["GIT_CONFIG_GLOBAL", saved.global], ["GIT_CONFIG_NOSYSTEM", saved.nosystem]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    done();
  }
});
test("a failing pre-commit hook comes back as hook, with its output", async () => {
  const { folder, done } = repo();
  try {
    writeFileSync(`${folder}/.git/hooks/pre-commit`, "#!/bin/sh\necho no-way\nexit 1\n", { mode: 0o755 });
    writeFileSync(`${folder}/a.txt`, "two\n");
    const got = await commitChanges(localRead, git, { folder, message: "m", checked: [] });
    assert.ok(!got.ok && got.reason === "hook" && got.detail?.includes("no-way"), JSON.stringify(got));
  } finally { done(); }
});
test("a commit a hook stops takes back out of the index what it added (a .env a secret scanner caught), and only that", async () => {
  const { folder, done } = repo();
  try {
    writeFileSync(`${folder}/.env`, "KEY=secret\n");
    writeFileSync(`${folder}/b.txt`, "b\n");
    sh(folder, "add", "b.txt");   // staged before the call: stays staged
    writeFileSync(`${folder}/.git/hooks/pre-commit`, "#!/bin/sh\necho gitleaks: leak found\nexit 1\n", { mode: 0o755 });
    const got = await commitChanges(localRead, git, { folder, message: "m", checked: [".env", "b.txt"] });
    assert.equal((got as { reason: string }).reason, "hook", JSON.stringify(got));
    assert.equal(sh(folder, "status", "--porcelain", "--untracked-files=all"), "A  b.txt\n?? .env");
  } finally { done(); }
});
test("a commit stopped at its time limit takes its additions back out too", async () => {
  const { folder, done } = repo(false);
  try {
    writeFileSync(`${folder}/.env`, "KEY=secret\n");
    const slow: typeof git = (cwd, args, options) => (args.includes("commit") ? Promise.resolve({ code: 1, out: "", timedOut: true }) : git(cwd, args, options));
    const got = await commitChanges(localRead, slow, { folder, message: "m", checked: [".env", "a.txt"] });
    assert.equal((got as { reason: string }).reason, "hook", JSON.stringify(got));
    assert.equal(sh(folder, "status", "--porcelain", "--untracked-files=all"), "?? .env\n?? a.txt");   // no commit yet: reset still works
  } finally { done(); }
});
test("a hook's words that look like push or pull failures stay a hook", async () => {
  for (const said of ["Permission denied (publickey).", " ! [rejected] main -> main (fetch first)"]) {
    const { folder, done } = repo();
    try {
      writeFileSync(`${folder}/.git/hooks/pre-commit`, `#!/bin/sh\necho '${said}'\nexit 1\n`, { mode: 0o755 });
      writeFileSync(`${folder}/a.txt`, "two\n");
      const got = await commitChanges(localRead, git, { folder, message: "m", checked: [] });
      assert.equal((got as { reason: string }).reason, "hook", said);
    } finally { done(); }
  }
});
test("hooks get git's usual globs and the user's locale; the panel's own paths stay literal", async () => {
  const { folder, done } = repo();
  try {
    for (const name of ["[x].txt", "x.txt"]) writeFileSync(`${folder}/${name}`, name);
    writeFileSync(`${folder}/a.txt`, "two\n");
    writeFileSync(`${folder}/.git/hooks/pre-commit`,
      "#!/bin/sh\n[ \"$LC_ALL\" = C ] && { echo lc-all-c; exit 1; }\n[ -n \"$(git diff --cached --name-only -- '*.txt')\" ] || { echo glob-empty; exit 1; }\nexit 0\n", { mode: 0o755 });
    const got = await commitChanges(localRead, git, { folder, message: "m", checked: ["[x].txt", "a.txt"] });
    assert.deepEqual(got, { ok: true });
    assert.equal(sh(folder, "show", "--name-only", "--format=", "HEAD"), "[x].txt\na.txt");
    assert.equal(sh(folder, "status", "--porcelain"), "?? x.txt");   // a glob would have added it too
  } finally { done(); }
});
test("a git too old for --pathspec-from-file says so, never a hook", async () => {
  const { folder, done } = repo();
  try {
    writeFileSync(`${folder}/a.txt`, "two\n");
    const old: typeof git = (cwd, args, options) => (args.includes("commit")
      ? Promise.resolve({ code: 129, out: "error: unknown option `pathspec-from-file=-'\nusage: git commit [<options>] [--] <pathspec>..." })
      : git(cwd, args, options));
    const got = await commitChanges(localRead, old, { folder, message: "m", checked: [] });
    assert.equal((got as { reason: string }).reason, "old_git", JSON.stringify(got));
  } finally { done(); }
});
test("index.lock held: locked", async () => {
  const { folder, done } = repo();
  try {
    writeFileSync(`${folder}/a.txt`, "two\n");
    writeFileSync(`${folder}/.git/index.lock`, "held");
    const got = await commitChanges(localRead, git, { folder, message: "m", checked: [] });
    assert.equal((got as { reason: string }).reason, "locked");
  } finally { done(); }
});
test("discard: a tracked file comes back, the others stay", async () => {
  const { folder, done } = repo();
  try {
    commitFile(folder, "b.txt", "b\n");
    writeFileSync(`${folder}/a.txt`, "a2");
    writeFileSync(`${folder}/b.txt`, "b2");
    assert.deepEqual(await discardFile(localRead, git, { folder, path: "a.txt" }), { ok: true });
    assert.equal(readFileSync(`${folder}/a.txt`, "utf8"), "one\n");
    assert.equal(readFileSync(`${folder}/b.txt`, "utf8"), "b2");
    assert.deepEqual(await discardFile(localRead, git, { folder, path: "nope.txt" }), { ok: false, reason: "nothing" });
  } finally { done(); }
});
test("discard of a new file in a subfolder goes to the trash at root/sub/new", async () => {
  const { folder: top, done } = repo();
  try {
    mkdirSync(`${top}/sub`);
    writeFileSync(`${top}/sub/new.txt`, "n");
    const trashed: string[] = [];
    assert.deepEqual(await discardFile(localRead, git, { folder: `${top}/sub`, path: "sub/new.txt", trash: async (p) => { trashed.push(p); } }), { ok: true });
    assert.deepEqual(trashed, [`${top}/sub/new.txt`]);
    const refused = await discardFile(localRead, git, { folder: `${top}/sub`, path: "sub/new.txt", trash: async () => { throw new Error("no trash here"); } });
    assert.deepEqual(refused, { ok: false, reason: "failed", detail: "Error: no trash here" });
  } finally { done(); }
});
test("discard of a staged new file that changed again: out of the index and gone", async () => {
  const { folder, done } = repo();
  try {
    writeFileSync(`${folder}/n.txt`, "n");
    sh(folder, "add", "n.txt");
    writeFileSync(`${folder}/n.txt`, "n2");   // AM: index differs from both the file and HEAD
    assert.deepEqual(await discardFile(localRead, git, { folder, path: "n.txt" }), { ok: true });
    assert.equal(existsSync(`${folder}/n.txt`), false);
    assert.equal(sh(folder, "status", "--porcelain"), "");
  } finally { done(); }
});
test("discard of a staged rename brings the old name back and removes the new", async () => {
  const { folder, done } = repo();
  try {
    sh(folder, "mv", "a.txt", "z.txt");
    writeFileSync(`${folder}/z.txt`, "changed after the move");
    assert.deepEqual(await discardFile(localRead, git, { folder, path: "z.txt" }), { ok: true });
    assert.equal(readFileSync(`${folder}/a.txt`, "utf8"), "one\n");
    assert.equal(existsSync(`${folder}/z.txt`), false);
    assert.equal(sh(folder, "status", "--porcelain"), "");
  } finally { done(); }
});
test("a failing hook leaves a partial stage made outside the panel as it was", async () => {
  const { folder, done } = repo();
  try {
    writeFileSync(`${folder}/a.txt`, "staged");
    sh(folder, "add", "a.txt");
    writeFileSync(`${folder}/a.txt`, "now");
    writeFileSync(`${folder}/.git/hooks/pre-commit`, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    assert.equal((await commitChanges(localRead, git, { folder, message: "m", checked: ["a.txt"] }) as { reason: string }).reason, "hook");
    assert.equal(sh(folder, "show", ":a.txt"), "staged");
  } finally { done(); }
});
test("a partial commit during a merge is failed, not hook", async () => {
  const { folder, done } = repo();
  try {
    sh(folder, "checkout", "-q", "-b", "other");
    commitFile(folder, "b.txt", "b\n");
    sh(folder, "checkout", "-q", "main");
    quiet(folder, "merge", "-q", "--no-ff", "--no-commit", "other");
    writeFileSync(`${folder}/a.txt`, "two\n");
    const got = await commitChanges(localRead, git, { folder, message: "m", checked: [] });
    assert.equal((got as { reason: string }).reason, "failed", JSON.stringify(got));
  } finally { done(); }
});
test("discard refuses a path listed twice: its edit is never overwritten", async () => {
  const { folder, done } = repo();
  try {
    sh(folder, "rm", "-q", "--cached", "a.txt");
    writeFileSync(`${folder}/a.txt`, "edited");   // "1 D. a.txt" and "? a.txt"
    assert.equal((await discardFile(localRead, git, { folder, path: "a.txt" }) as { reason: string }).reason, "failed");
    assert.equal(readFileSync(`${folder}/a.txt`, "utf8"), "edited");
  } finally { done(); }
});
test("discard of a rename refuses when a new file sits at its old name", async () => {
  const { folder, done } = repo();
  try {
    sh(folder, "mv", "a.txt", "z.txt");
    writeFileSync(`${folder}/a.txt`, "a new file");
    assert.equal((await discardFile(localRead, git, { folder, path: "z.txt" }) as { reason: string }).reason, "failed");
    assert.equal(readFileSync(`${folder}/a.txt`, "utf8"), "a new file");
    assert.equal(existsSync(`${folder}/z.txt`), true);
  } finally { done(); }
});
test("discard refuses an untracked folder entry (a nested repository)", async () => {
  const { folder, done } = repo();
  try {
    quiet(folder, "init", "-q", "nested");
    writeFileSync(`${folder}/nested/n.txt`, "n");
    assert.equal((await discardFile(localRead, git, { folder, path: "nested/" }) as { reason: string }).reason, "failed");
    assert.equal(existsSync(`${folder}/nested/n.txt`), true);
  } finally { done(); }
});
test("discard of a rename whose new file is gone (RD) still brings the old name back", async () => {
  const { folder, done } = repo();
  try {
    sh(folder, "mv", "a.txt", "z.txt");
    rmSync(`${folder}/z.txt`);
    const trash = async (p: string) => { if (!existsSync(p)) throw new Error(`no ${p}`); rmSync(p); };   // as shell.trashItem
    assert.deepEqual(await discardFile(localRead, git, { folder, path: "z.txt", trash }), { ok: true });
    assert.equal(readFileSync(`${folder}/a.txt`, "utf8"), "one\n");
    assert.equal(sh(folder, "status", "--porcelain"), "");
  } finally { done(); }
});
test("discard of a conflict is refused", async () => {
  const { folder, done } = repo();
  try {
    sh(folder, "checkout", "-q", "-b", "other");
    commitFile(folder, "a.txt", "theirs\n");
    sh(folder, "checkout", "-q", "main");
    commitFile(folder, "a.txt", "ours\n");
    spawnSync("git", ["merge", "-q", "other"], { cwd: folder });
    assert.equal((await discardFile(localRead, git, { folder, path: "a.txt" }) as { reason: string }).reason, "failed");
  } finally { done(); }
});
test("remote discard cleans only that file: -n.txt with a space and Korean", { skip: noSh }, async () => {
  const { folder, done } = repo();
  try {
    for (const name of ["-n.txt", "한 글.txt", "keep.txt"]) writeFileSync(`${folder}/${name}`, name);
    assert.deepEqual(await discardFile(remoteRead(shRun), shHost.git, { folder, path: "-n.txt" }), { ok: true });
    assert.deepEqual(readdirSync(folder).filter((n) => n.endsWith(".txt")).sort(), ["a.txt", "keep.txt", "한 글.txt"]);
  } finally { done(); }
});
test("remote commit stores the message verbatim", { skip: noSh }, async () => {
  const { folder, done } = repo();
  try {
    writeFileSync(`${folder}/a.txt`, "two\n");
    writeFileSync(`${folder}/새 파일.txt`, "new\n");
    const message = `it's "fine" $(touch pwned) \`touch pwned2\`\nsecond line`;
    assert.deepEqual(await commitChanges(remoteRead(shRun), shHost.git, { folder, message, checked: [] }), { ok: true });
    assert.equal(sh(folder, "log", "-1", "--format=%B").trim(), message);
    assert.equal(sh(folder, "-c", "core.quotePath=false", "show", "--name-only", "--format=", "HEAD"), "a.txt\n새 파일.txt");
    assert.equal(existsSync(`${folder}/pwned`) || existsSync(`${folder}/pwned2`), false);
  } finally { done(); }
});
test("push, rejected, pull, diverged", async () => {
  const { a, b, done } = withRemotes();
  try {
    commitFile(a, "a.txt", "1");
    assert.deepEqual(await pushChanges(git, { folder: a }), { ok: true });   // no upstream yet: push -u origin main
    assert.equal(sh(a, "rev-parse", "--abbrev-ref", "@{u}"), "origin/main");
    quiet(b, "pull", "-q", "origin", "main");
    commitFile(b, "b.txt", "2");
    quiet(b, "push", "-q", "origin", "main");
    assert.deepEqual(await pullChanges(git, { folder: a }), { ok: true });
    assert.equal(readFileSync(`${a}/b.txt`, "utf8"), "2");
    commitFile(b, "b.txt", "3");
    quiet(b, "push", "-q", "origin", "main");
    commitFile(a, "c.txt", "4");
    assert.equal((await pushChanges(git, { folder: a }) as { reason: string }).reason, "rejected");
    assert.equal((await pullChanges(git, { folder: a }) as { reason: string }).reason, "not_ff");
  } finally { done(); }
});
test("pull over uncommitted work on the same file: would_overwrite", async () => {
  const { a, b, done } = withRemotes();
  try {
    commitFile(a, "a.txt", "1");
    quiet(a, "push", "-q", "-u", "origin", "main");
    quiet(b, "pull", "-q", "origin", "main");
    commitFile(b, "a.txt", "2");
    quiet(b, "push", "-q", "origin", "main");
    writeFileSync(`${a}/a.txt`, "mine");
    assert.equal((await pullChanges(git, { folder: a }) as { reason: string }).reason, "would_overwrite");
    assert.equal(readFileSync(`${a}/a.txt`, "utf8"), "mine");
  } finally { done(); }
});
test("no origin; detached HEAD", async () => {
  const { folder, done } = repo();
  try {
    assert.equal((await pushChanges(git, { folder }) as { reason: string }).reason, "no_origin");
    sh(folder, "checkout", "-q", "--detach");
    assert.equal((await pushChanges(git, { folder }) as { reason: string }).reason, "detached");
  } finally { done(); }
});
test("a remote that wants a login fails fast, as auth", async () => {
  const { folder, done } = repo();
  const server = createServer((_req, res) => { res.writeHead(401, { "WWW-Authenticate": 'Basic realm="r"' }); res.end(); });
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    sh(folder, "remote", "add", "origin", `http://127.0.0.1:${(server.address() as AddressInfo).port}/r.git`);
    sh(folder, "config", "credential.helper", "");
    const started = Date.now();
    const got = await pushChanges(git, { folder });
    assert.equal((got as { reason: string }).reason, "auth", JSON.stringify(got));
    assert.ok(Date.now() - started < 20_000);
  } finally { server.closeAllConnections(); server.close(); done(); }
});
test("fetchOnce: true with a reachable origin, false without", async () => {
  const { a, done } = withRemotes();
  const { folder, done: done2 } = repo();
  try {
    commitFile(a, "a.txt", "1");
    quiet(a, "push", "-q", "-u", "origin", "main");
    assert.equal(await fetchOnce(git, a), true);
    sh(folder, "remote", "add", "origin", `${folder}/missing.git`);   // with no remote at all git fetch exits 0; the tab only fetches with an upstream
    assert.equal(await fetchOnce(git, folder), false);
  } finally { done(); done2(); }
});

test("the draft's diff is what would be committed: no secrets, no unchecked files", async () => {
  const { folder, done } = repo();
  try {
    commitFile(folder, "b.txt", "b\n");
    writeFileSync(`${folder}/a.txt`, "one\ntwo\n");
    writeFileSync(`${folder}/b.txt`, "b2\n");
    writeFileSync(`${folder}/.env`, "SECRET=1\n");
    writeFileSync(`${folder}/n.txt`, "new\n");
    quiet(folder, "init", "-q", "nested");   // listed as "nested/": a folder entry, never in a draft
    const all = (await draftSet(localRead, folder, []))!;
    assert.deepEqual([all.tracked, all.untracked], [["a.txt", "b.txt"], ["n.txt"]]);
    const text = await draftInput(localRead, all);
    assert.match(text, /\+\+\+ b\/a\.txt/); assert.match(text, /\+\+\+ b\/n\.txt/); assert.doesNotMatch(text, /SECRET/);
    assert.deepEqual((await draftSet(localRead, folder, ["b.txt"]))!.tracked, ["b.txt"]);
    assert.equal(await draftSet(localRead, folder, [".env", "nested/"]), undefined);   // checked or not, a secret stays out
    assert.ok(Buffer.byteLength(await draftInput(localRead, all, 100)) <= 100);
  } finally { done(); }
});
test("a renamed .env never reaches the draft, checked or not", async () => {
  const { folder, done } = repo();
  try {
    commitFile(folder, ".env", "SECRET=hunter2\n");
    sh(folder, "mv", ".env", "env.bak");
    writeFileSync(`${folder}/a.txt`, "one\ntwo\n");
    for (const checked of [[], ["env.bak"]]) {
      const set = (await draftSet(localRead, folder, checked));
      const text = set === undefined ? "" : await draftInput(localRead, set);
      assert.doesNotMatch(text, /hunter2/, JSON.stringify(checked));
    }
  } finally { done(); }
});
test("the remote draft line: quoted paths, cut on that PC, claude in a temp folder with no session kept", () => {
  const line = draftLine({ root: "/r q", base: "HEAD", tracked: ["a b.ts"], untracked: ["it's.txt"] }, draftPrompt("en"));
  for (const part of [`cd '/r q' &&`, `'a b.ts'`, `'/dev/null' 'it'\\''s.txt'`, "| head -c 200000 |", `(cd "\${TMPDIR:-/tmp}" && printf '@draft\\n' && claude -p`,
    `--tools ""`, "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands", "--system-prompt 'Write a git commit"]) assert.ok(line.includes(part), part);
});
test("only what follows the marker printed before claude is the draft; no marker, claude never ran", () => {
  assert.equal(afterDraftMark("profile says hi\n@draft\nfix: x\n"), "fix: x\n");
  assert.equal(afterDraftMark("motd\r\n@draft\r\nfix: y"), "fix: y");
  assert.equal(afterDraftMark("cd: no such file\n"), undefined);
});
test("the remote draft line stops adding tracked paths past about 64 KB", () => {
  const tracked = Array.from({ length: 2000 }, (_, i) => `${"d".repeat(60)}/${i}.ts`);
  const line = draftLine({ root: "/r", base: "HEAD", tracked, untracked: [] }, draftPrompt("en"));
  assert.ok(line.length < 70 * 1024, String(line.length));
  assert.ok(line.includes(`'${tracked[0]}'`) && !line.includes(`'${tracked[1999]}'`));
});
test("the remote draft line's diff, read through sh, matches the local input", { skip: noSh }, async () => {
  const { folder, done } = repo();
  try {
    writeFileSync(`${folder}/a.txt`, "one\ntwo\n");
    writeFileSync(`${folder}/n q.txt`, "new\n");
    const set = (await draftSet(localRead, folder, []))!;
    const line = draftLine(set, draftPrompt("en")).replace(/ \| \(cd "\$\{TMPDIR.*$/, "");   // stop before claude
    assert.equal(await shRun(line), await draftInput(localRead, set));
  } finally { done(); }
});
test("the draft prompt asks for the app's language, with nothing a command line would read", () => {
  for (const [locale, language] of [["ko", "Korean"], ["en", "English"], ["zh", "Simplified Chinese"]] as const) {
    const prompt = draftPrompt(locale);
    assert.match(prompt, new RegExp(`commit message in ${language}`), locale);
    assert.doesNotMatch(prompt, /["$`\\!]/, locale);   // rides askHaiku's "..." and draftLine's '...'; ! is history in an interactive bash
    assert.ok(draftLine({ root: "/r", base: "HEAD", tracked: ["a"], untracked: [] }, prompt).includes(`--system-prompt '${prompt}'`), locale);
  }
});

/** GIT_CONFIG_GLOBAL at a temp file for `work`, the system config off; both put back after. */
async function withGlobal(work: (global: string) => Promise<void>): Promise<void> {
  const { top, done } = tmp();
  const saved = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
  try {
    writeFileSync(`${top}/global.gitconfig`, "");
    process.env.GIT_CONFIG_GLOBAL = `${top}/global.gitconfig`;
    process.env.GIT_CONFIG_NOSYSTEM = "1";
    await work(`${top}/global.gitconfig`);
  } finally {
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    done();
  }
}
test("the author is the folder's effective user.name and user.email; unset reads empty", async () => {
  const { folder, done } = repo();
  try {
    await withGlobal(async (global) => {
      writeFileSync(global, "[user]\n\tname = Global G\n\temail = g@example.com\n");
      assert.deepEqual(await readAuthor(localRead, folder), { name: "T", email: "t@example.com" }, "the repository's own wins");
      sh(folder, "config", "--unset", "user.email");
      assert.deepEqual(await readAuthor(localRead, folder), { name: "T", email: "g@example.com" });
      sh(folder, "config", "--unset", "user.name");
      writeFileSync(global, "");
      assert.deepEqual(await readAuthor(localRead, folder), { name: "", email: "" });
    });
    assert.equal(await readAuthor(async () => undefined, folder), null, "not reached");
  } finally { done(); }
});
test("saving the author writes --global, and a bad one writes nothing", async () => {
  const { folder, done } = repo();
  try {
    await withGlobal(async (global) => {
      assert.deepEqual(await setAuthor(git, { folder, name: "Kim Lee", email: "kim@example.com" }), { ok: true });
      assert.match(readFileSync(global, "utf8"), /name = Kim Lee[\s\S]*email = kim@example.com/);
      for (const [name, email] of [["", "a@b"], [" ", "a@b"], ["A", "ab"], ["A\nB", "a@b"], ["A", "a@b\r"]]) {
        assert.equal((await setAuthor(git, { folder, name: name!, email: email! })).ok, false, JSON.stringify([name, email]));
      }
      assert.match(readFileSync(global, "utf8"), /name = Kim Lee/);
      assert.deepEqual(await setAuthor(git, { folder, name: "-n", email: "-e@x" }), { ok: true }, "a leading dash is a value, not an option");
      assert.match(readFileSync(global, "utf8"), /name = -n[\s\S]*email = -e@x/);
    });
  } finally { done(); }
});
test("remote author: read and saved through sh, quotes and $() kept as text", { skip: noSh }, async () => {
  const { folder, done } = repo();
  try {
    await withGlobal(async () => {
      sh(folder, "config", "--unset", "user.name");
      sh(folder, "config", "--unset", "user.email");
      const name = `O'Brien "x" $(touch pwned) \`touch pwned2\``;
      assert.deepEqual(await setAuthor(shHost.git, { folder, name, email: "o@example.com" }), { ok: true });
      assert.deepEqual(await readAuthor(remoteRead(shRun), folder), { name, email: "o@example.com" });
      assert.equal(existsSync(`${folder}/pwned`) || existsSync(`${folder}/pwned2`), false);
    });
  } finally { done(); }
});
test("cleanDraft strips fences and outer blank space", () => {
  assert.equal(cleanDraft("\n```\nfix: x\n\nbody\n```\n"), "fix: x\n\nbody");
  assert.equal(cleanDraft("Here is the message:\n\n```text\nfix: y\n```\n"), "fix: y");
  assert.equal(cleanDraft("  fix: z\n"), "fix: z");
});

// ---- branches and worktrees ----

const reason = (d: unknown) => (d as { reason: string }).reason;
const commit = (cwd: string, message: string) => sh(cwd, "commit", "-q", "--allow-empty", "-m", message);

/** main with one commit; feature at main (merged); wip one past main (not merged); lepons/x checked out in <tmp>/wt. */
function branchRepo(): { folder: string; wt: string; done: () => void } {
  const { folder, done } = repo();
  const wt = `${folder.slice(0, folder.lastIndexOf("/"))}/wt`;
  sh(folder, "branch", "feature");
  sh(folder, "checkout", "-q", "-b", "wip");
  commitFile(folder, "w.txt", "w\n");
  sh(folder, "checkout", "-q", "main");
  quiet(folder, "worktree", "add", "-q", "-b", "lepons/x", wt, "main");
  return { folder, wt, done };
}

test("branch lines: current first, then git's order; track, gone, worktree, the cap", () => {
  const line = (...f: string[]) => f.join("\0");
  const refs = [line("wt", " ", "", "", "300", "/w/wt"), line("lost", " ", "origin/lost", "gone", "200", ""),
    line("main", "*", "origin/main", "ahead 2, behind 1", "150", "/r"), line("old", " ", "", "", "100", "")].join("\n") + "\n";
  const { branches, more } = parseBranches(refs, ["main", "old"]);
  assert.deepEqual(branches.map((b) => b.name), ["main", "wt", "lost", "old"]);
  assert.equal(more, 0);
  assert.deepEqual(branches[0], { name: "main", current: true, upstream: "origin/main", ahead: 2, behind: 1, time: 150, merged: true });   // its own work tree is not "used by a worktree"
  assert.deepEqual([branches[1]!.worktree, branches[1]!.merged], ["/w/wt", false]);
  assert.deepEqual([branches[2]!.gone, branches[2]!.ahead], [true, undefined]);
  assert.deepEqual(parseBranches(refs, [], 2).branches.map((b) => b.name), ["main", "wt"]);
  assert.equal(parseBranches(refs, [], 2).more, 2);
});
test("old git: branch lines without the worktree field, worktree blocks without prunable", () => {
  const { branches } = parseBranches(`${["main", "*", "", "", "150"].join("\0")}\n${["wt", " ", "", "", "100"].join("\0")}\n`, []);
  assert.deepEqual(branches.map((b) => [b.name, b.current, b.worktree]), [["main", true, undefined], ["wt", false, undefined]]);
  assert.deepEqual(parseWorktrees("worktree /r\nHEAD a1\nbranch refs/heads/main\n\nworktree /w/gone\nHEAD c3\ndetached\n", "/r").map((w) => w.prunable), [false, false]);
});
test("worktree list: this folder's own marked; detached and prunable read", () => {
  const text = ["worktree /r", "HEAD a1", "branch refs/heads/main", "", "worktree /w/one", "HEAD b2", "branch refs/heads/lepons/one", "",
    "worktree /w/gone", "HEAD c3", "detached", "prunable gitdir file points to non-existent location", ""].join("\n");
  assert.deepEqual(parseWorktrees(text, "/r"), [
    { path: "/r", branch: "main", current: true, prunable: false },
    { path: "/w/one", branch: "lepons/one", current: false, prunable: false },
    { path: "/w/gone", branch: null, current: false, prunable: true }]);
});
test("readBranches: merged or not, a worktree's branch, the current one", async () => {
  const { folder, wt, done } = branchRepo();
  try {
    const got = await readBranches(localRead, folder);
    assert.ok(got.ok);
    const by = Object.fromEntries(got.branches.map((b) => [b.name, b]));
    assert.deepEqual([by.main!.current, by.feature!.merged, by.wip!.merged, by["lepons/x"]!.merged], [true, true, false, true]);
    assert.ok(same(by["lepons/x"]!.worktree!, wt));
    assert.equal(by.main!.worktree, undefined);
    assert.deepEqual([got.detached, got.orphan, got.more], [false, false, 0]);
  } finally { done(); }
});
test("readBranches on a git without %(worktreepath): the list, without worktree marks", async () => {
  const { folder, done } = branchRepo();
  try {
    const old: GitRead = (cwd, args, limit) => (args.some((a) => a.includes("worktreepath")) ? Promise.resolve({ code: 128, out: "" }) : localRead(cwd, args, limit));
    const got = await readBranches(old, folder);
    assert.ok(got.ok);
    assert.deepEqual(got.branches.map((b) => b.name).sort(), ["feature", "lepons/x", "main", "wip"]);
    assert.ok(got.branches.every((b) => b.worktree === undefined));
    assert.ok(BRANCH_FORMAT.endsWith("%(worktreepath)"));
  } finally { done(); }
});
test("detached HEAD is an orphan only when no branch holds the commit", async () => {
  const { folder, done } = branchRepo();
  try {
    sh(folder, "checkout", "-q", "--detach");
    const a = await readBranches(localRead, folder); assert.ok(a.ok); assert.deepEqual([a.detached, a.orphan], [true, false]);
    commit(folder, "loose");
    const b = await readBranches(localRead, folder); assert.ok(b.ok); assert.deepEqual([b.detached, b.orphan], [true, true]);
  } finally { done(); }
});
test("readBranches: no git, not a repository, unreachable", async () => {
  const { top, done } = tmp();
  try {
    assert.deepEqual(await readBranches(async () => ({ code: 127, out: "" }), "/x"), { ok: false, reason: "no_git" });
    assert.deepEqual(await readBranches(localRead, top), { ok: false, reason: "not_repo" });
    assert.deepEqual(await readBranches(async () => undefined, "/x"), { ok: false, reason: "unreachable" });
  } finally { done(); }
});
test("readWorktrees: own one current; a deleted folder is prunable; null when unreached", async () => {
  const { folder, wt, done } = branchRepo();
  try {
    assert.deepEqual((await readWorktrees(localRead, folder))!.map((w) => [w.current, w.branch, w.prunable]), [[true, "main", false], [false, "lepons/x", false]]);
    rmSync(wt, { recursive: true, force: true });
    assert.equal((await readWorktrees(localRead, folder))!.at(-1)!.prunable, true);
    assert.equal(await readWorktrees(async () => undefined, folder), null);
  } finally { done(); }
});
test("pendingWork runs on the read path through readAsGit", async () => {
  const { wt, done } = branchRepo();
  try {
    commitFile(wt, "c.txt", "c\n");
    writeFileSync(`${wt}/a.txt`, "changed");
    assert.deepEqual(await pendingWork(readAsGit(localRead), wt, "main"), { commits: 1, files: 1 });
    assert.equal((await readAsGit(async () => undefined)("/x", ["status"])).code, -1);
  } finally { done(); }
});
test("switch is refused over a tracked change, and HEAD stays", async () => {
  const { folder, done } = branchRepo();
  try {
    writeFileSync(`${folder}/a.txt`, "edit");
    assert.deepEqual(await switchBranch(localRead, git, { folder, branch: "feature" }), { ok: false, reason: "dirty" });
    assert.equal(sh(folder, "symbolic-ref", "--short", "HEAD"), "main");
    assert.equal(readFileSync(`${folder}/a.txt`, "utf8"), "edit");
  } finally { done(); }
});
test("an untracked file does not block a switch, as git allows; one the branch has committed is never overwritten", async () => {
  const { folder, done } = branchRepo();
  try {
    writeFileSync(`${folder}/n.txt`, "new");
    assert.deepEqual(await switchBranch(localRead, git, { folder, branch: "feature" }), { ok: true });
    assert.equal(readFileSync(`${folder}/n.txt`, "utf8"), "new");
    sh(folder, "checkout", "-q", "main");
    sh(folder, "checkout", "-q", "feature"); rmSync(`${folder}/n.txt`); commitFile(folder, "n.txt", "theirs"); sh(folder, "checkout", "-q", "main");
    writeFileSync(`${folder}/n.txt`, "mine");
    assert.equal(reason(await switchBranch(localRead, git, { folder, branch: "feature" })), "ignored");
    assert.equal(readFileSync(`${folder}/n.txt`, "utf8"), "mine");
    assert.equal(sh(folder, "symbolic-ref", "--short", "HEAD"), "main");
  } finally { done(); }
});
test("a subfolder's switch sees changes anywhere in the repository", async () => {
  const { folder: top, done } = repo();
  try {
    mkdirSync(`${top}/sub`);
    commitFile(top, "sub/x.ts", "x\n");
    sh(top, "branch", "feature");
    writeFileSync(`${top}/a.txt`, "changed outside sub");
    assert.equal(reason(await switchBranch(localRead, git, { folder: `${top}/sub`, branch: "feature" })), "dirty");
  } finally { done(); }
});
test("switch refuses a worktree's branch, an orphan commit and anything not a local branch", async () => {
  const { folder, done } = branchRepo();
  const { a, b, done: done2 } = withRemotes();
  try {
    assert.equal(reason(await switchBranch(localRead, git, { folder, branch: "lepons/x" })), "in_worktree");
    for (const branch of ["-f", "nope", "origin/main"]) assert.equal(reason(await switchBranch(localRead, git, { folder, branch })), "bad_name", branch);
    commitFile(a, "a.txt", "1");
    quiet(a, "push", "-q", "-u", "origin", "main");
    quiet(a, "push", "-q", "origin", "main:topic");
    quiet(b, "pull", "-q", "origin", "main");
    quiet(b, "fetch", "-q");
    assert.notEqual(sh(b, "for-each-ref", "refs/remotes/origin/topic"), "");
    assert.equal(reason(await switchBranch(localRead, git, { folder: b, branch: "topic" })), "bad_name");
    assert.equal(sh(b, "for-each-ref", "refs/heads/topic"), "");   // nothing guessed into being
    sh(folder, "checkout", "-q", "--detach"); commit(folder, "loose"); const loose = sh(folder, "rev-parse", "HEAD");
    assert.equal(reason(await switchBranch(localRead, git, { folder, branch: "main" })), "orphan");
    assert.equal(sh(folder, "rev-parse", "HEAD"), loose);
  } finally { done(); done2(); }
});
test("switch on a clean tree lands on the branch", async () => {
  const { folder, done } = branchRepo();
  try {
    assert.deepEqual(await switchBranch(localRead, git, { folder, branch: "feature" }), { ok: true });
    assert.equal(sh(folder, "symbolic-ref", "--short", "HEAD"), "feature");
  } finally { done(); }
});
test("create starts at HEAD and keeps uncommitted work", async () => {
  const { folder, done } = branchRepo();
  try {
    writeFileSync(`${folder}/a.txt`, "edit"); const at = sh(folder, "rev-parse", "HEAD");
    assert.deepEqual(await createBranch(localRead, git, { folder, name: "feat/new" }), { ok: true });
    assert.deepEqual([sh(folder, "symbolic-ref", "--short", "HEAD"), sh(folder, "rev-parse", "HEAD")], ["feat/new", at]);
    assert.equal(readFileSync(`${folder}/a.txt`, "utf8"), "edit");
  } finally { done(); }
});
test("create refuses bad names and an existing one", async () => {
  const { folder, done } = branchRepo();
  try {
    for (const name of ["", "@{-1}", "-x", "a b", "a..b", "x.lock", "a~1"]) assert.equal(reason(await createBranch(localRead, git, { folder, name })), "bad_name", name);
    assert.equal(reason(await createBranch(localRead, git, { folder, name: "feature" })), "exists");
  } finally { done(); }
});
test("delete: merged only, with -d; never the current, never a worktree's", async () => {
  const { folder, done } = branchRepo();
  try {
    assert.deepEqual(await deleteBranch(localRead, git, { folder, branch: "feature" }), { ok: true });
    assert.equal(sh(folder, "for-each-ref", "refs/heads/feature"), "");
    assert.equal(reason(await deleteBranch(localRead, git, { folder, branch: "wip" })), "not_merged");
    assert.notEqual(sh(folder, "for-each-ref", "refs/heads/wip"), "");   // never -D
    assert.equal(reason(await deleteBranch(localRead, git, { folder, branch: "main" })), "current");
    assert.equal(reason(await deleteBranch(localRead, git, { folder, branch: "lepons/x" })), "in_worktree");
    assert.equal(reason(await deleteBranch(localRead, git, { folder, branch: "nope" })), "bad_name");
  } finally { done(); }
});
test("remote: a branch name is stored verbatim and nothing in it runs", { skip: noSh }, async () => {
  const { folder, done } = branchRepo();
  try {
    const name = "x$(touch${IFS}pwned)`touch${IFS}pwned2`'q";   // a space is no branch name, so ${IFS} stands in
    assert.deepEqual(await createBranch(remoteRead(shRun), shHost.git, { folder, name }), { ok: true });
    assert.equal(sh(folder, "symbolic-ref", "--short", "HEAD"), name);
    assert.deepEqual(await switchBranch(remoteRead(shRun), shHost.git, { folder, branch: "main" }), { ok: true });
    assert.deepEqual(await deleteBranch(remoteRead(shRun), shHost.git, { folder, branch: name }), { ok: true });
    assert.equal(existsSync(`${folder}/pwned`) || existsSync(`${folder}/pwned2`), false);
  } finally { done(); }
});
test("switch never overwrites an ignored file the branch has committed", async () => {
  const { folder, done } = branchRepo();
  try {
    sh(folder, "checkout", "-q", "feature");
    commitFile(folder, ".env", "COMMITTED=1\n");
    sh(folder, "checkout", "-q", "main");
    writeFileSync(`${folder}/.gitignore`, ".env\n");
    sh(folder, "add", ".gitignore"); sh(folder, "commit", "-q", "-m", "ignore");
    writeFileSync(`${folder}/.env`, "SECRET=mine\n");
    assert.equal(sh(folder, "status", "--porcelain"), "");   // status shows nothing
    assert.equal(reason(await switchBranch(localRead, git, { folder, branch: "feature" })), "ignored");
    assert.equal(readFileSync(`${folder}/.env`, "utf8"), "SECRET=mine\n");
    assert.equal(sh(folder, "symbolic-ref", "--short", "HEAD"), "main");
  } finally { done(); }
});
test("an added file then deleted from disk (1 AD) still blocks a switch", async () => {
  const { folder, done } = branchRepo();
  try {
    writeFileSync(`${folder}/n.txt`, "n"); sh(folder, "add", "n.txt"); rmSync(`${folder}/n.txt`);
    assert.match(sh(folder, "status", "--porcelain=v2"), /^1 AD /);
    assert.equal(reason(await switchBranch(localRead, git, { folder, branch: "feature" })), "dirty");
  } finally { done(); }
});
test("delete is refused on a detached HEAD, an orphan commit included", async () => {
  const { folder, done } = branchRepo();
  try {
    sh(folder, "checkout", "-q", "--detach");
    assert.equal(reason(await deleteBranch(localRead, git, { folder, branch: "feature" })), "detached");
    commit(folder, "loose");
    assert.equal(reason(await deleteBranch(localRead, git, { folder, branch: "feature" })), "detached");
    assert.notEqual(sh(folder, "for-each-ref", "refs/heads/feature"), "");
  } finally { done(); }
});
test("a branch that shares its name with a tag is read, switched to and deleted by its own name", async () => {
  const { folder, done } = branchRepo();
  try {
    sh(folder, "tag", "feature");
    const got = await readBranches(localRead, folder);
    assert.ok(got.ok);
    assert.ok(got.branches.some((b) => b.name === "feature" && b.merged), JSON.stringify(got.branches.map((b) => b.name)));
    assert.deepEqual(await switchBranch(localRead, git, { folder, branch: "feature" }), { ok: true });
    assert.equal(sh(folder, "symbolic-ref", "HEAD"), "refs/heads/feature");
    sh(folder, "checkout", "-q", "main");
    assert.deepEqual(await deleteBranch(localRead, git, { folder, branch: "feature" }), { ok: true });
    assert.equal(sh(folder, "for-each-ref", "refs/heads/feature"), "");
    assert.notEqual(sh(folder, "for-each-ref", "refs/tags/feature"), "");
  } finally { done(); }
});
test("a bare repository's entry is not listed as a detached worktree", () => {
  assert.deepEqual(parseWorktrees("worktree /b.git\nbare\n\nworktree /w/one\nHEAD b2\nbranch refs/heads/one\n", "/w/one"),
    [{ path: "/w/one", branch: "one", current: true, prunable: false }]);
});
test("an ignored folder covers the files under it; git's own refusal is ignored too", async () => {
  const { folder, done } = branchRepo();
  try {
    sh(folder, "checkout", "-q", "feature");
    mkdirSync(`${folder}/secrets`);
    commitFile(folder, "secrets/key", "COMMITTED\n");
    sh(folder, "checkout", "-q", "main");
    writeFileSync(`${folder}/.gitignore`, "secrets/\n");
    sh(folder, "add", ".gitignore"); sh(folder, "commit", "-q", "-m", "ignore");
    mkdirSync(`${folder}/secrets`);
    writeFileSync(`${folder}/secrets/key`, "mine\n");
    assert.equal(reason(await switchBranch(localRead, git, { folder, branch: "feature" })), "ignored");
    // A read that misses the ignored file, as if it appeared after the check: --no-overwrite-ignore still refuses.
    const blind: GitRead = (cwd, args, limit) => (args.includes("ls-files") ? Promise.resolve({ code: 0, out: "" }) : localRead(cwd, args, limit));
    assert.equal(reason(await switchBranch(blind, git, { folder, branch: "feature" })), "ignored");
    assert.equal(readFileSync(`${folder}/secrets/key`, "utf8"), "mine\n");
    assert.equal(sh(folder, "symbolic-ref", "--short", "HEAD"), "main");
  } finally { done(); }
});
