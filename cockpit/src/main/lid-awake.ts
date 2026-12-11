import { execFile } from "node:child_process";

import { launcherArgs } from "./allow-ssh.ts";

// Whether closing the lid leaves this PC awake, read from and written to the OS itself, so a PC set up
// that way by hand shows as on and turning it off really puts the lid back to sleep.
//   Windows: the lid-close action (LIDACTION), plugged in and on battery; 0 is "do nothing", 1 is sleep.
//   macOS:   `pmset disablesleep`, which keeps it awake lid closed too; it needs the admin password.
// undefined: no lid (a desktop) or an OS this does not cover.

const run = (file: string, args: string[], timeout = 15_000) =>
  new Promise<{ code: number; out: string }>((resolve) => {
    execFile(file, args, { windowsHide: true, timeout }, (error, stdout) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, out: String(stdout) });
    });
  });

/** `powercfg /q … LIDACTION`: its last two hex values are the plugged-in and battery indexes. Labels are localised, the hex is not. */
export function windowsLidValues(out: string): [number, number] | undefined {
  const values = [...out.matchAll(/0x([0-9a-f]{8})/gi)].map((match) => parseInt(match[1]!, 16));
  return values.length < 2 ? undefined : [values.at(-2)!, values.at(-1)!];
}

/** On only when the lid does nothing both ways; nothing readable is undefined, not off. */
export function windowsLidAwake(out: string): boolean | undefined {
  const values = windowsLidValues(out);
  return values && values[0] === 0 && values[1] === 0;
}

/** `pmset -g`: a `SleepDisabled 1` line. */
export const macLidAwake = (out: string): boolean => /^\s*SleepDisabled\s+1\s*$/m.test(out);

/** The three powercfg lines that set the lid action (0 nothing, 1 sleep, 2 hibernate, 3 shut down) and apply it. */
export const windowsLidCommands = (ac: number, dc: number): string[][] => [
  ["/setacvalueindex", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION", String(ac)],
  ["/setdcvalueindex", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION", String(dc)],
  ["/setactive", "SCHEME_CURRENT"],
];

/**
 * What off goes back to: the actions saved when on was turned on here, else sleep both ways
 * (a PC set to stay awake by hand has nothing saved, and off must really make the lid sleep).
 */
export const windowsOffValues = (saved: [number, number] | undefined): [number, number] =>
  saved && !(saved[0] === 0 && saved[1] === 0) ? saved : [1, 1];

/** Where the lid actions from before on was turned on are kept between runs. */
export interface LidMemory { get(): [number, number] | undefined; set(values: [number, number] | undefined): void }

let hasLid: Promise<boolean> | undefined;
const lidPresent = (): Promise<boolean> => {
  hasLid ??= (process.platform === "win32"
    // A battery stands in for a lid: Windows has no direct "is there a lid" query.
    ? run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_Battery | Measure-Object).Count"])
      .then((r) => { if (r.code !== 0) throw new Error("unread"); return Number(r.out.trim()) > 0; })
    : process.platform === "darwin"
      ? run("/usr/sbin/ioreg", ["-r", "-k", "AppleClamshellState", "-d", "1"]).then((r) => { if (r.code !== 0) throw new Error("unread"); return r.out.includes("AppleClamshellState"); })
      : Promise.resolve(false));
  // A failed or timed-out read (a slow first PowerShell) is asked again next time, not kept.
  return hasLid.catch(() => { hasLid = undefined; return false; });
};

const readWindows = async () => windowsLidValues((await run("powercfg.exe", ["/q", "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION"])).out);

export async function readLidAwake(): Promise<boolean | undefined> {
  if (!(await lidPresent())) return undefined;
  if (process.platform === "win32") { const values = await readWindows(); return values && values[0] === 0 && values[1] === 0; }
  return macLidAwake((await run("/usr/bin/pmset", ["-g"])).out);
}

/** Sets it, asking for admin rights only where the OS wants them (a declined prompt changes nothing), and returns what the OS now says. */
export async function setLidAwake(on: boolean, memory: LidMemory): Promise<boolean | undefined> {
  if (!(await lidPresent())) return undefined;
  if (process.platform === "win32") {
    const before = await readWindows();
    if (!before) return undefined;
    const [ac, dc] = on ? [0, 0] : windowsOffValues(memory.get());
    let failed = false;
    for (const args of windowsLidCommands(ac, dc)) if ((await run("powercfg.exe", args)).code !== 0) { failed = true; break; }
    // A policy that locks power settings for standard users: the same lines once more behind one UAC prompt.
    if (failed) await run("powershell.exe", launcherArgs(windowsLidCommands(ac, dc).map((args) => `powercfg.exe ${args.join(" ")}`).join("; ")), 120_000);
    const after = await readWindows();
    if (after?.[0] === ac && after[1] === dc) {
      if (on && !(before[0] === 0 && before[1] === 0)) memory.set(before);
      if (!on) memory.set(undefined);
    } else if (failed) {
      // Declined, or only one half went through unelevated: put back what was there, as far as allowed.
      for (const args of windowsLidCommands(before[0], before[1]).slice(0, 2)) await run("powercfg.exe", args);
    }
  } else {
    // The OS password dialog; cancelling it is an error here and leaves the setting as it was.
    await run("/usr/bin/osascript", ["-e", `do shell script "/usr/bin/pmset -a disablesleep ${on ? 1 : 0}" with administrator privileges`], 120_000);
  }
  return readLidAwake();
}
