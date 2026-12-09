import type { NodeConfig } from "../shared/ipc.ts";
import type { SessionCloseReason, SessionState } from "../session/state.ts";

/** One pinned folder: its PC and its folder, the same shape as the rail's tree keys. */
export function pinKey(nodeId: string, repoId: string): string {
  return `${nodeId}\0${repoId}`;
}

/** The pins saved in localStorage; a bad value is no pins, never a broken start. */
export function savedPins(raw: string | null): string[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((pin): pin is string => typeof pin === "string") : [];
  } catch {
    return [];
  }
}

/** The pins whose PC and folder are both still listed, in pin order, each once. */
export function livePins(pins: string[], nodes: NodeConfig[]): string[] {
  const live = pins.filter((key) => nodes.some((n) => n.repos.some((r) => pinKey(n.id, r.id) === key)));
  return [...new Set(live)];
}

const networkReasons: SessionCloseReason[] = ["refused", "no_route", "dns_failed", "connect_timeout", "unreachable", "connection_lost"];

/** A session the network ended (the PC went away), not one closed on purpose or by its own failure. */
export const cutOff = (state: SessionState): boolean => state.kind === "closed" && networkReasons.includes(state.reason);

/**
 * A PC's "다시 연결" attaches a cut-off session to its tmux again, keeping the AI there with its account and a /login
 * made in it -- only one that was up when it was cut off (`wasUp`): a restart that failed on its way up (an account
 * move, another AI, a new talk) starts anew again rather than going back to the AI it was replacing. Without tmux there
 * is nothing to attach: that one starts anew, as one closed for another reason does.
 */
export const reattaches = (state: SessionState | undefined, node: NodeConfig, wasUp: boolean): boolean =>
  wasUp && state !== undefined && cutOff(state) && node.kind === "ssh" && node.useTmux;

/** A PC is off or cut off when a session could not reach it and none is up or on its way. */
export function looksOffline(states: SessionState[]): boolean {
  return (
    states.some((s) => s.kind === "closed" && networkReasons.includes(s.reason)) &&
    !states.some((s) => s.kind === "ready" || s.kind === "connecting")
  );
}
