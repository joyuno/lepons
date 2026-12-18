import {
  authorOk, type ChangedFile, type GitAuthor, type GitBranch, type GitBranches, type GitChanges, type GitDone, type GitFailure, type GitWorktreeRow,
  type NodeConfig, type RepoConfig,
} from "../shared/ipc.ts";
import { currentLocale, t } from "../i18n/i18n.ts";
import { dialogShell } from "./dialog-shell.ts";
import { type DiffFile, initialChecks, parseDiff } from "./git-changes.ts";
import { createDiffView } from "./git-diff-view.ts";
import { attachHover } from "./hover.ts";
import { lucide, lucideIcon } from "./lucide.ts";
import type { ChangesView, PaneChanges } from "./workspace.ts";

/**
 * A folder's Git tab: a head line (branch, upstream, ⟳), then the branches,
 * the worktrees and the changed files with the commit box under them, above
 * the diff; a wide pane puts the branches and worktrees in a column, the files
 * and commit box in another, beside the diff (index.html's container queries). It reads when shown and on
 * ⟳ or after its own actions, never on a timer. Only a read the operator asked
 * for (`dial`: opened by a click, ⟳, retry, an action) may open a connection to
 * another PC; one on showing or restoring uses a link already open, or says the
 * PC cannot be reached.
 */
export interface ChangesDeps {
  node(): NodeConfig | undefined;
  repo(): RepoConfig | undefined;
  /** askChoice with a default: the pressed index, cancelId on Esc. */
  ask(message: string, buttons: string[], cancelId: number, defaultId: number, detail?: string): Promise<number>;
  /** Opens the folder's shell terminal and types `line` there without Enter; "" only opens it. */
  typeInTerminal(line: string): void;
  /** Types git's install line for that PC's system into the folder's terminal, without Enter. */
  installGit(): void;
  /** Types gh's GitHub login (gh installed first where missing) into the folder's terminal on its PC, without Enter. */
  githubLogin(): void;
  memo(text: string): void;
  canMemo(): boolean;
  canDraft(): Promise<boolean>;
  /** The folder's AI session is working now: branch switch is refused. Asked again at the click. */
  working(): boolean;
  /** The existing worktree functions, unchanged (Task 11 wires them). Each resolves when its work is done. */
  openWorktree(repoId: string): void;            // [칸으로]
  merge(repoId: string): Promise<void>;          // [원본에 반영]: a listed worktree, or this worktree pane's own
  removeWorktree(repoId: string): Promise<void>; // [지우기] / [worktree 지우기]
  addWorktree(): Promise<void>;                  // [worktree에서 AI 추가]
  /** Paints a registered worktree's session lamp, as the rail does. */
  lamp(element: HTMLElement, repoId: string): void;
  counted(n: number | null): void;     // badge and tab label
  focus(): void;
}

type Read = Extract<GitChanges, { ok: true }>;
type Listed = Extract<GitBranches, { ok: true }>;
export type Section = "branches" | "worktrees" | "changes";

// --- What the view shows for a state: pure, tested in git-tab.test.ts. ---

/** The tab's name: "Git", or "Git ±n" while files are changed. */
export function tabLabel(n: number | null): string {
  return n ? `${t("changes.tab")} ±${n}` : t("changes.tab");
}

/** Why no branch can be switched to now: the same for every row, so said once under the section head. */
export function switchBlock(read: GitChanges | undefined, branches: GitBranches | undefined, working: boolean): string | null {
  // Tracked changes only, as git allows. git lists untracked entries last, so those past the cap after one are untracked too.
  const files = read?.ok ? read.status.files : [];
  if (read?.ok && (files.some((f) => f.kind !== "untracked") || (read.status.more > 0 && files.at(-1)?.kind !== "untracked"))) return "git.dirty";
  if (working) return "git.busy";
  if (branches?.ok && branches.orphan) return "git.orphan";
  return null;
}

/** Why this row's switch is off; null when it can be pressed. */
export function switchReason(branch: GitBranch, block: string | null): string | null {
  return block ?? (branch.worktree !== undefined ? "git.inWorktree" : null);
}

/** Delete shows only where `git branch -d` can work: merged, not current, no worktree on it, HEAD on a branch. */
export function canDelete(branch: GitBranch, detached: boolean): boolean {
  return branch.merged && !branch.current && branch.worktree === undefined && !detached;
}

/** Commit, push and pull wait while HEAD is detached or a conflict is open. */
export function actionsBlocked(read: Read): boolean {
  return read.status.head === null || read.status.files.some((f) => f.kind === "conflict");
}

/** The commit button: the checked count, or "commit all" and how many secret files that leaves out; `none` when that leaves nothing. */
export function commitWords(checked: number, files: readonly ChangedFile[]): { label: string; skipped: string | null; none: boolean } {
  if (checked > 0) return { label: t("changes.commit", { n: checked }), skipped: null, none: false };
  const n = files.filter((f) => f.secret).length;
  return { label: t("changes.commitAll"), skipped: n ? t("changes.skipped", { n }) : null, none: n === files.length };
}

/** A worktree's 원본에 반영 shows while it has work left, or when git could not say. */
export function mergeShown(pending: { commits: number; files: number } | undefined): boolean {
  return pending === undefined || pending.commits + pending.files > 0;
}

/** Which sections start open, decided once at the first draw: a pane that stacks them (under 900px) folds branches and worktrees. */
export function sectionsOpen(width: number, worktrees: number): Record<Section, boolean> {
  const wide = width >= 900;
  return { branches: wide, worktrees: wide && worktrees > 0, changes: true };
}

/** Only the first read draws the skeleton: once any read has come back, a refresh keeps what is on screen. */
export function firstRead(read: GitChanges | undefined, loading: boolean): boolean {
  return loading && read === undefined;
}

