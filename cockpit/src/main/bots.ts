import { randomUUID } from "node:crypto";
import { posix } from "node:path";

import { CHIEF_REPO, MAX_BOT_NAME, botProfilePath, memoryLines, withMemory, botSlug, defaultHandle, defaultPermit, handleProblem, normalHandle, normalPermit, profileTemplate, withRole, type Bot, type BotJob, type BotPermit } from "../agent/bots.ts";
import { pickPicture, pictureProblem } from "../agent/bot-pictures.ts";
import { MAX_SCHEDULE_TEXT, parseWhen, scheduleTextProblem, type When } from "../agent/schedule.ts";
import type { Machine } from "../machine/machine.ts";
import { inEnglish, t } from "../i18n/i18n.ts";
import { delegateAgents, type AgentKind } from "../agent/agents.ts";
import { validModel } from "../agent/local-llm.ts";
import { changeNote, changesOf, scheduleFromReply, type ApprovalReply, type ApprovalRequest } from "../shared/approval.ts";
import { botKey, type FeedBody } from "../shared/ipc.ts";
import { choiceDecision, type DecisionAnswer } from "../agent/bot-collab.ts";
import type { BotFeedStore, BotStore } from "./stores.ts";
import { tmuxKillCommand } from "../session/tmux.ts";

/** What a bot is made or edited from: the form's or create_bot's fields, jobs still as typed; a kept job carries its id. */
export type BotInput = Omit<Bot, "id" | "slug" | "handle" | "picture" | "permit" | "jobs"> & {
  handle?: string;
  picture?: string;
  permit?: BotPermit;
  jobs: Array<{ id?: string; when: string; instructions: string; paused?: boolean }>;
};

/** How much of a profile already in the folder the question shows. */
const SHOWN_PROFILE = 2000;
/** The intro is one line in lists and the @ menu. */
const MAX_INTRO = 120;

/** Control and text-direction characters, which could hide or reorder text in the approval. Line breaks stay. */
const clean = (text: string): string => text.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f‎‏‪-‮⁦-⁩]/g, "");

export interface BotDeps {
  store: BotStore;
  /** The PC's machine, or undefined when the node is gone. */
  machine(nodeId: string): Machine | undefined;
  /** Whether Lepons can tell if a session's AI is running there: not over SSH without tmux. */
  watched(nodeId: string): boolean;
  /** Whether the PC answers and has the AI, checked before asking and again for an edited AI; an AI's requests only. */
  ready?(machine: Machine, executor: AgentKind): Promise<{ ok: true } | { ok: false; error: string }>;
  /** The 내 LLM ids there are; when given, a bot's llmId must be one. */
  llmIds?(): string[];
  /** The PC's accounts for Claude or Codex (설정 → AI 계정 order); when given, a newly set account must be one. */
  accountIds?(agent: "claude" | "codex"): string[];
  /** The Anthropic keys in 내 API 키: a Claude bot's account may be one, run on a model of its own. */
  anthropicKeys?(): string[];
  /** Whether the bot's PC has a Claude or Codex login (undefined: not known); a 내 LLM bot is saved only without a definite no. */
  subscription?(bot: Pick<Bot, "nodeId">): Promise<boolean | undefined>;
  /**
   * The question; silence is a no. `existing`: a profile already in the folder, clipped. `edited`: allowed as the
   * person changed it, which is checked again from the start before anything is saved.
   */
  approve(bot: Bot, existing?: string): Promise<"allowed" | "refused" | "unanswered" | "schedules" | { edited: BotInput }>;
}

/** The lines the question adds for each switch that is on. */
export const driveNotes = (bot: Pick<Bot, "browser" | "desktop">): string[] => [
  ...(bot.browser ? [t("bot.askDrive", { what: t("bot.allowBrowser") })] : []),
  ...(bot.desktop ? [t("bot.askDrive", { what: t("bot.allowDesktop") })] : []),
];
/** How much of an imported bot's memory its question shows. */
const SHOWN_MEMORY = { lines: 20, chars: 200 };
/** The question's lines for an imported bot's memory, which it will follow: the first 20, each cut at 200 characters, then how many more. */
export function importMemoryNote(lines: readonly string[]): string {
  if (lines.length === 0) return "";
  const shown = lines.slice(0, SHOWN_MEMORY.lines).map((line) => {
    const one = clean(line).replace(/\n/g, " ");
    return one.length > SHOWN_MEMORY.chars ? `${one.slice(0, SHOWN_MEMORY.chars)}…` : one;
  });
  const more = lines.length - shown.length;
  return t("bots.import.memoryLines", { count: lines.length, lines: [...shown, ...(more > 0 ? [t("bots.import.memoryMore", { count: more })] : [])].join("\n") });
}
/**
 * The lines the question adds for the bot's settings: its handle, its 내 LLM, how it asks, and a chief move.
 * Only Claude has a permit for chat and one for scheduled runs; Codex and OpenCode have one.
 */
