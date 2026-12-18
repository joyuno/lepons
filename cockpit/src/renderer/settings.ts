import type { t as translate } from "../i18n/i18n.ts";
import { formatDate } from "../i18n/i18n.ts";
import type { PcState } from "../shared/status.ts";
import type { AgentAccount, DesktopState, LlmSaved, PhoneSettingsView, SettingsAction, SettingsInfo } from "../shared/ipc.ts";
import type { TokenStats } from "../agent/token-stats.ts";
import type { Usage } from "../agent/usage.ts";
import { compactTokens, modelLabel, modelStacks, modelTotals, NAMED_MODELS, tokenDates, tokenTotals, usdCeiling, usdDays, usdText, usdTick } from "./token-totals.ts";
import { agentKinds, agents, type AgentKind } from "../agent/agents.ts";
import { accountAction } from "../agent/install.ts";
import { AUTO_MINUTES, autoAnswerWait, autoMinutes } from "../phone/auto-answer.ts";
import { AWAY_CLOSE } from "../main/away-close.ts";
import type { SetupStep } from "./phone-setup.ts";
import { relayRow, relayStopped } from "./relay-state.ts";
import { desktopSwitch, FONT_FAMILIES, FONT_SIZE, SETTINGS_GROUPS, settingsTabs, tabSections, type SettingsSection, type SettingsTab, type ThemeChoice } from "./settings-tabs.ts";
import { isLlmPlatform, LLM_PLATFORMS, type LlmPlatform } from "../agent/local-llm.ts";
import type { LlmKey } from "../main/llm-keys.ts";
import { agentLogos, platformLogos } from "./agent-logos.ts";
import { accountsToSkip, DEFAULT_LOGIN, firstReady, fullUntil, isLoginAccount, LOGIN_AGENTS, moveAccount, readingsSince, TOKEN_KIND, tokenDaysLeft, type AccountAgent, type ClaudeAccounts } from "../agent/claude-accounts.ts";
import { buttons, line } from "./automation.ts";
import { lucideIcon } from "./lucide.ts";
import { FIREWALLD_LAN, UFW_LAN, WINDOWS_SSH_SERVER } from "./guide.ts";

/**
 * The settings window: one tab per setting down the left, that setting on
 * the right. No save button -- every change applies at once. What only main
 * can do goes over settingsAction; the rest is handed in by main.ts.
 */
interface SettingsDeps {
  t: typeof translate;
  useLocale(id: string): void;
  locales: Array<{ id: string; label: string }>;
  currentLocale(): string;
  themeChoice(): ThemeChoice;
  setThemeChoice(choice: ThemeChoice): void;
  /** How many open sessions of that AI run on another account than `top`. */
  offTop(agent: AccountAgent, top: string): number;
  /** Moves them onto `top`, the same conversation going on: now, or once a working one's turn is over. */
  moveAllToTop(agent: AccountAgent, top: string): { now: number; later: number };
  /** Claude, Codex and OpenCode sessions open as a chat over their terminal, unless switched by hand in the pane. */
  chatView(): boolean;
  setChatView(on: boolean): void;
  /** Terminal and file view font; family "" is the default stack. */
  codeFont(): { size: number; family: string };
  setCodeFont(font: { size: number; family: string }): void;
  startTour(): void;
  showPet(on: boolean): void;
  restoreAlways(): boolean;
  setRestoreAlways(on: boolean): void;
  /** The PCs the AI accounts tab can sign in on, with their rail lamp; this PC first. */
  pcs(): Array<{ id: string; label: string; kind: "local" | "ssh"; windows?: boolean; state: PcState }>;
  /** `note` goes before the toast that says what happened to the line. */
  runInTerminal(nodeId: string, line: string, note?: string): void;
  toast(text: string): void;
  /** The remote PCs, with what their rail lamp says and, failed, why in words. */
  remotes(): Array<{ id: string; label: string; address: string; state: PcState; windows: boolean; reason?: string }>;
  reconnectPc(id: string): void;
  /** Takes a PC off the list the way the rail does, asking first. */
  removePc(id: string): void;
  /** The rail's rename dialog, for a PC's name or its address. */
  renamePc(id: string): void;
  editAddress(id: string): void;
  /** The rail's ＋ PC 추가. */
  addPc(): void;
  /** Shows the custom-pet guide (docs/pet-guide.md) in the app. */
  openPetGuide(): void;
  /** What main last said about the phone; absent before its first answer. */
  phone(): PhoneSettingsView | undefined;
  /** The pairing dialog, asking first when a phone is paired already. */
  pairPhone(): void;
  /** Asks, then forgets the paired phone. */
  unpairPhone(): void;
  /** Where the phone's first connection has got to; "done" once it is set up. */
  phoneSetupStep(): SetupStep;
  /** That walk from there, or one change of a phone that is set up. */
  phoneSetup(what: "walk" | "password" | "key" | "renew"): void;
  /** The Authenticator step alone, waited out: true once it is set up. */
  setupTwoFactor(): Promise<boolean>;
  /** Phone access on or off, as the phone window's checkbox does. */
  setPhoneAllowed(on: boolean): void;
}

const cockpit = window.cockpit;
const dialog = document.getElementById("settingsDialog") as HTMLDialogElement;
const nav = document.getElementById("settingsNav") as HTMLElement;
const panel = document.getElementById("settingsPanel") as HTMLElement;
let deps: SettingsDeps | undefined;
let info: SettingsInfo | undefined;
/** The tab shown; absent: the first one, which is where every opening starts. */
let current: SettingsTab | undefined;
/** The PC the AI accounts tab shows; absent: this PC. */
let accountsPc: string | undefined;
/** What the AI accounts tab found per PC, kept until 다시 확인 or the window closes: lamps redraw it often. */
const checked = new Map<string, Promise<AgentAccount[]>>();
/** Each PC's last answer to that check: drawn at once while the next is asked, so the panel keeps its height. */
const checkedSeen = new Map<string, AgentAccount[]>();
/** Each AI's accounts and the keys as last read (accountsPanel): drawn at once on the next draw. */
const accountsSeen = new Map<AccountAgent, [ClaudeAccounts, LlmSaved]>();
/** Claude's readings per account, as last read here: an account full by its own is skipped as main skips it. */
let readingsSeen: Usage["claudeByAccount"];
/**
 * Per AI, an order dragged or arrowed into place and not yet applied: shown, but nothing uses it -- new sessions,
 * a limit's next account, open sessions -- until 적용. Closing the window lets it go.
 */
const drafts = new Map<AccountAgent, string[]>();
/** Per AI, the line saying working sessions move once their turn is over (accountsPanel's button). */
const movingLater = new Map<AccountAgent, string>();
/** 내 API 키 as last read, for the same reason. */
let keysSeen: [LlmSaved, PhoneSettingsView] | undefined;
/** The remote PC rows opened to show their details; kept across redraws. */
const openRemotes = new Set<string>();
let tokens: TokenStats | undefined;
let tokensLoading = false;
let tokensFailed = false;
let tokenRequest = 0;
let tokenProject = "";
/** 데스크톱 조작's state as main last told it; asked when first drawn. */
let desktopNow: DesktopState | undefined;
/**
 * Its row: the state and a switch, made once and changed in place on each state, so a download's progress redraws
 * neither the tab nor the switch (which keeps the focus and the panel its scroll).
 */
const desktopText = document.createElement("span");
const desktopToggle = document.createElement("button");
desktopToggle.type = "button";
desktopToggle.className = "setSwitch";
desktopToggle.setAttribute("role", "switch");
desktopToggle.dataset.focus = "desktopSwitch";
desktopToggle.addEventListener("click", () => void cockpit.desktopSet(desktopNow?.kind !== "on").catch(() => undefined));
const desktopBox = document.createElement("div");
desktopBox.className = "setAccount";
desktopBox.append(desktopText, desktopToggle);
function drawDesktop(): void {
  if (!deps) return;
  const { t } = deps;
  const state = desktopNow;
  const text = !state ? "" : state.kind === "installing" ? t("desktop.installing", { percent: Math.floor(state.fraction * 100) })
    // A download that failed checked nothing: said as such, not as a failed check.
    // ponytail: borrows the file view's words until desktop.* gets its own download line.
    : state.kind === "failed" ? (state.error === "download" ? t("files.downloadFailed", { detail: "Cua Driver" }) : t("desktop.failed", { reason: state.error }))
    : t(`desktop.${state.kind}`);
  const { checked, disabled } = desktopSwitch(state);
  desktopText.textContent = text;
  desktopToggle.setAttribute("aria-checked", String(checked));
  desktopToggle.setAttribute("aria-label", t("settings.tab.desktop"));
  desktopToggle.disabled = disabled;
}
cockpit.onDesktopState((state) => {
  desktopNow = state;
  drawDesktop();
});
/** Closes the ⋯ menu that is open, if one is. */
let closeMenu: (() => void) | undefined;
// A click anywhere but the menu and its own button closes it.
document.addEventListener("pointerdown", (event) => {
  if (closeMenu && !(event.target as Element).closest(".setMore")) closeMenu();
}, true);

// Esc closes it natively; the dialog box is filled edge to edge, so a click
// whose target is the dialog itself landed on the backdrop.
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});
dialog.addEventListener("close", () => {
  current = undefined;
  checked.clear();
  // An order moved but not applied is let go with the window.
  drafts.clear();
  tokens = undefined;
  tokensLoading = false;
  tokensFailed = false;
  tokenProject = "";
  tokenRequest++;
});

export function initSettings(given: SettingsDeps): void {
  deps = given;
}

export function openSettings(tab?: SettingsTab): void {
  if (tab) current = tab;
  void cockpit.settingsInfo().then((got) => {
    info = got;
    render();
    if (!dialog.open) dialog.showModal();
  });
}

