import { posixQuote, type Session, type SessionState } from "../session/state.ts";
import type { CommandDir } from "../phone/suggest.ts";
import type { RecordFormat } from "../workflow/turn.ts";
import { SESSION_HEADER, SESSION_VARIABLE } from "../mcp/caller.ts";

export type AgentKind = "claude" | "codex" | "grok" | "agy" | "agent" | "opencode";

/** What a session starts with: an agent, or the machine's plain shell. */
export type Executor = AgentKind | "shell";

/**
 * The environment variable Codex and Grok read their bearer token from.
 *
 * Codex's `mcp add` takes the *name* of a variable rather than the token, so
 * the token has to be present in the session's environment. Claude takes the
 * header literally and needs no such variable. This asymmetry is the reason
 * agent differences live in one table instead of being sprinkled through the
 * session and share code.
 */
export const codexTokenVariable = "LEPONS_TOKEN";

/**
 * The session header as a CLI that expands `${VAR}` in its MCP headers takes it (Claude, Grok: task-0 spike, Outcome C).
 * Stored and printed back by `mcp get` as is, so it is also what an agreeing registration shows.
 */
const sessionHeaderLine = `${SESSION_HEADER}: \${${SESSION_VARIABLE}}`;
/** What a `get` prints for a registration that agrees: its URL, its token and the session header. */
const registrationMarks = (url: string, token: string): string[] => [`URL: ${url}`, `Bearer ${token}`, sessionHeaderLine];

/** How an agent is told about an MCP server: a command of its own, or a file it reads. */
export type McpCommand = {
  /** Registers the cockpit's endpoint with this agent, on that machine. */
  add(url: string, token: string): string;
  remove(name: string): string;
  /** Prints the registration, with its URL and token: one that agrees is left unwritten. */
  get?(name: string): string;
  /** No way to compare, and add does not replace: taken off first. */
  removeFirst?: true;
  /** A file the session header goes into after `add`, which has no flag for it (edit: undefined writes nothing). */
  sessionFile?: { file: string; edit(existing: string | undefined): string | undefined };
  /**
   * Holds a server with a token of its own, which the tools bridge needs. The
   * others read LEPONS_TOKEN, which only the share sets.
   */
  toolsBridge: boolean;
};
export type McpFile = {
  /** Relative to the account's home (SFTP starts there too). */
  file: string;
  /** The key its entries name the URL by. */
  urlKey: "serverUrl" | "url";
  /** OpenCode's own layout: servers under "mcp", each { type: "remote", url, headers }. */
  opencode?: true;
  /** The session header's value, in the variable syntax this agent expands; null where it sends any form literally. */
  session: string | null;
};

/**
 * What an agent can do beyond launching. Every row answers every question, so
 * a new agent is one entry and a partial one says what it lacks: null is a
 * declared "no", which callers take as "none", never as another agent's.
 */
export interface AgentCapabilities {
  /**
   * The format of the session record the workflow view reads. Null means
   * status only: reading another agent's file instead would narrate a
   * different session's work as if it were this one.
   */
  transcript: RecordFormat | null;
  /**
   * What says a session that went quiet finished or is asking: that record
   * (workflow/turn.ts), or output rhythm alone, which cannot tell them apart and
   * calls every quiet the operator's turn.
   */
  status: "record" | "rhythm";
  mcp: McpCommand | McpFile;
  /** The phone's "/" list: whose built-ins, and the folders its custom commands live in. */
  commands: {
    builtins: "claude" | "codex" | "opencode";
    folders(repoPath: string, home: string): CommandDir[];
  } | null;
  /** The headless line for a delegated task; the instructions arrive on stdin. */
  delegate: string | null;
  usage: {
    /** Leaves token counts on disk (agent/token-stats.ts). */
    tokens: boolean;
    /**
     * Where its plan limits come from (agent/usage.ts): a status line given on
     * the launch line, one written into its settings file, its session record.
     */
    limits: "statusLineFlag" | "statusLineFile" | "record" | null;
  };
}

export interface AgentSpec {
  kind: AgentKind;
  label: string;
  /** The short name on session tags and map toggles. */
  short: string;
  /** Prints a version and exits without needing authentication. */
  versionCommand: string;
  /** A new session, in the CLI's own permission mode. */
  sessionCommand: string;
  /**
   * Appended when the operator chose to skip permission checks: no prompts
   * and, for Codex, no sandbox. Off unless chosen -- Claude Code 2.1.283+
   * already starts in auto mode, where a classifier reviews each action.
   */
  bypassFlag: string;
  /**
   * Used instead when checks are not skipped: Codex's --approve-for-me
   * routes its approval prompts to an automatic reviewer inside the
   * workspace-write sandbox -- the counterpart of Claude Code's auto mode,
   * which Claude already starts in on its own.
   */
  reviewFlag: string;
  /** Names the session after its folder (prompt box, /resume, title), where supported. */
  nameFlag?: (name: string, shell: "posix" | "cmd") => string;
  install: { posix: string; win32: string };
  /** Signs in with the operator's own account, in a terminal. */
  loginCommand: string;
  /** Used instead of loginCommand on another PC, where a browser callback to localhost cannot arrive. */
  remoteLoginCommand?: string;
  /** Prints sign-in state; absent where the CLI has none (read by signedInFrom). */
  loginStatusCommand?: string;
  /**
   * Set in the session environment on another PC only: Cursor would open its
   * sign-in page in a browser there, which is not the operator's; Claude would
   * leave the SSH login for a background job (see claude's).
   */
  remoteEnv?: Record<string, string>;
  /** Followed by the first 8 of a conversation's id, ends the background job it is in, which keeps it from being resumed on another PC (remoteEnv). Fails when it is in none. */
  endBackgroundCommand?: string;
  /** Set in every session's environment, on this PC and another. */
  env?: Record<string, string>;
  /** Runs this agent as an MCP server, exposing its own tools over stdio. */
  mcpServeCommand: string[];
  /** Set in the session environment before the agent runs, when needed. */
  sessionEnv(token: string): Record<string, string>;
  can: AgentCapabilities;
  /**
   * Continues the folder's most recent conversation. A fork for most agents: the original may still be open in VS
   * Code or another terminal, and two processes appending to one conversation interleave. Not for Claude (see there).
   * Absent where the CLI cannot fork a conversation: resume then starts a
   * new one (resumeLine), and the dialog does not offer it.
   */
  resumeCommand?: string;
  /**
   * Continues one conversation the operator picked from the list (spec C-5),
   * as a new one -- a fork, for resumeCommand's reason. Absent where the CLI
   * cannot fork a chosen conversation; the list then leaves the agent out.
   */
  resumeIdCommand?: (id: string) => string;
  /**
   * Continues a person's own conversation by its id where resumeCommand would take the folder's newest (launchResume),
   * as resumeCommand does it: in place for Claude. Absent: resumeIdCommand.
   */
  continueIdCommand?: (id: string) => string;
  /**
   * Whether that resume exits, rather than starting a new conversation, in
   * a folder with none to continue. Claude does: "No conversation found to
   * continue", exit 1 (checked in a terminal). Codex's `fork --last` starts
   * fresh on its own.
   */
  resumeExitsWhenEmpty: boolean;
  /** Keeps itself up to date: no update command to run first. */
  updatesItself?: true;
  /** Typed into a resumed session where the CLI forks only from inside the conversation (typeWhenSettled). */
  forkCommand?: string;
  /** Typed to start a new conversation in the same session (a bot's fresh run). Absent where unchecked: the session is reopened instead. */
  clearCommand?: string;
  /**
   * In the CLI's output once its prompt takes words (typeWhenSettled): what is typed then reaches it, not a shell or
   * a screen still loading. Absent where unmeasured: a long quiet stands in.
   */
  readyMark?: RegExp;
}

