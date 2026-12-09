// The desktop hub: an AI's desktop_* calls passed to one Cua Driver child, behind the approval gate, for one
// session at a time, with the user's stop, a timeout and the bar. Spawning, the exe check and the bar window
// stay behind deps (index.ts); this file never starts a process itself.
import { t } from "../i18n/i18n.ts";
import { launchAllowed, type DesktopHub } from "../mcp/desktop-tools.ts";
import type { ToolResult } from "./browser-drive.ts";
import type { CallResult, CuaChild } from "./cua-child.ts";
import type { ToolGate } from "./tool-gate.ts";

/** `key`: the session holding the desktop, for main (its folder's "always" can be taken back from the bar). */
export interface DesktopBarState { key: string; who: string; last: string; recent: Array<{ at: number; tool: string; what: string }> }
export const DESKTOP_TIMEOUT_MS = 60_000;

const STOPPED = "stopped_by_user";
const OFF = "desktop_off: ask the user to turn on desktop control in Lepons settings";
const BUSY = "desktop_busy: another session is controlling the desktop; ask the user";
const TIMEOUT = "desktop_timeout: the action took too long and was stopped";
const TOO_LARGE = "desktop_too_large: the result was too big; read a smaller part of the window";
const NOT_LISTED = "not_listed: launch only an app that desktop_list_apps returned; call it first";
const WINDOW_ONLY = "window_only: target a window from desktop_list_windows";
const RECENT_MAX = 20;

type Apps = Parameters<typeof launchAllowed>[1];
const str = (v: unknown) => (typeof v === "string" ? v : "");
const fail = (error: string): ToolResult => ({ ok: false, error });
const typed = (tool: string, text: string) => t("drive.typed", { element: tool, count: [...text].length });

/** The text a call types, which is never kept or shown: only its length. A one-character key may be text typed letter by letter. */
function secretOf(tool: string, args: Record<string, unknown>): string | undefined {
  if (tool === "type_text") return str(args.text);
  if (tool === "set_value") return str(args.value);
  if (tool === "press_key" && [...str(args.key)].length === 1) return str(args.key);
  return undefined;
}

/** What the bar and the recent list show for a call. */
function whatOf(tool: string, args: Record<string, unknown>): string {
  const secret = secretOf(tool, args);
  if (secret !== undefined) return typed(tool, secret);
  if (tool === "press_key") return str(args.key);
  if (tool === "hotkey" && Array.isArray(args.keys)) return args.keys.map(str).join("+");
  return "";
}

/** The window a call names, in either of the driver's two shapes (desktop-tools.ts checked the shape). */
const windowArgs = (args: Record<string, unknown>) => (args.target ?? args) as Record<string, unknown>;
function windowOf(args: Record<string, unknown>): string {
  const w = windowArgs(args);
  return `${String(w.pid)}:${String(w.window_id)}`;
}

/** A structured list's rows but Lepons's own, each cut to `keep`: no screenshots, bounds or other paths reach the AI. */
function rowsOf(structured: unknown, list: string, keep: readonly string[], own: ReadonlySet<number>): Array<Record<string, unknown>> {
  const rows = (structured as Record<string, unknown> | null | undefined)?.[list];
  if (!Array.isArray(rows)) return [];
  return rows.filter((row: Record<string, unknown>) => !own.has(row?.pid as number))
    .map((row: Record<string, unknown>) => Object.fromEntries(keep.filter((k) => row?.[k] !== undefined).map((k) => [k, row[k]])));
}
/** list_apps and list_windows keep their data in structuredContent only; the fields the AI needs, per tool. */
const LISTS: Record<string, { list: string; keep: readonly string[] }> = {
  list_apps: { list: "apps", keep: ["name", "bundle_id", "launch_path"] },
  list_windows: { list: "windows", keep: ["app_name", "pid", "window_id", "title"] },
};

