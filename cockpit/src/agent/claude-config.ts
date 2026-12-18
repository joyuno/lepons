/**
 * Claude's settings files, rules, hooks and agent files, read and edited
 * as plain data. No file access here: main reads, writes and masks.
 */
import { describe } from "../phone/suggest.ts";

export type SettingsScope = "user" | "project" | "local";
export type RuleList = "allow" | "ask" | "deny";
export interface HookRow { event: string; matcher?: string; what: string }
export type ConfigKey = "defaultMode" | "autoCompact" | "outputStyle" | "language";
export type ConfigValues = Record<ConfigKey, { value?: string; from?: SettingsScope }>;
export interface SettingsFileView {
  scope: SettingsScope;
  path: string;
  state: "ok" | "absent" | "unparsable" | "unreadable";
  rules: Record<RuleList, Array<{ index: number; shown: string }>>;
  hooks: HookRow[];
}
export interface ClaudeSettingsView { files: SettingsFileView[]; config: ConfigValues; hooksOff: boolean }
export interface ClaudeAgent { scope: "user" | "project"; name: string; description: string; model?: string }

export const DEFAULT_MODES = ["default", "acceptEdits", "plan", "auto", "dontAsk"] as const;
export type DefaultMode = typeof DEFAULT_MODES[number];
export const OUTPUT_STYLES = ["default", "Proactive", "Concise", "Explanatory", "Learning"] as const;
/** Where Claude's /config writes each key. */
export const CONFIG_WRITES: Record<ConfigKey, SettingsScope> = { defaultMode: "user", autoCompact: "user", outputStyle: "local", language: "user" };

export type SettingsEdit =
  | { scope: SettingsScope; list: RuleList; add: string }
  | { scope: SettingsScope; list: RuleList; remove: { index: number; shown: string } }
  | { scope: "user"; defaultMode: DefaultMode };
export type SettingsEditResult = { ok: true } | { ok: false; error: "unparsable" | "unreadable" | "changed" | "bad_rule" | "write_failed" };

type Settings = Record<string, unknown>;
const SCOPES: readonly SettingsScope[] = ["user", "project", "local"];
const LISTS: readonly RuleList[] = ["allow", "ask", "deny"];
const rank = (scope: SettingsScope) => SCOPES.indexOf(scope);
const isObject = (value: unknown): value is Settings => typeof value === "object" && value !== null && !Array.isArray(value);

/** `undefined` (no file) is empty settings; anything but a strict JSON object is undefined. */
export function parseSettings(text: string | undefined): Settings | undefined {
  // Blank is no settings yet; a U+FFFD means the file was not UTF-8 and writing it back would swap its bytes for it.
  if (text === undefined || text.trim() === "") return {};
  if (text.includes("\uFFFD")) return undefined;
  try {
    const value: unknown = JSON.parse(text.replace(/^﻿/, ""));
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export const printSettings = (settings: Settings): string => JSON.stringify(settings, null, 2) + "\n";

const permissionsOf = (settings: Settings): Settings => {
  if (!isObject(settings.permissions)) settings.permissions = {};
  return settings.permissions as Settings;
};

/** String rules by raw array index; other entries stay in the file, out of the view. */
export function rulesOf(settings: Settings): Record<RuleList, Array<{ index: number; rule: string }>> {
  const permissions = isObject(settings.permissions) ? settings.permissions : {};
  const of = (list: RuleList) => {
    const raw = permissions[list];
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((rule: unknown, index) => (typeof rule === "string" ? [{ index, rule }] : []));
  };
  return { allow: of("allow"), ask: of("ask"), deny: of("deny") };
}

export function addRule(settings: Settings, list: RuleList, rule: string): boolean {
  const permissions = permissionsOf(settings);
  if (!Array.isArray(permissions[list])) permissions[list] = [];
  const rules = permissions[list] as unknown[];
  if (rules.includes(rule)) return false;
  rules.push(rule);
  return true;
}

export function removeRule(settings: Settings, list: RuleList, index: number): void {
  const rules = isObject(settings.permissions) ? settings.permissions[list] : undefined;
  if (Array.isArray(rules)) rules.splice(index, 1);
}

export function setDefaultMode(settings: Settings, mode: DefaultMode): void {
  permissionsOf(settings).defaultMode = mode;
}

export function ruleProblem(rule: string): "empty" | "shape" | undefined {
  const trimmed = rule.trim();
  if (!trimmed) return "empty";
  return /^[^\s()]+(\(.*\))?$/s.test(trimmed) ? undefined : "shape";
}

/** One row per hook; `what` is unmasked, main masks it. */
export function hooksOf(settings: Settings): HookRow[] {
  if (!isObject(settings.hooks)) return [];
  const rows: HookRow[] = [];
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!isObject(group) || !Array.isArray(group.hooks)) continue;
      const matcher = typeof group.matcher === "string" && group.matcher ? group.matcher : undefined;
      for (const hook of group.hooks) {
        if (!isObject(hook)) continue;
        const what = typeof hook.command === "string" ? hook.command
          : typeof hook.url === "string" ? hook.url
          : typeof hook.server === "string" && typeof hook.tool === "string" ? `${hook.server}/${hook.tool}`
          : typeof hook.prompt === "string" ? hook.prompt
          : undefined;
        if (what === undefined) continue;
        rows.push(matcher ? { event, matcher, what: what.slice(0, 160) } : { event, what: what.slice(0, 160) });
      }
    }
  }
  return rows;
}