export const agents: Record<AgentKind, AgentSpec> = {
  claude: {
    kind: "claude",
    label: "Claude Code",
    short: "Claude",
    versionCommand: "claude --version",
    // No --model: the CLI's own default, so updating Claude Code is what moves
    // a session onto a newer model -- a pinned name would hold every machine
    // on the old one after an update. Effort is fixed at "high", the floor
    // the operator chose: not "ultracode", whose always-exhaustive behaviour
    // burned context fast on small asks, and raisable per session with
    // /effort. Per docs the effort choice is session-only, so it belongs on
    // the launch line rather than in any persisted setting.
    sessionCommand: "claude --effort high",
    // Not a fork: Lepons continues its own sessions with this (every restart, every reopen), and --fork-session wrote a
    // whole copy of the conversation under a new id each time -- /resume filled with duplicates, and the phone read the
    // copy's old ending as the session's state. One Claude per folder in Lepons, so nothing else appends to it here.
    resumeCommand: "claude --effort high --continue",
    resumeIdCommand: (id) => `claude --effort high --resume ${id} --fork-session`,
    // --continue's own way, by id: the same conversation, no copy ("--fork-session: When resuming, create a new session
    // ID instead of reusing the original", 2.1.332).
    continueIdCommand: (id) => `claude --effort high --resume ${id}`,
    bypassFlag: "--dangerously-skip-permissions",
    reviewFlag: "",
    // cmd.exe has no quoting for `"` and expands %VAR% even inside quotes,
    // so those go; anything else stays as the operator named the folder.
    nameFlag: (name, shell) =>
      `--name ${shell === "cmd" ? `"${name.replace(/["%\r\n]/g, "")}"` : posixQuote(name)}`,
    resumeExitsWhenEmpty: true,
    clearCommand: "/clear",
    // Its prompt's footer, "? for shortcuts" or a mode's "(shift+tab to cycle)", drawn with the box (2.1.332, measured
    // here at 1.0 s; the cursor moves between its words leave these whole). A question at start has no footer.
    readyMark: /shortcuts|shift\+tab/,
    install: {
      posix: "curl -fsSL https://claude.ai/install.sh | bash",
      win32: "irm https://claude.ai/install.ps1 | iex",
    },
    loginCommand: "claude auth login",
    loginStatusCommand: "claude auth status",
    // From 2.1.354 its fullscreen view cuts a wide code block or table at the edge, to be scrolled sideways: what is cut
    // is not on the screen, so a drag cannot copy it. Wrapped instead, as before. A person's own settings.json env wins.
    env: { CLAUDE_CODE_HORIZONTAL_SCROLL: "0" },
    // No /bg, and no ← on an empty prompt: they move the talk to a job of Claude's own daemon, out of the session Lepons
    // holds, so stopping the session leaves it running. On a Mac it also loses the SSH login's folder access: every read
    // of ~/Downloads was refused there, through each reopening, as the resume only attached to the job again (12/23).
    remoteEnv: { CLAUDE_CODE_DISABLE_AGENT_VIEW: "1" },
    // Refused while that variable is set.
    endBackgroundCommand: "env -u CLAUDE_CODE_DISABLE_AGENT_VIEW claude stop",
    mcpServeCommand: ["claude", "mcp", "serve"],
    sessionEnv: () => ({}),
    can: {
      // ~/.claude/projects/<slug>/*.jsonl -- see transcriptFor.
      transcript: "claude",
      status: "record",
      mcp: {
        // --scope user, so the registration applies everywhere on that machine
        // rather than only in whichever directory it happened to run in.
        add: (url, token) =>
          `claude mcp add --scope user --transport http lepons ${posixQuote(url)} ` +
          `--header ${posixQuote(`Authorization: Bearer ${token}`)} --header ${posixQuote(sessionHeaderLine)}`,
        remove: (name) => `claude mcp remove ${name} -s user`,
        get: (name) => `claude mcp get ${name}`,
        toolsBridge: true,
      },
      commands: {
        builtins: "claude",
        folders: (repoPath, home) => [
          { kind: "commands", dir: `${repoPath}/.claude/commands` },
          { kind: "commands", dir: `${home}/.claude/commands` },
          { kind: "skills", dir: `${repoPath}/.claude/skills` },
          { kind: "skills", dir: `${home}/.claude/skills` },
          { kind: "plugins", home, repo: repoPath },
        ],
      },
      delegate: "claude --effort high --dangerously-skip-permissions -p",
      usage: { tokens: true, limits: "statusLineFlag" },
    },
  },
  codex: {
    kind: "codex",
    label: "Codex",
    short: "Codex",
    versionCommand: "codex --version",
    // Codex's default model, for the same reason as Claude's above, and
    // reasoning effort fixed at "high" -- the floor; raisable per session.
    sessionCommand: 'codex -c model_reasoning_effort="high" --dangerously-bypass-hook-trust',
    // `fork --last` picks the newest session recorded for this folder; the
    // other options carry over, verified against `codex fork --help`.
    resumeCommand: 'codex fork --last -c model_reasoning_effort="high" --dangerously-bypass-hook-trust',
    // `codex fork <SESSION_ID>` forks that one (`codex fork --help`).
    resumeIdCommand: (id) => `codex fork ${id} -c model_reasoning_effort="high" --dangerously-bypass-hook-trust`,
    bypassFlag: "--dangerously-bypass-approvals-and-sandbox",
    reviewFlag: "--approve-for-me",
    resumeExitsWhenEmpty: false,
    clearCommand: "/new",
    // Its own "idle" (OSC 7501) once it takes input: 2.8 s in, after its hooks question, measured with 0.172. Its prompt
    // is drawn earlier, while it loads, and it draws on for seconds after (MCP servers starting); a line sent then waits
    // as a "queued follow-up" and runs once they are up (measured).
    readyMark: /\x1b\]7501;state=idle/,
    install: {
      posix: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
      win32: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"',
    },
    loginCommand: "codex login",
    // The browser sign-in calls back to localhost:1455 on the PC running
    // codex, which a remote PC's browser never reaches: a device code instead.
    remoteLoginCommand: "codex login --device-auth",
    loginStatusCommand: "codex login status",
    // Codex has no equivalent "serve my own tools" mode, so a Codex machine
    // can lend nothing; openBridge only ever reads the owner's entry.
    mcpServeCommand: [],
    sessionEnv: (token) => ({ [codexTokenVariable]: token }),
    can: {
      // ~/.codex/sessions/**/rollout-*.jsonl -- see latestCodexRollout.
      transcript: "codex",
      status: "record",
      mcp: {
        add: (url) =>
          `codex mcp add lepons --url ${posixQuote(url)} ` +
          `--bearer-token-env-var ${codexTokenVariable}`,
        remove: (name) => `codex mcp remove ${name}`,
        // Its http_headers sends `${VAR}` literally; env_http_headers names the variable (Outcome C). `mcp add` rewrites
        // the table without it, so it goes back in after every add.
        sessionFile: { file: ".codex/config.toml", edit: codexSessionHeaderWith },
        toolsBridge: false,
      },
      commands: {
        builtins: "codex",
        // Nothing custom: 0.172 has no /prompts:, and its skills are "$" mentions (phone/suggest.ts codexBuiltins).
        folders: () => [],
      },
      delegate: 'codex exec -c model_reasoning_effort="high" --dangerously-bypass-approvals-and-sandbox -',
      usage: { tokens: true, limits: "record" },
    },
  },
  grok: {
    kind: "grok",
    label: "Grok",
    short: "Grok",
    // A subcommand: the reference lists no top-level --version.
    versionCommand: "grok version",
    // No --effort: the reference names the flag but not its levels.
    sessionCommand: "grok",
    resumeCommand: "grok -c --fork-session",
    bypassFlag: "--always-approve",
    reviewFlag: "",
    // Unchecked whether -c exits in a folder with nothing to continue; the
    // fallback costs nothing where it does not.
    resumeExitsWhenEmpty: true,
    install: {
      posix: "curl -fsSL https://x.ai/cli/install.sh | bash",
      win32: "irm https://x.ai/cli/install.ps1 | iex",
    },
    loginCommand: "grok login",
    mcpServeCommand: [],
    sessionEnv: (token) => ({ [codexTokenVariable]: token }),
    // Partial: launches, registers and counts tokens, nothing else.
    can: {
      // Sessions live in ~/.grok/sessions, in a form this does not read.
      transcript: null,
      status: "rhythm",
      mcp: {
        // Grok expands ${VAR} in headers when it loads its config, so the token
        // reaches it through the session's environment, as with Codex; single
        // quotes keep the shell from expanding it first.
        add: (url) =>
          `grok mcp add --transport http lepons ${posixQuote(url)} ` +
          `--header ${posixQuote(`Authorization: Bearer \${${codexTokenVariable}}`)} --header ${posixQuote(sessionHeaderLine)}`,
        remove: (name) => `grok mcp remove ${name}`,
        removeFirst: true,
        toolsBridge: false,
      },
      // ponytail: its own commands are not listed; add when its command folder is read.
      commands: null,
      delegate: null,
      usage: { tokens: true, limits: null },
    },
  },
  agy: {
    kind: "agy",
    label: "Antigravity",
    short: "Antigravity",
    versionCommand: "agy --version",
    // Effort "low through max, depending on the model": high is the floor
    // Claude and Codex start at too.
    sessionCommand: "agy --effort high",
    // -c continues this folder's latest conversation. There is no fork flag,
    // so forkCommand branches it once the screen is up.
    resumeCommand: "agy --effort high -c",
    forkCommand: "/fork",
    bypassFlag: "--dangerously-skip-permissions",
    // --mode auto is Preview, needs the sandbox and is not offered to
    // business accounts.
    reviewFlag: "",
    // Unchecked whether -c exits in a folder with nothing to continue; the
    // fallback costs nothing where it does not.
    resumeExitsWhenEmpty: true,
    updatesItself: true,
    install: {
      posix: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
      win32: "irm https://antigravity.google/cli/install.ps1 | iex",
    },
    // No login command: the first launch signs in, by browser or, over
    // SSH, by a pasted code.
    loginCommand: "agy",
    mcpServeCommand: [],
    sessionEnv: () => ({}),
    // Partial: launches, registers and reports usage, nothing else.
    can: {
      // Conversations live in SQLite, in a form this does not read.
      transcript: null,
      status: "rhythm",
      // No mcp add: lepons is written into its MCP file (mcpFileWith).
      // It sends ${VAR}, $VAR and ${env:VAR} alike literally (Outcome C): no session header, the one-session rule instead.
      mcp: { file: ".gemini/config/mcp_config.json", urlKey: "serverUrl", session: null },
      // ponytail: its own commands are not listed; add when its command folder is read.
      commands: null,
      delegate: null,
      usage: { tokens: true, limits: "statusLineFile" },
    },
  },
  agent: {
    kind: "agent",
    label: "Cursor",
    short: "Cursor",
    // cursor-agent, never the bare `agent` its installer also makes: Grok's installer puts an agent.exe of its own in
    // ~/.grok/bin, and where that comes first on PATH `agent` is Grok -- read as Cursor installed, and run as it.
    versionCommand: "cursor-agent --version",
    // No effort flag, and no --model, for the same reason as Claude's.
    sessionCommand: "cursor-agent",
    // No resumeCommand: --continue writes into the original chat, which
    // may be open in the editor, and there is no fork (spec 4.7).
    bypassFlag: "--force",
    reviewFlag: "",
    resumeExitsWhenEmpty: false,
    install: {
      posix: "curl https://cursor.com/install -fsS | bash",
      win32: "irm 'https://cursor.com/install?win32=true' | iex",
    },
    loginCommand: "cursor-agent login",
    loginStatusCommand: "cursor-agent status",
    remoteEnv: { NO_OPEN_BROWSER: "1" },
    mcpServeCommand: [],
    sessionEnv: () => ({}),
    // Partial: launches and registers, nothing else.
    can: {
      // Chats are stored in a form the docs do not describe.
      transcript: null,
      status: "rhythm",
      // No mcp add: lepons is written into its MCP file (mcpFileWith).
      mcp: { file: ".cursor/mcp.json", urlKey: "url", session: `\${env:${SESSION_VARIABLE}}` },
      // ponytail: its own commands are not listed; add when its command folder is read.
      commands: null,
      delegate: null,
      usage: { tokens: false, limits: null },
    },
  },
  opencode: {
    kind: "opencode",
    label: "OpenCode",
    short: "OpenCode",
    versionCommand: "opencode --version",
    // No --model: the model the operator chose in OpenCode itself, any provider.
    sessionCommand: "opencode",
    // --fork, for the reason Claude's resume forks (checked against `opencode --help`, 1.19.5).
    resumeCommand: "opencode --continue --fork",
    // ponytail: no resumeIdCommand -- the past-conversations list does not read OpenCode yet (`opencode session list` would).
    bypassFlag: "--auto",
    reviewFlag: "",
    // ponytail: unchecked whether --continue exits where nothing was recorded; the fallback costs nothing if not.
    resumeExitsWhenEmpty: true,
    clearCommand: "/new",
    install: {
      posix: "curl -fsSL https://opencode.ai/install | bash",
      win32: "npm install -g opencode-ai",
    },
    // Optional: OpenCode's own free models need no account; this adds a provider's.
    loginCommand: "opencode auth login",
    mcpServeCommand: [],
    sessionEnv: () => ({}),
    can: {
      // `opencode session list` / `opencode export`, its own JSON -- see workflow/opencode.ts.
      transcript: "opencode",
      status: "record",
      // `opencode mcp add` has no remove, so lepons is written into its global config.
      // ponytail: {env:VAR} is its documented form, untested (not installed for the spike); check when it is.
      mcp: { file: ".config/opencode/opencode.json", urlKey: "url", opencode: true, session: `{env:${SESSION_VARIABLE}}` },
      commands: {
        builtins: "opencode",
        // It reads command/ and commands/ alike (`{command,commands}/**/*.md`, 1.19.5).
        folders: (repoPath, home) => [
          { kind: "commands", dir: `${repoPath}/.opencode/command` },
          { kind: "commands", dir: `${repoPath}/.opencode/commands` },
          { kind: "commands", dir: `${home}/.config/opencode/command` },
          { kind: "commands", dir: `${home}/.config/opencode/commands` },
        ],
      },
      // `opencode run` takes the message from stdin when none is given (seen on a Mac, 1.19.5).
      delegate: "opencode run --auto",
      usage: { tokens: true, limits: null },
    },
  },
};

