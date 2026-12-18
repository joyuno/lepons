import type { AgentAccount } from "../shared/ipc.ts";

/**
 * Whether a PC has a Claude or Codex subscription login: true when either is signed in, false when none is and
 * every answer was definite, undefined when it hangs on an unknown (a timeout, an unreachable shell).
 */
export function hasSubscriptionLogin(accounts: readonly AgentAccount[]): boolean | undefined {
  const own = accounts.filter((account) => account.kind === "claude" || account.kind === "codex");
  if (own.some((account) => account.signedIn === true)) return true;
  // Installed but the CLI did not say, or the shell did not answer.
  return own.some((account) => account.unknown === true || (account.version !== undefined && account.signedIn === undefined)) ? undefined : false;
}

/**
 * A bare `{kind}` is "not installed" or a --version that timed out (setup-info cannot tell them apart). When that
 * would make the answer a no, a CLI whose binary does exist is unknown instead, so a slow start never blocks a login.
 */
export async function bareButInstalledIsUnknown(accounts: readonly AgentAccount[], installed: (kind: AgentAccount["kind"]) => Promise<boolean>): Promise<AgentAccount[]> {
  if (hasSubscriptionLogin(accounts) !== false) return [...accounts];
  return Promise.all(accounts.map(async (account) =>
    (account.kind === "claude" || account.kind === "codex") && account.version === undefined && account.signedIn === undefined && !account.unknown && await installed(account.kind)
      ? { kind: account.kind, unknown: true as const } : account));
}

const TRUE_MS = 60_000;
const FALSE_MS = 10_000;
const UNKNOWN_MS = 5_000;

/** What each PC's login probe last said, so a tick or a save does not run the CLIs each time. An unknown is kept only 5 s, so an unreachable PC is not asked at every tick. */
export class LoginCache {
  readonly #probe: (nodeId: string) => Promise<AgentAccount[]>;
  readonly #now: () => number;
  readonly #known = new Map<string, { value: boolean | undefined; at: number }>();
  readonly #flying = new Map<string, Promise<boolean | undefined>>();

  constructor(probe: (nodeId: string) => Promise<AgentAccount[]>, now: () => number = Date.now) {
    this.#probe = probe;
    this.#now = now;
  }

  #hit(nodeId: string): { value: boolean | undefined } | undefined {
    const hit = this.#known.get(nodeId);
    return hit && this.#now() - hit.at < (hit.value === undefined ? UNKNOWN_MS : hit.value ? TRUE_MS : FALSE_MS) ? hit : undefined;
  }

  /** The last known answer at once; a stale or missing one starts a refresh. */
  get(nodeId: string): boolean | undefined {
    const hit = this.#hit(nodeId);
    if (!hit) void this.check(nodeId);
    return hit ? hit.value : this.#known.get(nodeId)?.value;
  }

  /** A fresh-enough answer, probing when needed; a failed probe reads as unknown. */
  check(nodeId: string): Promise<boolean | undefined> {
    const hit = this.#hit(nodeId);
    if (hit) return Promise.resolve(hit.value);
    const flying = this.#flying.get(nodeId);
    if (flying) return flying;
    const run = this.#probe(nodeId).then(hasSubscriptionLogin, () => undefined).then((value) => {
      this.#known.set(nodeId, { value, at: this.#now() });
      return value;
    }).finally(() => this.#flying.delete(nodeId));
    this.#flying.set(nodeId, run);
    return run;
  }
}
