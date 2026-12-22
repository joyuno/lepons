import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { findGitBash } from "../main/allow-ssh.ts";
import { scratchDir } from "../scratch-dir.ts";
import { sessionKey, tmuxAtLeast } from "../shared/ipc.ts";
import { execInPty, inLoginShell, probeCapabilities, readTmuxVersion, runRemoteStatus, tmuxVersions } from "../ssh/capabilities.ts";
import { generateHostKey, startFakeNode, type FakeNode } from "../ssh/fake-node.ts";
import { NodeSession } from "../ssh/session.ts";
import { AGENT_QUIT_STATUS } from "./state.ts";
import { RESUME_WINDOW_SECONDS, sessionSweep, tmuxCommand, parseTmuxScroll, tmuxHasCommand, tmuxKillCommand, tmuxLoginCommand, tmuxOf, tmuxPaneQuit, tmuxScope, tmuxScrollCommand, tmuxSearchPattern, tmuxSessionName } from "./tmux.ts";

// Turning a session off has to end the one on screen. The scope carries the
// executor because a machine registered as Claude can be running Codex right
// now, and those are two different tmux sessions living side by side -- kill
// by the node's configured agent and the operator watches the wrong session
// die while the one they asked to stop keeps working.
test("stopping targets the executor the session actually launched", () => {
  const claude = tmuxKillCommand("node::/srv/api", "claude");
  const codex = tmuxKillCommand("node::/srv/api", "codex");

  assert.notEqual(claude, codex, "one repository, two executors, two sessions");
  assert.match(claude, /^tmux kill-session -t /);
  assert.ok(claude.includes(tmuxSessionName(tmuxScope("node::/srv/api", "claude"))));
  assert.ok(codex.includes(tmuxSessionName(tmuxScope("node::/srv/api", "codex"))));
});

// The name opened and the name killed are built from one function, so they
// cannot drift into "stop does nothing because it aimed at a session that
// was never created under that name".
test("the session opened and the session killed share one scope", () => {
  const scope = tmuxScope("node::/srv/api", "codex");
  const opened = tmuxCommand(tmuxSessionName(scope), "/srv/api", "codex-cmd");

  assert.ok(opened.includes(tmuxSessionName(scope)));
  assert.ok(tmuxKillCommand("node::/srv/api", "codex").includes(tmuxSessionName(scope)));
});

// Reconnecting must land on the same tmux session, so the name may not vary
// between runs. If it did, every reconnect would silently start fresh work
// while the previous session kept running unseen on the node.
test("the session name is stable for the same scope", () => {
  assert.equal(tmuxSessionName("/srv/api"), tmuxSessionName("/srv/api"));
});

test("different repositories get different sessions even with the same basename", () => {
  assert.notEqual(tmuxSessionName("/srv/one/api"), tmuxSessionName("/srv/two/api"));
});

// tmux reads "." and ":" as session addressing, so a name carrying them would
// be interpreted rather than matched.
test("the session name carries no tmux addressing characters", () => {
  const name = tmuxSessionName("/srv/my repo.v2:beta");
  assert.doesNotMatch(name, /[.:]/);
  assert.match(name, /^lepons-[A-Za-z0-9_-]+$/);
});

test("the readable part comes from the last path segment", () => {
  assert.match(tmuxSessionName("/srv/lepons/api"), /^lepons-api-[0-9a-f]{8}$/);
});

test("a scope with no usable segment still produces a valid name", () => {
  assert.match(tmuxSessionName("/"), /^lepons-shell-[0-9a-f]{8}$/);
});

const SWEEP = (name: string) => sessionSweep(name, RESUME_WINDOW_SECONDS);

// The line is POSIX: it needs a shell here to run on (Git Bash on a Windows PC).
const shell = process.platform === "win32" ? findGitBash() : "bash";

// The tmux of RHEL 7, 8, 9 and 10, and a PC whose version was never asked.
const VERSIONS = ["1.8", "2.7", "3.2a", "3.4", undefined];
const build = (name: string, cwd: string | undefined, command: string | undefined, version?: string, selection?: string) =>
  tmuxCommand(name, cwd, command, { version, ...(selection ? { selection } : {}), nested: "NESTED" });
// The subshell that runs outside any other tmux, and its own steps; the sweep's loop body (`do tmux kill-session`) is not one.
const inner = (whole: string) => /^case "\$\{TMUX-\}" in ""\|,lepons\) (\( unset TMUX; .* \)) ;; \*\) echo 'NESTED' ;; esac$/.exec(whole)?.[1] ?? "";
const steps = (whole: string) => inner(whole).split(/(?<!\\); /);
const options = (whole: string) => steps(whole).filter((step) => /^tmux (set|bind) /.test(step));