export function agentSpec(kind: AgentKind): AgentSpec {
  return agents[kind];
}

export const agentKinds = Object.keys(agents) as AgentKind[];
/** The agents that take delegated tasks. */
export const delegateAgents = agentKinds.filter((kind) => agents[kind].can.delegate !== null);
/** The agents whose plan limits can be read. */
export const usageLimitAgents = agentKinds.filter((kind) => agents[kind].can.usage.limits !== null);
/** The agents registered by a command of their own, and by a file. */
export const mcpCommandAgents = agentKinds.flatMap((kind) => {
  const mcp = agents[kind].can.mcp;
  return "add" in mcp ? [{ kind, label: agents[kind].label, mcp }] : [];
});
export const mcpFileAgents = agentKinds.flatMap((kind) => {
  const mcp = agents[kind].can.mcp;
  return "file" in mcp ? [{ kind, label: agents[kind].label, ...mcp }] : [];
});
/** The agents that can hold the tools bridge's registration. */
export const toolsBridgeAgents = mcpCommandAgents.filter(({ mcp }) => mcp.toolsBridge).map(({ kind }) => kind);

/**
 * The script that brings another PC's command-registered agents in line with
 * the map. A chosen agent is registered; one not chosen has it taken away, so
 * unticking is a real "off"; one not installed is skipped. A failure is
 * prefixed with the agent's name, so the operator sees which one refused.
 * Any server but lepons is the tools bridge, which not every agent can hold.
 */