/** Redraws the tabs that show remote PCs' lamps, if one is shown, as they change -- not under an open menu. */
export function remotesChanged(): void {
  if (!dialog.open || (current !== "remotes" && current !== "agents")) return;
  // The rail redraws on nearly everything (a session working, a usage line); each panel redraw cut a scroll
  // short. Only a change in the PCs it shows draws it again.
  if (JSON.stringify(deps?.remotes()) === remotesDrawn) return;
  if (closeMenu || typing()) heldRedraw = true;
  else render();
}
/** A session's account changed: the AI 계정 tab's "열린 세션 N개" button and note follow, if it is the one shown. */
export function accountsChanged(): void {
  if (!dialog.open || current !== "agents") return;
  if (closeMenu || typing()) heldRedraw = true;
  else render();
}
/** A lamp changed under an open menu, or while a field was typed in; drawn when the menu closes or the field is left. */
let heldRedraw = false;
/** A text field in the panel has the focus: drawing the panel again would take what is typed there. */
const typing = (): boolean => {
  const active = document.activeElement;
  return active instanceof HTMLInputElement && active.type !== "checkbox" && active.type !== "radio" && panel.contains(active);
};
panel.addEventListener("focusout", () => {
  // After the focus has moved: to another field, it waits on.
  setTimeout(() => {
    if (heldRedraw && !closeMenu && !typing()) {
      heldRedraw = false;
      render();
    }
  });
});

/** The phone tab follows the relay link -- not while its server field is being typed in. */
export function phoneChanged(): void {
  if (!dialog.open || current !== "phone" || closeMenu) return;
  if ((document.activeElement as HTMLElement | null)?.dataset.focus === "relayServer") return;
  render();
}

/** Draws the window again from what main knows now, if it is open. */
export function refreshSettings(): void {
  if (dialog.open) openSettings();
}

/** The tab render() last drew. */
let lastShown: SettingsTab | undefined;
/** The PCs as render() last drew them, so a rail redraw that changed none of them leaves the panel be. */
let remotesDrawn = "";

function render(): void {
  if (!deps || !info) return;
  const { t } = deps;
  remotesDrawn = JSON.stringify(deps.remotes());
  const tabs = settingsTabs();
  if (!current || !tabs.includes(current)) current = tabs[0]!;
  const shown = current;
  // Whatever menu was open goes with the panel it was in.
  closeMenu = undefined;
  nav.replaceChildren(...SETTINGS_GROUPS.flatMap(({ group, tabs: inGroup }) => {
    const heading = document.createElement("p");
    heading.className = "setGroup";
    heading.textContent = t(`settings.group.${group}`);
    return [heading, ...inGroup.map((tab) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = t(`settings.tab.${tab}`);
      button.classList.toggle("active", tab === shown);
      if (tab === shown) button.setAttribute("aria-current", "page");
      button.addEventListener("click", () => {
        current = tab;
        render();
      });
      return button;
    })];
  }));
  const title = document.createElement("h3");
  title.textContent = t(`settings.tab.${shown}`);
  // Lamps redraw the panel often; a control the focus was on keeps it. It is not scrolled to, or a lamp's
  // redraw would jump the panel to it while the person works further down.
  const focused = (document.activeElement as HTMLElement | null)?.dataset.focus;
  const sections = tabSections(shown, info.platform);
  // One setting reads as before; several each get a heading and what they are for.
  const body = sections.length === 1 ? [subLine(t(`settings.${sections[0]}.sub`)), ...panels[sections[0]!](deps, info)]
    : sections.map((section) => {
      const box = document.createElement("section");
      box.className = "setSection";
      // The tab's own setting needs no second heading of the same name.
      if (section !== shown) {
        const heading = document.createElement("h4");
        heading.textContent = t(`settings.tab.${section}`);
        box.append(withIcon(heading, section));
      }
      box.append(subLine(t(`settings.${section}.sub`)), ...panels[section](deps!, info!));
      return box;
    });
  // Drawn again in place (a click's change), it stays scrolled where it was; another tab starts at the top.
  const top = shown === lastShown ? panel.scrollTop : 0;
  lastShown = shown;
  panel.replaceChildren(withIcon(title, shown), ...body);
  if (focused) panel.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  panel.scrollTop = top;
}

/**
 * Grey stand-ins shaped like what is coming (account rows, or a chart and its rows), while main is asked: the panel
 * keeps about its height, so the scroll does not jump when the answer lands. Screen readers hear the words.
 */
function skeleton(said: string, rows: number, chart = false): HTMLElement {
  const box = document.createElement("div");
  box.setAttribute("role", "status");
  box.setAttribute("aria-busy", "true");
  box.setAttribute("aria-label", said);
  const bar = (className = "skelBar") => {
    const span = document.createElement("span");
    span.className = className;
    return span;
  };
  if (chart) {
    const plot = document.createElement("div");
    plot.className = "setChart setSkel";
    plot.append(bar("skelBar skelPlot"));
    box.append(plot);
  }
  for (let i = 0; i < rows; i++) {
    const row = document.createElement("div");
    row.className = "setAccount setSkel";
    row.append(bar(), bar("skelBar skelShort"));
    box.append(row);
  }
  return box;
}

/** A heading, and its section's refresh at the line's right end if it has one. The tab's own section's is on the title. */
function withIcon(heading: HTMLElement, section: SettingsSection | SettingsTab): HTMLElement {
  const icon = headIcons[section]?.(deps!);
  if (!icon) return heading;
  const row = document.createElement("div");
  row.className = "setHead";
  row.append(heading, icon);
  return row;
}

/** 다시 확인 as a borderless icon button; its words are its name and tip. */
function refreshButton(label: string, focus: string, click: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "setRefresh";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.dataset.focus = focus;
  button.append(lucideIcon("rotateCw"));
  button.addEventListener("click", click);
  return button;
}

/** An on/off setting as a card: its words, then the remote PC rows' switch at the right end. */
function switchRow(label: string, on: boolean, focus: string, flip: () => void): HTMLElement {
  const row = document.createElement("div");
  row.className = "setAccount";
  const name = document.createElement("span");
  name.textContent = label;
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "setSwitch";
  toggle.dataset.focus = focus;
  toggle.setAttribute("role", "switch");
  toggle.setAttribute("aria-checked", String(on));
  toggle.setAttribute("aria-label", label);
  toggle.addEventListener("click", flip);
  row.append(name, toggle);
  return row;
}

/** What a setting is for, under its heading. */
function subLine(text: string): HTMLParagraphElement {
  const p = line(text);
  p.className = "sub";
  return p;
}

function radio(group: string, label: string, checked: boolean, pick: () => void): HTMLLabelElement {
  const row = document.createElement("label");
  const input = document.createElement("input");
  input.type = "radio";
  input.name = group;
  input.checked = checked;
  input.addEventListener("change", pick);
  row.append(input, label);
  return row;
}

/** One agent: its name, a state badge and the one button that moves it forward. */
function accountRow({ t, runInTerminal }: SettingsDeps, info: SettingsInfo, pc: ReturnType<SettingsDeps["pcs"]>[number], account: AgentAccount): HTMLElement {
  const spec = agents[account.kind];
  const row = document.createElement("div");
  row.className = "setAccount";
  const name = document.createElement("strong");
  name.textContent = spec.label;
  if (account.version) name.title = account.version;
  const [state, tone] = account.unknown ? ["unknown", ""]
    : account.version === undefined ? ["missing", "bad"]
    : account.signedIn === true ? ["signedIn", "good"]
    : account.signedIn === false ? ["signedOut", "bad"]
    : ["installed", "good"];
  const badge = document.createElement("span");
  badge.className = `setBadge ${tone}`;
  badge.textContent = t(`settings.agents.${state}`);
  row.append(name, badge);
  const next = accountAction(account, pc, info.platform);
  if (next) {
    row.append(buttons([t(`settings.agents.${next.action}`), () => {
      // Antigravity signs in inside its own screen, which only a terminal shows.
      if (next.action === "login" && pc.kind === "ssh" && account.kind !== "agy") return void signIn(pc.id, account.kind, next.line);
      dialog.close();
      runInTerminal(pc.id, next.line);
    }]));
  }
  if (pc.kind === "ssh" && spec.remoteLoginCommand && next?.action === "login") {
    const note = document.createElement("p");
    note.className = "setNote";
    note.textContent = t(`settings.agents.${account.kind}Remote`);
    row.append(note);
  }
  return row;
}

const login = document.getElementById("loginDialog") as HTMLDialogElement;
const loginText = document.getElementById("loginText") as HTMLParagraphElement;
const loginCodeRow = document.getElementById("loginCodeRow") as HTMLDivElement;
const loginCode = document.getElementById("loginCode") as HTMLOutputElement;
const loginInput = document.getElementById("loginInput") as HTMLInputElement;
const loginOk = document.getElementById("loginOk") as HTMLButtonElement;
/** Bumped by every sign-in and every cancel, so an answer for an older one is dropped. */
let loginRun = 0;
// Cancel, Esc or 터미널에서 하기 end the hidden sign-in; the flow's own close says "ended".
login.addEventListener("close", () => {
  if (login.returnValue === "ended") return;
  loginRun++;
  cockpit.agentLoginInput(null);
});
document.getElementById("loginCancel")!.addEventListener("click", () => login.close());
document.getElementById("loginCopy")!.addEventListener("click", (event) => {
  cockpit.writeClipboard(loginCode.value);
  (event.currentTarget as HTMLButtonElement).textContent = deps?.t("settings.login.copied") ?? "";
});
document.getElementById("loginForm")!.addEventListener("submit", (event) => {
  event.preventDefault();
  if (loginInput.value.trim() === "" || loginInput.hidden) return;
  cockpit.agentLoginInput(loginInput.value);
  loginInput.hidden = loginOk.hidden = true;
  loginText.textContent = deps?.t("settings.agents.checking") ?? "";
});

/**
 * A remote PC's sign-in, run by main out of sight: the address opens in the
 * browser by itself, and this dialog carries what goes back and forth --
 * Codex's code to type there, Claude's code to paste here. When main cannot
 * get that far, the line is typed into the PC's terminal as it always was.
 */