test("makes the session when it is not there, then attaches", () => {
  assert.equal(
    inner(build("s", "/srv/my repo", "claude", "3.2a")),
    [
      `( unset TMUX; ${SWEEP("s")}; s=$(stty size 2>/dev/null); s=\${s:-24 80}`,
      `tmux has-session -t '=s' 2>/dev/null || COLORTERM=truecolor tmux -u start-server \\; set -g history-limit 20000 \\; new-session -d -s 's' -x "\${s#* }" -y "$((\${s% *} > 1 ? \${s% *} - 1 : 1))" -c '/srv/my repo' 'claude'`,
      "tmux set -sq set-clipboard on 2>/dev/null",
      "tmux set -sq escape-time 10 2>/dev/null",
      "tmux set -sq focus-events on 2>/dev/null",
      "tmux set -sq 'terminal-features[89]' 'xterm-256color:hyperlinks' 2>/dev/null",
      "tmux set -q -t '=s:' mouse on 2>/dev/null",
      "tmux set -q -t '=s:' prefix None 2>/dev/null",
      "tmux set -q -t '=s:' prefix2 None 2>/dev/null",
      "tmux set -q -t '=s:' status on 2>/dev/null",
      "tmux set -wq -t '=s:' window-size latest 2>/dev/null",
      "tmux set -wq -t '=s:' mode-style 'bg=#264f78' 2>/dev/null",
      ...["copy-mode", "copy-mode-vi"].map((table) =>
        `tmux bind -T ${table} MouseDragEnd1Pane if -F '#{&&:#{m:lepons-*,#{session_name}},#{m/r:^(3[.][2-9]|[4-9]|[1-9][0-9]),#{version}}}' 'send -X copy-pipe-no-clear' 'send -X copy-pipe-and-cancel' 2>/dev/null`),
      "COLORTERM=truecolor tmux -u attach -t '=s' )",
    ].join("; "),
  );
});

test("a reattach runs what it is given instead of the command, which then never reads its key file", () => {
  const whole = tmuxCommand("s", undefined, "claude", { reattached: "rm -f '/h/.lepons/llm/k.key'" });
  assert.match(whole, /if tmux has-session -t '=s' 2>\/dev\/null; then rm -f '\/h\/\.lepons\/llm\/k\.key'; else COLORTERM=truecolor tmux -u start-server .* 'claude'; fi; /);
});

test("omits the directory and command when they are not set", () => {
  for (const version of VERSIONS) {
    const whole = build("s", undefined, undefined, version);
    assert.match(whole, /new-session -d -s 's' -x "\$\{s#\* \}" -y "[^"]+"(;|$)/, String(version));
    assert.doesNotMatch(whole, / -c |cd /, String(version));
  }
});

// tmux drops the rest of a `\;` line after the first command that fails, and runs none of it when one does not parse:
// one option an old tmux lacked cost the mouse, the status line and the session itself. Only what makes the session
// is chained, and only with what every tmux has.
test("every option is a tmux command of its own, its failure dropped", () => {
  for (const version of VERSIONS) {
    const whole = build("lepons-api-0123abcd", "/srv/api", "claude", version);
    assert.ok(options(whole).length >= 7, String(version));
    for (const option of options(whole)) {
      assert.doesNotMatch(option, /\\;/, `${version}: ${option}`);
      assert.match(option, / 2>\/dev\/null$/, `${version}: ${option}`);
    }
    const create = steps(whole).find((step) => step.includes("new-session"))!;
    assert.deepEqual(create.split(" || ")[1]!.split(" \\; ").map((command) => command.split(" ").slice(0, 2).join(" ")),
      ["COLORTERM=truecolor tmux", "set -g", "new-session -d"], `${version}: only the session is made in one line`);
    assert.match(steps(whole).at(-1)!, /^COLORTERM=truecolor tmux -u attach -t '=?lepons-api-0123abcd' \)$/, String(version));
  }
});