export function mcpRegisterScript(name: string, url: string, token: string, chosen: readonly AgentKind[]): string {
  const lines = mcpCommandAgents.filter(({ kind }) => name === "lepons" || toolsBridgeAgents.includes(kind)).map(({ kind, label, mcp }) => {
    const present = `command -v ${programOf(kind)} >/dev/null 2>&1`;
    const remove = `${mcp.remove(name)} >/dev/null 2>&1`;
    if (!chosen.includes(kind)) return `${present} && ${remove}`;
    const add = `${mcp.add(url, token).replace(" lepons ", ` ${name} `)} 2>&1`;
    const get = mcp.get && `${mcp.get(name)} 2>/dev/null`;
    // Both halves, not just the URL: the token is as much a part of a working
    // registration as the port, and one that still points at the right place
    // with last launch's token answers 401 rather than failing to connect.
    const write = get
      ? `${registrationMarks(url, token).map((mark) => `${get} | grep -qF ${posixQuote(mark)}`).join(" && ")} || { ${remove}; ${add}; }`
      : mcp.removeFirst ? `${remove}; ${add}` : add;
    return `if ${present}; then { out=$( ${write} ) || { echo "${label}: $out"; rc=1; }; }; fi`;
  });
  return ["rc=0", ...lines, "exit $rc"].join("; ");
}

