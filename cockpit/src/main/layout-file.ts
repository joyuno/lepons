/** What layout.json keeps for the next launch. `resume`: closed to restart into an update, so it reopens unasked. `at`: when the sessions really closed, if not when the file was written. */
export type LastLayout = { layout?: string; clean: boolean; resume?: boolean; at?: number };

/**
 * What to write as the window closes, undefined to leave the file as it is. `now` is this run's layout, undefined while
 * the question about the last one is still open: that one stays, to be asked about again.
 */
export function atClose(now: string | undefined, last: LastLayout, closedAt: number | undefined, resume: boolean): LastLayout | undefined {
  if (now !== undefined) return { layout: now, clean: true, ...(resume ? { resume } : {}) };
  // After a crash it is still asked: what was open may be what brought Lepons down.
  return resume && last.clean && last.layout !== undefined ? { layout: last.layout, clean: true, resume, at: closedAt } : undefined;
}
