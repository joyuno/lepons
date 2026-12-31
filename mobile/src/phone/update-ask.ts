/** True when x.y.z `a` is later than `b`. */
export const newerVersion = (a: string, b: string): boolean => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

/** The version on Play's page for the app. Play has no public way to ask, so a page that changes shape just says none. */
export const playVersion = (page: string): string | undefined => /\[\[\["(\d+\.\d+\.\d+)"\]\]/.exec(page)?.[1];

/**
 * Whether opening the app asks to update: the store has a later version than this one, and not the one turned down.
 * A TestFlight build is at or past the store's, so it is never asked.
 */
export const shouldAsk = (installed: string, latest: string | undefined, declined: string | undefined): latest is string =>
  latest !== undefined && latest !== declined && newerVersion(latest, installed);
