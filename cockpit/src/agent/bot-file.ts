import { delegateAgents, type AgentKind } from "./agents.ts";
import { pictureProblem } from "./bot-pictures.ts";
import { defaultHandle, defaultPermit, handleProblem, MAX_BOT_NAME, type Bot } from "./bots.ts";
import { MAX_SCHEDULE_TEXT, parseWhen } from "./schedule.ts";
import type { BotInput } from "../main/bots.ts";

export const BOT_FILE_EXT = ".lepons-bot";
export const MAX_BOT_FILE = 256 * 1024;
const MAX_JOBS = 20;
const MAX_MEMORY_LINES = 200;
const MAX_MEMORY_LINE = 500;
const MAX_INTRO = 120;

/** What leaves the PC: no machine, folder, 내 LLM, permit, chief, look-around, history. */
export interface BotFile {
  lepons: "bot";
  version: 1;
  name: string;
  handle: string;
  picture: string;
  role: string;
  executor: AgentKind;
  intro?: string;
  /** `when` is a cron. */
  jobs: Array<{ when: string; instructions: string }>;
  memory?: string[];
}

export function botFileText(bot: Bot, memory?: readonly string[]): string {
  const file: BotFile = {
    lepons: "bot", version: 1,
    name: bot.name, handle: bot.handle, picture: bot.picture, role: bot.role, executor: bot.executor,
    ...(bot.intro ? { intro: bot.intro } : {}),
    jobs: bot.jobs.map((j) => ({ when: j.cron, instructions: j.instructions })),
    ...(memory ? { memory: [...memory] } : {}),
  };
  return JSON.stringify(file, null, 2);
}

/** The file comes from someone else: every field is checked and capped, nothing outside BotFile is read. */
export function parseBotFile(text: string): { ok: true; file: BotFile } | { ok: false; error: string } {
  if (text.length > MAX_BOT_FILE) return { ok: false, error: `too_big: over ${MAX_BOT_FILE} characters` };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: "not_json: not a JSON file" }; }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, error: "not_a_bot_file: not a bot file" };
  const o = raw as Record<string, unknown>;
  if (o.lepons !== "bot") return { ok: false, error: "not_a_bot_file: not a bot file" };
  if (o.version !== 1) return { ok: false, error: "newer_version: made by a newer Lepons" };
  const bad = (name: string) => ({ ok: false as const, error: `bad_field: ${name}` });
  if (typeof o.name !== "string" || o.name.trim() === "" || o.name.length > MAX_BOT_NAME) return bad("name");
  if (typeof o.role !== "string" || o.role.trim() === "" || o.role.length > MAX_SCHEDULE_TEXT) return bad("role");
  if (o.intro !== undefined && (typeof o.intro !== "string" || o.intro.trim().length > MAX_INTRO)) return bad("intro");
  if (!Array.isArray(o.jobs) || o.jobs.length > MAX_JOBS) return bad("jobs");
  const jobs: BotFile["jobs"] = [];
  for (const j of o.jobs as unknown[]) {
    const job = (typeof j === "object" && j !== null ? j : {}) as Record<string, unknown>;
    if (typeof job.when !== "string" || typeof job.instructions !== "string" || job.instructions.trim() === "" || job.instructions.length > MAX_SCHEDULE_TEXT) return bad("jobs");
    if (!parseWhen(job.when).ok) return bad("jobs");
    jobs.push({ when: job.when, instructions: job.instructions });
  }
  let memory: string[] | undefined;
  if (o.memory !== undefined) {
    if (!Array.isArray(o.memory) || o.memory.length > MAX_MEMORY_LINES || o.memory.some((l) => typeof l !== "string" || l.length > MAX_MEMORY_LINE)) return bad("memory");
    memory = o.memory as string[];
  }
  const executor = delegateAgents.find((k) => k === o.executor) ?? "claude";
  const picture = typeof o.picture === "string" && pictureProblem(o.picture) === undefined ? o.picture : "";
  return {
    ok: true,
    file: {
      lepons: "bot", version: 1,
      name: o.name, handle: typeof o.handle === "string" ? o.handle : "", picture, role: o.role, executor,
      ...(typeof o.intro === "string" && o.intro ? { intro: o.intro } : {}),
      jobs, ...(memory ? { memory } : {}),
    },
  };
}

/** The bot as it is saved here: this place, asking first, schedules paused, never chief; saveBot's approval still decides. */
export function importInput(file: BotFile, place: { nodeId: string; repoId: string; folder: string }, takenHandles: readonly string[]): BotInput {
  return {
    name: file.name,
    handle: handleProblem(file.handle, takenHandles) === undefined ? file.handle : defaultHandle(file.handle || file.name, takenHandles),
    // a bad picture is "": saveBot then picks one
    picture: file.picture || undefined,
    ...place,
    executor: file.executor,
    role: file.role,
    ...(file.intro ? { intro: file.intro } : {}),
    permit: defaultPermit(file.executor),
    fresh: false,
    jobs: file.jobs.map((j) => ({ when: j.when, instructions: j.instructions, paused: true })),
  };
}
