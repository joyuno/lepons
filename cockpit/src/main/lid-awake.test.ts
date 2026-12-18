import { test } from "node:test";
import assert from "node:assert/strict";

import { macLidAwake, windowsLidAwake, windowsLidCommands, windowsLidPresent, windowsLidScript, windowsLidValues, windowsOffValues } from "./lid-awake.ts";

const powercfg = (ac: string, dc: string) => `전원 구성표 GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (균형 조정)
  하위 그룹 GUID: 4f971e89-eebd-4455-a8de-9e59040e7347  (전원 단추 및 덮개)
    전원 설정 GUID: 5ca83367-6e45-459f-a27b-476b1d01c936  (덮개를 닫으면)
      가능한 설정 색인: 000
      가능한 설정 이름: 아무 것도 안 함
      가능한 설정 색인: 001
      가능한 설정 이름: 절전
    현재 AC 전원 설정 색인: 0x0000000${ac}
    현재 DC 전원 설정 색인: 0x0000000${dc}
`;

test("Windows: on only when the lid does nothing both plugged in and on battery", () => {
  assert.equal(windowsLidAwake(powercfg("0", "0")), true);
  assert.equal(windowsLidAwake(powercfg("0", "1")), false);
  assert.equal(windowsLidAwake(powercfg("1", "0")), false);
  assert.equal(windowsLidAwake(powercfg("3", "1")), false);
  assert.equal(windowsLidAwake("오류"), undefined, "nothing readable is not off");
});

test("Windows: the two values are plugged in then battery", () => {
  assert.deepEqual(windowsLidValues(powercfg("0", "3")), [0, 3]);
  assert.deepEqual(windowsLidCommands(0, 3).map((args) => args.at(-1)), ["0", "3", "SCHEME_CURRENT"]);
});

test("Windows: off puts back what on replaced, else sleep both ways", () => {
  assert.deepEqual(windowsOffValues([0, 1]), [0, 1], "a docked laptop keeps doing nothing plugged in");
  assert.deepEqual(windowsOffValues([2, 3]), [2, 3]);
  assert.deepEqual(windowsOffValues(undefined), [1, 1], "set by hand: off really makes the lid sleep");
  assert.deepEqual(windowsOffValues([0, 0]), [1, 1], "a saved on would make off do nothing");
});

test("macOS: SleepDisabled 1 is on, 0 or missing is off", () => {
  assert.equal(macLidAwake("System-wide power settings:\n SleepDisabled\t\t1\nCurrently in use:\n sleep 1\n"), true);
  assert.equal(macLidAwake("System-wide power settings:\n SleepDisabled\t\t0\n"), false);
  assert.equal(macLidAwake("Currently in use:\n sleep 1\n"), false);
});

test("Windows: LidPresent from CallNtPowerInformation, read only when the call succeeded", () => {
  assert.equal(windowsLidPresent("0 1\r\n"), true, "a laptop");
  assert.equal(windowsLidPresent("0 0\r\n"), false, "a desktop, battery or UPS or not");
  assert.equal(windowsLidPresent("3221225507 0\r\n"), undefined, "STATUS_BUFFER_TOO_SMALL is not a desktop");
  assert.equal(windowsLidPresent(""), undefined, "a PowerShell that printed nothing is unread");
  assert.equal(windowsLidPresent("Add-Type : error\r\n"), undefined);
  // SYSTEM_POWER_CAPABILITIES: SystemPowerCapabilities is level 4, the struct is 76 bytes, LidPresent is byte 2.
  assert.match(windowsLidScript, /CallNtPowerInformation\(4, \[IntPtr\]::Zero, 0, \$b, 76\)\) \$\(\$b\[2\]\)/);
  assert.match(windowsLidScript, /byte\[\] 76/);
});

test("Windows under Constrained Language Mode: Add-Type is blocked, so a battery stands in for the lid", () => {
  assert.equal(windowsLidPresent("clm 1\r\n"), true);
  assert.equal(windowsLidPresent("clm 0\r\n"), false);
  assert.equal(windowsLidPresent("clm \r\n"), undefined, "no count is unread");
  assert.match(windowsLidScript.split("\n")[0]!, /LanguageMode -ne 'FullLanguage'\) \{ "clm .*Win32_Battery.*; exit \}$/);
});
