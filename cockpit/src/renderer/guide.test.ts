import { test } from "node:test";
import assert from "node:assert/strict";

import { defaultFirewallRule, firewallRule } from "../main/allow-ssh.ts";
import { FIREWALLD_LAN, UFW_LAN, WINDOWS_SSH_SERVER } from "./guide.ts";

test("the hand-typed commands open no more than the switch does", () => {
  const windows = WINDOWS_SSH_SERVER.join("\n");
  const rule = /New-NetFirewallRule .*/.exec(windows)![0];
  // The same rule as the switch makes: name, port, local subnet, Private and Domain networks.
  assert.ok(rule.startsWith(`New-NetFirewallRule -Name ${firewallRule} `), rule);
  assert.match(rule, /-LocalPort 22 -RemoteAddress LocalSubnet -Action Allow -Profile Private,Domain$/);
  assert.match(windows, new RegExp(`Get-NetFirewallRule -Name ${defaultFirewallRule} -ErrorAction SilentlyContinue \\| Disable-NetFirewallRule`));
  for (const text of [windows, UFW_LAN, FIREWALLD_LAN]) {
    assert.doesNotMatch(text, /-Profile (Any|Public)|Set-NetFirewallProfile|-Enabled False|ufw disable|systemctl (stop|disable) firewalld/, "never wider, never the firewall off");
  }
  assert.doesNotMatch(UFW_LAN, /ufw allow (ssh|22)\b/);
  assert.match(UFW_LAN, /from \$net to any port 22 proto tcp/);
  // ufw keeps an "allow ssh" made before; it goes, or the ranges above narrow nothing.
  assert.match(UFW_LAN, /; sudo ufw delete allow ssh; sudo ufw delete allow OpenSSH$/);
  // The default rule (every network) is off before sshd first starts, so a failed start leaves it off.
  const off = WINDOWS_SSH_SERVER.findIndex((line) => line.includes("Disable-NetFirewallRule"));
  assert.ok(off >= 0 && off < WINDOWS_SSH_SERVER.findIndex((line) => line.includes("Start-Service")));
  assert.equal(off, 1, "settings.allow.manualWinFirewall says the second line");
  assert.doesNotMatch(FIREWALLD_LAN, /--add-service=ssh/);
});