// RHEL 7's tmux 1.8 has no `=` target, no new-session -c, no `mouse` option (three others instead), no key tables, no
// `prefix None`, no focus-events and no session_activity for the sweep. Each of those failed the whole line before:
// no tmux at all, a bare shell.
test("tmux 1.8 gets only what it has", () => {
  const whole = build("s", "/srv/api", "claude", "1.8", "#add6ff");
  assert.doesNotMatch(whole, /'=/);
  assert.doesNotMatch(whole, / -c |bind |focus-events|terminal-features|prefix|window-size|mode-style| mouse on|tmux ls/);
  assert.ok(steps(whole).indexOf("cd '/srv/api' 2>/dev/null") < steps(whole).findIndex((step) => step.includes("new-session")), "it starts where its client is");
  assert.match(whole, /new-session -d -s 's' -x "\$\{s#\* \}" -y "\$\{s% \*\}" 'claude'/, "1.x takes the status row off -y itself");
  assert.deepEqual(options(whole), [
    "tmux set -sq set-clipboard on 2>/dev/null",
    "tmux set -sq escape-time 10 2>/dev/null",
    "tmux set -q -t 's' mouse-select-pane on 2>/dev/null",
    "tmux set -q -t 's' mouse-resize-pane on 2>/dev/null",
    "tmux set -q -t 's' status on 2>/dev/null",
    "tmux set -wq -t 's:' mode-mouse on 2>/dev/null",
    "tmux set -wq -t 's:' mode-bg '#add6ff' 2>/dev/null",
  ]);
  assert.match(whole, /tmux has-session -t 's' 2>\/dev\/null \|\| /);
  assert.match(inner(whole), /attach -t 's' \)$/);
});

// Before 3.2 copy-pipe takes a command to pipe to: the release ran it with none, copied nothing and stayed in copy
// mode, for every session on that server since key bindings are server-wide. tmux's own default there copies.
test("a drag's release copies on tmux 2.4 to 3.1, and keeps its selection from 3.2", () => {
  for (const version of ["2.4", "2.7", "3.1"]) {
    const binds = options(build("s", "/srv/api", "claude", version)).filter((step) => step.startsWith("tmux bind"));
    assert.deepEqual(binds, ["copy-mode", "copy-mode-vi"].map((table) => `tmux bind -T ${table} MouseDragEnd1Pane send -X copy-selection-and-cancel 2>/dev/null`), version);
  }
  assert.doesNotMatch(build("s", "/srv/api", "claude", "2.3"), /bind /, "no copy-mode tables nor send -X before 2.4");
  for (const version of ["3.2a", "3.4", "next-3.6", "master", undefined]) {
    const binds = options(build("s", "/srv/api", "claude", version)).filter((step) => step.startsWith("tmux bind"));
    assert.equal(binds.length, 2, String(version));
    for (const bind of binds) assert.match(bind, /if -F .*'send -X copy-pipe-no-clear' 'send -X copy-pipe-and-cancel'/, String(version));
  }
});

