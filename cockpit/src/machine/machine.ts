import { exec, execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, cp, lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, normalize } from "node:path";

import { listLocalDirectory } from "../browse/local.ts";
import { t } from "../i18n/i18n.ts";
import { checkExecutor, localLaunch, localProbe, runDelegatedTask } from "../agent/delegate.ts";
import { programOf, type AgentKind } from "../agent/agents.ts";
import { askHookDir } from "../agent/usage.ts";
import { removeScript, transferScript } from "../browse/entry-ops.ts";
import type { BrowseResult } from "../browse/types.ts";
import { localStore, withRemoteStore, type FileStore } from "../main/edit-file.ts";
import { codexRolloutFiles, codexRolloutTail, fileTail, latestCodexRollout, remoteRolloutListScript, remoteRolloutScript, tailBytes } from "../workflow/codex.ts";
import { localPast, parsePastListing, remoteClaudePastScript, remoteCodexPastScript } from "../workflow/past.ts";
import { probeCommand, readWithProbe, type ProbedRead } from "../workflow/probe.ts";
import { afterMark, heldRecord, marked, type HeldMiss, type HeldText } from "../workflow/held-record.ts";
import { pickScript, type BotNames } from "../workflow/owner.ts";
import { latestTranscript, latestTranscriptTail, parseFileList, projectSlug, remoteTranscriptListScript, remoteTranscriptTailScript, transcriptFiles, transcriptStamp, transcriptText } from "../workflow/transcript.ts";
import type { RecordFormat, RecordTail } from "../workflow/turn.ts";
import { pickOpencodeSession } from "../workflow/opencode.ts";
import { findScript, hiddenAllowed, listFiles, lstatInside, parseFindOutput, parsePhoneDirectory, phoneDirectory, phoneDirectoryScript, stepsInside, viewable, viewableFiles, viewableFindScript, type Hidden, type PhoneFileEntry } from "../phone/docs.ts";
import { askHookListing, askHookName, askHookScript, type AskHookFile } from "../phone/ask.ts";
import { codexSkillStateScript, commandFrom, commandScript, expandPlugins, parseCodexSkillState, parseCommandOutput, parsePluginState, pluginFiles, pluginStateScript, type CodexSkillState, type CommandDir, type CommandSuggestion } from "../phone/suggest.ts";
import { claudeConfigFacts, claudeFactsScript, localGitRoot, claudeInitLine, claudeListFlags, claudeListScript, claudeListSettings, claudeMcpLine, claudeMcpSettled, claudeStampFiles, parseClaudeFacts, parseClaudeList } from "../phone/suggest.ts";

/**
 * Claude's "/" list per PC and folder, asked only in a folder Claude was trusted in (claudeConfigFacts), again only when
 * its stamp moved -- the times of what changes its skills, commands, plugins and MCP servers, and the MCP part of its
 * config -- or after 30 minutes. Each ask starts a claude and its MCP servers: one at a time per PC.
 */
const claudeLists = new Map<string, { stamp: string; at: number; list: Promise<CommandSuggestion[] | undefined> }>();
const claudeAsking = new Map<string, Promise<unknown>>();
export async function claudeListFor(pc: string, repo: string, facts: () => Promise<{ config: string; times: string; gitRoot: string | null | undefined } | undefined>, ask: () => Promise<CommandSuggestion[] | undefined>): Promise<CommandSuggestion[] | undefined> {
  const read = await facts().catch(() => undefined);
  const { trusted, mcp } = claudeConfigFacts(read?.config ?? "", repo, read?.gitRoot);
  if (!read || !trusted) return undefined;
  const key = `${pc}\0${repo}`;
  const stamp = createHash("sha1").update(`${read.times}\0${mcp}`).digest("hex");
  const held = claudeLists.get(key);
  if (held && held.stamp === stamp && Date.now() - held.at < 30 * 60_000) return held.list;
  // After the PC's ask on its way, whichever folder it was for.
  const before = claudeAsking.get(pc) ?? Promise.resolve();
  const list = before.then(ask, ask).catch(() => undefined);
  claudeAsking.set(pc, list);
  claudeLists.set(key, { stamp, at: Date.now(), list });
  // One that said nothing is asked again next time.
  void list.then((found) => {
    if (found === undefined && claudeLists.get(key)?.list === list) claudeLists.delete(key);
  });
  return list;
}

/** Claude's config and the stamped files' times on this PC, as claudeFactsScript reads them on another. */
async function localClaudeFacts(repo: string): Promise<{ config: string; times: string; gitRoot: string | null }> {
  const home = homedir().replace(/\\/g, "/");
  const config = await readFile(join(home, ".claude.json"), "utf8").catch(() => "");
  const times = await Promise.all(claudeStampFiles(home, repo.replace(/\\/g, "/")).map(async (path) => `${(await stat(path).catch(() => undefined))?.mtimeMs ?? "-"} ${path}`));
  return { config, times: times.join("\n"), gitRoot: await localGitRoot(repo, (path) => lstat(path).catch(() => undefined)) };
}

/**
 * Where claude is on this PC, from the PATH only: on Windows cmd.exe would run a claude.cmd in the session's folder
 * before the PATH's. Looked up from the temp folder, so `where` does not find one there either.
 */
function localClaudePath(env: NodeJS.ProcessEnv): Promise<string | undefined> {
  if (process.platform !== "win32") return Promise.resolve("claude");
  return new Promise((resolve) => {
    execFile("where.exe", ["claude"], { cwd: tmpdir(), env, windowsHide: true, timeout: 5000 }, (error, stdout) => {
      const found = error ? undefined : stdout.split(/\r?\n/).map((line) => line.trim()).find((line) => /\.(exe|cmd|bat)$/i.test(line));
      resolve(found);
    });
  });
}

