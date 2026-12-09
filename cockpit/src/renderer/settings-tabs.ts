// The settings window's left tabs and the theme choice. Pure, so it is tested.

import type { DesktopState } from "../shared/ipc.ts";

/** A tab in the left column; under the AI, 연결 and 앱 headings, the ones used most first. */
export type SettingsTab = "agents" | "llmKeys" | "tokens" | "remotes" | "phone" | "display" | "general" | "update";

/** One setting, drawn under its own heading when a tab holds more than one. */
export type SettingsSection =
  | "agents" | "claudeAccounts" | "codexAccounts" | "grokAccounts" | "cursorAccounts" | "desktop" | "llmKeys" | "tokens" | "remotes" | "allow" | "key" | "phone"
  | "theme" | "font" | "pet" | "startup" | "language" | "update" | "tour" | "about";

export const SETTINGS_GROUPS: Array<{ group: "ai" | "connect" | "app"; tabs: SettingsTab[] }> = [
  { group: "ai", tabs: ["agents", "llmKeys", "tokens"] },
  { group: "connect", tabs: ["remotes", "phone"] },
  { group: "app", tabs: ["display", "general", "update"] },
];

const SECTIONS: Record<SettingsTab, SettingsSection[]> = {
  agents: ["agents", "claudeAccounts", "codexAccounts", "grokAccounts", "cursorAccounts", "desktop"],
  llmKeys: ["llmKeys"],
  tokens: ["tokens"],
  remotes: ["remotes", "allow", "key"],
  phone: ["phone"],
  display: ["theme", "font", "pet"],
  general: ["startup", "language", "tour", "about"],
  update: ["update"],
};

export function settingsTabs(): SettingsTab[] {
  return SETTINGS_GROUPS.flatMap(({ tabs }) => tabs);
}

// Allowing other PCs in (sshd) and desktop control (Cua Driver) are Windows only.
export function tabSections(tab: SettingsTab, platform: string): SettingsSection[] {
  return SECTIONS[tab].filter((section) => (section !== "allow" && section !== "desktop") || platform === "win32");
}

export type ThemeChoice = "light" | "dark" | "system";

export function resolveTheme(choice: ThemeChoice, prefersDark: boolean): "light" | "dark" {
  if (choice === "system") return prefersDark ? "dark" : "light";
  return choice;
}

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === "light" || value === "dark" || value === "system";
}

/** The chat view is a beta: on only once the person turned it on ("1"); never set, as on every install that left it alone, is off. */
export const chatViewOn = (stored: string | null): boolean => stored === "1";

/** Code font size for terminals and file views, in px; 13 is the terminal's size before this setting. */
export const FONT_SIZE = { min: 10, max: 24, default: 13 };

export function fontSize(value: unknown): number {
  const size = Math.round(Number(value));
  return Number.isFinite(size) && value !== null && value !== "" ? Math.min(FONT_SIZE.max, Math.max(FONT_SIZE.min, size)) : FONT_SIZE.default;
}

/** Code font presets; "" keeps today's stack. D2Coding, JetBrains Mono and Fira Code ship with the app; the Windows ones fall through to that stack elsewhere. */
export const FONT_FAMILIES = ["", "D2Coding", "JetBrains Mono", "Fira Code", "Cascadia Mono", "Consolas"];

export function fontFamily(value: unknown): string {
  return typeof value === "string" && FONT_FAMILIES.includes(value) ? value : "";
}

/** The picked preset in front of a base stack. */
export function fontStack(family: string, base: string): string {
  return family ? `"${family}", ${base}` : base;
}

/** 데스크톱 조작's switch for a state: on while on or turning on (installing); not pressable while that runs, before the state is read, or where it cannot run. */
export function desktopSwitch(state: DesktopState | undefined): { checked: boolean; disabled: boolean } {
  return {
    checked: state?.kind === "on" || state?.kind === "installing",
    disabled: !state || state.kind === "installing" || state.kind === "unsupported",
  };
}
