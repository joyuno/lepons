import { test } from "node:test";
import assert from "node:assert/strict";

import type { ChangedFile, GitBranch, GitBranches, GitChanges, GitFailure } from "../shared/ipc.ts";
import { dictionaries, setLocale } from "../i18n/i18n.ts";
import {
  actionsBlocked, ago, authorText, canDelete, needsAuthor, commitWords, failureBand, firstRead, mergeShown, sectionsOpen, switchBlock, switchReason, tabLabel,
} from "./git-tab.ts";

setLocale("ko");

const file = (path: string, more: Partial<ChangedFile> = {}): ChangedFile => ({ path, kind: "modified", staged: false, secret: false, ...more });
const read = (files: ChangedFile[], more: { head?: string | null; extra?: number } = {}): Extract<GitChanges, { ok: true }> => ({
  ok: true, root: "/r", sub: false, diff: "", cut: false,
  status: { oid: "abc1234def", head: more.head === undefined ? "main" : more.head, files, more: more.extra ?? 0 },
});
const branch = (name: string, more: Partial<GitBranch> = {}): GitBranch => ({ name, current: false, time: 0, merged: false, ...more });
const listed = (orphan = false): GitBranches => ({ ok: true, branches: [], more: 0, detached: orphan, orphan });

test("the tab is Git, with ±n only while files are changed", () => {
  assert.equal(tabLabel(null), "Git");
  assert.equal(tabLabel(0), "Git");
  assert.equal(tabLabel(4), "Git ±4");
});

test("switch is blocked by changes first, then a working AI, then an orphan HEAD", () => {
  assert.equal(switchBlock(read([file("a")]), listed(true), true), "git.dirty");
  assert.equal(switchBlock(read([], { extra: 3 }), listed(), false), "git.dirty", "entries past the cap are changes too");
  assert.equal(switchBlock(read([]), listed(true), true), "git.busy");
  assert.equal(switchBlock(read([]), listed(true), false), "git.orphan");
  assert.equal(switchBlock(read([]), listed(), false), null);
  assert.equal(switchBlock({ ok: false, reason: "unreachable" }, undefined, false), null, "no read is not a block of its own");
  // git switches with untracked files there: only tracked changes block (git lists untracked ones last, so past the cap after one is untracked too).
  assert.equal(switchBlock(read([file(".env", { kind: "untracked", secret: true })]), listed(), false), null);
  assert.equal(switchBlock(read([file("n", { kind: "untracked" })], { extra: 5 }), listed(), false), null);
  assert.equal(switchBlock(read([file("a"), file("n", { kind: "untracked" })]), listed(), false), "git.dirty");
});

test("a row's switch takes the section's reason, else its worktree's", () => {
  const held = branch("lepons/fix-a", { worktree: "/w/fix-a" });
  assert.equal(switchReason(held, null), "git.inWorktree");
  assert.equal(switchReason(held, "git.busy"), "git.busy");
  assert.equal(switchReason(branch("feature"), null), null);
});

test("delete shows only on a merged branch that is not current, has no worktree, with HEAD on a branch", () => {
  assert.equal(canDelete(branch("done", { merged: true }), false), true);
  assert.equal(canDelete(branch("done", { merged: false }), false), false);
  assert.equal(canDelete(branch("main", { merged: true, current: true }), false), false);
  assert.equal(canDelete(branch("wt", { merged: true, worktree: "/w" }), false), false);
  assert.equal(canDelete(branch("done", { merged: true }), true), false, "detached: merged into HEAD is not merged into a branch");
});

test("commit, push and pull wait on a detached HEAD or a conflict", () => {
  assert.equal(actionsBlocked(read([file("a")])), false);
  assert.equal(actionsBlocked(read([file("a")], { head: null })), true);
  assert.equal(actionsBlocked(read([file("a", { kind: "conflict" })])), true);
});

test("the commit button counts checks, or commits all and says how many secrets it leaves out", () => {
  const files = [file("a"), file(".env", { secret: true }), file("id_rsa", { secret: true })];
  assert.deepEqual(commitWords(2, files), { label: "커밋 (2개)", skipped: null, none: false });
  assert.deepEqual(commitWords(0, files), { label: "전부 커밋", skipped: "⚠ 2개 빼고", none: false });
  assert.deepEqual(commitWords(0, [file("a")]), { label: "전부 커밋", skipped: null, none: false });
  assert.deepEqual(commitWords(0, files.slice(1)), { label: "전부 커밋", skipped: "⚠ 2개 빼고", none: true }, "only secrets: commit all has nothing to take");
  assert.equal(commitWords(1, files.slice(1)).none, false, "a checked secret is the operator's own pick");
});

test("원본에 반영 shows while work is left or unknown", () => {
  assert.equal(mergeShown(undefined), true);
  assert.equal(mergeShown({ commits: 0, files: 0 }), false);
  assert.equal(mergeShown({ commits: 2, files: 0 }), true);
  assert.equal(mergeShown({ commits: 0, files: 1 }), true);
});

