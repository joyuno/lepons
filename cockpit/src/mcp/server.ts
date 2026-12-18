import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { sharedReads } from "../machine/machine.ts";
import { maxReadBytes } from "../read/envelope.ts";
import { grepHistory, HISTORY, historyIndex, historyPath, lastPart, readHistory, type HistorySource } from "../read/sessions.ts";
import type { RepoCatalog, SharedRepo } from "./catalog.ts";
import { delegateAgents, type AgentKind } from "../agent/agents.ts";
import { handleProblem } from "../agent/bots.ts";
import type { AskYouRequest } from "../agent/bot-collab.ts";
import { pictureProblem } from "../agent/bot-pictures.ts";
import { MAX_SCHEDULE_TEXT, parseWhen, type When } from "../agent/schedule.ts";
import type { BrowserHub } from "../main/browser-drive.ts";
import { runOwner, SESSION_HEADER } from "./caller.ts";
import { callerOf, DRIVE_RULES, registerBrowserTools } from "./browser-tools.ts";
import { registerDesktopTools, type DesktopHub } from "./desktop-tools.ts";
import { lineRange } from "./read-lines.ts";
import { sessionsText, type SessionRow } from "./sessions.ts";

/** The desktop tools' rules, in the instructions of this PC's endpoint only. */
export const DESKTOP_RULES =
  "desktop_* tools act on one window you name, on the user's screen, and the user can stop them at any time. " +
  "Before paying, deleting, sending or signing in, stop and ask in the chat. Typed text is not kept; never type passwords.";

/**
 * Cross-machine delegation, mediated by the cockpit.
 *
 * The MCP layer never touches sessions or transcripts itself -- it hands the
 * request to this hub, which main implements against its session table and
 * transcript readers. Delegation deliberately does NOT grant writes: the
 * instructions are typed into the target machine's own agent session, and
 * that agent edits its own checkout.
 */
export interface DelegationHub {
  delegate(
    wireId: string,
    instructions: string,
    executor?: AgentKind,
  ): Promise<{ ok: true; id: string; detail: string } | { ok: false; error: string }>;
  check(id: string): Promise<{ ok: true; report: string } | { ok: false; error: string }>;
  /**
   * Puts a schedule on the folder's machine, once someone at this PC says yes (agent/schedule.ts). They may
   * edit it first, or make it a bot: `cron` is what was saved, and `detail` says what they changed.
   */
  schedule(request: ScheduleRequest): Promise<{ ok: true; id: string; detail: string; cron?: string } | { ok: false; error: string }>;
  /** The schedules this caller may see, each with its latest run. */
  schedules(repo?: string): Promise<{ ok: true; report: string } | { ok: false; error: string }>;
  unschedule(id: string): Promise<{ ok: true; detail: string } | { ok: false; error: string }>;
  /** Makes a bot (a named session with a profile file and timetables), once someone at this PC says yes. */
  bot(request: BotRequest): Promise<{ ok: true; id: string; detail: string } | { ok: false; error: string }>;
  bots(): Promise<{ ok: true; report: string } | { ok: false; error: string }>;
  /** Changes a bot through the same question as making one; a no changes nothing. */
  updateBot(request: BotUpdate): Promise<{ ok: true; detail: string } | { ok: false; error: string }>;
  /** Bot collaboration (main/bot-collab.ts); `caller` is the calling session's key. Errors are `code: sentence`. */
  messageBot(caller: string, request: { to: string; text: string; mode: "ask" | "handoff" }): Promise<{ ok: true; detail: string } | { ok: false; error: string }>;
  askYou(caller: string, request: AskYouRequest): Promise<{ ok: true; id: string } | { ok: false; error: string }>;
  suggest(caller: string, request: { title: string; why: string }): Promise<{ ok: true; id: string } | { ok: false; error: string }>;
  /** The bot a session key belongs to; undefined for any other caller (not limited). */
  botOf?(caller: string): { handle: string; chief: boolean } | undefined;
}

/** A create_bot call; each job's `when` was already checked by parseWhen. */
export interface BotRequest {
  repo: string;
  name: string;
  role: string;
  executor?: AgentKind;
  /** A new conversation each run (the default) or carry on the last one. */
  fresh: boolean;
  jobs: Array<{ when: string; instructions: string }>;
  handle?: string;
  picture?: string;
  intro?: string;
  /** A 내 LLM's id or name; the hub makes the executor OpenCode. "" clears it on an update. */
  llm?: string;
  permit?: { chat: "ask" | "auto"; scheduled: "ask" | "auto" };
  chief?: boolean;
  /** The key of the bot that asked, when one did; a schedule made instead of this bot is its too. */
  owner?: string;
}

