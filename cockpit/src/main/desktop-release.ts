import { execFile } from "node:child_process";

/** The modifiers and mouse buttons a killed driver could leave down. */
export const WATCHED: ReadonlyArray<{ name: string; vk: number; mouse?: "left" | "right" | "middle"; extended?: true }> = [
  { name: "Shift", vk: 0x10 },
  { name: "Ctrl", vk: 0x11 },
  { name: "Alt", vk: 0x12 },
  // The generic codes lift the left key only; a stuck right-hand modifier (or AltGr) needs its own up.
  { name: "RShift", vk: 0xa1 },
  { name: "RCtrl", vk: 0xa3, extended: true },
  { name: "RAlt", vk: 0xa5, extended: true },
  { name: "LWin", vk: 0x5b },
  { name: "RWin", vk: 0x5c },
  { name: "LButton", vk: 0x01, mouse: "left" },
  { name: "RButton", vk: 0x02, mouse: "right" },
  { name: "MButton", vk: 0x04, mouse: "middle" },
];

/** MOUSEEVENTF_LEFTUP, RIGHTUP, MIDDLEUP. */
const MOUSE_UP = { left: "0x04", right: "0x10", middle: "0x40" } as const;
const hex = (n: number) => `0x${n.toString(16).toUpperCase().padStart(2, "0")}`;

/**
 * Windows PowerShell text that lifts each watched key or button that reads down (GetAsyncKeyState high bit)
 * and prints the names it lifted as a JSON array. Built only from WATCHED: no user data goes in.
 */
export function releaseScript(): string {
  // KEYEVENTF_KEYUP 0x02, plus KEYEVENTF_EXTENDEDKEY 0x01 for RCtrl/RAlt.
  const lines = WATCHED.map(({ name, vk, mouse, extended }) => {
    const up = mouse ? `mouse_event(${MOUSE_UP[mouse]},0,0,0,[UIntPtr]::Zero)` : `keybd_event(${hex(vk)},0,${extended ? "0x03" : "0x02"},[UIntPtr]::Zero)`;
    return `if ([Lepons.User32]::GetAsyncKeyState(${hex(vk)}) -band 0x8000) { [Lepons.User32]::${up}; $out += '${name}' }`;
  });
  return [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -Namespace Lepons -Name User32 -MemberDefinition @'",
    '[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int v);',
    '[DllImport("user32.dll")] public static extern void keybd_event(byte v, byte s, uint f, UIntPtr e);',
    '[DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);',
    "'@",
    "$out = @()",
    ...lines,
    "ConvertTo-Json -Compress -InputObject @($out)",
  ].join("\n");
}

const powershell = (script: string) => new Promise<string>((done, fail) => {
  execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
    { windowsHide: true, timeout: 15_000 }, (error, stdout) => (error ? fail(error) : done(String(stdout))));
});

/** Lifts whatever watched key or button is still down; the names lifted. Never throws: any failure is []. */
export async function releaseStuckInput(run: (script: string) => Promise<string> = powershell): Promise<string[]> {
  try {
    const names: unknown = JSON.parse(await run(releaseScript()));
    if (!Array.isArray(names)) return [];
    return names.filter((n): n is string => WATCHED.some((w) => w.name === n));
  } catch {
    return [];
  }
}