async function signIn(pcId: string, kind: AgentKind, line: string): Promise<void> {
  if (!deps) return;
  const { t, runInTerminal, toast } = deps;
  const run = ++loginRun;
  const end = () => login.close("ended");
  const toTerminal = (note?: string) => {
    end();
    dialog.close();
    runInTerminal(pcId, line, note);
  };
  document.getElementById("loginTitle")!.textContent = t("settings.login.title", { agent: agents[kind].label });
  loginText.textContent = t("settings.login.waiting");
  loginCodeRow.hidden = loginInput.hidden = loginOk.hidden = true;
  loginInput.value = "";
  loginInput.maxLength = 2048;
  document.getElementById("loginCopy")!.textContent = t("settings.login.copy");
  document.getElementById("loginTerminal")!.onclick = () => {
    loginRun++;
    cockpit.agentLoginInput(null);
    toTerminal();
  };
  login.returnValue = "";
  login.showModal();
  const start = await cockpit.agentLogin(pcId, kind).catch(() => ({ fallback: true as const }));
  if (run !== loginRun) return;
  if ("fallback" in start) return toTerminal(t("settings.login.fallback"));
  if ("url" in start) {
    if (start.code) {
      loginCode.value = start.code;
      loginCodeRow.hidden = false;
      loginText.textContent = t("settings.login.code");
    } else if (kind === "claude") {
      loginInput.hidden = loginOk.hidden = false;
      loginText.textContent = t("settings.login.paste");
      loginInput.focus();
    } else {
      loginText.textContent = t("settings.login.browser");
    }
    let worked = await cockpit.agentLoginDone();
    // The code went unanswered, so it was likely refused: take another, or 터미널에서 하기.
    while (worked === "again" && run === loginRun) {
      loginInput.value = "";
      loginInput.hidden = loginOk.hidden = false;
      loginText.textContent = t("settings.login.again");
      loginInput.focus();
      worked = await cockpit.agentLoginDone();
    }
    if (run !== loginRun) return;
    if (!worked) return toTerminal(t("settings.login.fallback"));
  }
  end();
  toast(t("settings.login.done"));
  checked.delete(pcId);
  render();
}

/** A ⋯ button and its small menu; an item may be the red one. */
function moreMenu(label: string, items: Array<[label: string, click: () => void, danger?: boolean]>, focus: string): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "setMore";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "setIcon";
  button.textContent = "⋯";
  button.title = label;
  button.dataset.focus = focus;
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  const menu = document.createElement("div");
  menu.className = "setMenu";
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  const close = () => {
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    closeMenu = undefined;
    if (heldRedraw) {
      heldRedraw = false;
      render();
    }
  };
  for (const [text, click, danger] of items) {
    const item = document.createElement("button");
    item.type = "button";
    item.setAttribute("role", "menuitem");
    item.textContent = text;
    item.classList.toggle("danger", danger === true);
    item.addEventListener("click", () => {
      close();
      click();
    });
    menu.append(item);
  }
  // Esc closes the menu, not the settings window under it.
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
    button.focus();
  });
  button.addEventListener("click", () => {
    if (!menu.hidden) return close();
    closeMenu?.();
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    closeMenu = close;
    (menu.firstElementChild as HTMLElement).focus();
  });
  // Tabbing out of the menu closes it, as a click outside does.
  wrap.addEventListener("focusout", (event) => {
    if (!menu.hidden && !wrap.contains(event.relatedTarget as Node | null)) close();
  });
  wrap.append(button, menu);
  return wrap;
}

/** One remote PC: lamp, name and address, a connect switch and ⋯; a click opens its details. */
function remoteRow(deps: SettingsDeps, pc: ReturnType<SettingsDeps["remotes"]>[number]): HTMLElement {
  const { t, reconnectPc, removePc, renamePc, editAddress } = deps;
  const row = document.createElement("div");
  row.className = "setAccount setRemote";
  const open = openRemotes.has(pc.id);
  const main = document.createElement("button");
  main.type = "button";
  main.className = "setRemoteMain";
  main.dataset.focus = `open:${pc.id}`;
  main.setAttribute("aria-expanded", String(open));
  const lamp = document.createElement("span");
  lamp.className = `lamp ${LAMPS[pc.state]}`;
  lamp.title = t(`phone.pc.${pc.state}`);
  const name = document.createElement("strong");
  name.textContent = pc.label;
  const address = document.createElement("span");
  address.className = "setMuted";
  address.textContent = pc.address;
  main.append(lamp, name, address);
  main.addEventListener("click", () => {
    if (open) openRemotes.delete(pc.id);
    else openRemotes.add(pc.id);
    render();
  });
  row.append(main);
  if (pc.state === "connecting") {
    const spin = document.createElement("span");
    spin.className = "setSpinner";
    spin.title = t("phone.pc.connecting");
    row.append(spin);
  }
  // Drawn from the lamp, never flipped here: a disconnect that asks first and
  // is cancelled leaves it on, and the lamp's next change redraws it.
  const on = pc.state === "live" || pc.state === "connecting";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "setSwitch";
  toggle.dataset.focus = `switch:${pc.id}`;
  toggle.setAttribute("role", "switch");
  toggle.setAttribute("aria-checked", String(on));
  toggle.setAttribute("aria-label", t("settings.remotes.toggle", { machine: pc.label }));
  // Read the lamp now, not when drawn: it may have changed since.
  toggle.addEventListener("click", () => {
    const now = deps.remotes().find((candidate) => candidate.id === pc.id)?.state;
    if (now === "live" || now === "connecting") cockpit.settingsAction("disconnectPc", pc.id);
    else reconnectPc(pc.id);
  });
  row.append(toggle, moreMenu(t("settings.remotes.more"), [
    [t("rail.renamePc"), () => renamePc(pc.id)],
    [t("settings.remotes.editAddress"), () => editAddress(pc.id)],
    [t("settings.remotes.remove"), () => removePc(pc.id), true],
  ], `more:${pc.id}`));
  if (pc.state === "failed" && pc.reason) {
    const why = document.createElement("p");
    why.className = "setNote bad";
    why.textContent = pc.reason;
    row.append(why);
  }
  if (!open) return row;
  const details = document.createElement("div");
  details.className = "setNote";
  // Only Windows is ever detected; any other PC is not known to be anything.
  if (pc.windows) details.append(line(t("settings.about.os", { os: "Windows" })));
  // What the AI accounts tab already found; asking here would open a connection.
  const ais = line("");
  ais.hidden = true;
  details.append(ais);
  void checked.get(pc.id)?.then((accounts) => {
    const names = accounts.filter((account) => account.version !== undefined).map((account) => agents[account.kind].label);
    ais.textContent = t("settings.remotes.ais", { list: names.join(", ") });
    ais.hidden = names.length === 0;
  });
  const link = document.createElement("button");
  link.type = "button";
  link.className = "setLink";
  link.textContent = t("settings.remotes.viewAccounts");
  link.addEventListener("click", () => {
    accountsPc = pc.id;
    current = "agents";
    render();
  });
  details.append(link);
  row.append(details);
  return row;
}

/** A key in 내 API 키: its platform's mark, name and last four, how many connections use it, and a two-step remove. */
function keyRow(t: typeof translate, key: LlmKey, used: number, open: boolean): HTMLElement {
  const row = document.createElement("div");
  row.className = "setAccount";
  const logo = document.createElement("span");
  logo.className = "setKeyLogo";
  logo.innerHTML = platformLogos[key.platform];
  const name = document.createElement("strong");
  name.textContent = key.label;
  const hint = document.createElement("span");
  hint.className = "setMuted";
  hint.textContent = `${keyKindLabel(t, key.platform)} · ${key.hint}`;
  const badge = document.createElement("span");
  badge.className = "setBadge";
  badge.textContent = t("keys.used", { n: used });
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "setLink";
  remove.dataset.focus = `key:${key.id}`;
  remove.textContent = t("keys.remove");
  // Asked here, not in a box: a second click within the row is the confirmation.
  let armed = false;
  remove.addEventListener("click", () => {
    if (!armed) {
      armed = true;
      remove.textContent = used > 0 ? t("keys.removeSureUsed", { n: used }) : t("keys.removeSure");
      return;
    }
    void cockpit.llmKeyRemove(key.id).then(() => render());
  });
  row.append(logo, name, hint, badge);
  if (key.sealed) {
    const sealed = document.createElement("span");
    sealed.className = "setBadge";
    sealed.textContent = t("keys.sealed");
    sealed.title = t("keys.sealedWhy");
    row.append(sealed);
  } else if (open) {
    // The key itself, asked of main each time: it says no once the 30 minutes are up.
    const eye = document.createElement("button");
    eye.type = "button";
    eye.className = "setEye";
    eye.dataset.focus = `eye:${key.id}`;
    eye.setAttribute("aria-pressed", "false");
    eye.setAttribute("aria-label", t("keys.show"));
    eye.title = t("keys.show");
    eye.innerHTML = EYE;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "setLink";
    copy.textContent = t("keys.copy");
    copy.hidden = true;
    eye.addEventListener("click", () => {
      if (eye.getAttribute("aria-pressed") === "true") {
        eye.setAttribute("aria-pressed", "false");
        hint.textContent = shown;
        hint.classList.remove("setKeyFull");
        copy.hidden = true;
        return;
      }
      void cockpit.llmKeyReveal(key.id).then((full) => {
        if (full === "locked") return render();
        eye.setAttribute("aria-pressed", "true");
        hint.textContent = full;
        hint.classList.add("setKeyFull");
        copy.hidden = false;
        copy.onclick = () => {
          cockpit.writeClipboard(full);
          copy.textContent = t("keys.copied");
        };
      });
    });
    const shown = hint.textContent;
    row.append(eye, copy);
  }
  row.append(remove);
  return row;
}

/** The kind the next drawn key form starts on: Claude, when the AI 계정 guide sent the person here. */
let keyFormPlatform: LlmKey["platform"] | undefined;

/**
 * Claude's accounts, in the order a limit hit moves through them (agent/claude-accounts.ts): the PC's own login and
 * each token in 내 API 키, moved up or down; the switch that moves on by itself; and how to make a token.
 */
/**
 * An AI's accounts, in the order a limit moves through them: each can be renamed; Claude's tokens come from 내 API 키,
 * and either AI can add logins of its own, each signed in on a PC the first time a session there starts with it.
 */