/** An update_bot call: the bot and only the fields to change. */
export type BotUpdate = { id: string } & Partial<Pick<BotRequest, "name" | "role" | "executor" | "fresh" | "jobs" | "handle" | "picture" | "intro" | "llm" | "permit" | "chief">> & {
  /** A Claude or Codex account's name or id (설정 → AI 계정) the bot starts on; "" goes back to the account order. */
  account?: string;
};

/** What create_bot and update_bot share. */
const botFields = {
  role: z.string().describe(`What the bot is for; at most ${MAX_SCHEDULE_TEXT} characters`),
  executor: z.enum(delegateAgents as [AgentKind, ...AgentKind[]]).optional().describe("Agent to run; defaults to the machine's selected agent"),
  fresh: z.boolean().optional().describe("Kept for old files, no effect"),
  handle: z.string().optional().describe("@name without the @: 1-16 of Hangul, a-z, 0-9, _"),
  picture: z.string().optional().describe("pic:01 to pic:20; default: the one least like other bots'"),
  intro: z.string().optional().describe("One line shown in bot lists and the @ menu; at most 120 characters"),
  llm: z.string().optional().describe("a 내 LLM's id or name from list_bots; runs the bot on OpenCode with it"),
  permit: z.object({ chat: z.enum(["ask", "auto"]), scheduled: z.enum(["ask", "auto"]) }).optional()
    .describe("Default chat ask, scheduled auto. The scheduled permit follows the chat permit except for Claude bots: Codex and OpenCode have one setting, so for them a scheduled value different from chat is saved as the chat value"),
  chief: z.boolean().optional().describe("make this the chief bot that splits work in the 지휘실; at most one"),
  jobs: z.array(z.object({
    when: z.string().describe("hourly | daily HH:MM | weekdays HH:MM | weekly DAY HH:MM | a 5-field cron; at most hourly"),
    instructions: z.string().describe(`What to do at that time; at most ${MAX_SCHEDULE_TEXT} characters`),
  })),
};

/** Checked before the hub hears of it: a bad timetable needs no machine and no question. */
function badTimetable(jobs: Array<{ when: string }>): string | undefined {
  for (const job of jobs) {
    const parsed = parseWhen(job.when);
    if (!parsed.ok) return parsed.error;
  }
  return undefined;
}

/** Checked before the hub hears of it: a bad picture or handle character needs no machine and no question. handle_taken is the hub's to say. */
function badLook(picture: string | undefined, handle: string | undefined): string | undefined {
  const problem = (picture === undefined ? undefined : pictureProblem(picture)) ?? (handle === undefined ? undefined : handleProblem(handle, []));
  return problem?.startsWith("handle_taken") ? undefined : problem;
}

