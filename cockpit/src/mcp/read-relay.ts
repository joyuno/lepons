import type { RepoReadEvent } from "./server.ts";
import type { readSource } from "./catalog.ts";

type Source = NonNullable<ReturnType<typeof readSource>>;

/**
 * Forwards a read to the rail. A start is drawn only when the node may see the folder (`granted`); an end always
 * follows the source its start resolved, even if the folder was removed meanwhile, so no pair stays in flight.
 */
export function readRelay(
  granted: (wireId: string) => boolean,
  resolve: (wireId: string) => Source | undefined,
  send: (read: Omit<RepoReadEvent, "wireId"> & Source) => void,
): (event: RepoReadEvent) => void {
  const open = new Map<string, Source>();
  return ({ wireId, ...read }) => {
    // Must never throw: a throw here would fail the AI's read.
    try {
      const source = read.phase === "end" ? open.get(read.id) : granted(wireId) ? resolve(wireId) : undefined;
      if (read.phase === "end") open.delete(read.id);
      else if (source) open.set(read.id, source);
      if (source) send({ ...read, ...source });
    } catch { /* the trail is cosmetic */ }
  };
}