function accountsPanel(deps: SettingsDeps, agent: AccountAgent): HTMLElement[] {
  const { t, pcs, runInTerminal } = deps;
  const list = document.createElement("div");
  const short = agents[agent].short;
  let guide: HTMLDetailsElement | undefined;
  let drawn = false;
  // This list only, from what main says now: the rest of the window stays where it is.
  // This PC's usage files read too (another PC's kept as last read): right after launch no session has read them yet.
  const redraw = () => void Promise.all([cockpit.claudeAccounts(agent), cockpit.llmList(), agent === "claude" ? cockpit.usage("local").catch(() => undefined) : undefined]).then(([accounts, saved, usage]) => {
    if (usage) readingsSeen = usage.claudeByAccount;
    accountsSeen.set(agent, [accounts, saved]);
    fill(accounts, saved, true);
  });
  // Seen on the click, saved after: the list moves at once, and is read again once main has it.
  const save = (change: Partial<ClaudeAccounts>) => {
    const seen = accountsSeen.get(agent);
    if (seen) {
      const shown: [ClaudeAccounts, LlmSaved] = [{ ...seen[0], ...change }, seen[1]];
      accountsSeen.set(agent, shown);
      fill(...shown);
    }
    void cockpit.claudeAccountsSet(change, agent).then(redraw);
  };
  // Moved on screen only: kept as a draft, unless it is back to the saved order.
  const setDraft = (next: string[]) => {
    const seen = accountsSeen.get(agent);
    if (!seen) return;
    if (next.join(" ") === seen[0].order.join(" ")) drafts.delete(agent);
    else drafts.set(agent, next);
    fill(...seen);
  };
  const fill = (accounts: ClaudeAccounts, saved: LlmSaved, fresh = false): void => {
    // A draft still naming what there is (an account removed since is dropped, one added since goes last).
    const kept = drafts.get(agent)?.filter((id) => accounts.order.includes(id));
    const draft = kept ? [...kept, ...accounts.order.filter((id) => !kept.includes(id))] : undefined;
    const drafted = draft && draft.join(" ") !== accounts.order.join(" ") ? draft : undefined;
    const order = drafted ?? accounts.order;
    const now = Date.now();
    const nameOf = (id: string) => accounts.names?.[id] ?? saved.keys.find((one) => one.id === id)?.label
      ?? (id === DEFAULT_LOGIN ? t("accounts.default") : isLoginAccount(id) ? t("accounts.login") : short);
    const rows = order.map((id, at) => {
      const key = saved.keys.find((one) => one.id === id);
      const row = document.createElement("div");
      row.className = "setAccount setClaude";
      row.dataset.id = id;
      const place = document.createElement("span");
      place.className = "setOrder";
      place.textContent = String(at + 1);
      const logo = document.createElement("span");
      logo.className = "setKeyLogo";
      logo.innerHTML = agentLogos[agent];
      const name = document.createElement("strong");
      name.textContent = nameOf(id);
      const hint = document.createElement("span");
      hint.className = "setMuted";
      hint.textContent = id === DEFAULT_LOGIN ? t("accounts.defaultHint", { agent: short }) : isLoginAccount(id) ? t("accounts.loginHint") : `${key ? keyKindLabel(t, key.platform) : ""} · ${key?.hint ?? ""}`;
      // A token near its year's end, or past it; an account at its limit, until when.
      const badges: HTMLElement[] = [];
      // Claude's setup-token lasts a year; a Cursor API key until revoked.
      const days = key?.platform === "claude" ? tokenDaysLeft(key.added, now) : Infinity;
      if (days <= 30) badges.push(badge(t(days <= 0 ? "accounts.expired" : "accounts.expiresIn", { days: String(days) }), "bad"));
      if (accounts.signedIn?.includes(id)) badges.push(badge(t("accounts.signedInHere"), "good"));
      const until = accounts.spent?.[id];
      // Full by its own reading, with no mark: shown the same, but there is no mark to take off.
      const shownUntil = until && until > now ? until : agent === "claude" ? fullUntil(readingsSince(readingsSeen, accounts.back)?.[id], now) : undefined;
      if (shownUntil) badges.push(badge(t("accounts.spentUntil", { time: formatDate(shownUntil, { weekday: "short", hour: "numeric", minute: "2-digit" }) }), "warn"));
      const button = (glyph: string | HTMLElement, label: string, focus: string, act: () => void, off = false) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "setEye";
        b.append(glyph);
        b.title = label;
        b.dataset.focus = `${agent}:${focus}:${id}`;   // unique in the panel: two AIs can hold the same key's id
        b.setAttribute("aria-label", `${name.textContent} ${label}`);
        b.disabled = off;
        b.addEventListener("click", act);
        return b;
      };
      // The name edited in place: Enter keeps it, Esc leaves it as it was; left blank, the default wording comes back.
      const rename = button(lucideIcon("pencil"), t("accounts.rename"), "rename", () => {
        const field = document.createElement("input");
        field.type = "text";
        field.maxLength = 40;
        field.value = accounts.names?.[id] ?? key?.label ?? "";
        field.placeholder = nameOf(id);
        field.setAttribute("aria-label", t("accounts.rename"));
        field.className = "setRename";
        let finished = false;
        const done = (keep: boolean) => {
          if (finished) return;
          finished = true;
          if (keep) void cockpit.accountRename(agent, id, field.value).then(redraw);
          else redraw();
        };
        field.addEventListener("keydown", (event) => {
          if (event.key === "Enter") done(true);
          if (event.key === "Escape") {
            event.preventDefault();
            done(false);
          }
        });
        field.addEventListener("blur", () => done(true), { once: true });
        name.replaceWith(field);
        field.focus();
        field.select();
      });
      // Each PC's own login is taken out of the order, not removed: it stays signed in on its PC, and comes back below.
      const remove = isLoginAccount(id)
        ? [button("×", t("accounts.remove"), "remove", () => void cockpit.accountRemove(agent, id).then(redraw))]
        : id === DEFAULT_LOGIN && order.length > 1
          ? [button("×", t("accounts.dropDefault"), "dropDefault", () => save({ noDefault: true, order: order.filter((one) => one !== DEFAULT_LOGIN) }))]
          : [];
      // Its limit lifted before the mark says (the plan's own reset): taken off by hand, so it is first again.
      // Shown with the badge, so an account full only by its reading can be taken off too (main notes when: "back").
      const unspend = shownUntil
        ? [button("↺", t("accounts.unspend"), "unspend", () => save({ spent: Object.fromEntries(Object.entries(accounts.spent ?? {}).filter(([one]) => one !== id)), back: { ...accounts.back, [id]: Date.now() } }))]
        : [];
      row.append(place, logo, name, hint, ...badges, ...unspend, rename,
        button("↑", t("claude.up"), "move:-1", () => setDraft(moveAccount(order, id, -1)), at === 0),
        button("↓", t("claude.down"), "move:1", () => setDraft(moveAccount(order, id, 1)), at === order.length - 1),
        ...remove);
      return row;
    });
    // A login of its own, named here; it signs in where it is first used.
    const add = document.createElement("div");
    add.className = "setKeyFields";
    const label = document.createElement("input");
    label.type = "text";
    label.maxLength = 40;
    label.placeholder = t("accounts.newName");
    label.setAttribute("aria-label", t("accounts.newName"));
    const adding = buttons([t("accounts.addLogin"), () => void cockpit.accountAdd(agent, label.value).then(redraw)]);
    label.addEventListener("keydown", (event) => {
      if (event.key === "Enter") void cockpit.accountAdd(agent, label.value).then(redraw);
    });
    add.append(label, adding);
    const how = document.createElement("p");
    how.className = "setNote";
    how.textContent = t({ claude: "accounts.loginHow", codex: "accounts.loginHowCodex", grok: "accounts.loginHowGrok", agent: "accounts.cursorHow" }[agent]);
    // The switch: the remote PCs' own, on and off at a click.
    const auto = document.createElement("div");
    auto.className = "setAccount";
    const autoName = document.createElement("strong");
    autoName.textContent = t("claude.auto");
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "setSwitch";
    toggle.dataset.focus = `${agent}Auto`;
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-checked", String(accounts.auto));
    toggle.setAttribute("aria-label", t("claude.auto"));
    toggle.disabled = order.length < 2;
    toggle.addEventListener("click", () => save({ auto: !accounts.auto }));
    auto.append(autoName, toggle);
    if (order.length < 2) {
      const why = document.createElement("p");
      why.className = "setNote";
      why.textContent = t("claude.autoOne");
      auto.append(why);
    }
    const own = document.createElement("p");
    own.className = "setNote";
    own.textContent = t("accounts.ownOnly");
    // Cursor keeps its sign-in by the home folder: its other accounts are API keys, added in 내 API 키.
    const ways = LOGIN_AGENTS.includes(agent) ? [add, how] : [how, buttons([t("accounts.addCursorKey"), () => {
      keyFormPlatform = TOKEN_KIND[agent];
      current = "llmKeys";
      render();
    }])];
    // The button pressed is drawn again: the focus goes with it (↑ follows its account up), not to the window.
    const active = document.activeElement as HTMLElement | null;
    const focus = active && list.contains(active) ? active.dataset.focus : undefined;
    // Open sessions go on with the account they started on: moved to the new top only when asked, here.
    const top = firstReady(order, accountsToSkip(agent, accounts.spent, readingsSeen, Date.now(), accounts.back));
    const off = drafted ? 0 : deps.offTop(agent, top);
    const moveAll = (agentTop: string) => {
      const moved = deps.moveAllToTop(agent, agentTop);
      if (moved.later > 0) movingLater.set(agent, t("accounts.moveLater", { n: String(moved.later) }));
    };
    // A draft: 적용 saves it, then moves the open sessions onto its top (main reads the saved order); 취소 lets it go.
    const pending = drafted ? [line(t("accounts.draftNote")), buttons(
      [t("accounts.apply"), () => {
        drafts.delete(agent);
        void cockpit.claudeAccountsSet({ order: drafted }, agent).then(() => {
          moveAll(top);
          redraw();
        });
      }],
      [t("accounts.cancelDraft"), () => {
        drafts.delete(agent);
        fill(accounts, saved);
      }],
    )] : [];
    pending.at(-1)?.querySelector("button")?.classList.add("go");
    const moveOpen = off > 0 ? [buttons([t("accounts.moveOpen", { n: String(off), account: nameOf(top) }), () => {
      moveAll(top);
      redraw();
    }])] : [];
    // Said until the window is drawn with none left to move.
    if (off === 0) movingLater.delete(agent);
    const note = document.createElement("p");
    note.className = "setNote";
    note.textContent = movingLater.get(agent) ?? "";
    const back = accounts.noDefault
      ? [buttons([t("accounts.useDefault", { agent: short }), () => save({ noDefault: false })])]
      : [];
    list.replaceChildren(...rows, ...pending, ...moveOpen, note, ...back, auto, ...ways, own);
    if (focus) list.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
    dragToOrder(list, order, setDraft, () => fill(accounts, saved));
    // Open until there is a second account; after the first draw, left as the person left it.
    if (guide && fresh && !drawn) {
      guide.open = order.length < 2;
      drawn = true;
    }
  };
  const start = () => {
    const seen = accountsSeen.get(agent);
    if (seen) fill(...seen);
    else list.append(skeleton(t("settings.agents.checking"), 2));
    redraw();
  };
  if (agent !== "claude") {
    start();
    return [list];
  }
  // How to make a token: open until there is a second account, a click away after.
  guide = document.createElement("details");
  guide.className = "setAdvanced setGuide";
  const summary = document.createElement("summary");
  summary.textContent = t("claude.guide");
  const steps = document.createElement("ol");
  steps.append(...[1, 2, 3, 4].map((n) => {
    const item = document.createElement("li");
    item.textContent = t(`claude.step${n}`);
    return item;
  }));
  const here = pcs()[0];
  const go = buttons(
    ...(here ? [[t("claude.make"), () => {
      dialog.close();
      runInTerminal(here.id, "claude setup-token");
    }] as [string, () => void]] : []),
    [t("claude.register"), () => {
      keyFormPlatform = "claude";
      current = "llmKeys";
      render();
    }],
  );
  go.querySelector("button")?.classList.add("go");
  const safe = document.createElement("p");
  safe.className = "setNote";
  safe.textContent = t("claude.safe");
  guide.append(summary, steps, go, safe);
  start();
  return [list, guide];
}

