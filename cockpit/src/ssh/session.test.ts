import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { MemoryKnownHosts, hostId } from "./known-hosts.ts";
import { generateHostKey, startFakeNode, type FakeNode } from "./fake-node.ts";
import { NodeSession, type SessionState } from "./session.ts";
import { tmuxScrollCommand } from "../session/tmux.ts";
import { typeLine } from "../renderer/chat-view.ts";
import { chatLine, type SendResult } from "../renderer/tmux-bar.ts";

const hostKey = generateHostKey();
let node: FakeNode;

before(async () => {
  node = await startFakeNode(hostKey);
});

after(async () => {
  await node.close();
});

function sessionTo(
  overrides: Partial<ConstructorParameters<typeof NodeSession>[0]> = {},
  port = node.port,
) {
  return new NodeSession({
    host: "127.0.0.1",
    port,
    username: "operator",
    auth: { kind: "password", password: "unused-by-fake-node" },
    knownHosts: new MemoryKnownHosts(),
    term: { name: "xterm-256color", cols: 100, rows: 30 },
    readyTimeoutMs: 4000,
    ...overrides,
  });
}

/** A store that already trusts whatever key this node presents. */
async function trustingStore(port = node.port): Promise<MemoryKnownHosts> {
  const store = new MemoryKnownHosts();
  const session = sessionTo({ knownHosts: store, trustNewHost: async () => true }, port);
  await session.open();
  session.close();
  return store;
}

test("opens a PTY shell on a trusted host and streams node output", async () => {
  const session = sessionTo({ knownHosts: await trustingStore() });
  const chunks: string[] = [];
  session.on("data", (chunk: Buffer) => chunks.push(chunk.toString("utf8")));

  const state = await session.open();
  node.send("node says hello\n");
  await waitFor(() => chunks.join("").includes("node says hello"));
  session.close();

  assert.equal(state.kind, "ready");
});

test("requests the terminal size the cockpit asked for", async () => {
  const session = sessionTo({
    knownHosts: await trustingStore(),
    term: { name: "xterm-256color", cols: 123, rows: 45 },
  });

  await session.open();
  session.close();

  const request = node.ptyRequests.at(-1);
  assert.equal(request?.term, "xterm-256color");
  assert.equal(request?.cols, 123);
  assert.equal(request?.rows, 45);
});

test("keystrokes reach the node and resize sends a window change", async () => {
  const session = sessionTo({ knownHosts: await trustingStore() });

  await session.open();
  session.write("claude\r");
  session.resize(200, 60);
  await waitFor(() => node.received().includes("claude\r"));
  await waitFor(() => node.windowChanges.some((c) => c.cols === 200 && c.rows === 60));
  session.close();
});

// Fail closed: without an explicit approval hook an unfamiliar host is refused,
// and the refusal happens during the handshake so no credential is ever offered.
test("an unknown host is refused and no credential is sent", async () => {
  const before = node.authAttempts.length;
  const session = sessionTo();

  const state = await session.open();

  assert.equal(state.kind, "closed");
  assert.equal(state.kind === "closed" && state.reason, "host_key_unknown");
  assert.equal(node.authAttempts.length, before, "credential offered to an unverified host");
});

test("approving an unknown host remembers its fingerprint", async () => {
  const store = new MemoryKnownHosts();
  const seen: string[] = [];
  const session = sessionTo({
    knownHosts: store,
    trustNewHost: async (fingerprint: string) => {
      seen.push(fingerprint);
      return true;
    },
  });

  const state = await session.open();
  session.close();

  assert.equal(state.kind, "ready");
  assert.equal(seen.length, 1);
  assert.match(seen[0] ?? "", /^SHA256:/);
  assert.equal(store.lookup(hostId("127.0.0.1", node.port)), seen[0]);
});

test("declining an unknown host refuses the connection", async () => {
  const session = sessionTo({ trustNewHost: async () => false });

  const state = await session.open();

  assert.equal(state.kind === "closed" && state.reason, "host_key_unknown");
});

// A changed key is never a prompt. It is a refusal.
test("a changed host key is refused even when an approval hook exists", async () => {
  const store = new MemoryKnownHosts();
  store.remember(hostId("127.0.0.1", node.port), "SHA256:AAAAdefinitelynotthiskey");
  let asked = false;
  const session = sessionTo({
    knownHosts: store,
    trustNewHost: async () => {
      asked = true;
      return true;
    },
  });

  const state = await session.open();

  assert.equal(state.kind === "closed" && state.reason, "host_key_changed");
  assert.equal(asked, false, "a changed key must not be offered as a trust prompt");
});

test("the node ending the stream closes the session with a stated reason", async () => {
  const session = sessionTo({ knownHosts: await trustingStore() });
  const states: SessionState[] = [];
  session.on("state", (state: SessionState) => states.push(state));

  await session.open();
  node.endStream();
  await waitFor(() => session.state.kind === "closed");

  assert.equal(session.state.kind === "closed" && session.state.reason, "node_ended");
  assert.ok(
    states.some((s) => s.kind === "closed"),
    "a closing session must announce itself rather than going quiet",
  );
});