export function settingNotes(
  bot: Pick<Bot, "handle" | "permit" | "chief" | "llmId" | "executor" | "account">, llmName?: string, chiefNow?: Pick<Bot, "id" | "handle">, accountName?: string,
): string[] {
  const word = (permit: BotPermit["chat"]) => t(`bot.permit.${permit}`);
  return [
    t("bot.askHandle", { handle: bot.handle }),
    ...(bot.llmId !== undefined ? [t("bot.askLlm", { name: llmName ?? bot.llmId })] : []),
    ...(bot.account !== undefined ? [t("bot.askAccount", { name: accountName ?? bot.account })] : []),
    bot.executor === "claude"
      ? t("bot.askPermit", { chat: word(bot.permit.chat), scheduled: word(bot.permit.scheduled) })
      : t("bot.askPermitOne", { permit: word(bot.permit.chat) }),
    ...(bot.chief ? [chiefNow ? t("bot.askChiefMoves", { from: `@${chiefNow.handle}` }) : t("bot.askChief")] : []),
  ];
}
/** A create_bot or update_bot `llm`: a 내 LLM's exact id, else its exact name. */
export function resolveLlm(llms: ReadonlyArray<{ id: string; name: string }>, given: string): { ok: true; id: string } | { ok: false; error: string } {
  const found = llms.find((llm) => llm.id === given) ?? llms.find((llm) => llm.name === given);
  return found ? { ok: true, id: found.id } : { ok: false, error: `unknown_llm: ${given}. Try list_bots.` };
}

/** An update_bot `account`: one of the AI's accounts by exact id, else by its shown name; "" is none (the account order). */
export function resolveAccount(accounts: ReadonlyArray<{ id: string; name: string }>, given: string): { ok: true; id: string | undefined } | { ok: false; error: string } {
  if (given === "") return { ok: true, id: undefined };
  const found = accounts.find((one) => one.id === given) ?? accounts.find((one) => one.name === given);
  return found ? { ok: true, id: found.id } : { ok: false, error: `unknown_account: ${given}. The names are in Lepons' 설정 → AI 계정.` };
}

/** list_bots: one block a bot (the hidden helper left out), then the 내 LLMs create_bot can name. Only Claude has two permits. */
export function botReport(bots: readonly Bot[], llms: ReadonlyArray<{ id: string; name: string }>): string {
  const blocks = bots.filter((bot) => !bot.helper).map((bot) => {
    const llmName = llms.find((llm) => llm.id === bot.llmId)?.name ?? bot.llmId;
    const permit = bot.executor === "claude" ? `chat:${bot.permit.chat} scheduled:${bot.permit.scheduled}` : `permit:${bot.permit.chat}`;
    const head = `${bot.id}  ${bot.name}  @${bot.handle}  ${bot.folder}  ${bot.executor}${bot.llmId !== undefined ? ` (${llmName})` : ""}  ${permit}${bot.chief ? "  chief" : ""}${bot.paused ? "  (paused)" : ""}`;
    return [head, `  role: ${bot.role}`, ...bot.jobs.map((job) => `  ${job.cron}: ${job.instructions}${job.paused ? "  (paused)" : ""}`)].join("\n");
  });
  const mine = llms.length > 0 ? `\n\nMy LLMs (create_bot llm): ${llms.map((llm) => `${llm.id} ${llm.name}`).join("; ")}` : "";
  return (blocks.length > 0 ? blocks.join("\n\n") : "No bots.") + mine;
}
/** Whether the bot a session key belongs to has `kind` on; false when the key is no bot's or the bot is gone. */
export function botAllowsKey(list: readonly Bot[], key: string, kind: "browser" | "desktop"): boolean {
  return list.some((bot) => botKey(bot) === key && bot[kind] === true);
}
/** Whether a bot's session starts with permission prompts skipped: only from its permit, whoever opens it. */
export const botLaunchBypass = (bot: Pick<Bot, "permit">): boolean => bot.permit.chat === "auto";
/** Whether a permission request is allowed without the person: a Claude bot that asks in chat, while its scheduled run is going. */
export const runAllows = (bot: Pick<Bot, "permit" | "executor">, running: boolean): boolean =>
  running && bot.executor === "claude" && bot.permit.chat === "ask" && bot.permit.scheduled === "auto";
/**
 * Whether a hook's card is answered "allow" by itself: a permission, in a bot's session (`bot`: the bot whose key it is),
 * during its scheduled run typed at `typedAt`, with no input from the person there since (`lastInput`): their own turn asks.
 */
export const scheduledAllow = (a: { bot: Pick<Bot, "permit" | "executor"> | undefined; card: { kind: string } | undefined; typedAt: number | undefined; lastInput: number | undefined }): boolean =>
  a.bot !== undefined && a.card?.kind === "permission" && a.typedAt !== undefined && (a.lastInput ?? -Infinity) < a.typedAt && runAllows(a.bot, true);
const withDriveNotes = <T extends { notes: string[] }>(described: T, bot: Pick<Bot, "browser" | "desktop">): T => ({ ...described, notes: [...described.notes, ...driveNotes(bot)] });

