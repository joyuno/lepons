import { execFile } from "node:child_process";
import { statfs } from "node:fs/promises";
import { cpus, freemem, homedir, totalmem } from "node:os";
import { promisify } from "node:util";

import { posixQuote } from "../session/state.ts";
import type { PcResources } from "../shared/ipc.ts";

/** CPU time counters at one read (`at`: Date.now()); the percent is the busy share of what passed since the last. */
export type CpuSample = { busy: number; total: number; at: number };

/** A last sample older than this is not compared against: reopened after an hour, the first CPU would be the hour's average. */
const CPU_SAMPLE_MAX_AGE_MS = 15_000;

const nvidiaArgs = ["--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"];
// Single-quoted for sh, so its $ reach PowerShell; it prints its own section marks.
const windowsRead = "'\"@@mem\"; $o=Get-CimInstance Win32_OperatingSystem; $o.TotalVisibleMemorySize; $o.FreePhysicalMemory; " +
  "\"@@cpu\"; (Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average'";

/**
 * A POSIX sh script printing another PC's raw numbers under `@@mem`, `@@cpu`,
 * `@@disk` and `@@gpu` marks, for parseResources. Nothing is installed there.
 * A Git Bash PC (MINGW/MSYS) asks PowerShell for memory and CPU; its df takes C:/... paths.
 */
export function resourceScript(paths: string[]): string {
  const where = paths.length ? paths.map(posixQuote).join(" ") : ".";
  return [
    'case "$(uname -s)" in',
    "Linux) echo @@mem; cat /proc/meminfo; echo @@cpu; head -n 1 /proc/stat ;;",
    "Darwin) echo @@mem; sysctl hw.memsize; vm_stat; echo @@cpu; sysctl hw.ncpu; ps -A -o %cpu= ;;",
    `*) powershell.exe -NoProfile -Command ${windowsRead} ;;`,
    // Errors and PowerShell 5.1's "#< CLIXML" progress go to stderr, which the link mixes in: kept out of the sections.
    "esac 2>/dev/null",
    `echo @@disk; df -Pk ${where} 2>/dev/null`,
    `echo @@gpu; nvidia-smi ${nvidiaArgs.join(" ")} 2>/dev/null`,
    "",
  ].join("\n");
}

const number = (text: string, pattern: RegExp): number | undefined => {
  const found = pattern.exec(text);
  return found ? Number(found[1]) : undefined;
};

const cpuPercent = (now: CpuSample, last?: CpuSample): number | undefined =>
  last && now.total > last.total && now.at - last.at <= CPU_SAMPLE_MAX_AGE_MS ? Math.min(100, Math.max(0, ((now.busy - last.busy) / (now.total - last.total)) * 100)) : undefined;

/** Free bytes on the fullest filesystem in `df -Pk` lines; the Available column, whatever spaces the names hold. */
const leastFree = (text: string): number | undefined => {
  const free = [...text.matchAll(/\s(\d+)\s+\d+\s+(\d+)\s+\d+%/g)].map((row) => Number(row[2]) * 1024);
  return free.length ? Math.min(...free) : undefined;
};

/** nvidia-smi's "used, total" MiB lines, every card added up. */
const gpuOf = (text: string): PcResources["gpu"] => {
  const cards = [...text.matchAll(/^\s*(\d+),\s*(\d+)\s*$/gm)];
  if (!cards.length) return undefined;
  const sum = (index: number) => cards.reduce((total, card) => total + Number(card[index]) * 1048576, 0);
  return { used: sum(1), total: sum(2) };
};

