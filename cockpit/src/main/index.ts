import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, net, powerMonitor, powerSaveBlocker, protocol, safeStorage, screen, shell, type MenuItemConstructorOptions } from "electron";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync, watch as fsWatch } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { exec, execFile, spawn } from "node:child_process";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { basename, dirname, join, normalize, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";

import { NodeSession } from "../ssh/session.ts";
import { LocalSession, sanitizedRunEnv } from "../session/local.ts";
import { localMachine, machineFor, type Changed, type Machine } from "../machine/machine.ts";
import { localResources, parseResources, resourceScript, type CpuSample } from "../machine/resources.ts";
import { execInPty, execStatus, probeCapabilities, probeTimeoutMs, type CapabilityResult, readDarwin, readTmuxVersion, runRemote, runRemoteStatus, tmuxVersions } from "../ssh/capabilities.ts";
import { agents, agentSpec, answerTrust, delegateAgents, envPrefix, isAgentKind, isConversationId, botCompactFlag, botDenyFlag, launchFlags, launchResume, mcpCommandAgents, mcpFileAgents, mcpFileWith, mcpRegisterScript, mcpUnregisterScript, parseMcpList, registrationAgrees, resumeLine, startQuestion, toolsBridgeAgents, typeWhenSettled, usageLimitAgents, withUpdate, type Executor, type Resume } from "../agent/agents.ts";
import { ExecutorCheckError, localLaunch, localProbe, runReadOnly } from "../agent/delegate.ts";
import { answerFeed, approveInDialog, defaultChiefInput, leaderRename, importMemoryNote, botAllowsKey, botLaunchBypass, botReport, driveNotes, noteRun, readMemory, removeBot, resolveAccount, resolveLlm, retiredDone, retiredKillCommand, saveMemory, settleApprovalWaits, saveBot, saveBotJob, scheduledAllow, schedulesInstead, settingNotes, type BotDeps, type BotInput } from "./bots.ts";
import { CHIEF_REPO, botPreamble, botRepo, type Bot, type BotJob, type Permit } from "../agent/bots.ts";
import { BOT_FILE_EXT, botFileText, importInput, MAX_BOT_FILE, parseBotFile } from "../agent/bot-file.ts";
import { owns, ownsScript, type BotNames } from "../workflow/owner.ts";
import { listRoutines } from "../agent/routines.ts";
import { parseAutomationRows, parseCloudList, type CodexCloudTask } from "../agent/codex-automations.ts";
import { controlOsJob, describeLines, editOsJob, listOsJobs, osJobName, parseDescribed, type DescribeItem, type OsJob, type OsJobApprove } from "../agent/os-jobs.ts";
import { describeWhen, installSchedule, macLaunchersRefresh, NO_SESSION, parseWhen, readSchedule, removeSchedule, runLog, runLogs, runScheduleNow, scheduleTextProblem, setPaused, type ScheduleInfo, type When } from "../agent/schedule.ts";
import { pushTitle } from "../phone/push.ts";
import { agentBinDirs, agentPath, freshWindowsPath, installBlock, installLine, loginReply, loginWatch, outputTail, regValue, sudoAsks, tmuxInstallLine } from "../agent/install.ts";
import { suggestShares, type Manifests } from "../repo/suggest.ts";
import { agentSettled as settledIn, recordLook, confirmGone, spacedLooks, type AgentProbe } from "../session/agent-life.ts";
import { onEachServer, parseTmuxScroll, tmuxCommand, tmuxHasCommand, tmuxKillCommand, tmuxLoginCommand, tmuxPaneQuit, tmuxScope, tmuxScrollCommand, tmuxSessionName } from "../session/tmux.ts";
import type { Session, SessionState } from "../session/state.ts";
import type { BrowseResult } from "../browse/types.ts";
import { openForwardTunnel, openReverseTunnel, type Tunnel } from "../ssh/tunnel.ts";
import { authAdvice, authorizeKeyScript, inspectKey, keyFirst, PassphraseCache, publicKeyLine, type AuthStep } from "../ssh/keys.ts";
import { resolveIdentity } from "../ssh/identity.ts";
import type { Client } from "ssh2";
import { bannerOs, connect, failureKind, hostKeyCommand, readBanner, type Address, type ConnectFailure, type ConnectOptions } from "../ssh/connect.ts";
import { diagnoseScript, inSh, parseDiagnosis, planFixes, restartRestored, sudoRun, sudoVerdict, terminalFixLine, type Cause, type Fix } from "../ssh/diagnose.ts";
import { localNetworkSuspect } from "../ssh/local-network.ts";
import { collectSetupInfo, ensureLeponsKey } from "./setup-info.ts";
import { importPet, listPets, themeForWindow } from "./pet-themes.ts";
import { scanImports } from "./import-scan.ts";
import { existingFoldersCommand, parseExistingFolders, parseRemoteProjects, remoteProjectsCommand } from "./remote-projects.ts";
import { onSomeScreen } from "./window-place.ts";
import { awayClose, awayCloseMinutes } from "./away-close.ts";
import { createFileServer } from "./file-address.ts";
import { registerPaneBrowser, type PaneBrowser } from "./pane-browser.ts";
import { FILE_SCHEME } from "../shared/file-address.ts";
import { createBrowserHub, type BrowserHub, type TabInfo } from "./browser-drive.ts";
import { createToolGate, type DriveKind } from "./tool-gate.ts";
import { createDesktopHub, type DesktopBarState } from "./desktop-drive.ts";
import { cuaDir, exeIntact, installCua, realInstallDeps } from "./cua-install.ts";
import { CUA_PIN } from "./cua-pin.ts";
import { killTree, spawnCua, startCuaChild } from "./cua-child.ts";
import { releaseStuckInput } from "./desktop-release.ts";
import { appShortcut, savedName, saveFilters } from "./web-guest-policy.ts";
import { openArgs, registerExplorerMenu } from "./open-with.ts";
import { BotScheduler, nextRunOf } from "./bot-scheduler.ts";
import { openOnce } from "./open-once.ts";
import { startPhoneHost, type PhoneHost } from "./phone-host.ts";
import {
  allowChoices, allowSshScript, authorizedKeyLine, disallowSshScript, networkToRestore, networksToChange, oldSshdEdit, upgradeSshScript, errorHint, findGitBash, gitBashCandidates, hostFingerprint, isPerUserGit, runElevated, sshStatus, whoami, type KeyFor,
} from "./allow-ssh.ts";
import { leponsIdentityName } from "../ssh/ssh-config.ts";
import { atClose, type LastLayout } from "./layout-file.ts";
import { checkForUpdate, type UpdateCheck } from "./update-check.ts";
import { downloadVerified, installerArgs } from "./self-update.ts";
import { appBundleOf, macSwapArgs, stageMacApp } from "./mac-update.ts";
import { authenticodeOf, patchTrusted, runPatchExe, swapArgs, unpackPatch } from "./app-patch.ts";
import { beginOutage, cutOff, failedTry, joinRunning, olderThanTunnel, quietRetry, type Outage } from "./share-outage.ts";
import { dialogRequest, replyChecks, replyIndex, type AskOptions } from "./app-dialog.ts";
import { ALWAYS, APPROVAL_WAIT_MS, ONCE, REFUSE, approveDelegation, instructionsPreview } from "./delegate-approval.ts";
import { containingRepo, freeCopyName, insideRepo, listedInside, registeredAt, transferProblem, type EntryAction } from "../browse/entry-ops.ts";
import { getTree, putTree } from "../ssh/tree-copy.ts";
import { openForEdit, saveEdited, type FileStore } from "./edit-file.ts";
import { folderPath, resolveTarget } from "../browse/target.ts";
import { containedBy } from "../read/wire-path.ts";
import { isSecretName } from "../repo/protect.ts";
import { removeFoldersAsk, validateRepoLabel } from "../repo/label.ts";
import { currentLocale, dictionaries, setLocale, isLocale, t, formatDate, inEnglish, type Locale } from "../i18n/i18n.ts";
import { startMcpEndpoint, type McpEndpoint } from "../mcp/http.ts";
import { startRepoBridge, type RepoBridge } from "../mcp/bridge.ts";
import { readRelay } from "../mcp/read-relay.ts";
import { reachableSessions } from "../mcp/sessions.ts";
import { callerSession, SESSION_HEADER, SESSION_VARIABLE, sessionHeaderValue } from "../mcp/caller.ts";
import { CODEX_START_CMD, CODEX_START_SH, codexStartFlag, codexStartScript, newTalkRead, recordAfter, recordedId, recordFits, type SessionRecord } from "../agent/session-start.ts";
import { atStartToMove, carriedFlags, CLOSING_MS, commandWords, cutOffTalk, endGently, folderTab, othersIn, PROCESS_TABLE_WINDOWS, processTable, seenFromAgents, shellUnder, startedFrom, TAB_QUIET_MS, WATCH_GRACE_MS, tabFollowUp, tabResume, tabToMove, terminalTabOf, together, type SeenClaude } from "../agent/outside-claude.ts";
import { hookHolds } from "./hook-holds.ts";
import { placeFor, registerClaudeConfig } from "./claude-config-io.ts";
import { hookCardOf, hookReply, RELEASE } from "../agent/claude-hooks.ts";
import { OutputRing } from "../phone/screen.ts";
import { usageSummary } from "../phone/server.ts";
import {
  reachableRepo,
  readSource,
  selectSharedRepos,
  wireRepoId,
  type CandidateRepo,
  type RepoCatalog,
  type SharedRepo,
} from "../mcp/catalog.ts";
import {
  FileKnownHosts,
  GrantStore,
  NodeStore,
  SaltStore,
  McpAgentStore,
  IdSetStore,
  BotFeedStore,
  BotStore,
  ScheduleStore,
  TextMapStore,
  RoomStore,
  JobCacheStore,
  TokenStore,
  preferredSharePort,
} from "./stores.ts";
import {
  botKey,
  channels,
  sessionKey,
  localNodeId,
  machineLabel,
  type AgentKind,
  type ConnectReport,
  type RepoAction,
  type MapState,
  type DelegationInfo,
  type EditedText,
  type EditOpenResult,
  type EditSaveResult,
  type DriveRequest,
  type NodeConfig,
  type OpenWith,
  type BotForm,
  type BotRow,
  type BotRun,
  type ScheduleDone,
  type BotMemoryDone,
  type ScheduleForm,
  type ScheduleList,
  type ScheduleRow,
  type AgentAccount,
  type PastConversation, type PastFound, type FileUndoResult,
  type Handoff,
  botOfKey,
  projectOf,
  type MakeFileResult,
  type RepoConfig,
  type RepoKind,
  type SessionWorkflow,
  type SessionWorkflowResult,
  type SettingsAction,
  type AgentLoginStart,
  type SettingsInfo,
  type ShareStatus,
  type AppMetrics,
  type KeepAwake,
  type PcResources,
  type TmuxInstallResult,
  type AgentInstallResult,
  type WorktreeDiff,
  type GitChanges,
  type GitDone,
  type GitDraft,
  type GitAuthor,
  type GitBranches,
  type GitWorktreeRow,
  type TerminalMenuMore,
  type DesktopBarView,
  type DesktopState,
  type HookAnswer,
} from "../shared/ipc.ts";
import { heldPictures, parseTranscript, projectSlug, rewoundRecord, transcriptDir, transcriptId } from "../workflow/transcript.ts";
import { slugsOf } from "../read/sessions.ts";
import { startLlmHost, type LlmHost, type LlmLaunch } from "./llm-host.ts";
import { bareButInstalledIsUnknown, LoginCache } from "./subscription-login.ts";
import { readLidAwake, setLidAwake } from "./lid-awake.ts";
import { LLM_KEY_ENV, validModel } from "../agent/local-llm.ts";
import { afterDraftMark, badgeCount, cleanDraft, commitChanges, createBranch, deleteBranch, discardFile, DRAFT_MARK, draftInput, draftLine, draftPrompt, draftSet, fetchOnce, LIST_CAP, localRead, PANEL_FLAGS, pullChanges, pushChanges, readAsGit, readAuthor, readBranches, readChanges, readWorktrees, remoteRead, setAuthor, switchBranch, type GitRead } from "./git-panel.ts";
import { addWorktree, goneWorktrees, localHost, mergeWorktree, movedTranscript, pendingWork, remoteHost, removeWorktree, startRepo, within, type WorktreeHost } from "./worktree.ts";
import { codexModelList, codexRecordFromDb, earlierOnly, endedBy, fileTail, parseCodexRollout, recentEvents, remoteCodexRecord, rolloutId } from "../workflow/codex.ts";
import { answerOfRun, recordsBefore } from "./bot-answer.ts";
import { BotCollab, findHelper, helperInput } from "./bot-collab.ts";
import { LOOK_TEXT, withoutAiNotes } from "../agent/bot-collab.ts";
import { PHONE_EVENTS, type PhoneFeedItem, type PhoneRoomItem } from "../phone/contract.ts";
import { pickPictures } from "../agent/bot-pictures.ts";
import { firstChatPrompt, TEMPLATES } from "../agent/bot-templates.ts";
import { parseOpencodeExport } from "../workflow/opencode.ts";
import { handoffFile, handoffPrompt, handoffSource, keepLeft, openedStamp } from "../workflow/handoff.ts";
import { accountAfterLogin, ACCOUNT_TAG_ENV, API_KEY_ENV, clearEnvKeys, withApiKeyHelper, CONFIG_ENV, DEFAULT_LOGIN, accountsToSkip, firstReady, HOME_DIR, startAccount, accountTopPlan, pinRead, pinStored, pinnedStart, isAccountAgent, isLoginAccount, lastLogin, LOGIN_AGENTS, TOKEN_ENV, limitUntil, loginDir, loginEmail, loginEmailScript, loginDirScript, nextAccount, SHARED_DIRS, SHARED_FILES, SIGN_IN_RETRY_MS, spentNow, type AccountAgent } from "../agent/claude-accounts.ts";
import { readTurn, turnCut } from "../workflow/turn.ts";
import { lapseDiff, lapseShot, readTimelapse, type LapseSource } from "./timelapse.ts";
import type { LapseDiff, TimelapseResult } from "../shared/timelapse.ts";
import { copyFileHistory, lastUndo, redoFiles, undoFiles } from "./file-undo.ts";
import { isTerminalReport, type TurnEnd } from "../shared/status.ts";
import { dropFolder } from "../shared/term-paths.ts";
import { accountOfUsageFile, agySettingsFile, agyStatusLineWith, agyUsageFile, asStatusLineInput, claudeAskHookSettings, claudeStatusLineSettings, botEnvOf, claudeUsageFile, contextFileOf, contextUsedIn, HOOK_CURL_FILE, hookCurlConfig, localUsage, movedReadings, newerReading, newestUsage, parseUsageCommand, UsageGate, OWN_SETTINGS, ownStatusLine, readRemoteUsage, remoteStatusLineFile, remoteUsageScript, splitRemoteUsage, statusLineIn, statusLineSettings, type StatusLine, type Usage } from "../agent/usage.ts";
import { collectTokenStats, type TokenStats } from "../agent/token-stats.ts";
import { mergeTokenStats, remoteTokenStats, remoteUsageCommand } from "../agent/remote-token-stats.ts";
import { codexWatchList, TranscriptWatchers, watchRemoteRecord, type TranscriptTarget, type WatchHandle } from "./transcript-watch.ts";
import { chatImagePath, localPath } from "../shared/image-path.ts";
import { sessionCommands, sessionSkills } from "../phone/suggest.ts";
import { posixQuote, quitOnExit } from "../session/state.ts";
import type { ProbedRead } from "../workflow/probe.ts";
import { ProbePool } from "../ssh/pool.ts";
import type { DelegationHub } from "../mcp/server.ts";
import { APPROVAL_CEILING_MS, approvalLine } from "./approval.ts";
import { changeNote, changesOf, scheduleFromReply, type ApprovalRequest } from "../shared/approval.ts";

/** Stamped in by build.mjs: the runtime this build fits, for app-only updates (app-patch.ts). */
declare const __RUNTIME_FINGERPRINT__: string;

let knownHosts: FileKnownHosts;
let nodes: NodeStore;
let salts: SaltStore;
let tokens: TokenStore;
let mcpAgents: McpAgentStore;
let grants: GrantStore;
let uncleaned: IdSetStore;
/** "nodeId fingerprint" of changed host keys the operator said never to ask about. */
let refusedHostKeys: IdSetStore;
/** PCs whose delegated tasks run without asking ("항상 허용"); dropped when the PC is removed or moved. */
let delegationTrust: IdSetStore;
/** Delegation questions open now, by the machine asking: an "always" to one lets the rest through. */
const delegationsAsking = new Map<string, Set<() => void>>();
/** Folders whose sessions may always drive the pane browser ("이 폴더는 항상"). */
let browserTrust: IdSetStore;
/** Folders whose sessions may always control this PC's desktop: asked and kept apart from the browser's. */
let desktopTrust: IdSetStore;
/** Schedules made from here (agent/schedule.ts), and which run of each the phone last heard of. */
let schedules: ScheduleStore;
/** Bots made here (agent/bots.ts); their profile files live on the PC they run on. */
let bots: BotStore;
/** Accounts picked by hand per folder and AI ("key|agent": account id), kept across restarts. */
let accountPins: TextMapStore;
/** Passphrases for this run only; never written anywhere. */
const passphrases = new PassphraseCache();
const pendingPassphrases = new Map<string, (value: string | null) => void>();
let mainWindow: BrowserWindow | undefined;
let paneBrowser: PaneBrowser | undefined;
/** Set once main is ready: the accounts a new session or a limit's move skips (spentAccounts there). */
let spentAccounts: ((agent: AccountAgent) => Promise<Set<string>>) | undefined;

/** Paths "Open with Lepons" gave, held until the page asks (takeOpenWith); null once it has. */
let heldOpens: string[] | null = [];
/** Set once main is ready: hands paths straight to the page. */
let sendOpens: ((paths: string[]) => void) | undefined;
function openWith(paths: string[]): void {
  if (heldOpens) heldOpens.push(...paths);
  else if (paths.length > 0) sendOpens?.(paths);
}
// One Lepons per account: a second launch (Explorer's "Lepons로 열기", a
// double-click on the exe) hands its paths to the running one and leaves.
const onlyInstance = app.requestSingleInstanceLock();
if (!onlyInstance) app.exit(0);
app.on("second-instance", (_event, argv) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
  openWith(openArgs(argv, process.defaultApp === true));
});
// macOS: Finder's Open With and a drop on the Dock icon, from before ready on.
app.on("open-file", (event, path) => {
  event.preventDefault();
  openWith([path]);
});
openWith(openArgs(process.argv, process.defaultApp === true));

/** Asks the operator through the app window; the reply is not stored. */
function askForPassphrase(keyPath: string, retry: boolean, title?: string): Promise<string | null> {
  if (!mainWindow || mainWindow.isDestroyed()) return Promise.resolve(null);
  const requestId = randomUUID();
  return new Promise<string | null>((resolve) => {
    pendingPassphrases.set(requestId, resolve);
    mainWindow?.webContents.send(channels.passphraseRequest, { requestId, keyPath, retry, ...(title === undefined ? {} : { title }) });
  });
}

const pendingDialogs = new Map<string, (response: unknown, checked: unknown) => void>();

/**
 * dialog.showMessageBox, shown as Lepons's own dialog in the app window.
 * Same options, same answer. With no window to show it in, the native box;
 * a page still loading is waited for. A page that goes away mid-question
 * answers cancel.
 */
function appDialog(window: BrowserWindow | undefined, options: Electron.MessageBoxOptions & Pick<AskOptions, "checkboxes">, signal?: AbortSignal): Promise<{ response: number; checked?: boolean[] }> {
  const target = [window, mainWindow].find((candidate) => candidate !== undefined && !candidate.isDestroyed());
  // The native box has no room for the boxes: none is ticked.
  if (!target) return dialog.showMessageBox({ ...options, ...(signal ? { signal } : {}) }).then(({ response }) => ({ response }));
  // `signal`: the question no longer counts; it closes, answering cancel.
  if (signal?.aborted) return Promise.resolve({ response: options.cancelId ?? 0 });
  // A question asked while the page loads (a changed host key found by the
  // first connect at startup) waits for it rather than falling back to the
  // OS box; the page registers its handler before the load finishes.
  if (target.webContents.isLoading()) {
    const contents = target.webContents;
    return new Promise((resolve) => {
      const stopped = () => {
        contents.off("destroyed", gone);
        resolve(appDialog(window, options, signal));
      };
      const gone = () => resolve({ response: options.cancelId ?? 0 });
      contents.once("did-stop-loading", stopped);
      contents.once("destroyed", gone);
    });
  }
  const contents = target.webContents;
  const request = dialogRequest(randomUUID(), options, t("common.confirm"));
  // The native box drew the eye to a window minimized or behind others; this
  // does not, so the taskbar button flashes (the Dock icon bounces on macOS).
  const unseen = target.isMinimized() || !target.isFocused();
  if (unseen) target.flashFrame(true);
  return new Promise((resolve) => {
    const settle = (response: number, checked: boolean[] = []) => {
      if (unseen && !target.isDestroyed()) target.flashFrame(false);
      pendingDialogs.delete(request.requestId);
      contents.off("destroyed", gone);
      contents.off("render-process-gone", gone);
      signal?.removeEventListener("abort", dropped);
      resolve({ response, checked });
    };
    const gone = () => settle(request.cancelId);
    const dropped = () => {
      if (!contents.isDestroyed()) contents.send(channels.dialogClose, request.requestId);
      gone();
    };
    contents.once("destroyed", gone);
    contents.once("render-process-gone", gone);
    signal?.addEventListener("abort", dropped, { once: true });
    pendingDialogs.set(request.requestId, (response, checked) => settle(replyIndex(request, response), replyChecks(request, checked)));
    contents.send(channels.dialogRequest, request);
  });
}

/** Claude hook requests (permission dialogs, questions) held open until the window answers them. */
const hookCards = hookHolds({
  changed: (cards, answered) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channels.hookCards, cards, answered);
    phoneHost?.heldChanged();
  },
  idleSeconds: () => powerMonitor.getSystemIdleTime(),
  every: (run, ms) => void setInterval(run, ms).unref(),
  newId: () => randomUUID(),
  // The phone has the question itself: handing it back to the terminal for idle would only ask it again from the start.
  keepAsks: () => phoneHost?.phoneHolds() === true,
});

/**
 * An AI's schedule request, asked in the app's own editable dialog
 * (renderer/approval.ts), one at a time. No window is no answer; a page still
 * loading is waited for, and one that goes away answers every waiting request.
 */
const approvals = approvalLine((ask) => {
  const target = mainWindow;
  if (!target || target.isDestroyed()) return false;
  const contents = target.webContents;
  const show = () => {
    if (target.isDestroyed()) return;
    // As appDialog's: a window minimized or behind others flashes its taskbar button until it is looked at.
    if (target.isMinimized() || !target.isFocused()) {
      target.flashFrame(true);
      target.once("focus", () => target.flashFrame(false));
    }
    contents.send(channels.approvalRequest, ask);
  };
  if (contents.isLoading()) contents.once("did-stop-loading", show);
  else show();
  return true;
// A paired phone may answer too, so the request waits as long as it can: the phone has to be picked up first.
}, () => (phoneHost?.phonePaired() ? APPROVAL_CEILING_MS : APPROVAL_WAIT_MS), APPROVAL_CEILING_MS, (closed) => {
  if (closed !== undefined && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channels.approvalClosed, closed);
  phoneHost?.approvalChanged();
});

/**
 * One endpoint per shared node, so a token grants one node's view. A local
 * node has no tunnel: its Claude reaches the endpoint on this machine directly.
 */
const shares = new Map<string, { endpoint: McpEndpoint; tunnel?: Tunnel }>();
/**
 * Shares that were up and went down, while Lepons puts them back. Kept apart
 * from `shares` on purpose: a dead tunnel left in there looks live to
 * everything that asks.
 */
const shareOutages = new Map<string, Outage>();

/**
 * When each node's share last came back -- at launch, or after an outage.
 * A Claude started before then had its lepons server go away under it.
 */
const shareBackAt = new Map<string, number>();
/** When each session last reached its endpoint as an MCP client (not its hooks): one not seen since the share came back lost it. */
const mcpSeenAt = new Map<string, number>();

/**
 * Whether a node has a session connected right now: the proof that it is
 * reachable with an agent on it. Only then is a share being down the
 * operator's problem, rather than a machine that is simply off.
 */
function hasReadySession(nodeId: string): boolean {
  for (const [key, session] of sessions) {
    if (key !== nodeId && !key.startsWith(nodeId + "::")) continue;
    if (session.state.kind === "ready") return true;
  }
  return false;
}

/**
 * Tells the window a share changed state. `heal` names Claudes cut off from
 * lepons (healCutOff), restarted by the window once idle; `restart` names
 * sessions to offer a restart to, on the operator's click.
 */
function shareChanged(nodeId: string, heal: string[] = [], restart: string[] = []): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channels.shareChanged, nodeId, heal, restart);
}
const sessions = new Map<string, Session>();
/**
 * Each session's recent output and terminal size, for the phone's "last
 * screen": a phone that opens a session late still sees what it last drew.
 */
const screens = new Map<string, { ring: OutputRing; cols: number; rows: number }>();
/** What the phone is served over the relay, and the relay link itself. */
let phoneHost: PhoneHost | undefined;
/** When someone last typed into each session, here or from the phone: a bot's run waits while its session was typed in lately. */
const lastInputAt = new Map<string, number>();
/** When a whole line and its Enter last went in from the chat composer or the phone: a bot's message then waits seconds, not minutes (bot-scheduler). */
const lineSentAt = new Map<string, number>();
// When a lone Enter last went into a terminal (the bot scheduler tells a submitted line from a draft by it).
const lastEnterAt = new Map<string, number>();
/** The AI accounts tab's sign-in on a remote PC, run out of sight; one at a time. */
let signIn: { write(text: string): void; end(): void; done(): Promise<boolean | "again"> } | undefined;
/** Hidden tmux installs running, by PC: each one's way to stop. */
const tmuxInstalls = new Map<string, () => void>();
/** Sessions whose work survives a disconnect, so closing them idle is safe. */
const survivesDisconnect = new Set<string>();
/**
 * Which executor each open session actually launched with.
 *
 * Not the same thing as the node's configured agent any more: the operator
 * picks per session, so a machine registered as Claude can be running Codex
 * right now. Anything that reads Claude Code's own transcript has to ask
 * this, not the node, or it serves a stale Claude session's workflow as if
 * it belonged to the Codex session on screen.
 */
const sessionExecutor = new Map<string, Executor>();
/** Each session's own record file and last start, from its CLI's SessionStart hook; none means the folder's newest. */
const sessionRecords = new Map<string, SessionRecord>();
/** When each session was launched into a new conversation, and whether on another PC, until its own record or talk is read (newTalkRead). */
const newTalks = new Map<string, { at: number; remote: boolean }>();
/** When each session's AI was first opened in this run (a reconnect of the same AI keeps it): what a handoff may remember (keepLeft). */
const sessionOpenedAt = new Map<string, { agent: Executor; at: number }>();
/** Sessions whose AI has gone from a terminal that is still up; see session/agent-life.ts. */
const agentGone = new Set<string>();
/** `<node>::<agent>` pairs whose CLI the first session of this run updated. */
const updatedThisRun = new Set<string>();
/**
 * Each PC's tmux version, asked again over its login shell and saved when it changed: a tmux upgraded since (or a PC
 * added before Lepons asked) gets the start line for what it is now. An rc that hangs costs the timeout once a run.
 * Whether it is a Mac is read and saved with it (NodeConfig.darwin), for a PC added before Lepons kept that.
 */
/** PCs whose schedules' Mac launchers were brought up to date this run (tmuxVersionOf). */
const launchersRefreshed = new Set<string>();
const tmuxVersionOf = tmuxVersions(
  async (id) => {
    const node = nodes.list().find((one) => one.id === id);
    if (node?.kind !== "ssh") return undefined;
    const reply = await machineOf(node).run('tmux -V; echo "os:$(uname -s)"', { login: true, timeoutMs: probeTimeoutMs });
    const current = nodes.list().find((one) => one.id === id);
    if (current?.kind !== "ssh" || current.destination !== node.destination) return undefined;
    const darwin = readDarwin(reply?.output ?? "");
    if (darwin !== undefined && darwin !== current.darwin) nodes.save({ ...current, darwin });
    // A Mac's schedules installed before keep up with how sessions hold tmux there (macLaunchersRefresh): once a run.
    if (darwin && !launchersRefreshed.has(id)) {
      launchersRefreshed.add(id);
      void machineOf(current).run(macLaunchersRefresh()).catch(() => undefined);
    }
    return readTmuxVersion(reply?.output ?? "");
  },
  (id, version) => {
    const saved = nodes.list().find((one) => one.id === id);
    if (saved?.kind === "ssh" && saved.tmuxVersion !== version) nodes.save({ ...saved, tmuxVersion: version });
  },
);

/**
 * fs.watch on a directory that does not exist yet throws synchronously
 * rather than emitting an error event -- a repository Claude Code has never
 * run in has no transcript folder, which is normal, not a fault.
 */
function watchDir(
  dir: string,
  onEvent: () => void,
  onError: (err: unknown) => void,
  options?: { recursive?: boolean },
): WatchHandle {
  try {
    const watcher = fsWatch(dir, { persistent: false, ...options }, onEvent);
    watcher.on("error", onError);
    return { close: () => watcher.close() };
  } catch (err) {
    // A recursive attempt that fails (unsupported on this platform) must
    // propagate so TranscriptWatchers can retry without it; any other
    // failure -- e.g. a missing directory -- is the normal case above.
    if (options?.recursive) throw err;
    onError(err);
    return { close: () => {} };
  }
}

/**
 * Local transcripts live on this machine, so the OS can say when one changes
 * instead of the renderer polling every 5s. Remote nodes have no equivalent
 * push channel yet, so they keep the timer; this only ever watches
 * `node.kind === "local"` repositories.
 */
const transcriptWatchers = new TranscriptWatchers(watchDir, (nodeId, repoId) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channels.transcriptChanged, nodeId, repoId);
  }
});

/**
 * The record folder of each chat open on a Claude session of this PC, watched (with its subfolders, so a new record
 * file in it counts too) while the chat is open; a burst of writes is told once, 100 ms after it settles or 300 ms after it began. A folder
 * not there yet (no record so far) is looked for again every 5 s. The chat's 2.5 s read stays as the floor.
 */
const chatWatchers = new Map<string, { watchers: TranscriptWatchers; retry?: ReturnType<typeof setTimeout> }>();
function unwatchChat(key: string): void {
  const held = chatWatchers.get(key);
  held?.watchers.stop();
  clearTimeout(held?.retry);
  chatWatchers.delete(key);
  remoteChatWatchers.get(key)?.();
  remoteChatWatchers.delete(key);
}

/** Each chat on another PC's session, told as its record changes there over the pane's own connection (watchRemoteRecord): its stop. */
const remoteChatWatchers = new Map<string, () => void>();
function watchRemoteChat(key: string, nodeId: string, list: string, gapMs = 0): void {
  unwatchChat(key);
  remoteChatWatchers.set(key, watchRemoteRecord(list, (script, data, ended) => openTerminal(nodeId, key)?.follow(script, data, ended), () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channels.chatRecordChanged, key);
  }, 1000, gapMs));
}
function watchChat(key: string, target: TranscriptTarget): void {
  unwatchChat(key);
  const held: { watchers: TranscriptWatchers; retry?: ReturnType<typeof setTimeout> } = {
    watchers: new TranscriptWatchers(watchDir, () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channels.chatRecordChanged, key);
    }, 100, 300),
  };
  chatWatchers.set(key, held);
  const arm = () => {
    if (chatWatchers.get(key) !== held) return;
    if (existsSync(target.dir)) held.watchers.start([target]);
    else held.retry = setTimeout(arm, 5000);
  };
  arm();
}

/**
 * One connection per remote node, reused across the 5s poll so a quiet
 * session costs a directory listing instead of a fresh SSH handshake plus
 * a transfer. `probeCache` holds the last listing and last-read text per
 * `${nodeId}::${repoPath}`, so an unchanged listing can answer from memory.
 */
const probePool = new ProbePool();
const probeCache = new Map<string, ProbedRead>();

/** A terminal open on that PC now (the session `key`'s own, else any): its connection takes commands with no sign-in of their own. */
function openTerminal(nodeId: string, key?: string): NodeSession | undefined {
  const own = key === undefined ? undefined : sessions.get(key);
  if (own instanceof NodeSession && own.state.kind === "ready") return own;
  for (const [each, session] of sessions) {
    if ((each === nodeId || each.startsWith(`${nodeId}::`)) && session instanceof NodeSession && session.state.kind === "ready") return session;
  }
  return undefined;
}

/**
 * A PC's reads (a chat's record, tmux's view, the board's listings) over a terminal already connected to it, channels on
 * its one connection; with none up, the pool while a view holds it, else a caller's own one-shot connection.
 */
const sharedRun = {
  run: async (nodeId: string, options: ConnectOptions, command: string): Promise<string | undefined> =>
    (await openTerminal(nodeId)?.exec(command)) ?? probePool.run(nodeId, options, command),
};

/**
 * The trust prompt, asked in Lepons's own dialog like every other question.
 * The default button is the refusal, and Esc answers it.
 */
async function askToTrust(node: NodeConfig, fingerprint: string, at: string, software?: string): Promise<boolean> {
  const { response } = await appDialog(undefined, {
    type: "warning",
    title: t("trust.title"),
    message: `${t("trust.title")} · ${machineLabel(node)}`,
    detail: t("trust.detail", { fingerprint, at, command: hostKeyCommand(bannerOs(software ?? "")) }),
    buttons: [t("trust.reject"), t("trust.accept")],
    defaultId: 0,
    cancelId: 0,
  });
  return response === 1;
}

/**
 * A stored host key that no longer matches. One question per PC, shared by
 * every connection that hits it at once; a "no" holds until the operator
 * opens a session or adds the PC again, so the 5s poll does not keep asking.
 * Saying yes saves the new key. "Don't ask again" remembers that key's no
 * across restarts: a PC reached through a VPN answers with another machine's
 * key while the VPN is off, and every start asked about it again. Editing or
 * removing the PC forgets it.
 */
const changedKeyAnswers = new Map<string, Promise<boolean>>();
function forgetChangedKeyAnswers(nodeId: string): void {
  for (const key of changedKeyAnswers.keys()) if (key.startsWith(`${nodeId} `)) changedKeyAnswers.delete(key);
}
function askToTrustChanged(node: NodeConfig, known: string, presented: string, at: string, software?: string): Promise<boolean> {
  // Keyed by the key shown too, so a "yes" never covers a different key.
  const key = `${node.id} ${presented}`;
  if (refusedHostKeys.has(key)) return Promise.resolve(false);
  let answer = changedKeyAnswers.get(key);
  if (answer === undefined) {
    answer = appDialog(undefined, {
        type: "warning",
        title: t("hostKey.changedTitle"),
        message: t("hostKey.changedMessage", { machine: machineLabel(node) }),
        detail: t("hostKey.changedDetail", { known, presented, at, command: hostKeyCommand(bannerOs(software ?? "")) }),
        buttons: [t("hostKey.keepRefusing"), t("hostKey.neverAsk"), t("hostKey.trustNew")],
        defaultId: 0,
        cancelId: 0,
      })
      .then(({ response }) => {
        if (response === 1) refusedHostKeys.set(key, true);
        return response === 2;
      });
    changedKeyAnswers.set(key, answer);
    // A yes is saved to known-hosts, so only a no needs remembering.
    void answer.then((yes) => { if (yes) changedKeyAnswers.delete(key); });
  }
  return answer;
}

/**
 * Everything needed to reach a machine, derived from what the operator typed
 * plus what OpenSSH already knows. Nothing here was collected in a form.
 */
function sshOptions(node: Extract<NodeConfig, { kind: "ssh" }>): ConnectOptions {
  const resolved = resolveIdentity(node.destination);
  if (!resolved.ok) throw new Error(resolved.detail);
  const address = (identity: Extract<ReturnType<typeof resolveIdentity>, { ok: true }>["identity"]): Address => {
    const keyPath = identity.identityFiles[0];
    const passphrase = keyPath === undefined ? undefined : passphrases.get(keyPath);
    return {
      host: identity.host,
      port: identity.port,
      username: identity.username,
      auth:
        keyPath === undefined
          ? { kind: "agent", agent: identity.agent ?? "" }
          : {
              kind: "privateKey",
              privateKey: readFileSync(keyPath),
              ...(passphrase === undefined ? {} : { passphrase }),
            },
    };
  };

  return {
    ...address(resolved.identity),
    // Checked when saved; one that stopped resolving since is left out rather than failing the PC.
    alternates: (node.alternates ?? []).flatMap((destination) => {
      const next = resolveIdentity(destination);
      if (!next.ok) return [];
      try {
        return [address(next.identity)];
      } catch {
        return [];
      }
    }),
    knownHosts,
    trustNewHost: (fingerprint: string, at: string, software?: string) => askToTrust(node, fingerprint, at, software),
    trustChangedHost: (known: string, presented: string, at: string, software?: string) => askToTrustChanged(node, known, presented, at, software),
    // A sleeping host drops packets rather than refusing, so this timeout is
    // the only thing that turns a hang into an offline chip.
    readyTimeoutMs: 3000,
  };
}

/**
 * Turns a failed connection into something the operator can act on.
 *
 * The reason alone ("unreachable") named a symptom and left them guessing
 * between a firewall, a missing sshd and a typo. Each cause gets the check
 * that actually distinguishes it, and the transport's own message is kept
 * on the end -- it carries the errno, which is what a search engine wants.
 */
function connectHint(reason: ConnectFailure, detail: string, host: string, port: number): string {
  // One of a PC's several addresses: the detail is the one where another machine answered.
  if (reason === "other_pc") return t("connect.other_pc", { host: detail });
  const key = localNetworkSuspect(reason, host, process.platform) ? "connect.localNetwork" : `connect.${reason}`;
  const advice = t(key, { host, port: String(port) });
  return detail && detail !== "connection closed" ? `${advice}\n(${detail})` : advice;
}

/**
 * Makes sure the node's key can actually be used before anything tries it.
 *
 * A locked key is a question for the operator, not a failure, so it is asked
 * here rather than surfacing later as an unexplained auth error. The answer
 * lives in memory for this run only: writing it beside the key would undo the
 * reason for locking the key at all.
 */
async function ensureKeyReady(
  node: Extract<NodeConfig, { kind: "ssh" }>,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const resolved = resolveIdentity(node.destination);
  if (!resolved.ok) return { ok: false, reason: resolved.detail };

  const keyPath = resolved.identity.identityFiles[0];
  // An agent holds the key material, so there is nothing here to unlock.
  if (keyPath === undefined) return { ok: true };

  let data: Buffer;
  try {
    data = readFileSync(keyPath);
  } catch {
    return { ok: false, reason: t("err.keyUnreadable", { path: keyPath }) };
  }

  let retry = false;
  for (;;) {
    const state = inspectKey(data, passphrases.get(keyPath));
    if (state.kind === "usable") return { ok: true };
    if (state.kind === "invalid") return { ok: false, reason: t("err.keyInvalid") };

    if (state.kind === "wrong_passphrase") {
      passphrases.forget(keyPath);
      retry = true;
    }
    const answer = await askForPassphrase(keyPath, retry);
    if (answer === null) return { ok: false, reason: t("err.passphraseCancelled") };
    passphrases.remember(keyPath, answer);
    retry = true;
  }
}

/** This PC's Trash, for a Machine. */
const trash = (path: string): Promise<void> => shell.trashItem(normalize(path));

const machineOf = (node: NodeConfig): Machine =>
  machineFor(node, { ensureKeyReady, sshOptions, runRemote, runRemoteStatus, trash, probePool: sharedRun, probeCache });

/**
 * Variables the agent needs in its own environment.
 *
 * Codex registers an MCP server by naming a variable rather than carrying the
 * token, so the token has to be here or the server is registered but unusable.
 * Claude needs no token there. Every session also gets its own key,
 * which its MCP registration sends back as a header (the key holds no secret).
 */
function sessionEnvFor(node: NodeConfig, scope?: string): Record<string, string> {
  // On another PC a sign-in page would open in a browser there, not the
  // operator's; remoteEnv makes the agent print the address instead.
  const remote: Record<string, string> = { ...agentSpec(node.agent).env, ...(node.kind === "ssh" ? agentSpec(node.agent).remoteEnv : undefined), ...(scope !== undefined ? { [SESSION_VARIABLE]: sessionHeaderValue(scope) } : {}) };
  // A conversation Lepons moved to another account stops at Claude's "This session belongs to another account" at its
  // next message (2.1.339+), and again at each start after it. With accounts set up here the order says who goes on.
  if (node.agent === "claude" && (llmHost?.accounts("claude").order.length ?? 0) > 1) remote["CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG"] = "1";
  const share = shares.get(node.id);
  // Another PC's line shows in its process list: the token goes there by a file of this account's only (shareTokenRead).
  if (!share || node.kind === "ssh") return remote;
  return { ...remote, ...agentSpec(node.agent).sessionEnv(share.endpoint.token) };
}

/** Where ensureRegistered leaves another PC the share's token, 0600, for an AI that reads it from a variable (Codex, Grok). */
const SHARE_TOKEN_FILE = ".lepons/share.token";
const needsShareToken = (node: NodeConfig): boolean => Object.keys(agentSpec(node.agent).sessionEnv("")).length > 0;

/** Another PC's line: those variables read from SHARE_TOKEN_FILE as it runs, the token itself never on it. */
function shareTokenRead(node: NodeConfig): string {
  if (node.kind !== "ssh" || !shares.has(node.id)) return "";
  return Object.keys(agentSpec(node.agent).sessionEnv("")).map((name) => `${name}="$(cat ~/${SHARE_TOKEN_FILE} 2>/dev/null)" `).join("");
}

/**
 * The status line that saves Claude's plan usage for the readout (agent/usage.ts).
 * Here: a settings file, written at startup, that also runs the operator's
 * own status line -- cmd.exe cannot pass the JSON inline. On another PC:
 * a file too, written before each start with that PC's own status line
 * wrapped the same way (ensureRemoteStatusLine); where that could not be
 * written, the line writes it itself, its status line only when that PC has
 * none of its own; the question hook (claudeAskHookSettings) either way.
 */
let localStatusLine: string | undefined;
/** The same settings with the apiKeyHelper of a bot on an Anthropic key (withApiKeyHelper), beside it. */
let localKeyStatusLine: string | undefined;
/** Another PC's settings for a bot on an Anthropic key: remoteStatusLineFile's with the apiKeyHelper. */
const remoteKeyStatusLineFile = "~/.lepons-statusline-key.json";
/** Other PCs whose status line file ensureRemoteStatusLine wrote this run. */
const remoteStatusLines = new Set<string>();

/**
 * Another PC's sessions save each account's reading by its tag and still show that PC's own status line, read from
 * its settings and wrapped as this PC's is (statusLineSettings). Left as it was, a PC with a status line of its own
 * (a HUD, an older Lepons' saver) put every account's reading in one file there, whichever replied last.
 */
async function ensureRemoteStatusLine(node: Extract<NodeConfig, { kind: "ssh" }>): Promise<void> {
  const machine = machineOf(node);
  const home = node.home.replace(/\/+$/, "");
  // Home not known yet (before the first probe): the line writes the file itself (usageFlag), as before.
  if (!home.startsWith("/")) return void remoteStatusLines.delete(node.id);
  let own: StatusLine | undefined;
  for (const name of OWN_SETTINGS) {
    const read = await machine.readText(`${home}/.claude/${name}`).catch(() => undefined);
    // Not reached, or a settings file there not readable: the line writes the file itself (usageFlag), as before.
    if (!read || !read.ok) return void remoteStatusLines.delete(node.id);
    own = statusLineIn(read.contents ?? "");
    if (own) break;
  }
  const written = await machine.overwrite(`${home}/${remoteStatusLineFile.replace(/^~\//, "")}`, statusLineSettings(own)).catch(() => undefined);
  // The key file only where a bot runs on an API key: a PC without one gets no second write (nor its failure).
  const runsKey = bots.list().some((b) => b.nodeId === node.id && b.executor === "claude" && b.model !== undefined && b.account !== undefined);
  const keyed = written?.ok && (!runsKey || (await machine.overwrite(`${home}/${remoteKeyStatusLineFile.replace(/^~\//, "")}`, withApiKeyHelper(statusLineSettings(own), node.windows ? "cmd" : "posix")).catch(() => undefined))?.ok);
  if (keyed) remoteStatusLines.add(node.id);
  else remoteStatusLines.delete(node.id);
}

/** Each session's 내 LLM for OpenCode (llm-host.ts launchFor), set before it is built; asked again for a relaunch. */
const llmLaunches = new Map<string, LlmLaunch>();
/** The 내 LLM a bot was saved with, by its session key; undefined for a folder's own session. */
const botLlmId = (key: string): string | undefined => bots.list().find((b) => botKey(b) === key)?.llmId;
/** A folder of `node` by id, the default 총괄's own too (CHIEF_REPO), which node.repos never holds: for a session's lookups only. */
const repoOf = (node: NodeConfig | undefined, repoId: string | null | undefined): RepoConfig | undefined => {
  const listed = node?.repos.find((repo) => repo.id === repoId);
  if (listed || !node || repoId !== CHIEF_REPO) return listed;
  const chief = bots.list().find((b) => b.nodeId === node.id && b.repoId === CHIEF_REPO);
  return chief && botRepo([], chief);
};
/** A Codex session's model picked in the chat (codexModelList's slug), for its launch and relaunches; none: Codex's own default. */
const modelLaunches = new Map<string, string>();
/** The Claude account each folder's session runs on (agent/claude-accounts.ts): a token's key id, "" for the PC's own login. */
const claudeAccountOf = new Map<string, string>();
/** A folder's pin for an AI (accountPins): still in the order, else dropped (the account was removed). */
const pinOf = (key: string, agent: AccountAgent, order: readonly string[]): string | undefined => {
  const pin = pinRead(accountPins.get(`${key}|${agent}`));
  if (pin !== undefined && !order.includes(pin)) accountPins.set(`${key}|${agent}`, "");
  return pin !== undefined && order.includes(pin) ? pin : undefined;
};
/** A `/login` by hand to no account set up, beside claudeAccountOf: its e-mail ("" unread), told again on a reattach. */
const claudeDirectOf = new Map<string, string>();
/** The Claude account each session was started on, and when: a `/login` in it after that start moves it (noticeLogin). */
const claudeLaunched = new Map<string, { id: string; at: number }>();
/**
 * Sessions a `/login` moved: their conversation, the account they were started on (their usage file's tag), when (epoch
 * ms, by that PC's clock), and the one they are on now (null: a login set up as no account). Their readings saved from
 * then go there (movedReadings), not to the tag's.
 */
const loginMoves = new Map<string, { session: string; from: string; since: number; to: string | null }>();
/** The accounts that hit their limit in a folder while it moves on through them; a new start clears them. */
const claudeSpent = new Map<string, Set<string>>();
/**
 * Folders whose next start is the move to another account (claudeSwitch), and when it was asked: that start keeps
 * the account picked. A move whose restart never got that far (unreachable, not installed) is let go after a minute.
 */
const claudeMoving = new Map<string, number>();
/** A folder's Claude token on its way to the session, as 내 LLM's key goes (llm-host.ts secretLaunch). */
const accountLaunches = new Map<string, LlmLaunch>();
/**
 * A terminal's claude moved into a folder's Claude Code tab: what it was started with (outside-claude.ts carriedFlags),
 * and when. Taken by that tab's next open within a minute, which starts with it (and its relaunches, the AI gone);
 * any later open is the person's own, with Lepons' settings again.
 */
const carriedLaunches = new Map<string, { flags: string[]; bypass: boolean; at: number }>();
const CLAUDE_TOKEN_ENV = "CLAUDE_CODE_OAUTH_TOKEN";
let llmHost: LlmHost | undefined;

/**
 * Claude's one --settings: the status line and question hook, and for a bot on an Anthropic key (`keyed`) the
 * apiKeyHelper that reads its key from API_KEY_ENV (withApiKeyHelper) -- in the same file, never a second --settings.
 */
function usageFlag(node: NodeConfig, shell: "posix" | "cmd", keyed = false): string {
  if (agentSpec(node.agent).can.usage.limits !== "statusLineFlag") return "";
  if (node.kind === "local") {
    // Before the start's own file is written: the helper still goes, with Lepons' status line alone.
    if (keyed && localKeyStatusLine === undefined) {
      const path = join(app.getPath("userData"), "claude-statusline-key.json");
      writeFileSync(path, withApiKeyHelper(claudeStatusLineSettings, shell));
      localKeyStatusLine = path;
    }
    const file = keyed ? localKeyStatusLine : localStatusLine;
    if (file === undefined) return "";
    return shell === "cmd" ? `--settings "${file}"` : `--settings ${posixQuote(file)}`;
  }
  const file = keyed ? remoteKeyStatusLineFile : remoteStatusLineFile;
  if (remoteStatusLines.has(node.id)) return `--settings ${file}`;
  const settings = (json: string) => posixQuote(keyed ? withApiKeyHelper(json, node.windows ? "cmd" : "posix") : json);
  // A PC with its own status line still gets the question hook (claudeAskHookSettings).
  return (
    `$(if grep -qs '"statusLine"' ~/.claude/settings.json ~/.claude/settings.local.json; ` +
    `then printf '%s' ${settings(claudeAskHookSettings)}; else printf '%s' ${settings(claudeStatusLineSettings)}; fi > ${file}; ` +
    `echo --settings ${file})`
  );
}

/**
 * Re-reads PATH from the registry on Windows, so an agent installed while
 * Lepons was running is found (and inherited by the next local terminal)
 * without a restart. True when PATH changed.
 */
async function refreshWindowsPath(): Promise<boolean> {
  if (process.platform !== "win32") return false;
  const query = (key: string) =>
    new Promise<string>((resolve) =>
      exec(`reg query "${key}" /v Path`, { windowsHide: true, timeout: 5000 }, (_error, stdout) => resolve(regValue(String(stdout)))));
  const [machine, user] = await Promise.all([
    query("HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"),
    query("HKCU\\Environment"),
  ]);
  const key = Object.keys(process.env).find((name) => name.toLowerCase() === "path") ?? "Path";
  // Where the agents' own installers put them; Claude Code's does not add its folder to PATH.
  const installed = agentBinDirs.win32.map((dir) => dir.replace(/%(\w+)%/g, (whole, name: string) => process.env[name] ?? whole)).filter((dir) => existsSync(dir));
  const next = freshWindowsPath(process.env[key] ?? "", machine, user, process.env, installed);
  if (next === process.env[key]) return false;
  process.env[key] = next;
  return true;
}

/** A PC's extra addresses as typed, trimmed and without repeats; or why one cannot be used. */
function alternatesOf(destination: string, typed: string[]): string[] | string {
  const alternates = [...new Set(typed.map((line) => line.trim()).filter((line) => line !== "" && line !== destination))];
  for (const line of alternates) {
    const resolved = resolveIdentity(line);
    if (!resolved.ok) return `${line}: ${resolved.detail}`;
  }
  return alternates;
}

/**
 * Points a remote PC at another address, kept only if it answers there.
 * The id stays, so folders, shares, layout and pins stay. Why it did not
 * move, or nothing.
 */
async function retarget(node: Extract<NodeConfig, { kind: "ssh" }>, next: string, alternates: string[]): Promise<string | undefined> {
  const moved = { ...node, destination: next, alternates };
  const ready = await ensureKeyReady(moved);
  if (!ready.ok) return ready.reason;
  const probe = await probeCapabilities(sshOptions(moved));
  if (!probe.ok) {
    const resolved = resolveIdentity(next);
    return resolved.ok ? connectHint(probe.reason, probe.detail, resolved.identity.host, resolved.identity.port) : probe.detail;
  }
  // And another tmux, for the start line.
  const { tmuxVersion, darwin } = probe.capabilities;
  nodes.save({ ...moved, ...(tmuxVersion !== undefined ? { tmuxVersion } : {}), ...(darwin !== undefined ? { darwin } : {}) });
  // Another address may answer with another key: ask about it afresh.
  refusedHostKeys.dropPrefix(`${node.id} `);
  // And may be another machine: its delegated tasks are asked about again too.
  delegationTrust.set(node.id, false);
  return undefined;
}

/**
 * Turns this Windows PC's SSH server on (or off) for other PCs' Lepons; see
 * allow-ssh.ts. Says what will happen before the one UAC prompt. True when a
 * failure's 직접 설정하는 법 was pressed: the settings window opens that guide.
 */
async function allowConnections(window: BrowserWindow, on: boolean): Promise<boolean | void> {
  const bash = findGitBash();
  const needGit = on && bash === undefined;
  const notes = [
    ...(needGit ? [t("allow.needGit")] : []),
    ...(on && bash !== undefined && isPerUserGit(bash) ? [t("allow.perUserGit", { user: userInfo().username })] : []),
  ];
  // Lepons' rule opens on Private and Domain networks only. A Public one is never switched silently: allowing on it
  // is the person saying this network is theirs, and off switches it back.
  const publicNets = on ? (await sshStatus())?.publicNets ?? [] : [];
  const choices = on ? allowChoices(publicNets.length > 0, needGit) : [];
  const { response } = await appDialog(window, {
    type: publicNets.length > 0 ? "warning" : "question",
    message: t(on ? "allow.ask" : "allow.offAsk"),
    detail: on
      ? [...(publicNets.length > 0 ? [t("allow.public", { name: publicNets.map((net) => net.name).join(", ") })] : []), ...notes, t("allow.detail")].join("\n\n")
      : t("allow.offDetail"),
    // On, a second way in: the other PC's key, for an account with no password to type.
    buttons: on ? [...choices.map((choice) => t(choice.label)), t("common.cancel")] : [t("allow.offConfirm"), t("common.cancel")],
    defaultId: publicNets.length > 0 ? 2 : 0,
    cancelId: on ? 2 : 1,
  });
  const choice = on ? choices[response] : undefined;
  if (on ? choice === undefined : response !== 0) return;
  let key: KeyFor | undefined;
  if (choice?.key) {
    // "Pasted" from the clipboard: a message box has no text field.
    const line = authorizedKeyLine(clipboard.readText());
    const account = line === undefined ? undefined : await whoami();
    if (line === undefined || account === undefined) {
      await appDialog(window, { type: "info", message: t("allow.keyMissing"), detail: t("allow.keyHow") });
      return;
    }
    key = { line, home: homedir(), ...account };
  }
  const result = await runElevated((id) => (on ? allowSshScript(id, gitBashCandidates(process.env), needGit, key, choice ? networksToChange(choice, publicNets) : []) : disallowSshScript(id, homedir())));
  if (result.kind === "cancelled") return;
  if (result.kind === "failed") {
    const { response } = await appDialog(window, { type: "error", message: t("allow.failed"), detail: failureDetail(result), buttons: [t("settings.allow.manual"), t("common.close")], defaultId: 1, cancelId: 1 });
    return response === 0;
  }
  const done = on ? [t(key ? "allow.doneDetailKey" : "allow.doneDetail", { user: userInfo().username, host: hostname().toLowerCase() })] : [];
  if (result.restart) done.push(t("allow.restart"));
  await appDialog(window, {
    type: "info",
    message: t(on ? "allow.done" : "allow.offDone"),
    ...(done.length > 0 ? { detail: done.join("\n\n") } : {}),
  });
}

function failureDetail(result: Extract<Awaited<ReturnType<typeof runElevated>>, { kind: "failed" }>): string {
  const hint = result.reason === "error" ? errorHint(result.detail) : undefined;
  return hint !== undefined ? `${t(hint)}\n\n(${result.detail})`
    : result.reason === "error" ? result.detail
    : result.reason === "unsafe" ? t("allow.unsafeFolder")
    : `${t("allow.notRun")}\n${result.detail}`;
}

/**
 * An older version's allow (its rule open on Public networks too, its
 * sshd_config edit): asked about once per app version, default 나중에, and
 * only changed on 지금 고치기 -- narrowed to what this version's allow opens.
 * True when it was changed.
 */
async function upgradeAllow(window: BrowserWindow): Promise<boolean> {
  const { response } = await appDialog(window, {
    type: "warning",
    message: t("allow.upgradeAsk"),
    detail: t("allow.upgradeDetail"),
    buttons: [t("allow.upgradeConfirm"), t("allow.later")],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return false;
  const result = await runElevated(upgradeSshScript);
  if (result.kind === "cancelled") return false;
  if (result.kind === "failed") {
    await appDialog(window, { type: "error", message: t("allow.failed"), detail: failureDetail(result) });
    return false;
  }
  await appDialog(window, { type: "info", message: t("allow.upgradeDone"), ...(result.restart ? { detail: t("allow.restart") } : {}) });
  return true;
}

/** What the settings show under 다른 PC의 연결 허용: whether it is on, and what limits or widens it. */
async function sshInfo(status: ReturnType<typeof sshStatus> | undefined): Promise<Pick<SettingsInfo, "allowed" | "publicNets" | "wideRule" | "oldRule" | "fingerprint">> {
  const now = await status;
  if (!now) return {};
  const fingerprint = now.allowed ? await hostFingerprint() : undefined;
  // A network off could not put back keeps the switch on: off is how it is tried again.
  return { allowed: now.allowed || networkToRestore(), publicNets: now.publicNets.map((net) => net.name), wideRule: now.allowed && now.wideRule, oldRule: now.allowed && now.oldRule, ...(fingerprint ? { fingerprint } : {}) };
}

/**
 * This app's public key on the clipboard, for a Windows PC whose account has
 * no password to give: pasted into its "allow connections". Read from the
 * private key itself, as authorizeWithPassword does, so it is the key
 * connections will offer.
 */
async function copyMyKey(window: BrowserWindow): Promise<void> {
  await ensureLeponsKey();
  const data = await readFile(join(homedir(), ".ssh", leponsIdentityName)).catch(() => undefined);
  const line = data && publicKeyLine(data);
  if (!line) {
    await appDialog(window, { type: "info", message: t("guide.noKey"), detail: t("allow.keyNone") });
    return;
  }
  clipboard.writeText(line);
  await appDialog(window, { type: "info", message: t("allow.keyCopied"), detail: t("allow.keyCopiedDetail") });
}

/** The line that starts a session in its shell: sent on opening, and again to a terminal whose AI has gone. */
function launchLine(
  node: NodeConfig,
  scope: string,
  cwd: string | undefined,
  resume: Resume,
  update: boolean,
  plain: boolean,
  bypass: boolean,
  name: string | undefined,
  bot = false,
  carried: readonly string[] = [],
): string | undefined {
  const spec = agentSpec(node.agent);
  const llm = node.agent === "opencode" ? llmLaunches.get(scope) : isAccountAgent(node.agent) && !plain ? accountLaunches.get(scope) : undefined;
  const model = node.agent === "codex" ? modelLaunches.get(scope) : undefined;
  // Codex's SessionStart hook (ensureRegistered puts its script beside hook.curl, so only with a share). A node's home
  // not known, or a Windows one: none, and the chat reads the newest record as before.
  const home = (node.kind === "local" ? homedir().replaceAll("\\", "/") : node.home).replace(/\/+$/, "");
  const start = (shell: "posix" | "cmd") =>
    node.agent === "codex" && shares.has(node.id) && (node.kind === "local" || home.startsWith("/")) ? codexStartFlag(home, shell) : "";
  // The deny flag must stay last: Claude's --disallowedTools is variadic and would swallow any positional argument after it.
  // A bot on an Anthropic key: its key in API_KEY_ENV, read by the apiKeyHelper in the settings.
  const apiKeyed = node.agent === "claude" && llm !== undefined && (llm.keyEnv === API_KEY_ENV || API_KEY_ENV in llm.env);
  // Ahead of the whole line, not in `wrap`: resumeLine's `resume || new` would otherwise run a new session after a resume.
  const clear = (line: string | undefined, shell: "posix" | "cmd"): string | undefined =>
    line !== undefined && apiKeyed ? clearEnvKeys(shell) + line : line;
  // A moved terminal claude's own options (carriedLaunches): plain words go as they are, others quoted for the shell.
  const carry = (shell: "posix" | "cmd") => (node.agent === "claude" && !bot ? carried : [])
    .map((word) => /^[\w.,:=@/\\+-]+$/.test(word) ? word : shell === "cmd" ? `"${word.replace(/\\+$/, "$&$&")}"` : posixQuote(word)).join(" ");
  const extra = (shell: "posix" | "cmd") => [usageFlag(node, shell, apiKeyed), llm?.flags ?? "", model ? `-m ${model}` : "", carry(shell), start(shell), (bot && botCompactFlag[node.agent]) || "", botDenyFlag(spec, shell, bot)].filter((flag) => flag !== "").join(" ");
  // Only a session that is started runs this: one reattached in tmux keeps
  // its own conversation, which is the better answer anyway. `wrap` is what
  // each launch needs on its way out -- an environment, on the remote nodes.
  // A plain terminal runs no command: the shell it lands in is the point.
  const agentLine = (wrap: (command: string) => string, shell: "posix" | "cmd"): string | undefined =>
    plain ? undefined
      : resume !== false ? resumeLine(spec, wrap, shell, launchFlags(spec, shell, bypass, name, extra(shell)), typeof resume === "object" ? resume.own : typeof resume === "string" ? resume : undefined, typeof resume === "object", node.kind === "ssh")
      : wrap(spec.sessionCommand + launchFlags(spec, shell, bypass, name, extra(shell)));
  // On POSIX, where the agents' installers put them is added to PATH (agentPath), as the installed-check has it.
  const launch = (line: string | undefined, shell: "posix" | "cmd"): string | undefined => {
    const run = line !== undefined && update ? withUpdate(node.agent, line, shell) : line;
    return run !== undefined && shell === "posix" ? `${agentPath} && ${run}` : run;
  };
  // Another PC's agent: an SSH login does not pass COLORTERM, so it drew in 256
  // colours though the cockpit's terminal takes 24-bit (tmux rounds them back
  // down for a client it does not know to be RGB: tmuxCommand).
  const withEnv = (command: string): string => envPrefix({ COLORTERM: "truecolor", ...sessionEnvFor(node, scope), ...(bot ? botEnvOf(node.agent, scope) : undefined), ...llm?.env }) + shareTokenRead(node) + command;
  // An AI the person quits (exit 0) ends its shell too, and the session closes as the stop button closes it. Not a bot's.
  const quit = (line: string | undefined, shell: "posix" | "cmd"): string | undefined => line === undefined || bot ? line : quitOnExit(line, shell);
  if (node.kind === "local") {
    const shell = process.platform === "win32" ? "cmd" : "posix";
    return quit(launch(clear(agentLine((command) => command, shell), shell), shell), shell);
  }
  // The key is read from its file into this line's own subshell, and the file removed: it is never on the line, nor left in the login shell.
  const keyFile = llm?.keyFile;
  const keyed = (line: string | undefined): string | undefined =>
    line === undefined || keyFile === undefined ? line : `( export ${llm?.keyEnv ?? LLM_KEY_ENV}="$(cat ${posixQuote(keyFile)} 2>/dev/null; rm -f ${posixQuote(keyFile)})"; ${line} )`;
  // The update goes before tmux, not inside it: a reattach ignores the
  // command it is handed, and a run's first session is often one.
  // tmux's selection in the terminal's selection colour (renderer terminalTheme), as of this attach.
  const selection = nativeTheme.shouldUseDarkColors ? "#264f78" : "#add6ff";
  // A reattach never runs the line: its key file is removed then and there, not left for KEY_FILE_MS.
  const reattached = keyFile === undefined ? undefined : `rm -f ${posixQuote(keyFile)}`;
  // PATH again inside: a tmux server already running gives a new session its own environment, not this login's.
  const inTmux = keyed(clear(agentLine(withEnv, "posix"), "posix"));
  const pane = inTmux && `${agentPath} && ${inTmux}`;
  if (node.useTmux) {
    const name = tmuxSessionName(tmuxScope(scope, plain ? "shell" : node.agent));
    return launch(tmuxCommand(name, cwd, pane && !bot ? tmuxPaneQuit(pane, name) : pane, { selection, version: node.tmuxVersion, nested: t("tmux.nested"), reattached, darwin: node.darwin }), "posix");
  }
  return quit(launch(keyed(clear(agentLine(withEnv, "posix"), "posix")), "posix"), "posix");
}

function buildSession(
  node: NodeConfig,
  scope: string,
  cwd: string | undefined,
  cols: number,
  rows: number,
  resume: Resume = false,
  update = false,
  plain = false,
  bypass = false,
  name?: string,
  bot = false,
  carried: readonly string[] = [],
): { session: Session; survives: boolean } {
  const term = { name: "xterm-256color", cols, rows };
  const command = launchLine(node, scope, cwd, resume, update, plain, bypass, name, bot, carried);
  if (node.kind === "local") {
    // A local terminal has no connection to lose, so nothing to survive.
    return {
      session: new LocalSession({
        term,
        ...(cwd ? { cwd } : {}),
        command,
        // The key, for 내 LLM: in this terminal's environment, never on its line.
        env: { ...sessionEnvFor(node, scope), ...(bot && !plain ? botEnvOf(node.agent, scope) : undefined), ...(node.agent === "opencode" && !plain ? llmLaunches.get(scope)?.env : isAccountAgent(node.agent) && !plain ? accountLaunches.get(scope)?.env : undefined) },
      }),
      survives: false,
    };
  }
  if (node.useTmux) {
    // tmux owns the working directory here; passing cwd as well would run the
    // cd against the outer shell and then be discarded on attach. The line is
    // the login shell's command, never typed (tmuxLoginCommand).
    return {
      session: new NodeSession({
        ...sshOptions(node),
        term,
        ptyCommand: tmuxLoginCommand(command!, tmuxSessionName(tmuxScope(scope, plain ? "shell" : node.agent))),
      }),
      survives: true,
    };
  }
  return {
    session: new NodeSession({
      ...sshOptions(node),
      term,
      ...(cwd ? { cwd } : {}),
      command,
    }),
    survives: false,
  };
}

/**
 * Every registered repository, from whichever machine holds it, before grants
 * narrow it. A local repository carries no connect options: the cockpit reads
 * its own disk directly, which is why sharing this machine costs nothing extra
 * under D14.
 */
function candidateRepos(): CandidateRepo[] {
  return nodes.list().flatMap((node) => {
    const roots: Array<{ id: string; label: string; path: string; kind: RepoKind; repoId?: string }> = node.repos.map(
      (repo) => ({ ...repo, kind: "folder", repoId: repo.id }),
    );
    // Each folder carries its own Claude/Codex session records (read/sessions.ts), so ~/.claude and ~/.codex are no
    // longer offered whole: their settings, sign-ins and other folders' records stay on the PC. Grants left on them are
    // pruned at start (grants.prune below).
    const home = (node.kind === "local" ? homedir().replaceAll("\\", "/") : node.home).replace(/\/+$/, "");

    return roots.map((repo) => ({
      ownerNodeId: node.id,
      wireId: wireRepoId(node.id, repo.path),
      label: repo.label,
      nodeLabel: node.label,
      root: repo.path,
      kind: repo.kind,
      ...(repo.repoId === undefined ? {} : { repoId: repo.repoId }),
      home,
      salt: salts.for(wireRepoId(node.id, repo.path)),
      // Worked out on use: listing every repo at startup (to prune grants)
      // read each PC's key, and one PC with no key threw before any handler
      // was registered, leaving the rail empty. A getter here and not through a
      // spread, which would call it.
      get connect() { return machineOf(node).connection(); },
    }));
  });
}

/**
 * The toolset this machine has lent to a node, at most one per node.
 *
 * Not one per repository, because that was never the real boundary: the
 * agent's own tools take absolute paths, so a child started in one folder
 * reads any other just as well (measured, not assumed). Lending tools is
 * therefore a machine-level act, and pretending otherwise in the UI would
 * have described a fence that is not there.
 */
const bridges = new Map<string, { bridge: RepoBridge; tunnel?: Tunnel }>();

/**
 * Rewrites a file under an agent's home config, only where the agent is
 * installed and only when edit returns new contents. The reply is why it
 * failed, or undefined.
 */
async function editAgentFile(
  kind: AgentKind,
  machine: Machine,
  file: string,
  edit: (existing: string | undefined) => string | undefined,
): Promise<string | undefined> {
  try {
    const path = await machine.agentFile(kind, file);
    if (path === undefined) return undefined;
    const read = await machine.readText(path);
    if (!read.ok) return read.detail ?? read.reason;
    const next = edit(read.contents);
    if (next === undefined) return undefined;
    const written = await machine.overwrite(path, next);
    return written.ok ? undefined : written.detail ?? written.reason;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** An agent with no `mcp add`: lepons is written into its MCP file. Undefined entry takes it out. */
async function registerMcpFile(agent: (typeof mcpFileAgents)[number], machine: Machine, entry: { url: string; token: string } | undefined): Promise<string | undefined> {
  return editAgentFile(agent.kind, machine, agent.file, (existing) => mcpFileWith(existing, entry, agent.urlKey, agent.opencode === true, agent.session));
}

/** The status line that saves Antigravity's quota for the usage readout (agent/usage.ts). */
function ensureAgyStatusLine(node: NodeConfig): Promise<string | undefined> {
  const machine = machineOf(node);
  return editAgentFile("agy", machine, agySettingsFile, (existing) => agyStatusLineWith(existing, machine.windows ? "cmd" : "posix"));
}

/**
 * Points a node's agent at one of our endpoints, and keeps pointing it there.
 *
 * `claude mcp add` refuses a name it already holds -- exit 1, "already exists"
 * -- so a registration written once outlives every URL it ever named. That is
 * survivable only while the URL never changes, which is why both endpoints now
 * take a stable port; this repairs the ones already written wrong, and any the
 * port fallback in openReverseTunnel writes wrong later.
 *
 * Rewriting only on a mismatch keeps the usual launch free of writes to the
 * node's config: the check prints nothing and changes nothing when it agrees.
 * The agent's own stderr is folded into stdout so a refusal survives the
 * `2>/dev/null` that inLoginShell needs for the shell's job-control noise.
 */
async function registerMcp(
  node: Extract<NodeConfig, { kind: "ssh" }>,
  name: string,
  url: string,
  token: string,
  chosen: readonly AgentKind[],
): Promise<{ ok: boolean; detail: string }> {
  const result = await machineOf(node).run(mcpRegisterScript(name, url, token, chosen), { login: true });
  if (result === undefined) return { ok: false, detail: t("err.registerFailed") };
  if (result.code !== 0) return { ok: false, detail: result.output.trim() || t("err.registerFailed") };
  const failed = name === "lepons" ? await writeSessionFiles(machineOf(node), chosen) : undefined;
  if (failed !== undefined) return { ok: false, detail: failed };
  // The agents that read the same share from a file rather than a command.
  for (const agent of mcpFileAgents) {
    const failed = name === "lepons" ? await registerMcpFile(agent, machineOf(node), chosen.includes(agent.kind) ? { url, token } : undefined) : undefined;
    if (failed !== undefined) return { ok: false, detail: `${agent.label}: ${failed}` };
  }
  return { ok: true, detail: result.output.trim() };
}

/** The session header, for a chosen agent whose `mcp add` cannot carry it (sessionFile); why it failed, or undefined. */
async function writeSessionFiles(machine: Machine, chosen: readonly AgentKind[]): Promise<string | undefined> {
  for (const { kind, label, mcp } of mcpCommandAgents) {
    const sessionFile = mcp.sessionFile;
    if (!sessionFile || !chosen.includes(kind)) continue;
    const path = await machine.agentFile(kind, sessionFile.file).catch(() => undefined);
    if (path === undefined) continue;
    // Written beside and swapped in (saveEdited), and only if unchanged since it was read: half a config.toml, or one
    // that lost the agent's own write, keeps that agent from starting at all.
    const saved = await machine.withFiles(async (store): Promise<{ ok: boolean; reason?: string; detail?: string }> => {
      const opened = await openForEdit(store, path);
      // A link is left alone: the header only saves the one-session rule, not worth writing through someone's link.
      if (!opened.ok) return opened.reason === "missing" || opened.reason === "symlink" ? { ok: true } : opened;
      const text = sessionFile.edit(opened.text);
      return text === undefined ? { ok: true } : saveEdited(store, path, { ...opened, text }, false);
    });
    if (!saved.ok) return `${label}: ${saved.detail ?? saved.reason}`;
  }
  return undefined;
}

/**
 * registerMcp for this machine. It used to be skipped on the grounds that a
 * local agent "reaches the endpoint directly" -- it can, but only once it has
 * been told where the endpoint is, so every folder shared to this machine
 * reached nobody. Same check-then-write; cmd.exe takes double quotes, and the
 * URL and base64url token hold nothing it would read specially.
 */
async function registerLocalMcp(url: string, token: string, chosen: readonly AgentKind[]): Promise<{ ok: boolean; detail: string }> {
  const here = localMachine(trash);
  const run = async (line: string) =>
    (await here.run(here.windows ? line.replaceAll("'", '"') : `${line} 2>&1`, { login: true, timeoutMs: 30_000 }))!;
  const failures: string[] = [];
  for (const { kind, label, mcp } of mcpCommandAgents) {
    if ((await run(localProbe(kind))).code !== 0) continue;
    if (!chosen.includes(kind)) {
      await run(mcp.remove("lepons"));
      continue;
    }
    if (mcp.get) {
      const current = await run(mcp.get("lepons"));
      if (registrationAgrees(current.output, url, token)) continue;
      await run(mcp.remove("lepons"));
    } else if (mcp.removeFirst) await run(mcp.remove("lepons"));
    const added = await run(mcp.add(url, token));
    if (added.code !== 0) failures.push(`${label}: ${added.output.trim() || t("err.registerFailed")}`);
  }
  const failed = await writeSessionFiles(here, chosen);
  if (failed !== undefined) failures.push(failed);
  for (const agent of mcpFileAgents) {
    const failed = await registerMcpFile(agent, here, chosen.includes(agent.kind) ? { url, token } : undefined);
    if (failed !== undefined) failures.push(`${agent.label}: ${failed}`);
  }
  return failures.length === 0 ? { ok: true, detail: "" } : { ok: false, detail: failures.join("\n") };
}

/**
 * Takes every lepons registration off a PC that is leaving the map: they name
 * a stable port and token that nothing of ours will listen on, which another
 * account there could bind. Bounded, because the PC may well be off; one that
 * did not answer is remembered and cleaned when it is added back.
 */
const unregistering = new Map<string, Promise<void>>();
function unregisterAll(node: Extract<NodeConfig, { kind: "ssh" }>): Promise<void> {
  // Marked before it starts, and the run kept: a PC added back while this is
  // still going waits for it and then cleans again, so a late `mcp remove`
  // cannot take away the registration a new line just wrote.
  uncleaned.set(node.id, true);
  const run = removeRegistrations(node).finally(() => unregistering.delete(node.id));
  unregistering.set(node.id, run);
  return run;
}

async function removeRegistrations(node: Extract<NodeConfig, { kind: "ssh" }>): Promise<void> {
  let done = false;
  try {
    const result = await Promise.race([
      Promise.all(mcpFileAgents.map((agent) => registerMcpFile(agent, machineOf(node), undefined))).then(() => machineOf(node).run(mcpUnregisterScript(), { login: true })),
      new Promise<undefined>((resolve) => setTimeout(resolve, 20_000)),
    ]);
    done = result?.code === 0;
  } catch {
    // A key that no longer reads: the same as unreachable.
  }
  if (done) uncleaned.set(node.id, false);
}

/** Why the last registration on a node failed; cleared when one works. */
const registrationErrors = new Map<string, string>();

/**
 * Registers a node's share wherever its agents look, and records how that
 * went. Run when the share opens and again before each agent session: an
 * agent installed after the line was drawn, or a registration removed by
 * hand, is put right before the session that would have missed it. Cheap
 * when nothing changed -- Claude's check writes nothing.
 */
function ensureRegistered(nodeId: string): Promise<void> {
  // One at a time per node: restored sessions each asked at once, and two runs both found the old entry, both removed
  // it, and the second add then failed on the first one's ("MCP server lepons already exists in user config").
  const running = registering.get(nodeId);
  if (!running) return joinRunning(registering, nodeId, () => registerNode(nodeId));
  // Asked while one runs: one more run after it, shared by all who ask meanwhile, so it reads the agents chosen and the
  // port as they are by then (a choice made during a restore is not lost to the run already going).
  let next = queued.get(nodeId);
  if (!next) {
    next = running.catch(() => undefined).then(() => {
      queued.delete(nodeId);
      return ensureRegistered(nodeId);
    });
    queued.set(nodeId, next);
  }
  return next;
}
const registering = new Map<string, Promise<void>>();
const queued = new Map<string, Promise<void>>();

async function registerNode(nodeId: string): Promise<void> {
  const share = shares.get(nodeId);
  const node = nodes.list().find((candidate) => candidate.id === nodeId);
  if (!share || !node) return;
  const chosen = mcpAgents.for(nodeId, node.agent);
  const registered =
    node.kind === "local"
      ? await registerLocalMcp(`http://127.0.0.1:${share.endpoint.port}/`, share.endpoint.token, chosen)
      : share.tunnel
        ? await registerMcp(node, "lepons", `http://127.0.0.1:${share.tunnel.remotePort}/`, share.endpoint.token, chosen)
        : { ok: true, detail: "" };
  // The token an AI on another PC reads from a variable (shareTokenRead), in a file only Lepons makes, 0600; this share's, each time.
  let tokenFailed = false;
  if (node.kind === "ssh" && share.tunnel && needsShareToken(node)) {
    const dir = `${node.home.replace(/\/+$/, "")}/.lepons`;
    await machineOf(node).makeDirs(dir).catch(() => undefined);
    tokenFailed = !(await machineOf(node).overwrite(`${dir}/share.token`, share.endpoint.token).catch(() => ({ ok: false }))).ok;
  }
  // The address and token the Claude hooks post to (hookCurlConfig); no file, no card, and the hooks stay silent.
  const hookPort = node.kind === "local" ? share.endpoint.port : share.tunnel?.remotePort;
  if (hookPort !== undefined) {
    const home = (node.kind === "local" ? homedir().replaceAll("\\", "/") : node.home).replace(/\/+$/, "");
    await machineOf(node).makeDirs(`${home}/.lepons`).catch(() => undefined);
    await machineOf(node).overwrite(`${home}/${HOOK_CURL_FILE}`, hookCurlConfig(hookPort, share.endpoint.token)).catch(() => undefined);
    // Codex's SessionStart hook posts through that file too (codexStartFlag names the script).
    const shell = node.kind === "local" && process.platform === "win32" ? "cmd" : "posix";
    await machineOf(node).overwrite(`${home}/${shell === "cmd" ? CODEX_START_CMD : CODEX_START_SH}`, codexStartScript(shell)).catch(() => undefined);
  }
  if (!registered.ok) registrationErrors.set(nodeId, registered.detail);
  else if (tokenFailed) registrationErrors.set(nodeId, t("err.registerFailed"));
  else registrationErrors.delete(nodeId);
}

/**
 * Puts the key this app connects with into the node's authorized_keys, signed
 * in once with the operator's password -- the paste the guide otherwise asks
 * for. The password is used for this one connection and kept nowhere; every
 * connection after it is the key's. On success, what the install printed (a
 * chmod it could not do), for when the key is refused after all, and the
 * session still open (the caller ends it), for repairKey to ask why.
 */
async function authorizeWithPassword(
  node: Extract<NodeConfig, { kind: "ssh" }>,
  password: string,
): Promise<{ ok: true; output: string; session: Client; line: string } | { ok: false; error: string; needsPassword?: true }> {
  const options = sshOptions(node);
  if (options.auth.kind !== "privateKey") return { ok: false, error: t("auth.noKeyFile") };
  const line = publicKeyLine(Buffer.from(options.auth.privateKey), options.auth.passphrase);
  if (line === undefined) return { ok: false, error: t("err.keyInvalid") };
  // At whichever of its addresses answers: the key is not there yet at any of them. Not the 3 s a
  // sleeping PC gets: PAM checking a password (LDAP, a delay after a typo) can take longer.
  const auth = { kind: "password" as const, password };
  const signedIn = await connect({ ...options, auth, alternates: options.alternates?.map((address) => ({ ...address, auth })), readyTimeoutMs: 15_000 });
  if (!signedIn.ok) return { ok: false, ...authError({ stage: "signIn", reason: signedIn.reason, methods: signedIn.methods, secondFactor: signedIn.secondFactor }, signedIn.detail, options.host, options.port) };
  const session = signedIn.connection.client;
  const ran = await execStatus(session, authorizeKeyScript(line), 30_000, undefined, true);
  if (ran.code !== 0) {
    session.end();
    return { ok: false, ...authError({ stage: "install", output: ran.output }, "", options.host, options.port) };
  }
  return { ok: true, output: ran.output, session, line };
}

/** A cause in words. */
const causeText = (cause: Cause) =>
  t(`keyFix.cause.${cause.kind}`, {
    ...("path" in cause ? { path: cause.path } : {}),
    ...("file" in cause ? { path: cause.file } : {}),
    ...("directive" in cause ? { directive: cause.directive } : {}),
    ...("version" in cause ? { version: cause.version } : {}),
  });

/**
 * The key went in with the password and sshd still refuses it: why, asked of
 * that same session (diagnose.ts), and fixed. The person's own files at once,
 * then the key again; root's only after they see the commands, sudo given the
 * same password on stdin; each change to the whole server (a setting, an
 * SELinux boolean, a root-owned key file) only with its own box ticked.
 * sudo refusing the password or the account stops there and offers the
 * commands in a terminal here, to finish by hand. Then the key again. What it
 * fixed, or what is left in words ("" when nothing was found to name).
 */
async function repairKey(
  window: BrowserWindow,
  session: Client,
  password: string,
  line: string,
  at: { username: string; host: string; port: number },
  tryKey: () => Promise<CapabilityResult>,
): Promise<{ probe?: CapabilityResult; fixed: Cause[]; left: string }> {
  const diagnose = async () => parseDiagnosis((await execStatus(session, inSh([diagnoseScript(line)]), 30_000, undefined, true)).output);
  const found = await diagnose();
  const { fixes } = planFixes(found, line);
  const fixed: Cause[] = [];
  const own = fixes.filter((fix) => !fix.sudo);
  let probe: CapabilityResult | undefined;
  if (own.length > 0) {
    await execStatus(session, inSh(own.map((fix) => fix.command)), 30_000, undefined, true);
    fixed.push(...own.map((fix) => fix.cause));
    probe = await tryKey();
    if (probe.ok) return { probe, fixed, left: "" };
  }
  const asRoot = fixes.filter((fix) => fix.sudo);
  let failure = "";
  if (asRoot.length > 0) {
    const typeIn = (chosen: Fix[]) => {
      if (!window.isDestroyed()) window.webContents.send(channels.powerAction, "terminal", terminalFixLine(chosen.map((fix) => fix.command), at));
    };
    // The person's own files under the one button; each change to the whole server behind its own unticked box.
    const server = asRoot.filter((fix) => fix.server);
    const detail = [
      t("keyFix.sudoDetail"),
      ...asRoot.map((fix) => `\n• ${causeText(fix.cause)}${fix.server ? ` ${t("keyFix.serverOnly")}` : ""}\n  ${fix.command}`),
    ].join("\n");
    // The password and its session wait only so long: unanswered, the question closes as cancel.
    const { response, checked = [] } = await appDialog(window, {
      type: "question",
      message: t("keyFix.sudoAsk"),
      detail,
      buttons: [t("keyFix.fix"), t("keyFix.terminal"), t("common.cancel")],
      defaultId: 0,
      cancelId: 2,
      ...(server.length > 0 ? { checkboxes: server.map((fix) => t(fix.restart ? "keyFix.serverRestart" : "keyFix.server", { what: causeText(fix.cause) })) } : {}),
    }, AbortSignal.timeout(5 * 60_000));
    const chosen = asRoot.filter((fix) => !fix.server || checked[server.indexOf(fix)] === true);
    if (response === 1 && chosen.length > 0) typeIn(chosen);
    if (response === 0 && chosen.length > 0) {
      const run = sudoRun(chosen.map((fix) => fix.command), password);
      const ran = await execStatus(session, run.command, 120_000, run.stdin, true);
      const verdict = sudoVerdict(ran.code, ran.output);
      // A failure may still have done it (a Mac: the config changed, no systemctl to restart, launchd reads it anew): the key again.
      if (verdict === "ok" || verdict === "failed") {
        if (verdict === "ok") fixed.push(...chosen.map((fix) => fix.cause));
        else {
          const lines = ran.output.split("\n").map((text) => text.trim()).filter((text) => text !== "");
          failure = lines.includes(restartRestored) ? t("keyFix.restartRestored") : lines.find((text) => text.startsWith("lepons:")) ?? lines[0] ?? "";
        }
        // sshd restarted under this session: it must still take commands, or what is left cannot be asked.
        if (chosen.some((fix) => fix.restart) && (await execStatus(session, "true", 10_000, undefined, true).catch(() => ({ code: -1 }))).code !== 0) {
          failure = [failure, t("keyFix.sessionLost")].filter(Boolean).join("\n");
        }
        probe = await tryKey();
      } else {
        const again = await appDialog(window, {
          type: "warning",
          message: t(verdict === "password" ? "keyFix.sudoPassword" : "keyFix.sudoDenied"),
          detail: t("keyFix.terminalDetail"),
          buttons: [t("keyFix.terminal"), t("common.close")],
          defaultId: 0,
          cancelId: 1,
        }, AbortSignal.timeout(5 * 60_000));
        if (again.response === 0) typeIn(chosen);
      }
    }
  }
  if (probe?.ok) return { probe, fixed, left: "" };
  // What is left, asked again: fixed or not, declined, or never ours to change.
  const left = (await diagnose()).causes;
  if (left.length === 0 && failure === "") return { ...(probe ? { probe } : {}), fixed, left: "" };
  return {
    ...(probe ? { probe } : {}),
    fixed,
    left: [t("keyFix.still"), ...left.map((cause) => `• ${causeText(cause)}`), ...(failure ? [`(${failure})`] : [])].join("\n"),
  };
}

/** An AuthStep's message, or a connection failure's when it is one. */
function authError(step: AuthStep, detail: string, host: string, port: number): { error: string; needsPassword?: true } {
  const advice = authAdvice(step);
  const error =
    advice.key === undefined ? connectHint("reason" in step ? step.reason : "unreachable", detail, host, port)
    : advice.detail ? `${t(advice.key)}\n(${advice.detail})`
    : t(advice.key);
  return advice.askPassword ? { error, needsPassword: true } : { error };
}

function closeBridgeFor(nodeId: string): void {
  const open = bridges.get(nodeId);
  if (!open) return;
  open.tunnel?.close();
  void open.bridge.close();
  bridges.delete(nodeId);
}

/**
 * Keeps a node's tools in step with its connection: a node that is sharing
 * and has been granted something gets this machine's agent tools, published
 * on its own loopback through a tunnel and registered there. Everything
 * else -- no share, nothing granted -- gets none.
 *
 * One switch, not two: an edge on the map means the two machines work
 * together, and a peer that may read the code but not touch it turned out
 * to be a distinction the operator had to maintain by hand for no gain.
 */
/**
 * One sync at a time per node. Two at once -- a share opening while a second
 * line is drawn -- both saw no bridge yet and each started one: the second
 * fell back to a random port, took the registration with it, and the first
 * stayed up with nothing ever closing it.
 */
const bridgeSyncs = new Map<string, Promise<void>>();
function syncBridge(nodeId: string): Promise<void> {
  const next = (bridgeSyncs.get(nodeId) ?? Promise.resolve()).then(() => syncBridgeNow(nodeId)).catch(() => undefined);
  bridgeSyncs.set(nodeId, next);
  return next;
}

async function syncBridgeNow(nodeId: string): Promise<void> {
  const node = nodes.list().find((candidate) => candidate.id === nodeId);
  // Only Claude takes the tools bridge, so a PC whose Claude was unticked on
  // the map gets none: left up, that Claude kept this machine's Bash after
  // the switch said lepons was taken off it.
  // Another PC only: nothing ever registered a bridge for this one's own
  // agents, so it was a `claude mcp serve` child with no one to serve.
  const wanted = node?.kind === "ssh" && shares.has(nodeId) && grants.for(nodeId).size > 0 &&
    mcpAgents.for(nodeId, node.agent).some((kind) => toolsBridgeAgents.includes(kind));
  if (!wanted) {
    // Taken off the PC as well, while it can still be reached: a registration
    // left there names a stable port and bearer token, so another account on
    // that PC could bind the port and collect the token.
    const reachable = bridges.has(nodeId) || shares.has(nodeId);
    closeBridgeFor(nodeId);
    if (node?.kind === "ssh" && reachable) await registerMcp(node, "lepons-tools", "", "", []);
    return;
  }
  if (bridges.has(nodeId)) return;

  const local = nodes.list().find((candidate) => candidate.kind === "local");
  const command = local ? agentSpec(local.agent).mcpServeCommand : [];
  // Codex cannot serve its own tools, so such a machine lends nothing.
  if (!local || command.length === 0) return;

  // A persisted token, for the same reason as the persisted port: the node
  // keeps the header it was registered with, so a token minted fresh each
  // launch turns a registration we deliberately left alone into a 401.
  const bridge = await startRepoBridge(
    {
      command: command[0]!,
      args: command.slice(1),
      cwd: local.home || homedir(),
    },
    { token: tokens.for(`${nodeId}#tools`) },
  );

  let tunnel: Tunnel | undefined;
  try {
    // Its own stable port, for the same reason the share has one: the node
    // keeps a registration far longer than this process lives, so a port that
    // differs each launch is a registration that is wrong from the second one
    // onwards. Hashed apart from the share's so the two never ask for the same.
    const opened = await openReverseTunnel(
      sshOptions(node),
      bridge.port,
      preferredSharePort(`${nodeId}#tools`),
      // Dropped rather than reopened here: the bridge follows the share, and
      // whoever reopens that calls syncBridge on the way through.
      () => closeBridgeFor(nodeId),
    );
    if (!opened.ok) throw new Error(opened.detail);
    tunnel = opened.tunnel;
    // A second server beside the cockpit's own, named apart from it.
    const registered = await registerMcp(node, "lepons-tools", `http://127.0.0.1:${opened.tunnel.remotePort}/`, bridge.token, toolsBridgeAgents);
    // The share may have been stopped while this was being built; closeShare
    // could not see a bridge that was not recorded yet.
    if (!registered.ok || !shares.has(nodeId)) throw new Error(registered.detail);
  } catch {
    // Nothing on that node can reach these tools now -- and a throw (a key
    // that stopped resolving, say) left the started child running unseen.
    tunnel?.close();
    await bridge.close();
    return;
  }
  bridges.set(nodeId, { bridge, ...(tunnel ? { tunnel } : {}) });
}

/** Cross-machine handoffs this cockpit has brokered, newest last. */
const delegations: DelegationInfo[] = [];

/**
 * Runs one task-scoped agent on the machine that owns the repository, in
 * that repository, and returns what it printed.
 *
 * Headless rather than typed into whatever session happens to be
 * open: a delegated task is its own unit of work, so it gets its own agent
 * -- no interactive session to hijack, none required to exist. The prompt
 * goes over stdin locally to sidestep cmd.exe quoting entirely.
 */
async function runDelegated(node: NodeConfig, repoPath: string, instructions: string): Promise<string> {
  return machineOf(node).delegate(node.agent, repoPath, instructions, { ...sanitizedRunEnv(), ...sessionEnvFor(node), ...await delegateAccountEnv(node) });
}

/**
 * A bot's look-around: one read-only run of its AI in its folder (agent/bot-collab.ts LOOK_TEXT), and what it printed.
 * LOOK_TEXT comes first: owner.ts reads a preamble only at a record's start, so this run's record is not the bot's chat;
 * the preamble after it still tells the run the bot's role. No approval: the run can change nothing.
 */
async function runLook(bot: Bot, command: string): Promise<string> {
  const owner = nodes.list().find((node) => node.id === bot.nodeId);
  if (!owner) throw new Error("no_folder: the bot's PC is no longer in Lepons");
  const node = { ...owner, agent: bot.executor };
  // A model with no key (bots.json edited by hand) is a key gone: never run on the subscription.
  const onKey = bot.executor === "claude" && bot.model !== undefined
    ? bot.account === undefined ? "nokey" : await lookOnKey(node, bot.account, bot.model, command) : undefined;
  if (typeof onKey === "string") throw new Error(`look_on_key: ${onKey}`);
  const env: NodeJS.ProcessEnv = { ...sanitizedRunEnv(), ...sessionEnvFor(node), ...onKey?.env ?? await delegateAccountEnv(node, bot.account) };
  // As a key bot's session (clearEnvKeys): what Claude ranks above the apiKeyHelper is not inherited.
  if (onKey) for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete env[name];
  return runReadOnly(bot.executor, bot.folder, `${LOOK_TEXT} ${botPreamble(bot)}`, onKey?.command ?? command, machineOf(node).connection(), env);
}

/**
 * A look-around of a bot on an Anthropic key: its model, and its key by the apiKeyHelper, as its sessions run
 * (launchLine). Here the helper's settings file (cmd would expand an inline %VAR% onto the line); on another PC the
 * settings inline, with the key read from its one-use file into the run's own environment, never onto the line.
 */
async function lookOnKey(node: NodeConfig, id: string, model: string, command: string): Promise<{ command: string; env: Record<string, string> } | "badmodel" | "nokey" | "unreachable"> {
  if (!validModel(model)) return "badmodel";
  if (!llmHost) return "unreachable";
  const keyed = await llmHost.secretLaunch(node, id, API_KEY_ENV);
  if (typeof keyed === "string") return keyed;
  const line = `${command} --model ${model} --settings`;
  if (node.kind === "local") {
    const shell = process.platform === "win32" ? "cmd" : "posix";
    const file = join(app.getPath("userData"), "claude-key-helper.json");
    writeFileSync(file, withApiKeyHelper("{}", shell));
    return { command: `${line} ${shell === "cmd" ? `"${file}"` : posixQuote(file)}`, env: keyed.env };
  }
  if (keyed.keyFile === undefined) return "unreachable";
  const file = posixQuote(keyed.keyFile);
  return {
    command: `{ ${clearEnvKeys("posix")}${API_KEY_ENV}="$(cat ${file} 2>/dev/null; rm -f ${file})" ${line} ${posixQuote(withApiKeyHelper("{}", node.windows ? "cmd" : "posix"))}; }`,
    env: {},
  };
}

/**
 * A delegated Claude run here goes on the first account not at its limit, as a new session would; a bot's on its own (`own`).
 * ponytail: a token here only; a run on another PC, or a login of its own, uses that PC's own login.
 */
async function delegateAccountEnv(node: NodeConfig, own?: string): Promise<Record<string, string>> {
  if (node.kind !== "local" || node.agent !== "claude" || !llmHost) return {};
  const accounts = llmHost.accounts("claude");
  const id = startAccount(accounts.order, await spentAccounts?.("claude") ?? spentNow(accounts.spent, Date.now()), own);
  if (id === DEFAULT_LOGIN || isLoginAccount(id)) return {};
  const launch = await llmHost.secretLaunch(node, id, CLAUDE_TOKEN_ENV);
  return typeof launch === "string" ? {} : { ...launch.env, [ACCOUNT_TAG_ENV]: id };
}

/**
 * The question for a task another machine hands over, in the app window like
 * every other one; undefined without a window, which then counts as no answer.
 */
function askToDelegate(source: string, target: NodeConfig, folder: string, instructions: string): ((signal: AbortSignal) => Promise<number>) | undefined {
  const window = mainWindow;
  if (!window || window.isDestroyed()) return undefined;
  const buttons: string[] = [];
  buttons[REFUSE] = t("delegate.askRefuse");
  buttons[ONCE] = t("delegate.askOnce");
  buttons[ALWAYS] = t("delegate.askAlways", { source });
  return (signal) => appDialog(window, {
    type: "warning",
    message: t("delegate.askTitle", { source }),
    detail: t("delegate.askDetail", { target: machineLabel(target), folder, instructions: instructionsPreview(instructions) }),
    buttons,
    defaultId: REFUSE,
    cancelId: REFUSE,
  }, signal).then(({ response }) => response);
}

/** A session's PC and folder name, as the drive questions and the desktop bar give them. */
function driveFolder(key: string): { node: NodeConfig | undefined; folder: string } {
  const [nodeId, repoId] = key.split("::");
  const node = nodes.list().find((candidate) => candidate.id === nodeId);
  return { node, folder: repoOf(node, repoId)?.label ?? repoId ?? key };
}

/**
 * The question before an AI session first drives the pane browser or this PC's desktop: who asks (the AI, its folder, its PC).
 * The gate asks once per kind and session and aborts `signal` on stop, session end and timeout.
 */
function askToDrive(kind: DriveKind, key: string): ((signal: AbortSignal) => Promise<number>) | undefined {
  const window = mainWindow;
  if (!window || window.isDestroyed()) return undefined;
  const { node, folder } = driveFolder(key);
  const nodeId = key.split("::")[0];
  const buttons: string[] = [];
  buttons[REFUSE] = t("drive.refuse");
  buttons[ONCE] = t("drive.once");
  buttons[ALWAYS] = t("drive.always");
  return (signal) => appDialog(window, {
    type: "warning",
    message: kind === "desktop"
      ? t("desktop.askTitle", { folder, agent: driverLabel(key) })
      : t("drive.askTitle", { pc: node ? machineLabel(node) : nodeId ?? key, folder, agent: driverLabel(key) }),
    detail: t(kind === "desktop" ? "desktop.askDetail" : "drive.askDetail"),
    buttons,
    defaultId: REFUSE,
    cancelId: REFUSE,
  }, signal).then(({ response }) => response);
}

/** The AI a session runs, as the drive band and question name it. */
function driverLabel(key: string): string {
  const executor = sessionExecutor.get(key) ?? nodes.list().find((node) => node.id === key.split("::")[0])?.agent;
  // A plain terminal may run any AI: named as such.
  return executor === undefined || executor === "shell" ? "AI" : agentSpec(executor).label;
}

/**
 * The question for a new or edited schedule. Asked every time, however
 * trusted the machine asking: a schedule runs unattended for as long as it
 * exists, so there is no "always", and nothing reaches the PC without this yes.
 */
function askToSchedule(source: string, target: NodeConfig, folder: string, input: ScheduleInput, agent: string): (() => Promise<number>) | undefined {
  const window = mainWindow;
  if (!window || window.isDestroyed()) return undefined;
  const buttons: string[] = [];
  buttons[REFUSE] = t("delegate.askRefuse");
  buttons[ONCE] = t("schedule.askAllow");
  return () => appDialog(window, {
    type: "warning",
    message: t("schedule.askTitle", { source }),
    detail: t("schedule.askDetail", {
      target: machineLabel(target),
      folder,
      when: describeWhen(input.when),
      agent,
      // Whole, never cut: this is what will run unattended (saveSchedule holds them to what a dialog can show).
      instructions: input.instructions.trim(),
      precheck: input.precheck === undefined ? "" : t("schedule.askPrecheck", { command: input.precheck.trim() }),
    }),
    buttons,
    defaultId: REFUSE,
    cancelId: REFUSE,
  }).then(({ response }) => response);
}

/** The question for one new or reworded bot job: that job alone, whole, never the whole bot's approval. REFUSE by default. */
async function askToJob(bot: Bot, job: BotJob): Promise<"allowed" | "refused"> {
  const window = mainWindow;
  const node = nodes.list().find((each) => each.id === bot.nodeId);
  if (!window || window.isDestroyed() || !node) return "refused";
  const buttons: string[] = [];
  buttons[REFUSE] = t("delegate.askRefuse");
  buttons[ONCE] = t("bot.jobAskAllow");
  // Without asking only when the permit for scheduled runs is auto: Claude has its own for them, the others one.
  const unattended = (bot.executor === "claude" ? bot.permit.scheduled : bot.permit.chat) === "auto";
  const ask = () => appDialog(window, {
    type: "warning",
    message: t("bot.jobAskTitle", { bot: bot.name }),
    detail: t(unattended ? "bot.jobAskDetailAuto" : "bot.jobAskDetailAsk", { target: machineLabel(node), folder: bot.folder, when: describeWhen(job.when), instructions: job.instructions }),
    buttons,
    defaultId: REFUSE,
    cancelId: REFUSE,
  }).then(({ response }) => response);
  return (await approveDelegation(false, ask, () => {})) === "allowed" ? "allowed" : "refused";
}

/** An account's name as 설정 → AI 계정 shows it: the one given, a token's key name, else what kind it is. */
const accountShownName = (agent: AccountAgent, id: string): string =>
  llmHost?.accountName(agent, id) ?? (id === DEFAULT_LOGIN ? t("accounts.default") : isLoginAccount(id) ? t("accounts.login") : id);
/** The question's lines for a bot's handle, 내 LLM, account, permits and chief move. */
const settingLines = (bot: Bot): string[] =>
  settingNotes(bot, llmHost?.llms().find((llm) => llm.id === bot.llmId)?.name, bot.chief ? bots.list().find((other) => other.chief && other.id !== bot.id) : undefined,
    bot.account === undefined || !isAccountAgent(bot.executor) ? undefined : `${accountShownName(bot.executor, bot.account)}${bot.model !== undefined ? ` · ${bot.model}` : ""}`);

/**
 * The question for a new or edited bot, asked every time like a schedule's:
 * a bot edits files unattended. A plain session open in the same folder only
 * adds a line, since two AIs in one folder can step on each other.
 */
function askToBot(source: string, bot: Bot, plainOpen: boolean, existing: string | undefined, note = ""): (() => Promise<number>) | undefined {
  const window = mainWindow;
  if (!window || window.isDestroyed()) return undefined;
  const target = nodes.list().find((node) => node.id === bot.nodeId);
  const buttons: string[] = [];
  buttons[REFUSE] = t("delegate.askRefuse");
  const editing = bots.get(bot.id) !== undefined;
  buttons[ONCE] = t(editing ? "bot.askEditAllow" : "bot.askAllow");
  return () => appDialog(window, {
    type: "warning",
    message: t(editing ? "bot.askEditTitle" : "bot.askTitle", { source }),
    detail: t("bot.askDetail", {
      name: bot.name,
      target: target ? machineLabel(target) : bot.nodeId,
      folder: bot.folder,
      agent: agentSpec(bot.executor).label,
      // Whole, never cut: this is what will run unattended (saveBot holds them to what a dialog can show).
      role: bot.role.trim(),
      jobs: bot.jobs.length === 0 ? t("bot.askNoJobs") : bot.jobs.map((job) => t("bot.askJob", { when: describeWhen(job.when), instructions: job.instructions.trim() })).join("\n"),
      plain: settingLines(bot).map((line) => `\n\n${line}`).join("") + (plainOpen ? t("bot.askPlain") : "") + (bot.linked?.length ? t("bot.askLinked", { jobs: bot.linked.map(osJobName).join(", ") }) : "") +
        driveNotes(bot).map((line) => `\n\n${line}`).join("") + (existing === undefined ? "" : t("bot.askExisting", { text: existing })) + note,
    }),
    buttons,
    defaultId: REFUSE,
    cancelId: REFUSE,
  }).then(({ response }) => response);
}

/** The question before a button on an existing job does anything: what it does and the exact command or line. */
function osJobApprover(node: NodeConfig): OsJobApprove {
  return async (action, job, detail) => {
    const window = mainWindow;
    const buttons: string[] = [];
    buttons[REFUSE] = t("delegate.askRefuse");
    buttons[ONCE] = t("osjob.askAllow");
    const ask = !window || window.isDestroyed() ? undefined : () => appDialog(window, {
      type: "warning",
      message: t("osjob.askTitle", { target: machineLabel(node) }),
      // kickstart -k stops a running job first, which for one that stays up is a restart.
      detail: t("osjob.askDetail", { action: t(`osjob.action.${action}`), label: job.label, detail }) + (action === "run" && job.resident ? `\n\n${t("osjob.askRestart")}` : ""),
      buttons,
      defaultId: REFUSE,
      cancelId: REFUSE,
    }).then(({ response }) => response);
    return (await approveDelegation(false, ask, () => {})) === "allowed";
  };
}

/** The bot question in the app window. `note`: more lines at its end (an imported bot's memory). */
const askBotHere = (source: string, note?: string): BotDeps["approve"] => (bot, existing) =>
  approveDelegation(false, askToBot(source, bot, sessions.get(sessionKey(bot.nodeId, bot.repoId))?.state.kind === "ready", existing, note), () => {});

/** An AI's create_bot or update_bot in the approval dialog, with askToBot's extra lines as notes. */
const askBotInDialog = (source: string) => approveInDialog(approvals.ask, (bot, existing) => {
  const target = nodes.list().find((node) => node.id === bot.nodeId);
  const plainOpen = sessions.get(sessionKey(bot.nodeId, bot.repoId))?.state.kind === "ready";
  const notes = [
    ...settingLines(bot),
    ...(plainOpen ? [t("bot.askPlain")] : []),
    ...(bot.linked?.length ? [t("bot.askLinked", { jobs: bot.linked.map(osJobName).join(", ") })] : []),
    ...(existing === undefined ? [] : [t("bot.askExisting", { text: existing })]),
  ];
  const editing = bots.get(bot.id) !== undefined;
  // A new bot's jobs may be made as schedules instead; an edit stays a bot.
  return { source, machine: target ? machineLabel(target) : bot.nodeId, editing, notes: notes.map((line) => line.trim()), canSchedule: !editing && bot.jobs.length > 0 };
});

/**
 * Whether each PC has a Claude or Codex login, for 내 LLM bots. A login made inside Lepons (설정 → AI 계정) counts too,
 * for this PC only: the files of one on another PC are not read from here.
 */
const loginCache = new LoginCache(async (nodeId) => {
  const node = nodes.list().find((each) => each.id === nodeId);
  // A PC that is gone is not known to lack a login.
  if (!node) return [{ kind: "claude", unknown: true }];
  const asked = await machineOf(node).agentAccounts();
  // On this PC a --version that timed out reads as not installed: where the binary exists it is unknown instead.
  const accounts = node.kind === "local" ? await bareButInstalledIsUnknown(asked, (kind) => new Promise((done) =>
    execFile(process.platform === "win32" ? "where" : "which", [agents[kind].versionCommand.split(" ")[0]!], { windowsHide: true, timeout: 3000 }, (error) => done(!error)))) : asked;
  const own = node.kind === "local" ? (["claude", "codex"] as const).filter((agent) => llmHost?.hasSignedInLogin(agent)) : [];
  return [...accounts, ...own.map((kind): AgentAccount => ({ kind, signedIn: true }))];
});

/**
 * saveBot with this PC's store, machines and dialog; `approve` stands in for the question when it was already asked.
 * `ready`: an AI's request also needs the PC to answer and the AI to be there (the settings form saves as it did).
 */
function saveBotHere(source: string, input: BotInput, editing?: string, approve = askBotHere(source), ready?: BotDeps["ready"]) {
  return saveBot({
    ...(ready ? { ready } : {}),
    store: bots,
    machine: (nodeId) => {
      const node = nodes.list().find((each) => each.id === nodeId);
      return node ? machineOf(node) : undefined;
    },
    watched: (nodeId) => nodes.list().some((each) => each.id === nodeId && (each.kind === "local" || each.useTmux === true)),
    llmIds: () => llmHost?.llms().map((l) => l.id) ?? [],
    accountIds: (agent) => llmHost?.accounts(agent).order ?? [],
    anthropicKeys: () => llmHost?.keyIds("anthropic") ?? [],
    subscription: (bot) => loginCache.check(bot.nodeId),
    approve,
  }, input, editing);
}

/** The default 총괄 being made: a second call meanwhile makes none. */
let chiefMaking: Promise<unknown> | undefined;
/** The default 총괄, made with no question from the first start; never while some bot is 총괄. */
function ensureDefaultChief(): void {
  const local = nodes.list().find((each) => each.kind === "local");
  // An install from before the rename: the default one the person never renamed becomes 리더.
  const rename = chiefMaking ? undefined : leaderRename(bots.list());
  if (rename) {
    chiefMaking = saveBotHere(local ? machineLabel(local) : hostname(), rename.input, rename.id, async () => "allowed").finally(() => { chiefMaking = undefined; });
    return;
  }
  const input = chiefMaking ? undefined : defaultChiefInput(local ?? { id: localNodeId, agent: "claude" }, folderPath(join(app.getPath("userData"), "chief")), bots.list());
  if (!input) return;
  // A first start has no entry for this PC until a folder is added: saved now as the folder pickers make it; the save's
  // onChange comes back here with it.
  if (!local) return void nodes.save({ kind: "local", id: localNodeId, label: t("machine.thisComputer"), agent: "claude", home: homedir().replaceAll("\\", "/"), repos: [] });
  try { mkdirSync(input.folder, { recursive: true }); } catch { return; }
  chiefMaking = saveBotHere(machineLabel(local), input, undefined, async () => "allowed").finally(() => { chiefMaking = undefined; });
}

/** Helpers being made, by folder: two calls at once get one helper. `ask`: whether that one may ask on this PC. */
const helpersMaking = new Map<string, { ask: boolean; making: Promise<{ ok: true; bot: Bot } | { ok: false; error: string }> }>();
/**
 * The folder's hidden 만들기 도우미, made on first call through saveBot with no question: it is Lepons' own and has no
 * jobs. A profile file already there (an old bot's) is shown first; with `ask` false (the phone's, which must not wait on
 * this PC's window) it is refused as `helper_file` instead, and so is one that finds an asking call under way. A call
 * that asks and joins one that may not can get `helper_file` back: the PC's caller asks again. The bots it makes still
 * go through create_bot, each with its own approval.
 */
function ensureHelper(nodeId: string, repoId: string, ask = true): Promise<{ ok: true; bot: Bot } | { ok: false; error: string }> {
  const found = findHelper(bots.list(), nodeId, repoId);
  if (found) return Promise.resolve({ ok: true, bot: found });
  const node = nodes.list().find((each) => each.id === nodeId);
  const repo = node?.repos.find((each) => each.id === repoId);
  if (!node || !repo) return Promise.resolve({ ok: false, error: "unknown_repo" });
  const key = sessionKey(nodeId, repoId);
  const under = helpersMaking.get(key);
  if (under && under.ask && !ask) return Promise.resolve({ ok: false, error: "helper_file" });
  if (under) return under.making;
  const making = saveBotHere(t("bot.helperName"), helperInput(node, repo, bots.list()), undefined,
    (bot, existing) => existing === undefined ? Promise.resolve("allowed" as const) : ask ? askBotHere(t("bot.helperName"))(bot, existing) : Promise.resolve("refused" as const))
    .then((made) => (!ask && !made.ok && made.error.startsWith("refused") ? { ok: false as const, error: "helper_file" } : made))
    .finally(() => helpersMaking.delete(key));
  helpersMaking.set(key, { ask, making });
  return making;
}

/**
 * A project folder a node's agent may schedule in: one on its own machine --
 * by id or by path, as list_repos leaves its own folders out -- or one shared
 * to it.
 */
function schedulableFolder(fromNodeId: string, repo: string): { owner: NodeConfig; folder: string } | undefined {
  const bare = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
  const candidate = candidateRepos().find((entry) => entry.kind === "folder" &&
    (entry.wireId === repo || (entry.ownerNodeId === fromNodeId && bare(entry.root) === bare(repo))));
  if (!candidate || (candidate.ownerNodeId !== fromNodeId && !grants.for(fromNodeId).has(candidate.wireId))) return undefined;
  const owner = nodes.list().find((node) => node.id === candidate.ownerNodeId);
  return owner ? { owner, folder: candidate.root } : undefined;
}

/** What a schedule is made or edited from: schedule_task's arguments, or the settings form's. */
interface ScheduleInput {
  when: When;
  cron: string;
  instructions: string;
  precheck?: string;
  name?: string;
  executor?: AgentKind;
  /** The key of the bot that asked; its runs count as that bot. An edit keeps the one the schedule had. */
  owner?: string;
}

type Outcome = { ok: true } | { ok: false; error: string };

/**
 * Schedule changes per PC, one after another: crontab is read, changed and
 * written whole, and two at once would lose one's line. Task Scheduler too, for
 * the same order. The question is asked before a change joins the line.
 */
const scheduleQueues = new Map<string, Promise<unknown>>();
function onMachine<T>(nodeId: string, work: () => Promise<T>): Promise<T> {
  const next = (scheduleQueues.get(nodeId) ?? Promise.resolve()).then(work);
  scheduleQueues.set(nodeId, next.catch(() => undefined));
  return next;
}
const UNKNOWN_HOME = "home_unknown: Lepons has not learned that machine's home folder yet; connect to it once and try again";

/** The PC a schedule made from here is on, with its home. */
function scheduleHost(id: string): { node: NodeConfig; home: string } | { error: string } {
  const record = schedules.get(id);
  const node = record && nodes.list().find((each) => each.id === record.nodeId);
  if (!node) return { error: `unknown_schedule: ${id}` };
  return node.home ? { node, home: node.home } : { error: UNKNOWN_HOME };
}

/** Whether that PC can take a schedule for `executor` now: its home known, it answers, and the AI is there. */
async function scheduleMachineReady(owner: NodeConfig, executor: AgentKind): Promise<Outcome> {
  if (!owner.home) return { ok: false, error: UNKNOWN_HOME };
  return agentReady(machineOf(owner), executor);
}

/** Whether that machine answers and has `executor`'s AI to run. */
async function agentReady(machine: Machine, executor: AgentKind): Promise<Outcome> {
  try {
    const ready = await machine.ready();
    if (!ready.ok) return { ok: false, error: ready.reason };
    // An agent installed while Lepons runs is on this PC's PATH only once it is re-read (Windows).
    await refreshWindowsPath();
    await machine.checkAgent(executor);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  return { ok: true };
}

/**
 * Makes a schedule on the PC that owns the folder, or rewrites `editing` there,
 * once someone at this PC says yes. An edit keeps what the form does not
 * change: its folder, name, agent and a pause.
 */
async function saveSchedule(source: string, owner: NodeConfig, folder: string, input: ScheduleInput, editing?: { id: string; info: ScheduleInfo }, approved = false): Promise<{ ok: true; id: string; detail: string } | { ok: false; error: string }> {
  const problem = scheduleTextProblem(input.instructions, input.precheck);
  if (problem) return { ok: false, error: problem };
  const kept = editing?.info;
  const executor = input.executor ?? (isAgentKind(kept?.executor) ? kept.executor : owner.agent);
  const command = agentSpec(executor).can.delegate;
  if (command === null) {
    return { ok: false, error: `not_delegatable: ${agentSpec(executor).label} takes no scheduled tasks; pass executor ${delegateAgents.join(" or ")}` };
  }
  if (!owner.home) return { ok: false, error: UNKNOWN_HOME };
  const reachable = await scheduleMachineReady(owner, executor);
  if (!reachable.ok) return reachable;
  const machine = machineOf(owner);
  const id = editing?.id ?? `s-${randomUUID().slice(0, 8)}`;
  const asked: { answer: Awaited<ReturnType<typeof approveDelegation>> } = { answer: "unanswered" };
  const installed = await installSchedule(machine, owner.home, {
    id, folder, when: input.when, cron: input.cron, command, instructions: input.instructions, executor,
    name: input.name || kept?.name || input.instructions.trim().split("\n")[0]!.slice(0, 40),
    ...(input.precheck ? { precheck: input.precheck } : {}),
    ...(kept?.paused ? { paused: true } : {}),
    ...((input.owner ?? kept?.owner) ? { owner: (input.owner ?? kept?.owner)! } : {}),
  }, async () => {
    // Already allowed in the approval dialog (an AI's request): not asked twice.
    asked.answer = approved ? "allowed" : await approveDelegation(false, askToSchedule(source, owner, folder, input, agentSpec(executor).label), () => {});
    return asked.answer === "allowed";
  }, (work) => onMachine(owner.id, work));
  if (asked.answer === "refused") return { ok: false, error: `refused: the operator on ${hostname()} said no to this schedule` };
  if (asked.answer === "unanswered") {
    return { ok: false, error: `approval_needed: this schedule needs a yes on ${hostname()} (the Lepons window there), and none came. Ask the operator, then try again.` };
  }
  if (!installed.ok) return installed;
  if (!editing) schedules.set(id, { nodeId: owner.id });
  const signedIn = installed.windowsLogon === "interactive"
    ? " It runs only while someone is signed in to that Windows PC: Windows allows a task that runs while signed out to an elevated administrator only."
    : "";
  return { ok: true, id, detail: `${agentSpec(executor).label} runs it on ${machineLabel(owner)} in ${folder}, by that machine's clock.${signedIn}` };
}

/** Every schedule made from here, read back from its PC; `see` picks which a caller is shown. */
async function scheduleRows(see: (nodeId: string, folder: string | undefined) => boolean = () => true): Promise<ScheduleRow[]> {
  const rows = await Promise.all(schedules.list().map(async ([id, record]): Promise<ScheduleRow | undefined> => {
    const node = nodes.list().find((each) => each.id === record.nodeId);
    const base = { id, nodeId: record.nodeId, machine: node ? machineLabel(node) : record.nodeId };
    // Not machine.ready(): that asks for a locked key's passphrase, for each PC at once.
    const read = node?.home ? await readSchedule(machineOf(node), node.home, id) : undefined;
    if (!read) return see(record.nodeId, undefined) ? { ...base, state: "unreachable" } : undefined;
    const { info } = read;
    if (!info) return see(record.nodeId, undefined) ? { ...base, state: "missing" } : undefined;
    if (!see(record.nodeId, info.folder)) return undefined;
    const when = parseWhen(info.cron);
    return {
      ...base, state: "ok", name: info.name, folder: info.folder, cron: info.cron, when: when.ok ? describeWhen(when.when) : info.cron,
      executor: info.executor, agent: isAgentKind(info.executor) ? agentSpec(info.executor).label : info.executor,
      instructions: read.instructions, precheck: info.precheck ?? "", paused: info.paused === true, tail: read.tail,
      ...(info.windowsLogon === "interactive" ? { signedInOnly: true } : {}),
      ...(read.last ? { last: read.last } : {}),
    };
  }));
  return rows.filter((row) => row !== undefined);
}

async function pauseSchedule(id: string, paused: boolean): Promise<Outcome> {
  const host = scheduleHost(id);
  if ("error" in host) return { ok: false, error: host.error };
  const machine = machineOf(host.node);
  const ready = await machine.ready();
  if (!ready.ok) return { ok: false, error: ready.reason };
  return onMachine(host.node.id, () => setPaused(machine, host.home, id, paused));
}

async function runScheduleHere(id: string): Promise<Outcome> {
  const host = scheduleHost(id);
  if ("error" in host) return { ok: false, error: host.error };
  const machine = machineOf(host.node);
  const ready = await machine.ready();
  if (!ready.ok) return { ok: false, error: ready.reason };
  return onMachine(host.node.id, () => runScheduleNow(machine, host.home, id));
}

async function deleteSchedule(id: string): Promise<{ ok: true; detail: string } | { ok: false; error: string }> {
  const record = schedules.get(id);
  if (!record) return { ok: false, error: `unknown_schedule: ${id}. Try list_schedules.` };
  const node = nodes.list().find((each) => each.id === record.nodeId);
  if (!node) {
    schedules.set(id, undefined);
    return { ok: true, detail: `${id} dropped: its machine is no longer in Lepons, so whatever is left there stays` };
  }
  const home = node.home;
  if (!home) return { ok: false, error: UNKNOWN_HOME };
  const machine = machineOf(node);
  const ready = await machine.ready();
  if (!ready.ok) return { ok: false, error: ready.reason };
  const removed = await onMachine(node.id, () => removeSchedule(machine, home, id));
  if (!removed.ok) return removed;
  schedules.set(id, undefined);
  return { ok: true, detail: `removed: ${id} from ${machineLabel(node)}` };
}

/** Whether a node's agent may see or remove a schedule: one on its own machine, or in a folder shared to it. */
const scheduleVisible = (fromNodeId: string, nodeId: string, folder: string | undefined): boolean =>
  nodeId === fromNodeId || (folder !== undefined && grants.for(fromNodeId).has(wireRepoId(nodeId, folder)));

let reportingRuns = false;
/**
 * Tells the phone of scheduled runs that ended since it last heard: at start
 * and every few minutes while Lepons runs, so a PC that was off reports what
 * happened meanwhile once. A run its precheck called off is not news. The
 * push names the schedule and the PC and says how it ended, never what the AI
 * wrote (phone/push.ts): that is read in the app.
 * ponytail: last.json holds a schedule's latest run only, so of several runs missed while off the phone hears of the last.
 */
async function reportScheduleRuns(): Promise<void> {
  if (reportingRuns) return;
  reportingRuns = true;
  try {
    await Promise.all(schedules.list().map(async ([id, record]) => {
      const node = nodes.list().find((each) => each.id === record.nodeId);
      // Not machine.ready(): that asks for a locked key's passphrase, and a timer must not.
      const read = node?.home ? await readSchedule(machineOf(node), node.home, id) : undefined;
      const last = read?.last;
      const current = schedules.get(id);
      if (!node || !read?.info || !last || !current || last.startedAt === current.reported) return;
      schedules.set(id, { ...current, reported: last.startedAt });
      // A Mac that could not start it is news, with what to do about it (agent/schedule.ts macLauncher).
      const noSession = last.reason === NO_SESSION;
      if (last.skipped && !noSession) return;
      const pc = node.kind === "local" ? undefined : node.name?.trim() || undefined;
      phoneHost?.scheduleRan(id, pushTitle(read.info.name, undefined, pc),
        noSession ? t("schedule.pushNoSession") : last.exitCode === 0 ? t("schedule.pushOk") : t("schedule.pushFailed", { code: last.exitCode }));
    }));
  } finally {
    reportingRuns = false;
  }
}

/** An AI's `llm` (a 내 LLM's id or name) as an id; none or "" gives no id. A given AI other than OpenCode is refused. */
function llmChoice(llm: string | undefined, executor: AgentKind | undefined): { ok: true; id?: string } | { ok: false; error: string } {
  if (!llm) return { ok: true };
  if (executor !== undefined && executor !== "opencode") return { ok: false, error: `llm_needs_opencode: a 내 LLM runs only in OpenCode, not ${executor}` };
  const found = resolveLlm(llmHost?.llms() ?? [], llm);
  return found.ok ? { ok: true, id: found.id } : found;
}

/** Bots messaging each other, their cards and suggestions; made beside the bot scheduler once Lepons has started. */
let botCollab: BotCollab | undefined;
const NOT_READY = { ok: false as const, error: "not_ready: Lepons is still starting" };

/**
 * Starts a separate task with the selected executor on the repository owner.
 */
function delegationHub(fromNodeId: string): DelegationHub {
  return {
    // A bot reaches only bots its PC could see a schedule of: its own PC's, or in a folder shared to it.
    messageBot: async (caller, request) =>
      botCollab ? botCollab.messageBot(caller, request, (bot) => scheduleVisible(fromNodeId, bot.nodeId, bot.folder)) : NOT_READY,
    botOf: (caller) => {
      const bot = bots.list().find((one) => botKey(one) === caller);
      return bot && !bot.helper ? { handle: bot.handle, chief: bot.chief === true } : undefined;
    },
    askYou: async (caller, request) => (botCollab ? botCollab.askYou(caller, request) : NOT_READY),
    suggest: async (caller, request) => (botCollab ? botCollab.suggest(caller, request) : NOT_READY),
    delegate: async (wireId, instructions, executor) => {
      // Its own folders, or those shared to it: every connected PC has an endpoint now, lines or none.
      const candidate = reachableRepo(candidateRepos(), fromNodeId, grants.for(fromNodeId), wireId);
      if (!candidate) return { ok: false, error: `unknown_repo: ${wireId}` };
      if (candidate.kind !== "folder") {
        return { ok: false, error: "not_delegatable: only project folders take delegated work" };
      }
      const owner = nodes.list().find((node) => node.id === candidate.ownerNodeId);
      const repo = owner?.repos.find((entry) => entry.path === candidate.root);
      if (!owner || !repo) return { ok: false, error: `unknown_repo: ${wireId}` };
      const target = { ...owner, agent: executor ?? owner.agent };
      if (agentSpec(target.agent).can.delegate === null) {
        return { ok: false, error: `not_delegatable: ${agentSpec(target.agent).label} takes no delegated tasks; pass executor ${delegateAgents.join(" or ")}` };
      }
      try {
        const machine = machineOf(target);
        const ready = await machine.ready();
        if (!ready.ok) return { ok: false, error: ready.reason };
        await refreshWindowsPath();
        await machine.checkAgent(target.agent);
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      // A task from another machine runs with permission prompts skipped,
      // here or through this PC's keys on a third one: someone at this PC
      // says yes first. This PC's own agents are the operator's and need not.
      const source = nodes.list().find((node) => node.id === fromNodeId);
      if (source?.kind !== "local") {
        const ask = askToDelegate(source ? machineLabel(source) : fromNodeId, owner, repo.path, instructions);
        // 10 minutes: an AI's client keeps a long tool call going in the background, so a late yes still runs the task.
        let release!: () => void;
        const released = new Promise<void>((resolve) => { release = resolve; });
        const asking = delegationsAsking.get(fromNodeId) ?? new Set<() => void>();
        delegationsAsking.set(fromNodeId, asking.add(release));
        const answer = await approveDelegation(delegationTrust.has(fromNodeId), ask, () => {
          delegationTrust.set(fromNodeId, true);
          for (const other of asking) other();
        }, APPROVAL_CEILING_MS, released).finally(() => {
          asking.delete(release);
          if (asking.size === 0 && delegationsAsking.get(fromNodeId) === asking) delegationsAsking.delete(fromNodeId);
        });
        if (answer === "refused") return { ok: false, error: `refused: the operator on ${hostname()} said no to this task` };
        if (answer === "unanswered" && ask) {
          return { ok: false, error: `refused: no one on ${hostname()} answered within ${APPROVAL_CEILING_MS / 60_000} minutes, so the task was not approved. Do not retry it unless the user asks.` };
        }
        if (answer === "unanswered") {
          return { ok: false, error: `approval_needed: this task needs a yes on ${hostname()} (the Lepons window there), and none came. Ask the operator, then try again.` };
        }
      }

      const record: DelegationInfo = {
        id: `d-${randomUUID().slice(0, 8)}`,
        fromNodeId,
        toNodeId: owner.id,
        toRepoId: repo.id,
        instructions,
        executor: target.agent,
        at: Date.now(),
        status: "running",
      };
      delegations.push(record);
      if (delegations.length > 50) delegations.shift();
      // Not awaited: an agent's task can run for many minutes, and the
      // caller polls with check_delegation rather than holding the tool call
      // open for all of it.
      void runDelegated(target, repo.path, instructions).then(
        (output) => {
          record.status = "done";
          record.output = output.trim().slice(-4000);
        },
        (error: unknown) => {
          record.status = "failed";
          record.output = error instanceof Error ? error.message : String(error);
        },
      );
      return { ok: true, id: record.id, detail: `${agentSpec(target.agent).label} is running it on that machine` };
    },
    check: async (id) => {
      const record = delegations.find((entry) => entry.id === id);
      if (!record) return { ok: false, error: `unknown_delegation: ${id}` };
      const owner = nodes.list().find((node) => node.id === record.toNodeId);
      const repo = owner?.repos.find((entry) => entry.id === record.toRepoId);
      if (!owner || !repo) return { ok: false, error: "target_gone: that machine or folder was removed" };
      // A finished task answers itself; only a running one needs the
      // transcript to say what it has been up to so far.
      if (record.status !== "running") {
        return { ok: true, report: `status: ${record.status}\n${record.output ?? ""}` };
      }
      const status = record.status;
      const executor = record.executor ?? owner.agent;
      // parseTranscript reads Claude's format only; anything else reports status.
      if (agentSpec(executor).can.transcript !== "claude") {
        return { ok: true, report: `status: running\nexecutor: ${executor}` };
      }
      const jsonl = await machineOf(owner).record("claude", repo.path);
      if (jsonl === undefined) {
        return { ok: true, report: `status: ${status}\n(no session record readable yet)` };
      }
      const since = record.at - 15000;
      const lines = parseTranscript(jsonl)
        .events.filter((event) => event.at >= since)
        .slice(-15)
        .map((event) =>
          event.kind === "subagent"
            ? `• [subagent] ${event.description}${event.result === undefined ? " (running)" : ` — ${event.result}`}`
            : event.kind === "prompt"
              ? `» ${event.text}`
              : `• ${event.text}`,
        );
      return {
        ok: true,
        report:
          `status: ${status}\n` +
          (lines.length > 0 ? lines.join("\n") : "(no activity recorded since the handoff)"),
      };
    },
    schedule: async (request) => {
      const place = schedulableFolder(fromNodeId, request.repo);
      if (!place) return { ok: false, error: `unknown_repo: ${request.repo} is neither a project folder on this machine nor one shared with it. Try list_repos.` };
      // What cannot run is not put to the person.
      const problem = scheduleTextProblem(request.instructions, request.precheck);
      if (problem) return { ok: false, error: problem };
      const executor = request.executor ?? place.owner.agent;
      if (agentSpec(executor).can.delegate === null) return { ok: false, error: `not_delegatable: ${agentSpec(executor).label} takes no scheduled tasks; pass executor ${delegateAgents.join(" or ")}` };
      const reachable = await scheduleMachineReady(place.owner, executor);
      if (!reachable.ok) return reachable;
      const node = nodes.list().find((each) => each.id === fromNodeId);
      const source = node ? machineLabel(node) : fromNodeId;
      const bare = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "");
      const repo = place.owner.repos.find((each) => bare(each.path) === bare(place.folder));
      const asked: ApprovalRequest = {
        kind: "schedule", source, machine: machineLabel(place.owner), folder: place.folder, agent: agentSpec(executor).label, executor,
        name: request.name ?? request.instructions.trim().split("\n")[0]!.slice(0, 40), when: request.cron, instructions: request.instructions,
        ...(request.precheck === undefined ? {} : { precheck: request.precheck }),
        // A bot lives in one of the owner's folders, where Lepons can tell its AI is running (saveBot's no_tmux);
        // it has no precheck, so a request with one would lose it quietly.
        canBot: repo !== undefined && (place.owner.kind === "local" || place.owner.useTmux === true) && request.precheck === undefined,
      };
      const reply = await approvals.ask(asked);
      if (reply.answer !== "allowed") {
        return { ok: false, error: reply.answer === "refused" ? `refused: the operator on ${hostname()} said no to this schedule`
          : `approval_needed: this schedule needs a yes on ${hostname()} (the Lepons window there), and none came. Ask the operator, then try again.` };
      }
      const note = inEnglish(() => changeNote(changesOf(asked, reply), t));
      if (reply.as === "schedule") {
        // Edited in the dialog: checked again as schedule_task checks it, then saved without a second question.
        const checked = scheduleFromReply(reply);
        if (!checked.ok) return checked;
        const saved = await saveSchedule(source, place.owner, place.folder, {
          when: checked.when, cron: checked.cron, instructions: checked.instructions, executor,
          ...(checked.name ? { name: checked.name } : {}),
          ...(request.precheck === undefined ? {} : { precheck: request.precheck }),
          ...(request.owner === undefined ? {} : { owner: request.owner }),
        }, undefined, true);
        return saved.ok ? { ...saved, cron: checked.cron, detail: note ? `${note}. ${saved.detail}` : saved.detail } : saved;
      }
      if (!repo) return { ok: false, error: "refused: this request cannot become a bot" };
      if (reply.role.trim() === "") return { ok: false, error: "no_role: a bot needs a role" };
      for (const job of reply.jobs) {
        const jobProblem = scheduleTextProblem(job.instructions);
        if (jobProblem) return { ok: false, error: jobProblem };
      }
      // Allowed in the dialog already; a profile file found in the folder was not shown there, so that one still asks.
      const saved = await saveBotHere(source, {
        name: reply.name, nodeId: place.owner.id, repoId: repo.id, folder: place.folder, executor: reply.executor, role: reply.role, fresh: true, jobs: reply.jobs,
      }, undefined, (bot, existing) => existing === undefined ? Promise.resolve("allowed" as const) : askBotHere(source)(bot, existing), agentReady);
      if (!saved.ok) return saved;
      const madeBot = inEnglish(() => t("approval.madeBot", { id: saved.bot.id }));
      return {
        ok: true, id: saved.bot.id, detail: note ? `${madeBot}. ${note}` : madeBot,
        ...(saved.bot.jobs.length === 1 ? { cron: saved.bot.jobs[0]!.cron } : {}),
      };
    },
    schedules: async (repo) => {
      const place = repo === undefined ? undefined : schedulableFolder(fromNodeId, repo);
      if (repo !== undefined && !place) return { ok: false, error: `unknown_repo: ${repo}. Try list_repos.` };
      const rows = await scheduleRows((nodeId, folder) =>
        scheduleVisible(fromNodeId, nodeId, folder) && (!place || (nodeId === place.owner.id && folder === place.folder)));
      if (rows.length === 0) return { ok: true, report: "No schedules." };
      return {
        ok: true,
        report: rows.map((row) => {
          if (row.state !== "ok") return `${row.id}  ${row.machine}  (${row.state === "missing" ? "no longer on that machine" : "that machine could not be read"})`;
          const head = `${row.id}  ${row.name}  [${row.cron}]${row.paused ? " paused" : ""}${row.signedInOnly ? " (runs only while signed in)" : ""}  ${row.agent}  ${row.machine} / ${row.folder}`;
          if (!row.last) return `${head}\n  no run yet`;
          const tail = (row.tail ?? "").trimEnd().split("\n").filter((line) => line !== "").map((line) => `    ${line}`).join("\n");
          return `${head}\n  last run: ${row.last.startedAt} to ${row.last.endedAt}, exit ${row.last.exitCode}` +
            `${row.last.reason === NO_SESSION ? " (not run: no tmux server on that Mac -- connect to it with Lepons once)" : row.last.skipped ? " (skipped: precheck failed)" : ""}` +
            `${tail === "" ? "" : `\n${tail}`}`;
        }).join("\n\n"),
      };
    },
    bot: async (request) => {
      const llm = llmChoice(request.llm, request.executor);
      if (!llm.ok) return llm;
      const place = schedulableFolder(fromNodeId, request.repo);
      const repo = place?.owner.repos.find((each) => each.path.replaceAll("\\", "/").replace(/\/+$/, "") === place.folder.replaceAll("\\", "/").replace(/\/+$/, ""));
      if (!place || !repo) return { ok: false, error: `unknown_repo: ${request.repo} is neither a project folder on this machine nor one shared with it. Try list_repos.` };
      const executor = llm.id ? "opencode" : request.executor ?? place.owner.agent;
      if (agentSpec(executor).can.delegate === null) return { ok: false, error: `not_delegatable: ${agentSpec(executor).label} takes no bots; pass executor ${delegateAgents.join(" or ")}` };
      const node = nodes.list().find((each) => each.id === fromNodeId);
      const source = node ? machineLabel(node) : fromNodeId;
      const dialog = askBotInDialog(source);
      const saved = await saveBotHere(source, {
        name: request.name, nodeId: place.owner.id, repoId: repo.id, folder: place.folder, executor, role: request.role, fresh: request.fresh, jobs: request.jobs,
        ...(request.handle === undefined ? {} : { handle: request.handle }), ...(request.picture === undefined ? {} : { picture: request.picture }),
        ...(request.intro === undefined ? {} : { intro: request.intro }), ...(request.permit === undefined ? {} : { permit: request.permit }),
        ...(request.chief ? { chief: true } : {}), ...(llm.id ? { llmId: llm.id } : {}),
      }, undefined, dialog.approve, agentReady);
      // Allowed as schedules: each made as an allowed schedule_task is, checked again first; no bot, no profile file.
      const instead = dialog.schedules();
      if (instead) {
        const made = await schedulesInstead(instead, (schedule) => saveSchedule(source, place.owner, place.folder, { ...schedule, executor: instead.executor, ...(request.owner === undefined ? {} : { owner: request.owner }) }, undefined, true));
        if (!made.ok) return made;
        const madeSchedules = inEnglish(() => t("approval.madeSchedules", { ids: made.ids.join(", ") }));
        const changed = dialog.note();
        return { ok: true, id: made.ids[0]!, detail: changed ? `${madeSchedules}. ${changed}` : madeSchedules };
      }
      if (!saved.ok) return saved;
      const note = dialog.note();
      const detail = `${agentSpec(saved.bot.executor).label} runs "${saved.bot.name}" on ${machineLabel(place.owner)} in ${place.folder}.`;
      return { ok: true, id: saved.bot.id, detail: note ? `${note}. ${detail}` : detail };
    },
    updateBot: async (request) => {
      const bot = bots.get(request.id);
      if (!bot || !scheduleVisible(fromNodeId, bot.nodeId, bot.folder)) return { ok: false, error: `unknown_bot: ${request.id}. Try list_bots.` };
      if (bot.helper) return { ok: false, error: "helper: the bot-making helper is Lepons' own and cannot be changed" };
      const llm = llmChoice(request.llm, request.executor);
      if (!llm.ok) return llm;
      const executor = llm.id ? "opencode" : request.executor ?? bot.executor;
      if (agentSpec(executor).can.delegate === null) return { ok: false, error: `not_delegatable: ${agentSpec(executor).label} takes no bots; pass executor ${delegateAgents.join(" or ")}` };
      if (request.account && executor !== "claude" && executor !== "codex") return { ok: false, error: "account_needs_agent: only a Claude or Codex bot has an account" };
      const account = request.account === undefined ? undefined
        : resolveAccount((executor === "claude" || executor === "codex") && llmHost ? llmHost.accounts(executor).order.map((id) => ({ id, name: accountShownName(executor, id) })) : [], request.account);
      if (account && !account.ok) return account;
      const node = nodes.list().find((each) => each.id === fromNodeId);
      const source = node ? machineLabel(node) : fromNodeId;
      const { id: _id, jobs, ...rest } = bot;
      const dialog = askBotInDialog(source);
      const saved = await saveBotHere(source, {
        ...rest, executor, name: request.name ?? bot.name, role: request.role ?? bot.role, fresh: request.fresh ?? bot.fresh,
        ...(request.handle === undefined ? {} : { handle: request.handle }), ...(request.picture === undefined ? {} : { picture: request.picture }),
        ...(request.intro === undefined ? {} : { intro: request.intro }), ...(request.permit === undefined ? {} : { permit: request.permit }),
        ...(request.chief === undefined ? {} : { chief: request.chief }),
        // "" clears the 내 LLM: a key given as undefined clears what the bot had.
        ...(request.llm === "" ? { llmId: undefined } : llm.id ? { llmId: llm.id } : {}),
        // "" goes back to the account order: a key given as undefined clears it.
        ...(account ? { account: account.id } : {}),
        // Kept jobs go back in as their cron line, which parseWhen reads as it wrote it.
        jobs: request.jobs ?? jobs.map((job) => ({ id: job.id, when: job.cron, instructions: job.instructions })),
      }, bot.id, dialog.approve, agentReady);
      if (!saved.ok) return saved;
      const note = dialog.note();
      const detail = `${agentSpec(saved.bot.executor).label} runs "${saved.bot.name}" in ${saved.bot.folder}.`;
      return { ok: true, detail: note ? `${note}. ${detail}` : detail };
    },
    bots: async () => ({
      ok: true,
      report: botReport(bots.list().filter((bot) => scheduleVisible(fromNodeId, bot.nodeId, bot.folder)), llmHost?.llms() ?? []),
    }),
    unschedule: async (id) => {
      const record = schedules.get(id);
      // The folder is on its PC; a caller that is not that PC needs a grant to it.
      const info = record && record.nodeId !== fromNodeId ? (await scheduleRows((nodeId) => nodeId === record.nodeId)).find((row) => row.id === id) : undefined;
      if (!record || !scheduleVisible(fromNodeId, record.nodeId, info?.folder)) return { ok: false, error: `unknown_schedule: ${id}. Try list_schedules.` };
      return deleteSchedule(id);
    },
  };
}

/**
 * What one node's agent may see.
 *
 * Rebuilt on each call, so a grant given mid-session takes effect without
 * reopening the tunnel -- and a grant withdrawn mid-session stops working at
 * once, which matters more.
 */
function buildCatalog(consumerNodeId: string): RepoCatalog {
  const collect = (): SharedRepo[] =>
    selectSharedRepos(candidateRepos(), consumerNodeId, grants.for(consumerNodeId));
  return {
    list: collect,
    find: (wireId) => collect().find((repo) => repo.wireId === wireId),
  };
}

function shareStatusOf(nodeId: string): ShareStatus {
  const share = shares.get(nodeId);
  const outage = shareOutages.get(nodeId);
  if (!share) {
    // Shown only with a session connected there; see hasReadySession.
    return outage && hasReadySession(nodeId)
      ? { enabled: false, outage: { attempts: outage.attempts, ...(outage.reason ? { reason: outage.reason } : {}) } }
      : { enabled: false };
  }
  const node = nodes.list().find((candidate) => candidate.id === nodeId);
  // A local node reads the endpoint directly; a remote one reaches it through
  // the port the tunnel published on its own loopback.
  const port = share.tunnel?.remotePort ?? share.endpoint.port;
  // Shown as the share's failure only where lines are drawn: a PC with none was never asked to share. Kept in
  // registrationErrors all the same, so drawing a line retries it.
  const error = grants.for(nodeId).size > 0 ? registrationErrors.get(nodeId) : undefined;
  const mcp = node && agentSpec(node.agent).can.mcp;
  const command = mcp && "add" in mcp ? mcp.add(`http://127.0.0.1:${port}/`, share.endpoint.token) : undefined;
  return {
    enabled: true,
    remotePort: port,
    ...(command !== undefined ? { command } : {}),
    // Kept here rather than only in enableShareFor's reply: the map's gesture
    // drops that reply, so a failure there used to leave no trace at all.
    ...(error !== undefined ? { error } : {}),
  };
}

function closeShare(nodeId: string): void {
  closeBridgeFor(nodeId);
  const share = shares.get(nodeId);
  if (!share) return;
  share.tunnel?.close();
  void share.endpoint.close();
  shares.delete(nodeId);
  registrationErrors.delete(nodeId);
}

function requireNode(id: string): NodeConfig {
  const node = nodes.list().find((candidate) => candidate.id === id);
  if (!node) throw new Error(`unknown node ${id}`);
  return node;
}

/** The ceiling on what `openFile`, `readText`, and `readBinary` bring into the app. */
const previewLimit = 10 * 1024 * 1024;

/**
 * The language a first start opens in. Windows: the one picked in the
 * installer, which build/installer.nsh leaves beside the exe as a LANGID.
 * Otherwise, or when that file is missing, the OS's first language.
 */
function firstLocale(): Locale {
  try {
    const id = readFileSync(join(dirname(process.execPath), "installer-language"), "utf8").trim();
    const picked = ({ "1042": "ko", "1033": "en", "2052": "zh" } as const)[id as "1042"];
    if (picked) return picked;
  } catch { /* not installed by the NSIS installer */ }
  return systemLocale();
}

/** The language the OS itself shows. */
function systemLocale(): Locale {
  const os = (app.getPreferredSystemLanguages()[0] ?? app.getLocale()).toLowerCase();
  return os.startsWith("ko") ? "ko" : os.startsWith("zh") ? "zh" : "en";
}

function createWindow(): BrowserWindow {
  // Sized to the monitor instead of hardcoded: a fixed 1280x820 overflowed
  // small laptop screens and looked lost on large ones. Pixel density needs
  // no handling of its own -- Chromium already scales CSS pixels by each
  // display's scale factor, and xterm's canvas follows devicePixelRatio.
  const area = screen.getPrimaryDisplay().workArea;
  // No OS title bar anywhere: it repeated the app's name above the app's own
  // header and spent a strip of screen on three buttons. Resizing survives --
  // Windows keeps the thick resize border on a frameless window -- and the
  // window is moved by the app's own headers instead (app-region in
  // index.html). macOS keeps only the traffic lights, which is where a Mac
  // user closes a window: titleBarStyle "hidden" is what leaves them behind,
  // where frame:false alone would take them too. They sit at the left of the
  // title bar, which runs the full width on macOS to keep that corner free
  // for them (index.html).
  const mac = process.platform === "darwin";
  // The page's colour before it has painted, so a light window does not
  // flash dark: the theme it last reported (setTheme), else the OS's, which
  // is what a first start picks.
  let light = !nativeTheme.shouldUseDarkColors;
  try { light = readFileSync(join(app.getPath("userData"), "theme"), "utf8") === "light"; } catch { /* first start */ }
  // Where it was closed, if some screen still has room for it there.
  const placeFile = join(app.getPath("userData"), "window.json");
  let place: { bounds: Electron.Rectangle; maximized: boolean } | undefined;
  try {
    place = JSON.parse(readFileSync(placeFile, "utf8")) as typeof place;
    if (place && !onSomeScreen(place.bounds, screen.getAllDisplays().map((display) => display.workArea))) place = undefined;
  } catch {
    place = undefined; // first start, or a file that is not ours
  }
  let zoomLevel = 0;
  try { zoomLevel = Math.min(4, Math.max(-3, Number(readFileSync(join(app.getPath("userData"), "zoom"), "utf8")) || 0)); } catch { /* never zoomed */ }
  const window = new BrowserWindow({
    width: Math.max(720, Math.min(1680, Math.round(area.width * 0.85))),
    height: Math.max(480, Math.min(1050, Math.round(area.height * 0.9))),
    ...place?.bounds,
    minWidth: 720,
    minHeight: 480,
    frame: false,
    ...(mac ? { titleBarStyle: "hidden" as const, trafficLightPosition: { x: 12, y: 9 } } : {}),
    backgroundColor: light ? "#f3f4f6" : "#14161a",
    title: "Lepons",
    // Electron's stock File/Edit/View/Window bar describes a text editor and
    // this is a cockpit -- nothing in it does anything the app does not, and a
    // strip of dead menus at the top is the loudest tell that a window is a
    // default. Removed outright below; hidden here too, so the Alt key cannot
    // summon it back on Windows.
    autoHideMenuBar: true,
    webPreferences: {
      // .cjs, because this package is type=module and Electron must load the
      // bundle as CommonJS rather than have Node reinterpret it as ESM.
      preload: join(__dirname, "preload.cjs"),
      // The renderer never gets Node. Session credentials, ssh2, and node-pty
      // stay in main.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // Chromium's built-in PDF viewer is a plugin; without this a PDF preview
      // iframe just shows a download prompt instead of the page.
      plugins: true,
      // The pane browser's <webview> (pane-browser.ts admits each one). The pet window has none.
      webviewTag: true,
      zoomFactor: 1.2 ** zoomLevel,
      // The page has to know, to make its headers draggable and to offer the
      // quit button the frame used to. Decided here, once, and handed down.
      additionalArguments: [...(mac ? ["--frameless", "--traffic-lights"] : ["--frameless"]), `--first-locale=${firstLocale()}`],
    },
  });
  // Again, as content bounds: on a frameless window at a scaled display the
  // size given above comes out a few pixels larger, and so it grew each start.
  if (place) window.setContentBounds(place.bounds);
  if (place?.maximized) window.maximize();
  // Normal bounds while maximized, so it still un-maximizes to its old size
  // next time.
  window.on("close", () => {
    const maximized = window.isMaximized();
    try {
      writeFileSync(placeFile, JSON.stringify({ bounds: maximized ? window.getNormalBounds() : window.getContentBounds(), maximized }));
    } catch { /* not worth keeping the window open over */ }
    // What the page just saved (a project moved on the map) reaches the disk only seconds later, and a slow exit can lose it.
    window.webContents.session.flushStorageData();
  });
  // Ctrl/Cmd + = - 0 scale the whole page, terminals included: a zoom fires
  // the page's resize, which refits them. No View menu carries the usual
  // roles here, so the keys are caught before the page sees them.
  // A web tab's guest catches the same keys itself (pane-browser.ts) and lands in zoomApp too.
  window.webContents.on("before-input-event", (event, input) => {
    const kind = appShortcut(input, mac);
    if (kind === undefined || kind === "forward") return;
    event.preventDefault();
    zoomApp(window, kind);
  });
  window.loadFile(join(__dirname, "index.html"));
  if (mac) {
    // Native sheets drop from below the lights rather than over them.
    window.setSheetOffset(34);
    // Full screen takes the lights into the menu bar, so the corner kept for
    // them can be given back. AppKit's state, not the page's: CSS cannot see it.
    window.on("enter-full-screen", () => window.webContents.send(channels.fullScreen, true));
    window.on("leave-full-screen", () => window.webContents.send(channels.fullScreen, false));
  }
  return window;
}

function zoomApp(window: BrowserWindow, kind: "zoomIn" | "zoomOut" | "zoomReset"): void {
  const now = window.webContents.getZoomLevel();
  const level = kind === "zoomReset" ? 0 : kind === "zoomIn" ? now + 0.5 : now - 0.5;
  window.webContents.setZoomLevel(Math.max(-3, Math.min(4, level)));
  void writeFile(join(app.getPath("userData"), "zoom"), String(window.webContents.getZoomLevel())).catch(() => undefined);
  paneBrowser?.syncZoom();
}

// Every window (main, pet, any later one) stays on the page it loaded. Its
// preload hands the page window.cockpit, so a page it navigated to -- an .html
// file dropped on it, say -- would get this PC's sessions and disk. Reloads
// and in-page hash changes do not pass will-navigate; no feature opens a
// window, a link goes out through openLink. A pane's web tab is a <webview>
// guest with rules of its own (pane-browser.ts); only the main window may
// attach one, and only into a partition the pane browser readied.
app.on("web-contents-created", (_event, contents) => {
  if (contents.getType() === "webview") return paneBrowser ? paneBrowser.guestCreated(contents) : contents.close();
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event, prefs, params) => { if (!paneBrowser?.admitWebview(contents, prefs, params)) event.preventDefault(); });
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
});

// The Lepons file address (main/file-address.ts); a scheme must be declared before the app is ready.
protocol.registerSchemesAsPrivileged([{ scheme: FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

app.whenReady().then(() => {
  if (!onlyInstance) return;
  // Main's own dialogs and menus speak the first-start language until the
  // page reports the one it saved (setLocale below), which then wins.
  setLocale(firstLocale());
  // What the last update left: the installer it ran, the copy every
  // electron-builder installer keeps of itself for electron-updater's
  // differential downloads -- which Lepons does not use, 126 MB each -- and a
  // staged archive that was never swapped in.
  for (const dir of [
    join(app.getPath("temp"), "lepons-update"),
    ...(process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, "lepons-cockpit-updater")] : []),
    ...(app.isPackaged ? [join(process.resourcesPath, "app.asar.new")] : []),
  ]) {
    void rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
  // node-pty starts every local terminal on a Mac through spawn-helper, and
  // its npm package ships that file without the execute bit (0644, both
  // arches), so every local session failed with "posix_spawnp failed". The
  // build sets it now, but an app updated by archive patch keeps the
  // unpacked copy it was installed with -- hence here as well, before any
  // session can start.
  if (process.platform === "darwin" && app.isPackaged) {
    const helper = join(process.resourcesPath, "app.asar.unpacked", "node_modules", "node-pty", "prebuilds", `darwin-${process.arch}`, "spawn-helper");
    void chmod(helper, 0o755).catch(() => undefined);
  }
  // On Windows and Linux the menu bar lives inside the window, so it simply
  // goes. On macOS it belongs to the system bar and cannot, and dropping it
  // there would take Cmd+C, Cmd+V and Cmd+Q with it -- the platform routes
  // those through menu roles -- so that one keeps the roles and nothing else.
  Menu.setApplicationMenu(
    process.platform === "darwin"
      ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }])
      : null,
  );
  // An app-only update leaves Info.plist naming the version first installed;
  // the about panel shows the one running instead.
  if (process.platform === "darwin") app.setAboutPanelOptions({ applicationVersion: app.getVersion(), version: app.getVersion() });

  const userData = app.getPath("userData");
  knownHosts = new FileKnownHosts(join(userData, "known-hosts.json"));
  nodes = new NodeStore(join(userData, "nodes.json"));
  salts = new SaltStore(join(userData, "masker-salts.json"));
  tokens = new TokenStore(join(userData, "share-tokens.json"));
  mcpAgents = new McpAgentStore(join(userData, "mcp-agents.json"));
  uncleaned = new IdSetStore(join(userData, "unregister-pending.json"));
  refusedHostKeys = new IdSetStore(join(userData, "refused-host-keys.json"));
  delegationTrust = new IdSetStore(join(userData, "delegation-trust.json"));
  browserTrust = new IdSetStore(join(userData, "browser-trust.json"));
  desktopTrust = new IdSetStore(join(userData, "desktop-trust.json"));
  schedules = new ScheduleStore(join(userData, "schedules.json"));
  bots = new BotStore(join(userData, "bots.json"));
  accountPins = new TextMapStore(join(userData, "account-pins.json"));
  const botFeed = new BotFeedStore(join(userData, "bot-feed.json"));
  // A run of the last Lepons can no longer be waiting at an approval prompt. A file that cannot be written must not stop the start.
  try { settleApprovalWaits(botFeed); } catch { /* settled at the next start */ }
  void ownStatusLine().then(async (own) => {
    const path = join(userData, "claude-statusline.json");
    await writeFile(path, statusLineSettings(own));
    localStatusLine = path;
    const keyPath = join(userData, "claude-statusline-key.json");
    await writeFile(keyPath, withApiKeyHelper(statusLineSettings(own), process.platform === "win32" ? "cmd" : "posix"));
    localKeyStatusLine = keyPath;
  });
  grants = new GrantStore(join(userData, "grants.json"));
  const window = createWindow();
  mainWindow = window;
  // The page holds the window open while a pane has unsaved edits; this is
  // where the operator is asked. preventDefault must be decided inside the
  // event, so the close is left cancelled, the question asked in the window,
  // and "close anyway" closes again with leaving set. Every way out -- the X,
  // Cmd+Q, the update's restart -- ends in this window closing and
  // window-all-closed quitting, so closing again finishes whichever it was.
  let leaving = false;
  let askingToLeave = false;
  window.webContents.on("will-prevent-unload", (event) => {
    if (leaving) {
      event.preventDefault();
      return;
    }
    if (askingToLeave) return;
    askingToLeave = true;
    void appDialog(window, {
      type: "warning",
      buttons: [t("edit.quitAnyway"), t("common.cancel")],
      defaultId: 1,
      cancelId: 1,
      message: t("edit.unsavedQuit"),
    }).then(({ response }) => {
      askingToLeave = false;
      if (response !== 0 || window.isDestroyed()) {
        resuming = false; // a restart into an update was called off: a later close is only a close
        return;
      }
      leaving = true;
      window.close();
    });
  });
  nodes.onChange((list) => {
    if (!window.isDestroyed()) window.webContents.send(channels.nodesChanged, list);
    ensureDefaultChief();
  });
  ensureDefaultChief();
  bots.onChange(() => {
    if (!window.isDestroyed()) window.webContents.send(channels.botsChanged);
  });
  botFeed.onChange(() => {
    if (!window.isDestroyed()) window.webContents.send(channels.botFeedChanged, botFeed.list());
  });

  ipcMain.on(channels.passphraseReply, (_event, requestId: string, value: string | null) => {
    const resolve = pendingPassphrases.get(requestId);
    pendingPassphrases.delete(requestId);
    resolve?.(value);
  });
  ipcMain.on(channels.dialogReply, (_event, requestId: string, response: unknown, checked: unknown) => pendingDialogs.get(requestId)?.(response, checked));
  ipcMain.on(channels.approvalReply, (_event, requestId: unknown, reply: unknown) => approvals.reply(String(requestId), reply));
  ipcMain.on(channels.approvalEditing, (_event, requestId: unknown) => approvals.editing(String(requestId)));
  // A page gone mid-question answers it, and every request behind it, as no answer.
  window.webContents.on("destroyed", () => approvals.gone());
  window.webContents.on("render-process-gone", () => approvals.gone());

  const fileServer = createFileServer({ node: (id) => nodes.list().find((candidate) => candidate.id === id), machineOf, sizeOn: (node, path) => sizeOn(node, path) });
  ipcMain.handle(channels.fileAddress, (_event, nodeId: unknown, path: unknown): Promise<string> | undefined =>
    typeof nodeId === "string" && typeof path === "string" && path !== "" ? fileServer.address(nodeId, path) : undefined);
  ipcMain.handle(channels.fileFromInternet, (_event, nodeId: unknown, path: unknown): Promise<boolean> | false =>
    typeof nodeId === "string" && typeof path === "string" && path !== "" && fileServer.marked(nodeId, path));
  paneBrowser = registerPaneBrowser({
    fileRequest: fileServer.handle,
    mainWindow: () => mainWindow,
    node: (id) => nodes.list().find((candidate) => candidate.id === id),
    ensureKeyReady,
    sshOptions,
    zoom: (kind) => {
      if (mainWindow && !mainWindow.isDestroyed()) zoomApp(mainWindow, kind);
    },
  });

  // The pane browser driven by AI sessions (browser-drive.ts): the renderer answers which tabs a folder has,
  // and opens and closes them; no window or no answer in time is the fallback.
  const driveAnswers = new Map<string, (answer: unknown) => void>();
  // An answer of the wrong shape counts as none: the hub trusts what it gets.
  const askRenderer = <T>(request: DriveRequest, fallback: T, valid: (answer: unknown) => boolean = () => false): Promise<T> => {
    const contents = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : undefined;
    if (!contents) return Promise.resolve(fallback);
    const id = randomUUID();
    return new Promise<T>((resolve) => {
      // An open answers after the page's dom-ready, which the renderer gives up on after 15 s.
      const timer = setTimeout(() => settle(fallback), 20_000);
      const settle = (answer: unknown) => {
        clearTimeout(timer);
        driveAnswers.delete(id);
        resolve(valid(answer) ? answer as T : fallback);
      };
      driveAnswers.set(id, settle);
      contents.send(channels.driveRequest, id, request);
    });
  };
  ipcMain.on(channels.driveAnswer, (event, id: unknown, answer: unknown) => {
    if (event.sender === mainWindow?.webContents) driveAnswers.get(String(id))?.(answer);
  });
  const isObject = (answer: unknown): answer is Record<string, unknown> => typeof answer === "object" && answer !== null;
  const noWindow = { error: "no_window: open the Lepons window" };
  const gate = createToolGate({
    trust: { browser: browserTrust, desktop: desktopTrust },
    ask: askToDrive,
    botAllows: (key, kind) => botAllowsKey(bots.list(), key, kind),
  });
  const drive = paneBrowser.drive({
    tabs: (project) => askRenderer<TabInfo[]>({ op: "tabs", project }, [], (answer) => Array.isArray(answer) && answer.every(isObject)),
    open: (project, url, newTab, tab) => askRenderer<TabInfo | { error: string }>(
      { op: "open", project, url, newTab, ...(tab === undefined ? {} : { tab }) }, noWindow,
      (answer) => isObject(answer) && (typeof answer.error === "string" || typeof answer.tab === "string"),
    ),
    close: (tab) => askRenderer<void>({ op: "close", tab }, undefined),
    typing: () => askRenderer<boolean>({ op: "typing" }, false, (answer) => typeof answer === "boolean"),
    sharpen: (tab, on) => askRenderer<void>({ op: "sharpen", tab, on }, undefined),
  }, () => browser);
  // The tabs with a band up: only their stop and resume buttons count.
  const banded = new Set<string>();
  const browser: BrowserHub = createBrowserHub({
    drive: { ...drive, band: (tab, band) => {
      if (band) banded.add(tab);
      else banded.delete(tab);
      drive.band(tab, band);
    } },
    gate,
    who: driverLabel,
  });
  const bandTab = (tab: unknown): tab is string => typeof tab === "string" && banded.has(tab);
  ipcMain.on(channels.driveStop, (_event, tab: unknown) => bandTab(tab) && browser.stop(tab));
  ipcMain.on(channels.driveResume, (_event, tab: unknown) => bandTab(tab) && browser.resume(tab));
  ipcMain.on(channels.driveForget, (_event, project: unknown) => {
    if (typeof project === "string" && browserTrust.has(project)) gate.forget("browser", project);
  });

  // Desktop control on this PC: the pinned Cua Driver, installed into userData (never on PATH) from settings.
  const desktopSupported = process.platform === "win32" && process.arch === "x64";
  const cuaHome = cuaDir(userData);
  const cuaExe = join(cuaHome, CUA_PIN.exe);
  let desktopNow: DesktopState = !desktopSupported ? { kind: "unsupported" } : existsSync(cuaExe) ? { kind: "on" } : { kind: "off" };
  /** What the hub reads: false the moment turning off starts, while the window still shows on until it is done. */
  let desktopEnabled = desktopNow.kind === "on";
  const setDesktop = (state: DesktopState): void => {
    desktopNow = state;
    desktopEnabled = state.kind === "on";
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channels.desktopState, state);
  };
  // The bar: a small always-on-top window, built like the pet's, up while the hub reports an AI at work.
  const BAR = { width: 560, height: 40 };
  let desktopBar: BrowserWindow | undefined;
  let barView: DesktopBarView | null = null;
  const showBar = (state: DesktopBarState | undefined): void => {
    barView = state ? {
      ...state,
      text: t("desktop.bar", { who: state.who, last: state.last }),
      stop: t("desktop.stop"),
      recentLabel: t("desktop.recent"),
      // The browser band's words: the same choice, taken back the same way.
      ...(gate.always("desktop", projectOf(state.key)) ? { forget: t("drive.forget") } : {}),
    } : null;
    if (!barView) {
      // Destroyed, not hidden: a hidden window would keep the app running once the main one closes.
      // Quitting may have closed it already ("closed" let go of it): the key release after this must still run.
      if (desktopBar && !desktopBar.isDestroyed()) desktopBar.destroy();
      desktopBar = undefined;
      return;
    }
    if (desktopBar && !desktopBar.isDestroyed()) {
      desktopBar.webContents.send(channels.desktopBar, barView);
      desktopBar.moveTop();
      return;
    }
    const area = screen.getPrimaryDisplay().workArea;
    const bar = desktopBar = new BrowserWindow({
      ...BAR, x: Math.round(area.x + (area.width - BAR.width) / 2), y: area.y + 8,
      transparent: true, frame: false, resizable: false, hasShadow: false,
      // focusable false: a click on 멈추기 never takes the keyboard from the window the user (or the AI) types in.
      alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false,
      webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: false },
    });
    bar.on("closed", () => {
      if (desktopBar === bar) desktopBar = undefined;
    });
    // Above full-screen apps and Cua's own cursor overlay, as the pet.
    bar.setAlwaysOnTop(true, "screen-saver");
    bar.loadFile(join(__dirname, "desktop-bar.html"));
    bar.once("ready-to-show", () => {
      if (bar.isDestroyed() || bar !== desktopBar) return;
      bar.webContents.send(channels.desktopBar, barView);
      bar.showInactive();
      bar.moveTop();
    });
  };
  const desktop = createDesktopHub({
    gate,
    enabled: () => desktopEnabled,
    async exe() {
      if (!existsSync(cuaExe)) return { ok: false, error: "desktop_off: ask the user to turn on desktop control in Lepons settings" };
      if (!(await exeIntact(cuaExe, realInstallDeps.hash))) {
        return { ok: false, error: "desktop_broken: ask the user to turn desktop control off and on in Lepons settings" };
      }
      return { ok: true, path: cuaExe };
    },
    start: (exe) => startCuaChild(() => spawnCua(exe), killTree, { version: app.getVersion() }),
    release: () => releaseStuckInput(),
    bar: showBar,
    who: (key) => t("desktop.who", { folder: driveFolder(key).folder, agent: driverLabel(key) }),
    // Main owns every Lepons window; the renderers and Electron's other children are left out too.
    ownPids: () => new Set([process.pid, ...app.getAppMetrics().map((metric) => metric.pid)]),
  });
  ipcMain.on(channels.desktopStop, (event) => {
    if (desktopBar && event.sender === desktopBar.webContents) void desktop.stop();
  });
  // 이 폴더 항상 허용 취소 on the bar: the folder of the session holding the desktop, never one the page names.
  ipcMain.on(channels.desktopForget, (event) => {
    if (!desktopBar || event.sender !== desktopBar.webContents || !barView) return;
    gate.forget("desktop", projectOf(barView.key));
    const { forget: _, ...rest } = barView;
    barView = rest;
    desktopBar.webContents.send(channels.desktopBar, barView);
  });
  ipcMain.on(channels.desktopBarFit, (event, height: unknown) => {
    if (!desktopBar || event.sender !== desktopBar.webContents || typeof height !== "number" || !Number.isFinite(height)) return;
    // Bounds, size included, as the pet: setSize alone drifts on a scaled display.
    desktopBar.setBounds({ ...desktopBar.getBounds(), height: Math.min(640, Math.max(BAR.height, Math.round(height))) });
  });
  /** One install at a time: a second 켜기 while one runs waits on it. */
  let installing: Promise<void> | undefined;
  /** The last turning off: an install starts only after it has deleted the folder. */
  let offing = Promise.resolve();
  ipcMain.handle(channels.desktopState, () => desktopNow);
  ipcMain.handle(channels.desktopSet, async (event, on: unknown) => {
    if (!desktopSupported || event.sender !== mainWindow?.webContents || typeof on !== "boolean") return;
    if (!on) {
      // Refused at once: a call arriving now gets desktop_off instead of starting the exe being deleted.
      desktopEnabled = false;
      const before = installing;
      offing = (async () => {
        await before;
        await desktop.off().catch(() => undefined);
        const removed = await rm(cuaHome, { recursive: true, force: true }).then(() => true, () => false);
        // Off means asked again: no folder keeps "always" past it.
        desktopTrust.dropPrefix("");
        // Shown off only now, so 켜기 cannot be pressed while the folder is going.
        setDesktop(removed ? { kind: "off" } : { kind: "failed", error: "install" });
      })();
      return offing;
    }
    installing ??= (async () => {
      await offing;
      // Installing first, so no call starts the exe; then a running driver, which holds it, is stopped.
      setDesktop({ kind: "installing", fraction: 0 });
      await desktop.off();
      // Only a missing or changed exe is installed again: a failed reinstall deletes a working one.
      if (await exeIntact(cuaExe, realInstallDeps.hash)) return setDesktop({ kind: "on" });
      let percent = -1;
      const done = await installCua(cuaHome, realInstallDeps, (fraction) => {
        // Each whole percent once: the download reports every chunk.
        if (Math.floor(fraction * 100) === percent) return;
        percent = Math.floor(fraction * 100);
        setDesktop({ kind: "installing", fraction });
      }).catch(() => ({ ok: false as const, error: "install" as const }));
      setDesktop(done.ok ? { kind: "on" } : { kind: "failed", error: done.error });
    })().finally(() => { installing = undefined; });
    await installing;
  });
  // A driver left running would outlive the app, maybe with a key held down: stopped, and keys lifted
  // (a release under way included), before the app goes. Once: the quit asked again then goes through.
  let desktopReleased = false;
  app.on("will-quit", (event) => {
    if (desktopReleased) return;
    desktopReleased = true;
    event.preventDefault();
    void desktop.off().catch(() => undefined).finally(() => app.quit());
  });

  // Cosmetic only: id and path stay put, since they key session keys, grants,
  // the probe cache and the transcript lookup elsewhere. The renderer already
  // validated and shows why a bad name was refused; an invalid one reaching
  // here anyway is simply ignored rather than reported twice.
  ipcMain.handle(channels.reorderNodes, (_event, ids: string[]) => nodes.reorder(ids));
  ipcMain.handle(channels.reorderRepos, (_event, nodeId: string, repoIds: string[]) => {
    const node = requireNode(nodeId);
    const rank = (id: string) => (repoIds.includes(id) ? repoIds.indexOf(id) : repoIds.length);
    return nodes.save({ ...node, repos: node.repos.toSorted((a, b) => rank(a.id) - rank(b.id)) });
  });
  ipcMain.handle(channels.renameRepo, (_event, nodeId: string, repoId: string, label: string) => {
    const node = requireNode(nodeId);
    const validated = validateRepoLabel(label);
    if (!validated.ok) return nodes.list();
    const repos = node.repos.map((repo) => (repo.id === repoId ? { ...repo, label: validated.label } : repo));
    return nodes.save({ ...node, repos });
  });
  ipcMain.handle(channels.renameNode, (_event, nodeId: string, name: string) => {
    const validated = validateRepoLabel(name);
    return validated.ok ? nodes.save({ ...requireNode(nodeId), name: validated.label }) : nodes.list();
  });
  ipcMain.handle(channels.setAutoConnect, (_event, nodeId: string, on: boolean) => nodes.save({ ...requireNode(nodeId), autoConnect: on }));
  ipcMain.handle(channels.retargetNode, async (_event, nodeId: string, destination: string, more: string[]) => {
    const node = requireNode(nodeId);
    const next = destination.trim();
    if (node.kind !== "ssh" || next === "") return { nodes: nodes.list() };
    const alternates = alternatesOf(next, more);
    if (typeof alternates === "string") return { nodes: nodes.list(), error: alternates };
    // Only the extra addresses changed: kept without dialling them, as one may answer only from
    // elsewhere; each is checked against this PC's key when it is used.
    if (next === node.destination) return { nodes: nodes.save({ ...node, alternates }) };
    const error = await retarget(node, next, alternates);
    return { nodes: nodes.list(), ...(error === undefined ? {} : { error }) };
  });

  // The window's own controls and native dialogs follow the app's theme
  // rather than the system's, or a dark app showed light traffic lights.
  // A copied image for an agent on another PC: written there as a PNG under
  // /tmp, new name each time, readable by that account only.
  // The chat's composer sends the picture it was given (`bytes`, a paste or a drop), for this PC too: it has no Alt+V.
  ipcMain.handle(channels.pasteImage, async (_event, nodeId: string, bytes?: unknown, type?: unknown) => {
    const node = requireNode(nodeId);
    if (bytes instanceof Uint8Array && bytes.length > dropLimitMb * 1024 * 1024) return { ok: false, error: t("err.dropTooBig", { mb: dropLimitMb }) };
    const given = bytes instanceof Uint8Array && bytes.length > 0 ? Buffer.from(bytes) : undefined;
    const image = given ?? (node.kind === "ssh" && !clipboard.readImage().isEmpty() ? clipboard.readImage().toPNG() : undefined);
    if (!image) return { ok: false, error: t("err.pasteImage", { detail: "no image" }) };
    const ext = given ? ({ "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" } as Record<string, string>)[String(type)] ?? "png" : "png";
    const name = `lepons-paste-${randomUUID().slice(0, 8)}.${ext}`;
    if (node.kind === "local") {
      const path = join(tmpdir(), name);
      const written = await machineOf(node).create(path, image);
      return written.ok ? { ok: true, path } : { ok: false, error: t("err.pasteImage", { detail: written.detail ?? written.reason }) };
    }
    const ready = await ensureKeyReady(node);
    if (!ready.ok) return { ok: false, error: ready.reason };
    // A Windows PC has no /tmp its claude.exe could read; its own temp folder.
    const dir = node.windows ? `${node.home}/AppData/Local/Temp` : "/tmp";
    const path = `${dir}/${name}`;
    const written = await machineOf(node).create(path, image);
    return written.ok ? { ok: true, path } : { ok: false, error: t("err.pasteImage", { detail: written.detail ?? written.reason }) };
  });

  // Translation of subagent text, on the operator's click only: one small
  // Claude call (Haiku, no tools, no MCP, no session kept), with the text on
  // stdin. Measured at about 3 s and $0.0015 for a sentence. Kept per text so
  // pressing again costs nothing. Started in the temp folder, away from any
  // project's CLAUDE.md.
  const translated = new Map<string, string>();
  const languageName: Record<string, string> = { ko: "Korean", en: "English", zh: "Simplified Chinese" };
  /** One Haiku answer to `input` under `prompt` (no double quotes in it: it goes on a command line); undefined when it failed or said nothing. */
  const askHaiku = (prompt: string, input: string, env?: Record<string, string>): Promise<string | undefined> => {
    // Off Windows it runs in an interactive login shell (-lic), whose profile may print to stdout: a marker goes first.
    const marked = process.platform !== "win32";
    const launch = localLaunch(
      `${marked ? `printf '${DRAFT_MARK}\\n' && ` : ""}claude -p --model haiku --tools "" --strict-mcp-config --no-session-persistence --disable-slash-commands --system-prompt "${prompt}"`,
    );
    return new Promise((resolve) => {
      const child = spawn(launch.file, launch.args, { cwd: tmpdir(), env: { ...sanitizedRunEnv(), ...env }, shell: launch.shell, windowsHide: true });
      let output = "";
      const timer = setTimeout(() => child.kill(), 90_000);
      child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
      child.on("error", () => resolve(undefined));
      child.on("close", (code) => {
        clearTimeout(timer);
        const answer = marked ? afterDraftMark(output) : output;
        resolve(code === 0 && answer !== undefined && answer.trim() !== "" ? answer.trim() : undefined);
      });
      child.stdin.end(input);
    });
  };
  ipcMain.handle(channels.translate, async (_event, text: string, locale: string) => {
    const language = languageName[locale];
    if (typeof text !== "string" || text === "" || language === undefined) return { ok: false, error: "bad request" };
    const cacheKey = `${locale}\0${text}`;
    const hit = translated.get(cacheKey);
    if (hit !== undefined) return { ok: true, text: hit };
    const prompt =
      `Translate the user's text into ${language}. Output only the translation, nothing else. ` +
      "Keep code, file paths, commands and identifiers as they are. If it is already in that language, repeat it unchanged.";
    const result = await askHaiku(prompt, text);
    if (result === undefined) return { ok: false, error: t("err.translateNoClaude") };
    translated.set(cacheKey, result);
    return { ok: true, text: result };
  });

  // OS jobs' names a person gave them, and the AI's line for the ones the OS
  // says nothing about: asked only while the page's "AI 설명" switch is on,
  // at most 20 jobs per request and one Haiku call, each answer kept on disk under a key that changes
  // with the job's command, so a kept one is never asked for again.
  const jobNames = new TextMapStore(join(userData, "osjob-names.json"));
  const jobLines = new TextMapStore(join(userData, "osjob-ai.json"));
  ipcMain.handle(channels.osJobNames, () => jobNames.all());
  ipcMain.handle(channels.osJobRename, (_event, nodeId: string, jobId: string, name: string) => {
    jobNames.set(`${String(nodeId)}\n${String(jobId)}`, String(name ?? "").trim().slice(0, 80));
  });
  ipcMain.handle(channels.osJobDescribe, async (_event, items: DescribeItem[], locale: string) => {
    const language = languageName[locale];
    if (!Array.isArray(items) || language === undefined) return { lines: {} };
    const lines: Record<string, string> = {};
    const asking = items.filter((item) => {
      if (typeof item?.key !== "string") return false;
      const kept = jobLines.get(item.key);
      if (kept !== undefined) lines[item.key] = kept;
      return kept === undefined;
    });
    const prompt =
      "Each input line is one scheduled job: a number, its cleaned name, its original name, the command it runs, and the OS, separated by tabs. " +
      `For every line write what that job does, in ${language}, at most 12 words, plain words for someone who is not a developer. ` +
      "Answer with one line per job: the same number, a tab character, then the text. Nothing else: no heading, no list marks, no quotes. " +
      "When the name and command say too little, say what it most likely is, briefly.";
    // One Haiku call at most: the page sends 20 at a time and stops when its switch goes off.
    const batch = asking.slice(0, 20);
    const answer = batch.length > 0 ? await askHaiku(prompt, describeLines(batch)) : undefined;
    for (const [at, text] of parseDescribed(answer ?? "", batch.length)) {
      const { key } = batch[at - 1]!;
      jobLines.set(key, text);
      lines[key] = text;
    }
    return batch.length > 0 && answer === undefined ? { lines, failed: true as const } : { lines };
  });

  ipcMain.on(channels.setTheme, (_event, theme: unknown) => {
    if (theme !== "dark" && theme !== "light" && theme !== "system") return;
    nativeTheme.themeSource = theme;
    // The colour the window opens in next time: for "system", the OS's now.
    void writeFile(join(userData, "theme"), nativeTheme.shouldUseDarkColors ? "dark" : "light").catch(() => undefined);
  });

  // The language in use, as the page last set it.
  ipcMain.on(channels.setLocale, (_event, locale: unknown) => {
    if (!isLocale(locale)) return;
    setLocale(locale);
  });

  ipcMain.handle(channels.setupInfo, () => collectSetupInfo());

  // A machine "sharing" (offering reads to other nodes) and a machine with a
  // session actually open are unrelated facts; the map showed only the
  // former, so a working session never lit up there the way its rail lamp
  // already does -- hasReadySession, at module level.

  ipcMain.handle(channels.mapState, (): MapState => {
    const all = nodes.list();
    const repos = candidateRepos();
    return {
      nodes: all.map((node) => ({
        id: node.id,
        // As the rail names it -- "이 PC" in the current language, not the
        // label saved when the machine was first added.
        label: machineLabel(node),
        kind: node.kind,
        sharing: shares.has(node.id),
        reconnecting: shareOutages.has(node.id) && hasReadySession(node.id),
        active: hasReadySession(node.id),
        mcpAgents: mcpAgents.for(node.id, node.agent),
      })),
      repos: repos.map((repo) => ({
        wireId: repo.wireId,
        ownerNodeId: repo.ownerNodeId,
        label: repo.label,
        kind: repo.kind,
        root: repo.root,
      })),
      // Only edges whose repository still exists, so a stale grant is not drawn
      // as a working connection.
      edges: all.flatMap((node) =>
        [...grants.for(node.id)]
          .filter((wireId) => repos.some((repo) => repo.wireId === wireId))
          .map((wireId) => ({ repoWireId: wireId, consumerNodeId: node.id })),
      ),
    };
  });

  // The session's internal workflow, read from Claude Code's own transcript
  // on disk -- local via fs, remote over SSH via its machine. The phone
  // asks for the same thing (workflowOf).
  // `before`: the phone's "show older", the PHONE_EVENTS events before that time and whether there are more.
  /** How far back each folder's newest events took last time: a poll starts there instead of growing to it again. */
  const newestBytes = new Map<string, number>();
  /** Each local Claude record's last read, by the stamp it was read at (one per folder, bot and full or not). */
  const lastRead = new Map<string, { stamp: string; result: SessionWorkflowResult }>();
  /** A bot's name, to show, from the slug in its session key. */
  const botNameOf = (nodeId: string, repoId: string, slug: string): string | undefined =>
    bots.list().find((one) => one.nodeId === nodeId && one.repoId === repoId && one.slug === slug)?.name;
  /** Whose records a session reads: its bot's, by slug or, for those from before slug, by name (owner.ts); none, a person's. */
  const ownerOf = (nodeId: string, repoId: string, slug: string | undefined): BotNames | undefined =>
    slug === undefined ? undefined : [slug, botNameOf(nodeId, repoId, slug) ?? slug];
  const readWorkflow = async (nodeId: string, repoId: string, full = false, before?: number, bot?: string, as?: AgentKind): Promise<SessionWorkflowResult> => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = repoOf(node, repoId);
    if (!node || !repo) return { ok: false, reason: "no_transcript" };
    // Each agent's own record, picked by what this session launched with --
    // not what the node is configured for. Without that, a repository that
    // once ran Claude serves that old jsonl as the running Codex session's.
    // A bot's session has its own executor entry. `as`: that AI's record, asked for by name (a handoff from it).
    const executor = as ?? sessionExecutor.get(sessionKey(nodeId, repoId, false, bot)) ?? node.agent;
    const format = executor === "shell" ? null : agentSpec(executor).can.transcript;
    // Reading another agent's record would narrate some other session's work.
    if (format === null) return { ok: false, reason: "no_transcript" };
    // A bot's own record, or a person's: never the other's newer one in the same folder.
    const owner = ownerOf(nodeId, repoId, bot);
    // This session's own record and last start, from its SessionStart; a handoff reading another AI's never uses it,
    // nor one another AI of the key reported (recordFits).
    const key = sessionKey(nodeId, repoId, false, bot);
    const reported = as === undefined || as === sessionExecutor.get(key) ? sessionRecords.get(key) : undefined;
    const own = reported?.path === undefined || recordFits(format, reported.path) ? reported : undefined;
    // Its own record read: the talk is its own, older or not.
    if (own?.path !== undefined) newTalks.delete(key);
    const ownRecord = own?.path === undefined ? {} : { record: own.path };
    if (format === "opencode") {
      const exported = await machineOf(node).record("opencode", repo.path);
      if (!exported) return { ok: false, reason: "no_transcript" };
      return { ok: true, workflow: earlierOnly(parseOpencodeExport(exported, full), before) };
    }
    if (format === "codex") {
      const rollout = await machineOf(node).record("codex", repo.path, owner, own?.path);
      if (!rollout) return { ok: false, reason: "no_transcript", ...(node.kind === "ssh" ? { why: "missing" as const } : {}) };
      // Codex 0.169+ keeps the items in its history database: read here, or on the node by its own sqlite3 or python3.
      const fromDb = node.kind === "local" ? await codexRecordFromDb(rollout)
        : await remoteCodexRecord(rollout, `${nodeId}::${repo.path}`, async (script) => (await sharedRun.run(node.id, sshOptions(node), script)) ?? runRemote(sshOptions(node), script));
      if (fromDb === "no_reader") return { ok: false, reason: "no_transcript", why: "no_reader" };
      const record = fromDb ?? rollout;
      const workflow = parseCodexRollout(record, full, own?.at);
      // The database holds the items only: the model is named in the rollout's own settings lines.
      const model = workflow.model ?? (record === rollout ? undefined : parseCodexRollout(rollout).model);
      return { ok: true, workflow: earlierOnly({ ...workflow, ...(model === undefined ? {} : { model }) }, before), ...ownRecord };
    }
    // Over SSH the record is read from its end only as far back as these events need: often MBs of tool output each.
    const machine = machineOf(node);
    // On this PC the whole record is read at once. Over SSH: doubling to the newest 50 (measured: 7-8 MB on a 28 MB record), then 4 MB more per "show older" step.
    const keep = node.kind === "local" ? PHONE_EVENTS.local : PHONE_EVENTS.remote;
    const place = `${nodeId}::${repo.path}\0${owner ?? ""}`;
    // On this PC the record's newest file, size and time say whether it changed: a chat read on every change in its
    // record folder (watchChat) and on its 2.5 s floor parses it only when it did.
    const fileStamp = before === undefined && node.kind === "local" ? await machine.recordStamp("claude", repo.path, owner, own?.path).catch(() => undefined) : undefined;
    // A restart into the same file (a resume) moves only the start, and with it which subagents read as stopped.
    const stamp = fileStamp === undefined ? undefined : `${fileStamp}\0${own?.at ?? ""}`;
    const readKey = `${place}\0${full}`;
    const cached = stamp === undefined ? undefined : lastRead.get(readKey);
    if (cached !== undefined && cached.stamp === stamp) return cached.result;
    for (let bytes = before === undefined ? newestBytes.get(place) ?? 2_000_000 : 2_000_000; ; ) {
      const held = await machine.claudeRecord(repo.path, bytes, owner, own?.path);
      // Another PC's record not found is said so (its folder may go by another name there); on this PC none is none yet.
      if (held === undefined) return { ok: false, reason: "no_transcript", ...(node.kind === "ssh" ? { why: "missing" as const } : {}) };
      if (typeof held === "string") return { ok: false, reason: "no_transcript", why: held };
      const workflow = parseTranscript(held.text, full, Infinity);
      const events = endedBy(workflow.events, own?.at);
      const earlier = before === undefined ? events : events.filter((event) => event.at < before);
      if (earlier.length > keep || held.whole || bytes >= (before === undefined ? 8_000_000 : 128_000_000)) {
        if (before === undefined) {
          newestBytes.set(place, bytes);
          const result: SessionWorkflowResult = { ok: true, workflow: { ...workflow, events: recentEvents(events) }, ...ownRecord };
          if (stamp !== undefined) lastRead.set(readKey, { stamp, result });
          return result;
        }
        return { ok: true, workflow: { ...workflow, events: earlier.slice(-keep), more: earlier.length > keep || !held.whole }, ...ownRecord };
      }
      const length = Buffer.byteLength(held.text);
      bytes = Math.max(bytes, length) + (before === undefined ? Math.max(length, 1_000_000) : 4_000_000);
    }
  };
  /** The record as the person reads it (PC chat, board, phone, handoffs): the notes Lepons typed for the AI off its lines. */
  const workflowOf = async (...args: Parameters<typeof readWorkflow>): Promise<SessionWorkflowResult> => {
    const read = await readWorkflow(...args);
    if (!read.ok || !read.workflow.events.some((event) => event.kind === "prompt" && withoutAiNotes(event.text) !== event.text)) return read;
    return { ...read, workflow: { ...read.workflow, events: read.workflow.events.map((event) => (event.kind === "prompt" ? { ...event, text: withoutAiNotes(event.text) } : event)) } };
  };
  // A prompt's pictures stay here (heldPictures), each asked for once by the chat (chatPhoto): a read carries their names.
  const pictures = new Map<string, string>();
  const picturePlace = (nodeId: string, repoId: string, bot: unknown) => `${nodeId}\0${repoId}\0${typeof bot === "string" ? bot : ""}`;
  ipcMain.handle(channels.sessionWorkflow, (_event, nodeId: string, repoId: string, bot?: string, full?: boolean, before?: number) =>
    // Failing to reach the PC at all (its key unreadable, say) is a reason the chat shows, not a read it drops quietly.
    workflowOf(nodeId, repoId, full === true, Number.isFinite(before) ? before : undefined, typeof bot === "string" ? bot : undefined)
      .then((read) => {
        // Launched into a new conversation, its record not reported yet: the folder's newest is the last conversation's.
        const key = sessionKey(nodeId, repoId, false, typeof bot === "string" ? bot : undefined);
        const talk = newTalks.get(key);
        if (talk === undefined) return read;
        const after = newTalkRead(talk.at, read, Date.now(), talk.remote);
        if (after.done && newTalks.get(key) === talk) newTalks.delete(key);
        return after.read;
      })
      .then((read): SessionWorkflowResult => read.ok ? { ...read, workflow: { ...read.workflow, events: heldPictures(read.workflow.events, picturePlace(nodeId, repoId, bot), pictures) } } : read)
      .catch((): SessionWorkflowResult => ({ ok: false, reason: "no_transcript", why: "unreachable" })));
  ipcMain.handle(channels.chatPhoto, (_event, nodeId: string, repoId: string, bot: unknown, name: unknown): string | undefined =>
    typeof name === "string" ? pictures.get(`${picturePlace(nodeId, repoId, bot)}\0${name}`) : undefined);
  /**
   * Each folder's chat, by its session key: the conversation each AI had when the chat moved from it to another, and
   * when. Going back to one goes on with that conversation. In memory: after a restart of the app, a summary again.
   */
  const leftChats = new Map<string, Map<AgentKind, { id: string; at: number }>>();
  /** The conversation of the record its chat reads (`own`: the session's own, else the folder's newest of that AI); undefined when it cannot tell. */
  const conversationOf = async (node: NodeConfig, folder: string, agent: AgentKind, own?: string): Promise<string | undefined> => {
    if (agent === "codex") return rolloutId((await machineOf(node).record("codex", folder, undefined, own)) ?? "");
    if (agent !== "claude") return undefined;
    const held = await machineOf(node).claudeRecord(folder, 2_000_000, undefined, own);
    return typeof held === "object" ? transcriptId(held.text) : undefined;
  };
  /**
   * The line for the new AI, the whole of the handoff written first to the folder's .lepons/handoff.md on its own
   * machine (handoffFile); a folder that cannot be written to gets the one-line summary as before.
   */
  const handoffLine = async (node: NodeConfig, folder: string, workflow: SessionWorkflow, from: string, since?: number): Promise<string | undefined> => {
    const whole = handoffFile(workflow, from, t, since);
    if (!whole) return undefined;
    const machine = machineOf(node);
    const dir = `${folder.replace(/\/+$/, "")}/.lepons`;
    const written = await machine.makeDirs(dir).then(() => machine.overwrite(`${dir}/handoff.md`, whole)).catch(() => undefined);
    // The conversation's own words are not for the repository: kept out of git unless the folder already decided.
    if (written?.ok) void machine.create(`${dir}/.gitignore`, "handoff.md\n").catch(() => undefined);
    return handoffPrompt(workflow, from, t, since, written?.ok ? ".lepons/handoff.md" : undefined);
  };
  // What another AI is told to carry on this folder's conversation; read before the old one is replaced.
  ipcMain.handle(channels.handoffText, async (_event, nodeId: string, repoId: string, to?: unknown, asked?: unknown, named?: unknown): Promise<Handoff> => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = repoOf(node, repoId);
    const key = sessionKey(nodeId, repoId);
    // Another AI's talk for the one running now to take up ("Claude 대화 이어받기"): its summary only, nothing moves.
    if (node && repo && isAgentKind(asked)) {
      const read = await workflowOf(nodeId, repoId, false, undefined, undefined, asked).catch(() => undefined);
      const text = read?.ok ? await handoffLine(node, repo.path, read.workflow, agents[asked].short) : undefined;
      return text ? { text } : {};
    }
    // The AI the window says ran here, else the one launched here: never the PC's default (handoffSource).
    const from = handoffSource(named, sessionExecutor.get(key));
    if (!node || !repo || !from) return {};
    // Moving the chat: the conversation it leaves is kept to come back to, if its AI can be pointed back at it.
    const moving = isAgentKind(to) && to !== from;
    const reported = sessionExecutor.get(key) === from ? sessionRecords.get(key)?.path : undefined;
    const own = reported !== undefined && recordFits(from, reported) ? reported : undefined;
    const [read, id] = await Promise.all([
      workflowOf(nodeId, repoId, false, undefined, undefined, from).catch(() => undefined),
      moving && agentSpec(from).resumeIdCommand
        ? conversationOf(node, repo.path, from, own).catch(() => undefined)
        : undefined,
    ]);
    const left = leftChats.get(key) ?? new Map<AgentKind, { id: string; at: number }>();
    const back = moving ? left.get(to) : undefined;
    // Only a conversation this session wrote to: the folder's newest record of that AI may be months old (keepLeft).
    const opened = sessionOpenedAt.get(key);
    const recordAt = read?.ok && read.workflow.events.length > 0 ? Math.max(...read.workflow.events.map((event) => event.at)) : undefined;
    const ours = keepLeft(recordAt, opened?.agent === from ? opened.at : undefined);
    // Not known this time: an older one kept would be gone back to with an old "since".
    if (id !== undefined && ours) leftChats.set(key, left.set(from, { id, at: Date.now() }));
    else if (moving) left.delete(from);
    // Nothing of this session's to sum up: never an old conversation's. Going back to the new AI's own talk still goes on.
    if (!ours) return back ? { resume: back.id } : {};
    // Two minutes before the switch: a remote machine's clock, which stamps its record, may run behind this one's.
    const text = read?.ok ? await handoffLine(node, repo.path, read.workflow, agents[from].short, back && back.at - 2 * 60_000) : undefined;
    return { ...(text ? { text } : {}), ...(back ? { resume: back.id } : {}) };
  });
  ipcMain.handle(channels.codexModels, async (_event, nodeId: string) => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    if (!node?.home) return undefined;
    const cache = await machineOf(node).read(`${node.home}/.codex/models_cache.json`, 16 * 1024 * 1024).catch(() => undefined);
    return cache ? codexModelList(cache.toString("utf8")) : undefined;
  });

  /**
   * A `/login` in a folder's own Claude session since its start, read off its record: the account it is on now
   * (accountAfterLogin) told to the window, and its readings from then counted there (loginMoves). The session's config
   * folder's `.claude.json` is read once for the e-mail, and the other logins' folders for theirs; nothing else in
   * them is read, and nothing is kept or written to a log.
   */
  const loginHandled = new Map<string, number>();
  const noticeLogin = async (key: string, node: NodeConfig, record: { tail: string; now: number }, readAt: number): Promise<void> => {
    const launched = claudeLaunched.get(key);
    const login = launched && llmHost ? lastLogin(record.tail) : undefined;
    // The record is stamped by its own PC's clock: the start is put on that clock (record.now is that PC's time of the read).
    const started = launched ? launched.at + (record.now - readAt) : Infinity;
    if (!login || !launched || !llmHost || login.at <= started || login.at <= (loginHandled.get(key) ?? 0)) return;
    loginHandled.set(key, login.at);
    const host = llmHost;
    const accounts = host.accounts("claude");
    const home = node.home.replace(/[\\/]+$/, "");
    // Only the e-mail comes off another PC: the file may hold an MCP server's secrets (loginEmailScript).
    const emailOf = async (id: string): Promise<string | undefined> => {
      const file = `${isLoginAccount(id) ? loginDir("claude", home, id) : home}/.claude.json`;
      if (node.kind === "local") return loginEmail(await readFile(file, "utf8").catch(() => ""));
      if (node.kind !== "ssh") return undefined;
      const ran = await machineOf(node).run(loginEmailScript(file), { timeoutMs: 8000 }).catch(() => undefined);
      const email = ran && !ran.timedOut && ran.code === 0 ? ran.output.trim().split("\n")[0]?.trim() : undefined;
      return email || undefined;
    };
    // E-mails known: the other logins' own folders, and the PC's own login's unless this /login wrote there.
    const others = accounts.order.filter((id) => id !== launched.id && (isLoginAccount(id) || (id === DEFAULT_LOGIN && isLoginAccount(launched.id))));
    const [email, ...known] = await Promise.all([emailOf(launched.id), ...others.map(emailOf)]);
    const labels = Object.fromEntries(accounts.order.flatMap((id) => {
      const name = host.accountName("claude", id);
      return name ? [[id, name]] : [];
    }));
    const emails = Object.fromEntries(others.flatMap((id, at) => (known[at] ? [[id, known[at]!]] : [])));
    // Started again meanwhile (a limit's move, a pick): that start's account stands.
    if (claudeLaunched.get(key) !== launched) return;
    const now = accountAfterLogin(launched.id, email, labels, emails);
    claudeAccountOf.set(key, now.id);
    if (now.direct === undefined) claudeDirectOf.delete(key);
    else claudeDirectOf.set(key, now.direct);
    loginMoves.set(key, { session: login.session, from: launched.id, since: login.at, to: now.direct === undefined ? now.id : null });
    if (!window.isDestroyed()) window.webContents.send(channels.sessionAccount, key, "claude", now.id, now.direct, pinOf(key, "claude", accounts.order));
    void readUsage(node.kind === "local" ? "local" : node.id);
  };

  // Once per quiet (pet.ts), and only the tail: the page goes on meanwhile, and
  // takes "unknown" as output rhythm's own answer.
  // A bot's session reads by its own AI, and its own record.
  ipcMain.handle(channels.sessionTurn, async (_event, nodeId: string, repoId: string, workedMs: number, bot?: string): Promise<TurnEnd> => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = repoOf(node, repoId);
    if (!node || !repo) return "unknown";
    const slug = typeof bot === "string" ? bot : undefined;
    const executor = sessionExecutor.get(sessionKey(nodeId, repoId, false, slug)) ?? node.agent;
    const can = executor === "shell" ? undefined : agentSpec(executor).can;
    const format = can?.status === "record" ? can.transcript : null;
    if (format === null) return "unknown";
    const read = () => machineOf(node).recordTail(format, repo.path, ownerOf(nodeId, repoId, slug));
    // The folder's own Claude: a /login in it since its start is looked for in the same tail.
    const key = sessionKey(nodeId, repoId);
    const own = slug === undefined && executor === "claude" ? () => read().then((record) => {
      if (record) void noticeLogin(key, node, record, Date.now()).catch(() => undefined);
      return record;
    }) : read;
    return readTurn(own, format, workedMs);
  });

  // Asked before a limit's move to another account: only work cut off is told to go on there.
  ipcMain.handle(channels.turnCut, async (_event, nodeId: string, repoId: string): Promise<boolean | undefined> => {
    const node = requireNode(nodeId);
    const repo = node.repos.find((candidate) => candidate.id === repoId);
    const executor = sessionExecutor.get(sessionKey(nodeId, repoId)) ?? node.agent;
    const can = executor === "shell" ? undefined : agentSpec(executor).can;
    const format = can?.status === "record" ? can.transcript : null;
    if (!repo || format === null) return undefined;
    // This session's own record: another Claude in the folder may have written since.
    const reported = sessionRecords.get(sessionKey(nodeId, repoId))?.path;
    const own = reported !== undefined && recordFits(format, reported) ? reported : undefined;
    // Longer than that is a PC that cannot say: the move does not wait for it.
    const late = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 5000).unref());
    const record = await Promise.race([machineOf(node).recordTail(format, repo.path, undefined, own).catch(() => undefined), late]);
    return record && turnCut(format, record.tail);
  });

  // The session dialog's list of past conversations (spec C-5), newest first.
  ipcMain.handle(channels.pastConversations, async (_event, nodeId: string, repoId: string): Promise<PastConversation[] | null> => {
    const node = requireNode(nodeId);
    const repo = node.repos.find((candidate) => candidate.id === repoId);
    if (!repo) return [];
    return machineOf(node).past(repo.path, repo.label);
  });
  // The search window's look through what was said: one search over all its folders, a newer one stopping the last.
  let pastSearch: { run: number; stop: AbortController } | undefined;
  ipcMain.handle(channels.searchPast, async (_event, nodeId: string, repoId: string, query: string, run: number): Promise<PastFound[] | null> => {
    const node = requireNode(nodeId);
    const repo = node.repos.find((candidate) => candidate.id === repoId);
    if (!repo) return [];
    if (pastSearch?.run !== run) {
      pastSearch?.stop.abort();
      pastSearch = { run, stop: new AbortController() };
    }
    return machineOf(node).searchPast(repo.path, repo.label, query, pastSearch.stop.signal);
  });
  ipcMain.on(channels.searchPastStop, () => pastSearch?.stop.abort());

  // Watching starts only while the workflow view is open (renderer drives
  // this from setWorkflowWatching) and stops the moment it closes -- a view
  // nobody is looking at must not hold directory watchers open.
  ipcMain.on(channels.watchTranscripts, (_event, on: boolean) => {
    if (!on) {
      transcriptWatchers.stop();
      probePool.stop();
      // Nothing prunes this otherwise -- not a node removed, not a repo
      // renamed -- so the view closing is where a listing stops being a
      // claim about the machine and becomes a stale guess.
      probeCache.clear();
      return;
    }
    // Arms the pool: outside a view every probe falls back to the
    // per-operation path, so nothing pooled outlives the view.
    probePool.start();
    const targets: TranscriptTarget[] = nodes
      .list()
      .filter((node) => node.kind === "local")
      .flatMap((node) => node.repos.map((repo) => ({ nodeId: node.id, repoId: repo.id, dir: transcriptDir(repo.path) })));
    transcriptWatchers.start(targets);
  });

  ipcMain.on(channels.watchChat, (_event, key: string, nodeId: string, repoId: string, on: boolean) => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = repoOf(node, repoId);
    if (!on || typeof key !== "string" || !node || !repo) return unwatchChat(String(key));
    if (node.kind === "local") return watchChat(key, { nodeId, repoId, dir: transcriptDir(repo.path) });
    // The loop is sh; a Windows PC's chat keeps its 2.5 s read.
    if (node.windows) return unwatchChat(key);
    const executor = sessionExecutor.get(key) ?? node.agent;
    const format = executor === "shell" ? null : agentSpec(executor).can.transcript;
    if (format === "claude") watchRemoteChat(key, nodeId, `"$HOME"/.claude/projects/${posixQuote(projectSlug(repo.path))}`);
    // Codex writes its database item by item while it works: read once a second at most (each read asks only the new rows).
    else if (format === "codex") watchRemoteChat(key, nodeId, codexWatchList, 1000);
    else unwatchChat(key);
  });

  ipcMain.handle(channels.listDelegations, (): DelegationInfo[] => delegations);

  // Plan usage for the readout above ＋ PC 추가: this PC and every PC with a
  // session open, the newest reading per agent (the limits are the account's).
  // Claude's status line runs from the moment a session starts, but carries
  // rate_limits only after the first reply -- so a new session overwrites
  // the saved file with none. The last reading each place gave is kept and
  // used until that place has a new one.
  const lastUsage = new Map<string, Usage>();
  const reading = (place: string, now: Usage): Usage => {
    // Within a window a drop to 0 is a bad reading: keep this place's last real one (in memory only).
    // A conversation a /login moved counts for the account it is on now, not the one its file is named for.
    const moves = [...loginMoves.values()];
    const moved = (usage: Usage | undefined): Usage | undefined => usage?.claudeByAccount ? { ...usage, claudeByAccount: movedReadings(usage.claudeByAccount, moves) } : usage;
    const before = moved(lastUsage.get(place));
    now = moved(now)!;
    const merged: Usage = { ...before, ...now };
    for (const agent of usageLimitAgents) if (agent !== "claude" && before?.[agent] && now[agent]) merged[agent] = newerReading(before[agent], now[agent]!);
    const accounts = { ...before?.claudeByAccount, ...now.claudeByAccount };
    const back = llmHost?.accounts("claude").back;
    for (const [account, one] of Object.entries(now.claudeByAccount ?? {})) {
      const was = before?.claudeByAccount?.[account];
      if (was) accounts[account] = newerReading(was, one, undefined, back?.[account] === undefined ? undefined : back[account]! / 1000);
    }
    if (Object.keys(accounts).length > 0) merged.claudeByAccount = accounts;
    lastUsage.set(place, merged);
    return merged;
  };
  // A read of one place (`only`: "local" or a PC's id) keeps the others' last readings.
  // A remote read goes through the gate: one at a time per PC, at most one per 10 s;
  // with the workflow view closed (pool off) it is a one-shot exec, given up after 8 s.
  const usageGate = new UsageGate(10_000);
  const readUsage = async (only?: string): Promise<Usage> => {
    const remote = nodes.list().filter((node): node is Extract<NodeConfig, { kind: "ssh" }> => node.kind === "ssh" && hasReadySession(node.id));
    const kept = (place: string) => lastUsage.get(place) ?? {};
    const readings = await Promise.all([
      only === undefined || only === "local" ? localUsage().then((now) => reading("local", now)) : kept("local"),
      ...remote.map(async (node) => {
        if (only !== undefined && only !== node.id) return kept(node.id);
        const read = usageGate.run(node.id, async () => {
          const output = await readRemoteUsage(
            () => probePool.run(node.id, sshOptions(node), remoteUsageScript),
            async () => {
              const ran = await machineOf(node).run(remoteUsageScript, { timeoutMs: 8000 });
              return ran === undefined || ran.timedOut ? undefined : ran.output;
            },
            8000,
          );
          return output === undefined ? undefined : reading(node.id, splitRemoteUsage(output));
        }, () => void readUsage(node.id));
        return (await read) ?? kept(node.id);
      }),
    ]);
    // A PC whose session closed still counts with what it last said: the limits are the account's, and leaving it out
    // let another PC's bad reading (0 written after the limit was hit) stand alone until that PC came back.
    const read = new Set(["local", ...remote.map((node) => node.id)]);
    for (const [place, last] of lastUsage) if (!read.has(place)) readings.push(last);
    const usage = newestUsage(readings, llmHost?.accounts("claude").back);
    phoneHost?.api.usage(usageSummary(usage, Object.fromEntries(usageLimitAgents.map((kind) => [kind, agents[kind].label]))));
    // Pushed only when it changed: the status line saves on every reply, mostly the same numbers.
    const json = JSON.stringify(usage);
    if (json !== usageSent && !window.isDestroyed()) {
      usageSent = json;
      window.webContents.send(channels.usageChanged, usage);
    }
    return usage;
  };
  let usageSent = "";
  // The renderer reads usage only once a session is ready, after the first sessions have picked their account: this
  // PC's files are read once before the first pick (another PC's are not waited for), for at most 2 s.
  let firstLocalRead: Promise<unknown> | undefined;
  let firstLocalReadDone = false;
  spentAccounts = async (agent) => {
    if (!firstLocalReadDone) {
      firstLocalRead ??= readUsage("local").catch(() => undefined).finally(() => { firstLocalReadDone = true; });
      await Promise.race([firstLocalRead, new Promise((done) => setTimeout(done, 2000))]);
    }
    const back = llmHost!.accounts("claude").back;
    return accountsToSkip(agent, llmHost!.accounts(agent).spent, newestUsage([...lastUsage.values()], back).claudeByAccount, Date.now(), back);
  };
  ipcMain.handle(channels.usage, (_event, only?: unknown): Promise<Usage> => readUsage(typeof only === "string" ? only : undefined));
  // Each PC's last CPU counters, for the percent since; the footer asks about every 5 s while its list is open.
  const cpuSamples = new Map<string, CpuSample>();
  // Another PC is read only over a link already open (a terminal, or the pool a view holds), never a new one:
  // a PC not connected shows "—" rather than being dialled, or asking a key's passphrase, every 5 s.
  ipcMain.handle(channels.pcResources, async (_event, nodeId: unknown): Promise<PcResources | null> => {
    try {
      const node = nodes.list().find((candidate) => candidate.id === nodeId);
      if (!node) return null;
      const paths = node.repos.map((repo) => repo.path);
      let read: { resources: PcResources; cpu?: CpuSample };
      if (node.kind === "local") read = await localResources(paths, cpuSamples.get(node.id));
      else {
        // execOn has no timeout of its own; past 8 s the reading is dropped (the command ends there by itself).
        const output = await Promise.race([
          sharedRun.run(node.id, sshOptions(node), resourceScript(paths)),
          new Promise<undefined>((resolve) => setTimeout(resolve, 8000)),
        ]);
        if (output === undefined) return null;
        read = parseResources(output, cpuSamples.get(node.id));
      }
      if (read.cpu) cpuSamples.set(node.id, read.cpu);
      else cpuSamples.delete(node.id);
      return read.resources;
    } catch {
      return null; // sshOptions throws when the key cannot be resolved
    }
  });
  ipcMain.handle(channels.appMetrics, (): AppMetrics => {
    const metrics = app.getAppMetrics();
    return {
      memory: metrics.reduce((sum, metric) => sum + metric.memory.workingSetSize, 0) * 1024,
      cpu: metrics.reduce((sum, metric) => sum + metric.cpu.percentCPUUsage, 0),
    };
  });
  // Keep the computer awake: always ("on") or while the window reports AI at work ("working"). The mode is kept on disk.
  const awakeStore = new TextMapStore(join(userData, "keep-awake.json"));
  const awakeMode = (): KeepAwake => { const mode = awakeStore.get("mode"); return mode === "working" || mode === "on" ? mode : "off"; };
  let awakeBusy = false;
  let awakeBlocker: number | undefined;
  const applyAwake = () => {
    const mode = awakeMode();
    const want = mode === "on" || (mode === "working" && awakeBusy);
    if (want && awakeBlocker === undefined) awakeBlocker = powerSaveBlocker.start("prevent-app-suspension");
    else if (!want && awakeBlocker !== undefined) { powerSaveBlocker.stop(awakeBlocker); awakeBlocker = undefined; }
  };
  applyAwake();
  ipcMain.handle(channels.keepAwake, awakeMode);
  ipcMain.handle(channels.setKeepAwake, (_event, mode: unknown, busy: unknown) => {
    if (mode !== "off" && mode !== "working" && mode !== "on") return;
    if (mode !== awakeMode()) awakeStore.set("mode", mode);
    awakeBusy = busy === true;
    applyAwake();
  });
  ipcMain.handle(channels.lidAwake, () => readLidAwake());
  // The lid actions from before on was turned on here, so off puts the user's own choice back.
  const lidStore = new TextMapStore(join(userData, "lid-awake.json"));
  const lidMemory = {
    get: (): [number, number] | undefined => {
      const [ac, dc] = [lidStore.get("ac"), lidStore.get("dc")].map((text) => (text === undefined ? NaN : Number(text)));
      return Number.isInteger(ac) && Number.isInteger(dc) ? [ac!, dc!] : undefined;
    },
    set: (values: [number, number] | undefined) => { lidStore.set("ac", values ? String(values[0]) : ""); lidStore.set("dc", values ? String(values[1]) : ""); },
  };
  ipcMain.handle(channels.setLidAwake, (_event, on: unknown) => (typeof on === "boolean" ? setLidAwake(on, lidMemory) : readLidAwake()));
  // Coalesce simultaneous PC and phone requests; a refresh otherwise reads disk again.
  let tokenStatsRead: Promise<TokenStats> | undefined;
  const readTokenStats = (): Promise<TokenStats> => {
    // The folders registered on this PC name the projects; work in their subfolders counts as theirs.
    const rootsOf = (node: NodeConfig) => node.repos.map((repo) => ({ path: repo.path, label: repo.label }));
    const roots = nodes.list().filter((node) => node.kind === "local").flatMap(rootsOf);
    // Each other PC counts its own records over SSH, once per address however many entries name it.
    // ponytail: POSIX shells only, as the remote project scan; a Windows PC's usage there is not read.
    const others = new Map<string, NodeConfig[]>();
    for (const node of nodes.list()) if (node.kind === "ssh" && !node.windows) others.set(node.destination, [...others.get(node.destination) ?? [], node]);
    const now = new Date();
    tokenStatsRead ??= Promise.all([
      collectTokenStats(undefined, now, roots),
      ...[...others.values()].map(async ([node, ...same]) => {
        const ran = await machineOf(node!).run(remoteUsageCommand, { timeoutMs: 60_000 }).catch(() => undefined);
        const stats = ran && !ran.timedOut && ran.code === 0 ? await remoteTokenStats(ran.output, now, [node!, ...same].flatMap(rootsOf)).catch(() => undefined) : undefined;
        return { pc: node!.label, stats };
      }),
    ]).then(([local, ...read]) => mergeTokenStats(local as TokenStats, read as Array<{ pc: string; stats?: TokenStats }>))
      .finally(() => { tokenStatsRead = undefined; });
    return tokenStatsRead;
  };
  ipcMain.handle(channels.tokenStats, () => readTokenStats());
  // Claude's and Antigravity's status lines save this PC's usage on every reply: read it as it lands, not on a timer.
  let usageSoon: ReturnType<typeof setTimeout> | undefined;
  try {
    const homeWatch = fsWatch(homedir(), { persistent: false }, (_event, name) => {
      if (name !== null && accountOfUsageFile(name) === undefined && name !== agyUsageFile) return;
      clearTimeout(usageSoon);
      usageSoon = setTimeout(() => void readUsage("local"), 500);
    });
    // An FSWatcher error with no listener is thrown in main and takes the app down.
    homeWatch.on("error", () => homeWatch.close());
    app.once("will-quit", () => {
      homeWatch.close();
      clearTimeout(usageSoon);
      usageGate.clear();
    });
  } catch {
    // No watch on this home: the minute timer and turn ends still read it.
  }

  /**
   * Claude Code's own `/usage`, so the rail's battery is right even when
   * Claude was last used outside Lepons (the status line saves only on a reply
   * here). Run on this PC only, and only while a Claude session of this PC is
   * open: once when that first holds after Lepons starts, then every 4 hours,
   * and once more after a window's reset time passes. No conversation, no
   * tokens; no record is kept. What it reads goes into the usage file in the
   * status line's shape, so the watch above shows it and the next reply's
   * reading, being newer, takes over.
   */
  const USAGE_ASK_MS = 4 * 60 * 60 * 1000;
  let usageAskedAt = 0;
  let usageAsking = false;
  const claudeOpenHere = () =>
    [...sessions].some(([key, session]) => key.startsWith(`${localNodeId}::`) && !key.endsWith("::terminal") && sessionExecutor.get(key) === "claude" && session.state.kind === "ready");
  const askClaudeUsage = () => new Promise<void>((done) => {
    const launch = localLaunch(`claude -p --no-session-persistence --strict-mcp-config "/usage"`);
    const child = spawn(launch.file, launch.args, { cwd: tmpdir(), env: sanitizedRunEnv(), shell: launch.shell, windowsHide: true });
    let output = "";
    const timer = setTimeout(() => child.kill(), 60_000);
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
    child.on("error", () => { clearTimeout(timer); done(); });
    child.on("close", () => {
      clearTimeout(timer);
      const read = parseUsageCommand(output);
      if (!read) return done();
      void writeFile(join(homedir(), claudeUsageFile), asStatusLineInput(read)).catch(() => undefined).finally(done);
    });
    child.stdin.end();
  });
  const usageTick = () => {
    // The PC's own login taken out of the list reads nothing: its file would only bring it back into the battery.
    if (usageAsking || !claudeOpenHere() || llmHost?.accounts("claude").noDefault) return;
    const now = Date.now();
    const local = lastUsage.get("local")?.claude;
    const resetSince = [local?.fiveHour, local?.week].some((w) => w?.resetsAt !== undefined && w.resetsAt * 1000 > usageAskedAt && w.resetsAt * 1000 <= now);
    if (usageAskedAt !== 0 && now - usageAskedAt < USAGE_ASK_MS && !resetSince) return;
    usageAskedAt = now;
    usageAsking = true;
    void askClaudeUsage().finally(() => { usageAsking = false; });
  };
  const usageTimer = setInterval(usageTick, 60_000);
  usageTimer.unref();
  app.once("will-quit", () => clearInterval(usageTimer));

  // Which agents on a PC get lepons, ticked on the map. Applied at once
  // where a share is open: registered for the ticked, removed for the rest.
  ipcMain.handle(channels.setMcpAgents, async (_event, nodeId: string, agents: AgentKind[]) => {
    const node = requireNode(nodeId);
    const valid = agents.filter(isAgentKind);
    mcpAgents.set(node.id, valid);
    if (shares.has(nodeId)) {
      await ensureRegistered(nodeId);
      await syncBridge(nodeId);
      shareChanged(nodeId);
    }
    return shareStatusOf(nodeId);
  });

  ipcMain.handle(
    channels.setGrant,
    async (_event, nodeId: string, repoWireId: string, allowed: boolean): Promise<ShareStatus> => {
      grants.set(nodeId, repoWireId, allowed);
      let openError: string | undefined;
      // The endpoint is every connected PC's, lines or none (the browser tools
      // need it without a share): a line opens it if this node had none, and
      // the last line going takes only the tools bridge away (syncBridge), the
      // endpoint and its registrations staying. What it lists follows grants.
      // A share whose registration failed is retried too: drawing the line
      // again is the one gesture an operator would think to try.
      if (allowed && (!shares.has(nodeId) || registrationErrors.has(nodeId))) {
        const opened = !shares.has(nodeId);
        // A cut just before this may still be removing the old entries there.
        await unregistering.get(nodeId);
        // Why it did not open (a PC that is off, say) is kept for the map:
        // shareStatusOf only knows about shares that are open.
        openError = (await enableShareFor(nodeId)).error;
        // An agent reads its MCP servers once, when it starts (checked: a
        // server added under a running Claude is absent from its /mcp, and
        // a Codex started before the share has no LEPONS_TOKEN). Those
        // already running here are offered a restart that keeps the
        // conversation; nothing restarts without the operator's click.
        if (opened && shares.has(nodeId) && !registrationErrors.has(nodeId)) {
          const running = [...sessions.keys()].filter((key) =>
            (key === nodeId || key.startsWith(`${nodeId}::`)) &&
            sessions.get(key)?.state.kind === "ready" &&
            sessionExecutor.get(key) !== "shell");
          if (running.length > 0) shareChanged(nodeId, [], running);
        }
      }
      else {
        await syncBridge(nodeId);
        // The last line gone: an outage still being shown is no share's any more; the retry goes on quietly.
        if (grants.for(nodeId).size === 0 && shareOutages.delete(nodeId)) shareChanged(nodeId);
      }
      const status = shareStatusOf(nodeId);
      return openError !== undefined && !status.enabled ? { ...status, error: openError } : status;
    },
  );

  // Reopening a node's share at startup (below, once enableShareFor exists)
  // races the renderer's first question about it. Answering only once that
  // node's attempt has settled is what keeps the rail from saying "not
  // shared" about a machine that is seconds away from being exactly that.
  const restoring = new Map<string, Promise<ShareStatus>>();

  /**
   * Which of these sessions run a Claude older than the node's share's
   * tunnel, and so may have given up on lepons while it was gone. Asked of
   * the machine itself, in one round trip; see olderThanTunnel. Without tmux
   * there is no age to ask for: the session is connected and Claude was
   * launched in it, which is as far as can be seen from here.
   */
  const staleClaudeSessions = async (nodeId: string, keys: string[]): Promise<string[]> => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const backAt = shareBackAt.get(nodeId);
    if (node?.kind !== "ssh" || backAt === undefined || !shares.has(nodeId)) return [];
    const claude = keys.filter((key) => sessions.get(key)?.state.kind === "ready" && sessionExecutor.get(key) === "claude");
    if (claude.length === 0 || !node.useTmux) return claude;
    const names = claude.map((key) => tmuxSessionName(tmuxScope(key, "claude")));
    const listing = await machineOf(node).run(`${onEachServer((tmux) => `${tmux} list-sessions -F '#{session_name} #{session_created}' 2>/dev/null`, node.darwin)}; echo "@now $(date +%s)"`, { login: true });
    if (listing === undefined) return [];
    const older = new Set(olderThanTunnel(listing.output, names, (Date.now() - backAt) / 1000));
    return claude.filter((_key, index) => older.has(names[index]!));
  };

  /** Long enough for a Claude to reach lepons again by itself: its own retries are 5 over about 31 s. */
  const MCP_HEAL_WAIT_MS = 40_000;
  /**
   * Of these sessions, the Claudes older than the share's return (staleClaudeSessions) that have not reached lepons
   * since it, MCP_HEAL_WAIT_MS on: the window restarts each with its conversation once idle. Nothing is typed into
   * them -- /mcp reconnect all typed by reading the screen piled up in prompts, and an old Claude reconnected 0 of 3.
   * Since the return rather than since now: a reattached Claude seen after it never lost lepons.
   */
  const healCutOff = (nodeId: string, keys: string[]): void => {
    const since = shareBackAt.get(nodeId);
    void staleClaudeSessions(nodeId, keys).then((stale) => {
      if (stale.length === 0 || since === undefined) return;
      setTimeout(() => {
        // Down again, or back again since: that return asks afresh.
        if (!shares.has(nodeId) || shareBackAt.get(nodeId) !== since) return;
        const cut = cutOff(stale, mcpSeenAt, since).filter((key) => sessions.get(key)?.state.kind === "ready" && sessionExecutor.get(key) === "claude");
        if (cut.length > 0) shareChanged(nodeId, cut);
      }, MCP_HEAL_WAIT_MS).unref();
    });
  };

  /** A share back after an outage: the Claude sessions open there may have lost lepons. */
  const shareBack = (nodeId: string): void => {
    shareBackAt.set(nodeId, Date.now());
    healCutOff(nodeId, [...sessions.keys()].filter((key) => key === nodeId || key.startsWith(`${nodeId}::`)));
  };

  /**
   * A session connecting is what shows a node is reachable with an agent on
   * it. A share down there stops being a machine that is off and becomes
   * something to fix: shown, retried at once, and told if it stays down.
   * With the share up, a reattached Claude older than it is restarted if it
   * lost lepons (healCutOff).
   */
  const onSessionState = (nodeId: string, key: string, state: SessionState, fresh: boolean, session: Session): void => {
    // An ended session's approvals and the tabs it drove go with it -- not a reopened one's, on a late close of the old.
    const current = sessions.get(key);
    if (state.kind === "closed" && (current === undefined || current === session)) {
      gate.endSession(key);
      hookCards.endSession(key);
      browser.endSession(key);
      void desktop.endSession(key);
      // A CLI that outlives the drop in tmux sends no new SessionStart when it is reattached.
      if (!survivesDisconnect.has(key)) {
        sessionRecords.delete(key);
        mcpSeenAt.delete(key);
      }
    }
    const outage = shareOutages.get(nodeId);
    if (outage) {
      if (state.kind === "ready") {
        // Counted from now: the time the machine was simply off was not a
        // failure anyone could act on.
        Object.assign(outage, { since: Date.now(), attempts: 0, told: false });
        retryShareNow(nodeId);
      }
      shareChanged(nodeId);
      return;
    }
    // Another PC's endpoint opens with its first session, lines or none (a PC
    // with lines and autoConnect on opened at start). With lines it is retried
    // and told like any outage; with none, quietly (beginOutage).
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    if (state.kind === "ready" && node?.kind === "ssh" && !shares.has(nodeId)) {
      if (beginOutage(shareOutages, nodeId, grants.for(nodeId).size > 0, Date.now())) shareChanged(nodeId);
      retryShareNow(nodeId);
      return;
    }
    if (state.kind === "ready" && !fresh) healCutOff(nodeId, [key]);
  };

  /**
   * Puts a node's endpoint back after the connection under it died.
   *
   * Losing it is not a state the operator should have to notice, let alone
   * repair: an agent already talking to this endpoint loses its tools mid
   * conversation, and its transcript keeps naming them, so the next request is
   * rejected outright. Backing off rather than hammering, because the usual
   * reason a forward dies is that the machine went away.
   */
  const reopening = new Map<string, ReturnType<typeof setTimeout>>();
  const reopenLater = (nodeId: string, wait = 2000): void => {
    if (reopening.has(nodeId)) return;
    reopening.set(
      nodeId,
      setTimeout(() => {
        reopening.delete(nodeId);
        // Nothing to put back if something already reopened it (a PC removed
        // meanwhile had this timer cleared by stopShare).
        if (shares.get(nodeId)?.tunnel !== undefined) {
          if (shareOutages.delete(nodeId)) shareChanged(nodeId);
          return;
        }
        tryReopen(nodeId, Math.min(wait * 2, 60_000));
      }, wait),
    );
  };

  // One try at a time per node: a click landing while a scheduled try is
  // still dialling would open a second endpoint and tunnel beside the first.
  const reopenInFlight = new Set<string>();
  const tryReopen = (nodeId: string, nextWait: number): void => {
    if (reopenInFlight.has(nodeId)) return;
    reopenInFlight.add(nodeId);
    void enableShareFor(nodeId)
      .then((status) => {
        if (!status.enabled && keepTrying(nodeId, status.error)) reopenLater(nodeId, nextWait);
      })
      // Thrown only for a node removed meanwhile, which has nothing to put back.
      .catch(() => undefined)
      .finally(() => reopenInFlight.delete(nodeId));
  };

  /** One failed try at putting a share back; whether to try again. */
  const keepTrying = (nodeId: string, reason: string | undefined): boolean => {
    const outage = shareOutages.get(nodeId);
    // No outage: a PC with no lines, retried quietly -- but not after a refusal retrying only repeats (fail2ban).
    if (!outage) {
      const retry = quietRetry(reason, hasReadySession(nodeId));
      console.log(`endpoint for ${nodeId} not up (${reason ?? "unknown"})${retry ? ", retrying" : ""}`);
      return retry;
    }
    const { retry, tell } = failedTry(outage, reason, Date.now(), hasReadySession(nodeId));
    shareChanged(nodeId);
    if (tell) void tellShareDown(nodeId, outage.reason, !retry);
    return retry;
  };

  const retryShareNow = (nodeId: string): void => {
    clearTimeout(reopening.get(nodeId));
    reopening.delete(nodeId);
    tryReopen(nodeId, 2000);
  };
  ipcMain.on(channels.retryShare, (_event, nodeId: string) => retryShareNow(nodeId));

  // Turned off on purpose, so nothing is being put back any more: no retry
  // pending, and no warning left saying one is.
  const stopShare = (nodeId: string): void => {
    closeShare(nodeId);
    clearTimeout(reopening.get(nodeId));
    reopening.delete(nodeId);
    shareBackAt.delete(nodeId);
    if (shareOutages.delete(nodeId)) shareChanged(nodeId);
  };

  const tellShareDown = async (nodeId: string, reason: string | undefined, stopped: boolean): Promise<void> => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    if (!node || !mainWindow || mainWindow.isDestroyed()) return;
    // A reason code reads through its label; anything else -- a key problem
    // worded by ensureKeyReady -- is shown as it came.
    const label = reason === undefined ? t("reason.unreachable") : t(`reason.${reason}`);
    const { response } = await appDialog(mainWindow, {
      type: "warning",
      message: t("share.downTitle", { machine: machineLabel(node) }),
      detail: t(stopped ? "share.downStopped" : "share.downRetrying", {
        reason: label === `reason.${reason}` ? (reason ?? "") : label,
      }) + (reason === "forward_denied" ? `\n\n${t("share.forwardDeniedFix")}` : ""),
      buttons: [t("share.retryNow"), t("common.close")],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) retryShareNow(nodeId);
  };

  ipcMain.handle(channels.shareStatus, async (_event, nodeId: string) => {
    await restoring.get(nodeId);
    return shareStatusOf(nodeId);
  });
  // One attempt at a time per node, whoever asks -- the launch restore, a
  // line drawn, the backoff, the popup's button. Two at once each opened an
  // endpoint and a tunnel; the second lost the stable port to the first and
  // the first was never closed, its onLost able to take the live share down.
  const enabling = new Map<string, Promise<ShareStatus>>();
  // The bot scheduler, for the hook below: made later in this function.
  let botRuns: BotScheduler | undefined;
  const enableShareFor = (nodeId: string): Promise<ShareStatus> => joinRunning(enabling, nodeId, async () => {
    const status = await openShare(nodeId);
    // The PC was removed while this was still dialling: stopShare found
    // nothing open then, so it is closed now that there is.
    if (!shares.has(nodeId) || nodes.list().some((node) => node.id === nodeId)) return status;
    stopShare(nodeId);
    return shareStatusOf(nodeId);
  });
  const openShare = async (nodeId: string): Promise<ShareStatus> => {
    const node = requireNode(nodeId);
    const key = await machineOf(node).ready();
    if (!key.ok) return { enabled: false, error: key.reason };
    closeShare(nodeId);
    // Both the token and the port are stable across launches, so the line the
    // operator pasted on the node keeps working instead of rotting overnight.
    const wanted = preferredSharePort(nodeId);
    const readySessions = () => [...sessions].filter(([, session]) => session.state.kind === "ready").map(([key]) => key);
    const endpoint = await startMcpEndpoint(buildCatalog(nodeId), delegationHub(nodeId), {
      token: tokens.for(nodeId),
      ...(node.kind === "local" ? { port: wanted } : {}),
      // Seen, for healCutOff: a session's own requests only, a delegated run's naming none.
      onCall: (header) => {
        const caller = callerSession(header, nodeId, readySessions());
        if (caller.ok) mcpSeenAt.set(caller.key, Date.now());
      },
      // A delegated run's NO_SESSION_KEY names no session: released.
      hook: (body, header, gone, sent) => {
        const caller = callerSession(header, nodeId, readySessions());
        if (!caller.ok) return Promise.resolve(RELEASE);
        // A SessionStart is remembered and answered at once, never held.
        const record = recordAfter(sessionRecords.get(caller.key), body, sent, Date.now());
        if (record) {
          sessionRecords.set(caller.key, record);
          return Promise.resolve(RELEASE);
        }
        const bot = bots.list().find((one) => botKey(one) === caller.key);
        // ponytail: only Claude's PermissionRequest hook can allow a run's requests; Codex/OpenCode bots that ask in chat also ask in runs (normalPermit).
        // The deny list (botDenyFlag's --disallowedTools) still applies during this auto-allow: Claude refuses those tools before any hook.
        // Only while nobody has typed there since the run did: the person's own turns (PC or phone, lastInputAt) still ask.
        const typedAt = bot && botRuns?.runTypedAt(bot.id);
        if (scheduledAllow({ bot, card: hookCardOf(body), typedAt, lastInput: lastInputAt.get(caller.key) })) return Promise.resolve(hookReply(body, { do: "allow" }));
        return hookCards.hold(caller.key, body, gone);
      },
    }, {
      nodeId,
      aiSessions: readySessions,
      sessions: () => reachableSessions(phoneHost?.deps.sessions() ?? [], candidateRepos(), nodeId, grants.for(nodeId)),
      browser,
      // This PC's screen only: a remote PC's endpoint never lists desktop_* tools.
      ...(nodeId === localNodeId && desktopSupported ? { desktop } : {}),
      onRead: readRelay(
        (wireId) => buildCatalog(nodeId).find(wireId) !== undefined,
        (wireId) => readSource(candidateRepos(), wireId),
        (read) => { if (!window.isDestroyed()) window.webContents.send(channels.repoRead, read); },
      ),
    });

    if (node.kind === "local") {
      // No tunnel: the agent runs on this machine and reaches the port as is.
      shares.set(nodeId, { endpoint });
      await ensureRegistered(nodeId);
      void syncBridge(nodeId);
      return shareStatusOf(nodeId);
    }

    const tunnel = await openReverseTunnel(sshOptions(node), endpoint.port, wanted, () => {
      // Torn down before the retry is queued: a dead tunnel left in `shares`
      // still looks like a live one to everything that asks, including the
      // retry's own "is this already open" check.
      closeShare(nodeId);
      // With no lines, no outage: retried quietly (keepTrying).
      beginOutage(shareOutages, nodeId, grants.for(nodeId).size > 0, Date.now());
      shareChanged(nodeId);
      reopenLater(nodeId);
    });
    if (!tunnel.ok) {
      await endpoint.close();
      return { enabled: false, error: tunnel.reason };
    }
    shares.set(nodeId, { endpoint, tunnel: tunnel.tunnel });
    // An outage ends the moment the tunnel is back, whichever path brought
    // it back: the backoff, the popup's button, or a line drawn again.
    const wasDown = shareOutages.delete(nodeId);
    if (wasDown) shareChanged(nodeId);

    // Register it on the node ourselves. The line was only ever shown because
    // there was nothing to run it with; there is a connection right here.
    await ensureRegistered(nodeId);
    void syncBridge(nodeId);
    if (wasDown && !registrationErrors.has(nodeId)) shareBack(nodeId);
    return shareStatusOf(nodeId);
  };

  // A grant outlives the process; the thing that serves it does not. The
  // endpoint runs in this app and the node reaches it through an SSH forward
  // that dies with us, so a restart leaves every line on the map drawn with
  // nothing listening behind it -- and drawing a line is the only gesture that
  // opens one, so an operator who already drew theirs has no way back.
  //
  // Per node rather than one batch: a machine that is off costs a connect
  // timeout, and one sleeping laptop should not hold up the others.
  grants.prune(new Set(nodes.list().map((node) => node.id)), new Set(candidateRepos().map((repo) => repo.wireId)));
  for (const node of nodes.list()) {
    // This PC's endpoint always opens. Another PC set not to connect at start, or one with no line to put back, is
    // left alone until a session there is up; see onSessionState.
    if (node.kind === "ssh" && (grants.for(node.id).size === 0 || node.autoConnect === false)) continue;
    restoring.set(node.id, enableShareFor(node.id).then((status) => {
      // Back after Lepons itself was away: a Claude left running there in
      // tmux lost its lepons server meanwhile -- see staleClaudeSessions.
      if (status.enabled) shareBackAt.set(node.id, Date.now());
      // A machine that cannot be reached at launch is retried like any
      // outage: quietly, until a session there shows it is reachable.
      else if (node.kind === "ssh") {
        shareOutages.set(node.id, { since: Date.now(), attempts: 0, told: false });
        if (keepTrying(node.id, status.error)) reopenLater(node.id);
      }
      return shareStatusOf(node.id);
    }));
  }

  /**
   * Opens a file the way the operator's machine already knows how to --
   * their editor for code, their reader for a PDF -- rather than growing a
   * viewer of our own that would be worse at every one of those.
   *
   * A remote file has to travel first: it comes over the connection already
   * open, base64 so binaries survive, into a temp copy. That copy is a
   * snapshot for reading; editing it changes nothing on the node, which is
   * why the reply says where it landed.
   */
  /** A path's size, or that it is a folder or not there: on this PC by stat, on another by one shell line. */
  const sizeOn = async (node: NodeConfig, path: string): Promise<number | "dir" | "missing"> => {
    // Named by an AI's answer or a printed line: a share or device path here would connect out and offer this PC's
    // credentials (localPath). Another PC's `//host` is no folder worth that risk there either.
    if (node.kind === "local" ? !localPath(path, process.platform === "win32") : /^[\\/]{2}/.test(path)) return "missing";
    if (node.kind === "local") {
      return stat(path).then((info) => (info.isDirectory() ? "dir" as const : info.size), () => "missing" as const);
    }
    const quoted = posixQuote(path);
    const ran = await machineOf(node).run(`if [ -d ${quoted} ]; then echo dir; elif [ -f ${quoted} ]; then wc -c < ${quoted}; else echo missing; fi`);
    const said = ran?.output.trim() ?? "";
    return said === "dir" ? "dir" : /^\d+$/.test(said) ? Number(said) : "missing";
  };
  /** Why a file could not be read, one reason and the full path: not there, a folder, or over the 10MB a preview takes. */
  const unreadable = async (node: NodeConfig, path: string, known?: number | "dir" | "missing"): Promise<string> => {
    const size = known ?? await sizeOn(node, path);
    const shown = machineOf(node).nativePath(path);
    if (size === "missing") return t("files.missing", { path: shown });
    if (size === "dir") return t("files.isFolder", { path: shown });
    if (size > previewLimit) return t("files.tooBig", { size: `${(size / 1024 / 1024).toFixed(1)}MB`, path: shown });
    return t("files.unreadable", { path: shown });
  };
  /**
   * A path an agent printed, before a tab opens it: there as written, or, when
   * not, the one file in its folder whose path ends the same (an agent that
   * cd'ed into a subfolder prints paths from there). Else why not, plainly.
   */
  ipcMain.handle(channels.locateFile, async (_event, nodeId: string, path: string, root: string, folder?: boolean, anySize?: boolean): Promise<{ ok: true; path: string; folder?: true } | { ok: false; error: string }> => {
    const node = requireNode(nodeId);
    if (typeof path !== "string" || path === "") return { ok: false, error: t("files.missing", { path: String(path) }) };
    let at = path;
    let size = await sizeOn(node, at);
    const base = typeof root === "string" ? root.replace(/\/+$/, "") : "";
    if (size === "missing" && base !== "" && at.startsWith(`${base}/`)) {
      const relative = at.slice(base.length + 1);
      const files = await machineOf(node).allFiles(base, phoneHost?.showHidden() === true && "safe");
      // A folder is found the same way, among the folders those files sit in: an agent printing from a subfolder
      // ("산출물/05_실험/") names it from there.
      const candidates = folder === true ? [...new Set(files.flatMap((file) => file.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))))] : files;
      const hits = candidates.filter((entry) => entry === relative || entry.endsWith(`/${relative}`));
      if (hits.length === 1) {
        at = `${base}/${hits[0]}`;
        size = await sizeOn(node, at);
      }
    }
    if (size === "dir") return { ok: true, path: at, folder: true };
    // One that looked like a folder is said to be a missing folder, not a missing file.
    if (size === "missing" && folder === true) return { ok: false, error: t("files.folderMissing", { path: machineOf(node).nativePath(at) }) };
    if (size === "missing" || (size > previewLimit && anySize !== true)) return { ok: false, error: await unreadable(node, at, size) };
    return { ok: true, path: at };
  });
  // A printed folder on this PC opens in its own file manager. Another PC's
  // never does: there is none of its own here (the rail's tree shows it).
  ipcMain.handle(channels.openFolder, async (_event, nodeId: string, path: string): Promise<string | undefined> => {
    const node = requireNode(nodeId);
    if (node.kind !== "local" || typeof path !== "string" || path === "") return t("files.folderMissing", { path: String(path) });
    if ((await sizeOn(node, path)) !== "dir") return t("files.folderMissing", { path: normalize(path) });
    const failure = await shell.openPath(normalize(path));
    return failure === "" ? undefined : failure;
  });

  const openNodeFile = async (nodeId: string, path: string): Promise<string | undefined> => {
    const node = requireNode(nodeId);
    if (node.kind === "local") {
      const failure = await shell.openPath(path);
      return failure === "" ? undefined : failure;
    }
    // Copied down whole, at any size (a big spreadsheet too), as a download is: not read through the preview cap.
    const local = join(app.getPath("temp"), "lepons", nodeId.replace(/[^A-Za-z0-9_.-]/g, "-"));
    await mkdir(local, { recursive: true });
    const target = join(local, path.split("/").pop() ?? "file");
    const copyFailure = await machineOf(node).saveCopy(path, target);
    if (copyFailure !== undefined) return copyFailure;
    const failure = await shell.openPath(target);
    return failure === "" ? undefined : failure;
  };

  /**
   * Saves a copy of a file from any node to wherever the operator picks.
   * Undefined when it was saved or the operator cancelled -- both are the
   * operator's own answer -- otherwise the reason it could not be.
   */
  const downloadNodeFile = async (nodeId: string, path: string): Promise<string | undefined> => {
    const node = requireNode(nodeId);
    let dir: string;
    try { dir = app.getPath("downloads"); } catch { dir = app.getPath("home"); }
    const picked = await dialog.showSaveDialog({
      title: t("files.download"),
      defaultPath: join(dir,path.split(/[\\/]/).pop() ?? "file"),
      filters: saveFilters(path),
    });
    if (picked.canceled || !picked.filePath) return undefined;
    return machineOf(node).saveCopy(path, savedName(picked.filePath, path, existsSync));
  };
  ipcMain.handle(channels.downloadFile, (_event, nodeId: string, path: string) => downloadNodeFile(nodeId, path));
  // A file only its own program shows (an Office or 한글 file's card), opened there: another PC's as a copy here.
  ipcMain.handle(channels.openInApp, (_event, nodeId: string, path: string) => openNodeFile(nodeId, path));

  /**
   * Editing a file in a pane. The path comes from the page, so this is where
   * it is held to the node's registered folders -- the same rule makeFile
   * follows -- rather than trusted.
   */
  const onNodeDisk = async <T>(
    nodeId: string,
    path: string,
    use: (store: FileStore) => Promise<T>,
  ): Promise<T | { ok: false; reason: "outside" | "unreachable"; detail?: string }> => {
    const node = requireNode(nodeId);
    const inside = containingRepo(node.repos, path) !== undefined;
    if (!inside) return { ok: false, reason: "outside" };
    return machineOf(node).withFiles(use);
  };
  ipcMain.handle(channels.openForEdit, (_event, nodeId: string, path: string): Promise<EditOpenResult> =>
    onNodeDisk(nodeId, path, (store) => openForEdit(store, path)),
  );
  ipcMain.handle(
    channels.saveEdited,
    (_event, nodeId: string, path: string, edit: EditedText, force: boolean): Promise<EditSaveResult> => {
      const valid = typeof edit?.text === "string" && typeof edit.hash === "string" &&
        (edit.eol === "\n" || edit.eol === "\r\n") && typeof edit.bom === "boolean";
      if (!valid) return Promise.resolve({ ok: false, reason: "write_failed", detail: "bad edit" });
      return onNodeDisk(nodeId, path, (store) => saveEdited(store, path, edit, force === true));
    },
  );

  // Native rather than drawn in the page: it is the menu the OS already
  // teaches, it cannot be clipped by the rail's edge, and it costs no markup.
  ipcMain.handle(channels.fileMenu, (event, nodeId: string, path: string, isDirectory: boolean, canPaste: boolean, pinned?: boolean, count = 1) => {
    const node = requireNode(nodeId);
    // A registered folder's own row is its top level: things land there,
    // but cutting, renaming or deleting it would act on the registration,
    // which is the rail's to change.
    const repo = containingRepo(node.repos, path);
    const root = registeredAt(node.repos, path);
    if (!repo && !root) return;
    const base = (repo ?? root)!.path.replace(/\/+$/, "");
    const send = (action: EntryAction) => () => event.sender.send(channels.fileAction, action, nodeId, path, isDirectory);
    const rail = (action: RepoAction) => () => event.sender.send(channels.repoAction, action, nodeId, root!.id);
    // As the operator's own tools spell it: backslashes on Windows here, and
    // the node's own slashes there.
    const native = machineOf(node).nativePath;
    const copyText = (text: string) => () => clipboard.writeText(text);
    // This machine's own file manager. A remote node has none here, and a
    // file from one is a download away.
    const reveal: MenuItemConstructorOptions[] = node.kind === "local"
      ? [{
          label: t(process.platform === "darwin" ? "files.revealFinder" : process.platform === "win32" ? "files.revealExplorer" : "files.revealFiles"),
          click: () => shell.showItemInFolder(normalize(path)),
        }]
      : [];
    const pickUp: MenuItemConstructorOptions[] = [
      // Picked up here, so files copied in Explorer before it are not what a paste brings.
      { label: t("files.cut"), click: () => { forgetClipboardFiles(); send("cut")(); } },
      { label: t("files.copy"), click: () => { forgetClipboardFiles(); send("copy")(); } },
    ];
    const groups: MenuItemConstructorOptions[][] = repo && count > 1 ? [
      [{ label: t("files.picked", { count }), enabled: false }],
      pickUp,
      [{ label: t("files.delete"), click: send("delete") }],
    ] : [
      root && !root.worktree ? [{ label: t("worktree.add"), click: rail("worktree") }, { label: t("compare.menu"), click: rail("compare") }] : [],
      root ? [{ label: t("rail.openTerminal"), click: rail("terminal") }, { label: t("changes.tab"), click: rail("changes") }, { label: t("lapse.tab"), click: rail("lapse") }] : [],
      isDirectory
        ? [{ label: t("files.newFile"), click: send("newFile") }, { label: t("files.newFolder"), click: send("newFolder") }, ...reveal]
        : [
            { label: t("files.openToSide"), click: send("openToSide") },
            {
              label: t("files.download"),
              click: () => {
                void downloadNodeFile(nodeId, path).then((failure) => {
                  if (failure) void appDialog(mainWindow, { type: "error", message: t("files.downloadFailed", { detail: failure }) });
                });
              },
            },
            // What a plain click used to do, before every file opened in a pane:
            // still wanted for formats only another program can show.
            {
              label: t(node.kind === "local" ? "files.open" : "files.openCopy"),
              click: () => {
                void openNodeFile(nodeId, path).then((failure) => {
                  if (failure) void appDialog(mainWindow, { type: "error", message: failure });
                });
              },
            },
            ...reveal,
          ],
      [
        ...(repo ? pickUp : []),
        ...(isDirectory ? [{ label: t("files.paste"), enabled: canPaste === true || clipboard.availableFormats().includes("text/uri-list"), click: send("paste") }] : []),
      ],
      [
        { label: t("files.copyPath"), click: copyText(native(path)) },
        ...(repo ? [{ label: t("files.copyRelativePath"), click: copyText(native(path.slice(base.length + 1))) }] : []),
      ],
      repo ? [{ label: t("files.rename"), click: send("rename") }, { label: t("files.delete"), click: send("delete") }] : [],
      // The registration's own: where it sits on the rail, its name there, and taking it off.
      root ? [{ label: t(pinned ? "rail.unpin" : "rail.pin"), click: rail("pin") }, { label: t("rail.renameFolder"), click: rail("rename") }] : [],
      root ? [{ label: t("rail.removeFolder"), click: rail("remove") }] : [],
    ];
    Menu.buildFromTemplate(
      groups
        .filter((group) => group.length > 0)
        .flatMap((group, index) => (index === 0 ? group : [{ type: "separator" as const }, ...group])),
    ).popup({ window: BrowserWindow.fromWebContents(event.sender) ?? undefined });
  });

  /**
   * The tree's own file operations, on whichever machine the entry is on.
   * Kept inside the folders the operator registered -- checked here, not
   * trusted from the page -- and a failure is said here, in Lepons's own dialog.
   */
  const entryFailed = (detail: string): { ok: boolean } => {
    void appDialog(mainWindow, { type: "error", message: t("files.actionFailed"), detail });
    return { ok: false };
  };
  const entryDone = (done: Changed): { ok: boolean } =>
    done.ok ? { ok: true } : entryFailed(done.detail ?? t(done.reason === "name_taken" ? "files.nameTaken" : "reason.unreachable"));

  // To the Recycle Bin or Trash here, where it can come back from. A node
  // has neither, so there it is gone -- which the question says first.
  ipcMain.handle(channels.deleteEntries, async (event, nodeId: string, entries: Array<{ path: string; isDirectory: boolean }>): Promise<string[]> => {
    const node = requireNode(nodeId);
    if (!Array.isArray(entries) || entries.length === 0) return [];
    if (!entries.every((entry) => typeof entry?.path === "string" && containingRepo(node.repos, entry.path))) return (entryFailed(t("files.outside")), []);
    const names = entries.map((entry) => entry.path.slice(entry.path.lastIndexOf("/") + 1));
    const folder = entries.some((entry) => entry.isDirectory);
    const local = node.kind === "local";
    const listed = node.repos.filter((repo) => entries.some((entry) => listedInside([repo], entry.path))).map((repo) => repo.path.slice(repo.path.lastIndexOf("/") + 1));
    const SHOWN = 8;
    const ask = {
      type: "warning" as const,
      message: entries.length > 1 ? t("files.deleteManyAsk", { count: entries.length }) : t(folder ? "files.deleteFolderAsk" : "files.deleteAsk", { name: names[0]! }),
      detail: [
        ...(entries.length > 1 ? [[...names.slice(0, SHOWN), ...(names.length > SHOWN ? [t("files.deleteMore", { count: names.length - SHOWN })] : [])].join("\n")] : []),
        ...(listed.length > 0 ? [t("files.deleteHoldsListed", { names: listed.join(", ") })] : []),
        // A folder in the tree looks much like one on the list, so its question says the files go, and how to take one off the list instead.
        ...(folder
          ? [t(local ? "files.deleteFolderToTrash" : "files.deleteFolderForever"), t("files.deleteFolderListOnly")]
          : [t(local ? "files.deleteToTrash" : "files.deleteForever")]),
      ].join("\n\n"),
      buttons: [t("files.delete"), t("common.cancel")],
      defaultId: 1,
      cancelId: 1,
    };
    const window = BrowserWindow.fromWebContents(event.sender);
    const { response } = await appDialog(window ?? undefined, ask);
    const gone: string[] = [];
    if (response !== 0) return gone;
    for (const { path } of entries) {
      if (!entryDone(await machineOf(node).remove(path)).ok) break;
      gone.push(path);
    }
    return gone;
  });

  /** Moved or renamed, the list would point at a folder no longer there. */
  const movable = (node: NodeConfig, path: string): boolean => !listedInside(node.repos, path) || entryFailed(t("files.listedInside")).ok;
  // A rename onto an existing name is refused rather than replacing it.
  ipcMain.handle(channels.moveEntry, async (_event, nodeId: string, from: string, to: string): Promise<{ ok: boolean }> => {
    const node = requireNode(nodeId);
    if (typeof from !== "string" || typeof to !== "string") return entryFailed(t("files.outside"));
    if (!movable(node, from)) return { ok: false };
    const problem = transferProblem(node.repos, from, to);
    if (problem) return entryFailed(t(problem === "outside" ? "files.outside" : "files.intoItself"));
    return entryDone(await machineOf(node).transfer(from, to, true));
  });

  /**
   * Files copied in Explorer, for 붙여넣기. Windows only: Electron says files
   * are there (text/uri-list) but not which, and PowerShell's list does.
   */
  const clipboardFiles = (): Promise<string[]> =>
    process.platform !== "win32" || !clipboard.availableFormats().includes("text/uri-list")
      ? Promise.resolve([])
      : new Promise((resolve) =>
          execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Format FileDropList | ForEach-Object { $_.FullName }"], { windowsHide: true, timeout: 10_000 }, (error, stdout) =>
            resolve(error ? [] : stdout.split(/\r?\n/).map((line) => line.trim().replace(/\\/g, "/")).filter(Boolean))));
  ipcMain.handle(channels.clipboardFiles, () => clipboardFiles());
  const forgetClipboardFiles = () => {
    if (clipboard.availableFormats().includes("text/uri-list")) clipboard.clear();
  };

  /**
   * One file or folder to a path on another PC, never over one there: why
   * not, or how many links it left behind (SFTP carries none).
   */
  const copyBetween = async (from: NodeConfig, fromPath: string, to: NodeConfig, toPath: string): Promise<{ failed: string } | { skipped: number }> => {
    for (const node of [from, to]) {
      const ready = await machineOf(node).ready();
      if (!ready.ok) return { failed: ready.reason };
    }
    const source = machineOf(from).connection();
    const target = machineOf(to).connection();
    const counted = (result: { skipped: string[] } | { failed: string }) => ("failed" in result ? result : { skipped: result.skipped.length });
    if (!source && !target) {
      const done = await machineOf(to).transfer(fromPath, toPath, false);
      return done.ok ? { skipped: 0 } : { failed: done.detail ?? done.reason };
    }
    if (!source) return counted(await putTree(target!, fromPath, toPath));
    if (!target) return counted(await getTree(source, fromPath, toPath));
    // PC to PC goes by way of this one: neither has a key for the other.
    const stage = await mkdtemp(join(tmpdir(), "lepons-copy-"));
    try {
      const here = join(stage, fromPath.slice(fromPath.lastIndexOf("/") + 1));
      const got = await getTree(source, fromPath, here);
      if ("failed" in got) return got;
      const put = counted(await putTree(target, here, toPath));
      return "failed" in put ? put : { skipped: got.skipped.length + put.skipped };
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  };

  /**
   * Into a folder of a registered one, from anywhere: Explorer (a drop or a
   * paste, this PC's paths) or another PC's tree (잘라내기·복사). A copy takes
   * a free name as a paste on one PC does; a move keeps its name, refused if
   * it is taken, and its source goes only once the copy is whole.
   */
  ipcMain.handle(channels.placeEntries, async (_event, toNodeId: string, dir: string, sources: Array<{ nodeId: string; path: string }>, move: boolean): Promise<Array<{ from: string; to: string }>> => {
    const done: Array<{ from: string; to: string }> = [];
    const to = requireNode(toNodeId);
    const into = typeof dir === "string" ? dir.replace(/\/+$/, "") : "";
    const registered = to.repos.some((repo) => repo.path.replace(/\/+$/, "") === into) || containingRepo(to.repos, into) !== undefined;
    if (!registered || !Array.isArray(sources)) return (entryFailed(t("files.outside")), done);
    const listing = await machineOf(to).list(into);
    // Not known what is there: nothing goes over it blind.
    if (!listing.ok) return (entryFailed(t("reason.unreachable")), done);
    // NFC on both sides: a Mac names Korean files decomposed, which Windows shows as loose jamo,
    // and a Mac disk counts the two forms as one name, so a check in one form would miss the other.
    const taken = new Set(listing.entries.map((entry) => entry.name.normalize("NFC")));
    // Windows and a Mac take A.txt and a.txt for one name.
    const oneCase = to.kind === "local" ? process.platform !== "linux" : to.windows === true || to.darwin === true;
    const spelledAs = (name: string) => (oneCase ? name.toLowerCase() : name);
    // All looked at before the first one goes: a name taken by the third must not leave two moved.
    const going: Array<{ from: NodeConfig; path: string; name: string }> = [];
    const names = new Set([...taken].map(spelledAs));
    const used = new Set(names);
    const isTaken = { has: (name: string) => used.has(spelledAs(name)) };
    for (const source of sources) {
      const from = requireNode(source.nodeId);
      const path = typeof source.path === "string" ? source.path.replace(/\/+$/, "") : "";
      if (move && !movable(from, path)) return done;
      // Another PC's entry comes from its tree, so from a registered folder, and so does whatever moves; a copy of this PC's may come from Explorer.
      if (path === "" || ((move || from.kind !== "local") && !(move ? containingRepo : insideRepo)(from.repos, path))) return (entryFailed(t("files.outside")), done);
      if (from.id === to.id && (into === path || into.startsWith(`${path}/`))) return (entryFailed(t("files.intoItself")), done);
      const name = path.slice(path.lastIndexOf("/") + 1).normalize("NFC");
      if (move && names.has(spelledAs(name))) return (entryFailed(`${t("files.nameTaken")}\n${name}`), done);
      names.add(spelledAs(name));
      going.push({ from, path, name });
    }
    for (const { from, path, name } of going) {
      const isDirectory = !move && isTaken.has(name) && (await machineOf(from).list(path)).ok;
      const target = `${into}/${move ? name : freeCopyName(name, isTaken, isDirectory)}`;
      used.add(spelledAs(target.slice(into.length + 1)));
      // One PC: its own copy or move, links and all.
      if (from.id === to.id) {
        if (!entryDone(await machineOf(to).transfer(path, target, move)).ok) return done;
      } else {
        const copied = await copyBetween(from, path, to, target);
        if ("failed" in copied) return (entryFailed(copied.failed), done);
        // A link did not go along: the original stays, or the move would lose it.
        if (move && copied.skipped > 0) return (entryFailed(t("files.linksKept", { count: copied.skipped })), done);
        if (move && !entryDone(await machineOf(from).remove(path)).ok) return done;
      }
      done.push({ from: path, to: target });
    }
    return done;
  });

  /**
   * Files from Explorer or Finder dropped onto a session on another PC: copied
   * into a new folder in its temp, as a pasted image is, for their paths there
   * to be typed. Folders too, links left out as any copy between PCs leaves them.
   */
  const dropLimitMb = 200;
  const sizeUnder = async (path: string, limit: number): Promise<number> => {
    const info = await lstat(path);
    if (!info.isDirectory()) return info.isFile() ? info.size : 0;
    let total = 0;
    for (const name of await readdir(path)) {
      total += await sizeUnder(join(path, name), limit - total);
      if (total > limit) break;
    }
    return total;
  };
  ipcMain.handle(channels.dropFiles, async (_event, nodeId: string, paths: string[]) => {
    const node = requireNode(nodeId);
    const failed = (detail: string) => ({ ok: false, error: t("err.dropFiles", { detail }) });
    if (node.kind !== "ssh" || !Array.isArray(paths) || paths.length === 0 || !paths.every((path) => typeof path === "string" && path !== "")) return failed("no files");
    const ready = await ensureKeyReady(node);
    if (!ready.ok) return { ok: false, error: ready.reason };
    let total = 0;
    try {
      for (const path of paths) total += await sizeUnder(path, dropLimitMb * 1024 * 1024 - total);
    } catch (error) {
      return failed(error instanceof Error ? error.message : String(error));
    }
    if (total > dropLimitMb * 1024 * 1024) return { ok: false, error: t("err.dropTooBig", { mb: dropLimitMb }) };
    const dir = dropFolder(node.home, node.windows === true, randomUUID().slice(0, 8));
    const made = await machineOf(node).makeFolder(dir);
    if (!made.ok) return failed(made.detail ?? made.reason);
    const local = requireNode(localNodeId);
    const placed: string[] = [];
    const used = new Set<string>();
    for (const path of paths) {
      // Two dropped names alike (from a search window): the second takes a free one.
      const name = freeCopyName(path.slice(path.lastIndexOf("/") + 1).normalize("NFC"), { has: (one) => used.has(one.toLowerCase()) }, false);
      used.add(name.toLowerCase());
      const target = `${dir}/${name}`;
      const copied = await copyBetween(local, path, node, target);
      if ("failed" in copied) return failed(copied.failed);
      placed.push(target);
    }
    return { ok: true, paths: placed };
  });

  /**
   * Out to Explorer or Finder, which take only a file on this PC: another
   * PC's entry is fetched first, while the mouse is still held. Two steps:
   * the page starts the drag only if the button is still down, since an OS
   * drag begun after it was let go holds the mouse until Esc.
   * ponytail: one staged copy at a time, gone at the next drag; a large folder makes the drag wait for it.
   */
  let dragStage: string | undefined;
  let dragReady: string[] | undefined;
  let dragCall = 0;
  ipcMain.handle(channels.prepareDragOut, async (_event, nodeId: string, paths: string[]): Promise<string[]> => {
    const call = ++dragCall;
    dragReady = undefined;
    const node = requireNode(nodeId);
    if (!Array.isArray(paths) || paths.length === 0 || !paths.every((path) => typeof path === "string" && insideRepo(node.repos, path) !== undefined)) return [];
    if (node.kind === "local") return (dragReady = paths.map((path) => normalize(path)));
    const ready = await machineOf(node).ready();
    const source = machineOf(node).connection();
    if (!ready.ok || !source) return (entryFailed(ready.ok ? t("reason.unreachable") : ready.reason), []);
    if (dragStage) await rm(dragStage, { recursive: true, force: true }).catch(() => undefined);
    const stage = await mkdtemp(join(tmpdir(), "lepons-drag-"));
    const files: string[] = [];
    for (const [index, path] of paths.entries()) {
      // A folder each: two picked from different folders may share a name.
      const folder = join(stage, String(index));
      await mkdir(folder);
      const file = join(folder, path.slice(path.lastIndexOf("/") + 1).normalize("NFC"));
      const got = await getTree(source, path, file);
      // Let go, and another drag begun since: this one is nobody's any more.
      if (call !== dragCall || "failed" in got) {
        await rm(stage, { recursive: true, force: true }).catch(() => undefined);
        if (call === dragCall && "failed" in got) entryFailed(got.failed);
        return [];
      }
      files.push(normalize(file));
    }
    dragStage = stage;
    return (dragReady = files);
  });
  ipcMain.on(channels.startDragOut, async (event) => {
    const files = dragReady;
    dragReady = undefined;
    if (files) event.sender.startDrag({ file: files[0]!, files, icon: await app.getFileIcon(files[0]!) });
  });

  /**
   * Markdown is the one format worth rendering in place: it is where an
   * operator's own docs and agent notes live, on nodes with no editor of
   * their own to open a copy in. Same 10MB ceiling and remote snapshot as
   * `openFile`, just returned as text instead of written to a temp copy.
   */
  const readText = async (nodeId: string, path: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> => {
    const node = requireNode(nodeId);
    const bytes = await machineOf(node).read(path, previewLimit);
    return bytes === undefined ? { ok: false, error: await unreadable(node, path) } : { ok: true, text: bytes.toString("utf8") };
  };
  ipcMain.handle(channels.readText, (_event, nodeId: string, path: string) => readText(nodeId, path));

  /**
   * Images and PDFs the browser itself already knows how to draw -- Chromium's
   * built-in PDF viewer and `<img>` need only the bytes, not a parser of our
   * own. Same shape as `readText`, base64 instead of decoded to utf8 so
   * binary content survives.
   */
  ipcMain.handle(
    channels.readBinary,
    async (
      _event,
      nodeId: string,
      path: string,
    ): Promise<{ ok: true; base64: string } | { ok: false; error: string; tooBig?: true }> => {
      const node = requireNode(nodeId);
      const bytes = await machineOf(node).read(path, previewLimit);
      if (bytes !== undefined) return { ok: true, base64: bytes.toString("base64") };
      // Too big is said apart: an image over the cap opens in a web tab instead (renderer fillFileOverlay).
      const size = await sizeOn(node, path);
      return { ok: false, error: await unreadable(node, path, size), ...(typeof size === "number" && size > previewLimit ? { tooBig: true as const } : {}) };
    },
  );

  // A picture an AI's answer names (the chat view): the answer is untrusted, so the path is held to chatImagePath here,
  // whatever the page sent -- a `\\host\share` path would make Windows connect to that host and offer its credentials.
  ipcMain.handle(channels.chatImage, async (_event, nodeId: string, repoId: string, path: unknown): Promise<{ ok: true; base64: string } | { ok: false; error: string }> => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = repoOf(node, repoId);
    if (!node || !repo || typeof path !== "string") return { ok: false, error: "unknown" };
    const machine = machineOf(node);
    const file = chatImagePath(path, repo.path, machine.windows);
    if (file === undefined) return { ok: false, error: "not_allowed" };
    const bytes = await machine.read(file, previewLimit);
    return bytes === undefined ? { ok: false, error: "unreadable" } : { ok: true, base64: bytes.toString("base64") };
  });
  ipcMain.handle(channels.chatCommands, async (_event, nodeId: string, repoId: string, agent: unknown, own: unknown) => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = repoOf(node, repoId);
    if (!node || !repo || !isAgentKind(agent)) return [];
    const machine = machineOf(node);
    // The files' list at once; Claude's own only when asked for (it starts a claude): the chat asks as a "/" list opens.
    const lister = own === true ? machine : { customCommands: machine.customCommands };
    // "/" commands, and for Codex its "$" skills (the chat tells them apart by their first letter).
    const [commands, skills] = await Promise.all([sessionCommands(agent, repo.path, node.home, lister), sessionSkills(agent, repo.path, machine)]);
    return [...commands, ...skills];
  });
  // The chat's /mcp: `claude mcp list` in the session's folder, on its account's config folder, as registration runs a
  // claude (login shell). It checks each server itself, so it takes seconds: 20 s at most.
  ipcMain.handle(channels.chatMcp, async (_event, nodeId: string, repoId: string, key: unknown) => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = repoOf(node, repoId);
    if (!node || !repo || typeof key !== "string") return undefined;
    const machine = machineOf(node);
    const account = claudeAccountOf.get(key);
    // ponytail: a login's own folder has lepons by --mcp-config (accountLaunch), which `mcp list` cannot take: not listed there.
    const dir = account !== undefined && isLoginAccount(account) ? loginDir("claude", node.kind === "local" ? homedir() : node.home, account) : undefined;
    // cmd.exe only on this PC: another PC's run goes to a POSIX login shell, Windows or not.
    const line = node.kind === "local" && process.platform === "win32"
      ? `cd /d "${repo.path.replace(/\//g, "\\")}" && ${dir ? `set "CLAUDE_CONFIG_DIR=${dir.replace(/\//g, "\\")}" && ` : ""}claude mcp list`
      : `cd ${posixQuote(repo.path)} && ${dir ? `CLAUDE_CONFIG_DIR=${posixQuote(dir)} ` : ""}claude mcp list 2>&1`;
    const ran = await machine.run(line, { login: true, timeoutMs: 20_000 }).catch(() => undefined);
    if (!ran || ran.timedOut) return undefined;
    // The login shell drops stderr: no claude, or no folder, prints nothing, which is not "no servers".
    const servers = parseMcpList(ran.output);
    return servers.length === 0 && ran.code !== 0 ? undefined : servers;
  });
  // The chat's /permissions, /config and /agents: Claude's settings and agent files on the session's PC. No home (an
  // SSH node that never said) gives no place, so nothing is written under the other PC's root.
  registerClaudeConfig(ipcMain, (nodeId, repoId) => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = repoOf(node, repoId);
    if (!node || !repo) return undefined;
    const place = placeFor(node.kind === "local" ? homedir() : node.home, repo.path);
    return place ? { machine: machineOf(node), place } : undefined;
  });
  // The chat's /rewind: the record, on its PC, copied up to just before one of the person's messages under a new id,
  // beside it (rewoundRecord); the original is only read. Only the record the session's own SessionStart named, and
  // only a record's own name in a Claude projects folder. 256 MB at most, as a move to another account reads one.
  ipcMain.handle(channels.rewindConversation, async (_event, nodeId: string, repoId: string, recordPath: unknown, userUuid: unknown) => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const own = sessionRecords.get(sessionKey(nodeId, repoId, false))?.path;
    const folder = typeof recordPath === "string" && recordPath === own && !recordPath.includes("..") ? /^(.*[\\/]projects[\\/][^\\/]+[\\/])([0-9a-f-]{36})\.jsonl$/i.exec(recordPath) : null;
    if (!node || !node.repos.some((repo) => repo.id === repoId) || !folder || !isConversationId(folder[2]) || typeof userUuid !== "string") return undefined;
    const machine = machineOf(node);
    const text = (await machine.read(folder[0], 256 * 1024 * 1024).catch(() => undefined))?.toString("utf8");
    if (text === undefined) return undefined;
    const id = randomUUID();
    let copy: string;
    try {
      copy = rewoundRecord(text, userUuid, id);
    } catch {
      return undefined;
    }
    const written = await machine.create(`${folder[1]}${id}.jsonl`, copy).catch(() => undefined);
    if (!written?.ok) return undefined;
    // Claude's copies of files go by the conversation's id: without them the copy could undo nothing later.
    await copyFileHistory(machine, folder[0], id).catch(() => false);
    return id;
  });

  // The rewind window's "files too": what the AI changed since that message put back, and taken back again.
  const undoStore = join(app.getPath("userData"), "file-undo");
  const undoPlace = (nodeId: string, repoId: string) => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = repoOf(node, repoId);
    return node && repo ? { machine: machineOf(node), key: sessionKey(nodeId, repoId, false), folder: repo.path } : undefined;
  };
  ipcMain.handle(channels.undoFiles, async (_event, nodeId: string, repoId: string, recordPath: unknown, userUuid: unknown): Promise<FileUndoResult> => {
    const at = undoPlace(nodeId, repoId);
    if (!at || typeof recordPath !== "string" || typeof userUuid !== "string" || recordPath !== sessionRecords.get(at.key)?.path) return { ok: false, reason: "failed" };
    return undoFiles(at.machine, undoStore, { ...at, recordPath, userUuid });
  });
  ipcMain.handle(channels.lastUndo, (_event, nodeId: string, repoId: string) => lastUndo(undoStore, sessionKey(nodeId, repoId, false)));
  ipcMain.handle(channels.redoFiles, async (_event, nodeId: string, repoId: string, id: unknown): Promise<FileUndoResult> => {
    const at = undoPlace(nodeId, repoId);
    return at && typeof id === "string" ? redoFiles(at.machine, undoStore, { ...at, id }) : { ok: false, reason: "failed" };
  });

  /**
   * A folder for work that has none yet. The name is the operator's, so it
   * is checked rather than trusted: anything that could climb out of the
   * parent or mean something to a shell is refused before it travels.
   */
  ipcMain.handle(
    channels.makeFolder,
    async (_event, nodeId: string, parent: string, name: string) => {
      const clean = name.trim();
      if (clean === "" || /[\\/]|^\.\.?$/.test(clean)) return { ok: false, error: t("browse.badName") };
      const path = `${parent.replace(/\/+$/, "")}/${clean}`;
      const made = await machineOf(requireNode(nodeId)).makeFolder(path);
      if (made.ok) return { ok: true, path };
      return { ok: false, error: made.detail || t(made.reason === "unreachable" ? "reason.unreachable" : "browse.makeFailed") };
    },
  );

  /**
   * A file with contents, inside a registered repository.
   *
   * Order matters: nothing is protected before it exists, and a failed write
   * must not leave a .gitignore entry describing a file that is not there.
   */
  ipcMain.handle(
    channels.makeFile,
    async (_event, nodeId: string, directory: string, name: string, contents: string): Promise<MakeFileResult> => {
      const node = requireNode(nodeId);
      // Prefix match on the path string, not on `directory`: a sibling folder
      // whose name merely starts with a repo's path (e.g. `/repo` vs
      // `/repo-other`) must not be treated as living inside that repo.
      const repo = node.repos.find(
        (candidate) => containedBy(candidate.path, directory),
      );
      if (!repo) return { ok: false, error: t("browse.outsideRepo") };

      const target = resolveTarget(repo.path, directory, name);
      if (!target.ok) {
        return { ok: false, error: t(target.reason === "bad_name" ? "browse.badName" : "browse.outsideRepo") };
      }

      const machine = machineOf(node);
      const written = await machine.create(target.path, contents);
      if (!written.ok) {
        return {
          ok: false,
          error: written.reason === "exists" ? t("browse.fileExists") : (written.detail ?? t("browse.makeFailed")),
        };
      }

      if (!isSecretName(name.trim())) return { ok: true, path: target.path };

      const relative = target.path.slice(repo.path.replace(/\/+$/, "").length + 1);
      const seen = await machine.protect(repo.path, relative);

      return { ok: true, path: target.path, gitignored: seen.ignored, tracked: seen.tracked };
    },
  );

  ipcMain.handle(channels.listNodes, () => nodes.list());

  // A folder is the whole input. Its name becomes the workspace name, because
  // the operator already named it when they made it.
  const addFolder = (node: NodeConfig, path: string) => {
    const normalized = folderPath(path);
    // Already on the list: kept as it is, its name and any worktree link with it.
    if (node.repos.some((existing) => existing.id === normalized)) return { nodes: nodes.list(), repoId: normalized };
    const repo: RepoConfig = {
      id: normalized,
      label: normalized.split("/").filter(Boolean).at(-1) ?? normalized,
      path: normalized,
    };
    const updated: NodeConfig = {
      ...node,
      repos: [...node.repos.filter((existing) => existing.id !== repo.id), repo],
    };
    return { nodes: nodes.save(updated), repoId: repo.id };
  };

  /** This PC's entry, made up if it has none yet. */
  const localNode = (): NodeConfig => nodes.list().find((node) => node.id === localNodeId) ?? {
    kind: "local",
    id: localNodeId,
    label: t("machine.thisComputer"),
    agent: "claude",
    home: homedir().replaceAll("\\", "/"),
    repos: [],
  };

  // A Claude typed in a terminal on this PC (not Lepons'), moved into Lepons by itself once left alone: ended gently,
  // then resumed in a pane of its folder (agent/outside-claude.ts). Looked for once, when Lepons starts, and for a terminal
  // tab only after a `claude` line was entered there: nothing polls. Off in 설정 > 일반. This PC only: on another PC a
  // shared login's Claude may be someone else's.
  const outsideStore = new TextMapStore(join(userData, "outside-claude.json"));
  const adoptOn = () => outsideStore.get("adopt") !== "0";
  const claudeDir = () => process.env["CLAUDE_CONFIG_DIR"] || join(homedir(), ".claude");
  const localMachine = machineOf(localNode());
  /** This PC's live Claude sessions; for those `wanted`, what sessions/<pid>.json and their conversation's file say too. */
  const lookOutside = async (wanted: (row: SeenClaude) => boolean = () => false): Promise<SeenClaude[] | undefined> => {
    const ran = await localMachine.run("claude agents --json", { login: true, timeoutMs: 8000 });
    if (!ran || ran.timedOut) return undefined;
    const dir = claudeDir();
    const rows = seenFromAgents(ran.output);
    const projects = rows.some(wanted) ? await readdir(join(dir, "projects")).catch(() => [] as string[]) : [];
    return Promise.all(rows.map(async (row): Promise<SeenClaude> => {
      if (!wanted(row)) return row;
      const file = await readFile(join(dir, "sessions", `${row.pid}.json`), "utf8").then((text) => { try { return JSON.parse(text) as Record<string, unknown>; } catch { return undefined; } }, () => undefined);
      const entrypoint = typeof file?.["entrypoint"] === "string" ? file["entrypoint"] : undefined;
      // Its own conversation's file: one /clear'ed to another since is not this row's.
      let lastWrite: number | undefined;
      for (const project of file?.["sessionId"] === row.sessionId ? projects : []) {
        lastWrite = (await stat(join(dir, "projects", project, `${row.sessionId}.jsonl`)).catch(() => undefined))?.mtimeMs;
        if (lastWrite !== undefined) break;
      }
      return { ...row, ...(entrypoint ? { entrypoint } : {}), ...(lastWrite !== undefined ? { lastWrite } : {}) };
    }));
  };
  /** What a live claude was started with, read before it is ended (its Claude Code tab starts with it: carriedLaunches). */
  // Linux: its words exactly (NUL apart). ponytail: macOS has no such file and `ps` loses the quotes, so a value could be
  // carried wrong (a deny rule cut short under a bypass): none carried there, Lepons' own settings as before. KERN_PROCARGS2 if it matters.
  const carriedOf = async (pid: number) => {
    if (process.platform === "linux") {
      const raw = await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => undefined);
      return raw === undefined ? undefined : carriedFlags(raw.split("\0").filter((word, i, all) => word !== "" || i < all.length - 1));
    }
    if (process.platform !== "win32") return undefined;
    const ran = await localMachine.run(`powershell -NoProfile -NonInteractive -Command "[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine"`, { timeoutMs: 8000 }).catch(() => undefined);
    return ran && !ran.timedOut ? carriedFlags(commandWords(ran.output.trim())) : undefined;
  };
  const pidAlive = (pid: number): boolean => {
    try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
  };
  /** Ends a claude gently (its conversation's turn done, nothing running under it), whichever path moves it. */
  const endClaude = (one: SeenClaude, stillOk: () => boolean = () => true) => endGently(one, process.platform === "win32", {
    // `stillOk` false (someone typed since the decision): reads as busy, nothing is signalled.
    // Awaited first: keys typed during the look itself count too.
    look: async () => { const row = (await lookOutside().catch(() => undefined))?.find((r) => r.pid === one.pid); return stillOk() ? row : undefined; },
    alive: async () => pidAlive(one.pid),
    signal: async (step) => {
      if (process.platform === "win32") await localMachine.run(`taskkill /PID ${one.pid} /T${step === "force" ? " /F" : ""}`, { timeoutMs: 5000 });
      else try { process.kill(one.pid, step === "TERM" ? "SIGTERM" : "SIGINT"); } catch { /* gone */ }
    },
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  const moveOutside = async (one: SeenClaude): Promise<void> => {
    const carry = await carriedOf(one.pid);
    const ended = await endClaude(one);
    if (ended === "busy") return;
    if (ended === "stuck") return console.log(`outside claude ${one.pid} did not exit; left as it is`);
    const { nodes: list, repoId } = addFolder(localNode(), one.cwd);
    if (carry) carriedLaunches.set(sessionKey(localNodeId, repoId), { ...carry, at: Date.now() });
    // ponytail: a window closed while it was being ended hears nothing; the conversation stays in 지난 대화.
    if (!window.isDestroyed()) window.webContents.send(channels.outsideMoved, localNodeId, repoId, one.sessionId, list, "outside");
  };
  // The window's check once it opened the moved conversation: up under that id, not the empty one its launch line falls back to.
  ipcMain.handle(channels.outsideResumed, async (_event, sessionId: unknown) => {
    for (let tries = 0; tries < 30; tries++) {
      if ((await lookOutside().catch(() => undefined))?.some((row) => row.sessionId === sessionId)) return true;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    return false;
  });
  /** Once, when Lepons starts: two looks 5 s apart; a terminal's Claude idle at both and unwritten for a minute moves in. */
  let startLooking = false;
  const manySaid = new Set<string>();
  const lookAtStart = async () => {
    if (startLooking || !adoptOn() || window.isDestroyed()) return;
    startLooking = true;
    try { await lookAtStartNow(); } finally { startLooking = false; }
  };
  const lookAtStartNow = async () => {
    const first = await lookOutside().catch((error) => { console.log("outside claude: look failed:", String(error)); return undefined; });
    const idleBefore = new Set((first ?? []).filter((row) => row.status === "idle").map((row) => row.sessionId));
    if (idleBefore.size === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const known = new Set([...sessionRecords.values()].flatMap((record) => recordedId(record.path, "claude") ?? []));
    const local = localNode();
    const openFolders = [...sessions]
      .filter(([key, session]) => key.startsWith(`${localNodeId}::`) && session.state.kind !== "closed")
      .flatMap(([key]) => repoOf(local, projectOf(key).slice(localNodeId.length + 2))?.path ?? []);
    const seen = await lookOutside((row) => row.status === "idle" && !known.has(row.sessionId) && !openFolders.some((folder) => within(row.cwd, folder))).catch(() => undefined);
    if (!seen) return;
    const maybe = atStartToMove(seen, { known, openFolders, idleBefore, now: Date.now() });
    if (maybe.length === 0) return;
    // Who started it (a person's shell in a terminal; not Lepons, an IDE or another program), read only now: it costs a process table.
    const table = processTable((await localMachine.run(process.platform === "win32" ? PROCESS_TABLE_WINDOWS : "ps -A -o pid=,ppid=,comm=", { timeoutMs: 10_000 }))?.output ?? "");
    if (table.size === 0) console.log("outside claude: process table came back empty; nothing moved");
    const roots = new Set([process.pid, ...[...sessions.values()].flatMap((session) => session instanceof LocalSession && session.pid !== undefined ? [session.pid] : [])]);
    // Those a person runs in terminals: an IDE's or a script's beside it takes no place from the one that moves.
    const typed = seen.filter((row) => startedFrom(row.pid, table, roots) === "terminal");
    for (const one of maybe) {
      const count = together(one, typed);
      if (count > 1 && typed.includes(one) && !window.isDestroyed()) {
        const folder = folderPath(one.cwd);
        if (!manySaid.has(folder)) window.webContents.send(channels.outsideMoved, localNodeId, folder, null, nodes.list(), "outsideMany", undefined, count);
        manySaid.add(folder);
      }
      if (count > 1) continue;
      // A shell under it (a background dev server, a long test) would end with it: not this time.
      if (startedFrom(one.pid, table, roots) !== "terminal" || shellUnder(one.pid, table) || !adoptOn() || window.isDestroyed()) continue;
      await moveOutside(one);
    }
  };
  // A Claude typed in one of Lepons' own terminal tabs on this PC: ended there and resumed in its folder's Claude Code tab
  // (agent/outside-claude.ts tabToMove). Only tabs a `claude` line was entered in are looked at (watchedTabs: tab key ->
  // when it was last told); with none, no `claude agents` runs at all.
  const watchedTabs = new Map<string, number>();
  const tabSettled = new Set<string>();
  /** Tabs whose claude stays because the folder's own tab has another talk: looked at again only once that changes (stillTaken). */
  const tabTaken = new Map<string, { pid: number; sessionId: string; folder: string }>();
  const takenSaid = new Set<number>();
  /** Read cheaply, one small file and no process: the same claude, on the same talk, and the folder's tab still open. */
  const stillTaken = async (key: string): Promise<boolean> => {
    const taken = tabTaken.get(key);
    if (!taken) return false;
    const now = await readFile(join(claudeDir(), "sessions", `${taken.pid}.json`), "utf8").then((text) => (JSON.parse(text) as { sessionId?: unknown }).sessionId).catch(() => undefined);
    if (pidAlive(taken.pid) && now === taken.sessionId && (sessions.get(taken.folder)?.state.kind ?? "closed") !== "closed") return true;
    tabTaken.delete(key);
    return false;
  };
  /** The conversations idle at the previous tab look. */
  let tabIdle = new Set<string>();
  let tabLooking = false;
  /** A trigger came while a look ran: one more look after it, not one per trigger. */
  let tabAgain = false;
  const readTable = async () => processTable((await localMachine.run(process.platform === "win32" ? PROCESS_TABLE_WINDOWS : "ps -A -o pid=,ppid=,comm=", { timeoutMs: 10_000 }))?.output ?? "");
  /** `followUp`: this look is the one a "wait" asked for; it asks for no further one. */
  const lookTabs = async (followUp = false) => {
    if (watchedTabs.size === 0 || !adoptOn() || window.isDestroyed()) return;
    if (tabLooking) { tabAgain = true; return; }
    tabLooking = true;
    try {
      // Taken before the look: a slow `claude agents` must not make a watch look older than it was.
      const lookedAt = Date.now();
      let followScheduled = followUp;
      const tabs = new Map<number, string>();
      for (const key of watchedTabs.keys()) {
        const session = sessions.get(key);
        if (!(session instanceof LocalSession) || session.pid === undefined || session.state.kind === "closed") { watchedTabs.delete(key); tabTaken.delete(key); }
        else if (!(await stillTaken(key))) tabs.set(session.pid, key);
      }
      if (tabs.size === 0) return;
      const seen = await lookOutside((row) => !tabSettled.has(String(row.pid))).catch((error) => { console.log("terminal-tab claude: look failed:", String(error)); return undefined; });
      if (!seen) return;
      const idleBefore = tabIdle;
      tabIdle = new Set(seen.filter((row) => row.status === "idle").map((row) => row.sessionId));
      const live = seen.filter((row) => !tabSettled.has(String(row.pid)));
      const table = live.length > 0 ? await readTable() : new Map();
      if (live.length > 0 && table.size === 0) console.log("terminal-tab claude: process table came back empty; nothing moved");
      const found = new Set<string>();
      for (const one of live) {
        const tabKey = terminalTabOf(one.pid, table, tabs);
        if (tabKey === undefined) continue;
        found.add(tabKey);
        const verdict = tabToMove(one, { lastInputAt: lastInputAt.get(tabKey), lastEnterAt: lastEnterAt.get(tabKey) }, { idleBefore, now: Date.now() });
        if (verdict === "never") { tabSettled.add(String(one.pid)); watchedTabs.delete(tabKey); continue; }
        if (verdict === "wait" && !followScheduled && tabFollowUp(one, { lastInputAt: lastInputAt.get(tabKey), lastEnterAt: lastEnterAt.get(tabKey) })) {
          followScheduled = true;
          setTimeout(() => void lookTabs(true).catch((error) => console.log("terminal-tab look failed:", String(error))), TAB_QUIET_MS + 500).unref();
        }
        if (verdict === "wait" || shellUnder(one.pid, table) || !adoptOn() || window.isDestroyed()) continue;
        // One AI per folder tab: what that folder's own tab holds says what becomes of this one (folderTab).
        const target = localNode().repos.find((repo) => within(repo.path, one.cwd) && within(one.cwd, repo.path));
        const typedAt = lastInputAt.get(tabKey);
        const shell = [...tabs].find(([, key]) => key === tabKey)![0];
        const folder = target && sessionKey(localNodeId, target.id);
        // Typed in the folder's own tab (터미널만 열기): it starts again as Claude Code, never over something else running there.
        if (folder === tabKey && othersIn(shell, table, one.pid)) continue;
        const held = folder !== undefined && folder !== tabKey ? sessions.get(folder) : undefined;
        const heldTyped = folder === undefined ? undefined : lastInputAt.get(folder);
        const pid = held instanceof LocalSession ? held.pid : undefined;
        let main: Parameters<typeof folderTab>[2];
        if (held && held.state.kind !== "closed") {
          const claude = pid === undefined ? undefined : seen.find((row) => terminalTabOf(row.pid, table, new Map([[pid, folder!]])) !== undefined);
          const bare = pid !== undefined && table.has(pid) && !othersIn(pid, table);
          const quiet = claude
            ? tabToMove({ ...claude, entrypoint: "cli" }, { lastInputAt: heldTyped, lastEnterAt: lastEnterAt.get(folder!) }, { idleBefore, now: Date.now() }) === "now" && !shellUnder(claude.pid, table) && !othersIn(pid!, table, claude.pid)
            : (heldTyped ?? 0) <= (lastEnterAt.get(folder!) ?? 0) && Date.now() - (heldTyped ?? 0) >= TAB_QUIET_MS;
          main = { bare, quiet, ...(claude ? { claude } : {}) };
          // Its AI is only just starting (nothing under its shell yet): not a bare shell.
          if (bare && sessionExecutor.get(folder!) !== "shell" && (held.state.kind !== "ready" || Date.now() - (sessionOpenedAt.get(folder!)?.at ?? 0) < 15_000)) continue;
        }
        const does = folderTab(one, typedAt === undefined || typedAt <= one.startedAt, main);
        if (does === "taken") {
          tabTaken.set(tabKey, { pid: one.pid, sessionId: one.sessionId, folder: folder! });
          if (!takenSaid.has(one.pid)) window.webContents.send(channels.outsideMoved, localNodeId, target!.id, null, nodes.list(), "tabBusy");
          takenSaid.add(one.pid);
          continue;
        }
        if (does === "wait") {
          if (!followScheduled) {
            followScheduled = true;
            setTimeout(() => void lookTabs(true).catch((error) => console.log("terminal-tab look failed:", String(error))), TAB_QUIET_MS + 500).unref();
          }
          continue;
        }
        const carry = does === "show" ? undefined : await carriedOf(one.pid);
        // Neither tab was typed in, and the folder's still holds what was judged above.
        const same = () => lastInputAt.get(tabKey) === typedAt && (folder === undefined || (lastInputAt.get(folder) === heldTyped && (folder === tabKey || sessions.get(folder) === held)));
        const ended = await endClaude(one, same);
        if (ended === "busy") continue;
        tabSettled.add(String(one.pid));
        watchedTabs.delete(tabKey);
        if (ended === "stuck") { console.log(`terminal-tab claude ${one.pid} did not exit; left as it is`); continue; }
        // The folder the busy check looked at (its match is case-insensitive); addFolder's is exact and could register a twin.
        const { nodes: list, repoId } = target ? { nodes: nodes.list(), repoId: target.id } : addFolder(localNode(), one.cwd);
        const key = sessionKey(localNodeId, repoId);
        if (carry) carriedLaunches.set(key, { ...carry, at: Date.now() });
        // Seconds have passed: read again what ending a shell now would end (`claude; ./deploy.sh` goes on to the next command).
        // The ended claude's row is put back, so a shell it was typed in inside the tab's own reads as before: not work by itself.
        const after = await readTable();
        const bareNow = (at: number) => after.has(at) && !othersIn(at, new Map([...after, [one.pid, table.get(one.pid)!]]), one.pid);
        const there = main?.claude && (await lookOutside((row) => row.pid === main!.claude!.pid).catch(() => undefined))?.find((row) => row.pid === main!.claude!.pid);
        const over = does !== "show" && same() && (key === tabKey ? bareNow(shell)
          : does === "merge" ? there?.status === "idle" && there.sessionId === one.sessionId
          : main !== undefined && bareNow(pid!));
        // Its terminal goes with it (the next 터미널 열기 is a clean one), unless something else runs there or was typed.
        const closed = key !== tabKey && bareNow(shell) && lastInputAt.get(tabKey) === typedAt;
        if (closed) await stopSessionKey(localNodeId, tabKey).catch((error) => console.log("terminal-tab close failed:", String(error)));
        if (!window.isDestroyed()) window.webContents.send(channels.outsideMoved, localNodeId, repoId, tabResume(one) ?? null, list, does === "show" || (does === "merge" && !over) ? "tabShow" : "tab", { key: tabKey, closed, over });
      }
      // Its grace runs from the claude line, or from an Enter up to 2 min after it: a first run's trust question, answered
      // late, starts the claude only then. Never later, or a watch whose claude never came would live on every Enter.
      for (const key of tabs.values()) {
        const told = watchedTabs.get(key) ?? 0;
        const since = Math.max(told, Math.min(lastEnterAt.get(key) ?? 0, told + 120_000));
        if (!found.has(key) && lookedAt - since >= WATCH_GRACE_MS) watchedTabs.delete(key);
      }
    } finally {
      tabLooking = false;
      if (tabAgain) { tabAgain = false; void lookTabs().catch((error) => console.log("terminal-tab look failed:", String(error))); }
    }
  };
  const lookTabsSoon = () => { for (const ms of [1500, 4000]) setTimeout(() => void lookTabs().catch((error) => console.log("terminal-tab look failed:", String(error))), ms).unref(); };
  // The window's note that a `claude` line was entered in a terminal tab (the only thing that starts watching one).
  ipcMain.on(channels.claudeLine, (_event, key: unknown) => {
    // A folder's terminal tab, or its own tab opened as a plain terminal (터미널만 열기).
    if (typeof key !== "string" || !key.startsWith(`${localNodeId}::`) || sessionExecutor.get(key) !== "shell") return;
    watchedTabs.set(key, Date.now());
    lookTabsSoon();
  });
  // Lepons has started: one check of terminals' Claudes, 5 s after the window loaded. The phone app coming to the front
  // (phone/server.ts streamOpened, via startPhoneHost's phoneCameToFront) runs the same check.
  window.webContents.once("did-finish-load", () => setTimeout(() => void lookAtStart().catch((error) => console.log("outside claude start look failed:", String(error))), 5000).unref());

  ipcMain.handle(channels.addLocalFolder, async () => {
    const picked = await dialog.showOpenDialog({
      title: t("picker.title"),
      properties: ["openDirectory"],
    });
    if (picked.canceled || picked.filePaths[0] === undefined) {
      return { nodes: nodes.list() };
    }
    return addFolder(localNode(), picked.filePaths[0]);
  });

  // "Open with Lepons": a folder goes on this PC's list (or is found there),
  // a file is only named -- which pane it takes is the page's to say. A path
  // gone by now is skipped.
  const resolveOpens = async (paths: string[]): Promise<OpenWith[]> => {
    const opens: OpenWith[] = [];
    for (const path of paths) {
      const found = await stat(path).catch(() => undefined);
      if (!found) continue;
      if (found.isDirectory()) {
        const { nodes: list, repoId } = addFolder(localNode(), path);
        opens.push({ folder: true, repoId, nodes: list });
      } else {
        // The file is read through this PC's entry, so there has to be one.
        const list = nodes.list().some((node) => node.id === localNodeId) ? nodes.list() : nodes.save(localNode());
        opens.push({ folder: false, path: path.replaceAll("\\", "/"), nodes: list });
      }
    }
    return opens;
  };
  ipcMain.handle(channels.takeOpenWith, () => {
    const paths = heldOpens ?? [];
    heldOpens = null;
    return resolveOpens(paths);
  });
  sendOpens = (paths) => void resolveOpens(paths).then((opens) => {
    if (opens.length > 0 && !window.isDestroyed()) window.webContents.send(channels.openWith, opens);
  });
  // Explorer's "Lepons로 열기", in the language Windows shows. Not from a
  // development run: its exe is electron.exe.
  if (process.platform === "win32" && app.isPackaged) void registerExplorerMenu(process.execPath, dictionaries[systemLocale()]["openWith.menu"]!);

  ipcMain.handle(
    channels.addRemote,
    async (_event, destination: string, agent: AgentKind, password?: string, more: string[] = []): Promise<ConnectReport> => {
      const trimmed = destination.trim();
      // So a first-time operator has a key to hand over, guide opened or not.
      await ensureLeponsKey();
      const resolved = resolveIdentity(trimmed);
      if (!resolved.ok) return { ok: false, error: resolved.detail };
      const alternates = alternatesOf(trimmed, more);
      if (typeof alternates === "string") return { ok: false, error: alternates };

      const draft: NodeConfig = {
        kind: "ssh",
        id: trimmed,
        label: trimmed,
        agent,
        home: "",
        destination: trimmed,
        ...(alternates.length ? { alternates } : {}),
        useTmux: false,
        repos: [],
      };
      forgetChangedKeyAnswers(draft.id);
      const key = await ensureKeyReady(draft);
      if (!key.ok) return { ok: false, error: key.reason };

      // The key first; the password only when the key is refused, then the key again (see keyFirst).
      const held: { session?: Client; line?: string } = {};
      const first = await keyFirst<CapabilityResult, { ok: false; error: string; needsPassword?: true }>(
        (patient) => probeCapabilities({ ...sshOptions(draft), ...(patient ? { readyTimeoutMs: 15_000 } : {}) }),
        password,
        async (typed) => {
          const done = await authorizeWithPassword(draft, typed);
          if (done.ok) Object.assign(held, { session: done.session, line: done.line });
          return done;
        },
      );
      const { installed, failed } = first;
      let { probe } = first;
      // Put in and still refused: why, over the same session, and fixed where it can be.
      let repair: Awaited<ReturnType<typeof repairKey>> | undefined;
      try {
        if (!probe.ok && probe.reason === "auth_failed" && held.session && held.line && password) {
          repair = await repairKey(window, held.session, password, held.line, resolved.identity, () => probeCapabilities({ ...sshOptions(draft), readyTimeoutMs: 15_000 }));
          probe = repair.probe ?? probe;
        }
      } finally {
        held.session?.end();
      }
      if (!probe.ok) {
        if (failed) return { ok: false, error: failed.error, ...(failed.needsPassword ? { needsPassword: true } : {}) };
        if (repair?.left) return { ok: false, error: repair.left };
        // Nothing answered: what to switch on at that PC, for its OS when known (an earlier connection, or its banner).
        const kind = failureKind(probe.reason);
        const { host, port } = resolved.identity;
        if ((kind === "sshdOff" || kind === "noAnswer") && !localNetworkSuspect(probe.reason, host, process.platform)) {
          const known = nodes.list().find((node) => node.id === trimmed);
          const os = known?.kind === "ssh" && known.windows ? "win32" : bannerOs((await readBanner(host, port)) ?? "");
          const errno = probe.detail && probe.detail !== "connection closed" ? `\n(${probe.detail})` : "";
          return { ok: false, error: `${t(`setup.${kind}`, { host, port: String(port) })}${errno}`, setup: os ? { os } : {} };
        }
        // Not in yet: the one step a password can do. Put in and still refused: the server's setting, said as such.
        return {
          ok: false,
          ...authError({ stage: "key", reason: probe.reason, installed: installed !== undefined, output: installed }, probe.detail, resolved.identity.host, resolved.identity.port),
        };
      }

      // Removed earlier while it was off: its old registrations go first,
      // before a line drawn now writes fresh ones.
      await unregistering.get(draft.id);
      if (uncleaned.has(draft.id)) await unregisterAll(draft);
      const existing = nodes.list().find((node) => node.id === trimmed);
      nodes.save({
        ...draft,
        // A probe the shell never finished keeps what an earlier one learned.
        useTmux: probe.shellRead || existing?.kind !== "ssh" ? probe.capabilities.tmux : existing.useTmux,
        ...(probe.capabilities.tmuxVersion !== undefined ? { tmuxVersion: probe.capabilities.tmuxVersion } : {}),
        home: probe.capabilities.home || (existing?.home ?? ""),
        ...(probe.capabilities.windows ? { windows: true } : {}),
        ...(probe.capabilities.darwin !== undefined ? { darwin: probe.capabilities.darwin } : {}),
        // Added again without extra addresses (an import): the ones it had stay.
        ...(alternates.length === 0 && existing?.kind === "ssh" && existing.alternates ? { alternates: existing.alternates } : {}),
        repos: existing?.repos ?? [],
      });
      return {
        ok: true,
        tmux: probe.capabilities.tmux,
        agentVersions: probe.capabilities.agentVersions,
        ...(probe.shellRead ? {} : { shellUnread: true }),
        ...(repair?.fixed.length ? { repaired: [t("keyFix.fixed"), ...repair.fixed.map((cause) => `• ${causeText(cause)}`)].join("\n") } : {}),
      };
    },
  );

  // Reads what VS Code, Cursor (remote and recent folders), Claude Code and Codex already keep on this
  // machine; see import-scan.ts. Read-only, and only when asked.
  ipcMain.handle(channels.scanImports, () =>
    scanImports({ home: homedir(), appData: app.getPath("appData"), nodes: nodes.list() }),
  );
  // The same, on a connected PC: its own transcripts, read over SSH.
  ipcMain.handle(channels.scanRemoteProjects, async (_event, nodeId: string) => {
    const node = requireNode(nodeId);
    const machine = machineOf(node);
    // ponytail: POSIX shells only; a Windows PC's sshd answers in cmd.exe. Its folders are picked by hand.
    if (node.kind !== "ssh" || machine.windows) return { ok: false as const, reason: t("remoteProjects.windows") };
    const ran = await machine.run(remoteProjectsCommand, { timeoutMs: 30_000 });
    if (!ran || ran.timedOut) return { ok: false as const, reason: t("remoteProjects.unreachable") };
    const found = parseRemoteProjects(ran.output, node.repos.map((repo) => repo.path));
    if (found.length === 0) return { ok: true as const, projects: [] };
    // A folder since deleted or moved has nothing left to open.
    const there = await machine.run(existingFoldersCommand(found.map((project) => project.path)), { timeoutMs: 15_000 });
    const existing = there && !there.timedOut ? parseExistingFolders(there.output) : undefined;
    return { ok: true as const, projects: existing ? found.filter((project) => existing.has(project.path)) : found };
  });
  // A folder found by the scan, added the way the folder picker would add it.
  ipcMain.handle(channels.importLocalFolder, async (_event, path: string) => {
    const info = await stat(path).catch(() => undefined);
    if (!info?.isDirectory()) return { error: t("import.gone", { path }) };
    const local: NodeConfig = nodes.list().find((node) => node.id === localNodeId) ?? {
      kind: "local",
      id: localNodeId,
      label: t("machine.thisComputer"),
      agent: "claude",
      home: homedir().replaceAll("\\", "/"),
      repos: [],
    };
    return addFolder(local, path);
  });
  ipcMain.handle(channels.addRemoteFolder, (_event, nodeId: string, path: string) =>
    addFolder(requireNode(nodeId), path),
  );
  // After tmux was installed from the app: only a shell that answered counts.
  ipcMain.handle(channels.recheckTmux, async (_event, nodeId: string): Promise<boolean> => {
    const node = requireNode(nodeId);
    if (node.kind !== "ssh") return false;
    const probe = await probeCapabilities(sshOptions(node));
    if (!probe.ok || !probe.shellRead) return node.useTmux;
    const { tmuxVersion } = probe.capabilities;
    if (probe.capabilities.tmux !== node.useTmux || tmuxVersion !== node.tmuxVersion) nodes.save({ ...node, useTmux: probe.capabilities.tmux, ...(tmuxVersion !== undefined ? { tmuxVersion } : {}) });
    return probe.capabilities.tmux;
  });
  // tmux installed in a PTY nobody sees, as the AI accounts tab's sign-in runs:
  // a folder terminal already open (or reattached by tmux) could take a typed
  // line as input to whatever runs there. sudo's password comes from the
  // app's own masked dialog, goes straight to the PTY and is not kept.
  // The login shell is spelled out rather than inLoginShell's, which drops
  // stderr -- where apt says why it failed.
  ipcMain.handle(channels.installTmux, async (_event, nodeId: string): Promise<TmuxInstallResult> => {
    const node = requireNode(nodeId);
    if (node.kind !== "ssh") return { ok: false, tail: [] };
    if (tmuxInstalls.has(nodeId)) return { busy: true };
    let stopped = false;
    tmuxInstalls.set(nodeId, () => { stopped = true; });
    const ran = await execInPty(sshOptions(node), `"$SHELL" -lic ${posixQuote(tmuxInstallLine)}`).catch(() => undefined);
    if (!ran || stopped) {
      ran?.end();
      tmuxInstalls.delete(nodeId);
      return { ok: false, tail: [] };
    }
    return new Promise((resolve) => {
      let output = "";
      /** What came since the last password went in, so an answered prompt is not answered again. */
      let since = "";
      let tries = 0;
      let asking = false;
      let over = false;
      const finish = (ok: boolean) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        tmuxInstalls.delete(nodeId);
        ran.end();
        resolve(ok ? { ok: true } : { ok: false, tail: outputTail(output) });
      };
      const timer = setTimeout(() => finish(false), 5 * 60_000);
      tmuxInstalls.set(nodeId, () => finish(false));
      ran.channel.setEncoding("utf8");
      ran.channel.on("data", (chunk: string) => {
        output = (output + chunk).slice(-65536);
        since = (since + chunk).slice(-4096);
        if (over || asking || !sudoAsks(since)) return;
        // A fourth prompt means three wrong passwords: stop asking.
        if (tries === 3) return finish(false);
        asking = true;
        void askForPassphrase(node.label, tries > 0, t("install.sudoTitle")).then((password) => {
          asking = false;
          if (over) return;
          if (password === null) return finish(false);
          tries++;
          since = "";
          ran.channel.write(password + "\r");
        });
      });
      ran.channel.on("close", (code: number | null) => finish(code === 0));
    });
  });
  // An agent installed over SSH with no terminal at all, so sudo cannot ask for a password (and one that asks anyway
  // ends the run): its official user-space installer, the line the guide shows. Its last line goes to the window as it
  // prints; done, a fresh login shell must find it, as a session's will.
  ipcMain.handle(channels.installAgent, async (event, nodeId: string, agent: unknown): Promise<AgentInstallResult> => {
    const node = requireNode(nodeId);
    if (node.kind !== "ssh" || node.windows === true || !isAgentKind(agent)) return { ok: false, why: "failed", tail: [] };
    // In the same map as tmux's, so quitting stops it too.
    const id = `${nodeId}\0${agent}`;
    if (tmuxInstalls.has(id)) return { busy: true };
    let stopped = false;
    tmuxInstalls.set(id, () => { stopped = true; });
    // A login shell, not an interactive one: with no terminal that one only adds "no job control" lines.
    const ran = await execInPty(sshOptions(node), `"$SHELL" -lc ${posixQuote(installLine(agent, "posix"))} < /dev/null 2>&1`, false).catch(() => undefined);
    if (!ran || stopped) {
      ran?.end();
      tmuxInstalls.delete(id);
      return { ok: false, why: ran ? "failed" : "unreachable", tail: [] };
    }
    let output = "";
    const code = await new Promise<number>((resolve) => {
      let over = false;
      let toldAt = 0;
      const finish = (exit: number) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        tmuxInstalls.delete(id);
        ran.end();
        resolve(exit);
      };
      const timer = setTimeout(() => finish(1), 10 * 60_000);
      tmuxInstalls.set(id, () => finish(1));
      ran.channel.setEncoding("utf8");
      ran.channel.on("data", (chunk: string) => {
        output = (output + chunk).slice(-65536);
        if (sudoAsks(output)) return finish(1);
        const last = outputTail(output, 1)[0];
        if (last === undefined || Date.now() - toldAt < 250 || event.sender.isDestroyed()) return;
        toldAt = Date.now();
        event.sender.send(channels.installProgress, nodeId, agent, last.slice(0, 160));
      });
      ran.channel.on("close", (exit: number | null) => finish(exit ?? 1));
    });
    if (code !== 0) {
      const block = installBlock(output);
      if (block === undefined) return { ok: false, why: "failed", tail: outputTail(output) };
      return "sudo" in block ? { ok: false, why: "sudo", tail: [] } : { ok: false, why: "missing", tool: block.missing, tail: [] };
    }
    const found = await machineOf(node).run(agentSpec(agent).versionCommand, { login: true, timeoutMs: probeTimeoutMs });
    return found?.code === 0 && found.output.trim() !== "" ? { ok: true } : { ok: false, why: "notFound", tail: [] };
  });

  // A grant names a folder by node and path, so one left behind would share
  // a folder added back later again, without anyone drawing that line.
  const revokeGrantsOn = (wireId: string): void => {
    for (const consumer of nodes.list()) {
      if (!grants.for(consumer.id).has(wireId)) continue;
      grants.set(consumer.id, wireId, false);
      // The endpoint stays (setGrant); only the bridge, and an outage shown, follow grants.
      void syncBridge(consumer.id);
      if (grants.for(consumer.id).size === 0 && shareOutages.delete(consumer.id)) shareChanged(consumer.id);
    }
  };

  /** A machine leaving: its sessions, its share, and grants on either side. */
  const forgetNode = (id: string): NodeConfig[] => {
    refusedHostKeys.dropPrefix(`${id} `);
    accountPins.dropPrefix(`${id}::`);
    delegationTrust.set(id, false);
    for (const [key, session] of sessions) {
      if (key === id || key.startsWith(id + "::")) {
        session.close();
        sessions.delete(key);
        sessionExecutor.delete(key);
        sessionRecords.delete(key);
        sessionOpenedAt.delete(key);
      }
    }
    // Its share too: left open it outlived the machine until quit, and a
    // retry still pending would go looking for a node that is gone.
    // Its registrations go too, if it answers: they name a stable port and
    // token that nothing of ours listens on any more.
    // In the background: the window does not wait on a PC that may be off.
    const leaving = requireNode(id);
    if (leaving.kind === "ssh") void unregisterAll(leaving);
    stopShare(id);
    void paneBrowser?.forgetNode(id);
    // Everything it offered, agent data too: that has no folder entry, so its
    // grant stayed -- holding the reader's share open with nothing behind it,
    // and drawing the line again by itself when the machine was added back.
    for (const repo of candidateRepos()) if (repo.ownerNodeId === id) revokeGrantsOn(repo.wireId);
    for (const wireId of [...grants.for(id)]) grants.set(id, wireId, false);
    return nodes.remove(id);
  };

  // Only for a remote machine with no folders left to remove it by.
  ipcMain.handle(channels.removeNode, (_event, id: string) => forgetNode(id));

  // Takes a folder off the list; nothing on disk is touched. A remote
  // machine is only there for its folders, so its last one takes the
  // machine along -- this computer stays, folders or not.
  // One question for however many folders: the rail's cleanup mode picks
  // several, the folder menu one.
  ipcMain.handle(channels.removeRepos, async (event, nodeId: string, repoIds: string[]): Promise<NodeConfig[]> => {
    const node = requireNode(nodeId);
    const leaving = node.repos.filter((candidate) => repoIds.includes(candidate.id));
    if (leaving.length === 0) return nodes.list();
    const last = node.kind === "ssh" && leaving.length === node.repos.length;
    const ask = {
      type: "question" as const,
      ...removeFoldersAsk(leaving.map((repo) => repo.label), last ? machineLabel(node) : undefined),
      buttons: [t("rail.removeFolderConfirm"), t("common.cancel")],
      defaultId: 1,
      cancelId: 1,
    };
    const window = BrowserWindow.fromWebContents(event.sender);
    // A worktree left without its original could never be merged back: those go first.
    const holding = leaving.find((repo) => node.repos.some((other) => other.worktree?.of === repo.id && !repoIds.includes(other.id)));
    if (holding) {
      await appDialog(window ?? undefined, { type: "info", message: t("worktree.endFirst", { name: holding.label }) });
      return nodes.list();
    }
    const { response } = await appDialog(window ?? undefined, ask);
    if (response !== 0) return nodes.list();
    // Its bots' sessions end there too, as deleting a bot ends them: left in tmux they would go on working, unseen.
    await Promise.all(bots.list().filter((bot) => bot.nodeId === nodeId && repoIds.includes(bot.repoId)).map((bot) => stopBot(bot, true)));
    if (last) return forgetNode(nodeId);
    for (const repo of leaving) {
      // Its terminal and its bots' sessions go with it.
      for (const key of new Set([...sessions.keys(), ...sessionExecutor.keys()].filter((each) => projectOf(each) === sessionKey(nodeId, repo.id)))) {
        sessions.get(key)?.close();
        sessions.delete(key);
        sessionExecutor.delete(key);
        sessionRecords.delete(key);
        sessionOpenedAt.delete(key);
      }
      revokeGrantsOn(wireRepoId(nodeId, repo.path));
      accountPins.dropPrefix(`${sessionKey(nodeId, repo.id)}|`);
    }
    return nodes.save({ ...node, repos: node.repos.filter((candidate) => !repoIds.includes(candidate.id)) });
  });

  // --- worktrees: one more AI in a folder, each in its own git worktree ---

  /** Git where the folder is: argument arrays here, quoted POSIX lines over SSH. */
  const worktreeHost = (node: NodeConfig): WorktreeHost =>
    node.kind === "local" ? localHost : remoteHost((command, timeoutMs, stdin) => machineOf(node).run(command, { timeoutMs, stdin }));
  const worktreeOf = (nodeId: string, repoId: string) => {
    const node = requireNode(nodeId);
    const repo = node.repos.find((candidate) => candidate.id === repoId);
    const worktree = repo?.worktree;
    const original = worktree && node.repos.find((candidate) => candidate.id === worktree.of);
    return repo && worktree && original ? { node, repo, worktree, original } : undefined;
  };
  /** `at`: the folder whose terminal a "no git" gets its [git 설치] for; the renderer types the line there. */
  const worktreeSay = async (window: BrowserWindow | undefined, reason: string, detail?: string, values?: Record<string, string>, at?: [nodeId: string, repoId: string]) => {
    const install = reason === "no_git" && at !== undefined && window !== undefined;
    const { response } = await appDialog(window, {
      type: reason === "failed" ? "error" : "info",
      message: t(`worktree.${reason}`, values),
      ...(detail ? { detail } : {}),
      ...(install ? { buttons: [t("changes.installGit"), t("common.close")], defaultId: 0, cancelId: 1 } : {}),
    });
    if (install && response === 0 && !window.isDestroyed()) window.webContents.send(channels.repoAction, "installGit", ...at);
  };

  /**
   * The conversation an agent is having in `from`, made one it can continue in
   * `to`: Codex finds a conversation by id from any folder; Claude only from
   * its own folder's record, so a copy goes there (worktree.ts movedTranscript).
   */
  const carryConversation = async (node: NodeConfig, from: string, to: string, agent: AgentKind): Promise<string | undefined> => {
    if (!agentSpec(agent).resumeIdCommand) return undefined;
    const machine = machineOf(node);
    const last = (await machine.past(from, "").catch(() => null))?.find((past) => past.agent === agent);
    if (!last || agent === "codex") return last?.id;
    if (agent !== "claude" || !node.home) return undefined;
    const dir = (folder: string) => `${node.home}/.claude/projects/${projectSlug(folder)}`;
    const record = await machine.read(`${dir(from)}/${last.id}.jsonl`, 256 * 1024 * 1024);
    if (!record) return undefined;
    await machine.makeDirs(dir(to)).catch(() => undefined);
    const copied = await machine.create(`${dir(to)}/${last.id}.jsonl`, movedTranscript(record.toString("utf8"), from, to));
    return copied.ok ? last.id : undefined;
  };

  ipcMain.handle(channels.addWorktree, async (event, nodeId: string, repoId: string, task: string, carry?: AgentKind) => {
    const node = requireNode(nodeId);
    const original = node.repos.find((candidate) => candidate.id === repoId && !candidate.worktree);
    if (!original || typeof task !== "string") return undefined;
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const ready = await machineOf(node).ready();
    if (!ready.ok) return void (await worktreeSay(window, "unreachable", ready.reason));
    if (!node.home) return void (await worktreeSay(window, "unreachable"));
    const host = worktreeHost(node);
    const ask = { folder: original.path, home: node.home, task: task.trim(), taken: node.repos.map((repo) => repo.path) };
    let made = await addWorktree(host, ask);
    // As gitChanges: a git installed since the app started is found once PATH is re-read.
    if (!made.ok && made.reason === "no_git" && node.kind === "local" && await refreshWindowsPath()) made = await addWorktree(host, ask);
    if (!made.ok && made.reason === "not_repo") {
      const { response } = await appDialog(window, {
        type: "question",
        message: t("worktree.askInit", { name: original.label }),
        detail: t("worktree.askInitDetail"),
        buttons: [t("worktree.init"), t("common.cancel")],
        defaultId: 0,
        cancelId: 1,
      });
      if (response !== 0) return undefined;
      const started = await startRepo(host.git, original.path);
      if (!started.ok) return void (await worktreeSay(window, started.reason, started.detail, undefined, [nodeId, repoId]));
      made = await addWorktree(host, ask);
    }
    if (!made.ok) return void (await worktreeSay(window, made.reason, made.detail, undefined, [nodeId, repoId]));
    const worktree: RepoConfig = { id: made.path, label: task.trim() || made.slug, path: made.path, worktree: { of: original.id, branch: made.branch, base: made.base } };
    const fresh = requireNode(nodeId);
    nodes.save({ ...fresh, repos: [...fresh.repos, worktree] });
    // Whoever reads the original reads this one too, until it ends.
    const from = wireRepoId(nodeId, original.path);
    for (const consumer of nodes.list()) {
      if (!grants.for(consumer.id).has(from)) continue;
      grants.set(consumer.id, wireRepoId(nodeId, worktree.path), true);
      void syncBridge(consumer.id);
    }
    const resume = isAgentKind(carry) ? await carryConversation(node, original.path, worktree.path, carry) : undefined;
    return { nodes: nodes.list(), repoId: worktree.id, ...(resume ? { resume } : {}) };
  });

  /** A worktree's end: its sessions, the worktree and branch, its entry, and the grants it inherited. */
  const endWorktree = async (window: BrowserWindow | undefined, found: NonNullable<ReturnType<typeof worktreeOf>>, force: boolean): Promise<void> => {
    const { node, repo, worktree, original } = found;
    for (const key of [sessionKey(node.id, repo.id), sessionKey(node.id, repo.id, true)]) {
      const agent = sessionExecutor.get(key);
      if (node.kind === "ssh" && node.useTmux && agent !== undefined) await machineOf(node).run(tmuxKillCommand(key, agent, node.darwin), { login: true });
      sessions.get(key)?.close();
      sessions.delete(key);
      sessionExecutor.delete(key);
      sessionRecords.delete(key);
      sessionOpenedAt.delete(key);
      survivesDisconnect.delete(key);
    }
    const git = worktreeHost(node).git;
    const remove = () => removeWorktree(git, { folder: original.path, path: repo.path, branch: worktree.branch, force });
    let removed = await remove();
    // Windows holds a folder a shell has just left for a moment.
    for (let tries = 0; !removed.ok && node.kind === "local" && tries < 3; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      removed = await remove();
    }
    if (!removed.ok) return void (await worktreeSay(window, "removeFailed", removed.detail));
    revokeGrantsOn(wireRepoId(node.id, repo.path));
    const fresh = requireNode(node.id);
    nodes.save({ ...fresh, repos: fresh.repos.filter((candidate) => candidate.id !== repo.id) });
  };

  ipcMain.handle(channels.mergeWorktree, async (event, nodeId: string, repoId: string): Promise<NodeConfig[]> => {
    const found = worktreeOf(nodeId, repoId);
    if (!found) return nodes.list();
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const { node, repo, worktree, original } = found;
    const { branch, base } = worktree;
    const merged = await mergeWorktree(worktreeHost(node).git, { folder: original.path, path: repo.path, branch, base, message: repo.label });
    if (merged.ok) {
      await endWorktree(window, found, false);
      return nodes.list();
    }
    if (merged.reason === "conflict") {
      const { response } = await appDialog(window, {
        type: "warning",
        message: t("worktree.conflict", { base }),
        detail: t("worktree.conflictDetail", { name: original.label }),
        buttons: [t("worktree.askAi"), t("common.close")],
        defaultId: 0,
        cancelId: 1,
      });
      if (response !== 0) return nodes.list();
      // Typed into the worktree's own AI, as the operator would; Enter apart, so it is not read as a paste.
      const key = sessionKey(nodeId, repo.id);
      const session = sessions.get(key);
      if (!session || session.state.kind !== "ready" || sessionExecutor.get(key) === "shell") {
        await worktreeSay(window, "noAgent");
        return nodes.list();
      }
      session.write(t("worktree.rebasePrompt", { base }));
      setTimeout(() => session.write("\r"), 150);
      return nodes.list();
    }
    if (merged.reason === "moved") await worktreeSay(window, "moved", undefined, { name: original.label, base, current: merged.current || "-" });
    else await worktreeSay(window, merged.reason, merged.detail, { name: original.label });
    return nodes.list();
  });

  // For D (여러 AI 비교): what each worktree changed since its start, uncommitted work included.
  ipcMain.handle(channels.worktreeDiff, async (_event, nodeId: string, repoId: string): Promise<WorktreeDiff | null> => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = node?.repos.find((candidate) => candidate.id === repoId);
    if (!node || !repo?.worktree) return null;
    const git = worktreeHost(node).git;
    // From where it branched, not the base's tip: the original folder may have moved on since.
    const fork = await git(repo.path, ["merge-base", repo.worktree.base, "HEAD"]);
    if (fork.code !== 0) return null;
    // Names as they are (a Korean one is not octal-escaped), a rename as a deletion and an addition.
    const stat = await git(repo.path, ["-c", "core.quotePath=false", "diff", "--numstat", "--no-renames", fork.out.trim()]);
    if (stat.code !== 0) return null;
    const files: WorktreeDiff["files"] = stat.out.split("\n").filter((line) => line.trim() !== "").map((line) => {
      const [add, del, ...path] = line.split("\t");
      return { path: path.join("\t"), add: Number(add) || 0, del: Number(del) || 0 };
    });
    const fresh = await git(repo.path, ["-c", "core.quotePath=false", "ls-files", "--others", "--exclude-standard"]);
    if (fresh.code === 0) for (const path of fresh.out.split("\n").filter((line) => line.trim() !== "")) files.push({ path, add: 0, del: 0, fresh: true });
    return { files };
  });
  ipcMain.handle(channels.removeWorktree, async (event, nodeId: string, repoId: string): Promise<NodeConfig[]> => {
    const found = worktreeOf(nodeId, repoId);
    if (!found) return nodes.list();
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    const left = await pendingWork(worktreeHost(found.node).git, found.repo.path, found.worktree.base);
    // Nothing to lose, nothing to ask. Git that cannot say is asked about too:
    // the folder may be there with work in it (a renamed base, a held lock).
    if (left === undefined || left.commits + left.files > 0) {
      const { response } = await appDialog(window, {
        type: "warning",
        message: t("worktree.removeAsk", { name: found.repo.label }),
        detail: left === undefined ? t("worktree.removeUnknown") : t("worktree.removeLeft", { commits: String(left.commits), files: String(left.files) }),
        buttons: [t("worktree.remove"), t("common.cancel")],
        defaultId: 1,
        cancelId: 1,
      });
      if (response !== 0) return nodes.list();
    }
    await endWorktree(window, found, left === undefined || left.commits + left.files > 0);
    return nodes.list();
  });

  ipcMain.handle(channels.worktreeChanges, async (_event, nodeId: string, repoId: string): Promise<number | null> => {
    const found = worktreeOf(nodeId, repoId);
    const left = found && (await pendingWork(worktreeHost(found.node).git, found.repo.path, found.worktree.base));
    return left ? left.commits + left.files : null;
  });

  // --- the changes tab: git status, diff and writes for one folder ---

  /**
   * The Git tab's own pool, as the workflow view holds probePool: held while any of its handlers runs and closed when
   * the last one ends, so the dozens of reads of one refresh (its three calls side by side) share one connection.
   */
  const gitPool = new ProbePool();
  let gitPoolHolds = 0;
  const holdingGitPool = async <T,>(work: () => Promise<T>): Promise<T> => {
    if (gitPoolHolds++ === 0) gitPool.start();
    try { return await work(); } finally { if (--gitPoolHolds === 0) gitPool.stop(); }
  };
  /**
   * Reads where the folder is. Another PC goes over a connection already open; with `dial`, something the operator
   * did (a click, ⟳, retry, an action), over gitPool when none is, which only dials inside holdingGitPool. A tab
   * restored or shown, and the badge, never dial.
   */
  const gitReader = (node: NodeConfig, dial: boolean): GitRead => node.kind === "local" ? localRead : remoteRead(async (line) => {
    try {
      return (await sharedRun.run(node.id, sshOptions(node), line)) ?? (dial ? await gitPool.run(node.id, sshOptions(node), line) : undefined);
    } catch {
      return undefined;   // sshOptions throws on a destination it cannot resolve: not reached
    }
  });
  /** The renderer's ids as a known folder; anything else is no folder. */
  const gitFolder = (nodeId: unknown, repoId: unknown): { node: NodeConfig; repo: RepoConfig } | undefined => {
    if (typeof nodeId !== "string" || typeof repoId !== "string") return undefined;
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = node?.repos.find((candidate) => candidate.id === repoId);
    return node && repo ? { node, repo } : undefined;
  };
  /** Checked paths from the renderer: strings only, no more than the tab can list. */
  const pathList = (value: unknown): string[] | undefined =>
    Array.isArray(value) && value.length <= LIST_CAP && value.every((item) => typeof item === "string" && item.length <= 4096) ? (value as string[]) : undefined;
  const noFolder = { ok: false, reason: "failed" } as const;
  /** Work on another PC throws when sshOptions cannot resolve its destination: not reached, never a rejected call. */
  const unthrown = async <T,>(work: () => Promise<T>, fallback: T): Promise<T> => {
    try { return await work(); } catch { return fallback; }
  };
  const unreached = { ok: false, reason: "unreachable" } as const;

  /** Where a folder's timelapse is read from: its own session's record, as readWorkflow picks it, and its git. */
  const lapseSource = async (node: NodeConfig, repo: RepoConfig, work: { since?: number; working: boolean }): Promise<LapseSource | undefined> => {
    const key = sessionKey(node.id, repo.id);
    const agent = sessionExecutor.get(key) ?? node.agent;
    // A plain terminal: no AI's work to tell of.
    if (agent === "shell") return undefined;
    const format = agentSpec(agent).can.transcript;
    const machine = machineOf(node);
    const local = node.kind === "local";
    const owner = ownerOf(node.id, repo.id, undefined);
    const reported = sessionRecords.get(key)?.path;
    const own = reported !== undefined && format !== null && recordFits(format, reported) ? reported : undefined;
    const run = local ? undefined : async (script: string) => (await sharedRun.run(node.id, sshOptions(node), script)) ?? runRemote(sshOptions(node), script);
    const path = own ?? (local && format === "claude" ? (await machine.recordStamp("claude", repo.path, owner))?.split("\0")[0] : undefined);
    const tail = async (bytes: number) => {
      const text = path === undefined ? undefined : run ? await run(`tail -c ${bytes} ${posixQuote(path)}`) : await fileTail(path, bytes);
      return text === undefined ? undefined : { text, whole: Buffer.byteLength(text) < bytes };
    };
    const codex = async (bytes: number) => {
      const rollout = await machine.record("codex", repo.path, owner, own);
      if (!rollout) return undefined;
      const fromDb = run ? await remoteCodexRecord(rollout, `${node.id}::${repo.path}`, run) : await codexRecordFromDb(rollout);
      if (fromDb === "no_reader") return undefined;
      return fromDb ? { text: fromDb, whole: true } : (await tail(bytes)) ?? { text: rollout, whole: false };
    };
    const record = format === "codex" ? codex : format !== "claude" ? undefined
      : local ? tail : (bytes: number) => machine.claudeRecord(repo.path, bytes, owner, own);
    return {
      place: `${node.id}::${repo.id}`, agent, folder: repo.path, read: gitReader(node, true), file: machine.read,
      ...(run ? { run } : {}), ...(record ? { record } : {}), ...(path === undefined ? {} : { path }),
      ...(work.since === undefined ? {} : { from: work.since }), ...(work.working ? { now: Date.now() } : {}),
    };
  };
  ipcMain.handle(channels.timelapse, async (_event, nodeId: unknown, repoId: unknown, work: { since?: number; working: boolean }): Promise<TimelapseResult> => {
    const found = gitFolder(nodeId, repoId);
    if (!found) return { ok: false, reason: "none" };
    return unthrown(() => holdingGitPool(async (): Promise<TimelapseResult> => {
      const source = await lapseSource(found.node, found.repo, work);
      return source ? readTimelapse(source) : { ok: false, reason: "none" };
    }), unreached);
  });
  ipcMain.handle(channels.timelapseDiff, async (_event, nodeId: unknown, repoId: unknown, path: unknown): Promise<LapseDiff> => {
    const found = gitFolder(nodeId, repoId);
    if (!found || typeof path !== "string") return noFolder;
    return unthrown(() => holdingGitPool(() => lapseDiff(`${found.node.id}::${found.repo.id}`, path, gitReader(found.node, true))), noFolder);
  });
  ipcMain.handle(channels.timelapseShot, (_event, nodeId: unknown, repoId: unknown, id: unknown): Promise<string | undefined> | undefined => {
    const found = gitFolder(nodeId, repoId);
    return found && typeof id === "string" ? lapseShot(`${found.node.id}::${found.repo.id}`, id) : undefined;
  });

  ipcMain.handle(channels.gitChanges, async (_event, nodeId: unknown, repoId: unknown, dial: unknown): Promise<GitChanges> => {
    const found = gitFolder(nodeId, repoId);
    if (!found) return unreached;
    const read = () => holdingGitPool(() => readChanges(gitReader(found.node, dial === true), found.repo.path, { base: found.repo.worktree?.base }));
    const got = await read();
    // git installed while Lepons runs ([git 설치], then ⟳) is on this PC's PATH only once it is re-read (Windows).
    return !got.ok && got.reason === "no_git" && found.node.kind === "local" && await refreshWindowsPath() ? read() : got;
  });
  ipcMain.handle(channels.gitBadge, async (_event, nodeId: unknown, repoId: unknown): Promise<number | null> => {
    const found = gitFolder(nodeId, repoId);
    return found ? badgeCount(gitReader(found.node, false), found.repo.path) : null;
  });
  // A worktree's own branch has no upstream of its own; it goes back through 반영, not push and pull.
  ipcMain.handle(channels.gitFetch, async (_event, nodeId: unknown, repoId: unknown): Promise<boolean> => {
    const found = gitFolder(nodeId, repoId);
    return found && !found.repo.worktree ? unthrown(() => fetchOnce(worktreeHost(found.node).git, found.repo.path), false) : false;
  });
  ipcMain.handle(channels.gitPush, async (_event, nodeId: unknown, repoId: unknown): Promise<GitDone> => {
    const found = gitFolder(nodeId, repoId);
    return found && !found.repo.worktree ? unthrown(() => pushChanges(worktreeHost(found.node).git, { folder: found.repo.path }), unreached) : noFolder;
  });
  ipcMain.handle(channels.gitPull, async (_event, nodeId: unknown, repoId: unknown): Promise<GitDone> => {
    const found = gitFolder(nodeId, repoId);
    return found && !found.repo.worktree ? unthrown(() => pullChanges(worktreeHost(found.node).git, { folder: found.repo.path }), unreached) : noFolder;
  });
  ipcMain.handle(channels.gitCommit, async (_event, nodeId: unknown, repoId: unknown, message: unknown, checked: unknown): Promise<GitDone> => {
    const found = gitFolder(nodeId, repoId);
    const paths = pathList(checked);
    // A NUL cannot ride an argument: execFile throws on it.
    if (!found || !paths || typeof message !== "string" || message.trim() === "" || message.length > 64 * 1024 || message.includes("\0")) return noFolder;
    return unthrown(() => holdingGitPool(() => commitChanges(gitReader(found.node, true), worktreeHost(found.node).git, { folder: found.repo.path, message, checked: paths })), unreached);
  });
  // discardFile acts only on a path a fresh status lists, so the renderer cannot name any other file.
  ipcMain.handle(channels.gitDiscard, async (_event, nodeId: unknown, repoId: unknown, path: unknown): Promise<GitDone> => {
    const found = gitFolder(nodeId, repoId);
    if (!found || typeof path !== "string" || path === "") return noFolder;
    const { node, repo } = found;
    return unthrown(() => holdingGitPool(() => discardFile(gitReader(node, true), worktreeHost(node).git, { folder: repo.path, path, trash: node.kind === "local" ? trash : undefined })), unreached);
  });
  ipcMain.handle(channels.gitDraft, async (_event, nodeId: unknown, repoId: unknown, checked: unknown): Promise<GitDraft> => {
    const found = gitFolder(nodeId, repoId);
    const paths = pathList(checked);
    if (!found || !paths) return { ok: false, detail: "" };
    const { node, repo } = found;
    return unthrown(async (): Promise<GitDraft> => {
      const read = gitReader(node, true);
      const set = await holdingGitPool(() => draftSet(read, repo.path, paths));
      if (!set) return { ok: false, detail: "" };
      let answer: string | undefined;
      let detail = "";
      const prompt = draftPrompt(currentLocale());
      if (node.kind === "local") answer = await askHaiku(prompt, await draftInput(read, set), await delegateAccountEnv(node));
      else {
        const ran = await machineOf(node).run(draftLine(set, prompt), { login: true, timeoutMs: 90_000 });
        // Only what claude printed counts: a login profile's lines come before the marker. Without it, claude never ran (cd failed).
        const after = ran && afterDraftMark(ran.output);
        const lines = (after ?? ran?.output ?? "").trim().split("\n");
        detail = ((after !== undefined ? lines[0] : lines.at(-1)) ?? "").trim();
        // claude saying nothing, or a non-zero exit, is no draft.
        if (ran && ran.code === 0 && !ran.timedOut && after !== undefined) answer = after;
      }
      const text = answer === undefined ? "" : cleanDraft(answer);
      return text !== "" ? { ok: true, text } : { ok: false, detail };
    }, { ok: false, detail: "" });
  });
  ipcMain.handle(channels.gitAuthor, async (_event, nodeId: unknown, repoId: unknown, dial: unknown): Promise<GitAuthor | null> => {
    const found = gitFolder(nodeId, repoId);
    return found ? holdingGitPool(() => readAuthor(gitReader(found.node, dial === true), found.repo.path)) : null;
  });
  ipcMain.handle(channels.gitSetAuthor, async (_event, nodeId: unknown, repoId: unknown, name: unknown, email: unknown): Promise<GitDone> => {
    const found = gitFolder(nodeId, repoId);
    if (!found || typeof name !== "string" || typeof email !== "string" || name.length > 512 || email.length > 512) return noFolder;
    return unthrown(() => setAuthor(worktreeHost(found.node).git, { folder: found.repo.path, name, email }), unreached);
  });
  ipcMain.handle(channels.gitStart, async (event, nodeId: unknown, repoId: unknown): Promise<GitDone> => {
    const found = gitFolder(nodeId, repoId);
    if (!found) return noFolder;
    return unthrown(async (): Promise<GitDone> => {
      // Only a folder outside any repository: startRepo's add -A would commit a repository's secrets (only .env is left out).
      const inside = await holdingGitPool(() => gitReader(found.node, true)(found.repo.path, [...PANEL_FLAGS, "rev-parse", "--show-toplevel"]));
      if (inside === undefined) return unreached;
      if (inside.code === 0) return noFolder;
      if (inside.code === 127) return { ok: false, reason: "no_git" };
      const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
      const { response } = await appDialog(window, {
        type: "question",
        message: t("worktree.askInit", { name: found.repo.label }),
        detail: t("worktree.askInitDetail"),
        buttons: [t("worktree.init"), t("common.cancel")],
        defaultId: 0,
        cancelId: 1,
      });
      if (response !== 0) return { ok: false, reason: "cancelled" };
      return startRepo(worktreeHost(found.node).git, found.repo.path);
    }, unreached);
  });
  ipcMain.handle(channels.gitBranches, async (_event, nodeId: unknown, repoId: unknown, dial: unknown): Promise<GitBranches> => {
    const found = gitFolder(nodeId, repoId);
    return found ? holdingGitPool(() => readBranches(gitReader(found.node, dial === true), found.repo.path)) : unreached;
  });
  ipcMain.handle(channels.gitWorktrees, async (_event, nodeId: unknown, repoId: unknown, dial: unknown): Promise<GitWorktreeRow[] | null> => {
    const found = gitFolder(nodeId, repoId);
    if (!found || found.repo.worktree) return null;
    const { node, repo } = found;
    const read = gitReader(node, dial === true);
    return holdingGitPool(async () => {
      const listed = await readWorktrees(read, repo.path);
      if (!listed) return null;
      const rows: GitWorktreeRow[] = [];
      // One at a time, as each was one connection before gitPool; the channels share it now.
      for (const entry of listed.filter((each) => !each.current)) {
        const own = node.repos.find((r) => r.worktree?.of === repo.id && within(r.path, entry.path));
        const pending = own?.worktree && (await pendingWork(readAsGit(read), own.path, own.worktree.base));
        rows.push(own ? { ...entry, repoId: own.id, ...(pending && { pending }) } : entry);
      }
      return rows;
    });
  });
  /**
   * The folder a branch write may act in: never a worktree's (its branch is the worktree's own). The name is the
   * renderer's: a string git can take as an argument. Whether the folder's AI is working is the renderer's to check:
   * main knows moods only from the window's own snapshot, never fresher than the click.
   */
  const branchFolder = (nodeId: unknown, repoId: unknown, name: unknown) => {
    const found = gitFolder(nodeId, repoId);
    const named = typeof name === "string" && name.length >= 1 && name.length <= 255 && !name.includes("\0");
    return found && !found.repo.worktree && named ? { ...found, name } : undefined;
  };
  ipcMain.handle(channels.gitSwitch, async (_event, nodeId: unknown, repoId: unknown, branch: unknown): Promise<GitDone> => {
    const found = branchFolder(nodeId, repoId, branch);
    if (!found) return noFolder;
    return unthrown(() => holdingGitPool(() => switchBranch(gitReader(found.node, true), worktreeHost(found.node).git, { folder: found.repo.path, branch: found.name })), unreached);
  });
  ipcMain.handle(channels.gitCreateBranch, async (_event, nodeId: unknown, repoId: unknown, name: unknown): Promise<GitDone> => {
    const found = branchFolder(nodeId, repoId, name);
    if (!found) return noFolder;
    return unthrown(() => holdingGitPool(() => createBranch(gitReader(found.node, true), worktreeHost(found.node).git, { folder: found.repo.path, name: found.name })), unreached);
  });
  // The question was the renderer's; -d and the merged check are the guard here.
  ipcMain.handle(channels.gitDeleteBranch, async (_event, nodeId: unknown, repoId: unknown, branch: unknown): Promise<GitDone> => {
    const found = branchFolder(nodeId, repoId, branch);
    if (!found) return noFolder;
    return unthrown(() => holdingGitPool(() => deleteBranch(gitReader(found.node, true), worktreeHost(found.node).git, { folder: found.repo.path, branch: found.name })), unreached);
  });

  /** Once a run per PC: worktrees removed outside Lepons leave the list. This PC at start, another at its first session. */
  const reconciled = new Set<string>();
  const reconcileWorktrees = async (nodeId: string): Promise<void> => {
    if (reconciled.has(nodeId)) return;
    reconciled.add(nodeId);
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    if (!node) return;
    const gone: string[] = [];
    for (const original of node.repos) {
      const own = node.repos.filter((repo) => repo.worktree?.of === original.id).map((repo) => repo.path);
      if (own.length > 0) gone.push(...(await goneWorktrees(worktreeHost(node).git, original.path, own)));
    }
    if (gone.length === 0) return;
    for (const path of gone) revokeGrantsOn(wireRepoId(nodeId, path));
    const fresh = requireNode(nodeId);
    nodes.save({ ...fresh, repos: fresh.repos.filter((repo) => !gone.includes(repo.path)) });
  };
  void reconcileWorktrees(localNodeId);


  // One picker in the UI, two backends here. Both refuse to report a missing
  // directory as an empty one.
  ipcMain.handle(
    channels.browse,
    (_event, node: NodeConfig, path: string): Promise<BrowseResult> => machineOf(node).list(path),
  );
  ipcMain.handle(channels.allFiles, (_event, node: NodeConfig, root: string): Promise<string[]> => machineOf(node).allFiles(root, true));

  /**
   * The AI in each session that can answer for it: a shell on this PC, or tmux on
   * another. Plain terminals have none and SSH without tmux has no way to ask, so
   * neither is here and their lamps stay as they are.
   */
  const agentWatch = new Map<string, { node: NodeConfig; tmux: string | undefined; notBefore: number; start(): void }>();
  const setAgentGone = (key: string, gone: boolean): void => {
    if (agentGone.has(key) === gone) return;
    if (gone) agentGone.add(key);
    else agentGone.delete(key);
    if (!window.isDestroyed()) window.webContents.send(channels.agentGone, key, gone);
  };
  /** The launch (its watch's notBefore) after which a look found each session's AI running. */
  const agentSeenUp = new Map<string, number>();
  /** Its AI is known to be running: seen by a look since it was last (re)launched, and not gone since. What is typed into it reaches the AI, not a shell. */
  const agentSettled = (key: string): boolean => settledIn(agentSeenUp, key, agentWatch.get(key)?.notBefore, agentGone.has(key));
  const askGone = async (nodeId: string): Promise<string[]> => {
    const probes: AgentProbe[] = [];
    const launches = new Map<string, number>();
    let node: NodeConfig | undefined;
    for (const [key, watch] of agentWatch) {
      const session = sessions.get(key);
      if (watch.node.id !== nodeId || Date.now() < watch.notBefore || session?.state.kind !== "ready") continue;
      node = watch.node;
      probes.push({ key, pid: session.pid, tmux: watch.tmux });
      launches.set(key, watch.notBefore);
    }
    if (!node) return [];
    // As saved now, not as when the watch began: whether it is a Mac may have been learned since.
    const gone = await machineOf(nodes.list().find((one) => one.id === nodeId) ?? node).agentsGone(probes).catch(() => undefined);
    // By launch: one relaunched while this look was out is not the one it saw. Gone in any read, even
    // the first of confirmGone's two, is unsettled at once: nothing is typed in while that is checked.
    recordLook(agentSeenUp, launches, gone);
    return gone ?? [];
  };
  /**
   * One way in for everything that may want an answer (connecting, focus, output
   * going quiet, the slow timer below), each machine at most one look per gap. A look
   * is one hidden process here, measured at 0.7 s, or one SSH command there, so another
   * PC keeps the long gap and this PC's work never asks it. None with nothing to ask about.
   */
  const LOCAL_GAP_MS = 8000;
  const REMOTE_GAP_MS = 30_000;
  /** The AI quit, most likely: `/exit` draws, the shell's prompt draws, and then nothing. A session left alone draws nothing, so it costs nothing. */
  const OUTPUT_QUIET_MS = 1500;
  /** How long a shell gets to bring its AI up, which reads as gone until it has. A first remote session runs the CLI's update first, in front of tmux. */
  const graceMs = (updating: boolean): number => (updating ? 180_000 : 30_000);
  const agentLooks = new Map<string, () => void>();
  const lookAt = (node: NodeConfig): void => {
    let want = agentLooks.get(node.id);
    if (!want) {
      want = spacedLooks(async () => {
        const gone = await confirmGone(() => askGone(node.id), agentGone, () => new Promise((resolve) => setTimeout(resolve, 5000)));
        for (const key of [...agentGone]) if (agentWatch.get(key)?.node.id === node.id && !gone.has(key)) setAgentGone(key, false);
        for (const key of gone) setAgentGone(key, true);
      }, node.kind === "local" ? LOCAL_GAP_MS : REMOTE_GAP_MS);
      agentLooks.set(node.id, want);
    }
    want();
  };
  const checkAgentsSoon = (): void => {
    for (const { node } of agentWatch.values()) lookAt(node);
  };
  /** After the grace, not before: a look now would find the AI still on its way. */
  const watchFromNow = (watch: { notBefore: number }, updating = false): void => {
    watch.notBefore = Date.now() + graceMs(updating);
    setTimeout(checkAgentsSoon, graceMs(updating) + 500).unref();
  };
  window.on("focus", checkAgentsSoon);
  setInterval(checkAgentsSoon, 120_000).unref();

  ipcMain.handle(channels.restartAgent, async (_event, nodeId: string, repoId: string) => {
    const key = sessionKey(nodeId, repoId);
    const watch = agentWatch.get(key);
    const session = sessions.get(key);
    if (!watch || !session || !agentGone.has(key)) return;
    // Cleared first, so a second click finds nothing to do. Asked again because the
    // operator may have started something meanwhile, and it would get this line as input.
    setAgentGone(key, false);
    const gone = await machineOf(watch.node).agentsGone([{ key, pid: session.pid, tmux: watch.tmux }]).catch(() => undefined) ?? [];
    if (!gone.includes(key)) return;
    // As on opening: the agent reads its servers once, at start.
    if (shares.has(nodeId)) {
      await ensureRegistered(nodeId);
      shareChanged(nodeId);
    }
    watchFromNow(watch);
    watch.start();
  });

  /**
   * The token a folder's Claude starts with: none for the PC's own login. A start that is not a move to the next
   * account (claudeSwitch) begins from the top of the order again, so a spent account is tried again once it is
   * back. A token removed meanwhile falls back to the PC's own login.
   */
  /**
   * A login of its own's config folder on `node`, made ready to start in: the PC's conversations and setup linked
   * in (shared, so a move between accounts resumes the same talk), its login and account state its own. Returns the
   * folder as that PC spells it, or undefined when it could not be made.
   */
  const loginFolder = async (agent: AccountAgent, node: NodeConfig, id: string): Promise<string | undefined> => {
    if (node.kind === "local") {
      const dir = loginDir(agent, homedir(), id).replace(/\//g, sep);
      try {
        const own = join(homedir(), HOME_DIR[agent]);
        mkdirSync(dir, { recursive: true });
        // The conversations made where missing, the rest linked only where the PC has them (loginDirScript).
        mkdirSync(join(own, SHARED_DIRS[agent][0]!), { recursive: true });
        for (const name of SHARED_DIRS[agent]) {
          // A junction needs no admin on Windows, as a folder symlink would.
          if (existsSync(join(own, name)) && !existsSync(join(dir, name))) symlinkSync(join(own, name), join(dir, name), process.platform === "win32" ? "junction" : "dir");
        }
        for (const name of SHARED_FILES[agent]) {
          if (!existsSync(join(own, name))) continue;
          // ponytail: Windows copies the person's files in at each start (a file link needs Developer Mode), so what an
          // account's session changes there stays in its folder; symlink them where Developer Mode can be assumed.
          if (process.platform === "win32") {
            const there = join(dir, name);
            if (!existsSync(there) || statSync(join(own, name)).mtimeMs > statSync(there).mtimeMs) copyFileSync(join(own, name), there);
          }
          else if (!existsSync(join(dir, name))) symlinkSync(join(own, name), join(dir, name));
        }
        return dir;
      } catch {
        return undefined;
      }
    }
    if (node.kind !== "ssh") return undefined;
    const dir = loginDir(agent, node.home, id);
    const made = await machineOf(node).run(loginDirScript(agent, dir), { timeoutMs: 15_000 }).catch(() => undefined);
    return made?.code === 0 ? dir : undefined;
  };
  /**
   * The account a folder's Claude or Codex starts on, as its launch: the env (and flags) that point it there, or
   * none for the PC's own login. A start that is not a move to the next account (accountSwitch) begins with the
   * first account not at its limit; a token removed meanwhile falls back to the PC's own login.
   */
  const accountLaunch = async (agent: AccountAgent, key: string, node: NodeConfig, mayReattach: boolean): Promise<LlmLaunch | "unreachable" | "nokey" | "badmodel" | undefined> => {
    if (!llmHost) return undefined;
    const moving = (claudeMoving.get(key) ?? 0) > Date.now() - 60_000;
    claudeMoving.delete(key);
    // A tmux session reattached goes on with the account it runs on: the order starts again only with a new one.
    // ponytail: after an app restart that account is not known here (kept in memory); the next limit then moves on from the top.
    if (!moving && !mayReattach) {
      claudeAccountOf.delete(key);
      claudeSpent.delete(key);
    }
    const accounts = llmHost.accounts(agent);
    // A bot set to an account starts on it; a limit moves it on as any session (claudeAccountOf).
    // A folder's account picked by hand (accountTop) starts it too, while it is not at its limit.
    const skip = await spentAccounts!(agent);
    const pin = pinOf(key, agent, accounts.order);
    const bot = bots.list().find((b) => botKey(b) === key);
    // A bot on an Anthropic key (its 설정's AI list) runs on that key and its model only, never on the account order.
    const apiKey = agent === "claude" && bot?.model !== undefined ? bot.account : undefined;
    // A model with no key (bots.json edited by hand): refused as a key gone, never run on the subscription.
    if (agent === "claude" && bot?.model !== undefined && apiKey === undefined) return "nokey";
    let account = apiKey ?? claudeAccountOf.get(key) ?? startAccount(accounts.order, skip, bot?.account ?? pinnedStart(pin, accounts.order, skip));
    let launch: LlmLaunch | "unreachable" | undefined;
    if (apiKey !== undefined) {
      // The model goes on the line: one edited into bots.json by hand is checked again.
      if (!validModel(bot!.model!)) return "badmodel";
      // The key goes as a setup-token goes (secretLaunch), in API_KEY_ENV for the settings' apiKeyHelper (usageFlag):
      // never ANTHROPIC_API_KEY, which an interactive Claude stops to ask about. Billed to the key's API account.
      const keyed = await llmHost.secretLaunch(node, apiKey, API_KEY_ENV);
      if (keyed === "nokey") return keyed;
      launch = keyed === "unreachable" ? keyed : { ...keyed, flags: `--model ${bot!.model}`, env: { ...keyed.env, [ACCOUNT_TAG_ENV]: apiKey } };
    } else if (isLoginAccount(account) && LOGIN_AGENTS.includes(agent)) {
      const dir = await loginFolder(agent, node, account);
      if (!dir) return "unreachable";
      const env: Record<string, string> = { [CONFIG_ENV[agent]]: dir, ...(agent === "claude" ? { [ACCOUNT_TAG_ENV]: account } : {}) };
      // Lepons' own MCP server, registered in the PC's own ~/.claude.json: handed to this config folder by file.
      const mcp = agent === "claude" ? await leponsMcpFile(node, dir) : undefined;
      launch = { flags: mcp ? `--mcp-config ${node.kind === "local" && process.platform === "win32" ? `"${mcp}"` : posixQuote(mcp)}` : "", env };
    } else if (account !== DEFAULT_LOGIN && TOKEN_ENV[agent]) {
      // A key from 내 API 키 in the AI's own variable: Claude's setup-token, Cursor's user API key.
      const token = await llmHost.secretLaunch(node, account, TOKEN_ENV[agent]!);
      if (token === "nokey") account = DEFAULT_LOGIN;
      else launch = token === "unreachable" ? token : { ...token, env: { ...token.env, ...(agent === "claude" ? { [ACCOUNT_TAG_ENV]: account } : {}) } };
    } else if (account !== DEFAULT_LOGIN) {
      account = DEFAULT_LOGIN;
    }
    if (launch === "unreachable") return launch;
    claudeAccountOf.set(key, account);
    // A tmux session reattached is the same process: its start, and a /login in it since, stand.
    if (agent === "claude" && !(mayReattach && !moving && claudeLaunched.has(key))) {
      claudeLaunched.set(key, { id: account, at: Date.now() });
      claudeDirectOf.delete(key);
      // Back on the account a /login moved it off: its file is its own again.
      if (loginMoves.get(key)?.from === account) loginMoves.delete(key);
    }
    if (!window.isDestroyed()) window.webContents.send(channels.sessionAccount, key, agent, account, agent === "claude" ? claudeDirectOf.get(key) : undefined, pin);
    return launch;
  };
  /** Lepons' MCP server for a login's own config folder, as a file it is started with; none while the PC shares nothing. */
  const leponsMcpFile = async (node: NodeConfig, dir: string): Promise<string | undefined> => {
    const share = shares.get(node.id);
    const port = node.kind === "local" ? share?.endpoint.port : share?.tunnel?.remotePort;
    if (!share || port === undefined) return undefined;
    const body = JSON.stringify({ mcpServers: { lepons: { type: "http", url: `http://127.0.0.1:${port}/`, headers: { Authorization: `Bearer ${share.endpoint.token}`, [SESSION_HEADER]: `\${${SESSION_VARIABLE}}` } } } });
    const file = `${dir}${node.kind === "local" ? sep : "/"}lepons-mcp.json`;
    if (node.kind === "local") {
      try {
        writeFileSync(file, body, { mode: 0o600 });
        return file;
      } catch {
        return undefined;
      }
    }
    return (await machineOf(node).overwrite(file, body).catch(() => ({ ok: false }))).ok ? file : undefined;
  };
  /**
   * A folder's AI moves to its next account: the one it is on is marked spent -- until its limit resets, as its own
   * reading says, or for an hour when its sign-in failed -- and the next not spent goes on with the same talk.
   */
  ipcMain.handle(channels.claudeSwitch, async (_event, nodeId: string, repoId: string, why?: unknown): Promise<{ account: string } | { none: true }> => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = repoOf(node, repoId);
    if (!node || !repo || !llmHost) return { none: true };
    const key = sessionKey(nodeId, repoId);
    const executor = sessionExecutor.get(key);
    const agent: AccountAgent = isAccountAgent(executor) ? executor : "claude";
    const accounts = llmHost.accounts(agent);
    const skip = await spentAccounts!(agent);
    const now = claudeAccountOf.get(key) ?? firstReady(accounts.order, skip);
    const usage = newestUsage([...lastUsage.values()]);
    // This account's own reading only: another account's full window says nothing of when this one is back.
    // Grok and Cursor leave no reading Lepons can attribute: theirs is the five-hour default, never another AI's window.
    const reading = agent === "claude" ? usage.claudeByAccount?.[now] : agent === "codex" ? usage.codex : undefined;
    llmHost.markSpent(agent, now, why === "auth" ? Date.now() + SIGN_IN_RETRY_MS : limitUntil(reading, Date.now()));
    const spent = claudeSpent.get(key) ?? new Set<string>();
    claudeSpent.set(key, spent.add(now));
    const next = nextAccount(accounts.order, now, new Set([...spent, ...skip]));
    if (next === undefined) return { none: true };
    claudeAccountOf.set(key, next);
    claudeMoving.set(key, Date.now());
    // Every account shares the PC's conversations: the restart goes on with this very talk, in place (resume: true).
    // An id here forked it (--fork-session), a whole copy in /resume at every limit.
    return { account: next };
  });

  // 설정 > AI 계정's button: this folder's AI moves to the first account not at its limit -- nothing marked spent, as
  // a limit's move would -- and goes on with the same conversation there. None when it is already on that account.
  ipcMain.handle(channels.accountTop, async (_event, nodeId: string, repoId: string, account?: unknown): Promise<{ account: string } | { none: true }> => {
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const repo = repoOf(node, repoId);
    if (!node || !repo || !llmHost) return { none: true };
    const key = sessionKey(nodeId, repoId);
    const executor = sessionExecutor.get(key);
    if (!isAccountAgent(executor)) return { none: true };
    const accounts = llmHost.accounts(executor);
    // Picked by hand: that one, its limit mark gone -- the operator knows it is back (a five-hour window reset).
    // A pick pins that account for this folder's AI; { unpin } lets it go (the usual order). No pick: back to the pin.
    const plan = accountTopPlan(accounts.order, await spentAccounts!(executor), pinOf(key, executor, accounts.order),
      typeof account === "string" ? { pick: account } : { unpin: (account as { unpin?: unknown } | null | undefined)?.unpin === true });
    if (plan.picked !== undefined) llmHost.markSpent(executor, plan.picked, 0);
    if (plan.pin !== undefined) accountPins.set(`${key}|${executor}`, plan.pin === null ? "" : pinStored(plan.pin));
    const top = plan.top;
    if (claudeAccountOf.get(key) === top) return { none: true };
    claudeAccountOf.set(key, top);
    claudeMoving.set(key, Date.now());
    claudeSpent.delete(key);
    return { account: top };
  });

  // Shared by openSession (reattach if possible) and restartSession (drop
  // the remote tmux session first, so this always starts a fresh agent).
  const openOrRestartNow = async (
    nodeId: string,
    repoId: string | null,
    cols: number,
    rows: number,
    fresh: boolean,
    executor?: Executor,
    resume?: Resume,
    bypass?: boolean,
    terminal = false,
    // Typed once the new AI is up: what another AI's conversation handed over (handoffPrompt).
    firstPrompt?: string,
    bot?: string,
    // Codex on this model (codexModelList's slug); kept for its relaunches until the folder is opened without one.
    model?: string,
  ): Promise<SessionState> => {
    if (executor !== undefined && executor !== "shell" && !isAgentKind(executor)) {
      return { kind: "closed", reason: "spawn_failed", detail: "Unknown executor" };
    }
    const plain = terminal || executor === "shell";
    const listed = requireNode(nodeId);
    // A bot's session skips permission prompts only by its permit, whatever bypass its opener passed; a bot gone asks.
    const own = bot === undefined ? undefined : bots.list().find((one) => one.nodeId === nodeId && one.repoId === repoId && one.slug === bot);
    // The default 총괄's folder is Lepons' own, never in node.repos: added for this open only.
    const configured = own?.repoId === CHIEF_REPO ? { ...listed, repos: [...listed.repos, botRepo([], own)!] } : listed;
    // A bot works in its folder or nowhere: never in the PC's home.
    if (bot !== undefined && !configured.repos.some((each) => each.id === repoId)) return { kind: "closed", reason: "spawn_failed", detail: "Unknown folder" };
    const node = { ...configured, agent: executor === undefined || plain ? configured.agent : executor };
    // A picked conversation's id goes onto the launch line unquoted, and only
    // an agent that forks a chosen one may take it -- agy would continue the original.
    if (typeof resume === "string" && (plain || !isConversationId(resume) || !agentSpec(node.agent).resumeIdCommand)) {
      return { kind: "closed", reason: "spawn_failed", detail: "Unknown conversation" };
    }
    // One to go on with in place (the chat's /rewind, its copy made already): an id, and a CLI that continues one by it.
    if (typeof resume === "object" && (plain || !isConversationId(resume?.own) || !agentSpec(node.agent).continueIdCommand)) {
      return { kind: "closed", reason: "spawn_failed", detail: "Unknown conversation" };
    }
    forgetChangedKeyAnswers(node.id);
    const key = sessionKey(nodeId, repoId, terminal, bot);
    // A moved terminal claude's permissions are its own, not the bypass the window passes (carriedLaunches).
    // Taken once, here, with the bypass: a later move to the same folder cannot change what this session relaunches with.
    const moved = carriedLaunches.get(key);
    carriedLaunches.delete(key);
    const carry = moved && Date.now() - moved.at <= 60_000 && !plain && bot === undefined && node.agent === "claude" ? moved : undefined;
    const skipAsking = carry ? carry.bypass : bot === undefined ? bypass === true : own !== undefined && botLaunchBypass(own);
    // Known before it connects: a session still connecting, or one whose PC is off, is the phone's to see and close too.
    // Not over a running one's: a restart that fails leaves that session, and stopping it needs its own agent's name.
    if (!sessionExecutor.has(key)) sessionExecutor.set(key, plain ? "shell" : node.agent);
    const ready = await machineOf(node).ready();
    if (!ready.ok) return { kind: "closed", reason: "auth_failed", detail: ready.reason };
    // The start line is built for the PC's tmux (tmuxCommand), asked again at every open: waited for only when none
    // is known yet, else it is read meanwhile and the next open uses it. Whether it is a Mac is read with it, never
    // waited for: unknown is the shared server, which a Mac's start line still finds a session on (tmuxCommand).
    if (node.kind === "ssh" && node.useTmux) {
      const ask = tmuxVersionOf.ask(nodeId);
      if (node.tmuxVersion === undefined && !tmuxVersionOf.unread(nodeId)) {
        const tmuxVersion = await ask;
        if (tmuxVersion !== undefined) node.tmuxVersion = tmuxVersion;
      }
    }
    const folder = node.repos.find((r) => r.id === repoId)?.path;
    // A model pick goes on with the folder's own Codex conversation, by its id: `fork --last` may take a bot's run
    // there, or another terminal's. `--last` only when no id can be read.
    if (resume === true && !plain && bot === undefined && node.agent === "codex" && model !== undefined && /^\w[\w.:-]*$/.test(model)) {
      const id = folder === undefined ? undefined : await conversationOf(node, folder, "codex").catch(() => undefined);
      if (isConversationId(id)) resume = id;
    }
    // What a launch continues, asked again by "다시 켜기": a bot of this AI may have run in the folder meanwhile.
    const plan = (asked: Resume, freshStart: boolean) => launchResume(node.agent, {
      fresh: freshStart,
      resume: asked,
      person: !plain && bot === undefined,
      // This session's own record (its SessionStart), not another AI's that ran under the key before.
      recorded: recordedId(sessionExecutor.get(key) === node.agent ? sessionRecords.get(key)?.path : undefined, node.agent),
      botHere: bots.list().some((one) => one.nodeId === nodeId && one.repoId === repoId && (one.executor === node.agent || one.retired === node.agent)),
    }, () => folder === undefined ? Promise.resolve(undefined) : conversationOf(node, folder, node.agent));
    const { launch, replace } = await plan(resume ?? false, fresh);
    void reconcileWorktrees(nodeId);
    try {
      if (!plain) await machineOf(node).checkAgent(node.agent).catch(async (error: unknown) => {
        // Installed from a terminal since Lepons started: Windows put it on
        // the PATH in the registry, which this process never re-reads.
        if (!(error instanceof ExecutorCheckError && error.reason === "missing" && node.kind === "local" && await refreshWindowsPath())) throw error;
        await machineOf(node).checkAgent(node.agent);
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      // "missing" is the one the window can offer to fix -- by installing.
      if (error instanceof ExecutorCheckError && error.reason !== "unknown") {
        return { kind: "closed", reason: error.reason === "missing" ? "agent_missing" : "unreachable", detail };
      }
      return { kind: "closed", reason: "spawn_failed", detail };
    }
    // The agent reads its servers once, at start: the last moment a missing
    // registration can still reach this session.
    if (!plain && shares.has(nodeId)) {
      await ensureRegistered(nodeId);
      shareChanged(nodeId);
    }
    // agy reads its status line at start; a failure only costs the readout.
    if (!plain && agentSpec(node.agent).can.usage.limits === "statusLineFile") await ensureAgyStatusLine(node);
    // Claude's status line on another PC: that PC's own wrapped in, before the line names the file (usageFlag).
    if (!plain && node.kind === "ssh" && agentSpec(node.agent).can.usage.limits === "statusLineFlag") await ensureRemoteStatusLine(node);
    // A folder set to 내 LLM runs OpenCode on it, or not at all: never quietly on another model.
    const llm = !plain && node.agent === "opencode" && llmHost ? await llmHost.launchFor(key, node, botLlmId(key)) : "";
    if (llm === "unreachable" || llm === "nokey") return { kind: "closed", reason: "spawn_failed", detail: t(llm === "nokey" ? "llm.nokeyOpen" : "llm.unreachable") };
    if (llm) llmLaunches.set(key, llm);
    else llmLaunches.delete(key);
    // Claude and Codex run on the account the order puts first not at its limit, or the one a limit moved them to; bots too.
    const account = !plain && isAccountAgent(node.agent) && llmHost ? await accountLaunch(node.agent, key, node, !fresh && node.kind === "ssh" && node.useTmux) : undefined;
    if (account === "unreachable") return { kind: "closed", reason: "unreachable", detail: t("accounts.tokenUnreachable") };
    if (account === "nokey" || account === "badmodel") return { kind: "closed", reason: "spawn_failed", detail: t(account === "nokey" ? "bots.keyGoneOpen" : "bots.badModelOpen") };
    if (account) accountLaunches.set(key, account);
    else accountLaunches.delete(key);
    // Only a name Codex lists, nothing a shell or Codex's own flags would read as more.
    if (model !== undefined && /^\w[\w.:-]*$/.test(model)) modelLaunches.set(key, model);
    else if (fresh) modelLaunches.delete(key);
    sessions.get(key)?.close();
    agentWatch.delete(key);
    setAgentGone(key, false);
    // A pick replaces what the folder's tmux session still runs: reattaching would ignore it. Never a reattach (launchResume).
    if (replace && node.kind === "ssh" && node.useTmux) {
      await machineOf(node).run(tmuxKillCommand(key, plain ? "shell" : node.agent, node.darwin), { login: true });
    }
    // Whether this AI's tmux session is there, on its own server on a Mac (tmuxOf).
    const agentTmux = tmuxSessionName(tmuxScope(key, node.agent));
    const hasSession = tmuxHasCommand(agentTmux, node.kind === "ssh" && node.darwin);
    // A bot's preamble goes only to an AI started now: over tmux an open may reattach one already running.
    if (bot !== undefined && firstPrompt && !fresh && node.kind === "ssh" && node.useTmux) {
      const there = await machineOf(node).run(hasSession, { login: true, timeoutMs: probeTimeoutMs }).catch(() => undefined);
      if (!there || there.timedOut || there.code === 0) firstPrompt = undefined;
    }
    // An AI this open attaches to again (after an app restart, say) was already at work: its talk is this session's (openedStamp).
    // Asked only when this AI is new to the key: a reconnect keeps its stamp.
    const reattached = await (!plain && bot === undefined && !fresh && !replace && node.kind === "ssh" && node.useTmux && sessionOpenedAt.get(key)?.agent !== node.agent
      ? machineOf(node).run(hasSession, { login: true, timeoutMs: probeTimeoutMs }).then((there) => there !== undefined && !there.timedOut && there.code === 0, () => false)
      : Promise.resolve(false));
    const repo = repoId === null ? undefined : node.repos.find((r) => r.id === repoId);
    // The CLI is brought up to date by the first session each machine gets
    // after Lepons starts -- "once per power-on" -- not on every launch.
    const updateKey = `${nodeId}::${node.agent}`;
    // Not with a handoff to type: a quiet update would take it, and its Enter, at the shell. The next session updates.
    // Nor for a bot: its AI would come up behind the update, past the grace a look gives it, and read as up meanwhile.
    const update = !plain && !firstPrompt && bot === undefined && !updatedThisRun.has(updateKey);
    if (!plain && !firstPrompt && bot === undefined) updatedThisRun.add(updateKey);
    // A PC's own terminal has no folder: home, as a remote login lands there too.
    const cwd = repo?.path ?? (node.kind === "local" ? homedir() : undefined);
    const { session, survives } = buildSession(node, key, cwd, cols, rows, launch, update, plain, skipAsking, repo?.label, bot !== undefined, carry?.flags);
    sessions.set(key, session);
    // Only the same AI reattached in tmux keeps its record; any other open starts a CLI that reports its own. `replace`
    // (a fresh start, or a picked conversation) killed the tmux session above: a new CLI too.
    if (!(!replace && node.kind === "ssh" && node.useTmux && sessionExecutor.get(key) === (plain ? "shell" : node.agent))) sessionRecords.delete(key);
    // A launch line that surely runs (no tmux session to attach to instead) and goes on with nothing: a new conversation,
    // none of the folder's older talk its own (newTalkRead).
    if (!plain && launch === false && (replace || node.kind !== "ssh" || !node.useTmux)) newTalks.set(key, { at: Date.now(), remote: node.kind === "ssh" });
    else newTalks.delete(key);
    sessionExecutor.set(key, plain ? "shell" : node.agent);
    sessionOpenedAt.set(key, openedStamp(sessionOpenedAt.get(key), plain ? "shell" : node.agent, reattached, Date.now()));
    const screen = { ring: new OutputRing(), cols, rows };
    screens.set(key, screen);
    if (survives) survivesDisconnect.add(key);
    else survivesDisconnect.delete(key);
    // What main types into a person's session by itself goes in only while nobody has typed into it since `from`, nor
    // in the last 3 s (main cannot tell their keys from Lepons' own); else it goes to the window, which waits until they
    // stop (auto-type.ts, main.ts typeHandoff). A bot's session keeps its own rules.
    const openedAt = Date.now();
    const nobodyTypedSince = (from: number) => () => {
      const at = lastInputAt.get(key) ?? -Infinity;
      return at < from && Date.now() - at >= 3000;
    };
    const handBack = (text: string) => ({
      ms: 20_000,
      gaveUp: () => void (!window.isDestroyed() && window.webContents.send(channels.handoffHeld, key, text)),
      typedSince: (at: number) => (lastInputAt.get(key) ?? -Infinity) >= at,
    });
    const typeFork = (fork: string, from: number) =>
      bot === undefined ? typeWhenSettled(session, fork, 1500, undefined, nobodyTypedSince(from), undefined, handBack(fork)) : typeWhenSettled(session, fork);
    const watch = !plain && (node.kind === "local" || node.useTmux) ? {
      node,
      tmux: node.kind === "ssh" ? tmuxSessionName(tmuxScope(key, node.agent)) : undefined,
      notBefore: Infinity,
      // SSH tmux reopens its command channel: an rc may have attached the old one to another AI.
      start: () => void (async () => {
        if (node.kind === "ssh" && node.useTmux) {
          await openOrRestart(nodeId, repoId, screen.cols, screen.rows, false, node.agent, bot === undefined, bypass, terminal,
            bot === undefined ? undefined : firstPrompt, bot, modelLaunches.get(key));
          return;
        }
        // 내 LLM is asked again: its tunnel may have a new port by now, its server be off, or its key file be gone.
        // A token's key file is read once: another one for the line typed again.
        // Only a token goes by a file read once; a login of its own's folder stays as it is.
        const launched = accountLaunches.get(key);
        if (launched?.keyFile !== undefined && node.kind === "ssh" && llmHost) {
          // The key's own variable, as it first went (Claude's token, Cursor's API key), never assumed Claude's.
          const again = await llmHost.secretLaunch(node, claudeAccountOf.get(key) ?? DEFAULT_LOGIN, launched.keyEnv ?? CLAUDE_TOKEN_ENV);
          if (typeof again === "string") return;
          // Its flags as first launched: an API-key bot's --model.
          accountLaunches.set(key, { ...again, flags: launched.flags, env: { ...again.env, ...launched.env } });
        }
        if (llmLaunches.has(key) && llmHost) {
          const again = await llmHost.launchFor(key, node, botLlmId(key));
          if (again === "unreachable" || again === "nokey") return;
          if (again) llmLaunches.set(key, again);
          else llmLaunches.delete(key);
        }
        // The operator may have moved about in the shell the AI left. Over SSH this is tmux, which has its own -c.
        const back = node.kind !== "local" || !cwd ? "" : process.platform === "win32" ? `cd /d "${cwd}" && ` : `cd ${posixQuote(cwd)} && `;
        // A bot never continues a conversation: it would take up the person's newest in the folder.
        const goOn = (await plan(bot === undefined, false)).launch;
        session.write(`${back}${launchLine(node, key, cwd, goOn, false, false, skipAsking, repo?.label, bot !== undefined, carry?.flags)}\r`);
        const fork = agentSpec(node.agent).forkCommand;
        if (fork) typeFork(fork, Date.now());
      })(),
    } : undefined;
    if (watch) agentWatch.set(key, watch);
    let outputQuiet: NodeJS.Timeout | undefined;
    let tabQuiet: NodeJS.Timeout | undefined;
    // A character split between two chunks (Korean is 3 bytes) waits for its rest instead of showing as U+FFFD.
    // One per session: it goes with this closure when the session does.
    const decoder = new StringDecoder("utf8");
    session.on("data", (chunk: Buffer) => {
      // Per session: another one's output must not hold this quiet off. Also how something started by hand in what the AI left gets noticed.
      if (watch) {
        clearTimeout(outputQuiet);
        outputQuiet = setTimeout(() => lookAt(node), OUTPUT_QUIET_MS);
        outputQuiet.unref();
      }
      // A watched terminal tab going quiet for TAB_QUIET_MS is one more look (its claude may have finished a turn).
      // So is its folder's own tab, when a claude in the terminal tab waits for that one.
      if (watchedTabs.has(key) || watchedTabs.has(`${key}::terminal`)) {
        clearTimeout(tabQuiet);
        tabQuiet = setTimeout(() => void lookTabs().catch((error) => console.log("terminal-tab look failed:", String(error))), TAB_QUIET_MS);
        tabQuiet.unref();
      }
      const text = decoder.write(chunk);
      screen.ring.push(chunk);
      if (!text) return;
      phoneHost?.api.output(key, text);
      if (!window.isDestroyed()) {
        window.webContents.send(channels.data, key, text);
      }
    });
    session.on("state", (state: SessionState) => {
      // Its last screen goes with it -- unless a reopen already put a new one there.
      if (state.kind === "closed" && screens.get(key) === screen) screens.delete(key);
      // The folder's own tab is free now: the claude left in its terminal tab may move in.
      if (state.kind === "closed" && watchedTabs.has(`${key}::terminal`)) lookTabsSoon();
      if (!window.isDestroyed()) window.webContents.send(channels.state, key, state);
      if (watch && state.kind === "ready") watchFromNow(watch, update && node.kind === "ssh");
      if (state.kind === "closed" && watch && agentWatch.get(key) === watch) {
        agentWatch.delete(key);
        setAgentGone(key, false);
      }
      // Its AI quit (quitOnExit): forgotten as stopSessionKey forgets a stopped one; a tmux session ended with its pane.
      if (state.kind === "closed" && state.reason === "agent_quit" && sessions.get(key) === session) {
        sessions.delete(key);
        sessionExecutor.delete(key);
        sessionRecords.delete(key);
        sessionOpenedAt.delete(key);
        survivesDisconnect.delete(key);
      }
      onSessionState(nodeId, key, state, fresh, session);
    });
    // Antigravity forks only from inside the conversation, so it is told to
    // once its screen is up. Not where tmux may have reattached a running
    // agy: that would branch the conversation open there.
    const fork = agentSpec(node.agent).forkCommand;
    if (fork && resume === true && !plain && !(node.kind === "ssh" && node.useTmux && !fresh)) typeFork(fork, openedAt);
    // A bot's line waits for a look to find its AI up: if that AI never starts, the line would run in the shell.
    // Never once a person has typed there meanwhile: it would land in what they wrote.
    // ponytail: that case keeps a 3 s look going until the session closes; give typeWhenSettled a way to give up if it ever costs.
    const botReady = () => agentSettled(key) && (lastInputAt.get(key) ?? -Infinity) < openedAt;
    // Soon after the AI's own sign that its prompt takes words (readyMark); a long quiet where it gives none.
    // A handoff its AI never marks up after a question goes to the window after a while, which types it only over a
    // plain prompt (main.ts typeHandoff); a bot's line waits as before.
    const handoff = firstPrompt?.replace(/\s+/g, " ");
    const held = bot === undefined && handoff ? handBack(handoff) : undefined;
    // A bot's folder was chosen when the bot was made: its AI's folder-trust question is answered here, so the line
    // below and a scheduled run's (bot-scheduler, which holds while a start question shows) go on. Never a person's session.
    if (bot !== undefined && !plain) answerTrust(session, agentSpec(node.agent).readyMark);
    if (handoff && !plain) typeWhenSettled(session, handoff, 3000, startQuestion, bot === undefined ? nobodyTypedSince(openedAt) : botReady, agentSpec(node.agent).readyMark, held);
    return session.open();
  };

  // One open per session at a time, whoever asks (the window, a bot's run, the phone), so none closes the session
  // another is still making (open-once.ts). A restart waits its turn and then restarts.
  const openOnceFor = openOnce<SessionState>();
  const openOrRestart = (...args: Parameters<typeof openOrRestartNow>): Promise<SessionState> => {
    const [nodeId, repoId, , , fresh, , , , terminal, , bot] = args;
    return openOnceFor(sessionKey(nodeId, repoId, terminal, bot), () => openOrRestartNow(...args), !fresh);
  };

  /**
   * What the window hands over to type first; for a bot it opens (`bot`: its slug), the line that has it read its profile
   * (a scheduled run adds its own). A given first prompt follows the preamble: a bot's first chat still reads its profile, and owner.ts
   * knows a bot's record only by a prompt that starts with its preamble.
   */
  const firstPromptOf = (nodeId: string, repoId: string | null, firstPrompt: unknown, bot: unknown): string | undefined => {
    const given = typeof firstPrompt === "string" ? firstPrompt : undefined;
    const found = typeof bot === "string" ? bots.list().find((one) => one.nodeId === nodeId && one.repoId === repoId && one.slug === bot) : undefined;
    if (!found) return given;
    return given === undefined ? botPreamble(found) : `${botPreamble(found)} ${given}`;
  };

  ipcMain.handle(
    channels.openSession,
    (_event, nodeId: string, repoId: string | null, cols: number, rows: number, executor?: Executor, resume?: boolean | string, bypass?: boolean, terminal?: boolean, firstPrompt?: string, bot?: string): Promise<SessionState> =>
      // A bot never continues a person's conversation.
      openOrRestart(nodeId, repoId, cols, rows, false, executor, typeof bot === "string" ? false : resume, bypass, terminal, firstPromptOf(nodeId, repoId, firstPrompt, bot), typeof bot === "string" ? bot : undefined),
  );

  ipcMain.handle(
    channels.restartSession,
    (_event, nodeId: string, repoId: string | null, cols: number, rows: number, executor?: Executor, resume?: Resume, bypass?: boolean, terminal?: boolean, firstPrompt?: string, bot?: string, model?: unknown): Promise<SessionState> =>
      // A bot's session restarts as itself, never as the folder's plain one, and never continues a person's conversation.
      openOrRestart(nodeId, repoId, cols, rows, true, executor, typeof bot === "string" ? false : resume, bypass, terminal, firstPromptOf(nodeId, repoId, firstPrompt, bot), typeof bot === "string" ? bot : undefined, typeof model === "string" ? model : undefined),
  );

  ipcMain.on(channels.writeSession, (_event, key: string, data: string) => {
    // The terminal answering tmux's or an AI's question is not someone typing: a bot's run would wait for it.
    if (!isTerminalReport(data)) {
      const at = Date.now();
      lastInputAt.set(key, at);
      if (data === "\r") {
        lastEnterAt.set(key, at);
        // A tab whose claude is being watched: an Enter there is one more look.
        if (watchedTabs.has(key)) lookTabsSoon();
      }
    }
    sessions.get(key)?.write(data);
  });
  // The chat composer's line and its Enter went in just before (same channel order): no draft is left on the prompt line.
  ipcMain.on(channels.lineSent, (_event, key: unknown) => {
    if (typeof key === "string") lineSentAt.set(key, Date.now());
  });

  // Nothing should stay connected overnight, but leaving the desk is not the
  // same as leaving for the night. Locking starts a long countdown rather than
  // closing anything: lunch and meetings pass under it, an unattended night
  // does not. Unlocking cancels it. The trigger is the operator being away,
  // not a stopwatch on session traffic -- a terminal can sit quiet for an hour
  // while its owner reads the screen.
  //
  // Only sessions whose work survives a disconnect are closed; without tmux
  // this would kill what was running rather than park it.
  //
  // How long is a setting (자리를 오래 비우면 원격 연결 닫기), off until picked:
  // read when the countdown starts, so off never starts one.
  const awayStore = new TextMapStore(join(userData, "away-close.json"));
  let awayTimer: NodeJS.Timeout | undefined;

  const park = (why: string) => {
    for (const [key, session] of sessions) {
      if (!survivesDisconnect.has(key)) continue;
      // A bot works while its owner is away.
      if (botOfKey(key) !== undefined) continue;
      if (session.state.kind !== "ready") continue;
      console.log(`parking ${key} (${why})`);
      session.close("idle_closed");
    }
  };
  const startAwayCountdown = (why: string) => {
    const minutes = awayCloseMinutes(awayStore.get("after"));
    if (awayTimer || minutes === 0) return;
    awayTimer = setTimeout(() => {
      awayTimer = undefined;
      park(`${why} for ${minutes} min`);
    }, minutes * 60_000);
    awayTimer.unref();
  };
  const cancelAwayCountdown = () => {
    if (!awayTimer) return;
    clearTimeout(awayTimer);
    awayTimer = undefined;
  };

  powerMonitor.on("lock-screen", () => startAwayCountdown("locked"));
  powerMonitor.on("suspend", () => startAwayCountdown("suspended"));
  powerMonitor.on("unlock-screen", cancelAwayCountdown);
  powerMonitor.on("resume", cancelAwayCountdown);
  // A remote session in tmux keeps its scrollback in tmux: the pane's scrollbar asks where its view is, and moves it.
  // One held connection per PC for these, opened at the first ask (a channel per ask, not a handshake).
  // ponytail: held for as long as Lepons runs; stop it when no remote pane is on screen if that ever costs.
  const scrollPool = new ProbePool();
  scrollPool.start();
  ipcMain.handle(channels.tmuxScroll, async (_event, key: string, to?: unknown, find?: { text?: unknown; up?: unknown }) => {
    const node = nodes.list().find((one) => key.startsWith(`${one.id}::`));
    const agent = sessionExecutor.get(key);
    if (node?.kind !== "ssh" || !node.useTmux || agent === undefined || !survivesDisconnect.has(key)) return undefined;
    const name = tmuxSessionName(tmuxScope(key, agent));
    const move = typeof to === "number" && Number.isFinite(to) ? Math.max(0, Math.round(to)) : undefined;
    const search = typeof find?.text === "string" && find.text !== "" ? { text: find.text, up: find.up !== false } : undefined;
    // Over the pane's own connection: the chat leaves copy mode this way before each line it types (sendFromChat).
    const command = tmuxScrollCommand(name, move, search, node.tmuxVersion, node.darwin);
    return parseTmuxScroll((await openTerminal(node.id, key)?.exec(command)) ?? (await scrollPool.run(node.id, sshOptions(node), command)) ?? "");
  });

  ipcMain.on(channels.resizeSession, (_event, key: string, cols: number, rows: number) => {
    sessions.get(key)?.resize(cols, rows);
    const screen = screens.get(key);
    if (screen) Object.assign(screen, { cols, rows });
  });

  // Detaching, not stopping: what tmux holds keeps running on its machine,
  // ready to reattach to -- the difference from switching every lamp off.
  // Remote sessions only: a local terminal has no connection to drop, so
  // closing it would just end its work. Shares stay up too; a detached
  // agent may still be using their tunnel. Given a PC, only that one.
  const disconnectAll = async (window: BrowserWindow, only?: string) => {
    const remote = nodes.list().filter((node) => node.kind === "ssh" && (only === undefined || node.id === only)).map((node) => node.id);
    const open = [...sessions].filter(([key, session]) =>
      session.state.kind !== "closed" && remote.some((id) => key === id || key.startsWith(`${id}::`)));
    if (open.length === 0) {
      await appDialog(window, { type: "info", message: t("power.nothingToDisconnect") });
      return;
    }
    const { response } = await appDialog(window, {
      type: "question",
      message: only === undefined ? t("power.disconnectConfirm", { count: open.length })
        : t("power.disconnectPcConfirm", { count: open.length, machine: machineLabel(requireNode(only)) }),
      detail: t("power.disconnectDetail"),
      buttons: [t("power.disconnect"), t("common.cancel")],
      defaultId: 1,
      cancelId: 1,
    });
    if (response === 0) for (const [, session] of open) session.close();
  };

  /**
   * The update the operator started: downloading, or downloaded and waiting
   * to be installed when Lepons closes. One at a time.
   */
  let update: { state: "downloading" } | { state: "ready"; latest: string; restart: () => void; dmg: boolean } | undefined;
  /** Closing to restart into the update: the next launch reopens the panes unasked. */
  let resuming = false;

  /**
   * Downloads and verifies the new version, then puts it in place as Lepons
   * quits: right away if the operator restarts now, otherwise whenever they
   * next close it. The app-only patch if the release has one for this
   * runtime; the installer, on Windows, if not or if it could not be staged
   * -- an install folder Lepons cannot write to, say. Run on "quit", after
   * window-all-closed has torn sessions and tunnels down -- and not at all if
   * closing was called off, say for unsaved edits.
   */
  const installUpdate = async (window: BrowserWindow, release: Extract<UpdateCheck, { kind: "newer" }>) => {
    update = { state: "downloading" };
    const progress = (fraction: number) => {
      if (!window.isDestroyed()) window.setProgressBar(fraction);
    };
    const dir = join(app.getPath("temp"), "lepons-update");
    let apply: ((restart: boolean) => void) | undefined;
    let dmg = false;
    let failure: unknown;
    if (release.patch) {
      try {
        await mkdir(dir, { recursive: true });
        const file = join(dir, release.patch.name);
        await downloadVerified(release.patch, file, progress);
        let staged = join(process.resourcesPath, "app.asar.new");
        if (file.endsWith(".exe")) {
          // Windows: run only a patch signed as this app is (patchTrusted); else the full installer below.
          const [mine, theirs] = await Promise.all([authenticodeOf(process.execPath), authenticodeOf(file)]);
          if (!patchTrusted(mine, theirs)) throw new Error(`patch signature: ${theirs.status}`);
          staged = await runPatchExe(file, process.resourcesPath);
        } else {
          await unpackPatch(file, staged);
        }
        // The swap runs this executable as Node: Electron's RunAsNode fuse
        // has to stay on, or the archive is never replaced.
        apply = (restart) => {
          const relaunch = restart ? [process.execPath, ...process.argv.slice(1)] : [];
          spawn(process.execPath, swapArgs(process.pid, staged, join(process.resourcesPath, "app.asar"), relaunch), {
            env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
            detached: true,
            stdio: "ignore",
            windowsHide: true,
          }).unref();
        };
      } catch (error) {
        failure = error;
      }
    }
    if (!apply && release.installer) {
      try {
        await mkdir(dir, { recursive: true });
        const dest = join(dir, release.installer.name);
        await downloadVerified(release.installer, dest, progress);
        if (process.platform === "darwin" && dest.endsWith(".zip")) {
          // The whole signed app, put in the old one's place once Lepons has quit (mac-update.ts).
          // Run from the DMG or Downloads there is no place to put it: moving the app comes first.
          // ponytail: an Applications folder this account cannot write leaves the old app; the update is offered again.
          if (!app.isInApplicationsFolder()) throw Object.assign(new Error("not in Applications"), { code: "EROFS" });
          const current = appBundleOf(process.execPath);
          const unpacked = join(dir, "app");
          await rm(unpacked, { recursive: true, force: true });
          await mkdir(unpacked, { recursive: true });
          const fresh = await stageMacApp(dest, unpacked, current);
          apply = (restart) => spawn("/bin/sh", macSwapArgs(process.pid, fresh, current, restart), { detached: true, stdio: "ignore" }).unref();
        } else {
          // A Mac's installer is otherwise the DMG: opened once Lepons has quit,
          // for the new app to be dragged over the old one -- same signature, so
          // macOS keeps the folder permissions it gave.
          dmg = process.platform === "darwin";
          apply = (restart) => (dmg
            ? spawn("open", [dest], { detached: true, stdio: "ignore" })
            : spawn(dest, installerArgs(restart), { detached: true, stdio: "ignore" })).unref();
        }
      } catch (error) {
        failure = error;
      }
    }
    progress(-1);
    if (!apply) {
      update = undefined;
      // Run from the DMG or Downloads, macOS gives the app a read-only copy:
      // the patch cannot be written, and moving the app is the fix.
      const code = (failure as NodeJS.ErrnoException | undefined)?.code;
      if (process.platform === "darwin" && !app.isInApplicationsFolder() && (code === "EROFS" || code === "EACCES" || code === "EPERM")) {
        await offerMoveToApplications(window, true);
        return;
      }
      const { response } = await appDialog(window, {
        type: "error",
        message: t("update.downloadFailed"),
        detail: failure instanceof Error ? failure.message : String(failure),
        buttons: [t("update.open"), t("common.close")],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 0) void shell.openExternal(release.url);
      return;
    }
    const install = apply;
    app.once("quit", () => install(resuming));
    update = { state: "ready", latest: release.latest, restart: () => { resuming = true; window.close(); }, dmg };
    await offerRestart(window);
  };

  /**
   * Opened from the DMG or Downloads, a Mac app runs from a read-only
   * translocated copy where no update can be written. Asked once at launch;
   * "no" is remembered, and asked again (`force`) when an update fails for
   * exactly that reason. On success Electron quits and relaunches from
   * /Applications; its default conflict handling replaces an older copy
   * there, or focuses it and quits this one if that copy is running.
   */
  const offerMoveToApplications = async (window: BrowserWindow, force: boolean) => {
    if (process.platform !== "darwin" || !app.isPackaged || app.isInApplicationsFolder()) return;
    const declined = join(userData, "move-to-applications-declined");
    if (!force && existsSync(declined)) return;
    const { response } = await appDialog(window, {
      type: "question",
      message: t("move.ask"),
      detail: t("move.detail"),
      buttons: [t("move.confirm"), t("move.keep")],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) {
      writeFileSync(declined, "");
      return;
    }
    try {
      // false only when the operator cancels the password prompt.
      app.moveToApplicationsFolder();
    } catch (error) {
      await appDialog(window, { type: "error", message: t("move.failed"), detail: error instanceof Error ? error.message : String(error) });
    }
  };

  const offerRestart = async (window: BrowserWindow) => {
    if (update?.state !== "ready") return;
    const { response } = await appDialog(window, {
      type: "info",
      message: t("update.ready", { latest: update.latest }),
      // A Mac on a release with no zip installs by its DMG, opened when Lepons quits (see installUpdate).
      detail: t(update.dmg ? "update.readyDetailMac" : "update.readyDetail"),
      buttons: [t(update.dmg ? "update.restartNowMac" : "update.restartNow"), t("update.onQuit")],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) update.restart();
  };

  // `quiet` is the check made at launch: it speaks only when there is
  // something to install, never to say "up to date" or "could not check".
  const LOOK_MS = 24 * 60 * 60_000;
  let nextUpdateLook = Date.now() + LOOK_MS;
  /** The version its dialog was last shown for: taken or cancelled there, the toast does not ask again. */
  let offered: string | undefined;
  const latestUpdate = async (): Promise<UpdateCheck> => {
    const target = { platform: process.platform, arch: process.arch, fingerprint: __RUNTIME_FINGERPRINT__ };
    const result = await checkForUpdate(app.getVersion(), undefined, process.platform, app.isPackaged ? target : undefined);
    // Offline, as just after a sleep: an hour, not a day.
    nextUpdateLook = Date.now() + (result.kind === "failed" ? 60 * 60_000 : LOOK_MS);
    return result;
  };
  const reportUpdate = async (window: BrowserWindow, quiet = false) => {
    if (update?.state === "downloading") {
      await appDialog(window, { type: "info", message: t("update.downloading") });
      return;
    }
    if (update?.state === "ready") {
      await offerRestart(window);
      return;
    }
    const current = app.getVersion();
    const result = await latestUpdate();
    if (quiet && result.kind !== "newer") return;
    if (result.kind === "newer") offered = result.latest;
    if (result.kind === "failed") {
      await appDialog(window, result.resetAt
        ? { type: "warning", message: t("update.rateLimited", { time: formatDate(result.resetAt, { hour: "2-digit", minute: "2-digit" }) }), detail: result.detail }
        : { type: "warning", message: t("update.failed"), detail: result.detail });
    } else if (result.kind === "current") {
      await appDialog(window, { type: "info", message: t("update.current", { current }) });
    } else if (result.patch || result.installer) {
      const { response } = await appDialog(window, {
        type: "info",
        message: t("update.newer", { latest: result.latest, current }),
        detail: result.patch
          ? t("update.patchDetail", { size: Math.ceil(result.patch.size / 1_000_000) })
          : t("update.installDetail"),
        buttons: [t("update.installNow"), t("update.open"), t("common.cancel")],
        defaultId: 0,
        cancelId: 2,
      });
      if (response === 1) void shell.openExternal(result.url);
      if (response === 0) await installUpdate(window, result);
    } else {
      const { response } = await appDialog(window, {
        type: "info",
        message: t("update.newer", { latest: result.latest, current }),
        detail: t("update.newerDetail"),
        buttons: [t("update.open"), t("common.cancel")],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 0) void shell.openExternal(result.url);
    }
  };
  // Lepons is often left running for days, so a launch alone misses a release. Looked for as the window is come back
  // to, once a day at most and never on a timer. Said in a toast: a dialog would take the keys being typed.
  window.on("focus", () => {
    if (!app.isPackaged || update || Date.now() < nextUpdateLook) return;
    nextUpdateLook = Date.now() + LOOK_MS;
    void latestUpdate().then((result) => {
      if (result.kind === "newer" && result.latest !== offered && !update && !window.isDestroyed()) window.webContents.send(channels.updateOut, result.latest, app.getVersion());
    });
  });
  // Asked once per launch, after the window has drawn, so a new release is
  // offered without the operator having to go looking in the settings window.
  // Not in development: a working copy is usually ahead of every release.
  // After the question about the last run's panes, which the page answers with its first saveLayout: one at a time.
  let layoutSaved = (): void => {};
  const firstLayout = new Promise<void>((resolve) => { layoutSaved = resolve; });
  if (app.isPackaged) {
    window.webContents.once("did-finish-load", () => void offerMoveToApplications(window, false).then(() => firstLayout).then(() => reportUpdate(window, true)));
  }

  // Links in a terminal. Only http(s): a terminal line is whatever a program
  // printed, and file: or custom schemes would hand it more than a page.
  // A remote session's localhost is that machine's, not this one's, so it
  // goes through a forward kept per machine and port until Lepons closes.
  const forwards = new Map<string, Promise<{ ok: true; localPort: number; close(): void } | { ok: false; detail: string }>>();
  ipcMain.handle(channels.openLink, async (_event, nodeId: string, raw: string) => {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return t("link.bad");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return t("link.bad");
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    const loopback = ["localhost", "127.0.0.1", "0.0.0.0", "[::1]"].includes(url.hostname);
    if (node?.kind !== "ssh" || !loopback) {
      await shell.openExternal(url.href);
      return undefined;
    }
    const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
    const key = `${nodeId}:${port}`;
    let forward = forwards.get(key);
    if (!forward) {
      forward = (async () => {
        const ready = await ensureKeyReady(node);
        if (!ready.ok) return { ok: false as const, detail: ready.reason };
        const opened = await openForwardTunnel(sshOptions(node), port, () => forwards.delete(key));
        if (!opened.ok) return { ok: false as const, detail: opened.detail };
        app.once("will-quit", () => opened.close());
        return { ok: true as const, localPort: opened.localPort, close: opened.close };
      })();
      forwards.set(key, forward);
    }
    const ready = await forward;
    if (!ready.ok) {
      forwards.delete(key);
      return t("link.forwardFailed", { detail: ready.detail });
    }
    url.hostname = "127.0.0.1";
    url.port = String(ready.localPort);
    await shell.openExternal(url.href);
    return undefined;
  });

  // Each folder's manifests, read once in a while: a dependency is added far
  // less often than the map is opened.
  const manifestCache = new Map<string, { at: number; manifests: Manifests }>();
  ipcMain.handle(channels.shareSuggestions, async () => {
    const all = nodes.list();
    const folders = candidateRepos().filter((repo) => repo.kind === "folder");
    const read = await Promise.all(folders.map(async (repo) => {
      const cached = manifestCache.get(repo.wireId);
      const node = all.find((candidate) => candidate.id === repo.ownerNodeId);
      let manifests = cached && Date.now() - cached.at < 10 * 60_000 ? cached.manifests : undefined;
      if (!manifests) {
        // Undefined when the PC could not be read, which is not cached: it may be back in a minute.
        const read = node ? await machineOf(node).manifests(repo.root).catch(() => undefined) : undefined;
        if (read) manifestCache.set(repo.wireId, { at: Date.now(), manifests: read });
        manifests = read ?? {};
      }
      return { wireId: repo.wireId, ownerNodeId: repo.ownerNodeId, manifests };
    }));
    const edges = all.flatMap((node) => [...grants.for(node.id)].map((wireId) => ({ repoWireId: wireId, consumerNodeId: node.id })));
    return suggestShares(read, edges);
  });

  ipcMain.on(channels.closeForward, (_event, nodeId: string, port: number) => {
    const key = `${nodeId}:${port}`;
    void forwards.get(key)?.then((forward) => {
      if (forward.ok) forward.close();
    });
    forwards.delete(key);
  });

  const toggleMaximize = (window: BrowserWindow | null): void => {
    if (window?.isMaximized()) window.unmaximize();
    else window?.maximize();
  };
  ipcMain.on(channels.toggleMaximize, (event) => toggleMaximize(BrowserWindow.fromWebContents(event.sender)));
  // The Windows title strip's ─ □ ✕. ✕ is close(), so the page's guard on
  // unsaved edits still runs.
  ipcMain.on(channels.windowControl, (event, action: "minimize" | "maximize" | "close") => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (action === "minimize") window?.minimize();
    else if (action === "maximize") toggleMaximize(window);
    else if (action === "close") window?.close();
  });
  // A pane header dragged by hand moves the window. At a scaled display
  // getBounds reads a pixel or two larger than what was set (setPosition and
  // the content bounds drift the same way), so the size a drag keeps is the
  // one it last set, unless the window was really resized since.
  let moveFrom: Electron.Rectangle | undefined;
  ipcMain.on(channels.moveWindow, (event, dx: number, dy: number, start: boolean) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window.isMaximized() || window.isFullScreen()) return;
    if (start || !moveFrom) {
      const now = window.getBounds();
      const same = moveFrom && Math.abs(now.width - moveFrom.width) <= 3 && Math.abs(now.height - moveFrom.height) <= 3;
      moveFrom = same && moveFrom ? { ...now, width: moveFrom.width, height: moveFrom.height } : now;
    }
    window.setBounds({ ...moveFrom, x: moveFrom.x + Math.round(dx), y: moveFrom.y + Math.round(dy) });
  });

  // The row's own settings, behind one button: four icons side by side read
  // as a wall on a row whose point is its name. Native for fileMenu's reasons.
  // The renderer's own small menus (a PC's head): it names the items, main only shows them.
  ipcMain.handle(channels.popupMenu, (event, items: unknown) => new Promise<string | undefined>((resolve) => {
    const list = Array.isArray(items) ? items.slice(0, 30) : [];
    const menu = Menu.buildFromTemplate(list.map((item): MenuItemConstructorOptions =>
      item === "-" || typeof item?.id !== "string" ? { type: "separator" } : { label: String(item.label).slice(0, 120), click: () => resolve(item.id) }));
    // On some platforms the close comes before the click: give the click its turn.
    menu.popup({ window: BrowserWindow.fromWebContents(event.sender) ?? undefined, callback: () => setTimeout(() => resolve(undefined), 100) });
  }));

  // A terminal's right-click: the two things a terminal's own menu offers.
  ipcMain.on(channels.terminalMenu, (event, key: string, canCopy: boolean, more?: TerminalMenuMore) => {
    const send = (action: string) => () => event.sender.send(channels.terminalAction, action, key);
    // The AI's accounts, to move this session onto one by hand (its conversation goes on).
    const list = Array.isArray(more?.accounts) ? more.accounts.filter((one): one is { id: string; label: string; on: boolean } =>
      typeof one?.id === "string" && typeof one?.label === "string").slice(0, 20) : [];
    const below: MenuItemConstructorOptions[] = [
      ...(more?.otherAi === true ? [{ label: `${t("chat.otherAi")}…`, click: send("otherAi") }] : []),
      ...(list.length > 1 ? [{ label: t("accounts.switchTo"), submenu: [
        ...list.map((one) => ({ label: one.label, type: "radio" as const, checked: one.on === true, click: send(`account:${one.id}`) })),
        // Back to the default order: a plain item under the accounts, while the session is pinned.
        ...(typeof more?.unpin === "string" ? [{ type: "separator" as const }, { label: more.unpin, click: send("unpin") }] : []),
      ] }] : []),
      ...(more?.terminal === true ? [{ label: t("rail.openTerminal"), click: send("terminal") }] : []),
      ...(more?.lapse === true ? [{ label: t("lapse.tab"), click: send("lapse") }] : []),
      ...(more?.zoom === "zoom" || more?.zoom === "unzoom" ? [{ label: t(more.zoom === "zoom" ? "pane.zoom" : "pane.unzoom"), click: send("zoom") }] : []),
      ...(more?.worktree === true ? [{ label: t("worktree.add"), click: send("worktree") }] : []),
    ];
    Menu.buildFromTemplate([
      ...(more?.link === true ? [
        { label: t("web.openInPane"), click: send("linkPane") },
        { label: t("web.external"), click: send("linkOut") },
        { type: "separator" as const },
      ] : []),
      { label: t("files.copy"), enabled: canCopy === true, click: send("copy") },
      { label: t("files.paste"), click: send("paste") },
      ...(below.length > 0 ? [{ type: "separator" as const }, ...below] : []),
    ]).popup({ window: BrowserWindow.fromWebContents(event.sender) ?? undefined });
  });

  // The chat's right-click paste: the page focused its field first; only the sender's own page gets it.
  ipcMain.on(channels.pasteHere, (event) => event.sender.paste());

  // The pane layout, kept in a file main writes at once rather than in the
  // page's storage, which reaches the disk only seconds later -- a crash in
  // between lost it, and a quit could leave the clean flag unwritten and
  // read as a crash. Read once here, before this run writes over it.
  const layoutFile = join(userData, "layout.json");
  let lastLayout: LastLayout = { clean: true };
  /** When the last run's window closed properly (it writes this file then); a crash leaves none. */
  let closedAt: number | undefined;
  try {
    lastLayout = JSON.parse(readFileSync(layoutFile, "utf8")) as typeof lastLayout;
    if (lastLayout.clean) closedAt = lastLayout.at ?? statSync(layoutFile).mtimeMs;
  } catch {
    // First run, or nothing open last time.
  }
  let layoutNow: string | undefined;
  // Until it is answered, which the first saveLayout says: a reload of the page after that is not a second chance to restore.
  ipcMain.handle(channels.lastLayout, () => (layoutNow === undefined ? lastLayout : { clean: true }));
  // A Claude typed in a Lepons terminal ended with it. Read from what it wrote as it went, so the version that was
  // closed need not have known of this (agent/outside-claude.ts cutOffTalk).
  ipcMain.handle(channels.cutOffTalks, async (_event, keys: unknown): Promise<Record<string, string>> => {
    const found: Record<string, string> = {};
    if (closedAt === undefined || !adoptOn() || !Array.isArray(keys)) return found;
    const dir = claudeDir();
    const live = new Set<string>();
    for (const name of await readdir(join(dir, "sessions")).catch(() => [] as string[])) {
      if (!/^\d+\.json$/.test(name) || !pidAlive(Number.parseInt(name, 10))) continue;
      const id = await readFile(join(dir, "sessions", name), "utf8").then((text) => (JSON.parse(text) as { sessionId?: unknown }).sessionId).catch(() => undefined);
      if (typeof id === "string") live.add(id);
    }
    for (const repo of localNode().repos) {
      const key = sessionKey(localNodeId, repo.id);
      if (!keys.includes(key)) continue;
      const talks: Array<{ id: string; at: number; text: string }> = [];
      for (const slug of slugsOf(repo.path)) {
        const folder = join(dir, "projects", slug);
        for (const name of await readdir(folder).catch(() => [] as string[])) {
          const at = name.endsWith(".jsonl") ? (await stat(join(folder, name)).catch(() => undefined))?.mtimeMs ?? 0 : 0;
          // Only those written as it closed are read.
          if (at >= closedAt && at <= closedAt + CLOSING_MS) talks.push({ id: name.slice(0, -".jsonl".length), at, text: await readFile(join(folder, name), "utf8").catch(() => "") });
        }
      }
      const id = cutOffTalk(repo.path, talks, closedAt, live);
      if (id !== undefined) found[key] = id;
    }
    return found;
  });
  ipcMain.on(channels.saveLayout, (_event, layout: string) => {
    layoutNow = layout;
    writeFileSync(layoutFile, JSON.stringify({ layout, clean: false }));
    layoutSaved();
  });
  ipcMain.handle(channels.hookAnswer, (_event, id: unknown, answer: HookAnswer) => typeof id === "string" && hookCards.answer(id, answer));
  ipcMain.on(channels.hookRelease, (_event, id: unknown) => { if (typeof id === "string") hookCards.release(id); });
  ipcMain.on(channels.hookViews, (_event, keys: unknown, answering: unknown, open: unknown) => {
    const strings = (list: unknown) => (Array.isArray(list) ? list.filter((k): k is string => typeof k === "string") : []);
    if (Array.isArray(keys)) hookCards.views(strings(keys), strings(answering), strings(open));
  });
  // A reloaded page has lost the cards main still holds.
  window.webContents.on("did-finish-load", () => window.webContents.send(channels.hookCards, hookCards.cards(), []));
  // A dead page can't answer or release: nothing is on screen for a held question.
  window.webContents.on("render-process-gone", () => hookCards.views([]));
  window.on("closed", () => {
    hookCards.views([]);
    const kept = atClose(layoutNow, lastLayout, closedAt, resuming);
    if (kept) writeFileSync(layoutFile, JSON.stringify(kept));
  });

  // produck lives in a window of its own so it can leave the cockpit for the
  // desktop: transparent, frameless, above everything, never in the taskbar.
  // Where it was left, and which character it is, are kept beside
  // nodes.json; the mood comes from the page.
  let petWindow: BrowserWindow | undefined;
  let petMoodNow: [string, string] = ["idle", ""];
  const petPlace = join(userData, "pet.json");
  const petsDir = join(userData, "pets");
  let petPrefs: { x?: number; y?: number; theme?: string } = {};
  try {
    petPrefs = JSON.parse(readFileSync(petPlace, "utf8")) as typeof petPrefs;
  } catch {
    // Never moved, never changed: produck in the corner.
  }
  const savePetPrefs = () => writeFileSync(petPlace, JSON.stringify(petPrefs));
  const sendPetTheme = async (): Promise<void> => {
    const theme = petPrefs.theme ? (await listPets(petsDir)).find((candidate) => candidate.id === petPrefs.theme) : undefined;
    petWindow?.webContents.send(channels.petTheme, theme ? themeForWindow(theme, petsDir) : null);
  };
  const PET_SIZE = { width: 128, height: 136 };
  const petCorner = () => {
    const area = screen.getDisplayMatching(window.getBounds()).workArea;
    return { x: area.x + area.width - PET_SIZE.width - 24, y: area.y + area.height - PET_SIZE.height - 8 };
  };
  ipcMain.on(channels.petShow, (_event, on: boolean) => {
    if (!on) {
      petWindow?.destroy();
      petWindow = undefined;
      return;
    }
    if (petWindow) return;
    let at = petCorner();
    const { x, y } = petPrefs;
    // Only where some screen still is: a monitor unplugged since would leave it nowhere.
    if (x !== undefined && y !== undefined &&
      screen.getAllDisplays().some(({ workArea: a }) => x >= a.x && y >= a.y && x < a.x + a.width && y < a.y + a.height)) at = { x, y };
    petWindow = new BrowserWindow({
      ...PET_SIZE, ...at,
      transparent: true, frame: false, resizable: false, hasShadow: false,
      alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false,
      // macOS: a click on a window of an app in the background only brings the
      // app forward and never reaches the page -- and the duck is clicked from
      // the background by design. Ignored elsewhere.
      acceptFirstMouse: true,
      webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: false },
    });
    // Above every other window, other always-on-top ones and full-screen apps
    // included: the plain always-on-top level sits under those.
    petWindow.setAlwaysOnTop(true, "screen-saver");
    if (process.platform === "darwin") petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    petWindow.loadFile(join(__dirname, "pet.html"));
    petWindow.once("ready-to-show", () => {
      void sendPetTheme().then(() => {
        petWindow?.showInactive();
        petWindow?.moveTop();
        petWindow?.webContents.send(channels.petMood, ...petMoodNow);
      });
    });
  });
  // Bounds, size included: setPosition on a transparent window at a scaled
  // display grows it a pixel or so each call, and a drag is many calls.
  let petSave: ReturnType<typeof setTimeout> | undefined;
  const petTo = (x: number, y: number): void => {
    petWindow?.setBounds({ ...PET_SIZE, x: Math.round(x), y: Math.round(y) });
    clearTimeout(petSave);
    petPrefs = { ...petPrefs, x: Math.round(x), y: Math.round(y) };
    petSave = setTimeout(savePetPrefs, 300);
  };
  ipcMain.on(channels.petMood, (_event, mood: string, label: string) => {
    petMoodNow = [mood, label];
    petWindow?.webContents.send(channels.petMood, mood, label);
  });
  ipcMain.on(channels.petMove, (_event, dx: number, dy: number) => {
    if (!petWindow) return;
    const { x, y } = petWindow.getBounds();
    petTo(x + dx, y + dy);
  });
  const toFront = (): void => {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };
  ipcMain.on(channels.petClick, () => {
    toFront();
    window.webContents.send(channels.petClick);
  });
  // A page cannot raise its own window; Notification's click does not either.
  ipcMain.on(channels.toFront, toFront);
  ipcMain.on(channels.petReset, () => {
    const { x, y } = petCorner();
    petTo(x, y);
  });
  // The duck goes with the cockpit: left open, it alone would keep the app running.
  window.on("closed", () => petWindow?.destroy());
  // And so does the desktop bar, with the driver it stands for.
  window.on("closed", () => void desktop.off());

  const choosePet = (theme: string | undefined) => {
    petPrefs = { ...petPrefs, theme };
    savePetPrefs();
    void sendPetTheme();
  };
  // A folder of images, or a Codex Pet: copied in, then worn at once.
  const importPetFolder = async (event: Electron.IpcMainEvent): Promise<void> => {
    const picked = await dialog.showOpenDialog(window, { title: t("pet.importTitle"), properties: ["openDirectory"] });
    const source = picked.filePaths[0];
    if (picked.canceled || !source) return;
    const imported = await importPet(source, petsDir);
    if ("error" in imported) {
      await appDialog(window, { type: "warning", message: t("pet.importFailed"), detail: t("pet.importNeeds") });
      return;
    }
    choosePet(imported.id);
    // Always: besides showing the pet (a no-op when it is already out), this
    // redraws the settings window, whose pet list was read before the import.
    event.sender.send(channels.powerAction, "pet", "on");
  };

  // An imported pet, by the id listPets gave it (a folder right under petsDir):
  // asked first, then its copy goes; the folder it came from is not touched.
  const deletePet = async (event: Electron.IpcMainEvent, id: string): Promise<void> => {
    const pet = (await listPets(petsDir).catch(() => [])).find((candidate) => candidate.id === id);
    if (!pet) return;
    const { response } = await appDialog(window, {
      type: "warning",
      message: t("pet.deleteAsk", { name: pet.name }),
      detail: t("pet.deleteDetail"),
      buttons: [t("common.cancel"), t("settings.pet.delete")],
      defaultId: 0,
      cancelId: 0,
    });
    if (response !== 1) return;
    await rm(join(petsDir, pet.id), { recursive: true, force: true });
    if (petPrefs.theme === pet.id) choosePet(undefined);
    // Redraws the settings list; the pet stays as shown or hidden as it was.
    event.sender.send(channels.powerAction, "pet", petWindow ? "on" : "off");
  };

  // Lepons writes no log of its own; this is where Electron's would go.
  const logsDir = app.getPath("logs");
  // PowerShell takes seconds to answer, so it is asked at start and after each allow or disallow, not per settings read.
  let sshNow = process.platform === "win32" ? sshStatus() : undefined;
  // An older version's allow is open on Public networks too: asked about once per version, never changed unasked.
  if (process.platform === "win32") {
    const upgradeAsked = new TextMapStore(join(userData, "allow-upgrade.json"));
    window.webContents.once("did-finish-load", () => void (async () => {
      if (upgradeAsked.get("version") === app.getVersion()) return;
      if (!(await sshNow)?.oldRule && !(await oldSshdEdit())) return;
      upgradeAsked.set("version", app.getVersion());
      if (await upgradeAllow(window)) sshNow = sshStatus();
    })().catch(() => undefined));
  }
  ipcMain.handle(channels.settingsInfo, async (): Promise<SettingsInfo> => ({
    version: app.getVersion(),
    platform: process.platform,
    petOn: petWindow !== undefined,
    petTheme: petPrefs.theme,
    pets: (await listPets(petsDir).catch(() => [])).map(({ id, name }) => ({ id, name })),
    logsDir,
    awayClose: awayClose(awayStore.get("after")),
    adoptTerminal: adoptOn(),
    ...(await sshInfo(sshNow)),
  }));
  // A remote PC gets the probe a newly added one gets, in one SSH round:
  // which agents are there, then each installed one's sign-in.
  // This PC's report reads PATH afresh first: an AI installed while Lepons runs is not reported missing until a restart.
  const accountsOf = async (node: NodeConfig) => {
    if (node.kind === "local") await refreshWindowsPath();
    return machineOf(node).agentAccounts();
  };
  ipcMain.handle(channels.agentAccounts, (_event, nodeId: string) => accountsOf(requireNode(nodeId)));
  // The tab's sign-in on another PC, run in a PTY nobody sees: the address it
  // prints opens in this PC's browser, and a code it asks back for comes from
  // the app's own dialog. Nothing printed within 20s, or a failed run, sends
  // the page back to typing it into the PC's terminal as before.
  /** Bumped by each start and each cancel: a cancel during the connect ends what it opened. */
  let signInRun = 0;
  ipcMain.handle(channels.agentLogin, async (_event, nodeId: string, kind: string): Promise<AgentLoginStart> => {
    signIn?.end();
    signIn = undefined;
    const run = ++signInRun;
    const node = requireNode(nodeId);
    // Antigravity signs in inside its own screen, which only a terminal shows.
    if (node.kind !== "ssh" || !isAgentKind(kind) || kind === "agy") return { fallback: true };
    const spec = agentSpec(kind);
    const line = envPrefix(spec.remoteEnv ?? {}) + (spec.remoteLoginCommand ?? spec.loginCommand);
    const ran = await execInPty(sshOptions(node), `"$SHELL" -lic ${posixQuote(`${agentPath}; ${line}`)}`).catch(() => undefined);
    if (!ran) return { fallback: true };
    if (run !== signInRun) {
      ran.end();
      return { fallback: true };
    }
    return new Promise((resolve) => {
      const watch = loginWatch((found) => {
        void shell.openExternal(found.url);
        resolve(found);
      }, () => {
        ran.end();
        resolve({ fallback: true });
      });
      // A pasted code still unanswered after 15s was most likely refused and
      // asked for again: the dialog says so and takes another.
      let again: ((value: "again") => void) | undefined;
      let answer: NodeJS.Timeout | undefined;
      ran.channel.setEncoding("utf8");
      const closed = new Promise<boolean>((ended) => ran.channel.on("close", (code: number | null) => {
        watch.stop();
        clearTimeout(answer);
        ended(code === 0);
        resolve(code === 0 ? { done: true } : { fallback: true });
      }));
      signIn = {
        write: (text) => {
          ran.channel.write(text);
          clearTimeout(answer);
          answer = setTimeout(() => again?.("again"), 15_000);
        },
        end: ran.end,
        done: () => Promise.race([closed, new Promise<"again">((wake) => { again = wake; })]),
      };
      ran.channel.on("data", watch.data);
    });
  });
  ipcMain.handle(channels.agentLoginDone, () => signIn?.done() ?? false);
  ipcMain.on(channels.agentLoginInput, (_event, text: string | null) => {
    if (typeof text === "string") return signIn?.write(loginReply(text) + "\r");
    signInRun++;
    signIn?.end();
    signIn = undefined;
  });
  ipcMain.on(channels.settingsAction, (event, action: SettingsAction, value?: string) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) return;
    switch (action) {
      case "disconnect": void disconnectAll(window); break;
      case "disconnectPc": if (value) void disconnectAll(window, value); break;
      case "checkUpdate": void reportUpdate(window); break;
      // Over, whatever came of it: the settings window reads the switch's state again.
      case "allowOn": case "allowOff": void allowConnections(window, action === "allowOn").catch(() => false).then((guide) => {
        sshNow = sshStatus();
        if (!window.isDestroyed()) event.sender.send(channels.powerAction, "allow", guide ? "guide" : undefined);
      }); break;
      case "copyKey": void copyMyKey(window); break;
      case "phoneMenu": {
        const [x, y] = (value ?? "").split(",").map(Number);
        const send = (what: "guide" | "check" | "relay") => () => event.sender.send(channels.powerAction, "phone", what);
        Menu.buildFromTemplate([
          { label: t("relay.title"), click: send("relay") },
          { label: t("phone.menuGuide"), click: send("guide") },
          { label: t("phone.menuCheck"), click: send("check") },
        ]).popup({ window, x: Math.round(x || 0), y: Math.round(y || 0) });
        break;
      }
      case "petChoose": choosePet(value || undefined); break;
      case "petImport": void importPetFolder(event); break;
      case "petDelete": void deletePet(event, value ?? ""); break;
      case "petOpenFolder": void mkdir(petsDir, { recursive: true }).then(() => shell.openPath(petsDir)); break;
      case "openLogs": void mkdir(logsDir, { recursive: true }).then(() => shell.openPath(logsDir)); break;
      case "awayClose":
        awayStore.set("after", awayClose(value));
        if (awayClose(value) === "off") cancelAwayCountdown();
        break;
      case "adoptTerminal":
        outsideStore.set("adopt", value === "0" ? "0" : "");
        break;
    }
  });

  /**
   * Ends a session here and, over SSH with tmux, there. When its PC cannot be
   * told it throws, leaving this side as it was -- or with `anyway` ends this
   * side all the same and answers false.
   */
  const stopSessionKey = async (nodeId: string, key: string, anyway = false, known?: Executor): Promise<boolean> => {
    let told = true;
    const node = nodes.list().find((candidate) => candidate.id === nodeId);
    // The session's own executor, not the node's setting: they differ the
    // moment an operator picks the other agent, and each has its own tmux
    // session. Killing by the node's agent ends someone else's work.
    const agent = sessionExecutor.get(key) ?? known ?? node?.agent;
    if (node?.kind === "ssh" && node.useTmux && agent !== undefined) {
      const machine = machineOf(node);
      const ready = await machine.ready();
      // A node that cannot be reached cannot be told to stop. Say so rather
      // than tearing down this side and reporting success: the agent is
      // still running there, and the operator needs to know that.
      const result = ready.ok ? await machine.run(tmuxKillCommand(key, agent, node.darwin), { login: true }).catch((error: unknown) => {
        if (anyway) return undefined;
        throw error;
      }) : undefined;
      if (result === undefined && !anyway) throw new Error(ready.ok ? t("err.stopUnreachable") : ready.reason);
      told = result !== undefined;
    }
    sessions.get(key)?.close();
    sessions.delete(key);
    sessionExecutor.delete(key);
    sessionRecords.delete(key);
    sessionOpenedAt.delete(key);
    survivesDisconnect.delete(key);
    return told;
  };
  /**
   * A bot's session ended, over tmux by every AI that may run there under its name: what the session runs,
   * the one an edit replaced, and its own. The first stop clears sessionExecutor, so each later one goes by its `known`.
   */
  const stopBot = async (bot: Bot, anyway = false): Promise<void> => {
    const key = botKey(bot);
    for (const agent of new Set([sessionExecutor.get(key), bot.retired, bot.executor])) {
      if (agent !== undefined) await stopSessionKey(bot.nodeId, key, anyway, agent);
    }
  };

  /** 멈춤 and 다시 켜기, from the 자동화 view or the phone. */
  const pauseBot = (id: string, paused: boolean): ScheduleDone => {
    const bot = bots.get(id);
    if (!bot) return { ok: false, error: `unknown_bot: ${id}` };
    bots.set({ ...bot, paused });
    // A run waiting for its turn is called off now, not at the next tick.
    void botScheduler.tick();
    return { ok: true };
  };
  /** The one place a bot's misses settle, from any button: its runs in bots.json, then its items in 내가 볼 것. */
  const settleMissed = async (id: string, run: boolean): Promise<void> => {
    await botScheduler.settleMissed(id, run);
    botFeed.settleWhere((item) => item.botId === id && item.kind === "missed");
  };
  // 세션으로 가기's opening, from main as a scheduled run's is: its own AI, no resume, its profile's line first, then `first`.
  const openBotSession = (bot: Bot, first?: string) =>
    openOrRestart(bot.nodeId, bot.repoId, 120, 40, false, bot.executor, false, false, false, firstPromptOf(bot.nodeId, bot.repoId, first, bot.slug), bot.slug);
  phoneHost = startPhoneHost({
    phoneCameToFront: () => void lookAtStart().catch((error) => console.log("outside claude look failed:", String(error))),
    userData, window, ipcMain, safeStorage, nodes, sessions, screens, sessionExecutor, shareOutages, lastInputAt, lineSentAt,
    readTokenStats, workflowOf, accountsOf, machineOf, stopSessionKey, repoOf,
    botName: botNameOf,
    hooks: hookCards,
    // Called only once a phone asks, by when botScheduler (below) is made.
    bots: {
      // As the 자동화 view lists them, less the hidden 만들기 도우미.
      list: () => bots.list().filter((bot) => !bot.helper).map(botRow),
      keyName: (id) => llmHost?.accountName("claude", id),
      busy: (id) => botScheduler.busy(id),
      run: (id, jobId) => botScheduler.runNow(id, jobId),
      pause: (id, paused) => void pauseBot(id, paused),
      settleMissed,
      // phone-host's openBot leaves one already up alone; one being opened is joined (openOrRestart).
      open: (bot) => openBotSession(bot),
      // The phone asked its own question (with its warning) before sending: no second one here, as the 자동화 form's.
      create: async (form) => {
        const node = nodes.list().find((each) => each.id === form.nodeId);
        const repo = node?.repos.find((each) => each.id === form.repoId);
        if (!node || !repo) return { ok: false, error: "unknown_repo" };
        const executor = isAgentKind(form.executor) && delegateAgents.includes(form.executor) ? form.executor : node.agent;
        // What the 자동화 form checks before it saves: saveBot itself takes an empty role or job. No jobs is a bot to talk to.
        if (form.role.trim() === "") return { ok: false, error: "no_role: a bot needs a role" };
        const empty = form.jobs.map((job) => scheduleTextProblem(job.instructions)).find((problem) => problem !== undefined);
        if (empty) return { ok: false, error: empty };
        // A template gives its intro and browser, never its schedule: the phone makes none. An unknown id is ignored.
        const tpl = TEMPLATES.find((one) => one.id === form.template);
        // A bot file of that name already in the folder holds another bot's memory: the phone never saw it, so not taken over.
        let found = false;
        const saved = await saveBotHere("phone", {
          name: form.name, nodeId: node.id, repoId: repo.id, folder: repo.path, executor, role: form.role, fresh: false, jobs: form.jobs,
          ...(form.handle !== undefined ? { handle: form.handle } : {}),
          ...(tpl ? { intro: tpl.intro, ...(tpl.browser ? { browser: true } : {}) } : {}),
        }, undefined, async (_bot, existing) => {
          found = existing !== undefined;
          return found ? "refused" : "allowed";
        });
        if (!saved.ok && found) return { ok: false, error: "same_name: a bot file of this name is already in this folder" };
        if (!saved.ok) return saved;
        // Its first chat starts now, as the PC's 만들고 첫 대화 시작: it says hello and asks what to try first.
        // firstChatPrompt adds "다른 일 말하기" itself.
        const intro = Array.from(form.role.trim().split("\n")[0]!).slice(0, 60).join("");
        const tasks = tpl?.firstTasks ?? [t("bots.make.blankFirst", { intro }), t("bots.make.blankLook")];
        void openBotSession(saved.bot, firstChatPrompt(saved.bot.name, tasks)).catch(() => undefined);
        return { ok: true };
      },
      memory: async (id) => {
        const host = memoryHost(id);
        if (!host || host.bot.helper) return undefined;
        const read = await readMemory(host.machine, host.bot).catch(() => undefined);
        return read?.ok ? { role: host.bot.role, memory: read.lines } : undefined;
      },
      // Made if need be (ensureHelper, never asking on this PC), then opened as 세션으로 가기 opens a bot; one up or
      // connecting is left as it is.
      helper: async (nodeId, repoId) => {
        const made = await ensureHelper(nodeId, repoId, false).catch(() => undefined);
        if (made?.ok === false && made.error === "helper_file") return { error: "helper_file" as const };
        if (!made?.ok) return undefined;
        const key = botKey(made.bot);
        const kind = sessions.get(key)?.state.kind;
        if (kind !== "ready" && kind !== "connecting") void openBotSession(made.bot).catch(() => undefined);
        return key;
      },
      // 내가 볼 것, newest first: cards, missed and failed runs, by the bot's id (a 지휘실 card too: it is answered in that
      // bot's chat). A failed run's reason goes as its code, for the phone to word. Suggestions and handoffs stay on the
      // PC; the helper's cards are answered in its own chat, and a removed bot's are left out. A job since edited away
      // goes by the bot's name.
      feed: () => {
        const shown = new Map(bots.list().filter((bot) => !bot.helper).map((bot) => [bot.id, bot]));
        const jobLine = (botId: string, jobId: string) => {
          const bot = shown.get(botId);
          return bot?.jobs.find((job) => job.id === jobId)?.instructions.trim().split("\n")[0] ?? bot?.name ?? "";
        };
        return botFeed.open().reverse().flatMap((item): PhoneFeedItem[] => {
          if (!shown.has(item.botId)) return [];
          const base = { id: item.id, bot: item.botId, at: Date.parse(item.at) };
          if (item.kind === "decision") return [{ ...base, kind: "decision", text: item.question }];
          if (item.kind === "missed") return [{ ...base, kind: "missed", text: jobLine(item.botId, item.jobId) }];
          if (item.kind === "failed") return [{ ...base, kind: "failed", text: jobLine(item.botId, item.jobId), ...(item.reason ? { reason: item.reason } : {}) }];
          return [];
        });
      },
      // Each with the picture a bot made from it would wear, as the PC's template list previews it.
      templates: () => {
        const pictures = pickPictures(bots.list().filter((bot) => !bot.helper).map((bot) => bot.picture), TEMPLATES.length);
        return TEMPLATES.map((one, i) => ({ id: one.id, name: one.name, handle: one.handle, picture: pictures[i]!, line: one.intro, role: one.role }));
      },
    },
    // The 지휘실 (botCollab, made further down): bots by their 부르는 이름; a removed bot's lines are left out, and the
    // helper's, as 내가 볼 것 leaves them. A failed turn goes as its reason code. A line from the phone is checked as
    // bot:room-send checks the window's.
    room: {
      items: () => {
        const record = botCollab?.room();
        if (!record) return undefined;
        const handles = new Map(bots.list().filter((bot) => !bot.helper).map((bot) => [bot.id, bot.handle]));
        return record.flatMap((item): PhoneRoomItem[] => {
          if (item.kind === "user") return [{ kind: "you", at: item.at, text: item.text }];
          if (item.kind === "reply") {
            const from = handles.get(item.bot);
            return from && (item.text || item.failed) ? [{ kind: "bot", at: item.at, from, text: item.text ?? "", ...(item.failed ? { reason: item.failed } : {}) }] : [];
          }
          const from = handles.get(item.from);
          const to = handles.get(item.to);
          return from && to ? [{ kind: "handoff", at: item.at, from, to, text: item.text }] : [];
        });
      },
      send: async (text) => (!botCollab ? NOT_READY : typeof text === "string" ? botCollab.roomSend(text) : { ok: false, error: "bad_request" }),
    },
    approvals: {
      current: () => approvals.current(),
      reply: (requestId, raw) => approvals.reply(requestId, raw),
      seen: (requestId) => approvals.editing(requestId),
    },
    // A bot's open cards (botCollab, made further down), the helper's and 지휘실 ones too: each answered in that bot's chat.
    decisions: () => (botCollab?.openDecisions() ?? []).flatMap((item) => {
      const bot = bots.get(item.botId);
      return bot ? [{ key: botKey(bot), name: bot.name, item }] : [];
    }),
    // The same call the window's bot:feed-answer makes.
    feedAnswer: async (id, choice) => {
      const collab = botCollab;
      if (!collab) return NOT_READY;
      return answerFeed(botFeed, id, choice, {
        settleMissed, runNow: (botId, jobId) => botScheduler.runNow(botId, jobId),
        decide: (itemId, answer) => collab.decide(itemId, answer), suggestion: (itemId, start) => collab.suggestion(itemId, start),
      });
    },
  });
  const twoFactor = phoneHost.twoFactor;
  // The relay link dials at once on waking, unlocking or the network coming back, not when its backoff is over.
  // Main has no network event: net.isOnline is a cached flag, read every 2 s for its false-to-true edge. How long the PC
  // was away tells the client whether a phone's link died meanwhile (RelayClient.wake): asleep, the gap since the last
  // 2 s tick -- which also catches a sleep with no resume event -- and offline, since the flag fell.
  const host = phoneHost;
  let tick = Date.now();
  let offlineAt = net.isOnline() ? undefined : tick;
  // The tick taken here too: the next 2 s tick would see the same gap and wake the link a second time.
  powerMonitor.on("resume", () => {
    host.relayWake("resume", Date.now() - tick);
    tick = Date.now();
  });
  powerMonitor.on("unlock-screen", () => host.relayWake("unlock"));
  setInterval(() => {
    const now = Date.now();
    const online = net.isOnline();
    if (now - tick > 10_000) host.relayWake("resume", now - tick);
    else if (online && offlineAt !== undefined) host.relayWake("online", now - offlineAt);
    offlineAt = online ? undefined : offlineAt ?? now;
    tick = now;
  }, 2000).unref();
  void reportScheduleRuns();
  setInterval(() => void reportScheduleRuns(), 5 * 60_000).unref();
  llmHost = startLlmHost({ userData, ipcMain, nodes: () => nodes.list(), machineOf, sshOptions, vault: safeStorage, twoFactor });

  // 예약 작업 in settings (agent/schedule.ts): the same reads and the same question as the MCP tools.
  ipcMain.handle(channels.scheduleList, async (): Promise<ScheduleList> => ({
    schedules: await scheduleRows(),
    places: nodes.list().map((node) => ({ nodeId: node.id, machine: machineLabel(node), folders: node.repos.map((repo) => ({ id: repo.id, label: repo.label })) })),
  }));
  ipcMain.handle(channels.scheduleLogs, async (_event, id: string): Promise<string[]> => {
    const host = scheduleHost(String(id));
    return "error" in host ? [] : runLogs(machineOf(host.node), host.home, String(id));
  });
  ipcMain.handle(channels.scheduleLog, async (_event, id: string, name: string): Promise<string | undefined> => {
    const host = scheduleHost(String(id));
    return "error" in host ? undefined : runLog(machineOf(host.node), host.home, String(id), String(name));
  });
  ipcMain.handle(channels.scheduleSave, async (_event, form: ScheduleForm): Promise<ScheduleDone> => {
    const parsed = parseWhen(String(form?.when ?? ""));
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const instructions = String(form.instructions ?? "");
    const executor = isAgentKind(form.executor) && delegateAgents.includes(form.executor) ? form.executor : undefined;
    const input: ScheduleInput = {
      when: parsed.when, cron: parsed.cron, instructions,
      ...(form.precheck?.trim() ? { precheck: form.precheck } : {}),
      ...(form.name?.trim() ? { name: form.name.trim() } : {}),
      ...(executor ? { executor } : {}),
    };
    const local = nodes.list().find((node) => node.kind === "local");
    const source = local ? machineLabel(local) : hostname();
    if (form.id) {
      const id = String(form.id);
      const host = scheduleHost(id);
      if ("error" in host) return { ok: false, error: host.error };
      const read = await readSchedule(machineOf(host.node), host.home, id);
      if (!read?.info) return { ok: false, error: read ? `unknown_schedule: ${id} is no longer on that machine` : "unreachable: could not reach that machine" };
      const saved = await saveSchedule(source, host.node, read.info.folder, input, { id, info: read.info });
      return saved.ok ? { ok: true } : saved;
    }
    const node = nodes.list().find((each) => each.id === form.nodeId);
    const repo = node?.repos.find((each) => each.id === form.repoId);
    if (!node || !repo) return { ok: false, error: "unknown_repo" };
    const saved = await saveSchedule(source, node, repo.path, input);
    return saved.ok ? { ok: true } : saved;
  });
  ipcMain.handle(channels.schedulePause, (_event, id: string, paused: boolean) => pauseSchedule(String(id), paused === true));
  ipcMain.handle(channels.scheduleRunNow, (_event, id: string) => runScheduleHere(String(id)));
  ipcMain.handle(channels.scheduleRemove, async (_event, id: string): Promise<ScheduleDone> => {
    const removed = await deleteSchedule(String(id));
    return removed.ok ? { ok: true } : removed;
  });

  // The 자동화 view's bots (agent/bots.ts): the same question as create_bot.
  const botRow = (bot: Bot): BotRow => {
    const runs = bots.runs(bot.id).flatMap((run): BotRun[] => run.status === "sent" ? [] : [{
      jobId: run.jobId, startedAt: run.startedAt, state: run.status,
      ...(run.endedAt ? { endedAt: run.endedAt } : {}), ...(run.reason ? { reason: run.reason } : {}), ...(run.answer ? { answer: run.answer } : {}),
    }]).reverse();
    const missed = bots.runs(bot.id).filter((run) => run.status === "missed" && !run.handled);
    // Paused too: the card says when it would run again.
    const next = nextRunOf({ ...bot, paused: false }, new Date());
    return {
      ...bot, ...(next ? { nextRun: next } : {}), ...(runs[0] ? { last: runs[0] } : {}), runs: runs.slice(0, 10),
      ...(missed.length > 0 ? { missed: { count: missed.length, at: missed.at(-1)!.startedAt, jobId: missed.at(-1)!.jobId } } : {}),
    };
  };
  ipcMain.handle(channels.botList, (): BotRow[] => bots.list().map(botRow));
  ipcMain.handle(channels.botSave, async (_event, form: BotForm): Promise<ScheduleDone> => {
    const kept = form.id ? bots.get(String(form.id)) : undefined;
    const node = nodes.list().find((each) => each.id === form.nodeId);
    const repo = repoOf(node, form.repoId);
    if (!node || !repo) return { ok: false, error: "unknown_repo" };
    const executor = typeof form.llmId === "string" ? "opencode" : isAgentKind(form.executor) && delegateAgents.includes(form.executor) ? form.executor : kept?.executor ?? node.agent;
    const permit = (p: unknown) => (p === "auto" ? "auto" : "ask") as Permit;
    const local = nodes.list().find((each) => each.kind === "local");
    const saved = await saveBotHere(local ? machineLabel(local) : hostname(), {
      name: String(form.name ?? ""), nodeId: node.id, repoId: repo.id, folder: repo.path, executor, role: String(form.role ?? ""),
      fresh: form.fresh === true,
      jobs: Array.isArray(form.jobs) ? form.jobs.map((job) => ({
        ...(typeof job?.id === "string" ? { id: job.id } : {}), when: String(job?.when ?? ""), instructions: String(job?.instructions ?? ""),
        ...(typeof job?.paused === "boolean" ? { paused: job.paused } : {}),
      })) : [],
      ...(Array.isArray(form.linked) ? { linked: form.linked.map(String) } : {}),
      ...(form.browser !== undefined ? { browser: form.browser === true } : {}),
      ...(form.desktop !== undefined ? { desktop: form.desktop === true } : {}),
      ...(typeof form.handle === "string" ? { handle: form.handle } : {}),
      ...(typeof form.picture === "string" ? { picture: form.picture } : {}),
      ...(typeof form.intro === "string" ? { intro: form.intro } : {}),
      ...(form.llmId !== undefined ? { llmId: typeof form.llmId === "string" ? form.llmId : undefined } : {}),
      ...(form.account !== undefined ? { account: typeof form.account === "string" ? form.account : undefined } : {}),
      ...(form.model !== undefined ? { model: typeof form.model === "string" ? form.model : undefined } : {}),
      ...(form.permit && typeof form.permit === "object" ? { permit: { chat: permit(form.permit.chat), scheduled: permit(form.permit.scheduled) } } : {}),
      ...(form.chief !== undefined ? { chief: form.chief === true } : {}),
      ...(form.lookAround !== undefined ? { lookAround: form.lookAround === true } : {}),
    }, form.id ? String(form.id) : undefined);
    return saved.ok ? { ok: true } : saved;
  });
  // The profile file stays: it holds the bot's memory, and the user may want it back.
  // Its session is ended first, over tmux too, by the AI it runs: it skips permission questions.
  ipcMain.handle(channels.botRemove, async (_event, id: string): Promise<ScheduleDone> => {
    const removed = await removeBot(bots, String(id), (bot) => stopBot(bot));
    if (removed.ok) try { botFeed.dropBot(String(id)); } catch { /* the bot is gone either way; its items stay, as a removed bot's */ }
    return removed;
  });
  const memoryHost = (id: unknown) => {
    const bot = bots.get(String(id));
    const node = bot && nodes.list().find((each) => each.id === bot.nodeId);
    return bot && node ? { bot, machine: machineOf(node) } : undefined;
  };
  ipcMain.handle(channels.botMemory, async (_event, id: string): Promise<BotMemoryDone> => {
    const host = memoryHost(id);
    return host ? readMemory(host.machine, host.bot) : { ok: false, error: "unknown_bot" };
  });
  ipcMain.handle(channels.botMemorySave, async (_event, id: string, before: string[], after: string[]): Promise<BotMemoryDone> => {
    const host = memoryHost(id);
    if (!host) return { ok: false, error: "unknown_bot" };
    const strings = (list: unknown): list is string[] => Array.isArray(list) && list.every((line) => typeof line === "string");
    return strings(before) && strings(after) ? saveMemory(host.machine, host.bot, before, after) : { ok: false, error: "bad_memory: lines must be text" };
  });
  ipcMain.handle(channels.botExport, async (_event, id: string, withMemory: boolean): Promise<{ ok: true; path: string } | { ok: false; error: string }> => {
    const bot = bots.get(String(id));
    if (!bot) return { ok: false, error: "unknown_bot" };
    let lines: string[] | undefined;
    if (withMemory === true) {
      const host = memoryHost(id);
      const got = host ? await readMemory(host.machine, host.bot) : undefined;
      if (!got?.ok) return { ok: false, error: got ? got.error : "unknown_bot" };
      lines = got.lines;
    }
    // A file this Lepons would refuse to import is not written.
    const text = botFileText(bot, lines);
    const readBack = parseBotFile(text);
    if (!readBack.ok) return readBack;
    let dir: string;
    try { dir = app.getPath("downloads"); } catch { dir = app.getPath("home"); }
    const picked = await dialog.showSaveDialog({
      title: t("bot.exportTitle"),
      defaultPath: join(dir, `${bot.handle}${BOT_FILE_EXT}`),
      filters: [{ name: t("bot.fileFilter"), extensions: [BOT_FILE_EXT.slice(1)] }],
    });
    if (picked.canceled || !picked.filePath) return { ok: false, error: "cancelled" };
    const to = savedName(picked.filePath, `bot${BOT_FILE_EXT}`, existsSync);
    try { await writeFile(to, text); } catch (e) { return { ok: false, error: `write_failed: ${e instanceof Error ? e.message : String(e)}` }; }
    return { ok: true, path: to };
  });
  ipcMain.handle(channels.botImport, async (_event, nodeId: string, repoId: string): Promise<{ ok: true; id: string; warning?: string } | { ok: false; error: string }> => {
    const node = nodes.list().find((each) => each.id === nodeId);
    const repo = node?.repos.find((each) => each.id === repoId);
    if (!node || !repo) return { ok: false, error: "unknown_repo" };
    const picked = await dialog.showOpenDialog({
      title: t("bot.importTitle"),
      properties: ["openFile"],
      filters: [{ name: t("bot.fileFilter"), extensions: [BOT_FILE_EXT.slice(1)] }],
    });
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return { ok: false, error: "cancelled" };
    // The file is someone else's: its size is checked before it is read.
    let text: string;
    try {
      const st = await stat(file);
      if (!st.isFile()) return { ok: false, error: "not_a_bot_file: not a file" };
      if (st.size > MAX_BOT_FILE) return { ok: false, error: `too_big: over ${MAX_BOT_FILE} bytes` };
      text = await readFile(file, "utf8");
    } catch (e) { return { ok: false, error: `read_failed: ${e instanceof Error ? e.message : String(e)}` }; }
    const parsed = parseBotFile(text);
    if (!parsed.ok) return parsed;
    const memory = parsed.file.memory?.length ?? 0;
    const source = t("bot.importSource", { file: basename(file), memory: memory > 0 ? t("bot.importMemory", { count: memory }) : "" });
    // The memory is someone else's, and the bot will follow it: shown in the question before it goes in.
    const saved = await saveBotHere(source, importInput(parsed.file, { nodeId: node.id, repoId: repo.id, folder: repo.path }, bots.list().map((b) => b.handle)),
      undefined, askBotHere(source, importMemoryNote(parsed.file.memory ?? [])));
    if (!saved.ok) return saved;
    if (memory > 0) {
      const host = memoryHost(saved.bot.id);
      const before = host ? await readMemory(host.machine, host.bot) : undefined;
      const done = host && before?.ok ? await saveMemory(host.machine, host.bot, before.lines, [...before.lines, ...parsed.file.memory!]) : before ?? { ok: false as const, error: "unknown_bot" };
      if (!done.ok) return { ok: true, id: saved.bot.id, warning: `memory_not_saved: ${done.error}` };
    }
    return { ok: true, id: saved.bot.id };
  });
  ipcMain.handle(channels.botPause, (_event, id: string, paused: boolean): ScheduleDone => pauseBot(String(id), paused === true));
  // Existing launchd/cron/systemd/Task Scheduler jobs (agent/os-jobs.ts): listed read-only, changed only after the question.
  const osJobHost = async (nodeId: unknown) => {
    const node = nodes.list().find((each) => each.id === nodeId);
    if (!node) return { error: `unknown_node: ${String(nodeId)}` };
    if (!node.home) return { error: UNKNOWN_HOME };
    const machine = machineOf(node);
    const ready = await machine.ready();
    return ready.ok ? { node, machine, home: node.home } : { error: ready.reason };
  };
  // Each PC's last answer is kept, so the view can draw at once next time.
  const jobCache = new JobCacheStore(join(userData, "osjobs-cache.json"));
  ipcMain.handle(channels.osJobsCached, () => jobCache.all());
  ipcMain.handle(channels.osJobs, async (_event, nodeId: string) => {
    const host = await osJobHost(nodeId);
    if ("error" in host) return { ok: false as const, error: host.error };
    const listed = await listOsJobs(host.machine, host.home);
    if (listed.ok) try { jobCache.set(host.node.id, new Date().toISOString(), listed.jobs, nodes.list().map((node) => node.id)); } catch { /* the list still goes to the page */ }
    return listed;
  });
  // Codex's own timetables on this PC, read only and only on a click: the
  // desktop app's automations straight from its SQLite file (opened read-only
  // and closed at once, so Codex's own writes are never held up), and Codex
  // Cloud tasks from `codex cloud list --json`, empty stdin, 30 s at most.
  ipcMain.handle(channels.codexAutomations, async () => {
    const appData = async () => {
      const file = join(homedir(), ".codex", "sqlite", "codex.db");
      if (!existsSync(file)) return { ok: false as const, error: "missing" };
      try {
        const { DatabaseSync } = await import("node:sqlite");
        const db = new DatabaseSync(file, { readOnly: true });
        try {
          return { ok: true as const, rows: parseAutomationRows(db.prepare("SELECT * FROM automations ORDER BY name").all()) };
        } finally {
          db.close();
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return { ok: false as const, error: /no such table/i.test(detail) ? "missing" : detail.slice(0, 200) };
      }
    };
    const cloud = () => new Promise<{ ok: true; tasks: CodexCloudTask[] } | { ok: false; error: string }>((resolve) => {
      const launch = localLaunch("codex cloud list --json --limit 20");
      // POSIX: its own process group, so the shell wrapper and codex under it go together on a timeout.
      const windows = process.platform === "win32";
      const child = spawn(launch.file, launch.args, { cwd: tmpdir(), env: sanitizedRunEnv(), shell: launch.shell, windowsHide: true, detached: !windows });
      let output = "";
      let settled = false;
      const settle = (result: { ok: true; tasks: CodexCloudTask[] } | { ok: false; error: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      // The answer comes from the timer itself: killing cmd.exe (or the -lic shell) can leave codex holding the pipes,
      // and then "close" never comes. The whole tree goes: taskkill /T on Windows, the process group elsewhere.
      const timer = setTimeout(() => {
        settle({ ok: false, error: "timeout" });
        if (child.pid === undefined) return;
        if (windows) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on("error", () => child.kill());
        else {
          try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
        }
      }, 30_000);
      child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
      child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString("utf8"); });
      child.on("error", () => settle({ ok: false, error: "no_codex" }));
      child.on("close", (code) => {
        const tasks = code === 0 ? parseCloudList(output) : undefined;
        settle(tasks ? { ok: true, tasks } : { ok: false, error: output.trim().split("\n")[0]?.slice(0, 200) || `exit ${code}` });
      });
      child.stdin.end();
    });
    const [app, tasks] = await Promise.all([appData(), cloud()]);
    return { app, cloud: tasks };
  });
  ipcMain.handle(channels.routines, async (_event, nodeId: string) => {
    const host = await osJobHost(nodeId);
    if ("error" in host) return { ok: false as const, error: host.error };
    return listRoutines(host.machine);
  });
  ipcMain.handle(channels.osJobControl, async (_event, nodeId: string, jobId: string, action: string, when?: string) => {
    const host = await osJobHost(nodeId);
    if ("error" in host) return { ok: false as const, error: host.error };
    // The job is looked up again on its machine: what the page sends is only a name for it, never the command.
    const listed = await listOsJobs(host.machine, host.home);
    if (!listed.ok) return listed;
    const found: OsJob | undefined = listed.jobs.find((each) => each.id === String(jobId));
    if (!found) return { ok: false as const, error: `unknown_job: ${String(jobId)} is no longer on that machine` };
    const job = found;
    const approve = osJobApprover(host.node);
    // The question is asked outside the machine's queue; only the work goes in it.
    const serial = <T,>(work: () => Promise<T>) => onMachine(host.node.id, work);
    if (action === "edit") {
      const parsed = parseWhen(String(when ?? ""));
      return parsed.ok ? editOsJob(host.machine, job, parsed.when, approve, serial) : { ok: false as const, error: parsed.error };
    }
    if (action !== "pause" && action !== "resume" && action !== "run" && action !== "log") return { ok: false as const, error: `unknown_action: ${String(action)}` };
    return controlOsJob(host.machine, job, action, approve, serial);
  });
  /** Where a bot's agent keeps its records: its machine, their format and the folder they are filed under. */
  const botRecords = (bot: Bot) => {
    const node = nodes.list().find((one) => one.id === bot.nodeId);
    const repo = repoOf(node, bot.repoId);
    return node && repo ? { machine: machineOf(node), format: agentSpec(bot.executor).can.transcript, folder: repo.path } : undefined;
  };
  const botScheduler = new BotScheduler({
    bots, nodes: () => nodes.list(), sessions, lastInputAt, lineSentAt, lastEnterAt, agentGone, agentUp: agentSettled, ipcMain,
    loginOk: (bot) => loginCache.get(bot.nodeId),
    // What the bot's own status line kept (claudeStatusLineCommand), on its PC.
    contextUsed: async (bot) => {
      const node = nodes.list().find((one) => one.id === bot.nodeId);
      const home = node && (node.kind === "local" ? homedir().replaceAll("\\", "/") : node.home).replace(/\/+$/, "");
      if (!node || !home) return undefined;
      const read = await machineOf(node).readText(`${home}/${contextFileOf(botKey(bot))}`);
      return read.ok ? contextUsedIn(read.contents) : undefined;
    },
    // The tail typeWhenSettled also reads a start question from.
    screen: (key) => screens.get(key)?.ring.bytes().subarray(-8000).toString("utf8"),
    snapshot: async (bot) => {
      const at = botRecords(bot);
      return at && recordsBefore(at.machine, at.format, at.folder);
    },
    answer: async (bot, before, startedAt) => {
      const at = botRecords(bot);
      if (!at) return undefined;
      // Several bots share a folder: only this bot's own records count toward its answer (owner.ts).
      const names = [bot.slug, bot.name];
      const local = nodes.list().find((one) => one.id === bot.nodeId)?.kind !== "ssh";
      const mine = local
        ? (id: string) => owns(id, names)
        : async (id: string) => (await at.machine.run(`f=${posixQuote(id)}; ${ownsScript(names)}`, { timeoutMs: 15_000 }))?.code === 0;
      return answerOfRun(at.machine, at.format, at.folder, before, startedAt, undefined, mine);
    },
    open: async (node, bot, resume) => openOrRestart(node.id, bot.repoId, 120, 40, false, bot.executor, resume, false, false, undefined, bot.slug),
    restart: async (node, bot) => {
      // The AI an edit replaced has a tmux session of its own name, which the new one's restart leaves running.
      const kill = retiredKillCommand(bot, node);
      if (kill) await machineOf(node).run(kill, { login: true }).catch(() => undefined);
      return openOrRestart(node.id, bot.repoId, 120, 40, true, bot.executor, false, false, false, undefined, bot.slug);
    },
    notify: (bot, body, run) => {
      phoneHost?.scheduleRan(`bot-${bot.id}`, t("bot.pushTitle", { name: bot.name }), t(`bot.${body}`));
      try { noteRun(botFeed, bot.id, body, run); } catch { /* the push went; a feed file that cannot be written must not stop the run */ }
    },
  });
  botRuns = botScheduler;
  botScheduler.start();
  const botRoom = new RoomStore(join(userData, "bot-room.json"));
  // Feed changes reach the window through botFeed.onChange; this carries the 지휘실.
  const pushCollab = () => {
    if (!window.isDestroyed()) window.webContents.send(channels.botRoomChanged, botRoom.list());
  };
  window.webContents.on("did-finish-load", pushCollab);
  const collab = new BotCollab({
    bots: () => bots.list(), feed: botFeed, room: botRoom, looks: new TextMapStore(join(userData, "bot-look.json")),
    send: (id, message) => botScheduler.send(id, message), busy: (id) => botScheduler.busy(id) !== undefined,
    // Answers are read from Claude and Codex records only (bot-answer.ts); OpenCode keeps none to tell apart.
    canAnswer: (bot) => agentSpec(bot.executor).can.transcript === "claude" || agentSpec(bot.executor).can.transcript === "codex",
    look: runLook, changed: pushCollab,
  });
  botCollab = collab;
  botScheduler.onTurn((event) => collab.turn(event));
  // Each due bot looks around at most every 4 h (lookAroundDue); the timer only asks.
  setInterval(() => collab.lookAround(), 10 * 60_000).unref();
  setTimeout(() => collab.lookAround(), 60_000).unref();
  powerMonitor.on("resume", () => collab.lookAround());
  ipcMain.handle(channels.botRoomList, () => botRoom.list());
  ipcMain.handle(channels.botRoomSend, (_event, text: unknown): ScheduleDone =>
    typeof text === "string" ? collab.roomSend(text) : { ok: false, error: "bad_request" });
  ipcMain.handle(channels.botHelper, async (_event, nodeId: unknown, repoId: unknown): Promise<{ ok: true; id: string } | { ok: false; error: string }> => {
    if (typeof nodeId !== "string" || typeof repoId !== "string") return { ok: false, error: "bad_request" };
    let made = await ensureHelper(nodeId, repoId);
    // Joined the phone's call, which may not ask: this one may, so again.
    if (!made.ok && made.error === "helper_file") made = await ensureHelper(nodeId, repoId, true);
    return made.ok ? { ok: true, id: made.bot.id } : made;
  });
  // The first due run is gated too: each PC with a 내 LLM bot is asked once now.
  for (const nodeId of new Set(bots.list().filter((one) => one.llmId !== undefined).map((one) => one.nodeId))) void loginCache.check(nodeId);
  // On waking, at once rather than at the next 30 s: the tick tells what the sleep missed and runs what is due now.
  powerMonitor.on("resume", () => void botScheduler.tick());
  ipcMain.handle(channels.botRunNow, async (_event, id: string, jobId?: string): Promise<ScheduleDone> => {
    try {
      await botScheduler.runNow(String(id), typeof jobId === "string" ? jobId : undefined);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
  // One timetable on or off, without the whole-bot approval: it only stops or restarts a schedule. "run now" still runs it.
  ipcMain.handle(channels.botJobPause, (_event, botId: string, jobId: string, paused: boolean): ScheduleDone => {
    const bot = bots.get(String(botId));
    if (!bot) return { ok: false, error: `unknown_bot: ${String(botId)}` };
    if (!bot.jobs.some((job) => job.id === jobId)) return { ok: false, error: `unknown_job: ${String(jobId)}` };
    bots.set({ ...bot, jobs: bot.jobs.map((job) => (job.id === jobId ? { ...job, paused: paused === true } : job)) });
    return { ok: true };
  });
  // The window started a bot's session again for its edit: the next run need not close it again.
  // Its replaced AI's own tmux session on an SSH PC is closed first, as the scheduler's restart closes it. Not when the AI
  // stayed (a permit change): that name is the session just started again.
  ipcMain.handle(channels.botRetiredDone, async (_event, id: unknown, retired: unknown): Promise<void> => {
    if (typeof id !== "string" || !isAgentKind(retired)) return;
    // A message typed into the session this restart replaced never ends: it fails now.
    botScheduler.sessionRestarted(id);
    const bot = bots.get(id);
    // Saved meanwhile onto another AI: the window started the old one, so the next open restarts again; nothing is closed.
    if (bot && sessionExecutor.get(botKey(bot)) !== bot.executor) return;
    const node = bot && nodes.list().find((one) => one.id === bot.nodeId);
    const kill = bot && node && bot.retired === retired && retired !== bot.executor ? retiredKillCommand(bot, node) : undefined;
    if (kill) await machineOf(node!).run(kill, { login: true }).catch(() => undefined);
    retiredDone(bots, id, retired);
  });
  // One timetable added, edited or removed: only a new job or new instructions ask, and then about that job alone.
  const jobDeps = (): Parameters<typeof saveBotJob>[0] => ({
    store: bots,
    machine: (nodeId) => {
      const node = nodes.list().find((each) => each.id === nodeId);
      return node ? machineOf(node) : undefined;
    },
    watched: (nodeId) => nodes.list().some((each) => each.id === nodeId && (each.kind === "local" || each.useTmux === true)),
    llmIds: () => llmHost?.llms().map((l) => l.id) ?? [],
    subscription: (bot) => loginCache.check(bot.nodeId),
    approve: async () => "refused",
    approveJob: askToJob,
  });
  ipcMain.handle(channels.botJobSave, async (_event, botId: string, job: { id?: string; when: string; instructions: string; paused?: boolean }): Promise<ScheduleDone> => {
    const saved = await saveBotJob(jobDeps(), String(botId), { job: {
      ...(typeof job?.id === "string" ? { id: job.id } : {}), when: String(job?.when ?? ""), instructions: String(job?.instructions ?? ""),
      ...(typeof job?.paused === "boolean" ? { paused: job.paused } : {}),
    } });
    return saved.ok ? { ok: true } : saved;
  });
  ipcMain.handle(channels.botJobRemove, async (_event, botId: string, jobId: string): Promise<ScheduleDone> => {
    const saved = await saveBotJob(jobDeps(), String(botId), { remove: String(jobId) });
    return saved.ok ? { ok: true } : saved;
  });
  ipcMain.handle(channels.botFeed, () => botFeed.list());
  ipcMain.handle(channels.botFeedAnswer, (_event, id: string, choice: string): Promise<ScheduleDone> =>
    answerFeed(botFeed, String(id), String(choice), {
      settleMissed, runNow: (botId, jobId) => botScheduler.runNow(botId, jobId),
      decide: (itemId, answer) => collab.decide(itemId, answer), suggestion: (itemId, start) => collab.suggestion(itemId, start),
    }));
  ipcMain.handle(channels.botMissed, async (_event, id: string, run: boolean): Promise<ScheduleDone> => {
    try {
      await settleMissed(String(id), run === true);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  // Off means off. A tmux-backed agent outlives this end of the connection
  // by design -- that is what makes a dropped link survivable -- so letting
  // go of the channel is not stopping the work, and an operator told "off"
  // while the node keeps working would find out from their usage bill.
  ipcMain.handle(channels.stopSession, async (_event, nodeId: string, repoId: string | null) => {
    await stopSessionKey(nodeId, sessionKey(nodeId, repoId));
  });
});

// Closing the app closes the tunnels: nothing the cockpit opened outlives
// it. Bridges are walked separately -- one can only exist alongside a share
// today, but a leaked toolset is not the thing to leave to an invariant
// holding. Run from both ends of quitting: closing the last window, and
// Cmd+Q / app.quit(), which closes the windows without ever emitting
// window-all-closed. Running twice finds nothing left the second time.
function teardown(): void {
  hookCards.releaseAll();
  transcriptWatchers.stop();
  for (const key of [...chatWatchers.keys(), ...remoteChatWatchers.keys()]) unwatchChat(key);
  probePool.stop();
  for (const session of sessions.values()) session.close();
  sessions.clear();
  for (const nodeId of [...bridges.keys()]) closeBridgeFor(nodeId);
  for (const nodeId of [...shares.keys()]) closeShare(nodeId);
  phoneHost?.stop();
  llmHost?.stop();
  signIn?.end();
  signIn = undefined;
  for (const stop of [...tmuxInstalls.values()]) stop();
}
app.on("window-all-closed", () => {
  const localShells = process.platform === "win32" && [...sessions.values()].some((session) => session instanceof LocalSession);
  teardown();
  // On Windows node-pty waits for each shell as Node shuts down. Quitting before
  // they have gone ended the process about 6 s later with 0xC0000409.
  // ponytail: a fixed wait past node-pty's 1 s drain; wait on each pty's exit if a shell outlasts it.
  setTimeout(() => app.quit(), localShells ? 1500 : 0);
});
app.on("will-quit", teardown);