/**
 * An order's rows (.setClaude, each with data-id) dragged into place: the others slide aside as it passes, and the
 * new order is saved once, on letting go. The list's own handlers are set, not added: it is filled again often.
 */
function dragToOrder(list: HTMLElement, order: string[], saveOrder: (next: string[]) => void, putBack: () => void): void {
  let dragging: HTMLElement | undefined;
  let dropped = false;
  const rows = () => [...list.querySelectorAll<HTMLElement>(":scope > .setClaude")];
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  for (const row of rows()) {
    row.draggable = true;
    row.addEventListener("dragstart", (event) => {
      dragging = row;
      dropped = false;
      row.classList.add("dragging");
      event.dataTransfer?.setData("text/plain", row.dataset.id ?? "");
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    });
    row.addEventListener("dragend", () => {
      row.classList.remove("dragging");
      dragging = undefined;
      // Esc, or let go outside the list: nothing saved, the rows as they were.
      if (!dropped) return putBack();
      const next = rows().map((one) => one.dataset.id ?? "");
      if (next.join(" ") !== order.join(" ")) saveOrder(next);
    });
  }
  list.ondragover = (event) => {
    if (!dragging) return;
    event.preventDefault();
    const others = rows().filter((one) => one !== dragging);
    const before = others.find((one) => {
      const box = one.getBoundingClientRect();
      return event.clientY < box.top + box.height / 2;
    });
    const last = others.at(-1);
    // Already there: nothing moves, so nothing jitters.
    if (before ? dragging.nextElementSibling === before : last?.nextElementSibling === dragging) return;
    const from = new Map(rows().map((one) => [one, one.getBoundingClientRect().top]));
    if (before) list.insertBefore(dragging, before);
    else last?.after(dragging);
    rows().forEach((one, at) => {
      const place = one.querySelector(".setOrder");
      if (place) place.textContent = String(at + 1);
      const moved = (from.get(one) ?? 0) - one.getBoundingClientRect().top;
      if (one !== dragging && moved !== 0 && !still) {
        one.animate([{ transform: `translateY(${moved}px)` }, { transform: "none" }], { duration: 160, easing: "ease-out" });
      }
    });
  };
  list.ondrop = (event) => {
    if (!dragging) return;
    event.preventDefault();
    dropped = true;
  };
}

/** A small label beside an account: a token's days left, a limit until when. */
function badge(text: string, tone: "bad" | "warn" | "good"): HTMLElement {
  const span = document.createElement("span");
  span.className = `setBadge ${tone}`;
  span.textContent = text;
  return span;
}

/** What a key in 내 API 키 is for, in words. */
const keyKindLabel = (t: typeof translate, kind: LlmKey["platform"]): string =>
  kind === "server" ? t("llm.server") : kind === "other" ? t("keys.other") : kind === "claude" ? t("keys.claude") : kind === "cursor" ? t("keys.cursor") : LLM_PLATFORMS[kind].label;

/** An eye, for 키 보기. */
const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';

/** When the shown keys hide again: the panel is drawn once more then. */
let lockTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Above the keys: without the Authenticator, the way to set it up (and, once
 * it is, to the phone too); with it, a code to show the keys for 30 minutes,
 * or until when they are shown and a way to hide them now.
 */
function keyGuard(deps: SettingsDeps, totpReady: boolean, paired: boolean, until: number | undefined): HTMLElement[] {
  const { t } = deps;
  clearTimeout(lockTimer);
  // Recommended, not required: a key goes in either way, but only behind the Authenticator can it be seen again.
  if (!totpReady) {
    const why = document.createElement("p");
    why.className = "setNote";
    why.textContent = t("keys.twoFactorWhy");
    return [why, buttons([t("keys.twoFactorSetup"), () => void deps.setupTwoFactor().then(() => render())])];
  }
  const out: HTMLElement[] = [];
  if (until !== undefined) {
    const time = new Date(until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const row = document.createElement("div");
    row.className = "setSummary";
    row.append(t("keys.openUntil", { time }));
    const hide = document.createElement("button");
    hide.type = "button";
    hide.className = "setLink";
    hide.textContent = t("keys.hideNow");
    hide.addEventListener("click", () => void cockpit.llmKeyLock().then(() => render()));
    row.append(hide);
    out.push(row);
    lockTimer = setTimeout(() => {
      if (dialog.open && current === "llmKeys") render();
    }, Math.max(0, until - Date.now()) + 500);
  } else {
    const box = document.createElement("div");
    box.className = "setKeyFields";
    const code = document.createElement("input");
    code.type = "text";
    code.inputMode = "numeric";
    code.autocomplete = "one-time-code";
    code.maxLength = 7;
    code.placeholder = t("keys.codePlaceholder");
    code.setAttribute("aria-label", t("keys.codePlaceholder"));
    code.dataset.focus = "keyCode";
    const said = document.createElement("p");
    said.className = "setNote";
    const open = () => void cockpit.llmKeyUnlock(code.value).then((answer) => {
      if (typeof answer === "number") return render();
      said.textContent = t(answer === "wrong" ? "setup.codeWrong" : "keys.nototp");
      code.select();
    });
    code.addEventListener("keydown", (event) => {
      if (event.key === "Enter") open();
    });
    const go = buttons([t("keys.showAll"), open]);
    box.append(code, go);
    out.push(box, said);
  }
  // Set up for the keys, the phone is one step away: the same app's code logs it in.
  if (!paired) {
    const hint = document.createElement("p");
    hint.className = "setNote";
    hint.textContent = t("keys.phoneToo");
    const link = document.createElement("button");
    link.type = "button";
    link.className = "setLink";
    link.textContent = t("keys.phoneConnect");
    link.addEventListener("click", () => {
      dialog.close();
      deps.phoneSetup("walk");
    });
    out.push(hint, link);
  }
  return out;
}

/** Adds a key: its platform, a name, the key itself; the platform checks it before it is kept. */
function keyForm(deps: SettingsDeps): HTMLElement {
  const { t } = deps;
  const box = document.createElement("div");
  box.className = "setKeyForm";
  const head = document.createElement("p");
  head.className = "setNote";
  head.textContent = t("keys.addHead");
  let platform: LlmKey["platform"] = keyFormPlatform ?? "openrouter";
  keyFormPlatform = undefined;
  const chips = document.createElement("div");
  chips.className = "setChips";
  const choices = ["claude", "cursor", ...Object.keys(LLM_PLATFORMS), "server", "other"] as Array<LlmKey["platform"]>;
  const link = document.createElement("button");
  link.type = "button";
  link.className = "setLink";
  link.textContent = t("llm.keyLink");
  link.addEventListener("click", () => {
    if (isLlmPlatform(platform)) void cockpit.openLink("", LLM_PLATFORMS[platform].keys);
  });
  const sync = () => {
    for (const chip of chips.querySelectorAll("button")) chip.setAttribute("aria-pressed", String(chip.value === platform));
    link.hidden = !isLlmPlatform(platform);
  };
  chips.append(...choices.map((id) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.value = id;
    chip.innerHTML = platformLogos[id];
    chip.append(keyKindLabel(t, id));
    chip.addEventListener("click", () => {
      platform = id;
      sync();
    });
    return chip;
  }));
  const label = document.createElement("input");
  label.type = "text";
  label.maxLength = 40;
  label.placeholder = t("keys.label");
  label.setAttribute("aria-label", t("keys.label"));
  const secret = document.createElement("input");
  secret.type = "password";
  secret.autocomplete = "off";
  secret.spellcheck = false;
  secret.placeholder = t("keys.paste");
  secret.setAttribute("aria-label", t("keys.paste"));
  const said = document.createElement("p");
  said.className = "setNote";
  const save = buttons([t("keys.save"), () => {
    said.textContent = t("llm.checking");
    void (async () => {
      const made = await cockpit.llmKeyAdd(platform, label.value, secret.value).catch(() => "invalid" as const);
      if (typeof made === "string") {
        said.textContent = t(`keys.${made}`);
        return;
      }
      secret.value = "";
      label.value = "";
      render();
    })();
  }]);
  save.querySelector("button")?.classList.add("go");
  const fields = document.createElement("div");
  fields.className = "setKeyFields";
  fields.append(label, secret);
  const safe = document.createElement("p");
  safe.className = "setNote";
  safe.textContent = t("keys.safe");
  sync();
  box.append(head, chips, fields, save, link, said, safe);
  return box;
}