export type Fix = "pushInTerminal" | "pullInTerminal" | "mergeInTerminal" | "pull" | "openTerminal" | "setEmail" | "retry" | "start" | "installGit" | "githubLogin";
type BandWords = { key: string; fix?: Fix; output?: true };
const bands: Record<GitFailure, BandWords | null> = {
  no_git: { key: "changes.noGit", fix: "installGit" },
  old_git: { key: "changes.oldGit" },
  not_repo: { key: "changes.notRepo", fix: "start" },
  unreachable: { key: "changes.unreachable", fix: "retry" },
  auth: { key: "changes.auth", fix: "pushInTerminal" },
  rejected: { key: "changes.rejected", fix: "pull" },
  not_ff: { key: "changes.notFf", fix: "mergeInTerminal" },
  no_upstream: { key: "changes.noUpstream" },
  would_overwrite: { key: "changes.wouldOverwrite" },
  no_origin: { key: "changes.noOrigin", fix: "openTerminal" },
  hook: { key: "changes.hook", output: true },
  failed: { key: "changes.failed", output: true },
  no_email: { key: "changes.noEmail", fix: "setEmail" },
  locked: { key: "changes.locked", fix: "retry" },
  detached: { key: "changes.detachedHint" },
  nothing: { key: "changes.nothing" },
  cancelled: null,
  dirty: { key: "git.dirty" },
  in_worktree: { key: "git.inWorktree" },
  orphan: { key: "git.orphan" },
  bad_name: { key: "git.badName" },
  exists: { key: "git.exists" },
  not_merged: { key: "git.notMerged" },
  current: { key: "git.deleteCurrent" },
  ignored: { key: "git.ignored" },
};
/**
 * A failure's words and the one button that helps; null when there is nothing to say (the operator cancelled).
 * Outside push and pull, auth and rejected are a hook's own words: plain failed, never a push or pull to run.
 * A push or pull refused a login by github.com (git's words name the remote) gets gh's login instead.
 */
export function failureBand(reason: GitFailure, action: "push" | "pull" | "other", detail = ""): BandWords | null {
  const words = action === "other" && (reason === "auth" || reason === "rejected") ? bands.failed : bands[reason];
  if (action !== "other" && reason === "auth" && /github\.com/i.test(detail)) return { key: "changes.authGithub", fix: "githubLogin" };
  if (words && reason === "auth" && action === "pull") return { ...words, fix: "pullInTerminal" };
  return words;
}

/** "작성자: 이름 <이메일>", saying which part git has not got. */
export function authorText(a: GitAuthor): string {
  const who = a.name || a.email ? `${a.name}${a.name ? " " : ""}<${a.email || t("git.authorNoEmail")}>` : t("git.authorUnset");
  return t("git.author", { who });
}

/** 커밋 opens the author dialog first: git is known to have no email there, which its commit would refuse (no_email). */
export function needsAuthor(a: GitAuthor | null): boolean {
  return a !== null && !a.email;
}

const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["year", 31_536_000], ["month", 2_592_000], ["week", 604_800], ["day", 86_400], ["hour", 3_600], ["minute", 60],
];
/** A commit time (Unix seconds) as "3분 전" in the app's language; under a minute is "지금". */
export function ago(time: number, nowMs: number, locale: string): string {
  const s = time - nowMs / 1000;
  const [unit, size] = units.find(([, size]) => Math.abs(s) >= size) ?? (["second", Infinity] as const);   // under a minute: "now"
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(Math.round(s / size), unit);
}

// --- The view. ---

type Band = { text: string; buttons: Array<[string, () => void]>; output?: string; fromRead?: true };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}
/** The whole text as a tip, only while the element is cut short. */
const clipTip = (e: HTMLElement, text: string) => attachHover(e, () => (e.scrollWidth > e.clientWidth ? text : ""));
const spinner = () => {
  const s = el("span", "lamp");
  s.dataset.glyph = "spinner";
  return s;
};