test("a narrow pane starts with branches and worktrees folded; no worktree folds its section", () => {
  assert.deepEqual(sectionsOpen(600, 2), { branches: false, worktrees: false, changes: true });
  assert.deepEqual(sectionsOpen(1100, 2), { branches: true, worktrees: true, changes: true });
  assert.deepEqual(sectionsOpen(1100, 0), { branches: true, worktrees: false, changes: true });
  assert.deepEqual(sectionsOpen(899, 1).branches, false, "under 900 the sections stack");
  assert.deepEqual(sectionsOpen(900, 1).branches, true, "900 is wide: branches get a column of their own");
});

test("every failure has words, and the band offers the button the spec names", () => {
  const all: GitFailure[] = ["no_git", "old_git", "not_repo", "unreachable", "auth", "rejected", "not_ff", "would_overwrite", "no_origin", "hook",
    "no_email", "locked", "detached", "nothing", "cancelled", "failed", "dirty", "in_worktree", "orphan", "bad_name", "exists",
    "not_merged", "current", "ignored", "no_upstream"];
  for (const reason of all) {
    const band = failureBand(reason, "other");
    if (reason === "cancelled") assert.equal(band, null);
    else for (const locale of ["ko", "en", "zh"] as const) assert.ok(dictionaries[locale][band!.key], `${locale} ${reason} -> ${band!.key}`);
  }
  assert.equal(failureBand("auth", "push")!.fix, "pushInTerminal");
  assert.equal(failureBand("auth", "pull")!.fix, "pullInTerminal");
  // A github.com remote: gh's login, whichever way git reached it.
  for (const said of ["fatal: Authentication failed for 'https://github.com/a/b.git/'", "git@github.com: Permission denied (publickey).", "fatal: unable to access 'https://github.com/a/b.git/': The requested URL returned error: 403"]) {
    for (const action of ["push", "pull"] as const) assert.deepEqual(failureBand("auth", action, said), { key: "changes.authGithub", fix: "githubLogin" }, said);
  }
  assert.equal(failureBand("auth", "push", "fatal: Authentication failed for 'https://gitlab.example.com/a/b.git/'")!.fix, "pushInTerminal");
  assert.deepEqual(failureBand("auth", "other", "github.com"), failureBand("failed", "other"));
  // A commit's hook can print these words too: no push or pull is offered for them (a worktree's would type `git push`).
  for (const reason of ["auth", "rejected"] as const) assert.deepEqual(failureBand(reason, "other"), failureBand("failed", "other"));
  assert.equal(failureBand("rejected", "push")!.fix, "pull");
  assert.equal(failureBand("not_ff", "pull")!.fix, "mergeInTerminal");
  assert.equal(failureBand("no_upstream", "pull")!.key, "changes.noUpstream");
  assert.equal(failureBand("would_overwrite", "pull")!.fix, undefined);
  assert.equal(failureBand("no_origin", "push")!.fix, "openTerminal");
  assert.equal(failureBand("no_email", "other")!.fix, "setEmail");
  assert.equal(failureBand("no_git", "other")!.fix, "installGit");
  assert.equal(failureBand("locked", "other")!.fix, "retry");
  assert.equal(failureBand("unreachable", "other")!.fix, "retry");
  assert.equal(failureBand("not_repo", "other")!.fix, "start");
  assert.equal(failureBand("hook", "other")!.output, true);
  assert.equal(failureBand("failed", "other")!.output, true);
  assert.equal(failureBand("current", "other")!.key, "git.deleteCurrent");
  assert.equal(failureBand("ignored", "other")!.key, "git.ignored");
});

test("a commit time reads as relative time in the given language", () => {
  const now = Date.UTC(2026, 11, 7, 12, 0, 0);
  const s = now / 1000;
  assert.equal(ago(s - 180, now, "en"), "3 minutes ago");
  assert.equal(ago(s - 86_400, now, "en"), "yesterday");
  assert.equal(ago(s - 5, now, "en"), "now");
  assert.equal(ago(s - 3 * 86_400, now, "ko"), "3일 전");
});

test("the author line: name and email, or what is missing", () => {
  assert.equal(authorText({ name: "Kim", email: "k@x.io" }), "작성자: Kim <k@x.io>");
  assert.equal(authorText({ name: "Kim", email: "" }), "작성자: Kim <이메일 없음>");
  assert.equal(authorText({ name: "", email: "" }), "작성자: 설정 안 됨");
});

test("커밋 asks for the author first only when git is known to have no email", () => {
  assert.equal(needsAuthor({ name: "Kim", email: "" }), true);
  assert.equal(needsAuthor({ name: "", email: "" }), true);
  assert.equal(needsAuthor({ name: "", email: "k@x.io" }), false, "git takes an email without a name");
  assert.equal(needsAuthor(null), false, "not read: the commit goes, and a refusal says why");
});

test("only the first read draws the skeleton; a refresh or a retry after a failure keeps what is on screen", () => {
  assert.equal(firstRead(undefined, true), true, "the first read on its way");
  assert.equal(firstRead(read([file("a")]), true), false, "a refresh after a read");
  assert.equal(firstRead({ ok: false, reason: "unreachable" }, true), false, "a retry after a failure keeps its message");
  assert.equal(firstRead(undefined, false), false, "nothing read and nothing on its way");
});