/**
 * The phone's usage chart (home.tsx UsdBars): a week of dollars a day, stacked by model, one colour per model
 * however the project changes. Nothing priced in view: no chart, or a note when some rows had no price.
 */
/**
 * The week by AI, then by model under it: one table as wide as the chart, counts short (6.1억, 611.2M; exact on
 * hover), the dollars lined up on the right with each AI's share of the total, and a model's swatch the colour it
 * has in the chart. AIs with no record share one line under it.
 */
function usageTable(stats: TokenStats, project: string, t: typeof translate): HTMLElement[] {
  const locale = document.documentElement.lang || "ko";
  const make = (tag: string, className = "", text = "") => { const node = document.createElement(tag); node.className = className; node.textContent = text; return node; };
  const count = (value: number) => { const cell = make("td", "num", compactTokens(value, locale)); cell.title = value.toLocaleString(locale); return cell; };
  const kinds = agentKinds.filter((candidate) => agents[candidate].can.usage.tokens);
  const totals = tokenTotals(stats.days, project);
  const used = kinds.flatMap((kind) => { const total = totals.find((one) => one.agent === kind); return total ? [{ kind, total }] : []; })
    .sort((a, b) => (b.total.usd ?? 0) - (a.total.usd ?? 0));
  const idle = kinds.filter((kind) => !used.some((one) => one.kind === kind));
  const out: HTMLElement[] = [];
  if (used.length) {
    const slots = modelStacks(stats.days, tokenDates(stats.days, stats.today), project).shown;
    const slotOf = (model: string) => slots.find((one) => one.model === model)?.slot ?? NAMED_MODELS;
    const name = (model: string) => model === "unknown" ? t("settings.tokens.unknownModel") : model === "other" ? t("settings.tokens.otherModels") : modelLabel(model);
    const sum = used.reduce((acc, { total }) => acc + (total.usd ?? 0), 0);
    const table = make("table", "setUsage");
    const head = make("thead");
    const headRow = make("tr");
    headRow.append(make("th", "", t("settings.tokens.who")), make("th", "num", t("settings.tokens.input")), make("th", "num", t("settings.tokens.output")), make("th", "num", t("settings.tokens.cost")));
    head.append(headRow);
    const body = make("tbody");
    let partial = false;
    for (const { kind, total } of used) {
      const row = make("tr", "agent");
      const who = make("th");
      who.setAttribute("scope", "row");
      who.append(make("span", "", agents[kind].label));
      const share = sum > 0 && total.usd !== undefined ? total.usd / sum : 0;
      const bar = make("i", "share");
      bar.style.width = `${Math.max(share * 100, share > 0 ? 2 : 0)}%`;
      who.append(bar);
      const cost = make("td", "num money", total.usd === undefined ? "—" : usdText(total.usd) + (total.unpriced ? " *" : ""));
      partial ||= total.unpriced;
      row.append(who, count(total.input), count(total.output), cost);
      body.append(row);
      for (const { model, usd } of modelTotals(stats.days, project, kind)) {
        const sub = make("tr", "model");
        const label = make("th");
        label.setAttribute("scope", "row");
        const swatch = make("i", "swatch");
        swatch.style.background = `var(--series${model === "other" ? NAMED_MODELS : slotOf(model)})`;
        label.append(swatch, make("span", "", name(model)));
        const pct = sum > 0 ? Math.round(usd / sum * 100) : 0;
        // A model's dollars with its share of the whole beside them; it has no split of input and output here.
        const cost = make("td", "num");
        cost.append(make("span", "pct", pct > 0 ? `${pct}%` : "<1%"), usdText(usd));
        const gap = make("td");
        gap.setAttribute("colspan", "2");
        sub.append(label, gap, cost);
        body.append(sub);
      }
    }
    table.append(head, body);
    if (used.length > 1) {
      const foot = make("tfoot");
      const row = make("tr");
      const label = make("th", "", t("settings.tokens.total"));
      label.setAttribute("scope", "row");
      row.append(label, count(used.reduce((acc, { total }) => acc + total.input, 0)), count(used.reduce((acc, { total }) => acc + total.output, 0)), make("td", "num money", usdText(sum) + (partial ? " *" : "")));
      foot.append(row);
      table.append(foot);
    }
    out.push(table);
    if (partial) out.push(make("p", "setNote", `* ${t("settings.tokens.partialCost")}`));
  }
  if (idle.length) out.push(make("p", "setNote", t("settings.tokens.idle", { agents: idle.map((kind) => agents[kind].label).join(", ") })));
  return out;
}

function usageChart(stats: TokenStats, project: string, t: typeof translate): HTMLElement | undefined {
  const dates = tokenDates(stats.days, stats.today);
  const { usd, partial } = usdDays(stats.days, dates, project);
  if (!usd.some((day) => day !== undefined)) return partial ? line(t("settings.tokens.partialCost")) : undefined;
  const stacks = modelStacks(stats.days, dates, project);
  const peak = Math.max(...usd.map((day) => day ?? 0));
  const ceiling = usdCeiling(peak);
  const label = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  const name = (model: string) => model === "other" ? t("settings.tokens.otherModels") : model === "unknown" ? t("settings.tokens.unknownModel") : modelLabel(model);
  const make = (tag: string, className: string, text = "") => { const node = document.createElement(tag); node.className = className; node.textContent = text; return node; };

  const chart = make("figure", "setChart");
  chart.setAttribute("role", "img");
  chart.setAttribute("aria-label", `${t("settings.tokens.chart")}: ${dates.map((date, i) => `${label(date)} ${usd[i] === undefined ? "—" : usdText(usd[i]!)}`).join(", ")}. ${stacks.shown.map(({ model, usd: amount }) => `${name(model)} ${usdText(amount)}`).join(", ")}`);
  const head = make("div", "setChartHead");
  head.append(make("span", "setChartNote", partial ? t("settings.tokens.partialCost") : ""), make("strong", "", t("settings.tokens.peak", { usd: usdText(peak) })));
  const plot = make("div", "setChartPlot");
  const axis = make("div", "setChartAxis");
  for (const [value, at] of [[ceiling, 0], [ceiling / 2, 50], [0, 100]] as const) {
    const tick = make("span", "", usdTick(value));
    tick.style.top = `${at}%`;
    axis.append(tick);
  }
  const bars = make("div", "setChartBars");
  usd.forEach((day, i) => {
    if (day === undefined) { bars.append(make("span", "setChartNone", "—")); return; }
    const bar = make("div", "setChartBar");
    bar.style.height = `${day / ceiling * 100}%`;
    for (const { slot } of stacks.shown) {
      const amount = stacks.days[i]?.[slot] ?? 0;
      if (!(amount > 0)) continue;
      const part = make("i", "");
      part.style.flexGrow = String(amount);
      part.style.background = `var(--series${slot})`;
      bar.append(part);
    }
    bars.append(bar);
  });
  plot.append(axis, bars);
  const days = make("div", "setChartDays");
  const peakAt = usd.indexOf(peak);
  dates.forEach((date, i) => days.append(make("span", i === peakAt ? "peak" : "", label(date))));
  const legend = make("div", "setChartLegend");
  for (const { slot, model } of stacks.shown) {
    const key = make("span", "");
    const swatch = make("i", "");
    swatch.style.background = `var(--series${slot})`;
    key.append(swatch, name(model));
    legend.append(key);
  }
  chart.append(head, plot, days, legend);
  return chart;
}

const act = (action: SettingsAction, value?: string) => () => cockpit.settingsAction(action, value);
/** relay/protocol.ts's DEFAULT_SERVER; that module is main's (node:crypto). */
const DEFAULT_RELAY = "wss://relay.lepons.app";
/** The phone tab's 고급, kept open across the redraws the relay link causes. */
let advancedOpen = false;
/** A PC's state as the rail's lamp classes draw it. */
const LAMPS: Record<PcState, string> = { live: "live", connecting: "wait", failed: "stop", off: "" };
const OS_NAMES: Record<string, string> = { win32: "Windows", darwin: "macOS", linux: "Linux" };

function loadTokens(): void {
  const request = ++tokenRequest;
  tokensLoading = true;
  tokensFailed = false;
  void cockpit.tokenStats().then((result) => {
    if (request !== tokenRequest) return;
    tokens = result;
    tokensLoading = false;
    if (tokenProject && !tokens.projects.some((project) => project.id === tokenProject)) tokenProject = "";
    if (dialog.open && current === "tokens") render();
  }).catch(() => {
    if (request !== tokenRequest) return;
    tokensLoading = false;
    tokensFailed = true;
    if (dialog.open && current === "tokens") render();
  });
}

/**
 * Setting a PC up by hand to be connected to, for when the switch cannot: each OS's steps, words by key and commands
 * ("$ ...") as they are typed. This PC's OS comes first and open.
 */
const MANUAL_SSH: Array<[os: string, name: string, steps: string[]]> = [
  ["win32", "Windows", [
    "settings.allow.manualWin",
    ...WINDOWS_SSH_SERVER.map((command) => `$${command}`),
    "settings.allow.manualWinFirewall",
    "settings.allow.manualWinPassword",
  ]],
  ["linux", "Linux", [
    "settings.allow.manualLinux",
    "$sudo apt install openssh-server",
    "$sudo systemctl enable --now ssh",
    "settings.allow.manualLinuxUfw",
    `$${UFW_LAN}`,
    "settings.allow.manualLinuxFirewalld",
    `$${FIREWALLD_LAN}`,
  ]],
  ["darwin", "Mac", ["settings.allow.manualMac"]],
];
/** Kept across the panel's redraws (a lamp redraws 원격 PC 관리): what was opened stays open. */
let manualOpen = false;
let manualOs: Set<string> | undefined;
/** Set by a failed allow's 직접 설정하는 법: the guide is opened and scrolled to once. */
let revealManual = false;

