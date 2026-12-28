import { execFile } from "node:child_process";

import { encodeCommand, launcherArgs } from "./allow-ssh.ts";

// Whether closing the lid leaves this PC awake, read from and written to the OS itself, so a PC set up
// that way by hand shows as on and turning it off really puts the lid back to sleep.
//   Windows: the lid-close action (LIDACTION), plugged in and on battery; 0 is "do nothing", 1 is sleep.
//   macOS:   `pmset disablesleep`, which keeps it awake lid closed too; it needs the admin password.
// undefined: no lid (a desktop) or an OS this does not cover. A read that fails throws, so the caller can
// tell "no lid" from "could not tell".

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

/**
 * Windows' own "is there a lid" flag: SYSTEM_POWER_CAPABILITIES.LidPresent, the BOOLEAN at byte 2
 * (PowerButtonPresent, SleepButtonPresent, LidPresent, ...; 76 bytes in all), read with
 * CallNtPowerInformation(SystemPowerCapabilities = 4). Prints "<NTSTATUS> <LidPresent>".
 * Constrained Language Mode (locked-down work PCs) blocks Add-Type, and so do some virus scanners: there it prints "clm <battery count>".
 */
export const windowsLidScript = `if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') { "clm $((Get-CimInstance Win32_Battery | Measure-Object).Count)"; exit }
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'
trap { "clm $((Get-CimInstance Win32_Battery | Measure-Object).Count)"; exit }
$t = Add-Type -Name Caps -Namespace LeponsLid -PassThru -MemberDefinition '[DllImport("powrprof.dll")] public static extern uint CallNtPowerInformation(int level, System.IntPtr input, uint inputLength, byte[] output, uint outputLength);'
$b = New-Object byte[] 76
"$($t::CallNtPowerInformation(4, [IntPtr]::Zero, 0, $b, 76)) $($b[2])"`;

/** `0 1` has a lid, `0 0` has none; a non-zero status or anything else is unread. */
export function windowsLidPresent(out: string): boolean | undefined {
  // ponytail: under Constrained Language Mode a battery stands in for a lid, so a desktop on a USB UPS
  // reads as a laptop; reading LidPresent there needs a signed helper exe instead of Add-Type.
  const clm = /^clm (\d+)\s*$/m.exec(out);
  if (clm) return clm[1] !== "0";
  const match = /^(\d+) (\d+)\s*$/m.exec(out);
  return match && match[1] === "0" ? match[2] !== "0" : undefined;
}

const unread = (): never => { throw new Error("unread"); };

let hasLid: Promise<boolean> | undefined;
const lidPresent = (): Promise<boolean> => {
  hasLid ??= (process.platform === "win32"
    ? run("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodeCommand(windowsLidScript)])
      .then((r) => (r.code === 0 ? windowsLidPresent(r.out) : undefined) ?? unread())
    : process.platform === "darwin"
      ? run("/usr/sbin/ioreg", ["-r", "-k", "AppleClamshellState", "-d", "1"]).then((r) => { if (r.code !== 0) unread(); return r.out.includes("AppleClamshellState"); })
      : Promise.resolve(false));
  // A failed or timed-out read (a slow first PowerShell) is asked again next time, not kept.
  return hasLid.catch((error: unknown) => { hasLid = undefined; throw error; });
};

// /qh: some PCs come with the lid's action marked hidden, and /q then prints nothing of it (seen on a hidden setting of
// the same group), so the item never showed there. /q after it, for a powercfg with no /qh.
const readWindows = async () => {
  for (const query of ["/qh", "/q"]) {
    const values = windowsLidValues((await run("powercfg.exe", [query, "SCHEME_CURRENT", "SUB_BUTTONS", "LIDACTION"])).out);
    if (values) return values;
  }
  return undefined;
};

/** Throws when the OS could not be read, so a failed read is never taken for "no lid". */
export async function readLidAwake(): Promise<boolean | undefined> {
  if (!(await lidPresent())) return undefined;
  if (process.platform === "win32") { const values = (await readWindows()) ?? unread(); return values[0] === 0 && values[1] === 0; }
  const r = await run("/usr/bin/pmset", ["-g"]);
  if (r.code !== 0) unread();
  return macLidAwake(r.out);
}

/** Sets it, asking for admin rights only where the OS wants them (a declined prompt changes nothing), and returns what the OS now says. */
export async function setLidAwake(on: boolean, memory: LidMemory): Promise<boolean | undefined> {
  if (!(await lidPresent())) return undefined;
  let set = false; // the OS took the change, so a failed final read can still answer
  if (process.platform === "win32") {
    const before = (await readWindows()) ?? unread();
    const [ac, dc] = on ? [0, 0] : windowsOffValues(memory.get());
    let failed = false;
    for (const args of windowsLidCommands(ac, dc)) if ((await run("powercfg.exe", args)).code !== 0) { failed = true; break; }
    // A policy that locks power settings for standard users: the same lines once more behind one UAC prompt.
    if (failed) await run("powershell.exe", launcherArgs(windowsLidCommands(ac, dc).map((args) => `powercfg.exe ${args.join(" ")}`).join("; ")), 120_000);
    const after = await readWindows();
    if (after?.[0] === ac && after[1] === dc) {
      set = true;
      if (on && !(before[0] === 0 && before[1] === 0)) memory.set(before);
      if (!on) memory.set(undefined);
    } else if (failed) {
      // Declined, or only one half went through unelevated: put back what was there, as far as allowed.
      for (const args of windowsLidCommands(before[0], before[1]).slice(0, 2)) await run("powercfg.exe", args);
    }
  } else {
    // The OS password dialog; cancelling it is an error here and leaves the setting as it was.
    set = (await run("/usr/bin/osascript", ["-e", `do shell script "/usr/bin/pmset -a disablesleep ${on ? 1 : 0}" with administrator privileges`], 120_000)).code === 0;
  }
  return readLidAwake().catch((error: unknown) => { if (set) return on; throw error; });
}
