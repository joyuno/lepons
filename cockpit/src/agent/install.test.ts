import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { agents } from "./agents.ts";
import { accountAction, agentPath, canTypeInto, freshWindowsPath, ghLoginLine, gitInstallLine, installBlock, installLine, installQuestion, loginPrompt, loginReply, loginWatch, outputTail, regValue, sudoAsks, terminalShell, tmuxInstallLine } from "./install.ts";

test("the installer line a plain session gets: Windows for this PC on Windows and a remote Windows PC", () => {
  assert.equal(terminalShell({ kind: "local" }, "win32"), "cmd");
  assert.equal(terminalShell({ kind: "local" }, "darwin"), "posix");
  assert.equal(terminalShell({ kind: "ssh" }, "win32"), "posix");
  // A remote Windows PC runs Git Bash, but the POSIX installers refuse it.
  assert.equal(terminalShell({ kind: "ssh", windows: true }, "darwin"), "cmd");
});

test("the installer is typed only into a terminal just started, never a reattached tmux one", () => {
  assert.equal(canTypeInto({ kind: "local" }, false), true);
  assert.equal(canTypeInto({ kind: "ssh", useTmux: false }, false), true);
  assert.equal(canTypeInto({ kind: "local" }, true), false);
  assert.equal(canTypeInto({ kind: "ssh", useTmux: true }, false), false);
});