/**
 * claudeListScript on this PC, read as it comes: once Claude has answered, its MCP servers are asked after every 0.3 s
 * and its input ends as soon as none is still coming up (8 s at most); it then exits by itself. 15 s and it is ended.
 */
async function localClaudeList(repo: string): Promise<CommandSuggestion[] | undefined> {
  const windows = process.platform === "win32";
  // As the other claude probes (sanitizedRunEnv in session/local.ts): a child-session mark would make it a nested session. And cmd.exe
  // is told not to look in the current folder first.
  const env: NodeJS.ProcessEnv = { ...process.env, ...(windows ? { NoDefaultCurrentDirectoryInExePath: "1" } : {}) };
  for (const name of ["CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_BRIDGE_SESSION_ID"]) delete env[name];
  const claude = await localClaudePath(env);
  if (claude === undefined) return undefined;
  // cmd.exe passes \" through and claude reads it as "; a POSIX login shell takes it quoted, and `exec` so a kill reaches claude.
  const launch = localLaunch(`${windows ? `"${claude}"` : "exec claude"} ${claudeListFlags.join(" ")} ${windows ? claudeListSettings.replace(/"/g, '\\"') : posixQuote(claudeListSettings)}`);
  return new Promise((resolve) => {
    const started = Date.now();
    let output = "";
    let asking: NodeJS.Timeout | undefined;
    const child = spawn(launch.file, launch.args, { cwd: repo, env, shell: launch.shell, windowsHide: true });
    const hard = setTimeout(() => {
      if (windows && child.pid !== undefined) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on("error", () => child.kill());
      else child.kill();
    }, 15_000);
    child.on("error", () => undefined);
    child.stdin.on("error", () => undefined);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      // As the remote side's head -c.
      if (output.length < 4_000_000) output += chunk;
      if (asking !== undefined || !output.includes('"lepons-init"')) return;
      asking = setInterval(() => {
        if (!claudeMcpSettled(output) && Date.now() - started < 8000) return void child.stdin.write(`${claudeMcpLine}\n`);
        clearInterval(asking);
        child.stdin.end();
      }, 300);
    });
    child.on("close", () => {
      clearTimeout(hard);
      clearInterval(asking);
      resolve(parseClaudeList(output));
    });
    child.stdin.write(`${claudeInitLine}\n`);
  });
}

