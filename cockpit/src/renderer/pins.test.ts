import { test } from "node:test";
import assert from "node:assert/strict";

import { cutOff, livePins, looksOffline, pinKey, reattaches, savedPins } from "./pins.ts";
import type { NodeConfig } from "../shared/ipc.ts";
import type { SessionState } from "../session/state.ts";

const ssh = (destination: string, repoIds: string[]): NodeConfig => ({
  id: destination,
  kind: "ssh",
  destination,
  useTmux: false,
  label: destination,
  agent: "claude",
  home: "/home/who",
  repos: repoIds.map((id) => ({ id, path: `/home/who/${id}`, label: id })),
});

const nodes = [ssh("A", ["r1", "r2"]), ssh("B", ["r3"])];

test("a pin names a PC and a folder", () => {
  assert.equal(pinKey("a@h", "r1"), "a@h\0r1");
});

test("saved pins survive only as a list of strings", () => {
  assert.deepEqual(savedPins(null), []);
  assert.deepEqual(savedPins("not json"), []);
  assert.deepEqual(savedPins('{"a":1}'), []);
  assert.deepEqual(savedPins('["x\\u0000y", 3, "z\\u0000w"]'), ["x\0y", "z\0w"]);
});

test("a pin goes with its PC or its folder", () => {
  assert.deepEqual(
    livePins([pinKey("B", "r3"), pinKey("A", "r2"), pinKey("C", "r9"), pinKey("A", "gone")], nodes),
    [pinKey("B", "r3"), pinKey("A", "r2")],
  );
});

test("a pin listed twice is kept once", () => {
  const k = pinKey("A", "r1");
  assert.deepEqual(livePins([k, k], nodes), [k]);
});

test("a PC looks offline when its sessions could not reach it", () => {
  const closed = (reason: string): SessionState => ({ kind: "closed", reason } as SessionState);
  assert.equal(looksOffline([]), false);
  for (const reason of ["unreachable", "connect_timeout", "connection_lost", "refused", "no_route", "dns_failed"]) {
    assert.equal(looksOffline([closed(reason)]), true, reason);
  }
  for (const reason of ["closed_by_user", "idle_closed", "auth_failed"]) {
    assert.equal(looksOffline([closed(reason)]), false, reason);
  }
  assert.equal(looksOffline([closed("unreachable"), { kind: "ready" }]), false);
  assert.equal(looksOffline([closed("unreachable"), { kind: "connecting" }]), false);
});

test("a session the network ended keeps its chat and reconnects; one closed on purpose or by its own failure does not", () => {
  assert.equal(cutOff({ kind: "closed", reason: "connection_lost" }), true);
  assert.equal(cutOff({ kind: "closed", reason: "connect_timeout" }), true);
  assert.equal(cutOff({ kind: "closed", reason: "closed_by_user" }), false);
  assert.equal(cutOff({ kind: "closed", reason: "node_ended" }), false);
  assert.equal(cutOff({ kind: "ready" }), false);
});

test("the PC's reconnect attaches a session the network cut off while up, over tmux; anything else starts anew", () => {
  const tmux = { ...ssh("A", ["r1"]), useTmux: true } as NodeConfig;
  const plain = ssh("B", ["r1"]);
  const local = { id: "local", kind: "local", label: "this PC", agent: "claude", repos: [] } as unknown as NodeConfig;
  for (const reason of ["unreachable", "connect_timeout", "connection_lost", "refused", "no_route", "dns_failed"]) {
    assert.equal(reattaches({ kind: "closed", reason } as SessionState, tmux, true), true, reason);
    assert.equal(reattaches({ kind: "closed", reason } as SessionState, plain, true), false, reason);
    assert.equal(reattaches({ kind: "closed", reason } as SessionState, local, true), false, reason);
    // A restart (an account move, another AI, a new talk) that failed on its way up: restarted again, not attached to the old AI.
    assert.equal(reattaches({ kind: "closed", reason } as SessionState, tmux, false), false, reason);
  }
  for (const reason of ["closed_by_user", "node_ended", "agent_missing", "spawn_failed", "auth_failed"]) {
    assert.equal(reattaches({ kind: "closed", reason } as SessionState, tmux, true), false, reason);
  }
  assert.equal(reattaches(undefined, tmux, true), false);
});