/** Under the allow switch: a Public network it does not open on, a wider SSH rule that is not Lepons', and this PC's fingerprint. */
function allowNotes({ t }: SettingsDeps, info: SettingsInfo): HTMLElement[] {
  const notes = [
    ...(info.publicNets?.length ? [t("settings.allow.public", { name: info.publicNets.join(", ") })] : []),
    ...(info.oldRule ? [t("settings.allow.oldRule")] : []),
    ...(info.wideRule ? [t("settings.allow.wideRule")] : []),
    ...(info.allowed && info.fingerprint ? [t("settings.allow.fingerprint", { fingerprint: info.fingerprint })] : []),
  ];
  return notes.map((text) => {
    const note = line(text);
    note.className = "setNote";
    return note;
  });
}

/** Opens 원격 PC 관리 at 직접 설정하는 법. */
export function showManualSsh(): void {
  manualOpen = revealManual = true;
  openSettings("remotes");
}

function manualSsh({ t }: SettingsDeps, platform: string): HTMLElement {
  const open = manualOs ??= new Set([platform]);
  const guide = document.createElement("details");
  guide.className = "setAdvanced setGuide setManual";
  guide.open = manualOpen;
  guide.addEventListener("toggle", () => (manualOpen = guide.open));
  const summary = document.createElement("summary");
  summary.textContent = t("settings.allow.manual");
  guide.append(summary, line(t("settings.allow.manualIntro")), ...manualSshParts(t, [platform, ...MANUAL_SSH.map(([os]) => os).filter((os) => os !== platform)], open));
  if (revealManual) {
    revealManual = false;
    requestAnimationFrame(() => guide.scrollIntoView({ block: "nearest" }));
  }
  return guide;
}

/**
 * Each of `oses`' steps in its own fold, in that order; those in `open` open, and kept so as they are toggled.
 * Also under a failed connection in the add-PC dialog (main.ts).
 */
export function manualSshParts(t: typeof translate, oses: string[], open: Set<string>): HTMLElement[] {
  return oses.flatMap((os) => MANUAL_SSH.filter(([id]) => id === os)).map(([os, name, steps]) => {
    const part = document.createElement("details");
    part.open = open.has(os);
    part.addEventListener("toggle", () => void (part.open ? open.add(os) : open.delete(os)));
    const head = document.createElement("summary");
    head.textContent = name;
    part.append(head, ...steps.map((step) => {
      if (!step.startsWith("$")) return line(t(step));
      const command = step.slice(1);
      const row = document.createElement("div");
      row.className = "setCmd";
      const code = document.createElement("code");
      code.textContent = command;
      const copy = refreshButton(t("keys.copy"), `copy:${command}`, () => {
        cockpit.writeClipboard(command);
        copy.title = t("keys.copied");
      });
      copy.replaceChildren(lucideIcon("copy"));
      row.append(code, copy);
      return row;
    }));
    return part;
  });
}

/** The PC the AI 계정 tab shows. */
const accountsPcOf = (all: ReturnType<SettingsDeps["pcs"]>) => all.find((candidate) => candidate.id === accountsPc) ?? all[0];

const headIcons: Partial<Record<SettingsSection | SettingsTab, (deps: SettingsDeps) => HTMLButtonElement>> = {
  agents: ({ t, pcs }) => refreshButton(t("settings.agents.recheck"), "agentsRecheck", () => {
    const pc = accountsPcOf(pcs());
    if (pc) checked.delete(pc.id);
    render();
  }),
  tokens: ({ t }) => {
    const refresh = refreshButton(t("settings.tokens.refresh"), "tokensRefresh", () => { loadTokens(); render(); });
    refresh.disabled = tokensLoading;
    return refresh;
  },
  update: ({ t }) => refreshButton(t("settings.update.check"), "checkUpdate", act("checkUpdate")),
};