/** Takes every command-held registration off another PC, including the tools bridge's. */
export function mcpUnregisterScript(): string {
  const lines = mcpCommandAgents.map(({ kind, mcp }) => {
    const names = mcp.toolsBridge ? ["lepons", "lepons-tools"] : ["lepons"];
    return `command -v ${programOf(kind)} >/dev/null 2>&1 && { ${names.map((name) => mcp.remove(name)).join("; ")}; } >/dev/null 2>&1`;
  });
  return [...lines, "true"].join("; ");
}

/** One server `claude mcp list` printed: its name, how it is, and what it runs or reaches (`detail`). */
export type McpServer = { name: string; status: "connected" | "failed" | "needs-auth" | string; detail?: string };

/**
 * `claude mcp list`'s lines, "name: what - ✔ Connected" (2.1.x; also "✗ Failed to connect", "! Needs authentication",
 * "⏸ Pending approval", "Not checked"). The name ends at the first ": ", the status starts after the last " - "; its
 * words read only as the CLI's own, past its mark ("Not connected" is not "Connected").
 */
export function parseMcpList(output: string): McpServer[] {
  const servers: McpServer[] = [];
  for (const line of output.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/)) {
    const match = /^(.+?): (.+) - (.+)$/.exec(line.trim());
    if (!match) continue;
    const [, name, detail, mark] = match as unknown as [string, string, string, string];
    const said = mark.replace(/^[^\p{L}\p{N}]+/u, "");
    const status = /^failed\b/i.test(said) ? "failed" : /^needs auth/i.test(said) ? "needs-auth" : /^connected$/i.test(said) ? "connected" : said;
    servers.push({ name, status, detail });
  }
  return servers;
}

/** Whether a stored or received value names a row of the table. */
export function isAgentKind(value: unknown): value is AgentKind {
  return typeof value === "string" && Object.hasOwn(agents, value);
}

/** A conversation id as Claude and Codex write them; it goes onto a launch line unquoted. */
export function isConversationId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** What a launch line continues: nothing, the folder's newest, a picked conversation (forked), or a person's own by id. */
export type Resume = boolean | string | { own: string };

/**
 * What a session's launch continues, and whether a remote tmux session goes first (`replace`). `resume` is what the
 * caller asked: `true` continues the folder's newest (Claude's --continue, Codex's fork --last), which, with a bot of
 * that AI working in the folder, may be the bot's (seen 11/28: the main pane opened a bot's talk). So there a person's
 * session continues their own conversation by its id, or starts a new one where none is found or the record cannot
 * tell. Only a fresh start or a picked conversation replaces tmux's session: a reattach (an open, a reconnect, the
 * app's restore) keeps the AI running in it, and its launch line runs only if that session is gone. `recorded`: the
 * session's own conversation id from its SessionStart, continued in place where the CLI can: the folder's newest may
 * be a delegated or scheduled run's written since. `{ own }` asked (the chat's /rewind, its copy made already) goes on
 * with that one in place, as a pick replaces.
 */
export async function launchResume(
  agent: AgentKind,
  ask: { fresh: boolean; resume: Resume; person: boolean; botHere: boolean; recorded?: string },
  own: () => Promise<string | undefined>,
): Promise<{ launch: Resume; replace: boolean }> {
  const replace = ask.fresh || typeof ask.resume !== "boolean";
  if (ask.resume === true && ask.person && agents[agent].continueIdCommand && isConversationId(ask.recorded)) return { launch: { own: ask.recorded }, replace };
  if (ask.resume !== true || !ask.person || !ask.botHere || !agents[agent].resumeIdCommand) return { launch: ask.resume, replace };
  const id = await own().catch(() => undefined);
  return { launch: isConversationId(id) ? { own: id } : false, replace };
}

/** Reads a loginStatusCommand's exit code and output: signed in only when it says so. */
export function signedInFrom(code: number, output: string): boolean {
  return code === 0 && !/not logged in|not authenticated|"loggedIn"\s*:\s*false/i.test(output);
}

/**
 * An agent's MCP file with lepons pointed at entry, or taken out when
 * entry is undefined; every other server and key kept. Undefined means
 * write nothing: already so, or a file this did not understand, which
 * rewriting would destroy (and which the agent cannot read either).
 */
export function mcpFileWith(existing: string | undefined, entry: { url: string; token: string } | undefined, urlKey: "serverUrl" | "url", opencode = false, session: string | null = null): string | undefined {
  let config: unknown = {};
  if (existing !== undefined && existing.trim() !== "") {
    try { config = JSON.parse(existing); } catch { return undefined; }
  }
  if (typeof config !== "object" || config === null || Array.isArray(config)) return undefined;
  const file = config as Record<string, unknown>;
  const key = opencode ? "mcp" : "mcpServers";
  const servers = file[key] ?? {};
  if (typeof servers !== "object" || servers === null || Array.isArray(servers)) return undefined;
  const { lepons, ...others } = servers as Record<string, unknown>;
  const headers = entry && { Authorization: `Bearer ${entry.token}`, ...(session !== null ? { [SESSION_HEADER]: session } : {}) };
  const next = entry && (opencode ? { type: "remote", url: entry.url, headers, enabled: true } : { [urlKey]: entry.url, headers });
  if (JSON.stringify(lepons) === JSON.stringify(next)) return undefined;
  file[key] = next ? { ...others, lepons: next } : others;
  return JSON.stringify(file, null, 2) + "\n";
}

