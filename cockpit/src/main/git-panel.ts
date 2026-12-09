/**
 * Pure pieces of the changes tab: reading `git status --porcelain=v2 -z`,
 * telling secret files apart, picking the paths a commit takes, and turning
 * git's words into the reasons the tab shows. Then the reads behind the tab,
 * on this PC or over an open connection, the writes: commit, discard,
 * push, pull and fetch, and the AI commit-message draft's input.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";

import { isSecretName } from "../repo/protect.ts";
import { posixQuote } from "../session/state.ts";
import type { Locale } from "../i18n/i18n.ts";
import { authorOk, type ChangedFile, type ChangeKind, type GitAuthor, type GitBranch, type GitBranches, type GitChanges, type GitDone, type GitFailure, type GitStatus, type GitWorktree } from "../shared/ipc.ts";
import { noDevTools, same, type Git, type GitOptions } from "./worktree.ts";

/** `.env` family, keys and credentials, by base name. */
export function isSecretFile(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return isSecretName(name) || /\.(pem|key|p12)$/i.test(name) || /^id_rsa/.test(name) || /^credentials.*\.json$/i.test(name);
}

/** Fields before the path: 8 for `1`, 9 for `2`, 10 for `u`, 1 for `?`. */
const FIXED: Record<string, number> = { "1": 8, "2": 9, u: 10, "?": 1 };

/** `git status --porcelain=v2 --branch -z` output; entries past `cap` only count in `more`. */
export function parseStatus(text: string, cap = Infinity): GitStatus {
  const status: GitStatus = { oid: null, head: null, files: [], more: 0 };
  const fields = text.split("\0");
  for (let i = 0; i < fields.length; i++) {
    const line = fields[i] ?? "";
    if (line.startsWith("# ")) {
      const [, key, ...rest] = line.split(" ");
      const value = rest.join(" ");
      if (key === "branch.oid") status.oid = value === "(initial)" ? null : value;
      else if (key === "branch.head") status.head = value === "(detached)" ? null : value;
      else if (key === "branch.upstream") status.upstream = value;
      else if (key === "branch.ab") [status.ahead, status.behind] = rest.map((n) => Math.abs(Number(n)));
      continue;
    }
    const type = line[0];
    const fixed = type === undefined ? undefined : FIXED[type];
    if (fixed === undefined) continue;   // "!" (ignored) and the empty tail
    const from = type === "2" ? fields[++i] : undefined;
    const parts = line.split(" ");
    const xy = parts[1] ?? "";
    if (type === "1" && xy === "AD") continue;   // added, then deleted from disk: nothing against HEAD, and a pathspec git would refuse
    if (status.files.length >= cap) { status.more++; continue; }
    const path = parts.slice(fixed).join(" ");
    const kind: ChangeKind = type === "?" ? "untracked" : type === "u" ? "conflict" : type === "2" ? "renamed"
      : xy.includes("D") ? "deleted" : xy[0] === "A" ? "added" : "modified";
    const staged = (type === "1" || type === "2") && xy[0] !== ".";
    // A secret renamed to a plain name (.env → env.bak) still holds the secret.
    const secret = isSecretFile(path) || (from !== undefined && isSecretFile(from));
    status.files.push({ path, ...(from !== undefined && { from }), kind, staged, secret });
  }
  return status;
}

/** Checked paths that are in the status (a rename brings its old path), or with none checked everything but secrets and conflicts. */
export function commitPaths(files: readonly ChangedFile[], checked: readonly string[]): string[] {
  const picked = checked.length > 0
    ? files.filter((f) => checked.includes(f.path))
    : files.filter((f) => !f.secret && f.kind !== "conflict");
  return picked.flatMap((f) => (f.from === undefined ? [f.path] : [f.path, f.from]));
}