/** CodexSkillState on this PC, as codexSkillStateScript reads it on another. */
export async function localCodexSkillState(repo: string, env: NodeJS.ProcessEnv = process.env, home = homedir()): Promise<CodexSkillState> {
  const codexHome = env["CODEX_HOME"] || join(home, ".codex");
  const config = (await readFile(join(codexHome, "config.toml"), "utf8").catch(() => "")).split(/\r?\n/).filter((line) => /^\s*(\[|enabled\s*=)/.test(line)).join("\n");
  const folders = async (dir: string) => (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory()).map((entry) => join(dir, entry.name));
  const versions: string[] = [];
  for (const market of await folders(join(codexHome, "plugins", "cache"))) {
    for (const plugin of await folders(market)) {
      const dated = await Promise.all((await folders(plugin)).map(async (version) => ({ version, at: (await stat(version).catch(() => undefined))?.mtimeMs ?? 0 })));
      const newest = dated.sort((a, b) => b.at - a.at)[0];
      if (newest) versions.push(newest.version);
    }
  }
  const has = (path: string) => stat(path).then(() => true, () => false);
  const repoDirs: string[] = [];
  let dir = repo;
  for (;;) {
    if (await has(join(dir, ".agents", "skills"))) repoDirs.push(join(dir, ".agents", "skills"));
    if (await has(join(dir, ".git"))) break;
    const up = dirname(dir);
    // Out of a repository: that folder's own only.
    if (up === dir) {
      repoDirs.splice(0, repoDirs.length, ...((await has(join(repo, ".agents", "skills"))) ? [join(repo, ".agents", "skills")] : []));
      break;
    }
    dir = up;
  }
  return { home, codexHome, config, versions, repoDirs };
}
import type { ReadResponse } from "../read/envelope.ts";
import { grepRemote, type GrepResult } from "../read/grep.ts";
import { grepLocal } from "../read/grep-local.ts";
import { readLocalFile, type LocalReadRequest } from "../read/local.ts";
import { readRemoteFile as readSharedRemote } from "../read/remote.ts";
import { protectCommand, protectLocally, parseProtectOutput, type ProtectResult } from "../repo/protect.ts";
import { manifestFiles, manifestScript, parseManifestOutput, type Manifests } from "../repo/suggest.ts";
import { macPanesScript, shellsAlone, tmuxGone, tmuxPanesScript, type AgentProbe } from "../session/agent-life.ts";
import { posixQuote } from "../session/state.ts";
import { agentAccounts, remoteAgentAccounts, remoteLoginScript } from "../main/setup-info.ts";
import type { AgentAccount, NodeConfig, PastConversation, PastFound } from "../shared/ipc.ts";
import { downloadFile, listDirectory } from "../ssh/browse.ts";
import { searchPastLocal, searchPastRemote } from "../workflow/past-search.ts";
import { execInPty, inLoginShell, probeScript, probeTimeoutMs } from "../ssh/capabilities.ts";
import type { ConnectOptions } from "../ssh/connect.ts";
import { overwriteRemoteFile, readRemoteFile, writeRemoteFile } from "../ssh/write.ts";

type SshNode = Extract<NodeConfig, { kind: "ssh" }>;

/** How a change on a machine ended. `detail` is the machine's own words. */
export type Changed =
  | { ok: true }
  | { ok: false; reason: "unreachable" | "name_taken"; detail?: undefined }
  | { ok: false; reason: "failed"; detail: string };

/** What a command did. A non-zero `code` means the machine was reached and said no. */
export type Ran = { code: number; output: string; timedOut?: boolean };

/**
 * One machine, this PC or another over SSH: what the features ask and the rules
 * they rely on, so a feature does not ask which kind it holds.
 *
 * Mostly it answers questions rather than taking scripts: a shell line is POSIX,
 * and this PC may be Windows with no shell to give it to. `run` is for the rest.
 *
 * Paths are the machine's own, forward slashes on every platform.
 */
export interface Machine {
  /** A Windows PC: what an agent there runs by itself goes to cmd.exe, not a POSIX shell. */
  readonly windows: boolean;
  /** How a path reads in the operator's own tools: backslashes on a Windows PC here, the node's slashes there. */
  nativePath(path: string): string;
  /** How to reach this machine for what takes a connection itself. Absent: its disk is this PC's. */
  connection(): ConnectOptions | undefined;
  /**
   * A command line in the machine's own shell, with what it printed on both
   * streams; undefined when the machine cannot be reached. Over SSH that shell is
   * POSIX, and on this PC cmd.exe on Windows, so a line must suit the machine it
   * goes to. `login` is the account's login shell, where agents are on the PATH
   * (a Windows PC has none, and its PATH needs none). It does not check the key.
   * `stdin` is written to the command and then ended.
   */
  run(command: string, options?: { login?: boolean; timeoutMs?: number; stdin?: string }): Promise<Ran | undefined>;
  /** Whether what connects to this machine can be used, asking for a locked key's passphrase. */
  ready(): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Throws ExecutorCheckError unless this agent is here to run. */
  checkAgent(kind: AgentKind): Promise<void>;
  /** Each agent's version and sign-in, as far as the machine can say. */
  agentAccounts(): Promise<AgentAccount[]>;
  /**
   * Where a file under an agent's home config is to be read and written, its
   * folder made. Undefined when that agent is not installed. `file` is relative to the home.
   */
  agentFile(kind: AgentKind, file: string): Promise<string | undefined>;
  /** One task for an agent in a folder, and its answer. `env` reaches this PC's agent only; another PC has its own. */
  delegate(kind: AgentKind, folder: string, instructions: string, env: NodeJS.ProcessEnv, command?: string): Promise<string>;

  /** A directory for the folder picker, links included. An empty path is the account's home. */
  list(path: string): Promise<BrowseResult>;
  /** One folder under `root`, never through a link and listing none. Undefined when refused or unreadable. */
  listInside(root: string, relative: string): Promise<PhoneFileEntry[] | undefined>;
  /** Files under `root` a phone can open; dot-named ones by hiddenAllowed. Empty when the machine cannot be asked. */
  viewableFiles(root: string, showHidden?: boolean): Promise<string[]>;
  /** Every file under `root`, for a phone's "@"; dot-named ones as `hidden` says. Empty when the machine cannot be asked. */
  allFiles(root: string, hidden?: Hidden): Promise<string[]>;
  /** The slash commands and skills in these folders. Empty when the machine cannot be asked. */
  customCommands(dirs: CommandDir[]): Promise<CommandSuggestion[]>;
  /** Claude's own "/" list for a session in `repo`, asked of its claude with no model call (suggest.ts claudeListScript). Undefined when it could not say. */
  claudeCommands(repo: string): Promise<CommandSuggestion[] | undefined>;
  /** The folder's dependency manifests. Undefined when the machine cannot be asked. */
  manifests(root: string): Promise<Manifests | undefined>;

  /**
   * The end of the newest record an agent keeps for a folder (empty when it has
   * none yet), with this machine's clock. Undefined when it cannot be asked.
   * Here and below, `bot`: that bot's record, by its slug or name; none, a person's (owner.ts). OpenCode's are not told apart.
   * `own`: the session's own record, read wherever it is instead of the newest.
   */
  recordTail(format: RecordFormat, folder: string, bot?: BotNames, own?: string): Promise<RecordTail | undefined>;
  /**
   * The newest record an agent keeps for a folder, for what it says rather than
   * how it ends. Over SSH its last 500KB only: enough for recent activity without
   * shipping a whole session log on every poll, and a cut first line is fine
   * because the parsers skip what does not parse. Undefined when it has none.
   * `own` (Codex only): the session's own rollout, read wherever it is instead of the newest; nothing while it is missing.
   */
  record(format: RecordFormat, folder: string, bot?: BotNames, own?: string): Promise<string | undefined>;
  /**
   * Claude's newest record for a folder, at least its last `bytes` (whole lines): all of it here, and over SSH
   * kept between reads, so a read fetches only what was written since (held-record.ts). `whole` when it is all there.
   * Undefined: there is none; a HeldMiss says why none could be read. `own`: the session's own record, read wherever
   * it is instead of the newest; while it is missing the session has not written yet, so it reads as empty.
   */
  claudeRecord(folder: string, bytes: number, bot?: BotNames, own?: string): Promise<HeldText | HeldMiss | undefined>;
  /**
   * A string that stays the same while that record does, so it need not be read
   * and parsed again. Undefined when it cannot tell: Codex's rollout is found only
   * by reading it, so it has none. `own`: the stamp of that record rather than the newest.
   */
  recordStamp(format: RecordFormat, folder: string, bot?: BotNames, own?: string): Promise<string | undefined>;
  /**
   * Every record file an agent keeps for a folder, each with a mark that changes when the file does: two lists
   * tell which file a run wrote. Undefined where files cannot be told apart (OpenCode keeps none) or listed.
   */
  recordFiles(format: RecordFormat, folder: string): Promise<Array<{ id: string; mark: string }> | undefined>;
  /** One of those files, by its id; the end of it over SSH. */
  recordFile(format: RecordFormat, folder: string, id: string): Promise<string | undefined>;
  /** The newest few question sets Claude's hook saved here (phone/ask.ts hookForm), newest first. Empty when none or unreachable. */
  askHooks(): Promise<AskHookFile[]>;
  /** Removes one of those, by its name. */
  dropAskHook(name: string): Promise<void>;
  /** The folder's past conversations of either agent, newest first; null when the machine cannot be asked. */
  past(folder: string, label: string): Promise<PastConversation[] | null>;
  /** The folder's past conversations with these words said in them; null: the PC was not reached. */
  searchPast(folder: string, label: string, query: string, signal: AbortSignal): Promise<PastFound[] | null>;
  /** Which of these sessions are sure to have no AI left; the rest have one. Undefined when the machine cannot be asked. */
  agentsGone(probes: AgentProbe[]): Promise<string[] | undefined>;

  /** A regular file up to `maxBytes`, following a link. Undefined when too big or gone. */
  read(path: string, maxBytes: number): Promise<Buffer | undefined>;
  /**
   * A regular file under `root` up to `maxBytes`, with no link anywhere between
   * the root and the file: one swapped in after a listing is not followed.
   */
  readInside(root: string, relative: string, maxBytes: number): Promise<Buffer | undefined>;
  /**
   * A small text file, to change and write back. `contents: undefined` means it
   * is confirmed absent; `ok: false` means it could not be told, which a caller
   * must not treat as absent or it overwrites a file it never read.
   */
  readText(path: string): Promise<{ ok: true; contents: string | undefined } | { ok: false; reason: "unreachable" | "read_failed"; detail?: string }>;
  /** Copies a file to `target` on this PC. Why it could not, or undefined. */
  saveCopy(path: string, target: string): Promise<string | undefined>;

  /** A new file, readable by its owner only, refused if the name is taken. */
  create(path: string, contents: string | Buffer): Promise<{ ok: true } | { ok: false; reason: "unreachable" | "exists" | "write_failed"; detail?: string }>;
  /** Replaces a file, or creates it. Never for a secret, which must not be silently replaced. */
  overwrite(path: string, contents: string): Promise<{ ok: true } | { ok: false; reason: "unreachable" | "write_failed"; detail?: string }>;
  /** A folder and its parents. Throws on this PC; on another, the write that follows is what fails. */
  makeDirs(path: string): Promise<void>;
  /** One new folder; one already there is reported, not accepted. */
  makeFolder(path: string): Promise<Changed>;
  /** Copies or moves, never over a name already taken, a dangling link included. */
  transfer(from: string, to: string, move: boolean): Promise<Changed>;
  /** Removes a file or folder: to the Trash here, gone for good there. */
  remove(path: string): Promise<Changed>;
  /** Ignores a secret file in git, if the folder is a repository. */
  protect(root: string, relative: string): Promise<ProtectResult>;
  /** Runs `use` against this machine's disk, for an edit in place. */
  withFiles<T>(use: (store: FileStore) => Promise<T>): Promise<T | { ok: false; reason: "unreachable"; detail?: string }>;
}

/** What only the app knows: how to reach an SSH PC, and this PC's Trash. */
export interface MachineReach {
  ensureKeyReady(node: SshNode): Promise<{ ok: true } | { ok: false; reason: string }>;
  sshOptions(node: SshNode): ConnectOptions;
  runRemote(options: ConnectOptions, command: string): Promise<string | undefined>;
  runRemoteStatus(options: ConnectOptions, command: string, timeoutMs?: number, stdin?: string): Promise<Ran | undefined>;
  trash(path: string): Promise<void>;
  /** The open connection a view keeps per PC. Undefined when it is off or has dropped: a one-shot read follows. */
  probePool: { run(nodeId: string, options: ConnectOptions, command: string): Promise<string | undefined> };
  /** The last listing and text per folder, which a read skips when nothing moved. */
  probeCache: Map<string, ProbedRead>;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Each remote folder's Claude record as far as it has been read, by node and folder: kept here, as a machine is made anew for each use.
 * ponytail: never let go of while Lepons runs; drop a folder's when its sessions close if memory shows it.
 */
const heldRecords = new Map<string, ReturnType<typeof heldRecord>>();

/** The JSON in what a command printed, its stderr chatter ("Exporting session: …") left out. */
function jsonIn(output: string): string {
  const start = output.search(/[[{]/);
  const end = Math.max(output.lastIndexOf("}"), output.lastIndexOf("]"));
  return start < 0 || end < start ? "" : output.slice(start, end + 1);
}

/**
 * OpenCode keeps no file per session but answers for itself: the folder's
 * newest session from `opencode session list`, and that session from
 * `opencode export`. Its own commands, so a change in its database is its to
 * follow (1.19.5: ~0.4 s each, here and over SSH).
 */
async function opencodeSession(run: Machine["run"], folder: string, cmd: boolean): Promise<{ id: string; updated: number } | undefined> {
  // It lists the sessions of the project it is run in, so it runs there.
  const into = cmd ? `cd /d "${folder.replaceAll("/", "\\")}"` : `cd ${posixQuote(folder)}`;
  const listed = await run(`${into} && opencode session list --format json -n 50`, { login: true, timeoutMs: 15_000 });
  if (listed?.code !== 0) return undefined;
  const list = jsonIn(listed.output);
  const id = pickOpencodeSession(list, folder);
  if (id === undefined) return undefined;
  const entry = (JSON.parse(list) as Array<{ id: unknown; updated: unknown }>).find((each) => each.id === id);
  return { id, updated: typeof entry?.updated === "number" ? entry.updated : 0 };
}
async function opencodeRecord(run: Machine["run"], folder: string, cmd: boolean): Promise<string | undefined> {
  const session = await opencodeSession(run, folder, cmd);
  if (session === undefined) return undefined;
  const exported = await run(`opencode export ${session.id}`, { login: true, timeoutMs: 15_000 });
  return exported?.code === 0 ? jsonIn(exported.output) || undefined : undefined;
}

export function localMachine(trash: MachineReach["trash"]): Machine {
  const machine: Machine = {
    windows: process.platform === "win32",
    nativePath: normalize,
    connection: () => undefined,
    run: (command, { login = false, timeoutMs, stdin } = {}) => new Promise((resolve) => {
      const child = exec(login && process.platform !== "win32" ? inLoginShell(command) : command, { windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }) }, (error, stdout, stderr) =>
        resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, output: `${stdout}${stderr}`, ...(error?.killed ? { timedOut: true } : {}) }));
      if (stdin !== undefined) child.stdin?.on("error", () => undefined).end(stdin);
    }),
    ready: async () => ({ ok: true }),
    checkAgent: (kind) => checkExecutor(kind),
    agentAccounts,
    agentFile: async (kind, file) => {
      if ((await machine.run(localProbe(kind), { timeoutMs: 5000 }))?.code !== 0) return undefined;
      const path = join(homedir(), ...file.split("/"));
      await mkdir(dirname(path), { recursive: true });
      return path;
    },
    delegate: (kind, folder, instructions, env, command) => runDelegatedTask(kind, folder, instructions, undefined, env, command),

    list: listLocalDirectory,
    listInside: phoneDirectory,
    viewableFiles,
    allFiles: (root, hidden = false) => listFiles(root, () => true, 6, 3000, hidden),
    customCommands: async (dirs) => {
      const custom: CommandSuggestion[] = [];
      const whole = (path: string) => readFile(path, "utf8").catch(() => "");
      const folders = await expandPlugins(dirs, async (at) => {
        const files = pluginFiles(at.home, at.repo);
        return { installed: await whole(files.installed), blocked: await whole(files.blocked), settings: await Promise.all(files.settings.map(whole)) };
      }, (at) => localCodexSkillState(at.repo));
      for (const { kind, dir, plugin } of folders) {
        // A skill's folder may be a link to where it was installed (~/.agents/skills/…): followed, as the AIs do.
        const files = kind === "commands" ? await listFiles(dir, (name) => name.toLowerCase().endsWith(".md"), 3, 200)
          : (await readdir(dir).catch(() => [])).slice(0, 200).map((name) => `${name}/SKILL.md`);
        for (const file of files) {
          const text = await readFile(join(dir, file), "utf8").then((content) => content.slice(0, 2000), () => undefined);
          const command = text === undefined ? undefined : commandFrom(kind, file, text, plugin);
          if (command) custom.push(command);
        }
      }
      return custom;
    },
    claudeCommands: (repo) => claudeListFor("local", repo, () => localClaudeFacts(repo), () => localClaudeList(repo)),
    manifests: async (root) => {
      const entries = await Promise.all(manifestFiles.map(async (name) =>
        [name, await readFile(join(root, name), "utf8").catch(() => undefined)] as const));
      return Object.fromEntries(entries.filter(([, text]) => text !== undefined)) as Manifests;
    },
    recordTail: async (format, folder, bot, own) => ({
      tail: own !== undefined ? (await fileTail(own)) ?? "" : format === "claude" ? await latestTranscriptTail(folder, undefined, bot) : format === "opencode" ? (await opencodeRecord(machine.run, folder, machine.windows)) ?? "" : (await latestCodexRollout(folder, undefined, false, undefined, bot)) ?? "",
      now: Date.now(),
    }),
    claudeRecord: async (folder, _bytes, bot, own) => {
      if (own !== undefined) return { text: await readFile(own, "utf8").catch(() => ""), whole: true };
      const text = await latestTranscript(folder, undefined, bot);
      return text === undefined ? undefined : { text, whole: true };
    },
    record: async (format, folder, bot, own) =>
      format === "claude" ? latestTranscript(folder, undefined, bot) : format === "opencode" ? opencodeRecord(machine.run, folder, machine.windows)
        : own !== undefined ? fileTail(own) : latestCodexRollout(folder, undefined, false, undefined, bot),
    recordFiles: async (format, folder) => (format === "claude" ? transcriptFiles(folder) : format === "codex" ? codexRolloutFiles(folder) : undefined),
    recordFile: async (format, folder, id) => (format === "claude" ? transcriptText(folder, id) : format === "codex" ? codexRolloutTail(id) : undefined),
    recordStamp: async (format, folder, bot, own) => {
      if (format === "opencode") {
        const session = await opencodeSession(machine.run, folder, machine.windows);
        return session && `${session.id}:${session.updated}`;
      }
      return format === "claude" ? transcriptStamp(folder, undefined, bot, own) : undefined;
    },
    askHooks: async () => {
      const dir = join(homedir(), ...askHookDir.split("/"));
      const names = (await readdir(dir).catch(() => [])).filter((name) => askHookName.test(name));
      const dated = await Promise.all(names.map(async (name) => ({ name, at: (await stat(join(dir, name)).catch(() => undefined))?.mtimeMs ?? 0 })));
      const newest = dated.sort((a, b) => b.at - a.at).slice(0, 5);
      return Promise.all(newest.map(async ({ name }) => ({ name, text: await readFile(join(dir, name), "utf8").catch(() => "") })));
    },
    dropAskHook: async (name) => {
      if (askHookName.test(name)) await rm(join(homedir(), ...askHookDir.split("/"), name), { force: true });
    },
    past: localPast,
    searchPast: (folder, label, query, signal) => searchPastLocal(folder, label, query, signal),
    agentsGone: (probes) => shellsAlone(probes),

    read: async (path, maxBytes) => {
      try {
        const info = await stat(path);
        return info.size > maxBytes ? undefined : await readFile(path);
      } catch {
        return undefined;
      }
    },
    readInside: async (root, relative, maxBytes) => {
      const steps = stepsInside(relative);
      const end = steps?.length ? await lstatInside(root, steps) : undefined;
      return end?.info.isFile() && end.info.size <= maxBytes ? readFile(end.path).catch(() => undefined) : undefined;
    },
    readText: async (path) => {
      try {
        return { ok: true, contents: await readFile(path, "utf8") };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ok: true, contents: undefined };
        return { ok: false, reason: "read_failed", detail: message(error) };
      }
    },
    saveCopy: async (path, target) => {
      try {
        await copyFile(path, target);
        return undefined;
      } catch (error) {
        return message(error);
      }
    },

    // `wx` so an existing file is the filesystem's refusal, not a check to race.
    create: async (path, contents) => {
      try {
        await writeFile(path, contents, { flag: "wx", mode: 0o600, encoding: "utf8" });
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: (error as NodeJS.ErrnoException).code === "EEXIST" ? "exists" : "write_failed", detail: message(error) };
      }
    },
    overwrite: async (path, contents) => {
      try {
        await writeFile(path, contents, { mode: 0o600 });
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: "write_failed", detail: message(error) };
      }
    },
    makeDirs: async (path) => {
      await mkdir(path, { recursive: true });
    },
    makeFolder: async (path) => {
      try {
        await mkdir(path, { recursive: false });
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: "failed", detail: message(error) };
      }
    },
    transfer: async (from, to, move) => {
      try {
        // lstat, not exists: a dangling link is a name taken all the same.
        if (await lstat(to).then(() => true, () => false)) return { ok: false, reason: "name_taken" };
        const copy = (extra = {}) => cp(from, to, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true, ...extra });
        if (!move) await copy();
        else {
          try {
            await rename(from, to);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
            // Another drive: a rename cannot reach it. The original goes only once its copy is whole.
            try {
              await copy({ preserveTimestamps: true });
            } catch (failed) {
              await rm(to, { recursive: true, force: true }).catch(() => undefined);
              throw failed;
            }
            // To the Trash, as a delete is: what was written into it during a long copy is not lost.
            // A drive without one (a network drive) keeps the original: both stay, and it says so.
            await trash(from).catch((failed) => {
              throw new Error(`${t("files.originalKept")}\n${message(failed)}`);
            });
          }
        }
        return { ok: true };
      } catch (error) {
        return { ok: false, reason: "failed", detail: message(error) };
      }
    },
    remove: async (path) => {
      try {
        await trash(path);
        return { ok: true };
      } catch (error) {
        // Already gone (deleted in Explorer, or a row not yet redrawn): what was asked for, as rm -rf has it on a node.
        if (await lstat(path).then(() => false, (e: NodeJS.ErrnoException) => e.code === "ENOENT")) return { ok: true };
        return { ok: false, reason: "failed", detail: message(error) };
      }
    },
    protect: protectLocally,
    withFiles: (use) => use(localStore),
  };
  return machine;
}

