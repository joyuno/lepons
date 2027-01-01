import "@xterm/xterm/css/xterm.css";
import { Terminal, type IBufferLine, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { renderMarkdown, selectionSource } from "./markdown.ts";
import { clearImeResidue, sendCutSyllable } from "./ime-residue.ts";

import { fileLinkPath, resolvePath, typedPaths } from "../shared/term-paths.ts";
import { mentionsClaude } from "../shared/claude-line.ts";
import { botKey, botOfKey, localNodeId, machineLabel, nothingSetUp, osName, sessionKey, tmuxAtLeast } from "../shared/ipc.ts";
import { lapseWorthy, type Timelapse } from "../shared/timelapse.ts";
import { createLapseView } from "./lapse-view.ts";
import { attachHover, hideTip, showTipAt } from "./hover.ts";
import { oneLine as flatLine } from "../phone/input.ts";
import { createChangesView, tabLabel } from "./git-tab.ts";
import { pasteSafe } from "./git-changes.ts";
import { iconFile, type IconMap } from "./file-icons.ts";
import { treeHits } from "./tree-search.ts";
import { base64Bytes, decodeText, fileKind, imageMime, parseTable, webTabKinds } from "./file-view.ts";
import { addressName } from "../shared/file-address.ts";
import { chatImagePath, localPath } from "../shared/image-path.ts";
import { hostLabel, isDevAddress, withoutCredentials } from "../shared/web-url.ts";
import { driveBand, drivenWeb, driveRefocus, dropWeb, focusWeb, initWebTabs, mountWebTab, takenOver, toolbarOf, wakeWebTabs, webByContentsId, webTabId } from "./web-tab.ts";
import { answerDrive } from "./web-drive.ts";
import { pickAiSession } from "./web-tab-rules.ts";
import { renderCode } from "./code-view.ts";
import { createEditor } from "./editor.ts";
import { agents, ENTER_AFTER_MS, isAgentKind, usageLimitAgents } from "../agent/agents.ts";
import type { AgentKind, Executor, Resume } from "../agent/agents.ts";
import { ACCOUNT_AGENTS, accountLines, accountTrouble, pastDrop, claudeReadings, DEFAULT_LOGIN, accountBack, fullUntil, limitMark, ownScreenLine, usageWindows, isAccountAgent, isLoginAccount, readingsSince, tokenDaysLeft, type AccountAgent, type ClaudeAccounts } from "../agent/claude-accounts.ts";
import type { BrowseResult } from "../browse/types.ts";
import { keyAiLabel, LLM_PLATFORMS, type LlmPlatform, type LocalLlm } from "../agent/local-llm.ts";
import type {
  AgentAccount,
  LlmSaved,
  CockpitApi,
  DelegationInfo,
  DialogRequest,
  MapState,
  NodeConfig,
  OpenWith,
  PassphraseRequest,
  PhoneSession,
  PhoneSettingsView,
  RelayAction,
  RepoConfig,
  SessionState,
  SessionWorkflowResult,
  ShareStatus,
} from "../shared/ipc.ts";
import { renderMap, type ApplyState, type MapActions } from "./map.ts";
import { renderGuide } from "./guide.ts";
import petGuide from "../../../docs/pet-guide.md";
import { validateRepoLabel } from "../repo/label.ts";
import { registeredAt, topmost } from "../browse/entry-ops.ts";
import { formatDate, locales, setLocale, t, isLocale, type Locale } from "../i18n/i18n.ts";
import { runTour, type TourStep } from "./tour.ts";
import { cellChanges, dividerMove, EASE, FAST, MID, openingBox, paneChange, placeChanges, play, stillWanted, takePlace, type Box } from "./motion.ts";
import { newActivity, onMenu, onOutput, onTick, onTurnEnd, petMood, type Activity, type PetMood, type PetSession } from "./pet.ts";
import { lampGlyph } from "../shared/lamp-glyph.ts";
import { isTerminalReport, pcFailReason, pcState, sessionStatus, turnMark, turnsEnded, type PcState, type TurnEnd } from "../shared/status.ts";
import { between, moved } from "./reorder.ts";
import { chatKey, chatLine, chatStop, copyModeGate, positionAt, thumbOf, type SendResult, type TmuxView } from "./tmux-bar.ts";
import { agentView, asideKeys, asideStep, AUTO_WAIT_MS, draftGone, KEYS_QUIET_MS, keysQuiet, mainGate, mayRestart, offMain, mayType, personTyping, PHONE_HOLD_MAX, phoneInput, phoneLine, phoneStep, promptWords, startsDraft, untilFree } from "./auto-type.ts";
import { cutOff, livePins, looksOffline, pinKey, reattaches, savedPins } from "./pins.ts";
import { statusFrom } from "../phone/status.ts";
import { asClaude, layoutOf, leaves, readLayout, restorable, terminalFolders, type SavedLayout } from "./restore.ts";
import { chatViewsNow, newAsks, decisionAction, decisionChatCard, decisionFailure, hookAction, hookChatCard, answeringHere, recheckIn, screenCardShown, screenInstead, terminalAnswered, type AskStep } from "./hook-cards.ts";
import { durationWords, bottomLine, chatAgent, closePanelStep, createChatView, dropChat, panelClose, PANEL_LOOK_MS, handoffStep, leaveTakenScreen, leaveTerminal, liveLine, MODEL_COMMANDS, modelBlock, modelMenu, promptBack, TAKEN_SETTLE_MS, readAfterSwitch, restoredLine, RESTORE_EVERY_MS, RESTORE_WAIT_MS, resumable, typeLine, type ChatView, type ChatViewDeps, type Switch } from "./chat-view.ts";
import { answerCard, chatCard, leftOver, PC_KEYS, type ChatCard } from "./chat-ask.ts";
import { createReadTrail } from "./read-trail.ts";
import { canSplit, dragSizes, MAX_GRID_SIDE, MAX_PANES, MAX_TABS, paneFits, splitOrder } from "./pane-size.ts";
import { gridBlocked, gridOf, nextGrid } from "./grid.ts";
import { BAND_HUES, bands, botTabName, dropAllowed, dropZone, projectOf, projectOfFile, type Zone } from "./tabs.ts";
import { editedPaths, outside, overlap } from "./worktree-files.ts";
import { homeTerminal, leafView, projectZone, shownFile, shownKey, shownTab, shownWeb, Workspace, type Direction, savable, type PaneChanges, type PaneFile, type PaneLapse, type PaneWeb, type PaneLeaf, type PaneNode, type PaneSplit, type PaneTab, type Landing, type ProjectZone } from "./workspace.ts";
import { canTypeInto, ghLoginLine, gitInstallLine, installLine, installQuestion, terminalShell, tmuxInstallLine, type MissingAgent } from "../agent/install.ts";
import { chatViewOn, fontFamily, fontSize, fontStack, isThemeChoice, resolveTheme, type ThemeChoice } from "./settings-tabs.ts";
import { accountsChanged, initSettings, manualSshParts, openSettings, phoneChanged, refreshSettings, remotesChanged, showManualSsh } from "./settings.ts";
import { mountFooter } from "./footer.ts";
import { openPalette, type PaletteDeps } from "./search-palette.ts";
import { relayLamp, relayRow } from "./relay-state.ts";
import { cleanCode, codeShaped, firstUnfinished, keyInGroups, passwordProblem, progressShare, progressText, stepAfter, stepBefore, stepForward, STORE_LINKS, timeLeft, type SetupFacts, type SetupStep } from "./phone-setup.ts";
import { clearsSelection, ctrlCDoes, firstDragX, handsOver, reportedY, reportsDrags } from "./term-drag.ts";
import { createWorkflowMap } from "./workflowmap/view.ts";
import { automationEscape, botsUpdated, hideTodayTip, initAutomation, openSchedulesFor, showAutomation } from "./automation.ts";
import { skipText } from "./bot-schedules.ts";
import { botPageChatKey, botsEscape, botsTick, chatExtras, initBots, openBot, showBots } from "./bots-view.ts";
import { closeApproval, showApproval } from "./approval.ts";
import { decisionChoice, mentionsIn, withMentionNote } from "../agent/bot-collab.ts";
import { CHIEF_REPO, botProfilePath, botRepo } from "../agent/bots.ts";
import { setOpenProfile } from "./bot-settings.ts";
import type { FileUndoResult, PhoneSwitchReply, BotRow, BotRun, ConnectReport, FeedItem, Handoff, HookCard, PastConversation, PhoneAskForm, TerminalMenuMore } from "../shared/ipc.ts";
import { agentLogos, platformLogos } from "./agent-logos.ts";
import { afterImport, importChips, importRows, type ImportRow } from "./import-list.ts";
import { pathsAt, urlsAt } from "./wrapped-url.ts";
import type { MapInput } from "./workflowmap/model.ts";
import type { Question } from "./workflowmap/panel.ts";
import { forPhone, oneLine, stepsOf } from "./workflowmap/summary.ts";
import { menuFrom, sameAsk, withoutSidebar } from "../phone/menu.ts";
import { limitOnScreen, menuAsks } from "../phone/push.ts";
import { autoAnswerWait, autoChoice } from "../phone/auto-answer.ts";
import type { MenuOption } from "../phone/menu.ts";
import { phoneAsk } from "../phone/ask.ts";
import type { PhoneSwitchBlock, PhoneSwitchChoice, PhoneSwitchKind, PhoneSwitchMenu } from "../phone/contract.ts";
import { askLines, askUserMenu, litTab, screenRows, typeAnswers } from "../phone/answer.ts";
import { reflow } from "../phone/screen.ts";
import { lucide, lucideIcon } from "./lucide.ts";

declare global {
  interface Window {
    cockpit: CockpitApi;
  }
}

const cockpit = window.cockpit;
/** Inlined by build.mjs from Material Icon Theme's manifest. */
declare const __FILE_ICONS__: IconMap;
const fileIcons: IconMap = __FILE_ICONS__;
const agentLabel = (kind: AgentKind) => agents[kind].label;
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const rail = el<HTMLDivElement>("workspaces");
const terminalPanel = el<HTMLDivElement>("terminal");
const paneLayoutButton = el<HTMLButtonElement>("paneLayout");
const layoutWrap = el("paneLayoutWrap");
const layoutPicker = el<HTMLDivElement>("layoutPicker");
const layoutBoard = el<HTMLDivElement>("layoutBoard");
const layoutNote = el<HTMLDivElement>("layoutNote");
const mapHost = el<HTMLDivElement>("map");
const guideHost = el<HTMLDivElement>("guide");
const workflowHost = el<HTMLDivElement>("workflow");
const automationHost = el<HTMLDivElement>("automation");
const botsHost = el<HTMLDivElement>("bots");

let nodes: NodeConfig[] = [];
let activeKey: string | undefined;
const states = new Map<string, SessionState>();
const shares = new Map<string, ShareStatus>();
// Who reads which folder: the map's own picture, so the rail can never
// disagree with it. Refreshed with the map and after every grant.
let shareMap: MapState | undefined;
/** `type`: what the terminal itself types, in order behind a tmux let-go still on its way (terminalFor). */
const terminals = new Map<string, { term: Terminal; fit: FitAddon; element: HTMLDivElement; paste: () => void; type: (data: string) => void }>();
/** The address under the mouse when a terminal's menu opened, for its 칸에서 열기 and 외부 브라우저로 열기. */
const menuLinks = new Map<string, { url: string; event: MouseEvent }>();
/** The chat's right-click menu that is open (it shares the terminal's): its copy is these words, its paste goes into that field. */
let chatMenu: { key: string; words: string; field: () => HTMLInputElement | HTMLTextAreaElement } | undefined;
const TERMINAL_FONT = '"Cascadia Mono", Consolas, monospace';
let codeFontSize = fontSize(localStorage.getItem("fontSize"));
let codeFontFamily = fontFamily(localStorage.getItem("fontFamily"));

/** Pushes the code font to every terminal (refit, the cell size changed) and to file views via CSS variables. */
function applyCodeFont(): void {
  localStorage.setItem("fontSize", String(codeFontSize));
  localStorage.setItem("fontFamily", codeFontFamily);
  const root = document.documentElement.style;
  // File views ran half a pixel under the terminal before this setting; kept so.
  root.setProperty("--code-size", `${codeFontSize - 0.5}px`);
  // The chat's text goes by the same size; its code by the font too (--code-font).
  root.setProperty("--text-size", `${codeFontSize}px`);
  root.setProperty("--code-font", fontStack(codeFontFamily, "var(--mono)"));
  // xterm measures its cells once, from whatever font is there: a bundled
  // one is loaded first, or the cells come out at the fallback's width.
  const family = codeFontFamily;
  void (family ? document.fonts.load(`13px "${family}"`) : Promise.resolve()).catch(() => undefined).then(() => {
    if (family !== codeFontFamily) return;
    for (const { term } of terminals.values()) {
      term.options.fontSize = codeFontSize;
      term.options.fontFamily = terminalFont();
    }
    // Parked terminals refit when renderPanes shows them again.
    if (terminals.size > 0) refitVisiblePanes();
  });
}

/** The terminal's stack, minus a picked font still loading -- applyCodeFont swaps it in once loaded. */
function terminalFont(): string {
  return !codeFontFamily || document.fonts.check(`13px "${codeFontFamily}"`) ? fontStack(codeFontFamily, TERMINAL_FONT) : TERMINAL_FONT;
}

const workspace = new Workspace();
/** Who is reading which shared folder, drawn on the panes. */
const readTrail = createReadTrail({
  panel: terminalPanel,
  leaves: () => workspace.leaves(),
  bandKey,
  // The band the folder wears on screen; off screen, one no pane on screen wears (while there are eight or fewer).
  hueOf: (projectKey) => {
    const key = bandKey(projectKey);
    return BAND_HUES[paneBands.get(key) ?? bands([...paneBands.keys(), key], keptBands).get(key)!]!;
  },
  focus: focusPane,
  label: (key) => {
    const found = findByKey(key);
    const whole = projectLabel(projectOf(key));
    return found ? { node: machineLabel(found.node), name: found.repo.label } : { node: whole, name: whole };
  },
});
cockpit.onRepoRead((read) => readTrail.onRead(read));
/** Set while a tab or a pane is dragged: renders wait, so the pane under the pointer stays put. */
let dragging = false;
let renderPending = false;
/** One-shot: the click that ends a drag is not a click on the tab. */
let suppressClick = false;
/** Takes a tab out, keeping the shown one where it was; a file's or changes view goes with it. */
function removeTab(leaf: PaneLeaf, index: number): void {
  const tab = workspace.removeTab(leaf, index);
  if (tab) dropTab(tab);
}
/** The same for every matching tab, in any pane. */
function removeTabs(matches: (tab: PaneTab) => boolean): void {
  for (const tab of workspace.removeTabs(matches)) dropTab(tab);
}

interface SessionMeta {
  /** Last non-blank line of output, read from xterm's own resolved buffer. */
  preview?: string;
  /** Worked, went quiet, and the operator has not answered since; see pet.ts. */
  waiting: boolean;
  /** Recent distinct activity lines, oldest first -- the workflow view's timeline. */
  history: Array<{ text: string; at: number }>;
  /** What the menu on screen asks (menuAsks), for the waiting push. */
  asks?: "approve" | "choose";
  /**
   * That menu as the phone draws it (phone/ask.ts); sent whenever it is on screen, not only while waiting: output from
   * the agent's background work flips the status to working for a moment, and the phone's question card blinked with it.
   */
  ask?: PhoneSession["ask"];
  /** That menu is Claude's AskUserQuestion (askUserMenu): main reads its set from the record. */
  askUser?: boolean;
  /** The question on screen as the chat's card (chat-ask.ts): that menu, one only the PC reads, or a key hint nobody reads. */
  card?: ChatCard;
  /** The agent's usage-limit line is on screen, for the stop push. */
  limited?: boolean;
  /** Its account's sign-in is gone, or its plan lacks the model asked for (accountTrouble): only another account helps. */
  trouble?: "auth" | "model";
}
const sessionMeta = new Map<string, SessionMeta>();
/** When a session's AI moved to another account (nextClaudeAccount, moveToTop): its screen's limit line is the last account's until then (ownScreenLine). */
const movedAt = new Map<string, number>();
/** Sessions the network cut off (cutOff) while up, until they are up again or restarted: what the PC's reconnect attaches again (reattaches). */
const droppedUp = new Set<string>();
/** The limit and sign-in lines a session showed when it was cut off (accountLines): not read again once it is back (pastDrop). */
const staleLines = new Map<string, string[]>();
/** Each session's output rhythm: working, or waiting on the operator. */
const activities = new Map<string, Activity>();
function activityOf(key: string): Activity {
  let activity = activities.get(key);
  if (!activity) activities.set(key, (activity = newActivity()));
  return activity;
}
/** When a session dropped on its own, for the pet's error face. */
const failedAt = new Map<string, number>();
/**
 * What the operator picked when each session was opened. The node's own
 * `agent` is only the default offered in that dialog, so it cannot stand in
 * for this once the two can differ.
 */
const sessionExecutors = new Map<string, Executor>();
/** When each session was last on screen: a web tab's shot goes to its pane's latest AI (handToAi). */
const sessionSeenAt = new Map<string, number>();
/**
 * Sessions to start again with their conversation to pick lepons up: started before their machine's share did
 * ("share": the button only), or a Claude cut off from it ("heal": main's healCutOff), which Lepons restarts once idle
 * (restartWhenIdle); the button is for now, or for when that never comes.
 */
const mcpRestart = new Map<string, "share" | "heal">();
/**
 * A line over a session's pane saying why it is not running and what to do
 * -- install its agent, try again, read the guide. Cleared when it opens.
 */
/** A note's button: its words, or with `icon` an icon whose words are its name and tip (a refresh, at the row's end). */
type NoteAction = [label: string, run: () => void, icon?: keyof typeof lucide];
const sessionNotes = new Map<string, { text: string; actions: NoteAction[] }>();
/** The turn that ended during this render, for the rail's pop. */
const justEnded = new Set<string>();
const previewTimers = new Map<string, ReturnType<typeof setTimeout>>();
const PREVIEW_DEBOUNCE_MS = 500;
/** While a menu is up the phone follows each key, so its screen is read sooner after output stops. */
const MENU_DEBOUNCE_MS = 150;

/**
 * The screen's lines, read from xterm's rendered grid rather than the raw PTY
 * bytes. xterm.js has already resolved cursor movement, clears, and SGR codes
 * into a character grid; a TUI that redraws its status line in place (Claude
 * Code does) would defeat a naive "last chunk" read.
 */
function screenLines(term: Terminal): string[] {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  for (let y = Math.max(0, buffer.length - term.rows); y < buffer.length; y++) lines.push(buffer.getLine(y)?.translateToString(true) ?? "");
  return lines;
}

/**
 * The screen's rows, each with its plain cells only too (`typed`: a cell dim, inverse or in a colour -- a placeholder,
 * the CLI's own cursor -- as a space): what a person typed into a prompt is drawn plain (auto-type.ts promptHasWords).
 */
function typedRows(term: Terminal): Array<{ text: string; typed: string }> {
  const buffer = term.buffer.active;
  const cell = buffer.getNullCell();
  const rows: Array<{ text: string; typed: string }> = [];
  for (let y = Math.max(0, buffer.length - term.rows); y < buffer.length; y++) {
    const line = buffer.getLine(y);
    if (!line) continue;
    let typed = "";
    for (let x = 0; x < line.length; x++) {
      if (line.getCell(x, cell)?.getWidth() === 0) continue;
      typed += cell.isFgDefault() && !cell.isDim() && !cell.isInverse() ? cell.getChars() || " " : " ";
    }
    rows.push({ text: line.translateToString(true), typed });
  }
  return rows;
}

/** When the person last pressed a key in each session's terminal: real keydowns, never what Lepons pastes there. */
const keyAt = new Map<string, number>();
/**
 * Sessions whose prompt may hold the person's own draft: a key of theirs that can leave words there (auto-type.ts
 * startsDraft), a paste or a drop, a stop, or a line Lepons left without its Enter; let go only by a read that finds the
 * prompt empty with the keys quiet (draftGone: checkDraft, mayTypeNow). Words read on screen hold automatic typing only
 * with this: Claude draws its own there.
 */
const drafted = new Set<string>();
/** The prompt's words at the person's last key in each pane when that was a plain Enter (no question up): the line they sent. */
const sentWith = new Map<string, string>();
/** Words in the prompt that may be the person's own: drafted, and the line sent before them is over. */
function markDraft(key: string): void {
  drafted.add(key);
  sentWith.delete(key);
}
/** drafted let go by a read of the pane now (draftGone): its prompt empty, or only the line just sent while Claude works. */
function readDraft(key: string, term: Terminal, rows = typedRows(term)): void {
  if (draftGone(promptWords(rows), keyAt.get(key), Date.now(), sentWith.get(key), liveLine(screenLines(term).join("\n")) !== undefined)) drafted.delete(key);
}
/** Each pane's read of its prompt once its keys go quiet (checkDraft). */
const draftChecks = new Map<string, ReturnType<typeof setTimeout>>();
/** A draft may have begun or ended in the pane: its prompt read again KEYS_QUIET_MS on, after the last such moment (draftGone). */
function checkDraft(key: string): void {
  clearTimeout(draftChecks.get(key));
  if (!drafted.has(key)) return;
  draftChecks.set(key, setTimeout(() => {
    draftChecks.delete(key);
    const entry = terminals.get(key);
    if (entry) readDraft(key, entry.term);
  }, KEYS_QUIET_MS + 250));
}
/** The phone's lines typed into each session lately, newest last: a stop may put one back in Claude's prompt. ponytail: the last 5. */
const phoneLines = new Map<string, string[]>();
/** The phone's lines for each session waiting on the person at the PC, oldest first: each goes in only after the one before. */
const phoneWaits = new Map<string, string[]>();
/**
 * Which session is under each key now, counted up as one is closed (forgetSessions): the phone's input waits for the
 * one it was sent to, and a reconnect or a restart keeps it -- only a close moves it on.
 */
const sessionInstance = new Map<string, number>();

/** Whether the person is typing in the session's pane (auto-type.ts personTyping), its screen read now. None here: nobody. */
function typingHere(key: string): boolean {
  const entry = terminals.get(key);
  return entry !== undefined && personTyping(keyAt.get(key), Date.now(), menuOnScreen(key), typedRows(entry.term));
}

/** Words not sent yet at the PC, in the terminal's prompt or the chat's composer: starting the session again loses them. */
const unsentHere = (key: string): boolean => aside.has(key) || typingHere(key) || (chatViews.get(key)?.hasDraft() ?? false);

/**
 * The question on the session's screen, read now (as a card's press reads it): "" none; else its menu's labels, or "?"
 * for one only a hint or the chat's card names. ponytail: two such unnamed questions read the same.
 */
function askOnScreen(key: string): string {
  return menuOnScreen(key) ? activityOf(key).menu ?? "?" : "";
}

/** Sessions with the person's draft put aside for a phone line (auto-type.ts asideKeys), until it is back in the prompt (bringBack). */
const aside = new Set<string>();
/** Codex sessions whose draft did not come back: still what its Ctrl+Y holds, so no other draft there is cut over it. */
const stranded = new Set<string>();
/**
 * The draft put aside, back in its prompt: looked for from 1.5 s on (Claude does it itself), its key pressed if not --
 * Claude's only after 3 s, or on a slow screen it would put the draft away again. Until its words are seen there, no
 * other line goes in (mayTypeNow) and nothing restarts the session (unsentHere); a stop and an answer do go.
 */
async function bringBack(key: string, sent: number, back: string, claude: boolean): Promise<void> {
  const from = Date.now();
  const here = () => (findByKey(key) !== undefined && (sessionInstance.get(key) ?? 0) === sent ? terminals.get(key) : undefined);
  await new Promise((done) => setTimeout(done, 1500));
  const step = await untilFree(() => {
    const entry = here();
    if (!entry) return "gone";
    const ready = states.get(key)?.kind === "ready" && tmuxBars.get(key)?.view?.inMode !== true;
    const step = asideStep({ claude, ready, menu: menuOnScreen(key), keyAt: keyAt.get(key), now: Date.now(), rows: typedRows(entry.term) });
    return step === "go" && claude && Date.now() - from < 3000 ? "wait" : step;
  }, PHONE_HOLD_MAX);
  if (step === "go") typeInto(key, back);
  const seen = step !== "late" && await untilFree(() => {
    const entry = here();
    return !entry || promptWords(typedRows(entry.term)) ? "gone" : "wait";
  }, 3000) !== "late";
  if (here()) {
    // Claude's comes back with the next line sent there.
    if (!seen && !claude) {
      stranded.add(key);
      phoneSaid(key, "phone.draftCut");
    }
    markDraft(key);
    checkDraft(key);
  }
}

/**
 * May automatic typing go into the session now (auto-type.ts mayType), meant for the screen asking `aimed` ("": none)?
 * `ask`: askOnScreen, read already. `mine`: the phone line the draft there was put aside for; any other waits for it back.
 */
function mayTypeNow(key: string, aimed = "", ask?: string, mine = false): boolean {
  if (aimed === "" && !mine && aside.has(key)) return false;
  const entry = terminals.get(key);
  // None open here: nobody types in it, and no screen to read.
  if (!entry) return aimed === "";
  const rows = typedRows(entry.term);
  readDraft(key, entry.term, rows);
  return mayType({ ask: ask ?? askOnScreen(key), aimed, keyAt: keyAt.get(key), now: Date.now(), rows, drafted: drafted.has(key) });
}

/** The look auto-type.ts untilFree takes for typing into a session: gone with it, held while someone types there or a question is up that it was not meant for. */
const freeToType = (key: string, aimed = ""): "go" | "wait" | "gone" => states.get(key)?.kind !== "ready" ? "gone" : mayTypeNow(key, aimed) ? "go" : "wait";

/**
 * A note over the pane (over its chat too) that Lepons held its typing back: with 다시 시도 when `retry` is given,
 * which takes the note off and runs it, and 닫기. The note, for dropHeld.
 */
function heldBack(key: string, text: string, retry?: () => void): { text: string; actions: Array<[string, () => void]> } {
  const note: { text: string; actions: Array<[string, () => void]> } = { text, actions: [] };
  if (retry) note.actions.push([t("chat.retry"), () => {
    dropHeld(key, note);
    retry();
  }]);
  note.actions.push([t("common.close"), () => dropHeld(key, note)]);
  sessionNotes.set(key, note);
  renderPanesFollowingFocus();
  return note;
}
/** That note off the pane, if it is still the one there. */
function dropHeld(key: string, note: unknown): void {
  if (sessionNotes.get(key) !== note) return;
  sessionNotes.delete(key);
  renderPanesFollowingFocus();
}

/**
 * Runs 500ms after output for a session goes quiet, not on every chunk --
 * reacting per-chunk would capture mid-repaint noise from a spinner or status
 * line that redraws continuously. While its last read found a question, 150ms
 * after the first chunk instead, quiet or not, so an answered one leaves soon.
 */
function schedulePreviewCapture(key: string): void {
  const existing = previewTimers.get(key);
  // Not pushed back while a question is up: an answer starts output that may not stop for minutes,
  // and only a read takes the answered question off the phone.
  if (existing !== undefined && sessionMeta.get(key)?.ask) return;
  if (existing !== undefined) clearTimeout(existing);
  previewTimers.set(
    key,
    setTimeout(() => {
      previewTimers.delete(key);
      capturePreview(key);
    }, sessionMeta.get(key)?.ask ? MENU_DEBOUNCE_MS : PREVIEW_DEBOUNCE_MS),
  );
}

/** 자리 비움 기본 답 (phone/auto-answer.ts): each session's armed question, by its menu's labels. */
const autoAnswers = new Map<string, { menu: string; at: number; n: number; option: string; timer: ReturnType<typeof setTimeout> }>();
/** Questions told to wait for the person: session and menu. */
const autoKept = new Set<string>();

/** Arms the answer for a new question, drops it when the question goes or changes. */
function syncAutoAnswer(key: string, menu: MenuOption[] | undefined): void {
  const labels = menu?.map((option) => option.label).join("|");
  // The question is gone: one told to wait is over, and a later one with the same options is a new question. Only
  // on a read after output paused: a question up is read during output too (schedulePreviewCapture), and one in
  // the middle of a redraw may miss its menu. Disarming on such a read is safe; forgetting the wait is not.
  if (labels === undefined && Date.now() - activityOf(key).lastOutput >= MENU_DEBOUNCE_MS) for (const held of [...autoKept]) if (held.startsWith(`${key}\0`)) autoKept.delete(held);
  const armed = autoAnswers.get(key);
  if (armed && armed.menu === labels) return;
  if (armed) {
    clearTimeout(armed.timer);
    autoAnswers.delete(key);
  }
  const minutes = autoAnswerWait(localStorage.getItem("autoAnswer"), localStorage.getItem("autoAnswerMinutes"));
  const choice = menu && labels !== undefined && minutes > 0 && !autoKept.has(`${key}\0${labels}`) ? autoChoice(menu) : undefined;
  if (choice && labels !== undefined) {
    const ms = minutes * 60_000;
    autoAnswers.set(key, { menu: labels, at: Date.now() + ms, n: choice.n, option: choice.label, timer: setTimeout(() => fireAutoAnswer(key, labels), ms) });
  }
  if (armed || choice) {
    renderPanes();
    sendPhoneSnapshot();
  }
}

/** Time is up: the option's digit, if the same question is still on a running session's screen. */
function fireAutoAnswer(key: string, labels: string): void {
  const armed = autoAnswers.get(key);
  autoAnswers.delete(key);
  if (armed) answerWhenFree(key, labels, armed.n);
  renderPanes();
  sendPhoneSnapshot();
}

/** The armed digit, once nobody is typing in the pane (auto-type.ts), while the same question is on its running session's screen. */
function answerWhenFree(key: string, labels: string, n: number): void {
  void untilFree(() => (activityOf(key).menu !== labels ? "gone" : freeToType(key, labels)), AUTO_WAIT_MS).then((step) => {
    if (step === "late") return void heldBack(key, t("auto.held", { n }), () => answerWhenFree(key, labels, n));
    if (step !== "go") return;
    typeInto(key, String(n));
    showToast(t("auto.answered", { folder: findByKey(key)?.repo.label ?? "", n }));
  });
}

/** 취소, on the PC or the phone: this question waits for the person. */
function keepWaiting(key: string): void {
  const armed = autoAnswers.get(key);
  if (!armed) return;
  clearTimeout(armed.timer);
  autoAnswers.delete(key);
  autoKept.add(`${key}\0${armed.menu}`);
  renderPanes();
  sendPhoneSnapshot();
}

/** Each session's AskUserQuestion set as main read it for the phone (onAskForm): the chat's card takes from it what a short pane hides. */
const askForms = new Map<string, PhoneAskForm>();
cockpit.onAskForm((key, form) => {
  if (form) askForms.set(key, form);
  else askForms.delete(key);
  capturePreview(key);
});

/** The menu on screen as the phone gets it, its question and tab line read off askLines (phone/answer.ts). */
function askOf(term: Terminal, menu: MenuOption[]): NonNullable<PhoneSession["ask"]> {
  const { lines, from } = askLines(term);
  return phoneAsk(lines, menu, (tabs) => litTab(term, from, tabs.map((tab) => tab.label)));
}

function capturePreview(key: string): void {
  const entry = terminals.get(key);
  if (!entry) return;
  const lines = screenLines(entry.term);
  // A plain terminal's numbered list is nobody asking. Wrapped rows are joined as screenRows says (phone/answer.ts).
  const reflowed = reflow(screenRows(entry.term, entry.term.buffer.active.length - lines.length));
  let menu = sessionExecutors.get(key) === "shell" || findByKey(key)?.terminal ? undefined : menuFrom(reflowed);
  // The last AI's dialog, still drawn while the next one starts, asks nothing, nor makes a card: not until the screen shows another.
  const left = leftOver(leftMenus.get(key), menu);
  if (left) menu = undefined;
  else leftMenus.delete(key);
  if (onMenu(activityOf(key), menu?.map((option) => option.label).join("|"), Date.now())) turnEnded(key);
  const agentScreen = sessionExecutors.get(key) !== "shell" && !findByKey(key)?.terminal;
  const asks = menu && menuAsks(menu);
  // After a move, the last account's words stay on the resumed screen until the new one has had a turn.
  const own = ownScreenLine(movedAt.get(key), activityOf(key), Date.now());
  if (own) movedAt.delete(key);
  // Back after a drop, the lines it showed then are not news: an AI that is fine would be moved on, its account marked.
  const stale = staleLines.get(key);
  const past = stale && pastDrop(lines, stale);
  if (past && !past.still) staleLines.delete(key);
  const read = past ? past.lines : lines;
  const limited = agentScreen && own && limitOnScreen(read);
  const trouble = agentScreen && own ? accountTrouble(read) : undefined;
  const seen = sessionMeta.get(key) ?? { waiting: false, history: [] };
  const ask = menu && askOf(entry.term, menu);
  const askUser = ask !== undefined && agentScreen && askUserMenu(reflowed);
  // The chat's card: that menu, or what only the PC reads; a key hint is no question while the AI's own line says it works.
  const card = agentScreen && !left ? chatCard(reflowed, ask, liveLine(lines.join("\n")) !== undefined, askForms.get(key)) : undefined;
  if (seen.asks !== asks || (seen.limited ?? false) !== limited || seen.trouble !== trouble || seen.ask?.id !== ask?.id || (seen.askUser ?? false) !== askUser || seen.card?.id !== card?.id) sessionMeta.set(key, { ...seen, asks, limited, trouble, ask, askUser, card });
  // A new question reaches the phone now, not at the next tick; an unchanged snapshot is not sent again.
  if (seen.ask?.id !== ask?.id || (seen.askUser ?? false) !== askUser) sendPhoneSnapshot();
  // And the chat's card, as the question comes, goes or moves (its cursor too).
  if (seen.card?.id !== card?.id) chatViews.get(key)?.showAsk();
  if (card?.id !== hookAnswered.get(key)) hookAnswered.delete(key);
  // A permission asked through Claude's hook is also drawn in the terminal: its dialog gone there means it was answered there.
  for (const hook of hookList) {
    if (hook.session !== key || hook.kind !== "permission") continue;
    let track = hookTracks.get(hook.id);
    if (!track) hookTracks.set(hook.id, (track = { seen: false }));
    const now = Date.now();
    if (terminalAnswered(track, card !== undefined, now)) {
      if (!hookReleased.has(hook.id)) {
        hookReleased.add(hook.id);
        cockpit.hookRelease(hook.id);
      }
    } else {
      // The screen is read only when output goes quiet: look once more when the wait is up.
      const wait = recheckIn(track, now);
      if (wait !== undefined) setTimeout(() => capturePreview(key), wait);
    }
  }
  backToChat(key);
  // The limit line came or went: the note over the pane follows it.
  if ((seen.limited ?? false) !== limited || seen.trouble !== trouble) noteLimits();
  // After asks is set: the snapshot this may send rings with this menu's line, not the last one's.
  if (agentScreen) syncAutoAnswer(key, menu);
  const text = statusFrom(lines);
  if (text === undefined) return;
  const current = sessionMeta.get(key) ?? { waiting: false, history: [] };
  const history = current.history;
  if (history[history.length - 1]?.text !== text) {
    history.push({ text, at: Date.now() });
    if (history.length > 6) history.shift();
  }
  sessionMeta.set(key, { ...current, preview: text, history });
  renderRail();
}

/**
 * Every closed session names its cause; a lamp must never just go dark.
 *
 * The values are dictionary keys rather than sentences, so a reason that
 * arrives from the main process is still shown in the operator's language.
 */
const closeReasons: Record<string, string> = {
  closed_by_user: "reason.closed_by_user",
  host_key_unknown: "reason.host_key_unknown",
  host_key_changed: "reason.host_key_changed",
  auth_failed: "reason.auth_failed",
  unreachable: "reason.unreachable",
  connect_timeout: "reason.connect_timeout",
  node_ended: "reason.node_ended",
  connection_lost: "reason.connection_lost",
  spawn_failed: "reason.spawn_failed",
  agent_missing: "reason.agent_missing",
  idle_closed: "reason.idle_closed",
  listing_failed: "reason.listing_failed",
  forward_denied: "reason.forward_denied",
  refused: "reason.refused",
  no_route: "reason.no_route",
  other_pc: "reason.other_pc",
  dns_failed: "reason.dns_failed",
};

/** An unknown reason is shown as it arrived, never as a missing key. */
function reasonText(reason: string): string {
  const key = closeReasons[reason];
  return key === undefined ? reason : t(key);
}

function describe(state: SessionState | undefined): string {
  if (!state) return "";
  if (state.kind === "connecting") return t("state.connecting");
  if (state.kind === "ready") return t("state.ready");
  return reasonText(state.reason) + " · " + t("state.reconnect");
}

/** A session's lamp, in the colours every lamp and the phone share (shared/status.ts). */
function statusLamp(lamp: HTMLElement, key: string): void {
  const status = sessionStatus(states.get(key), activityOf(key));
  lamp.dataset.key = key;
  lamp.dataset.status = status;
  const glyph = lampGlyph(status, activityOf(key).finished);
  // On the clock's phase (lampSpin is .9s): a rebuilt row's spinner carries on rather than snapping back to 0°.
  if (glyph === "spinner" && lamp.dataset.glyph !== "spinner") lamp.style.animationDelay = `-${Math.round(performance.now() % 900)}ms`;
  lamp.dataset.glyph = glyph;
}
/** Re-stamps every session lamp on screen: cheap, so the 1 s tick and renderRail both call it. */
function paintLamps(): void {
  for (const lamp of document.querySelectorAll<HTMLElement>(".lamp[data-key]")) statusLamp(lamp, lamp.dataset.key!);
}

// --- rail ---------------------------------------------------------------

/** Which folders are expanded, by `<nodeId>\0<path>`. Empty means all closed. */
const openTrees = new Set<string>();
/** Machines whose folder list is folded away, by node id. Kept across restarts. */
const foldedNodes = new Set<string>(JSON.parse(localStorage.getItem("foldedNodes") ?? "[]") as string[]);
/** Projects whose worktree rows are folded under them, by `${node.id}\0${repo.id}` as openTrees. */
const foldedWorktrees = new Set<string>(JSON.parse(localStorage.getItem("foldedWorktrees") ?? "[]") as string[]);
/** What a worktree whose AI has stopped still holds (commits and changed files), asked once per stop; null while asking. */
const worktreeLeft = new Map<string, number | null>();
/** Each folder's changed-file count, by sessionKey(nodeId, repoId): read when it opens and when its turn ends, never on a timer. */
const changeCounts = new Map<string, number>();
/** Git tabs a click just opened: their first read on showing may connect to another PC. */
const dialOnShow = new WeakSet<PaneChanges>();
/** Paths outside its worktree an AI was already said to have changed. */
const outsideTold = new Set<string>();
/** Pinned folders, by `pinKey`, in the order dragged. Kept across restarts. */
let pins = savedPins(localStorage.getItem("pins"));
/** The pinned section's drag group: no PC has this id, so its rows only drop among themselves. */
const pinnedGroup = "\0pinned";
function setPins(next: string[]): void {
  pins = next;
  localStorage.setItem("pins", JSON.stringify(pins));
}
function togglePin(nodeId: string, repoId: string): void {
  const key = pinKey(nodeId, repoId);
  // Pinned, it also shows up top: the row it was pinned from stays put.
  const from = [...rail.querySelectorAll<HTMLElement>(`[data-place="${CSS.escape(sessionKey(nodeId, repoId))}"]`)].find((row) => !row.closest(".pinnedGroup"));
  if (from && !pins.includes(key)) anchorRail(from);
  setPins(pins.includes(key) ? pins.filter((pin) => pin !== key) : [...pins, key]);
  renderRail();
}
/** Listings already fetched, so a re-render does not re-hit the disk or SSH. */
const listings = new Map<string, BrowseResult>();
/** Remote ports forwarded to this PC from a session's links, by session key: shown in its pane header. */
const sessionForwards = new Map<string, Set<number>>();
function readDir(node: NodeConfig, key: string, path: string): void {
  void cockpit.browse(node, path).then((result) => {
    listings.set(key, result);
    if (openTrees.has(key)) renderRail();
  });
}
/**
 * Reads a listing again: an open folder shows what it had until the new one is in. Emptied meanwhile, the list got
 * shorter than where it was scrolled to and jumped to the top.
 */
function rereadDir(node: NodeConfig, key: string, path: string): void {
  if (openTrees.has(key) && listings.has(key)) readDir(node, key, path);
  else listings.delete(key);
}
/**
 * The folder's contents, one level at a time, reusing the same `browse` call
 * the folder picker already makes -- so a remote machine's tree comes over
 * the connection that is already open, with no new plumbing.
 */
function fileTree(node: NodeConfig, repo: RepoConfig, path: string, key: string, depth = 0): HTMLElement {
  const box = document.createElement("div");
  box.className = "fileTree";
  // Nested boxes sit inside their parent, so padding adds up: a level only adds its own step.
  box.style.paddingLeft = `${depth === 0 ? 18 : 10}px`;

  const listing = listings.get(key);
  if (!listing) {
    const loading = document.createElement("div");
    loading.className = "fileNote";
    loading.textContent = t("rail.loadingFiles");
    box.append(loading);
    readDir(node, key, path);
    return box;
  }
  if (!listing.ok) {
    const failed = document.createElement("div");
    failed.className = "fileNote";
    // The reason alone hid why; macOS privacy refusals (Documents, Desktop,
    // Downloads, iCloud) read "Operation not permitted" and need a switch.
    const refused = node.kind === "local" && navigator.platform.startsWith("Mac") && /EPERM|not permitted/i.test(listing.detail);
    failed.textContent = refused ? t("files.macPermission") : `${reasonText(listing.reason)}: ${listing.detail}`;
    box.append(failed);
    return box;
  }

  for (const entry of listing.entries) {
    // Paths are kept with forward slashes throughout, on both platforms.
    const childPath = `${path.replace(/\/$/, "")}/${entry.name}`;
    const childKey = `${node.id}\0${childPath}`;
    adoptTreeSpelling(childKey);
    const expanded = openTrees.has(childKey);
    const item = document.createElement("button");
    item.className = "fileRow" + (entry.isDirectory ? "" : " leaf");
    // Chevron, icon, name: the explorer layout every developer already reads
    // at a glance. Icons are Material Icon Theme's, matched as VS Code
    // matches them (see file-icons.ts).
    const chevron = document.createElement("span");
    chevron.className = "fileChevron" + (entry.isDirectory ? ` chev${expanded ? "" : " right"}` : "");
    const icon = document.createElement("img");
    icon.className = "fileIcon";
    icon.alt = "";
    icon.draggable = false;
    icon.src = `icons/${iconFile(fileIcons, entry.name, entry.isDirectory, expanded)}`;
    const label = document.createElement("span");
    label.className = "fileName";
    label.textContent = entry.name;
    item.append(chevron, icon, label);
    // A name cut short by the ellipsis is shown whole on hover; one that fits needs no tip.
    const fullName = () => (label.scrollWidth > label.clientWidth ? entry.name : "");
    if (entry.isDirectory) {
      attachHover(item, fullName);
      item.addEventListener("click", (event) => {
        if (pickEntry(node, childPath, true, item, event)) return;
        if (expanded) openTrees.delete(childKey);
        else openTrees.add(childKey);
        renderRail();
      });
    } else {
      attachHover(item, () => [fullName(), t("files.preview")].filter(Boolean).join(" · "));
      item.addEventListener("click", (event) => void (pickEntry(node, childPath, false, item, event) || openFileInPane(node, childPath, entry.name, repo)));
    }
    // A folder listed itself is the list's to move, so never picked here.
    const listed = registeredAt(node.repos, childPath);
    if (!listed) item.dataset.path = childPath;
    item.dataset.pcNode = node.id;
    if (entry.isDirectory) item.dataset.treeKey = childKey;
    item.classList.toggle("picked", treePick?.nodeId === node.id && treePick.paths.has(childPath));
    item.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      const picked = entriesAt(node.id, childPath, entry.isDirectory);
      if (treePick && picked.length === 1) dropTreePick();
      // A folder listed itself, seen in its parent's tree: its own row's menu, its pin included.
      void cockpit.fileMenu(node.id, childPath, entry.isDirectory, fileClip !== undefined, listed && pins.includes(pinKey(node.id, listed.id)), picked.length);
    });
    // From Explorer: into the folder, or the folder a file sits in.
    filesDrop(item, node, entry.isDirectory ? childPath : path);
    item.draggable = true;
    item.addEventListener("dragstart", (event) => {
      event.preventDefault();
      event.stopPropagation();
      startEntryDrag(node, entriesAt(node.id, childPath, entry.isDirectory), event);
    });
    box.append(item);
    if (childKey === revealKey) {
      revealKey = undefined;
      requestAnimationFrame(() => item.scrollIntoView({ block: "nearest" }));
    }
    if (entry.isDirectory && expanded) box.append(fileTree(node, repo, childPath, childKey, depth + 1));
  }
  if (listing.entries.length === 0) {
    const empty = document.createElement("div");
    empty.className = "fileNote";
    empty.textContent = t("rail.emptyFolder");
    box.append(empty);
  }
  return box;
}

/**
 * The four buttons over an open file tree, as VS Code's explorer has them:
 * new file, new folder, re-read from disk, fold every subfolder. The re-read
 * is for changes made outside Lepons -- an agent writing files, a terminal --
 * which the tree has no way to hear about on its own.
 */
function treeBar(node: NodeConfig, repo: RepoConfig, treeKey: string): HTMLElement {
  const bar = document.createElement("div");
  bar.className = "treeBar";
  if (treeSearches.has(treeKey)) return searchBar(bar, node, repo, treeKey);
  const under = (key: string) => {
    const path = key.slice(key.indexOf("\0") + 1);
    return key.startsWith(`${node.id}\0`) && isUnder(path, repo.path);
  };
  const button = (icon: string, label: string, act: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "iconBtn";
    b.innerHTML = icon;
    attachHover(b, () => label);
    b.addEventListener("click", (event) => {
      event.stopPropagation();
      act();
    });
    bar.append(b);
  };
  button(treeIcons.search, t("files.search"), () => {
    treeSearches.set(treeKey, "");
    searchTyping = { key: treeKey, at: 0 };
    renderRail();
  });
  button(treeIcons.newFile, t("browse.newFile"), () => void openFileDialog(node, repo));
  button(treeIcons.newFolder, t("files.newFolder"), () => newFolderIn(node, repo.path));
  button(treeIcons.refresh, t("rail.refreshFiles"), () => {
    treeFileLists.delete(treeKey);
    rereadDir(node, treeKey, repo.path);
    for (const key of [...listings.keys()]) if (under(key)) rereadDir(node, key, key.slice(key.indexOf("\0") + 1));
    renderRail();
  });
  button(treeIcons.collapse, t("rail.collapseFolders"), () => {
    for (const key of [...openTrees]) if (key !== treeKey && under(key)) openTrees.delete(key);
    // Scrolled deep into the tree, folding it would leave the view on the next PC: back to this folder's row.
    if (bar.previousElementSibling instanceof HTMLElement) anchorRail(bar.previousElementSibling);
    renderRail();
  });
  return bar;
}

/** Open searches over a file tree, by tree key: what is typed so far. */
const treeSearches = new Map<string, string>();
/** Every file under a searched folder, read once while its search is open. */
const treeFileLists = new Map<string, Promise<string[]>>();
/** The search box that had the keyboard, and where its caret was: renderRail rebuilds the box. */
let searchTyping: { key: string; at: number } | undefined;
/** A folder found by search, scrolled to once the tree has drawn its row (its listing may still be coming). */
let revealKey: string | undefined;

const resultsBox = (treeKey: string) => [...rail.querySelectorAll<HTMLElement>(".treeSearchResults")].find((each) => each.dataset.treeKey === treeKey);
const searchInput = (treeKey: string) => [...rail.querySelectorAll<HTMLInputElement>(".treeSearchInput")].find((each) => each.dataset.treeKey === treeKey);

function closeSearch(treeKey: string): void {
  treeSearches.delete(treeKey);
  treeFileLists.delete(treeKey);
  searchTyping = undefined;
  renderRail();
}

/**
 * A folder in `repo` shown in the rail's tree: the rail, its PC and the
 * folder's files opened down to it, as a search hit's folder is. False when
 * it is not in `repo`.
 */
function revealFolder(node: NodeConfig, repo: RepoConfig, path: string): boolean {
  const base = repo.path.replace(/\/+$/, "");
  const folder = path.replace(/\/+$/, "");
  const windows = /^[A-Za-z]:\//.test(base);
  const root = windows ? base.toLowerCase() : base;
  const compare = windows ? folder.toLowerCase() : folder;
  if (compare !== root && !compare.startsWith(`${root}/`)) return false;
  if (document.body.classList.contains("railCollapsed")) {
    setRailCollapsed(false);
    afterRailResize();
  }
  if (foldedNodes.delete(node.id)) localStorage.setItem("foldedNodes", JSON.stringify([...foldedNodes]));
  if (repo.worktree && foldedWorktrees.delete(`${node.id}\0${repo.worktree.of}`)) localStorage.setItem("foldedWorktrees", JSON.stringify([...foldedWorktrees]));
  // A project and its worktrees hold the same files: one of their views open at a time, as the row's chevron keeps it.
  const family = repo.worktree?.of ?? repo.id;
  for (const each of node.repos) if (each.id !== repo.id && (each.id === family || each.worktree?.of === family)) openTrees.delete(`${node.id}\0${each.id}`);
  const treeKey = `${node.id}\0${repo.id}`;
  openTrees.add(treeKey);
  const parts = folder.slice(base.length + 1).split("/").filter(Boolean);
  for (let i = 1; i <= parts.length; i++) openTrees.add(`${node.id}\0${base}/${parts.slice(0, i).join("/")}`);
  revealKey = parts.length > 0 ? `${node.id}\0${base}/${parts.join("/")}` : undefined;
  closeSearch(treeKey);
  return true;
}

/**
 * Windows paths ignore case, so a folder link may have opened `key` as `DOCS/sUb`: the listing's own spelling takes
 * over, for the row to expand, scroll into view and fold again like any other.
 */
function adoptTreeSpelling(key: string): void {
  if (!/\0[A-Za-z]:\//.test(key)) return;
  const lower = key.toLowerCase();
  for (const open of openTrees) if (open !== key && open.toLowerCase() === lower) { openTrees.delete(open); openTrees.add(key); }
  if (revealKey?.toLowerCase() === lower) revealKey = key;
}

/**
 * The bar while searching: back, then the box. What matches shows as it is
 * typed, so Enter only opens the first hit; Esc and back return to the tree.
 */
function searchBar(bar: HTMLElement, node: NodeConfig, repo: RepoConfig, treeKey: string): HTMLElement {
  bar.classList.add("searching");
  const back = document.createElement("button");
  back.type = "button";
  back.className = "iconBtn";
  back.innerHTML = treeIcons.back;
  attachHover(back, () => t("files.searchBack"));
  back.addEventListener("click", (event) => {
    event.stopPropagation();
    closeSearch(treeKey);
  });
  const input = document.createElement("input");
  input.className = "treeSearchInput";
  input.dataset.treeKey = treeKey;
  input.type = "search";
  input.spellcheck = false;
  input.placeholder = t("files.searchPlaceholder");
  input.value = treeSearches.get(treeKey) ?? "";
  input.addEventListener("click", (event) => event.stopPropagation());
  input.addEventListener("input", () => {
    treeSearches.set(treeKey, input.value);
    searchTyping = { key: treeKey, at: input.selectionStart ?? input.value.length };
    const box = resultsBox(treeKey);
    if (box) void fillSearch(box, node, repo, treeKey);
  });
  input.addEventListener("keyup", () => { searchTyping = { key: treeKey, at: input.selectionStart ?? input.value.length }; });
  input.addEventListener("blur", () => { if (searchTyping?.key === treeKey && input.isConnected) searchTyping = undefined; });
  input.addEventListener("keydown", (event) => {
    // The Enter that ends a Hangul syllable is the IME's, not a pick.
    if (event.isComposing) return;
    if (event.key === "Escape") closeSearch(treeKey);
    else if (event.key === "Enter") resultsBox(treeKey)?.querySelector<HTMLButtonElement>(".fileRow")?.click();
    else if (event.key === "ArrowDown") resultsBox(treeKey)?.querySelector<HTMLButtonElement>(".fileRow")?.focus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  bar.append(back, input);
  if (searchTyping?.key === treeKey) {
    const at = searchTyping.at;
    queueMicrotask(() => {
      input.focus();
      input.setSelectionRange(at, at);
    });
  }
  return bar;
}

/** Where the matches go, under the search bar, filled as the list arrives. */
function searchResults(node: NodeConfig, repo: RepoConfig, treeKey: string): HTMLElement {
  const box = document.createElement("div");
  box.className = "fileTree treeSearchResults";
  box.style.paddingLeft = "18px";
  box.dataset.treeKey = treeKey;
  void fillSearch(box, node, repo, treeKey);
  return box;
}

async function fillSearch(box: HTMLElement, node: NodeConfig, repo: RepoConfig, treeKey: string): Promise<void> {
  const query = treeSearches.get(treeKey) ?? "";
  const note = (text: string) => {
    const line = document.createElement("div");
    line.className = "fileNote";
    line.textContent = text;
    box.replaceChildren(line);
  };
  if (query.trim() === "") return void box.replaceChildren();
  let list = treeFileLists.get(treeKey);
  if (!list) {
    list = cockpit.allFiles(node, repo.path).catch(() => []);
    treeFileLists.set(treeKey, list);
  }
  const pending = setTimeout(() => note(t("rail.loadingFiles")), 150);
  const files = await list;
  clearTimeout(pending);
  // Typed on, or closed, while the list was coming: that later fill answers.
  if (treeSearches.get(treeKey) !== query || !box.isConnected) return;
  const hits = treeHits(files, query);
  // The listing stops at 3000 files (machine.allFiles): say so, rather than "nothing" for what lies past it.
  const capped = files.length >= 3000;
  if (hits.length === 0) return note(t(capped ? "files.searchNoneCapped" : "files.searchNone"));
  const base = repo.path.replace(/\/$/, "");
  box.replaceChildren(...hits.map((hit) => {
    const row = document.createElement("button");
    row.className = "fileRow" + (hit.isDirectory ? "" : " leaf");
    const icon = document.createElement("img");
    icon.className = "fileIcon";
    icon.alt = "";
    icon.draggable = false;
    icon.src = `icons/${iconFile(fileIcons, hit.name, hit.isDirectory, false)}`;
    const label = document.createElement("span");
    label.className = "fileName";
    label.textContent = hit.name;
    const where = document.createElement("span");
    where.className = "fileWhere";
    where.textContent = hit.path.includes("/") ? hit.path.slice(0, hit.path.lastIndexOf("/")) : "";
    row.append(icon, label, where);
    attachHover(row, () => hit.path);
    const full = `${base}/${hit.path}`;
    row.addEventListener("click", () => {
      if (!hit.isDirectory) return openFileInPane(node, full, hit.name, repo);
      // A folder: back to the tree, opened down to it.
      const parts = hit.path.split("/");
      for (let i = 1; i <= parts.length; i++) openTrees.add(`${node.id}\0${base}/${parts.slice(0, i).join("/")}`);
      revealKey = `${node.id}\0${full}`;
      closeSearch(treeKey);
    });
    row.addEventListener("keydown", (event) => {
      const step = event.key === "ArrowDown" ? row.nextElementSibling : event.key === "ArrowUp" ? row.previousElementSibling : undefined;
      if (step === undefined) return;
      event.preventDefault();
      if (step instanceof HTMLElement) step.focus();
      else if (event.key === "ArrowUp") searchInput(treeKey)?.focus();
    });
    return row;
  }));
  if (capped) {
    const more = document.createElement("div");
    more.className = "fileNote";
    more.textContent = t("files.searchCapped");
    box.append(more);
  }
}

/** 16px line icons in the current text colour, after VS Code's codicons. */
const svg = (body: string) =>
  `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const treeIcons = {
  newFile: svg('<path d="M9.5 1.5H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h4.5"/><path d="M9.5 1.5 13 5v3"/><path d="M9.5 1.5V5H13"/><path d="M12 10.5v4M10 12.5h4"/>'),
  newFolder: svg('<path d="M8 13.5H2.5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3.6l1.4 1.6h6a1 1 0 0 1 1 1V8"/><path d="M12 10v4.5M9.75 12.25h4.5"/>'),
  refresh: svg('<path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1"/><path d="M13.5 2v3.5H10"/>'),
  collapse: svg('<rect x="2.5" y="2.5" width="11" height="11" rx="1"/><path d="M5.5 8h5"/>'),
  search: svg('<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3.5 3.5"/>'),
  back: svg('<path d="M13.5 8h-11"/><path d="M6.5 4 2.5 8l4 4"/>'),
};

/** Asks for a name and makes a folder in `path`, then re-reads it. */
function newFolderIn(node: NodeConfig, path: string): void {
  askName(t("files.newFolderTitle"), "", async (folder) => {
    const made = await cockpit.makeFolder(node.id, path, folder);
    if (!made.ok) return made.error;
    refreshDir(node, path);
    return undefined;
  });
}

/** What is being dragged on the rail: a machine, or one of its folders -- with `project`, also something to open in the panes. */
let railDrag: { nodeId: string; repoId?: string; project?: { nodeId: string; repoId: string } } | undefined;

/**
 * Lets `target` take a drop of the same kind as `what` -- a folder only
 * within its own machine -- and hands over where it landed: above or below.
 */
function railDropTarget(target: HTMLElement, what: { nodeId: string; repoId?: string }, drop: (from: string, after: boolean) => void): void {
  const fits = () =>
    railDrag !== undefined && (railDrag.repoId === undefined) === (what.repoId === undefined) &&
    railDrag.nodeId === (what.repoId === undefined ? railDrag.nodeId : what.nodeId);
  const after = (event: DragEvent) => {
    const box = target.getBoundingClientRect();
    return event.clientY > box.top + box.height / 2;
  };
  target.addEventListener("dragover", (event) => {
    if (!fits()) return;
    event.preventDefault();
    event.stopPropagation();
    target.classList.toggle("dropAfter", after(event));
    target.classList.toggle("dropBefore", !after(event));
  });
  target.addEventListener("dragleave", () => target.classList.remove("dropAfter", "dropBefore"));
  target.addEventListener("drop", (event) => {
    target.classList.remove("dropAfter", "dropBefore");
    if (!fits() || !railDrag) return;
    event.preventDefault();
    event.stopPropagation();
    drop(railDrag.repoId ?? railDrag.nodeId, after(event));
  });
}

function railDraggable(handle: HTMLElement, what: NonNullable<typeof railDrag>): void {
  handle.draggable = true;
  handle.addEventListener("dragstart", (event) => {
    event.stopPropagation();
    railDrag = what;
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    if (what.project) beginProjectDrag();
  });
  handle.addEventListener("dragend", endProjectDrag);
}

/**
 * Folders picked to leave the list, all on one machine. `cleanup` is the mode
 * the head's trash button turns on, where a plain click picks; without it the
 * pick came from Ctrl/Cmd+click or Shift+click and a plain click lets go.
 */
let railPick: { nodeId: string; ids: Set<string>; anchor?: string; cleanup: boolean } | undefined;

/** The PC list's edit mode: grip, rename, address and delete on every PC head. */
let managing = false;

/** A Lucide icon by name, or a word where a word says it better ("완료"). */
function iconButton(icon: string, title: string, click: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.className = "iconBtn";
  if (icon in lucide) button.append(lucideIcon(icon as keyof typeof lucide));
  else button.textContent = icon;
  button.title = title;
  button.addEventListener("click", click);
  return button;
}

/** What a PC's head lamp says: its sessions and its share, through shared/status.ts. */
function pcStateOf(node: NodeConfig): PcState {
  return pcState([...states].filter(([key]) => belongsToNode(key, node.id)).map(([, state]) => state), shares.get(node.id)?.outage !== undefined);
}
/** This PC's panes that are not running: closed, or left unopened at start. */
function idlePanes(node: NodeConfig): string[] {
  return [...workspace.visibleSessions()].filter((key) => belongsToNode(key, node.id) && states.get(key)?.kind !== "ready" && states.get(key)?.kind !== "connecting");
}
/** "다시 연결": its panes come back as they were, its share is retried; with neither, its first folder opens, or with no folder its PC terminal. */
function reconnectPc(node: NodeConfig, fromPhone = false): void {
  const keys = idlePanes(node);
  const outage = shares.get(node.id)?.outage !== undefined;
  if (outage) cockpit.retryShare(node.id);
  // Cut off by the network: attached again, not restarted -- a restart would end tmux's AI and start it on the first account.
  for (const key of keys) void reconnectOne(key, node);
  if (keys.length > 0 || outage) return;
  // From the phone nobody is at the PC to answer the agent picker, so the
  // PC's own terminal is what connects it: no agent starts unasked.
  if (fromPhone) void activate(node.id, null, true);
  else void activate(node.id, node.repos[0]?.id ?? null, node.repos.length === 0);
}

/** A PC's folders become pickable for taking off the list. */
function startCleanup(node: NodeConfig): void {
  railPick = { nodeId: node.id, ids: new Set(), cleanup: true };
  // Folded, there would be nothing to pick from.
  if (foldedNodes.delete(node.id)) localStorage.setItem("foldedNodes", JSON.stringify([...foldedNodes]));
  renderRail();
}

/** A PC head's right-click menu: the same choices as its buttons and its managing mode, in one list. */
async function pcMenu(node: NodeConfig, pc: PcState): Promise<void> {
  const reconnect = pc === "failed" || pc === "off" || idlePanes(node).length > 0;
  const pick = await cockpit.popupMenu([
    { id: "terminal", label: t("rail.openTerminal") },
    { id: "add", label: t("rail.addFolder") },
    ...(node.repos.length > 0 ? [{ id: "clean", label: t("rail.cleanFolders") }] : []),
    "-",
    ...(reconnect ? [{ id: "reconnect", label: t("rail.reconnectPc") }] : []),
    { id: "rename", label: t("rail.renamePc") },
    ...(node.kind === "ssh" ? [{ id: "address", label: t("rail.editConnection") }, "-" as const, { id: "remove", label: t("rail.removeMachine") }] : []),
  ]);
  if (pick === "terminal") void activate(node.id, null, true);
  else if (pick === "add") void (node.kind === "local" ? addLocalFolder() : openRemoteWay(node));
  else if (pick === "clean") startCleanup(node);
  else if (pick === "reconnect") reconnectPc(node);
  else if (pick === "rename") openRenameDialog({ kind: "pc", node });
  else if (pick === "address") openRenameDialog({ kind: "address", node });
  else if (pick === "remove") void removeMachine(node);
}

/** A PC off the list: with folders it asks once through removeRepos, as the last folder takes it along. */
async function removeMachine(node: NodeConfig): Promise<void> {
  if (node.repos.length > 0) return removeFolders(node.id, node.repos.map((repo) => repo.id));
  nodes = await cockpit.removeNode(node.id);
  closeTerminalsFor(node.id);
  renderRail();
}

function dropPick(): void {
  if (!railPick) return;
  railPick = undefined;
  renderRail();
}

/** Handles a row click as picking, if it is one; false leaves it to open the folder. */
function pickRow(node: NodeConfig, repoId: string, event: MouseEvent): boolean {
  const toggle = event.ctrlKey || event.metaKey;
  const cleaning = railPick?.cleanup === true && railPick.nodeId === node.id;
  if (!cleaning && !toggle && !event.shiftKey) {
    dropPick();
    return false;
  }
  if (railPick?.nodeId !== node.id) railPick = { nodeId: node.id, ids: new Set(), cleanup: false };
  const pick = railPick;
  if (event.shiftKey) for (const id of between(node.repos.map((repo) => repo.id), pick.anchor ?? repoId, repoId)) pick.ids.add(id);
  else {
    if (!pick.ids.delete(repoId)) pick.ids.add(repoId);
    pick.anchor = repoId;
  }
  if (!pick.cleanup && pick.ids.size === 0) railPick = undefined;
  renderRail();
  return true;
}

/** Takes folders off the list -- main asks first -- and lets go of what they had open. */
async function removeFolders(nodeId: string, repoIds: string[]): Promise<void> {
  nodes = await cockpit.removeRepos(nodeId, repoIds);
  const still = nodes.find((candidate) => candidate.id === nodeId);
  const gone = still ? repoIds.filter((id) => !still.repos.some((candidate) => candidate.id === id)) : repoIds;
  if (!still) closeTerminalsFor(nodeId);
  else {
    removeTabs((tab) => (tab.kind === "changes" && tab.changes.nodeId === nodeId && gone.includes(tab.changes.repoId))
      || (tab.kind === "lapse" && tab.lapse.nodeId === nodeId && gone.includes(tab.lapse.repoId)));
    for (const id of gone) changeCounts.delete(sessionKey(nodeId, id));
    // projectOf: the folder's terminal and its bots go with it.
    forgetSessions((key) => gone.some((id) => projectOf(key) === sessionKey(nodeId, id)));
  }
  // Cancelled, the pick stays to be changed; done, the mode is over.
  if (gone.length > 0 && railPick?.nodeId === nodeId) railPick = undefined;
  renderRail();
}

function removePicked(): void {
  if (railPick && railPick.ids.size > 0) void removeFolders(railPick.nodeId, [...railPick.ids]);
}

/** Under the machine being cleaned up: what the pick will do, and a way out. */
function pickBar(cleanup: boolean, count: number): HTMLElement {
  const bar = document.createElement("div");
  bar.className = "pickBar";
  if (cleanup && count === 0) {
    const hint = document.createElement("span");
    hint.className = "pickHint";
    hint.textContent = t("rail.cleanHint");
    bar.append(hint);
  }
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "pickRemove";
  remove.textContent = t("rail.removePicked", { count });
  remove.disabled = count === 0;
  remove.addEventListener("click", removePicked);
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "pickCancel";
  cancel.textContent = t("common.cancel");
  cancel.addEventListener("click", dropPick);
  bar.append(remove, cancel);
  return bar;
}

// Esc lets go and Delete asks -- only while the rail has the keyboard, so a
// terminal or an editor keeps both keys.
document.addEventListener("keydown", (event) => {
  if (!railPick) return;
  const at = document.activeElement;
  if (at && at !== document.body && !rail.contains(at)) return;
  if (event.key === "Escape") dropPick();
  else if (event.key === "Delete" || event.key === "Backspace") removePicked();
  else return;
  event.preventDefault();
});
// A click anywhere but the machine being picked from ends the pick. After the
// rail's own handlers, which have already set the pick a click there meant.
document.addEventListener("click", (event) => {
  const group = event.target instanceof Element ? event.target.closest<HTMLElement>(".machine") : null;
  if (railPick && group?.dataset.node !== railPick.nodeId) dropPick();
});

/** One repository row, plus its file tree if expanded. Pinned, it names its PC too. */
function repoRow(group: HTMLElement, node: NodeConfig, repo: RepoConfig, pinned = false): void {
  const key = sessionKey(node.id, repo.id);
  const state = states.get(key);
  const waiting = activityOf(key).waiting && state?.kind === "ready";
  // A worktree is a row under its project, never one of the PC's own to drag or pick.
  const wt = repo.worktree;
  const worktrees = wt ? [] : node.repos.filter((each) => each.worktree?.of === repo.id);
  const row = document.createElement("button");
  row.dataset.place = key;
  row.className = "ws" + (wt ? " wt" : "") + (key === workspace.focusedLeaf()?.project ? " active" : "") + (waiting ? " waiting" : "");
  // The lamp already says whether this is running, so it is also where you
  // say stop -- no new control on a row that has too many already. Off, it
  // connects, as the row does: a disabled button swallowed that click.
  const lamp = document.createElement("button");
  lamp.type = "button";
  lamp.tabIndex = -1;
  lamp.className = "lamp";
  statusLamp(lamp, key);
  const running = state?.kind === "ready" || state?.kind === "connecting";
  const shellOnly = lamp.dataset.status === "shellOnly";
  lamp.classList.toggle("stoppable", running);
  lamp.title = t(shellOnly ? "status.shellOnlyHint" : running ? "session.stop" : "session.connect");
  if (running) {
    lamp.addEventListener("click", (event) => {
      event.stopPropagation(); // the row itself opens a terminal
      void stopSession(node, repo);
    });
  }
  const text = document.createElement("span");
  text.className = "wsText";
  const label = document.createElement("span");
  label.className = "wsName";
  label.textContent = pinned ? `${machineLabel(node)} · ${repo.label}` : repo.label;
  // A pin stays on the rail while its PC is off: dimmed, and a click connects.
  const offline = pinned && (looksOffline([...states].filter(([k]) => belongsToNode(k, node.id)).map(([, s]) => s)) ||
    shares.get(node.id)?.outage !== undefined);
  row.classList.toggle("offline", offline);
  // The whole name and where it lives, on hover: the path on every row
  // doubled the rail's height for something read once.
  attachHover(text, () => `${repo.label}
${repo.path}` + (offline ? `
${t("rail.pinOffline", { machine: machineLabel(node) })}` : "") + (shellOnly ? `
${t("status.shellOnlyHint")}` : ""));
  const meta = document.createElement("span");
  meta.className = "wsMeta";
  // The rail lists places to open, not what is happening in them -- that
  // question belongs to the workflow view, which can afford to answer it
  // properly. A scraped terminal line here was answering it badly.
  meta.textContent = shellOnly ? t("status.shellOnly") : describe(state);
  // The new-activity dot follows the name, outside it, so a long name that
  // is cut short with an ellipsis still shows it.
  const title = document.createElement("span");
  title.className = "wsTitle";
  title.append(...(wt ? [lucideIcon("gitBranch")] : []), label);
  // How many files changed, beside the name: a click opens the Git tab.
  const changed = changeCounts.get(key) ?? 0;
  if (changed > 0) {
    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "shareBadge changesBadge";
    badge.textContent = `±${changed}`;
    attachHover(badge, () => t("changes.badge", { n: changed }));
    badge.addEventListener("click", (event) => {
      event.stopPropagation(); // the row itself opens a terminal
      openChanges(node.id, repo.id);
    });
    title.append(badge);
  }
  // Who reads this folder. Beside the name rather than among the buttons on
  // the right, and not clickable, so it never stands where ⚙ or ▸ is aimed.
  const shared = shareMap?.repos.find((candidate) => candidate.ownerNodeId === node.id && candidate.root === repo.path);
  const readers = shared === undefined ? [] :
    shareMap?.edges.filter((edge) => edge.repoWireId === shared.wireId).map((edge) => mapNodeLabel(edge.consumerNodeId)) ?? [];
  if (readers.length > 0) title.append(shareBadge(`↗${readers.length}`, t("share.readBy", { list: readers.join(", ") })));
  if (waiting) {
    const dot = document.createElement("span");
    dot.className = "waitingDot";
    attachHover(dot, () => t("rail.waiting"));
    // A turn that just ended: the dot arrives with one pop, after the fact, holding nothing up.
    if (justEnded.has(key)) play(dot, [{ transform: "scale(0)" }, { transform: "scale(1.8)", offset: 0.6 }, { transform: "none" }], MID * 2);
    title.append(dot);
  }
  meta.prepend(...agentBadge(key, node));
  if (wt) worktreeMarks(node, repo, title, meta);
  text.append(title, ...(meta.childNodes.length > 0 ? [meta] : []));
  row.append(text);
  row.addEventListener("click", (event) => {
    // A pinned row is not among its PC's rows, so it never joins a pick there.
    if (pinned || wt || !pickRow(node, repo.id, event)) {
      void activate(node.id, repo.id).then(() => {
        if (activeKey === key && activityOf(key).agentGone) void cockpit.restartAgent(node.id, repo.id);
      });
    }
  });
  // Dragged up and down among its machine's folders, to put the busy ones
  // first; a pinned one only among the pins.
  const project = { nodeId: node.id, repoId: repo.id };
  if (!wt) railDraggable(row, pinned ? { nodeId: pinnedGroup, repoId: pinKey(node.id, repo.id), project } : { ...project, project });
  // While cleaning up, a row is only something to pick: no drag, and its
  // buttons step aside (CSS) so every click lands on the row.
  if (!pinned && !wt && railPick?.nodeId === node.id) {
    row.classList.toggle("pickable", railPick.cleanup);
    row.classList.toggle("picked", railPick.ids.has(repo.id));
    if (railPick.cleanup) row.draggable = false;
  }
  if (pinned) {
    railDropTarget(row, { nodeId: pinnedGroup, repoId: pinKey(node.id, repo.id) }, (from, after) => {
      setPins(moved(pins, from, pinKey(node.id, repo.id), after));
      renderRail();
    });
  } else if (!wt) {
    railDropTarget(row, { nodeId: node.id, repoId: repo.id }, async (from, after) => {
      nodes = await cockpit.reorderRepos(node.id, moved(node.repos.map((r) => r.id), from, repo.id, after));
      renderRail();
    });
  }
  // The folder's own row stands for its top level: new files and pastes
  // land there.
  const menu = () => (wt ? worktreeMenu(node, repo) : cockpit.fileMenu(node.id, repo.path, true, fileClip !== undefined, pins.includes(pinKey(node.id, repo.id))));
  if (!wt) filesDrop(row, node, repo.path);
  row.dataset.treeKey = `${node.id}\0${repo.id}`;
  row.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    void menu();
  });

  // Its worktrees fold under it by their count, amber while one waits folded away or not.
  const wtKey = `${node.id}\0${repo.id}`;
  const wtFolded = foldedWorktrees.has(wtKey);
  if (worktrees.length > 0) {
    const count = document.createElement("button");
    count.type = "button";
    const asking = worktrees.some((each) => activityOf(sessionKey(node.id, each.id)).waiting && states.get(sessionKey(node.id, each.id))?.kind === "ready");
    count.className = "wtCount" + (asking ? " waiting" : "") + (wtFolded ? " folded" : "");
    count.append(lucideIcon("gitBranch"), String(worktrees.length));
    attachHover(count, () => t(wtFolded ? "worktree.unfold" : "worktree.fold"));
    count.addEventListener("click", (event) => {
      event.stopPropagation();
      if (wtFolded) foldedWorktrees.delete(wtKey);
      else foldedWorktrees.add(wtKey);
      localStorage.setItem("foldedWorktrees", JSON.stringify([...foldedWorktrees]));
      renderRail();
    });
    row.append(count);
  }
  if (!wt) {
    const branchOff = iconButton("gitBranchPlus", t("worktree.add"), () => void addAgentInWorktree(node.id, repo.id));
    branchOff.addEventListener("click", (event) => event.stopPropagation()); // the row itself opens a terminal
    row.append(branchOff);
  }

  if (wt) {
    const merge = iconButton("gitMerge", t("worktree.merge"), () => void mergeIntoOriginal(node, repo, true));
    merge.addEventListener("click", (event) => event.stopPropagation()); // the row itself opens a terminal
    row.append(merge);
  }

  // Everything else the folder offers -- terminal, files, pin, rename,
  // remove -- is one menu, the same one a right-click opens: one place to
  // look, and room left for the name.
  const more = document.createElement("button");
  more.className = "iconBtn";
  more.append(lucideIcon("ellipsis"));
  more.title = t("rail.folderSettings");
  more.addEventListener("click", (event) => {
    event.stopPropagation(); // the row itself opens a terminal
    void menu();
  });
  row.append(more);

  // The folder's contents, off unless asked for: the rail is a list of
  // sessions first, and a tree open by default would bury the next
  // machine under this one's file count.
  const treeKey = `${node.id}\0${repo.id}`;
  const open = openTrees.has(treeKey);
  const disclose = document.createElement("button");
  disclose.className = "treeToggle chev" + (open ? " on" : " right");
  attachHover(disclose, () => t(open ? "rail.hideFiles" : "rail.showFiles"));
  disclose.addEventListener("click", (event) => {
    event.stopPropagation();
    if (open) openTrees.delete(treeKey);
    else {
      // A project and its worktrees hold the same files: one of their views open at a time, never two alike.
      const family = repo.worktree?.of ?? repo.id;
      for (const each of node.repos) if (each.id !== repo.id && (each.id === family || each.worktree?.of === family)) openTrees.delete(`${node.id}\0${each.id}`);
      openTrees.add(treeKey);
    }
    anchorRail(row);
    renderRail();
  });
  // Chevron, lamp, name: as on the machine's head.
  row.prepend(disclose, lamp);
  group.append(row);
  // The files right under the row they are for, then its worktrees.
  if (open) group.append(treeBar(node, repo, treeKey), treeSearches.has(treeKey) ? searchResults(node, repo, treeKey) : fileTree(node, repo, repo.path, treeKey));
  if (!wtFolded) for (const each of worktrees) repoRow(group, node, each);
}

/**
 * A worktree row's own marks: "겹침 N" while it and its original change the
 * same files, and "바뀐 것 없음 · 정리" once its AI stopped with nothing to
 * bring back.
 */
function worktreeMarks(node: NodeConfig, repo: RepoConfig, title: HTMLElement, meta: HTMLElement): void {
  const key = sessionKey(node.id, repo.id);
  const original = node.repos.find((each) => each.id === repo.worktree?.of);
  const both = original ? overlap(
    { root: repo.path, paths: editedPaths(workflowFetches.get(key)?.result) },
    { root: original.path, paths: editedPaths(workflowFetches.get(sessionKey(node.id, original.id))?.result) },
  ) : [];
  if (both.length > 0) {
    const mark = shareBadge(`⚠${t("worktree.overlap", { n: both.length })}`, t("worktree.overlapHint", { files: both.join("\n") }));
    mark.classList.add("wtWarn");
    title.append(mark);
  }
  const state = states.get(key);
  if (!(state?.kind === "closed" || activityOf(key).agentGone)) {
    worktreeLeft.delete(key);
    return;
  }
  if (!worktreeLeft.has(key)) {
    worktreeLeft.set(key, null);
    void cockpit.worktreeChanges(node.id, repo.id).then((left) => {
      if (!worktreeLeft.has(key)) return;
      worktreeLeft.set(key, left);
      if (left === 0) renderRail();
    });
  }
  if (worktreeLeft.get(key) !== 0) return;
  const clean = document.createElement("button");
  clean.type = "button";
  clean.className = "wtClean";
  clean.textContent = t("worktree.noChanges");
  clean.addEventListener("click", (event) => {
    event.stopPropagation();
    void worktreeGone(node.id, repo.id, cockpit.removeWorktree(node.id, repo.id));
  });
  meta.replaceChildren(clean);
}

/** A worktree row's ⋯ and right-click. */
async function worktreeMenu(node: NodeConfig, repo: RepoConfig): Promise<void> {
  const pick = await cockpit.popupMenu([
    { id: "merge", label: t("worktree.merge") },
    { id: "terminal", label: t("rail.openTerminal") },
    { id: "changes", label: t("changes.tab") },
    { id: "lapse", label: t("lapse.tab") },
    { id: "workflow", label: t("worktree.showWorkflow") },
    "-",
    { id: "remove", label: t("worktree.remove") },
  ]);
  if (pick === "merge") await mergeIntoOriginal(node, repo, false);
  else if (pick === "terminal") void activate(node.id, repo.id, true);
  else if (pick === "changes") openChanges(node.id, repo.id);
  else if (pick === "lapse") openLapse(node.id, repo.id);
  else if (pick === "workflow" && activeView !== "workflow") el<HTMLButtonElement>("openWorkflow").click();
  else if (pick === "remove") await worktreeGone(node.id, repo.id, cockpit.removeWorktree(node.id, repo.id));
}

/**
 * 원본에 반영: the worktree's work into its original, then the worktree goes.
 * Asked first from a one-click button (`ask`); the menu's pick is the asking.
 */
async function mergeIntoOriginal(node: NodeConfig, repo: RepoConfig, ask: boolean): Promise<void> {
  const key = sessionKey(node.id, repo.id);
  // Not under an AI still writing: what it writes next would be left behind.
  if (sessionStatus(states.get(key), activityOf(key)) === "working") return showToast(t("worktree.busy"), 5000);
  const original = node.repos.find((each) => each.id === repo.worktree?.of);
  if (ask && !(await askHere(t("worktree.mergeAsk", { name: repo.label, original: original?.label ?? "" }), t("worktree.merge")))) return;
  // It may have started writing while the question was up.
  if (ask && sessionStatus(states.get(key), activityOf(key)) === "working") return showToast(t("worktree.busy"), 5000);
  await worktreeGone(node.id, repo.id, cockpit.mergeWorktree(node.id, repo.id));
}

/** After main merged or removed a worktree: if it went, its tabs and sessions go too. */
async function worktreeGone(nodeId: string, repoId: string, done: Promise<NodeConfig[]>): Promise<void> {
  nodes = await done;
  if (!nodes.find((node) => node.id === nodeId)?.repos.some((repo) => repo.id === repoId)) {
    removeTabs((tab) => (tab.kind === "changes" && tab.changes.nodeId === nodeId && tab.changes.repoId === repoId)
      || (tab.kind === "lapse" && tab.lapse.nodeId === nodeId && tab.lapse.repoId === repoId));
    changeCounts.delete(sessionKey(nodeId, repoId));
    forgetSessions((key) => projectOf(key) === sessionKey(nodeId, repoId));
  }
  renderRail();
}

/** The rail's rows that can change place, top to bottom, by where they are on screen. Folded away or collapsed, they are nowhere. */
function railSpots(): Map<string, number> {
  const spots = new Map<string, number>();
  for (const row of rail.querySelectorAll<HTMLElement>("[data-place]")) {
    const { top, height } = row.getBoundingClientRect();
    if (height) spots.set(row.dataset.place!, top);
  }
  return spots;
}

/**
 * The row just clicked, and where it was on screen: rows above it may fold
 * (a project's files close as its worktree's open) or appear (a new pin),
 * and the next render scrolls so it stays under the pointer.
 */
let railAnchor: { place: string; pinned: boolean; top: number } | undefined;
function anchorRail(row: HTMLElement): void {
  railAnchor = { place: row.dataset.place!, pinned: !!row.closest(".pinnedGroup"), top: row.getBoundingClientRect().top };
}
function holdRailAnchor(): void {
  const anchor = railAnchor;
  railAnchor = undefined;
  if (!anchor) return;
  const row = [...rail.querySelectorAll<HTMLElement>(`[data-place="${CSS.escape(anchor.place)}"]`)].find((each) => !!each.closest(".pinnedGroup") === anchor.pinned);
  if (!row) return;
  rail.scrollTop += row.getBoundingClientRect().top - anchor.top;
  row.scrollIntoView({ block: "nearest" });
}

/** Rows are new elements each time: those that changed place go there from where the last ones were. */
function showRailMoved(was: Map<string, number>): void {
  // A dragged row is the browser's until it lands.
  if (railDrag || was.size === 0) return;
  const now = railSpots();
  if ([...was.keys()].join() === [...now.keys()].join()) return;
  for (const [key, by] of placeChanges(was, now)) {
    const row = rail.querySelector(`[data-place="${CSS.escape(key)}"]`);
    if (row) play(row, [{ transform: `translateY(${by}px)` }, { transform: "none" }], MID);
  }
  // Those just unfolded come up under the rows making room for them.
  for (const key of now.keys()) {
    if (was.has(key)) continue;
    const row = rail.querySelector(`[data-place="${CSS.escape(key)}"]`);
    if (row) play(row, [{ opacity: 0 }, { opacity: 1 }], MID);
  }
}

function renderRail(): void {
  // The dots say waiting or not from here on: so does a chat's "answer in the terminal" note, and a pane sent to the
  // terminal to answer goes back to its chat once nothing waits.
  for (const key of [...answeringInTerminal.keys()]) backToChat(key);
  for (const chat of chatViews.values()) chat.showAsk();
  const railWas = railSpots();
  rail.replaceChildren();
  // Favourites first, from whichever PC; never folded, gone when empty. Each
  // leaves its PC's list below.
  const pinned = livePins(pins, nodes);
  if (pinned.length > 0) {
    const group = document.createElement("div");
    group.className = "machine pinnedGroup";
    const head = document.createElement("div");
    head.className = "machineHead";
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = t("rail.pinned");
    head.append(lucideIcon("pin"), name);
    group.append(head);
    for (const key of pinned) {
      for (const node of nodes) {
        const repo = node.repos.find((candidate) => pinKey(node.id, candidate.id) === key);
        if (repo) repoRow(group, node, repo, true);
      }
    }
    rail.append(group);
  }
  {
    // Always drawn, so the + is there before the first PC exists.
    const listHead = document.createElement("div");
    listHead.className = "railListHead";
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = t("rail.machines");
    // With fewer than two sessions open there is nothing to send to.
    const broadcast = iconButton("send", "", openBroadcast);
    broadcast.id = "listBroadcast";
    broadcast.disabled = liveSessions().length < 2;
    broadcast.title = broadcast.disabled ? t("broadcast.needTwo") : t("broadcast.title");
    const manage = iconButton("slidersHorizontal", t(managing ? "rail.manageDone" : "rail.managePcs"), () => {
      managing = !managing;
      renderRail();
    });
    manage.id = "listManage";
    manage.classList.add("manageBtn");
    manage.classList.toggle("on", managing);
    const add = iconButton("plus", t("rail.addPc"), () => addDialog.showModal());
    add.id = "listAddPc";
    listHead.append(name, broadcast, manage, add);
    rail.append(listHead);
  }
  for (const node of nodes) {
    const group = document.createElement("div");
    group.className = "machine";
    group.dataset.node = node.id;

    const head = document.createElement("div");
    head.className = "machineHead";
    head.dataset.place = `pc:${node.id}`;
    if (managing) {
      head.classList.add("managing");
      const grip = document.createElement("span");
      grip.className = "grip";
      grip.textContent = "⠿";
      attachHover(grip, () => t("rail.dragPc"));
      head.append(grip);
    }
    // The whole folder list folds under its machine: ∨ open, ∧ folded.
    const folded = foldedNodes.has(node.id);
    const fold = document.createElement("button");
    fold.className = "foldToggle chev" + (folded ? " up" : "");
    attachHover(fold, () => t(folded ? "rail.unfoldMachine" : "rail.foldMachine"));
    fold.addEventListener("click", () => {
      if (folded) foldedNodes.delete(node.id);
      else foldedNodes.add(node.id);
      // Folded rows can't be seen, so they can't stay picked.
      if (!folded && railPick?.nodeId === node.id) railPick = undefined;
      localStorage.setItem("foldedNodes", JSON.stringify([...foldedNodes]));
      renderRail();
    });
    head.append(fold);
    // Machines move by their head, and land anywhere on another machine.
    railDraggable(head, { nodeId: node.id });
    railDropTarget(group, { nodeId: node.id }, async (from, after) => {
      nodes = await cockpit.reorderNodes(moved(nodes.map((n) => n.id), from, node.id, after));
      renderRail();
    });
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = machineLabel(node);
    head.append(name);
    const pc = pcStateOf(node);
    const lamp = document.createElement("span");
    lamp.className = "lamp pc";
    lamp.dataset.status = pc;
    attachHover(lamp, () => t(`phone.pc.${pc}`));
    name.before(lamp);
    // What this PC may read from others, as a count beside its name; the
    // list itself waits in the hover so the rail stays a list of folders.
    const reading = shareMap?.edges.filter((edge) => edge.consumerNodeId === node.id).flatMap((edge) => {
      const repo = shareMap?.repos.find((candidate) => candidate.wireId === edge.repoWireId);
      return repo ? [`${mapNodeLabel(repo.ownerNodeId)} / ${repo.label}`] : [];
    }) ?? [];
    if (reading.length > 0) name.after(shareBadge(`↙${reading.length}`, t("share.reading", { list: reading.join("\n") })));

    // No sharing switch here: drawing the connection on the map is what
    // turns it on, so a second control that could disagree with the picture
    // is one control too many.
    const share = shares.get(node.id);

    const addBtn = document.createElement("button");
    addBtn.className = "iconBtn";
    addBtn.title = t("rail.addFolder");
    addBtn.append(lucideIcon("plus"));
    addBtn.addEventListener("click", () => {
      if (node.kind === "local") void addLocalFolder();
      else openRemoteWay(node);
    });

    if (!managing) head.append(iconButton("terminal", t("rail.pcTerminal"), () => void activate(node.id, null, true)), addBtn);
    const cleaning = railPick?.cleanup === true && railPick.nodeId === node.id;
    if (managing) {
      // The local PC is only renamed: its address is this PC, and it cannot leave.
      head.append(iconButton("pencil", t("rail.renamePc"), () => openRenameDialog({ kind: "pc", node })));
      if (node.kind === "ssh") {
        head.append(
          iconButton("arrowLeftRight", t("rail.editConnection"), () => openRenameDialog({ kind: "address", node })),
          iconButton("x", t("rail.removeMachine"), () => void removeMachine(node)),
        );
      }
    } else if (node.repos.length > 0) {
      const clean = document.createElement("button");
      clean.className = "iconBtn" + (cleaning ? " cleaning" : "");
      clean.title = t("rail.cleanFolders");
      clean.append(lucideIcon("minus"));
      clean.addEventListener("click", () => (cleaning ? dropPick() : startCleanup(node)));
      head.append(clean);
    }
    // A machine goes with its last folder; one that never got a folder --
    // its agent was missing, the picker was closed -- needs a way out.
    if (!managing && node.kind === "ssh" && node.repos.length === 0) {
      head.append(iconButton("x", t("rail.removeMachine"), () => void removeMachine(node)));
    }
    // Down, or with panes waiting for it: one click brings it back, without hunting row by row.
    if (!managing && (pc === "failed" || idlePanes(node).length > 0)) {
      const again = document.createElement("button");
      again.type = "button";
      again.className = "reconnectBtn";
      again.setAttribute("aria-label", t("rail.reconnectPc"));
      again.append(lucideIcon("rotateCw"));
      attachHover(again, () => t("rail.reconnectPcHint"));
      again.addEventListener("click", () => reconnectPc(node));
      head.append(again);
    }
    // The head's right-click: what its buttons do, and what only managing showed.
    head.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      void pcMenu(node, pc);
    });
    group.append(head);
    if (managing && node.kind === "ssh") {
      const auto = document.createElement("label");
      auto.className = "autoConnect";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = node.autoConnect !== false;
      box.addEventListener("change", async () => {
        nodes = await cockpit.setAutoConnect(node.id, box.checked);
        renderRail();
      });
      auto.append(box, t("rail.autoConnect"));
      attachHover(auto, () => t("rail.autoConnectHint"));
      group.append(auto);
    }

    // Not on Windows: Git Bash has no tmux and none is installed there, so the warning would only nag.
    if (node.kind === "ssh" && !node.useTmux && !node.windows) {
      const warn = document.createElement("div");
      warn.className = "warn";
      warn.textContent = t("rail.noTmux");
      const first = node.repos[0];
      if (first) {
        const install = document.createElement("button");
        install.type = "button";
        install.textContent = t("install.tmux");
        install.addEventListener("click", () => void installFor(sessionKey(node.id, first.id), "tmux"));
        warn.append(" ", install);
      }
      group.append(warn);
    }
    // tmux before 2.4 (RHEL 7's 1.8): its sessions open, without the scrollbar (attachTmuxBar).
    if (node.kind === "ssh" && node.useTmux && !tmuxAtLeast(node.tmuxVersion, 2, 4)) {
      const warn = document.createElement("div");
      warn.className = "warn";
      warn.textContent = t("rail.oldTmux", { version: node.tmuxVersion ?? "" });
      group.append(warn);
    }

    const outage = share?.outage;
    if (outage) {
      const down = document.createElement("button");
      down.type = "button";
      down.className = "warn shareDown";
      down.textContent = [
        t("share.reconnecting"),
        ...(outage.attempts > 0 ? [t("share.failedTimes", { attempts: outage.attempts })] : []),
        ...(outage.reason ? [reasonText(outage.reason)] : []),
      ].join(" · ");
      down.title = t("share.retryNow");
      down.addEventListener("click", () => cockpit.retryShare(node.id));
      group.append(down);
    }

    // A worktree goes under its project (repoRow); one whose project is gone stands alone.
    const underProject = (repo: RepoConfig) => repo.worktree !== undefined && node.repos.some((each) => each.id === repo.worktree!.of);
    if (!folded) for (const repo of node.repos) if (!underProject(repo) && !pinned.includes(pinKey(node.id, repo.id))) repoRow(group, node, repo);
    if (railPick?.nodeId === node.id) group.append(pickBar(railPick.cleanup, railPick.ids.size));

    if (node.repos.length === 0) {
      const empty = document.createElement("div");
      empty.className = "warn";
      empty.style.color = "var(--muted)";
      empty.textContent = t("rail.noFolders");
      group.append(empty);
    }

    if (share?.enabled && share.error && share.command) group.append(sharePanel(share));
    rail.append(group);
  }
  holdRailAnchor();
  showRailMoved(railWas);
  updateWorkflowBadge();
  workflowMap.refresh();
  paintLamps();
  remotesChanged();
}

function sharePanel(share: ShareStatus): HTMLElement {
  const box = document.createElement("div");
  box.className = "shareBox";
  // Only when it went wrong. The registration is run on the node for the
  // operator, so on the happy path this line is an implementation detail they
  // never act on -- and it carries the bearer token in the clear, which is not
  // something to leave sitting on screen for a step nobody has to take.
  // One short line, not the error and the command (with its token) spread over the rail: what went wrong is in its
  // hover, and a click copies the command for the rare hand that runs it. Lepons tries again before each session.
  const failed = document.createElement("button");
  failed.type = "button";
  failed.className = "shareHint";
  failed.style.color = "var(--stop)";
  failed.textContent = t("share.registerFailed");
  failed.setAttribute("aria-description", share.error ?? "");
  attachHover(failed, () => `${share.error ?? ""}\n\n${t("share.registerFailedHint")}`);
  failed.addEventListener("click", () => {
    void navigator.clipboard.writeText(share.command ?? "");
    failed.textContent = t("share.copied");
  });
  box.append(failed);
  return box;
}

function mapNodeLabel(id: string): string {
  return shareMap?.nodes.find((node) => node.id === id)?.label ?? id;
}

function shareBadge(text: string, hover: string): HTMLElement {
  const badge = document.createElement("span");
  badge.className = "shareBadge";
  badge.textContent = text;
  attachHover(badge, () => hover);
  return badge;
}

// --- terminals ----------------------------------------------------------

/** A mouse event's own fields, to re-send it with one key changed. */
function pick(event: MouseEvent): MouseEventInit {
  const { bubbles, cancelable, composed, detail, view, screenX, screenY, clientX, clientY,
    ctrlKey, shiftKey, altKey, metaKey, button, buttons, relatedTarget } = event;
  return { bubbles, cancelable, composed, detail, view, screenX, screenY, clientX, clientY,
    ctrlKey, shiftKey, altKey, metaKey, button, buttons, relatedTarget };
}

/**
 * Where a terminal waits while no pane shows it: on <body>, off-screen.
 * An element with no parent at all cannot receive layout, and xterm's own
 * measurements misbehave inside a display:none subtree.
 */
function park(element: HTMLElement): void {
  element.style.position = "absolute";
  element.style.left = "-9999px";
  element.style.top = "0";
  document.body.append(element);
}

/**
 * A remote session in tmux keeps its scrollback in tmux, so xterm has none and draws no scrollbar: this one is drawn
 * here from where tmux says its view is (main's tmuxScroll; geometry in tmux-bar.ts). Read every few seconds while the
 * pane shows and just after a wheel over it; dragging the thumb or clicking the track moves tmux's view there.
 */
const tmuxBars = new Map<string, { element: HTMLElement; bar: HTMLElement; thumb: HTMLElement; view?: TmuxView; busy: boolean; dragging: boolean; wheel?: ReturnType<typeof setTimeout> }>();

function attachTmuxBar(key: string, element: HTMLElement): void {
  const found = findByKey(key);
  if (!found || found.node.kind !== "ssh" || !found.node.useTmux) return;
  // No position set here: park() keeps a hidden terminal absolute and off-screen, and renderPanes() makes a shown one
  // relative (the bar's anchor). Setting it here put a parked terminal back into the body's flex row, squeezing the app.
  element.classList.add("tmuxPane");
  const bar = document.createElement("div");
  bar.className = "tmuxBar";
  bar.hidden = true;
  const thumb = document.createElement("i");
  bar.append(thumb);
  element.append(bar);
  const entry: { element: HTMLElement; bar: HTMLElement; thumb: HTMLElement; view?: TmuxView; busy: boolean; dragging: boolean; wheel?: ReturnType<typeof setTimeout> } = { element, bar, thumb, busy: false, dragging: false };
  tmuxBars.set(key, entry);
  element.addEventListener("wheel", (event) => {
    // Up is into copy mode, most likely: typing straight after must not wait for the read below to know it.
    if (event.deltaY < 0 && entry.view) entry.view.inMode = true;
    clearTimeout(entry.wheel);
    entry.wheel = setTimeout(() => void readTmux(key), 250);
  }, { passive: true });
  thumb.addEventListener("pointerdown", (down) => {
    const view = entry.view;
    if (!view || down.button !== 0) return;
    down.preventDefault();
    down.stopPropagation();
    thumb.setPointerCapture(down.pointerId);
    entry.dragging = true;
    const track = element.clientHeight;
    const height = thumb.offsetHeight;
    const startTop = Number.parseFloat(thumb.style.top) || 0;
    let sentAt = 0;
    let pending: number | undefined;
    const move = (event: PointerEvent) => {
      const top = Math.max(0, Math.min(track - height, startTop + event.clientY - down.clientY));
      thumb.style.top = `${top}px`;
      pending = positionAt(top, view, track, height);
      // One move to tmux at a time, a few a second: each is a command over SSH.
      if (Date.now() - sentAt > 120) {
        sentAt = Date.now();
        void readTmux(key, pending);
        pending = undefined;
      }
    };
    const up = () => {
      thumb.removeEventListener("pointermove", move);
      thumb.removeEventListener("pointerup", up);
      thumb.removeEventListener("pointercancel", up);
      entry.dragging = false;
      void readTmux(key, pending);
    };
    thumb.addEventListener("pointermove", move);
    thumb.addEventListener("pointerup", up);
    thumb.addEventListener("pointercancel", up);
  });
  // A click on the track, off the thumb: the view centred there.
  bar.addEventListener("pointerdown", (event) => {
    const view = entry.view;
    if (event.target !== bar || !view || event.button !== 0) return;
    event.preventDefault();
    const track = element.clientHeight;
    const height = thumb.offsetHeight;
    void readTmux(key, positionAt(event.clientY - bar.getBoundingClientRect().top - height / 2, view, track, height));
  });
}

function drawTmuxBar(key: string, entry: { element: HTMLElement; bar: HTMLElement; thumb: HTMLElement; view?: TmuxView }): void {
  const node = findByKey(key)?.node;
  // A reconnect can learn a new version; before 2.4 there is no `send -X`, but chat still needs copy-mode reads.
  const place = node?.kind === "ssh" && tmuxAtLeast(node.tmuxVersion, 2, 4) && entry.view && thumbOf(entry.view, entry.element.clientHeight);
  entry.bar.hidden = !place;
  if (!place) return;
  entry.thumb.style.top = `${place.top}px`;
  entry.thumb.style.height = `${place.height}px`;
}

/** Where tmux's view is (after moving it to `to` lines above the bottom, or to `find`'s next match), drawn on the pane's bar. */
/** This read's view: undefined when none came (busy, unreachable), the bar keeping its last. */
async function readTmux(key: string, to?: number, find?: { text: string; up: boolean }): Promise<TmuxView | undefined> {
  const entry = tmuxBars.get(key);
  // Not while the session is down: with no pane connection to ride, each read was an SSH connection of its own, every 3 s.
  if (!entry || states.get(key)?.kind !== "ready" || (entry.busy && to === undefined && !find)) return;
  entry.busy = true;
  try {
    const view = await cockpit.tmuxScroll(key, to, find);
    if (!view) return;
    entry.view = view;
    if (!entry.dragging) drawTmuxBar(key, entry);
    return view;
  } catch {
    // Unreachable for now: the bar keeps what it had.
  } finally {
    entry.busy = false;
  }
}

setInterval(() => {
  if (document.hidden || terminalPanel.hidden !== false) return;
  for (const key of workspace.visibleSessions()) if (tmuxBars.has(key)) void readTmux(key);
}, 3000);

/**
 * Sessions showing their terminal for now, though 설정 → 화면 says chat: a question card's free-text option, or "터미널에서
 * 답해 주세요", sent the person there to answer. Never saved. `menuSeen`: a menu was on its screen since; `typedAt`: the
 * person's last key there (not a terminal's own report), from arriving on; `sentAt`: their last Enter there. The chat comes back as leaveTerminal says (backToChat), or
 * by the bar's "대화로 돌아가기".
 */
const answeringInTerminal = new Map<string, { menuSeen: boolean; typedAt: number; sentAt?: number; screen?: TakenScreen }>();
/**
 * A pane there for a "/" command that takes the CLI's screen (takeScreen): the screen's last line before it was sent
 * (the prompt's footer), whether the screen has shown another since, and when it went.
 */
type TakenScreen = { bottom: string; changed: boolean; at: number };

/** Answered in the terminal (leaveTerminal, on the screen as last read): the pane shows the chat again. */
function backToChat(key: string): void {
  const held = answeringInTerminal.get(key);
  if (!held) return;
  const menuNow = asksNow(key);
  if (menuNow) held.menuSeen = true;
  // A screen-taking command: back once its dialog has closed and the prompt is there again (leaveTakenScreen).
  if (held.screen) {
    const entry = terminals.get(key);
    const bottom = entry ? bottomLine(screenLines(entry.term)) : held.screen.bottom;
    const back = promptBack(bottom, held.screen.bottom);
    const now = Date.now();
    if (!back && now - held.screen.at >= TAKEN_SETTLE_MS) held.screen.changed = true;
    if (!leaveTakenScreen({ menuNow, quietMs: now - held.typedAt, changed: held.screen.changed, promptBack: back })) return;
    answeringInTerminal.delete(key);
    renderPanesFollowingFocus();
    chatViews.get(key)?.focus();
    return;
  }
  const activity = activityOf(key);
  const working = sessionStatus(states.get(key), activity) === "working";
  if (!leaveTerminal({ menuNow, menuSeen: held.menuSeen, working, workSince: activity.workSince, sentAt: held.sentAt, quietMs: Date.now() - held.typedAt })) return;
  answeringInTerminal.delete(key);
  renderPanesFollowingFocus();
}

/** Whether the screen's last line now is the prompt's (promptBack), `before` its footer read as the command went. */
function promptOnScreen(key: string, before: string): boolean {
  const entry = terminals.get(key);
  return !entry || promptBack(bottomLine(screenLines(entry.term)), before);
}

/** Sessions "대화로 돌아가기" brought back over a panel that would not close (closePanelStep "giveUp"), with the footer to look for. */
const panelsLeftOpen = new Map<string, string>();
/** Such a session, its prompt still not on screen: the chat shows it cannot send, so no line goes into the panel. Read live at each ask. */
function panelLeftOpen(key: string): boolean {
  const before = panelsLeftOpen.get(key);
  if (before === undefined) return false;
  if (!promptOnScreen(key, before)) return true;
  panelsLeftOpen.delete(key);
  return false;
}

/** Keys whose "대화로 돌아가기" is closing a panel now: a second press sends no more Escs. */
const closingPanels = new Set<string>();
/**
 * The bar's "대화로 돌아가기". A screen-taking command's panel still open (no prompt on screen) is closed first with Esc
 * (closePanelStep), the pane on its terminal meanwhile so nothing the chat holds goes before the prompt shows. Its hold
 * gone or another meanwhile (backToChat brought it back, another command took the screen): that one's, left alone.
 */
async function leaveForChat(key: string): Promise<void> {
  const held = answeringInTerminal.get(key);
  if (!held || closingPanels.has(key)) return;
  const before = held.screen?.bottom;
  if (before !== undefined) {
    closingPanels.add(key);
    try {
      let state = panelClose(Date.now());
      for (;;) {
        const entry = terminals.get(key);
        const screen = entry ? screenLines(entry.term).join("\n") : "";
        // A menu read now (its read may bring the chat back itself: backToChat), or a hook's question or permission.
        const asking = menuOnScreen(key) || hookList.some((card) => card.session === key);
        if (answeringInTerminal.get(key) !== held) return;
        const { step, next } = closePanelStep(state, { screen, prompt: promptOnScreen(key, before), asking }, Date.now());
        state = next;
        if (step === "giveUp") panelsLeftOpen.set(key, before);
        if (step === "back" || step === "giveUp") break;
        if (step === "escape") typeInto(key, "\x1b");
        await new Promise((done) => setTimeout(done, PANEL_LOOK_MS));
        if (answeringInTerminal.get(key) !== held) return;
      }
    } finally {
      closingPanels.delete(key);
    }
  }
  answeringInTerminal.delete(key);
  // The keyboard to the chat only while its pane is the one in use: not taken from another pane or tab moved to meanwhile.
  renderPanesFollowingFocus();
  if (activeKey === key) chatViews.get(key)?.focus();
}
/** Each session's chat, kept as its terminal is: a pane redraw moves it, never rebuilds it. */
const chatViews = new Map<string, ChatView>();
/** Sessions a chat's question card is typing into now (answerCard). */
const cardKeys = new Set<string>();
/** Claude's hooks waiting on the person (main sends the whole list on each change), a question set's step per request, and when each screen dialog was last seen. */
let hookList: HookCard[] = [];
/** Per session: the screen card id of a dialog whose hook card was answered (hidden until the screen reads differently). */
const hookAnswered = new Map<string, string>();
/** Per session: the menu the last AI had up when the pane moved to another (continueWith). */
const leftMenus = new Map<string, string>();
const hookSteps = new Map<string, AskStep>();
const hookReleased = new Set<string>();
/** Hook requests main says went with an answer lately, the phone's too (newest last). */
let hooksAnswered = new Set<string>();
/** Held questions rung for (newAsks), by id, with their session: the rail's mark goes with them. */
const hooksRung = new Map<string, string>();
const hookTracks = new Map<string, { seen: boolean; goneAt?: number }>();
/** The open ask_you cards of the bots (a proposal's card is drawn by the helper's own view), and the one a chat shows first. */
type DecisionItem = Extract<FeedItem, { kind: "decision" }>;
let decisionList: DecisionItem[] = [];
const decisionOf = (session: string): DecisionItem | undefined =>
  decisionList.find((item) => botsByKey.get(session)?.id === item.botId);
const decisionsChanged = (items: FeedItem[]): void => {
  const sessions = () => [...chatViews.keys()].map((session) => [session, decisionOf(session)?.id] as const);
  const before = new Map(sessions());
  decisionList = items.filter((item): item is DecisionItem => item.kind === "decision" && !item.done && !item.proposal);
  for (const [session, id] of sessions()) if (before.get(session) !== id) chatViews.get(session)?.showAsk();
};
cockpit.onBotFeedChanged(decisionsChanged);
void cockpit.botFeed().then(decisionsChanged, () => undefined);
cockpit.onHookCards((list, answered) => {
  const firsts = (cards: HookCard[]) => new Map(cards.map((card) => [card.session, card.id] as const).reverse());
  const before = firsts(hookList);
  hooksAnswered = new Set(answered);
  // One the phone answered: its dialog still drawn is not a new question, as after an answer given here.
  for (const hook of hookList) {
    const seen = sessionMeta.get(hook.session)?.card?.id;
    if (hooksAnswered.has(hook.id) && !list.some((one) => one.id === hook.id) && seen !== undefined && !hookAnswered.has(hook.session)) hookAnswered.set(hook.session, seen);
  }
  // A question held, seen or not: the terminal draws none, so the rail mark, the map's waiting and the desktop notice
  // a terminal's question would give come from here, once per card.
  const rung = newAsks(hookList, list);
  for (const card of rung) hooksRung.set(card.id, card.session);
  for (const [id, session] of hooksRung) {
    if (list.some((card) => card.id === id)) continue;
    hooksRung.delete(id);
    const activity = activityOf(session);
    if (activity.menu === undefined && !list.some((card) => card.session === session)) activity.waiting = false;
  }
  hookList = list;
  for (const session of new Set(rung.map((card) => card.session))) {
    activityOf(session).waiting = true;
    turnEnded(session);
  }
  if (rung.length === 0) renderRail();
  const after = firsts(list);
  for (const [session, id] of after) if (before.get(session) !== id) chatViews.get(session)?.showAsk();
  for (const session of before.keys()) if (!after.has(session)) chatViews.get(session)?.showAsk();
  const ids = new Set(list.map((card) => card.id));
  for (const id of [...hookSteps.keys(), ...hookTracks.keys(), ...hookReleased]) if (!ids.has(id)) { hookSteps.delete(id); hookTracks.delete(id); hookReleased.delete(id); }
});

/** A session whose record reads as a conversation: Claude, Codex (chatAgent). Not a plain terminal, nor OpenCode, Grok, Antigravity or Cursor. */
function chatCapable(key: string): boolean {
  const found = findByKey(key);
  if (!found || found.terminal) return false;
  const executor = sessionExecutors.get(key) ?? found.node.agent;
  return executor !== "shell" && chatAgent(executor);
}

/** Sessions moving to another AI or model (continueWith, useCodexModel): the chat shows the new one from the pick on. */
const switching = new Map<string, Switch>();

function showsChat(key: string): boolean {
  // Moving to another account restarts the session too: its chat stays up meanwhile, not the old screen's limit line.
  return chatCapable(key) && (states.get(key)?.kind === "ready" || lostChats.has(key) || switching.has(key) || accountMoves.has(key)) && chatViewOn(localStorage.getItem("chatView")) && !answeringInTerminal.has(key);
}

/**
 * Chats whose session the network cut off: they stay on screen (under a "연결이 끊겼어요" line) rather than giving way
 * to the terminal's last screen, and their session is opened again by itself (keepReconnecting) until it is back.
 */
const lostChats = new Set<string>();
const reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** Tries made since the chat was cut off: kept until it is really back, so the session's own state on the way does not start them over. */
const reconnectTries = new Map<string, number>();
/** A lost chat whose tries stopped for a reason the network did not give (a key refused, the AI gone): that reason, shown with 다시 연결. */
const lostWhy = new Map<string, string>();
/** Whether a cut-off chat's session is to be read: not while it is down (each read would try SSH); only the tries touch the network. */
const chatDown = (key: string) => lostChats.has(key) && states.get(key)?.kind !== "ready";
/** A chat back up: what kept it as lost goes. */
function chatBack(key: string): void {
  lostChats.delete(key);
  lostWhy.delete(key);
  reconnectTries.delete(key);
}
/**
 * Its session opened again, sooner first (3 s, 10 s, 30 s, then every minute), while its chat is on screen and still cut
 * off. A pane not on screen when the time comes waits: the 2.5 s round starts the tries again once it shows (resumeLost).
 */
function keepReconnecting(key: string, now = false): void {
  if (reconnectTimers.has(key) || lostWhy.has(key)) return;
  const tries = reconnectTries.get(key) ?? 0;
  reconnectTimers.set(key, setTimeout(() => void (async () => {
    reconnectTimers.delete(key);
    const found = findByKey(key);
    const executor = sessionExecutors.get(key);
    const state = states.get(key);
    if (!found || !executor || !lostChats.has(key) || state?.kind !== "closed" || !workspace.visibleSessions().has(key)) return;
    reconnectTries.set(key, tries + 1);
    states.set(key, { kind: "connecting" });
    // Opened again: a restart still waited for is asked afresh by main once it is back (healCutOff).
    healing.delete(key);
    if (mcpRestart.get(key) === "heal") mcpRestart.delete(key);
    renderRail();
    const view = terminalFor(key);
    // An open, not a restart: tmux's session (and the AI in it) is attached again, not ended.
    const opened = await cockpit.openSession(found.node.id, found.repo.id, view.term.cols, view.term.rows, executor, true, bypassChosen(), undefined, undefined, found.bot);
    states.set(key, opened);
    if (opened.kind === "ready") chatBack(key);
    // Not the network: tried again it would fail the same way. Its reason shows, with a button to try once more.
    else if (opened.kind === "closed" && !cutOff(opened)) lostWhy.set(key, reasonText(opened.reason));
    renderPanesFollowingFocus();
    renderRail();
    // (Not afterOpen's notes: they sit over the chat's own line, which says the reason and has the button.)
    if (opened.kind === "closed" && cutOff(opened)) keepReconnecting(key);
  })(), now ? 0 : [3000, 10_000, 30_000][tries] ?? 60_000));
}
/** The lost chats on screen with no try on its way (their pane was hidden when it came): tried again. */
function resumeLost(): void {
  for (const key of lostChats) if (chatDown(key) && workspace.visibleSessions().has(key)) keepReconnecting(key);
}

/**
 * renderPanes after a chat came or went on its own (the session came up, the setting changed): when the keys were in
 * the focused pane, they follow into what it shows now -- a terminal gone inert under a chat takes none.
 */
function renderPanesFollowingFocus(): void {
  const shell = terminalPanel.querySelector(`.paneLeaf[data-pane-id="${CSS.escape(workspace.focused)}"]`);
  const inside = document.activeElement === document.body || (shell?.contains(document.activeElement) ?? false);
  renderPanes();
  if (inside) focusPane(workspace.focused);
}

/**
 * A path a session printed (its terminal's or its chat's Ctrl+click), or one a program marked up as a file:// link: a
 * file opens in a tab of its pane's column, on the session's PC; a folder is shown in the rail's tree.
 * Relative to the session's folder.
 */
function openPrinted(key: string, event: MouseEvent, printed: string, folder?: boolean): void {
  const found = findByKey(key);
  if (!found) return;
  const path = resolvePath(found.repo.path, found.node.home, printed);
  // A share or device path on this PC is plain text: even a look at it connects out (localPath; main holds to it too).
  if (found.node.kind === "local" && !localPath(path, navigator.platform.startsWith("Win"))) return;
  // Checked first, so a path that is not there says so, with the full path it looked at. What a web tab shows (an
  // image too, past the cap) and an Office file's card (it reads nothing) open at any size; only what the overlay
  // reads keeps the preview cap.
  const anySize = folder !== true && (webTabKinds.has(fileKind(path)) || ["image", "office"].includes(fileKind(path)));
  void cockpit.locateFile(found.node.id, path, found.repo.path, folder, anySize).then((located) => {
    if (!located.ok) return showTipAt(located.error, event);
    if (!located.folder) {
      const owner = workspace.leaves().find((leaf) => leaf.tabs.some((tab) => tab.kind === "session" && tab.key === key));
      if (owner) workspace.focus(owner.id);
      return openFileInPane(found.node, located.path, located.path.slice(located.path.lastIndexOf("/") + 1), found.repo);
    }
    if (revealFolder(found.node, found.repo, located.path) ||
        found.node.repos.some((repo) => repo !== found.repo && revealFolder(found.node, repo, located.path))) return;
    showTipAt(t("files.folderOutside", { path: located.path }), event);
  });
}

/**
 * An address a session printed (its terminal's or its chat's), opened from its PC: a dev address in a pane's
 * browser tab, any other in the outside browser; Shift held, the other way round.
 */
function openPrintedUrl(key: string, event: MouseEvent, text: string, inPane = isDevAddress(text) === !event.shiftKey): void {
  const found = findByKey(key);
  if (!found) return;
  // Claude Code marks the files it names up as file:// links (OSC 8), and tmux passes them on: a remote pane's
  // file is that PC's, not this one's, so it goes the way a printed path does, not to a browser here.
  const file = fileLinkPath(text);
  if (file !== undefined) return openPrinted(key, event, file);
  if (inPane) {
    // A pane tab takes only http(s): anything else (a file: link that will not decode) would be a dead tab.
    if (!/^https?:\/\//i.test(text)) return showTipAt(t("link.bad"), event);
    return void openWebTab(projectOf(key), withoutCredentials(text));
  }
  void cockpit.openLink(found.node.id, text).then((problem) => {
    if (problem) return showTipAt(problem, event);
    const local = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:(\d+))?/i.exec(text);
    if (found.node.kind !== "ssh" || !local) return;
    const port = Number(local[3] ?? (/^https:/i.test(text) ? 443 : 80));
    const ports = sessionForwards.get(key) ?? new Set<number>();
    sessionForwards.set(key, ports.add(port));
    renderPanes();
  });
}

/** Says over the pane which files went back (or came again) and which were left and why, with the way to take it back. */
function tellUndone(key: string, result: FileUndoResult, what: "undo" | "redo"): void {
  const shut: NoteAction = [t("common.close"), () => dropHeld(key, note)];
  const note: { text: string; actions: NoteAction[] } = { text: "", actions: [shut] };
  if (!result.ok) note.text = t(`undo.${result.reason}`);
  else {
    const { id, done, left } = result;
    const lines = [t(what === "undo" ? "undo.done" : "undo.redone", { n: done.length })];
    for (const why of ["person", "outside", "unknown", "failed"] as const) {
      const paths = left.filter((one) => one.why === why).map((one) => one.path);
      if (paths.length > 0) lines.push(t(`undo.left.${why}`, { n: paths.length, files: paths.slice(0, 5).join(", ") + (paths.length > 5 ? " …" : "") }));
    }
    note.text = lines.join("\n");
    if (what === "undo" && id !== undefined && done.length > 0) note.actions.unshift([t("undo.takeBack"), () => {
      // The note stays up while the AI goes on: not under its hands.
      if (sessionStatus(states.get(key), activityOf(key)) === "working") return showToast(t("chat.rewindAfterWork"));
      dropHeld(key, note);
      redoFiles(key, id);
    }]);
  }
  // The restart after it may have said that the PC could not be reached: said still, with its button.
  const other = what === "undo" ? sessionNotes.get(key) : undefined;
  if (other) {
    note.text += `\n${other.text}`;
    note.actions.unshift(...other.actions);
  }
  sessionNotes.set(key, note);
  renderPanesFollowingFocus();
}
function redoFiles(key: string, id: string): void {
  const found = findByKey(key);
  if (found) void cockpit.redoFiles(found.node.id, found.repo.id, id).catch(() => ({ ok: false, reason: "failed" }) as const).then((result) => tellUndone(key, result, "redo"));
}

/** The question a session has up, as a card: Claude's hook, its screen's, or an old CLI's decision. */
function sessionCard(key: string): ChatCard | undefined {
  const hook = hookList.find((card) => card.session === key);
  const decision = decisionOf(key);
  return hook ? hookChatCard(hook, hookSteps.get(hook.id), botOfKey(key) !== undefined) : screenCardShown(sessionMeta.get(key)?.card, hookAnswered.get(key)) ?? (decision && decisionChatCard(decision));
}

/** Files attached in a chat's composer: each one's name, and its path as the session's terminal takes it (typedPaths). */
const attachedItems = (paths: string[], cmd: boolean) => paths.map((path) => ({ name: path.slice(path.replace(/\\/g, "/").lastIndexOf("/") + 1), text: typedPaths([path], cmd) }));

/** Whether a session's AI takes a line now: up, its AI there, no panel of its own left open over the prompt. */
const takesTyping = (key: string): boolean => states.get(key)?.kind === "ready" && !activityOf(key).agentGone && !panelLeftOpen(key);

function chatFor(key: string): ChatView {
  const existing = chatViews.get(key);
  if (existing) return existing;
  // A bot's own members put on with their getters (a spread would read them once, now).
  const chat = createChatView(Object.defineProperties<ChatViewDeps>({
    read: async (before) => {
      const found = findByKey(key);
      if (!found) return { ok: false, reason: "no_transcript" };
      // Moving to another AI: none read until it is up, main reading the last one's record till then (readAfterSwitch).
      const move = switching.get(key);
      if (move && !move.up) return { ok: false, reason: "no_transcript", why: "starting" };
      const read = await cockpit.sessionWorkflow(found.node.id, found.repo.id, found.bot, true, before);
      if (!move) return read;
      const after = readAfterSwitch(move, read, Date.now());
      if (after.done && switching.get(key) === move) switching.delete(key);
      return after.read;
    },
    agent: () => {
      const executor = sessionExecutors.get(key) ?? findByKey(key)?.node.agent;
      return isAgentKind(executor) ? executor : undefined;
    },
    installed: async () => {
      const found = findByKey(key);
      // A bot's session keeps its own AI.
      if (!found || found.bot !== undefined) return [];
      // Asked again past half a minute: an AI installed by hand meanwhile shows the next time the menu opens.
      return (await agentReportOf(found.node.id, 30_000)).filter((account) => account.version !== undefined && !account.unknown).map((account) => account.kind);
    },
    continueWith: (kind) => {
      const found = findByKey(key);
      if (found && found.bot === undefined) void continueWith(found.node.id, found.repo.id, kind);
    },
    accounts: () => accountChoices(key),
    switchAccount: (id) => switchAccount(key, id),
    unpin: () => (unpinnable(key) ? { label: t("accounts.unpin"), run: () => unpinAccount(key) } : undefined),
    claudeTalk: async () => {
      const found = findByKey(key);
      if (!found || found.bot !== undefined) return false;
      return ((await cockpit.pastConversations(found.node.id, found.repo.id).catch(() => null)) ?? []).some((past) => past.agent === "claude");
    },
    claudeHandoff: async () => {
      const found = findByKey(key);
      return found && found.bot === undefined ? (await cockpit.handoffText(found.node.id, found.repo.id, undefined, "claude")).text : undefined;
    },
    codexModels: async () => {
      const found = findByKey(key);
      return found && found.bot === undefined ? cockpit.codexModels(found.node.id).catch(() => undefined) : undefined;
    },
    useCodexModel: (slug) => {
      const found = findByKey(key);
      if (found && found.bot === undefined) void continueWith(found.node.id, found.repo.id, "codex", slug);
    },
    readScreen: () => menuOnScreen(key),
    screen: () => {
      const entry = terminals.get(key);
      return entry ? screenLines(entry.term).join("\n") : "";
    },
    typing: () => typingHere(key),
    // From the session's PC, only as chatImagePath allows (checked here, and again in main): a drive path or one
    // inside the session's folder; never a `\\host` path, which would connect to that host.
    photo: async (name) => {
      const found = findByKey(key);
      return found ? cockpit.chatPhoto(found.node.id, found.repo.id, found.bot, name) : undefined;
    },
    image: async (path) => {
      const found = findByKey(key);
      if (!found || chatImagePath(path, found.repo.path, found.node.kind === "local" ? navigator.platform.startsWith("Win") : false) === undefined) return undefined;
      const result = await cockpit.chatImage(found.node.id, found.repo.id, path);
      return result.ok ? `data:${imageMime(path)};base64,${result.base64}` : undefined;
    },
    send: (text, typing) => sendFromChat(key, text, typing),
    stop: () => stopFromChat(key),
    prompt: () => {
      const entry = terminals.get(key);
      return entry ? promptWords(typedRows(entry.term)) : undefined;
    },
    phoneLines: () => phoneLines.get(key) ?? [],
    // Claude Code: with words in its prompt and nothing at work, the first Ctrl+C clears them (a second would exit). Not
    // within KEYS_QUIET_MS of the person's own key there: a remote screen lags it, and their own Ctrl+C or words may
    // not show yet.
    clearPrompt: (still) => keyFromChat(key, "\x03", (working) => !working && keysQuiet(keyAt.get(key), Date.now()) && still()),
    // Claude Code's "send now" (v2.1.275+): "Ctrl+X Ctrl+S works in any terminal". Never while the person types there.
    sendNow: () => keyFromChat(key, "\x18\x13", (working) => working && !typingHere(key)),
    commands: async (kind, own) => {
      const found = findByKey(key);
      return found ? cockpit.chatCommands(found.node.id, found.repo.id, kind, own) : [];
    },
    // As the rail's tree lists a folder (browse), on the session's PC.
    folder: async (relative) => {
      const found = findByKey(key);
      if (!found) return [];
      const listing = await cockpit.browse(found.node, relative ? `${found.repo.path.replace(/[\\/]+$/, "")}/${relative}` : found.repo.path);
      return listing.ok ? listing.entries.map((entry) => ({ name: entry.name, directory: entry.isDirectory })) : [];
    },
    // As a drop on the terminal types them (terminalFor's typeFiles).
    attach: async (paths) => {
      const found = findByKey(key);
      if (!found) return { ok: false, error: t("chat.cannotType") };
      if (found.node.kind === "local") return { ok: true, items: attachedItems(paths, navigator.platform.startsWith("Win")) };
      const result = await cockpit.dropFiles(found.node.id, paths);
      return result.ok ? { ok: true, items: attachedItems(result.paths, false) } : result;
    },
    // As the terminal's paste of a copied picture for another PC (pasteImage), and for this one too: the chat has no Alt+V.
    picture: async (bytes, type) => {
      const found = findByKey(key);
      if (!found) return { ok: false, error: t("chat.cannotType") };
      const result = await cockpit.pasteImage(found.node.id, bytes, type);
      return result.ok ? { ok: true, items: attachedItems([result.path], found.node.kind === "local" && navigator.platform.startsWith("Win")) } : result;
    },
    copiedFile: () => cockpit.clipboardFile(),
    canType: () => takesTyping(key),
    lost: () => {
      if (!chatDown(key)) return undefined;
      const why = lostWhy.get(key);
      return why === undefined ? { text: t("chat.connectionLost") } : {
        text: t("chat.lostStopped", { reason: why }),
        retry: () => {
          lostWhy.delete(key);
          reconnectTries.delete(key);
          keepReconnecting(key, true);
          chatViews.get(key)?.showAsk();
        },
      };
    },
    // As the terminal's drop takes it: the file tree's drag out, and a folder dragged off the rail, are the app's own.
    appDrag: () => draggingOut || railDrag !== undefined,
    mood: () => sessionStatus(states.get(key), activityOf(key)),
    ask: () => sessionCard(key),
    // A key at a time, each on the screen read right then (not at the last quiet moment), as answerCard says; one
    // card's keys at a time per session, and none while the phone's answers are being typed there.
    answer: async (card, action) => {
      // A hook card pressed after main let its hook go (hook-holds.ts): Claude asks it in the terminal now, where the same question takes it by keys.
      const [held, heldId] = card.kind === "hook" ? (JSON.parse(card.id) as unknown[]) : [];
      if (held === "hook" && !hookList.some((hook) => hook.id === heldId)) {
        // Answered already (the phone, or a press here a moment ago): nothing to send, here or in the terminal.
        if (hooksAnswered.has(heldId as string)) return { note: t("chat.ask.answered") };
        const instead = await screenInstead(card, action, () => (capturePreview(key), sessionMeta.get(key)?.card), (ms) => new Promise((done) => setTimeout(done, ms)));
        if (instead) [card, action] = instead;
      }
      if (card.kind === "hook") {
        const [tag, id] = JSON.parse(card.id) as unknown[];
        if (tag === "decision") {
          const item = decisionList.find((candidate) => candidate.id === id);
          const todo = item && decisionAction(item, action);
          if (!item) return "moved";
          if (!todo) return "stuck";
          const done = await cockpit.botFeedAnswer(item.id, decisionChoice(todo)).catch(() => ({ ok: false as const, error: "" }));
          if (done.ok) return "ok";
          // F20: "code: sentence" or a bare code. Answered elsewhere or gone: calmly let the card go.
          const failure = decisionFailure(done.error);
          if (failure.drop) {
            decisionList = decisionList.filter((candidate) => candidate.id !== item.id);
            chatViews.get(key)?.showAsk();
          }
          return failure.note ? { note: failure.note } : "moved";
        }
        const hook = hookList.find((candidate) => candidate.id === id);
        if (!hook) return "moved";
        const todo = hookAction(hook, hookSteps.get(hook.id), action);
        if (!todo) return "stuck";
        if ("answer" in todo) {
          // Its dialog stays on the screen until the next read: that card is the one just answered, not a new one.
          // Set before the answer goes: main's empty card list arrives first and would draw that dialog as a screen card.
          const seen = sessionMeta.get(key)?.card?.id;
          if (seen !== undefined) hookAnswered.set(key, seen);
          const sent = await cockpit.hookAnswer(hook.id, todo.answer).catch(() => false);
          if (!sent) {
            // Answered elsewhere first (the phone): its dialog still drawn stays hidden, as after an answer given here.
            if (hooksAnswered.has(hook.id)) return { note: t("chat.ask.answered") };
            hookAnswered.delete(key);
            return "moved";
          }
          // Answered here: the wait the terminal's dialog started is over, as the screen card's answer ends it — unless another request of this session still waits.
          if (!hookList.some((other) => other.session === key && other.id !== hook.id)) activityOf(key).waiting = false;
          renderRail();
          chatViews.get(key)?.showAsk();
          return "ok";
        }
        if ("release" in todo) {
          cockpit.hookRelease(hook.id);
          return "ok";
        }
        hookSteps.set(hook.id, todo.step);
        chatViews.get(key)?.showAsk();
        return "ok";
      }
      if (cardKeys.has(key) || answering.has(key)) return "busy";
      cardKeys.add(key);
      try {
        const result = await answerCard({
          read: () => {
            capturePreview(key);
            return sessionMeta.get(key)?.card;
          },
          press: (name) => typeInto(key, PC_KEYS[name]!),
          type: (text) => typeInto(key, text),
          wait: (ms) => new Promise((done) => setTimeout(done, ms)),
        }, card, action);
        // Answered here: the wait is over, as a phone's answer ends it.
        if (result === "ok") {
          activityOf(key).waiting = false;
          renderRail();
        }
        return result;
      } finally {
        cardKeys.delete(key);
      }
    },
    // Read as it is asked: the session may have been opened again with another AI.
    get older() {
      const executor = sessionExecutors.get(key) ?? findByKey(key)?.node.agent;
      return executor !== undefined && executor !== "shell" && agents[executor].can.transcript === "claude";
    },
    icon: (name) => lucideIcon(name as keyof typeof lucide),
    copy: (text) => cockpit.writeClipboard(text),
    // As the terminal's Ctrl+click: another PC's file in the file view, its localhost through a forward.
    openLink: (url, event) => openPrintedUrl(key, event, url),
    openPath: (printed, event, folder) => openPrinted(key, event, printed, folder),
    menu: (words, url, field, event) => {
      chatMenu = { key, words, field };
      if (url) menuLinks.set(key, { url, event });
      else menuLinks.delete(key);
      cockpit.terminalMenu(key, words !== "", { ...terminalMenuMore(key), ...(url ? { link: true } : {}) });
    },
    toTerminal: () => {
      answeringInTerminal.set(key, { menuSeen: asksNow(key), typedAt: Date.now() });
      renderPanes();
      refitVisiblePanes();
      terminals.get(key)?.term.focus();
    },
    // The prompt's footer read before the line goes in: the "/" list the paste opens under it is not the prompt.
    takeScreen: (send) => {
      const entry = terminals.get(key);
      const bottom = entry ? bottomLine(screenLines(entry.term)) : "";
      if (!send()) return false;
      const now = Date.now();
      answeringInTerminal.set(key, { menuSeen: false, typedAt: now, screen: { bottom, changed: false, at: now } });
      renderPanes();
      terminals.get(key)?.term.focus();
      return true;
    },
    // A bot's session keeps its conversations in a login of its own: not this folder's list.
    resume: (pick, record) => {
      const found = findByKey(key);
      const executor = sessionExecutors.get(key) ?? found?.node.agent;
      if (!found || found.bot !== undefined || !isAgentKind(executor)) return false;
      void pickPast(found.node.id, found.repo.id, el<HTMLDialogElement>("executorDialog"), { agent: executor, record, onPick: (id) => {
        // Moved to another AI meanwhile: the pick was the last one's.
        if ((sessionExecutors.get(key) ?? findByKey(key)?.node.agent) !== executor) return;
        // Codex's /resume is a picker: opened again on it instead, forked, as its past-list pick always is.
        if (executor === "codex") void restartPaneSession(found.node.id, found.repo.id, { executor, resume: id });
        else pick(id);
      } });
      return true;
    },
    mcp: async () => {
      const found = findByKey(key);
      const servers = found ? await cockpit.chatMcp(found.node.id, found.repo.id, key).catch(() => undefined) : undefined;
      const on = accountOn(key);
      return servers && { servers, ownHidden: on !== undefined && isLoginAccount(on.id) };
    },
    restartForMcp: () => restartForMcp(key),
    // /status: the account it runs on, its CLI's version on that PC, where it is, and the usage bar's row for that account.
    status: async () => {
      const found = findByKey(key);
      const executor = sessionExecutors.get(key) ?? found?.node.agent;
      if (!found || !isAgentKind(executor)) return undefined;
      const on = accountOn(key);
      const version = (await cockpit.agentAccounts(found.node.id).catch(() => [])).find((a) => a.kind === executor)?.version;
      // A bot on an API key has no subscription limits: none shown, never the subscription's.
      const row = botsByKey.get(key)?.model !== undefined ? undefined : usageRows.find((r) => r.agent === executor && r.account === on?.id) ?? usageRows.find((r) => r.agent === executor && r.account === undefined);
      return {
        ...(on ? { account: accountLabel(on.agent, on.id) } : {}),
        ...(version ? { version } : {}),
        pc: found.node.name ?? found.node.label,
        folder: found.repo.path,
        windows: row?.windows.map(({ label, window }) => ({ label, ...window })) ?? [],
        ...(row?.unread ? { unread: true as const } : {}),
      };
    },
    // /hooks and /agents: the folder's Claude files on its PC, read by main and masked there.
    claudeSettings: async () => {
      const found = findByKey(key);
      return found ? cockpit.claudeSettings(found.node.id, found.repo.id).catch(() => undefined) : undefined;
    },
    // /permissions: main reads the file again before writing it, and says so if it changed meanwhile.
    editClaudeSettings: async (edit) => {
      const found = findByKey(key);
      if (!found) return { ok: false, error: "unreadable" };
      return cockpit.claudeSettingsEdit(found.node.id, found.repo.id, edit).catch(() => ({ ok: false, error: "write_failed" }) as const);
    },
    claudeAgents: async () => {
      const found = findByKey(key);
      return found ? cockpit.claudeAgents(found.node.id, found.repo.id).catch(() => undefined) : undefined;
    },
    // The copy is a conversation of its own already: Claude goes on with it in place ({ own }), not forked again.
    rewind: async (record, uuid, files) => {
      const found = findByKey(key);
      if (!found || found.bot !== undefined || (sessionExecutors.get(key) ?? found.node.agent) !== "claude") return false;
      const id = await cockpit.rewindConversation(found.node.id, found.repo.id, record, uuid).catch(() => undefined);
      // The copy took a moment, and the person may have sent something meanwhile.
      if (id === undefined || sessionStatus(states.get(key), activityOf(key)) === "working") return false;
      // The files before the restart: the AI that goes on reads them as they were then.
      const undone = files ? await cockpit.undoFiles(found.node.id, found.repo.id, record, uuid).catch(() => ({ ok: false, reason: "failed" }) as const) : undefined;
      void restartPaneSession(found.node.id, found.repo.id, { executor: "claude", resume: { own: id } }).finally(() => undone && tellUndone(key, undone, "undo"));
      return true;
    },
    lastUndo: async () => {
      const found = findByKey(key);
      return found && cockpit.lastUndo(found.node.id, found.repo.id);
    },
    redoFiles: (id) => redoFiles(key, id),
  }, Object.getOwnPropertyDescriptors(botChatDeps(key))));
  chatViews.set(key, chat);
  // A Claude session, or another PC's Codex: told as its record changes (main's watchChat), instead of waiting for the next read.
  const found = findByKey(key);
  const executor = sessionExecutors.get(key) ?? found?.node.agent;
  const record = executor === undefined || executor === "shell" ? null : agents[executor].can.transcript;
  if (found && (record === "claude" || (record === "codex" && found.node.kind === "ssh"))) {
    cockpit.watchChat(key, found.node.id, found.repo.id, true);
  }
  void chat.refresh();
  return chat;
}

/**
 * A bot's chat, wherever it shows: its feed lines among the rows (bots-view chatExtras), the other bots in the @ list,
 * the mention note on a line that @-names one (not on a "/" command), and its name in the field. Read as asked: the
 * bot list may come after the chat is made.
 */
function botChatDeps(key: string): Partial<ChatViewDeps> {
  if (botOfKey(key) === undefined) return { extras: () => lapseLine(key) };
  const others = () => [...botsByKey.values()].filter((bot) => !bot.helper && botKey(bot) !== key);
  const name = () => botsByKey.get(key)?.name;
  return {
    extras: () => {
      const bot = botsByKey.get(key);
      return bot ? chatExtras(bot.id) : [];
    },
    mentions: () => others().map((bot) => ({
      handle: bot.handle, name: bot.name, picture: bot.picture, ...(bot.chief ? { chief: true } : {}), ...(bot.paused ? { paused: true } : {}),
    })),
    beforeSend: (text) => (text.startsWith("/") ? text : withMentionNote(text, mentionsIn(text, others()))),
    // Getters: a rename, or a list read after the chat was made, shows the next time the field or the empty note is drawn.
    get placeholder() {
      // The 만들기 도우미 is answered, not given work.
      if (botsByKey.get(key)?.helper) return t("bots.make.replyPlaceholder");
      const known = name();
      return known === undefined ? undefined : t("bots.chat.placeholder", { name: known });
    },
    get emptyText() {
      const known = name();
      return known === undefined ? undefined : t("bots.chat.empty", { name: known });
    },
  };
}

// The chats on screen, read again; one that read the same is not redrawn (chat-view.ts). A Claude session (another
// PC's Codex too) is also read as its record changes (onChatRecord): this is the floor for a change the watch missed.
setInterval(() => {
  if (document.hidden) return;
  // The bot page's chat: on screen while the terminals are not.
  const page = botPageChatKey();
  if (page !== undefined && !chatDown(page)) void chatViews.get(page)?.refresh();
  if (terminalPanel.hidden !== false) return;
  // A pane answering in its terminal, its screen read now: the question gone and the keys quiet, it goes back.
  for (const key of [...answeringInTerminal.keys()]) capturePreview(key);
  for (const key of workspace.visibleSessions()) {
    const chat = chatViews.get(key);
    // One cut off is not read while it is down: its tries are what reach that PC (keepReconnecting).
    if (!chat || !showsChat(key) || chatDown(key)) continue;
    void chat.refresh();
  }
  resumeLost();
}, 2500);

// Main saw the record folder change (watchChat): the chat on screen reads it now, main parsing only if the file moved.
/** How long a handed-back handoff waits for a plain prompt once no menu is on screen. */
const HANDOFF_WAIT_MS = 20_000;
/**
 * A handoff main gave back (typeWhenSettled's held: the new AI never marked its prompt up after a question): typed the
 * way the composer types, only over a plain prompt; a menu on screen holds it; none in time, a note with 다시 시도.
 */
function typeHandoff(key: string, text: string): void {
  let until = Date.now() + HANDOFF_WAIT_MS;
  const stuck = () => heldBack(key, t("chat.handoffStuck"), () => typeHandoff(key, text));
  const look = () => {
    const entry = terminals.get(key);
    // The session went: the handoff with it.
    if (!entry || states.get(key)?.kind !== "ready") return;
    const screen = { menu: menuOnScreen(key), working: liveLine(screenLines(entry.term).join("\n")) !== undefined, up: !activityOf(key).agentGone, typing: typingHere(key) };
    const step = handoffStep(screen, Date.now(), until);
    if (step === "hold") until = Date.now() + HANDOFF_WAIT_MS;
    if (step === "stuck") return void stuck();
    if (step === "type") {
      // false: a menu came up since the look; looked at again.
      // Codex may still be starting: an Enter soon after the text is read as part of it (agents.ts ENTER_AFTER_MS).
      const sent = sendFromChat(key, text, undefined, ENTER_AFTER_MS);
      if (sent) return void sent.then((result) => void (result === "notSent" && stuck()));
    }
    setTimeout(look, 500);
  };
  look();
}
cockpit.onHandoffHeld(typeHandoff);

/** How long a cut-off Claude's restart waits for it to be idle and nobody at it; past it, the button only. */
const MCP_HEAL_GIVE_UP_MS = 30 * 60_000;
/**
 * Sessions whose restart is being waited out (restartWhenIdle), each with its look loop's token: one loop each, a later
 * arrival joining it. Taken off when the person opens the session again: main asks afresh once it is back.
 */
const healing = new Map<string, object>();
/**
 * A Claude main found cut off from lepons, started again with its conversation once it is idle and nobody is at it
 * (auto-type.ts mayRestart). Nothing is typed into it, and no note says so: a line over the pane, and its closing,
 * each resize the terminal, and Claude redraws. Ends once restarted, its button pressed or the session restarted
 * by the person (mcpRestart gone), opened again by the person (healing gone), the session gone or no longer Claude's,
 * or past MCP_HEAL_GIVE_UP_MS, leaving the button. Never a bot's pane: a bot restarts with an empty conversation, so
 * it keeps the button only.
 */
function restartWhenIdle(key: string): void {
  if (healing.has(key)) return;
  const mine = {};
  healing.set(key, mine);
  const until = Date.now() + MCP_HEAL_GIVE_UP_MS;
  const look = () => {
    if (healing.get(key) !== mine) return;
    const entry = terminals.get(key);
    const found = findByKey(key);
    if (!mcpRestart.has(key) || !entry || !found || found.bot !== undefined || sessionExecutors.get(key) !== "claude" || Date.now() >= until) return void healing.delete(key);
    const may = mayRestart({
      ready: states.get(key)?.kind === "ready",
      working: liveLine(screenLines(entry.term).join("\n")) !== undefined || sessionStatus(states.get(key), activityOf(key)) === "working",
      menu: menuOnScreen(key),
      keyAt: keyAt.get(key),
      now: Date.now(),
      rows: typedRows(entry.term),
      draft: aside.has(key) || (chatViews.get(key)?.hasDraft() ?? false),
      phoneWaiting: (phoneWaits.get(key)?.length ?? 0) > 0,
      subs: chatViews.get(key)?.subsRunning() ?? 0,
    });
    if (!may) return void setTimeout(look, 2000);
    healing.delete(key);
    mcpRestart.delete(key);
    // resume: true is the conversation it was in: main continues the session's own record by its id (launchResume's
    // `recorded`), the folder's newest only where none is known. A string would fork it (resumeIdCommand).
    void restartPaneSession(found.node.id, found.repo.id, { executor: "claude", resume: true, background: true });
  };
  look();
}

/** The session started again with its conversation, to reach lepons afresh: the pane's lepons button, the chat's /mcp. */
function restartForMcp(key: string): void {
  mcpRestart.delete(key);
  const found = findByKey(key);
  const executor = sessionExecutors.get(key);
  if (found && executor) void restartPaneSession(found.node.id, found.repo.id, { executor, resume: true, ...(found.bot !== undefined ? { bot: found.bot } : {}) });
}

cockpit.onChatRecord((key) => {
  const chat = chatViews.get(key);
  if (!chat || document.hidden || chatDown(key)) return;
  if (key !== botPageChatKey() && (!showsChat(key) || !workspace.visibleSessions().has(key))) return;
  void chat.refresh();
});

/**
 * What is typed into a session. A remote tmux pane scrolled up (or searched) is in copy mode, where keys are copy-mode
 * commands and Ctrl+C only leaves it: the view goes back to the bottom first, and what is typed meanwhile waits behind
 * that, in order. Anywhere else, and in tmux at the bottom, it goes straight through.
 */
function typeInto(key: string, data: string): void {
  // Straight through, as before 1.10.12: leaving tmux's copy mode on any input pulled a pane scrolled up to read
  // back to the bottom on every focus and mouse report, while the agent printed.
  // A terminal tab's Enter: the line under the cursor, read before it goes (the shell clears it), says whether a claude starts.
  const line = data === "\r" && (key.endsWith("::terminal") || sessionExecutors.get(key) === "shell") ? cursorLine(key) : "";
  cockpit.writeSession(key, data);
  if (mentionsClaude(line)) cockpit.claudeLine(key);
}

/** The line the cursor is on in a tab's terminal, with the wrapped lines above it joined. */
function cursorLine(key: string): string {
  const buffer = terminals.get(key)?.term.buffer.active;
  if (!buffer) return "";
  let at = buffer.baseY + buffer.cursorY;
  let line = buffer.getLine(at)?.translateToString(true) ?? "";
  // Rows above the cursor's keep their trailing space (a wrap may fall right after "npx ").
  while (buffer.getLine(at)?.isWrapped && at > 0) line = (buffer.getLine(--at)?.translateToString(false) ?? "") + line;
  return line;
}

/** A menu on the screen as last read, the phone's or one only the PC reads, or a key hint asking (chat-ask.ts). */
function asksNow(key: string): boolean {
  const meta = sessionMeta.get(key);
  return meta?.asks !== undefined || meta?.card !== undefined;
}

/** As a card's press reads it: the screen now, not at the last quiet moment. Any menu counts, one no card could draw too. */
function menuOnScreen(key: string): boolean {
  capturePreview(key);
  return asksNow(key);
}

/**
 * What the chat sends (chat-view.ts typeLine), never over a menu on screen: read before the paste, and again before its Enter.
 * A remote tmux pane is brought out of copy mode first (chatLine), its view read back to know it left. The Enter goes
 * the paste's way (`type`: behind a let-go still on its way), never past it. False at once: nothing typed (a menu);
 * else how the line and its Enter went (SendResult). Read again just after: the record has it by then. A line that
 * waited (copy mode) goes in only once nobody is typing in the pane (auto-type.ts), else it is not sent (다시 보내기).
 */
function sendFromChat(key: string, text: string, typing?: () => boolean, enterMs?: number): false | Promise<SendResult> {
  const entry = terminals.get(key);
  if (!entry || menuOnScreen(key)) return false;
  const leave = clearWay(key);
  const left = leave && (async () => await leave() && await untilFree(() => freeToType(key), AUTO_WAIT_MS) === "go");
  return chatLine(left, (entered) => typeLine(text, {
    blocked: () => menuOnScreen(key),
    bracketed: entry.term.modes.bracketedPasteMode,
    // Its words without their Enter yet (and for good, "typed"): the person's draft as far as other typing goes.
    paste: (line) => {
      markDraft(key);
      entry.term.paste(line);
    },
    enter: () => {
      entry.type("\r");
      checkDraft(key);
      // ponytail: an Enter held behind a tmux let-go lands after this mark and reads as a keystroke (the 10-minute wait); fine, it is rare.
      cockpit.lineSent(key);
      entered(states.get(key)?.kind === "ready" ? "sent" : "notSent");
      setTimeout(() => void chatViews.get(key)?.refresh(), 300);
    },
    later: (run, ms) => setTimeout(() => {
      run();
      // A menu came up meanwhile: the line is there, its Enter not. (After an Enter, already told.)
      entered("typed");
    }, ms),
  }, enterMs), typing);
}

/** Each session's one way back to Claude's main conversation (mainGate): the chat's lines and stops and the phone's share it. */
const mainGates = new Map<string, (lines: readonly string[]) => boolean>();
const toMain = (key: string, lines: readonly string[]): boolean => {
  let gate = mainGates.get(key);
  if (!gate) mainGates.set(key, (gate = mainGate((data) => typeInto(key, data))));
  return gate(lines);
};

/**
 * What stands before a line or a stop from the chat: tmux's copy mode, and Claude showing an agent's conversation or its
 * cursor in the task list (mainGate). None in the way: undefined.
 */
function clearWay(key: string): (() => Promise<boolean>) | undefined {
  const lines = () => { const entry = terminals.get(key); return entry ? screenLines(entry.term) : []; };
  const leave = leaveCopyMode(key);
  if (!leave && !offMain(lines())) return undefined;
  return async () => {
    if (leave && !(await leave())) return false;
    return await untilFree(() => (states.get(key)?.kind !== "ready" ? "gone" : toMain(key, lines()) ? "go" : "wait"), AUTO_WAIT_MS) === "go";
  };
}

/** A remote tmux pane out of copy mode, by this read's own view: none read is not known to be out. None for any other pane. */
const leaveCopyMode = (key: string) => tmuxBars.has(key) ? () => readTmux(key, 0).then((view) => view !== undefined && view.inMode !== true) : undefined;

/** The chat's stop (chatStop): the CLI's interrupt key, the line's way (out of copy mode, behind a let-go), never over a menu. */
function stopFromChat(key: string): Promise<"stopped" | "asking" | "idle" | "notSent"> {
  const entry = terminals.get(key);
  if (!entry || states.get(key)?.kind !== "ready") return Promise.resolve("notSent");
  return chatStop(clearWay(key), {
    asking: () => menuOnScreen(key),
    working: () => liveLine(screenLines(entry.term).join("\n")) !== undefined,
    press: (data) => {
      // Claude puts lines back in its prompt on a stop: held as a draft until a read finds it empty (restoreStopped clears it).
      markDraft(key);
      entry.type(data);
      checkDraft(key);
    },
  });
}

/** Another key from the chat (chatKey), the stop's way; `may` is asked right before it, told whether the CLI's working line is on screen. */
function keyFromChat(key: string, data: string, may: (working: boolean) => boolean): Promise<boolean> {
  const entry = terminals.get(key);
  if (!entry || states.get(key)?.kind !== "ready") return Promise.resolve(false);
  return chatKey(leaveCopyMode(key), {
    asking: () => menuOnScreen(key),
    may: () => may(liveLine(screenLines(entry.term).join("\n")) !== undefined),
    press: (data) => entry.type(data),
  }, data);
}

function terminalFor(key: string) {
  const existing = terminals.get(key);
  if (existing) return existing;
  const element = document.createElement("div");
  element.style.width = "100%";
  element.style.height = "100%";
  // renderPanes() re-parents it into the pane that shows it.
  park(element);
  const term = new Terminal({
    fontFamily: terminalFont(),
    fontSize: codeFontSize,
    theme: terminalTheme(),
    cursorBlink: true,
    // An agent running inline writes its whole conversation into scrollback
    // rather than an alternate screen, and xterm's default 1000 lines is a
    // few answers deep -- everything older is gone for good, which is exactly
    // what an operator wants to scroll back to.
    scrollback: 20000,
    // Option-drag selects on a Mac the way Shift-drag does elsewhere; the
    // rewrite below relies on it, and it also turns off Option's column mode.
    macOptionClickForcesSelection: true,
    // Text drawn too close to the background is lifted until it reads: an
    // agent set for a light terminal paints its question black, which the
    // dark theme showed as nothing. 4.5 is WCAG AA; colours that read already stay.
    minimumContrastRatio: 4.5,
    // Scrolled up to read, the view stays: typing, and the mouse reports an
    // agent asks for (each counts as input), pulled it to the bottom. Ctrl+End
    // goes there (the key handler below).
    scrollOnUserInput: false,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(element);
  attachTmuxBar(key, element);
  // Addresses a program printed -- a dev server, a pull request -- open with
  // Ctrl+click, as in an editor's terminal: a plain click is for selecting.
  // The one under the mouse is kept for the right-click menu.
  let hoveredUrl: string | undefined;
  const urlTip = (event: MouseEvent, url: string) => {
    const file = fileLinkPath(url);
    if (file !== undefined) return showTipAt(t(/[\\/]$/.test(file) ? "link.openPath" : "link.openFile"), event);
    if (/^https?:\/\//i.test(url)) hoveredUrl = url;
    showTipAt(t(isDevAddress(url) ? "link.openPane" : "link.open"), event);
  };
  const urlLeave = () => { hoveredUrl = undefined; hideTip(); };
  const openPrintedPath = (event: MouseEvent, printed: string, folder?: boolean) => openPrinted(key, event, printed, folder);
  const openUrl = (event: MouseEvent, text: string) => {
    if (!event.ctrlKey && !event.metaKey) return;
    // xterm read the Shift+press as "extend the selection" first.
    if (event.shiftKey) term.clearSelection();
    openPrintedUrl(key, event, text);
  };
  // A link a program marked up itself (OSC 8: its text need not be the
  // address) the same way. Without this xterm asked in an English confirm()
  // and opened nothing.
  term.options.linkHandler = { activate: openUrl, hover: urlTip, leave: urlLeave };
  // A program that breaks a long address or path over lines -- at the
  // terminal's edge, or at its own box's side -- still opens it whole (wrapped-url.ts).
  const rowAt = (index: number) => {
    const row = term.buffer.active.getLine(index);
    if (!row) return undefined;
    // Up to the last cell with something in it: a wide letter fills two.
    let cells = row.length;
    while (cells > 0 && !row.getCell(cells - 1)?.getChars().trim()) cells--;
    if (cells > 0 && row.getCell(cells - 1)?.getWidth() === 2) cells++;
    return { text: row.translateToString(true), wrapped: row.isWrapped, cells };
  };
  const rangeOf = (parts: Array<{ row: number; index: number; length: number }>) => {
    const [first, last] = [parts[0]!, parts.at(-1)!];
    const buffer = term.buffer.active;
    return {
      start: cellRange(buffer.getLine(first.row), first.row + 1)(first.index, first.length).start,
      end: cellRange(buffer.getLine(last.row), last.row + 1)(last.index, last.length).end,
    };
  };
  term.registerLinkProvider({
    provideLinks(y, callback) {
      callback(urlsAt(rowAt, y - 1, term.cols).map((match) => ({
        range: rangeOf(match.parts),
        text: match.url,
        hover: (event) => urlTip(event, match.url),
        leave: urlLeave,
        activate: openUrl,
      })));
    },
  });
  // A file path the agent printed opens in a tab of this pane's column, on
  // the session's PC, also with Ctrl+click. Relative to the session's folder.
  // A folder is shown in the rail's tree on either PC.
  term.registerLinkProvider({
    provideLinks(y, callback) {
      const found = findByKey(key);
      if (!found) return callback(undefined);
      callback(pathsAt(rowAt, y - 1, term.cols).map((match) => ({
        range: rangeOf(match.parts),
        text: match.path,
        hover: (event) => showTipAt(t(match.folder ? "link.openPath" : "link.openFile"), event),
        leave: () => hideTip(),
        activate: (event, printed) => {
          if (event.ctrlKey || event.metaKey) openPrintedPath(event, printed, match.folder);
        },
      })));
    },
  });
  // tmux runs with the mouse on so the wheel scrolls its history, which hands
  // every drag to tmux as well: selecting text took Shift held, and Ctrl+C then
  // had nothing to copy. A plain left press is re-sent as the forcing one
  // (Shift here, Option on a Mac), so a drag selects in the terminal itself
  // while the wheel still goes to tmux. Only while the program has asked for
  // the mouse -- otherwise a plain drag already selects. Cleared first: with
  // a selection on screen, xterm reads Shift+press as "extend it".
  const isMac = navigator.platform.startsWith("Mac");
  const forceKey = isMac ? "altKey" : "shiftKey";
  // Past the screen the text is the program's: tmux's history, or Claude Code's
  // own view. xterm has no such lines to select, and the wheel report it sends
  // counts as user input and clears its selection. So a drag going there is
  // given to the program as if it had been reported from the press: both scroll
  // with the button held and copy the whole selection on release, tmux joining
  // wrapped lines. The drag stays xterm's until then, so one that keeps to the
  // screen is selected, copied and right-clicked as before.
  let handOverDrag: ((x: number, y: number) => void) | undefined;
  let watchedDrag: AbortController | undefined;
  let handedOverAt = -Infinity;
  let lastRelease: MouseEvent | undefined;
  let copiedAt = -Infinity;
  // A remote pane's drag that tmux took keeps its selection after the release
  // (tmuxCommand): copied then, and let go on Ctrl+C, a left press or typing.
  let kept = false;
  // Stale once tmux says the pane left copy mode (its view is read every few
  // seconds): a tmux before 3.2 cancels on the release, and a reconnect starts over.
  const isKept = () => {
    if (kept && tmuxBars.get(key)?.view?.inMode === false) kept = false;
    return kept;
  };
  // What is typed while a let-go is on its way to tmux waits for it, in order:
  // landing before it, keys went to copy mode rather than the agent.
  let held: string[] | undefined;
  const send = (data: string) => (held ? void held.push(data) : typeInto(key, data));
  const letGo = () => {
    kept = false;
    if (held) return;
    const queue: string[] = (held = []);
    void readTmux(key, 0).finally(() => {
      held = undefined;
      for (const each of queue) typeInto(key, each);
    });
  };
  const watchDrag = (press: MouseEventInit) => {
    watchedDrag?.abort();
    handOverDrag = undefined;
    if (!reportsDrags(term.modes.mouseTrackingMode)) return;
    // A shell off tmux can be running anything, and vim or htop would take the
    // drag and copy nothing: there the terminal's own selection stays.
    const node = nodes.find((candidate) => candidate.id === key.split("::")[0]);
    const remoteTmux = node?.kind === "ssh" && node.useTmux;
    if ((sessionExecutors.get(key) ?? "shell") === "shell" && !remoteTmux) return;
    // tmux keeps its status line on the last row (tmuxCommand).
    const statusRows = 1;
    const screen = term.element!.querySelector(".xterm-screen")!;
    const drag = (clientX: number, clientY: number) =>
      document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX, clientY, buttons: 1 }));
    let handed = false;
    handOverDrag = (x, y) => {
      handed = true;
      handOverDrag = undefined;
      term.clearSelection();
      // Reported by xterm itself, in the encoding the program asked for.
      const box = screen.getBoundingClientRect();
      // A press on tmux's status line, or under it, would start no selection.
      const pressY = reportedY(press.clientY!, box.top, box.bottom, term.rows, statusRows);
      term.element!.dispatchEvent(new MouseEvent("mousedown", { ...press, clientY: pressY }));
      drag(firstDragX(press.clientX!, box.left, box.right, term.cols), pressY);
      drag(x, reportedY(y, box.top, box.bottom, term.rows, statusRows));
    };
    const watch = new AbortController();
    watchedDrag = watch;
    const options = { capture: true, signal: watch.signal };
    window.addEventListener("mousemove", (moved) => {
      if (!moved.isTrusted) return;
      const box = screen.getBoundingClientRect();
      if (!(moved.buttons & 1)) {
        // The release never came: the window lost the mouse mid-drag (Alt+Tab).
        // A hover must not start a drag, and tmux must not stay in copy mode
        // taking the keys meant for the agent.
        watch.abort();
        handOverDrag = undefined;
        if (handed) document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: moved.clientX, clientY: reportedY(moved.clientY, box.top, box.bottom, term.rows, statusRows) }));
        return;
      }
      if (!handed) {
        // On screen the terminal's own selection stays (Ctrl+C or the menu copies it); only a drag a row past the
        // edge, into history the screen does not hold, is the program's to copy -- never a click's slip (handsOver).
        if (!handsOver(term.modes.mouseTrackingMode, { x: press.clientX!, y: press.clientY! }, { x: moved.clientX, y: moved.clientY }, box, term.cols, term.rows)) return;
        handOverDrag?.(moved.clientX, moved.clientY);
      }
      const y = reportedY(moved.clientY, box.top, box.bottom, term.rows, statusRows);
      if (y === moved.clientY) return;
      moved.stopImmediatePropagation();
      drag(moved.clientX, y);
    }, options);
    window.addEventListener("mouseup", (up) => {
      watch.abort();
      handOverDrag = undefined;
      if (!handed) return;
      handedOverAt = performance.now();
      lastRelease = up;
      kept = tmuxBars.has(key);
      // In copy mode now, as far as anything here knows, until tmux says (isKept).
      const bar = tmuxBars.get(key);
      if (kept && bar?.view) bar.view.inMode = true;
      if (kept) void readTmux(key);
      const box = screen.getBoundingClientRect();
      const y = reportedY(up.clientY, box.top, box.bottom, term.rows, statusRows);
      if (y === up.clientY) return;
      up.stopImmediatePropagation();
      document.dispatchEvent(new MouseEvent("mouseup", { ...pick(up), clientY: y }));
    }, options);
  };
  element.addEventListener("wheel", (event) => {
    const tracking = term.modes.mouseTrackingMode;
    if (handOverDrag && reportsDrags(tracking)) {
      if (event.deltaY) handOverDrag(event.clientX, event.clientY);
    } else if (event.buttons & 1 && tracking === "none") {
      // xterm scrolled its own history under a held drag, and only moves the
      // selection's end on a mouse move: the lines just scrolled in stay out
      // of it until the hand moves.
      const { clientX, clientY } = event;
      requestAnimationFrame(() => document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX, clientY, buttons: 1 })));
    }
  }, { capture: true, passive: true });
  element.addEventListener("mousedown", (event) => {
    if (event.isTrusted && event.button === 0 && isKept()) letGo();
    // The find bar's own clicks: not the program's, and its input must take focus.
    if (findBar?.contains(event.target as Node)) return;
    if (!event.isTrusted || term.modes.mouseTrackingMode === "none") return;
    // A right press is the copy/paste menu below; reported, tmux opened its
    // own menu on top of it.
    if (event.button === 2) return event.stopImmediatePropagation();
    if (event.button !== 0 || event.shiftKey || event.altKey) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    term.clearSelection();
    event.target?.dispatchEvent(new MouseEvent("mousedown", { ...pick(event), [forceKey]: true }));
    watchDrag(pick(event));
  }, { capture: true });
  // The drag selected, and then the hand left the mouse for Ctrl+C: when the
  // program tracks every motion (mode 1003: Claude Code's mouse mode asks for
  // it, and tmux passes a pane's request on), xterm reports that move to the
  // program as user input, and user input clears the selection -- so Ctrl+C
  // found nothing and went out as SIGINT. Bare moves are held back while
  // something is selected; the program's hover comes back once it goes.
  element.addEventListener("mousemove", (event) => {
    if (!(event.buttons & 1) && term.hasSelection() && term.modes.mouseTrackingMode !== "none") {
      event.stopPropagation();
    }
  }, { capture: true });
  // A paste the browser makes itself (its own menu, a middle click): the person's draft too (drafted).
  element.addEventListener("paste", () => {
    markDraft(key);
    checkDraft(key);
  });
  element.addEventListener("contextmenu", (event) => {
    if (findBar?.contains(event.target as Node)) return;
    event.preventDefault();
    chatMenu = undefined;
    if (hoveredUrl) menuLinks.set(key, { url: hoveredUrl, event });
    else menuLinks.delete(key);
    cockpit.terminalMenu(key, term.hasSelection(), { ...terminalMenuMore(key), ...(hoveredUrl ? { link: true } : {}) });
  });
  // OSC 52: a program asking the terminal to copy, which is how an agent on
  // another PC reaches this clipboard (Claude Code's "c to copy" on its login
  // URL). Write only -- a "?" asking to read the clipboard back is ignored.
  term.parser.registerOscHandler(52, (data) => {
    const payload = data.slice(data.indexOf(";") + 1);
    if (payload === "?") return true;
    try {
      const text = new TextDecoder().decode(Uint8Array.from(atob(payload), (c) => c.charCodeAt(0)));
      // tmux copies a drag that came back to its press as nothing: what was on
      // the clipboard stays, and there is no copy to announce.
      if (!text) return true;
      cockpit.writeClipboard(text);
      // A handed-over drag copies on release and tmux clears its highlight, so
      // say it happened: nothing is left to see, and the Ctrl+C that habit
      // brings next must not reach the agent as an interrupt.
      // A kept selection says so on Ctrl+C instead, when it is let go.
      if (performance.now() - handedOverAt < 2000 && lastRelease && !kept) {
        copiedAt = performance.now();
        showTipAt(t("terminal.dragCopied"), lastRelease);
        setTimeout(hideTip, 2500);
      }
    } catch {
      // Not base64: nothing to copy.
    }
    return true;
  });
  term.onData((data) => {
    // The operator answering is what ends a wait.
    activityOf(key).waiting = false;
    // Typing an answer the chat sent them here for: the pane stays on the terminal while they do.
    const answering = answeringInTerminal.get(key);
    if (answering && !isTerminalReport(data)) {
      answering.typedAt = Date.now();
      if (data.includes("\r")) answering.sentAt = answering.typedAt;
    }
    // A kept tmux selection is let go first, or the keys went to tmux's copy
    // mode rather than the agent. Mouse, focus and other terminal reports are not typing.
    if (!isTerminalReport(data) && isKept()) letGo();
    send(data);
  });
  term.onResize(({ cols, rows }) => cockpit.resizeSession(key, cols, rows));
  // Finding text in what the pane holds: xterm's own buffer, as you type; in a
  // remote tmux pane, whose history xterm never sees, tmux's search in copy
  // mode, on Enter (each is a command over SSH), left again on closing.
  // Enter looks up (older), Shift+Enter down.
  const search = new SearchAddon();
  term.loadAddon(search);
  let findBar: HTMLElement | undefined;
  const openFind = () => {
    if (findBar) return findBar.querySelector("input")?.select();
    const inTmux = tmuxBars.has(key);
    const bar = document.createElement("div");
    bar.className = "termFind";
    const input = document.createElement("input");
    input.type = "search";
    input.spellcheck = false;
    input.placeholder = t("terminal.find");
    const go = (up: boolean) => {
      const text = input.value;
      if (text === "") return;
      if (inTmux) return void readTmux(key, undefined, { text, up });
      input.classList.toggle("miss", !(up ? search.findPrevious(text) : search.findNext(text)));
    };
    const close = () => {
      bar.remove();
      findBar = undefined;
      if (inTmux) void readTmux(key, 0);
      else search.clearDecorations();
      term.focus();
    };
    input.addEventListener("input", () => {
      input.classList.remove("miss");
      if (inTmux) return;
      // From the bottom each time, so the newest match of what is typed so far.
      term.clearSelection();
      go(true);
    });
    input.addEventListener("keydown", (event) => {
      // The Enter that ends a Hangul syllable is the IME's.
      if (event.isComposing) return;
      if (event.key === "Escape") close();
      else if (event.key === "Enter") go(!event.shiftKey);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    bar.append(
      input,
      iconButton("chevronUp", t("terminal.findUp"), () => go(true)),
      iconButton("chevronDown", t("terminal.findDown"), () => go(false)),
      iconButton("x", t("terminal.findClose"), close),
    );
    element.append(bar);
    findBar = bar;
    input.focus();
  };
  // xterm ships no clipboard bindings: Ctrl+C belongs to the PTY as SIGINT,
  // and navigator.clipboard is unavailable on this file:// origin, so both
  // keys did nothing at all. Ctrl+C copies only when something is selected
  // (otherwise it must stay SIGINT, the way Windows Terminal behaves);
  // Ctrl+V pastes, and the Ctrl+Shift+ variants land on the same branches.
  term.attachCustomKeyEventHandler((event) => {
    // The person at this pane's keys: Lepons' own typing (auto-type.ts) waits them out.
    if (event.type === "keydown") {
      keyAt.set(key, Date.now());
      // A draft of theirs in the prompt (drafted), never a question's answer (its menu as last read); read again once the keys are quiet.
      const menu = asksNow(key);
      if (startsDraft(event, menu)) markDraft(key);
      // A plain Enter sends the prompt (startsDraft took a modified one): what it held, to know it again while Claude works.
      else if (event.key === "Enter" && !menu) sentWith.set(key, promptWords(typedRows(term)) ?? "");
      checkDraft(key);
    }
    // Typing lets go of a selection left on the screen (a slip, a double click): a later Ctrl+C interrupts, not copies it.
    if (clearsSelection(event) && term.hasSelection()) term.clearSelection();
    // Shift+Enter is a new line in the agent's prompt, not a send. xterm
    // sends a bare CR for it, which both agents read as Enter; ESC CR
    // (Alt+Enter) is what each takes as a new line -- checked by hand in
    // Claude Code 2.1 and Codex 0.154. A plain terminal keeps the CR.
    if (event.key === "Enter" && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey &&
        (sessionExecutors.get(key) ?? "shell") !== "shell") {
      if (event.type === "keydown") {
        event.preventDefault();
        if (isKept()) letGo();
        send("\x1b\r");
      }
      return false;
    }
    if (event.type !== "keydown" || !(event.ctrlKey || event.metaKey)) return true;
    const pressed = event.key.toLowerCase();
    // Find: Ctrl+Shift+F, Cmd+F on a Mac. Plain Ctrl+F stays the program's --
    // the shell's cursor-right, and a binding in Claude Code (2.1.327).
    if (pressed === "f" && !event.altKey && (isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && event.shiftKey)) {
      event.preventDefault();
      openFind();
      return false;
    }
    // Cmd+V under the Korean (or another non-Latin) input source can name its letter, not "v": the key's place then.
    if (pressed === "v" || (!event.altKey && !/^[ -~]$/.test(event.key) && event.code === "KeyV")) {
      // Returning false only stops xterm's own key handling; the browser's
      // paste still fires and xterm's textarea listener inserts the clipboard
      // a second time. Suppressing the default is what keeps this to one
      // paste -- xterm used to suppress it as part of handling Ctrl+V itself.
      event.preventDefault();
      paste();
      return false;
    }
    // To the bottom, and out of a remote pane's tmux scroll: nothing else goes there (scrollOnUserInput).
    if (pressed === "end" && event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      if (tmuxBars.has(key)) letGo();
      else term.scrollToBottom();
      return false;
    }
    // tmux copied the kept selection on the release; Ctrl+C says so and lets
    // it go, never reaching the agent as an interrupt.
    if (pressed === "c" && isKept()) {
      event.preventDefault();
      letGo();
      copiedAt = performance.now();
      if (lastRelease) {
        showTipAt(t("terminal.dragCopied"), lastRelease);
        setTimeout(hideTip, 2500);
      }
      return false;
    }
    if (pressed === "c") {
      const does = ctrlCDoes(term.getSelection(), event.ctrlKey, performance.now() - Math.max(handedOverAt, copiedAt));
      // A drag the program took and copied itself just now: the Ctrl+C habit brings next must not interrupt the agent.
      if (does === "swallow") return false;
      if (does === "copy") {
        // Handled here, so a Mac's Edit-menu Copy does not copy it a second time.
        event.preventDefault();
        cockpit.writeClipboard(term.getSelection());
        // Copied and let go, as Windows Terminal does: the next Ctrl+C interrupts
        // rather than copying the same text again. Cmd+C on a Mac never
        // interrupts, and keeps it the way a Mac's terminal does.
        if (event.ctrlKey) term.clearSelection();
        return false;
      }
      // Only blanks selected: let go of them; the clipboard stays as it was, and Ctrl+C interrupts.
      if (event.ctrlKey) term.clearSelection();
    }
    return true;
  });
  // Korean begun with the IME: its first keys may never reach the handler above as keydowns.
  term.textarea?.addEventListener("compositionstart", () => term.clearSelection());
  // What was typed or pasted before, sent again by xterm's IME path: its leftover is cleared once the keys stop.
  if (term.textarea) {
    clearImeResidue(term.textarea);
    sendCutSyllable(term.textarea, (text) => term.input(text));
  }
  // A copied image, with no text beside it, into an agent. Both read
  // the clipboard themselves on Alt+V (checked on Windows: Claude Code
  // 2.1 attaches it only on Alt+V, Codex 0.154 on either), so a session
  // on this PC is sent that key. One on another PC cannot see this
  // clipboard: the image goes there as a file and its path is pasted,
  // which the agent reads with its own file tools.
  // Files' paths typed: a session on another PC cannot reach them, so they are copied there first and the copies' paths typed.
  /** Words pasted or dropped in by the person: their draft (drafted), whichever way they came -- keys, the menu, a drag. */
  const pasteIn = (text: string) => {
    markDraft(key);
    term.paste(text);
    checkDraft(key);
  };
  const typeFiles = (paths: string[]) => {
    const found = findByKey(key);
    if (!found || paths.length === 0) return;
    if (found.node.kind === "local") return pasteIn(typedPaths(paths, navigator.platform.startsWith("Win")));
    void cockpit.dropFiles(found.node.id, paths).then((result) => {
      if (result.ok) pasteIn(typedPaths(result.paths, false));
      else paneNotice(undefined, result.error);
    });
  };
  const paste = () => {
    const text = cockpit.readClipboard();
    const found = findByKey(key);
    // A file copied in Explorer or Finder (no image, no text): pasted as a dropped one is.
    const file = text === "" ? cockpit.clipboardFile() : "";
    if (file) return typeFiles([file]);
    if (text === "" && found && (sessionExecutors.get(key) ?? "shell") !== "shell" && cockpit.clipboardHasImage()) {
      if (found.node.kind === "local") {
        markDraft(key);
        typeInto(key, "\x1bv");
      } else {
        void cockpit.pasteImage(found.node.id).then((result) => {
          if (result.ok) pasteIn(`${result.path} `);
          else paneNotice(undefined, result.error);
        });
      }
      return;
    }
    pasteIn(text);
  };
  // Files from Explorer or Finder: their paths typed, as any terminal does. A
  // session on another PC cannot reach them, so they are copied there first
  // and the copies' paths typed. Text or an address dragged from a browser is
  // typed as it is. The tree's drag-out and a folder dragged off the list are
  // the app's own, left to the window.
  const filesIn = (event: DragEvent) => {
    const types = event.dataTransfer?.types ?? [];
    return !draggingOut && railDrag === undefined && (types.includes("Files") || types.includes("text/plain") || types.includes("text/uri-list"));
  };
  for (const type of ["dragenter", "dragover"] as const) {
    element.addEventListener(type, (event) => {
      if (!filesIn(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer!.dropEffect = "copy";
      element.classList.add("termFilesOver");
    });
  }
  element.addEventListener("dragleave", (event) => {
    if (!element.contains(event.relatedTarget as Node | null)) element.classList.remove("termFilesOver");
  });
  element.addEventListener("drop", (event) => {
    element.classList.remove("termFilesOver");
    if (!filesIn(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const dropped = event.dataTransfer!;
    if (!dropped.types.includes("Files")) {
      // A uri-list's lines starting with # are comments.
      const text = dropped.getData("text/plain") || dropped.getData("text/uri-list").split(/\r?\n/).filter((line) => line && !line.startsWith("#")).join(" ");
      if (text) pasteIn(text);
      return term.focus();
    }
    typeFiles([...dropped.files].map((file) => cockpit.pathForFile(file)).filter((path) => path !== ""));
  });
  const created = { term, fit, element, paste, type: send };
  terminals.set(key, created);
  return created;
}

/** Which band each project on screen wears this render, and the band each project had last (kept from one layout to the next). */
let paneBands = new Map<string, number>();
const keptBands = new Map<string, number>();
/** A worktree wears its project's colour. */
function bandKey(projectKey: string): string {
  const project = findByKey(projectKey);
  return project?.repo.worktree ? sessionKey(project.node.id, project.repo.worktree.of) : projectKey;
}

/** During renderPanes: the terminal or chat being typed in, and the mark the new panes hold in its place. */
let heldBox: { box: HTMLElement; mark: HTMLElement } | undefined;
const spotOf = (element: HTMLElement): HTMLElement => (heldBox?.box === element ? heldBox.mark : element);

/**
 * Rebuilds #terminal from workspace.tree. Every pane has its header, a lone one
 * too: the header is where a session is named and restarted (splitting is
 * the top bar's, on the focused pane). Only the focus ring waits for a second pane -- with
 * one there is nothing to tell apart.
 */
function renderPanes(): void {
  if (dragging) return void (renderPending = true);
  // Read first: a render in the middle of a move goes on from where the panes are.
  const was = panesBefore();
  workspace.settleLapseZoom();
  const carried = settlePanes?.(false);
  // Taken out and put back, the field being typed in loses focus to the body: keys went nowhere until a click.
  const typing = document.activeElement instanceof HTMLElement && terminalPanel.contains(document.activeElement) ? document.activeElement : null;
  // Never taken out while typed in: the IME would drop the Hangul syllable it is composing, and xterm empties its field
  // on the blur. The new panes go in beside the old, and that box moves across (takePlace).
  const box = typing?.closest<HTMLElement>(".chatView") ?? [...terminals.values()].find((view) => view.element.contains(typing))?.element;
  heldBox = box && { box, mark: document.createElement("div") };
  const old = [...terminalPanel.childNodes];
  const multiPane = workspace.leaves().length > 1;
  terminalPanel.classList.toggle("zoomed", workspace.zoomed !== null);
  paneBands = bands(workspace.leaves().flatMap((leaf) => (leaf.project ? [bandKey(leaf.project)] : [])), keptBands);
  terminalPanel.append(renderPaneNode(workspace.tree, multiPane));
  if (heldBox?.mark.isConnected) takePlace(heldBox.box, heldBox.mark);
  heldBox = undefined;
  for (const each of old) each.remove();
  for (const key of workspace.visibleSessions()) sessionSeenAt.set(key, Date.now());
  // A terminal whose tab is hidden is left out of the new tree: back off-screen.
  for (const view of terminals.values()) if (!view.element.isConnected) park(view.element);
  if (typing && terminalPanel.contains(typing) && !typing.closest("[inert]") && (document.activeElement === document.body || document.activeElement === null)) {
    typing.focus({ preventScroll: true });
  }
  // A pane opening or closing moves first: terminals are fitted once, when it lands.
  const change = was.zoomed || workspace.zoomed !== null || terminalPanel.hidden !== false || stillWanted()
    ? null
    : paneChange(was.leaves, workspace.leaves().map((leaf) => leaf.id)) ?? (carried ? {} : null);
  if (carried && (!change || "added" in change || "gone" in change)) carried.line?.remove();
  // Not while another view covers the panel: fit() measures ~11x5 there (see refitVisiblePanes), and that size went
  // on to the session -- a remote tmux window shrunk to 11 columns, Claude redrawing its whole history at that width.
  // A pane a zoom hides is display:none: fit() would measure ~11x6 there too and send it (see refitVisiblePanes).
  if (!change && terminalPanel.hidden === false) {
    for (const key of workspace.visibleSessions()) {
      const view = terminals.get(key);
      if (view?.element.offsetWidth) view.fit.fit();
    }
  }
  // Rebuilt strips start scrolled to the left: bring each shown tab back into view.
  for (const shown of terminalPanel.querySelectorAll<HTMLElement>(".paneTab.shown")) {
    const strip = shown.parentElement!;
    strip.scrollLeft = Math.max(0, shown.offsetLeft + shown.offsetWidth - strip.clientWidth);
  }
  // The overlays were never touched (see positionFileOverlays), but their
  // panes' screen rects have, so they are lined up again every time this runs.
  positionFileOverlays();
  updateSplitLimits();
  saveLayout();
  showFocusMoved(was.focused);
  showTabsMoved(was.strips);
  if (change) movePanes(was, change, carried && !("added" in change) && !("gone" in change) ? carried : undefined);
  readTrail.paint();
  sendHookViews();
}

/** The sessions whose chat is on screen, told to main only when they change: it holds a question only for these. */
let hookViewsSent = "";
function sendHookViews(): void {
  // The bot page's chat counts as on screen, whatever the chat view setting says: that page has no terminal to answer in.
  const page = botPageChatKey();
  const shown = page === undefined ? workspace.visibleSessions() : [...workspace.visibleSessions(), page];
  // A question the person has begun to answer here (a step of its set, a box, words) stays held with the window away.
  const answering = (key: string) => answeringHere(key, hookList, hookSteps, chatViews.get(key));
  const chat = (key: string) => key === page || showsChat(key);
  const now = chatViewsNow(shown, chat, document.hidden || !document.hasFocus(), answering);
  const busy = now.filter(answering);
  // Every session with its chat on in a pane, shown or not: with a phone that answers held questions, main keeps those.
  const tabbed = workspace.leaves().flatMap((leaf) => leaf.tabs.flatMap((tab) => (tab.kind === "session" ? [tab.key] : [])));
  const open = chatViewsNow(new Set(page === undefined ? tabbed : [...tabbed, page]), chat, false);
  const text = JSON.stringify([now, busy, open]);
  if (text === hookViewsSent) return;
  hookViewsSent = text;
  cockpit.hookViews(now, busy, open);
}
for (const [target, name] of [[document, "visibilitychange"], [window, "focus"], [window, "blur"]] as const) target.addEventListener(name, sendHookViews);

interface PanesBefore {
  /** Every pane and split by id: where it was, the way its parent split runs, and whether anything follows it there. */
  spots: Map<string, { box: Box; direction: Direction; hasNext: boolean }>;
  leaves: string[];
  focused?: string;
  zoomed: boolean;
  /** Each pane's tab strip: where its underline was, and its tabs. */
  strips: Map<string, { ink?: { left: number; width: number }; tabs: Array<{ key: string; element: HTMLElement; width: number }> }>;
}

/** What a render is about to replace; the panes are rebuilt, so nothing else remembers it. */
function panesBefore(): PanesBefore {
  const origin = terminalPanel.getBoundingClientRect();
  const spots: PanesBefore["spots"] = new Map();
  for (const element of terminalPanel.querySelectorAll<HTMLElement>("[data-pane-id]")) {
    const { left, top, width, height } = element.getBoundingClientRect();
    spots.set(element.dataset.paneId!, {
      box: { left: left - origin.left, top: top - origin.top, width, height },
      direction: element.parentElement!.style.flexDirection as Direction,
      hasNext: element.nextElementSibling !== null,
    });
  }
  const focused = terminalPanel.querySelector<HTMLElement>(".paneLeaf.focused")?.dataset.paneId;
  const strips: PanesBefore["strips"] = new Map();
  for (const strip of terminalPanel.querySelectorAll<HTMLElement>(".paneTabs")) {
    const ink = strip.querySelector<HTMLElement>(".tabInk");
    const inkBox = ink && !ink.hidden ? ink.getBoundingClientRect() : undefined;
    strips.set(strip.parentElement!.dataset.paneId!, {
      // Off the screen rect, so an underline still on its way starts from where it is.
      ...(inkBox ? { ink: { left: inkBox.left - strip.getBoundingClientRect().left + strip.scrollLeft, width: inkBox.width } } : {}),
      tabs: [...strip.querySelectorAll<HTMLElement>(".paneTab:not(.tabGhost)")].map((element) => ({ key: element.dataset.tab!, element, width: element.offsetWidth })),
    });
  }
  return {
    strips,
    spots,
    leaves: paneShells().map((shell) => shell.dataset.paneId!),
    ...(focused ? { focused } : {}),
    zoomed: terminalPanel.classList.contains("zoomed"),
  };
}

/** The focus ring's change. The panes are new elements, so a CSS transition has nothing to start from. */
function showFocusMoved(was: string | undefined): void {
  const now = terminalPanel.querySelector<HTMLElement>(".paneLeaf.focused");
  if (now?.dataset.paneId === was) return;
  if (now) play(now, [{ borderColor: "transparent" }, { borderColor: "var(--live)" }], FAST);
  const left = was ? terminalPanel.querySelector(`.paneLeaf[data-pane-id="${CSS.escape(was)}"]`) : null;
  if (left) play(left, [{ borderColor: "var(--live)" }, { borderColor: "transparent" }], FAST);
}

/** The strips are new too: the underline goes from the last shown tab to this one, and a tab that left takes its width with it. */
function showTabsMoved(was: PanesBefore["strips"]): void {
  for (const strip of terminalPanel.querySelectorAll<HTMLElement>(".paneTabs")) {
    const before = was.get(strip.parentElement!.dataset.paneId!);
    const ink = strip.querySelector<HTMLElement>(".tabInk")!;
    const shown = strip.querySelector<HTMLElement>(".paneTab.shown");
    ink.hidden = !shown;
    if (shown) {
      const place = (left: number, width: number) => ({ width: `${width}px`, transform: `translateX(${left}px)` });
      const to = place(shown.offsetLeft, shown.offsetWidth);
      Object.assign(ink.style, to);
      if (before?.ink && (Math.abs(before.ink.left - shown.offsetLeft) > 0.5 || Math.abs(before.ink.width - shown.offsetWidth) > 0.5)) {
        play(ink, [place(before.ink.left, before.ink.width), to], MID);
      }
    }
    if (!before || stillWanted()) continue;
    const here = new Set([...strip.querySelectorAll<HTMLElement>(".paneTab")].map((tab) => tab.dataset.tab));
    before.tabs.forEach(({ key, element, width }, index) => {
      if (here.has(key)) return;
      element.classList.remove("shown");
      element.classList.add("tabGhost");
      element.inert = true;
      strip.insertBefore(element, strip.children[index] ?? ink);
      element.animate([{ width: `${width}px` }, { width: "0px", padding: "0px", borderRightWidth: "0px", opacity: 0 }], { duration: 140, easing: EASE }).onfinish = () => element.remove();
    });
  }
}

/** Where the pointer let go of what is being dropped: the divider runs out from there. */
let dropPoint: { x: number; y: number } | undefined;
/** What a render lets a move keep: when it was to land, and its line, which runs on. */
interface MoveLeft { until: number; line?: HTMLElement; lineMove?: Animation }
/** Ends the move under way, if one is, with the panes where they were going. A caller about to fit them itself says so, and gets what is left of it. */
let settlePanes: ((fit?: boolean) => MoveLeft | void) | undefined;

const boxStyle = ({ left, top, width, height }: Box) => ({ left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });

/**
 * A pane opened or closed: each pane goes from where it was to where the layout
 * now has it, and a line marks the edge that moves. Terminals are not touched
 * while it runs: each keeps its own size, clipped by its pane, and its wrapper
 * already has the final size, so a fit() from anywhere (a session opening in the
 * new pane) gets the right answer at once. The panes leave the flow for it, as
 * their sizes are not flex shares any more; renderPanes has measured what needed
 * the layout by then.
 */
function movePanes(was: PanesBefore, change: { added?: string; gone?: string }, left?: MoveLeft): void {
  const origin = terminalPanel.getBoundingClientRect();
  const relative = ({ left, top, width, height }: DOMRect): Box => ({ left: left - origin.left, top: top - origin.top, width, height });
  const shells = paneShells();
  const targets = shells.map((shell) => relative(shell.getBoundingClientRect()));
  const spotOf = (element: Element | null | undefined) => was.spots.get((element as HTMLElement | null)?.dataset?.paneId ?? "")?.box;

  let starts: Box[];
  let divider: ReturnType<typeof dividerMove> | undefined;
  const opened = change.added ? shells.findIndex((shell) => shell.dataset.paneId === change.added) : -1;
  const opener = shells[opened];
  if (opener) {
    const direction = opener.parentElement!.style.flexDirection as Direction;
    // Between siblings there is a handle.
    const start = openingBox(targets[opened]!, direction, spotOf(opener.nextElementSibling?.nextElementSibling), spotOf(opener.previousElementSibling?.previousElementSibling));
    starts = shells.map((shell, index) => index === opened ? start : was.spots.get(shell.dataset.paneId!)?.box ?? targets[index]!);
    const handle = [opener.nextElementSibling, opener.previousElementSibling].find((sibling) => sibling?.classList.contains("paneHandle"));
    if (handle) {
      const box = relative(handle.getBoundingClientRect());
      const row = direction === "row";
      const point = dropPoint ? (row ? dropPoint.y - origin.top : dropPoint.x - origin.left) : row ? box.top + box.height / 2 : box.left + box.width / 2;
      divider = dividerMove(direction, row ? start.left : start.top, row ? box.left + box.width / 2 : box.top + box.height / 2, row ? box.top : box.left, row ? box.height : box.width, point, true);
    }
  } else {
    starts = shells.map((shell, index) => was.spots.get(shell.dataset.paneId!)?.box ?? targets[index]!);
    const gone = change.gone ? was.spots.get(change.gone) : undefined;
    if (gone) {
      const row = gone.direction === "row";
      const near = row ? gone.box.left : gone.box.top;
      const far = near + (row ? gone.box.width : gone.box.height);
      const start = row ? gone.box.top : gone.box.left;
      const length = row ? gone.box.height : gone.box.width;
      divider = dividerMove(gone.direction, gone.hasNext ? far : near, gone.hasNext ? near : far, start, length, start + length / 2, false);
    }
  }

  const frozen = [...workspace.visibleSessions()].flatMap((key) => {
    const element = terminals.get(key)?.element;
    if (!element?.isConnected) return [];
    const { width, height } = element.getBoundingClientRect();
    element.style.width = width + "px";
    element.style.height = height + "px";
    return [element];
  });
  terminalPanel.classList.add("panesMoving");
  const duration = left ? Math.max(1, left.until - performance.now()) : MID;
  const until = performance.now() + duration;
  const moves = shells.map((shell, index) => {
    Object.assign(shell.style, boxStyle(targets[index]!));
    return shell.animate([boxStyle(starts[index]!), boxStyle(targets[index]!)], { duration, easing: EASE });
  });
  let line = left?.line;
  let lineMove = left?.lineMove;
  if (line) terminalPanel.append(line);
  else if (divider) {
    line = document.createElement("div");
    line.className = "paneDivider";
    Object.assign(line.style, boxStyle(divider.box));
    terminalPanel.append(line);
    lineMove = line.animate(divider.frames, { duration, easing: EASE });
  }
  const end = (fit = true): MoveLeft | void => {
    settlePanes = undefined;
    clearTimeout(timer);
    for (const move of moves) move.cancel();
    terminalPanel.classList.remove("panesMoving");
    for (const shell of shells) for (const side of ["left", "top", "width", "height"] as const) shell.style[side] = "";
    for (const element of frozen) element.style.width = element.style.height = "100%";
    if (!fit) return { until, ...(line ? { line } : {}), ...(lineMove ? { lineMove } : {}) };
    line?.remove();
    refitVisiblePanes();
  };
  // A timer and not the animation's end: that waits for a frame, which a minimized window does not draw.
  const timer = setTimeout(end, duration);
  settlePanes = end;
  // Files, Git and web tabs are laid over their panes from outside the tree, so they are walked along.
  if ([...workspace.files(), ...workspace.changes(), ...workspace.webs(), ...workspace.lapses()].some((item) => item.overlay && !item.overlay.hidden)) {
    const follow = (): void => {
      if (settlePanes !== end) return;
      positionFileOverlays();
      requestAnimationFrame(follow);
    };
    requestAnimationFrame(follow);
  }
}

/** Off until the last run's panes are back or declined: the empty screen behind that question must not be saved over them. */
let layoutSaves = false;
function startLayoutSaves(): void {
  if (layoutSaves) return;
  layoutSaves = true;
  saveLayout();
}

function saveLayout(): void {
  if (!layoutSaves) return;
  // Every session this run opened and the operator has not stopped: a stop
  // forgets its state, while one that dropped (or is torn down by a quit)
  // keeps it, so it still comes back.
  cockpit.saveLayout(JSON.stringify(layoutOf(savable(workspace.tree), Object.fromEntries(sessionExecutors), [...states.keys()])));
}

// Reverse lookup from a session key back to the node/repo pair that produced
// it, for the pane header label. Plan gap caught while implementing this
// task: renderPaneNode() (below) needs this, but no task in the split-terminal
// plan defined it -- confirmed with the plan's author, who traced it to a
// copy/paste slip from the sibling workflow-panel plan. Filled in here since
// this is where the first consumer lands.
/**
 * The cells a stretch of a terminal line's text covers. Korean and other wide
 * characters take two cells for one character, so a string offset alone puts
 * a link after them off by their count.
 */
function cellRange(row: IBufferLine | undefined, y: number): (index: number, length: number) => { start: { x: number; y: number }; end: { x: number; y: number } } {
  const starts: number[] = [];
  const ends: number[] = [];
  for (let x = 0; row && x < row.length; x++) {
    const cell = row.getCell(x);
    if (!cell || cell.getWidth() === 0) continue;
    // One per UTF-16 unit, as the string's offsets count: an emoji is two units in one cell.
    for (let unit = (cell.getChars() || " ").length; unit > 0; unit--) {
      starts.push(x + 1);
      ends.push(x + cell.getWidth());
    }
  }
  return (index, length) => ({
    start: { x: starts[index] ?? index + 1, y },
    end: { x: ends[index + length - 1] ?? index + length, y },
  });
}

/** The bots by their session key: a tab shows the name (the key holds only the slug), and reopening one knows its AI. */
const botsByKey = new Map<string, BotRow>();
function findByKey(key: string): { node: NodeConfig; repo: NodeConfig["repos"][number]; terminal: boolean; bot?: string } | undefined {
  const bot = botOfKey(key);
  for (const node of nodes) {
    for (const repo of node.repos) {
      if (bot !== undefined && sessionKey(node.id, repo.id, false, bot) === key) return { node, repo, terminal: false, bot };
      if (sessionKey(node.id, repo.id) === key) return { node, repo, terminal: false };
      if (sessionKey(node.id, repo.id, true) === key) return { node, repo, terminal: true };
    }
  }
  // The default 총괄's folder is Lepons' own, never in node.repos: its session is found by its bot.
  const chief = botsByKey.get(key);
  const node = chief?.repoId === CHIEF_REPO ? nodes.find((each) => each.id === chief.nodeId) : undefined;
  const repo = chief && botRepo<NodeConfig["repos"][number]>([], chief);
  return node && repo ? { node, repo, terminal: false, bot: chief!.slug } : undefined;
}

/**
 * Adjusts the two neighboring `sizes` entries as flex-grow ratios, same
 * pointerdown/pointermove/pointerup + rAF-throttle pattern already built for
 * dragging map cards (cockpit/src/renderer/map.ts) -- here applied to a
 * ratio pair instead of an {x,y} position.
 */
function makeResizeHandle(split: PaneSplit, index: number): HTMLElement {
  const handle = document.createElement("div");
  handle.className = "paneHandle paneHandle-" + split.direction;
  let dragState: { startClient: number; startA: number; startB: number; pxA: number; pxB: number; frameScheduled: boolean; delta: number } | null = null;

  // Mutates the two sibling panes directly instead of calling renderPanes()
  // -- a full rebuild on every drag frame would recreate this very handle
  // element mid-gesture, which drops its pointer capture (the browser fires
  // lostpointercapture the instant a captured element leaves the DOM) and
  // silently kills the rest of the drag after one frame.
  const apply = (): void => {
    if (!dragState) return;
    dragState.frameScheduled = false;
    // Side by side the floor stays what it was, a fifth of a share (in px at the press): MIN_DRAG_PX is a height.
    const least = split.direction === "row" && dragState.startA > 0 ? 0.2 * (dragState.pxA / dragState.startA) : undefined;
    const [a, b] = dragSizes(dragState.startA, dragState.startB, dragState.pxA, dragState.pxB, dragState.delta, least);
    split.sizes[index] = a;
    split.sizes[index + 1] = b;
    const prev = handle.previousElementSibling as HTMLElement | null;
    const next = handle.nextElementSibling as HTMLElement | null;
    if (prev) prev.style.flexGrow = String(a);
    if (next) next.style.flexGrow = String(b);
    positionFileOverlays();
  };

  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    handle.setPointerCapture(event.pointerId);
    // The two panes as they are now, read at the press: the window may have changed size or monitor since the last draw.
    const along = (element: Element | null) => {
      const box = element?.getBoundingClientRect();
      return box ? (split.direction === "row" ? box.width : box.height) : 0;
    };
    dragState = {
      startClient: split.direction === "row" ? event.clientX : event.clientY,
      startA: split.sizes[index]!,
      startB: split.sizes[index + 1]!,
      pxA: along(handle.previousElementSibling),
      pxB: along(handle.nextElementSibling),
      frameScheduled: false,
      delta: 0,
    };
  });
  handle.addEventListener("pointermove", (event) => {
    if (!dragState) return;
    const client = split.direction === "row" ? event.clientX : event.clientY;
    dragState.delta = client - dragState.startClient;
    if (!dragState.frameScheduled) {
      dragState.frameScheduled = true;
      requestAnimationFrame(apply);
    }
  });
  const end = (event: PointerEvent): void => {
    if (!dragState) return;
    handle.releasePointerCapture(event.pointerId);
    dragState = null;
    // One real rebuild now that the gesture is over -- re-fits every
    // affected terminal to its final size. Safe to destroy/recreate the
    // handle here since the drag is already finished.
    renderPanes();
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  return handle;
}

function renderPaneNode(node: PaneNode, multiPane: boolean): HTMLElement {
  if (node.kind === "split") {
    const box = document.createElement("div");
    box.className = "paneSplit";
    box.dataset.paneId = node.id;
    box.style.flexDirection = node.direction;
    node.children.forEach((child, index) => {
      const childEl = renderPaneNode(child, multiPane);
      childEl.style.flexGrow = String(node.sizes[index]);
      box.append(childEl);
      if (index < node.children.length - 1) box.append(makeResizeHandle(node, index));
    });
    return box;
  }

  const tab = shownTab(node);
  const key = tab?.kind === "session" ? tab.key : null;
  const file = tab?.kind === "file" ? tab.file : undefined;
  const shell = document.createElement("div");
  shell.className = "paneLeaf" + (multiPane && node.id === workspace.focused ? " focused" : "") + (node.id === workspace.zoomed ? " zoomed" : "");
  shell.dataset.paneId = node.id;
  shell.addEventListener(
    "pointerdown",
    (event) => {
      if ((event.target as HTMLElement).closest(".paneBtn, .paneTab, button.readBadge")) return;
      // In a chat the press keeps its own target: a redraw now moved it mid-press, and the click (a card's option,
      // the chip's menu, a "/" row) never came. The pane is marked focused only; the press focuses what it hit.
      if ((event.target as HTMLElement).closest(".chatView") && node.id !== workspace.focused) markFocused(node.id);
      else focusPane(node.id);
      // The press's own mousedown follows and drops focus to the page when what
      // was pressed cannot hold it, or was just redrawn. Typing still goes here.
      setTimeout(() => document.activeElement === document.body && workspace.leaf(node.id) && focusPane(node.id));
    },
    { capture: true },
  );

  const header = document.createElement("div");
  header.className = "paneHeader" + (workspace.canDragPane() ? " movable" : "");
  // Two rows: the head names the PC and folder and holds the pane's buttons;
  // the tab strip under it says only what each tab is. Both keep a
  // title bar's habits: their empty space double-clicks to maximize and
  // drags the window, as the rail's head and the top bar do -- except that the
  // head drags the pane itself when there is somewhere to drag it.
  const strip = document.createElement("div");
  strip.className = "paneTabs";
  const ink = document.createElement("div");
  ink.className = "tabInk";
  strip.append(...node.tabs.map((each, index) => tabButton(node, each, index)), ink);
  // The strip scrolls sideways; a plain wheel moves it too.
  strip.addEventListener("wheel", (event) => (strip.scrollLeft += event.deltaY || event.deltaX), { passive: true });
  for (const bar of [header, strip]) {
    bar.addEventListener("dblclick", (event) => {
      if (!(event.target as HTMLElement).closest("button")) cockpit.toggleMaximize();
    });
    // Moved by hand rather than as a drag region: a drag region swallows the
    // clicks that focus the pane.
    bar.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
      if (bar === header && workspace.canDragPane()) return startPaneDrag(node.id, event);
      let moved = false;
      bar.setPointerCapture(event.pointerId);
      const move = (e: PointerEvent) => {
        const dx = e.screenX - event.screenX;
        const dy = e.screenY - event.screenY;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        cockpit.moveWindow(dx, dy, !moved);
        moved = true;
      };
      bar.addEventListener("pointermove", move);
      bar.addEventListener("pointerup", () => bar.removeEventListener("pointermove", move), { once: true });
    });
  }
  const found = key ? findByKey(key) : undefined;
  const label = document.createElement("span");
  label.className = "name";
  label.textContent = node.project ? projectLabel(node.project) : "";
  attachHover(label, () => [label.scrollWidth > label.clientWidth ? label.textContent : "", workspace.canDragPane() ? t("pane.drag") : ""].filter(Boolean).join(" · "));
  const project = node.project ? findByKey(node.project) : undefined;
  const band = node.project ? paneBands.get(bandKey(node.project)) : undefined;
  if (band !== undefined) header.style.setProperty("--band-h", String(BAND_HUES[band]));
  header.append(label);
  if (file) {
    const textButton = (text: string, run: () => void): HTMLButtonElement => {
      const button = document.createElement("button");
      button.className = "paneBtn text";
      button.textContent = text;
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        run();
      });
      return button;
    };
    // Text opens in the editor; Save shows only while there is something to
    // save. Markdown, HTML and tables can still flip to their rendered view and back.
    const rendered = ["markdown", "html", "table"].includes(fileKind(file.name));
    if (file.editing) {
      const save = textButton(t("edit.save"), () => void saveEdit(file, false));
      save.hidden = !file.editing.dirty;
      saveButtons.set(file, save);
      header.append(save);
      if (rendered) header.append(textButton(t("edit.view"), () => void stopEdit(file)));
    } else if (rendered) {
      header.append(textButton(t("edit.edit"), () => void startEdit(file)));
    }
    const save = document.createElement("button");
    save.className = "paneBtn";
    save.textContent = "⤓";
    save.title = t("files.download");
    save.addEventListener("click", (event) => {
      event.stopPropagation();
      void saveFile(file);
    });
    header.append(save);
  }

  // While a remote port is forwarded here, its pane says so: the globe
  // reopens the page, × closes the forward.
  const forwardKey = key;
  const forwarded = forwardKey && !file ? findByKey(forwardKey) : undefined;
  for (const port of forwardKey && forwarded ? (sessionForwards.get(forwardKey) ?? []) : []) {
    const chip = document.createElement("span");
    chip.className = "forwardChip";
    const open = document.createElement("button");
    open.className = "paneBtn text";
    open.append(lucideIcon("externalLink"), String(port));
    attachHover(open, () => t("link.forwardOpen", { port: String(port) }));
    open.addEventListener("click", (event) => {
      event.stopPropagation();
      void cockpit.openLink(forwarded!.node.id, `http://localhost:${port}/`);
    });
    const close = document.createElement("button");
    close.className = "paneBtn";
    close.textContent = "×";
    attachHover(close, () => t("link.forwardClose"));
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      cockpit.closeForward(forwarded!.node.id, port);
      sessionForwards.get(forwardKey!)?.delete(port);
      renderPanes();
    });
    chip.append(open, close);
    header.append(chip);
  }

  // These two are the pane's, not the shown tab's: a pane holds one folder,
  // so one agent, and a button that waited for its tab to be in front went
  // unseen while a file or the terminal was.
  const flagged = (set: { has(key: string): boolean }) => node.tabs.find((each) => each.kind === "session" && set.has(each.key)) as Extract<PaneTab, { kind: "session" }> | undefined;
  const restartKey = flagged(mcpRestart)?.key;
  if (restartKey) {
    const apply = document.createElement("button");
    apply.className = "paneBtn text attention";
    apply.textContent = t("mcp.apply");
    attachHover(apply, () => t(mcpRestart.get(restartKey) === "heal" ? "mcp.healHint" : "mcp.applyHint"));
    apply.addEventListener("click", (event) => {
      event.stopPropagation();
      restartForMcp(restartKey);
    });
    header.append(apply);
  }

  const terminal = document.createElement("button");
  terminal.className = "paneBtn text";
  terminal.textContent = ">_";
  terminal.title = t("pane.terminal");
  terminal.hidden = node.project === null;
  terminal.addEventListener("click", (event) => {
    event.stopPropagation();
    if (node.project !== null) openTerminal(node.project);
  });
  // One pane over the whole area, the layout kept behind it: what a smaller
  // screen calls for, without closing anything.
  const zoom = document.createElement("button");
  zoom.className = "paneBtn";
  zoom.textContent = node.id === workspace.zoomed ? "⤡" : "⤢";
  zoom.title = t(node.id === workspace.zoomed ? "pane.unzoom" : "pane.zoom");
  zoom.hidden = !multiPane;
  zoom.addEventListener("click", (event) => {
    event.stopPropagation();
    workspace.toggleZoom(node.id);
    focusPane(node.id);
    // focusPane skips the redraw for the pane already in focus.
    renderPanes();
  });
  const close = document.createElement("button");
  close.className = "paneBtn";
  close.textContent = "×";
  close.title = t("pane.close");
  // An empty pane that would not close: the last one, or a grid's cell (it stays, to keep the grid).
  close.hidden = (workspace.tree.kind === "leaf" || workspace.isGrid()) && node.tabs.length === 0;
  close.addEventListener("click", async (event) => {
    event.stopPropagation();
    // Every unsaved file asked about first; sessions keep running in the rail.
    for (const each of [...node.tabs]) if (each.kind === "file" && !(await confirmDiscard(each.file))) return;
    // The pane may have gone while a question waited.
    if (!workspace.leaf(node.id)) return;
    if (workspace.tree.kind !== "leaf") return closePane(node.id);
    while (node.tabs.length > 0) removeTab(node, 0);
    activeKey = undefined;
    renderPanes();
    renderRail();
  });
  // The folder's Git tab: branches, worktrees (add, 원본에 반영, remove) and changes, on every folder's pane.
  const git = document.createElement("button");
  git.className = "paneBtn";
  git.append(lucideIcon("gitBranchPlus"));
  git.title = t("changes.tab");
  git.hidden = !project;
  git.addEventListener("click", (event) => {
    event.stopPropagation();
    if (project) openChanges(project.node.id, project.repo.id);
  });
  // A blank web tab in this pane, its address box ready to type in.
  const globe = document.createElement("button");
  // paneWeb: the tour points at it.
  globe.className = "paneBtn paneWeb";
  globe.append(lucideIcon("globe"));
  globe.title = t("web.open");
  globe.addEventListener("click", (event) => {
    event.stopPropagation();
    workspace.focus(node.id);
    const web = openWebTab(node.project ?? localNodeId, "about:blank");
    if (web) toolbarOf(web)?.querySelector<HTMLInputElement>(".webAddress")?.focus();
  });
  header.append(git, globe, terminal, zoom, close);
  shell.append(header, strip);

  const slot = document.createElement("div");
  slot.className = "paneSlot";
  if (file || tab?.kind === "changes" || tab?.kind === "web" || tab?.kind === "lapse") {
    // Left empty: the tab's overlay covers this slot from outside the pane
    // tree, and with no terminal here no keystroke can reach one unseen.
  } else if (key) {
    const view = terminalFor(key);
    const spot = spotOf(view.element);
    // Open on the bot page's 대화 tab: the page holds its chat (or a chatless AI's terminal), and the pane says so.
    const onPage = key === botPageChatKey();
    const note = sessionNotes.get(key);
    if (!onPage || chatCapable(key)) {
      view.element.style.position = "relative";
      view.element.style.left = "";
      view.element.style.top = "";
      slot.append(spot);
    }
    // Over a session that is not running, the note is the pane: centred, as the empty pane is. Over a running one its
    // lines lie on top of the terminal, taking no room from it: a terminal made shorter and taller again has its
    // CLI draw its whole screen anew each time, which came out broken.
    const notes = document.createElement("div");
    notes.className = "paneNotes";
    const lay = (text: string, actions: NoteAction[]) => {
      const bar = document.createElement("div");
      bar.className = "note paneNotice sessionNote";
      bar.append(text, ...noteButtons(actions, false));
      notes.prepend(bar);
    };
    if (note && states.get(key)?.kind === "ready") {
      lay(note.text, note.actions);
    } else if (note) {
      slot.append(paneMessage(note.text, note.actions));
    }
    // Sent here from the chat to answer: a way back, whatever the screen shows, a notice on the pane too.
    if (answeringInTerminal.has(key)) {
      lay(t(answeringInTerminal.get(key)?.screen ? "chat.screenHere" : "chat.answeringHere"), [[t("chat.backToChat"), () => void leaveForChat(key)]]);
    }
    const auto = autoAnswers.get(key);
    if (auto && !note) {
      const time = new Date(auto.at).toLocaleTimeString(currentLocale, { hour: "2-digit", minute: "2-digit" });
      lay(t("auto.note", { time, n: auto.n, option: auto.option }), [[t("auto.keep"), () => keepWaiting(key)]]);
    }
    if (notes.childElementCount > 0) slot.append(notes);
    // The chat goes over the terminal, which stays laid out at its size underneath (never display:none: a terminal
    // measured at nothing resizes the session, and the phone reads its menus off that screen).
    const chatting = !onPage && showsChat(key);
    if (spot.parentElement === slot) view.element.inert = chatting || onPage;
    if (onPage) {
      const cover = document.createElement("div");
      cover.className = "chatCover";
      cover.append(paneMessage(t("bots.onPage"), [], false));
      if (spot.parentElement === slot) spot.before(cover);
      else slot.append(cover);
    } else if (chatting) {
      const cover = document.createElement("div");
      cover.className = "chatCover";
      // The notes stay readable over the chat, above it: it gives them room (.chatCover > .paneNotes).
      if (notes.childElementCount > 0) cover.append(notes);
      cover.append(spotOf(chatFor(key).element));
      spot.before(cover);
    }
  } else {
    slot.append(paneMessage(t("pane.empty"), [[t("guide.open"), () => void openGuide()]], false));
  }
  shell.append(slot);
  return shell;
}

/** "PC · folder", or the PC alone for its loose files. */
function projectLabel(project: string): string {
  const found = findByKey(project);
  if (found) return `${machineLabel(found.node)} · ${found.repo.label}`;
  const node = nodes.find((candidate) => candidate.id === project);
  return node ? machineLabel(node) : project;
}

/** A project's plain terminal as a tab: the folder's, or for a PC alone its home one. */
function openTerminal(project: string): void {
  const found = findByKey(project);
  const node = found?.node ?? nodes.find((candidate) => candidate.id === project);
  if (node) void activate(node.id, found?.repo.id ?? null, true);
}

function tabButton(leaf: PaneLeaf, tab: PaneTab, index: number): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "paneTab" + (index === leaf.active ? " shown" : "");
  button.dataset.tab = tab.kind === "session" ? tab.key
    : tab.kind === "file" ? `${tab.file.nodeId}|${tab.file.path}`
    : tab.kind === "web" ? webTabId(tab.web) : tab.kind === "lapse" ? `lapse|${tab.lapse.nodeId}|${tab.lapse.repoId}` : `changes|${tab.changes.nodeId}|${tab.changes.repoId}`;
  const name = document.createElement("span");
  name.className = "tabName";
  if (tab.kind === "session") {
    const found = findByKey(tab.key);
    const executor = sessionExecutors.get(tab.key) ?? (found?.terminal ? "shell" : found?.node.agent);
    name.textContent = found?.bot !== undefined ? botTabName(botsByKey.get(tab.key)?.name ?? found.bot) : executor === "shell" || !executor ? t("session.shell") : agents[executor].label + accountSuffix(tab.key);
    // The session's lamp, kept current by paintLamps(): amber while it waits.
    const lamp = document.createElement("span");
    lamp.className = "lamp";
    statusLamp(lamp, tab.key);
    attachHover(lamp, () => t(`status.${lamp.dataset.status}`));
    // Marked too, so the head's reconnect button points at a tab.
    button.classList.toggle("attention", mcpRestart.has(tab.key));
    button.append(lamp, name);
  } else if (tab.kind === "changes") {
    const { nodeId, repoId } = tab.changes;
    name.textContent = tabLabel(changeCounts.get(sessionKey(nodeId, repoId)) ?? null);
    attachHover(name, () => findByKey(sessionKey(nodeId, repoId))?.repo.label ?? repoId);
    button.append(name);
  } else if (tab.kind === "lapse") {
    const { nodeId, repoId } = tab.lapse;
    // Looked at once it is the pane's own tab: amber no more.
    if (index === leaf.active) tab.lapse.fresh = false;
    const files = lapses.get(sessionKey(nodeId, repoId))?.files.length ?? 0;
    name.textContent = files > 0 ? `${t("lapse.tab")} ${files}` : t("lapse.tab");
    button.classList.toggle("attention", tab.lapse.fresh === true);
    attachHover(name, () => t("lapse.hint"));
    button.append(lucideIcon("play"), name);
  } else if (tab.kind === "web") {
    const web = tab.web;
    name.textContent = web.title || hostLabel(web.url) || addressName(web.url) || t("web.newTab");
    attachHover(name, () => withoutCredentials(web.url));
    if (drivenWeb(web)) {
      const badge = document.createElement("span");
      badge.className = "driveBadge";
      badge.textContent = "◉";
      badge.setAttribute("aria-label", t("drive.badge"));
      button.append(badge);
    }
    button.append(name);
    const node = nodes.find((candidate) => candidate.id === web.nodeId);
    if (node && node.kind !== "local") {
      const machine = document.createElement("span");
      machine.className = "tabMachine";
      machine.textContent = machineLabel(node);
      button.append(machine);
    }
  } else {
    name.textContent = tab.file.name;
    attachHover(name, () => tab.file.path);
    button.classList.toggle("dirty", tab.file.editing?.dirty === true);
    tabButtons.set(tab.file, button);
    button.append(name);
  }
  const close = document.createElement("span");
  close.className = "tabClose";
  close.textContent = "×";
  attachHover(close, () => t(tab.kind === "session" ? "tabs.closeSession" : "tabs.close"));
  button.append(close);
  button.addEventListener("pointerdown", (event) => {
    if (event.button === 0 && !(event.target as HTMLElement).closest(".tabClose")) startTabDrag(leaf, index, event);
  });
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    if (suppressClick) return void (suppressClick = false);
    if ((event.target as HTMLElement).closest(".tabClose")) void closeTab(leaf, index);
    else showTab(leaf, index);
  });
  // The middle button closes, as in a browser.
  button.addEventListener("auxclick", (event) => {
    if (event.button === 1) void closeTab(leaf, index);
  });
  return button;
}

/** Brings a tab to the front of its pane, and the pane into focus. */
function showTab(leaf: PaneLeaf, index: number): void {
  // Pressed again where it is in front already, it may have been made small on purpose.
  const came = leaf.active !== index;
  workspace.showTab(leaf, index);
  if (came && leaf.tabs[index]?.kind === "lapse") workspace.zoomLapse(leaf.id);
  const key = shownKey(leaf);
  if (key) activityOf(key).waiting = false;
  focusPane(leaf.id, true);
}

/** A tab's ×: a file asks about unsaved edits; a session keeps running in the rail, except a PC's home terminal, which stops. An emptied pane closes, unless it is the last. */
async function closeTab(leaf: PaneLeaf, index: number): Promise<void> {
  const tab = leaf.tabs[index];
  if (!tab || (tab.kind === "file" && !(await confirmDiscard(tab.file)))) return;
  const home = homeTerminal(tab, (id) => nodes.some((node) => node.id === id));
  if (home !== undefined) {
    try {
      await cockpit.stopSession(home, null);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      states.set(home, { kind: "closed", reason: "spawn_failed", detail: t("session.stopFailed", { detail }) });
      renderRail();
      return;
    }
  }
  // Tabs may have moved, or the pane gone, while a question waited.
  index = leaf.tabs.indexOf(tab);
  if (index < 0 || !workspace.leaf(leaf.id)) return;
  removeTab(leaf, index);
  if (home !== undefined) forgetSessions((key) => key === home);
  if (workspace.emptied(leaf)) return closePane(leaf.id);
  if (leaf.id === workspace.focused) activeKey = shownKey(leaf) ?? undefined;
  renderPanes();
  renderRail();
}

/**
 * Follows a press as a drag once it has gone 4px. Window listeners, not capture:
 * a render may replace what was pressed. Over an iframe overlay the pointer
 * still counts: overlays stop taking pointer events while dragging
 * (#terminal.tabDragging ~ .fileOverlay). Escape cancels. `drop` says whether it
 * landed, having rendered; if not, the panes are drawn back as they were.
 */
function trackDrag(down: PointerEvent, begin: () => void, over: (event: PointerEvent) => void, drop: () => boolean): void {
  const move = (event: PointerEvent) => {
    // The release never came: the window lost the mouse mid-drag (Alt+Tab).
    if (!(event.buttons & 1)) return end(false);
    if (!dragging) {
      if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 4) return;
      settlePanes?.();
      dragging = true;
      terminalPanel.classList.add("tabDragging");
      begin();
    }
    over(event);
  };
  const end = (dropped: boolean) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("keydown", key, true);
    const dragged = dragging;
    dragging = false;
    terminalPanel.classList.remove("tabDragging");
    // One-shot, and cleared after this event turn: a drop that re-rendered the
    // button gets no click at all, and the flag must not eat the next real one.
    if (dragged) {
      suppressClick = true;
      setTimeout(() => (suppressClick = false));
    }
    if (!(dragged && dropped && drop()) && (renderPending || dragged)) renderPanes();
    renderPending = false;
  };
  const up = (event: PointerEvent) => {
    dropPoint = { x: event.clientX, y: event.clientY };
    end(true);
    dropPoint = undefined;
  };
  const key = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      end(false);
    }
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("keydown", key, true);
}

const paneShells = () => [...terminalPanel.querySelectorAll<HTMLElement>(".paneLeaf")];

/** Drags a tab by pointer, the way the handles resize panes. */
function startTabDrag(from: PaneLeaf, index: number, down: PointerEvent): void {
  const tab = from.tabs[index]!;
  const project = from.project!;
  let target: { leaf: PaneLeaf; zone: Zone } | null = null;
  // A grid keeps its shape: its edges take a tab as its middle does.
  const grid = workspace.isGrid();
  /** Over its own pane's tab strip: the place among its tabs it would go, before the tab at this index. */
  let reorderAt: number | null = null;
  const clearMarks = () => {
    for (const mark of terminalPanel.querySelectorAll(".paneTab.dropBefore, .paneTab.dropAfter")) mark.classList.remove("dropBefore", "dropAfter");
  };
  trackDrag(down, () => {
    for (const shell of paneShells()) {
      const leaf = workspace.leaf(shell.dataset.paneId!)!;
      const ok = leaf.project === null || leaf.project === project;
      shell.classList.toggle("dropOk", ok);
      shell.classList.toggle("dropDenied", !ok);
      shell.dataset.denied = ok ? "" : t("tabs.otherProject");
    }
  }, (event) => {
    target = null;
    reorderAt = null;
    clearMarks();
    // Along its own pane's tab strip a tab changes place among the others; anywhere else it moves or splits as before.
    const home = paneShells().find((shell) => shell.dataset.paneId === from.id);
    const homeStrip = home?.querySelector<HTMLElement>(".paneTabs");
    const stripRect = homeStrip?.getBoundingClientRect();
    if (homeStrip && stripRect && event.clientY >= stripRect.top && event.clientY <= stripRect.bottom && event.clientX >= stripRect.left && event.clientX <= stripRect.right) {
      const buttons = [...homeStrip.querySelectorAll<HTMLElement>(".paneTab:not(.tabGhost)")];
      const before = buttons.findIndex((button) => { const box = button.getBoundingClientRect(); return event.clientX < box.left + box.width / 2; });
      reorderAt = before === -1 ? buttons.length : before;
      if (reorderAt === index || reorderAt === index + 1) reorderAt = null;
      else if (reorderAt < buttons.length) buttons[reorderAt]!.classList.add("dropBefore");
      else buttons.at(-1)?.classList.add("dropAfter");
      for (const shell of paneShells()) shell.dataset.zone = "";
      return;
    }
    for (const shell of paneShells()) {
      const rect = shell.getBoundingClientRect();
      const strip = shell.querySelector(".paneTabs")!.getBoundingClientRect().bottom;
      const edge = dropZone(rect, event.clientX, event.clientY, strip);
      const zone = grid && edge ? "center" : edge;
      const leaf = workspace.leaf(shell.dataset.paneId!)!;
      const allowed = zone !== null && dropAllowed(leafView(leaf), zone, project, leafView(from), MAX_TABS,
        zone === "center" || splitBlocked(leaf.id, zone === "right" ? "row" : "column") === null);
      shell.dataset.zone = zone && allowed ? zone : "";
      // A lit pane refusing the middle is full: say so there, and clear it once the pointer leaves the middle.
      if (shell.classList.contains("dropOk")) shell.dataset.denied = zone === "center" && !allowed ? t(grid ? "tabs.fullGrid" : "tabs.full") : "";
      if (zone && allowed) target = { leaf, zone };
    }
  }, () => {
    clearMarks();
    if (reorderAt !== null) {
      workspace.reorderTab(from, index, reorderAt);
      renderPanes();
      saveLayout();
      return true;
    }
    if (!target) return false;
    moveTab(from, index, target.leaf, target.zone, tab);
    return true;
  });
}

/**
 * Drags a whole pane by its head: onto another's middle the two change places,
 * onto its right or bottom edge it moves there. Sessions are not touched: the
 * one render after the drop moves their elements and fits them once.
 */
function startPaneDrag(paneId: string, down: PointerEvent): void {
  let target: { id: string; zone: Zone } | null = null;
  const room = (id: string, direction: Direction) => splitBlocked(id, direction, paneId) === null;
  // A grid keeps its shape: dropped on an edge, the pane changes places as on the middle (an empty cell too).
  const grid = workspace.isGrid();
  trackDrag(down, () => {
    for (const shell of paneShells()) {
      shell.classList.toggle("dropOk", shell.dataset.paneId !== paneId);
      shell.classList.toggle("dragSource", shell.dataset.paneId === paneId);
    }
  }, (event) => {
    target = null;
    for (const shell of paneShells()) {
      const id = shell.dataset.paneId!;
      const strip = shell.querySelector(".paneTabs")!.getBoundingClientRect().bottom;
      const edge = id === paneId ? null : dropZone(shell.getBoundingClientRect(), event.clientX, event.clientY, strip);
      const zone = grid && edge ? "center" : edge;
      const allowed = zone !== null && workspace.paneDropAllowed(paneId, id, zone, room);
      shell.dataset.zone = allowed ? zone : "";
      shell.dataset.denied = zone && zone !== "center" && !room(id, zone === "right" ? "row" : "column") ? t("pane.splitNarrow") : "";
      if (allowed) target = { id, zone };
    }
  }, () => {
    if (!target || !workspace.dropPane(paneId, target.id, target.zone, room)) return false;
    focusPane(paneId, true);
    return true;
  });
}

/**
 * A project row is dragged natively, as its reordering is, not by trackDrag: the
 * same drag can end on the rail or in the panes, and Esc is the browser's. While
 * it lasts the panes hold still, and overlays let it through, as under trackDrag.
 */
function beginProjectDrag(): void {
  // Its row's mouseleave does not come, and a drop renders the row away.
  hideTip();
  settlePanes?.();
  dragging = true;
  terminalPanel.classList.add("tabDragging", "projectDragging");
  for (const shell of paneShells()) shell.classList.add("dropOk");
}

function markProjectDrop(landing: Landing | null, denied?: string): void {
  const lit = landing && ("pane" in landing ? landing.pane : landing.split);
  for (const shell of paneShells()) {
    shell.dataset.zone = landing && shell.dataset.paneId === lit ? ("pane" in landing ? "center" : landing.side) : "";
    shell.dataset.denied = denied && shell.dataset.paneId === denied ? t(noRoomReason(denied)) : "";
  }
}

function endProjectDrag(): void {
  const project = railDrag?.project;
  railDrag = undefined;
  if (!project) return;
  dragging = false;
  terminalPanel.classList.remove("tabDragging", "projectDragging");
  for (const shell of paneShells()) shell.classList.remove("dropOk");
  markProjectDrop(null);
  if (renderPending) renderPanes();
  renderPending = false;
}

// A rail render can take the dragged row away, and its dragend with it: the first move with the button up ends the drag.
window.addEventListener("pointermove", (event) => {
  if (!(event.buttons & 1)) endProjectDrag();
});

const noRoomReason = (paneId: string) => splitBlocked(paneId, "row") ?? splitBlocked(paneId, "column") ?? "pane.noRoom";

function projectTarget(event: DragEvent): { paneId: string; zone: ProjectZone } | null {
  for (const shell of paneShells()) {
    const zone = projectZone(shell.getBoundingClientRect(), event.clientX, event.clientY);
    if (zone) return { paneId: shell.dataset.paneId!, zone };
  }
  return null;
}

/** Workspace.landing; in a grid an edge counts as the middle, and where that has no room an empty cell takes it. */
function projectLanding(key: string, paneId: string, zone: ProjectZone): Landing | null {
  const grid = workspace.isGrid();
  const landing = workspace.landing(projectOf(key), { kind: "session", key }, paneId, grid ? "center" : zone, (id, direction) => splitBlocked(id, direction) === null, autoSplitWay);
  const empty = grid ? workspace.leaves().find((leaf) => leaf.project === null) : undefined;
  return landing ?? (empty ? { pane: empty.id } : null);
}

// Both: an update that enters a new element fires only dragenter, and a drop then would be refused.
for (const type of ["dragenter", "dragover"] as const) {
  terminalPanel.addEventListener(type, (event) => {
    const project = railDrag?.project;
    if (!project) return;
    const target = projectTarget(event);
    if (!target) return markProjectDrop(null);
    event.preventDefault();
    const landing = projectLanding(sessionKey(project.nodeId, project.repoId), target.paneId, target.zone);
    // A full grid that can grow takes it in a cell not there yet (dropProject): nothing lights, nothing is refused.
    markProjectDrop(landing, landing || grownGrid() ? undefined : target.paneId);
  });
}
terminalPanel.addEventListener("dragleave", (event) => {
  if (railDrag?.project && !terminalPanel.contains(event.relatedTarget as Node | null)) markProjectDrop(null);
});
terminalPanel.addEventListener("drop", (event) => {
  const project = railDrag?.project;
  const target = project && projectTarget(event);
  if (!target) return;
  event.preventDefault();
  endProjectDrag();
  dropPoint = { x: event.clientX, y: event.clientY };
  void dropProject(project.nodeId, project.repoId, target.paneId, target.zone).finally(() => (dropPoint = undefined));
});

/** Lands a dragged tab: into `to` (reordered when it is the same pane), or a new pane split off at that edge. */
function moveTab(from: PaneLeaf, index: number, to: PaneLeaf, zone: Zone, tab: PaneTab): void {
  // Dropped on its own pane's middle it goes last; along its own tab strip startTabDrag reorders it in place.
  const landing = workspace.moveTab(from, index, to, zone, tab, (id, direction) => splitBlocked(id, direction) === null);
  activeKey = shownKey(landing) ?? undefined;
  renderPanes();
  renderRail();
}

/** Buttons for a pane's message; the first is the one to press, when `primary`. */
function noteButtons(actions: NoteAction[], primary: boolean): HTMLButtonElement[] {
  return actions.map(([label, run, icon], index) => {
    const button = document.createElement("button");
    button.type = "button";
    if (primary && index === 0) button.className = "go";
    if (icon) {
      button.classList.add("noteIcon");
      button.title = label;
      button.setAttribute("aria-label", label);
      button.append(lucideIcon(icon));
    } else button.textContent = label;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      run();
    });
    return button;
  });
}

/** A message filling an empty or stopped pane: text, then its buttons, centred. */
function paneMessage(text: string, actions: NoteAction[], primary = true): HTMLElement {
  const box = document.createElement("div");
  box.className = "paneMessage";
  const line = document.createElement("p");
  line.textContent = text;
  const row = document.createElement("div");
  row.className = "row";
  row.append(...noteButtons(actions, primary));
  box.append(line, row);
  return box;
}

/** focusPane without the redraw or the keyboard: the focus ring, the rail and the top bar follow. */
function markFocused(paneId: string): void {
  const was = terminalPanel.querySelector<HTMLElement>(".paneLeaf.focused")?.dataset.paneId;
  workspace.focus(paneId);
  const leaf = workspace.leaf(paneId);
  activeKey = (leaf && shownKey(leaf)) ?? undefined;
  refreshUsageOf(activeKey);
  const several = paneShells().length > 1;
  for (const shell of paneShells()) shell.classList.toggle("focused", several && shell.dataset.paneId === paneId);
  showFocusMoved(was);
  updateSplitLimits();
  renderRail();
  saveLayout();
}

/** `redraw` when the pane's tab changed: already in focus, it would skip the render. */
function focusPane(paneId: string, redraw = false): void {
  const leaf = workspace.leaf(paneId);
  const key = leaf ? shownKey(leaf) : null;
  const editing = leaf ? shownFile(leaf)?.editing : undefined;
  const web = leaf ? shownWeb(leaf) : undefined;
  const focusInside = () =>
    editing ? editing.view.focus() : web ? focusWeb(web) : key && (showsChat(key) ? chatViews.get(key)?.focus() : terminals.get(key)?.term.focus());
  if (paneId === workspace.focused && !redraw) return void focusInside();
  workspace.focus(paneId);
  activeKey = key ?? undefined;
  refreshUsageOf(key);
  renderPanes();
  renderRail();
  focusInside();
}

/** The cell FitAddon measures by too; xterm has no public getter for it. */
function cellSize(): { width: number; height: number } {
  for (const { term } of terminals.values()) {
    const core = (term as unknown as { _core?: { _renderService?: { dimensions?: { css?: { cell?: { width: number; height: number } } } } } })._core;
    const cell = core?._renderService?.dimensions?.css?.cell;
    if (cell?.width && cell.height) return cell;
  }
  // ponytail: no terminal opened yet -- roughly Cascadia Mono at 13px.
  return { width: 8, height: 17 };
}

/** To be measured: a pane on its way would answer with where it is now. */
function paneShell(paneId: string): HTMLElement | null {
  settlePanes?.();
  return terminalPanel.querySelector<HTMLElement>(`[data-pane-id="${paneId}"]`);
}

/**
 * Why this pane cannot be split that way, or null when it can. With `moving`,
 * that pane takes the new place: the count stays, so the cap is not in the way.
 */
function splitBlocked(paneId: string, direction: Direction, moving?: string): string | null {
  // A grid picked with 칸 배치 keeps its shape: it grows a cell instead (growGrid), and a drop at an edge lands in the middle.
  if (workspace.isGrid()) return "pane.noRoom";
  if (!moving && workspace.leaves().length >= MAX_PANES) return "pane.splitMax";
  // Splitting the way its split already runs adds an equal sibling there
  // (three side by side, not a half and two quarters), so measure that split.
  const { area, parts, sharing } = workspace.splitArea(paneId, direction, moving);
  const rect = paneShell(area)?.getBoundingClientRect();
  // Behind another view there is nothing to measure: only the cap applies.
  if (!rect?.width) return null;
  const cell = cellSize();
  return canSplit(rect.width, rect.height, cell.width, cell.height, direction, parts, sharing) ? null : "pane.splitNarrow";
}

/**
 * Marks the panes already smaller than a usable terminal -- a shrunk window or
 * a layout restored on a smaller screen keeps every pane; the operator decides
 * which to close. Over the map, guide or workflow there are no panes to lay out.
 */
function updateSplitLimits(): void {
  paneLayoutButton.disabled = terminalPanel.hidden !== false;
  paneLayoutButton.title = t("pane.layout");
  if (paneLayoutButton.disabled) closeLayoutPicker(false);
  // Sessions opening or closing under an open board change what it can pick.
  else if (!layoutPicker.hidden) markLayoutCells();
  const cell = cellSize();
  for (const shell of terminalPanel.querySelectorAll<HTMLElement>(".paneLeaf")) {
    const { width, height } = shell.getBoundingClientRect();
    if (!width) return;
    const slot = shell.querySelector<HTMLElement>(".paneSlot")!;
    slot.dataset.small = t("pane.tooSmall");
    slot.classList.toggle("tooSmall", !paneFits(width, height, cell.width, cell.height));
  }
}

/**
 * The way a pane opened for the operator can split: along its longer side
 * first, so a portrait monitor stacks panes, then the other way.
 */
function autoSplitWay(paneId: string): Direction | null {
  const rect = paneShell(paneId)?.getBoundingClientRect();
  const order = rect?.width ? splitOrder(rect.width, rect.height) : (["row", "column"] as const);
  return order.find((direction) => splitBlocked(paneId, direction) === null) ?? null;
}

/** The panes' area in px; behind another view, with nothing to measure, the window stands in for it. */
function layoutArea(): { width: number; height: number } {
  const rect = terminalPanel.getBoundingClientRect();
  return rect.width ? rect : { width: innerWidth, height: innerHeight };
}

/** Why cols × rows cannot be laid out now (grid.ts gridBlocked), as the line to show; null when it can. */
function layoutBlocked(cols: number, rows: number): string | null {
  const { width, height } = layoutArea();
  const cell = cellSize();
  const open = workspace.leaves().filter((leaf) => leaf.tabs.length > 0).length;
  const why = gridBlocked(cols, rows, open, width, height, cell.width, cell.height);
  return why === null ? null : typeof why === "string" ? t(why) : t("pane.layoutClose", { n: why.close });
}

/** The picked grid one step bigger that still fits (grid.ts nextGrid); null when there is no grid or no room to grow. */
function grownGrid(): { cols: number; rows: number } | null {
  const grid = workspace.isGrid() ? gridOf(workspace.tree) : null;
  if (!grid) return null;
  const { width, height } = layoutArea();
  return nextGrid(grid.cols, grid.rows, width / grid.cols, height / grid.rows, (cols, rows) => layoutBlocked(cols, rows) === null);
}

/**
 * A grid with no cell to spare grows one (grownGrid), where a split layout would split. False when it cannot; then
 * nothing has changed. Does not render: every caller goes on to fill the new cell and renders then.
 */
function growGrid(): boolean {
  const next = grownGrid();
  return next !== null && workspace.applyGrid(next.cols, next.rows);
}

/**
 * Puts a tab in its project's pane (see Workspace.placeTab); in a grid with no cell to spare, in one it grows.
 * False, with a toast, when there is no room. Does not render.
 */
function placeTab(project: string, tab: PaneTab): boolean {
  const placed = workspace.placeTab(project, tab, autoSplitWay) || (growGrid() && workspace.placeTab(project, tab, autoSplitWay));
  if (!placed) showToast(t("pane.noRoom"), 4000);
  return placed;
}

/** Closes a pane, its files' views with it; the one remaining pane stays. */
function closePane(paneId: string): void {
  const closed = workspace.closePane(paneId);
  if (!closed) return;
  for (const tab of closed.tabs) dropTab(tab);
  if (closed.refocused) activeKey = shownKey(closed.refocused) ?? undefined;
  renderPanes();
  renderRail();
}

function belongsToNode(key: string, nodeId: string): boolean {
  return key === nodeId || key.startsWith(nodeId + "::");
}

/**
 * fit() reads getComputedStyle() on the terminal element's subtree -- when
 * terminalPanel is hidden (display:none), that returns bogus dimensions
 * (~11x5) which then gets pushed to the live PTY via resizeSession(),
 * corrupting a running session's size while nobody's even looking at it.
 */
function refitVisiblePanes(): void {
  if (terminalPanel.hidden !== false) return;
  for (const key of workspace.visibleSessions()) {
    const entry = terminals.get(key);
    // A pane behind a zoom is display:none: measured there it is ~11x6, and Claude, told so, reprints its whole
    // conversation at 11 columns into it (seconds of output per session, and a tmux window shrunk to match).
    if (!entry || !entry.element.offsetWidth) continue;
    const { cols, rows } = entry.term;
    entry.fit.fit();
    // Its rows painted again too: a terminal under a chat (or behind a sleep) shows what it holds now.
    entry.term.refresh(0, entry.term.rows - 1);
    // The session takes the pane's size even when the pane kept it: onResize fires only on a change, so a size
    // pushed while the PC slept (or the panel was hidden) left Claude drawing in a dozen columns of a wide pane.
    // A size that did change went already, by onResize: sent twice, Claude redraws twice.
    if (entry.term.cols === cols && entry.term.rows === rows) cockpit.resizeSession(key, cols, rows);
  }
  positionFileOverlays();
  updateSplitLimits();
}
// Back from sleep or from behind other windows: fit again, and tell every shown session its size.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refitVisiblePanes();
});

/**
 * Main already closes the node's sessions (same `key.startsWith(id + "::")`
 * match, see main/index.ts `forgetNode`) -- this only tears down what the
 * renderer owns: the xterm instance and its DOM node would otherwise sit in
 * `terminals` forever, so a removed machine's last screen stayed on-screen
 * with a cursor that no longer went anywhere.
 */
function closeTerminalsFor(nodeId: string): void {
  // A removed machine's files and changes go with it: there is nothing left to read.
  removeTabs((tab) => (tab.kind === "file" && tab.file.nodeId === nodeId) || (tab.kind === "changes" && tab.changes.nodeId === nodeId)
    || (tab.kind === "web" && tab.web.nodeId === nodeId) || (tab.kind === "lapse" && tab.lapse.nodeId === nodeId));
  for (const key of [...changeCounts.keys()]) if (belongsToNode(key, nodeId)) changeCounts.delete(key);
  forgetSessions((key) => belongsToNode(key, nodeId));
}

/** The same teardown for one stopped session as for a whole removed machine. */
function forgetSessions(matches: (key: string) => boolean): void {
  // The phone's lines waiting there were the closed session's: they go with it, never into one opened again later.
  // So does a draft on its way back (bringBack).
  for (const key of new Set([...phoneWaits.keys(), ...aside])) if (matches(key)) sessionInstance.set(key, (sessionInstance.get(key) ?? 0) + 1);
  for (const key of [...stranded]) if (matches(key)) stranded.delete(key);
  for (const key of [...mcpRestart.keys()]) if (matches(key)) mcpRestart.delete(key);
  for (const key of [...droppedUp]) if (matches(key)) droppedUp.delete(key);
  for (const key of [...staleLines.keys()]) if (matches(key)) staleLines.delete(key);
  const removedActive = activeKey !== undefined && matches(activeKey);
  for (const [key, entry] of terminals) {
    if (!matches(key)) continue;
    entry.term.dispose();
    entry.element.remove();
    terminals.delete(key);
    states.delete(key);
    sessionMeta.delete(key);
    const timer = previewTimers.get(key);
    if (timer !== undefined) clearTimeout(timer);
    previewTimers.delete(key);
    clearTimeout(autoAnswers.get(key)?.timer);
    autoAnswers.delete(key);
    for (const held of [...autoKept]) if (held.startsWith(`${key}\0`)) autoKept.delete(held);
  }
  for (const key of [...chatViews.keys()]) {
    if (!matches(key)) continue;
    dropChat(chatViews, key);
    cockpit.watchChat(key, "", "", false);
    answeringInTerminal.delete(key);
  }
  // Panes referencing a now-removed session would otherwise resurrect it as
  // a brand-new, blank-labeled terminal on the next render (terminalFor()
  // recreates whatever it doesn't find in `terminals`).
  removeTabs((tab) => tab.kind === "session" && matches(tab.key));
  renderPanes();
  if (!removedActive) return;
  activeKey = undefined;
  // Only somewhere already running. activate() asks which executor to launch
  // before it opens anything, and removing a machine is not the operator
  // asking to start work somewhere else -- it made that dialog appear on its
  // own, over a choice nobody had made. A session that is already up takes
  // activate()'s early return and prompts for nothing.
  const next = nodes
    .flatMap((n) => n.repos.map((r) => ({ nodeId: n.id, repoId: r.id })))
    .find(({ nodeId, repoId }) => states.get(sessionKey(nodeId, repoId))?.kind === "ready");
  // Nothing else running: the pane stays, empty, with its hint and the
  // guide one click away. Jumping to the guide here read as being thrown
  // out of the work the operator had just stopped.
  // Only into a pane left empty: never by splitting one off.
  const focused = workspace.focusedLeaf();
  if (next && focused?.tabs.length === 0) void activate(next.nodeId, next.repoId);
}

/**
 * Transcripts are read only while the workflow map is on screen. A view
 * nobody is looking at does not justify an SSH connection, and the cockpit
 * opens one per operation rather than pooling.
 */
let workflowTimer: ReturnType<typeof setInterval> | undefined;

function setWorkflowWatching(on: boolean): void {
  cockpit.watchTranscripts(on);
  if (on && workflowTimer === undefined) {
    // Refresh the DATA, not the picture: the map redraws only when a read
    // came back different, so an idle map costs nothing and holds still. The
    // interval sits clear of the 2000ms local cache so a tick can still miss
    // it -- ticking at the TTL guaranteed a miss and made the cache useless.
    workflowTimer = setInterval(() => void refreshWorkflowGraphData(nodes), 5000);
  } else if (!on && workflowTimer !== undefined) {
    clearInterval(workflowTimer);
    workflowTimer = undefined;
  }
}

/** The sharing map's zoom. */
let mapZoom = Number(localStorage.getItem("mapZoom")) || 1;

/** Cross-machine handoffs, refreshed alongside the transcripts. */
let delegationCache: DelegationInfo[] = [];

let workflowGraphFetch = 0;
/** Fetches transcripts and delegations for the map, then redraws it once if anything changed. */
async function refreshWorkflowGraphData(machines: NodeConfig[]): Promise<void> {
  const token = ++workflowGraphFetch;
  let changed = false;
  await Promise.all([
    ...machines.flatMap((node) =>
      node.repos.map(async (repo) => {
            const key = sessionKey(node.id, repo.id);
            // Both agents' records are read now; a plain terminal has none.
            if ((sessionExecutors.get(key) ?? node.agent) === "shell") return;
            // latestTranscript picks the newest .jsonl in the folder whether or
            // not the cockpit ever opened a session there, so a folder somebody
            // ran Claude Code in last week would otherwise be read on every
            // tick to describe a session that is not running.
            if (states.get(key)?.kind !== "ready") return;
            const cached = workflowFetches.get(key);
            const ttl = node.kind === "local" ? 2000 : 10000;
            if (cached && Date.now() - cached.at < ttl) return;
            const result = await cockpit.sessionWorkflow(node.id, repo.id);
            // A read that came back the same is not a change: redrawing on it
            // anyway would rebuild the map on every tick of an open session.
            if (JSON.stringify(result) !== JSON.stringify(cached?.result)) changed = true;
            workflowFetches.set(key, { at: Date.now(), result });
            // A worktree's AI that changed a file outside it is changing someone else's work: said once per file.
            if (repo.worktree) {
              for (const path of outside(repo.path, editedPaths(result))) {
                if (outsideTold.has(`${key}\0${path}`)) continue;
                outsideTold.add(`${key}\0${path}`);
                showToast(t("worktree.outside", { name: repo.label, path }), 12000);
              }
            }
          }),
    ),
    (async () => {
      const latest = await cockpit.listDelegations();
      if (JSON.stringify(latest) !== JSON.stringify(delegationCache)) {
        delegationCache = latest;
        changed = true;
      }
    })(),
  ]);
  if (!changed || token !== workflowGraphFetch) return;
  workflowMap.refresh();
  // The rail's "겹침" marks read the same records.
  if (nodes.some((node) => node.repos.some((repo) => repo.worktree))) renderRail();
}

/**
 * A session's record read on demand: the panel was opened on one the map
 * has none for (a closed session, which the timer does not read).
 */
async function loadWorkflow(key: string): Promise<void> {
  const found = findByKey(key);
  if (!found || found.terminal || workflowFetches.has(key)) return;
  const result = await cockpit.sessionWorkflow(found.node.id, found.repo.id, found.bot);
  workflowFetches.set(key, { at: Date.now(), result });
  workflowMap.refresh();
}

/**
 * Which agent a running session is, as a small tag in that agent's colour, so
 * Claude Code and Codex sessions read apart at a glance on one board. Nothing
 * for a session that is not running, or a plain terminal.
 */
function agentBadge(key: string, node: NodeConfig): HTMLElement[] {
  const executor = sessionExecutors.get(key) ?? node.agent;
  if (states.get(key)?.kind !== "ready" || executor === "shell" || activityOf(key).agentGone) return [];
  const tag = document.createElement("span");
  tag.className = `agentTag ${executor}`;
  tag.textContent = agents[executor].short;
  return [tag];
}

/**
 * Transcript reads hit the disk (multi-megabyte files), and the rail
 * refreshes the map on every output burst -- a short cache keeps that from
 * turning into a file read per keystroke of agent output.
 */
const workflowFetches = new Map<string, { at: number; result: SessionWorkflowResult }>();

function updateWorkflowBadge(): void {
  const waitingCount = [...activities].filter(([key, a]) => a.waiting && states.get(key)?.kind === "ready").length;
  const badge = el<HTMLSpanElement>("workflowBadge");
  badge.hidden = waitingCount === 0;
  badge.textContent = String(waitingCount);
}

/** The executor dialog's skip-permissions switch, remembered for next time. */
function bypassChosen(): boolean {
  const on = el<HTMLButtonElement>("executorBypass").getAttribute("aria-checked") === "true";
  localStorage.setItem("bypassPermissions", on ? "1" : "0");
  return on;
}

/** The conversation picked from the past list for this dialog's launch, if one was. */
let pastPicked: string | undefined;

/**
 * What a launch from the dialog continues: the picked conversation, else the
 * last one when ticked. The pick is used up here, so a later launch that
 * skips the dialog (a terminal) cannot carry it over.
 */
function resumeChosen(): boolean | string {
  const picked = pastPicked;
  pastPicked = undefined;
  return picked ?? el<HTMLButtonElement>("executorResume").getAttribute("aria-pressed") === "true";
}

/**
 * Continues a past conversation as a new one: from the session dialog it closes with that conversation's
 * agent; from the search window (no dialog) it opens the folder's session with it, unless one is running.
 */
function resumePast(nodeId: string, repoId: string, past: PastConversation): void {
  pastPicked = past.id;
  const executorDialog = el<HTMLDialogElement>("executorDialog");
  if (executorDialog.open) return executorDialog.close(past.agent);
  const key = sessionKey(nodeId, repoId);
  showView("terminal");
  if (!placeTab(projectOf(key), { kind: "session", key })) { pastPicked = undefined; return; }
  // A running session is only shown, and says so: the pick is not carried to a later launch.
  if (sessionRunning(key)) { pastPicked = undefined; showToast(t("palette.pastRunning"), 4000); }
  else {
    const last: Record<string, Executor> = JSON.parse(localStorage.getItem("lastExecutors") ?? "{}");
    localStorage.setItem("lastExecutors", JSON.stringify({ ...last, [key]: past.agent }));
  }
  void showPlaced(nodeId, repoId, false, () => past.agent);
}

/**
 * The folder's past Claude and Codex conversations (spec C-5). The one
 * picked closes the session dialog as its agent's button would, and is
 * continued as a new conversation. Agents that cannot fork a chosen one
 * are not listed, so Cursor never appears.
 */
async function pickPast(nodeId: string, repoId: string, executorDialog: HTMLDialogElement, chat?: { agent: AgentKind; record?: string; onPick(id: string): void }): Promise<void> {
  const dialog = el<HTMLDialogElement>("pastDialog");
  const search = el<HTMLInputElement>("pastSearch");
  const list = el<HTMLDivElement>("pastList");
  const status = el<HTMLParagraphElement>("pastStatus");
  const folder = nodes.find((node) => node.id === nodeId)?.repos.find((repo) => repo.id === repoId)?.label ?? "";
  // Claude's chat pick goes on in place, not as a new conversation.
  dialog.querySelector('[data-i18n="past.hint"]')!.textContent = t(chat?.agent === "claude" ? "past.hintChat" : "past.hint");
  search.value = "";
  search.placeholder = t("past.search");
  list.replaceChildren();
  status.textContent = t("past.loading");
  dialog.showModal();
  const all = await cockpit.pastConversations(nodeId, repoId);
  if (!dialog.open) return;
  // From a chat (/resume): its AI's only, and not the one it is in.
  const found = chat && all ? resumable(all, chat.agent, chat.record) : all;
  status.textContent = found === null ? t("past.failed") : found.length === 0 ? t("past.none") : "";
  for (const past of found ?? []) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "listRow";
    const title = document.createElement("span");
    title.textContent = past.title || t("past.untitled");
    const sub = document.createElement("span");
    sub.className = "sub";
    sub.textContent = `${agents[past.agent].short} · ${folder} · ${formatDate(past.at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
    row.dataset["search"] = `${title.textContent} ${sub.textContent}`.toLowerCase();
    row.append(title, sub);
    row.addEventListener("click", () => {
      dialog.close();
      if (chat) chat.onPick(past.id);
      else resumePast(nodeId, repoId, past);
    });
    list.append(row);
  }
  search.focus();
}
el<HTMLInputElement>("pastSearch").addEventListener("input", (event) => {
  const query = (event.target as HTMLInputElement).value.trim().toLowerCase();
  for (const row of el<HTMLDivElement>("pastList").querySelectorAll<HTMLButtonElement>(".listRow")) {
    row.hidden = !row.dataset["search"]!.includes(query);
  }
});
el<HTMLButtonElement>("pastCancel").addEventListener("click", () => el<HTMLDialogElement>("pastDialog").close());

/** The picker's agents, in the order their tiles and number keys go. */
const pickerAgents: readonly AgentKind[] = ["claude", "codex", "grok", "agy", "agent", "opencode"];

// The tiles are made once: each closes the dialog with its agent, as the
// plain-terminal button in the footer does with "shell".
{
  const dialog = el<HTMLDialogElement>("executorDialog");
  el("executorTiles").replaceChildren(...pickerAgents.map((kind, index) => {
    const tile = document.createElement("button");
    tile.className = "exTile";
    tile.value = kind;
    const number = document.createElement("kbd");
    number.textContent = String(index + 1);
    const name = document.createElement("span");
    name.className = "exName";
    name.textContent = agents[kind].short;
    tile.innerHTML = agentLogos[kind];
    tile.prepend(number);
    tile.append(name);
    tile.title = agents[kind].label;
    return tile;
  }));
  // 1-5 open that agent at once; not while the past list (its own dialog) has the keys.
  dialog.addEventListener("keydown", (event) => {
    // The task name takes its own keys; Enter there opens what the tiles would.
    if (event.target === el("executorTask")) {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        dialog.close(dialog.dataset["preferred"]);
      }
      return;
    }
    const index = Number(event.key) - 1;
    if (event.ctrlKey || event.metaKey || event.altKey || !(index >= 0 && index < pickerAgents.length)) return;
    event.preventDefault();
    dialog.close(pickerAgents[index]);
  });
  el("executorResume").addEventListener("click", () => setResume(true));
  el("executorFresh").addEventListener("click", () => setResume(false));
  const bypass = el("executorBypass");
  bypass.addEventListener("click", () => {
    bypass.setAttribute("aria-checked", String(bypass.getAttribute("aria-checked") !== "true"));
    syncBypassNote();
  });
  attachHover(el("executorBypassInfo"), () => t("session.bypassHint"));
  // Set from the start: a reopen that skips the dialog reads it too.
  bypass.setAttribute("aria-checked", String(localStorage.getItem("bypassPermissions") === "1"));
}

// --- D: 여러 AI 비교 ----------------------------------------------------------------

/** One instruction sent to several AIs, each in its own worktree of a folder. Kept per window. */
interface CompareGroup { nodeId: string; repoId: string; prompt: string; members: Array<{ repoId: string; label: string; llm?: string }> }
const COMPARE_MAX = 4;
const compareGroups = (): CompareGroup[] => {
  try {
    const kept = JSON.parse(localStorage.getItem("compares") ?? "[]") as CompareGroup[];
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
};
const saveCompareGroups = (groups: CompareGroup[]): void => localStorage.setItem("compares", JSON.stringify(groups));
/** A folder's comparison, its members still on the rail. */
function compareOf(nodeId: string, repoId: string): CompareGroup | undefined {
  const node = nodes.find((candidate) => candidate.id === nodeId);
  const group = compareGroups().find((one) => one.nodeId === nodeId && one.repoId === repoId);
  if (!group || !node) return undefined;
  const members = group.members.filter((member) => node.repos.some((repo) => repo.id === member.repoId));
  return members.length > 0 ? { ...group, members } : undefined;
}

/** The folder menu's 여러 AI로 비교: its comparison if one is going, else a new one. */
async function openCompare(nodeId: string, repoId: string, fresh = false): Promise<void> {
  const going = fresh ? undefined : compareOf(nodeId, repoId);
  if (going) return openCompareView(going);
  const dialog = el<HTMLDialogElement>("compareDialog");
  if (dialog.open) return;
  const node = nodes.find((candidate) => candidate.id === nodeId);
  const repo = node?.repos.find((candidate) => candidate.id === repoId);
  if (!node || !repo) return;
  el("compareWhere").textContent = `${machineLabel(node)} · ${repo.label}`;
  const prompt = el<HTMLTextAreaElement>("comparePrompt");
  prompt.placeholder = t("compare.placeholder");
  prompt.value = "";
  el("compareNote").textContent = "";
  llmSaved = await cockpit.llmList().catch(() => llmSaved);
  type Choice = { id: string; label: string; agent: AgentKind; llm?: string; logo?: string };
  const choices: Choice[] = [
    // The picker's logos are in the page already: their gradients get ids of their own here, or they draw blank.
    ...pickerAgents.map((kind) => ({ id: kind, label: agents[kind].short, agent: kind, logo: agentLogos[kind].replace(/id="([^"]+)"/g, 'id="$1-cmp"').replace(/url\(#([^)]+)\)/g, "url(#$1-cmp)").replace(/href="#([^"]+)"/g, 'href="#$1-cmp"') })),
    ...llmSaved.llms.map((llm) => ({ id: `llm:${llm.id}`, label: llm.name, agent: "opencode" as const, llm: llm.id, logo: platformLogos[llm.platform ?? "server"] })),
  ];
  const chosen = new Set<string>();
  const count = () => {
    el("compareCount").textContent = t("compare.count", { n: chosen.size, max: COMPARE_MAX });
    el<HTMLButtonElement>("compareStart").disabled = chosen.size < 2;
  };
  el("compareTiles").replaceChildren(...choices.map((choice) => {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "exTile";
    tile.setAttribute("aria-pressed", "false");
    if (choice.logo) tile.innerHTML = choice.logo;
    const name = document.createElement("span");
    name.className = "exName";
    name.textContent = choice.label;
    tile.append(name);
    tile.title = choice.llm ? `${choice.label} (OpenCode)` : choice.label;
    tile.addEventListener("click", () => {
      if (chosen.has(choice.id)) chosen.delete(choice.id);
      else if (chosen.size < COMPARE_MAX) chosen.add(choice.id);
      else return void (el("compareNote").textContent = t("compare.max", { max: COMPARE_MAX }));
      el("compareNote").textContent = "";
      tile.setAttribute("aria-pressed", String(chosen.has(choice.id)));
      count();
    });
    return tile;
  }));
  count();
  el("compareCancel").onclick = () => dialog.close();
  const started = await new Promise<boolean>((resolve) => {
    el<HTMLFormElement>("compareForm").onsubmit = (event) => {
      event.preventDefault();
      if (chosen.size < 2) return;
      if (!prompt.value.trim()) return void (el("compareNote").textContent = t("compare.needPrompt"));
      resolve(true);
      dialog.close();
    };
    dialog.addEventListener("close", () => resolve(false), { once: true });
    dialog.showModal();
    prompt.focus();
  });
  if (!started) return;
  // Each AI in a worktree of its own, told the same thing: one line, as typed into its prompt box.
  const said = prompt.value.replace(/\s*\n\s*/g, " ").trim();
  const members: CompareGroup["members"] = [];
  showView("terminal");
  for (const choice of choices.filter((one) => chosen.has(one.id))) {
    const made = await cockpit.addWorktree(nodeId, repoId, t("compare.task", { name: choice.label }));
    if (!made) {
      showToast(t("compare.failed", { name: choice.label }));
      continue;
    }
    nodes = made.nodes;
    const key = sessionKey(nodeId, made.repoId);
    // No room for its pane: that one is not in the comparison, and its empty worktree goes.
    if (!placeTab(projectOf(key), { kind: "session", key })) {
      await worktreeGone(nodeId, made.repoId, cockpit.removeWorktree(nodeId, made.repoId));
      continue;
    }
    await cockpit.setFolderLlm(nodeId, made.repoId, choice.llm ?? null).catch(() => undefined);
    members.push({ repoId: made.repoId, label: choice.label, ...(choice.llm ? { llm: choice.llm } : {}) });
    setResume(false);
    await showPlaced(nodeId, made.repoId, false, () => choice.agent, said);
  }
  renderRail();
  if (members.length < 2) {
    // One alone compares with nothing: it stays as a worktree of its own, said so.
    if (members.length === 1) showToast(t("compare.tooFew"), 8000);
    return;
  }
  saveCompareGroups([...compareGroups().filter((one) => !(one.nodeId === nodeId && one.repoId === repoId)), { nodeId, repoId, prompt: said, members }]);
  showToast(t("compare.started", { n: members.length }));
}

/** The results side by side: what each AI changed, and the one to keep. */
async function openCompareView(group: CompareGroup): Promise<void> {
  const dialog = el<HTMLDialogElement>("compareView");
  const node = nodes.find((candidate) => candidate.id === group.nodeId);
  const origin = node?.repos.find((candidate) => candidate.id === group.repoId);
  if (!node || !origin) return;
  el("compareViewWhere").textContent = `${machineLabel(node)} · ${origin.label}`;
  el("compareViewPrompt").textContent = group.prompt;
  el("compareViewPrompt").title = group.prompt;
  const cols = el("compareCols");
  cols.style.setProperty("--cols", String(group.members.length));
  const fill = async () => {
    cols.replaceChildren(...await Promise.all(group.members.map(async (member) => {
      const key = sessionKey(group.nodeId, member.repoId);
      const col = document.createElement("section");
      col.className = "cmpCol";
      const head = document.createElement("h3");
      const lamp = document.createElement("i");
      lamp.className = "lamp";
      statusLamp(lamp, key);
      const name = document.createElement("span");
      name.textContent = member.label;
      head.append(lamp, name);
      const diff = await cockpit.worktreeDiff(group.nodeId, member.repoId).catch(() => null);
      const stat = document.createElement("div");
      stat.className = "cmpStat";
      const list = document.createElement("ul");
      list.className = "cmpFiles";
      if (!diff) stat.textContent = t("compare.unknown");
      else {
        const add = diff.files.reduce((sum, file) => sum + file.add, 0);
        const del = diff.files.reduce((sum, file) => sum + file.del, 0);
        stat.append(t("compare.files", { n: diff.files.length }), " · ");
        const plus = document.createElement("span");
        plus.className = "add";
        plus.textContent = `+${add}`;
        const minus = document.createElement("span");
        minus.className = "del";
        minus.textContent = ` −${del}`;
        stat.append(plus, minus);
        list.append(...diff.files.slice(0, 12).map((file) => {
          const row = document.createElement("li");
          const path = document.createElement("span");
          path.textContent = file.path;
          path.title = file.path;
          const lines = document.createElement("span");
          lines.textContent = file.fresh ? t("compare.new") : `+${file.add} −${file.del}`;
          row.append(path, lines);
          return row;
        }));
        if (diff.files.length > 12) {
          const more = document.createElement("li");
          more.textContent = t("compare.more", { n: diff.files.length - 12 });
          list.append(more);
        }
      }
      const buttons = document.createElement("div");
      buttons.className = "btns";
      const open = document.createElement("button");
      open.type = "button";
      open.textContent = t("compare.open");
      open.addEventListener("click", () => {
        dialog.close();
        void activate(group.nodeId, member.repoId, false);
      });
      const keep = document.createElement("button");
      keep.type = "button";
      keep.className = "go";
      keep.textContent = t("compare.keep");
      keep.disabled = !diff || diff.files.length === 0;
      keep.addEventListener("click", () => void keepCompared(group, member, dialog));
      buttons.append(open, keep);
      col.append(head, stat, list, buttons);
      return col;
    })));
  };
  el("compareRefresh").onclick = () => void fill();
  el("compareViewClose").onclick = () => dialog.close();
  el("compareAgain").onclick = () => {
    dialog.close();
    void openCompare(group.nodeId, group.repoId, true);
  };
  if (!dialog.open) dialog.showModal();
  await fill();
}

/** 이걸로 반영: that one goes into the folder, the others are taken away, after asking. */
async function keepCompared(group: CompareGroup, member: CompareGroup["members"][number], dialog: HTMLDialogElement): Promise<void> {
  // At work or asking (a permission, a question): its turn is not over, whichever one it is.
  const busy = group.members.find((one) => ["working", "waiting"].includes(sessionStatus(states.get(sessionKey(group.nodeId, one.repoId)), activityOf(sessionKey(group.nodeId, one.repoId)))));
  if (busy) return showToast(t("compare.busy", { name: busy.label }), 6000);
  if (!(await askHere(t("compare.keepAsk", { name: member.label }), t("compare.keep"), t("compare.keepDetail", { n: group.members.length - 1 })))) return;
  dialog.close();
  const exists = (repoId: string) => nodes.find((node) => node.id === group.nodeId)?.repos.some((repo) => repo.id === repoId) === true;
  await worktreeGone(group.nodeId, member.repoId, cockpit.mergeWorktree(group.nodeId, member.repoId));
  // Not merged (a conflict, a refusal: main said why): the others stay, as does the comparison.
  if (exists(member.repoId)) return showToast(t("compare.notKept", { name: member.label }), 8000);
  for (const other of group.members.filter((one) => one.repoId !== member.repoId)) {
    await worktreeGone(group.nodeId, other.repoId, cockpit.removeWorktree(group.nodeId, other.repoId));
  }
  // One kept back at main's own question stays in the comparison.
  const left = group.members.filter((one) => one.repoId !== member.repoId && exists(one.repoId));
  saveCompareGroups([...compareGroups().filter((one) => !(one.nodeId === group.nodeId && one.repoId === group.repoId)), ...(left.length > 0 ? [{ ...group, members: left }] : [])]);
  showToast(t("compare.kept", { name: member.label }));
}

// --- 내 LLM (main/llm-host.ts) ---------------------------------------------------

let llmSaved: LlmSaved = { llms: [], folders: {}, keys: [] };

/**
 * The picker's 내 LLM row, for the PC this folder is on: a chip per
 * connection with its platform's mark, lit while it can work there, its
 * edit, and the way to add one. `key`: the folder whose own connection takes
 * the focus, when its last pick was OpenCode.
 */
async function renderLlms(nodeId: string, key?: string): Promise<void> {
  llmSaved = await cockpit.llmList().catch(() => llmSaved);
  const row = el("executorLlms");
  row.setAttribute("aria-label", t("llm.group"));
  const items = llmSaved.llms.map((llm) => {
    const item = document.createElement("span");
    item.className = "llmItem";
    const pick = document.createElement("button");
    pick.className = "llmPick";
    pick.value = `llm:${llm.id}`;
    pick.innerHTML = platformLogos[llm.platform ?? "server"];
    const dot = document.createElement("i");
    dot.className = "llmDot";
    const name = document.createElement("span");
    name.textContent = llm.name;
    const model = document.createElement("small");
    model.textContent = llm.model;
    pick.append(dot, name, model);
    pick.title = `${llm.model} · ${llm.platform ? LLM_PLATFORMS[llm.platform].label : llm.tunnel ? t("llm.wayTunnel") : llm.baseUrl}`;
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "llmEdit";
    edit.append(lucideIcon("pencil"));
    edit.title = t("llm.edit");
    edit.setAttribute("aria-label", `${t("llm.edit")} · ${llm.name}`);
    edit.addEventListener("click", () => void openLlmDialog(nodeId, llm));
    item.append(pick, edit);
    void cockpit.llmUp(nodeId, llm.id).then((state) => {
      item.classList.add(state);
      if (state === "up") return;
      pick.disabled = true;
      pick.title = `${pick.title}\n${t(`llm.${state}`)}`;
    }, () => undefined);
    return item;
  });
  const add = document.createElement("button");
  add.type = "button";
  add.className = "pickRow";
  add.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  const text = document.createElement("span");
  text.className = "pickRowText";
  const title = document.createElement("span");
  title.textContent = t("llm.add");
  const hint = document.createElement("small");
  hint.textContent = t("llm.addHint");
  text.append(title, hint);
  add.append(text);
  add.addEventListener("click", () => void openLlmDialog(nodeId));
  row.replaceChildren(...items, add);
  const mine = key === undefined ? undefined : llmSaved.folders[key];
  const last: Record<string, Executor> = JSON.parse(localStorage.getItem("lastExecutors") ?? "{}");
  if (mine && key !== undefined && last[key] === "opencode") row.querySelector<HTMLButtonElement>(`button[value="llm:${mine}"]`)?.focus();
}

/** "http://192.168.0.5:11434/v1" → "192.168.0.5", for a name to start from. */
const llmHost = (address: string): string => address.replace(/^https?:\/\//, "").replace(/^\[([^\]]+)\].*$/, "$1").split(/[:/]/)[0] ?? address;

/**
 * Registers a 내 LLM connection, or edits one. First where the model is: a
 * server of one's own (a network address, found at the usual ports or typed;
 * or a tunnel to a PC registered over SSH, whose models are asked from the PC
 * the session would run on) or an API platform. Then a key from 내 API 키 --
 * one pasted here goes there too -- the model, and a name.
 */
async function openLlmDialog(nodeId: string, existing?: LocalLlm): Promise<void> {
  const dialog = el<HTMLDialogElement>("llmDialog");
  if (dialog.open) return;
  llmSaved = await cockpit.llmList().catch(() => llmSaved);
  const node = nodes.find((candidate) => candidate.id === nodeId);
  el("llmWhere").textContent = node ? machineLabel(node) : "";
  const address = el<HTMLInputElement>("llmAddress");
  const port = el<HTMLInputElement>("llmTunnelPort");
  const pcs = el<HTMLSelectElement>("llmTunnelPc");
  const model = el<HTMLSelectElement>("llmModel");
  const name = el<HTMLInputElement>("llmName");
  const note = el("llmNote");
  const found = el("llmFound");
  const keySelect = el<HTMLSelectElement>("llmKey");
  const keyInput = el<HTMLInputElement>("llmKeyInput");
  const keyLink = el("llmKeyLink");
  const search = el<HTMLInputElement>("llmModelSearch");
  const choices = el("llmModelList");
  const light = el("llmLight");
  const sshNodes = nodes.filter((candidate) => candidate.kind === "ssh");
  pcs.replaceChildren(...sshNodes.map((candidate) => new Option(machineLabel(candidate), candidate.id)));
  pcs.setAttribute("aria-label", t("llm.tunnelPc"));
  model.setAttribute("aria-label", t("llm.model"));
  keySelect.setAttribute("aria-label", t("llm.key"));
  keyInput.placeholder = t("keys.paste");
  keyInput.setAttribute("aria-label", t("keys.paste"));
  search.placeholder = t("llm.modelSearch");
  search.setAttribute("aria-label", t("llm.model"));
  // Where the model is: a server of one's own, or one of the platforms.
  let platform: LlmPlatform | undefined;
  /** The models the platform listed for this key: the only ones a save takes. */
  let listed: string[] = [];
  const NEW = "new";
  let modelsAsked = 0;
  const loadModels = async () => {
    const asking = ++modelsAsked;
    const on = platform;
    listed = [];
    choices.replaceChildren();
    if (!on || !keySelect.value || keySelect.value === NEW) return;
    note.textContent = t("llm.checking");
    const got = await cockpit.llmPlatformModels(on, keySelect.value).catch(() => undefined);
    if (asking !== modelsAsked) return;
    if (!Array.isArray(got)) {
      note.textContent = t(got === "refused" ? "keys.refused" : got === "nokey" ? "llm.nokey" : "llm.noAnswerApi");
      return;
    }
    listed = got;
    choices.replaceChildren(...got.map((one) => Object.assign(document.createElement("option"), { value: one })));
    note.textContent = t("llm.models", { n: got.length });
  };
  const syncKey = () => {
    el("llmNewKey").hidden = keySelect.value !== NEW;
    if (keySelect.value === NEW && dialog.open) keyInput.focus();
    void loadModels();
  };
  /** The keys made for where the model is; a platform's own first, else "new". */
  const fillKeys = (pick?: string) => {
    const mine = llmSaved.keys.filter((one) => one.platform === (platform ?? "server"));
    keySelect.replaceChildren(
      ...(platform ? [] : [new Option(t("llm.keyNone"), "")]),
      ...mine.map((one) => new Option(`${one.label} · ${one.hint}`, one.id)),
      new Option(t("llm.keyNew"), NEW),
    );
    keySelect.value = pick !== undefined && mine.some((one) => one.id === pick) ? pick : platform ? mine[0]?.id ?? NEW : "";
    syncKey();
  };
  const tiles = (["server", ...Object.keys(LLM_PLATFORMS)] as Array<LlmPlatform | "server">).map((id) => {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "exTile";
    tile.value = id;
    tile.innerHTML = platformLogos[id];
    const label = document.createElement("span");
    label.className = "exName";
    label.textContent = id === "server" ? t("llm.server") : LLM_PLATFORMS[id].label;
    tile.append(label);
    tile.addEventListener("click", () => setPlatform(id === "server" ? undefined : id));
    return tile;
  });
  const setPlatform = (next: LlmPlatform | undefined) => {
    platform = next;
    for (const tile of tiles) tile.setAttribute("aria-pressed", String(tile.value === (next ?? "server")));
    el("llmServerPart").hidden = next !== undefined;
    el("llmServerModel").hidden = next !== undefined;
    el("llmHelp").hidden = next !== undefined;
    el("llmApiModel").hidden = next === undefined;
    keyLink.hidden = next === undefined;
    found.replaceChildren();
    note.textContent = "";
    search.value = existing && existing.platform === next ? existing.model : "";
    fillKeys(existing && existing.platform === next ? existing.keyId : undefined);
  };
  el("llmPlatforms").replaceChildren(...tiles);
  el("llmPlatforms").setAttribute("aria-label", t("llm.where"));
  keyLink.onclick = (event) => {
    event.preventDefault();
    if (platform) void cockpit.openLink("", LLM_PLATFORMS[platform].keys);
  };
  keySelect.onchange = syncKey;
  /** Keeps the pasted key and picks it; false when it was not kept, and the note says why. */
  const addKey = async (): Promise<boolean> => {
    note.textContent = t("llm.checking");
    const made = await cockpit.llmKeyAdd(platform ?? "server", "", keyInput.value).catch(() => "invalid" as const);
    if (typeof made === "string") {
      note.textContent = t(`keys.${made}`);
      return false;
    }
    keyInput.value = "";
    llmSaved = await cockpit.llmList().catch(() => llmSaved);
    fillKeys(made.id);
    return true;
  };
  el("llmKeyAddButton").onclick = () => void addKey();
  light.setAttribute("aria-checked", String(existing?.light === true));
  light.onclick = () => light.setAttribute("aria-checked", String(light.getAttribute("aria-checked") !== "true"));

  let tunnel = existing?.tunnel !== undefined;
  const setWay = (next: boolean) => {
    tunnel = next;
    el("llmWayNet").setAttribute("aria-pressed", String(!next));
    el("llmWayTunnel").setAttribute("aria-pressed", String(next));
    el("llmNetRow").hidden = next;
    el("llmTunnelRow").hidden = !next;
    found.replaceChildren();
    note.textContent = next && sshNodes.length === 0 ? t("llm.tunnelNone") : "";
  };
  el("llmWayNet").onclick = () => setWay(false);
  el("llmWayTunnel").onclick = () => setWay(true);
  address.value = existing && !existing.platform && !existing.tunnel ? existing.baseUrl : "";
  if (existing?.tunnel) {
    pcs.value = existing.tunnel.nodeId;
    port.value = String(existing.tunnel.port);
  }
  model.replaceChildren(...(existing && !existing.platform ? [new Option(existing.model, existing.model)] : []));
  name.value = existing?.name ?? "";
  name.placeholder = t("llm.namePlaceholder");
  el("llmRemoveButton").hidden = !existing;
  setWay(tunnel);
  setPlatform(existing?.platform);
  const serverKey = () => (!platform && keySelect.value && keySelect.value !== NEW ? keySelect.value : undefined);
  const target = (): { address: string; tunnel?: { nodeId: string; port: number } } =>
    tunnel ? { address: `http://127.0.0.1:${port.value}`, tunnel: { nodeId: pcs.value, port: Number(port.value) } } : { address: address.value };
  const check = async () => {
    note.textContent = t("llm.checking");
    const asked = target();
    const list = await cockpit.llmModels(nodeId, asked.address, asked.tunnel, serverKey()).catch(() => undefined);
    if (!list) {
      note.textContent = t("llm.noAnswer");
      return;
    }
    if (list.length === 0) {
      note.textContent = t("llm.noModels");
      return;
    }
    const kept = model.value;
    model.replaceChildren(...list.map((one) => new Option(one, one)));
    if (list.includes(kept)) model.value = kept;
    note.textContent = t("llm.models", { n: list.length });
    if (!name.value.trim()) name.value = `${tunnel ? pcs.selectedOptions[0]?.text ?? "" : llmHost(asked.address)} · ${model.value}`;
  };
  el("llmCheck").onclick = () => void check();
  el("llmFindButton").onclick = async () => {
    note.textContent = t("llm.finding");
    found.replaceChildren();
    const list = await cockpit.llmFind(nodeId).catch(() => []);
    note.textContent = list.length ? "" : t("llm.foundNone");
    found.replaceChildren(...list.map((one) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "listRow";
      const text = document.createElement("span");
      text.className = "rowText";
      const where = document.createElement("b");
      where.textContent = one.baseUrl;
      const what = document.createElement("span");
      what.className = "sub";
      what.textContent = `${t("llm.foundModels", { n: one.models.length })} · ${one.models.slice(0, 3).join(", ")}`;
      text.append(where, what);
      row.append(text);
      row.addEventListener("click", () => {
        address.value = one.baseUrl;
        found.replaceChildren();
        void check();
      });
      return row;
    }));
  };
  el("llmCancel").onclick = () => dialog.close();
  el("llmRemoveButton").onclick = async () => {
    if (existing) await cockpit.llmRemove(existing.id).catch(() => undefined);
    dialog.close();
  };
  el<HTMLFormElement>("llmForm").onsubmit = async (event) => {
    event.preventDefault();
    // A key pasted and not yet saved is saved first, not quietly left out.
    if (keySelect.value === NEW && keyInput.value.trim() && !(await addKey())) return;
    if (platform && keySelect.value !== NEW && listed.length === 0) await loadModels();
    const keep = { ...(existing ? { id: existing.id } : {}), ...(light.getAttribute("aria-checked") === "true" ? { light: true as const } : {}) };
    let wanted: Partial<LocalLlm>;
    if (platform) {
      const chosen = search.value.trim();
      // Only a model the platform listed for this key; one kept from before stays as it is.
      if (!listed.includes(chosen) && !(existing?.platform === platform && chosen === existing.model)) {
        note.textContent = t(keySelect.value === NEW ? "llm.keyFirst" : "llm.pickModel");
        return;
      }
      wanted = { ...keep, platform, baseUrl: "", model: chosen, keyId: keySelect.value, name: name.value.trim() || `${LLM_PLATFORMS[platform].label} · ${chosen}` };
    } else {
      const asked = target();
      const keyId = serverKey();
      wanted = { ...keep, name: name.value, baseUrl: asked.address, model: model.value, ...(asked.tunnel ? { tunnel: asked.tunnel } : {}), ...(keyId ? { keyId } : {}) };
    }
    const saved = await cockpit.llmSave(wanted).catch(() => "invalid" as const);
    if (saved === "invalid") {
      note.textContent = t("llm.invalid");
      return;
    }
    dialog.close();
  };
  await new Promise<void>((resolve) => {
    dialog.addEventListener("close", () => resolve(), { once: true });
    dialog.showModal();
    (existing ? name : tiles[0]!).focus();
  });
  if (el<HTMLDialogElement>("executorDialog").open) await renderLlms(nodeId);
}

/** In worktree mode with bypass on, the AI may change the original folder too: said beside the switch. */
function syncBypassNote(): void {
  el("executorBypassNote").hidden = el("executorWorktree").hidden || el("executorModeAdd").getAttribute("aria-pressed") !== "true" ||
    el("executorBypass").getAttribute("aria-checked") !== "true";
}

/** What the picker's worktree mode asked: change the AI in place, or add one in a worktree named `task`. */
let worktreePicked: { mode: "change" | "add"; task: string; carry?: AgentKind; /** Another AI picked to carry on: told a summary of this one's conversation. */ handoff?: true; /** Whose: the AI at work, else the folder's last; never the PC's default. */ from?: AgentKind; /** A 내 LLM connection picked for the new worktree's OpenCode. */ llm?: string } | undefined;

function setResume(on: boolean): void {
  el("executorResume").setAttribute("aria-pressed", String(on));
  el("executorFresh").setAttribute("aria-pressed", String(!on));
}

/**
 * Each PC's agent report: it is slow (every CLI, or an SSH probe), so it is kept, and asked again once older than
 * `maxAgeMs` (the chat chip's list of other AIs, the AI picker), or once dropped: an install finished there, or a session opened
 * there with an AI it did not list.
 */
const agentReports = new Map<string, { at: number; report: Promise<AgentAccount[]> }>();
function agentReportOf(nodeId: string, maxAgeMs = Infinity): Promise<AgentAccount[]> {
  const held = agentReports.get(nodeId);
  if (held && Date.now() - held.at <= maxAgeMs) return held.report;
  const report = cockpit.agentAccounts(nodeId).catch(() => []);
  agentReports.set(nodeId, { at: Date.now(), report });
  return report;
}
/** A session of `kind` came up on that PC: a report that has it missing is out of date. */
function sawAgent(nodeId: string, kind: AgentKind): void {
  const held = agentReports.get(nodeId);
  void held?.report.then((accounts) => {
    if (agentReports.get(nodeId) === held && !accounts.some((account) => account.kind === kind && account.version !== undefined)) agentReports.delete(nodeId);
  });
}

/** Dims the tiles of agents the PC does not have, once its report is in. A PC that could not say dims nothing. */
function markMissingAgents(nodeId: string): void {
  for (const tile of el("executorTiles").querySelectorAll<HTMLButtonElement>(".exTile")) {
    tile.classList.remove("missing");
    tile.querySelector(".exMissing")?.remove();
  }
  // Asked again once 30 s old: an AI installed by hand in a terminal since must not stay dimmed as missing.
  void agentReportOf(nodeId, 30_000).then((accounts) => {
    if (!el<HTMLDialogElement>("executorDialog").open) return;
    for (const account of accounts) {
      if (account.unknown || account.version !== undefined) continue;
      // 내 LLM runs in OpenCode: picking one where it is missing offers to install it, as its tile does.
      if (account.kind === "opencode") {
        for (const pick of el("executorLlms").querySelectorAll<HTMLButtonElement>(".llmPick")) {
          const why = document.createElement("small");
          why.className = "llmWhy";
          why.textContent = t("llm.missing");
          pick.append(why);
        }
      }
      const tile = el("executorTiles").querySelector<HTMLButtonElement>(`.exTile[value="${account.kind}"]`);
      if (!tile || tile.classList.contains("missing")) continue;
      tile.classList.add("missing");
      const note = document.createElement("span");
      note.className = "exMissing";
      note.textContent = t("settings.agents.missing");
      tile.append(note);
    }
  });
}

/**
 * Asks what to run in a folder. The tile for what ran there last -- else
 * the machine's agent -- has the focus, so Enter picks it; kept per folder
 * key in localStorage.
 */
function chooseExecutor(nodeId: string, repoId: string, worktree = false, startMode: "change" | "add" = "add"): Promise<Executor | undefined> {
  const dialog = el<HTMLDialogElement>("executorDialog");
  if (dialog.open) return Promise.resolve(undefined);
  const node = nodes.find((candidate) => candidate.id === nodeId);
  el("executorTitle").textContent = node?.repos.find((repo) => repo.id === repoId)?.label ?? "";
  el("executorWhere").textContent = node ? machineLabel(node) : "";
  void renderLlms(nodeId, sessionKey(nodeId, repoId)).then(() => markMissingAgents(nodeId));
  markMissingAgents(nodeId);
  // On each time: picking up where the folder left off is what an operator
  // reaching for a folder usually wants; a fresh start is one click away.
  // Claude falls back to a new conversation where there is none to continue.
  pastPicked = undefined;
  // Bound per opening: the list is the folder this dialog is for.
  el<HTMLButtonElement>("executorPick").onclick = () => void pickPast(nodeId, repoId, dialog);
  setResume(true);
  // Remembered, unlike resume: it is a standing choice about how much the
  // agent may do unasked, made once by the operator -- and off until then.
  el("executorBypass").setAttribute("aria-checked", String(localStorage.getItem("bypassPermissions") === "1"));
  // An agent that cannot continue a chat as a new one (Cursor) is not
  // offered to; the choice hides while its tile has the focus.
  const resumeRow = el<HTMLElement>("executorResumeRow");
  // Worktree mode: another AI than the one at work carries on by summary, which any can.
  const syncResume = () => {
    const value = (document.activeElement as HTMLButtonElement | null)?.value;
    resumeRow.hidden = isAgentKind(value) && agents[value].resumeCommand === undefined && !(worktree && value !== carry);
  };
  dialog.addEventListener("focusin", syncResume);
  dialog.returnValue = "";
  const key = sessionKey(nodeId, repoId);
  const last: Record<string, Executor> = JSON.parse(localStorage.getItem("lastExecutors") ?? "{}");
  const preferred = last[key] ?? node?.agent ?? "claude";
  dialog.dataset["preferred"] = preferred;
  // Worktree mode: the AI working here now, and whose conversation "대화 이어서" carries over.
  const running = sessionRunning(key) ? sessionExecutors.get(key) : undefined;
  const carry: AgentKind = isAgentKind(running) ? running : isAgentKind(preferred) ? preferred : node?.agent ?? "claude";
  // Read before the pick below replaces the folder's last.
  // The AI at work, else the last that ran in this window (continueWith and a restore leave lastExecutors as it was).
  const lastHere = last[key];
  const ranHere = sessionExecutors.get(key);
  const from = isAgentKind(running) ? running : isAgentKind(ranHere) ? ranHere : isAgentKind(lastHere) ? lastHere : undefined;
  const resumeButton = el("executorResume");
  const task = el<HTMLInputElement>("executorTask");
  let mode: "change" | "add" = "add";
  const setMode = (next: "change" | "add") => {
    mode = next;
    el("executorModeChange").setAttribute("aria-pressed", String(next === "change"));
    el("executorModeAdd").setAttribute("aria-pressed", String(next === "add"));
    const adding = worktree && next === "add";
    task.hidden = !adding;
    // A past conversation belongs to this folder: a worktree can only carry the current one.
    el("executorPick").hidden = adding;
    resumeButton.textContent = worktree ? t("worktree.continue", { agent: agents[carry].short }) : t("session.resumeLast");
    syncBypassNote();
  };
  el("executorWorktree").hidden = !worktree;
  el("executorWorking").textContent = isAgentKind(running) ? t("worktree.working", { agent: agents[running].short }) : "";
  el("executorModeChange").onclick = () => setMode("change");
  el("executorModeAdd").onclick = () => setMode("add");
  task.placeholder = t("worktree.task");
  const defaultTask = t("worktree.taskDefault", { n: (node?.repos.filter((repo) => repo.worktree?.of === repoId).length ?? 0) + 1 });
  task.value = defaultTask;
  setMode(startMode);
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      dialog.removeEventListener("focusin", syncResume);
      resumeRow.hidden = false;
      const choice = dialog.returnValue;
      // 내 LLM is OpenCode on that model (main/llm-host.ts): the folder is told which before it opens.
      const llm = choice.startsWith("llm:") ? choice.slice(4) : undefined;
      const picked: Executor | undefined = llm ? "opencode" : choice === "shell" || isAgentKind(choice) ? choice : undefined;
      // A pick for a new worktree is not this folder's own.
      if (picked && !(worktree && mode === "add")) localStorage.setItem("lastExecutors", JSON.stringify({ ...last, [key]: picked }));
      if (worktree && picked) {
        const continuing = resumeButton.getAttribute("aria-pressed") === "true";
        const carrying = mode === "add" && picked === carry && continuing;
        const handoff = continuing && isAgentKind(picked) && picked !== carry;
        worktreePicked = { mode, task: task.value.trim() || defaultTask, ...(carrying ? { carry } : {}), ...(handoff ? { handoff: true as const, ...(from ? { from } : {}) } : {}), ...(llm ? { llm } : {}) };
      }
      // Back to the plain picker for the next opening.
      el("executorWorktree").hidden = true;
      const adding = worktree && mode === "add";
      setMode("change");
      // Any AI picked for this folder says which model its OpenCode uses: a 내 LLM connection's, or its own choice.
      const assigned = picked && picked !== "shell" && !adding ? cockpit.setFolderLlm(nodeId, repoId, llm ?? null).catch(() => undefined) : Promise.resolve();
      void assigned.then(() => resolve(picked));
    }, { once: true });
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>(`button[value="${preferred}"]`)?.focus();
    syncResume();
  });
}

/**
 * Ends the work in one repository, after asking.
 *
 * Asked every time rather than only for long-running work: from here there
 * is no way to know whether the agent is mid-edit, and the conversation does
 * not come back. An undo would be the better answer, but there is nothing to
 * undo to -- so the confirmation is the whole safety net and it stays.
 */
async function stopSession(node: NodeConfig, repo: RepoConfig): Promise<void> {
  const dialog = el<HTMLDialogElement>("stopDialog");
  if (dialog.open) return;
  el<HTMLParagraphElement>("stopText").textContent = t(activityOf(sessionKey(node.id, repo.id)).agentGone ? "session.stopShellConfirm" : "session.stopConfirm", { repo: repo.label });
  dialog.returnValue = "";
  const confirmed = await new Promise<boolean>((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "stop"), { once: true });
    dialog.showModal();
  });
  if (!confirmed) return;

  const key = sessionKey(node.id, repo.id);
  try {
    await cockpit.stopSession(node.id, repo.id);
  } catch (error) {
    // The remote session may well still be running, so this cannot quietly
    // tear down this side and let the rail claim the work is over.
    const detail = error instanceof Error ? error.message : String(error);
    states.set(key, { kind: "closed", reason: "spawn_failed", detail: t("session.stopFailed", { detail }) });
    renderRail();
    return;
  }
  forgetSessions((candidate) => candidate === key);
  renderRail();
}

/**
 * Shows a folder's agent, or with `terminal` its plain terminal, as a tab of
 * the folder's pane (see placeTab), opening the session if it is not running.
 * A terminal never splits a pane of its own. With no folder (repoId null) it
 * is that PC's own terminal, in its home folder.
 */
async function activate(nodeId: string, repoId: string | null, terminal = false, bot?: string): Promise<void> {
  const key = sessionKey(nodeId, repoId, terminal, bot);
  showView("terminal");
  // Before anything is opened: with no room, nothing starts on that machine.
  if (!placeTab(projectOf(key), { kind: "session", key })) return;
  // A bot's AI is the bot's own: nothing to ask.
  const ask = () => bot !== undefined ? botsByKey.get(key)?.executor ?? sessionExecutors.get(key) ?? nodes.find((node) => node.id === nodeId)?.agent
    : terminal || repoId === null ? "shell" : chooseExecutor(nodeId, repoId);
  await showPlaced(nodeId, repoId, terminal, ask, undefined, bot);
  // Once connected: a remote folder read before that has no link yet.
  if (repoId !== null) readBadge(nodeId, repoId);
}

const sessionRunning = (key: string) => {
  const kind = states.get(key)?.kind;
  return kind === "ready" || kind === "connecting";
};

/**
 * A project dropped on a pane, at the place Workspace.landing gives. Unlike a
 * click the question comes first: cancelling it leaves the panes as they were.
 */
async function dropProject(nodeId: string, repoId: string, paneId: string, zone: ProjectZone): Promise<void> {
  const key = sessionKey(nodeId, repoId);
  if (!projectLanding(key, paneId, zone) && !grownGrid()) return showToast(t(noRoomReason(paneId)), 4000);
  const executor = sessionRunning(key) ? undefined : await chooseExecutor(nodeId, repoId);
  if (!executor && !sessionRunning(key)) return;
  // Asked again: the panes can change behind the question. A full grid grows a cell for it.
  const landing = projectLanding(key, paneId, zone) ?? (growGrid() ? projectLanding(key, paneId, zone) : null);
  if (!landing) return showToast(t(noRoomReason(paneId)), 4000);
  workspace.openAt(projectOf(key), { kind: "session", key }, landing);
  await showPlaced(nodeId, repoId, false, () => executor);
}

/** A session's tab is in place: shows it, and opens the session with what `ask` says, unless it is running. */
async function showPlaced(nodeId: string, repoId: string | null, terminal: boolean, ask: () => Executor | undefined | Promise<Executor | undefined>, firstPrompt?: string, bot?: string): Promise<void> {
  const key = sessionKey(nodeId, repoId, terminal, bot);
  activeKey = key;
  activityOf(key).waiting = false;
  refreshUsageOf(key);

  const view = terminalFor(key);
  renderPanes();
  if (terminalPanel.hidden === false) view.fit.fit();

  renderRail();
  await openPlaced(nodeId, repoId, terminal, ask, true, firstPrompt, bot);
}

/**
 * Opens a session, its terminal made (terminalFor), with what `ask` says, unless it is running. `focus`: its terminal
 * takes the keys; never from the bot page, whose terminal is parked off screen.
 */
async function openPlaced(nodeId: string, repoId: string | null, terminal: boolean, ask: () => Executor | undefined | Promise<Executor | undefined>, focus: boolean, firstPrompt?: string, bot?: string): Promise<void> {
  const key = sessionKey(nodeId, repoId, terminal, bot);
  const view = terminalFor(key);
  if (sessionRunning(key)) {
    if (focus) view.term.focus();
    return;
  }
  const executor = await ask();
  if (!executor) return;
  sessionExecutors.set(key, executor);
  states.set(key, { kind: "connecting" });
  // Opened again: see keepReconnecting.
  healing.delete(key);
  if (mcpRestart.get(key) === "heal") mcpRestart.delete(key);
  saveLayout();
  renderRail();
  // A bot runs without permission questions and never takes up the person's conversation (spec).
  const resume = bot === undefined ? resumeChosen() : false;
  const opened = await cockpit.openSession(nodeId, repoId, view.term.cols, view.term.rows, executor, resume, bot === undefined ? bypassChosen() : true, terminal, firstPrompt, bot);
  states.set(key, opened);
  renderRail();
  if (opened.kind === "ready" && focus) view.term.focus();
  await afterOpen([{ key, opened, executor }]);
}

/**
 * Drops a pane's remote tmux session and reopens it, so the agent starts
 * with an empty conversation instead of resuming one that has grown too
 * long -- the operator's manual counterpart to the automatic idle-based
 * reset in tmuxCommand.
 */
async function restartPaneSession(
  nodeId: string,
  repoId: string | null,
  // Given when the choice is already made -- reopening to pick up a share
  // keeps the agent and its conversation, so there is nothing to ask.
  // `bot`: a bot's own session (its name or slug), never the folder's plain one.
  // `model`: the AI on that model (Codex's -m).
  // `background`: Lepons' own restart, not the person's: their keys stay where they are typing.
  preset?: { executor: Executor; resume: Resume; terminal?: boolean; firstPrompt?: string; bot?: string; model?: string; background?: boolean },
): Promise<void> {
  const executor = preset?.executor ?? (repoId === null ? "shell" : await chooseExecutor(nodeId, repoId));
  if (!executor) return;
  const bot = preset?.bot;
  const key = sessionKey(nodeId, repoId, preset?.terminal, bot);
  sessionExecutors.set(key, executor);
  // A new AI picks lepons up as it starts: no restart left to offer or wait for (restartWhenIdle).
  mcpRestart.delete(key);
  // Started anew: nothing of the AI it replaces is to be attached again or kept out of its screen.
  droppedUp.delete(key);
  staleLines.delete(key);
  saveLayout();
  // Another AI or a new talk under the same key: the chat holding the last one's would keep it over the new one.
  dropChat(chatViews, key);
  cockpit.watchChat(key, "", "", false);
  const view = terminalFor(key);
  view.term.reset();
  states.set(key, { kind: "connecting" });
  renderRail();
  const resume = bot !== undefined ? false : preset?.resume ?? resumeChosen();
  // The work its timelapse shows is no part of another talk.
  if (resume !== true) forgetLapse(key);
  const restarted = await cockpit.restartSession(nodeId, repoId, view.term.cols, view.term.rows, executor, resume, bot !== undefined || bypassChosen(), preset?.terminal, preset?.firstPrompt, bot, preset?.model);
  states.set(key, restarted);
  renderRail();
  if (restarted.kind === "ready" && !preset?.background) view.term.focus();
  await afterOpen([{ key, opened: restarted, executor }]);
}

/**
 * "worktree에서 AI 추가": the picker in worktree mode. "AI 모델 변경" starts
 * the folder's session again with the AI picked; "worktree에서 하나 더" has
 * main make a worktree and opens the AI there, beside this folder's.
 */
async function addAgentInWorktree(nodeId: string, repoId: string, startMode: "change" | "add" = "add"): Promise<void> {
  const executor = await chooseExecutor(nodeId, repoId, true, startMode);
  const pick = worktreePicked;
  worktreePicked = undefined;
  if (!executor || !pick) return;
  // Read before the AI at work is replaced: its record is the folder's latest until then.
  // Changed in place, it may go back to an AI's own conversation (continueWith); a worktree starts its own.
  const handoff: Handoff = pick.handoff ? await cockpit.handoffText(nodeId, repoId, pick.mode === "change" && isAgentKind(executor) ? executor : undefined, undefined, pick.from).catch(() => ({})) : {};
  if (pick.handoff && !handoff.text && !handoff.resume) showToast(t("worktree.freshNote"), 6000);
  if (pick.mode === "change") {
    const key = sessionKey(nodeId, repoId);
    showView("terminal");
    if (!placeTab(projectOf(key), { kind: "session", key })) return;
    const resume = resumeChosen();
    return restartPaneSession(nodeId, repoId, { executor, resume: pick.handoff ? handoff.resume ?? false : resume, firstPrompt: handoff.text });
  }
  // The dialog's resume choice was about the original folder: a worktree starts fresh unless its conversation came along.
  resumeChosen();
  const made = await cockpit.addWorktree(nodeId, repoId, pick.task, pick.carry);
  if (!made) return;
  nodes = made.nodes;
  await cockpit.setFolderLlm(nodeId, made.repoId, pick.llm ?? null).catch(() => undefined);
  if (pick.carry && !made.resume) showToast(t("worktree.freshNote"), 6000);
  const key = sessionKey(nodeId, made.repoId);
  showView("terminal");
  if (!placeTab(projectOf(key), { kind: "session", key })) return renderRail();
  pastPicked = made.resume;
  setResume(false);
  await showPlaced(nodeId, made.repoId, false, () => executor, handoff.text);
}

/**
 * The chat chip's "다른 AI로 이어가기": "AI 바꾸기" with the talk handed over, the AI already picked. Back to an AI the
 * folder left, it goes on with that AI's own conversation, told only what was done since (main's handoffText).
 * `model`: Codex on another model, going on with the same conversation. The chat shows the new one from the pick on.
 */
// `background`: picked on the phone, so the keys of whoever is at the PC stay where they are.
async function continueWith(nodeId: string, repoId: string, kind: AgentKind, model?: string, background = false): Promise<void> {
  const key = sessionKey(nodeId, repoId);
  const move: Switch = { to: kind, at: Date.now(), up: false, resume: model !== undefined, typed: false, ...(model ? { model } : {}) };
  // An account move still waiting is of the AI let go: it would restart the session under this move.
  topMoves.delete(key);
  pickedAccounts.delete(key);
  // An AI with no chat opens in the terminal: nothing to show meanwhile.
  if (chatAgent(kind)) switching.set(key, move);
  // The AI handed over from, before this pick replaces it.
  const from = sessionExecutors.get(key);
  sessionExecutors.set(key, kind);
  // Its questions and permission requests still up go with it: let go, the cards leave, its dialog on screen with them.
  for (const hook of hookList) if (hook.session === key) cockpit.hookRelease(hook.id);
  // Gone here now, not when main's next list comes (~20 ms): the chat made just below would draw them meanwhile.
  hookList = hookList.filter((hook) => hook.session !== key);
  const activity = activityOf(key);
  if (activity.menu !== undefined) leftMenus.set(key, activity.menu);
  activity.waiting = false;
  // Read now: the card the last read left would show until the next AI's first output is read (~3 s), the dialog quiet.
  capturePreview(key);
  dropChat(chatViews, key);
  renderPanes();
  // Read before the AI at work is replaced: its record is the folder's latest until then.
  const handoff: Handoff = model ? {} : await cockpit.handoffText(nodeId, repoId, kind, undefined, isAgentKind(from) ? from : undefined).catch(() => ({}));
  if (!model && !handoff.text && !handoff.resume) showToast(t("worktree.freshNote"), 6000);
  move.resume ||= handoff.resume !== undefined;
  move.typed = handoff.text !== undefined;
  await restartPaneSession(nodeId, repoId, { executor: kind, resume: model ? true : handoff.resume ?? false, firstPrompt: handoff.text, ...(model ? { model } : {}), ...(background ? { background } : {}) });
  if (switching.get(key) !== move) return;
  // Not up (not installed there, say): what the pane says then is the terminal's.
  if (states.get(key)?.kind === "ready") move.up = true;
  else switching.delete(key);
  renderPanes();
  void chatViews.get(key)?.refresh();
}

// --- an agent that is not installed --------------------------------------

/**
 * What follows opening one or more agent sessions: a note on each one that
 * did not open for a reason the operator can act on, and -- for an agent
 * that is not installed there -- one question for all of them, so a restore
 * of five Claude sessions asks once. 설치하기 opens that folder's plain
 * terminal and types the official installer into it, where its progress
 * and any failure are seen; 취소 leaves the note and the guide link.
 */
/** Sessions that came back without their agent while the install question was up. */
const queuedMissing: Array<MissingAgent & { key: string }> = [];

async function afterOpen(results: Array<{ key: string; opened: SessionState; executor: Executor }>): Promise<void> {
  const missing: Array<MissingAgent & { key: string }> = [];
  for (const { key, opened, executor } of results) {
    sessionNotes.delete(key);
    const found = findByKey(key);
    if (found && opened.kind === "ready" && executor !== "shell") sawAgent(found.node.id, executor);
    if (!found || opened.kind !== "closed" || executor === "shell") continue;
    const retry: [string, () => void] = [t("install.retry"), () => void reconnectOne(key, found.node)];
    if (opened.reason === "agent_missing") missing.push({ key, machine: machineLabel(found.node), agent: executor });
    else if (opened.reason === "unreachable") sessionNotes.set(key, { text: t("install.unreachable", { machine: machineLabel(found.node) }), actions: [retry] });
  }
  renderPanes();
  if (missing.length === 0) return;
  const dialog = el<HTMLDialogElement>("installDialog");
  // Already asking: these share that question's answer rather than going unasked.
  if (dialog.open) {
    queuedMissing.push(...missing);
    return;
  }
  const question = installQuestion(missing, t, missing.every(({ key }) => installsItself(key)));
  el<HTMLElement>("installTitle").textContent = question.message;
  el<HTMLParagraphElement>("installText").textContent = question.detail;
  dialog.returnValue = "";
  const install = await new Promise<boolean>((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "install"), { once: true });
    dialog.showModal();
  });
  missing.push(...queuedMissing.splice(0));
  if (!install) {
    for (const { key, agent } of missing) {
      sessionNotes.set(key, {
        text: t("install.declined", { agent: agents[agent].label }),
        actions: [[t("install.run"), () => void startInstall([key], agent)], [t("guide.open"), () => void openGuide("here")]],
      });
    }
    renderPanes();
    return;
  }
  // One install per machine and agent, for all of its folders asked for.
  const groups = new Map<string, { keys: string[]; agent: AgentKind }>();
  for (const { key, machine, agent } of missing) {
    const group = groups.get(machine + "\0" + agent) ?? { keys: [], agent };
    groups.set(machine + "\0" + agent, { ...group, keys: [...group.keys, key] });
  }
  for (const { keys, agent } of groups.values()) await startInstall(keys, agent);
}

/** Over SSH to a Linux or Mac PC Lepons runs the installer itself (installOver); elsewhere it is typed into a terminal. */
const installsItself = (key: string): boolean => {
  const node = findByKey(key)?.node;
  return node?.kind === "ssh" && node.windows !== true;
};

/** Installs `agent` for these sessions of one machine: run over SSH, or typed into the first one's folder terminal. */
async function startInstall(keys: string[], agent: AgentKind): Promise<void> {
  // Not waited on: a minute's download holds up no other machine's install.
  if (installsItself(keys[0]!)) return void installOver(keys, agent);
  await installFor(keys[0]!, agent);
  for (const key of keys) waitForInstall(key, agent);
}

/** The installs over SSH running now, by node and agent: the sessions waiting on each, told its newest line. */
const installsRunning = new Map<string, { keys: Set<string>; line(text: string): void }>();
cockpit.onInstallProgress((nodeId, agent, line) => installsRunning.get(`${nodeId}\0${agent}`)?.line(line));

/**
 * Lepons runs the agent's official installer on that PC over SSH (main's installAgent), its newest line on each
 * session's note. Installed and found there, the sessions open again. Stopped -- sudo wanted a password (never
 * typed), a command it needs is missing, it failed -- the note says why, with the line to run there by hand.
 */
async function installOver(asked: string[], agent: AgentKind): Promise<void> {
  const found = findByKey(asked[0]!);
  if (!found) return;
  const nodeId = found.node.id;
  const label = agents[agent].label;
  const id = `${nodeId}\0${agent}`;
  // Asked again while one runs (another session's 설치하기): these sessions wait on that run, and hear how it went.
  const joined = installsRunning.get(id);
  const keys = joined?.keys ?? new Set<string>();
  for (const key of asked) keys.add(key);
  const say = (text: string, actions: Array<[string, () => void]> = []) => {
    for (const key of keys) sessionNotes.set(key, { text, actions });
    renderPanes();
  };
  const running = t("install.agentRunning", { agent: label });
  say(running);
  if (joined) return;
  installsRunning.set(id, { keys, line: (line) => say(`${running} · ${line}`) });
  const result = await cockpit.installAgent(nodeId, agent).catch(() => ({ ok: false as const, why: "failed" as const, tail: [] }));
  installsRunning.delete(id);
  const again: [string, () => void] = [t("install.retry"), () => void installOver([...keys], agent)];
  // Run by hand there, or by a run this window lost track of (it was reloaded): the way back in, as waitForInstall's.
  const reopenAll: [string, () => void] = [t("install.reopen"), () => {
    agentReports.delete(nodeId);
    for (const key of keys) void reopen(key);
  }];
  // main is still running one this window no longer follows: said so, with the ways on once it ends.
  if ("busy" in result) return say(running, [reopenAll, again]);
  if (result.ok) {
    agentReports.delete(nodeId);
    showToast(t("install.agentDone", { agent: label }));
    for (const key of keys) void reopen(key);
    return;
  }
  const line = installLine(agent, "posix");
  const why = result.why === "sudo" ? t("install.needsAdmin")
    : result.why === "missing" ? t("install.noTool", { tool: result.tool ?? "" })
    : result.why === "notFound" ? t("install.notFound", { agent: label })
    : result.why === "unreachable" ? t("install.cannotReach", { machine: machineLabel(found.node) })
    : t("install.agentFailed", { agent: label });
  say([why, ...result.tail, t("install.manual", { command: line })].join(" · "), [
    [t("guide.copy"), () => cockpit.writeClipboard(line)],
    again,
    reopenAll,
  ]);
}

/** The agent's pane while its install runs next door: the way back in. */
function waitForInstall(key: string, agent: AgentKind): void {
  sessionNotes.set(key, { text: t("install.waiting", { agent: agents[agent].label }), actions: [[t("install.reopen"), () => void reopen(key)]] });
  renderPanes();
}

/** Reopens a session with the agent it was opened with, after an install or a failure. */
async function reopen(key: string): Promise<void> {
  const found = findByKey(key);
  // A PC's own terminal has no folder: its key is the PC's id.
  const nodeId = found?.node.id ?? nodes.find((node) => node.id === key)?.id;
  const executor = sessionExecutors.get(key);
  if (nodeId === undefined || !executor) return;
  sessionNotes.delete(key);
  await restartPaneSession(nodeId, found?.repo.id ?? null, { executor, resume: true, ...(found?.terminal !== false ? { terminal: true } : {}), ...(found?.bot !== undefined ? { bot: found.bot } : {}) });
}

/** A stopped session opened again: attached to its tmux when the network cut it off while up (reattaches), else restarted. */
const reconnectOne = (key: string, node: NodeConfig): Promise<void> =>
  reattaches(states.get(key), node, droppedUp.has(key)) ? reattach(key) : reopen(key);

/** Opens a cut-off session again as the chat's own reconnect does (keepReconnecting): tmux's session, and the AI in it, attached again. */
async function reattach(key: string): Promise<void> {
  const found = findByKey(key);
  const executor = sessionExecutors.get(key);
  if (!executor || (!found && !nodes.some((node) => node.id === key))) return;
  sessionNotes.delete(key);
  states.set(key, { kind: "connecting" });
  renderRail();
  const view = terminalFor(key);
  // A PC's own terminal has no folder: its key is the PC's id.
  const opened = await cockpit.openSession(found?.node.id ?? key, found?.repo.id ?? null, view.term.cols, view.term.rows, executor, true,
    found?.bot !== undefined || bypassChosen(), found?.terminal ?? true, undefined, found?.bot);
  states.set(key, opened);
  renderRail();
  await afterOpen([{ key, opened, executor }]);
}

/**
 * Opens the folder's plain terminal and types the agent's installer there.
 * Typed, not run behind the operator's back: the terminal shows what it does
 * and whether it worked, and the note under it can run it again. tmux is
 * the exception: main installs it out of sight and the note carries the outcome.
 */
async function installFor(agentKey: string, agent: AgentKind | "tmux"): Promise<void> {
  const found = findByKey(agentKey);
  if (!found) return;
  const key = sessionKey(found.node.id, found.repo.id, true);
  const alreadyOpen = states.get(key)?.kind === "ready";
  await activate(found.node.id, found.repo.id, true);
  if (states.get(key)?.kind !== "ready") return;
  const tmux = agent === "tmux";
  const line = tmux ? tmuxInstallLine : installLine(agent, terminalShell(found.node, navigator.platform.startsWith("Win") ? "win32" : "other"));
  const copy: [string, () => void] = [t("guide.copy"), () => cockpit.writeClipboard(line)];
  const shut: NoteAction = [t("common.close"), () => {
    sessionNotes.delete(key);
    renderPanes();
  }];
  const nodeId = found.node.id;
  const recheck: NoteAction = [t("install.recheckTmux"), () => void cockpit.recheckTmux(nodeId).then((has) => {
    if (has) sessionNotes.delete(key);
    else showToast(t("install.tmuxStillMissing"));
    renderPanes();
  }), "rotateCw"];
  if (tmux) {
    // Run by main out of sight, so an open or reattached terminal never takes it as input.
    sessionNotes.set(key, { text: t("install.tmuxRunning"), actions: [] });
    renderPanes();
    const result = await cockpit.installTmux(nodeId);
    if ("busy" in result) return;
    if (result.ok && await cockpit.recheckTmux(nodeId)) {
      sessionNotes.delete(key);
      showToast(t("install.tmuxDone"));
    } else {
      const tail = result.ok ? [] : result.tail;
      sessionNotes.set(key, { text: [t("install.tmuxFailed"), ...tail].join(" · "), actions: [copy, shut, recheck] });
    }
  } else if (!canTypeInto(found.node, alreadyOpen)) {
    sessionNotes.set(key, { text: t("install.paste", { command: line }), actions: [copy, shut] });
  } else {
    const type = () => {
      typeInto(key, line);
      setTimeout(() => typeInto(key, "\r"), 150);
    };
    // A beat for the new shell's prompt, so the line is not typed into nothing.
    setTimeout(type, 500);
    sessionNotes.set(key, { text: t("install.typed", { agent: agents[agent].label }), actions: [[t("install.again"), type], copy, shut] });
  }
  renderPanes();
  if (!tmux) showToast(t(found.node.kind === "local" && navigator.platform.startsWith("Win") ? "install.toastWin" : "install.toast", { command: agent }));
}

/**
 * The AI accounts tab's install and sign-in lines: typed into this PC's
 * first folder's terminal, where the browser sign-in and any failure are
 * seen. With no folder, or a terminal already busy, the line is copied.
 */
/** Types a line into a PC's home terminal; copies it when that cannot be typed into. */
async function runInTerminal(nodeId: string, line: string, note?: string, typed = "settings.agents.typed"): Promise<void> {
  const say = (text: string) => showToast(note ? `${note} ${text}` : text);
  const node = nodes.find((candidate) => candidate.id === nodeId);
  const copy = () => {
    cockpit.writeClipboard(line);
    say(t("settings.agents.copied", { command: line }));
  };
  if (!node) return copy();
  const key = sessionKey(node.id, null, true);
  const alreadyOpen = states.get(key)?.kind === "ready";
  await activate(node.id, null, true);
  if (states.get(key)?.kind !== "ready" || !canTypeInto(node, alreadyOpen)) return copy();
  // A beat for the new shell's prompt, as installFor waits.
  setTimeout(() => {
    typeInto(key, line);
    setTimeout(() => typeInto(key, "\r"), 150);
  }, 500);
  say(t(typed));
}

/** Above any open dialog: a modal's backdrop would leave it unreadable. */
function raiseToast(toast: HTMLElement): void {
  toastLeaving?.cancel();
  toastLeaving = undefined;
  toast.hidden = false;
  toast.togglePopover(false);
  toast.showPopover();
}
let toastLeaving: Animation | undefined;
/** It leaves faster than it came. */
function dropToast(toast: HTMLElement): void {
  toastLeaving = play(toast, [{ opacity: 1, translate: "0 0" }, { opacity: 0, translate: "0 8px" }], FAST);
  if (toastLeaving) toastLeaving.onfinish = () => (toast.hidden = true);
  else toast.hidden = true;
}
let toastTimer: ReturnType<typeof setTimeout> | undefined;
/** A line at the foot of the window for a few seconds (0: until a button is pressed); the phone's toast, reused. `action`: one button after it; `close`: a second one that only closes it. */
function showToast(text: string, ms = 8000, action?: { label: string; run(): void }, close?: { label: string; run(): void }): void {
  const toast = el<HTMLDivElement>("phoneToast");
  toast.replaceChildren(text);
  for (const each of [action, close]) {
    if (!each) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "toastAction";
    button.textContent = each.label;
    button.addEventListener("click", () => {
      clearTimeout(toastTimer);
      dropToast(toast);
      each.run();
    });
    toast.append(button);
  }
  raiseToast(toast);
  clearTimeout(toastTimer);
  if (ms > 0) toastTimer = setTimeout(() => dropToast(toast), ms);
}

// --- views --------------------------------------------------------------

type View = "terminal" | "map" | "guide" | "workflow" | "automation" | "bots";

/** When the workflow map was last closed: a session with steps since then is "New" on it. */
let workflowSeenAt = Date.now();

/**
 * The question a waiting session's screen shows, read the way the phone reads
 * it (phone/menu.ts): the numbered menu at the foot, and the line above it.
 */
function questionOf(key: string): Question | undefined {
  const term = terminals.get(key)?.term;
  if (!term) return undefined;
  const buffer = term.buffer.active;
  const rows: Array<{ text: string; wrapped: boolean }> = [];
  for (let y = Math.max(0, buffer.length - 60); y < buffer.length; y++) {
    const line = buffer.getLine(y);
    if (line) rows.push({ text: line.translateToString(true), wrapped: buffer.type === "normal" && line.isWrapped });
  }
  const lines = withoutSidebar(reflow(rows));
  const options = menuFrom(lines);
  if (!options) return undefined;
  const bare = (line: string) => line.replace(/^\s*[│┃║]/, "").replace(/[│┃║]\s*$/, "").trim();
  const first = lines.findLastIndex((line) => /^(?:[❯›>▶➜→*]\s*)?1[.)]\s/.test(bare(line)));
  const text = lines.slice(0, Math.max(0, first)).map(bare).findLast((line) => line !== "" && !/^[─━═╌╍┄┅╭╮╰╯┌┐└┘├┤┬┴┼]+$/.test(line));
  return { ...(text ? { text } : {}), options };
}

/** Everything the workflow map draws, from what the window already holds: no read is made for it. */
function workflowMapInput(): MapInput {
  const repoOf = shareMap ? new Map(shareMap.repos.map((repo) => [repo.wireId, repo.ownerNodeId])) : undefined;
  return {
    // Minutes are enough for "n분 전" and "오늘": a finer clock would make every tick a change.
    now: Math.floor(Date.now() / 60000) * 60000,
    pcs: nodes.map((node) => {
      const state = pcStateOf(node), os = osName(node, navigator.platform);
      return { id: node.id, label: machineLabel(node), ...(node.kind === "local" ? { local: true } : {}), status: t(`phone.pc.${state}`), state, ...(os ? { os } : {}) };
    }),
    folders: nodes.flatMap((node) => node.repos.map((repo) => ({
      id: sessionKey(node.id, repo.id), pc: node.id, label: repo.label,
      ...(repo.worktree ? { worktreeOf: sessionKey(node.id, repo.worktree.of) } : {}),
    }))),
    sessions: snapshotSessions(false).map((session) => {
      const executor = session.terminal ? "shell" : sessionExecutors.get(session.key) ?? findByKey(session.key)!.node.agent;
      const cached = workflowFetches.get(session.key)?.result;
      const workflow = cached?.ok === true ? cached.workflow : undefined;
      const state = states.get(session.key);
      return {
        id: session.key, folder: sessionKey(session.nodeId, session.repoId), mood: session.mood, ...(activityOf(session.key).finished ? { finished: true } : {}),
        label: executor === "shell" ? t("session.shell") : agentLabel(executor),
        // Only a running session gets to speak for itself: a closed one says why, not what its old record said.
        ...(state?.kind === "ready" || state?.kind === "connecting" ? {} : { note: describe(state) }),
        ...((workflow?.events.at(-1)?.at ?? 0) > workflowSeenAt ? { fresh: true } : {}),
        ...(workflow ? { workflow } : {}),
      };
    }),
    delegations: delegationCache.map((handoff) => ({
      id: handoff.id, from: handoff.fromNodeId, toFolder: sessionKey(handoff.toNodeId, handoff.toRepoId),
      running: handoff.status === "running", instructions: handoff.instructions.slice(0, 300), at: handoff.at,
    })),
    shares: (shareMap?.edges ?? []).flatMap((edge) => {
      const owner = repoOf?.get(edge.repoWireId);
      return owner === undefined ? [] : [{ from: owner, to: edge.consumerNodeId }];
    }),
    // Under their folders, as subagents are; each stands for its own session (the key it is listed by).
    bots: [...botsByKey].map(([key, bot]) => {
      const job = (id: string) => oneLine(bot.jobs.find((each) => each.id === id)?.instructions, 80);
      const why = (run: BotRun) => (run.reason && (run.state === "skipped" || run.state === "failed") ? skipText(run.reason) : undefined);
      const run = (each: BotRun) => ({ at: Date.parse(each.startedAt), state: each.state, ...(why(each) ? { why: why(each)! } : {}) });
      return {
        id: bot.id, folder: sessionKey(bot.nodeId, bot.repoId), name: bot.name, session: key, ai: keyAiLabel(bot, llmSaved.keys, llmSaved.llms) ?? agents[bot.executor]?.label ?? bot.executor,
        ...(bot.paused ? { paused: true } : {}), ...(bot.nextRun ? { next: Date.parse(bot.nextRun) } : {}), ...(bot.last ? { last: run(bot.last) } : {}),
        ...(bot.missed ? { missed: bot.missed.count } : {}),
        runs: (bot.runs ?? []).map((each) => ({ ...run(each), ...(job(each.jobId) ? { job: job(each.jobId)! } : {}) })),
      };
    }),
  };
}

const workflowMap = createWorkflowMap(workflowHost, el<HTMLButtonElement>("waitingPill"), {
  input: workflowMapInput,
  show: () => {
    if (activeView !== "workflow") el<HTMLButtonElement>("openWorkflow").click();
  },
  goTo(key) {
    const found = findByKey(key);
    if (found) void activate(found.node.id, found.repo.id, found.terminal, found.bot);
  },
  openBot(id) {
    openBot(id);
    if (activeView !== "bots") beforeBots = activeView;
    showView("bots");
  },
  question: questionOf,
  history: (key) => {
    if (!workflowFetches.has(key)) void loadWorkflow(key);
    return sessionMeta.get(key)?.history ?? [];
  },
  translate: (text) => cockpit.translate(text, currentLocale),
});

/** Back to the terminals from any other view, as a second press on a view's button does. */
function backToTerminal(): void {
  showView("terminal");
  refitVisiblePanes();
}
el<HTMLButtonElement>("viewBack").addEventListener("click", backToTerminal);

// Capture, on window, as Ctrl+, is: a focused terminal would otherwise take the key.
window.addEventListener("keydown", (event) => {
  const toggle = (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.code === "KeyM";
  // Not while an IME is composing: its Esc cancels the composition, not the view. Nor
  // while typing in a field (a bot's form), where Esc is the field's.
  const typing = (event.target as Element | null)?.closest?.("input, textarea:not(.xterm-helper-textarea), [contenteditable]:not([contenteditable=false])");
  const back = event.key === "Escape" && ["workflow", "automation", "bots", "map"].includes(activeView) && !typing && !event.isComposing && event.keyCode !== 229;
  if ((!toggle && !back) || document.querySelector("dialog[open]")) return;
  // Inside a chat (the bot page's), its own menus and popups take Esc first: the view steps back only for an Esc
  // that none of them took (stopped or prevented), heard as it comes back up to the window. The same for the
  // terminal of a bot with no chat (OpenCode): its Esc is the program's.
  if (back && (event.target as Element | null)?.closest?.(".chatView, .botChatFrame .xterm")) {
    window.addEventListener("keydown", (again) => {
      if (again === event && !event.defaultPrevented) viewKey(false, true);
    }, { once: true });
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  viewKey(toggle, back);
}, true);

/** Ctrl+Shift+M, or Esc on a view: Esc steps back inside the view first, then leaves it as the view's own button would. */
function viewKey(toggle: boolean, back: boolean): void {
  // The map's list, focus, panel; a bot's page. The share map has no button: it goes to the terminals.
  if (back && (activeView === "workflow" ? workflowMap.escape() : activeView === "automation" ? automationEscape() : activeView === "bots" && botsEscape())) return;
  if (back && activeView === "map") backToTerminal();
  else el<HTMLButtonElement>(back && activeView === "automation" ? "openSchedules" : back && activeView === "bots" ? "openBots" : "openWorkflow").click();
}

function showView(view: View): void {
  const leavingBots = activeView === "bots" && view !== "bots";
  terminalPanel.hidden = view !== "terminal";
  mapHost.hidden = view !== "map";
  guideHost.hidden = view !== "guide";
  if (activeView === "workflow" && view !== "workflow") workflowSeenAt = Date.now();
  workflowHost.hidden = view !== "workflow";
  automationHost.hidden = view !== "automation";
  botsHost.hidden = view !== "bots";
  updateSplitLimits();
  // Files open in panes stay open across views, as terminals do: their
  // overlays hide with the terminal panel (CSS) and only need lining up
  // again when it comes back. A web tab an AI drives goes on painting under the other view.
  positionFileOverlays();
  el<HTMLButtonElement>("openMap").classList.toggle("on", view === "map");
  el<HTMLButtonElement>("openWorkflow").classList.toggle("on", view === "workflow");
  el<HTMLButtonElement>("openBots").classList.toggle("on", view === "bots");
  el<HTMLButtonElement>("openSchedules").classList.toggle("on", view === "automation");
  activeView = view;
  fitRail();
  zoomBar.hidden = view !== "map";
  el<HTMLButtonElement>("viewBack").hidden = view === "terminal";
  showZoom();
  setWorkflowWatching(view === "workflow");
  workflowMap.setVisible(view === "workflow");
  // One round of reads on opening; the timer keeps them fresh while it stays open.
  if (view === "workflow") void refreshWorkflowGraphData(nodes);
  if (view === "automation") showAutomation();
  else hideTodayTip();
  // Off the bot page: a chat or terminal it held goes back to its pane.
  if (view === "bots") showBots();
  else if (leavingBots) renderPanes();
}

/** Which view is on screen. */
let activeView: View = "terminal";
const zoomBar = el<HTMLDivElement>("zoomBar");
const zoomPct = el<HTMLSpanElement>("zoomPct");

function showZoom(): void {
  zoomPct.textContent = `${Math.round(mapZoom * 100)}%`;
}

/** Clamped: past these the labels stop being readable in either direction. */
function setZoom(factor: number): void {
  const next = Math.min(2, Math.max(0.4, mapZoom * factor));
  if (next === mapZoom) return;
  mapZoom = next;
  localStorage.setItem("mapZoom", String(next));
  void refreshMap();
  showZoom();
}
el<HTMLButtonElement>("zoomIn").addEventListener("click", () => setZoom(1.1));
el<HTMLButtonElement>("zoomOut").addEventListener("click", () => setZoom(1 / 1.1));
mapHost.addEventListener(
  "wheel",
  (event) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    setZoom(event.deltaY < 0 ? 1.1 : 1 / 1.1);
  },
  { passive: false },
);

/** The last shares the folders' dependencies suggested; drawn at once, refreshed behind. */
let mapSuggestions: MapState["suggestions"] = [];
async function refreshMap(fetchSuggestions = true): Promise<void> {
  const state = await cockpit.mapState();
  // One just made is a real line already, before the next fetch says so;
  // one the operator waved off stays off.
  const hidden = new Set(JSON.parse(localStorage.getItem("hiddenSuggestions") ?? "[]") as string[]);
  state.suggestions = mapSuggestions?.filter((suggestion) => !hidden.has(`${suggestion.repoWireId}|${suggestion.consumerNodeId}`) &&
    !state.edges.some((edge) => edge.repoWireId === suggestion.repoWireId && edge.consumerNodeId === suggestion.consumerNodeId));
  shareMap = state;
  // Reading every folder's manifests can take a while on another PC; the
  // map does not wait for it, and redraws once if anything changed.
  if (fetchSuggestions) {
    void cockpit.shareSuggestions().then((found) => {
      if (JSON.stringify(found) === JSON.stringify(mapSuggestions)) return;
      mapSuggestions = found;
      if (activeView === "map") void refreshMap(false);
    }, () => undefined);
  }
  const previews = new Map<string, string>();
  for (const [key, meta] of sessionMeta) if (meta.preview) previews.set(key, meta.preview);
  const actions: MapActions = {
    grant: (repoWireId, consumerNodeId) => applyOnMap(consumerNodeId, true,
      () => cockpit.setGrant(consumerNodeId, repoWireId, true), () => void actions.grant(repoWireId, consumerNodeId)),
    setMcpAgents: (nodeId, agents) => applyOnMap(nodeId, false,
      () => cockpit.setMcpAgents(nodeId, agents), () => void actions.setMcpAgents(nodeId, agents)),
    dismiss: (repoWireId, consumerNodeId) => {
      const hidden = new Set(JSON.parse(localStorage.getItem("hiddenSuggestions") ?? "[]") as string[]);
      hidden.add(`${repoWireId}|${consumerNodeId}`);
      localStorage.setItem("hiddenSuggestions", JSON.stringify([...hidden]));
      void refreshMap(false);
    },
    // A cut cannot fail where the operator could do anything about it (a PC
    // that is off is cleaned when it is added back), so only a throw counts --
    // not a registration error left by the lines that remain.
    revoke: (repoWireId, consumerNodeId) => applyOnMap(consumerNodeId, false,
      async () => ({ ...(await cockpit.setGrant(consumerNodeId, repoWireId, false)), error: undefined }),
      () => void actions.revoke(repoWireId, consumerNodeId)),
  };
  renderMap(mapHost, state, actions, previews, mapZoom, mapApplying);
}

/** Map changes still being applied on a PC (a count: a merged line cuts several at once), and the last that failed. */
const mapBusy = new Map<string, number>();
const mapApplying = new Map<string, ApplyState>();

/**
 * Runs one map change for a PC, showing it as in progress on that PC's card
 * until the PC has been registered or cleaned, and as a retry if it failed.
 * `mustOpen`: a drawn line that left the share closed failed too.
 */
async function applyOnMap(nodeId: string, mustOpen: boolean, run: () => Promise<ShareStatus>, retry: () => void): Promise<void> {
  mapBusy.set(nodeId, (mapBusy.get(nodeId) ?? 0) + 1);
  mapApplying.set(nodeId, { kind: "busy" });
  void refreshMap(false);
  let status: ShareStatus | undefined;
  try {
    status = await run();
  } catch {
    // Reported below as a failure with nothing more to say.
  }
  const left = (mapBusy.get(nodeId) ?? 1) - 1;
  if (left > 0) mapBusy.set(nodeId, left);
  else mapBusy.delete(nodeId);
  if (status) shares.set(nodeId, status);
  if (!status || status.error !== undefined || (mustOpen && !status.enabled)) {
    const error = status?.error;
    const detail = !error ? "" : error === "forward_denied" ? t("share.forwardDeniedFix") : reasonText(error);
    mapApplying.set(nodeId, { kind: "failed", detail, retry });
  } else if (left === 0) mapApplying.delete(nodeId);
  await refreshMap();
  renderRail();
}

el<HTMLButtonElement>("openMap").addEventListener("click", async () => {
  showView("map");
  await refreshMap();
});

/** The guide, scrolled to one of its sections (`guide-<section>`) when named. */
async function openGuide(section?: string): Promise<void> {
  renderGuide(guideHost, await cockpit.setupInfo(), { openPhone: () => void openPhoneDialog() });
  showView("guide");
  if (section) document.getElementById(`guide-${section}`)?.scrollIntoView();
}
/**
 * The custom-pet guide, docs/pet-guide.md inlined at build time, in the
 * guide's view with the reading style files get. Korean only for now.
 */
function openPetGuide(): void {
  const frame = document.createElement("iframe");
  frame.className = "fileFrame";
  frame.style.cssText = "display:block;height:100%";
  frame.setAttribute("sandbox", "");
  frame.srcdoc = markdownStyle() + renderMarkdown(petGuide).html;
  guideHost.replaceChildren(frame);
  showView("guide");
}
// Both sit in the add-machine chooser now, so they close it on the way.
el<HTMLButtonElement>("openGuide").addEventListener("click", () => {
  addDialog.close();
  void openGuide();
});

/** Where a second press on the workflow button goes back to. */
let beforeWorkflow: View = "terminal";

el<HTMLButtonElement>("openWorkflow").addEventListener("click", () => {
  // The button is a toggle: the board is something you glance at and leave,
  // so the way back is the same button rather than a hunt for the view you
  // came from. Terminals were only hidden, so they come back as they were.
  if (activeView === "workflow") {
    // Spent once used: two views that came from each other would otherwise send Esc back and forth forever.
    const back = beforeWorkflow;
    beforeWorkflow = "terminal";
    if (back === "map") el<HTMLButtonElement>("openMap").click();
    else if (back === "guide") void openGuide();
    else if (back === "automation" || back === "bots") showView(back);
    else {
      showView("terminal");
      refitVisiblePanes();
    }
    return;
  }
  beforeWorkflow = activeView;
  showView("workflow");
});
attachHover(el<HTMLButtonElement>("openWorkflow"), () => t("wfmap.toggleHint", { keys: navigator.platform.startsWith("Mac") ? "⌘⇧M" : "Ctrl+Shift+M" }));

// Collapsing the rail changes every view's available width: terminals need
// a refit (once immediately, once after the width transition lands) and a
// visible map needs its edges redrawn against the new geometry.
const railToggle = el<HTMLButtonElement>("railToggle");
const railAside = el<HTMLElement>("rail");
const afterRailResize = (): void => {
  refitVisiblePanes();
  if (mapHost.hidden === false) void refreshMap();
};
const setRailCollapsed = (collapsed: boolean): void => {
  delete document.body.dataset.railWas; // the person's own choice: the bot page does not put it back later
  document.body.classList.toggle("railCollapsed", collapsed);
  railToggle.textContent = collapsed ? "»" : "«";
  localStorage.setItem("railCollapsed", collapsed ? "1" : "0");
};
railToggle.addEventListener("click", () => {
  setRailCollapsed(!document.body.classList.contains("railCollapsed"));
  afterRailResize();
});
// Kept across restarts, like its width below.
if (localStorage.getItem("railCollapsed") === "1") setRailCollapsed(true);
/** The bot page in a narrow window folds the rail to its icons while it is shown (not kept), then puts it back as it was. */
function fitRail(): void {
  const fold = activeView === "bots" && matchMedia("(max-width: 1180px)").matches;
  const was = document.body.dataset.railWas;
  if (fold === (was !== undefined)) return;
  if (fold) document.body.dataset.railWas = String(document.body.classList.contains("railCollapsed"));
  else delete document.body.dataset.railWas;
  document.body.classList.toggle("railCollapsed", fold || was === "true");
  el("railToggle").textContent = document.body.classList.contains("railCollapsed") ? "»" : "«";
}
matchMedia("(max-width: 1180px)").addEventListener("change", fitRail);
railAside.addEventListener("transitionend", (event) => {
  if (event.propertyName === "width") afterRailResize();
});
attachHover(railToggle, () =>
  t(document.body.classList.contains("railCollapsed") ? "rail.expand" : "rail.collapse"),
);

// Dragging the rail's right edge sets its width, kept across restarts. The
// panes refit once the drag ends, as after dragging a pane divider.
const railEdge = el<HTMLDivElement>("railEdge");
const setRailWidth = (px: number): void =>
  document.documentElement.style.setProperty("--rail", `${Math.min(520, Math.max(180, px))}px`);
const savedRailWidth = Number(localStorage.getItem("railWidth"));
if (savedRailWidth) setRailWidth(savedRailWidth);
railEdge.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  railEdge.setPointerCapture(event.pointerId);
  document.body.classList.add("railDragging");
});
railEdge.addEventListener("pointermove", (event) => {
  if (document.body.classList.contains("railDragging")) setRailWidth(event.clientX - railAside.getBoundingClientRect().left);
});
const endRailDrag = (): void => {
  if (!document.body.classList.contains("railDragging")) return;
  document.body.classList.remove("railDragging");
  localStorage.setItem("railWidth", String(railAside.offsetWidth));
  afterRailResize();
};
railEdge.addEventListener("pointerup", endRailDrag);
railEdge.addEventListener("pointercancel", endRailDrag);

// --- adding work --------------------------------------------------------

// Registering a folder must not open a session: MCP tools attach when a
// session starts, so opening one here would attach before the operator has
// had a chance to share the folder on the map, and a share connected
// afterwards would stay invisible to it. The row appears from renderRail()
// alone; clicking it is what opens a session, same as any other row.
async function addLocalFolder(): Promise<void> {
  const result = await cockpit.addLocalFolder();
  nodes = result.nodes;
  renderRail();
}

// --- renaming a repository ----------------------------------------------

const renameDialog = el<HTMLDialogElement>("renameDialog");
const renameInput = el<HTMLInputElement>("renameInput");
const renameNote = el<HTMLDivElement>("renameNote");
/** What the rename dialog changes: a folder's label, a PC's name, or a PC's address. */
let renameTarget: { kind: "repo"; node: NodeConfig; repo: RepoConfig } | { kind: "pc" | "address"; node: NodeConfig } | undefined;

function openRenameDialog(target: NonNullable<typeof renameTarget>): void {
  renameTarget = target;
  const [title, sub] = target.kind === "repo" ? ["rename.title", "rename.sub"]
    : target.kind === "pc" ? ["rename.pcTitle", "rename.pcSub"]
    : ["rail.editConnection", "rename.addressSub"];
  el("renameTitle").textContent = t(title);
  el("renameSub").textContent = t(sub);
  renameInput.value = target.kind === "repo" ? target.repo.label
    : target.kind === "pc" ? machineLabel(target.node)
    : target.node.kind === "ssh" ? target.node.destination : "";
  const more = target.kind === "address" && target.node.kind === "ssh" ? target.node.alternates ?? [] : [];
  el<HTMLTextAreaElement>("renameMore").value = more.join("\n");
  const moreBox = el<HTMLDetailsElement>("renameMoreBox");
  moreBox.hidden = target.kind !== "address";
  moreBox.open = more.length > 0;
  renameNote.textContent = "";
  renameNote.className = "note";
  renameDialog.showModal();
}
/** The extra addresses typed in a box, one per line. */
const linesOf = (id: string): string[] => el<HTMLTextAreaElement>(id).value.split(/[\n,]/).map((line) => line.trim()).filter(Boolean);
el<HTMLButtonElement>("renameCancel").addEventListener("click", () => renameDialog.close());
el<HTMLFormElement>("renameForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const target = renameTarget;
  if (!target) return;
  if (target.kind === "address") {
    renameNote.className = "note";
    renameNote.textContent = t("remote.connecting");
    const result = await cockpit.retargetNode(target.node.id, renameInput.value, linesOf("renameMore"));
    nodes = result.nodes;
    renderRail();
    if (result.error !== undefined) {
      renameNote.className = "note bad";
      renameNote.textContent = closeReasons[result.error] ? reasonText(result.error) : result.error;
      return;
    }
    renameDialog.close();
    return;
  }
  const validated = validateRepoLabel(renameInput.value);
  if (!validated.ok) {
    renameNote.className = "note bad";
    renameNote.textContent = t(validated.reason === "empty" ? "rename.empty" : "rename.tooLong");
    return;
  }
  nodes = target.kind === "repo"
    ? await cockpit.renameRepo(target.node.id, target.repo.id, validated.label)
    : await cockpit.renameNode(target.node.id, validated.label);
  renameDialog.close();
  renderRail();
});

const remoteDialog = el<HTMLDialogElement>("remoteDialog");
const remoteNote = el<HTMLDivElement>("remoteNote");
/** Under a connection that got no answer: how to switch SSH on at that PC. */
const remoteSetup = el<HTMLDivElement>("remoteSetup");

function openRemoteDialog(): void {
  el<HTMLFormElement>("remoteForm").reset();
  remoteNote.textContent = "";
  remoteNote.className = "note";
  remoteSetup.replaceChildren();
  remoteDialog.showModal();
}
el<HTMLButtonElement>("remoteCancel").addEventListener("click", () => remoteDialog.close());
el<HTMLButtonElement>("remoteBack").addEventListener("click", () => {
  remoteDialog.close();
  addDialog.showModal();
});

/** Number keys 1..n press a picker's tiles, as 1-5 pick the AI in its picker. Not while a field has the keys. */
function tileKeys(dialog: HTMLDialogElement, tiles: readonly string[]): void {
  dialog.addEventListener("keydown", (event) => {
    const tile = tiles[Number(event.key) - 1];
    if (!tile || event.ctrlKey || event.altKey || event.metaKey || event.target instanceof HTMLInputElement) return;
    event.preventDefault();
    el<HTMLButtonElement>(tile).click();
  });
}

// A single rail button opens this chooser first: "add" used to mean two
// differently-shaped buttons (one triggers the OS folder picker directly,
// the other opens a form), which made the rail look like it had two features
// instead of one action with two destinations.
const addDialog = el<HTMLDialogElement>("addDialog");
el<HTMLButtonElement>("addCancel").addEventListener("click", () => addDialog.close());
tileKeys(addDialog, ["addChooseLocal", "addChooseRemote"]);

// --- one prompt to many sessions -------------------------------------------

/** Open sessions, in the rail's order. */
function liveSessions(): string[] {
  return [...states].filter(([key, state]) => state.kind === "ready" && findByKey(key)).map(([key]) => key);
}

/**
 * The same prompt to several sessions at once -- every agent by default,
 * plain terminals only when ticked. Pasted the way the operator's own paste
 * is, so a multi-line prompt arrives whole, then sent with Enter.
 */
const broadcastDialog = el<HTMLDialogElement>("broadcastDialog");
const broadcastText = el<HTMLTextAreaElement>("broadcastText");
/** Where a second press on the 예약 button goes back to. */
let beforeAutomation: View = "terminal";
// The 예약 작업 view, a toggle like the workflow button: bots, every PC's timetable jobs, Claude routines.
el<HTMLButtonElement>("openSchedules").addEventListener("click", () => {
  if (activeView === "automation") {
    const back = beforeAutomation;
    beforeAutomation = "terminal";
    if (back === "map") el<HTMLButtonElement>("openMap").click();
    else if (back === "guide") void openGuide();
    else if (back === "workflow") el<HTMLButtonElement>("openWorkflow").click();
    else if (back === "bots") showView("bots");
    else {
      showView("terminal");
      refitVisiblePanes();
    }
    return;
  }
  beforeAutomation = activeView;
  showView("automation");
});
/** Where a second press on the 봇 button goes back to. */
let beforeBots: View = "terminal";
// The 봇 view, the same kind of toggle.
el<HTMLButtonElement>("openBots").addEventListener("click", () => {
  if (activeView === "bots") {
    const back = beforeBots;
    beforeBots = "terminal";
    if (back === "map") el<HTMLButtonElement>("openMap").click();
    else if (back === "guide") void openGuide();
    else if (back === "workflow") el<HTMLButtonElement>("openWorkflow").click();
    else if (back === "automation") showView("automation");
    else {
      showView("terminal");
      refitVisiblePanes();
    }
    return;
  }
  beforeBots = activeView;
  showView("bots");
});
function botsChanged(bots: BotRow[]): void {
  const names = (map: Map<string, BotRow>) => JSON.stringify([...map].map(([key, bot]) => [key, bot.name]));
  const before = names(botsByKey);
  botsByKey.clear();
  for (const bot of bots) botsByKey.set(botKey(bot), bot);
  if (names(botsByKey) !== before) renderPanes();
  // A card whose bot was unknown when the feed arrived shows now.
  for (const view of chatViews.values()) view.showAsk();
}
/** A bot's own session as a tab of its folder's pane, opened if it is not running. */
const goToBot = (bot: BotRow) => void activate(bot.nodeId, bot.repoId, false, bot.slug);
/**
 * A bot's session for its page, opened without a tab if it is not running. An edit waiting (`retired`) starts it again,
 * but only while nothing would be lost (no turn at work, no words in the composer) or with `restart`; else `held`.
 * Once it is up again, main clears `retired`, so the next open (in this window or after a relaunch) does not restart it.
 */
async function openBotChat(bot: BotRow, firstPrompt?: string, restart?: true): Promise<{ chat: ChatView; held?: true } | { terminal: HTMLElement } | { error: string }> {
  const key = botKey(bot);
  terminalFor(key);
  const edit = bot.retired;
  const busy = sessionRunning(key) && (sessionStatus(states.get(key), activityOf(key)) === "working" || chatViews.get(key)?.hasDraft() === true);
  let held = false;
  if (edit !== undefined && (restart || !busy)) {
    // Taken off the list's copy at once (the bot page's and botsByKey's are this object): an open meanwhile, or a
    // redraw before the list is read again, must not start it a second time. Put back if it did not come up.
    delete bot.retired;
    await restartPaneSession(bot.nodeId, bot.repoId, { executor: bot.executor, resume: false, bot: bot.slug, background: true, ...(firstPrompt === undefined ? {} : { firstPrompt }) });
    if (states.get(key)?.kind === "ready") await cockpit.botRetiredDone(bot.id, edit).catch(() => undefined);
    else bot.retired = edit;
  } else {
    held = edit !== undefined;
    await openPlaced(bot.nodeId, bot.repoId, false, () => bot.executor, false, firstPrompt, bot.slug);
  }
  sendHookViews();
  const state = states.get(key);
  if (state?.kind === "closed") return { error: reasonText(state.reason) };
  if (!chatAgent(bot.executor)) return { terminal: pageFitted(key) };
  return { chat: chatFor(key), ...(held ? { held: true as const } : {}) };
}
/** Terminals the bot page has fitted as it resizes. */
const pageFits = new WeakSet<HTMLElement>();
/**
 * A chatless bot's terminal on its page, fitted to the page's frame while it shows there (never while hidden or parked:
 * fit() measures nonsense there, see refitVisiblePanes). A pane that takes it back fits it again as panes are.
 */
function pageFitted(key: string): HTMLElement {
  const view = terminalFor(key);
  const fit = () => {
    if (botPageChatKey() === key && view.element.offsetWidth && view.element.closest("#botsBody")) view.fit.fit();
  };
  if (!pageFits.has(view.element)) {
    pageFits.add(view.element);
    new ResizeObserver(fit).observe(view.element);
  }
  // Once the page has put it in its frame, whatever size it came at.
  requestAnimationFrame(fit);
  return view.element;
}
/** Every PC, this PC first, with its folders: what the 예약 작업 and 봇 views offer to pick from. */
const viewPcs = () => [...nodes].sort((a, b) => Number(b.kind === "local") - Number(a.kind === "local")).map((node) => ({
  nodeId: node.id, label: machineLabel(node), live: node.kind === "local" || pcStateOf(node) === "live", ...(node.kind === "local" ? { local: true as const } : {}),
  folders: node.repos.map((repo) => ({ id: repo.id, label: repo.label, path: repo.path })),
}));
/** A file of a folder (another PC's too) in the file view, as the 예약 view's and a bot's 파일로 열기 open it. */
const openFolderFile = (nodeId: string, repoId: string, path: string) => {
  const node = nodes.find((each) => each.id === nodeId);
  const repo = node?.repos.find((each) => each.id === repoId);
  if (node) openFileInPane(node, path, path.slice(path.lastIndexOf("/") + 1), repo);
};
setOpenProfile((bot) => openFolderFile(bot.nodeId, bot.repoId, botProfilePath(bot.folder, bot.slug)));
initAutomation(automationHost, {
  pcs: viewPcs,
  lamp: statusLamp,
  openFile: openFolderFile,
  goToBot: (bot) => {
    openBot(bot.id, "settings");
    if (activeView !== "bots") beforeBots = activeView;
    showView("bots");
  },
  botsChanged,
});
initBots(botsHost, {
  pcs: viewPcs,
  lamp: statusLamp,
  mood: (key) => sessionStatus(states.get(key), activityOf(key)),
  workingSince: (key) => (activityOf(key).working ? activityOf(key).workSince : undefined),
  goToBot,
  openChat: openBotChat,
  openLlmSettings: () => openSettings("llmKeys"),
  openSchedules: (botId) => {
    openSchedulesFor(botId);
    if (activeView === "automation") return;
    beforeAutomation = activeView;
    showView("automation");
  },
  defaultAgent: () => nodes.find((node) => node.kind === "local")?.agent ?? "claude",
  openLink: (key, url, event) => openPrintedUrl(key, event, url),
  openPath: (key, printed, event, folder) => openPrinted(key, event, printed, folder),
  botsChanged,
});
// Tabs of bot sessions restored at start show the bot's name, not its slug.
void cockpit.botList().then(botsChanged, () => undefined);
cockpit.onBotsChanged(() => {
  void cockpit.botList().then(botsChanged, () => undefined);
  botsUpdated();
});
function openBroadcast(): void {
  const list = el<HTMLDivElement>("broadcastList");
  list.replaceChildren();
  // Ticked last time, where those sessions are still open; agents otherwise.
  const last = new Set(JSON.parse(localStorage.getItem("broadcastPicked") ?? "[]") as string[]);
  const remembered = liveSessions().some((key) => last.has(key));
  for (const key of liveSessions()) {
    const found = findByKey(key)!;
    const executor = sessionExecutors.get(key) ?? "shell";
    const row = document.createElement("label");
    row.className = "resumeOpt";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = key;
    box.checked = remembered ? last.has(key) : executor !== "shell";
    box.addEventListener("change", syncBroadcastAll);
    const name = document.createElement("span");
    const tool = found.bot !== undefined ? botTabName(botsByKey.get(key)?.name ?? found.bot) : executor === "shell" ? t("session.shell") : agents[executor].label;
    name.textContent = `${machineLabel(found.node)} · ${found.repo.label} · ${tool}`;
    row.append(box, " ", name);
    list.append(row);
  }
  el<HTMLInputElement>("broadcastEnter").checked = localStorage.getItem("broadcastNoEnter") !== "1";
  syncBroadcastAll();
  broadcastDialog.showModal();
  broadcastText.focus();
}
const broadcastBoxes = () => [...el<HTMLDivElement>("broadcastList").querySelectorAll<HTMLInputElement>("input")];
function syncBroadcastAll(): void {
  const boxes = broadcastBoxes();
  const all = el<HTMLInputElement>("broadcastAll");
  all.checked = boxes.length > 0 && boxes.every((box) => box.checked);
  all.indeterminate = !all.checked && boxes.some((box) => box.checked);
}
el<HTMLInputElement>("broadcastAll").addEventListener("change", (event) => {
  for (const box of broadcastBoxes()) box.checked = (event.target as HTMLInputElement).checked;
});
function sendBroadcast(): void {
  const text = broadcastText.value.trim();
  const keys = broadcastBoxes().filter((box) => box.checked).map((box) => box.value);
  if (text === "" || keys.length === 0) return;
  // Unticked, the prompt only lands in each box, to be read and sent there.
  const enter = el<HTMLInputElement>("broadcastEnter").checked;
  localStorage.setItem("broadcastPicked", JSON.stringify(keys));
  localStorage.setItem("broadcastNoEnter", enter ? "0" : "1");
  for (const key of keys) {
    if (states.get(key)?.kind !== "ready") continue;
    terminalFor(key).term.paste(text);
    // Left without its Enter: as the person's draft there.
    if (!enter) markDraft(key);
    // After the paste has landed, or an agent takes the Enter as part of it.
    if (enter) setTimeout(() => typeInto(key, "\r"), 300);
  }
  broadcastText.value = "";
  broadcastDialog.close();
}
el<HTMLButtonElement>("broadcastSend").addEventListener("click", sendBroadcast);
el<HTMLButtonElement>("broadcastCancel").addEventListener("click", () => broadcastDialog.close());
broadcastText.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    sendBroadcast();
  }
});
el<HTMLButtonElement>("addChooseLocal").addEventListener("click", () => {
  addDialog.close();
  void addLocalFolder();
});
el<HTMLButtonElement>("addChooseRemote").addEventListener("click", () => {
  addDialog.close();
  openRemoteDialog();
});

el<HTMLFormElement>("remoteForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const destination = el<HTMLInputElement>("remoteDest").value.trim();
  remoteNote.className = "note";
  remoteNote.textContent = t("remote.connecting");
  remoteSetup.replaceChildren();

  // The PC's default AI only puts the focus on a tile in the picker; one
  // already known keeps its own.
  const agent = nodes.find((candidate) => candidate.id === destination)?.agent ?? "claude";
  // Read once and cleared at once: the password is for this one sign-in.
  const passwordInput = el<HTMLInputElement>("remotePassword");
  const password = passwordInput.value;
  passwordInput.value = "";
  // Whatever goes wrong in main ends here as a failure, never a note stuck on "connecting".
  const report = await cockpit.addRemote(destination, agent, password === "" ? undefined : password, linesOf("remoteMore"))
    .catch((): ConnectReport => ({ ok: false }));
  if (!report.ok) {
    remoteNote.className = "note bad";
    remoteNote.textContent = report.error && closeReasons[report.error] ? reasonText(report.error) : (report.error ?? t("remote.failed"));
    // That PC's OS open, or every OS folded when it is not known.
    if (report.setup) {
      const { os } = report.setup;
      remoteSetup.replaceChildren(...manualSshParts(t, os ? [os] : ["win32", "linux", "darwin"], new Set(os ? [os] : [])));
    }
    // The field is there from the start; left empty, the note points at it.
    if (report.needsPassword) {
      if (password === "") remoteNote.textContent += `\n${t("auth.offer")}`;
      passwordInput.focus();
    }
    return;
  }

  nodes = await cockpit.listNodes();
  const node = nodes.find((candidate) => candidate.id === destination);
  remoteDialog.close();
  renderRail();
  // A missing AI is not stopped here: the picker dims what the PC lacks.
  if (node) openRemoteWay(node, report.shellUnread ? t("remote.shellUnread") : (report.repaired ?? ""), !report.shellUnread);
});

// --- a remote PC's folder: picked by hand, or from its own sessions -------

const remoteWayDialog = el<HTMLDialogElement>("remoteWayDialog");
let wayNode: NodeConfig | undefined;

/** How to find the folder to open on a connected PC; `note` says what the connection could not check, or (`good`) what it fixed. */
function openRemoteWay(node: NodeConfig, note = "", good = false): void {
  wayNode = node;
  el("remoteWayWhere").textContent = machineLabel(node);
  const shown = el<HTMLDivElement>("remoteWayNote");
  shown.className = note && !good ? "note bad" : "note";
  shown.textContent = note;
  remoteWayDialog.showModal();
  el<HTMLButtonElement>("remoteWayBrowse").focus();
}
tileKeys(remoteWayDialog, ["remoteWayBrowse", "remoteWayImport"]);
el<HTMLButtonElement>("remoteWayClose").addEventListener("click", () => remoteWayDialog.close());
el<HTMLButtonElement>("remoteWayBrowse").addEventListener("click", () => {
  remoteWayDialog.close();
  if (wayNode) void pickRemoteFolder(wayNode);
});
el<HTMLButtonElement>("remoteWayImport").addEventListener("click", () => {
  remoteWayDialog.close();
  if (wayNode) void openRemoteProjects(wayNode);
});
/** Back from a step after the choice: the choice again, for the same PC. */
function backToWay(dialog: HTMLDialogElement): void {
  dialog.close();
  if (wayNode) openRemoteWay(wayNode);
}

/** A folder now on the PC's list, opened the way a click on it in the rail opens it: the AI picker first. */
function openAddedFolder(nodeId: string, repoId: string): void {
  void activate(nodeId, repoId);
}

const projectsDialog = el<HTMLDialogElement>("remoteProjectsDialog");
const projectsList = el<HTMLDivElement>("remoteProjectsList");
const projectsNote = el<HTMLDivElement>("remoteProjectsNote");
const projectsSearch = el<HTMLInputElement>("remoteProjectsSearch");
/** Bumped on every open, so a slow scan of one PC never fills the list opened for another. */
let projectsGeneration = 0;

/** The folders where Claude Code or Codex ran on the PC, newest first; one picked opens in the AI picker. */
async function openRemoteProjects(node: NodeConfig): Promise<void> {
  const generation = ++projectsGeneration;
  wayNode = node;
  el("remoteProjectsWhere").textContent = machineLabel(node);
  projectsList.replaceChildren();
  projectsSearch.value = "";
  projectsSearch.placeholder = t("remoteProjects.search");
  projectsSearch.hidden = true;
  projectsNote.className = "note";
  projectsNote.textContent = t("import.scanning");
  projectsDialog.showModal();
  const result = await cockpit.scanRemoteProjects(node.id).catch((error: unknown) => ({ ok: false as const, reason: String(error) }));
  if (generation !== projectsGeneration || !projectsDialog.open) return;
  if (!result.ok) {
    projectsNote.className = "note bad";
    projectsNote.textContent = result.reason;
    return;
  }
  projectsNote.textContent = result.projects.length === 0 ? t("remoteProjects.none") : "";
  projectsSearch.hidden = result.projects.length < 8;
  for (const project of result.projects) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "listRow" + (project.known ? " known" : "");
    row.dataset["search"] = project.path.toLowerCase();
    row.append(lucideIcon("folder"));
    const text = document.createElement("span");
    text.className = "rowText";
    const name = document.createElement("b");
    name.textContent = project.path.split("/").filter(Boolean).at(-1) ?? project.path;
    const where = document.createElement("span");
    where.className = "sub";
    where.textContent = project.path;
    text.append(name, where);
    const meta = document.createElement("span");
    meta.className = "rowMeta";
    meta.textContent = project.known
      ? t("import.known")
      : `${project.tools.map((tool) => agents[tool].short).join(" · ")} · ${formatDate(project.lastUsed, { month: "short", day: "numeric" })}`;
    row.append(text, meta);
    row.title = project.path;
    row.addEventListener("click", () => void openRemoteProject(node, project.path));
    projectsList.append(row);
  }
  (projectsSearch.hidden ? projectsList.querySelector<HTMLButtonElement>(".listRow") : projectsSearch)?.focus();
}

/** One found folder, added (one already there, a worktree too, is kept as it is) and opened. */
async function openRemoteProject(node: NodeConfig, path: string): Promise<void> {
  const result = await cockpit.addRemoteFolder(node.id, path);
  nodes = result.nodes;
  renderRail();
  projectsDialog.close();
  openAddedFolder(node.id, result.repoId);
}
projectsSearch.addEventListener("input", () => {
  const query = projectsSearch.value.trim().toLowerCase();
  for (const row of projectsList.querySelectorAll<HTMLButtonElement>(".listRow")) row.hidden = !row.dataset["search"]!.includes(query);
});
el<HTMLButtonElement>("remoteProjectsBack").addEventListener("click", () => backToWay(projectsDialog));
el<HTMLButtonElement>("remoteProjectsClose").addEventListener("click", () => projectsDialog.close());

// --- files in panes (markdown, images, pdf, text) ------------------------

const overlayHost = terminalPanel.parentElement!;

/**
 * Lines every shown file's overlay up with its pane's slot; hides the rest,
 * without moving them. Each file tab has one overlay, laid over its pane's
 * slot from outside the pane tree -- never inside it. renderPanes() tears
 * down and rebuilds every pane element on nearly every interaction (focus,
 * split, close, drag-resize), and an iframe moved to a new parent reloads; a
 * sandboxed one then paints nothing at all. Out here an overlay is only ever
 * repositioned or hidden, so a tab can change panes, or hide behind another
 * tab, without its frame reloading.
 */
function positionFileOverlays(): void {
  const away = terminalPanel.hidden !== false;
  const row = overlayHost.getBoundingClientRect();
  for (const leaf of workspace.leaves()) {
    leaf.tabs.forEach((tab, index) => {
      const overlay = overlayOf(tab);
      if (!overlay) return;
      const driven = tab.kind === "web" && drivenWeb(tab.web);
      if (away && !driven) return overlay.classList.remove("underlay");
      const wasHidden = overlay.hidden;
      const slot = index === leaf.active || driven
        ? terminalPanel.querySelector<HTMLElement>(`.paneLeaf[data-pane-id="${CSS.escape(leaf.id)}"] .paneSlot`)
        : null;
      const seen = slot?.getBoundingClientRect();
      // A tab an AI drives stays painting out of sight -- behind the front tab, a zoomed pane, another view -- or it
      // gives no picture (spike A). With no pane to measure, the whole area stands in.
      const under = driven && (index !== leaf.active || !seen?.width);
      const rect = under && !seen?.width ? row : seen;
      overlay.classList.toggle("underlay", under);
      // Never read out or reached by Tab: the user's keys in it would count as taking the tab back.
      overlay.inert = under;
      // A hidden tab, or behind a zoomed pane: hidden with it.
      overlay.hidden = !rect?.width;
      if (!rect?.width) return;
      overlay.style.left = `${rect.left - row.left}px`;
      overlay.style.top = `${rect.top - row.top}px`;
      overlay.style.width = `${rect.width}px`;
      overlay.style.height = `${rect.height}px`;
      // A changes tab reads when it comes on screen, so one restored or kept behind another reads only once seen;
      // over a link already open, unless a click just opened it (openChanges).
      if (wasHidden && tab.kind === "changes") tab.changes.view?.shown(dialOnShow.delete(tab.changes));
    });
  }
}

/** Ends a file's view: its editor and its overlay. The caller takes the tab out. */
function dropFile(file: PaneFile): void {
  file.editing?.view.destroy();
  file.editing = undefined;
  file.overlay?.remove();
  file.overlay = undefined;
}

/** Ends a changes tab's view and its overlay. The caller takes the tab out. */
function dropChanges(changes: PaneChanges): void {
  changes.view?.destroy();
  changes.view = undefined;
  changes.overlay?.remove();
  changes.overlay = undefined;
}

/** Ends whatever a taken-out tab had on screen outside the pane tree; a session's terminal is not its to end. */
function dropTab(tab: PaneTab): void {
  if (tab.kind === "file") dropFile(tab.file);
  else if (tab.kind === "changes") dropChanges(tab.changes);
  else if (tab.kind === "web") dropWeb(tab.web);
  else if (tab.kind === "lapse") {
    tab.lapse.view?.destroy();
    tab.lapse.overlay?.remove();
    tab.lapse.view = tab.lapse.overlay = undefined;
  }
}

/** What a tab shows outside its pane; a session's is in it. */
const overlayOf = (tab: PaneTab): HTMLElement | undefined =>
  tab.kind === "file" ? tab.file.overlay : tab.kind === "changes" ? tab.changes.overlay : tab.kind === "web" ? tab.web.overlay : tab.kind === "lapse" ? tab.lapse.overlay : undefined;

/** Makes a file tab's overlay and starts filling it. */
function mountFileTab(file: PaneFile): void {
  const node = nodes.find((candidate) => candidate.id === file.nodeId);
  const overlay = document.createElement("div");
  overlay.className = "fileOverlay";
  overlay.hidden = true;
  // Outside its pane, so a click on it never reaches the pane's focus handler.
  // The pane is looked up on each click: the tab may have moved.
  overlay.addEventListener("pointerdown", () => {
    const owner = workspace.ownerOf(file);
    if (owner) focusPane(owner.id);
  });
  file.overlay = overlay;
  overlayHost.append(overlay);
  if (!node) return;
  const kind = fileKind(file.name);
  // Anything that may be text opens straight into the editor; startEdit falls
  // back to the read-only view for what cannot be edited. Markdown opens
  // rendered, to be read; its header's Edit button opens the editor.
  if (["image", "pdf", "markdown", "table", "office"].includes(kind)) void fillFileOverlay(file, node);
  else void startEdit(file, true);
}

/** Opens a folder's Git tab in its pane, or shows the one already open there. */
function openChanges(nodeId: string, repoId: string): void {
  showView("terminal");
  const changes: PaneChanges = { nodeId, repoId };
  if (!placeTab(sessionKey(nodeId, repoId), { kind: "changes", changes })) return;
  // An already open tab was shown instead: this `changes` went nowhere.
  if (workspace.changes().includes(changes)) mountChangesTab(changes);
  const opened = workspace.changes().find((each) => each.nodeId === nodeId && each.repoId === repoId);
  if (opened) dialOnShow.add(opened);
  activeKey = undefined;
  renderPanes();
  // On screen already (it read then), or shown just now: the mark is spent. Still hidden (behind a zoom), it waits.
  if (opened?.overlay?.hidden === false) dialOnShow.delete(opened);
  renderRail();
}

/** Each folder's work since its person last wrote, as last read, by session key; in memory only. */
const lapses = new Map<string, Timelapse>();
/** Work (its `from`) whose tab came by itself once: closed, it is not put back while the same work goes on. */
const lapseShown = new Map<string, number>();
const lapseReads = new Set<string>();

/** The chat's own line at the end of such work: the way in from the talk. */
function lapseLine(key: string): Array<{ id: string; at: number; draw(): HTMLElement }> {
  const lapse = lapses.get(key);
  const found = findByKey(key);
  if (!lapse || !found || !lapseWorthy(lapse)) return [];
  return [{ id: `lapse:${lapse.to}:${lapse.files.length}`, at: lapse.to, draw: () => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "chatLapse";
    const name = document.createElement("b");
    name.textContent = t("lapse.tab");
    const facts = document.createElement("span");
    facts.textContent = [
      durationWords(Math.round((lapse.to - lapse.from) / 1000), t),
      t("lapse.lineFiles", { n: lapse.files.length }),
      ...(lapse.shots.length > 0 ? [t("lapse.lineShots", { n: lapse.shots.length })] : []),
    ].join(" · ");
    const chevron = document.createElement("span");
    chevron.className = "chatChevron";
    chevron.textContent = "›";
    chevron.setAttribute("aria-hidden", "true");
    row.append(lucideIcon("play"), name, facts, chevron);
    row.addEventListener("click", () => openLapse(found.node.id, found.repo.id));
    return row;
  } }];
}

/** Reads a folder's work into its tab, if it has one, and into its chat's line. */
async function readLapse(nodeId: string, repoId: string): Promise<Timelapse | undefined> {
  const key = sessionKey(nodeId, repoId);
  const { working, workSince } = activityOf(key);
  const read = await cockpit.timelapse(nodeId, repoId, { working, ...(workSince > 0 ? { since: workSince } : {}) }).catch(() => ({ ok: false as const, reason: "failed" as const }));
  if (!findByKey(key)) return undefined;
  if (read.ok) lapses.set(key, read.lapse);
  else if (read.reason === "none") lapses.delete(key);
  workspace.lapses().find((each) => each.nodeId === nodeId && each.repoId === repoId)?.view?.show(read.ok ? read.lapse : read.reason);
  return read.ok ? read.lapse : undefined;
}

/**
 * A folder's own AI has just turned to its person: long or wide work gets its tab, behind the one on screen, amber until
 * looked at. Read only here and when the tab is asked for, never on a clock.
 */
async function lapseEnded(key: string): Promise<void> {
  const found = findByKey(key);
  // With no tab of its own open there is nowhere to put it: nothing is read.
  if (!found || found.terminal || found.bot !== undefined || lapseReads.has(key) || !openTab(key)) return;
  lapseReads.add(key);
  try {
    const { node, repo } = found;
    const lapse = await readLapse(node.id, repo.id);
    if (!lapse) return;
    const open = workspace.lapses().find((each) => each.nodeId === node.id && each.repoId === repo.id);
    if (!lapseWorthy(lapse)) {
      // The tab now holds this short work, not the one it was lit for.
      if (open?.fresh) {
        open.fresh = false;
        renderPanesFollowingFocus();
      }
      return;
    }
    void chatViews.get(key)?.refresh();
    if (lapseShown.get(key) !== lapse.from) {
      const tab: PaneLapse = open ?? { nodeId: node.id, repoId: repo.id };
      if (!open && !workspace.addBehind(key, { kind: "lapse", lapse: tab })) return;
      lapseShown.set(key, lapse.from);
      tab.fresh = true;
      if (!open) {
        mountLapseTab(tab);
        tab.view?.show(lapse);
      }
    } else if (!open) return;
    renderPanesFollowingFocus();
  } finally {
    lapseReads.delete(key);
  }
}

function forgetLapse(key: string): void {
  lapses.delete(key);
  lapseShown.delete(key);
  removeTabs((tab) => tab.kind === "lapse" && sessionKey(tab.lapse.nodeId, tab.lapse.repoId) === key);
}

/** Opens a folder's timelapse tab (its menus, the terminal's, the chat's line), read afresh. */
function openLapse(nodeId: string, repoId: string): void {
  showView("terminal");
  const lapse: PaneLapse = { nodeId, repoId };
  if (!placeTab(sessionKey(nodeId, repoId), { kind: "lapse", lapse })) return;
  workspace.zoomLapse(workspace.focused);
  // An already open tab was shown instead: this one went nowhere.
  if (workspace.lapses().includes(lapse)) {
    mountLapseTab(lapse);
    lapse.view?.show(lapses.get(sessionKey(nodeId, repoId)) ?? "loading");
  }
  activeKey = undefined;
  renderPanes();
  renderRail();
  void readLapse(nodeId, repoId).then(() => renderPanesFollowingFocus());
}

/** Makes a timelapse tab's overlay and its view. */
function mountLapseTab(lapse: PaneLapse): void {
  const { nodeId, repoId } = lapse;
  const key = sessionKey(nodeId, repoId);
  const overlay = document.createElement("div");
  overlay.className = "fileOverlay lapseOverlay";
  overlay.hidden = true;
  const toSession = () => {
    void activate(nodeId, repoId);
    return chatViews.get(key);
  };
  const view = createLapseView({
    diff: (path) => cockpit.timelapseDiff(nodeId, repoId, path),
    shot: (id) => cockpit.timelapseShot(nodeId, repoId, id),
    turn: () => {
      if (states.get(key)?.kind !== "ready") return undefined;
      return sessionCard(key)?.question || (activityOf(key).waiting ? t("lapse.waiting") : undefined);
    },
    toQuestion: () => void toSession(),
    toAnswer: () => void toSession(),
    reload: () => void readLapse(nodeId, repoId).then(() => renderPanesFollowingFocus()),
    focus: () => {
      const owner = workspace.ownerOf(lapse);
      if (owner) focusPane(owner.id);
    },
    openFile: (path) => {
      const found = findByKey(key);
      if (found) placeFileTab(found.node, `${found.repo.path.replace(/\/+$/, "")}/${path}`, baseName(path), key);
    },
  });
  overlay.append(view.element);
  lapse.overlay = overlay;
  lapse.view = view;
  overlayHost.append(overlay);
}

/** Makes a Git tab's overlay and its view, wired to the worktree functions the rail uses. It reads once shown. */
function mountChangesTab(changes: PaneChanges): void {
  const { nodeId, repoId } = changes;
  const key = sessionKey(nodeId, repoId);
  const overlay = document.createElement("div");
  overlay.className = "fileOverlay changesOverlay";
  overlay.hidden = true;
  const node = () => nodes.find((candidate) => candidate.id === nodeId);
  // The view's own pointerdown calls `focus`: the overlay needs none of its own.
  const view = createChangesView(changes, {
    node,
    repo: () => node()?.repos.find((candidate) => candidate.id === repoId),
    ask: (message, buttons, cancelId, defaultId, detail) => askChoice(message, buttons, cancelId, detail, defaultId),
    typeInTerminal: (line) => void typeInFolderTerminal(nodeId, repoId, line),
    installGit: () => installGit(nodeId, repoId),
    githubLogin: () => {
      const node = nodes.find((candidate) => candidate.id === nodeId);
      if (node) void typeInFolderTerminal(nodeId, repoId, ghLoginLine(terminalShell(node, navigator.platform.startsWith("Win") ? "win32" : "other")));
    },
    memo: (text) => memoInto(nodeId, repoId, text),
    canMemo: () => states.get(key)?.kind === "ready" && sessionExecutors.get(key) !== "shell",
    canDraft: async () => (await agentReportOf(nodeId)).some((account) => account.kind === "claude" && account.version !== undefined),
    working: () => sessionStatus(states.get(key), activityOf(key)) === "working",
    openWorktree: (id) => void activate(nodeId, id),
    merge: async (id) => {
      const found = findByKey(sessionKey(nodeId, id));
      if (found) await mergeIntoOriginal(found.node, found.repo, true);
    },
    removeWorktree: (id) => worktreeGone(nodeId, id, cockpit.removeWorktree(nodeId, id)),
    addWorktree: () => addAgentInWorktree(nodeId, repoId),
    lamp: (element, id) => statusLamp(element, sessionKey(nodeId, id)),
    counted: (n) => countChanges(key, n),
    focus: () => {
      const owner = workspace.ownerOf(changes);
      if (owner) focusPane(owner.id);
    },
  });
  overlay.append(view.element);
  changes.overlay = overlay;
  changes.view = view;
  overlayHost.append(overlay);
}

// --- web pages in panes (web-tab.ts) ------------------------------------

initWebTabs({
  overlayHost,
  machine: (id) => {
    const node = nodes.find((candidate) => candidate.id === id);
    return node && { label: machineLabel(node), remote: node.kind !== "local", live: node.kind === "local" || pcStateOf(node) === "live" };
  },
  focusOwner: (web) => {
    const owner = workspace.ownerOfWeb(web);
    if (owner) focusPane(owner.id);
  },
  changed: () => renderPanes(),
  reconnect: (id) => {
    const node = nodes.find((candidate) => candidate.id === id);
    // Through the PC's own terminal, as from the phone: no folder session or agent picker unasked.
    if (node) reconnectPc(node, true);
  },
  handToAi: (web, picture, text) => void handToAi(web, picture, text),
  hasAi: (web) => {
    if (aiFor(web) !== undefined) return true;
    showToast(t("web.noAgent"));
    return false;
  },
  project: (web) => workspace.ownerOfWeb(web)?.project ?? undefined,
  // The editor a click on the file used to open, as a file tab in the same folder's pane.
  edit: (web) => {
    const node = nodes.find((candidate) => candidate.id === web.nodeId);
    if (!node || web.file === undefined) return;
    placeFileTab(node, web.file, baseName(web.file), workspace.ownerOfWeb(web)?.project ?? projectOfFile(node.repos, node.id, web.file));
  },
});

/** A web tab opened by an AI. The keyboard stays where it is: a pane being typed in keeps its tab in front, the new one opens behind. */
function openBehind(web: PaneWeb, place: () => boolean): boolean {
  // Files and web pages are shown in overlays outside their pane. A page the AI itself drives is not the person's typing.
  const held = workspace.leaves().find((leaf) => {
    const shown = leaf.tabs[leaf.active];
    return terminalPanel.querySelector(`.paneLeaf[data-pane-id="${CSS.escape(leaf.id)}"]`)?.contains(document.activeElement)
      || (shown !== undefined && !(shown.kind === "web" && drivenWeb(shown.web) && !takenOver(shown.web)) && overlayOf(shown)?.contains(document.activeElement));
  });
  const front = held?.active;
  const focused = workspace.focused;
  const typing = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (!place()) return false;
  mountWebTab(web);
  if (held && front !== undefined && workspace.ownerOfWeb(web) === held) held.active = front;
  if (workspace.leaf(focused)) workspace.focus(focused);
  renderPanes();
  renderRail();
  typing?.focus({ preventScroll: true });
  return true;
}
// An AI's browser tools (main/browser-drive.ts): the folder's tabs, and its band on a tab it drives.
cockpit.onDriveRequest((id, request) => void answerDrive({
  leaves: () => workspace.leaves(),
  open: (project, url) => {
    const web: PaneWeb = { nodeId: findByKey(project)?.node.id ?? project.split("::")[0]!, url };
    return openBehind(web, () => placeTab(project, { kind: "web", web })) ? web : undefined;
  },
  close: (web) => {
    const leaf = workspace.ownerOfWeb(web);
    if (leaf) void closeTab(leaf, leaf.tabs.findIndex((tab) => tab.kind === "web" && tab.web === web));
  },
}, request).then((answer) => cockpit.driveAnswer(id, answer)));
cockpit.onDriveBand(driveBand);
cockpit.onDriveRefocus(driveRefocus);

/**
 * Opens a web tab in the project's pane, browsing from the project's PC; the same address (or file) already open there
 * is shown instead. `file`: the path a `lepons-file:` address shows, kept so the tab comes back after a restart.
 */
function openWebTab(project: string, url: string, file?: string): PaneWeb | undefined {
  showView("terminal");
  const nodeId = findByKey(project)?.node.id ?? project.split("::")[0]!; // a removed folder's project is still "node::repo"
  for (const leaf of url === "about:blank" ? [] : workspace.leaves().filter((each) => each.project === project)) {
    const index = leaf.tabs.findIndex((tab) => tab.kind === "web" && tab.web.nodeId === nodeId && (tab.web.url === url || (file !== undefined && tab.web.file === file)));
    if (index >= 0) {
      showTab(leaf, index);
      return (leaf.tabs[index] as Extract<PaneTab, { kind: "web" }>).web;
    }
  }
  const web: PaneWeb = { nodeId, url, ...(file !== undefined ? { file } : {}) };
  if (!placeTab(project, { kind: "web", web })) return undefined;
  if (workspace.ownerOfWeb(web)) mountWebTab(web);
  activeKey = undefined;
  renderPanes();
  renderRail();
  return web;
}

// A page's window.open: a new tab in the same pane, or with that pane full, a toast that opens it outside.
cockpit.onWebPopup((contentsId, url) => {
  const from = webByContentsId(contentsId);
  const leaf = from && workspace.ownerOfWeb(from);
  if (!from || !leaf) return;
  if (leaf.tabs.length >= MAX_TABS) {
    return showToast(t("web.popupFull"), 8000, { label: t("web.external"), run: () => void cockpit.openLink(from.nodeId, url) });
  }
  const web: PaneWeb = { nodeId: from.nodeId, url };
  const place = () => (workspace.addTab(leaf, leaf.project, { kind: "web", web }), true);
  // Opened by an AI's click while the person types: behind, as the AI's own new tabs are.
  if (drivenWeb(from) && !takenOver(from)) return void openBehind(web, place);
  place();
  mountWebTab(web);
  renderPanes();
});
// The app's keys pressed inside a page (Ctrl+Shift+P, Ctrl+`, ...), handled as if pressed here.
cockpit.onWebKey((key) => window.dispatchEvent(new KeyboardEvent("keydown", { ...key, bubbles: true, cancelable: true })));
// A release while Lepons runs: said again an hour on until it is taken or closed.
let updateLater: string | undefined;
let updateSaid = -Infinity;
cockpit.onUpdateOut((latest, current) => {
  if (latest === updateLater || Date.now() - updateSaid < 3_600_000) return;
  updateSaid = Date.now();
  showToast(t("update.newer", { latest, current }), 0, { label: t("update.installNow"), run: () => cockpit.settingsAction("checkUpdate") }, { label: t("common.close"), run: () => (updateLater = latest) });
});
// A page's download, started, saved or failed: never silently.
cockpit.onWebDownloaded((state, name, dir) => {
  if (state === "interrupted" || state === "refused") return showToast(t(state === "refused" ? "web.downloadRefused" : "web.downloadFailed", { name }), 8000);
  showToast(t(state === "started" ? "web.downloadStarted" : "web.downloaded", { name }), 8000, { label: t("web.openFolder"), run: () => void cockpit.openFolder(localNodeId, dir) });
});

/** A folder's changed-file count for its rail badge and Git tab label; redrawn only when it moved. */
function countChanges(key: string, n: number | null): void {
  if ((changeCounts.get(key) ?? 0) === (n ?? 0)) return;
  if (n) changeCounts.set(key, n);
  else changeCounts.delete(key);
  renderRail();
  renderPanes();
}

/** The newest badge read per folder: an older answer that comes back late is dropped. */
const badgeReads = new Map<string, number>();
/** Reads a folder's badge count: when it opens and when its turn ends, never on a timer. No answer (null) keeps the badge. */
function readBadge(nodeId: string, repoId: string): void {
  const key = sessionKey(nodeId, repoId);
  const seq = (badgeReads.get(key) ?? 0) + 1;
  badgeReads.set(key, seq);
  cockpit.gitBadge(nodeId, repoId).then((n) => {
    if (badgeReads.get(key) === seq && n !== null) countChanges(key, n);
  }, () => undefined);
}

/** Types a line into the folder's terminal without Enter; copies it when that terminal cannot be typed into. "" only opens it. */
async function typeInFolderTerminal(nodeId: string, repoId: string, line: string): Promise<void> {
  const key = sessionKey(nodeId, repoId, true);
  const alreadyOpen = states.get(key)?.kind === "ready";
  await activate(nodeId, repoId, true);
  if (line === "") return;
  const node = nodes.find((candidate) => candidate.id === nodeId);
  if (!node || states.get(key)?.kind !== "ready" || !canTypeInto(node, alreadyOpen)) {
    cockpit.writeClipboard(line);
    return showToast(t("settings.agents.copied", { command: line }));
  }
  // A beat for the new shell's prompt, as runInTerminal waits. No Enter: the person reads it and presses it.
  setTimeout(() => typeInto(key, line), 500);
}

/** git's install line for that PC's system, typed into the folder's terminal without Enter: the operator runs it, then presses ⟳. */
function installGit(nodeId: string, repoId: string): void {
  const node = nodes.find((candidate) => candidate.id === nodeId);
  if (node) void typeInFolderTerminal(nodeId, repoId, gitInstallLine(terminalShell(node, navigator.platform.startsWith("Win") ? "win32" : "other")));
}

/** A diff memo into the folder's AI: its chat's composer, else its terminal's input. Never Enter, never over a menu. */
function memoInto(nodeId: string, repoId: string, text: string): void {
  const key = sessionKey(nodeId, repoId);
  const entry = terminals.get(key);
  const executor = sessionExecutors.get(key);
  if (!entry || states.get(key)?.kind !== "ready" || !executor || executor === "shell") return showToast(t("changes.noAgent"));
  if (menuOnScreen(key)) return showToast(t("changes.memoMenu"));
  draftInto(key, text);
  // Said, not shown: the Git tab stays up to read on and leave more notes.
  showToast(t("changes.memoIn", { name: agents[executor].label }), 4000);
}

/** Text into a session's input, its chat's composer or else its terminal's, control characters out. Never Enter. */
function draftInto(key: string, text: string): void {
  const safe = pasteSafe(text);
  const term = terminals.get(key)?.term;
  if (showsChat(key)) chatFor(key).draft(safe);
  // Unbracketed, a pasted line break is an Enter: then one line.
  else term?.paste(term.modes.bracketedPasteMode ? safe : flatLine(safe));
}

/**
 * A web tab's shot, or a picked element's text and picture, for the AI of its folder: the pane's AI seen last, else
 * the folder's. The picture is saved on that AI's PC (as a pasted one is) and its path goes in; nothing is sent.
 */
async function handToAi(web: PaneWeb, picture: Uint8Array | undefined, text?: string): Promise<void> {
  const target = aiFor(web);
  const found = target === undefined ? undefined : findByKey(target);
  if (target === undefined || !found) return showToast(t("web.noAgent"));
  if (menuOnScreen(target)) return showToast(t("changes.memoMenu"));
  let path = "";
  let failed: string | undefined;
  if (picture) {
    const saved = await cockpit.pasteImage(found.node.id, picture, "image/png");
    if (saved.ok) path = saved.path;
    else failed = saved.error;
  }
  // Said, and the words still go in without the picture.
  if (failed !== undefined && !text) return showToast(failed);
  // Gone or showing a menu while the picture was saved: not typed into.
  if (!aiReady(target) || menuOnScreen(target)) return;
  const cmd = found.node.kind === "local" && navigator.platform.startsWith("Win");
  if (showsChat(target)) {
    if (path) chatFor(target).attach(attachedItems([path], cmd));
    if (text) draftInto(target, text);
  } else draftInto(target, `${text ? `${text}
` : ""}${path ? typedPaths([path], cmd) : ""}`);
  const executor = sessionExecutors.get(target);
  if (failed !== undefined) showToast(failed);
  else if (isAgentKind(executor)) showToast(t("web.handedIn", { name: agents[executor].label }), 4000);
}

const aiReady = (key: string): boolean => states.get(key)?.kind === "ready" && terminals.has(key) && isAgentKind(sessionExecutors.get(key) ?? "shell");

/** The AI a web tab's shot or pick goes to: its pane's AI seen last, else its folder's. */
function aiFor(web: PaneWeb): string | undefined {
  const leaf = workspace.ownerOfWeb(web);
  if (!leaf) return undefined;
  const paneKeys = leaf.tabs.flatMap((tab) => (tab.kind === "session" ? [tab.key] : []));
  return pickAiSession(paneKeys, [...states.keys()].filter((key) => projectOf(key) === leaf.project), sessionSeenAt, aiReady);
}

/** Saves a copy of a tab's file; a failure is said in its view. */
async function saveFile(file: PaneFile): Promise<void> {
  const failure = await cockpit.downloadFile(file.nodeId, file.path);
  if (failure) paneNotice(file, t("files.downloadFailed", { detail: failure }));
}

/**
 * Opens a file as a tab of its project's pane -- the folder of the tree it was
 * clicked in, else the deepest listed folder holding it (see placeTab).
 */
function openFileInPane(node: NodeConfig, path: string, name: string, repo?: RepoConfig): void {
  const project = repo ? sessionKey(node.id, repo.id) : projectOfFile(node.repos, node.id, path);
  if (activeView !== "terminal") showView("terminal");
  // Chromium draws these whole, a page's own images, styles and scripts included: a web tab at the file's address.
  // No address (the PC gone from the list meanwhile): the file tab, as before.
  if (webTabKinds.has(fileKind(name))) {
    return void fileAddress(node.id, path).then((url) => (url ? void openWebTab(project, url, path) : placeFileTab(node, path, name, project)));
  }
  placeFileTab(node, path, name, project);
}

/** A file's Lepons address; undefined when main has none for it (an unknown PC rejects). */
const fileAddress = (nodeId: string, path: string): Promise<string | undefined> => cockpit.fileAddress(nodeId, path).catch(() => undefined);

function placeFileTab(node: NodeConfig, path: string, name: string, project: string): void {
  const file: PaneFile = { nodeId: node.id, path, name };
  if (!placeTab(project, { kind: "file", file })) return;
  // An already open tab was shown instead: this `file` went nowhere.
  if (workspace.ownerOf(file)) mountFileTab(file);
  activeKey = undefined;
  renderPanes();
  renderRail();
}

// A GitHub/Notion-style theme, matching the app's own palette -- the srcdoc
// iframe is its own document, so the app's :root custom properties don't
// reach it and the colours have to be repeated here as literals, once per
// mode, picked at render time from the app's own dark/light setting.
/**
 * The app's scrollbars for a page in a frame (a file view): the app's own rules in index.html do not reach into it,
 * so it drew Chromium's default -- a white track down a dark pane.
 */
function frameScrollbars(): string {
  const root = getComputedStyle(document.documentElement);
  const thumb = root.getPropertyValue("--scroll").trim();
  const hover = root.getPropertyValue("--scroll-hover").trim();
  return `:root{color-scheme:${currentTheme() === "light" ? "light" : "dark"}}
  ::-webkit-scrollbar{width:10px;height:10px} ::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}
  ::-webkit-scrollbar-thumb{background:${thumb};border-radius:6px;border:2px solid transparent;background-clip:content-box}
  ::-webkit-scrollbar-thumb:hover{background:${hover};background-clip:content-box}`;
}

function markdownStyle(): string {
  const light = currentTheme() === "light";
  const bg = light ? "#f3f4f6" : "#11161d";
  const fg = light ? "#1f2328" : "#cdd6e0";
  const heading = light ? "#0b0f14" : "#fff";
  const line = light ? "#d2d6dc" : "#232d38";
  const link = light ? "#2f7c8a" : "#5fb3c4";
  const accent = light ? "#b8720f" : "#e8a33d";
  const code = light ? "#f1f3f5" : "#1e2731";
  const quote = light ? "#6b7580" : "#7b8796";
  // The app's own @font-face rules, so prose reads in Pretendard and code in
  // the picked code font; their relative URLs resolve against this page.
  // Only the inline sheet: a linked file:// sheet's rules may be off limits.
  const faces = [...document.styleSheets].filter((sheet) => !sheet.href).flatMap((sheet) => [...sheet.cssRules])
    .filter((rule) => rule instanceof CSSFontFaceRule).map((rule) => rule.cssText).join("");
  const mono = fontStack(codeFontFamily, '"Cascadia Mono","JetBrains Mono",Consolas,monospace');
  return `<style>${faces}
  body{margin:0;padding:22px 28px;background:${bg};color:${fg};
    font:14px/1.65 "Pretendard Variable","Noto Sans SC","Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;overflow-wrap:anywhere}
  h1,h2,h3,h4,h5,h6{color:${heading};font-weight:600;line-height:1.3;margin:1.3em 0 .5em}
  h1{font-size:1.7em;border-bottom:1px solid ${line};padding-bottom:.3em}
  h2{font-size:1.35em;border-bottom:1px solid ${line};padding-bottom:.25em}
  h3{font-size:1.15em} h1:first-child,h2:first-child,h3:first-child{margin-top:0}
  p,ul,ol,table,blockquote,pre{margin:.6em 0}
  a{color:${link}} a:hover{color:${accent}}
  code{background:${code};border-radius:3px;padding:.15em .4em;font:12.5px ${mono}}
  pre{background:${code};border-radius:6px;padding:12px 14px;overflow:auto}
  pre code{background:none;padding:0}
  blockquote{margin:.6em 0;padding:.2em 1em;border-left:3px solid ${accent};color:${quote}}
  table{border-collapse:collapse;width:100%}
  th,td{border:1px solid ${line};padding:6px 10px;text-align:left}
  th{background:${code}}
  img{max-width:100%}
  hr{border:0;border-top:1px solid ${line};margin:1.4em 0}
  ul,ol{padding-left:1.6em}
  mark{background:${light ? "#fff3a3" : "#5c4a12"};color:inherit;border-radius:2px;padding:0 .15em}
  .tag{color:${link};background:${code};border-radius:9px;padding:.05em .5em;font-size:.9em}
  .wikilink{color:${link};text-decoration:underline dotted;cursor:default}
  .wikilink.embed::before{content:"\\21B3 ";opacity:.7}
  .properties table{width:auto;margin:0 0 1.2em;font-size:.92em}
  .properties th{background:none;color:${quote};font-weight:500}
  .callout{--c:${link};margin:.8em 0;padding:.5em 1em;border-left:3px solid var(--c);border-radius:4px;
    background:color-mix(in srgb,var(--c) 10%,transparent)}
  .callout-title{font-weight:600;color:var(--c);margin:.2em 0}
  details.callout>summary{cursor:pointer}
  .callout[data-callout=tip],.callout[data-callout=hint],.callout[data-callout=important],
  .callout[data-callout=success],.callout[data-callout=check],.callout[data-callout=done]{--c:#3fb950}
  .callout[data-callout=warning],.callout[data-callout=caution],.callout[data-callout=attention],
  .callout[data-callout=question],.callout[data-callout=help],.callout[data-callout=faq]{--c:${accent}}
  .callout[data-callout=danger],.callout[data-callout=error],.callout[data-callout=failure],
  .callout[data-callout=fail],.callout[data-callout=missing],.callout[data-callout=bug]{--c:#f85149}
  .callout[data-callout=example]{--c:#a371f7}
  .callout[data-callout=quote],.callout[data-callout=cite]{--c:${quote}}
  ${frameScrollbars()}
</style>`;
}

/** How many rows of a CSV or TSV its table shows. */
const TABLE_ROWS = 5000;

/**
 * Fills a file tab's overlay, once. HTML, PDFs, video and audio open in a web tab instead (openFileInPane); a file
 * tab gets them only when that could not be, or from before.
 *
 * Markdown and HTML render inside a sandboxed, script-less iframe -- the
 * source is a file on some node, not this app's own content, and the sandbox
 * is what keeps a stray `<script>` in someone's notes or page from ever
 * running with this window's access. An HTML page therefore shows as its
 * markup and styles draw it, with its scripts deliberately not run. A PDF goes to a frame without the sandbox instead, because
 * Chromium's built-in viewer needs it unsandboxed to activate; that is still
 * safe, as the payload renders through PDFium, not the HTML/script engine the
 * sandbox exists to contain. Images, code and text need no frame at all.
 *
 * A frame is created with its content and never navigated again: a sandboxed,
 * opaque-origin iframe that is re-navigated (a loading page, then the real
 * one) stops painting entirely. "Loading" is a note beside it instead.
 */
async function fillFileOverlay(file: PaneFile, node: NodeConfig): Promise<void> {
  const overlay = file.overlay;
  if (!overlay) return;
  const { path, name } = file;
  const note = document.createElement("div");
  note.className = "note";
  note.textContent = t("files.loading");
  overlay.append(note);
  const fail = (message: string): void => {
    note.textContent = message;
    // Too big to preview is not too big to have: a download has no 10MB cap.
    const save = document.createElement("button");
    save.type = "button";
    save.className = "railBtn";
    save.textContent = `⤓ ${t("files.download")}`;
    save.addEventListener("click", () => void saveFile(file));
    note.append(save);
  };
  const show = (content: HTMLElement): void => {
    note.remove();
    overlay.append(content);
  };
  const kind = fileKind(name);

  // Office and 한글 files: no viewer here draws them right, so their own program on the PC opens them.
  if (kind === "office") {
    fail(t("files.officeNote"));
    const open = document.createElement("button");
    open.type = "button";
    open.className = "railBtn";
    open.textContent = t("files.openInApp");
    open.addEventListener("click", () => {
      void cockpit.openInApp(file.nodeId, path).catch((error: unknown) => String(error)).then((failure) => {
        if (failure) paneNotice(file, failure);
      });
    });
    note.querySelector("button")?.before(open);
    return;
  }

  if (kind === "markdown" || kind === "html") {
    const result = await cockpit.readText(node.id, path);
    // Disconnected: the tab was closed meanwhile.
    if (!overlay.isConnected) return;
    if (!result.ok) return fail(result.error);
    const frame = document.createElement("iframe");
    // A page brings its own styles and assumes the white canvas a browser
    // gives it; markdown gets the app's own reading style instead.
    frame.className = kind === "html" ? "fileFrame page" : "fileFrame";
    if (kind === "html") {
      frame.setAttribute("sandbox", "");
      frame.srcdoc = result.text;
      return show(frame);
    }
    // Markdown's frame is same-origin so this page can hear its copy events
    // and hand back source -- still without allow-scripts, so nothing in the
    // file runs: a script-less frame cannot reach out, only be reached into.
    const rendered = renderMarkdown(result.text);
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.addEventListener("load", () => {
      frame.contentDocument?.addEventListener("copy", (event) => {
        const source = selectionSource(frame.contentDocument!, rendered.source);
        if (source === undefined || !event.clipboardData) return;
        event.clipboardData.setData("text/plain", source);
        event.preventDefault();
      });
    });
    frame.srcdoc = markdownStyle() + rendered.html;
    show(frame);
    return;
  }

  const result = await cockpit.readBinary(node.id, path);
  if (!overlay.isConnected) return;
  if (!result.ok) {
    // An image over the preview cap: a web tab takes its place, reading it from the file's address with no cap.
    const leaf = kind === "image" && result.tooBig ? workspace.ownerOf(file) : undefined;
    const url = leaf ? await fileAddress(node.id, path) : undefined;
    if (!leaf || !url || !overlay.isConnected) return fail(result.error);
    const project = leaf.project ?? projectOfFile(node.repos, node.id, path);
    await closeTab(leaf, leaf.tabs.findIndex((tab) => tab.kind === "file" && tab.file === file));
    return void openWebTab(project, url, path);
  }
  if (kind === "pdf") {
    const frame = document.createElement("iframe");
    frame.className = "fileFrame";
    frame.src = `data:application/pdf;base64,${result.base64}`;
    return show(frame);
  }
  if (kind === "image") {
    const box = document.createElement("div");
    box.className = "fileImage";
    const image = document.createElement("img");
    image.src = `data:${imageMime(name)};base64,${result.base64}`;
    box.append(image);
    return show(box);
  }
  const text = decodeText(base64Bytes(result.base64));
  if (text === undefined) return fail(t("files.unsupported"));
  if (kind === "table") {
    const { rows, cut } = parseTable(text, name.toLowerCase().endsWith(".tsv") ? "\t" : ",", TABLE_ROWS);
    // The note stays as the line saying the rest is cut.
    if (cut) note.textContent = t("files.tableCut", { rows: TABLE_ROWS.toLocaleString("en-US") });
    else note.remove();
    const table = document.createElement("table");
    table.className = "fileTable";
    for (const row of rows) {
      const line = table.insertRow();
      for (const cell of row) line.insertCell().textContent = cell;
    }
    const box = document.createElement("div");
    box.className = "fileCode";
    box.append(table);
    overlay.append(box);
    return;
  }
  // Code and plain text alike: line numbers, and VS Code's colours where the
  // language is known. renderCode escapes all it returns, highlighted or not,
  // which is what makes setting it as markup safe.
  const view = document.createElement("div");
  view.className = "fileCode";
  const gutter = document.createElement("pre");
  gutter.className = "fileGutter";
  gutter.textContent = Array.from({ length: text.split("\n").length }, (_, i) => i + 1).join("\n");
  const code = document.createElement("pre");
  code.className = "fileText";
  code.innerHTML = renderCode(name, text);
  view.append(gutter, code);
  show(view);
}

// --- editing a file in its pane ------------------------------------------

/**
 * Asks before a tab with unsaved edits closes: save, don't save, or cancel.
 * True when it may close -- nothing unsaved, not saving, or saved for real
 * (a failed or conflicting save keeps it open, its notice on show).
 */
async function confirmDiscard(file: PaneFile | undefined): Promise<boolean> {
  if (!file?.editing?.dirty) return true;
  const answer = await askChoice(t("edit.closeAsk", { name: file.name }), [t("edit.save"), t("edit.dontSave"), t("common.cancel")], 2);
  if (answer === 1) return true;
  if (answer !== 0) return false;
  await saveEdit(file, false);
  return !file.editing?.dirty;
}

/**
 * A short line at the top of a file's view: an error, or the choices after a
 * conflict. With no view to sit on -- a terminal pane, nothing open -- it is
 * toasted instead, so it is never lost.
 */
function paneNotice(file: PaneFile | undefined, message: string, actions: Array<[string, () => void]> = []): void {
  const overlay = file?.overlay;
  if (!overlay) return showToast(message, 4000);
  overlay.querySelector(":scope > .paneNotice")?.remove();
  const bar = document.createElement("div");
  bar.className = "note bad paneNotice";
  bar.textContent = message;
  for (const [label, run] of actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "railBtn";
    button.textContent = label;
    button.addEventListener("click", () => {
      bar.remove();
      run();
    });
    bar.append(button);
  }
  overlay.prepend(bar);
}

/** Each file tab's button, so the dirty mark is set without a redraw. Filled by tabButton. */
const tabButtons = new WeakMap<PaneFile, HTMLButtonElement>();
/** The shown file's Save button, likewise. Filled by renderPaneNode. */
const saveButtons = new WeakMap<PaneFile, HTMLButtonElement>();

function markDirty(file: PaneFile, dirty: boolean): void {
  const editing = file.editing;
  if (!editing || editing.dirty === dirty) return;
  editing.dirty = dirty;
  tabButtons.get(file)?.classList.toggle("dirty", dirty);
  const save = saveButtons.get(file);
  if (save) save.hidden = !dirty;
}

/**
 * Switches a file tab to the editor, if the file can be edited safely. On a
 * tab's first fill (`fallback`), a file that cannot be is shown read-only
 * instead of with a notice.
 */
async function startEdit(file: PaneFile, fallback = false): Promise<void> {
  const overlay = file.overlay;
  if (file.editing || opening.has(file) || !overlay) return;
  opening.add(file);
  try {
    await openEditor(file, overlay, fallback);
  } finally {
    opening.delete(file);
  }
}

/** Files whose editor is being opened; a second click must not build another. */
const opening = new WeakSet<PaneFile>();

async function openEditor(file: PaneFile, overlay: HTMLElement, fallback: boolean): Promise<void> {
  if (fallback) {
    const note = document.createElement("div");
    note.className = "note";
    note.textContent = t("files.loading");
    overlay.append(note);
  }
  const opened = await cockpit.openForEdit(file.nodeId, file.path);
  // Closed while that was in flight.
  if (!workspace.ownerOf(file) || !overlay.isConnected) return;
  if (!opened.ok) {
    const node = nodes.find((candidate) => candidate.id === file.nodeId);
    if (!fallback || !node) return paneNotice(file, t(`edit.${opened.reason}`, { detail: opened.detail ?? "" }));
    overlay.replaceChildren();
    return void fillFileOverlay(file, node);
  }
  overlay.replaceChildren();
  const host = document.createElement("div");
  host.className = "fileEditor";
  overlay.append(host);
  const view = createEditor(host, opened.text, file.name, {
    change: () => markDirty(file, true),
    save: () => void saveEdit(file, false),
  });
  file.editing = { view, hash: opened.hash, eol: opened.eol, bom: opened.bom, dirty: false };
  renderPanes();
  // Only where the operator is: tabs restored at start must not pull the keyboard.
  const owner = workspace.ownerOf(file);
  if (owner?.id === workspace.focused && shownFile(owner) === file) view.focus();
}

/** Back to the read-only view, asking first if there are unsaved edits. */
async function stopEdit(file: PaneFile): Promise<void> {
  const overlay = file.overlay;
  if (!file.editing || !overlay || !(await confirmDiscard(file))) return;
  // The tab may have closed while the question waited.
  if (!file.editing || !workspace.ownerOf(file)) return;
  file.editing.view.destroy();
  file.editing = undefined;
  overlay.replaceChildren();
  const node = nodes.find((candidate) => candidate.id === file.nodeId);
  if (node) void fillFileOverlay(file, node);
  renderPanes();
}

/**
 * Saves a tab's edits. A file someone else changed since it was opened --
 * an agent on that machine, most likely -- is not overwritten: the tab asks
 * whether to reload it, overwrite it anyway, or keep these edits as a copy.
 */
async function saveEdit(file: PaneFile, force: boolean): Promise<void> {
  const editing = file.editing;
  if (!editing) return;
  const text = editing.view.state.doc.toString();
  const result = await cockpit.saveEdited(
    file.nodeId,
    file.path,
    { text, hash: editing.hash, eol: editing.eol, bom: editing.bom },
    force,
  );
  if (!workspace.ownerOf(file)) return;
  if (result.ok) {
    editing.hash = result.hash;
    // Typing that landed while the save was in flight is still unsaved.
    if (editing.view.state.doc.toString() === text) markDirty(file, false);
    file.overlay?.querySelector(":scope > .paneNotice")?.remove();
    refreshFileViews(file.nodeId, file.path);
    return;
  }
  if (result.reason === "changed" || result.reason === "missing") {
    return paneNotice(file, t(`edit.${result.reason}`), [
      [t("edit.reload"), () => void reloadEdit(file)],
      [t("edit.overwrite"), () => void saveEdit(file, true)],
      [t("edit.saveCopy"), () => void saveEditCopy(file)],
    ]);
  }
  paneNotice(file, t(`edit.${result.reason}`, { detail: result.detail ?? "" }));
}

/** Throws these edits away for what is on disk now. */
async function reloadEdit(file: PaneFile): Promise<void> {
  const editing = file.editing;
  if (!editing) return;
  const opened = await cockpit.openForEdit(file.nodeId, file.path);
  if (!workspace.ownerOf(file)) return;
  if (!opened.ok) return paneNotice(file, t(`edit.${opened.reason}`, { detail: opened.detail ?? "" }));
  editing.view.dispatch({ changes: { from: 0, to: editing.view.state.doc.length, insert: opened.text } });
  Object.assign(editing, { hash: opened.hash, eol: opened.eol, bom: opened.bom });
  markDirty(file, false);
}

/** Keeps these edits next to the file, under a name that cannot collide. */
async function saveEditCopy(file: PaneFile): Promise<void> {
  const editing = file.editing;
  if (!editing) return;
  const cut = file.path.lastIndexOf("/");
  const dot = file.name.lastIndexOf(".");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
  const name = dot > 0 ? `${file.name.slice(0, dot)}.conflict-${stamp}${file.name.slice(dot)}` : `${file.name}.conflict-${stamp}`;
  const text = editing.view.state.doc.toString();
  const result = await cockpit.makeFile(file.nodeId, file.path.slice(0, cut), name, editing.eol === "\r\n" ? text.replace(/\n/g, "\r\n") : text);
  if (!workspace.ownerOf(file)) return;
  paneNotice(file, result.ok ? t("edit.copySaved", { name }) : (result.error ?? t("edit.write_failed", { detail: name })));
}

/** Re-renders every tab viewing that file, so a preview follows the editor beside it. */
function refreshFileViews(nodeId: string, path: string): void {
  const node = nodes.find((candidate) => candidate.id === nodeId);
  for (const file of workspace.files()) {
    if (file.nodeId !== nodeId || file.path !== path || file.editing || !file.overlay || !node) continue;
    file.overlay.replaceChildren();
    void fillFileOverlay(file, node);
  }
}

// Ctrl+S (Cmd+S on a Mac) saves the focused pane's file even when the keyboard
// is not in its editor -- on its header, say. The editor's own binding has
// already taken the key (defaultPrevented) when it is.
document.addEventListener("keydown", (event) => {
  const mod = navigator.platform.startsWith("Mac") ? event.metaKey : event.ctrlKey;
  if (event.defaultPrevented || !mod || event.altKey || event.shiftKey || event.code !== "KeyS") return;
  const leaf = workspace.focusedLeaf();
  const file = leaf ? shownFile(leaf) : undefined;
  if (!file?.editing) return;
  event.preventDefault();
  void saveEdit(file, false);
});

// Quitting with unsaved edits asks first: main shows the question when this
// holds the window open (will-prevent-unload).
window.addEventListener("beforeunload", (event) => {
  if (!workspace.files().some((file) => file.editing?.dirty)) return;
  event.preventDefault();
  event.returnValue = "";
});

// --- importing from VS Code, Cursor, Claude Code and Codex ----------------

const importDialog = el<HTMLDialogElement>("importDialog");
const importList = el<HTMLDivElement>("importList");
const importChipsBox = el<HTMLDivElement>("importChips");
const importNote = el<HTMLDivElement>("importNote");
const importCount = el<HTMLSpanElement>("importCount");
const importRun = el<HTMLButtonElement>("importRun");
let importRowsNow: ImportRow[] = [];
let importFilter = "";
let importBusy = false;

const importShown = (row: ImportRow): boolean => importFilter === "" || row.sources.includes(importFilter);
/** What a press of the button would add: new, ticked, and not filtered out. */
const importPicked = (): ImportRow[] => importRowsNow.filter((row) => importShown(row) && row.checked && !row.known);

function importLogo(source: string): Node | undefined {
  const kind = (Object.keys(agentLogos) as AgentKind[]).find((k) => agents[k].short === source);
  if (!kind) return undefined;
  const span = document.createElement("span");
  span.className = "lucide";
  span.innerHTML = agentLogos[kind];
  return span;
}

function renderImport(): void {
  importChipsBox.replaceChildren();
  const chips = [{ source: "", label: t("import.all"), count: importRowsNow.length }, ...importChips(importRowsNow).map((c) => ({ ...c, label: c.source }))];
  if (chips.length > 1) {
    for (const chip of chips) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-pressed", String(chip.source === importFilter));
      const logo = chip.source ? importLogo(chip.source) : undefined;
      button.append(...(logo ? [logo] : []), `${chip.label} ${chip.count}`);
      button.addEventListener("click", () => {
        importFilter = chip.source;
        renderImport();
      });
      importChipsBox.append(button);
    }
  }
  importList.replaceChildren();
  const groups = [...new Set(importRowsNow.map((row) => row.group))];
  for (const group of groups) {
    const rows = importRowsNow.filter((row) => row.group === group && importShown(row));
    if (rows.length === 0) continue;
    const fresh = rows.filter((row) => !row.known);
    const head = document.createElement("h3");
    const label = document.createElement("label");
    const all = document.createElement("input");
    all.type = "checkbox";
    all.disabled = fresh.length === 0 || importBusy;
    all.checked = fresh.length > 0 && fresh.every((row) => row.checked);
    all.addEventListener("change", () => {
      for (const row of fresh) row.checked = all.checked;
      renderImport();
    });
    label.append(all, group || t("import.thisPc"));
    head.append(label);
    importList.append(head);
    for (const row of rows) {
      const line = document.createElement("label");
      line.className = "listRow" + (row.known ? " known" : "");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = row.checked;
      box.disabled = row.known || importBusy;
      box.addEventListener("change", () => {
        row.checked = box.checked;
        renderImport();
      });
      const text = document.createElement("span");
      text.className = "rowText";
      const name = document.createElement("b");
      // A PC only ~/.ssh/config names comes in alone; its folders are picked once it is in.
      name.textContent = row.path === "" ? t("import.pcOnly") : row.name;
      const path = document.createElement("span");
      path.className = "sub";
      path.textContent = row.path === "" ? t("import.pcOnlySub") : row.path;
      path.title = path.textContent;
      text.append(name, path);
      const meta = document.createElement("span");
      meta.className = "rowMeta" + (row.reason ? " bad" : "");
      meta.textContent = row.reason ?? (row.known ? t("import.known") : row.sources.join(" · "));
      line.append(box, lucideIcon(row.path === "" ? "terminal" : "folder"), text, meta);
      importList.append(line);
    }
  }
  const n = importPicked().length;
  importCount.textContent = t("import.picked", { n: String(n) });
  importRun.textContent = t("import.runCount", { n: String(n) });
  importRun.disabled = n === 0 || importBusy;
}

/**
 * Lists what the operator already works with elsewhere -- VS Code's and
 * Cursor's remote folders, and the local folders Claude Code and Codex have
 * sessions in -- with everything new ticked except the home folder itself.
 */
async function openImport(): Promise<void> {
  importRowsNow = [];
  importFilter = "";
  importNote.className = "note";
  importNote.textContent = t("import.scanning");
  renderImport();
  importDialog.showModal();
  try {
    const scan = await cockpit.scanImports();
    importRowsNow = importRows(scan);
    importNote.textContent = importRowsNow.length === 0 ? t("import.none") : "";
  } catch (error) {
    importNote.className = "note bad";
    importNote.textContent = t("import.scanFailed", { reason: failureText(error) });
  }
  renderImport();
}

const failureText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Adds what is ticked. A new machine goes through the same connect-and-probe
 * as "add machine" -- a host whose key does not work fails all its rows with
 * the reason, never half-added -- and only then do its folders follow. Rows
 * that went in become "already added", so a second press never adds twice.
 */
async function runImport(): Promise<void> {
  const picked = importPicked();
  if (picked.length === 0 || importBusy) return;
  importBusy = true;
  renderImport();
  try {
    const results = new Map<string, string | undefined>();
    const hosts = new Map<string, ImportRow[]>();
    for (const row of picked) {
      if (row.kind === "remote") hosts.set(row.destination!, [...(hosts.get(row.destination!) ?? []), row]);
    }
    for (const [destination, rows] of hosts) {
      importNote.className = "note";
      importNote.textContent = t("import.connecting", { target: destination });
      let nodeId = rows[0]?.nodeId ?? "";
      if (!nodeId) {
        try {
          const report = await cockpit.addRemote(destination, "claude");
          if (!report.ok) throw new Error(report.error && closeReasons[report.error] ? reasonText(report.error) : (report.error ?? t("remote.failed")));
          // addRemote keys the machine by the destination it was given.
          nodeId = destination;
        } catch (error) {
          for (const row of rows) results.set(row.id, failureText(error));
          continue;
        }
      }
      for (const row of rows) {
        try {
          if (row.path !== "") await cockpit.addRemoteFolder(nodeId, row.path);
          results.set(row.id, undefined);
        } catch (error) {
          results.set(row.id, failureText(error));
        }
      }
    }
    for (const row of picked) {
      if (row.kind !== "local") continue;
      try {
        const result = await cockpit.importLocalFolder(row.path);
        results.set(row.id, "error" in result ? result.error : undefined);
      } catch (error) {
        results.set(row.id, failureText(error));
      }
    }
    const done = afterImport(importRowsNow, results);
    importRowsNow = done.rows;
    nodes = await cockpit.listNodes();
    renderRail();
    importNote.textContent = "";
    if (done.failed === 0) {
      importDialog.close();
      showToast(t("import.done", { added: String(done.added) }));
    }
  } finally {
    importBusy = false;
    renderImport();
  }
}

el<HTMLButtonElement>("openImport").addEventListener("click", () => {
  addDialog.close();
  void openImport();
});
importRun.addEventListener("click", () => void runImport());
el<HTMLButtonElement>("importClose").addEventListener("click", () => importDialog.close());


// --- remote folder browser ---------------------------------------------

const browseDialog = el<HTMLDialogElement>("browseDialog");
let browsingNode: NodeConfig | undefined;
let browsingPath = "";

async function pickRemoteFolder(node: NodeConfig): Promise<void> {
  browsingNode = node;
  browsingPath = "";
  wayNode = node;
  el("browseWhere").textContent = machineLabel(node);
  const nameField = el<HTMLInputElement>("browseNewName");
  nameField.value = "";
  nameField.placeholder = t("browse.newName");
  browseDialog.showModal();
  await refreshBrowse();
}

async function refreshBrowse(): Promise<void> {
  if (!browsingNode) return;
  const list = el<HTMLDivElement>("browseList");
  const error = el<HTMLDivElement>("browseError");
  list.replaceChildren();
  error.textContent = "";
  el<HTMLDivElement>("browsePath").textContent = browsingPath || t("browse.home");

  const result = await cockpit.browse(browsingNode, browsingPath);
  if (!result.ok) {
    error.textContent = closeReasons[result.reason] ?? result.reason;
    return;
  }
  browsingPath = result.path;
  el<HTMLDivElement>("browsePath").textContent = result.path;
  for (const entry of result.entries) {
    const row = document.createElement("button");
    row.className = "entry" + (entry.isDirectory ? "" : " file");
    row.textContent = (entry.isDirectory ? "▸ " : "  ") + entry.name;
    if (entry.isDirectory) {
      row.addEventListener("click", () => {
        browsingPath = joinPath(browsingPath, entry.name);
        void refreshBrowse();
      });
    } else {
      row.disabled = true;
    }
    list.append(row);
  }
}

function joinPath(base: string, name: string): string {
  return base.endsWith("/") ? base + name : base + "/" + name;
}

function parentPath(path: string): string {
  const cut = path.lastIndexOf("/");
  if (cut < 0) return path;
  // `/home` cuts at index 0, and that cut has to mean the root, not "stay
  // put" -- treating it as no parent is what stopped the browser at /home and
  // kept /data, /mnt and /opt out of reach.
  if (cut === 0) return "/";
  // A Windows PC's `C:/Users` goes up to `C:/`, its drive root, not `C:`.
  const parent = path.slice(0, cut);
  return /^[A-Za-z]:$/.test(parent) ? parent + "/" : parent;
}

el<HTMLButtonElement>("browseUp").addEventListener("click", () => {
  browsingPath = parentPath(browsingPath);
  void refreshBrowse();
});

// Making a folder walks into it, because the only reason to make one here
// is to choose it -- and the Choose button acts on where you are standing.
const newName = el<HTMLInputElement>("browseNewName");
async function makeFolderHere(): Promise<void> {
  if (!browsingNode || newName.value.trim() === "") return;
  const result = await cockpit.makeFolder(browsingNode.id, browsingPath, newName.value);
  if (!result.ok) {
    el<HTMLDivElement>("browseError").textContent = result.error;
    return;
  }
  newName.value = "";
  browsingPath = result.path;
  await refreshBrowse();
}
el<HTMLButtonElement>("browseMake").addEventListener("click", () => void makeFolderHere());
newName.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  void makeFolderHere();
});
el<HTMLButtonElement>("browseCancel").addEventListener("click", () => browseDialog.close());
el<HTMLButtonElement>("browseBack").addEventListener("click", () => backToWay(browseDialog));
// Registered, then asked which AI: nothing starts until one is picked, and
// closing the picker leaves the folder on the list, unopened.
el<HTMLButtonElement>("browseChoose").addEventListener("click", async () => {
  if (!browsingNode || browsingPath === "") return;
  const nodeId = browsingNode.id;
  const result = await cockpit.addRemoteFolder(nodeId, browsingPath);
  nodes = result.nodes;
  browseDialog.close();
  renderRail();
  openAddedFolder(nodeId, result.repoId);
});

// --- create-file dialog --------------------------------------------------

const fileDialog = el<HTMLDialogElement>("fileDialog");
// Named fileTreeEl, not fileTree: that identifier already names the rail's
// own inline directory view above.
const fileTreeEl = el<HTMLDivElement>("fileTree");
const fileNameField = el<HTMLInputElement>("fileName");
const fileBody = el<HTMLTextAreaElement>("fileBody");
const fileNote = el<HTMLDivElement>("fileNote");
const fileTargetEl = el<HTMLParagraphElement>("fileTargetPath");

let fileDialogNode: NodeConfig | undefined;
/** Where the new file lands: a directory inside the repository, chosen by clicking it. */
let fileTarget = "";
/**
 * Bumped on every open. A listing started for the previous repository can
 * still be in flight when the dialog is reopened for another one; appending
 * its rows would offer folders from a repository the operator is no longer
 * looking at, and a click would send the secret there. Main cannot catch it:
 * the path really is inside a registered repository.
 */
let fileTreeGeneration = 0;
/** Already-fetched levels of the tree, keyed by path, so re-clicking a folder collapses it instead of re-browsing. */
const expandedDirs = new Map<string, HTMLElement>();

/**
 * One level per expansion, from the same listing call the folder picker uses.
 * Files are shown but not selectable: an operator needs to see that a .env is
 * already there, and the target of a new file is a directory.
 */
async function renderTreeLevel(
  node: NodeConfig,
  path: string,
  into: HTMLElement,
  depth: number,
  generation: number,
): Promise<void> {
  const result = await cockpit.browse(node, path);
  if (!result.ok || generation !== fileTreeGeneration) return;
  for (const entry of result.entries) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "treeRow" + (entry.isDirectory ? "" : " file");
    row.style.paddingLeft = `${10 + depth * 14}px`;
    row.textContent = (entry.isDirectory ? "▸ " : "  ") + entry.name;
    if (!entry.isDirectory) row.disabled = true;
    else row.addEventListener("click", () => void toggleBranch(node, `${path}/${entry.name}`, row, depth, generation));
    into.append(row);
  }
}

/**
 * Expanding a directory also selects it: an operator clicking a folder means
 * "put it here", and making them click twice for the same intent is friction
 * with no information in it.
 */
async function toggleBranch(
  node: NodeConfig,
  path: string,
  row: HTMLButtonElement,
  depth: number,
  generation: number,
): Promise<void> {
  fileTarget = path;
  fileTargetEl.textContent = t("browse.fileTarget", { path });
  for (const other of fileTreeEl.querySelectorAll(".treeRow.on")) other.classList.remove("on");
  row.classList.add("on");

  const already = expandedDirs.get(path);
  if (already) {
    already.hidden = !already.hidden;
    row.textContent = (already.hidden ? "▸ " : "▾ ") + path.split("/").at(-1);
    return;
  }
  const children = document.createElement("div");
  row.after(children);
  expandedDirs.set(path, children);
  row.textContent = "▾ " + path.split("/").at(-1);
  await renderTreeLevel(node, path, children, depth + 1, generation);
}

async function openFileDialog(node: NodeConfig, repo: RepoConfig, directory = repo.path): Promise<void> {
  const generation = ++fileTreeGeneration;
  fileDialogNode = node;
  fileTarget = directory;
  fileTargetEl.textContent = t("browse.fileTarget", { path: directory });
  expandedDirs.clear();
  fileTreeEl.replaceChildren();
  fileNameField.placeholder = t("browse.fileNamePlaceholder");
  fileNote.className = "note";
  fileNote.textContent = "";
  fileDialog.showModal();
  await renderTreeLevel(node, repo.path, fileTreeEl, 0, generation);
}

// One place, so "the contents are gone once the dialog is not on screen" holds
// for every way out of it -- the Cancel button, ESC, and the successful create
// alike -- instead of being re-argued at each exit.
fileDialog.addEventListener("close", () => {
  fileBody.value = "";
  fileNameField.value = "";
});

el<HTMLButtonElement>("fileCancel").addEventListener("click", () => fileDialog.close());
el<HTMLButtonElement>("fileCreate").addEventListener("click", async () => {
  if (!fileDialogNode || fileNameField.value.trim() === "") return;
  const result = await cockpit.makeFile(fileDialogNode.id, fileTarget, fileNameField.value, fileBody.value);
  if (!result.ok) {
    fileNote.className = "note bad";
    fileNote.textContent = result.error ?? t("browse.makeFailed");
    return;
  }
  // Cleared first, and never re-read from anywhere: a secret typed once does
  // not get rendered back into a window, a hover, or a session preview. The
  // dialog may stay open below, so this cannot wait for the close handler.
  fileBody.value = "";
  fileNameField.value = "";
  if (fileDialogNode) refreshDir(fileDialogNode, fileTarget);
  // Only an explicit `false` is a warning: a file that is not secret-shaped
  // gets no protections asked for, and leaves both flags undefined.
  const missing = [
    result.tracked === true ? t("browse.stillTracked") : "",
    result.gitignored === false ? t("browse.notIgnored") : "",
  ].filter((line) => line !== "");
  if (missing.length > 0) {
    // A protection that did not take hold is the one thing an operator must
    // read, and closing on a warning is how it goes unread.
    fileNote.className = "note bad";
    fileNote.textContent = [t("browse.fileMade"), ...missing].join("\n");
    return;
  }
  fileDialog.close();
});

// --- file actions (the tree's right-click menu) -------------------------

interface Entry { path: string; isDirectory: boolean }

/** What 잘라내기 or 복사 last picked up, for 붙여넣기 on any PC. */
let fileClip: { nodeId: string; entries: Entry[]; move: boolean } | undefined;

const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const parentOf = (path: string): string => path.slice(0, path.lastIndexOf("/"));
const isUnder = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`);

/**
 * Files and folders picked in one PC's trees, as in Explorer: Ctrl/Cmd+click adds or takes one out, Shift+click takes
 * all rows from the last one clicked. A plain click opens as ever, and lets the pick go.
 */
let treePick: { nodeId: string; paths: Map<string, boolean> } | undefined;
let treeAnchor: { nodeId: string; path: string } | undefined;

function dropTreePick(): void {
  if (!treePick) return;
  treePick = undefined;
  renderRail();
}

/** Handles a tree row's click as picking, if it is one; false leaves it to open the entry. */
function pickEntry(node: NodeConfig, path: string, isDirectory: boolean, row: HTMLElement, event: MouseEvent): boolean {
  // Ctrl+click on a Mac is its right click.
  const toggle = navigator.platform.startsWith("Mac") ? event.metaKey : event.ctrlKey;
  const anchor = treeAnchor?.nodeId === node.id ? treeAnchor.path : path;
  if (row.dataset.path === undefined || (!toggle && !event.shiftKey)) {
    treeAnchor = { nodeId: node.id, path };
    dropTreePick();
    return false;
  }
  // Shift alone picks afresh from the anchor; with Ctrl it adds to what is picked.
  if (treePick?.nodeId !== node.id || !toggle) treePick = { nodeId: node.id, paths: new Map() };
  const { paths } = treePick;
  if (event.shiftKey) {
    const rows = [...(row.closest(".machine, .pinnedGroup") ?? rail).querySelectorAll<HTMLElement>(".fileRow[data-path]")].filter((each) => each.dataset.pcNode === node.id);
    const folders = new Map(rows.map((each) => [each.dataset.path!, each.dataset.treeKey !== undefined]));
    for (const each of between([...folders.keys()], anchor, path)) paths.set(each, folders.get(each) ?? isDirectory);
  } else {
    if (!paths.delete(path)) paths.set(path, isDirectory);
    treeAnchor = { nodeId: node.id, path };
  }
  if (paths.size === 0) treePick = undefined;
  renderRail();
  return true;
}

/** What an action on this entry is for: everything picked when it is among them, else itself. */
const entriesAt = (nodeId: string, path: string, isDirectory: boolean): Entry[] =>
  treePick?.nodeId === nodeId && treePick.paths.has(path)
    ? topmost([...treePick.paths].map(([each, folder]) => ({ path: each, isDirectory: folder })))
    : [{ path, isDirectory }];

document.addEventListener("click", (event) => {
  if (treePick && !(event.target instanceof Element && event.target.closest(".fileRow, dialog"))) dropTreePick();
});

/**
 * Copies or moves entries into `dir`, from the same PC or another, and has every tree and open file follow. A move on
 * one PC can be taken back from its message.
 */
async function placeInto(node: NodeConfig, dir: string, fromId: string, paths: string[], move: boolean): Promise<void> {
  const done = await cockpit.placeEntries(node.id, dir, paths.map((path) => ({ nodeId: fromId, path })), move);
  const from = nodes.find((candidate) => candidate.id === fromId);
  if (move && done.length > 0) {
    treePick = undefined;
    for (const each of done) entryMoved(fromId, each.from, fromId === node.id ? each.to : undefined);
    if (from) for (const parent of new Set(done.map((each) => parentOf(each.from)))) refreshDir(from, parent);
  }
  refreshDir(node, dir);
  if (!move || done.length === 0) return;
  const folder = baseName(dir.replace(/\/+$/, ""));
  const text = done.length === 1 ? t("files.movedOne", { name: baseName(done[0]!.to), folder }) : t("files.movedMany", { count: done.length, folder });
  showToast(text, 8000, fromId !== node.id ? undefined : {
    label: t("files.moveUndo"),
    run: async () => {
      for (const each of done) {
        if (!(await cockpit.moveEntry(node.id, each.to, each.from)).ok) break;
        entryMoved(node.id, each.to, each.from);
      }
      for (const parent of new Set([dir, ...done.map((each) => parentOf(each.from))])) refreshDir(node, parent);
    },
  });
}

/** The tree entries last dragged out to the OS, so a drag that comes back into the list moves them there. */
let draggedOut: { nodeId: string; entries: Entry[]; files: string[] } | undefined;
/** While that drag is on: an OS drag of "Files" too, which a terminal must not type as if from Explorer. */
let draggingOut = false;
window.addEventListener("pointermove", (event) => {
  if (!(event.buttons & 1)) draggingOut = false;
});

/**
 * Tree entries being dragged. Inside the list it is the page's own drag, so another PC's entries move without being
 * fetched first; once the mouse leaves the list it becomes the OS drag, which Explorer and Finder take.
 */
let entryDrag: { node: NodeConfig; entries: Entry[]; x: number; y: number; copy: boolean; ghost: HTMLElement; row?: HTMLElement; since: number; out?: "asked" | "failed" | string[] } | undefined;
const EDGE_PX = 28;
const OPEN_MS = 700;
const copyHeld = (event: MouseEvent | KeyboardEvent): boolean => (navigator.platform.startsWith("Mac") ? event.altKey : event.ctrlKey);

function endEntryDrag(): void {
  entryDrag?.ghost.remove();
  for (const row of rail.querySelectorAll(".filesOver")) row.classList.remove("filesOver");
  entryDrag = undefined;
}

function startEntryDrag(node: NodeConfig, entries: Entry[], event: DragEvent): void {
  endEntryDrag();
  const ghost = document.createElement("div");
  ghost.className = "dragGhost";
  document.body.append(ghost);
  const drag = (entryDrag = { node, entries, x: event.clientX, y: event.clientY, copy: copyHeld(event), ghost, since: 0 });
  const frame = () => {
    if (entryDrag !== drag) return;
    followEntryDrag();
    requestAnimationFrame(frame);
  };
  frame();
}

/** Where letting go now would put them, and as what; undefined: nowhere. */
function entryLanding(): { row: HTMLElement; node: NodeConfig; dir: string; paths: string[]; move: boolean } | undefined {
  const drag = entryDrag!;
  const row = document.elementFromPoint(drag.x, drag.y)?.closest<HTMLElement>("[data-drop-dir]");
  const node = row && nodes.find((candidate) => candidate.id === row.dataset.pcNode);
  if (!row || !node) return undefined;
  return { row, node, ...landingIn(node, row.dataset.dropDir!, drag.node.id, drag.entries, drag.copy) };
}

/** Between PCs it is a copy, as between drives in Explorer. What is in `dir` already, or holds it, stays out. */
function landingIn(node: NodeConfig, dir: string, fromId: string, entries: Entry[], copy: boolean): { dir: string; paths: string[]; move: boolean } {
  const same = node.id === fromId;
  const move = same && !copy;
  const holds = same && entries.some((entry) => isUnder(dir, entry.path));
  return { dir, move, paths: holds ? [] : entries.map((entry) => entry.path).filter((path) => !move || parentOf(path) !== dir) };
}

/** Each frame, so the list also scrolls and a folder opens under a mouse held still. */
function followEntryDrag(): void {
  const drag = entryDrag!;
  const box = rail.getBoundingClientRect();
  if (drag.x < box.left || drag.x > box.right || drag.y < box.top || drag.y > box.bottom) return leaveEntryDrag(drag);
  if (drag.y < box.top + EDGE_PX) rail.scrollTop -= 8;
  else if (drag.y > box.bottom - EDGE_PX) rail.scrollTop += 8;
  const at = entryLanding();
  const landing = at && at.paths.length > 0 ? at : undefined;
  for (const row of rail.querySelectorAll(".filesOver")) if (row !== landing?.row) row.classList.remove("filesOver");
  landing?.row.classList.add("filesOver");
  // Held over a closed folder, it opens, to go on into it. Compared by key: a render makes new rows.
  const key = at?.row.dataset.treeKey;
  if (key !== drag.row?.dataset.treeKey) drag.since = performance.now();
  drag.row = at?.row;
  if (key !== undefined && landing && !openTrees.has(key) && performance.now() - drag.since > OPEN_MS) {
    openTrees.add(key);
    renderRail();
  }
  const name = drag.entries.length === 1 ? baseName(drag.entries[0]!.path) : t("files.picked", { count: drag.entries.length });
  const said = landing ? t(landing.move ? "files.dragMove" : "files.dragCopy", { folder: baseName(landing.dir.replace(/\/+$/, "")) }) : "";
  if (drag.ghost.dataset.said !== said || !drag.ghost.firstChild) {
    drag.ghost.dataset.said = said;
    const line = document.createElement("b");
    line.textContent = name;
    drag.ghost.replaceChildren(line, ...(said ? [said] : []));
  }
  drag.ghost.style.transform = `translate(${Math.min(drag.x + 14, innerWidth - drag.ghost.offsetWidth - 4)}px, ${Math.min(drag.y + 12, innerHeight - drag.ghost.offsetHeight - 4)}px)`;
}

/** Out of the list: made ready once, then handed to the OS while the mouse is still out there and held. */
function leaveEntryDrag(drag: NonNullable<typeof entryDrag>): void {
  for (const row of rail.querySelectorAll(".filesOver")) row.classList.remove("filesOver");
  if (Array.isArray(drag.out)) {
    draggedOut = { nodeId: drag.node.id, entries: drag.entries, files: drag.out };
    draggingOut = true;
    endEntryDrag();
    return cockpit.startDragOut();
  }
  if (drag.out) return;
  drag.out = "asked";
  void cockpit.prepareDragOut(drag.node.id, drag.entries.map((entry) => entry.path)).catch(() => []).then((files: string[]) => (drag.out = files.length > 0 ? files : "failed"));
}

window.addEventListener("pointermove", (event) => {
  if (!entryDrag) return;
  if (!(event.buttons & 1)) return endEntryDrag();
  Object.assign(entryDrag, { x: event.clientX, y: event.clientY, copy: copyHeld(event) });
}, true);
window.addEventListener("pointerup", (event) => {
  if (!entryDrag) return;
  Object.assign(entryDrag, { x: event.clientX, y: event.clientY, copy: copyHeld(event) });
  const landing = entryLanding();
  const fromId = entryDrag.node.id;
  endEntryDrag();
  // Let go over the row it began on, the browser calls it a click: that would open the entry.
  const swallow = (click: MouseEvent) => (click.preventDefault(), click.stopImmediatePropagation());
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, true));
  if (landing && landing.paths.length > 0) void placeInto(landing.node, landing.dir, fromId, landing.paths, landing.move);
}, true);
for (const type of ["keydown", "keyup"] as const) {
  window.addEventListener(type, (event) => {
    if (entryDrag) {
      if (event.key === "Escape") endEntryDrag();
      else return void (entryDrag.copy = copyHeld(event));
    } else if (type === "keydown" && event.key === "Escape" && treePick && (document.activeElement === document.body || rail.contains(document.activeElement))) dropTreePick();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
}

/**
 * Files or folders dragged in from Explorer or Finder land in `dir` as
 * copies, on this PC or another; the list's own entries come back that way
 * after leaving it, and are moved as inside it (entryDrag).
 */
function filesDrop(target: HTMLElement, node: NodeConfig, dir: string): void {
  target.dataset.pcNode = node.id;
  target.dataset.dropDir = dir;
  const outside = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;
  for (const type of ["dragenter", "dragover"] as const) {
    target.addEventListener(type, (event) => {
      if (!outside(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer!.dropEffect = "copy";
      target.classList.add("filesOver");
    });
  }
  target.addEventListener("dragleave", () => target.classList.remove("filesOver"));
  target.addEventListener("drop", (event) => {
    if (!outside(event)) return;
    event.preventDefault();
    event.stopPropagation();
    target.classList.remove("filesOver");
    const paths = [...event.dataTransfer!.files].map((file) => cockpit.pathForFile(file)).filter((path) => path !== "");
    if (paths.length === 0) return;
    // By whole path: a file of the same name dragged in from elsewhere is not ours to move.
    const spelled = (list: string[]) => list.map((path) => path.replaceAll("\\", "/").normalize("NFC")).sort().join("\n");
    if (draggingOut && draggedOut && spelled(paths) === spelled(draggedOut.files)) {
      draggingOut = false;
      const { nodeId, entries } = draggedOut;
      const landing = landingIn(node, dir, nodeId, entries, copyHeld(event));
      if (landing.paths.length > 0) void placeInto(node, dir, nodeId, landing.paths, landing.move);
      return;
    }
    void placeInto(node, dir, localNodeId, paths, false);
  });
}

/** Has the tree read a folder again. */
function refreshDir(node: NodeConfig, dir: string): void {
  rereadDir(node, `${node.id}\0${dir}`, dir);
  for (const repo of node.repos) if (repo.path === dir) rereadDir(node, `${node.id}\0${repo.id}`, dir);
  renderRail();
}

/**
 * Files open in panes follow their entry when it is renamed or moved, and
 * close when it is deleted; a pending cut or copy of it is forgotten.
 */
function entryMoved(nodeId: string, from: string, to: string | undefined): void {
  for (const leaf of workspace.leaves())
    for (let i = leaf.tabs.length - 1; i >= 0; i--) {
      const tab = leaf.tabs[i]!;
      if (tab.kind !== "file" || tab.file.nodeId !== nodeId || !isUnder(tab.file.path, from)) continue;
      if (to === undefined) {
        removeTab(leaf, i);
      } else {
        tab.file.path = to + tab.file.path.slice(from.length);
        tab.file.name = baseName(tab.file.path);
      }
    }
  if (fileClip?.nodeId === nodeId) {
    fileClip.entries = fileClip.entries.filter((entry) => !isUnder(entry.path, from));
    if (fileClip.entries.length === 0) fileClip = undefined;
  }
  renderPanes();
}

const nameDialog = el<HTMLDialogElement>("nameDialog");
const nameInput = el<HTMLInputElement>("nameInput");
const nameNote = el<HTMLDivElement>("nameNote");
let nameSubmit: ((name: string) => Promise<string | undefined>) | undefined;

/**
 * Asks for a file or folder name. `submit` does the work and returns why it
 * could not, which stays in the dialog to be corrected; nothing back closes it.
 */
function askName(title: string, initial: string, submit: (name: string) => Promise<string | undefined>): void {
  el<HTMLHeadingElement>("nameTitle").textContent = title;
  nameInput.value = initial;
  nameNote.textContent = "";
  nameNote.className = "note";
  nameSubmit = submit;
  nameDialog.showModal();
  // The name without its extension selected, as VS Code does: typing
  // replaces the name and keeps the type.
  const dot = initial.lastIndexOf(".");
  nameInput.setSelectionRange(0, dot > 0 ? dot : initial.length);
}
el<HTMLButtonElement>("nameCancel").addEventListener("click", () => nameDialog.close());
el<HTMLFormElement>("nameForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = nameInput.value.trim();
  if (name === "" || /[\\/]/.test(name) || name === "." || name === "..") {
    nameNote.className = "note bad";
    nameNote.textContent = t("browse.badName");
    return;
  }
  const problem = await nameSubmit?.(name);
  if (problem === undefined) {
    nameDialog.close();
    return;
  }
  nameNote.className = "note bad";
  nameNote.textContent = problem;
});

cockpit.onTerminalAction((action, key) => {
  const view = terminals.get(key);
  if (!view) return;
  if (action.startsWith("account:")) return switchAccount(key, action.slice("account:".length));
  if (action === "unpin") return unpinAccount(key);
  const link = menuLinks.get(key);
  if (action === "linkPane" || action === "linkOut") return void (link && openPrintedUrl(key, link.event, link.url, action === "linkPane"));
  const found = findByKey(key);
  if (action === "otherAi") return void (found && addAgentInWorktree(found.node.id, found.repo.id, "change"));
  if (action === "terminal") return void (found && activate(found.node.id, found.repo.id, true));
  if (action === "worktree") return void (found && addAgentInWorktree(found.node.id, found.repo.id));
  if (action === "lapse") return void (found && openLapse(found.node.id, found.repo.id));
  if (action === "zoom") {
    const leaf = leafOfSession(key);
    if (leaf) {
      workspace.toggleZoom(leaf.id);
      focusPane(leaf.id);
      renderPanes();
    }
    return;
  }
  // The chat's menu: its words copied, Ctrl+V's own paste into its field (the composer's paste takes pictures and files too).
  const chat = chatMenu?.key === key ? chatMenu : undefined;
  if (chat && action === "copy") return cockpit.writeClipboard(chat.words);
  if (chat) {
    chat.field().focus();
    return cockpit.pasteHere();
  }
  if (action === "copy") cockpit.writeClipboard(view.term.getSelection());
  else view.paste();
  view.term.focus();
});

cockpit.onRepoAction(async (action, nodeId, repoId) => {
  const node = nodes.find((candidate) => candidate.id === nodeId);
  const repo = node?.repos.find((candidate) => candidate.id === repoId);
  if (!node || !repo) return;
  if (action === "terminal") return void activate(node.id, repo.id, true);
  if (action === "worktree") return void addAgentInWorktree(node.id, repo.id);
  if (action === "compare") return void openCompare(node.id, repo.id);
  if (action === "changes") return openChanges(node.id, repo.id);
  if (action === "lapse") return openLapse(node.id, repo.id);
  if (action === "installGit") return installGit(node.id, repo.id);
  if (action === "pin") return togglePin(node.id, repo.id);
  // A remote agent sees this label, not the folder name.
  if (action === "rename") return openRenameDialog({ kind: "repo", node, repo });
  // Off the list, not off the disk -- main asks first, and says so.
  await removeFolders(node.id, [repo.id]);
});
// --- "Open with Lepons" from Explorer or Finder (main/open-with.ts) ---------

/**
 * A folder opens as a click on its row does: its pane, and the AI picker
 * unless it is already running. A file of a listed folder joins that
 * folder's pane; any other file gets a pane of its own, with no AI.
 */
function openWithLepons(opens: OpenWith[]): void {
  for (const open of opens) {
    nodes = open.nodes;
    const node = nodes.find((candidate) => candidate.id === localNodeId);
    if (!node) continue;
    if (open.folder) void activate(node.id, open.repoId);
    // What a web tab shows goes to its folder's pane, as a click in the tree sends it.
    else if (node.repos.some((repo) => isUnder(open.path, repo.path)) || webTabKinds.has(fileKind(baseName(open.path)))) openFileInPane(node, open.path, baseName(open.path));
    else openInNewPane(node, open.path);
  }
  renderRail();
}

/** A file in a new pane -- an empty one, else one split off -- as openToSide does: what a web tab shows, as a web tab. */
function openInNewPane(node: NodeConfig, path: string): void {
  if (activeView !== "terminal") showView("terminal");
  const name = baseName(path);
  // Already open: shown where it is.
  if (workspace.files().some((file) => file.nodeId === node.id && file.path === path)) return openFileInPane(node, path, name);
  const file: PaneTab = { kind: "file", file: { nodeId: node.id, path, name } };
  // No address (the PC gone from the list meanwhile): the file tab, as before.
  if (webTabKinds.has(fileKind(name))) {
    return void fileAddress(node.id, path).then((url) => tabBeside(node, path, url ? { kind: "web", web: { nodeId: node.id, url, file: path } } : file));
  }
  tabBeside(node, path, file);
}

function tabBeside(node: NodeConfig, path: string, tab: PaneTab): void {
  const findEmpty = () => workspace.leaves().find((leaf) => leaf.project === null);
  // A full grid grows a cell for it.
  const empty = findEmpty() ?? (growGrid() ? findEmpty() : undefined);
  // Split off its own project's pane first, so the file lands beside that folder's AI.
  const project = projectOfFile(node.repos, node.id, path);
  const own = workspace.leaves().find((leaf) => leaf.project === project)?.id;
  const beside = empty ? undefined : [own, workspace.focused, ...workspace.leaves().map((leaf) => leaf.id)].find((id) => id !== undefined && autoSplitWay(id) !== null);
  if (!empty && beside === undefined) return showToast(t("openWith.noRoom"), 6000);
  const leaf = empty ?? workspace.split(beside!, autoSplitWay(beside!)!);
  workspace.addTab(leaf, project, tab);
  workspace.focus(leaf.id);
  if (tab.kind === "file") mountFileTab(tab.file);
  else if (tab.kind === "web") mountWebTab(tab.web);
  activeKey = undefined;
  renderPanes();
  renderRail();
}
cockpit.onOpenWith(openWithLepons);

cockpit.onFileAction(async (action, nodeId, path, isDirectory) => {
  const node = nodes.find((candidate) => candidate.id === nodeId);
  if (!node) return;
  const name = baseName(path);
  switch (action) {
    case "openToSide": {
      // Open beside the AI in its own pane: one already open there among other tabs is taken out
      // into an empty pane, else one split off its pane; open alone already, it is just shown.
      // The file's tab: a file tab, or the web tab showing it.
      const its = (tab: PaneTab) => (tab.kind === "file" && tab.file.nodeId === nodeId && tab.file.path === path)
        || (tab.kind === "web" && tab.web.nodeId === nodeId && tab.web.file === path);
      const from = workspace.leaves().find((leaf) => leaf.tabs.some(its));
      if (!from) return openInNewPane(node, path);
      const index = from.tabs.findIndex(its);
      if (from.tabs.length === 1) return openFileInPane(node, path, name);
      const findEmpty = () => workspace.leaves().find((leaf) => leaf.project === null);
      const empty = findEmpty() ?? (growGrid() ? findEmpty() : undefined);
      const way = empty ? null : autoSplitWay(from.id);
      if (!empty && !way) return showToast(t("openWith.noRoom"), 6000);
      moveTab(from, index, empty ?? from, empty ? "center" : way === "row" ? "right" : "bottom", from.tabs[index]!);
      return;
    }
    case "cut":
    case "copy":
      fileClip = { nodeId, entries: entriesAt(nodeId, path, isDirectory), move: action === "cut" };
      return;
    case "newFile": {
      const repo = node.repos.find((candidate) => isUnder(path, candidate.path));
      if (repo) void openFileDialog(node, repo, path);
      return;
    }
    case "newFolder":
      newFolderIn(node, path);
      return;
    case "rename":
      // A failure is reported by main, in its own dialog.
      askName(t("files.renameTitle"), name, async (next) => {
        if (next === name) return undefined;
        const to = `${parentOf(path)}/${next}`;
        if ((await cockpit.moveEntry(nodeId, path, to)).ok) {
          entryMoved(nodeId, path, to);
          refreshDir(node, parentOf(path));
        }
        return undefined;
      });
      return;
    case "delete": {
      const gone = await cockpit.deleteEntries(nodeId, entriesAt(nodeId, path, isDirectory));
      if (gone.length === 0) return;
      treePick = undefined;
      for (const each of gone) entryMoved(nodeId, each, undefined);
      for (const parent of new Set(gone.map(parentOf))) refreshDir(node, parent);
      return;
    }
    case "paste": {
      // Files copied in Explorer after the last 복사 here: those, from this PC.
      const outside = await cockpit.clipboardFiles();
      if (outside.length > 0) return void placeInto(node, path, localNodeId, outside, false);
      const clip = fileClip;
      if (clip) void placeInto(node, path, clip.nodeId, clip.entries.map((entry) => entry.path), clip.move);
      return;
    }
  }
});

// --- passphrase ---------------------------------------------------------

const passphraseDialog = el<HTMLDialogElement>("passphraseDialog");
const passphraseForm = el<HTMLFormElement>("passphraseForm");
let passphraseRequestId: string | undefined;

function answerPassphrase(value: string | null): void {
  if (passphraseRequestId === undefined) return;
  cockpit.replyPassphrase(passphraseRequestId, value);
  passphraseRequestId = undefined;
  passphraseForm.reset();
  passphraseDialog.close();
}
passphraseForm.addEventListener("submit", (event) => {
  event.preventDefault();
  answerPassphrase(String(new FormData(passphraseForm).get("passphrase") ?? ""));
});
el<HTMLButtonElement>("passphraseCancel").addEventListener("click", () => answerPassphrase(null));
// Esc closes the dialog too: that is a cancel, or main waits on an answer forever.
passphraseDialog.addEventListener("close", () => answerPassphrase(null));

cockpit.onPassphraseRequest(({ requestId, keyPath, retry, title }: PassphraseRequest) => {
  passphraseRequestId = requestId;
  passphraseForm.reset();
  el<HTMLHeadingElement>("passphraseTitle").textContent = title ?? t("passphrase.title");
  el<HTMLParagraphElement>("passphraseKey").textContent = keyPath;
  el<HTMLDivElement>("passphraseRetry").textContent = retry ? t("passphrase.wrong") : "";
  // A key passphrase is kept for the session; a sudo password is typed once and dropped.
  el<HTMLParagraphElement>("passphraseNote").textContent = t(title === undefined ? "passphrase.note" : "install.sudoNote");
  passphraseDialog.showModal();
});

// --- in-app dialog --------------------------------------------------------

/**
 * Main's questions and notices, one at a time. A form with method="dialog"
 * closes with the pressed button's index as returnValue; Esc closes with ""
 * and so answers the call's cancel button.
 */
const askDialog = el<HTMLDialogElement>("askDialog");
/** A question the page asks itself carries its own answer instead of going back to main. */
const askQueue: Array<DialogRequest & { settle?: (index: number) => void }> = [];

/** The page's own question, in the same dialog as main's: the pressed button's index, or cancelId on Esc. */
function askChoice(message: string, buttons: string[], cancelId: number, detail?: string, defaultId = 0): Promise<number> {
  return new Promise((settle) => {
    askQueue.push({ requestId: "", type: "question", message, buttons, defaultId, cancelId, settle, ...(detail ? { detail } : {}) });
    showNextAsk();
  });
}

/** The page's own yes/no: true on the action. */
async function askHere(message: string, action: string, detail?: string): Promise<boolean> {
  return (await askChoice(message, [action, t("common.cancel")], 1, detail)) === 0;
}

function showNextAsk(): void {
  const request = askQueue[0];
  if (!request || askDialog.open) return;
  askDialog.dataset.type = request.type;
  el<HTMLHeadingElement>("askMessage").textContent = request.message;
  el<HTMLParagraphElement>("askDetail").textContent = request.detail ?? "";
  el<HTMLDivElement>("askChecks").replaceChildren(...(request.checkboxes ?? []).map((text) => {
    const row = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    const words = document.createElement("span");
    words.textContent = text;
    row.append(box, words);
    return row;
  }));
  const buttons = request.buttons.map((label, index) => {
    const button = document.createElement("button");
    button.value = String(index);
    button.textContent = label;
    // The action comes first in every call; Enter starts on defaultId.
    if (index === 0) button.className = "go";
    return button;
  });
  el<HTMLDivElement>("askButtons").replaceChildren(...buttons);
  askDialog.returnValue = "";
  askDialog.showModal();
  buttons[request.defaultId]?.focus();
}
askDialog.addEventListener("close", () => {
  const request = askQueue.shift();
  if (request) {
    const answer = askDialog.returnValue === "" ? request.cancelId : Number(askDialog.returnValue);
    if (request.settle) request.settle(answer);
    else cockpit.replyDialog(request.requestId, answer, [...el<HTMLDivElement>("askChecks").querySelectorAll("input")].map((box) => box.checked));
  }
  showNextAsk();
});
cockpit.onDialogRequest((request) => {
  askQueue.push(request);
  showNextAsk();
});
// Main no longer waits on that question (an AI's approval stopped or timed out): it goes unanswered.
cockpit.onDialogClose((requestId) => {
  const at = askQueue.findIndex((request) => request.requestId === requestId);
  if (at === 0 && askDialog.open) askDialog.close();
  else if (at >= 0) askQueue.splice(at, 1);
});
cockpit.onApprovalRequest(showApproval);
cockpit.onApprovalClosed(closeApproval);

// --- language -----------------------------------------------------------

/**
 * Fills in every element marked with a dictionary key.
 *
 * The markup carries keys rather than sentences, so switching language is one
 * pass over the document instead of a reload -- and a string that only exists
 * in the HTML cannot be forgotten when a new locale is added.
 */
function applyStaticText(): void {
  for (const element of document.querySelectorAll<HTMLElement>("[data-i18n]")) {
    const key = element.dataset.i18n;
    if (key !== undefined) element.textContent = t(key);
  }
  // The collapsed rail shows icons only, so each tab keeps its name as a title.
  for (const id of ["openMap", "openBots", "openSchedules", "openWorkflow"]) {
    const tab = el<HTMLButtonElement>(id);
    const label = tab.querySelector("[data-i18n]")?.textContent ?? "";
    if (id !== "openWorkflow") tab.title = label; // that one has its own hover tip
    tab.setAttribute("aria-label", label);
  }
  // The title bar's search names its shortcut, as other tips do: Cmd+P on a Mac, Ctrl+Shift+P elsewhere (the keydown below).
  const searchKey = navigator.platform.startsWith("Mac") ? "⌘P" : "Ctrl+Shift+P";
  const search = el<HTMLButtonElement>("titleSearch");
  el("titleSearchText").textContent = t("palette.placeholder");
  search.setAttribute("aria-label", `${t("rail.search")} (${searchKey})`);
  search.title = `${t("rail.search")} (${searchKey})`;
  el("titleSearchKey").textContent = searchKey;
  settingsButton.title = t("settings.title");
  el<HTMLButtonElement>("viewBack").title = t("view.backHint");
  document.documentElement.lang = currentLocale;
}

type Theme = "dark" | "light";

function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

/**
 * The terminal's colours. A selection colour of its own on each side --
 * xterm's default is a faint white that vanished on the light background,
 * so a drag looked like it had selected nothing -- and on light, an ANSI set
 * made for a light ground (GitHub's), because the default one prints white
 * and yellow that cannot be read on it.
 */
function terminalTheme(): ITheme {
  return currentTheme() === "light"
    ? {
        background: "#f3f4f6", foreground: "#1f2328", cursor: "#b8720f", cursorAccent: "#f3f4f6",
        selectionBackground: "#add6ff", selectionInactiveBackground: "#d6e6f8",
        black: "#24292f", red: "#cf222e", green: "#116329", yellow: "#7d4e00",
        blue: "#0969da", magenta: "#8250df", cyan: "#1b7c83", white: "#6e7781",
        brightBlack: "#57606a", brightRed: "#a40e26", brightGreen: "#1a7f37", brightYellow: "#633c01",
        brightBlue: "#218bff", brightMagenta: "#a475f9", brightCyan: "#3192aa", brightWhite: "#8c959f",
      }
    : {
        background: "#11161d", foreground: "#cdd6e0", cursor: "#e8a33d",
        selectionBackground: "#264f78", selectionInactiveBackground: "#3a3d41",
      };
}

const darkScheme = matchMedia("(prefers-color-scheme: dark)");
let themeChoice: ThemeChoice = "system";

function setThemeChoice(choice: ThemeChoice): void {
  themeChoice = choice;
  localStorage.setItem("theme", choice);
  document.documentElement.dataset.theme = resolveTheme(choice, darkScheme.matches);
  // Main sets the native theme from this, and the page's media query reads
  // the native theme: "system" hands it back to the OS, and the change that
  // makes below re-applies with the OS's answer.
  cockpit.setTheme(choice);
  // xterm doesn't read CSS variables -- every live terminal's palette has to
  // be pushed by hand when the mode flips.
  for (const { term } of terminals.values()) term.options.theme = terminalTheme();
}

// "Follow the system" follows it while open too, not only at start.
darkScheme.addEventListener("change", () => {
  if (themeChoice === "system") setThemeChoice("system");
});

// Where the OS frame is gone the page supplies what it gave: headers to drag
// the window by (CSS, keyed off this class) and, on Windows, ─ □ ✕.
document.body.classList.toggle("frameless", cockpit.frameless);
document.body.classList.toggle("trafficLights", cockpit.trafficLights);
document.body.classList.toggle("winControls", cockpit.frameless && !cockpit.trafficLights);
cockpit.onFullScreen((on) => document.body.classList.toggle("fullScreen", on));
// On macOS the title bar is a full-width band under the traffic lights
// (index.html), so the rail head's controls move into it: « » beside the
// lights, the phone and settings buttons after the 칸 배치 button.
if (cockpit.trafficLights) {
  const titleBar = el("titleBar");
  titleBar.prepend(el("railToggle"));
  layoutWrap.after(el("phoneButton"), el("settingsButton"));
  // First in the page, so Tab meets the band first, as the eye does.
  document.body.prepend(titleBar);
  // The page's zoom, for the room the lights need in window points.
  const syncZoom = (): void => document.documentElement.style.setProperty("--zoom", String(window.outerWidth / window.innerWidth));
  syncZoom();
  window.addEventListener("resize", syncZoom);
}
el("winMin").addEventListener("click", () => cockpit.windowControl("minimize"));
el("winMax").addEventListener("click", () => cockpit.windowControl("maximize"));
el("winClose").addEventListener("click", () => cockpit.windowControl("close"));
// The top bar's 칸 배치: a board of MAX_GRID_SIDE × MAX_GRID_SIDE cells under it, as Word picks a table's size. The
// block up to the cell pointed at (or reached with the arrows) is the grid; one that cannot be had says why below it.
const layoutCells: HTMLButtonElement[] = [];
for (let rows = 1; rows <= MAX_GRID_SIDE; rows++)
  for (let cols = 1; cols <= MAX_GRID_SIDE; cols++) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.tabIndex = -1;
    Object.assign(cell.dataset, { cols: String(cols), rows: String(rows) });
    layoutCells.push(cell);
  }
layoutBoard.append(...layoutCells);
const layoutCell = (cols: number, rows: number) => layoutCells[(rows - 1) * MAX_GRID_SIDE + cols - 1]!;
const sizeOf = (cell: HTMLElement) => ({ cols: Number(cell.dataset.cols), rows: Number(cell.dataset.rows) });
/** The block last painted, painted again when what can be picked changes. */
let layoutPainted: { cols: number; rows: number } | null = null;

/** Which blocks can be picked now, for a screen reader, and the painted one again. */
function markLayoutCells(): void {
  for (const cell of layoutCells) cell.setAttribute("aria-disabled", String(layoutBlocked(sizeOf(cell).cols, sizeOf(cell).rows) !== null));
  if (layoutPainted) paintLayout(layoutPainted.cols, layoutPainted.rows);
}

function paintLayout(cols: number, rows: number): void {
  layoutPainted = { cols, rows };
  const blocked = layoutBlocked(cols, rows);
  for (const cell of layoutCells) {
    const at = sizeOf(cell);
    cell.classList.toggle("on", at.cols <= cols && at.rows <= rows);
  }
  layoutBoard.classList.toggle("blocked", blocked !== null);
  layoutNote.textContent = blocked ?? t("pane.layoutSize", { cols, rows, n: cols * rows });
}

function openLayoutPicker(): void {
  // Only a grid picked here is shown as one (Workspace.isGrid); a lone pane is 1×1, a layout split by hand none.
  const grid = workspace.isGrid() || workspace.tree.kind === "leaf" ? gridOf(workspace.tree) : null;
  for (const cell of layoutCells) {
    const { cols, rows } = sizeOf(cell);
    cell.classList.remove("on");
    cell.classList.toggle("now", grid !== null && cols <= grid.cols && rows <= grid.rows);
    cell.setAttribute("aria-label", t("pane.layoutSize", { cols, rows, n: cols * rows }));
  }
  layoutPainted = null;
  markLayoutCells();
  layoutBoard.classList.remove("blocked");
  layoutNote.textContent = "";
  layoutPicker.setAttribute("aria-label", t("pane.layout"));
  layoutPicker.hidden = false;
  paneLayoutButton.setAttribute("aria-expanded", "true");
  // Focusing the current grid's cell paints it; with none the board waits for the pointer or an arrow.
  (grid ? layoutCell(grid.cols, grid.rows) : layoutPicker).focus();
}

function closeLayoutPicker(refocus: boolean): void {
  if (layoutPicker.hidden) return;
  layoutPicker.hidden = true;
  paneLayoutButton.setAttribute("aria-expanded", "false");
  if (refocus) paneLayoutButton.focus();
}

paneLayoutButton.append(lucideIcon("layoutGrid"));
paneLayoutButton.addEventListener("click", () => (layoutPicker.hidden ? openLayoutPicker() : closeLayoutPicker(true)));
for (const type of ["mouseover", "focusin"] as const) {
  layoutBoard.addEventListener(type, (event) => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>("#layoutBoard > button");
    if (cell) paintLayout(sizeOf(cell).cols, sizeOf(cell).rows);
  });
}
layoutBoard.addEventListener("click", (event) => {
  const cell = (event.target as HTMLElement).closest<HTMLElement>("#layoutBoard > button");
  if (!cell) return;
  const { cols, rows } = sizeOf(cell);
  if (layoutBlocked(cols, rows) !== null || !workspace.applyGrid(cols, rows)) return;
  // The picked layout is what shows: a pane zoomed over it lets go.
  workspace.zoomed = null;
  closeLayoutPicker(false);
  // Drawn with the focus where applyGrid left it (the list, the usage, the keyboard follow), then every terminal fitted.
  focusPane(workspace.focused, true);
  refitVisiblePanes();
});
layoutPicker.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    return closeLayoutPicker(true);
  }
  const step = ({ ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] } as Record<string, [number, number]>)[event.key];
  if (!step) return;
  event.preventDefault();
  const from = (document.activeElement as HTMLElement).closest<HTMLElement>("#layoutBoard > button");
  const to = (n: number, by: number) => Math.min(Math.max(n + by, 1), MAX_GRID_SIDE);
  (from ? layoutCell(to(sizeOf(from).cols, step[0]), to(sizeOf(from).rows, step[1])) : layoutCell(1, 1)).focus();
});
// A click outside or a Tab away closes it, as the chat's menu does.
layoutWrap.addEventListener("focusout", (event) => {
  if (!layoutWrap.contains(event.relatedTarget as Node | null)) closeLayoutPicker(false);
});
document.querySelector(".titleDrag")?.addEventListener("dblclick", () => cockpit.toggleMaximize());

const settingsButton = el<HTMLButtonElement>("settingsButton");
settingsButton.append(lucideIcon("settings"));
settingsButton.addEventListener("click", () => openSettings());
// Capture, on window: a focused terminal would otherwise take the key.
window.addEventListener("keydown", (event) => {
  // A waiting question stays on top; settings or a new tab would cover it.
  if ((event.ctrlKey || event.metaKey) && event.key === "," && !askDialog.open) {
    event.preventDefault();
    openSettings();
  }
}, true);
// Ctrl+` (Cmd+` too, where macOS leaves it to us): the focused pane's
// terminal. Stopped here, so a focused terminal does not also get the key.
window.addEventListener("keydown", (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.code !== "Backquote" || askDialog.open) return;
  event.preventDefault();
  event.stopPropagation();
  const project = workspace.focusedLeaf()?.project;
  if (project) openTerminal(project);
  else showToast(t("pane.terminalNoProject"), 4000);
}, true);

// A first start follows the OS; after that the saved choice wins.
applyCodeFont();
const savedTheme = localStorage.getItem("theme");
setThemeChoice(isThemeChoice(savedTheme) ? savedTheme : "system");

let currentLocale: Locale = "ko";

function useLocale(locale: Locale): void {
  setLocale(locale);
  currentLocale = locale;
  localStorage.setItem("locale", locale);
  // Main has its own copy of the dictionary: it words its own dialogs and
  // notifications, which would otherwise stay in the startup language.
  void cockpit.setLocale(locale);
  applyStaticText();
  renderRail();
  if (guideHost.hidden === false) void openGuide();
  if (mapHost.hidden === false) void refreshMap();
}

// The phone icon's menu opens the guide or the phone app's pairing, or checks the connection again; a pet
// imported from the settings window is put on, and its tab shows it ticked.
cockpit.onPowerAction((action, value) => {
  if (action === "allow") return value === "guide" ? showManualSsh() : refreshSettings();
  // A refused key's sudo fixes, for the person to finish in a terminal on this PC (ssh and sudo ask there).
  if (action === "terminal" && value) {
    remoteDialog.close();
    return void runInTerminal(localNodeId, value, undefined, "keyFix.typed");
  }
  if (action === "phone") {
    if (value === "guide") void openPhoneDialog();
    else if (value === "relay") void openRelayDialog();
    else void checkPhone();
    return;
  }
  if (action !== "pet") return;
  showPet(value === "on");
  refreshSettings();
});

function setChatView(on: boolean): void {
  localStorage.setItem("chatView", on ? "1" : "0");
  // Chosen now, out of beta: never offered again (only a "0" saved in beta is).
  localStorage.setItem("chatViewOffered", "1");
  renderPanes();
  // A chat kept from before it was turned off went unread meanwhile: read now, not at the next 2.5 s floor.
  if (on) for (const key of workspace.visibleSessions()) if (showsChat(key) && !chatDown(key)) void chatViews.get(key)?.refresh();
  // The terminals the chats covered show again: each session is told its pane's size, as after sleep, so one
  // that drew at another width while covered draws again (it took 크게 보기 and back before).
  if (!on) refitVisiblePanes();
  // Asked in the settings window, over the panes: once it closes, the focused pane's keys go to what it shows now.
  document.getElementById("settingsDialog")?.addEventListener("close", () => {
    if (terminalPanel.hidden === false) focusPane(workspace.focused);
  }, { once: true });
}

initSettings({
  t,
  useLocale: (id) => {
    if (isLocale(id)) useLocale(id);
  },
  locales,
  currentLocale: () => currentLocale,
  themeChoice: () => themeChoice,
  setThemeChoice,
  offTop: (agent, top) => offTop(agent, top).length,
  moveAllToTop,
  chatView: () => chatViewOn(localStorage.getItem("chatView")),
  setChatView,
  codeFont: () => ({ size: codeFontSize, family: codeFontFamily }),
  setCodeFont: (font) => {
    codeFontSize = fontSize(font.size);
    codeFontFamily = fontFamily(font.family);
    applyCodeFont();
  },
  startTour: () => void startTour(),
  showPet,
  restoreAlways: () => localStorage.getItem("restoreAlways") === "1",
  setRestoreAlways: (on) => localStorage.setItem("restoreAlways", on ? "1" : "0"),
  pcs: () => [...nodes].sort((a, b) => Number(b.kind === "local") - Number(a.kind === "local"))
    .map((node) => ({ id: node.id, label: machineLabel(node), kind: node.kind, windows: node.kind === "ssh" && node.windows === true, state: pcStateOf(node) })),
  runInTerminal: (nodeId, line, note) => void runInTerminal(nodeId, line, note),
  toast: (text) => showToast(text),
  remotes: () => nodes.flatMap((node) => {
    if (node.kind !== "ssh") return [];
    const reason = pcFailReason([...states].filter(([key]) => belongsToNode(key, node.id)).map(([, state]) => state), shares.get(node.id)?.outage);
    return [{ id: node.id, label: machineLabel(node), address: [node.destination, ...node.alternates ?? []].join(" → "), state: pcStateOf(node), windows: node.windows === true, ...(reason ? { reason: reasonText(reason) } : {}) }];
  }),
  reconnectPc: (id) => {
    const node = nodes.find((candidate) => candidate.id === id);
    if (node) reconnectPc(node);
  },
  renamePc: (id) => {
    const node = nodes.find((candidate) => candidate.id === id);
    if (node) openRenameDialog({ kind: "pc", node });
  },
  editAddress: (id) => {
    const node = nodes.find((candidate) => candidate.id === id);
    if (node) openRenameDialog({ kind: "address", node });
  },
  addPc: () => addDialog.showModal(),
  // With folders, main asks through removeRepos; a folderless PC is asked here.
  removePc: async (id) => {
    const node = nodes.find((candidate) => candidate.id === id);
    if (!node) return;
    if (node.repos.length === 0 && !await askHere(t("settings.remotes.removeAsk", { machine: machineLabel(node) }), t("settings.remotes.remove"))) return;
    await removeMachine(node);
  },
  openPetGuide,
  phone: () => phoneView,
  pairPhone: () => void openRelayDialog(),
  unpairPhone: () => void unpairPhone(),
  phoneSetupStep: () => (phoneView ? firstUnfinished(setupFacts(phoneView)) : "password"),
  phoneSetup: (what) => void phoneSetup(what),
  setupTwoFactor,
  setPhoneAllowed: (on) => void cockpit.setPhoneAllowed(on).then(paintPhone).catch(() => undefined),
});

const savedLocale = localStorage.getItem("locale");
useLocale(isLocale(savedLocale) ? savedLocale : isLocale(cockpit.firstLocale) ? cockpit.firstLocale : "ko");

// The chat view left beta on by default; one who turned it off then is asked until they answer, the choice still theirs.
// In the person's language, after the toasts a start can raise (relay, phone, token notice).
if (localStorage.getItem("chatView") === "0" && localStorage.getItem("chatViewOffered") !== "1") {
  setTimeout(() => {
    showToast(t("chat.offer"), 0, { label: t("chat.offerOn"), run: () => setChatView(true) },
      { label: t("common.close"), run: () => localStorage.setItem("chatViewOffered", "1") });
  }, 3000);
}

// --- plan usage ---------------------------------------------------------

/**
 * Claude Code, Codex and Antigravity plan usage in the window footer's left, shown only while some
 * session is open, and hideable to a single "usage" word with its switch.
 * Asked once a minute while shown; nothing is asked while no session is open.
 */
const usageBar = el<HTMLDivElement>("usageBar");
const usageText = el<HTMLSpanElement>("usageText");
const usageToggle = el<HTMLButtonElement>("usageToggle");
let usageShown = localStorage.getItem("usageHidden") !== "1";
/** What to draw: per running agent, its live 5-hour and 7-day windows. */
type UsageWindow = { usedPercent: number; resetsAt?: number };
/** `account`: one of Claude's accounts, when more than one has a reading; the row is then that account's alone. */
/** `unread`: an account set but with no reading yet -- its row says so, with no bars. */
type UsageRow = { agent: AgentKind; account?: string; unread?: true; windows: Array<{ label: string; window: UsageWindow }> };
let usageRows: UsageRow[] = [];
/** Claude's readings per account as last read, every account's (not only those with a row): the account picker's limits. */
let claudeByAccountSeen: Awaited<ReturnType<typeof cockpit.usage>>["claudeByAccount"];
/** The windows (5h, 7d) each agent's account was ever read with, by "agent:account": what its plan has. */
const windowsSeen: Record<string, string[]> = (() => {
  try {
    return JSON.parse(localStorage.getItem("usageWindowsSeen") ?? "{}") as Record<string, string[]>;
  } catch {
    return {};
  }
})();

function usageRowsFrom(usage: Awaited<ReturnType<typeof cockpit.usage>>): UsageRow[] {
  // A window whose reset time has passed has started over: shown as unused
  // until the agent records a new reading. Dropping it instead made the row
  // vanish at every reset and come back with the next Codex turn -- a flicker.
  const live = (w?: UsageWindow) =>
    w && w.resetsAt !== undefined && w.resetsAt * 1000 < Date.now() ? { usedPercent: 0 } : w;
  // Only the agents running right now: the Codex reading is the account's
  // last one on record, and showing it beside Claude-only sessions read as
  // if Codex were in use.
  const running = new Set(
    [...states].filter(([, state]) => state.kind === "ready").map(([key]) => sessionExecutors.get(key)),
  );
  const rows: UsageRow[] = [];
  // A window the reading lacks gets no bar: plans differ, and a weekly limit
  // alone is normal. Claude also leaves one out from its reset until its next
  // reply, so a bar can go for that long; no bar over a guess at what it reads.
  // A window read for this account before and left out now is unused (0%), as Claude leaves one out from its reset
  // until the next reply; one never read is a plan without it (a 7-day-only plan, Claude's or Codex's): no bar.
  const windowsOf = (data: NonNullable<typeof usage.claude>, key: string) => {
    const { windows, seen } = usageWindows(data, windowsSeen[key] ?? []);
    if (seen.length !== (windowsSeen[key]?.length ?? 0)) {
      windowsSeen[key] = seen;
      try { localStorage.setItem("usageWindowsSeen", JSON.stringify(windowsSeen)); } catch { /* kept for this run only */ }
    }
    return windows.map(({ label, window }) => ({ label, window: live(window) ?? { usedPercent: 0 } }));
  };
  for (const agent of usageLimitAgents) {
    if (!running.has(agent)) continue;
    // Claude: one row per account set in 설정 → AI 계정 (claudeReadings), so one removed from the list shows no more.
    const readings = agent === "claude" ? claudeReadings(usage, accountsByAgent.claude?.order ?? []) : usage[agent] ? [{ reading: usage[agent]! }] : [];
    for (const { account, reading } of readings) {
      const at = account === undefined ? {} : { account };
      if (!reading) {
        rows.push({ agent, ...at, unread: true, windows: [] });
        continue;
      }
      const windows = windowsOf(reading, `${agent}:${account ?? ""}`);
      if (windows.length > 0) rows.push({ agent, ...at, windows });
    }
  }
  return rows;
}

/**
 * Five cells for what is left of a window, the way a phone shows charge:
 * full is untouched, empty is spent. Green while over 40% is left, amber to
 * 20%, red under it. The exact share and the reset time are in the hover.
 */
function battery(agent: string, label: string, window: UsageWindow, seen: typeof batteriesSeen): HTMLElement {
  const left = Math.max(0, Math.min(100, 100 - window.usedPercent));
  const cells = Math.ceil(left / 20);
  const level = left > 40 ? "ok" : left > 20 ? "low" : "out";
  const item = document.createElement("span");
  item.className = "usageItem";
  const name = document.createElement("span");
  name.className = "usageWindow";
  name.textContent = label;
  const body = document.createElement("span");
  body.className = `battery ${level}`;
  const was = batteriesSeen.get(`${agent} ${label}`);
  seen.set(`${agent} ${label}`, { cells, level });
  const { gained, lost } = cellChanges(was?.cells, cells);
  // Cells are new elements each paint: each that changed goes from what it was. A battery just appearing has no was.
  const wasColour = was && `var(${{ ok: "--go", low: "--live", out: "--stop" }[was.level]})`;
  for (let i = 0; i < 5; i++) {
    const cell = document.createElement("i");
    if (i < cells) cell.className = "full";
    body.append(cell);
    if (gained.includes(i)) play(cell, [{ opacity: 0, transform: "scaleX(0)" }, { opacity: 1, transform: "none" }], MID);
    else if (lost.includes(i)) play(cell, [{ opacity: 1, background: wasColour! }, { opacity: 0, background: wasColour! }], MID);
    else if (i < cells && was && was.level !== level) play(cell, [{ background: wasColour!, offset: 0 }], MID);
  }
  item.append(name, body);
  const reset = window.resetsAt
    ? formatDate(window.resetsAt * 1000, { month: "short", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit" })
    : "";
  attachHover(item, () => t("usage.cell", { label, used: String(Math.round(window.usedPercent)), left: String(Math.round(left)), reset }));
  return item;
}

/** The cells each battery last showed. One gone from the bar is forgotten: coming back, it is a first appearance. */
let batteriesSeen = new Map<string, { cells: number; level: "ok" | "low" | "out" }>();

function paintUsage(): void {
  const seen: typeof batteriesSeen = new Map();
  const anyOpen = [...states.values()].some((state) => state.kind === "ready");
  usageBar.hidden = !anyOpen || usageRows.length === 0;
  usageText.replaceChildren();
  usageText.classList.toggle("off", !usageShown);
  if (!usageShown) usageText.textContent = t("usage.hidden");
  else {
    for (const row of usageRows) {
      const group = document.createElement("span");
      group.className = "usageGroup";
      const name = document.createElement("span");
      name.className = `usageAgent ${row.agent}`;
      name.textContent = row.account === undefined ? agents[row.agent].short : `${agents[row.agent].short} · ${accountLabel("claude", row.account)}`;
      // The account a running session is on now, marked; one at its limit says until when.
      if (row.account !== undefined) {
        const inUse = [...sessionAccounts.keys()].some((key) => { const on = accountOn(key); return on?.agent === "claude" && on.id === row.account; });
        group.classList.toggle("inUse", inUse);
        const until = accountsByAgent.claude?.spent?.[row.account];
        if (until && until > Date.now()) attachHover(name, () => t("accounts.spentUntil", { time: formatDate(until, { weekday: "short", hour: "numeric", minute: "2-digit" }) }));
      }
      const tag = row.account === undefined ? row.agent : `${row.agent}:${row.account}`;
      const bars = row.unread
        ? [Object.assign(document.createElement("span"), { className: "usageWindow", textContent: "–" })]
        : row.windows.map(({ label, window }) => battery(tag, label, window, seen));
      if (row.unread) attachHover(bars[0]!, () => t("usage.unread"));
      group.classList.toggle("unread", row.unread === true);
      group.append(name, ...bars);
      usageText.append(group);
    }
    // One line while they fit; one agent per line once they wrap.
    usageText.classList.remove("stacked");
    const tops = new Set([...usageText.children].map((group) => (group as HTMLElement).offsetTop));
    usageText.classList.toggle("stacked", tops.size > 1);
  }
  batteriesSeen = usageBar.hidden ? new Map() : seen;
  noteLimits();
  usageToggle.innerHTML = svg(usageShown ? '<path d="M4 6l4 4 4-4"/>' : '<path d="M4 10l4-4 4 4"/>');
  usageToggle.title = t(usageShown ? "usage.hide" : "usage.show");
}

/** Claude's and Codex's accounts (설정 → AI 계정), read at start and each time the settings close. */
const accountsByAgent: Partial<Record<AccountAgent, ClaudeAccounts>> = {};
let claudeAccounts: ClaudeAccounts | undefined;
/** 내 API 키's Claude tokens: their names, and when each went in (it lasts a year). */
let tokenKeys = new Map<string, { label: string; added: number }>();
const readClaudeAccounts = () => void Promise.all([Promise.all(ACCOUNT_AGENTS.map((agent) => cockpit.claudeAccounts(agent))), cockpit.llmList()]).then(([each, saved]) => {
  ACCOUNT_AGENTS.forEach((agent, at) => (accountsByAgent[agent] = each[at]));
  claudeAccounts = accountsByAgent.claude;
  // Claude's setup-tokens last a year; Cursor's API keys until revoked (no countdown).
  tokenKeys = new Map(saved.keys.filter((key) => key.platform === "claude" || key.platform === "cursor").map((key) => [key.id, { label: key.label, added: key.platform === "claude" ? key.added : Infinity }]));
  // Also the Anthropic keys bots run on (accountLabel), and the flow map's bot panel (keyAiLabel).
  llmSaved = saved;
  renderPanes();
}).catch(() => undefined);
readClaudeAccounts();
/** The account each folder's Claude or Codex runs on now, as main last started it; `direct`: a /login by hand since (its e-mail). */
const sessionAccounts = new Map<string, { agent: AccountAgent; id: string; direct?: string }>();
/** Folders on their way to the next Claude account: one move per limit hit. */
const accountMoves = new Set<string>();
/** The account picked by hand in a terminal's menu for its next move (moveToTop): now, or once its turn is over. */
const pickedAccounts = new Map<string, { agent: AccountAgent; id: string; unpin?: true }>();
/** The account a folder's AI is pinned to, picked by hand (main keeps it across restarts): its starts and "back" offers go there. */
const sessionPins = new Map<string, string>();
/** A session's pin, only while the AI it is on has it still in its order. */
function pinOfSession(key: string, agent: AccountAgent): string | undefined {
  const pin = sessionPins.get(key);
  return pin !== undefined && accountsByAgent[agent]?.order.includes(pin) ? pin : undefined;
}
/** An account's name: the one given, a token's key name, a key bot's Anthropic key name, else what kind it is. */
function accountLabel(agent: AccountAgent, id: string): string {
  const given = accountsByAgent[agent]?.names?.[id] ?? tokenKeys.get(id)?.label ?? llmSaved.keys.find((key) => key.id === id && key.platform === "anthropic")?.label;
  if (given) return given;
  return id === DEFAULT_LOGIN ? t("accounts.default") : isLoginAccount(id) ? t("accounts.login") : agents[agent].short;
}
/** " · 업무" after a session's AI, once its AI has more than one account to tell apart; " · 업무 → 개인" while a pick waits. */
function accountSuffix(key: string): string {
  // Through a move's restart too: the account it goes on with, set as soon as main gave it (moveToTop, nextClaudeAccount).
  const moving = states.get(key)?.kind === "connecting" && accountMoves.has(key) ? sessionAccounts.get(key) : undefined;
  const on = accountOn(key) ?? (moving && moving.agent === sessionExecutors.get(key) ? moving : undefined);
  // Logged in by hand to no account set up: said so, whatever the list holds.
  if (on?.direct !== undefined) return ` · ${t("accounts.direct")}${on.direct ? ` · ${on.direct}` : ""}`;
  if (!on || (accountsByAgent[on.agent]?.order.length ?? 0) <= 1) return "";
  const pick = pickedAccounts.get(key);
  const next = pick && pick.agent === on.agent && pick.id !== on.id && !pick.unpin ? ` → ${accountLabel(on.agent, pick.id)}` : "";
  return ` · ${accountLabel(on.agent, on.id)}${next}`;
}
/** The account a folder's AI is on, only while that AI is the one running there (a shell or another AI since: none). */
function accountOn(key: string): { agent: AccountAgent; id: string; direct?: string } | undefined {
  const on = sessionAccounts.get(key);
  return on && sessionExecutors.get(key) === on.agent && states.get(key)?.kind === "ready" ? on : undefined;
}
/** Tokens near their year's end, told once a day each. */
const tokenToldOn = new Map<string, string>();
cockpit.onSessionAccount((key, agent, id, direct, pin) => {
  const was = accountOn(key);
  if (pin === undefined) sessionPins.delete(key);
  else sessionPins.set(key, pin);
  sessionAccounts.set(key, { agent, id, ...(direct === undefined ? {} : { direct }) });
  // A /login by hand moved a running session: its limit line and note were the last account's.
  if (was && (was.id !== id || was.direct !== direct)) {
    const meta = sessionMeta.get(key);
    if (meta) sessionMeta.set(key, { ...meta, limited: false, trouble: undefined });
    movedAt.set(key, Date.now());
    accountsSpent.delete(key);
    limitLeft.delete(key);
    noteLimits();
  }
  // Started off its pin (it was at its limit): the pin is the account to be told of, once it is back (noteAccountsBack).
  if (pin !== undefined && pin !== id && direct === undefined && !limitLeft.has(key)) limitLeft.set(key, { agent, id: pin, marked: false });
  // Its "열린 세션 N개" button and note, if that tab is open.
  accountsChanged();
  const token = tokenKeys.get(id);
  const days = token ? tokenDaysLeft(token.added, Date.now()) : Infinity;
  const today = new Date().toDateString();
  if (days <= 30 && tokenToldOn.get(id) !== today) {
    tokenToldOn.set(id, today);
    showToast(t(days <= 0 ? "accounts.tokenEnded" : "accounts.tokenEnding", { account: accountLabel(agent, id), days: String(days) }), 8000);
  }
  renderPanes();
});
el<HTMLDialogElement>("settingsDialog").addEventListener("close", readClaudeAccounts);
/** Folders whose every Claude account has hit its limit: no more moves until the limit is gone, the note offers another AI. */
const accountsSpent = new Set<string>();
/** Accounts ("agent:id") last marked for a failed sign-in, not a limit (nextClaudeAccount): their mark says so. */
// ponytail: in memory; after an app restart such a mark (an hour) reads as a guessed limit.
const signInMarks = new Set<string>();

/** Claude or Codex at its limit (or signed out), on to the next account in the order, the same conversation going on there. */
/**
 * A move to another account has begun: the old screen's limit line is not the new account's (read afresh from its own
 * screen), and its note goes now. Kept, the note would fill the pane on its own while the session restarts.
 */
function leaveLimit(key: string): void {
  const meta = sessionMeta.get(key);
  if (meta) sessionMeta.set(key, { ...meta, limited: false, trouble: undefined });
  if (sessionNotes.get(key) === limitNoted.get(key)?.note) sessionNotes.delete(key);
  limitNoted.delete(key);
}

async function nextClaudeAccount(nodeId: string, repoId: string, why: "limit" | "auth" = "limit"): Promise<void> {
  const key = sessionKey(nodeId, repoId);
  if (accountMoves.has(key)) return;
  const executor = sessionExecutors.get(key);
  const agent: AccountAgent = isAccountAgent(executor) ? executor : "claude";
  const from = sessionAccounts.get(key);
  accountMoves.add(key);
  // Read before the restart: told to go on, an AI that had finished starts work nobody asked for. Not known, it is told.
  const cut = cockpit.turnCut(nodeId, repoId).catch(() => undefined);
  try {
    const moved = await cockpit.claudeSwitch(nodeId, repoId, why).catch(() => ({ none: true as const }));
    if (from?.agent === agent) {
      if (why === "auth") signInMarks.add(`${agent}:${from.id}`);
      else signInMarks.delete(`${agent}:${from.id}`);
    }
    readClaudeAccounts();
    if ("none" in moved) {
      accountsSpent.add(key);
      showToast(t("accounts.allSpent", { agent: agents[agent].short }), 6000);
      return noteLimits();
    }
    showToast(t("accounts.moved", { account: accountLabel(agent, moved.account) }), 6000);
    // Its tab says the new account at once, not only once the restart is through.
    sessionAccounts.set(key, { agent, id: moved.account });
    if (from?.agent === agent) limitLeft.set(key, { agent, id: from.id, marked: false });
    leaveLimit(key);
    renderPanes();
    movedAt.set(key, Date.now());
    // Read again once ownScreenLine gives in: a quiet screen brings no capture of its own.
    setTimeout(() => capturePreview(key), 30_500);
    await restartPaneSession(nodeId, repoId, { executor: agent, resume: true, ...((await cut) === false ? {} : { firstPrompt: t("accounts.goOn") }) });
  } finally {
    accountMoves.delete(key);
    renderPanes();
  }
}

/** Folders to move to the top account once their AI's turn is over (설정 > AI 계정): moved then, never mid-task. */
const topMoves = new Set<string>();
let topMoveTimer: ReturnType<typeof setInterval> | undefined;

/** Open sessions of `agent` on another account than `top`. */
function offTop(agent: AccountAgent, top: string): string[] {
  // Not a bot's: moving it would restart the folder's own session in its place.
  return [...sessionAccounts].filter(([key, on]) => on.agent === agent && on.id !== top && accountOn(key) !== undefined && findByKey(key)?.bot === undefined).map(([key]) => key);
}

/** The pane a session's tab is in. */
const leafOfSession = (key: string) => workspace.leaves().find((leaf) => leaf.tabs.some((tab) => tab.kind === "session" && tab.key === key));

/** A terminal's right-click menu under copy and paste: what the pane's header and the folder's menu offer, as they apply here. */
function terminalMenuMore(key: string): TerminalMenuMore {
  const found = findByKey(key);
  // The folder's own session: a bot keeps its AI, and a worktree adds none of its own.
  const own = found !== undefined && found.bot === undefined;
  const leaf = leafOfSession(key);
  return {
    otherAi: own && isAgentKind(sessionExecutors.get(key) ?? "shell"),
    accounts: accountChoices(key),
    ...(unpinnable(key) ? { unpin: t("accounts.unpin") } : {}),
    terminal: found !== undefined && !found.terminal,
    lapse: found !== undefined && found.bot === undefined,
    ...(leaf && workspace.leaves().length > 1 ? { zoom: leaf.id === workspace.zoomed ? "unzoom" as const : "zoom" as const } : {}),
    worktree: own && found.repo.worktree === undefined,
  };
}

/** The accounts a session's AI can be moved onto, its own marked, each with what is left of it: none while there is only one. */
function accountChoices(key: string): Array<{ id: string; label: string; name: string; detail: string; on: boolean }> | undefined {
  // A bot keeps its AI's account: a move restarts the folder's own session, not the bot's.
  if (findByKey(key)?.bot !== undefined) return undefined;
  const on = accountOn(key);
  const order = on ? accountsByAgent[on.agent]?.order ?? [] : [];
  const pin = on ? pinOfSession(key, on.agent) : undefined;
  return on && order.length > 1 ? order.map((id) => {
    const name = accountLabel(on.agent, id);
    const detail = [id === pin ? t("accounts.pinned") : "", accountHint(on.agent, id)].filter(Boolean).join(" · ");
    return { id, label: detail ? `${name} · ${detail}` : name, name, detail, on: id === on.id };
  }) : undefined;
}

/** "5h 92% (15:00 초기화) · 7d 30%" from an account's own last reading, or "한도 · 15:00 풀림" while it is marked at its limit. */
function accountHint(agent: AccountAgent, id: string): string {
  const when = (at: number) => formatDate(at, { weekday: "short", hour: "numeric", minute: "2-digit" });
  // Claude's rows are each account's own (claudeReadings); another AI's one row is no account's in particular.
  const row = usageRows.find((each) => each.agent === agent && each.account === id);
  // A mark no reading of its own backs (limitUntil's five hours) says it is a guess; another AI's one row is the reading its mark was set by.
  const own = agent === "claude" ? row : usageRows.find((each) => each.agent === agent);
  const mark = limitMark(accountsByAgent[agent]?.spent?.[id], (own?.windows ?? []).map(({ window }) => window), Date.now());
  if (mark && signInMarks.has(`${agent}:${id}`)) return t("accounts.signedOut", { agent: agents[agent].short, account: accountLabel(agent, id) });
  if (mark) return t(mark.guessed ? "accounts.spentGuess" : "accounts.spentUntil", { time: when(mark.until) });
  // Full by its own reading, with no mark (main skips it all the same): at its limit until that window resets.
  const full = agent === "claude" ? fullUntil(readingsSince(claudeByAccountSeen, accountsByAgent.claude?.back)?.[id], Date.now()) : undefined;
  if (full) return t("accounts.spentUntil", { time: when(full) });
  return (row?.windows ?? []).map(({ label, window }) => `${label} ${Math.round(window.usedPercent)}%`
    + (window.usedPercent >= 80 && window.resetsAt ? ` (${t("limit.reset", { time: when(window.resetsAt * 1000) })})` : "")).join(" · ");
}

/** Whether a session's account is pinned (picked by hand), so its menu offers the way back to the default order. */
function unpinnable(key: string): boolean {
  const on = accountOn(key);
  return findByKey(key)?.bot === undefined && on !== undefined && (accountsByAgent[on.agent]?.order.length ?? 0) > 1 && pinOfSession(key, on.agent) !== undefined;
}

/** Back to the default order: the pin let go, the AI moved to the first account not at its limit (now, or once its turn is over). */
function unpinAccount(key: string, background = false): void {
  const on = accountOn(key);
  if (!on || !unpinnable(key)) return void renderPanes();
  pickedAccounts.set(key, { agent: on.agent, id: on.id, unpin: true });
  if (sessionStatus(states.get(key), activityOf(key)) !== "working") return void moveToTop(key, background);
  topMoves.add(key);
  watchTopMoves();
  renderPanes();
}

/** `background`: picked on the phone, so the keys of whoever is at the PC stay where they are. */
function switchAccount(key: string, id: string, background = false): void {
  if (findByKey(key)?.bot !== undefined) return;
  const on = accountOn(key);
  // Picking the one it is on takes back a pick still waiting for the turn to end.
  pickedAccounts.delete(key);
  if (!on) return void renderPanes();
  if (on.id === id) {
    // Picking the account it is on pins it: no move, no restart (main answers none); already pinned: nothing.
    if (pinOfSession(key, on.agent) === id) return void renderPanes();
    pickedAccounts.set(key, { agent: on.agent, id });
    return void moveToTop(key, background);
  }
  pickedAccounts.set(key, { agent: on.agent, id });
  if (sessionStatus(states.get(key), activityOf(key)) !== "working") return void moveToTop(key, background);
  topMoves.add(key);
  watchTopMoves();
  // Its tab shows the pick waiting ("개인 → 회사") until the turn is over.
  renderPanes();
  showToast(t("accounts.switchLater", { account: accountLabel(on.agent, id) }), 5000);
}

/** The limit note's 다른 계정으로…: every account of the session's AI with how it stands; the one picked is moved to, its mark taken off. */
async function pickAccount(key: string): Promise<void> {
  const choices = accountChoices(key);
  // Under the accounts, the way back to the default order while one is pinned. "=" starts no account id.
  const id = choices ? await cockpit.popupMenu([...choices.map((one) => ({ id: one.id, label: `${one.on ? "✓ " : ""}${one.label}` })),
    ...(unpinnable(key) ? ["-" as const, { id: "=unpin", label: t("accounts.unpin") }] : [])]) : undefined;
  if (id === "=unpin") unpinAccount(key);
  else if (id !== undefined) switchAccount(key, id);
}

/** One folder's AI onto the top account (or the one picked by hand), its conversation going on; nothing typed to it, as it was not working. */
async function moveToTop(key: string, background = false): Promise<void> {
  const found = findByKey(key);
  const executor = sessionExecutors.get(key);
  if (accountMoves.has(key) && found && isAccountAgent(executor)) {
    topMoves.add(key);
    return watchTopMoves();
  }
  // A pick holds for this move only, and only for the AI it was made on. Let go once main has answered, so the tab
  // shows it ("개인 → 회사") until then; a newer pick made meanwhile stays.
  const pick = pickedAccounts.get(key);
  const done = () => void (pickedAccounts.get(key) === pick && pickedAccounts.delete(key));
  if (!found || !isAccountAgent(executor)) return done();
  const mine = pick?.agent === executor ? pick : undefined;
  const picked = mine?.unpin ? undefined : mine?.id;
  accountMoves.add(key);
  try {
    const moved = await cockpit.accountTop(found.node.id, found.repo.id, mine?.unpin ? { unpin: true } : picked).catch(() => ({ none: true as const }));
    done();
    // main pinned (or let go of) what was picked, moved or not.
    if (mine?.unpin) sessionPins.delete(key);
    else if (picked !== undefined) sessionPins.set(key, picked);
    if ("none" in moved) return void renderPanes();
    // Its tab says the new account at once, not only once the restart is through.
    sessionAccounts.set(key, { agent: executor, id: moved.account });
    limitLeft.delete(key);
    leaveLimit(key);
    renderPanes();
    if (picked !== undefined) void readClaudeAccounts();
    showToast(picked !== undefined
      ? t("accounts.moved", { account: accountLabel(executor, moved.account) })
      : sessionPins.get(key) === moved.account ? t("accounts.movedPin", { folder: found.repo.label, account: accountLabel(executor, moved.account) })
      : t("accounts.movedTop", { folder: found.repo.label, account: accountLabel(executor, moved.account) }), 5000);
    movedAt.set(key, Date.now());
    // Read again once ownScreenLine gives in: a quiet screen brings no capture of its own.
    setTimeout(() => capturePreview(key), 30_500);
    await restartPaneSession(found.node.id, found.repo.id, { executor, resume: true, background });
  } finally {
    accountMoves.delete(key);
    renderPanes();
  }
}

/** Every open session of `agent` not on `top` moved there: now if it is not working, else once its turn is over. */
function moveAllToTop(agent: AccountAgent, top: string): { now: number; later: number } {
  return moveEachToTop(offTop(agent, top));
}
function moveEachToTop(keys: string[]): { now: number; later: number } {
  let later = 0;
  for (const key of keys) {
    // Settings' move is to the top: a pick still waiting is taken back.
    pickedAccounts.delete(key);
    if (sessionStatus(states.get(key), activityOf(key)) === "working") {
      topMoves.add(key);
      later++;
    } else void moveToTop(key);
  }
  watchTopMoves();
  return { now: keys.length - later, later };
}

/** Every 2 s while some wait: each one no longer working (nor mid-move) is moved, but not over a question or words being written there (the restart would lose them), nor taking the keys. */
function watchTopMoves(): void {
  if (topMoves.size === 0 || topMoveTimer !== undefined) return;
  topMoveTimer = setInterval(() => {
    for (const key of topMoves) {
      if (states.get(key)?.kind !== "ready") {
        topMoves.delete(key);
        pickedAccounts.delete(key);
      }
      else if (!accountMoves.has(key) && sessionStatus(states.get(key), activityOf(key)) !== "working" && !menuOnScreen(key) && !sessionCard(key) && !unsentHere(key)) {
        topMoves.delete(key);
        void moveToTop(key, true);
      }
    }
    if (topMoves.size === 0) {
      clearInterval(topMoveTimer);
      topMoveTimer = undefined;
    }
  }, 2000);
}

/** Folders told their AI's limit is nearly spent or hit: the note, and the reset it told of. */
const limitNoted = new Map<string, { note: NonNullable<ReturnType<typeof sessionNotes.get>>; resetsAt?: number; hit: boolean }>();
/** Closed by hand: not told again before that reset. */
const limitClosed = new Map<string, number | undefined>();
/** Folders told an account above theirs in the order is back from its limit: the note up. */
const backNoted = new Map<string, NonNullable<ReturnType<typeof sessionNotes.get>>>();
/**
 * Folders a limit moved off an account (nextClaudeAccount), and whether its mark has been seen yet (`marked`): told
 * it is back once the mark is gone, kept here as main drops a mark past its end. Any other move, or 닫기, forgets it.
 */
const limitLeft = new Map<string, { agent: AccountAgent; id: string; marked: boolean }>();

/**
 * A line over each running folder whose AI has 5% or less of a window left,
 * offering another AI to carry on (the picker's AI 모델 변경 with this
 * conversation's summary). At 95 (5h) or 97 (7d), not 100: Claude records no reading once
 * it stops answering, so the last one seen may never reach 100.
 */
function noteLimits(): void {
  let changed = false;
  for (const [key, state] of states) {
    const agent = sessionExecutors.get(key);
    const found = findByKey(key);
    const running = state.kind === "ready" && found !== undefined && isAgentKind(agent);
    // The reading of the account this session runs on, when each account has its own row.
    const on = accountOn(key);
    // A bot on an API key is billed to the key: the subscription's limits and moves are not its own.
    const onKey = botsByKey.get(key)?.model !== undefined;
    // A login by hand to no account set up has no reading of its own (main counts it for none).
    const spent = running && !onKey && on?.direct === undefined
      ? usageRows.find((row) => row.agent === agent && (row.account === undefined || row.account === (on?.id ?? DEFAULT_LOGIN)))?.windows.find(({ label, window }) => window.usedPercent >= (label === "7d" ? 97 : 95))?.window
      : undefined;
    const trouble = running ? sessionMeta.get(key)?.trouble : undefined;
    // The agent's own words on its screen (limitOnScreen): hit, whatever the last reading said. A sign-in gone is
    // treated the same: only another account goes on from there.
    const hit = running && !onKey && (sessionMeta.get(key)?.limited === true || trouble === "auth");
    const resetsAt = spent?.resetsAt;
    // Only while the note up is this one: a reconnect clears notes, another can take its place.
    const mine = limitNoted.get(key);
    const ours = mine !== undefined && sessionNotes.get(key) === mine.note;
    if (mine && !ours) limitNoted.delete(key);
    // Not while the lines that set it are only kept out after a drop (staleLines): moving on again would ping-pong.
    if (!hit && !staleLines.has(key)) accountsSpent.delete(key);
    // The plan has no access to the model asked for: said once, with the way to pick another.
    if (trouble === "model" && found && !sessionNotes.has(key)) {
      sessionNotes.set(key, { text: t("accounts.modelBarred"), actions: [[t("common.close"), () => {
        sessionNotes.delete(key);
        renderPanes();
      }]] });
      changed = true;
    }
    if ((!spent && !hit) || !found || (limitClosed.has(key) && limitClosed.get(key) === resetsAt)) {
      if (ours) {
        limitNoted.delete(key);
        sessionNotes.delete(key);
        changed = true;
      }
      continue;
    }
    // Another note (an install, a reconnect) says something more pressing; one that an account is back (noteAccountsBack) does not.
    const other = sessionNotes.has(key) && sessionNotes.get(key) !== backNoted.get(key);
    if ((!ours && other) || (ours && mine.resetsAt === resetsAt && mine.hit === hit)) continue;
    const { node, repo } = found;
    // Another account of this AI to go on with: moved by itself when set to, else offered first in the note.
    const mine2 = isAccountAgent(agent) ? accountsByAgent[agent] : undefined;
    const another = (mine2?.order.length ?? 0) > 1 && !accountsSpent.has(key);
    const why = trouble === "auth" ? "auth" : "limit";
    if (hit && another && mine2?.auto) {
      void nextClaudeAccount(node.id, repo.id, why);
      continue;
    }
    const short = agents[agent as AgentKind].short;
    const reset = resetsAt ? ` · ${t("limit.reset", { time: formatDate(resetsAt * 1000, { weekday: "short", hour: "numeric", minute: "2-digit" }) })}` : "";
    const note: NonNullable<ReturnType<typeof sessionNotes.get>> = {
      text: trouble === "auth" ? t("accounts.signedOut", { agent: short, account: accountLabel(agent as AccountAgent, on?.id ?? DEFAULT_LOGIN) })
        : `${spent ? t("limit.near", { agent: short, used: Math.round(spent.usedPercent) }) : t("limit.hit", { agent: short })}${reset}`,
      actions: [
        ...(another ? [[t("accounts.next", { agent: short }), () => void nextClaudeAccount(node.id, repo.id, why)] as [string, () => void]] : []),
        // Any account of its, a marked one too: a mark may be only a guess, and the operator may know it is back.
        ...(accountChoices(key) ? [[t("accounts.pick"), () => void pickAccount(key)] as [string, () => void]] : []),
        // Switching restarts the folder's own session; a bot keeps its AI, so it only gets the note.
        ...(found.bot === undefined ? [[t("limit.switch"), () => void addAgentInWorktree(node.id, repo.id, "change")] as [string, () => void]] : []),
        [t("common.close"), () => {
          limitClosed.set(key, resetsAt);
          noteLimits();
        }],
      ],
    };
    sessionNotes.set(key, note);
    limitNoted.set(key, { note, resetsAt, hit });
    changed = true;
  }
  if (noteAccountsBack()) changed = true;
  if (changed) renderPanes();
}

/**
 * A line over each session that a limit moved down the order, once the account at the top it can have is back: the way
 * back offered, never taken by itself (the operator picks when). Not for one put there by hand after that limit ended.
 */
function noteAccountsBack(): boolean {
  let changed = false;
  const now = Date.now();
  for (const key of new Set([...sessionAccounts.keys(), ...backNoted.keys()])) {
    const on = findByKey(key)?.bot === undefined ? accountOn(key) : undefined;
    const accounts = on ? accountsByAgent[on.agent] : undefined;
    const left = limitLeft.get(key);
    // A pinned session goes back to its pin, never to the top of the order; none to tell once it is on it.
    const pin = on ? pinOfSession(key, on.agent) : undefined;
    const target = pin ?? left?.id;
    const where = on && accounts && left?.agent === on.agent && target !== undefined ? accountBack(accounts.order, accounts.spent, target, on.id, now, pin !== undefined, on.agent === "claude" ? fullUntil(readingsSince(claudeByAccountSeen, accountsByAgent.claude?.back)?.[target], now) : undefined) : undefined;
    // Nothing to tell of any more: forgotten. A mark not yet read back (the read after the move is under way) waits.
    if (left && on && where === undefined) limitLeft.delete(key);
    if (left && where === "waiting") left.marked = true;
    const back = where === "back" && left!.marked;
    const note = backNoted.get(key);
    const shown = note !== undefined && sessionNotes.get(key) === note;
    if (!back || !shown) backNoted.delete(key);
    if (!back) {
      if (shown) {
        sessionNotes.delete(key);
        changed = true;
      }
      continue;
    }
    // Another note (a limit, an install, a reconnect) says something more pressing.
    if (shown || sessionNotes.has(key)) continue;
    const account = accountLabel(on!.agent, target!);
    const told: NonNullable<ReturnType<typeof sessionNotes.get>> = {
      text: t("accounts.back", { account }),
      actions: [
        // Every session told of it goes back: now, or once its turn is over.
        [t("accounts.moveBack", { account }), () => {
          const keys = [...backNoted.keys()].filter((each) => sessionAccounts.get(each)?.agent === on!.agent);
          for (const each of keys) {
            sessionNotes.delete(each);
            backNoted.delete(each);
            // Its move is under way (now, or after its turn): not offered again meanwhile.
            limitLeft.delete(each);
          }
          const { later } = moveEachToTop(keys);
          if (later > 0) showToast(t("accounts.moveLater", { n: String(later) }), 5000);
          renderPanes();
        }],
        [t("common.close"), () => {
          limitLeft.delete(key);
          noteLimits();
        }],
      ],
    };
    sessionNotes.set(key, told);
    backNoted.set(key, told);
    changed = true;
  }
  return changed;
}

async function refreshUsage(): Promise<void> {
  if (![...states.values()].some((state) => state.kind === "ready")) {
    paintUsage();
    return;
  }
  const usage = await cockpit.usage();
  claudeByAccountSeen = usage.claudeByAccount;
  usageRows = usageRowsFrom(usage);
  paintUsage();
}

usageToggle.addEventListener("click", () => {
  usageShown = !usageShown;
  localStorage.setItem("usageHidden", usageShown ? "0" : "1");
  paintUsage();
});
// A safety net: reads come as they happen (this PC's status line saving, a turn ending, a session looked at).
setInterval(() => void refreshUsage(), 60_000);
cockpit.onUsage((usage) => {
  claudeByAccountSeen = usage.claudeByAccount;
  usageRows = usageRowsFrom(usage);
  paintUsage();
});
/** The PC a session runs on, read again (main keeps it to once per 10 s a PC). */
function refreshUsageOf(key: string | null | undefined): void {
  const found = key ? findByKey(key) : undefined;
  if (found) void cockpit.usage(found.node.id);
}

// --- produck -------------------------------------------------------------

// Off until asked for: a duck on the desktop is not something to spring on
// anyone. The switch is in the settings window.
let petShown = localStorage.getItem("petShown") === "1";
let petKey: string | undefined;
let petSent: string | undefined;
let delegatedAt = -Infinity;
let delegationCount: number | undefined;

/** Works out the duck's mood and hands it to its window, when it changed. */
function paintPet(): void {
  if (!petShown) return;
  const sessions: PetSession[] = [...states].flatMap(([key, state]) =>
    findByKey(key) ? [{ key, state: state.kind, activity: activityOf(key), failedAt: failedAt.get(key) }] : []);
  const { mood, key } = petMood(sessions, Date.now(), delegatedAt);
  petKey = key;
  const found = key ? findByKey(key) : undefined;
  const label = `${found ? `${machineLabel(found.node)} · ${found.repo.label} — ` : ""}${t(`pet.mood.${mood}`)}
${t("pet.hint")}`;
  if (`${mood}${label}` === petSent) return;
  petSent = `${mood}${label}`;
  cockpit.petMood(mood, label);
}

function showPet(on: boolean): void {
  petShown = on;
  localStorage.setItem("petShown", petShown ? "1" : "0");
  petSent = undefined;
  cockpit.petShow(petShown);
  paintPet();
}
cockpit.onPetClicked(() => {
  const found = petKey ? findByKey(petKey) : undefined;
  if (found) void activate(found.node.id, found.repo.id, found.terminal, found.bot);
});
if (petShown) cockpit.petShow(true);

/** This session has just finished or turned to the operator. Told outside the window only: inside it, the dot and the duck say it. */
function turnEnded(key: string): void {
  const found = findByKey(key);
  // Only a menu waiting on the operator rings: the owner's call.
  if (found && activityOf(key).waiting && !document.hasFocus() && states.get(key)?.kind === "ready") {
    const note = new Notification(`${machineLabel(found.node)} · ${found.repo.label}`, { body: t("rail.waiting") });
    note.onclick = () => {
      cockpit.toFront();
      void activate(found.node.id, found.repo.id, found.terminal, found.bot);
    };
  }
  justEnded.add(key);
  renderRail();
  justEnded.delete(key);
  updateWorkflowBadge();
  void lapseEnded(key);
}

/** Work went quiet: what it means comes from the session's record, and the page does not wait for it. A plain terminal has no record. */
async function askTurnEnd(key: string, activity: Activity): Promise<void> {
  const asked = activity.lastOutput;
  const found = findByKey(key);
  const ready = () => states.get(key)?.kind === "ready";
  const end: TurnEnd = !found || found.terminal || !ready()
    ? "unknown"
    : await cockpit.sessionTurn(found.node.id, found.repo.id, Date.now() - activity.workSince, found.bot).catch((): TurnEnd => "unknown");
  // A session that dropped ended no turn: read as asking, it would ring once it reconnects.
  // Nor does a shell's output once the AI has gone.
  if (onTurnEnd(activity, ready() && !activity.agentGone ? end : "quiet", asked, Date.now())) turnEnded(key);
}

/** A session with a tab open: the footer's × closes tabs, so a session only the rail holds has none. */
const openTab = (key: string) => workspace.leaves().some((leaf) => leaf.tabs.some((tab) => tab.kind === "session" && tab.key === key));

const footerSessions = () => [...states.keys()].filter(sessionRunning).flatMap((key) => {
  const found = findByKey(key);
  // A PC's home shell has no folder: its key is the PC's id.
  const home = found ? undefined : nodes.find((node) => node.id === key);
  if (home) return [{ key, name: `${machineLabel(home)} · ${t("session.shell")}`, status: sessionStatus(states.get(key), activityOf(key)), finished: activityOf(key).finished, closable: openTab(key) }];
  return found ? [{ key, name: `${machineLabel(found.node)} · ${found.repo.label}${found.bot !== undefined ? ` · ${botTabName(botsByKey.get(key)?.name ?? found.bot)}` : found.terminal ? ` · ${t("session.shell")}` : ""}`, status: sessionStatus(states.get(key), activityOf(key)), finished: activityOf(key).finished, closable: openTab(key) }] : [];
});

const footer = mountFooter(el("footerRight"), {
  pcs: () => nodes.map((node) => { const state = pcStateOf(node); const local = node.kind === "local"; return { id: node.id, label: machineLabel(node), state, local, canConnect: !local && state !== "live" && state !== "connecting" }; }),
  connect: (nodeId) => { const node = nodes.find((each) => each.id === nodeId); if (node) reconnectPc(node); },
  reveal: (nodeId) => rail.querySelector(`[data-place="${CSS.escape(`pc:${nodeId}`)}"]`)?.scrollIntoView({ block: "nearest" }),
  sessions: footerSessions,
  focusSession: (key) => {
    const found = findByKey(key);
    if (found) void activate(found.node.id, found.repo.id, found.terminal, found.bot);
    else if (nodes.some((node) => node.id === key)) void activate(key, null);
  },
  closeSession: (key) => {
    for (const leaf of workspace.leaves()) {
      const at = leaf.tabs.findIndex((tab) => tab.kind === "session" && tab.key === key);
      if (at >= 0) return void closeTab(leaf, at);
    }
  },
  working: () => [...states.keys()].some((key) => sessionStatus(states.get(key), activityOf(key)) === "working"),
  pcResources: (nodeId) => cockpit.pcResources(nodeId),
  appMetrics: () => cockpit.appMetrics(),
  keepAwake: () => cockpit.keepAwake(),
  setKeepAwake: (mode, busy) => cockpit.setKeepAwake(mode, busy),
  lidAwake: () => cockpit.lidAwake(),
  setLidAwake: (on) => cockpit.setLidAwake(on),
});

// The search window: Ctrl+Shift+P (Cmd+P on a Mac) or the search in the title bar.
const paletteDeps: PaletteDeps = {
  items: () => [
    ...nodes.flatMap((node) => node.repos.map((repo) => ({ kind: "project" as const, nodeId: node.id, repoId: repo.id, title: repo.label, sub: machineLabel(node) }))),
    ...footerSessions().map((session) => ({ kind: "session" as const, key: session.key, title: session.name, sub: "" })),
    ...[...botsByKey].map(([key, bot]) => {
      const node = nodes.find((each) => each.id === bot.nodeId);
      return { kind: "bot" as const, botId: key, title: bot.name, sub: `${node ? machineLabel(node) : ""} · ${node?.repos.find((repo) => repo.id === bot.repoId)?.label ?? ""}` };
    }),
  ],
  folders: () => nodes.filter((node) => node.kind === "local" || pcStateOf(node) === "live").flatMap((node) => node.repos.map((repo) => ({ nodeId: node.id, repoId: repo.id }))),
  pastConversations: (nodeId, repoId) => cockpit.pastConversations(nodeId, repoId),
  searchPast: (nodeId, repoId, query, run) => cockpit.searchPast(nodeId, repoId, query, run),
  searchPastStop: () => cockpit.searchPastStop(),
  pastSub: (nodeId, repoId, past) => `${agents[past.agent].short} · ${nodes.find((node) => node.id === nodeId)?.repos.find((repo) => repo.id === repoId)?.label ?? ""} · ${formatDate(past.at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`,
  open: {
    project: (item) => void activate(item.nodeId, item.repoId),
    session: (item) => { const found = findByKey(item.key); void (found ? activate(found.node.id, found.repo.id, found.terminal, found.bot) : activate(item.key, null)); },
    bot: (item) => { const bot = botsByKey.get(item.botId); if (bot) goToBot(bot); },
    past: (item) => resumePast(item.nodeId, item.repoId, item.past),
    address: (item) => void openWebTab(workspace.focusedLeaf()?.project ?? localNodeId, item.url),
  },
};
// The title bar's search, a button that looks like a field: it opens the search window.
el<HTMLButtonElement>("titleSearch").addEventListener("click", () => openPalette(paletteDeps));
// A closing dialog hands focus back to the button that opened it, and after an Esc Chromium paints that as keyboard
// focus. A button last pressed with the mouse is let go instead, so it isn't left lit; a Tab outside a dialog
// means the keyboard is driving again.
let pressedButton: Element | null = null;
document.addEventListener("pointerdown", (event) => {
  if (!(event.target as Element).closest("dialog")) pressedButton = (event.target as Element).closest("button");
}, true);
document.addEventListener("keydown", (event) => {
  if (event.key === "Tab" && !document.querySelector("dialog[open]")) pressedButton = null;
}, true);
document.addEventListener("close", () => {
  if (pressedButton && document.activeElement === pressedButton) (pressedButton as HTMLElement).blur();
}, true);
// Capture, on window, like Ctrl+Shift+M: a focused terminal would otherwise take it. Ctrl+Shift+F stays the terminal's find.
window.addEventListener("keydown", (event) => {
  const mac = navigator.platform.startsWith("Mac");
  const hit = event.code === "KeyP" && !event.altKey && (mac ? event.metaKey && !event.ctrlKey && !event.shiftKey : event.ctrlKey && event.shiftKey && !event.metaKey);
  if (!hit || document.querySelector("dialog[open]")) return;
  event.preventDefault(); // Cmd+P is print
  event.stopPropagation();
  openPalette(paletteDeps);
}, true);

setInterval(() => {
  const now = Date.now();
  for (const [key, activity] of activities) if (onTick(activity, now)) void askTurnEnd(key, activity);
  paintPet();
  sendPhoneSnapshot();
  workflowMap.refresh();
  paintLamps();
  if (activeView === "bots") botsTick();
  // The bot page's chat comes and goes with its route and view, which renderPanes does not see: told within a second.
  sendHookViews();
  footer.tick();
  wakeWebTabs();
}, 1000);

// --- phone ----------------------------------------------------------------

/**
 * The sessions as the rail shows them, for main: its waiting push and the
 * phone's list both read this. Sent only when something in it changed.
 */
let phoneSent = "";
/** forPhone's reading of each cached workflow result, made once per result: a snapshot runs every tick. */
const toldOf = new WeakMap<object, ReturnType<typeof forPhone>>();
/** The window's sessions with where they sit, their last steps and (for the phone) their summaries: the phone's list and the work map's leaves. */
function snapshotSessions(told = true): PhoneSession[] {
  const panes = new Map<string, NonNullable<PhoneSession["pane"]>>();
  workspace.leaves().forEach((leaf, at) => {
    const sessions = leaf.tabs.filter((tab): tab is Extract<PaneTab, { kind: "session" }> => tab.kind === "session");
    sessions.forEach((tab, place) => panes.set(tab.key, { n: at + 1, tab: place, shown: shownTab(leaf) === tab }));
  });
  return [...states].flatMap(([key, state]): PhoneSession[] => {
    const found = findByKey(key);
    if (!found) return [];
    const activity = activityOf(key);
    const status = sessionStatus(state, activity);
    const turn = turnMark(state, activity);
    const meta = sessionMeta.get(key);
    const preview = meta?.preview;
    const pane = panes.get(key);
    // From the workflow reads already cached (the workflow map's); none are made for this.
    const cached = workflowFetches.get(key)?.result;
    const steps = cached?.ok === true ? stepsOf(cached.workflow.events) : [];
    let summary = told && cached?.ok === true ? toldOf.get(cached) : undefined;
    if (told && cached?.ok === true && !summary) toldOf.set(cached, (summary = forPhone(cached.workflow)));
    const original = found.repo.worktree && found.node.repos.find((repo) => repo.id === found.repo.worktree!.of);
    return [{
      ...(original ? { worktreeOf: original.label, worktree: found.repo.label } : {}),
      key, nodeId: found.node.id, repoId: found.repo.id, terminal: found.terminal, ...(found.bot !== undefined ? { bot: found.bot } : {}),
      pc: machineLabel(found.node), folder: found.repo.label, ...(status === "shellOnly" ? { mood: "done" as const, agentGone: true } : { mood: status }), ...(status === "done" && !activity.finished ? { fresh: true as const } : {}), ...(turn ? { turn } : {}), ...(preview === undefined ? {} : { preview }), ...(pane ? { pane } : {}),
      ...(status === "waiting" && meta?.asks ? { asks: meta.asks } : {}), ...(meta?.ask && status !== "shellOnly" ? { ask: meta.ask, ...(meta.askUser ? { askUser: true as const } : {}) } : {}), ...(meta?.limited ? { limited: true as const } : {}),
      ...(autoAnswers.has(key) ? { auto: { at: autoAnswers.get(key)!.at, n: autoAnswers.get(key)!.n, option: autoAnswers.get(key)!.option } } : {}),
      ...(steps.length > 0 ? { steps } : {}), ...summary,
    }];
  });
}
/** Each session's mood at the last tick. */
let moodsSeen = new Map<string, string>();
function sendPhoneSnapshot(): void {
  const list = snapshotSessions();
  // Steps are read again when a session's mood turns, never on a timer: the
  // phone's map and the workflow map's summaries follow the work without polling
  // another PC. refreshWorkflowGraphData keeps its TTLs and skips shells.
  const turned = new Set(list.filter((session) => !session.terminal && moodsSeen.get(session.key) !== session.mood).map((session) => session.key));
  const ended = turnsEnded(moodsSeen, list.filter((session) => !session.terminal)).flatMap((key) => findByKey(key) ?? []);
  // A turn that ended spent some of the plan: its PC's usage is read again.
  for (const nodeId of new Set(ended.map((found) => found.node.id))) void cockpit.usage(nodeId);
  // And may have changed files: the badge is read again, and the folder's Git tab if it is on screen.
  for (const { node, repo } of ended) {
    readBadge(node.id, repo.id);
    const shown = workspace.changes().find((changes) => changes.nodeId === node.id && changes.repoId === repo.id && changes.overlay && !changes.overlay.hidden);
    void shown?.view?.refresh();
  }
  moodsSeen = new Map(list.map((session) => [session.key, session.mood]));
  if (turned.size > 0) {
    void refreshWorkflowGraphData(nodes.flatMap((node) => {
      const repos = node.repos.filter((repo) => turned.has(sessionKey(node.id, repo.id)));
      return repos.length === 0 ? [] : [{ ...node, repos }];
    }));
  }
  const json = JSON.stringify(list);
  if (json === phoneSent) return;
  phoneSent = json;
  cockpit.phoneSnapshot(list);
}

const phoneDialog = el<HTMLDialogElement>("phoneDialog");
// --- setting the phone up: one dialog, a step on a page ---

const relayDialog = el<HTMLDialogElement>("relayDialog");
let setupAt: SetupStep = "pair";
/** The whole walk with its 1/4; false is one step on its own, out of settings. */
let setupGuided = false;
/** 인증 앱 QR 보기: the key on screen though it is registered already. */
let setupKeyAsked = false;

const setupFacts = (view: PhoneSettingsView): SetupFacts => ({
  hasPassword: view.hasPassword,
  totpReady: view.totpReady,
  appSeen: localStorage.getItem("phoneAppSeen") === "1",
  paired: view.relay.paired,
});
const sleepHint = (): string => t(navigator.platform.startsWith("Mac") ? "phone.sleepHintMac" : navigator.platform.startsWith("Win") ? "phone.sleepHintWin" : "phone.sleepHintLinux");
function setupSay(text: string, kind: "" | "bad" = ""): void {
  const said = el<HTMLDivElement>("setupNote");
  said.className = `note ${kind}`;
  said.textContent = text;
}
/** Ticks the time left on the open pairing once a second. */
let relayTick: ReturnType<typeof setInterval> | undefined;
/** What was typed and the keys on screen go with the step, and with the dialog. */
function setupWipe(): void {
  for (const id of ["setupPassword", "setupPasswordAgain", "setupCode"]) el<HTMLInputElement>(id).value = "";
  el<HTMLImageElement>("setupTotpQr").removeAttribute("src");
  el<HTMLElement>("setupTotpKey").textContent = "";
  // The QR carries the one-time secret; paintRelay puts it back if the step returns.
  const qr = el<HTMLImageElement>("relayQr");
  qr.removeAttribute("src");
  delete qr.dataset.qr;
  for (const id of ["appQrIos", "appQrAndroid"]) el<HTMLImageElement>(id).removeAttribute("src");
  clearInterval(relayTick);
  relayTick = undefined;
  setupSay("");
}
/** Ends the slide under way, if one is. */
let setupSlide: (() => void) | undefined;
/** The old step goes out one way as the new one comes in the other, the old out of the flow so the dialog takes the new one's height. */
function slideSteps(leaving: HTMLElement, at: { left: number; top: number; width: number }, entering: HTMLElement, forward: boolean): void {
  if (stillWanted()) return;
  const by = forward ? 24 : -24;
  leaving.hidden = false;
  leaving.inert = true;
  Object.assign(leaving.style, { position: "absolute", left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px` });
  relayDialog.classList.add("sliding");
  const options = { duration: MID, easing: EASE };
  const out = leaving.animate([{ transform: "none", opacity: 1 }, { transform: `translateX(${-by}px)`, opacity: 0 }], options);
  const into = entering.animate([{ transform: `translateX(${by}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], options);
  const end = (): void => {
    setupSlide = undefined;
    out.cancel();
    into.cancel();
    relayDialog.classList.remove("sliding");
    leaving.hidden = true;
    leaving.inert = false;
    Object.assign(leaving.style, { position: "", left: "", top: "", width: "" });
  };
  out.onfinish = end;
  setupSlide = end;
}
/** Puts one step on screen, doing what it needs first: its key, or its pairing. */
async function setupEnter(step: SetupStep): Promise<void> {
  setupWipe();
  let showKey = step === "totp" && (setupKeyAsked || !phoneView!.totpReady);
  if (showKey) {
    // A confirmed key is not shown again (phone-host): its step says it is done.
    const totp = await cockpit.phoneTotp(false);
    if (totp) {
      el<HTMLImageElement>("setupTotpQr").src = totp.qr;
      el<HTMLElement>("setupTotpKey").textContent = keyInGroups(totp.secret);
    } else showKey = false;
  }
  if (step === "pair" && !phoneView!.relay.paired && phoneView!.relay.qr === undefined) {
    const answer = await cockpit.relayAction("pair");
    if (typeof answer === "string") return showToast(answer);
    paintPhone(answer);
  }
  if (step === "app") {
    for (const [id, url] of [["appQrIos", STORE_LINKS.ios], ["appQrAndroid", STORE_LINKS.android]] as const) {
      void cockpit.phoneQr(url).then((image) => { if (setupAt === "app") el<HTMLImageElement>(id).src = image; });
    }
  }
  const from = setupAt;
  setupSlide?.();
  const leaving = relayDialog.open ? relayDialog.querySelector<HTMLElement>(".phoneStep:not([hidden])") : null;
  const leftFrom = leaving && { left: leaving.offsetLeft, top: leaving.offsetTop, width: leaving.offsetWidth };
  setupAt = step;
  for (const section of relayDialog.querySelectorAll<HTMLElement>(".phoneStep")) section.hidden = section.dataset.setup !== step;
  const entering = relayDialog.querySelector<HTMLElement>(`.phoneStep[data-setup="${step}"]`)!;
  if (leaving && leftFrom && leaving !== entering) slideSteps(leaving, leftFrom, entering, stepForward(from, step));
  el<HTMLElement>("setupProgress").textContent = setupGuided ? progressText(step) : "";
  el<HTMLElement>("setupTrack").hidden = !setupGuided;
  el<HTMLElement>("setupFill").style.transform = `scaleX(${progressShare(step)})`;
  el<HTMLElement>("setupPasswordKept").hidden = !setupGuided || !phoneView!.hasPassword;
  el<HTMLElement>("setupTotpBox").hidden = step === "totp" && !showKey;
  el<HTMLElement>("setupTotpDone").hidden = showKey;
  el<HTMLElement>("setupSleepHint").textContent = sleepHint();
  const next = el<HTMLButtonElement>("setupNext");
  next.hidden = step === "pair";
  next.textContent = t(step === "done" ? "common.close" : setupGuided ? (step === "app" ? "setup.installed" : "setup.next") : step === "password" ? "setup.save" : "setup.check");
  el<HTMLButtonElement>("relayClose").hidden = step === "done";
  if (!relayDialog.open) relayDialog.showModal();
  paintRelay(phoneView!);
  if (step === "password") el<HTMLInputElement>("setupPassword").focus();
  if (showKey) el<HTMLInputElement>("setupCode").focus();
}
/** 다음: what this step asks for is checked and saved here, or the step stays. */
async function setupForward(): Promise<void> {
  let view = phoneView!;
  if (setupAt === "done") return relayDialog.close();
  if (setupAt === "password") {
    const input = el<HTMLInputElement>("setupPassword");
    const again = el<HTMLInputElement>("setupPasswordAgain").value;
    if (!setupGuided || !view.hasPassword || input.value !== "" || again !== "") {
      const problem = passwordProblem(input.value, again);
      if (problem) {
        input.focus();
        return setupSay(t(problem === "short" ? "phone.passwordShort" : "setup.passwordMismatch"), "bad");
      }
      const refused = await cockpit.setPhonePassword(input.value);
      if (refused) return setupSay(refused, "bad");
      paintPhone(view = await cockpit.phoneSettings());
      if (!setupGuided) {
        showToast(t("phone.passwordSaved"));
        return relayDialog.close();
      }
    }
  }
  if (setupAt === "totp" && !el<HTMLElement>("setupTotpBox").hidden) {
    const input = el<HTMLInputElement>("setupCode");
    const code = cleanCode(input.value);
    if (!codeShaped(code) || !await cockpit.phoneTotpCheck(code)) {
      input.select();
      return setupSay(t(codeShaped(code) ? "setup.codeWrong" : "setup.codeShape"), "bad");
    }
    paintPhone(view = await cockpit.phoneSettings());
    if (!setupGuided) {
      showToast(t("setup.totpOk"));
      return relayDialog.close();
    }
  }
  if (setupAt === "app") localStorage.setItem("phoneAppSeen", "1");
  await setupEnter(stepAfter(setupAt, setupFacts(view)));
}
/**
 * The ways in. "walk" opens at the first step not done, the phone icon's way while
 * the phone is not set up; the others are settings' changes, each its one step.
 */
async function phoneSetup(what: "walk" | "password" | "key" | "renew"): Promise<void> {
  if (what === "renew" && !await askHere(t("phone.totpNewAsk"), t("settings.phone.totpRenew"))) return;
  if (what === "renew") await cockpit.phoneTotp(true);
  paintPhone(await cockpit.phoneSettings());
  setupGuided = what === "walk";
  setupKeyAsked = what === "key";
  await setupEnter(what === "walk" ? firstUnfinished(setupFacts(phoneView!)) : what === "password" ? "password" : "totp");
}
/**
 * The Authenticator for 내 API 키: the phone's own step, so a key set up here
 * is the phone's too and the phone walk skips it. True once it is set up.
 */
async function setupTwoFactor(): Promise<boolean> {
  const done = new Promise<void>((resolve) => relayDialog.addEventListener("close", () => resolve(), { once: true }));
  await phoneSetup("key");
  await done;
  const view = await cockpit.phoneSettings();
  paintPhone(view);
  return view.totpReady;
}
const setupNext = el<HTMLButtonElement>("setupNext");
setupNext.addEventListener("click", () => {
  // One at a time: a second click would check the same code against a step already gone.
  setupNext.disabled = true;
  void setupForward().finally(() => (setupNext.disabled = false));
});
el<HTMLButtonElement>("setupBack").addEventListener("click", () => {
  const before = stepBefore(setupAt);
  if (before) void setupEnter(before);
});
for (const id of ["setupPassword", "setupPasswordAgain", "setupCode"]) {
  el<HTMLInputElement>(id).addEventListener("keydown", (event) => {
    if (event.key === "Enter") setupNext.click();
  });
}

/** The QR while a pairing is open, then the six digits, then what came of it. */
function paintRelay(view: PhoneSettingsView): void {
  if (!relayDialog.open) return;
  const relay = view.relay;
  // Approved, the link still says "confirm" for a moment: paired is the answer.
  const confirm = relay.status === "confirm" && relay.code !== undefined && !relay.paired;
  // A phone scanned while another step was up: the digits need the operator now.
  if (confirm && setupAt !== "pair") return void setupEnter("pair");
  const qr = el<HTMLImageElement>("relayQr");
  el<HTMLDivElement>("relayScan").hidden = confirm || relay.qr === undefined;
  if (relay.qr !== undefined && qr.dataset.qr !== relay.qr) {
    qr.dataset.qr = relay.qr;
    const text = relay.qr;
    void cockpit.phoneQr(text).then((image) => { if (qr.dataset.qr === text) qr.src = image; });
  }
  el<HTMLElement>("relayConfirm").hidden = !confirm;
  el<HTMLButtonElement>("relayYes").hidden = !confirm;
  el<HTMLButtonElement>("relayNo").hidden = !confirm;
  el<HTMLButtonElement>("setupBack").hidden = confirm || !setupGuided || stepBefore(setupAt) === undefined;
  if (confirm) {
    el<HTMLParagraphElement>("relayFrom").textContent = relay.label ? t("relay.from", { label: relay.label }) : t("relay.fromUnknown");
    el<HTMLOutputElement>("relayCode").textContent = relay.code!;
  }
  // On the pairing step with no QR and no digits: approved, or thrown away (아니에요, or two minutes gone).
  const over = setupAt === "pair" && !confirm && relay.qr === undefined;
  const said = el<HTMLDivElement>("relayNote");
  said.className = over && relay.paired ? "note good" : "note";
  said.textContent = !over ? "" : t(relay.paired ? "relay.done" : "relay.closed");
  // A new QR can be asked for while one is open, not only after it closed.
  el<HTMLButtonElement>("relayAgain").hidden = setupAt !== "pair" || confirm || relay.paired;
  const left = el<HTMLOutputElement>("relayLeft");
  if (relay.qr !== undefined && relay.qrUntil !== undefined && setupAt === "pair" && !confirm) {
    const until = relay.qrUntil;
    const tick = (): void => void (left.textContent = timeLeft(until, Date.now()));
    tick();
    clearInterval(relayTick);
    relayTick = setInterval(tick, 1000);
  } else {
    clearInterval(relayTick);
    relayTick = undefined;
    left.textContent = "";
  }
}
async function relayDo(action: RelayAction): Promise<void> {
  const answer = await cockpit.relayAction(action);
  if (typeof answer === "string") showToast(answer);
  else paintPhone(answer);
}
/** 폰 앱 연결: a new room and QR; a phone paired before is let go, so that is asked first. */
async function openRelayDialog(): Promise<void> {
  if (phoneView?.relay.paired && !await askHere(t("relay.replaceAsk"), t("relay.replaceGo"))) return;
  const answer = await cockpit.relayAction("pair");
  if (typeof answer === "string") return showToast(answer);
  paintPhone(answer);
  setupGuided = false;
  setupKeyAsked = false;
  await setupEnter("pair");
}
async function unpairPhone(): Promise<void> {
  if (await askHere(t("relay.unpairAsk"), t("relay.unpair"))) await relayDo("unpair");
}
el<HTMLButtonElement>("relayYes").addEventListener("click", () => void relayDo("approve"));
el<HTMLButtonElement>("relayNo").addEventListener("click", () => void relayDo("refuse"));
el<HTMLButtonElement>("relayAgain").addEventListener("click", () => void relayDo("pair"));
el<HTMLButtonElement>("relayClose").addEventListener("click", () => relayDialog.close());
relayDialog.addEventListener("close", setupWipe);

/** The phone's switch, where it can be reached, and who is signed in. */
let phoneView: PhoneSettingsView | undefined;
function paintPhone(view: PhoneSettingsView): void {
  const relayWas = phoneView?.relay.status;
  const phoneWas = phoneState(phoneView);
  const justPaired = view.relay.paired && phoneView?.relay.paired === false;
  phoneView = view;
  // A phone just signed in: its list and map get every session's steps once.
  if (phoneState(view) === "signedIn" && phoneWas !== "signedIn") void refreshWorkflowGraphData(nodes);
  // Said once, as the link turns: the row in settings keeps saying it.
  if (view.relay.status !== relayWas) {
    if (view.relay.status === "replaced") showToast(t("relay.replaced"));
    else if (view.relay.status === "error") showToast(t("relay.error"));
    // A phone arrived while the dialog was closed: the digits still need the operator.
    else if (view.relay.status === "confirm" && !relayDialog.open) void setupEnter("pair");
  }
  paintRelay(view);
  if (justPaired && relayDialog.open && setupAt === "pair") void setupEnter("done");
  phoneChanged();
  el<HTMLInputElement>("phoneAllowed").checked = view.allowed;
  const status = el<HTMLDivElement>("phoneStatus");
  status.className = view.problem ? "note bad" : "note good";
  status.textContent = !view.allowed ? "" : view.problem === "setup" ? t("phone.needSetup") : t("phone.ready");
  phoneButton.className = `railIconBtn ${phoneState(view)}`;
  el<HTMLButtonElement>("phoneDrop").hidden = view.phones === 0;
}

/**
 * The rail-head icon's colour (in the title bar on macOS): muted while the phone is off or not set up,
 * amber while it waits for a phone, green once one is signed in -- auth's
 * live-session count, the same one the dialog's 끊기 acts on. A paired
 * phone app takes the relay link's own colour.
 */
function phoneState(view: PhoneSettingsView | undefined): "off" | "failed" | "waiting" | "signedIn" {
  if (view?.allowed && view.relay.paired) return relayLamp(view.relay);
  // No phone and no open QR: the relay is down, and nothing is waiting for anyone.
  if (!view?.allowed || view.problem === "setup" || view.relay.qr === undefined) return "off";
  return view.phones === 0 ? "waiting" : "signedIn";
}
const phoneButton = el<HTMLButtonElement>("phoneButton");
phoneButton.append(lucideIcon("smartphone"));
phoneButton.addEventListener("click", () => {
  if (phoneView && firstUnfinished(setupFacts(phoneView)) !== "done") return void phoneSetup("walk");
  const box = phoneButton.getBoundingClientRect();
  cockpit.settingsAction("phoneMenu", `${Math.round(box.left)},${Math.round(box.bottom)}`);
});
attachHover(phoneButton, phoneStateText);
function phoneStateText(): string {
  const view = phoneView;
  const state = phoneState(view);
  if (view?.allowed && view.relay.paired) return t("relay.lamp", { state: t(`relay.row.${relayRow(view.relay)}`) });
  if (state === "off") return [t("phone.stateOff"), view?.allowed && view.problem === "setup" ? t("phone.needSetup") : ""].filter(Boolean).join(" · ");
  return t(state === "waiting" ? "phone.waitingPhone" : "phone.stateSignedIn");
}
/** "접속 확인": the phone's checks run again and the icon takes the answer. */
async function checkPhone(): Promise<void> {
  paintPhone(await cockpit.phoneSettings());
  showToast(phoneStateText(), 4000);
}
cockpit.onPhoneChanged(paintPhone);
// Asked once at start too: the push main sends after its own first check
// can land before this page is listening.
void cockpit.phoneSettings().then(paintPhone);
el<HTMLButtonElement>("phoneDrop").addEventListener("click", () => cockpit.dropPhones());

// A phone answered: said on the desktop, so nobody at the desk is surprised
// by a terminal typing on its own, and the wait it answered is over.
let phoneToastTimer: ReturnType<typeof setTimeout> | undefined;
cockpit.onPhoneInput((key) => {
  activityOf(key).waiting = false;
  renderRail();
  const found = findByKey(key);
  const toast = el<HTMLDivElement>("phoneToast");
  toast.replaceChildren(lucideIcon("smartphone"), t("phone.inputToast", { name: found ? `${machineLabel(found.node)} · ${found.repo.label}` : key }));
  raiseToast(toast);
  clearTimeout(phoneToastTimer);
  phoneToastTimer = setTimeout(() => dropToast(toast), 4000);
});

/** Said on the PC about the phone's input: on the session's chat when it has one, and as a toast (its pane may be gone). */
function phoneSaid(key: string, words: "phone.inputDropped" | "phone.inputDroppedAsk" | "phone.inputDroppedLate" | "phone.inputNoEnter" | "phone.draftCut"): void {
  const found = findByKey(key);
  const text = t(words, { name: found ? `${machineLabel(found.node)} · ${found.repo.label}` : key });
  chatViews.get(key)?.notice(text);
  showToast(text);
}
/** One watch per session for the line a phone's stop put back (clearPutBack): a later stop's ends the one before. */
const putBackRuns = new Map<string, object>();
/**
 * After the phone's stop of Claude at work, as after the chat's own (chat-view restoreStopped): watched RESTORE_WAIT_MS
 * for its prompt row holding a phone line typed lately (restoredLine), then one Ctrl+C clears it -- only with the
 * person's keys quiet, no working line, and that row still there right before the key. Nothing else is touched; the
 * next phone line waits on it meanwhile (drafted).
 */
function clearPutBack(key: string): void {
  const run = {};
  putBackRuns.set(key, run);
  const back = () => {
    const entry = terminals.get(key);
    return entry !== undefined && restoredLine(promptWords(typedRows(entry.term)), phoneLines.get(key) ?? []) !== undefined;
  };
  void untilFree(() => (putBackRuns.get(key) !== run || states.get(key)?.kind !== "ready" ? "gone" : back() ? "go" : "wait"), RESTORE_WAIT_MS, undefined, undefined, RESTORE_EVERY_MS).then((step) => {
    if (putBackRuns.get(key) !== run) return;
    putBackRuns.delete(key);
    if (step === "go") void keyFromChat(key, "\x03", (working) => !working && keysQuiet(keyAt.get(key), Date.now()) && back()).catch(() => false);
  });
}
// The phone's input (POST /api/input), a person's own send there, typed here beside the screen it reads (auto-type.ts
// phoneInput): at once unless a key was pressed in the pane just now, the person's own draft is in its prompt (drafted),
// or the screen asks other than when the phone sent it -- never onto a question come up since, read again before its
// Enter. Claude at work or compacting takes it into its own queue. Past AUTO_WAIT_MS the pane says why it is kept, with
// 버리기 (main has told the phone it is kept already); it waits through a reconnect or a restart of the session it was
// sent to, PHONE_HOLD_MAX at most, never into another opened later under the same key. Dropped -- its session closed
// (forgetSessions) or its folder gone, its question gone, its hold over -- is said on the PC, and main tells the phone.
/** Phone inputs main gave up on and told the phone were dropped (onPhoneInputCancel): gone at their next look, never typed. */
const phoneCancelled = new Set<string>();
cockpit.onPhoneInputCancel((requestId) => phoneCancelled.add(requestId));
cockpit.onPhoneInputWait((requestId, key, pieces) => {
  const sent = sessionInstance.get(key) ?? 0;
  // Read in run (at once, in line): a read that throws is a drop main hears of, never a line left waiting without end.
  let aimed = "";
  const instance = () => (findByKey(key) ? sessionInstance.get(key) ?? 0 : NaN);
  // Claude's model line (phoneSwitch): the chip shows the pick once typed, and it is not typed to another AI come meanwhile.
  const notClaude = () => (sessionExecutors.get(key) ?? findByKey(key)?.node.agent) !== "claude";
  const model = notClaude() ? undefined : MODEL_COMMANDS.claude?.models.find((name) => MODEL_COMMANDS.claude!.line(name) === pieces[0]);
  let late = false;
  let drop = false;
  let offAt: number | undefined;
  const tmux = tmuxBars.has(key);
  let outFirst = copyModeGate(tmux ? () => readTmux(key, 0) : undefined);
  /** The person's draft in the prompt put aside for this line, once at most (a second cut would drop the first): the key that brings it back. */
  let away: { back: string; claude: boolean } | undefined;
  /**
   * Past the draft, when that alone holds this one: a line puts it aside (asideKeys), the next look finds the prompt
   * empty; a stop of an agent at work leaves it be, and goes at once ("go"). Undefined: neither, it waits.
   */
  const pastDraft = (ask: string | undefined): "go" | (() => void) | undefined => {
    const entry = terminals.get(key);
    if (!entry || ask !== "" || aimed !== "" || !keysQuiet(keyAt.get(key), Date.now())) return undefined;
    const lines = screenLines(entry.term);
    // A stop with an agent's conversation in view: its prompt must be empty to leave it, so that draft goes aside as for a line.
    if (pieces.length === 1 && !(pieces[0] === "\x1b" && agentView(lines))) return pieces[0] === "\x1b" && liveLine(lines.join("\n")) !== undefined ? "go" : undefined;
    // A line the phone's stop put back is being cleared (clearPutBack), a draft is on its way back, or a shell is up instead.
    if (!drafted.has(key) || putBackRuns.has(key) || aside.has(key) || stranded.has(key) || away || activityOf(key).agentGone) return undefined;
    const rows = typedRows(entry.term);
    const agent = sessionExecutors.get(key) ?? findByKey(key)?.node.agent;
    const keys = promptWords(rows) ? asideKeys(agent, rows) : undefined;
    if (!keys) return undefined;
    return () => {
      away = { back: keys.back, claude: agent === "claude" };
      aside.add(key);
      typeInto(key, keys.away);
    };
  };
  let note: { text: string; actions: NoteAction[] } | undefined;
  /** The note over the pane while this one, the oldest, is kept: why, and 버리기 (dropped; the next goes on). */
  const hold = (words: "phone.inputHeld" | "phone.inputHeldAsk" | "phone.inputHeldStopped") => {
    if (note?.text === t(words)) return;
    const mine: { text: string; actions: NoteAction[] } = { text: t(words), actions: [] };
    mine.actions.push([t("phone.inputDrop"), () => {
      drop = true;
      dropHeld(key, mine);
    }]);
    note = mine;
    sessionNotes.set(key, mine);
    renderPanesFollowingFocus();
  };
  void phoneLine(phoneWaits, key, requestId, {
    run: async () => {
      aimed = terminals.has(key) ? askOnScreen(key) : "";
      if (tmux) {
        // Scrolled up, that was an old view: read again out of copy mode, its screen drawn again (150 ms).
        const view = await within(readTmux(key, 0), 5000);
        const leftAt = view?.inMode === true ? undefined : Date.now();
        await new Promise((done) => setTimeout(done, 150));
        const seen = aimed;
        aimed = terminals.has(key) ? askOnScreen(key) : "";
        outFirst = copyModeGate(() => readTmux(key, 0), Date.now, leftAt);
        // Words written with a question out of sight, not for it: given back at once, their Enter would answer it.
        if (pieces.length > 1 && aimed !== "" && !sameAsk(seen, aimed)) {
          phoneSaid(key, "phone.inputDroppedAsk");
          return "gone";
        }
      }
      return phoneInput({
        step: () => {
          const first = phoneWaits.get(key)?.[0] === requestId;
          // Being changed to another AI (continueWith), it is still the one let go that is up: kept for the next one.
          const move = switching.get(key);
          const ready = states.get(key)?.kind === "ready" && !phoneSwitching.has(key) && !(move && !move.up);
          // Only the oldest reads the screen (each read is a capture): the rest wait their turn.
          const ask = first && ready && terminals.has(key) ? askOnScreen(key) : undefined;
          // Scrolled up while it is held: the question is only out of sight.
          offAt = aimed !== "" && ask === "" && tmuxBars.get(key)?.view?.inMode !== true ? offAt ?? Date.now() : undefined;
          const free = first && ready && outFirst(() => mayTypeNow(key, aimed, ask, away !== undefined) || pastDraft(ask) !== undefined);
          const past = free && !mayTypeNow(key, aimed, ask, away !== undefined) ? pastDraft(ask) : undefined;
          const entry = terminals.get(key);
          // A line or a stop is for the main conversation, not the agent whose own is in view (toMain): from an empty prompt, a draft there put aside before.
          const may = free && (typeof past === "function" || aimed !== "" || entry === undefined || (pieces.length === 1 && pieces[0] !== "\x1b") || toMain(key, screenLines(entry.term)));
          const step = phoneStep({ sent, now: instance(), first, ready, may: may && typeof past !== "function", askOff: offAt === undefined ? 0 : Date.now() - offAt, drop: drop || phoneCancelled.has(requestId) || (model !== undefined && notClaude()) });
          if (step === "wait" && typeof past === "function") past();
          else if (late && first && step === "wait") hold(!ready ? "phone.inputHeldStopped" : ask !== undefined && ask !== aimed ? "phone.inputHeldAsk" : "phone.inputHeld");
          return step;
        },
        type: () => {
          const [first, ...rest] = pieces;
          // The phone's stop of Claude at work: Claude puts lines back in its prompt, held as a draft until cleared or read empty.
          const entry = terminals.get(key);
          const stops = first === "\x1b" && !rest.length && (sessionExecutors.get(key) ?? findByKey(key)?.node.agent) === "claude" && entry !== undefined && liveLine(screenLines(entry.term).join("\n")) !== undefined;
          typeInto(key, first!);
          if (model !== undefined) chatViews.get(key)?.picked(model);
          if (stops) {
            markDraft(key);
            clearPutBack(key);
            checkDraft(key);
          }
          if (rest.length) phoneLines.set(key, [...phoneLines.get(key) ?? [], first!].slice(-5));
          // After the text has landed, or the agent reads the Enter as part of it; none if a question came up meanwhile
          // (its Enter would answer it), and the PC says the line waits there without one. An answer typed into the
          // question's own free-text row renames that row: still the question it was meant for.
          if (rest.length) setTimeout(() => {
            if ((sessionInstance.get(key) ?? 0) !== sent) return;
            if (!terminals.has(key) || sameAsk(aimed, askOnScreen(key))) typeInto(key, rest.join(""));
            else {
              // Its words stay in the prompt without their Enter: as the person's draft, so the next line is not typed onto them.
              markDraft(key);
              phoneSaid(key, "phone.inputNoEnter");
            }
          }, 300);
        },
        queued: () => {
          late = true;
          cockpit.replyPhoneInput(requestId, "queued");
        },
        // 버리기 is the person's own: nothing to say.
        dropped: (why) => void (drop || (model !== undefined && notClaude()) || phoneSaid(key, why === "late" || phoneCancelled.has(requestId) ? "phone.inputDroppedLate" : instance() === sent ? "phone.inputDroppedAsk" : "phone.inputDropped")),
      });
    },
    // Typed here: main only logs it and tells the desktop, as for its own write.
    reply: (end) => cockpit.replyPhoneInput(requestId, end),
    settle: async (end) => {
      phoneCancelled.delete(requestId);
      if (note) dropHeld(key, note);
      // The next one waits past this one's Enter (300 ms), or the two would run together on a slow echo.
      if (end === "go") await new Promise((done) => setTimeout(done, 400));
      // Typed or dropped, the person's own words go back.
      if (away) void bringBack(key, sent, away.back, away.claude).catch(() => undefined).finally(() => aside.delete(key));
    },
  });
});

// The phone's "다시 연결" on a PC row: the rail's, without the picker.
cockpit.onPhoneReconnect((nodeId) => {
  const node = nodes.find((candidate) => candidate.id === nodeId);
  if (node) reconnectPc(node, true);
});

// The phone's terminal tab, for a folder whose plain terminal is not open: the rail's "터미널 열기".
cockpit.onPhoneAutoKeep((key) => keepWaiting(key));

// The phone answered a whole question set (POST /api/answer): typed here, beside the terminal that shows it, each
// key once the screen took the one before (phone/answer.ts). One set at a time per session.
const answering = new Set<string>();
cockpit.onPhoneAnswer((requestId, key, form, answers) => {
  const entry = terminals.get(key);
  const busy = answering.has(key) || cardKeys.has(key);
  if (!entry || states.get(key)?.kind !== "ready" || busy) {
    cockpit.replyPhoneAnswer(requestId, { ok: false, step: 0, reason: entry && busy ? "busy" : "closed" });
    return;
  }
  answering.add(key);
  const tabs = [...form.questions.map((question) => question.header), "Submit"];
  // Out of tmux's copy mode first, as the phone's lines are: its keys would go to tmux. Its screen drawn again (150 ms).
  const leave = leaveCopyMode(key);
  void (leave ? within(leave(), 5000).then(() => new Promise((done) => setTimeout(done, 150))) : Promise.resolve()).then(() => typeAnswers({
    write: (data) => typeInto(key, data),
    screen: () => askLines(entry.term).lines,
    litTab: () => litTab(entry.term, askLines(entry.term).from, tabs),
    wait: (ms) => new Promise((done) => setTimeout(done, ms)),
  }, form, answers)).catch(() => ({ ok: false as const, step: 0, reason: "stuck" as const })).then((result) => {
    answering.delete(key);
    cockpit.replyPhoneAnswer(requestId, result);
  });
});
/** Sessions the phone is moving to another AI or Codex model: no second pick into one on its way. */
const phoneSwitching = new Set<string>();
/** `read`, or undefined once it failed or took too long: the phone's menu shows the rest rather than nothing. */
const within = <T>(read: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([read.catch(() => undefined), new Promise<undefined>((done) => setTimeout(() => done(undefined), ms))]);
/**
 * The chat chip's menu for the phone (GET /api/switch), or one of it picked (POST), as the chip itself does it. Unlike
 * the chip, another AI waits too for the work and the question on screen to end: the phone may not see what it would drop.
 */
async function phoneSwitch(key: string, pick?: { kind: PhoneSwitchKind; id: string }): Promise<PhoneSwitchReply> {
  const found = findByKey(key);
  const kind = sessionExecutors.get(key) ?? found?.node.agent;
  if (!found || found.terminal || !isAgentKind(kind)) return { error: "gone" };
  const command = MODEL_COMMANDS[kind];
  // Claude's model line starts nothing again; the rest do.
  const block = (midTurn: boolean, restarts: boolean): PhoneSwitchBlock | undefined => {
    const entry = terminals.get(key);
    // Up after a move, it takes the next pick, unless the handoff typed into it is not in its record yet: lost with it.
    const move = switching.get(key);
    if (!entry || (move && (!move.up || move.typed)) || accountMoves.has(key) || phoneSwitching.has(key)) return "offline";
    const why = menuOnScreen(key) ? "question" : modelBlock(takesTyping(key), sessionCard(key), sessionStatus(states.get(key), activityOf(key)), midTurn);
    // A turn just begun is no "working" yet (pet.ts WORK_MS): its spinner's line says so.
    return why ?? (!midTurn && liveLine(screenLines(entry.term).join("\n")) !== undefined ? "working" : restarts && unsentHere(key) ? "typing" : undefined);
  };
  // A bot keeps its AI, and its AI's account.
  const own = found.bot === undefined;
  const chat = chatAgent(kind) ? chatFor(key) : undefined;
  // The last report stands in for one slow to come. A pick needs none: an AI not there after all is said as the PC says it.
  const last = agentReports.get(found.node.id)?.report;
  const [codex, reports] = await Promise.all([
    own && kind === "codex" ? within(cockpit.codexModels(found.node.id), 8000) : undefined,
    !own || pick ? undefined
      : within(agentReportOf(found.node.id, 30_000), 8000).then((got) => got ?? (last && within(last, 100))),
    // The model on now, as its record says; nothing to wait for on a pick.
    pick ? undefined : chat && within(chat.refresh(), 8000),
  ]);
  const model = chat?.model();
  const models: PhoneSwitchChoice[] = command
    ? command.models.map((name) => ({ id: name, label: name.charAt(0).toUpperCase() + name.slice(1), ...(model?.includes(name) ? { on: true as const } : {}) }))
    : (codex ?? []).map(({ slug, name }) => ({ id: slug, label: name, ...(model === slug ? { on: true as const } : {}) }));
  const accounts: PhoneSwitchChoice[] = (accountChoices(key) ?? []).map(({ id, name, detail, on }) => ({ id: id || "=default", label: name, ...(detail ? { detail } : {}), ...(on ? { on: true as const } : {}) }));
  // "=" starts no account id (pickAccount); this PC's own login has an empty one, which the phone cannot send.
  if (accounts.length > 0 && unpinnable(key)) accounts.push({ id: "=unpin", label: t("accounts.unpin"), reset: true });
  const installed = (reports ?? []).filter((account) => account.version !== undefined && !account.unknown).map((account) => account.kind);
  const ais: PhoneSwitchChoice[] = modelMenu(kind, installed).others.map(({ kind: other, terminalOnly }) => ({ id: other, label: agents[other].label, ...(terminalOnly ? { terminal: true as const } : {}) }));
  const atWork = () => sessionStatus(states.get(key), activityOf(key)) === "working";
  // An account picked at work waits for the turn, and for unsent words, on its own (watchTopMoves).
  const blockOf = (one: PhoneSwitchKind) => block(one === "account" ? atWork() : one === "model" && command?.midTurn === true, one === "account" ? !atWork() : one === "ai" || !command);
  if (!pick) {
    const blocked: PhoneSwitchMenu["blocked"] = {};
    for (const one of ["model", "account", "ai"] as const) {
      const why = blockOf(one);
      if (why) blocked[one] = why;
    }
    return { agent: agents[kind].label, models, ...(command?.alsoDefault ? { alsoDefault: true } : {}), accounts, ais, blocked };
  }
  // The session may have gone to another AI while the lists were read.
  if ((sessionExecutors.get(key) ?? found.node.agent) !== kind) return { error: "gone" };
  const why = blockOf(pick.kind);
  if (why) return { error: why };
  const to = pick.kind === "model" ? kind : pick.id;
  if (pick.kind === "ai" ? !own || to === kind : !(pick.kind === "model" ? models : accounts).some((one) => one.id === pick.id)) return { error: "gone" };
  if (pick.kind === "account") {
    const later = atWork();
    if (pick.id === "=unpin") unpinAccount(key, true);
    else switchAccount(key, pick.id === "=default" ? "" : pick.id, true);
    return { ok: true, ...(later ? { later } : {}) };
  }
  if (pick.kind === "model" && command) return { ok: true, line: command.line(pick.id) };
  if (!isAgentKind(to)) return { error: "gone" };
  phoneSwitching.add(key);
  void continueWith(found.node.id, found.repo.id, to, pick.kind === "model" ? pick.id : undefined, true).catch(() => undefined).then(() => phoneSwitching.delete(key));
  return { ok: true };
}
cockpit.onPhoneSwitch((requestId, key, pick) => void phoneSwitch(key, pick).catch((): PhoneSwitchReply => ({ error: "gone" })).then((reply) => cockpit.replyPhoneSwitch(requestId, reply)));
cockpit.onPhoneTerminal((nodeId, repoId) => {
  if (findByKey(sessionKey(nodeId, repoId, true))) void openQuietly(nodeId, repoId, true);
});
// A session the phone closed: main has ended it already.
cockpit.onPhoneForgot((key) => {
  forgetSessions((candidate) => candidate === key);
  saveLayout();
  renderRail();
});
// A Claude from a terminal, ended there by main once left alone: its folder's pane, going on with that conversation in
// place. Not over anything this window opened meanwhile, and the view the person is on stays. "옮겼어요" only once it is
// up under that conversation (its launch line falls back to an empty one); otherwise said plainly where the talk is.
// `how` "tab": one typed in a Lepons terminal tab (`tab`), its folder's Claude Code tab shown in front, taking the keys and
// that tab's place (`sessionId` null: no conversation written yet, a fresh one); "tabShow": the folder's Claude, running
// already, shown the same way; "tabBusy": that folder's tab already has an AI on another talk, only said.
cockpit.onOutsideMoved(async (nodeId, repoId, sessionId, list, how, tab, count) => {
  nodes = list;
  const key = sessionKey(nodeId, repoId);
  const found = findByKey(key);
  const folder = found?.repo.label ?? repoId.split("/").pop() ?? repoId;
  renderRail();
  if (how === "outsideMany") return showToast(t("outside.many", { folder, count: String(count) }), 10_000);
  if (how === "tabBusy") return showToast(t("outside.tabBusy", { folder }), 10_000);
  // Ended by main: its tab goes, whether or not the folder's could be shown.
  const dropTab = () => {
    if (!tab?.closed) return;
    forgetSessions((candidate) => candidate === tab.key);
    saveLayout();
  };
  // A tab that stays: its claude was ended without turning off what it had asked of the terminal, and the shell would get focus and mouse reports as typing.
  // Windows only: elsewhere a claude ended by a signal turns them off itself, and by now the shell's own paste mode is on again.
  if (tab && !tab.closed && navigator.platform.startsWith("Win")) await new Promise<void>((done) => { const kept = terminals.get(tab.key); if (kept) kept.term.write("\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1004l\x1b[?2004l", done); else done(); });
  if (!found || (how !== "tabShow" && !tab?.over && sessionRunning(key))) {
    dropTab();
    return showToast(t("outside.closed", { folder }), 10_000);
  }
  if (tab) {
    // In front, taking the keys, only when the person is on the terminal tab it came from; elsewhere it is placed quietly.
    const front = activeKey === tab.key;
    if (front) showView("terminal");
    // placeTab says "no room" itself; a fresh one has no past chat to point to.
    if (!placeTab(projectOf(key), { kind: "session", key })) {
      dropTab();
      return sessionId === null ? undefined : showToast(t("outside.closed", { folder }), 10_000);
    }
    if (front) {
      activeKey = key;
      activityOf(key).waiting = false;
    }
    terminalFor(key);
    dropTab();
    renderPanes();
    if (how === "tabShow") {
      renderRail();
      if (front) terminalFor(key).term.focus();
      return showToast(t("outside.tabShown", { folder }), 10_000);
    }
  } else {
    placeTab(projectOf(key), { kind: "session", key });
    terminalFor(key);
    renderPanes();
  }
  await restartPaneSession(nodeId, repoId, { executor: "claude", resume: sessionId ? { own: sessionId } : false, ...(how === "tab" && activeKey === key ? {} : { background: true }) });
  const up = states.get(key)?.kind === "ready" && (sessionId === null || await cockpit.outsideResumed(sessionId).catch(() => false));
  showToast(t(up ? (how === "tab" ? "outside.tabMoved" : "outside.moved") : "outside.closed", { folder }), 10_000);
});
// A closed folder tapped on the phone: its AI, the one last used there (else the PC's), carrying on its last conversation. No question: nobody may be at the PC to answer it.
cockpit.onPhoneOpen((nodeId, repoId) => {
  if (findByKey(sessionKey(nodeId, repoId))) void openQuietly(nodeId, repoId, false);
});

/** The size a session the phone opens is drawn at until a pane shows it. */
const PHONE_COLS = 120, PHONE_ROWS = 36;

/**
 * What the phone opens on the PC (a folder's terminal, or its AI): in the
 * background, as a session with no pane, so it takes no place on the screen
 * and someone at the PC is not interrupted. The rail lists it; a click shows it.
 */
async function openQuietly(nodeId: string, repoId: string, terminal: boolean): Promise<void> {
  const key = sessionKey(nodeId, repoId, terminal);
  const last: Record<string, Executor> = JSON.parse(localStorage.getItem("lastExecutors") ?? "{}");
  const executor: Executor = terminal ? "shell" : last[key] ?? nodes.find((node) => node.id === nodeId)?.agent ?? "claude";
  if (sessionRunning(key)) return;
  // A pane's usual size, not a parked terminal's 80x24: an agent draws its screen for it. One a pane shows keeps that pane's.
  const shown = workspace.leaves().some((leaf) => leaf.tabs.some((tab) => tab.kind === "session" && tab.key === key));
  const view = terminalFor(key);
  if (!shown) view.term.resize(PHONE_COLS, PHONE_ROWS);
  const { cols, rows } = view.term;
  sessionExecutors.set(key, executor);
  states.set(key, { kind: "connecting" });
  saveLayout();
  renderRail();
  // An AI carries on its last conversation (a new one where there is none), with the bypass the operator chose for every opening.
  const opened = terminal
    ? await cockpit.openSession(nodeId, repoId, cols, rows, "shell", false, false, true)
    : await cockpit.openSession(nodeId, repoId, cols, rows, executor, executor !== "shell", localStorage.getItem("bypassPermissions") === "1", false);
  // Closed from the phone while it was still connecting: what came up after is ended, not brought back.
  if (!terminals.has(key)) {
    if (opened.kind === "ready" && !terminal) void cockpit.stopSession(nodeId, repoId).catch(() => undefined);
    return;
  }
  states.set(key, opened);
  renderRail();
  await afterOpen([{ key, opened, executor }]);
}

// --- the phone once it is set up ---

el<HTMLButtonElement>("phoneClose").addEventListener("click", () => phoneDialog.close());
el<HTMLInputElement>("phoneAllowed").addEventListener("change", async (event) => {
  paintPhone(await cockpit.setPhoneAllowed((event.target as HTMLInputElement).checked));
});
for (const [id, what] of [["phonePasswordChange", "password"], ["phoneKeyRenew", "renew"]] as const) {
  el<HTMLButtonElement>(id).addEventListener("click", () => {
    phoneDialog.close();
    void phoneSetup(what);
  });
}
/** The guide's and the menu's way in: the walk until it is finished, then the switch. */
async function openPhoneDialog(): Promise<void> {
  paintPhone(await cockpit.phoneSettings());
  if (firstUnfinished(setupFacts(phoneView!)) !== "done") return phoneSetup("walk");
  el<HTMLParagraphElement>("phoneSleepHint").textContent = sleepHint();
  if (!phoneDialog.open) phoneDialog.showModal();
}

// A handoff to another PC sends the duck running. Main keeps the list.
setInterval(async () => {
  const count = (await cockpit.listDelegations()).length;
  if (delegationCount !== undefined && count > delegationCount) delegatedAt = Date.now();
  delegationCount = count;
}, 3000);

// --- tour ---------------------------------------------------------------

/**
 * The first-run walk through the app, in the order a newcomer needs it:
 * adding a machine (and the chooser behind that button), the list it lands
 * in, splitting panes, sharing, the board, then the app-wide controls. Also
 * in the settings window, for anyone who skipped it.
 *
 * When the tour and the guide show up on their own -- nowhere else. "No machines" is nothingSetUp: no PC but this
 * one, whose entry main makes at start for its default 총괄, and no folder.
 * - Launch with no machines and the tour never finished or skipped (a first
 *   install): the tour, then the guide if there are still no machines.
 * - Launch with no machines, tour already done: the guide.
 * - Launch with machines: neither, and the tour is marked done, so an
 *   update never shows it unasked.
 * - The tour from the settings window ends where it started: no guide after.
 * - The last running session stopped or removed: nothing opens; the empty
 *   pane says what to do and links to the guide.
 */
async function startTour(): Promise<void> {
  const byId = (id: string) => () => document.getElementById(id);
  // Steps that point inside the add-machine chooser open it; the others
  // close it, so going back and forth leaves it as each step expects.
  const chooser = (open: boolean) => () => {
    if (open && !addDialog.open) addDialog.showModal();
    if (!open && addDialog.open) addDialog.close();
  };
  const step = (name: string, target?: () => Element | null, inChooser = false): TourStep => ({
    ...(target ? { target } : {}),
    title: t(`tour.${name}Title`),
    body: t(`tour.${name}Body`),
    enter: chooser(inChooser),
  });
  showView("terminal");
  await runTour(
    [
      step("welcome"),
      step("add", byId("listAddPc")),
      step("import", byId("openImport"), true),
      step("local", byId("addChooseLocal"), true),
      step("remote", byId("addChooseRemote"), true),
      step("guide", byId("openGuide"), true),
      step("rail", byId("workspaces")),
      step("split", () => paneLayoutButton),
      step("pane", () => document.querySelector(".paneWeb")),
      step("map", byId("openMap")),
      step("workflow", byId("openWorkflow")),
      step("broadcast", byId("listBroadcast")),
      step("phone", byId("phoneButton")),
      step("settings", byId("settingsButton")),
      step("pet", byId("settingsButton")),
      step("end"),
    ],
    {
      next: t("tour.next"),
      back: t("tour.back"),
      skip: t("tour.skip"),
      done: t("tour.done"),
      count: (n, total) => t("tour.count", { n: String(n), total: String(total) }),
    },
  );
  chooser(false)();
  localStorage.setItem("tourDone", "1");
}

// --- wiring -------------------------------------------------------------

cockpit.onData((key, chunk) => {
  if (onOutput(activityOf(key), Date.now(), chunk)) turnEnded(key);
  // Output ends a wait: the chat's note to answer in the terminal goes with it.
  chatViews.get(key)?.showAsk();
  terminalFor(key).term.write(chunk);
  schedulePreviewCapture(key);
});
cockpit.onState((key, state) => {
  const was = states.get(key);
  states.set(key, state);
  // Its AI quit (/exit and the like): gone as the stop button leaves it (stopSession), not failed nor reconnected.
  if (state.kind === "closed" && state.reason === "agent_quit") {
    forgetSessions((candidate) => candidate === key);
    renderRail();
    return;
  }
  // Up: told its pane's size now. One opened while others were restored was sized when the pane was wide; the resizes as
  // the panes were laid out came while it was still connecting, with no channel to take them, and were lost -- it drew
  // at the old width until a zoom resized it again.
  if (state.kind === "ready") refitVisiblePanes();
  if (state.kind === "closed" && cutOff(state) && was?.kind === "ready") {
    droppedUp.add(key);
    const entry = terminals.get(key);
    const stale = entry ? accountLines(screenLines(entry.term)) : [];
    if (stale.length > 0) staleLines.set(key, stale);
  } else if (state.kind === "ready" && droppedUp.delete(key)) {
    // Back after a drop: what was read from its screen before is read again, without those lines (pastDrop).
    const meta = sessionMeta.get(key);
    if (meta) sessionMeta.set(key, { ...meta, limited: false, trouble: undefined });
  }
  // A chat on screen whose connection dropped stays, and comes back by itself (its tries counted on); back up, or closed
  // by the person, it is a chat as any; one that fails for another reason on the way shows that reason.
  if (state.kind === "closed" && cutOff(state) && (lostChats.has(key) || (chatViews.has(key) && chatCapable(key) && chatViewOn(localStorage.getItem("chatView")) && workspace.visibleSessions().has(key)))) {
    // A new drop (from up, or after the tries had stopped on another reason): that reason is old, the tries start over.
    if (lostWhy.delete(key) || was?.kind === "ready") reconnectTries.delete(key);
    lostChats.add(key);
    keepReconnecting(key);
  } else if (state.kind === "ready" || (state.kind === "closed" && state.reason === "closed_by_user")) chatBack(key);
  else if (state.kind === "closed" && lostChats.has(key)) lostWhy.set(key, reasonText(state.reason));
  const noteGone = state.kind === "ready" && sessionNotes.delete(key);
  // Whether the session is up decides whether its chat covers its terminal (showsChat).
  if (chatCapable(key) && workspace.visibleSessions().has(key)) renderPanesFollowingFocus();
  else if (noteGone) renderPanes();
  if (state.kind === "closed" && state.reason !== "closed_by_user") failedAt.set(key, Date.now());
  renderRail();
  if (state.kind === "ready" || state.kind === "closed") void refreshUsage();
});
// A folder registered, a machine removed, a capability learned on connect --
// the window used to keep the list it started with until something it did
// itself returned a fresh one, so a machine could sit missing for hours.
cockpit.onNodes((list) => {
  nodes = list;
  // Folders taken off elsewhere (the phone): their sessions, already ended in main, go here too.
  const gone = [...terminals.keys()].filter((key) => key.includes("::") ? !findByKey(key) : !nodes.some((node) => node.id === key));
  if (gone.length > 0) {
    forgetSessions((key) => gone.includes(key));
    saveLayout();
  }
  setPins(livePins(pins, nodes));
  renderRail();
});
cockpit.onAgentGone((key, gone) => {
  const activity = activityOf(key);
  activity.agentGone = gone;
  // Nobody is left to answer, or to work: a turn cut off reads "busy" for good, and the next AI would inherit it.
  if (gone) activity.waiting = activity.working = false;
  renderRail();
  updateWorkflowBadge();
});
cockpit.onShareChanged(async (nodeId, heal, restart) => {
  shares.set(nodeId, await cockpit.shareStatus(nodeId));
  for (const key of heal) {
    if (!terminals.has(key)) continue;
    mcpRestart.set(key, "heal");
    restartWhenIdle(key);
  }
  for (const key of restart) if (terminals.has(key) && !mcpRestart.has(key)) mcpRestart.set(key, "share");
  if (heal.length > 0 || restart.length > 0) renderPanes();
  renderRail();
  if (!mapHost.hidden) void refreshMap();
});
// A local transcript changed on disk -- drop its cached read so the TTL
// cannot suppress the re-read the OS just told us is due.
cockpit.onTranscript((nodeId, repoId) => {
  workflowFetches.delete(sessionKey(nodeId, repoId));
  void refreshWorkflowGraphData(nodes);
});

// Once a frame at most: dragging the window's edge fires this many times a frame, each fit a resize sent to every session.
let resizeFrame = 0;
window.addEventListener("resize", () => {
  if (resizeFrame) return;
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0;
    refitVisiblePanes();
    if (mapHost.hidden === false) void refreshMap();
  });
});

// --- session restore ----------------------------------------------------

/**
 * After Lepons closed, properly or not: asks whether to put the panes back
 * as they were, then reopens each session. A machine that is down or no
 * longer listed costs only its own panes -- the rest still come back, and
 * what did not is named afterwards, its pane left in place to retry from.
 * `resume`: Lepons restarted into an update, so what was open just carries on.
 */
async function offerRestore(saved: SavedLayout, clean: boolean, resume: boolean): Promise<void> {
  const planOf = () => restorable(saved, (key) => findByKey(key) !== undefined, (id) => nodes.some((node) => node.id === id));
  let plan = planOf();
  if (plan.sessions.length === 0 && plan.files === 0) return;
  const dialog = el<HTMLDialogElement>("restoreDialog");
  const text = el<HTMLParagraphElement>("restoreText");
  el<HTMLElement>("restoreTitle").textContent = t(clean ? "restore.titleClean" : "restore.title");
  const label = (key: string) => {
    const found = findByKey(key);
    return found ? `${machineLabel(found.node)} · ${found.repo.label}${found.terminal ? ` · ${t("session.shell")}` : ""}` : key;
  };
  const tabRows = leaves(plan.tree).flatMap((leaf) => leaf.tabs.flatMap((tab) => (tab.kind === "file" ? [`· ${tab.file.name}`]
    : tab.kind === "changes" ? [`· ${t("changes.tab")} · ${findByKey(sessionKey(tab.changes.nodeId, tab.changes.repoId))?.repo.label ?? tab.changes.repoId}`]
    : tab.kind === "web" ? [tab.web.file !== undefined ? `· ${baseName(tab.web.file)}` : `· ${projectLabel(tab.web.nodeId)} · ${hostLabel(tab.web.url) || tab.web.url}`] : [])));
  // Six tabs on one PC's dev server are one row, ×6; the same address on two PCs stays two rows.
  const rowCounts = new Map<string, number>();
  for (const row of tabRows) rowCounts.set(row, (rowCounts.get(row) ?? 0) + 1);
  text.textContent = [
    t("restore.body", { count: String(plan.sessions.length + plan.files) }),
    ...plan.sessions.map((key) => `· ${label(key)}`),
    ...[...rowCounts].map(([row, n]) => (n > 1 ? `${row} ×${n}` : row)),
    ...(plan.gone.length > 0 ? [t("restore.gone", { count: String(plan.gone.length) })] : []),
  ].join("\n");
  // "Always" skips the question after a normal close; a crash still asks,
  // since what was open may be what brought it down.
  const always = el<HTMLInputElement>("restoreAlways");
  always.checked = false;
  el<HTMLElement>("restoreAlwaysRow").hidden = !clean;
  dialog.returnValue = "";
  const choice = resume || (clean && localStorage.getItem("restoreAlways") === "1") ? "restore" : await new Promise<string>((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true });
    dialog.showModal();
  });
  if (choice !== "restore") return;
  if (always.checked) localStorage.setItem("restoreAlways", "1");

  // A Claude typed in a terminal ended with Lepons, and the terminal comes back empty: its talk goes on in the folder's Claude Code tab.
  // Not where something came up meanwhile (another terminal's Claude moved in, the phone opened it): that one stays.
  const talks = Object.fromEntries(Object.entries(await cockpit.cutOffTalks(terminalFolders(saved)).catch((): Record<string, string> => ({}))).filter(([key]) => !sessionRunning(key)));
  if (Object.keys(talks).length > 0) {
    saved = asClaude(saved, Object.keys(talks));
    plan = planOf();
  }
  workspace.restore(plan.tree as PaneNode);
  for (const key of plan.sessions) terminalFor(key);
  const executorOf = (key: string): Executor => {
    const found = findByKey(key)!;
    return (saved.executors[key] as Executor | undefined) ?? (found.terminal ? "shell" : found.node.agent);
  };
  // A PC set not to connect at start keeps its panes, each waiting for a click.
  const manual = (key: string) => findByKey(key)!.node.autoConnect === false;
  for (const key of plan.sessions.filter(manual)) {
    sessionExecutors.set(key, executorOf(key));
    sessionNotes.set(key, { text: t("restore.manual", { machine: machineLabel(findByKey(key)!.node) }), actions: [[t("session.connect"), () => void reopen(key)]] });
  }
  showView("terminal");
  for (const file of workspace.files()) mountFileTab(file);
  for (const changes of workspace.changes()) mountChangesTab(changes);
  for (const web of workspace.webs()) mountWebTab(web);
  renderPanes();

  startLayoutSaves();
  // All at once: one machine timing out should not hold up the others.
  const results = await Promise.all(plan.sessions.filter((key) => !manual(key)).map(async (key) => {
    const found = findByKey(key)!;
    const executor = executorOf(key);
    sessionExecutors.set(key, executor);
    states.set(key, { kind: "connecting" });
    saveLayout();
    renderRail();
    const view = terminalFor(key);
    const bypass = found.bot !== undefined || localStorage.getItem("bypassPermissions") === "1";
    const talk = talks[key];
    const opened = talk !== undefined
      ? await cockpit.restartSession(found.node.id, found.repo.id, view.term.cols, view.term.rows, executor, { own: talk }, bypass)
      : await cockpit.openSession(found.node.id, found.repo.id, view.term.cols, view.term.rows, executor, true, bypass, found.terminal, undefined, found.bot);
    if (talk !== undefined && opened.kind === "ready") showToast(t("outside.tabMoved", { folder: found.repo.label }), 10_000);
    states.set(key, opened);
    if (opened.kind === "ready" && !found.terminal) readBadge(found.node.id, found.repo.id);
    renderRail();
    return { key, opened, executor };
  }));
  // Agents missing on any of them: asked once, for all of them together,
  // and left out of the summary below, which would only say it again.
  await afterOpen(results);
  const failed = results.filter(({ opened }) => opened.kind !== "ready" && !(opened.kind === "closed" && opened.reason === "agent_missing"));
  if (failed.length === 0) return;
  // Said once, in one place, rather than left for the operator to find pane by pane.
  text.textContent = [
    t("restore.partial", { ok: String(results.filter(({ opened }) => opened.kind === "ready").length), failed: String(failed.length) }),
    ...failed.map(({ key, opened }) => `· ${label(key)} — ${opened.kind === "closed" ? reasonText(opened.reason) : t("state.connecting")}`),
    t("restore.retry"),
  ].join("\n");
  el<HTMLElement>("restoreTitle").textContent = t("restore.partialTitle");
  el<HTMLButtonElement>("restoreYes").hidden = true;
  el<HTMLButtonElement>("restoreNo").textContent = t("common.close");
  dialog.showModal();
}

// So the empty pane-root's .paneSlot exists in the DOM from the start --
// otherwise a file preview opened before any session has ever been
// activated (activate() is what first calls renderPanes()) finds no slot
// to pin itself to and never gets positioned.
renderPanes();

cockpit.listNodes().then(async (loaded) => {
  nodes = loaded;
  setPins(livePins(pins, nodes));
  renderRail();
  await Promise.all(
    loaded.map(async (node) => {
      shares.set(node.id, await cockpit.shareStatus(node.id));
    }),
  );
  // A remote PC with no usable key makes this throw; the badges can wait for
  // the map, but the first-run tour below cannot be skipped over it.
  shareMap = await cockpit.mapState().catch(() => undefined);
  renderRail();
  // An empty screen is an invitation to act: a first install gets the tour,
  // then the prerequisites rather than a blank pane. Only a first install --
  // someone updating already has machines, and is not shown it unasked.
  // The last run's panes are offered back whether it closed or crashed; the
  // title says which.
  const last = await cockpit.lastLayout();
  const fileProject = (nodeId: string, path: string) =>
    projectOfFile(nodes.find((node) => node.id === nodeId)?.repos ?? [], nodeId, path);
  const saved = last.layout ? readLayout(last.layout, fileProject) : null;
  if (saved) await offerRestore(saved, last.clean, last.resume === true);
  startLayoutSaves();
  // See startTour for every case.
  if (nothingSetUp(loaded)) {
    if (localStorage.getItem("tourDone") === null) await startTour();
    if (nothingSetUp(nodes)) await openGuide();
  } else {
    localStorage.setItem("tourDone", "1");
  }
  // Last, so a restored layout does not replace the pane it opens in.
  openWithLepons(await cockpit.takeOpenWith());
}).finally(startLayoutSaves);
