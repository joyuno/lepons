import { test } from "node:test";
import assert from "node:assert/strict";

import type { Client } from "ssh2";

import { execStatus, readDarwin, readProbe, readTmuxVersion, tmuxVersions } from "./capabilities.ts";
import { remoteCheckCode } from "../agent/delegate.ts";

test("the probe reads through rc noise around its markers", () => {
  const output = "Welcome!\nhome:/home/me\nos:Linux\nlast login...\ntmux:yes\nclaude:2.1.0 (Claude Code)\ncodex:no\ngrok:no\nagy:no\nagent:no\nopencode:no\n";
  const { capabilities, shellRead } = readProbe(output);
  assert.equal(shellRead, true);
  assert.equal(capabilities.tmux, true);
  assert.equal(capabilities.home, "/home/me");
  assert.deepEqual(capabilities.agentVersions, { claude: "2.1.0 (Claude Code)" });
});

// A Mac's sessions each get a tmux server of their own (tmuxOf); unread is not taken as either.
test("the probe reads whether the PC is a Mac from its os line", () => {
  assert.equal(readProbe("home:/Users/me\nos:Darwin\ntmux:yes\n").capabilities.darwin, true);
  assert.equal(readProbe("home:/home/me\nos:Linux\ntmux:yes\n").capabilities.darwin, false);
  assert.equal(readProbe("tmux:yes\n").capabilities.darwin, undefined);
  assert.equal(readDarwin("Last login: x\ntmux 3.6a\nos:Darwin\r\n"), true);
  assert.equal(readDarwin("tmux 3.4\n"), undefined);
});

// The start line is built for the PC's tmux (tmuxCommand): RHEL 7 has 1.8, RHEL 8 2.7, RHEL 9 3.2a.
test("the probe reads tmux's version, and none when tmux said nothing", () => {
  assert.equal(readProbe("tmux:yes\ntmuxv:tmux 2.7\n").capabilities.tmuxVersion, "2.7");
  assert.equal(readProbe("tmux:yes\ntmuxv:tmux 3.2a\r\n").capabilities.tmuxVersion, "3.2a");
  assert.equal(readProbe("tmux:no\ntmuxv:\n").capabilities.tmuxVersion, undefined);
  assert.equal(readTmuxVersion("Last login: x\ntmux 1.8\n"), "1.8");
  assert.equal(readTmuxVersion("welcome to tmux land, friend\n"), undefined);
});

// A version kept once was never read again: a tmux upgraded since kept getting the old line. Asked at every open now,
// panes opening together sharing one ask, and one that said nothing not waited on again.
test("a PC's tmux version is asked again, once at a time, and each one read is kept", async () => {
  let answer: string | undefined = "1.8";
  let reads = 0;
  const kept: string[] = [];
  const versions = tmuxVersions(async () => (reads++, answer), (id, version) => kept.push(`${id}=${version}`));
  assert.deepEqual(await Promise.all([versions.ask("pc"), versions.ask("pc")]), ["1.8", "1.8"]);
  assert.equal(reads, 1, "panes opening together share one ask");
  answer = "3.2a";
  assert.equal(await versions.ask("pc"), "3.2a", "upgraded since");
  assert.deepEqual(kept, ["pc=1.8", "pc=3.2a"]);
  answer = undefined;
  assert.equal(await versions.ask("pc"), undefined);
  assert.equal(versions.unread("pc"), true);
  const failing = tmuxVersions(() => Promise.reject(new Error("unreachable")), () => assert.fail("nothing to keep"));
  assert.equal(await failing.ask("pc"), undefined);
});

test("an rc line that merely contains a marker is not read as one", () => {
  const output = "ssh-agent: started\nhome:/h\nos:Linux\ntmux:no\nclaude:no\ncodex:no\ngrok:no\nagy:no\nagent:no\nopencode:no\n";
  assert.deepEqual(readProbe(output).capabilities.agentVersions, {});
  assert.equal(readProbe("os:Linux\nssh-agent: x\nclaude:no\ncodex:no\ngrok:no\nagy:no\n").shellRead, false);
});

// A shell that hung, exec'd zsh or refused -lic printed nothing or only its
// own noise: that is "could not tell", not "nothing installed".
test("a probe that never ran to the end is not read as missing tools", () => {
  for (const output of ["", "tcsh: Unknown option: `-lic'\n", "home:/home/me\nos:Linux\ntmux:no\n"]) {
    assert.equal(readProbe(output).shellRead, false, JSON.stringify(output));
  }
});

test("the agent check tells found, missing and unknown apart", () => {
  assert.equal(remoteCheckCode("noise\nlepons-has:yes\n"), 0);
  assert.equal(remoteCheckCode("lepons-has:no\n"), 1);
  assert.equal(remoteCheckCode(""), 2);
  assert.equal(remoteCheckCode("bash: -lic: invalid option\n"), 2);
});

// ssh2 throws "Not connected" from exec itself on a session that dropped (a NAT timeout while a dialog was open).
test("a command on a session that dropped fails with why, rather than throwing", async () => {
  let ended = false;
  const dropped = { exec: () => { throw new Error("Not connected"); }, end: () => { ended = true; } } as unknown as Client;
  assert.deepEqual(await execStatus(dropped, "true", 1000, undefined, true), { code: 1, output: "Not connected" });
  assert.equal(ended, false, "kept open as asked");
});