const panels: Record<SettingsSection, (deps: SettingsDeps, info: SettingsInfo) => HTMLElement[]> = {
  tokens: ({ t }) => {
    if (!tokens && !tokensLoading && !tokensFailed) loadTokens();
    const nodes: HTMLElement[] = [line(t("settings.tokens.coverage"))];
    // First load: shaped like the chart and its table. A refresh keeps the old numbers up with a line.
    if (tokensLoading) nodes.push(tokens ? line(t("settings.tokens.loading")) : skeleton(t("settings.tokens.loading"), 3, true));
    else if (tokensFailed) nodes.push(line(t("settings.tokens.error")));
    if (!tokens) return nodes;

    const chips = document.createElement("div");
    chips.className = "setChips";
    for (const project of [{ id: "", label: t("settings.tokens.all") }, ...tokens.projects]) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.textContent = project.id === "unknown" ? t("settings.tokens.unknown") : project.label;
      chip.setAttribute("aria-pressed", String(tokenProject === project.id));
      chip.addEventListener("click", () => { tokenProject = project.id; render(); });
      chips.append(chip);
    }
    nodes.push(chips);
    const chart = usageChart(tokens, tokenProject, t);
    if (chart) nodes.push(chart);
    nodes.push(...usageTable(tokens, tokenProject, t));
    if (tokens.incomplete) nodes.push(line(t("settings.tokens.partial")));
    return nodes;
  },
  theme: ({ t, themeChoice, setThemeChoice, chatView, setChatView }) => {
    const chat = document.createElement("label");
    chat.className = "setApart";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = chatView();
    box.addEventListener("change", () => setChatView(box.checked));
    chat.append(box, t("settings.theme.chat"));
    return [...(["light", "dark", "system"] as const).map((choice) =>
      radio("setTheme", t(`settings.theme.${choice}`), themeChoice() === choice, () => setThemeChoice(choice))), chat];
  },
  font: ({ t, codeFont, setCodeFont }) => {
    const font = codeFont();
    const step = (by: number) => () => {
      setCodeFont({ ...codeFont(), size: codeFont().size + by });
      render();
    };
    const size = document.createElement("div");
    size.className = "setStepper";
    const value = document.createElement("output");
    value.textContent = `${font.size}px`;
    size.append(buttons(["−", step(-1)]), value, buttons(["+", step(1)]));
    size.querySelectorAll("button")[0]!.disabled = font.size <= FONT_SIZE.min;
    size.querySelectorAll("button")[1]!.disabled = font.size >= FONT_SIZE.max;
    const family = document.createElement("select");
    family.append(...FONT_FAMILIES.map((name) => new Option(name || t("settings.font.default"), name, false, name === font.family)));
    family.addEventListener("change", () => setCodeFont({ ...codeFont(), family: family.value }));
    return [line(t("settings.font.size")), size, line(t("settings.font.family")), family];
  },
  language: ({ locales, currentLocale, useLocale }) =>
    locales.map(({ id, label }) =>
      radio("setLocale", label, currentLocale() === id, () => {
        useLocale(id);
        render();
      })),
  // 일반: what Lepons does on its own -- at start, and while the operator is away.
  startup: ({ t, restoreAlways, setRestoreAlways }, info) => {
    const row = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = restoreAlways();
    box.addEventListener("change", () => setRestoreAlways(box.checked));
    row.append(box, t("settings.startup.restoreAlways"));
    // 자리 비움 기본 답 (phone/auto-answer.ts): off until ticked; main.ts reads it on each new question.
    const autoRow = document.createElement("label");
    const autoBox = document.createElement("input");
    autoBox.type = "checkbox";
    autoBox.id = "setAutoAnswer";
    autoBox.checked = autoAnswerWait(localStorage.getItem("autoAnswer"), null) > 0;
    const wait = document.createElement("select");
    wait.setAttribute("aria-label", t("settings.startup.autoWait"));
    const minutes = autoMinutes(localStorage.getItem("autoAnswerMinutes"));
    for (const value of AUTO_MINUTES) {
      const option = new Option(t("settings.startup.autoMinutes", { n: value }), String(value));
      option.selected = value === minutes;
      wait.append(option);
    }
    wait.disabled = !autoBox.checked;
    autoBox.addEventListener("change", () => {
      localStorage.setItem("autoAnswer", autoBox.checked ? "1" : "0");
      wait.disabled = !autoBox.checked;
    });
    wait.addEventListener("change", () => localStorage.setItem("autoAnswerMinutes", wait.value));
    autoRow.append(autoBox, t("settings.startup.auto"));
    const waitRow = document.createElement("div");
    waitRow.className = "setRow";
    waitRow.append(wait);
    const autoHint = document.createElement("p");
    autoHint.className = "setNote";
    autoHint.textContent = t("settings.startup.autoHint");
    // Kept by main, which reads it when the screen locks or the PC sleeps.
    const away = AWAY_CLOSE.map((value) => radio("setAwayClose", t(`settings.startup.away.${value}`), info.awayClose === value, () => {
      info.awayClose = value;
      cockpit.settingsAction("awayClose", value);
    }));
    const awayHint = document.createElement("p");
    awayHint.className = "setNote";
    awayHint.textContent = t("settings.startup.awayHint");
    // Kept by main, which moves a terminal's Claude in while it is on (agent/outside-claude.ts).
    const adoptRow = document.createElement("label");
    const adoptBox = document.createElement("input");
    adoptBox.type = "checkbox";
    adoptBox.checked = info.adoptTerminal;
    adoptBox.addEventListener("change", () => {
      info.adoptTerminal = adoptBox.checked;
      cockpit.settingsAction("adoptTerminal", adoptBox.checked ? "1" : "0");
    });
    adoptRow.append(adoptBox, t("settings.startup.adoptTerminal"));
    const adoptHint = document.createElement("p");
    adoptHint.className = "setNote";
    adoptHint.textContent = t("settings.startup.adoptHint");
    return [row, autoRow, waitRow, autoHint, adoptRow, adoptHint, line(t("settings.startup.away")), ...away, awayHint];
  },
  claudeAccounts: (deps) => accountsPanel(deps, "claude"),
  codexAccounts: (deps) => accountsPanel(deps, "codex"),
  grokAccounts: (deps) => accountsPanel(deps, "grok"),
  cursorAccounts: (deps) => accountsPanel(deps, "agent"),
  agents: (deps, info) => {
    const { t, pcs, reconnectPc } = deps;
    const all = pcs();
    const pc = accountsPcOf(all);
    if (!pc) return [];
    const chips = document.createElement("div");
    chips.className = "setChips";
    if (all.length > 1) {
      chips.append(...all.map((candidate) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.setAttribute("aria-pressed", String(candidate === pc));
        const lamp = document.createElement("span");
        lamp.className = `lamp ${LAMPS[candidate.state]}`;
        lamp.title = t(`phone.pc.${candidate.state}`);
        chip.append(lamp, candidate.label);
        chip.addEventListener("click", () => {
          accountsPc = candidate.id;
          render();
        });
        return chip;
      }));
    }
    const list = document.createElement("div");
    // The check opens its own SSH connection, so a PC with no pane open is
    // asked too; one it cannot reach comes back "확인 못 함" with a way there.
    if (pc.kind === "ssh" && pc.state === "connecting") {
      list.append(line(t("settings.agents.connecting")));
      return [chips, list];
    }
    let asked = checked.get(pc.id);
    if (!asked) {
      asked = cockpit.agentAccounts(pc.id).catch(() => (Object.keys(agents) as AgentKind[]).map((kind) => ({ kind, unknown: true as const })));
      checked.set(pc.id, asked);
    }
    const draw = (accounts: AgentAccount[]) => list.replaceChildren(
      ...accounts.map((account) => accountRow(deps, info, pc, account)),
      ...(pc.kind === "ssh" && accounts.every((account) => "unknown" in account && account.unknown)
        ? [buttons([t("settings.agents.connect"), () => reconnectPc(pc.id)])]
        : []),
    );
    const seen = checkedSeen.get(pc.id);
    if (seen) draw(seen);
    else list.append(skeleton(t("settings.agents.checking"), 3));
    void asked.then((accounts) => {
      checkedSeen.set(pc.id, accounts);
      draw(accounts);
    });
    return [chips, list];
  },
  llmKeys: (deps) => {
    const { t } = deps;
    const guard = document.createElement("div");
    const list = document.createElement("div");
    const draw = ([saved, phone]: [LlmSaved, PhoneSettingsView]) => {
      const open = saved.unlockedUntil !== undefined;
      guard.replaceChildren(...keyGuard(deps, phone.totpReady, phone.relay.paired, saved.unlockedUntil));
      list.replaceChildren(...(saved.keys.length
        ? saved.keys.map((key) => keyRow(t, key, saved.llms.filter((llm) => llm.keyId === key.id).length, open))
        : [line(t("keys.empty"))]));
    };
    if (keysSeen) draw(keysSeen);
    else list.append(skeleton(t("settings.agents.checking"), 2));
    void Promise.all([cockpit.llmList(), cockpit.phoneSettings()]).then((read) => {
      keysSeen = read;
      draw(read);
    });
    return [guard, list, keyForm(deps)];
  },
  desktop: ({ t }) => {
    if (!desktopNow) {
      void cockpit.desktopState().then((state) => {
        desktopNow ??= state;
        drawDesktop();
      });
    }
    drawDesktop();
    return [line(t("desktop.help2")), line(t("desktop.help3")), desktopBox];
  },
  // Main asks first either way, then the Windows admin prompt; the window is drawn again once that is over.
  allow: (deps, info) => [
    switchRow(deps.t("settings.allow.switch"), info.allowed === true, "allowSwitch", act(info.allowed ? "allowOff" : "allowOn")),
    ...allowNotes(deps, info),
    manualSsh(deps, info.platform),
  ],
  key: ({ t }) => [buttons([t("settings.key.copy"), act("copyKey")])],
  remotes: (deps) => {
    const { t, remotes, addPc } = deps;
    const list = remotes();
    if (list.length === 0) {
      return [line(t("settings.remotes.empty")), buttons([t("rail.addMachine"), () => {
        dialog.close();
        addPc();
      }])];
    }
    const head = document.createElement("div");
    head.className = "setSummary";
    head.append(t("settings.remotes.summary", { total: list.length, n: list.filter((pc) => pc.state === "live").length }));
    // Main asks before it disconnects, as it always has.
    if (list.some((pc) => pc.state === "live" || pc.state === "connecting")) {
      const all = document.createElement("button");
      all.type = "button";
      all.className = "setLink";
      all.textContent = t("settings.remotes.disconnectAll");
      all.addEventListener("click", act("disconnect"));
      head.append(all);
    }
    return [head, ...list.map((pc) => remoteRow(deps, pc))];
  },
  phone: ({ t, phone, pairPhone, unpairPhone, phoneSetupStep, phoneSetup, setPhoneAllowed }) => {
    const view = phone();
    if (!view) return [];
    const relay = view.relay;
    const out: HTMLElement[] = [];
    if (relay.paired) {
      const row = document.createElement("div");
      row.className = "setAccount";
      const name = document.createElement("strong");
      name.textContent = relay.label || t("settings.phone.unnamed");
      const state = relayRow(relay);
      const badge = document.createElement("span");
      badge.className = `setBadge ${state === "connected" ? "good" : state === "waiting" ? "" : "bad"}`;
      badge.textContent = t(`relay.row.${state}`);
      row.append(name, badge, buttons(
        ...(relayStopped(relay) ? [[t("relay.reconnect"), () => void cockpit.relayAction("reconnect")] as [string, () => void]] : []),
        [t("relay.unpair"), unpairPhone],
      ));
      const why = relay.status === "replaced" ? t("relay.replaced") : relay.status === "error" ? t("relay.error") : !view.allowed ? t("settings.phone.off") : "";
      if (why) {
        const note = document.createElement("p");
        note.className = relayStopped(relay) ? "setNote bad" : "setNote";
        note.textContent = why;
        row.append(note);
      }
      out.push(row);
      out.push(switchRow(t("phone.allowed"), view.allowed, "phoneAllowed", () => setPhoneAllowed(!view.allowed)));
    } else out.push(line(t("settings.phone.none")));
    // A sign-in that exists can change with no phone paired: a lost phone is let go first.
    const changes: Array<[string, () => void]> = view.hasPassword && view.totpReady ? [
      [t("settings.phone.changePassword"), () => phoneSetup("password")],
      [t("settings.phone.totpRenew"), () => phoneSetup("renew")],
    ] : [];
    if (phoneSetupStep() === "done") out.push(buttons([t("settings.phone.another"), pairPhone], ...changes));
    else {
      const start = buttons([t(view.hasPassword ? "settings.phone.setupResume" : "settings.phone.setupStart"), () => phoneSetup("walk")], ...changes);
      start.firstElementChild!.className = "go";
      out.push(line(t("settings.phone.setupIntro")), start);
    }
    // 숨김 폴더 보기: what this PC lists and serves to the phone (docs.ts hiddenAllowed).
    const hiddenRow = document.createElement("label");
    const hiddenBox = document.createElement("input");
    hiddenBox.type = "checkbox";
    hiddenBox.checked = view.showHidden;
    hiddenBox.addEventListener("change", () => void cockpit.setShowHidden(hiddenBox.checked));
    hiddenRow.append(hiddenBox, t("settings.phone.showHidden"));
    const hiddenHint = document.createElement("p");
    hiddenHint.className = "setNote";
    hiddenHint.textContent = t("settings.phone.showHiddenHint");
    out.push(hiddenRow, hiddenHint);
    // The relay server: relay.lepons.app unless the operator runs their own.
    const custom = relay.server !== DEFAULT_RELAY;
    const advanced = document.createElement("details");
    advanced.className = "setAdvanced";
    advanced.open = advancedOpen || custom;
    advanced.addEventListener("toggle", () => (advancedOpen = advanced.open));
    const summary = document.createElement("summary");
    summary.textContent = t("settings.phone.advanced");
    const input = document.createElement("input");
    input.type = "text";
    input.spellcheck = false;
    input.dataset.focus = "relayServer";
    input.placeholder = DEFAULT_RELAY;
    input.value = custom ? relay.server : "";
    input.setAttribute("aria-label", t("settings.phone.server"));
    const said = document.createElement("p");
    said.className = "setNote";
    const save = async () => {
      const answer = await cockpit.relayAction("server", input.value);
      said.className = typeof answer === "string" ? "setNote bad" : "setNote";
      said.textContent = typeof answer === "string" ? answer : t("settings.phone.serverSaved");
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") void save();
    });
    advanced.append(summary, line(t("settings.phone.server")), input, buttons([t("settings.phone.serverSave"), () => void save()]), said);
    out.push(advanced);
    return out;
  },
  pet: ({ t, showPet, openPetGuide }, info) => {
    const worn = info.pets.some((pet) => pet.id === info.petTheme) ? info.petTheme : undefined;
    const wear = (id: string | undefined) => () => {
      info.petTheme = id;
      cockpit.settingsAction("petChoose", id ?? "");
    };
    return [
      ...(["on", "off"] as const).map((value) =>
        radio("setPetOn", t(`settings.pet.${value}`), info.petOn === (value === "on"), () => {
          info.petOn = value === "on";
          showPet(info.petOn);
        })),
      line(t("settings.pet.character")),
      radio("setPetTheme", "produck", worn === undefined, wear(undefined)),
      ...info.pets.map((pet) => {
        // An imported pet can go again; produck, built in, cannot.
        const row = radio("setPetTheme", pet.name, pet.id === worn, wear(pet.id));
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "setPetDelete";
        remove.textContent = t("settings.pet.delete");
        remove.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          cockpit.settingsAction("petDelete", pet.id);
        });
        row.append(remove);
        return row;
      }),
      buttons([t("settings.pet.import"), act("petImport")], [t("settings.pet.openFolder"), act("petOpenFolder")], [t("settings.pet.guide"), () => {
        dialog.close();
        openPetGuide();
      }]),
    ];
  },
  update: ({ t }, info) => [line(t("settings.update.version", { version: info.version }))],
  tour: ({ t, startTour }) => [buttons([t("settings.tour.start"), () => {
    dialog.close();
    startTour();
  }])],
  about: ({ t }, info) => {
    const mod = info.platform === "darwin" ? "Cmd" : "Ctrl";
    const keys = document.createElement("ul");
    for (const text of [t("settings.about.keySettings", { mod }), t("settings.about.keyZoom", { mod })]) {
      const item = document.createElement("li");
      item.textContent = text;
      keys.append(item);
    }
    // The version is said once, by 업데이트 just above in the same tab.
    return [
      line(t("settings.about.os", { os: OS_NAMES[info.platform] ?? info.platform })),
      buttons([t("settings.about.openLogs"), act("openLogs")]),
      keys,
    ];
  },
};