export function sshMachine(node: SshNode, reach: MachineReach): Machine {
  const options = () => reach.sshOptions(node);
  const ready = async () => (await reach.ensureKeyReady(node)).ok;
  const pooled = (command: string) => reach.probePool.run(node.id, options(), command);
  /** Codex on Windows records its cwd as C:\Users\..., not the C:/Users/... Lepons keeps. */
  const rolloutCwd = (folder: string) => (node.windows ? folder.replaceAll("/", "\\") : folder);
  /** A change on the node, its stderr kept. A script exits 3 when the name is taken. */
  const change = async (script: string): Promise<Changed> => {
    const key = await reach.ensureKeyReady(node);
    if (!key.ok) return { ok: false, reason: "failed", detail: key.reason };
    const result = await reach.runRemoteStatus(options(), `{ ${script}; } 2>&1`);
    if (result === undefined) return { ok: false, reason: "unreachable" };
    if (result.code === 3) return { ok: false, reason: "name_taken" };
    if (result.code !== 0) return { ok: false, reason: "failed", detail: result.output.trim() || `exit ${result.code}` };
    return { ok: true };
  };

  const run: Machine["run"] = async (command, { login = false, timeoutMs, stdin } = {}) =>
    reach.runRemoteStatus(options(), login ? inLoginShell(command) : command, timeoutMs, stdin);

  return {
    windows: node.windows === true,
    nativePath: (path) => path,
    connection: options,
    run,
    ready: () => reach.ensureKeyReady(node),
    checkAgent: async (kind) => checkExecutor(kind, options()),
    agentAccounts: async () =>
      remoteAgentAccounts((await run(`${probeScript}; ${remoteLoginScript}`, { login: true, timeoutMs: probeTimeoutMs }))?.output),
    agentFile: async (kind, file) => {
      const made = await run(`command -v ${programOf(kind)} >/dev/null 2>&1 && mkdir -p "$HOME"/${posixQuote(file.slice(0, file.lastIndexOf("/")))}`, { login: true });
      return made?.code === 0 ? file : undefined;
    },
    delegate: async (kind, folder, instructions, env, command) => runDelegatedTask(kind, folder, instructions, options(), env, command),

    list: async (path) => {
      const key = await reach.ensureKeyReady(node);
      if (!key.ok) return { ok: false, reason: "auth_failed", detail: key.reason };
      return listDirectory(options(), path);
    },
    listInside: async (root, relative) => {
      const script = phoneDirectoryScript(root, relative, posixQuote);
      if (!script || !(await ready())) return undefined;
      const output = await reach.runRemoteStatus(options(), script);
      return output?.code === 0 ? parsePhoneDirectory(output.output) : undefined;
    },
    viewableFiles: async (root, showHidden = false) => {
      if (!(await ready())) return [];
      const output = await reach.runRemote(options(), `cd ${posixQuote(root)} && ${viewableFindScript(showHidden)}`);
      return parseFindOutput(output ?? "", (path) => viewable(path) && hiddenAllowed(path, showHidden));
    },
    allFiles: async (root, hidden = false) => {
      if (!(await ready())) return [];
      const output = (await reach.runRemote(options(), `cd ${posixQuote(root)} && ${findScript(6, [], hidden)} | head -c 400000`)) ?? "";
      // What follows the last NUL is a name `head` cut in two.
      return parseFindOutput(output.slice(0, output.lastIndexOf("\0") + 1), (path) => hidden === true || hiddenAllowed(path, hidden === "safe")).slice(0, 3000);
    },
    customCommands: async (dirs) => {
      if (!(await ready())) return [];
      // Claude's asks twice: which plugins it loads there, then their folders with the rest.
      // Over the connection already open, as the other reads here.
      const run = async (script: string) => (await pooled(script)) ?? (await reach.runRemote(options(), script));
      const folders = await expandPlugins(dirs, async (at) => parsePluginState((await run(pluginStateScript(at, posixQuote))) ?? ""),
        async (at) => parseCodexSkillState((await run(codexSkillStateScript(at, posixQuote))) ?? ""));
      return parseCommandOutput((await run(commandScript(folders, posixQuote))) ?? "");
    },
    claudeCommands: async (repo) => {
      if (node.home === "" || !(await ready())) return undefined;
      return claudeListFor(node.id, repo, async () => {
        // Over the connection already open, as the other reads here.
        const script = claudeFactsScript(node.home, repo, posixQuote);
        const output = (await pooled(script)) ?? (await reach.runRemote(options(), script));
        return output === undefined ? undefined : parseClaudeFacts(output);
      }, async () => {
        const ran = await run(claudeListScript(repo, posixQuote), { login: true, timeoutMs: 20_000 });
        return ran ? parseClaudeList(ran.output) : undefined;
      });
    },
    manifests: async (root) => {
      if (!(await ready())) return undefined;
      const result = await reach.runRemoteStatus(options(), inLoginShell(`cd ${posixQuote(root)} && ${manifestScript()}`));
      return result ? parseManifestOutput(result.output) : undefined;
    },
    recordTail: async (format, folder, bot, own) => {
      if (!(await ready())) return undefined;
      if (format === "opencode") {
        const [clock, tail] = await Promise.all([run("date +%s"), opencodeRecord(run, folder, false)]);
        const now = Number(clock?.output.trim());
        return clock?.code === 0 && Number.isFinite(now) ? { tail: tail ?? "", now: now * 1000 } : undefined;
      }
      const script = own !== undefined ? `tail -c ${tailBytes} ${posixQuote(own)} 2>/dev/null`
        : format === "claude" ? remoteTranscriptTailScript(folder, bot) : remoteRolloutScript(rolloutCwd(folder), bot);
      const output = afterMark(await reach.runRemote(options(), marked(`date +%s; ${script}`)));
      const clock = /^(\d+)\r?\n/.exec(output ?? "");
      return clock ? { tail: output!.slice(clock[0].length), now: Number(clock[1]) * 1000 } : undefined;
    },
    record: async (format, folder, bot, own) => {
      if (format === "opencode") return (await ready()) ? opencodeRecord(run, folder, false) : undefined;
      if (format === "codex") {
        const script = own !== undefined ? `tail -c ${tailBytes} ${posixQuote(own)} 2>/dev/null` : remoteRolloutScript(rolloutCwd(folder), bot);
        return (await pooled(script)) ?? (await reach.runRemote(options(), script));
      }
      if (node.home === "") return undefined;
      const dir = `${node.home}/.claude/projects/${projectSlug(folder)}`;
      const script = `f=$(${pickScript(`${posixQuote(dir)}/*.jsonl`, bot)}); [ -n "$f" ] && tail -c 500000 "$f"`;
      return readWithProbe(
        reach.probeCache,
        `${node.id}::${folder}\0${bot ?? ""}`,
        () => pooled(probeCommand(dir)),
        async () => (await pooled(script)) ?? (await reach.runRemote(options(), script)),
      );
    },
    claudeRecord: async (folder, bytes, bot, own) => {
      if (node.home === "" && own === undefined) return undefined;
      const dir = `${node.home}/.claude/projects/${projectSlug(folder)}`;
      const key = `${node.id}::${dir}\0${bot ?? ""}`;
      let held = heldRecords.get(key);
      if (!held) heldRecords.set(key, (held = heldRecord(dir, bot)));
      return held(bytes, async (script) => (await pooled(script)) ?? (await reach.runRemote(options(), script)), own);
    },
    recordFiles: async (format, folder) => {
      if (format === "opencode" || (format === "claude" && node.home === "")) return undefined;
      const script = format === "claude" ? remoteTranscriptListScript(posixQuote(`${node.home}/.claude/projects/${projectSlug(folder)}`)) : remoteRolloutListScript(rolloutCwd(folder));
      const output = (await pooled(script)) ?? (await reach.runRemote(options(), script));
      return output === undefined ? undefined : parseFileList(output);
    },
    recordFile: async (format, folder, id) => {
      // Only a path the listing could have given: under the agent's own folder, nothing a quote could break.
      const root = format === "claude" ? `${node.home}/.claude/projects/${projectSlug(folder)}/` : format === "codex" ? `${node.home}/.codex/sessions/` : undefined;
      if (root === undefined || node.home === "" || !id.startsWith(root) || id.includes("..") || /['\n\r]/.test(id) || !id.endsWith(".jsonl")) return undefined;
      const script = `tail -c ${format === "claude" ? 2_000_000 : tailBytes} ${posixQuote(id)}`;
      return (await pooled(script)) ?? (await reach.runRemote(options(), script));
    },
    recordStamp: async (format, folder, _bot, own) => {
      if (format === "opencode") {
        const session = (await ready()) ? await opencodeSession(run, folder, false) : undefined;
        return session && `${session.id}:${session.updated}`;
      }
      if (format !== "claude" || (node.home === "" && own === undefined)) return undefined;
      // find takes a file as its starting point too: own alone, wherever it is.
      const script = probeCommand(own ?? `${node.home}/.claude/projects/${projectSlug(folder)}`);
      return ((await pooled(script)) ?? (await reach.runRemote(options(), script)))?.trim() || undefined;
    },
    askHooks: async () => askHookListing((await pooled(askHookScript)) ?? (await reach.runRemote(options(), askHookScript)) ?? ""),
    dropAskHook: async (name) => {
      if (askHookName.test(name)) await reach.runRemote(options(), `rm -f ~/${askHookDir}/${name}`);
    },
    // A connection of its own: stopping the search drops it.
    searchPast: (folder, label, query, signal) => searchPastRemote((script) => execInPty(options(), script, false),
      node.home === "" ? "" : `${node.home}/.claude/projects/${projectSlug(folder)}`, rolloutCwd(folder), label, query, signal),
    past: async (folder, label) => {
      // Over the open link first: the search window asks every folder of a PC each time it opens.
      const read = async (script: string) => (await pooled(script)) ?? (await reach.runRemote(options(), script));
      const [claude, codex] = await Promise.all([
        node.home === "" ? "" : read(remoteClaudePastScript(`${node.home}/.claude/projects/${projectSlug(folder)}`)),
        read(remoteCodexPastScript(rolloutCwd(folder))),
      ]);
      if (claude === undefined || codex === undefined) return null;
      return [...parsePastListing("claude", claude, label), ...parsePastListing("codex", codex, label)].sort((a, b) => b.at - a.at);
    },
    agentsGone: async (probes) => {
      if (!(await ready())) return undefined;
      // Timed: one PC whose rc file never lets go would stop the looks at every PC.
      const result = await reach.runRemoteStatus(options(), inLoginShell(node.darwin ? macPanesScript : tmuxPanesScript), probeTimeoutMs);
      return result ? tmuxGone(result.output, probes) : undefined;
    },

    read: async (path, maxBytes) => {
      // POSIX spellings only: `stat -c` is GNU (macOS spells it `stat -f %z`), and
      // `base64 FILE` is not accepted by every BSD base64, so a Mac node failed
      // every preview. `wc -c` pads with spaces on BSD, hence the tr.
      const quoted = posixQuote(path);
      // By its exit code: a file it may not read prints the shell's complaint, which is no file's bytes.
      const encoded = await reach.runRemoteStatus(options(), `[ -f ${quoted} ] && [ "$(wc -c < ${quoted} | tr -d ' ')" -le ${maxBytes} ] && base64 < ${quoted}`);
      // ponytail: an empty file prints nothing, so it reads as gone here though not on this PC.
      return encoded?.code !== 0 || encoded.output.trim() === "" ? undefined : Buffer.from(encoded.output.replace(/\s+/g, ""), "base64");
    },
    readInside: async (root, relative, maxBytes) => {
      const steps = stepsInside(relative);
      if (!steps?.length) return undefined;
      let current = root.replace(/\/+$/, "");
      const checks = steps.map((part) => { current += `/${part}`; return `[ ! -L ${posixQuote(current)} ]`; });
      const quoted = posixQuote(current);
      const encoded = await reach.runRemoteStatus(options(), `${checks.join(" && ")} && [ -f ${quoted} ] && [ "$(wc -c < ${quoted} | tr -d ' ')" -le ${maxBytes} ] && base64 < ${quoted}`);
      return encoded?.code === 0 ? Buffer.from(encoded.output.replace(/\s+/g, ""), "base64") : undefined;
    },
    readText: (path) => readRemoteFile(options(), path),
    saveCopy: async (path, target) => {
      const key = await reach.ensureKeyReady(node);
      if (!key.ok) return key.reason;
      return downloadFile(options(), path, target);
    },

    create: (path, contents) => writeRemoteFile(options(), path, contents),
    overwrite: (path, contents) => overwriteRemoteFile(options(), path, contents),
    makeDirs: async (path) => {
      await reach.runRemote(options(), `mkdir -p ${posixQuote(path)}`);
    },
    makeFolder: async (path) => {
      // `mkdir` without -p, so an existing folder is reported rather than
      // silently accepted as if this had made it.
      const output = await reach.runRemote(options(), `mkdir ${posixQuote(path)} 2>&1 && echo lepons-made`);
      if (output === undefined) return { ok: false, reason: "unreachable" };
      return output.includes("lepons-made") ? { ok: true } : { ok: false, reason: "failed", detail: output.trim() };
    },
    transfer: (from, to, move) => change(transferScript(from, to, move)),
    remove: (path) => change(removeScript(path)),
    protect: async (root, relative) =>
      parseProtectOutput((await reach.runRemote(options(), `cd ${posixQuote(root)} && ${protectCommand(relative)}`)) ?? ""),
    withFiles: async (use) => {
      const key = await reach.ensureKeyReady(node);
      if (!key.ok) return { ok: false, reason: "unreachable", detail: key.reason };
      return withRemoteStore(options(), use);
    },
  };
}

export const machineFor = (node: NodeConfig, reach: MachineReach): Machine =>
  node.kind === "local" ? localMachine(reach.trash) : sshMachine(node, reach);

/**
 * What a shared repository hands an agent on another PC: masked and held to its
 * root. By connection rather than node: the share catalog carries only that.
 */
export const sharedReads = (connect: ConnectOptions | undefined): {
  read(request: LocalReadRequest): Promise<ReadResponse>;
  grep(request: Parameters<typeof grepLocal>[0]): Promise<GrepResult>;
} => connect
  ? { read: (request) => readSharedRemote(connect, request), grep: (request) => grepRemote(connect, request) }
  : { read: readLocalFile, grep: grepLocal };