/** Whether a local `get` printed a registration that agrees (registrationMarks). */
export const registrationAgrees = (output: string, url: string, token: string): boolean =>
  registrationMarks(url, token).every((mark) => output.includes(mark));

/**
 * Codex's config.toml with the session header in the `[mcp_servers.lepons]` table `codex mcp add` wrote. Undefined
 * means write nothing: no such table (not registered), or env_http_headers already there in any form -- a second one
 * is invalid TOML, and Codex would not start.
 */
function codexSessionHeaderWith(existing: string | undefined): string | undefined {
  const lines = existing?.split("\n") ?? [];
  const name = (key: string) => `\\s*["']?${key}["']?\\s*`;
  const table = (rest: string) => new RegExp(`^\\s*\\[${name("mcp_servers")}\\.${name("lepons")}${rest}\\]`);
  const at = lines.findIndex((line) => table("").test(line));
  if (at < 0 || lines.some((line) => table(`\\.${name("env_http_headers")}`).test(line))) return undefined;
  const next = lines.findIndex((line, index) => index > at && line.trim().startsWith("["));
  const there = new RegExp(`^${name("env_http_headers")}[.=]`, "i");
  if (lines.slice(at + 1, next < 0 ? undefined : next).some((line) => there.test(line))) return undefined;
  lines.splice(at + 1, 0, `env_http_headers = { "${SESSION_HEADER}" = "${SESSION_VARIABLE}" }`);
  return lines.join("\n");
}

/** `KEY=value` prefixes for a remote shell line, quoted for the shell. */
export function envPrefix(env: Record<string, string>): string {
  const entries = Object.entries(env);
  if (entries.length === 0) return "";
  return entries.map(([key, value]) => `${key}=${posixQuote(value)}`).join(" ") + " ";
}

/**
 * A launch line that first runs the agent's own updater. Chained so the
 * agent starts whether the update worked or not: a machine offline, or one
 * where the CLI was installed by root, still gets its session -- on the
 * version it already had. Grouped, because a remote line is run as
 * `cd <repo> && <line>`, and a failed cd must still keep the agent from
 * starting somewhere else. `cmd` is cmd.exe, which has neither `;` nor
 * braces, and is never behind a cd. An agent that updates itself is
 * launched as is.
 */
/**
 * The program an agent runs as, to look for on a PC: its version command's first word, not its kind's name --
 * Cursor's kind is "agent" but its program is cursor-agent, the bare `agent` being Grok's too where Grok is installed.
 */
export const programOf = (kind: AgentKind): string => agents[kind].versionCommand.split(" ")[0]!;

export function withUpdate(kind: AgentKind, command: string, shell: "posix" | "cmd"): string {
  if (agents[kind].updatesItself) return command;
  const program = programOf(kind);
  return shell === "cmd" ? `${program} update & ${command}` : `{ ${program} update; ${command}; }`;
}

const DENIED_COMMANDS = [
  "rm *", "rmdir *", "del *", "rd *", "Remove-Item *",
  "git push *--force*", "git push -f*", "git push * -f*",
  "git reset --hard*", "git clean*", "git branch -D*", "git checkout -- *", "git restore*",
];

/**
 * A bot runs unattended with the checks skipped, so what is hard to undo is
 * denied by name (deny rules hold under the bypass): the Claude CLI's
 * --disallowedTools, for both of its shell tools. Another agent has no such flag.
 * ponytail: a prefix match, so `git -C dir push --force` or a script still gets through.
 */
export function botDenyFlag(spec: AgentSpec, shell: "posix" | "cmd", bot: boolean): string {
  if (!bot || spec !== agents.claude) return "";
  const quote = (rule: string) => (shell === "cmd" ? `"${rule}"` : posixQuote(rule));
  return `--disallowedTools ${["Bash", "PowerShell"].flatMap((tool) => DENIED_COMMANDS.map((c) => quote(`${tool}(${c})`))).join(" ")}`;
}

/**
 * A bot's session is never cleared, so its AI compacts early, before a full context dulls it: about 60% of a 200K-272K
 * window, and 150K tokens on a larger one, where quality falls by tokens rather than by share. A person's session is
 * left on its AI's own default. Claude: its auto-compact window (it compacts as the context nears it; the variable,
 * not a flag or a --settings key, so an older Claude that knows none of these still starts). Its percentage override
 * would lengthen a 1M model's window to 1M instead (seen with Claude 2.1.348). Codex: its token limit, a key every
 * Codex knows (one it does not know stops it at start). OpenCode: the share of the window kept free before compacting.
 */
export const BOT_COMPACT_TOKENS = 150_000;
export const botCompactEnv: Partial<Record<AgentKind, Record<string, string>>> = {
  claude: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(BOT_COMPACT_TOKENS) },
  opencode: { OPENCODE_CONFIG_CONTENT: JSON.stringify({ compaction: { buffer: "40%" } }) },
};
export const botCompactFlag: Partial<Record<AgentKind, string>> = { codex: `-c model_auto_compact_token_limit=${BOT_COMPACT_TOKENS}` };

/**
 * What follows the agent's own command on every launch: either skipping
 * checks or the automatic reviewer, and the session's name.
 */
export function launchFlags(spec: AgentSpec, shell: "posix" | "cmd", bypass: boolean, name?: string, extra = ""): string {
  const flags = [bypass ? spec.bypassFlag : spec.reviewFlag];
  if (name && spec.nameFlag) flags.push(spec.nameFlag(name, shell));
  flags.push(extra);
  return flags.filter((flag) => flag !== "").map((flag) => ` ${flag}`).join("");
}