/**
 * BotDeps.approve as the app's approval dialog (an AI's create_bot or update_bot): the bot as saveBot made it is
 * shown, and what comes back allowed with changes is the input saveBot checks again. `note`: what the person
 * changed, from the first request to the last answer, in English for the AI. `schedules`: the person made the bot's
 * jobs schedules instead (schedulesInstead makes them); saveBot then makes no bot.
 */
export function approveInDialog(
  ask: (request: ApprovalRequest) => Promise<ApprovalReply>,
  describe: (bot: Bot, existing?: string) => { source: string; machine: string; editing: boolean; notes: string[]; canSchedule: boolean },
): { approve: BotDeps["approve"]; note(): string; schedules(): Extract<ApprovalReply, { as: "schedules" }> | undefined } {
  let first: ApprovalRequest | undefined;
  let last: Extract<ApprovalReply, { as: "bot" | "schedules" }> | undefined;
  let instead: Extract<ApprovalReply, { as: "schedules" }> | undefined;
  const approve: BotDeps["approve"] = async (bot, existing) => {
    const request: ApprovalRequest = {
      kind: "bot", ...withDriveNotes(describe(bot, existing), bot), folder: bot.folder, name: bot.name, handle: bot.handle, executor: bot.executor, role: bot.role,
      jobs: bot.jobs.map((job) => ({ id: job.id, when: job.cron, instructions: job.instructions })),
    };
    first ??= request;
    const reply = await ask(request);
    if (reply.answer !== "allowed") return reply.answer;
    // replyOf gives a bot request no other shape.
    if (reply.as === "schedule") return "refused";
    last = reply;
    if (reply.as === "schedules") {
      instead = reply;
      return "schedules";
    }
    if (changesOf(request, reply).length === 0) return "allowed";
    return {
      edited: {
        nodeId: bot.nodeId, repoId: bot.repoId, folder: bot.folder, fresh: bot.fresh, ...(bot.linked ? { linked: bot.linked } : {}),
        name: reply.name, executor: reply.executor, role: reply.role,
        // What the person did not change stays: the dialog edits only the name, AI, role and jobs.
        jobs: reply.jobs.map((job) => {
          const paused = bot.jobs.find((kept) => kept.id === job.id)?.paused;
          return paused === undefined ? job : { ...job, paused };
        }),
        handle: bot.handle, picture: bot.picture, permit: bot.permit,
        ...(bot.intro !== undefined ? { intro: bot.intro } : {}), ...(bot.llmId !== undefined ? { llmId: bot.llmId } : {}),
        ...(bot.account !== undefined ? { account: bot.account } : {}),
        ...(bot.model !== undefined ? { model: bot.model } : {}),
        ...(bot.chief ? { chief: true } : {}), ...(bot.lookAround !== undefined ? { lookAround: bot.lookAround } : {}),
        ...(bot.browser !== undefined ? { browser: bot.browser } : {}), ...(bot.desktop !== undefined ? { desktop: bot.desktop } : {}),
      },
    };
  };
  return { approve, note: () => first && last ? inEnglish(() => changeNote(changesOf(first!, last!), t)) : "", schedules: () => instead };
}

/**
 * A bot request the person allowed as schedules: each job one, in the same folder with the same AI, the role in
 * front of its instructions so the job still means what it meant in the bot. Every one is checked again as
 * schedule_task checks one before the first is saved; `save` makes one (already allowed: no second question).
 */
export async function schedulesInstead(
  reply: Extract<ApprovalReply, { as: "schedules" }>,
  save: (schedule: { when: When; cron: string; instructions: string; name: string }) => Promise<{ ok: true; id: string } | { ok: false; error: string }>,
): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  if (reply.role.trim() === "") return { ok: false, error: "no_role: the role goes in front of each job's instructions" };
  if (reply.jobs.length === 0) return { ok: false, error: "no_jobs: there is no job to make a schedule of" };
  const checked = [];
  for (const [index, job] of reply.jobs.entries()) {
    // The job itself must say what to do: the role in front of it says only what for.
    const empty = scheduleTextProblem(job.instructions);
    if (empty) return { ok: false, error: empty };
    const one = scheduleFromReply({
      answer: "allowed", as: "schedule", when: job.when, instructions: `${reply.role.trim()}\n\n${job.instructions.trim()}`,
      name: reply.jobs.length === 1 ? reply.name.trim() : `${reply.name.trim()} ${index + 1}`,
    });
    if (!one.ok) return one;
    checked.push(one);
  }
  const ids: string[] = [];
  for (const { when, cron, instructions, name } of checked) {
    const saved = await save({ when, cron, instructions, name });
    if (!saved.ok) return { ok: false, error: ids.length === 0 ? saved.error : `${saved.error} (made before it: schedule ids ${ids.join(", ")})` };
    ids.push(saved.id);
  }
  return { ok: true, ids };
}

