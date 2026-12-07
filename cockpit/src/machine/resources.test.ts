import assert from "node:assert/strict";
import { test } from "node:test";

import { localResources, parseResources, resourceScript } from "./resources.ts";

const df = (...available: number[]): string =>
  ["Filesystem     1024-blocks      Used Available Capacity Mounted on",
    ...available.map((free, index) => `/dev/sda${index}  9000000  1000 ${free}  1% /mnt/disk ${index}`)].join("\n");

test("parses Linux meminfo, df and a cpu delta", () => {
  const output = (busy: number, total: number) => [
    "@@mem", "MemTotal:       16000000 kB", "MemFree:         1000000 kB", "MemAvailable:    6000000 kB",
    "@@cpu", `cpu  ${busy} 0 0 ${total - busy} 0 0 0 0 0 0`,
    "@@disk", df(100000, 50000),
    "@@gpu", "",
  ].join("\n");
  const first = parseResources(output(1000, 10000));
  assert.deepEqual(first.resources.memory, { used: 10000000 * 1024, total: 16000000 * 1024 });
  assert.equal(first.resources.diskFree, 50000 * 1024);
  assert.equal(first.resources.cpu, undefined);
  assert.equal(first.resources.gpu, undefined);
  const second = parseResources(output(1030, 10100), first.cpu);
  assert.equal(second.resources.cpu, 30);
  // A last sample from more than 15 s ago gives no CPU, not the average since.
  const stale = parseResources(output(1030, 10100), { ...first.cpu!, at: first.cpu!.at - 16_000 });
  assert.equal(stale.resources.cpu, undefined);
  assert.ok(stale.cpu, "its own sample is kept for the next read");
});

test("parses macOS sysctl, vm_stat and ps", () => {
  const output = [
    "@@mem", "hw.memsize: 17179869184",
    "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
    "Pages free:                              100000.", "Pages active:                             400000.",
    "Pages inactive:                            50000.", "Pages speculative:                         10000.",
    "@@cpu", "hw.ncpu: 10", "100.0", " 90.5", " 59.5", "  0.0",
    "@@disk", df(70000),
    "@@gpu",
  ].join("\n");
  const { resources } = parseResources(output);
  assert.deepEqual(resources.memory, { used: 17179869184 - 160000 * 16384, total: 17179869184 });
  assert.equal(resources.cpu, 25);
  assert.equal(resources.diskFree, 70000 * 1024);
});

test("parses nvidia-smi when present, omits gpu when the section is empty", () => {
  assert.deepEqual(parseResources("@@gpu\n3200, 24576\n").resources.gpu, { used: 3200 * 1048576, total: 24576 * 1048576 });
  assert.equal(parseResources("@@gpu\n").resources.gpu, undefined);
});

test("parses a Git Bash PC's PowerShell numbers", () => {
  const { resources } = parseResources("@@mem\r\n16000000\r\n6000000\r\n@@cpu\r\n17\r\n@@disk\r\n" + df(80000) + "\r\n@@gpu\r\n");
  assert.deepEqual(resources.memory, { used: 10000000 * 1024, total: 16000000 * 1024 });
  assert.equal(resources.cpu, 17);
  assert.equal(resources.diskFree, 80000 * 1024);
});

test("missing or garbled sections leave only those fields out", () => {
  assert.deepEqual(parseResources("@@mem\n@@cpu\n@@disk\n@@gpu\n").resources, {});
  const garbled = [
    "@@mem", "cat: /proc/meminfo: No such file or directory",
    "@@cpu", "head: cannot open '/proc/stat' for reading: No such file or directory",
    "@@disk", "df: /gone: No such file or directory",
    "@@gpu", "sh: nvidia-smi: not found",
  ].join("\n");
  assert.deepEqual(parseResources(garbled).resources, {});
  assert.deepEqual(parseResources("").resources, {});
});

test("resourceScript quotes every path", () => {
  const script = resourceScript(["a b'c", "/srv/x"]);
  assert.ok(script.includes(`df -Pk 'a b'\\''c' '/srv/x'`), script);
  assert.ok(!script.includes("a b'c"));
});

test("localResources reads this PC without throwing", async () => {
  const { resources, cpu } = await localResources([process.cwd(), "/no/such/folder/here"]);
  assert.ok(resources.memory && resources.memory.total > 0 && resources.memory.used > 0);
  assert.ok(resources.diskFree !== undefined && resources.diskFree > 0);
  assert.equal(resources.cpu, undefined);
  assert.ok(cpu && cpu.total > 0);
});