// Inside another tmux (one an rc started) Lepons' client would stay in the operator's session, under its prefix and
// mouse, and a line typed there later could reach the AI it shows: the line opens nothing there, and says so.
test("the line opens its session only outside any other tmux", () => {
  for (const version of VERSIONS) {
    const whole = build("s", "/srv/api", "claude", version);
    assert.ok(inner(whole).startsWith("( unset TMUX; "), String(version));
    assert.doesNotMatch(whole, /kill-server|kill-session -t '?[^l"]/, "nothing but lepons- sessions is ended");
  }
  assert.match(tmuxCommand("s", undefined, undefined, { nested: "it's nested" }), /\*\) echo 'it'\\''s nested' ;; esac$/, "the note in the app's words, quoted");
});

// The line is the login shell's command, never typed: an rc that took the login into a tmux of its own (its attach can
// be a Lepons session's AI) has nothing typed into it. Its usual guard, an empty TMUX, is not met.
test("a tmux session's terminal runs its line as the login shell's command, a login shell after it", () => {
  assert.equal(tmuxLoginCommand("echo 'x'", "lepons-a"), `TMUX=,lepons "$SHELL" -lic 'rm -f "$HOME/.lepons/quit-lepons-a"; echo '\\''x'\\''; [ -e "$HOME/.lepons/quit-lepons-a" ] && rm -f "$HOME/.lepons/quit-lepons-a" && exit 75; exec "$SHELL" -l'`);
});

// The pane's AI is the pane's own command: its status dies with the pane and `tmux attach` returns 0 either way, so an
// AI that exits 0 leaves a mark for the login above to read (tmuxLoginCommand).
test("a tmux pane's AI line leaves a quit mark only when the AI exits 0", () => {
  assert.equal(tmuxPaneQuit("claude", "lepons-a"), `claude && mkdir -p "$HOME/.lepons" && : > "$HOME/.lepons/quit-lepons-a"`);
});

test("a tmux version is compared by its number, an unknown one taken as new", () => {
  assert.equal(tmuxAtLeast("1.8", 2, 1), false);
  assert.equal(tmuxAtLeast("2.0", 2, 1), false);
  assert.equal(tmuxAtLeast("2.1", 2, 1), true);
  assert.equal(tmuxAtLeast("2.7", 3, 2), false);
  assert.equal(tmuxAtLeast("3.2a", 3, 2), true);
  assert.equal(tmuxAtLeast("10.0", 3, 2), true);
  assert.equal(tmuxAtLeast("next-3.4", 3, 2), true);
  assert.equal(tmuxAtLeast("master", 3, 2), true);
  assert.equal(tmuxAtLeast(undefined, 2, 1), true);
  assert.equal(tmuxAtLeast("openbsd-6.6", 3, 2), true, "the OS's number, not tmux's: unknown");
});

// A terminal one row tall made a 0-row window, which tmux refuses: no session, a bare shell.
test("the session is never made under one row", () => {
  assert.match(build("s", undefined, undefined, "3.2a"), /-y "\$\(\(\$\{s% \*\} > 1 \? \$\{s% \*\} - 1 : 1\)\)"/);
});

// Before 2.4 there is no `send -X`: the chat's leave of copy mode (renderer leaveCopyMode, before every line and stop)
// failed there, and every line ended unsent. That tmux's own key for it is sent, and only while the pane is in it.
test("copy mode is left on a tmux before 2.4 by its own key, only while in it", () => {
  for (const [version, target] of [["1.8", "'s:'"], ["2.3", "'=s:'"]] as const) {
    const leave = tmuxScrollCommand("s", 0, undefined, version);
    assert.doesNotMatch(leave, /send -X/, version);
    assert.match(leave, new RegExp(`^\\[ "\\$\\(PATH=.* tmux display -p -t ${target} '#\\{pane_in_mode\\}' 2>/dev/null\\)" = 1 \\] && PATH=.* tmux send-keys -t ${target} q 2>/dev/null; PATH=.* tmux display -p -t ${target} 'LPS `), version);
    assert.match(tmuxScrollCommand("s", 30, undefined, version), /^PATH=\S* tmux display -p /, `${version}: not moved, only read`);
    assert.match(tmuxScrollCommand("s", undefined, { text: "x", up: true }, version), /^PATH=\S* tmux display -p /, `${version}: no search`);
  }
  assert.match(tmuxScrollCommand("s", 0, undefined, "2.7"), /send -X -t '=s:' cancel/);
});

// Another tmux user's sessions on a shared server keep their mouse, Ctrl+B
// prefix and status line: every option that tmux lets be scoped is set on this
// session only (after it exists), and only server options and the history
// limit are global.
test("options reach only this session where tmux allows it", () => {
  const line = tmuxCommand("s", "/srv/api", "claude");
  const globals = [...line.matchAll(/set -(s|g)q? (\S+)/g)].map((match) => match[2]).sort();
  assert.deepEqual(globals, ["'terminal-features[89]'", "escape-time", "focus-events", "history-limit", "set-clipboard"]);
  const create = line.indexOf("new-session");
  for (const option of ["mouse on", "prefix None", "prefix2 None", "status on", "window-size latest"]) {
    assert.ok(line.indexOf(option) > create, `${option} is set on the session, once it exists`);
  }
  assert.ok(line.indexOf("history-limit") < create, "a pane takes the history limit in force when it is created");
  assert.ok(line.indexOf("focus-events") < line.indexOf("attach"), "the attaching client starts with the server's options");
});

// A forgotten `/exit` must not leak the node's resources forever, a stale
// session must not be resumed days later, and tmux work that is not this
// cockpit's must never be touched -- one pass decides all three.
test("the sweep only names lepons- sessions: the one attaching past the resume window, others past 24h", () => {
  const line = sessionSweep("lepons-api-0123abcd", RESUME_WINDOW_SECONDS);
  assert.match(line, /\^lepons-/, "only lepons- sessions are candidates");
  assert.match(line, /cur='lepons-api-0123abcd'/, "the attaching session is passed in");
  assert.match(line, new RegExp(`w=${RESUME_WINDOW_SECONDS}`), "the resume window is threaded through");
  assert.match(line, /\(\$1 == cur \? w : 86400\)/, "its own window for the attaching session, 24h for the rest");
  assert.match(line, /tmux kill-session -t "\$s"/);
  assert.equal(line.split("tmux ls").length - 1, 1, "one pass over the sessions, not two");
});

test("the resume window is 2 hours, matching the operator-stepped-away grace period", () => {
  assert.equal(RESUME_WINDOW_SECONDS, 2 * 60 * 60);
});

// tmux owns the scrollback (it runs in the outer terminal's alternate screen),
// so without mouse mode the wheel does nothing and the agent's earlier output
// is unreachable. The limit has to be set before the pane exists to apply to
// it, which is why it lands ahead of new-session.
test("the session can be scrolled back through", () => {
  const line = tmuxCommand("s", "/srv/api", "claude");
  const history = line.indexOf("set -g history-limit 20000");
  const create = line.indexOf("new-session");

  assert.ok(line.includes("set -q -t '=s:' mouse on"), "mouse mode is what makes the wheel scroll");
  assert.ok(history < create, "a pane takes the history limit in force when it is created");
  assert.ok(line.includes("tmux -u start-server"), "the options need a server to be set on");
});

test("a remote pane's scroll: read, moved up into copy mode, back out at the bottom", () => {
  assert.match(tmuxScrollCommand("lepons-1a2b"), /^PATH=.* tmux display -p -t '=lepons-1a2b:' 'LPS #\{history_size\} #\{scroll_position\} #\{pane_height\} #\{pane_in_mode\}'/);
  assert.match(tmuxScrollCommand("s", 30), /copy-mode -e -t '=s:'.*send -X -t '=s:' goto-line 30 .*display/);
  assert.match(tmuxScrollCommand("s", 0), /send -X -t '=s:' cancel.*display/);
  assert.doesNotMatch(tmuxScrollCommand("s", 0), /copy-mode/);
  assert.deepEqual(parseTmuxScroll("motd\nLPS 1200 40 38 1\n"), { history: 1200, position: 40, height: 38, inMode: true });
  assert.deepEqual(parseTmuxScroll("LPS 1200  38 0"), { history: 1200, position: 0, height: 38, inMode: false }, "out of copy mode");
  assert.deepEqual(parseTmuxScroll("LPS 1200  38"), { history: 1200, position: 0, height: 38, inMode: false }, "a reply without the mode");
  assert.equal(parseTmuxScroll("no server running"), undefined);
});

// Searching a remote pane is tmux's search, in copy mode: what the operator
// typed is found as text, not read as a pattern, and a `;` at its end must not
// be taken by tmux as the end of the command.
test("a remote pane's search: copy mode, the text searched literally, the view read back", () => {
  const up = tmuxScrollCommand("s", undefined, { text: "a.b (c)", up: true });
  assert.match(up, /copy-mode -t '=s:' .*send -X -t '=s:' search-backward 'a\\\.b \\\(c\\\)' .*display/);
  assert.doesNotMatch(up, /copy-mode -e/, "a match on the bottom screen must not end the search");
  assert.match(tmuxScrollCommand("s", undefined, { text: "x", up: false }), /search-forward 'x'/);
  assert.equal(tmuxSearchPattern("1+1=2?"), "1\\+1=2\\?");
  assert.equal(tmuxSearchPattern("a\\b"), "a\\\\b");
  assert.equal(tmuxSearchPattern("end;"), "end[;]");
  assert.match("x 1+1=2? y", new RegExp(tmuxSearchPattern("1+1=2?")), "the escaped text finds itself");
});

// The line as a PC runs it, against a stand-in tmux that answers `-V` as the PC's would and refuses one option as an
// old tmux would (the rest still lands), on a login whose rc starts the operator's own tmux unless TMUX is set.
describe("the start line on a PC's shell", { skip: shell === undefined }, () => {
  let node: FakeNode;
  let home: string;
  const stub = [
    "#!/bin/sh",
    'echo "TMUX=${TMUX-unset}|$(basename "$PWD")|$*" >> "$HOME/tmux.log"',
    'case "$1" in',
    '  -V) echo "tmux $(cat "$HOME/tmux-version")"; exit 0 ;;',
    '  has-session) [ -f "$HOME/has-session" ] && exit 0; exit 1 ;;',
    "  ls) exit 1 ;;",
    "esac",
    'case "$*" in *focus-events*|*mouse-select-pane*) echo "unknown option" >&2; exit 1 ;; esac',
    // set-option resolves a pane target first: without ':' an initial '=' is not a session exact-match marker.
    'if [ "$1:$2:$3" = "set:-q:-t" ]; then',
    '  case "$4" in =*:) ;; =*) exit 1 ;; esac',
    '  printf "%s %s\\n" "$5" "$6" >> "$HOME/session-options"',
    "fi",
    "",
  ].join("\n");
  const OPERATOR = "new-session -A -s main";
  before(async () => {
    home = scratchDir("tmux-home-").replaceAll("\\", "/");
    mkdirSync(join(home, "bin"));
    mkdirSync(join(home, "proj"));
    writeFileSync(join(home, "bin", "tmux"), stub, { mode: 0o755 });
    // pwd: a path the shell itself can put on PATH, /c/... on a Windows PC's Git Bash. Then the operator's own tmux.
    writeFileSync(join(home, ".bash_profile"), `PATH="$(cd "$HOME/bin" && pwd):$PATH"\n[ -z "$TMUX" ] && tmux ${OPERATOR}\n`);
    node = await startFakeNode(generateHostKey(), { home, shell: shell! });
  });
  after(() => node.close());

  const fresh = (version: string, attached = false) => {
    writeFileSync(join(home, "tmux-version"), version);
    writeFileSync(join(home, "tmux.log"), "");
    writeFileSync(join(home, "session-options"), "");
    if (attached) writeFileSync(join(home, "has-session"), "");
    else rmSync(join(home, "has-session"), { force: true });
  };
  const log = () => readFileSync(join(home, "tmux.log"), "utf8").trim().split("\n").filter(Boolean);
  // As NodeSession runs it (ptyCommand); its input ended, so the login shell left after it ends too.
  const login = async (line: string) => {
    const ran = (await execInPty(node.options, tmuxLoginCommand(line, "lepons-api-0123abcd"), false))!;
    const closed = new Promise((done) => ran.channel.on("close", done));
    ran.channel.resume();
    ran.channel.end();
    await closed;
  };
  const start = (version: string) => tmuxCommand("lepons-api-0123abcd", `${home}/proj`, "claude", { version, nested: "NESTED" });

  test("the probe reads the PC's tmux version, and reads it again once it changed", async () => {
    fresh("2.7");
    const probe = await probeCapabilities(node.options);
    assert.equal(probe.ok && probe.capabilities.tmuxVersion, "2.7");
    const kept: string[] = [];
    const versions = tmuxVersions(async () => readTmuxVersion((await runRemoteStatus(node.options, inLoginShell("tmux -V")))?.output ?? ""), (_id, version) => kept.push(version));
    assert.equal(await versions.ask("pc"), "2.7");
    fresh("3.4");
    assert.equal(await versions.ask("pc"), "3.4");
    assert.deepEqual(kept, ["2.7", "3.4"]);
  });

  test("the operator's rc does start its tmux on a login Lepons did not start", async () => {
    fresh("3.4");
    await runRemoteStatus(node.options, '"$SHELL" -lic true < /dev/null');
    assert.ok(log().some((entry) => entry.endsWith(OPERATOR)), log().join("\n"));
  });

  for (const version of ["1.8", "2.7", "3.2a", "3.4"]) {
    test(`tmux ${version}: the session is made, every option tried, attached, and the operator's tmux not started`, async () => {
      fresh(version);
      await login(start(version));
      const entries = log();
      assert.ok(!entries.some((entry) => entry.includes(OPERATOR)), `the rc's tmux is not started:\n${entries.join("\n")}`);
      const own = entries.filter((entry) => !entry.includes("|-V"));
      assert.ok(own.every((entry) => entry.startsWith("TMUX=unset|")), own.join("\n"));
      const made = own.find((entry) => entry.includes("new-session"))!;
      assert.match(made, /new-session -d -s lepons-api-0123abcd -x 80 -y (23|24) /, "the size a terminal-less shell falls back on");
      if (version === "1.8") assert.match(made, /^TMUX=unset\|proj\|/, "1.8 starts where its client is");
      else assert.match(made, / -c \S*\/proj claude$/);
      const old = version === "1.8";
      for (const option of old ? ["mouse-resize-pane on", "status on", "mode-mouse on"] : ["mouse on", "prefix None", "status on", "window-size latest", "MouseDragEnd1Pane"]) {
        assert.ok(own.some((entry) => entry.includes(option)), `${option} still set after a refused one:\n${own.join("\n")}`);
      }
      assert.match(own.at(-1)!, old ? /\|-u attach -t lepons-api-0123abcd$/ : /\|-u attach -t =lepons-api-0123abcd$/);
    });
  }

  test("a session already there is not made again: its options set again, then attached", async () => {
    fresh("2.7", true);
    await login(start("2.7"));
    const entries = log();
    assert.ok(!entries.some((entry) => entry.includes("new-session")), entries.join("\n"));
    assert.ok(entries.some((entry) => entry.includes("mouse on")));
    assert.match(entries.at(-1)!, /\|-u attach -t =lepons-api-0123abcd$/);
  });

  test("session options resolve their target before attaching a resumed session", async () => {
    for (const version of ["2.7", "3.2a", "3.4"]) {
      fresh(version, true);
      await login(start(version));
      assert.deepEqual(readFileSync(join(home, "session-options"), "utf8").trim().split("\n"), [
        "mouse on", "prefix None", "prefix2 None", "status on",
      ], version);
    }
  });

  // The pane's line run where the stand-in tmux would run it: its mark ends the login with the quit status, which the
  // terminal reads as agent_quit, and is gone after; a failed AI leaves no mark and the login shell after it.
  test("a pane whose AI quit ends its terminal as agent_quit; one whose AI failed leaves the login shell", async () => {
    fresh("3.4");
    const name = "lepons-api-0123abcd";
    const mark = join(home, ".lepons", `quit-${name}`);
    const session = new NodeSession({ ...node.options, ptyCommand: tmuxLoginCommand(tmuxPaneQuit("true", name), name) });
    await session.open();
    await waitUntil(() => session.state.kind === "closed");
    assert.equal(session.state.kind === "closed" && session.state.reason, "agent_quit");
    assert.equal(existsSync(mark), false);
    const failed = await runRemoteStatus(node.options, tmuxLoginCommand(tmuxPaneQuit("false", name), name), 20_000, "");
    assert.ok(failed && failed.code !== AGENT_QUIT_STATUS, JSON.stringify(failed));
    assert.equal(existsSync(mark), false);
  });

  // A relaunch types the line into the login shell left after tmux: were that shell in another tmux, it opens nothing.
  test("inside another tmux the line opens nothing and says so", async () => {
    fresh("3.4");
    const ran = await runRemoteStatus(node.options, `. "$HOME/.bash_profile"; TMUX=/tmp/tmux-1000/default,99,0; export TMUX; ${start("3.4")}`);
    assert.match(ran?.output ?? "", /NESTED/);
    assert.ok(!log().some((entry) => /new-session -d|attach/.test(entry)), log().join("\n"));
  });
});

// On a Mac each session has a tmux server of its own (tmuxOf); a Linux PC keeps the one shared server.
describe("a Mac session's own tmux server", () => {
  const key = "n::/srv/api";
  const name = tmuxSessionName(tmuxScope(key, "claude"));
  const own = `tmux -L '${name}'`;
  const linux = tmuxCommand(name, "/srv/api", "claude", { version: "3.6a", nested: "NESTED" });
  const mac = tmuxCommand(name, "/srv/api", "claude", { version: "3.6a", nested: "NESTED", darwin: true });

  test("a Linux PC's lines are byte for byte what they were before", () => {
    // The start line as cab9940d made it, for this open.
    assert.equal(createHash("sha256").update(tmuxCommand("lepons-api-0123abcd", "/srv/api", "claude", { version: "3.6a", nested: "NESTED" })).digest("hex"),
      "3975f0e77143fc79694301c865dfdafd2395a15b00c8bed8914df225ea2845a4");
    assert.equal(tmuxCommand(name, "/srv/api", "claude", { version: "3.6a", nested: "NESTED", darwin: false }), linux);
    assert.equal(tmuxOf(name), "tmux");
    assert.equal(tmuxHasCommand(name), `tmux has-session -t '=${name}'`);
    assert.equal(tmuxKillCommand(key, "claude"), `tmux kill-session -t '${name}'`);
    assert.equal(tmuxKillCommand(key, "claude", false), `tmux kill-session -t '${name}'`);
    assert.equal(sessionSweep("lepons-api-0123abcd", 7200), "tmux ls -F '#{session_name} #{session_activity}' 2>/dev/null | " +
      `awk -v now="$(date +%s)" -v cur='lepons-api-0123abcd' -v w=7200 '$1 ~ /^lepons-/ && now - $2 > ($1 == cur ? w : 86400) {print $1}' | ` +
      'while read -r s; do tmux kill-session -t "$s"; done');
    assert.equal(tmuxScrollCommand(name, undefined, undefined, "3.6a"),
      `PATH=$PATH:/opt/homebrew/bin:/usr/local/bin tmux display -p -t '=${name}:' 'LPS #{history_size} #{scroll_position} #{pane_height} #{pane_in_mode}' 2>/dev/null`);
  });

  test("on a Mac the start line keeps a session the shared server has, else uses the session's own server", () => {
    const sweep = sessionSweep(name, RESUME_WINDOW_SECONDS, true);
    assert.ok(mac.includes(sweep));
    // Linux's line from the size on, once on the shared server and once on its own, chosen by where the session is.
    const tail = linux.slice(linux.indexOf("s=$(stty size"), linux.lastIndexOf(" )"));
    const [sizes, body] = [tail.slice(0, tail.indexOf("tmux has-session")), tail.slice(tail.indexOf("tmux has-session"))];
    assert.ok(mac.includes(`${sizes}if tmux has-session -t '=${name}' 2>/dev/null; then ${body}; else ${body.replaceAll("tmux ", `${own} `)}; fi )`));
  });

  // As the line runs, with a tmux that records what it was asked: the AI is never started a second time.
  const runLine = (sharedHas: boolean, dir: string) => {
    const fake = [
      `tmux() { echo "$*" >> ${JSON.stringify(`${dir}/log`)}; sock=default; [ "$1" = -L ] && { sock=$2; shift 2; }; [ "$1" = -u ] && shift`,
      `  case "$sock:$1" in default:has-session) ${sharedHas ? "return 0" : "return 1"} ;; *:has-session|*:ls) return 1 ;; esac; }`,
    ].join("\n");
    const ran = spawnSync(shell!, ["-c", `${fake}\n${mac}`], { env: { ...process.env, TMUX_TMPDIR: dir }, encoding: "utf8" });
    assert.equal(ran.status, 0, ran.stderr);
    return readFileSync(`${dir}/log`, "utf8").split("\n").filter((line) => !/^-L \S+ ls /.test(line) && line !== "");
  };
  test("on a Mac a session still on the shared server is attached there, not started again", { skip: shell === undefined }, () => {
    const dir = scratchDir("tmux-shared-").replaceAll("\\", "/");
    try {
      const calls = runLine(true, dir);
      assert.ok(calls.some((call) => call === `-u attach -t =${name}`), calls.join("\n"));
      assert.ok(!calls.some((call) => /new-session|start-server/.test(call)), calls.join("\n"));
      assert.ok(!calls.some((call) => call.startsWith(`-L ${name} `)), "the session's own server is not touched");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test("on a Mac a session the shared server lacks is made and attached on its own server", { skip: shell === undefined }, () => {
    const dir = scratchDir("tmux-own-").replaceAll("\\", "/");
    try {
      const calls = runLine(false, dir);
      assert.ok(calls.some((call) => call.startsWith(`-L ${name} -u start-server ; set -g history-limit 20000 ; new-session -d -s ${name} `)), calls.join("\n"));
      assert.ok(calls.some((call) => call === `-L ${name} -u attach -t =${name}`), calls.join("\n"));
      assert.deepEqual(calls.filter((call) => !call.startsWith(`-L ${name} `)), [`has-session -t =${name}`], "the shared server only asked");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("on a Mac has-session asks the session's own server, then the shared one", () => {
    assert.equal(tmuxHasCommand(name, true), `${own} has-session -t '=${name}' 2>/dev/null || tmux has-session -t '=${name}'`);
  });

  test("on a Mac a stop ends the session on its own server, and one by its name on the shared one", () => {
    assert.equal(tmuxKillCommand(key, "claude", true), `${own} kill-session -t '${name}' 2>/dev/null; tmux kill-session -t '${name}'`);
    assert.doesNotMatch(tmuxKillCommand(key, "claude", true), /kill-server/);
  });

  test("on a Mac the scroll goes to the server the session is on: the shared one when it has it, else its own", () => {
    const path = "PATH=$PATH:/opt/homebrew/bin:/usr/local/bin";
    for (const [to, find] of [[undefined, undefined], [30, undefined], [0, undefined], [undefined, { text: "x", up: true }]] as const) {
      const linuxScroll = tmuxScrollCommand(name, to, find, "3.6a");
      assert.equal(tmuxScrollCommand(name, to, find, "3.6a", true),
        `if ${path} tmux has-session -t '=${name}' 2>/dev/null; then ${linuxScroll}; else ${linuxScroll.replaceAll(" tmux ", ` ${own} `)}; fi`);
    }
  });

  // Every lepons- socket in tmux's socket folder, and the shared server, each swept on its own server.
  test("on a Mac the sweep goes over every server", { skip: shell === undefined }, () => {
    const dir = scratchDir("tmux-sockets-").replaceAll("\\", "/");
    try {
      const fake = [
        'tmux() { echo "$*" >> "$TMUX_TMPDIR/log"; sock=default; [ "$1" = -L ] && { sock=$2; shift 2; }',
        '  case "$sock $1" in "default ls") printf "lepons-old 0\\nmine 0\\n" ;; *" ls") echo "$sock 0" ;; esac; }',
        'mkdir -p "$TMUX_TMPDIR/tmux-$(id -u)" && touch "$TMUX_TMPDIR/tmux-$(id -u)/lepons-a" "$TMUX_TMPDIR/tmux-$(id -u)/lepons-b" "$TMUX_TMPDIR/tmux-$(id -u)/default" "$TMUX_TMPDIR/tmux-$(id -u)/other"',
      ].join("\n");
      const ran = spawnSync(shell!, ["-c", `${fake}\n${sessionSweep("lepons-a", RESUME_WINDOW_SECONDS, true)}`], { env: { ...process.env, TMUX_TMPDIR: dir }, encoding: "utf8" });
      assert.equal(ran.status, 0, ran.stderr);
      const kills = readFileSync(`${dir}/log`, "utf8").split("\n").filter((line) => line.includes("kill-session")).sort();
      assert.deepEqual(kills, ["-L default kill-session -t lepons-old", "-L lepons-a kill-session -t lepons-a", "-L lepons-b kill-session -t lepons-b"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// A bot's tmux session is not the folder's: same repo, different name.
test("a bot's tmux session differs from the folder's", () => {
  const bot = tmuxSessionName(tmuxScope(sessionKey("n", "r", false, "라피드"), "claude"));
  assert.notEqual(bot, tmuxSessionName(tmuxScope(sessionKey("n", "r"), "claude")));
});

async function waitUntil(condition: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("condition not met within " + timeoutMs + "ms");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