/** What resourceScript printed; a section missing or not understood leaves its field out. `cpu`: the sample to pass next time. */
export function parseResources(output: string, lastCpu?: CpuSample): { resources: PcResources; cpu?: CpuSample } {
  const sections: Record<string, string> = {};
  let current = "";
  for (const line of output.split(/\r?\n/)) {
    const mark = /^@@(\w+)\s*$/.exec(line);
    if (mark) current = mark[1] ?? "";
    else if (current) sections[current] = (sections[current] ?? "") + line + "\n";
  }
  const resources: PcResources = {};
  let cpu: CpuSample | undefined;

  const mem = sections.mem ?? "";
  const kb = (name: string) => number(mem, new RegExp(`^${name}:\\s+(\\d+) kB`, "m"));
  const pages = (name: string) => number(mem, new RegExp(`^Pages ${name}:\\s+(\\d+)`, "m")) ?? 0;
  const memsize = number(mem, /^hw\.memsize:\s*(\d+)/m);
  const pageSize = number(mem, /page size of (\d+) bytes/);
  const windows = /^\s*(\d+)\s*\n\s*(\d+)\s*\n/.exec(mem);
  const [linuxTotal, available] = [kb("MemTotal"), kb("MemAvailable")];
  if (linuxTotal !== undefined && available !== undefined) resources.memory = { used: (linuxTotal - available) * 1024, total: linuxTotal * 1024 };
  else if (memsize !== undefined && pageSize !== undefined) {
    resources.memory = { used: memsize - (pages("free") + pages("inactive") + pages("speculative")) * pageSize, total: memsize };
  } else if (windows) resources.memory = { used: (Number(windows[1]) - Number(windows[2])) * 1024, total: Number(windows[1]) * 1024 };

  const cpuText = sections.cpu ?? "";
  const stat = /^cpu[ \t]+((?:\d+[ \t]*){4,})/m.exec(cpuText);
  const ncpu = number(cpuText, /^hw\.ncpu:\s*(\d+)/m);
  if (stat) {
    // user nice system idle iowait irq softirq steal; guest time is already in user.
    const [user = 0, nice = 0, system = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0] = (stat[1] ?? "").trim().split(/\s+/).map(Number);
    cpu = { busy: user + nice + system + irq + softirq + steal, total: user + nice + system + idle + iowait + irq + softirq + steal, at: Date.now() };
    const percent = cpuPercent(cpu, lastCpu);
    if (percent !== undefined) resources.cpu = percent;
  } else if (ncpu) {
    const sum = [...cpuText.matchAll(/^\s*(\d+(?:\.\d+)?)\s*$/gm)].reduce((total, row) => total + Number(row[1]), 0);
    resources.cpu = Math.min(100, sum / ncpu);
  } else {
    const load = number(cpuText, /^\s*(\d+(?:\.\d+)?)\s*$/m);
    if (load !== undefined) resources.cpu = load;
  }

  const diskFree = leastFree(sections.disk ?? "");
  if (diskFree !== undefined) resources.diskFree = diskFree;
  const gpu = gpuOf(sections.gpu ?? "");
  if (gpu) resources.gpu = gpu;
  return { resources, cpu };
}

/** This PC's numbers, from Node itself; GPU only when nvidia-smi answers. */
export async function localResources(paths: string[], lastCpu?: CpuSample): Promise<{ resources: PcResources; cpu?: CpuSample }> {
  const total = totalmem();
  const resources: PcResources = { memory: { used: total - freemem(), total } };
  const cpu = cpus().reduce((sample, { times }) => {
    const busy = times.user + times.nice + times.sys + times.irq;
    return { ...sample, busy: sample.busy + busy, total: sample.total + busy + times.idle };
  }, { busy: 0, total: 0, at: Date.now() });
  const percent = cpuPercent(cpu, lastCpu);
  if (percent !== undefined) resources.cpu = percent;

  const disks = await Promise.allSettled((paths.length ? paths : [homedir()]).map((path) => statfs(path)));
  const free = disks.flatMap((disk) => (disk.status === "fulfilled" ? [disk.value.bavail * disk.value.bsize] : []));
  if (free.length) resources.diskFree = Math.min(...free);

  const gpu = await promisify(execFile)("nvidia-smi", nvidiaArgs, { timeout: 5000, windowsHide: true }).then(({ stdout }) => gpuOf(stdout), () => undefined);
  if (gpu) resources.gpu = gpu;
  return { resources, cpu };
}