export function createChangesView(changes: PaneChanges, deps: ChangesDeps): ChangesView {
  const cockpit = window.cockpit;
  const { nodeId, repoId } = changes;
  let read: GitChanges | undefined;
  let last: Read | undefined;          // the last read that worked; kept on screen when the PC drops
  let files: DiffFile[] = [];
  let branches: GitBranches | undefined;
  let worktrees: GitWorktreeRow[] | null = null;
  let author: GitAuthor | null = null;  // the commit author on the folder's PC; null until read
  let checked: Set<string> | undefined; // from initialChecks on the first read, then cut to the paths still there
  const unfolded = new Set<string>();   // secret files whose diff the operator opened
  let open: Record<Section, boolean> | undefined;
  let draftable = false, fetched = false, fetchFailed = false, loading = false, dead = false;
  let busy: string | null = null;       // the key of the action running
  let band: Band | null = null;
  let createNote: string | null = null;
  let message = "", newName = "";
  let current: string | null = null;    // the file the diff last jumped to
  let refocus: string | null = null;
  let asking = false;                   // a confirm is open
  let reads = 0, gen = 0, uid = 0, shownKey = "";

  const element = el("div", "gitTab");
  element.setAttribute("role", "region");
  element.setAttribute("aria-label", "Git");
  const head = el("div", "gitHead");
  const body = el("div", "gitBody");
  // Made once, refilled by each draw, so each keeps its scroll: stacked, `scroll` scrolls; wide, `refs` and `fileBox` do.
  const side = el("div", "gitSide");
  const scroll = el("div", "gitScroll");
  const refs = el("div", "gitRefs");
  const fileBox = el("div", "gitFiles");
  const foot = el("div", "gitFoot");
  scroll.append(refs, fileBox);
  side.append(scroll, foot);
  const empty = el("p", "gitMeta");
  const diff = createDiffView({
    memo: (text) => deps.memo(text),
    canMemo: () => deps.canMemo(),
    toggleFold(path) {
      if (!unfolded.delete(path)) unfolded.add(path);
      showDiff();
    },
  }, {
    binary: (before, after) => t("changes.binary", { before: before ?? "?", after: after ?? "?" }),
    folded: t("changes.folded"),
    tooBig: (total, shown) => t("changes.tooBig", { total, shown }),
    cut: t("changes.cut"),
    notCommitted: t("changes.notCommitted"),
    memo: t("changes.memo"),
    memoPlaceholder: t("changes.memoPlaceholder"),
    deleted: t("changes.memoDeleted"),
  });
  body.append(side, diff.element);
  element.append(head, body);
  element.addEventListener("pointerdown", () => deps.focus());

  // The two text boxes are made once and moved into each redraw, never rebuilt: a
  // rebuilt box would drop a Korean IME composition (a fetch's redraw lands just as
  // typing starts). Their buttons change per draw, so they are found through these.
  let commitButton: HTMLButtonElement | null = null;
  let createButton: HTMLButtonElement | null = null;
  let commitBlocked = false;
  const syncCommit = () => { if (commitButton) commitButton.disabled = busy !== null || commitBlocked || !message.trim(); };
  const syncCreate = () => { if (createButton) createButton.disabled = busy !== null || !newName.trim(); };
  const messageBox = el("textarea");
  messageBox.rows = 2;
  messageBox.placeholder = t("changes.message");
  messageBox.setAttribute("aria-label", t("changes.message"));
  messageBox.dataset.k = "msg";
  messageBox.addEventListener("input", () => {
    message = messageBox.value;
    syncCommit();
  });
  messageBox.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
    e.preventDefault();
    if (commitButton?.isConnected && !commitButton.disabled) commit();
  });
  const nameBox = el("input");
  nameBox.type = "text";
  nameBox.spellcheck = false;
  nameBox.placeholder = t("git.newBranch");
  nameBox.setAttribute("aria-label", t("git.newBranch"));
  nameBox.dataset.k = "newName";
  nameBox.addEventListener("input", () => {
    newName = nameBox.value;
    syncCreate();
  });
  nameBox.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter" && createButton?.isConnected && !createButton.disabled) {
      e.preventDefault();
      void create();
    } else if (e.key === "Escape") {
      nameBox.value = newName = "";
      syncCreate();
    }
  });
  /** Where a kept box goes in the tree being drawn; filled once that tree is in the document. */
  const slots = new Map<HTMLElement, Comment>();
  const slot = (box: HTMLElement): Comment => {
    const mark = document.createComment("");
    slots.set(box, mark);
    return mark;
  };

  /** An action button: off while anything runs, a spinner in the one that runs. `data-k` finds it again after a redraw. */
  function action(cls: string, k: string, label: Array<string | Node>, run: () => void): HTMLButtonElement {
    const b = el("button", cls);
    b.type = "button";
    b.dataset.k = k;
    b.disabled = busy !== null;
    if (busy === k) b.append(spinner());
    b.append(...label);
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (b.getAttribute("aria-disabled") !== "true") run();
    });
    return b;
  }

  /**
   * A row's action: its icon, and its words beside it until the pane is narrow (index.html hides .gitLbl there).
   * The words stay its name, and its tip while hidden; `why`: off, and the tip says why (aria-disabled, not disabled,
   * so the pointer still reaches it).
   */
  function rowAction(cls: string, k: string, icon: keyof typeof lucide, label: string, run: () => void, why?: string | null): HTMLButtonElement {
    const words = el("span", "gitLbl", label);
    const b = action(`paneBtn ${cls}`, k, [...(busy === k ? [] : [lucideIcon(icon)]), words], run);
    b.setAttribute("aria-label", label);
    if (why) b.setAttribute("aria-disabled", "true");
    attachHover(b, () => (why ? t(why) : words.offsetWidth ? "" : label));
    return b;
  }

  // --- Reads. ---

  async function refresh(dial = false): Promise<void> {
    if (dead) return;
    const seq = ++reads;
    loading = true;
    if (last || read) drawHead(); else draw();
    const worktree = deps.repo()?.worktree !== undefined;
    // On its own: the first look for the PC's claude (agentAccounts) can take seconds, and the git reads do not wait on it.
    // It connects on another PC, so only on a read that may.
    if (dial || deps.node()?.kind === "local") void deps.canDraft().catch(() => false).then((can) => {
      if (dead || seq !== reads || can === draftable) return;
      draftable = can;
      // Still reading: that read's draw shows it.
      if (last && !loading) draw();
    });
    // Each on its own: one failing read must not blank the others.
    const [got, gotBranches, gotWorktrees, gotAuthor] = await Promise.all([
      cockpit.gitChanges(nodeId, repoId, dial).catch((): GitChanges => ({ ok: false, reason: "unreachable" })),
      cockpit.gitBranches(nodeId, repoId, dial).catch(() => undefined),
      worktree ? null : cockpit.gitWorktrees(nodeId, repoId, dial).catch(() => null),
      cockpit.gitAuthor(nodeId, repoId, dial).catch(() => null),
    ]);
    if (dead || seq !== reads) return;
    loading = false;
    read = got;
    // A failed read keeps the last good list on screen, as the changes do when the PC drops.
    if (gotBranches?.ok) branches = gotBranches;
    if (gotWorktrees) worktrees = gotWorktrees;
    if (gotAuthor) author = gotAuthor;
    if (band?.fromRead) band = null;
    if (read.ok) {
      const paths = new Set(read.status.files.map((f) => f.path));
      checked = checked ? new Set([...checked].filter((p) => paths.has(p))) : initialChecks(read.status.files);
      if (current !== null && !paths.has(current)) current = null;
      files = parseDiff(read.diff);
      gen++;
      last = read;
      deps.counted(read.status.files.length + read.status.more);
    } else {
      // The badge stays, as readBadge keeps it: a failed read says nothing about the files.
      if (read.reason === "unreachable" && last) band = { text: t("changes.unreachable"), buttons: [[t("changes.retry"), () => void refresh(true)]], fromRead: true };
      else last = undefined;
    }
    draw();
    // Once per tab, ⟳ press or push refused, outside a worktree, on a read the operator asked for: what the remote has, for ↑↓ and pull.
    if (dial && read.ok && read.status.upstream && !fetched && !worktree) {
      fetched = true;
      void cockpit.gitFetch(nodeId, repoId).then((ok) => {
        if (dead) return;
        fetchFailed = !ok;
        if (ok) void refresh(true);
        else drawHead();
      });
    }
  }

  // --- Actions. ---

  function start(k: string): void {
    busy = k;
    band = null;
    createNote = null;
    refocus = k;
    draw();
  }

  /** Runs one write, says why it failed, then reads again. */
  async function run(k: string, work: () => Promise<GitDone | void>, ok?: () => void): Promise<void> {
    if (busy !== null || dead) return;
    start(k);
    const done = await work().catch((): GitDone => ({ ok: false, reason: "unreachable" }));
    busy = null;
    if (dead) return;
    if (done && !done.ok) failed(done.reason, done.detail, k, () => void run(k, work, ok));
    else ok?.();
    await refresh(true);
  }

  function failed(reason: GitFailure, detail: string | undefined, k: string, retry: () => void): void {
    if (reason === "bad_name" || reason === "exists") {
      createNote = t(reason === "exists" ? "git.exists" : "git.badName");
      refocus = "newName";
      return;
    }
    const words = failureBand(reason, k === "push" ? "push" : k === "pull" ? "pull" : "other", detail);
    if (!words) return;
    if (k === "push" && reason === "rejected") fetched = false;   // the read after fetches, so ↓ shows what the remote has
    const fixes: Record<Fix, [string, () => void]> = {
      pushInTerminal: [t("changes.pushInTerminal"), () => deps.typeInTerminal("git push")],
      pullInTerminal: [t("changes.pullInTerminal"), () => deps.typeInTerminal("git pull --ff-only")],
      mergeInTerminal: [t("changes.mergeInTerminal"), () => deps.typeInTerminal("git pull --no-rebase --no-edit")],
      pull: [t("changes.pull"), () => void pull()],
      openTerminal: [t("changes.openTerminal"), () => deps.typeInTerminal("")],
      setEmail: [t("changes.setEmail"), () => editAuthor()],
      retry: [t("changes.retry"), retry],
      start: [t("worktree.init"), () => void initRepo()],
      installGit: [t("changes.installGit"), () => deps.installGit()],
      githubLogin: [t("changes.githubLogin"), () => deps.githubLogin()],
    };
    band = { text: t(words.key), buttons: words.fix ? [fixes[words.fix]] : [] };
    if (words.output && detail) band.output = detail;
  }

  /** Asks with Cancel as the default; a second click while a question is open asks nothing (false). */
  async function confirm(message: string, yes: string, detail?: string): Promise<boolean> {
    if (asking) return false;
    asking = true;
    try {
      return await deps.ask(message, [yes, t("common.cancel")], 1, 1, detail) === 0;
    } finally {
      asking = false;
    }
  }

  const pull = () => run("pull", () => cockpit.gitPull(nodeId, repoId));
  const initRepo = () => run("start", () => cockpit.gitStart(nodeId, repoId));

  async function switchTo(name: string): Promise<void> {
    // Main checks the tree, the worktrees and HEAD again; only the renderer knows whether the AI works.
    if (deps.working()) {
      band = { text: t("git.busy"), buttons: [] };
      return draw();
    }
    await run(`sw:${name}`, () => cockpit.gitSwitch(nodeId, repoId, name));
  }

  async function deleteBranch(name: string): Promise<void> {
    if (busy !== null) return;
    if (!await confirm(t("git.deleteAsk", { name }), t("git.delete"))) return;
    await run(`del:${name}`, () => cockpit.gitDeleteBranch(nodeId, repoId, name));
  }

  async function discard(f: ChangedFile): Promise<void> {
    if (busy !== null) return;
    const fresh = f.kind === "untracked" || f.kind === "added" || f.kind === "renamed";
    if (!await confirm(t("changes.discardAsk", { path: f.path }), t("changes.discard"), fresh ? t("changes.discardNew") : undefined)) return;
    await run(`disc:${f.path}`, () => cockpit.gitDiscard(nodeId, repoId, f.path));
  }

  async function check(f: ChangedFile, on: boolean): Promise<void> {
    if (on && f.secret && !await confirm(t("changes.secretAsk"), t("changes.secretAdd"), f.path)) return draw();
    if (on) checked?.add(f.path); else checked?.delete(f.path);
    draw();
  }

  function commit(): void {
    if (needsAuthor(author)) return editAuthor(commit);
    const text = message;
    void run("commit", () => cockpit.gitCommit(nodeId, repoId, text, [...(checked ?? [])]), () => {
      message = "";
      checked = new Set();
    });
  }

  async function draft(): Promise<void> {
    if (busy !== null) return;
    if (message.trim() && !await confirm(t("changes.draftReplace"), t("changes.draft"))) return;
    const before = message;
    start("draft");
    refocus = "msg";
    const got = await cockpit.gitDraft(nodeId, repoId, [...(checked ?? [])]).catch(() => ({ ok: false as const, detail: "" }));
    busy = null;
    if (dead) return;
    // The box stays usable while the draft is made: what was typed meanwhile is replaced only after asking.
    if (got.ok) {
      if (message === before || await confirm(t("changes.draftReplace"), t("changes.draft"))) message = got.text;
      if (dead) return;
    } else band = { text: [t("changes.draftFailed"), got.detail.split("\n")[0]].filter(Boolean).join(": "), buttons: [] };
    draw();
  }

  /** Name and email into that PC's global git config; a save that went through reads the tab again, or goes on to `then`. */
  function editAuthor(then?: () => void): void {
    const { dialog, head: title, body: form, foot } = dialogShell();
    title.textContent = t("git.authorTitle");
    dialog.setAttribute("aria-label", t("git.authorTitle"));
    const field = (label: string, value: string) => {
      const box = el("input");
      box.type = "text";
      box.spellcheck = false;
      box.value = value;
      const caption = el("label", "", label);
      caption.append(box);
      form.append(caption);
      return box;
    };
    const name = field(t("git.authorName"), author?.name ?? "");
    const email = field(t("git.authorEmail"), author?.email ?? "");
    form.append(el("p", "setNote", t("git.authorNote")));
    const said = el("p", "setNote bad");
    const row = el("div", "setButtons");
    const save = el("button", "go", t("git.authorSave"));
    const cancel = el("button", "", t("common.cancel"));
    save.type = cancel.type = "button";
    row.append(save, cancel);
    foot.append(said, row);
    const sync = () => { save.disabled = !authorOk(name.value, email.value); };
    form.addEventListener("input", sync);
    cancel.addEventListener("click", () => dialog.close());
    const submit = async () => {
      if (save.disabled) return;
      save.disabled = true;
      said.textContent = "";
      const done = await cockpit.gitSetAuthor(nodeId, repoId, name.value, email.value).catch((): GitDone => ({ ok: false, reason: "unreachable" }));
      if (!done.ok) {
        said.textContent = [t("git.authorFailed"), done.detail?.split("\n")[0]].filter(Boolean).join(": ");
        return sync();
      }
      // Closed while it saved (Esc, 취소): the author is kept, but nothing goes on to commit.
      const left = !dialog.open;
      dialog.close();
      if (!then || left) return void refresh(true);
      author = { name: name.value.trim(), email: email.value.trim() };   // what was saved; then's own read confirms it
      then();
    };
    save.addEventListener("click", () => void submit());
    form.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) void submit();
    });
    dialog.addEventListener("close", () => dialog.remove());
    sync();
    dialog.showModal();
    name.focus();
  }

  function jump(path: string, row: HTMLElement): void {
    current = path;
    for (const r of side.querySelectorAll("li[aria-current]")) r.removeAttribute("aria-current");
    row.setAttribute("aria-current", "true");
    diff.scrollTo(path);
  }

  // --- Drawing. ---

  function draw(): void {
    if (dead) return;
    const active = document.activeElement;
    const kept = active instanceof HTMLElement && element.contains(active) ? active.dataset.k : undefined;
    const caret = active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && active.type === "text") ? [active.selectionStart, active.selectionEnd] as const : undefined;
    const scrollers = [scroll, refs, fileBox];
    const tops = scrollers.map((e) => e.scrollTop);
    drawHead();
    for (const n of element.querySelectorAll(":scope > .paneNotice")) n.remove();
    const notes: HTMLElement[] = [];
    if (last?.status.files.some((f) => f.kind === "conflict")) notes.push(el("div", "note paneNotice", t("changes.inProgress")));
    if (band) notes.push(bandElement(band));
    body.before(...notes);
    body.querySelector(":scope > .paneMessage")?.remove();
    const old = [refs, fileBox, foot].flatMap((box) => [...box.childNodes]);
    commitButton = createButton = null;
    slots.clear();
    if (read && !read.ok && !last) body.append(paneMessage(read.reason));
    else if (last) drawSections(last);
    else if (firstRead(read, loading)) drawSkeleton();
    for (const [box, mark] of slots) {
      const parent = mark.parentNode as (ParentNode & { moveBefore?(node: Node, child: Node | null): void }) | null;
      if (parent?.moveBefore && box.isConnected) parent.moveBefore(box, mark);
      else mark.replaceWith(box);
      mark.remove();
    }
    for (const n of old) n.remove();
    scrollers.forEach((e, i) => { e.scrollTop = tops[i]!; });
    showDiff();
    // Focus stays where it was, or returns to the button whose action just ended.
    const held = active instanceof HTMLElement && active.isConnected && document.activeElement === active;
    const want = held ? null : kept ?? (busy === null && active === document.body ? refocus : null);
    if (busy === null) refocus = null;
    const back = want ? [...element.querySelectorAll<HTMLElement>("[data-k]")].find((e) => e.dataset.k === want) : undefined;
    back?.focus();
    if (caret && kept && (back instanceof HTMLTextAreaElement || back instanceof HTMLInputElement)) back.setSelectionRange(caret[0], caret[1]);
  }

  function drawHead(): void {
    element.setAttribute("aria-busy", String(loading || busy !== null));
    const parts: Array<Node | string> = [];
    if (last) {
      const s = last.status;
      parts.push(lucideIcon("gitBranch"));
      const name = el("span", s.head === null ? "gitName wtWarn" : "gitName", s.head ?? t("changes.detached", { oid: (s.oid ?? "").slice(0, 7) }));
      clipTip(name, name.textContent ?? "");
      parts.push(name);
      const own = deps.repo()?.worktree;
      if (own) {
        if (last.baseAhead !== undefined) parts.push(el("span", "", t("changes.baseAhead", { base: own.base, n: last.baseAhead })));
      } else if (s.upstream) parts.push(el("span", "", `→ ${s.upstream}`));
      if (last.sub) parts.push(el("span", "", t("changes.repoWide")));
      if (!own && s.upstream && s.ahead !== undefined) {
        const ab = el("span");
        ab.append(el(s.ahead ? "strong" : "span", "", `↑${s.ahead}`), ` ↓${s.behind ?? 0}`);
        parts.push(ab);
      }
      if (fetchFailed) parts.push(el("span", "", t("changes.fetchFailed")));
    } else if (firstRead(read, loading)) {
      // The frame at once, a bar where the name goes; the words are for screen readers only.
      const bar = el("span", "gitSkel");
      bar.setAttribute("role", "status");
      bar.setAttribute("aria-label", t("files.loading"));
      parts.push(lucideIcon("gitBranch"), bar);
    } else if (loading) {
      const status = el("span", "", t("files.loading"));
      status.setAttribute("role", "status");
      parts.push(spinner(), status);
    }
    if (author) {
      const who = el("button", author.email ? "paneBtn gitAuthor" : "paneBtn gitAuthor wtWarn", authorText(author));
      who.type = "button";
      who.dataset.k = "author";
      who.addEventListener("click", () => editAuthor());
      attachHover(who, () => t("git.authorEdit"));
      parts.push(who);
    }
    const again = action("paneBtn", "refresh", [loading ? spinner() : lucideIcon("rotateCw")], () => {
      band = null;
      createNote = null;
      fetched = false;
      void refresh(true);
    });
    again.setAttribute("aria-label", t("compare.refresh"));
    attachHover(again, () => t("compare.refresh"));
    const had = head.contains(document.activeElement);
    head.replaceChildren(...parts, ...(last || !loading || !read ? [again] : []));
    if (had) again.focus();
  }

  function bandElement(b: Band): HTMLElement {
    const bar = el("div", "note bad paneNotice");
    bar.setAttribute("role", "alert");
    // With git's output, the sentence is what opens it.
    if (b.output) {
      const more = el("details");
      more.append(el("summary", "", b.text), el("pre", "", b.output));
      bar.append(more);
    } else bar.append(b.text);
    for (const [label, go] of b.buttons) {
      const button = el("button", "railBtn", label);
      button.type = "button";
      button.disabled = busy !== null;
      button.addEventListener("click", () => {
        band = null;
        bar.remove();
        go();
      });
      bar.append(button);
    }
    return bar;
  }

  function paneMessage(reason: "no_git" | "not_repo" | "unreachable"): HTMLElement {
    const box = el("div", "paneMessage");
    box.append(el("p", "", t(bands[reason]!.key)));
    const row = el("div", "row");
    if (reason === "not_repo") {
      box.append(el("p", "", t("worktree.askInitDetail")));
      row.append(action("go", "start", [t("worktree.init")], () => void initRepo()));
    } else if (reason === "unreachable") row.append(action("", "retry", [t("changes.retry")], () => void refresh(true)));
    else {
      box.append(el("p", "", t("changes.installGitHint")));
      row.append(action("go", "installGit", [t("changes.installGit")], () => deps.installGit()));
    }
    if (row.childElementCount) box.append(row);
    return box;
  }

  /** `count` null: not read yet, a bar in its place. Before the first read `open` waits for the worktree count, so the skeleton opens as this width would and keeps no toggle. */
  function section(name: Section, title: string, count: number | null): HTMLDetailsElement {
    const sec = el("details", "gitSec");
    const o = open;
    sec.open = (o ?? sectionsOpen(element.clientWidth, 1))[name];
    if (o) sec.addEventListener("toggle", () => { o[name] = sec.open; });
    const summary = el("summary", "gitSecHead");
    summary.dataset.k = `sec:${name}`;
    summary.append(lucideIcon("chevronDown"), title, count === null ? el("span", "gitSkel gitSkelCount") : el("span", "gitMeta", String(count)));
    sec.append(summary);
    return sec;
  }

  function drawSections(r: Read): void {
    const repo = deps.repo();
    const own = repo?.worktree !== undefined;
    open ??= sectionsOpen(element.clientWidth, own ? 1 : worktrees?.length ?? 0);
    if (branches?.ok) refs.append(branchSection(branches, r, own));
    if (own && repo) refs.append(ownWorktreeSection(repo, r));
    else if (worktrees) refs.append(worktreeSection(worktrees));
    fileBox.append(changeSection(r));
    foot.append(compose(r, own));
  }

  /** The first read on its way: the section heads and a disabled commit box as they will be, a shimmering bar where each row goes. */
  function drawSkeleton(): void {
    const own = deps.repo()?.worktree !== undefined;
    const widths = ["58%", "42%", "66%"];
    const skel = (name: Section, title: string, rows: number, box = false) => {
      const sec = section(name, title, own && name === "worktrees" ? 1 : null);
      const list = el("ul");
      list.setAttribute("aria-hidden", "true");
      for (let i = 0; i < rows; i++) {
        const row = el("li", "gitRow gitSkelRow");
        const bar = el("span", "gitSkel");
        bar.style.width = widths[i % widths.length]!;
        row.append(el("span", box ? "gitSkel gitSkelBox" : ""), bar, el("span", "gitSkel gitSkelMeta"));
        list.append(row);
      }
      sec.append(list);
      return sec;
    };
    refs.append(skel("branches", t("git.branches"), 3), skel("worktrees", t("git.worktrees"), own ? 1 : 2));
    fileBox.append(skel("changes", t("git.changes"), 3, true));
    const off = (cls: string, label: Array<string | Node>) => {
      const b = el("button", cls);
      b.type = "button";
      b.disabled = true;
      b.append(...label);
      return b;
    };
    const box = el("div", "gitCompose");
    const field = el("div", "gitMessage");
    const text = el("textarea");
    text.rows = 2;
    text.disabled = true;
    text.placeholder = t("changes.message");
    text.setAttribute("aria-label", t("changes.message"));
    field.append(text);
    const row = el("div", "row");
    row.append(off("go commit", [lucideIcon("check"), t("changes.commitAll")]));
    if (!own) row.append(off("", [lucideIcon("arrowUp"), t("changes.push")]), off("", [lucideIcon("arrowDown"), t("changes.pull")]));
    box.append(field, row);
    if (own) box.append(el("div", "gitMeta", t("changes.worktreeHint")));
    foot.append(box);
  }

  function branchSection(b: Listed, r: Read, own: boolean): HTMLElement {
    const sec = section("branches", t("git.branches"), b.branches.length + b.more);
    const block = switchBlock(r, b, deps.working());
    const line = (key: string, status = false) => {
      const p = el("div", "gitMeta", t(key));
      if (status) p.setAttribute("role", "status");
      sec.append(p);
    };
    if (own) line("git.readOnly");
    else {
      if (b.detached && block !== "git.orphan") line("changes.detachedHint");
      if (block && b.branches.some((x) => !x.current)) line(block, true);
    }
    const list = el("ul");
    for (const x of b.branches) {
      const row = el("li", "gitRow");
      if (x.current) {
        row.dataset.current = "";
        const mark = lucideIcon("check");
        mark.setAttribute("role", "img");
        mark.setAttribute("aria-label", t("git.current"));
        row.append(mark);
      } else row.append(el("span"));
      const name = el("span", "gitName", x.name);
      clipTip(name, x.name);
      const meta: string[] = [];
      if (x.upstream && x.ahead !== undefined) meta.push(`↑${x.ahead} ↓${x.behind ?? 0}`);
      if (x.gone) meta.push(t("git.gone"));
      if (x.time) meta.push(ago(x.time, Date.now(), currentLocale()));
      if (x.worktree !== undefined) meta.push(t("git.usedByWorktree"));
      row.append(name, el("span", "gitMeta", meta.join(" · ")));
      if (!own && !x.current) {
        const acts = el("div", "gitActs");
        const reason = switchReason(x, block);
        acts.append(rowAction(reason ? "" : "hov", `sw:${x.name}`, "arrowLeftRight", t("git.switch"), () => void switchTo(x.name), reason));
        if (canDelete(x, b.detached)) acts.append(rowAction("stop hov", `del:${x.name}`, "trash2", t("git.delete"), () => void deleteBranch(x.name)));
        row.append(acts);
      }
      list.append(row);
    }
    if (b.more) list.append(moreRow(t("git.moreBranches", { n: b.more })));
    sec.append(list);
    if (!own) {
      const row = el("div", "gitNew");
      if (nameBox.value !== newName) nameBox.value = newName;
      createButton = action("", "create", [t("git.create")], () => void create());
      syncCreate();
      row.append(slot(nameBox), createButton);
      sec.append(row);
      if (createNote) {
        const note = el("div", "note bad", createNote);
        note.setAttribute("role", "alert");
        sec.append(note);
      }
    }
    return sec;
  }

  function create(): Promise<void> {
    const name = newName;
    return run("create", () => cockpit.gitCreateBranch(nodeId, repoId, name), () => { newName = ""; });
  }

  function moreRow(text: string): HTMLElement {
    const row = el("li", "gitRow");
    row.append(el("span"), el("span", "gitMeta", text));
    return row;
  }

  /** A worktree row: lamp or folder mark, the name over its meta line, then the buttons. */
  function worktreeRow(mark: HTMLElement, name: string, meta: string[], acts: HTMLButtonElement[], mono = false): HTMLElement {
    const row = el("li", "gitRow");
    const text = el("div", "wsText");
    const title = el("span", mono ? "wsName gitName" : "wsName", name);
    clipTip(title, name);
    text.append(title, el("span", "wsMeta", meta.join(" · ")));
    const box = el("div", "gitActs");
    box.append(...acts);
    row.append(mark, text, box);
    return row;
  }

  function lampOf(id: string): HTMLElement {
    const lamp = el("span", "lamp");
    deps.lamp(lamp, id);
    return lamp;
  }

  function worktreeSection(rows: GitWorktreeRow[]): HTMLElement {
    const sec = section("worktrees", t("git.worktrees"), rows.length);
    const list = el("ul");
    const repos = deps.node()?.repos ?? [];
    for (const w of rows) {
      const branch = w.branch ?? "HEAD";
      const id = w.repoId;
      if (id === undefined) {
        const mark = lucideIcon("folder");
        list.append(worktreeRow(mark, w.path, [branch, t("git.outside"), ...(w.prunable ? [t("git.noFolder")] : [])], [], true));
        continue;
      }
      const label = repos.find((r) => r.id === id)?.label ?? w.path.split(/[\\/]/).filter(Boolean).at(-1) ?? w.path;
      const meta = [branch, ...(w.pending ? [t("git.pending", w.pending)] : []), ...(w.prunable ? [t("git.noFolder")] : [])];
      // The hover-only buttons first and 원본에 반영 last, so their kept space never pushes it off the right edge.
      const acts = [
        rowAction("hov", `go:${id}`, "arrowRight", t("git.toPane"), () => deps.openWorktree(id)),
        rowAction("stop hov", `rm:${id}`, "trash2", t("git.delete"), () => void run(`rm:${id}`, () => deps.removeWorktree(id))),
      ];
      if (mergeShown(w.pending)) acts.push(rowAction("", `merge:${id}`, "gitMerge", t("worktree.merge"), () => void run(`merge:${id}`, () => deps.merge(id))));
      list.append(worktreeRow(lampOf(id), label, meta, acts));
    }
    sec.append(list);
    const add = el("div", "gitNew");
    add.append(action("", "wt:add", [lucideIcon("gitBranchPlus"), t("worktree.add")], () => void run("wt:add", () => deps.addWorktree())));
    sec.append(add);
    return sec;
  }

  /** A worktree pane's own row; the numbers come from this read, not another one. */
  function ownWorktreeSection(repo: RepoConfig, r: Read): HTMLElement {
    const wt = repo.worktree!;
    const sec = section("worktrees", t("git.worktrees"), 1);
    const pending = r.baseAhead === undefined ? undefined : { commits: r.baseAhead, files: r.status.files.length + r.status.more };
    const meta = [wt.branch, `base ${wt.base}`, ...(pending ? [t("git.pending", pending)] : [])];
    const acts = [rowAction("stop hov", "rm", "trash2", t("worktree.remove"), () => void run("rm", () => deps.removeWorktree(repo.id)))];
    if (mergeShown(pending)) acts.push(rowAction("", "merge", "gitMerge", t("worktree.merge"), () => void run("merge", () => deps.merge(repo.id))));
    const list = el("ul");
    list.append(worktreeRow(lampOf(repo.id), repo.label, meta, acts));
    sec.append(list);
    return sec;
  }

  function changeSection(r: Read): HTMLElement {
    const s = r.status;
    const sec = section("changes", t("git.changes"), s.files.length + s.more);
    if (!s.files.length) sec.append(el("div", "gitMeta", t("changes.none")));
    else {
      const list = el("ul");
      for (const f of s.files) list.append(fileRow(f));
      if (s.more) list.append(moreRow(t("changes.more", { n: s.more })));
      sec.append(list);
    }
    return sec;
  }

  function fileRow(f: ChangedFile): HTMLElement {
    const row = el("li", "gitRow");
    if (f.path === current) row.setAttribute("aria-current", "true");
    const id = `gitFile${++uid}`;
    const box = el("input");
    box.type = "checkbox";
    box.checked = checked?.has(f.path) ?? false;
    box.disabled = busy !== null;
    box.dataset.k = `chk:${f.path}`;
    box.setAttribute("aria-labelledby", id);
    box.addEventListener("change", () => void check(f, box.checked));
    row.append(box);
    if (f.secret) {
      const warn = el("span", "wtWarn", "⚠");
      warn.setAttribute("role", "img");
      warn.setAttribute("aria-label", t("git.secretHint"));
      attachHover(warn, () => t("git.secretHint"));
      row.append(warn);
    }
    // Not an action: the diff can be read while one runs.
    const name = el("button", "gitName");
    name.type = "button";
    name.id = id;
    name.dataset.k = `file:${f.path}`;
    name.setAttribute("aria-label", f.path);
    const slash = f.path.lastIndexOf("/");
    name.append(f.path.slice(slash + 1));
    if (slash >= 0) name.append(" ", el("span", "gitMeta", f.path.slice(0, slash + 1)));
    clipTip(name, f.from !== undefined ? `${f.from} → ${f.path}` : f.path);
    name.addEventListener("click", () => jump(f.path, row));
    const kind = el("span", "gitMeta", [t(`changes.kind.${f.kind}`), ...(f.staged ? [t("changes.stagedOutside")] : [])].join(" · "));
    kind.dataset.kind = f.kind;
    const acts = el("div", "gitActs");
    acts.append(rowAction("stop hov icon", `disc:${f.path}`, "undo2", t("changes.discard"), () => void discard(f)));
    row.append(name, kind, acts);
    return row;
  }

  function compose(r: Read, own: boolean): HTMLElement {
    const s = r.status;
    const blocked = actionsBlocked(r);
    const box = el("div", "gitCompose");
    const row = el("div", "row");
    if (s.files.length) {
      if (messageBox.value !== message) messageBox.value = message;
      const words = commitWords(checked?.size ?? 0, s.files);
      commitButton = action("go commit", "commit", [lucideIcon("check"), words.label], commit);
      commitBlocked = blocked || words.none;
      syncCommit();
      const field = el("div", "gitMessage");
      field.append(slot(messageBox));
      if (draftable) field.append(action("paneBtn gitDraft", "draft", [lucideIcon("sparkles"), t("changes.draft")], () => void draft()));
      box.append(field);
      row.append(commitButton);
      if (words.skipped) row.append(el("span", "gitMeta", words.skipped));
    }
    if (!own) {
      const ahead = s.ahead ?? 0;
      const push = action("", "push", ahead ? [t("changes.pushAhead", { n: ahead })] : [lucideIcon("arrowUp"), t("changes.push")], () => void run("push", () => cockpit.gitPush(nodeId, repoId)));
      const down = action("", "pull", [lucideIcon("arrowDown"), t("changes.pull")], () => void pull());
      if (blocked) push.disabled = down.disabled = true;
      row.append(push, down);
    }
    if (row.childElementCount) box.append(row);
    if (own) box.append(el("div", "gitMeta", t("changes.worktreeHint")));
    return box;
  }

  function showDiff(): void {
    if (!last) return;
    const secret = new Set(last.status.files.filter((f) => f.secret).map((f) => f.path));
    const picked = checked ?? new Set<string>();
    // With checks, what is not checked stays out of the commit; with none, the secret files do.
    const excluded = (path: string) => (picked.size ? !picked.has(path) : secret.has(path));
    const folded = new Set([...secret].filter((p) => !unfolded.has(p)));
    const key = [String(gen), [...picked].join("\0"), [...folded].join("\0")].join("\n");
    if (key === shownKey) return;
    shownKey = key;
    diff.show(files, { cut: last.cut, excluded, folded, secret: (path) => secret.has(path) });
    const none = !last.status.files.length;
    diff.element.style.display = none ? "none" : "";
    empty.textContent = t("changes.none");
    if (none) body.append(empty); else empty.remove();
  }

  return {
    element,
    shown: (dial) => void refresh(dial),
    refresh,
    destroy() {
      dead = true;
      diff.destroy();
    },
  };
}
