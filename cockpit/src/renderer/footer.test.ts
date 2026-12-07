import { test, mock } from "node:test";
import assert from "node:assert/strict";

import type { PcResources } from "../shared/ipc.ts";
import { pcResourcePoller } from "./footer.ts";

function setup(pcs: Array<{ id: string; state: "live" | "off"; local?: boolean }>) {
  const calls: string[] = [];
  const waiting: Array<() => void> = [];
  const read: Array<[string, PcResources | null]> = [];
  const poller = pcResourcePoller(
    {
      pcs: () => pcs.map((pc) => ({ local: false, ...pc, label: pc.id, canConnect: false })),
      pcResources: (id) => { calls.push(id); return new Promise((resolve) => waiting.push(() => resolve({ cpu: 1 }))); },
    },
    (id, resources) => read.push([id, resources]),
  );
  return { calls, waiting, read, poller };
}

test("nothing is read while the popover is closed; opening reads once at once, then every 5 s", async () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const { calls, waiting, poller } = setup([{ id: "a", state: "live" }]);
    mock.timers.tick(10_000);
    assert.equal(calls.length, 0);
    poller.open();
    assert.equal(calls.length, 1);
    waiting.shift()!();
    await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(5000);
    assert.equal(calls.length, 2);
    poller.close();
    mock.timers.tick(20_000);
    assert.equal(calls.length, 2, "closed: the timer stopped");
  } finally {
    mock.timers.reset();
  }
});

test("a PC is not asked again while its last read is pending, and a remote PC not live is never asked", () => {
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const { calls, poller } = setup([{ id: "a", state: "live" }, { id: "b", state: "off" }, { id: "here", state: "off", local: true }]);
    poller.open();
    mock.timers.tick(15_000);
    assert.deepEqual(calls, ["a", "here"], "this PC is read whatever its lamp says");
    poller.close();
  } finally {
    mock.timers.reset();
  }
});