/**
 * Continues a folder's last conversation, or starts a new one where there is
 * none: an agent whose resume exits instead closed the session the moment it
 * opened. `wrap` is applied to each launch, so an environment prefix reaches
 * the fallback too. Grouped on POSIX for withUpdate's `cd <repo> && ...`
 * reason. An agent with no resume starts a new conversation. `id` continues
 * that conversation instead of the last one: as a pick (resumeIdCommand), or `own`, as resumeCommand would
 * (continueIdCommand). `remote`: on another PC, a conversation left in the background exits instead of resuming; its job
 * is ended and it is tried once more, or the fallback would open an empty one in its place. With no id, the CLI's refusal,
 * asked for again off the terminal (where it has no prompt to run), names the one it would have continued.
 */
export function resumeLine(spec: AgentSpec, wrap: (command: string) => string, shell: "posix" | "cmd", flags = "", id?: string, own = false, remote = false): string {
  const byId = (own && spec.continueIdCommand) || spec.resumeIdCommand;
  const resume = id !== undefined && byId ? byId(id) : spec.resumeCommand;
  if (resume === undefined) return wrap(spec.sessionCommand + flags);
  if (!spec.resumeExitsWhenEmpty) return wrap(resume + flags);
  let either = wrap(resume + flags);
  // ponytail: not with settings on the line itself (usageFlag, their file not written): a third copy of them passes the
  // 16 KB tmux takes in one command, and nothing would open.
  if (remote && shell === "posix" && spec.endBackgroundCommand && (own || id === undefined) && flags.length < 2000) {
    const job = id?.slice(0, 8) ?? "$(again </dev/null 2>&1 | grep -oE 'background [(]session [0-9a-f]{8}' | head -n 1 | cut -c21-)";
    // In sh, whatever the login shell is: fish has neither the function nor the assignment, and reads a \' within single
    // quotes (posixQuote's of what is quoted already) as a quote.
    const quoteAnyShell = (text: string): string => `'${text.replace(/['\\]/g, (c) => (c === "'" ? `'"'"'` : `'\\\\'`))}'`;
    either += ` || sh -c ${quoteAnyShell(`again() { ${wrap(resume + flags)}; }; J=${job}; [ -n "$J" ] && ${wrap(`${spec.endBackgroundCommand} "$J"`)} >/dev/null 2>&1 && again`)}`;
  }
  either += ` || ${wrap(spec.sessionCommand + flags)}`;
  return shell === "cmd" ? either : `{ ${either}; }`;
}

/**
 * A CLI's own question on a fresh start -- trusting a new folder, accepting
 * skipped checks -- whose menu typed text and Enter would answer.
 */
export const startQuestion = /\btrust\b|Yes, I accept|Do you want/i;

/** A terminal's escape sequences (colour, cursor moves), taken out before its text is read for words. */
const ESCAPES = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
/** A terminal's OSC sequences (a window title, a link, Codex's state mark), which ESCAPES leaves. */
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

/**
 * A terminal's output as text to read words in: Windows' ConPTY draws the space between two words as a cursor move
 * right (ESC[1C) and a new line as a move to a row (ESC[r;cH), so those become spaces and a line break before the
 * other escapes go; without that Claude's "Is this a project ... you trust?" reads "Isthisaproject...youtrust?".
 * ponytail: ConPTY also skips cells that already hold the same character, so this is exact only on a first draw on
 * blank cells; a headless terminal (@xterm/headless) reading the session would be the full fix.
 */
const plainText = (output: string): string => output
  .replace(/\x1b\[(\d*)C/g, (_, n: string) => " ".repeat(Number(n || 1)))
  .replace(/\x1b\[[\d;]*[Hf]/g, "\n")
  .replace(OSC, "")
  .replace(ESCAPES, "");

/** What came after the last `up` mark (the CLI's readyMark) in `output`: a question above its prompt was answered. */
const afterLastMark = (output: string, up?: RegExp): string => {
  const marks = up ? [...output.matchAll(new RegExp(up.source, `${up.flags.replace("g", "")}g`))] : [];
  const last = marks[marks.length - 1];
  return last ? output.slice(last.index + last[0].length) : output;
};

/**
 * Whether a session's latest output (`output`, its tail) stands at a start question (startQuestion) with no prompt
 * (`up`) drawn under it: what typeWhenSettled holds a first prompt for, and BotScheduler a run or message.
 */
export const asksAtStart = (output: string, up?: RegExp): boolean => startQuestion.test(plainText(afterLastMark(output, up)));

/**
 * Claude's and Codex's question whether to trust a folder new to them ("Do you trust the files in this folder?",
 * "Quick safety check: Is this a project you created or one you trust?", "Do you trust the contents of this
 * directory?", "you may wish to allow Codex to work in this folder"), its words wrapped anywhere on a narrow pane.
 * None of their other start questions (an API key, skipped checks).
 */
const trustQuestion = /trust\s+the\s+files\s+in\s+this\s+folder|a\s+project\s+you\s+created\s+or\s+one\s+you\s+trust|trust\s+the\s+contents\s+of\s+this\s+directory|may\s+wish\s+to\s+allow\s+Codex/gi;
/** Another start question drawn after the trust one: never answered as it. */
const otherQuestion = /Do\s+you\s+want|I\s+accept|Trust\s+all/i;
/** The cursor's row of a menu: Claude's "❯" (">" as phone/menu.ts reads it too), Codex's "›". */
const cursorAt = /^\s*[❯›>]\s*\S/;
const yesRow = /^\s*(?:[❯›>]\s*)?(?:(\d)\.\s*)?Yes\b/;

/**
 * The key that takes a folder-trust question (trustQuestion) on screen toward its yes, read from what follows the
 * last time that question was drawn: Enter with the cursor on its "Yes" row, the digit of a numbered "Yes" elsewhere,
 * else an arrow to the "Yes" row next to the cursor (Claude's unnumbered picker opens on "No, exit"). Nothing where
 * no trust question was drawn, or another question was drawn after it.
 */
export function trustKey(screen: string): string | undefined {
  const text = plainText(screen);
  const asked = [...text.matchAll(trustQuestion)].at(-1);
  if (!asked) return undefined;
  const after = text.slice(asked.index + asked[0].length);
  if (otherQuestion.test(after)) return undefined;
  const rows = after.split(/\r?\n|\r/).filter((row) => row.trim() !== "");
  const yes = rows.findLastIndex((row) => yesRow.test(row));
  if (yes < 0) return undefined;
  const cursor = rows.findLastIndex((row) => cursorAt.test(row));
  if (cursor === yes) return "\r";
  const digit = yesRow.exec(rows[yes]!)?.[1];
  if (digit) return digit;
  if (cursor < 0 || Math.abs(yes - cursor) !== 1) return undefined;
  return yes > cursor ? "\x1b[B" : "\x1b[A";
}

/**
 * Answers a bot's new session's folder-trust question (trustKey) itself, and no other: whoever made the bot chose its
 * folder. At each quiet it reads what came; once it has moved the cursor (an arrow, or a digit that only moved it),
 * Enter goes once what came since shows the cursor on the yes: the question drawn again with it there, or, after an
 * arrow, only the cursor's cells drawn again (a terminal redraws only what changed), with no "No" and no other question
 * among them. One move and one Enter at most. Done at that Enter, when the AI's prompt is up (`up`), the session
 * closes, or after two minutes. Main has no drawn screen of its own (screens keeps bytes), so it reads the bytes.
 */
export function answerTrust(session: Pick<Session, "on" | "off" | "write">, up?: RegExp, quietMs = 500): void {
  let seen = "";
  let moved: "arrow" | "digit" | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    clearTimeout(cap);
    session.off("data", onData);
    session.off("state", onState);
  };
  const cap = setTimeout(stop, 120_000);
  const onData = (chunk?: Buffer | string) => {
    seen = (seen + String(chunk ?? "")).slice(-8000);
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (up?.test(seen)) return stop();
      const key = trustKey(seen);
      if (moved === undefined) {
        if (key === undefined) return;
        session.write(key);
        if (key === "\r") return stop();
        moved = /^\d$/.test(key) ? "digit" : "arrow";
        seen = "";
        return;
      }
      const text = plainText(seen);
      const cells = moved === "arrow" && [...text.matchAll(trustQuestion)].length === 0 && /[❯›>]/.test(text)
        && !/[❯›>]\s*(?:\d\.\s*)?No\b/.test(text) && !otherQuestion.test(text);
      if (key !== "\r" && !cells) return;
      session.write("\r");
      stop();
    }, quietMs);
  };
  const onState = (state: SessionState) => { if (state.kind === "closed") stop(); };
  session.on("data", onData);
  session.on("state", onState);
}