type ScopedSettings = Array<{ scope: SettingsScope; settings?: Settings }>;
/** Lowest scope first, so a later (higher) one overrides. */
const byRank = (files: ScopedSettings) => [...files].sort((a, b) => rank(a.scope) - rank(b.scope));

export function configOf(files: ScopedSettings): ConfigValues {
  const config: ConfigValues = { defaultMode: {}, autoCompact: {}, outputStyle: {}, language: {} };
  for (const { scope, settings } of byRank(files)) {
    if (!settings) continue;
    const mode = isObject(settings.permissions) ? settings.permissions.defaultMode : undefined;
    if (typeof mode === "string") config.defaultMode = { value: mode, from: scope };
    if (typeof settings.autoCompactEnabled === "boolean") config.autoCompact = { value: String(settings.autoCompactEnabled), from: scope };
    if (typeof settings.outputStyle === "string") config.outputStyle = { value: settings.outputStyle, from: scope };
    if (typeof settings.language === "string") config.language = { value: settings.language, from: scope };
  }
  return config;
}

export function hooksOff(files: ScopedSettings): boolean {
  let off = false;
  for (const { settings } of byRank(files)) if (typeof settings?.disableAllHooks === "boolean") off = settings.disableAllHooks;
  return off;
}

/** False when a higher file sets the key, so /config's write would not win. */
export const configEditable = (key: ConfigKey, from?: SettingsScope): boolean => from === undefined || rank(from) <= rank(CONFIG_WRITES[key]);

export function configLine(key: Exclude<ConfigKey, "defaultMode">, value: string): string | undefined {
  if (key === "autoCompact") return value === "true" || value === "false" ? `/config autoCompact=${value}` : undefined;
  if (key === "outputStyle") return (OUTPUT_STYLES as readonly string[]).includes(value) ? `/config outputStyle=${value}` : undefined;
  return value && value.length <= 40 && !/[\s=]/.test(value) ? `/config language=${value}` : undefined;
}

export function agentOf(text: string): { name: string; description: string; model?: string } | undefined {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  if (front === undefined) return undefined;
  const name = /^name:[ \t]*["']?([^"'\r\n]*?)["']?[ \t]*$/m.exec(front)?.[1];
  if (!name) return undefined;
  const model = /^model:[ \t]*["']?([^"'\r\n]*?)["']?[ \t]*$/m.exec(front)?.[1];
  return model ? { name, description: describe(text), model } : { name, description: describe(text) };
}

/** The project's first; a project agent hides a user one of the same name. */
export function agentList(found: Array<{ scope: "user" | "project"; text: string }>): ClaudeAgent[] {
  const parsed = found.flatMap(({ scope, text }) => {
    const agent = agentOf(text);
    return agent ? [{ scope, ...agent }] : [];
  });
  const ofScope = (scope: "user" | "project") => parsed.filter((a) => a.scope === scope).sort((a, b) => a.name.localeCompare(b.name));
  const project = ofScope("project");
  const taken = new Set(project.map((a) => a.name));
  return [...project, ...ofScope("user").filter((a) => !taken.has(a.name))];
}

export function backupPath(home: string, file: string, at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  return `${home}/.lepons/backups/claude-settings/${file.replace(/[^\w.-]+/g, "_")}.${day}.json`;
}

export function isSettingsEdit(value: unknown): value is SettingsEdit {
  if (!isObject(value) || !SCOPES.includes(value.scope as SettingsScope)) return false;
  // Exactly one action, so main never branches on a different one than this check passed.
  if (["defaultMode", "add", "remove"].filter((key) => key in value).length !== 1) return false;
  if ("defaultMode" in value) return value.scope === "user" && (DEFAULT_MODES as readonly unknown[]).includes(value.defaultMode);
  if (!LISTS.includes(value.list as RuleList)) return false;
  if ("add" in value) return typeof value.add === "string" && value.add.length <= 1000;
  const remove = value.remove;
  return isObject(remove) && Number.isInteger(remove.index) && (remove.index as number) >= 0 && typeof remove.shown === "string";
}
