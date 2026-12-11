import type { SetupInfo } from "../shared/ipc.ts";
import { agents, programOf, type AgentKind } from "../agent/agents.ts";
import { tmuxInstallLine } from "../agent/install.ts";
import { posixQuote } from "../session/state.ts";
import { t } from "../i18n/i18n.ts";

/**
 * The guide ("문서 가이드"): what each kind of connection needs, one short
 * section each, in the order people set them up -- this PC, another PC,
 * what a pane's buttons open, the phone, the pet, desktop control (Windows).
 *
 * Checked where this PC can check: installed agents, the SSH key. The other PC cannot be checked from here, so its part is a paste
 * block that reports on itself. Every command has its own copy button.
 */
export interface GuideActions {
  /** The phone wizard, as the rail-head phone icon opens it. */
  openPhone(): void;
}

export function renderGuide(host: HTMLElement, info: SetupInfo, actions: GuideActions): void {
  host.replaceChildren();

  const page = document.createElement("div");
  page.className = "guide";
  host.append(page);

  const title = document.createElement("h1");
  title.textContent = t("guide.title");
  const lead = document.createElement("p");
  lead.className = "guideLead";
  lead.textContent = t("guide.lead");
  page.append(title, lead);

  page.append(thisPc(info), otherPc(info), pane(), phone(actions), pet(), ...(windows ? [desktop()] : []), caveats());
}

const kinds = Object.keys(agents) as AgentKind[];
const windows = navigator.platform.startsWith("Win");

function section(id: string, number: number, heading: string, intro?: string): HTMLElement {
  const element = document.createElement("section");
  element.className = "guideSection";
  element.id = `guide-${id}`;
  const head = document.createElement("h2");
  const marker = document.createElement("span");
  marker.className = "guideMarker";
  marker.textContent = String(number);
  const text = document.createElement("span");
  text.textContent = heading;
  head.append(marker, text);
  element.append(head);
  if (intro !== undefined) element.append(hint(intro));
  return element;
}

function hint(text: string): HTMLElement {
  const element = document.createElement("p");
  element.className = "guideHint";
  element.textContent = text;
  return element;
}

/** A line of what was checked: ✓ in the live colour, ✗ muted. */
function status(ok: boolean, text: string): HTMLElement {
  const row = document.createElement("div");
  row.className = "guideStatus " + (ok ? "ok" : "todo");
  const mark = document.createElement("span");
  mark.className = "guideMark";
  mark.textContent = ok ? "✓" : "✗";
  const label = document.createElement("span");
  label.textContent = text;
  row.append(mark, label);
  return row;
}

/** A command with a copy button beside it; the label above says where to run it. */
function command(text: string, label?: string): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "guideCode";
  if (label !== undefined) {
    const where = document.createElement("div");
    where.className = "guideWhere";
    where.textContent = label;
    wrap.append(where);
  }
  const line = document.createElement("div");
  line.className = "guideLine";
  const code = document.createElement("code");
  code.textContent = text;
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "guideCopy";
  copy.textContent = t("guide.copy");
  copy.addEventListener("click", () => {
    void navigator.clipboard.writeText(text);
    copy.textContent = t("share.copied");
    setTimeout(() => (copy.textContent = t("guide.copy")), 1600);
  });
  line.append(code, copy);
  wrap.append(line);
  return wrap;
}

function bullets(keys: string[]): HTMLElement {
  const list = document.createElement("ul");
  list.className = "guideList";
  for (const key of keys) {
    const entry = document.createElement("li");
    entry.textContent = t(key);
    list.append(entry);
  }
  return list;
}

function thisPc(info: SetupInfo): HTMLElement {
  const element = section("here", 1, t("guide.hereHead"), t("guide.hereIntro"));
  // Both agents, always: either can run a session, and showing only the one
  // installed would leave the other looking unsupported.
  for (const kind of kinds) {
    const version = info.agentVersions[kind];
    const label = agents[kind].label;
    element.append(status(version !== undefined, version ? t("guide.hasAgent", { agent: label, version }) : t("guide.noAgent", { agent: label })));
    if (version === undefined) element.append(command(info.installCommands[kind], t(windows ? "guide.inPowerShell" : "guide.inTerminal")));
  }
  element.append(hint(t("guide.loginOnce")));
  return element;
}