/** A failed git call's output and exit code (-1: the PC was not reached) as the tab's reason. */
export function classifyGit(out: string, code: number, timedOut = false): GitFailure {
  if (code === 127) return "no_git";
  if (code === -1) return "unreachable";
  if (timedOut) return "auth";
  if (/unknown option .?pathspec-from-file/.test(out)) return "old_git";   // before git 2.25
  if (/index\.lock'?: File exists/.test(out)) return "locked";
  if (/not a git repository/i.test(out)) return "not_repo";
  if (/Authentication failed|could not read (Username|Password)|Permission denied \(publickey|terminal prompts disabled|returned error: 403|Permission to \S+ denied/i.test(out)) return "auth";
  if (/\[rejected\]|non-fast-forward|fetch first/.test(out)) return "rejected";
  if (/Not possible to fast-forward/i.test(out)) return "not_ff";
  if (/would be overwritten/.test(out)) return "would_overwrite";
  if (/no tracking information/.test(out)) return "no_upstream";
  return "failed";
}

export const PANEL_FLAGS = ["--no-pager", "--no-optional-locks", "-c", "core.quotePath=false"];
export const PANEL_ENV = { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", LC_ALL: "C", GIT_LITERAL_PATHSPECS: "1" };
/**
 * For the writes whose hooks inherit it (add, commit, push, pull, switch): globs work as usual there (paths go in as `:(literal)` instead), and only
 * git's messages are English, for the reasons read from them. An empty LC_ALL counts as unset, so LC_MESSAGES applies.
 */
const HOOK_ENV = { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", LC_ALL: "", LC_MESSAGES: "C", GIT_LITERAL_PATHSPECS: "0" };
const literal = (paths: string[]) => paths.map((path) => `:(literal)${path}`);
export const DIFF_LIMIT = 2 * 1024 * 1024, UNTRACKED_DIFFS = 200, LIST_CAP = 1000;

/**
 * One read: stdout only, cut at limitBytes; undefined when the PC could not be reached. Callers pass PANEL_FLAGS themselves.
 * `bytes` is git's raw stdout length, which decoding non-UTF-8 output into the string can change; without it, the string's.
 */
export type GitRead = (cwd: string, args: string[], limitBytes?: number) => Promise<{ code: number; out: string; bytes?: number } | undefined>;

const rawBytes = (ran: { out: string; bytes?: number }) => ran.bytes ?? Buffer.byteLength(ran.out);

/** This PC: git with an argument array; past the limit the child is killed. */
export const localRead: GitRead = (cwd, args, limitBytes = Infinity) => new Promise((resolve) => {
  const child = spawn("git", args, { cwd, env: { ...process.env, ...PANEL_ENV }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const chunks: Buffer[] = [];
  let size = 0;
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => { if (stderr.length < 4096) stderr += chunk.toString(); });
  child.stdout.on("data", (chunk: Buffer) => {
    if (size >= limitBytes) return;
    chunks.push(chunk.subarray(0, limitBytes - size));
    size += chunk.length;
    if (size >= limitBytes) child.kill();
  });
  // A missing folder is ENOENT too; only a folder that is there means git is not (the localHost rule).
  child.on("error", (error: NodeJS.ErrnoException) => resolve({ code: error.code === "ENOENT" ? (existsSync(cwd) ? 127 : 128) : 1, out: "" }));
  // The decoder drops a character cut in half at the limit rather than growing it into U+FFFD.
  // Killed at the limit is a normal end, as head -c is on another PC.
  child.on("close", (code) => resolve({ code: size >= limitBytes ? 0 : noDevTools(code ?? 1, stderr), out: new StringDecoder("utf8").write(Buffer.concat(chunks)), bytes: Math.min(size, limitBytes) }));
});

/**
 * One POSIX line for another PC: every word quoted, stderr dropped, the exit code marked at the end. With a limit it is
 * cut there and sent as base64, so the raw bytes arrive whole and countable; the code is then base64's, not git's.
 * A failure from a Mac's git shim without its developer tools is marked 127, as noDevTools does here.
 * (Counting with tee to /dev/fd/3 instead fails under Git Bash, whose /dev/fd cannot reopen a Windows pipe.)
 */
export function readLine(cwd: string, args: string[], limitBytes?: number): string {
  const cut = limitBytes === undefined ? "" : ` | head -c ${limitBytes} | base64`;
  return `cd ${posixQuote(cwd)} && ${gitWords(args)} 2>/dev/null${cut}; c=$?; [ $c = 0 ] || ! git --version 2>&1 | grep -q 'xcrun: error: invalid active developer path' || c=127; printf '\\n@exit %d' $c`;
}

/** `<PANEL_ENV> git <args>`, every word quoted. */
const gitWords = (args: string[]) =>
  `${Object.entries(PANEL_ENV).map(([key, value]) => `${key}=${posixQuote(value)}`).join(" ")} git ${args.map(posixQuote).join(" ")}`;

/** The output before readLine's exit mark; undefined when the mark never came (the connection broke). */
export function parseExitMark(output: string): { code: number; out: string } | undefined {
  const mark = /\n@exit (\d+)$/.exec(output);
  return mark ? { code: Number(mark[1]), out: output.slice(0, mark.index) } : undefined;
}

/** Another PC through a run that returns the line's stdout, or undefined when it was not reached. */
export function remoteRead(run: (line: string) => Promise<string | undefined>): GitRead {
  return async (cwd, args, limitBytes) => {
    const output = await run(readLine(cwd, args, limitBytes));
    const ran = output === undefined ? undefined : parseExitMark(output);
    if (ran === undefined || limitBytes === undefined) return ran;
    const raw = Buffer.from(ran.out, "base64");
    return { code: ran.code, out: new StringDecoder("utf8").write(raw), bytes: raw.length };   // decoded as localRead does
  };
}

/** What the diff is against: HEAD, or with no commit yet the empty tree. */
export async function diffBase(read: GitRead, root: string, oid: string | null): Promise<string> {
  if (oid !== null) return "HEAD";
  const ran = await read(root, [...PANEL_FLAGS, "hash-object", "-t", "tree", "/dev/null"]);
  return ran?.code === 0 ? ran.out.trim() : "HEAD";
}

const STAT = ["--no-color", "--no-ext-diff", "--no-textconv", "--patch-with-stat", "--stat=4096,4000"];

/** A folder's changes: its status, and one diff of its tracked changes and untracked files, against HEAD. */
export async function readChanges(read: GitRead, folder: string, options: { base?: string; limit?: number } = {}): Promise<GitChanges> {
  const { base, limit = DIFF_LIMIT } = options;
  const unreachable = { ok: false, reason: "unreachable" } as const;
  const top = await read(folder, [...PANEL_FLAGS, "rev-parse", "--show-toplevel", "--show-prefix"]);
  if (top === undefined) return unreachable;
  if (top.code !== 0) return { ok: false, reason: top.code === 127 ? "no_git" : "not_repo" };
  const [root = "", prefix = ""] = top.out.split("\n");

  // ponytail: status is read whole before the LIST_CAP cut; a huge repo with no .gitignore pulls MBs here. Cap it with a limit if that bites.
  const listed = await read(folder, [...PANEL_FLAGS, "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--", "."]);
  if (listed === undefined) return unreachable;
  if (listed.code !== 0) return { ok: false, reason: "not_repo" };   // e.g. the folder went away after the first call
  const status = parseStatus(listed.out, LIST_CAP);

  const against = await diffBase(read, root, status.oid);
  const tracked = await read(folder, [...PANEL_FLAGS, "diff", against, ...STAT, "-U3", "-M", "--", "."], limit);
  if (tracked === undefined) return unreachable;
  // No commit and no empty tree id leaves `diff HEAD`, which fails (exit 128; on another PC the limited read hides the code).
  if (tracked.code !== 0 || (status.oid === null && against === "HEAD")) return { ok: false, reason: "not_repo" };
  let diff = tracked.out;
  let used = rawBytes(tracked);
  // ponytail: one git exec per untracked file, up to 200 per refresh; batch them into one line if refreshes feel slow.
  for (const file of status.files.filter((f) => f.kind === "untracked").slice(0, UNTRACKED_DIFFS)) {
    if (used >= limit) break;
    // Exit 1 (there is a difference) is the normal result; stdout is all that is kept either way.
    const added = await read(root, [...PANEL_FLAGS, "diff", "--no-index", ...STAT, "--", "/dev/null", file.path], limit - used);
    if (added === undefined) return unreachable;
    diff += added.out;
    used += rawBytes(added);
  }
  // Bytes that are not UTF-8 decode to U+FFFD, 3 bytes each, so the text can outgrow the raw bytes counted above; trimmed, it is cut too.
  const grown = Buffer.byteLength(diff) > limit;
  if (grown) diff = new StringDecoder("utf8").write(Buffer.from(diff).subarray(0, limit));

  let baseAhead: number | undefined;
  if (base !== undefined) {
    const ahead = await read(folder, [...PANEL_FLAGS, "rev-list", "--count", `${base}..HEAD`]);
    if (ahead === undefined) return unreachable;
    if (ahead.code === 0) baseAhead = Number(ahead.out.trim());
  }
  return { ok: true, root, sub: prefix !== "", status, diff, cut: grown || used >= limit, ...(baseAhead !== undefined && { baseAhead }) };
}

/** The folder's entry count for its badge; null when the PC was not reached or it is no repository. */
export async function badgeCount(read: GitRead, folder: string): Promise<number | null> {
  const ran = await read(folder, [...PANEL_FLAGS, "status", "--porcelain=v2", "-z", "--untracked-files=all", "--", "."]);
  return ran?.code === 0 ? parseStatus(ran.out).files.length : null;
}

/** One write: panel flags and env, through the host's git (on another PC its stderr is folded into `out`). */
const write = (git: Git, cwd: string, args: string[], options: GitOptions = {}) =>
  git(cwd, [...PANEL_FLAGS, ...args], { env: PANEL_ENV, ...options });

/**
 * A failed write as the tab's reason, git's output as the detail; `failed` can be named more closely by the caller.
 * Only push and pull (`network`) can be auth or rejected: elsewhere those words are a hook's own output.
 */
function failure(ran: { code: number; out: string; timedOut?: true }, failed: GitFailure = "failed", network = false): GitDone {
  const said = classifyGit(ran.out, ran.code, ran.timedOut);
  const reason = !network && (said === "auth" || said === "rejected") ? "failed" : said;
  const detail = ran.out.trim();
  return { ok: false, reason: reason === "failed" ? failed : reason, ...(detail !== "" && { detail }) };
}

/** The repository root and the folder's entries, read fresh and whole. */
async function folderFiles(read: GitRead, folder: string): Promise<{ root: string; oid: string | null; files: ChangedFile[] } | GitDone> {
  const top = await read(folder, [...PANEL_FLAGS, "rev-parse", "--show-toplevel"]);
  if (top === undefined) return { ok: false, reason: "unreachable" };
  if (top.code !== 0) return { ok: false, reason: top.code === 127 ? "no_git" : "not_repo" };
  const listed = await read(folder, [...PANEL_FLAGS, "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--", "."]);
  if (listed === undefined) return { ok: false, reason: "unreachable" };
  if (listed.code !== 0) return { ok: false, reason: "not_repo" };
  const { oid, files } = parseStatus(listed.out);
  return { root: top.out.split("\n")[0] ?? "", oid, files };
}

/** Whether origin answered; the tab only notes it when not. */
export async function fetchOnce(git: Git, folder: string): Promise<boolean> {
  return (await write(git, folder, ["fetch", "--quiet", "--no-tags"], { timeoutMs: 15_000 })).code === 0;
}

/**
 * The checked paths (or, with none, all but secrets and conflicts) as they are on disk now, by the operator's own
 * name. `commit -- <paths>` takes only those, so anything staged outside stays staged.
 */
export async function commitChanges(read: GitRead, git: Git, a: { folder: string; message: string; checked: string[] }): Promise<GitDone> {
  // The folder first: a folder that is gone would otherwise read as "no email".
  const state = await folderFiles(read, a.folder);
  if (!("root" in state)) return state;
  const email = await write(git, state.root, ["config", "user.email"]);
  if (email.code === -1 || email.code === 127) return failure(email);
  if (email.code !== 0 || email.out.trim() === "") return { ok: false, reason: "no_email" };
  const paths = commitPaths(state.files, a.checked);
  if (paths.length === 0) return { ok: false, reason: "nothing" };
  // Only untracked files are added: `commit -- <paths>` takes tracked ones from the folder itself, so a partial
  // stage made outside the panel is never replaced, even when a hook then stops the commit.
  const adds = state.files.filter((f) => f.kind === "untracked" && paths.includes(f.path)).map((f) => f.path);
  if (adds.length > 0) {
    const added = await git(state.root, [...PANEL_FLAGS, "add", "--pathspec-from-file=-", "--pathspec-file-nul"], { env: HOOK_ENV, paths: literal(adds) });
    if (added.code !== 0) return failure(added);
  }
  const committed = await git(state.root, [...PANEL_FLAGS, "commit", "-q", "-m", a.message, "--pathspec-from-file=-", "--pathspec-file-nul"], { env: HOOK_ENV, paths: literal(paths), timeoutMs: 600_000 });
  if (committed.code === 0 && !committed.timedOut) return { ok: true };
  // Only a hook runs that long. On another PC the commit may still have landed there; the tab reads status again after.
  const done = committed.timedOut ? { ok: false as const, reason: "hook" as const, detail: "Stopped at the 10-minute limit. On another PC it may still have finished." }
    : failure(committed, /partial commit during a merge/.test(committed.out) ? "failed" : "hook");
  if (adds.length === 0 || done.ok) return done;
  // What this call added goes back out, so a bare `git commit` after a secret scanner's no cannot take the .env it caught.
  const undone = await write(git, state.root, ["reset", "-q", "--pathspec-from-file=-", "--pathspec-file-nul"], { paths: adds });
  return undone.code === 0 ? done : { ...done, detail: [done.detail, `Still staged: ${adds.join(", ")}`].filter(Boolean).join("\n") };
}

/** One file back to HEAD: a new one goes to the trash when given (this PC), else git clean removes that file alone. */
export async function discardFile(read: GitRead, git: Git, a: { folder: string; path: string; trash?: (absolute: string) => Promise<void> }): Promise<GitDone> {
  const state = await folderFiles(read, a.folder);
  if (!("root" in state)) return state;
  const same = state.files.filter((f) => f.path === a.path);
  const file = same[0];
  if (file === undefined) return { ok: false, reason: "nothing" };
  // Listed twice (`D.` and `?` after `rm --cached` and an edit), or a new file at a rename's old name: a checkout
  // would overwrite that file for good. A conflict, or a folder entry (a nested repository) clean -f would skip.
  const shadowed = file.from !== undefined && state.files.some((f) => f.path === file.from);
  if (same.length > 1 || shadowed || file.kind === "conflict" || file.path.endsWith("/")) return { ok: false, reason: "failed" };
  const run = (args: string[]) => write(git, state.root, args);
  if (file.kind === "modified" || file.kind === "deleted") {
    const back = await run(["checkout", "HEAD", "--", file.path]);
    return back.code === 0 ? { ok: true } : failure(back);
  }
  if (file.kind !== "untracked") {
    // `reset -- <path>`, not plan decision 5's `rm --cached`: that refuses a file changed again after it was staged (AM, RM).
    const unstaged = await run(["reset", "-q", "--", file.path]);
    if (unstaged.code !== 0) return failure(unstaged);
  }
  if (a.trash) {
    // trash is this PC's only. A renamed file already gone from disk (RD) has nothing to trash, and its old name still comes back.
    const absolute = `${state.root}/${file.path}`;
    try { if (existsSync(absolute)) await a.trash(absolute); } catch (error) { return { ok: false, reason: "failed", detail: String(error) }; }
  } else {
    const cleaned = await run(["clean", "-f", "-q", "--", file.path]);
    if (cleaned.code !== 0) return failure(cleaned);
  }
  if (file.from === undefined) return { ok: true };
  const back = await run(["checkout", "HEAD", "--", file.from]);
  return back.code === 0 ? { ok: true } : failure(back);
}

/** The branch to its upstream; with none yet, to origin under the same name, which becomes the upstream. */
export async function pushChanges(git: Git, a: { folder: string }): Promise<GitDone> {
  const head = await write(git, a.folder, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (head.code !== 0) return failure(head, "detached");
  const upstream = await write(git, a.folder, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  let args = ["push"];
  if (upstream.code !== 0) {
    const remotes = await write(git, a.folder, ["remote"]);
    if (remotes.code !== 0) return failure(remotes);
    if (!remotes.out.split("\n").some((line) => line.trim() === "origin")) return { ok: false, reason: "no_origin" };
    args = ["push", "-u", "origin", head.out.trim()];
  }
  const pushed = await write(git, a.folder, args, { env: HOOK_ENV, timeoutMs: 120_000 });
  return pushed.code === 0 ? { ok: true } : failure(pushed, "hook", true);
}

/** Fast-forward only: anything else goes to the terminal. */
export async function pullChanges(git: Git, a: { folder: string }): Promise<GitDone> {
  const pulled = await write(git, a.folder, ["pull", "--ff-only"], { env: HOOK_ENV, timeoutMs: 120_000 });
  return pulled.code === 0 ? { ok: true } : failure(pulled, "failed", true);
}

export const DRAFT_LIMIT = 200_000;
const DRAFT_LANGUAGE: Record<Locale, string> = { ko: "Korean", en: "English", zh: "Simplified Chinese" };
/** In the app's language. No double quotes, dollars, backticks or backslashes: it rides askHaiku's command line and draftLine's. */
export const draftPrompt = (locale: Locale) =>
  `Write a git commit message in ${DRAFT_LANGUAGE[locale]} for the diff on stdin. Reply with the message only: a summary line under 72 characters, then a blank line and a short body only if the change needs one. Keep code names, file paths and commands as they are. No code fences.`;
/** What a commit would take, from the root: tracked paths (a rename with its old one) and new files. Never a secret. */
export type DraftSet = { root: string; base: string; tracked: string[]; untracked: string[] };

/** The draft's paths, read fresh; undefined when there is nothing to commit or no repository (or the PC was not reached). */
export async function draftSet(read: GitRead, folder: string, checked: string[]): Promise<DraftSet | undefined> {
  const state = await folderFiles(read, folder);
  if (!("root" in state)) return undefined;
  // `secret` covers a rename whose old name is one, so a checked secret drops out with both its paths.
  const paths = new Set(commitPaths(state.files, checked));
  const picked = state.files.filter((f) => paths.has(f.path) && !f.secret);
  const tracked = picked.filter((f) => f.kind !== "untracked").flatMap((f) => (f.from === undefined ? [f.path] : [f.path, f.from]));
  // A folder entry ("nested/", a repository inside) is no file to diff; past UNTRACKED_DIFFS the AI has seen enough.
  const untracked = picked.filter((f) => f.kind === "untracked" && !f.path.endsWith("/")).map((f) => f.path).slice(0, UNTRACKED_DIFFS);
  if (tracked.length === 0 && untracked.length === 0) return undefined;
  return { root: state.root, base: await diffBase(read, state.root, state.oid), tracked, untracked };
}

const DRAFT_DIFF = ["--no-color", "--no-ext-diff", "--no-textconv", "-U3"];
/** One diff per set: the tracked paths in the folder now against the base, then each new file. With none tracked there is no tracked diff: `--` with no paths is the whole repository. */
const draftDiffs = (set: DraftSet) => [
  ...(set.tracked.length > 0 ? [[...PANEL_FLAGS, "diff", set.base, ...DRAFT_DIFF, "-M", "--", ...set.tracked]] : []),
  ...set.untracked.map((p) => [...PANEL_FLAGS, "diff", "--no-index", ...DRAFT_DIFF, "--", "/dev/null", p]),
];

/** This PC: the draft's diff, cut at `limit` bytes. */
export async function draftInput(read: GitRead, set: DraftSet, limit = DRAFT_LIMIT): Promise<string> {
  let text = "";
  let used = 0;
  for (const args of draftDiffs(set)) {
    if (used >= limit) break;
    const ran = await read(set.root, args, limit - used);
    if (ran === undefined) break;
    text += ran.out;
    used += rawBytes(ran);
  }
  // As in readChanges: bytes that are not UTF-8 grow into U+FFFD when decoded.
  return Buffer.byteLength(text) > limit ? new StringDecoder("utf8").write(Buffer.from(text).subarray(0, limit)) : text;
}

/**
 * Another PC: one line that diffs there, cuts there and hands it to claude on stdin, run in a temp folder with
 * askHaiku's flags. git's codes are lost in the pipe; claude's output is the result. A failed cd runs nothing.
 */
export function draftLine(set: DraftSet, prompt: string): string {
  // About 64 KB of quoted tracked paths at most, to stay inside a command line; the diff is cut at 200 KB anyway.
  let room = 64 * 1024;
  const tracked = set.tracked.filter((p) => (room -= Buffer.byteLength(posixQuote(p)) + 1) >= 0);
  const diffs = draftDiffs({ ...set, tracked }).map(gitWords).join("; ");
  return `cd ${posixQuote(set.root)} && { ${diffs}; } 2>/dev/null | head -c ${DRAFT_LIMIT} | ` +
    `(cd "\${TMPDIR:-/tmp}" && printf '${DRAFT_MARK}\\n' && claude -p --model haiku --tools "" --strict-mcp-config --no-session-persistence --disable-slash-commands --system-prompt ${posixQuote(prompt)})`;
}

/** Printed just before claude runs: what a login shell's profile printed comes before it. */
export const DRAFT_MARK = "@draft";
/** The output after DRAFT_MARK's line; undefined when it never came (claude never ran). */
export function afterDraftMark(output: string): string | undefined {
  const mark = /@draft\r?\n/.exec(output);
  return mark ? output.slice(mark.index + mark[0].length) : undefined;
}

/** The folder's effective user.name and user.email ("" where unset); null when the PC was not reached or git failed. */
export async function readAuthor(read: GitRead, folder: string): Promise<GitAuthor | null> {
  const ran = await read(folder, [...PANEL_FLAGS, "config", "-z", "--get-regexp", "^user\\.(name|email)$"]);
  if (ran === undefined || (ran.code !== 0 && ran.code !== 1)) return null;   // 1: neither is set
  const author = { name: "", email: "" };
  // `key\nvalue` per entry, every level in order: the last one is the one git uses.
  for (const entry of ran.out.split("\0")) {
    const cut = entry.indexOf("\n");
    const key = entry.slice(0, cut);
    if (cut > 0 && (key === "user.name" || key === "user.email")) author[key === "user.name" ? "name" : "email"] = entry.slice(cut + 1);
  }
  return author;
}

/** user.name and user.email into that PC's global config, each an argument of its own; `--` keeps a leading dash a value. */
export async function setAuthor(git: Git, a: { folder: string; name: string; email: string }): Promise<GitDone> {
  if (!authorOk(a.name, a.email)) return { ok: false, reason: "failed" };
  for (const [key, value] of [["user.name", a.name.trim()], ["user.email", a.email.trim()]] as const) {
    const ran = await write(git, a.folder, ["config", "--global", "--", key, value]);
    if (ran.code !== 0) return failure(ran);
  }
  return { ok: true };
}

/** The AI's answer for the message box: with a fenced block in it, only the block's inside; trimmed either way. */
export function cleanDraft(text: string): string {
  return (/```[^\n]*\n([\s\S]*?)\n?```/.exec(text)?.[1] ?? text).trim();
}

// ---- branches and worktrees ----

export const BRANCH_CAP = 200;
export const BRANCH_FORMAT = "%(refname:lstrip=2)%00%(HEAD)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(committerdate:unix)%00%(worktreepath)";
/** git before 2.23 has no %(worktreepath): the same list without that mark. */
const OLD_BRANCH_FORMAT = BRANCH_FORMAT.slice(0, BRANCH_FORMAT.lastIndexOf("%00"));

/** for-each-ref lines in git's order (newest first); the current branch is moved to the top, then the cap applies. */
export function parseBranches(refs: string, merged: readonly string[], cap = BRANCH_CAP): { branches: GitBranch[]; more: number } {
  const all = refs.split("\n").filter((line) => line !== "").map((line): GitBranch => {
    const [name = "", head, upstream = "", track = "", time = "", worktree = ""] = line.split("\0");
    const current = head === "*";
    const ahead = /ahead (\d+)/.exec(track)?.[1];
    const behind = /behind (\d+)/.exec(track)?.[1];
    return {
      name, current,
      ...(upstream !== "" && { upstream }),
      ...(ahead !== undefined && { ahead: Number(ahead) }),
      ...(behind !== undefined && { behind: Number(behind) }),
      ...(track === "gone" && { gone: true as const }),
      time: Number(time) || 0,
      ...(worktree !== "" && !current && { worktree }),
      merged: merged.includes(name),
    };
  });
  const sorted = [...all.filter((b) => b.current), ...all.filter((b) => !b.current)];
  return { branches: sorted.slice(0, cap), more: Math.max(0, sorted.length - cap) };
}

export function parseWorktrees(porcelain: string, root: string): GitWorktree[] {
  return porcelain.split(/\r?\n\r?\n/).flatMap((block) => {
    const lines = block.split(/\r?\n/);
    const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
    if (path === undefined || lines.includes("bare")) return [];   // a bare repository has no work tree to show
    const branch = lines.find((line) => line.startsWith("branch "))?.slice("branch ".length).replace(/^refs\/heads\//, "") ?? null;
    return [{ path, branch, current: same(path, root), prunable: lines.some((line) => line.startsWith("prunable")) }];
  });
}

const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

/** The folder's local branches, uncapped, and which are merged into HEAD (none when HEAD has no commit yet). */
async function branchRefs(read: GitRead, folder: string): Promise<{ refs: string; merged: string[] } | { ok: false; reason: "no_git" | "not_repo" | "unreachable" }> {
  const list = (format: string) => read(folder, [...PANEL_FLAGS, "for-each-ref", "--sort=-committerdate", `--format=${format}`, "refs/heads"]);
  let ran = await list(BRANCH_FORMAT);
  if (ran !== undefined && ran.code !== 0 && ran.code !== 127) ran = await list(OLD_BRANCH_FORMAT);
  if (ran === undefined) return { ok: false, reason: "unreachable" };
  if (ran.code !== 0) return { ok: false, reason: ran.code === 127 ? "no_git" : "not_repo" };
  const merged = await read(folder, [...PANEL_FLAGS, "for-each-ref", "--merged=HEAD", "--format=%(refname:lstrip=2)", "refs/heads"]);
  if (merged === undefined) return { ok: false, reason: "unreachable" };
  return { refs: ran.out, merged: merged.code === 0 ? lines(merged.out) : [] };
}

/** Detached, and if so whether no local branch holds the commit; a contains that fails counts as an orphan. Undefined: unreached. */
async function headState(read: GitRead, folder: string): Promise<{ detached: boolean; orphan: boolean } | undefined> {
  const head = await read(folder, [...PANEL_FLAGS, "symbolic-ref", "--quiet", "HEAD"]);
  if (head === undefined) return undefined;
  if (head.code === 0) return { detached: false, orphan: false };
  const holder = await read(folder, [...PANEL_FLAGS, "for-each-ref", "--contains=HEAD", "--count=1", "--format=%(refname:lstrip=2)", "refs/heads"]);
  if (holder === undefined) return undefined;
  return { detached: true, orphan: holder.code !== 0 || holder.out.trim() === "" };
}

export async function readBranches(read: GitRead, folder: string): Promise<GitBranches> {
  const got = await branchRefs(read, folder);
  if (!("refs" in got)) return got;
  const head = await headState(read, folder);
  if (head === undefined) return { ok: false, reason: "unreachable" };
  return { ok: true, ...parseBranches(got.refs, got.merged), ...head };
}

/** null: git could not say. */
export async function readWorktrees(read: GitRead, folder: string): Promise<GitWorktree[] | null> {
  const top = await read(folder, [...PANEL_FLAGS, "rev-parse", "--show-toplevel"]);
  if (top?.code !== 0) return null;
  const listed = await read(folder, [...PANEL_FLAGS, "worktree", "list", "--porcelain"]);
  if (listed?.code !== 0) return null;
  return parseWorktrees(listed.out, top.out.split("\n")[0] ?? "");
}

/** A GitRead as a Git, PANEL_FLAGS added, unreachable as code -1: pendingWork on the read path, no index.lock. */
export function readAsGit(read: GitRead): Git {
  return async (cwd, args) => (await read(cwd, [...PANEL_FLAGS, ...args])) ?? { code: -1, out: "" };
}

/** The named local branch, read fresh; a name git did not list (or one that reads as an option) is bad_name. */
async function localBranch(read: GitRead, folder: string, name: string): Promise<GitBranch | GitDone> {
  const got = await branchRefs(read, folder);
  if (!("refs" in got)) return got;
  const branch = parseBranches(got.refs, got.merged, Infinity).branches.find((b) => b.name === name);
  if (branch === undefined || name.startsWith("-")) return { ok: false, reason: "bad_name" };
  return branch;
}

/** Only on a clean tree (the whole repository's), to a local branch no other work tree has, never off an orphan commit. */
export async function switchBranch(read: GitRead, git: Git, a: { folder: string; branch: string }): Promise<GitDone> {
  const branch = await localBranch(read, a.folder, a.branch);
  if ("ok" in branch) return branch;
  const top = await read(a.folder, [...PANEL_FLAGS, "rev-parse", "--show-toplevel"]);
  if (top === undefined) return { ok: false, reason: "unreachable" };
  if (top.code !== 0) return { ok: false, reason: "not_repo" };
  const root = top.out.split("\n")[0] ?? a.folder;
  // Tracked changes only: git switches with untracked files there, and refuses itself if the branch would overwrite one.
  const status = await read(root, [...PANEL_FLAGS, "status", "--porcelain=v2", "-z", "--untracked-files=no"]);
  if (status === undefined) return { ok: false, reason: "unreachable" };
  if (status.code !== 0) return { ok: false, reason: "not_repo" };
  // parseStatus leaves out "1 AD" (added, then gone from disk); it is still uncommitted work in the index.
  if (parseStatus(status.out).files.length > 0 || /(^|\0)1 AD /.test(status.out)) return { ok: false, reason: "dirty" };
  if (branch.worktree !== undefined) return { ok: false, reason: "in_worktree" };
  const head = await headState(read, a.folder);
  if (head === undefined) return { ok: false, reason: "unreachable" };
  if (head.orphan) return { ok: false, reason: "orphan" };
  // git overwrites an ignored file (a .env) that the branch has committed, and status never showed it.
  // refs/heads/: a tag of the same name would win the bare name.
  const incoming = await read(root, [...PANEL_FLAGS, "diff", "--name-only", "--no-renames", "-z", "HEAD", `refs/heads/${a.branch}`, "--"]);
  const ignored = await read(root, [...PANEL_FLAGS, "ls-files", "-z", "-o", "-i", "--exclude-standard", "--directory"]);
  if (incoming === undefined || ignored === undefined) return { ok: false, reason: "unreachable" };
  if (incoming.code !== 0 || ignored.code !== 0) return { ok: false, reason: "failed" };
  // An ignored folder is listed once, ending in "/", and covers every path under it.
  const kept = ignored.out.split("\0").filter(Boolean);
  const hit = (path: string) => kept.some((k) => k === path || (k.endsWith("/") && path.startsWith(k)));
  if (incoming.out.split("\0").some((path) => path !== "" && hit(path))) return { ok: false, reason: "ignored" };
  // --no-overwrite-ignore: one made between the check and the switch is refused too.
  const switched = await write(git, a.folder, ["switch", "--no-guess", "--no-overwrite-ignore", a.branch], { env: HOOK_ENV });
  if (switched.code === 0) return { ok: true };
  return /would be overwritten/.test(switched.out) ? { ok: false, reason: "ignored" } : failure(switched);
}

/** A new branch at HEAD, uncommitted work carried along. The name must be one git takes as is (`@{-1}` expands, so it fails). */
export async function createBranch(read: GitRead, git: Git, a: { folder: string; name: string }): Promise<GitDone> {
  if (a.name === "" || a.name.startsWith("-")) return { ok: false, reason: "bad_name" };
  const checked = await read(a.folder, [...PANEL_FLAGS, "check-ref-format", "--branch", a.name]);
  if (checked === undefined) return { ok: false, reason: "unreachable" };
  if (checked.code === 127) return { ok: false, reason: "no_git" };
  if (checked.code !== 0 || checked.out.replace(/\r?\n$/, "") !== a.name) return { ok: false, reason: "bad_name" };
  const got = await branchRefs(read, a.folder);
  if (!("refs" in got)) return got;
  if (parseBranches(got.refs, [], Infinity).branches.some((b) => b.name === a.name)) return { ok: false, reason: "exists" };
  const made = await write(git, a.folder, ["switch", "-c", a.name], { env: HOOK_ENV });
  if (made.code === 0) return { ok: true };
  return /already exists/.test(made.out) ? { ok: false, reason: "exists" } : failure(made);
}

/** `branch -d` only, and only a branch merged into HEAD that is neither the current one nor another work tree's. */
export async function deleteBranch(read: GitRead, git: Git, a: { folder: string; branch: string }): Promise<GitDone> {
  const branch = await localBranch(read, a.folder, a.branch);
  if ("ok" in branch) return branch;
  if (branch.current) return { ok: false, reason: "current" };
  // Detached, "merged into HEAD" is not merged into a branch: the commit could be left on none.
  const head = await headState(read, a.folder);
  if (head === undefined) return { ok: false, reason: "unreachable" };
  if (head.detached) return { ok: false, reason: "detached" };
  if (branch.worktree !== undefined) return { ok: false, reason: "in_worktree" };
  if (!branch.merged) return { ok: false, reason: "not_merged" };
  const deleted = await write(git, a.folder, ["branch", "-d", "--", a.branch]);
  if (deleted.code === 0) return { ok: true };
  return /not fully merged/.test(deleted.out) ? { ok: false, reason: "not_merged" } : failure(deleted);
}