test("an unreachable node closes quickly instead of hanging", async () => {
  const unusedPort = 1;
  const session = sessionTo({ readyTimeoutMs: 2000 }, unusedPort);

  const started = Date.now();
  const state = await session.open();
  const elapsed = Date.now() - started;

  assert.equal(state.kind, "closed");
  assert.ok(
    state.kind === "closed" &&
      // "refused" is the honest answer for a port nothing listens on; the
      // others stay accepted because a sandbox may drop instead of refuse.
      ["refused", "unreachable", "connect_timeout", "no_route"].includes(state.reason),
    `unexpected reason: ${JSON.stringify(state)}`,
  );
  assert.ok(elapsed < 10_000, `took ${elapsed}ms to report an unreachable node`);
});

async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("condition not met within " + timeoutMs + "ms");
}

test("a start line too long for a Mac's terminal goes into a file, and only a short line is typed", async () => {
  const long = `claude --name '${"x".repeat(1200)}'`;
  const session = sessionTo({ knownHosts: await trustingStore(), cwd: "/srv/app", command: long });
  const execsBefore = node.execCommands.length;
  await session.open();
  await waitFor(() => node.received().includes(".lepons-start-"));
  session.close();
  // Earlier tests' keystrokes share this node's input; only the last line is this session's.
  const typed = node.received().split(/[\r\n]/).filter(Boolean).at(-1) ?? "";
  assert.match(typed, /^\. "\$HOME\/\.lepons-start-[0-9a-f]{12}\.sh"$/);
  assert.ok(!node.received().includes("x".repeat(1200)), "the long line itself was never typed");
  assert.match(node.execCommands.slice(execsBefore).join("\n"), /^umask 077 && cat > "\$HOME\/\.lepons-start-[0-9a-f]{12}\.sh"$/m);
});

// A tmux session's line is the terminal's own command (tmuxLoginCommand): whatever an rc starts at login, it can never
// be typed into. Same terminal size, nothing typed, no file.
test("a terminal given its command runs it in a pseudo-terminal, nothing typed", async () => {
  const session = sessionTo({ knownHosts: await trustingStore(), term: { name: "xterm-256color", cols: 132, rows: 41 }, ptyCommand: "echo started", command: "never-typed" });
  const typedBefore = node.received().length;
  const execsBefore = node.execCommands.length;
  const ptysBefore = node.ptyRequests.length;
  assert.equal((await session.open()).kind, "ready");
  await waitFor(() => node.execCommands.length > execsBefore);
  session.close();
  assert.deepEqual(node.execCommands.slice(execsBefore), ["echo started"]);
  assert.deepEqual(node.ptyRequests.slice(ptysBefore), [{ term: "xterm-256color", cols: 132, rows: 41 }]);
  assert.equal(node.received().slice(typedBefore), "");
});

test("a short start line is typed as it is, with no file", async () => {
  const session = sessionTo({ knownHosts: await trustingStore(), cwd: "/srv/app", command: "claude" });
  const execsBefore = node.execCommands.length;
  await session.open();
  await waitFor(() => node.received().includes("cd '/srv/app' && claude"));
  session.close();
  assert.equal(node.execCommands.length, execsBefore);
});

// What the PC chat does for a remote tmux pane (renderer/main.ts sendFromChat): typed straight, a line landed in
// tmux's copy mode (a pane left scrolled up) and was lost with no sign. Out of it first, then the paste, then the Enter.
test("a chat line reaches a remote tmux pane after copy mode is left, its Enter after the paste, over the pane's own connection", async () => {
  const session = sessionTo({ knownHosts: await trustingStore() });
  await session.open();
  const connections = node.connectionCount;
  const typedBefore = node.received().length;
  const typed = () => node.received().slice(typedBefore);
  const cancel = tmuxScrollCommand("lepons-api-claude", 0);
  let typedAtLeave: string | undefined;
  const leave = async () => {
    const output = await session.exec(cancel);
    typedAtLeave = typed();
    return output !== undefined;
  };
  const line = (entered: (result: SendResult) => void) => typeLine("원격에 보내기", {
    blocked: () => false,
    bracketed: true,
    paste: (text) => session.write(`\x1b[200~${text}\x1b[201~`),
    enter: () => {
      session.write("\r");
      entered("sent");
    },
    later: (run, ms) => setTimeout(() => {
      run();
      entered("typed");
    }, ms),
  });
  const started = performance.now();
  assert.equal(await chatLine(leave, line), "sent");
  await waitFor(() => typed().endsWith("\r"));
  const took = performance.now() - started;
  assert.equal(typedAtLeave, "", "nothing typed before tmux left copy mode");
  assert.ok(node.execCommands.includes(cancel));
  assert.equal(typed(), "\x1b[200~원격에 보내기\x1b[201~\r");
  assert.equal(node.connectionCount, connections, "no sign-in of its own");
  assert.ok(took < 1000, `arrived in ${Math.round(took)} ms`);

  // Copy mode could not be left: nothing is typed, and the chat is told.
  assert.equal(await chatLine(async () => false, line), "notSent");
  assert.equal(typed(), "\x1b[200~원격에 보내기\x1b[201~\r");
  session.close();
  assert.equal(await session.exec("true"), undefined, "a closed session runs nothing");
});

test("a command followed over the session's connection hands on what it prints, and says when it ends", async () => {
  const session = sessionTo({ knownHosts: await trustingStore() });
  await session.open();
  node.faults.execChunks = [Buffer.from("x\n"), Buffer.from(".\n")];
  let heard = "";
  await new Promise<void>((ended) => session.follow("watch", (chunk) => (heard += chunk), ended));
  node.faults.execChunks = undefined;
  assert.equal(heard, "x\n.\n");
  session.close();
  assert.equal(session.follow("watch", () => {}, () => {}), undefined);
});