test("install lines are the official ones, run from the home folder, PowerShell wrapped for cmd.exe", () => {
  // A subshell: the terminal it is typed into stays in its folder.
  assert.equal(installLine("claude", "posix"), "(cd ~ && curl -fsSL https://claude.ai/install.sh | bash)");
  assert.equal(installLine("codex", "posix"), "(cd ~ && curl -fsSL https://chatgpt.com/codex/install.sh | sh)");
  // `~`, not $HOME: the line is also typed into Git Bash, which would expand $HOME inside the double quotes first.
  assert.equal(installLine("claude", "cmd"), 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Set-Location ~; irm https://claude.ai/install.ps1 | iex"');
  // Codex's official Windows line already goes through PowerShell.
  assert.equal(installLine("codex", "cmd"), 'powershell -ExecutionPolicy ByPass -c "Set-Location ~; irm https://chatgpt.com/codex/install.ps1 | iex"');
  assert.equal(installLine("agent", "posix"), "(cd ~ && curl https://cursor.com/install -fsS | bash)");
  assert.equal(installLine("agent", "cmd"), `powershell -NoProfile -ExecutionPolicy Bypass -Command "Set-Location ~; irm 'https://cursor.com/install?win32=true' | iex"`);
  assert.equal(installLine("opencode", "cmd"), 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Set-Location ~; npm install -g opencode-ai"');
});

test("the installers' folders go on PATH after what is there, under a home with spaces and Korean in it", () => {
  const path = (setup: string) => spawnSync("sh", ["-c", `HOME='/home/내 이름'; PATH=/nonexistent; unset LOCALAPPDATA; ${setup} ${agentPath}; printf '%s' "$PATH"`], { encoding: "utf8" });
  const base = "/nonexistent:/home/내 이름/.local/bin:/home/내 이름/.grok/bin:/home/내 이름/.opencode/bin";
  assert.deepEqual([path("").stdout, path("").stderr], [base, ""]);
  // Git Bash: Antigravity's %LOCALAPPDATA%\agy\bin, through cygpath; without cygpath, quietly nothing.
  const local = String.raw`LOCALAPPDATA='C:\Users\내 이름\AppData\Local';`;
  assert.equal(path(`${local} cygpath() { [ "$1" = -u ] && echo "/c/Users/내 이름/AppData/Local"; };`).stdout, `${base}:/c/Users/내 이름/AppData/Local/agy/bin`);
  assert.deepEqual([path(local).stdout, path(local).stderr], [base, ""]);
  // export, which fish takes as well as sh does.
  assert.match(agentPath, /^export PATH="/);
});

const t = (key: string, vars: Record<string, string> = {}) => `${key}${JSON.stringify(vars)}`;

test("one question however many sessions came back without their agent", () => {
  const one = installQuestion([{ machine: "이 PC", agent: "claude" }, { machine: "이 PC", agent: "claude" }], t);
  assert.equal(one.message, 'install.ask{"machine":"이 PC","agent":"Claude Code"}');
  const many = installQuestion([
    { machine: "이 PC", agent: "claude" },
    { machine: "mac", agent: "codex" },
    { machine: "이 PC", agent: "claude" },
  ], t);
  assert.equal(many.message, "install.askMany{}");
  assert.match(many.detail, /· 이 PC — Claude Code\n· mac — Codex\n/);
});

test("Windows PATH is re-read from the registry, expanded, without duplicates", () => {
  const output = "\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    %USERPROFILE%\\.local\\bin;C:\\Tools\r\n\r\n";
  assert.equal(regValue(output), "%USERPROFILE%\\.local\\bin;C:\\Tools");
  assert.equal(regValue("ERROR: The system was unable to find the specified registry key or value."), "");
  assert.equal(
    freshWindowsPath("C:\\Windows;C:\\tools", "C:\\Windows", regValue(output), { UserProfile: "C:\\Users\\me" }),
    "C:\\Windows;C:\\Users\\me\\.local\\bin;C:\\Tools",
  );
  // Claude Code's installer puts it in .local\bin and leaves PATH alone: that folder comes last, once.
  assert.equal(
    freshWindowsPath("C:\\Windows", "C:\\Windows", "", {}, ["C:\\Users\\me\\.local\\bin"]),
    "C:\\Windows;C:\\Users\\me\\.local\\bin",
  );
  assert.equal(
    freshWindowsPath("C:\\Windows", "C:\\Windows", regValue(output), { UserProfile: "C:\\Users\\me" }, ["c:\\users\\me\\.local\\bin"]),
    "C:\\Windows;C:\\Users\\me\\.local\\bin;C:\\Tools",
    "already on PATH: not twice",
  );
});

test("the AI accounts tab's button: install what is missing, sign in what is not, by that PC's way", () => {
  const local = { kind: "local" as const };
  const remote = { kind: "ssh" as const };
  assert.deepEqual(accountAction({ kind: "claude" }, local, "darwin"), { action: "install", line: installLine("claude", "posix") });
  assert.deepEqual(accountAction({ kind: "claude" }, { kind: "ssh", windows: true }, "darwin"), { action: "install", line: installLine("claude", "cmd") });
  assert.equal(accountAction({ kind: "claude", version: "2", signedIn: true }, local, "win32"), undefined);
  assert.equal(accountAction({ kind: "claude", unknown: true }, remote, "win32"), undefined);
  assert.deepEqual(accountAction({ kind: "codex", version: "1", signedIn: false }, local, "win32"), { action: "login", line: "codex login" });
  // A Mac's or Linux PC's own terminal lacks the installer's folder as well.
  assert.deepEqual(accountAction({ kind: "claude", version: "2", signedIn: false }, local, "darwin"), { action: "login", line: `${agentPath}; ${agents.claude.loginCommand}` });
  // The browser callback to localhost cannot reach a remote PC.
  // Typed into a remote PC's plain terminal, whose PATH may lack where the installer put it.
  assert.deepEqual(accountAction({ kind: "codex", version: "1" }, remote, "win32"), { action: "login", line: `${agentPath}; codex login --device-auth` });
  assert.deepEqual(accountAction({ kind: "agent", version: "1" }, remote, "win32"), { action: "login", line: `${agentPath}; NO_OPEN_BROWSER='1' cursor-agent login` });
});

test("a hidden sign-in's address and code are read off its output, ANSI and wrapping and all", () => {
  const claude = "\x1b[?25l\x1b[2K\x1b[1GBrowser didn't open? Use the url below to sign in (c to copy)\r\n\r\n" +
    "\x1b[2mhttps://claude.ai/oauth/authorize?code=true&client_id=9d1c250a&response_type=code&redirect_uri=https%3A%2F%2Fconsole.anthro\x1b[22m\r\n" +
    "\x1b[2mpic.com%2Foauth%2Fcode%2Fcallback&scope=user%3Ainference&state=Qx7_kP2\x1b[22m\r\n\r\n" +
    "Paste code here if prompted > ";
  assert.deepEqual(loginPrompt(claude), {
    url: "https://claude.ai/oauth/authorize?code=true&client_id=9d1c250a&response_type=code&redirect_uri=https%3A%2F%2Fconsole.anthropic.com%2Foauth%2Fcode%2Fcallback&scope=user%3Ainference&state=Qx7_kP2",
  });
  const codex = "Welcome to Codex [v0.48.0]\r\n\x1b[2mOpenAI's command-line coding agent\x1b[0m\r\n\r\n" +
    "Follow these steps to sign in with ChatGPT using device code authorization:\r\n\r\n" +
    "1. Open this link in your browser and sign in to your account\r\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\r\n\r\n" +
    "2. Enter this one-time code \x1b[90m(expires in 15 minutes)\x1b[0m\r\n   \x1b[94mK7QM-2XW9P\x1b[0m\r\n\r\n" +
    "\x1b[90mDevice codes are a common phishing target. Never share this code.\x1b[0m\r\n";
  assert.deepEqual(loginPrompt(codex), { url: "https://auth.openai.com/codex/device", code: "K7QM-2XW9P" });
  // Cursor prints a link to open and waits with a spinner redrawn by \r.
  const cursor = "\r\nOpen the following link to authenticate:\r\n\r\n" +
    "\x1b]8;;https://cursor.com/loginDeepControl?challenge=aB3_x&uuid=5f2e-41&mode=login\x07https://cursor.com/loginDeepControl?challenge=aB3_x&uuid=5f2e\x1b]8;;\x07\r\n" +
    "\r\n⠋ Waiting for browser authentication...\r⠙ Waiting for browser authentication...";
  assert.deepEqual(loginPrompt(cursor), { url: "https://cursor.com/loginDeepControl?challenge=aB3_x&uuid=5f2e-41&mode=login" });
  assert.deepEqual(loginPrompt("Opening https://accounts.x.ai/sign-in?redirect=grok-cli.\r\nWaiting for sign-in"), { url: "https://accounts.x.ai/sign-in?redirect=grok-cli" });
  assert.deepEqual(loginPrompt("Signing in...\r\n"), {});
  assert.deepEqual(loginPrompt("see http://example.com\r\n"), {});
});

test("a pasted code reaches the sign-in as one capped line", () => {
  assert.equal(loginReply("  abc#def\r\n"), "abc#def");
  assert.equal(loginReply("a\nb\x1b[A"), "ab[A");
  assert.equal(loginReply("x".repeat(5000)).length, 2048);
});

test("a hidden sign-in's address is read when the printing pauses, or 1s into a spinner, and never after giving up", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const seen: string[] = [];
    const watch = () => loginWatch((found) => seen.push(found.url + (found.code ? ` ${found.code}` : "")), () => seen.push("gave up"));
    const codex = watch();
    codex.data("1. Open https://auth.openai.com/codex/device\r\n");
    mock.timers.tick(200);
    codex.data("2. Enter this code\r\n   K7QM-2XW9P\r\n");
    mock.timers.tick(299);
    assert.deepEqual(seen, [], "still printing");
    mock.timers.tick(1);
    assert.deepEqual(seen, ["https://auth.openai.com/codex/device K7QM-2XW9P"]);

    seen.length = 0;
    const cursor = watch();
    cursor.data("Open https://cursor.com/login?x=1\r\n");
    for (let at = 0; at < 960; at += 80) {
      cursor.data("\r⠋ Waiting for browser authentication...");
      mock.timers.tick(80);
    }
    assert.deepEqual(seen, [], "the spinner keeps it from pausing");
    mock.timers.tick(40);
    assert.deepEqual(seen, ["https://cursor.com/login?x=1"], "read 1s after the address showed");
    mock.timers.tick(30_000);
    assert.deepEqual(seen, ["https://cursor.com/login?x=1"], "found once, no give-up after");

    seen.length = 0;
    const late = watch();
    late.data("Signing in...\r\n");
    mock.timers.tick(19_950);
    late.data("https://example.com/late\r\n");
    mock.timers.tick(50);
    assert.deepEqual(seen, ["gave up"]);
    mock.timers.tick(5000);
    assert.deepEqual(seen, ["gave up"], "the browser does not open once it gave up");
  } finally {
    mock.timers.reset();
  }
});

test("a hidden tmux install sees sudo waiting for its password only at the end of the output", () => {
  assert.equal(sudoAsks("Reading package lists...\r\n[sudo] password for me: "), true);
  assert.equal(sudoAsks("\x1b[1m[sudo] me의 암호:\x1b[0m "), true);
  assert.equal(sudoAsks("Password:"), true);
  assert.equal(sudoAsks("[sudo] password for me: \r\nSetting up tmux (3.4-1) ...\r\n"), false);
  assert.equal(sudoAsks("Setting up tmux"), false);
});

test("an agent's installer run without a terminal says when sudo or a missing command stopped it", () => {
  assert.deepEqual(installBlock("Installing...\r\n[sudo] password for me: "), { sudo: true });
  assert.deepEqual(installBlock("sudo: a terminal is required to read the password; either use the -S option\n"), { sudo: true });
  assert.deepEqual(installBlock("sudo: a password is required\n"), { sudo: true });
  assert.deepEqual(installBlock("bash: line 1: curl: command not found\n"), { missing: "curl" });
  assert.deepEqual(installBlock("sh: 1: npm: not found\n"), { missing: "npm" });
  assert.deepEqual(installBlock("zsh: command not found: node\n"), { missing: "node" });
  assert.equal(installBlock("Error: package not found\ncurl: (22) The requested URL returned error: 404\n"), undefined);
  assert.deepEqual(installBlock("sudo: dnf: command not found"), { missing: "dnf" });
});

test("the install question says Lepons runs it itself when every one goes over SSH", () => {
  assert.equal(installQuestion([{ machine: "vm", agent: "codex" }], t, true).detail, "install.askDetailSsh{}");
  assert.equal(installQuestion([{ machine: "vm", agent: "codex" }], t).detail, "install.askDetail{}");
});

test("a failed hidden install shows its last three lines, without colours or control characters", () => {
  assert.deepEqual(
    outputTail("one\r\ntwo\r\n\x1b[31mE: Unable to locate package tmux\x1b[0m\r\n\x07sudo: dnf: command not found\r\n\r\nbash: brew: command not found\r\n"),
    ["E: Unable to locate package tmux", "sudo: dnf: command not found", "bash: brew: command not found"],
  );
  assert.deepEqual(outputTail(""), []);
});

/**
 * The tmux line run for real by sh, with PATH holding only stand-ins that print how they were called: `id` and
 * `uname` say who and where, the package managers and sudo only echo. Nothing real is installed.
 */
function tmuxInstall(tools: string[], { uid = "1000", os = "Linux" } = {}, line = tmuxInstallLine): { code: number | null; calls: string[] } {
  const dir = mkdtempSync(join(tmpdir(), "lepons-tmux-"));
  try {
    const stub = (name: string, body: string) => writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    stub("id", `echo ${uid}`);
    stub("uname", `echo ${os}`);
    for (const tool of tools) stub(tool, 'echo "${0##*/} $*"');
    const run = spawnSync("sh", ["-c", `PATH="$PWD"; ${line}`], { cwd: dir, encoding: "utf8" });
    return { code: run.status, calls: run.stdout.split("\n").filter((line) => line !== "") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("tmux comes from whichever package manager a Linux PC has, through sudo only when not root", () => {
  const managers: [string, string[]][] = [
    ["apt-get", ["apt-get update", "apt-get install -y tmux"]],
    ["dnf", ["dnf install -y tmux"]],
    ["yum", ["yum install -y tmux"]],
    ["pacman", ["pacman -Syu --needed --noconfirm tmux"]],
    ["zypper", ["zypper -n install tmux"]],
    ["apk", ["apk add tmux"]],
  ];
  for (const [manager, calls] of managers) {
    assert.deepEqual(tmuxInstall([manager, "sudo"]), { code: 0, calls: calls.map((call) => `sudo ${call}`) }, `${manager}, not root`);
    assert.deepEqual(tmuxInstall([manager, "sudo"], { uid: "0" }), { code: 0, calls }, `${manager}, root`);
  }
  // A root container without sudo still gets it.
  assert.deepEqual(tmuxInstall(["apk"], { uid: "0" }), { code: 0, calls: ["apk add tmux"] });
  assert.deepEqual(tmuxInstall(["tmux", "apt-get", "sudo"]), { code: 0, calls: [] }, "already there: nothing runs");
  assert.notEqual(tmuxInstall(["sudo"]).code, 0, "no package manager it knows");
});

test("tmux on a Mac comes from Homebrew, never sudo; without Homebrew it says where to get it and fails", () => {
  assert.deepEqual(tmuxInstall(["brew", "sudo"], { os: "Darwin" }), { code: 0, calls: ["brew install tmux"] });
  // Homebrew's own folders are looked in too (Apple Silicon without .zprofile): only where this machine has no brew
  // there, or the real one would run.
  assert.match(tmuxInstallLine, /command -v brew >\/dev\/null \|\| PATH="\$PATH:\/opt\/homebrew\/bin:\/usr\/local\/bin"; if command -v brew/);
  if (["/opt/homebrew/bin/brew", "/usr/local/bin/brew"].some((brew) => existsSync(brew))) return;
  const none = tmuxInstall(["sudo"], { os: "Darwin" });
  assert.notEqual(none.code, 0);
  assert.equal(none.calls.length, 1);
  assert.match(none.calls[0]!, /Homebrew.*https:\/\/brew\.sh/);
});

test("git's install line: winget on Windows, the command line tools on a Mac, the package manager on Linux", () => {
  assert.equal(gitInstallLine("cmd"), "winget install --id Git.Git -e --source winget");
  const git = (tools: string[], opts?: { uid?: string; os?: string }) => tmuxInstall(tools, opts, gitInstallLine("posix"));
  assert.deepEqual(git(["xcode-select", "sudo", "brew"], { os: "Darwin" }), { code: 0, calls: ["xcode-select --install"] }, "a Mac, never sudo");
  const managers: [string, string[]][] = [
    ["apt-get", ["apt-get update", "apt-get install -y git"]],
    ["dnf", ["dnf install -y git"]],
    ["yum", ["yum install -y git"]],
    ["pacman", ["pacman -Syu --needed --noconfirm git"]],
    ["zypper", ["zypper -n install git"]],
    ["apk", ["apk add git"]],
  ];
  for (const [manager, calls] of managers) {
    assert.deepEqual(git([manager, "sudo"]), { code: 0, calls: calls.map((call) => `sudo ${call}`) }, `${manager}, not root`);
    assert.deepEqual(git([manager], { uid: "0" }), { code: 0, calls }, `${manager}, root without sudo`);
  }
  const none = git(["sudo"]);
  assert.notEqual(none.code, 0, "no package manager it knows");
  assert.match(none.calls[0]!, /^git: no apt-get/);
});

test("GitHub login: gh's browser login and its git credential helper, gh installed first where it is missing", () => {
  const login = ["gh auth login --git-protocol https --web", "gh auth setup-git"];
  assert.equal(ghLoginLine("cmd"), 'where gh >nul 2>&1 || winget install --id GitHub.cli -e --source winget && set "PATH=%PATH%;%ProgramFiles%\\GitHub CLI" && gh auth login --git-protocol https --web && gh auth setup-git');
  const gh = (tools: string[], opts?: { uid?: string; os?: string }) => tmuxInstall(tools, opts, ghLoginLine("posix"));
  assert.deepEqual(gh(["gh", "brew", "apt-get", "sudo"]), { code: 0, calls: login }, "gh there: nothing installed");
  assert.deepEqual(gh(["brew", "sudo"], { os: "Darwin" }).calls, ["brew install gh"], "a Mac: Homebrew, never sudo");
  const managers: [string, string[]][] = [
    ["apt-get", ["apt-get update", "apt-get install -y gh"]],
    ["dnf", ["dnf install -y gh"]],
    ["pacman", ["pacman -Syu --needed --noconfirm github-cli"]],
    ["zypper", ["zypper -n install gh"]],
    ["apk", ["apk add github-cli"]],
  ];
  for (const [manager, calls] of managers) assert.deepEqual(gh([manager, "sudo"]).calls, calls.map((call) => `sudo ${call}`), manager);
});