/** Each kept job's pause as `current` has it, where it moved there from `previous` while the question was open. */
const pausesNow = <J extends { id?: string; paused?: boolean }>(list: J[], previous: Bot | undefined, current: Bot | undefined): J[] => list.map((job) => {
  const was = previous?.jobs.find((one) => one.id === job.id);
  const now = current?.jobs.find((one) => one.id === job.id);
  if (!was || !now || was.paused === now.paused) return job;
  const { paused: _paused, ...rest } = job;
  return (now.paused === undefined ? rest : { ...rest, paused: now.paused }) as J;
});

/**
 * Makes a bot, or rewrites `editing`, once someone at this PC says yes. The
 * profile's role section is made the approved role; the rest of the file, the
 * memory the bot has been filling above all, is kept as it is.
 */
export async function saveBot(deps: BotDeps, input: BotInput, editing?: string): Promise<{ ok: true; bot: Bot } | { ok: false; error: string }> {
  // The name is typed inside quotes in every run's preamble: nothing in it may close them or reach a shell.
  const name = clean(input.name).replace(/[\n"`$;\\]/g, "").trim();
  const role = clean(input.role);
  if (!name) return { ok: false, error: "no_name: a bot needs a name" };
  if (name.length > MAX_BOT_NAME) return { ok: false, error: `name_too_long: a bot's name must be at most ${MAX_BOT_NAME} characters` };
  const typed = input.jobs.map((job) => ({ id: job.id, when: job.when, instructions: clean(job.instructions), paused: job.paused }));
  // Shown whole in the approval, so each must fit a dialog (same limit as schedules).
  if ([role, ...typed.map((job) => job.instructions)].some((text) => text.length > MAX_SCHEDULE_TEXT)) {
    return { ok: false, error: `too_long: the role and each job's instructions must be at most ${MAX_SCHEDULE_TEXT} characters, so the approval can show them whole` };
  }
  const intro = input.intro === undefined ? undefined : clean(input.intro).trim();
  if ((intro ?? "").length > MAX_INTRO) return { ok: false, error: `intro_long: the intro must be at most ${MAX_INTRO} characters` };
  const previous = editing === undefined ? undefined : deps.store.get(editing);
  if (editing !== undefined && !previous) return { ok: false, error: `unknown_bot: ${editing}` };
  // The hidden helper is not one of the bots a handle or picture is told apart from.
  const others = deps.store.list().filter((other) => other.id !== editing && !other.helper);
  const badHandle = input.handle === undefined ? undefined : handleProblem(input.handle, others.map((other) => other.handle));
  if (badHandle) return { ok: false, error: badHandle };
  const badPicture = input.picture === undefined ? undefined : pictureProblem(input.picture);
  if (badPicture) return { ok: false, error: badPicture };
  // A key given as undefined clears what the bot had, as the spread below does.
  const llmId = "llmId" in input ? input.llmId : previous?.llmId;
  if (llmId !== undefined && input.executor !== "opencode") return { ok: false, error: `llm_needs_opencode: a 내 LLM runs only in OpenCode, not ${input.executor}` };
  if (llmId !== undefined && deps.llmIds && !deps.llmIds().includes(llmId)) return { ok: false, error: `unknown_llm: ${llmId}` };
  // An account belongs to its AI: another AI goes back to the order unless an account came with it.
  const given = "account" in input ? input.account : previous?.account;
  const account = input.executor !== "claude" && input.executor !== "codex" ? undefined
    : previous && previous.executor !== input.executor && given === previous.account ? undefined : given;
  // An Anthropic key as the account: the bot runs Claude on it with its own model (API billing). One kept from before
  // stays even once the key is gone, so the run says so instead of quietly going back to the account order.
  const onKey = account !== undefined && input.executor === "claude"
    && (deps.anthropicKeys?.().includes(account) === true || (account === previous?.account && previous.model !== undefined));
  const model = onKey ? ("model" in input ? input.model : previous?.model) : undefined;
  if (onKey && (model === undefined || !validModel(model))) return { ok: false, error: "no_model: a bot on an API key needs a model" };
  if (!onKey && account !== undefined && account !== previous?.account && deps.accountIds && !deps.accountIds(input.executor as "claude" | "codex").includes(account)) {
    return { ok: false, error: `unknown_account: ${account}` };
  }
  // A job kept through an edit keeps its id (once), so a run queued or due for it is not lost; a new row, or an id
  // that is not this bot's, gets a new one.
  const known = new Set(previous?.jobs.map((job) => job.id));
  const jobs: BotJob[] = [];
  for (const job of typed) {
    const parsed = parseWhen(job.when);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const keptJob = job.id !== undefined && known.delete(job.id) ? previous?.jobs.find((each) => each.id === job.id) : undefined;
    const id = keptJob ? keptJob.id : `j-${randomUUID().slice(0, 8)}`;
    const paused = job.paused ?? keptJob?.paused;
    jobs.push({ id, when: parsed.when, cron: parsed.cron, instructions: job.instructions, ...(paused !== undefined ? { paused } : {}) });
  }
  const machine = deps.machine(input.nodeId);
  if (!machine) return { ok: false, error: "unknown_node" };
  // Unwatched, an AI that quit or never started leaves a shell, and the run's text would run there as commands.
  if (!deps.watched(input.nodeId)) return { ok: false, error: "no_tmux: a bot needs tmux on a remote PC, so Lepons can tell its AI is running; install tmux on that PC first" };
  // What cannot run is not put to the person; an edited AI is checked here again before it is saved.
  const ready = await deps.ready?.(machine, input.executor);
  if (ready && !ready.ok) return ready;
  if ((llmId !== undefined || model !== undefined) && (await deps.subscription?.({ nodeId: input.nodeId })) === false) return { ok: false, error: "needs_login: a 내 LLM bot needs a Claude or Codex login on this PC" };
  const permit = normalPermit(input.permit ?? previous?.permit ?? defaultPermit(input.executor), input.executor);
  // The AI still running in the row's session, when an edit changed it or how it asks in chat: the next run closes that one first.
  // retired equal to the executor is a permit change still waiting for its run: an unrelated edit keeps it.
  const retiredOf = (row: Bot | undefined): Bot["retired"] => {
    const running = row?.retired ?? row?.executor;
    // A key or model picked or dropped: the running session is on the old one.
    const keyMoved = row !== undefined && (row.model !== model || (model !== undefined && row.account !== account));
    return running !== undefined && (running !== input.executor || permit.chat !== row!.permit.chat || row!.retired === row!.executor || keyMoved) ? running : undefined;
  };
  const retired = retiredOf(previous);
  const { retired: _retired, chief: _chief, account: _account, model: _model, ...base } = { ...previous, ...input };
  // The slug makes the session and the profile file, so a second bot of one name in a folder gets -2, -3 ...
  // An edit in its own folder keeps its slug whatever an older twin has: its profile file is never made anew.
  const root = previous?.slug ?? botSlug(name);
  const moved = !previous || previous.nodeId !== input.nodeId || previous.repoId !== input.repoId;
  const freeSlug = (from: string): string => {
    const taken = new Set(deps.store.list().filter((other) => other.id !== editing && other.nodeId === input.nodeId && other.repoId === input.repoId).map((other) => other.slug));
    let slug = from;
    for (let n = 2; taken.has(slug); n++) slug = `${root}-${n}`;
    return slug;
  };
  const bot: Bot = {
    ...base, name, role, jobs, id: editing ?? `b-${randomUUID().slice(0, 8)}`, slug: moved ? freeSlug(root) : root,
    handle: input.handle !== undefined ? normalHandle(input.handle) : previous?.handle ?? defaultHandle(name, others.map((other) => other.handle)),
    picture: input.picture ?? previous?.picture ?? pickPicture(others.map((other) => other.picture)),
    permit,
    ...(intro !== undefined ? { intro } : {}),
    ...(account !== undefined ? { account } : {}),
    ...(model !== undefined ? { model } : {}),
    ...((input.chief ?? previous?.chief) === true ? { chief: true } : {}),
    ...(retired ? { retired } : {}) };

  let profile = botProfilePath(bot.folder, bot.slug);
  const read = async () => {
    const got = await machine.readText(profile);
    return got.ok ? got : { ok: false as const, error: `${got.reason}: could not read the bot's profile file${got.detail ? ` (${got.detail})` : ""}` };
  };
  // A new bot may find a file of that name already there: it is shown, and kept only after a yes.
  let shown: string | undefined;
  if (!previous) {
    const there = await read();
    if (!there.ok) return there;
    const text = there.contents === undefined ? undefined : clean(there.contents);
    shown = text !== undefined && text.length > SHOWN_PROFILE ? `${text.slice(0, SHOWN_PROFILE)}\n…` : text;
  }

  const answer = await deps.approve(bot, shown);
  if (answer === "refused") return { ok: false, error: "refused: the operator said no to this bot" };
  if (answer === "unanswered") return { ok: false, error: "approval_needed: this bot needs a yes in the Lepons window on this PC, and none came. Ask the operator, then try again." };
  if (answer === "schedules") return { ok: false, error: "schedules: the operator made this bot's jobs schedules instead" };
  // Every check again on what the person allowed. A renamed bot finding a profile file the question did not show
  // asks again, showing it: its memory would otherwise be kept unseen.
  if (answer !== "allowed") {
    // The dialog asks for a role and a task in each row; what it sends is not trusted to have them.
    if (answer.edited.role.trim() === "") return { ok: false, error: "no_role: a bot needs a role" };
    const problem = answer.edited.jobs.map((job) => scheduleTextProblem(job.instructions)).find((each) => each !== undefined);
    if (problem) return { ok: false, error: problem };
    // The new run reads the row as it is now; a job paused meanwhile stays paused.
    const edited = { ...answer.edited, jobs: pausesNow(answer.edited.jobs, previous, editing === undefined ? undefined : deps.store.get(editing)) };
    return saveBot({ ...deps, approve: async (again, there) => there === undefined || there === shown ? "allowed" : deps.approve(again, there) }, edited, editing);
  }

  // The question may have been open a while: checked again against the bots as they are now, and saved onto the row as
  // it is now. A pause or a restart done meanwhile stays; saves at once never share a handle, slug or picture.
  // ponytail: the profile write below still awaits; two yeses within that round trip could both pass. Chain saves per PC if seen.
  const current = editing === undefined ? undefined : deps.store.get(editing);
  if (editing !== undefined && !current) return { ok: false, error: `unknown_bot: ${editing}` };
  const othersNow = deps.store.list().filter((other) => other.id !== editing && !other.helper);
  const clash = handleProblem(bot.handle, othersNow.map((other) => other.handle));
  if (clash?.startsWith("handle_taken")) return { ok: false, error: clash };
  const slug = moved ? freeSlug(bot.slug) : bot.slug;
  const paused = current && current.paused !== previous!.paused ? current.paused : bot.paused;
  const retiredNow = current && retiredOf(current);
  const { paused: _paused, retired: _was, ...kept } = bot;
  const saved: Bot = {
    ...kept, slug, jobs: pausesNow(bot.jobs, previous, current),
    picture: input.picture === undefined && previous?.picture === undefined && othersNow.some((other) => other.picture === bot.picture) ? pickPicture(othersNow.map((other) => other.picture)) : bot.picture,
    ...(paused !== undefined ? { paused } : {}),
    ...(retiredNow ? { retired: retiredNow } : {}),
  };
  profile = botProfilePath(saved.folder, saved.slug);

  // create makes no parent folders, and a new folder has no .lepons/bots yet.
  try {
    await machine.makeDirs(posix.dirname(profile));
  } catch (error) {
    return { ok: false, error: `write_failed: could not make the bot's profile folder (${error instanceof Error ? error.message : String(error)})` };
  }
  // Read again: the bot may have added to its memory while the question was up.
  const now = await read();
  if (!now.ok) return now;
  // Another bot of this name took the slug meanwhile, and a file the question never showed is at the next one.
  if (slug !== bot.slug && now.contents !== undefined) return { ok: false, error: "changed: another bot of this name was made in this folder while the question was open; try again" };
  // Only a changed role is written: a hand edit to the role section stays otherwise.
  const next = now.contents === undefined ? undefined : previous?.role === role ? now.contents : withRole(now.contents, role);
  const wrote = now.contents === undefined ? await machine.create(profile, profileTemplate(name, role))
    : next === now.contents ? { ok: true as const } : await machine.overwrite(profile, next!);
  if (!wrote.ok) return { ok: false, error: `${wrote.reason}: could not write the bot's profile file${wrote.detail ? ` (${wrote.detail})` : ""}` };
  // One chief per PC.
  if (saved.chief) for (const other of deps.store.list()) if (other.chief && other.id !== saved.id) {
    const { chief: _was, ...rest } = other;
    deps.store.set(rest);
  }
  deps.store.set(saved);
  return { ok: true, bot: saved };
}

/**
 * One timetable of a bot added, edited or removed without the whole bot's approval. A new job or new instructions
 * ask `approveJob` about that job alone; a time-only edit or a removal ask nothing. The save is still saveBot's, with
 * every check, and the rest of the bot as it is.
 */
export async function saveBotJob(
  deps: BotDeps & { approveJob(bot: Bot, job: BotJob): Promise<"allowed" | "refused"> },
  botId: string,
  change: { job: { id?: string; when: string; instructions: string; paused?: boolean } } | { remove: string },
): Promise<{ ok: true; bot: Bot } | { ok: false; error: string }> {
  const seen = deps.store.get(botId);
  if (!seen) return { ok: false, error: `unknown_bot: ${botId}` };
  let edit: { old: BotJob | undefined } | undefined;
  if ("remove" in change) {
    if (!seen.jobs.some((job) => job.id === change.remove)) return { ok: false, error: `unknown_job: ${change.remove}` };
  } else {
    const parsed = parseWhen(change.job.when);
    if (!parsed.ok) return parsed;
    const problem = scheduleTextProblem(clean(change.job.instructions));
    if (problem) return { ok: false, error: problem };
    const old = seen.jobs.find((job) => job.id === change.job.id);
    edit = { old };
    if (!old || old.instructions.trim() !== clean(change.job.instructions).trim()) {
      const shown: BotJob = { id: old?.id ?? "", when: parsed.when, cron: parsed.cron, instructions: clean(change.job.instructions).trim() };
      if ((await deps.approveJob(seen, shown)) !== "allowed") return { ok: false, error: "refused" };
    }
  }
  // The question may have been open a while: the change goes onto the bot as it is now, never onto the one first read.
  const bot = deps.store.get(botId);
  if (!bot) return { ok: false, error: `unknown_bot: ${botId}` };
  let jobs: BotInput["jobs"] = bot.jobs.map((job) => ({ id: job.id, when: job.cron, instructions: job.instructions, ...(job.paused !== undefined ? { paused: job.paused } : {}) }));
  if ("remove" in change) {
    if (!bot.jobs.some((job) => job.id === change.remove)) return { ok: false, error: `unknown_job: ${change.remove}` };
    jobs = jobs.filter((job) => job.id !== change.remove);
  } else if (edit!.old) {
    const now = bot.jobs.find((job) => job.id === edit!.old!.id);
    if (!now || now.instructions !== edit!.old.instructions) return { ok: false, error: `changed: the job changed while the question was open: ${edit!.old.id}` };
    jobs = jobs.map((job) => (job.id === now.id ? { ...change.job, id: now.id } : job));
  } else {
    jobs = [...jobs, { ...change.job, id: undefined }];
  }
  const { id: _id, slug: _slug, retired: _retired, ...rest } = bot;
  return saveBot({ ...deps, approve: async () => "allowed" }, { ...rest, jobs }, botId);
}

type MemoryDone = { ok: true; lines: string[] } | { ok: false; error: string };
const readProfile = async (machine: Machine, bot: Bot): Promise<{ ok: true; contents: string } | { ok: false; error: string }> => {
  const got = await machine.readText(botProfilePath(bot.folder, bot.slug));
  if (!got.ok) return { ok: false, error: `${got.reason}: could not read the bot's profile file${got.detail ? ` (${got.detail})` : ""}` };
  return got.contents === undefined ? { ok: false, error: "no_profile: the bot has no profile file yet" } : { ok: true, contents: got.contents };
};

/** The lines under "## 기억" in the bot's profile file, on whichever machine the bot lives. */
export async function readMemory(machine: Machine, bot: Bot): Promise<MemoryDone> {
  const got = await readProfile(machine, bot);
  return got.ok ? { ok: true, lines: memoryLines(got.contents) } : got;
}

/** Writes `after` only if the memory still is `before`: a line the bot added meanwhile is refused as `changed`, never overwritten. */
export async function saveMemory(machine: Machine, bot: Bot, before: readonly string[], after: readonly string[]): Promise<MemoryDone> {
  const now = await readProfile(machine, bot);
  if (!now.ok) return now;
  const current = memoryLines(now.contents);
  if (current.length !== before.length || current.some((line, i) => line !== before[i])) return { ok: false, error: "changed: the bot's memory changed since it was read" };
  const next = withMemory(now.contents, after);
  const lines = memoryLines(next);
  if (lines.length > 200 || lines.some((line) => line.length > 500)) return { ok: false, error: "too_long: memory may hold 200 lines of 500 characters" };
  const wrote = await machine.overwrite(botProfilePath(bot.folder, bot.slug), next);
  return wrote.ok ? { ok: true, lines } : { ok: false, error: `${wrote.reason}: could not write the bot's profile file${wrote.detail ? ` (${wrote.detail})` : ""}` };
}

/**
 * The window started a bot's session again for its edit: `retired` is done with, as after a scheduled run's reopen.
 * Only for the AI it was started again for: an edit saved meanwhile keeps its own. No approval: it only forgets a restart.
 */
export function retiredDone(store: BotStore, id: string, retired: AgentKind): void {
  const bot = store.get(id);
  if (!bot || bot.retired !== retired) return;
  const { retired: _retired, ...rest } = bot;
  store.set(rest);
}

/**
 * The command that closes the tmux session an edit's replaced AI (`retired`) left under the bot's name on an SSH PC; a
 * new AI's restart leaves it running. That one named session only, never the tmux server. Undefined: nothing to close.
 */
export function retiredKillCommand(bot: Pick<Bot, "nodeId" | "repoId" | "slug" | "retired">, node: { kind: string; useTmux?: boolean; darwin?: boolean }): string | undefined {
  return bot.retired && node.kind === "ssh" && node.useTmux ? tmuxKillCommand(botKey(bot), bot.retired, node.darwin) : undefined;
}

/**
 * The default 총괄 as saveBot takes it, made at start with no question: in Lepons' own `folder` (CHIEF_REPO), on the
 * PC's AI when that one takes bots, else Claude. Undefined while some bot is 총괄 (the role may have moved), and once
 * the default one is there, 총괄 or not: it is made once.
 */
export function defaultChiefInput(node: { id: string; agent: AgentKind }, folder: string, list: readonly Bot[]): BotInput | undefined {
  if (list.some((bot) => bot.chief || bot.repoId === CHIEF_REPO)) return undefined;
  const taken = list.filter((bot) => !bot.helper).map((bot) => bot.handle);
  const handle = ["리더", "leader"].find((h) => !handleProblem(h, taken));
  return {
    chief: true, name: t("bots.room.chief"), ...(handle ? { handle } : {}),
    nodeId: node.id, repoId: CHIEF_REPO, folder, executor: delegateAgents.includes(node.agent) ? node.agent : "claude",
    role: t("bot.chiefRole"), fresh: false, jobs: [],
  };
}

/**
 * The default leader of an install from before the rename, as an edit to save (`id` is the bot): still called 총괄 by
 * handle and carrying a default name (총괄, Chief, 总管: the person never renamed it) it becomes 리더, when that handle is free. Undefined: nothing to do.
 */
export function leaderRename(list: readonly Bot[]): { id: string; input: BotInput } | undefined {
  const bot = list.find((each) => each.repoId === CHIEF_REPO && !each.helper);
  if (!bot || bot.handle !== "총괄" || !["총괄", "Chief", "总管"].includes(bot.name)) return undefined;
  if (handleProblem("리더", list.filter((each) => each.id !== bot.id && !each.helper).map((each) => each.handle))) return undefined;
  const { id, slug: _slug, retired: _retired, handle: _handle, jobs, ...rest } = bot;
  return { id, input: { ...rest, name: t("bots.room.chief"), handle: "리더", jobs: jobs.map((job) => ({ id: job.id, when: job.cron, instructions: job.instructions, ...(job.paused !== undefined ? { paused: job.paused } : {}) })) } };
}

/** Takes a bot off the list once its session is stopped, over tmux too: a bot left running would go on working, unseen and without asking. */
export async function removeBot(store: BotStore, id: string, stop: (bot: Bot) => Promise<void>): Promise<{ ok: true } | { ok: false; error: string }> {
  const bot = store.get(id);
  if (!bot) return { ok: false, error: `unknown_bot: ${id}` };
  // The default 총괄 lives in Lepons' own folder, which no folder list shows: it stays, renamed or not.
  if (bot.repoId === CHIEF_REPO) return { ok: false, error: "default_chief: the default chief cannot be removed" };
  try {
    await stop(bot);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  store.remove(id);
  return { ok: true };
}

type RunBody = "done" | "skipped" | "missed" | "needs_approval";

/** What a run's push puts in 내가 볼 것: a miss, a skip (never a pause or an edit: the person's own doing), a wait at an approval prompt. */
export function feedOfRun(body: RunBody, run: { jobId: string; at: string; reason?: string }): FeedBody | undefined {
  if (body === "missed") return { kind: "missed", jobId: run.jobId, due: run.at };
  if (body === "needs_approval") return { kind: "failed", jobId: run.jobId, reason: "needs_approval" };
  if (body === "skipped" && run.reason !== "paused" && run.reason !== "edited") return { kind: "failed", jobId: run.jobId, reason: run.reason ?? "" };
  return undefined;
}

/** Settles the approval waits of one bot, or with none of every bot: at start, no run of the last Lepons is still waiting. */
export const settleApprovalWaits = (feed: BotFeedStore, botId?: string): void =>
  feed.settleWhere((item) => item.kind === "failed" && item.reason === "needs_approval" && (botId === undefined || item.botId === botId));

/**
 * Puts a run's push in the feed. A run that ends settles its approval wait: one run at a time a bot, so any open one is its.
 * A job skipped as busy or edited away never ran: the run under way, perhaps the waiting one, goes on.
 */
export function noteRun(feed: BotFeedStore, botId: string, body: RunBody, run: { jobId: string; at: string; reason?: string }): void {
  if (body === "done" || (body === "skipped" && run.reason !== "busy" && run.reason !== "edited")) settleApprovalWaits(feed, botId);
  const item = feedOfRun(body, run);
  if (item) feed.add(botId, item);
}

/**
 * Answers a feed item: a miss `run`/`skip` through `settleMissed` (which settles every miss of the bot), a failed run `retry`/`dismiss`,
 * a card `pick:<n>`/`text:<words>`/`dismiss` through `decide`, a suggestion `start`/`skip` through `suggestion` (both settle it themselves).
 * A retry that cannot start stays open.
 */
export async function answerFeed(
  feed: BotFeedStore,
  id: string,
  choice: string,
  deps: {
    settleMissed(botId: string, run: boolean): Promise<void>;
    runNow(botId: string, jobId: string): Promise<void>;
    /** BotCollab's. Called with no await after the done-check above, so nothing settles the item in between. */
    decide(id: string, answer: DecisionAnswer): { ok: true } | { ok: false; error: string };
    suggestion(id: string, start: boolean): { ok: true } | { ok: false; error: string };
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const item = feed.list().find((each) => each.id === id);
  if (!item) return { ok: false, error: `unknown_feed: ${id}` };
  if (item.done) return { ok: false, error: `already: ${item.done.choice ?? "settled"}` };
  const answer = choiceDecision(choice);
  try {
    if (item.kind === "missed" && (choice === "run" || choice === "skip")) await deps.settleMissed(item.botId, choice === "run");
    else if (item.kind === "failed" && (choice === "retry" || choice === "dismiss")) {
      if (choice === "retry") await deps.runNow(item.botId, item.jobId);
      feed.settle(id, choice);
    } else if (item.kind === "decision" && answer) return deps.decide(id, answer);
    else if (item.kind === "suggestion" && (choice === "start" || choice === "skip")) return deps.suggestion(id, choice === "start");
    else return { ok: false, error: `unsupported: ${item.kind} ${choice}` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  return { ok: true };
}