/** The optional bot fields that were given, as the hub takes them. */
const given = (fields: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

/** What the tools that drive this PC's screen need: the endpoint's PC, its open AI sessions, and the hubs. */
export interface DriveTools {
  nodeId: string;
  aiSessions(): string[];
  browser?: BrowserHub;
  /** Only on this PC's endpoint. */
  desktop?: DesktopHub;
  /** Told when a known session's read_file/search_repo starts and ends. */
  onRead?(event: RepoReadEvent): void;
  /** The AI sessions open in folders this PC may reach; absent where the endpoint has no session list. */
  sessions?(): SessionRow[];
}

/** One read of a shared folder by an AI session; `start` and `end` share an `id`, `ok` is on `end` only. */
export interface RepoReadEvent {
  id: string;
  phase: "start" | "end";
  reader: string;
  wireId: string;
  kind: "file" | "search";
  target: string;
  ok?: boolean;
}

/** Where a shared folder's session records are; `connect` read once, as it is worked out on use. */
const historyOf = (shared: SharedRepo): HistorySource => ({ root: shared.root, home: shared.home ?? "", salt: shared.salt, connect: shared.connect });

/** How the session records are reached, for the tools' descriptions. */
const HISTORY_HINT =
  `Each shared folder also holds its own Claude and Codex session records, read-only, under ${HISTORY}/: ` +
  `read_file "${HISTORY}" lists them, and search_repo with path "${HISTORY}" searches them (a search without that path covers the folder only).`;

type ToolExtra = Parameters<typeof callerOf>[1];
type ToolOut = { isError?: boolean };

/** Runs a read and reports it to drive.onRead; an unknown caller reads unreported. */
async function reported<T extends ToolOut>(
  drive: DriveTools | undefined, extra: ToolExtra, wireId: string, kind: RepoReadEvent["kind"], target: string, run: () => Promise<T>,
): Promise<T> {
  const caller = drive?.onRead ? callerOf(drive, extra) : undefined;
  if (!drive?.onRead || !caller?.ok) return run();
  const id = randomUUID();
  const base = { id, reader: caller.key, wireId, kind, target };
  drive.onRead({ ...base, phase: "start" });
  let ok = false;
  try {
    const result = await run();
    ok = !result.isError;
    return result;
  } finally {
    drive.onRead({ ...base, phase: "end", ok });
  }
}

/** A schedule_task call, its `when` already checked by parseWhen. */
export interface ScheduleRequest {
  repo: string;
  when: When;
  cron: string;
  instructions: string;
  executor?: AgentKind;
  precheck?: string;
  name?: string;
  /** The key of the bot that asked: its schedule's runs count as that bot (create_bot/update_bot are checked as that bot). */
  owner?: string;
}

/**
 * The tools an agent on a node sees.
 *
 * Reads are live: every call goes to the node's current bytes, so there is no
 * cached copy that can quietly age into a handoff document. A degraded read is
 * always labelled -- an agent must never mistake masked or partial content for
 * the whole file.
 */
export function createMcpServer(catalog: RepoCatalog, hub: DelegationHub, drive?: DriveTools): McpServer {
  // Naming the machines, not just the mechanism. An agent asked "is the
  // MacBook still connected" matches on the word it was given, and nothing in
  // a description about "shared repositories" contains it -- which is how a
  // session ends up pinging addresses and reading arp tables to answer a
  // question these tools answer outright. The server is rebuilt per request,
  // so this list is whatever is shared right now.
  const shared = catalog.list();
  const machines = [...new Set(shared.map((repo) => repo.nodeLabel))];
  const reach =
    machines.length === 0
      ? "No other machine is shared with this one yet."
      : `Machines reachable from here: ${machines.join(", ")}. ` +
        `Shared as: ${shared.map((repo) => repo.label).join(", ")}.`;

  const server = new McpServer(
    { name: "lepons", version: "0.1.0" },
    {
      instructions:
        `${reach}\n\n` +
        "These tools are the ONLY route to those machines. This machine has no " +
        "network path to them: they may be on another network entirely, and " +
        "there is no host to ping, no port to probe and no share to mount. " +
        "Anything about another machine -- whether it is reachable, what it " +
        "holds, what a file in it says -- is answered by calling list_repos " +
        "first, never by inspecting this machine's network.\n\n" +
        "read_file and search_repo read; they cannot change anything. To have " +
        "a file edited on the machine that owns it, use delegate_task. To run a " +
        "task on a timetable -- one that goes on while this PC is off -- use schedule_task. " +
        "To ask or hand work to another bot use message_bot; to put a choice to the person use ask_you." +
        (drive?.sessions ? "\n\nTo see what the AI sessions on those machines are doing, call list_sessions before reading files to work it out." : "") +
        (drive?.browser ? `\n\n${DRIVE_RULES}` : "") +
        (drive?.desktop ? `\n\n${DESKTOP_RULES}` : ""),
    },
  );

  server.registerTool(
    "list_repos",
    {
      title: "List shared repositories",
      description:
        "Start here for anything involving another machine. Lists what this " +
        "machine may read from the others, with the machine each belongs to. " +
        `${reach} ` +
        "Answers 'is that machine connected' on its own: a machine that " +
        "appears here is reachable right now, and one that does not is not " +
        "shared -- neither fact is discoverable by pinging or scanning ports, " +
        "because these machines are not on a shared network. Use the returned " +
        `repo id with read_file or search_repo. ${HISTORY_HINT}`,
      inputSchema: {},
    },
    async () => {
      const repos = catalog.list();
      if (repos.length === 0) {
        return {
          content: [{ type: "text" as const, text: "No repositories are currently shared." }],
        };
      }
      const lines = repos.map(
        (repo) => `${repo.wireId}  ${repo.nodeLabel} / ${repo.label}  (${repo.root})`,
      );
      return { content: [{ type: "text" as const, text: `${lines.join("\n")}\n\n${HISTORY_HINT}` }] };
    },
  );

  server.registerTool(
    "read_file",
    {
      title: "Read a file from a shared repository",
      description:
        "Reads the current bytes of one file in a shared repository on another machine. " +
        "Secrets are masked before the content reaches you; the response states when that happened. " +
        "Pass lines for a range only (search_repo gives line numbers), and if_hash with the sha256 of an " +
        "earlier read to get one line back when the file has not changed. " +
        `Path "${HISTORY}" lists the folder's Claude and Codex session records; a path from that list reads one.`,
      inputSchema: {
        repo: z.string().describe("Repository id from list_repos"),
        path: z.string().describe("Repository-relative path, using / as the separator"),
        lines: z.string().optional().describe(
          'Line range to return, 1-based and inclusive: "120-180", or "120-" to the end. search_repo gives line numbers.',
        ),
        if_hash: z.string().optional().describe(
          "The sha256 an earlier read of this file returned. When the file is unchanged the reply is one line with no body.",
        ),
      },
    },
    (args, extra) => reported(drive, extra, args.repo, "file", args.path, async () => {
      const { repo, path } = args;
      const shared = catalog.find(repo);
      if (!shared) {
        // Naming an unregistered repository is refused without touching any
        // node, so an unknown id cannot be used to probe what exists.
        return {
          isError: true,
          content: [
            { type: "text" as const, text: `unknown_repo: ${repo} is not shared. Try list_repos.` },
          ],
        };
      }

      // The folder's session records, read through the same envelope; the bare name is their list.
      const history = historyPath(path);
      if (history === "") {
        const index = await historyIndex(historyOf(shared));
        if (index === undefined) return { isError: true, content: [{ type: "text" as const, text: "node_offline: node is not reachable" }] };
        const header =
          `[lepons] ${shared.nodeLabel}/${shared.label}/${HISTORY} — this folder's Claude and Codex session records, newest first. ` +
          `read_file one by its path; search_repo with path "${HISTORY}" searches them. A record over ${Math.round(maxReadBytes / 1024)} KB reads as its last ${Math.round(maxReadBytes / 1024)} KB; pass lines for another part.`;
        return { content: [{ type: "text" as const, text: `${header}\n\n${index}` }] };
      }
      const request = { id: "mcp", root: shared.root, path, salt: shared.salt };
      const response = history === undefined ? await sharedReads(shared.connect).read(request) : await readHistory(historyOf(shared), "mcp", history);

      if (response.error) {
        return {
          isError: true,
          content: [
            { type: "text" as const, text: `${response.error.code}: ${response.error.message}` },
          ],
        };
      }

      const entry = response.entry!;
      if (entry.kind === "symlink") {
        return {
          content: [
            { type: "text" as const, text: `${path} is a symlink. Its target is not followed.` },
          ],
        };
      }
      if (entry.fidelity === "unavailable") {
        return {
          content: [
            { type: "text" as const, text: `${path} is binary and was not transferred.` },
          ],
        };
      }

      const hash = entry.as_of.content_hash;
      if (args.if_hash === hash) {
        return {
          content: [{ type: "text" as const, text: `[lepons] ${shared.nodeLabel}/${shared.label}/${path} — unchanged since sha256=${hash}` }],
        };
      }

      let body = Buffer.from(entry.content_base64, "base64").toString("utf8");
      let range = "";
      if (args.lines !== undefined) {
        // Cut from the masked body, so masked values stay masked.
        const cut = lineRange(body, args.lines);
        if (!cut.ok) return { isError: true, content: [{ type: "text" as const, text: cut.error }] };
        // A session record may be read far past the usual limit (HISTORY_MAX_BYTES); what is returned is still held to it.
        if (Buffer.byteLength(cut.text) > maxReadBytes) {
          return { isError: true, content: [{ type: "text" as const, text: `range_too_big: lines ${cut.from}-${cut.to} are over ${Math.round(maxReadBytes / 1024)} KB; ask for fewer` }] };
        }
        body = cut.text;
        range = ` · lines ${cut.from}-${cut.to} of ${cut.total}`;
      } else if (history !== undefined && Buffer.byteLength(body) > maxReadBytes) {
        // A long record without a range: its end, the latest of the session, cut at a line.
        const size = Buffer.byteLength(body);
        const end = lastPart(body, maxReadBytes);
        body = end.text;
        range = ` · truncated: the last ${Math.round(maxReadBytes / 1024)} KB of ${(size / (1 << 20)).toFixed(1)} MB, lines ${end.from}-${end.total} of ${end.total}; pass lines for an earlier part`;
      }
      // The label goes first: a masked file read as if it were complete is the
      // failure this contract exists to prevent.
      const header =
        entry.fidelity === "masked"
          ? `[lepons] ${shared.nodeLabel}/${shared.label}/${path} — secrets masked (values shown as ***…)${range}`
          : `[lepons] ${shared.nodeLabel}/${shared.label}/${path} — exact${range}`;
      return {
        content: [{ type: "text" as const, text: `${header}\nsha256=${hash}\n\n${body}` }],
      };
    }),
  );

  server.registerTool(
    "search_repo",
    {
      title: "Search a shared repository",
      description:
        "Searches file contents in a shared repository on another machine and returns matching " +
        "lines. Secrets are masked before the content reaches you, exactly as in read_file.",
      inputSchema: {
        repo: z.string().describe("Repository id from list_repos"),
        pattern: z.string().describe("Regular expression to search for"),
        path: z.string().optional().describe(`Optional subdirectory, repository-relative; "${HISTORY}" for the folder's session records`),
      },
    },
    (args, extra) => reported(drive, extra, args.repo, "search", args.pattern, async () => {
      const { repo, pattern, path } = args;
      const shared = catalog.find(repo);
      if (!shared) {
        return {
          isError: true,
          content: [
            { type: "text" as const, text: `unknown_repo: ${repo} is not shared. Try list_repos.` },
          ],
        };
      }

      const request = {
        root: shared.root,
        pattern,
        salt: shared.salt,
        ...(path === undefined ? {} : { subPath: path }),
      };
      const history = path === undefined ? undefined : historyPath(path);
      const result = history === undefined ? await sharedReads(shared.connect).grep(request) : await grepHistory(historyOf(shared), history, pattern);

      if (!result.ok) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: `${result.reason}: ${result.detail}` }],
        };
      }
      if (result.matches.length === 0) {
        return {
          content: [{ type: "text" as const, text: `No matches in ${shared.nodeLabel}/${shared.label}.` }],
        };
      }

      const anyMasked = result.matches.some((match) => match.masked);
      const header =
        `[lepons] ${shared.nodeLabel}/${shared.label} — ${result.matches.length} matches` +
        (result.truncated ? ` (truncated at ${result.matches.length})` : "") +
        (anyMasked ? " — some lines had secrets masked" : "");
      const body = result.matches
        .map((match) => `${match.path}:${match.line}: ${match.text}`)
        .join("\n");
      return { content: [{ type: "text" as const, text: `${header}\n\n${body}` }] };
    }),
  );

  /**
   * The bot a call comes from: its open session, or the bot a scheduled run belongs to (runOwner); undefined for any other caller.
   * A caller that cannot be told (two or more open sessions and no header) is no bot here: its call is not limited.
   */
  const botOf = (extra: ToolExtra) => {
    const caller = drive ? callerOf(drive, extra) : undefined;
    const key = caller?.ok ? caller.key : runOwner(extra.requestInfo?.headers[SESSION_HEADER]);
    const found = key === undefined ? undefined : hub.botOf?.(key);
    return found && key !== undefined ? { key, ...found } : undefined;
  };
  // ponytail: a guard for well-behaved bots, not a sandbox. A bot with shell access can still run its own CLI.
  /** A refusal when the calling bot is not the leader; a caller that is no bot, or not known, is not limited. */
  const leaderOnly = (extra: ToolExtra, label: string) => {
    const found = botOf(extra);
    if (!found || found.chief) return undefined;
    return { isError: true, content: [{ type: "text" as const, text: `not_allowed: only the leader can ${label}; @${found.handle} should ask the leader with message_bot, or the person in the chat` }] };
  };

  server.registerTool(
    "delegate_task",
    {
      title: "Run a task on another machine's copy of a shared repository",
      description:
        "Starts a task-scoped agent on the machine that owns that repository, working in it. " +
        `Choose ${delegateAgents.join(" or ")} with executor; omit it to use that machine's selected agent. ` +
        "The selected executor must be installed on the target, otherwise an installation warning is returned. " +
        "Use this when a task needs files edited on another machine -- your own subagents share " +
        "this machine's disk and cannot reach it, while read_file and search_repo only read. " +
        "Returns a delegation id; pass it to check_delegation for progress and the final result.",
      inputSchema: {
        repo: z.string().describe("Repository id from list_repos"),
        instructions: z.string().describe("What the agent on that machine should do"),
        executor: z.enum(delegateAgents as [AgentKind, ...AgentKind[]]).optional().describe("Executor on the target; defaults to the machine's selected agent"),
      },
    },
    async ({ repo, instructions, executor }, extra) => {
      // Same visibility rule as the read tools: a repository the caller was
      // never granted cannot be delegated into either.
      const shared = catalog.find(repo);
      if (!shared) {
        return {
          isError: true,
          content: [
            { type: "text" as const, text: `unknown_repo: ${repo} is not shared. Try list_repos.` },
          ],
        };
      }
      const outcome = await hub.delegate(repo, instructions, executor);
      if (!outcome.ok) {
        return { isError: true, content: [{ type: "text" as const, text: outcome.error }] };
      }
      return {
        content: [
          {
            type: "text" as const,
            text: `delegated: ${outcome.id} — ${shared.nodeLabel}/${shared.label}. ${outcome.detail}`,
          },
        ],
      };
    },
  );

  server.registerTool(
    "check_delegation",
    {
      title: "Check on a delegated task",
      description:
        "Reports what the delegated agent has been doing since the handoff, read from that " +
        "session's own record: its narration, its actions, and any subagents it dispatched.",
      inputSchema: { id: z.string().describe("Delegation id from delegate_task") },
    },
    async ({ id }) => {
      const outcome = await hub.check(id);
      if (!outcome.ok) {
        return { isError: true, content: [{ type: "text" as const, text: outcome.error }] };
      }
      return { content: [{ type: "text" as const, text: outcome.report }] };
    },
  );

  const text = (value: string) => [{ type: "text" as const, text: value }];

  server.registerTool(
    "schedule_task",
    {
      title: "Run a task on a timetable, on the machine that owns the folder",
      description:
        "Registers a recurring headless agent run with that machine's own scheduler (cron on macOS/Linux, " +
        "Task Scheduler on Windows), so it keeps running while this PC and Lepons are off; that machine " +
        "must be on. Times are its local time. Someone at the Lepons window must approve it first. " +
        "Results come back through list_schedules, and to the paired phone while Lepons runs.",
      inputSchema: {
        repo: z.string().describe("Repository id from list_repos, or the path of this session's own project folder"),
        when: z.string().describe("hourly | daily HH:MM | weekdays HH:MM | weekly DAY HH:MM | a 5-field cron 'M H * * DOW'; at most hourly"),
        instructions: z.string().describe(`What the agent should do on each run; at most ${MAX_SCHEDULE_TEXT} characters, as the approval shows it whole`),
        executor: z.enum(delegateAgents as [AgentKind, ...AgentKind[]]).optional().describe("Agent to run; defaults to the machine's selected agent"),
        precheck: z.string().optional().describe("Shell command run first in the folder (PowerShell on Windows); a non-zero exit skips that run"),
        name: z.string().optional().describe("A short name, shown in lists and phone notifications"),
      },
    },
    async ({ repo, when, instructions, executor, precheck, name }, extra) => {
      // Checked before the hub hears of it: a bad timetable needs no machine and no question.
      const parsed = parseWhen(when);
      if (!parsed.ok) return { isError: true, content: text(parsed.error) };
      const outcome = await hub.schedule({
        repo, when: parsed.when, cron: parsed.cron, instructions,
        ...(executor === undefined ? {} : { executor }),
        ...(precheck?.trim() ? { precheck } : {}),
        ...(name?.trim() ? { name: name.trim() } : {}),
        ...given({ owner: botOf(extra)?.key }),
      });
      if (!outcome.ok) return { isError: true, content: text(outcome.error) };
      return { content: text(`scheduled: ${outcome.id} (${outcome.cron ?? parsed.cron}). ${outcome.detail}`) };
    },
  );

  server.registerTool(
    "list_schedules",
    {
      title: "List scheduled tasks",
      description: "Lists the schedules made through schedule_task, with each one's latest run: when, exit code and the end of its output.",
      inputSchema: { repo: z.string().optional().describe("Only this repository's schedules") },
    },
    async ({ repo }) => {
      const outcome = await hub.schedules(repo);
      return outcome.ok ? { content: text(outcome.report) } : { isError: true, content: text(outcome.error) };
    },
  );

  server.registerTool(
    "remove_schedule",
    {
      title: "Remove a scheduled task",
      description: "Takes a schedule off its machine: its cron line or Task Scheduler task, and its folder with the logs.",
      inputSchema: { id: z.string().describe("Schedule id from schedule_task or list_schedules") },
    },
    async ({ id }) => {
      const outcome = await hub.unschedule(id);
      return outcome.ok ? { content: text(outcome.detail) } : { isError: true, content: text(outcome.error) };
    },
  );

  server.registerTool(
    "create_bot",
    {
      title: "Make a bot: a named session with its own role file and timetables",
      description:
        "Makes a bot in a project folder: its own session beside the folder's normal one, a profile file " +
        "(.lepons/bots/<name>.md) holding its role and memory, and timetables that wake it up. " +
        "Someone at the Lepons window must approve it first. " +
        "In chat it asks before editing files or running commands unless permit.chat is auto; scheduled runs act on their own unless permit.scheduled is ask. Dangerous commands are always blocked.",
      inputSchema: {
        repo: z.string().describe("Repository id from list_repos, or the path of this session's own project folder"),
        name: z.string().describe("The bot's name; at most 60 characters"),
        role: botFields.role,
        executor: botFields.executor,
        fresh: botFields.fresh,
        handle: botFields.handle,
        picture: botFields.picture,
        intro: botFields.intro,
        llm: botFields.llm,
        permit: botFields.permit,
        chief: botFields.chief,
        jobs: botFields.jobs.describe("Timetables; may be empty"),
      },
    },
    async ({ repo, name, role, executor, fresh, jobs, handle, picture, intro, llm, permit, chief }, extra) => {
      const off = leaderOnly(extra, "make or change bots");
      if (off) return off;
      const bad = badTimetable(jobs) ?? badLook(picture, handle);
      if (bad) return { isError: true, content: text(bad) };
      const outcome = await hub.bot({ repo, name, role, jobs, fresh: fresh ?? true, ...given({ executor, handle, picture, intro, llm, permit, chief, owner: botOf(extra)?.key }) });
      return outcome.ok ? { content: text(`bot: ${outcome.id}. ${outcome.detail}`) } : { isError: true, content: text(outcome.error) };
    },
  );

  server.registerTool(
    "update_bot",
    {
      title: "Change a bot",
      description:
        "Changes a bot made with create_bot: only the fields given. Someone at the Lepons window must approve it first; " +
        "Answering no changes nothing. Its folder stays; change its name with `name`. A new AI takes over from its next run.",
      inputSchema: {
        id: z.string().describe("Bot id from create_bot or list_bots"),
        name: z.string().optional().describe("A new name; at most 60 characters. Its conversation, profile file and timetables stay"),
        role: botFields.role.optional(),
        executor: botFields.executor,
        fresh: botFields.fresh,
        handle: botFields.handle,
        picture: botFields.picture,
        intro: botFields.intro,
        llm: botFields.llm.describe("a 내 LLM's id or name from list_bots; runs the bot on OpenCode with it. \"\" clears it"),
        permit: botFields.permit,
        chief: botFields.chief,
        account: z.string().optional().describe("Claude or Codex bots: the account it starts on, by its name in Lepons' 설정 → AI 계정 (ask the person); \"\" goes back to the account order"),
        jobs: botFields.jobs.optional().describe("Timetables, replacing all of the bot's; may be empty"),
      },
    },
    async ({ id, name, role, executor, fresh, jobs, handle, picture, intro, llm, permit, chief, account }, extra) => {
      const off = leaderOnly(extra, "make or change bots");
      if (off) return off;
      const bad = (jobs && badTimetable(jobs)) ?? badLook(picture, handle);
      if (bad) return { isError: true, content: text(bad) };
      const outcome = await hub.updateBot({ id, ...given({ name, role, executor, fresh, jobs, handle, picture, intro, llm, permit, chief, account }) });
      return outcome.ok ? { content: text(`bot: ${id}. ${outcome.detail}`) } : { isError: true, content: text(outcome.error) };
    },
  );

  server.registerTool(
    "list_bots",
    {
      title: "List bots",
      description: "Lists the bots made in Lepons: name, @handle, folder, AI, permits, chief, role and timetables, and the 내 LLMs create_bot llm can use.",
      inputSchema: {},
    },
    async () => {
      const outcome = await hub.bots();
      return outcome.ok ? { content: text(outcome.report) } : { isError: true, content: text(outcome.error) };
    },
  );

  const callerKey = (extra: Parameters<typeof callerOf>[1]) =>
    drive ? callerOf(drive, extra) : { ok: false as const, error: "session_unknown: start this agent from a Lepons session" };
  const fail = (error: string) => ({ isError: true, content: text(error) });

  server.registerTool(
    "message_bot",
    {
      title: "Ask another bot, or hand work over to it",
      description:
        "Sends a message to another Lepons bot by its @handle (list_bots shows them). mode ask: it answers in its own chat and " +
        "its last message comes back to you as your next message, starting [레폰스:@handle 답]; end your turn after calling. " +
        "mode handoff: the work is theirs and you are done. A busy bot gets it when free. One request may pass between bots " +
        "at most 3 times, never back to a bot already in it, and a paused bot takes nothing.",
      inputSchema: {
        to: z.string().describe("The bot's @handle, from list_bots"),
        text: z.string().describe("What you ask or hand over; at most 4000 characters"),
        mode: z.enum(["ask", "handoff"]).describe("ask: you get its answer back; handoff: it takes the work over"),
      },
    },
    async (args, extra) => {
      const caller = callerKey(extra);
      if (!caller.ok) return fail(caller.error);
      const outcome = await hub.messageBot(caller.key, args);
      return outcome.ok ? { content: text(outcome.detail) } : fail(outcome.error);
    },
  );

  server.registerTool(
    "ask_you",
    {
      title: "Put a decision to the person as a card",
      description:
        "Shows the person a card with a question and up to 6 options, the recommended one starred, on this PC and the phone. " +
        "The person decides: nothing is created or run until they answer. " +
        "Does not wait: end your turn after calling. Their pick comes as your next message, starting [레폰스:답]. " +
        "Use it instead of asking in plain text whenever the person must choose. " +
        'The card always has its own free-text field for other words: add no "직접 입력" or "기타" option.',
      inputSchema: {
        question: z.string().describe("One question; at most 500 characters"),
        options: z.array(z.object({ label: z.string().describe("At most 150 characters"), detail: z.string().optional().describe("At most 500 characters") })).describe("1 to 6 choices"),
        recommended: z.number().int().optional().describe("0-based index of the option you recommend"),
        why: z.string().optional().describe("Why you recommend it, in one line; at most 500 characters"),
        proposal: z.array(z.object({ name: z.string(), handle: z.string(), intro: z.string(), role: z.string(), executor: z.enum(["claude", "codex", "opencode"]), llm: z.string().optional() })).optional()
          .describe("Only for the bot-making helper: the bots you propose (at most 6), shown as cards with pictures"),
      },
    },
    async (args, extra) => {
      const caller = callerKey(extra);
      if (!caller.ok) return fail(caller.error);
      const outcome = await hub.askYou(caller.key, args);
      return outcome.ok
        ? { content: text(`card: ${outcome.id}. The person sees it now; end your turn. Their answer comes as your next message, starting [레폰스:답].`) }
        : fail(outcome.error);
    },
  );

  server.registerTool(
    "suggest",
    {
      title: "Leave a suggestion for the person",
      description: "Leaves one idea in the person's 내가 볼 것 list, where they start it or skip it. At most 5 wait at a time.",
      inputSchema: { title: z.string().describe("At most 80 characters"), why: z.string().describe("At most 300 characters") },
    },
    async (args, extra) => {
      const caller = callerKey(extra);
      if (!caller.ok) return fail(caller.error);
      const outcome = await hub.suggest(caller.key, args);
      return outcome.ok ? { content: text(`suggestion: ${outcome.id}.`) } : fail(outcome.error);
    },
  );

  if (drive?.sessions) {
    server.registerTool(
      "list_sessions",
      {
        title: "List AI sessions",
        description:
          "Lists the AI sessions working in the folders you can reach (your machine's and those shared with it): the machine, the folder, the agent, " +
          "whether it is working, waiting or done, and a short summary of its goal, current step and result. " +
          "Call this before reading files to work out what a session over there is doing. " +
          "Only sessions open in this Lepons window; each summary is from that session's last change.",
        inputSchema: {},
      },
      async (_args, extra) => {
        const caller = callerOf(drive, extra);
        return { content: text(sessionsText(drive.sessions!(), caller.ok ? caller.key : undefined)) };
      },
    );
  }

  if (drive?.browser) registerBrowserTools(server, { ...drive, browser: drive.browser });
  if (drive?.desktop) registerDesktopTools(server, { ...drive, desktop: drive.desktop });

  return server;
}