export function createDesktopHub(deps: {
  gate: ToolGate;
  /** Turned on and installed: false also while turning off or installing, so nothing asks or starts the exe then. */
  enabled(): boolean;
  /** desktop_off / desktop_broken text; runs exeIntact. */
  exe(): Promise<{ ok: true; path: string } | { ok: false; error: string }>;
  start(exe: string): Promise<CuaChild>;
  release(): Promise<string[]>;
  bar(state: DesktopBarState | undefined): void;
  who(sessionKey: string): string;
  /** Lepons's own processes: its windows (the main window, dialogs, other sessions' terminals) are never a target. */
  ownPids(): ReadonlySet<number>;
  timeoutMs?: number;
  now?: () => number;
}): DesktopHub & { stop(): Promise<void>; endSession(sessionKey: string): Promise<void>; off(): Promise<void> } {
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? DESKTOP_TIMEOUT_MS;
  /** The session holding the desktop: while its child lives, or while calls of it are under way. */
  let owner: string | undefined;
  let child: CuaChild | undefined;
  /** The owner's calls that have started and not returned. */
  let calls = 0;
  /** Bumped by stop, session end and off: calls check it after each wait. */
  let generation = 0;
  /** One per child call in flight: ends its wait on a stop. Removed when the call returns, so no result is kept. */
  const stoppers = new Set<() => void>();
  /** The last child's kill and key release: a new child starts only after it, so the release never lifts its keys. */
  let retiring = Promise.resolve();
  /** The owner's calls, one after another. */
  let queue = Promise.resolve();
  let recent: DesktopBarState["recent"] = [];
  let last = "";
  const listed = new Map<string, Apps>();
  /** Per session, `pid:window_id` of its last desktop_window_state: the one window its element tokens may act on. */
  const windows = new Map<string, string>();

  /** The child is gone or must go: killed first, so no input of it races the key release. */
  const retire = (c: CuaChild) => {
    if (child === c) child = undefined;
    const done = retiring.then(async () => {
      try {
        await c.kill();
      } catch {
        // The keys are released all the same.
      }
      deps.bar(undefined);
      await deps.release();
    });
    retiring = done.catch(() => undefined);
    return done;
  };

  /** Lets the desktop go: running and queued calls end as stopped, the child dies, the bar goes. */
  const drop = async (key: string) => {
    listed.delete(key);
    windows.delete(key);
    if (owner !== key) return;
    generation++;
    for (const stop of stoppers) stop();
    stoppers.clear();
    owner = undefined;
    calls = 0;
    if (child) await retire(child);
    else deps.bar(undefined);
  };

  async function turn(key: string, gen: number, tool: string, args: Record<string, unknown>): Promise<ToolResult> {
    const own = deps.ownPids();
    if (own.has(windowArgs(args).pid as number)) return fail(WINDOW_ONLY);
    if (tool === "launch_app" && !launchAllowed(args, listed.get(key) ?? [])) return fail(NOT_LISTED);
    if (args.element_token !== undefined && windows.get(key) !== windowOf(args)) return fail(WINDOW_ONLY);
    // Died while idle: its bar and held keys go first, as after any other end.
    if (child && !child.alive) await retire(child);
    if (!child) {
      await retiring;
      if (gen !== generation) return fail(STOPPED);
      const exe = await deps.exe();
      if (gen !== generation) return fail(STOPPED);
      if (!exe.ok) return fail(exe.error);
      let started: CuaChild;
      try {
        started = await deps.start(exe.path);
      } catch (err) {
        return fail(`driver_exited: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (gen !== generation) {
        await started.kill();
        return fail(STOPPED);
      }
      child = started;
    }
    const c = child;
    const what = whatOf(tool, args);
    last = what || tool;
    recent.unshift({ at: now(), tool, what });
    recent.length = Math.min(recent.length, RECENT_MAX);
    deps.bar({ key, who: deps.who(key), last, recent: recent.slice() });

    let stopper!: () => void;
    const stopped = new Promise<CallResult>((r) => { stopper = () => r({ ok: false, error: "stopped" }); });
    stoppers.add(stopper);
    let r: CallResult;
    try {
      r = await Promise.race([c.call(tool, args, timeoutMs), stopped]);
    } finally {
      stoppers.delete(stopper);
    }
    if (gen !== generation) return fail(STOPPED);
    if (!r.ok) {
      if (r.error === "too_large") return fail(TOO_LARGE);
      await retire(c);
      return r.error === "timeout" ? fail(TIMEOUT) : driverError(`driver_exited: ${r.detail ?? r.error}`);
    }
    if (r.isError) return driverError(r.content.map((item) => (item.type === "text" ? item.text : "")).filter(Boolean).join("\n") || "desktop_failed");
    if (tool === "list_apps") listed.set(key, rowsOf(r.structured, "apps", ["bundle_id", "launch_path"], own) as Apps);
    if (tool === "get_window_state") windows.set(key, windowOf(args));
    const shown = LISTS[tool];
    if (!shown) return { ok: true, content: r.content };
    // Only the rows: the driver's own text is a summary whose counts include Lepons's windows.
    return { ok: true, content: [{ type: "text", text: JSON.stringify({ [shown.list]: rowsOf(r.structured, shown.list, shown.keep, own) }) }] };

    /** The driver's own words, unless the call typed text: then only its length, as the driver may quote it in any form. */
    function driverError(text: string): ToolResult {
      const secret = secretOf(tool, args);
      return fail(secret === undefined ? text : `${typed(tool, secret)} failed`);
    }
  }

  return {
    async run(key, tool, args, signal) {
      // No question for a feature that is off: the answer could only end in desktop_off.
      if (!deps.enabled()) return fail(OFF);
      const verdict = await deps.gate.check("desktop", key, signal);
      if (!verdict.ok) return verdict;
      if (owner !== undefined && owner !== key) return fail(BUSY);
      if (owner === undefined) {
        // A new holder's bar starts empty: another session's actions are not its own.
        recent = [];
        last = "";
        owner = key;
      }
      calls++;
      const gen = generation;
      const before = queue;
      let leave!: () => void;
      queue = new Promise<void>((r) => { leave = r; });
      try {
        await before;
        if (gen !== generation) return fail(STOPPED);
        return await turn(key, gen, tool, args);
      } finally {
        leave();
        if (gen === generation && --calls === 0 && !child) owner = undefined;
      }
    },
    async stop() {
      const key = owner;
      if (key === undefined) return void deps.bar(undefined);
      // One press, one stopped call: a call in flight reports it, else the gate refuses the next one.
      deps.gate.stop("desktop", key, calls === 0);
      await drop(key);
    },
    endSession: (key) => drop(key),
    async off() {
      listed.clear();
      windows.clear();
      if (owner !== undefined) await drop(owner);
      // A stop or timeout just before may still be lifting keys: done before the app may quit.
      await retiring;
    },
  };
}