function otherPc(info: SetupInfo): HTMLElement {
  const element = section("remote", 2, t("guide.remoteHead"), t("guide.remoteIntro"));

  const key = info.publicKeys[0];
  element.append(status(key !== undefined, key ? t("guide.hasKey", { name: key.name }) : t("guide.noKey")));
  if (key === undefined) {
    element.append(command("ssh-keygen -t ed25519", t("guide.keyHint")));
  } else {
    // Quoted, not interpolated bare: a public key carries a free-text
    // comment, and an apostrophe in it would hand the rest of the line to
    // the operator's shell.
    const value = posixQuote(key.value);
    // The password on adding a PC does this; the paste is for when it cannot (a server that takes keys only).
    element.append(hint(t("guide.passwordInstead")));
    const manual = document.createElement("details");
    manual.className = "moreAddr";
    const summary = document.createElement("summary");
    summary.textContent = t("guide.manual");
    manual.append(summary, command([
      "mkdir -p ~/.ssh && chmod 700 ~/.ssh",
      // Ends a last line that has no newline, or the key would join it. A line of its own: each runs even where one fails.
      '[ -z "$(tail -c1 ~/.ssh/authorized_keys 2>/dev/null)" ] || echo >> ~/.ssh/authorized_keys',
      `grep -qxF ${value} ~/.ssh/authorized_keys 2>/dev/null || echo ${value} >> ~/.ssh/authorized_keys`,
      "chmod 600 ~/.ssh/authorized_keys",
      'command -v tmux >/dev/null && echo "tmux: ok" || echo "tmux: missing"',
      ...kinds.map((kind) =>
        `command -v ${programOf(kind)} >/dev/null && echo "${kind}: $(${agents[kind].versionCommand} 2>/dev/null | head -1)" || echo "${kind}: missing"`),
    ].join("\n"), t("guide.pasteThere")));
    element.append(manual);
  }

  element.append(sshServer());

  const missing = document.createElement("div");
  missing.className = "guideSub";
  missing.textContent = t("guide.missingHead");
  element.append(
    missing,
    command(tmuxInstallLine, t("guide.fix.tmux")),
    ...kinds.map((kind) => command(agents[kind].install.posix, t("guide.fix.agent", { agent: kind }))),
  );
  return element;
}

/**
 * What "allow connections" does, for a Windows PC set up by hand (here and
 * settings' 직접 설정하는 법): the same Git Bash shell, the default
 * allow-from-anywhere rule off, and the same rule -- local subnet, Private
 * and Domain networks only, same name, so that PC's Lepons can turn it off.
 * Never wider than the switch.
 */
export const WINDOWS_SSH_SERVER = [
  "Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0",
  // Before sshd starts: the capability's own rule opens 22 on every network.
  "Get-NetFirewallRule -Name OpenSSH-Server-In-TCP -ErrorAction SilentlyContinue | Disable-NetFirewallRule",
  "Set-Service sshd -StartupType Automatic; Start-Service sshd",
  String.raw`New-ItemProperty -Path HKLM:\SOFTWARE\OpenSSH -Name DefaultShell -Value "$env:ProgramFiles\Git\bin\bash.exe" -PropertyType String -Force`,
  "New-NetFirewallRule -Name Lepons-SSH-LAN -DisplayName 'Lepons SSH (local network)' -Direction Inbound -Protocol TCP -LocalPort 22 -RemoteAddress LocalSubnet -Action Allow -Profile Private,Domain",
];

/** ufw has no "local subnet": the private address ranges stand for it. */
export const UFW_LAN = "for net in 192.168.0.0/16 172.16.0.0/12 10.0.0.0/8; do sudo ufw allow from $net to any port 22 proto tcp; done; sudo ufw delete allow ssh; sudo ufw delete allow OpenSSH";

/** firewalld: ssh from the private ranges, then out of the zone that takes every address. */
export const FIREWALLD_LAN =
  "for net in 192.168.0.0/16 172.16.0.0/12 10.0.0.0/8; do sudo firewall-cmd --permanent --add-rich-rule=\"rule family=ipv4 source address=$net service name=ssh accept\"; done; " +
  "sudo firewall-cmd --permanent --remove-service=ssh; sudo firewall-cmd --reload";

/** Turning on the SSH server, per OS -- the step every new remote PC needs. */
function sshServer(): HTMLElement {
  const box = document.createElement("div");
  const head = document.createElement("div");
  head.className = "guideSub";
  head.textContent = t("guide.sshServerHead");
  const mac = document.createElement("div");
  mac.className = "guideWhere";
  mac.textContent = t("guide.sshServer.mac");
  box.append(
    head,
    mac,
    command("sudo systemctl enable --now ssh", t("guide.sshServer.linux")),
    command(UFW_LAN, t("guide.sshServer.linuxUfw")),
    command(WINDOWS_SSH_SERVER.join("\n"), t("guide.sshServer.windows")),
  );
  return box;
}

function pane(): HTMLElement {
  const element = section("pane", 3, t("guide.paneHead"));
  element.append(bullets(["guide.pane.git", "guide.pane.web", "guide.pane.drive", "guide.pane.limit"]));
  return element;
}

function phone(actions: GuideActions): HTMLElement {
  // On macOS the phone icon sits in the title bar's right end, not the rail head (main.ts).
  const element = section("phone", 4, t("guide.phoneHead"), t(window.cockpit.trafficLights ? "guide.phoneIntroMac" : "guide.phoneIntro"));
  const open = document.createElement("button");
  open.type = "button";
  open.className = "guideButton";
  open.textContent = t("guide.phoneOpen");
  open.addEventListener("click", () => actions.openPhone());
  element.append(open);
  return element;
}

function pet(): HTMLElement {
  return section("pet", 5, t("guide.petHead"), t("guide.petIntro"));
}

/** Windows only, as its settings section is (settings-tabs.ts). */
function desktop(): HTMLElement {
  return section("desktop", 6, t("guide.desktopHead"), t("guide.desktopIntro"));
}

function caveats(): HTMLElement {
  const element = section("notes", windows ? 7 : 6, t("guide.caveatsHead"));
  element.append(bullets(["guide.caveat.root", "guide.caveat.tmux", "guide.caveat.grant", "guide.caveat.agentData"]));
  return element;
}
