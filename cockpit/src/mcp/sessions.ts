import type { CandidateRepo } from "./catalog.ts";
import type { PhoneSession } from "../shared/ipc.ts";

/** One AI session an agent may hear of: the phone's scrubbed summary and nothing else of the session. */
export interface SessionRow {
  key: string;
  pc: string;
  folder: string;
  agent?: string;
  bot?: string;
  mood: "working" | "waiting" | "done" | "failed" | "idle";
  goal?: string;
  now?: string;
  result?: string;
  progress?: { files: number; reads: number; commands: number; subagents: number; running: number };
}

const MAX_SESSIONS = 30;

/** AI sessions in a folder the consumer owns or was granted (the reachableRepo rule); a terminal or an unregistered folder never. */
export function reachableSessions(
  sessions: readonly PhoneSession[], candidates: readonly CandidateRepo[], consumerNodeId: string, granted: ReadonlySet<string>,
): SessionRow[] {
  const rows: SessionRow[] = [];
  for (const s of sessions) {
    if (s.terminal || !s.agentName) continue;
    const repo = candidates.find((c) => c.ownerNodeId === s.nodeId && c.repoId === s.repoId);
    if (!repo || !(repo.ownerNodeId === consumerNodeId || granted.has(repo.wireId))) continue;
    const { goal, result, now, progress } = s.summary ?? {};
    rows.push({
      key: s.key, pc: s.pc, folder: s.worktree ?? s.folder, agent: s.agentName,
      ...(s.bot ? { bot: s.bot } : {}), mood: s.mood,
      ...(goal ? { goal } : {}), ...(now ? { now: now.text } : {}), ...(result ? { result } : {}),
      ...(progress ? { progress: { files: progress.files, reads: progress.reads, commands: progress.commands, subagents: progress.subagents, running: progress.running } } : {}),
    });
  }
  return rows;
}

/** The reply text: never a key, and never the caller's own session. */
export function sessionsText(rows: readonly SessionRow[], callerKey: string | undefined): string {
  const others = rows.filter((r) => r.key !== callerKey);
  if (others.length === 0) return "No AI sessions are open in folders you can reach.";
  const shown = others.slice(0, MAX_SESSIONS);
  const out = [`${others.length} AI session${others.length === 1 ? "" : "s"} open in this Lepons window, each summarised at its last change:`];
  for (const r of shown) {
    out.push(`${r.pc} / ${r.folder} — ${r.agent}${r.bot ? ` (bot ${r.bot})` : ""} — ${r.mood}`);
    if (r.goal) out.push(`  goal: ${r.goal}`);
    // A live session's current step matters most; a finished one's result.
    const live = r.mood === "working" || r.mood === "waiting";
    const [first, second] = live ? [["now", r.now], ["result", r.result]] as const : [["result", r.result], ["now", r.now]] as const;
    const pick = first[1] ? first : second;
    if (pick[1]) out.push(`  ${pick[0]}: ${pick[1]}`);
    if (r.progress) {
      const p = r.progress;
      out.push(`  progress: ${p.files} files edited, ${p.reads} reads, ${p.commands} commands, ${p.subagents} subagents (${p.running} running)`);
    }
  }
  if (others.length > shown.length) out.push(`…and ${others.length - shown.length} more`);
  return out.join("\n");
}