/** The quiet that will do once the CLI has said its prompt takes words: what it draws with that, landed. */
const UP_QUIET_MS = 400;

/**
 * How long after the text its Enter goes. Codex reads keys that come fast as a paste where it gets no bracketed paste
 * (Windows; any unbracketed write) and takes an Enter within 120 ms of the last such key it has taken in as a newline
 * in that paste, or, while it starts, as nothing: a handoff typed with Enter 150 ms on stayed unsent.
 * ponytail: a fixed wait, short if Codex ever takes the keys in more than ~0.9 s after they are written; Enter once its
 * redraw of the text has gone quiet if that is ever seen.
 */
export const ENTER_AFTER_MS = 1000;

/**
 * Types text, then Enter, once: the first time the session's output has
 * been quiet for quietMs, when the TUI has drawn and waits for input.
 * Enter goes apart, as everywhere text is typed into an agent, so it is
 * not read as part of a paste. Dropped if the session closes first.
 * With `ready`, a quiet while it says no is looked at again after another
 * quietMs: until then what is typed might reach a shell, not the AI.
 * Once `up` (the CLI's readyMark) has been seen, a short quiet will do.
 * With `held`: a question last seen `held.ms` ago and no quiet without one since (the CLI never marked its prompt up
 * after it, or nothing more came) gives the text back to `held.gaveUp`, untyped -- whoever reads the screen types it.
 * With both, a quiet that `ready` says no to gives it back at once (someone typed there: the window waits them out).
 * `held.typedSince(at)`: someone typed there since the text went in at `at`; its Enter is then theirs to press.
 */
export function typeWhenSettled(
  session: Pick<Session, "on" | "off" | "write">,
  text: string,
  quietMs = 1500,
  holdWhile?: RegExp,
  ready?: () => boolean,
  up?: RegExp,
  held?: { ms: number; gaveUp: () => void; typedSince?: (at: number) => boolean },
): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let bound: ReturnType<typeof setTimeout> | undefined;
  // The output's last few bytes too, for a mark cut between two chunks.
  let tail = "";
  let isUp = false;
  // What came since the last quiet: a question there holds the text until the operator answers it.
  let seen = "";
  const stop = () => {
    clearTimeout(timer);
    clearTimeout(bound);
    session.off("data", onData);
    session.off("state", onState);
  };
  const onData = (chunk?: Buffer | string) => {
    clearTimeout(timer);
    if (holdWhile) {
      seen = (seen + String(chunk ?? "")).slice(-8000);
      // Only what follows the AI's prompt can be asking now: a start question has no prompt under it (Claude's
      // question screens draw no footer, Codex says idle only at its prompt). Above it is a resumed talk redrawn.
      seen = afterLastMark(seen, up);
    }
    if (up && !isUp) {
      const recent = tail + String(chunk ?? "");
      isUp = up.test(recent);
      tail = recent.slice(-200);
    }
    timer = setTimeout(function settled() {
      const asking = holdWhile?.test(plainText(seen));
      seen = "";
      if (asking) {
        if (held) {
          clearTimeout(bound);
          bound = setTimeout(() => {
            stop();
            held.gaveUp();
          }, held.ms);
        }
        return;
      }
      if (ready && !ready()) {
        if (!held) return void (timer = setTimeout(settled, quietMs));
        stop();
        return held.gaveUp();
      }
      stop();
      const at = Date.now();
      session.write(text);
      setTimeout(() => void (held?.typedSince?.(at) || session.write("\r")), ENTER_AFTER_MS);
    }, isUp ? UP_QUIET_MS : quietMs);
  };
  const onState = (state: SessionState) => { if (state.kind === "closed") stop(); };
  session.on("data", onData);
  session.on("state", onState);
}
