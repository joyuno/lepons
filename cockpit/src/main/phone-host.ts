import type { BrowserWindow, IpcMain, WebContents } from "electron";
import { randomUUID } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { homedir, hostname, tmpdir } from "node:os";
import { join } from "node:path";

import { toDataURL } from "qrcode";

/** H, so the Lepons icon laid over the middle of a QR still leaves it readable. */
export const QR_OPTIONS = { errorCorrectionLevel: "H", margin: 2 } as const;

import { agents, delegateAgents, isAgentKind, type Executor } from "../agent/agents.ts";
import { decisionChoice, mentionsIn, withMentionNote } from "../agent/bot-collab.ts";
import { parseWhen } from "../agent/schedule.ts";
import { botProfilePath, type Bot } from "../agent/bots.ts";
import { keyAiLabel } from "../agent/local-llm.ts";
import type { BotNames } from "../workflow/owner.ts";
import { t } from "../i18n/i18n.ts";
import { hashPassword, PhoneAuth } from "../phone/auth.ts";
import type { Machine } from "../machine/machine.ts";
import { maskForEgress } from "../mask/mask.ts";
import { answersFit } from "../phone/answer.ts";
import { askForm, formAsked, formFits, hookForm } from "../phone/ask.ts";
import { HELD, hookAnswerOf, withHeld, type PermissionWords } from "../phone/held.ts";
import { PHONE_EVENTS } from "../phone/contract.ts";
import { phoneMayOpen, viewable } from "../phone/docs.ts";
import { outsidePlaces, outsideSecret, printedIn, readOutside } from "../phone/outside.ts";
import { approvalPush, DUPLICATE_PUSH_MS, EXPO_PUSH_URL, newlyStopped, newlyWaiting, pushGate, pushTitle, pushTokenGone, schedulePush, stopPush, waitingPush, waitingState, type Waiting } from "../phone/push.ts";
import type { OutputRing } from "../phone/screen.ts";
import { auditLine, createPhoneApi, sessionId, type PhoneApi, type PhoneDeps } from "../phone/server.ts";
import { sessionCommands } from "../phone/suggest.ts";
import { matchTotp, newTotpSecret, otpauthUri } from "../phone/totp.ts";
import { readTurnOver } from "../workflow/turn.ts";
import { relayBridge } from "../relay/bridge.ts";
import { appendRelayLog, RelayClient, type RelaySocket, type RelayStatus } from "../relay/client.ts";
import { DEFAULT_SERVER, encodeQr, generateKeyPair, keyPairFromPrivate, newPairingSecret, newRoomId, validServer, type KeyPair } from "../relay/protocol.ts";
import type { Session } from "../session/state.ts";
import type { ApprovalAsk } from "../shared/approval.ts";
import type { PhoneApproval, PhoneApprovalAnswer, PhoneFeedItem, PhoneRoomItem, PhoneSwitchKind, PhoneTemplate } from "../phone/contract.ts";
import { botKey, botOfKey, channels, machineLabel, type BotRow, type FeedItem, type ScheduleDone, type NodeConfig, type PhoneAnswerResult, type PhoneAsk, type PhoneAskForm, type PhoneSession, type PhoneSettingsView, type PhoneSwitchReply, type SessionWorkflowResult } from "../shared/ipc.ts";
import { pcState } from "../shared/status.ts";
import type { HookHolds } from "./hook-holds.ts";
import type { agentAccounts } from "./setup-info.ts";
import { openSecret, PhoneStore, sealSecret, type NodeStore, type SecretBox } from "./stores.ts";

/** What the phone host needs from the app: its state, its window, and the way to a PC's disk. */
export interface PhoneHostDeps {
  userData: string;
  window: Pick<BrowserWindow, "isDestroyed"> & { webContents: Pick<WebContents, "send"> & Partial<Pick<WebContents, "on">> };
  ipcMain: Pick<IpcMain, "on" | "handle">;
  safeStorage: SecretBox;
  nodes: Pick<NodeStore, "list">;
  sessions: ReadonlyMap<string, Session>;
  screens: ReadonlyMap<string, { ring: OutputRing; cols: number; rows: number }>;
  sessionExecutor: ReadonlyMap<string, Executor>;
  shareOutages: ReadonlyMap<string, unknown>;
  /** When this PC was last typed on, by session key (the bots' scheduler waits for quiet). */
  lastInputAt: Map<string, number>;
  /** When a whole line (or one named key) last went in: a phone input leaves no draft on the prompt line. */
  lineSentAt: Map<string, number>;
  readTokenStats: PhoneDeps["tokenStats"];
  /** The phone app came to the front (its first stream opened). */
  phoneCameToFront?(): void;
  workflowOf(nodeId: string, repoId: string, full?: boolean, before?: number, bot?: string): Promise<SessionWorkflowResult>;
  accountsOf(node: NodeConfig): ReturnType<typeof agentAccounts>;
  machineOf(node: NodeConfig): Machine;
  /** A folder of `node` by id, the default 총괄's own too (index.ts repoOf); absent: node.repos only. */
  repoOf?(node: NodeConfig | undefined, repoId: string | null | undefined): NodeConfig["repos"][number] | undefined;
  /** Ends a session here and on its PC; throws when the PC cannot be told. */
  stopSessionKey(nodeId: string, key: string, anyway: true): Promise<boolean>;
  /** A bot's name from the slug in its session key. */
  botName?(nodeId: string, repoId: string, slug: string): string | undefined;
  /** The bots, and the 자동화 view's own buttons for them (index.ts): what the phone's 봇 tab reads and asks. */
  bots: {
    /** As the 자동화 view lists them (index.ts botRow). */
    list(): BotRow[];
    /** A 내 API 키 key's name, for a bot on an Anthropic key (never named as the subscription). */
    keyName?(id: string): string | undefined;
    busy(id: string): "running" | "waiting" | undefined;
    run(id: string, jobId?: string): Promise<void>;
    pause(id: string, paused: boolean): void;
    settleMissed(id: string, run: boolean): Promise<void>;
    /** Opens the bot's session (one open per session at a time: index.ts openOrRestart). */
    open(bot: Bot): Promise<unknown>;
    /** A bot made on the phone, the phone having asked: as the 자동화 form saves one, with no question on this PC. `template`: a TEMPLATES id. */
    create(form: { nodeId: string; repoId: string; name: string; role: string; executor: string; jobs: Array<{ when: string; instructions: string }>; handle?: string; template?: string }): Promise<ScheduleDone>;
    /** A listed bot's role and memory lines, read from its profile on its PC; undefined when that could not be read. */
    memory(id: string): Promise<{ role: string; memory: string[] } | undefined>;
    /** The folder's 만들기 도우미, made if need be, its session opened: that session's key, or undefined; never a question on the PC (PhoneDeps botHelper). */
    helper(nodeId: string, repoId: string): Promise<string | { error: "helper_file" } | undefined>;
    /** 내가 볼 것's open items, as the phone shows them. */
    feed(): PhoneFeedItem[];
    /** 봇 만들기's starting points, each with the picture a bot made from it would wear. */
    templates(): PhoneTemplate[];
  };
  /** The 지휘실: its record (undefined before it is up), and a line typed into it from the phone, 총괄 or @ as the PC routes it. */
  room: {
    items(): PhoneRoomItem[] | undefined;
    send(text: string): Promise<ScheduleDone>;
  };
  /** The AI requests waiting for a yes (main/approval.ts's line): the one on screen, and the phone's answer or look at it. */
  approvals: {
    current(): ApprovalAsk | undefined;
    reply(requestId: string, raw: unknown): boolean;
    seen(requestId: string): boolean;
  };
  /** The open ask_you cards, oldest first (botCollab.openDecisions), each with its bot's session key and name. */
  decisions(): Array<{ key: string; name: string; item: FeedItem }>;
  /** A card answered as the window's bot:feed-answer answers it (bots.ts answerFeed): `pick:<n>` or `text:<words>`. */
  feedAnswer(id: string, choice: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Claude's hook requests main holds (index.ts hookCards): shown to a phone whose app answers them (phoneHolds), and answered from it. */
  hooks: Pick<HookHolds, "cards" | "answer" | "answered">;
  /** Takes folders off the list, unasked: the asking was done where this was called from. */
}

/** A bot's card as the phone's ask form's id: feed ids are `f-<8 hex>`, which the form id's `[\w-]` takes. */
const DECISION = "decision-";
/** How soon the phone hears its input is kept when the window has not said "go" (phone-host write). */
export const PHONE_ACK_MS = 3000;
/** How long the window has to answer a switch (its menu, or a pick): within the phone's own 20 s. */
const PHONE_SWITCH_MS = 15_000;
/**
 * When main drops a phone input the window never answered for, and tells the window to drop it too: past the window's
 * own end (auto-type.ts AUTO_WAIT_MS + PHONE_HOLD_MAX), and three minutes more (a hidden window's timers run late).
 */
export const PHONE_GIVE_UP_MS = 13 * 60_000 + 15_000;

/**
 * A bot's open ask_you card as the session's ask: a one-question set the phone answers whole, its ★ kept; the helper's
 * proposal lists the bots it would make. Undefined past the form's four options: that card is answered on the PC.
 */
export function decisionAsk(name: string, item: FeedItem): PhoneAsk & { form: PhoneAskForm } | undefined {
  if (item.kind !== "decision" || item.options.length > 4) return undefined;
  const asked = [item.question, ...(item.proposal ?? []).map((p) => `@${p.handle} — ${p.intro} (${p.llm ?? agents[p.executor]?.label ?? p.executor})`)].join("\n").slice(0, 2000);
  const options = item.options.map((o) => ({ label: o.label.slice(0, 120), ...(o.detail ? { description: o.detail.slice(0, 200) } : {}) }));
  const form: PhoneAskForm = { id: DECISION + item.id, questions: [{
    header: name.slice(0, 40), question: asked.slice(0, 500), ...(asked.length > 500 ? { questionFull: asked } : {}), multiSelect: false, options,
    ...(item.recommended !== undefined ? { recommended: item.recommended } : {}),
  }] };
  // The phone takes a menu's id in hex only (validate.ts askOf); the form keeps the card's own, which POST /api/answer takes.
  return {
    id: Buffer.from(item.id).toString("hex").slice(0, 64), question: asked.slice(0, 300), ...(asked.length > 300 ? { questionFull: asked } : {}),
    options: options.map((o, i) => ({ n: i + 1, label: o.label, ...(o.description ? { detail: o.description } : {}) })), form,
  };
}

/** A held card gone to the terminal is drawn there ~0.6 s later; a permission's dialog may come a moment before its hook. */
const HELD_QUIET_MS = 5000;
/** How long a session can show the stop button after only background work is left. */
const MAIN_FREE_MS = 10_000;
/** A record read this soon after the phone told a session something may not show it yet: the prompt takes about 0.5 s to get there. */
const MAIN_TOLD_MS = 2000;
/** Wrong Authenticator codes in a row before the PC stops taking any, and for how long. */
const TWO_FACTOR_TRIES = 5;
const TWO_FACTOR_LOCK_MS = 5 * 60_000;

export interface PhoneHost {
  api: PhoneApi;
  /** What the phone API reads: the seam tests go through. */
  deps: PhoneDeps;
  /** Takes the relay link down when the app quits. */
  stop(): void;
  /** A scheduled run's result to the paired phone (schedulePush). */
  scheduleRan(id: string, title: string, body: string): void;
  /** The request on screen came or went: the phone's state again, and a push for a new one. */
  approvalChanged(): void;
  /** A phone is paired and let in, so it may answer a request too (from its 봇 tab, pushed or not). */
  phonePaired(): boolean;
  /** Paired, let in, and its app answers held hook cards (push-token prefs.holds): main need not hand them back to the terminal for it. */
  phoneHolds(): boolean;
  /** The held hook cards changed: the phone's state again, and a push for a new one. */
  heldChanged(): void;
  /** 숨김 폴더 보기: dot-named files and folders listed too, all but the secret ones (docs.ts hiddenAllowed). */
  showHidden(): boolean;
  /** This PC woke, was unlocked, or its network came back after `awayMs`: the relay link dials now rather than after its backoff (RelayClient.wake). */
  relayWake(why: "resume" | "unlock" | "online", awayMs?: number): void;
  /**
   * The PC's one Authenticator key -- the phone's login -- as a second check
   * for anything else: set up from either side, it is done for both.
   */
  twoFactor: TwoFactor;
}

export interface TwoFactor {
  /** A key is set and its code was once typed back right. */
  ready(): boolean;
  /** This code is the app's now, and was not used for this before. */
  check(code: string): boolean;
  /** A confirmed key was replaced: what it guarded was opened under a key that may not be the owner's. */
  onRenew(listener: () => void): void;
}

/** An AI's request as the phone shows it: the folder's name, not its path; each job's time read where the PC reads it. */
export function phoneApproval(ask: ApprovalAsk): PhoneApproval {
  const jobs = ask.kind === "bot" ? ask.jobs : [{ when: ask.when, instructions: ask.instructions }];
  return {
    id: ask.requestId, kind: ask.kind, editing: ask.kind === "bot" && ask.editing, source: ask.source, pc: ask.machine,
    folder: ask.folder.split(/[\\/]/).filter(Boolean).pop() ?? ask.folder,
    name: ask.name, executor: ask.executor, executors: delegateAgents.map((kind) => ({ kind, label: agents[kind].label })),
    role: ask.kind === "bot" ? ask.role : "",
    jobs: jobs.map((job) => {
      const read = parseWhen(job.when);
      return { ...("id" in job && job.id ? { id: job.id } : {}), when: job.when, ...(read.ok ? { at: read.when } : {}), instructions: job.instructions };
    }),
    canBot: ask.kind === "schedule" && ask.canBot, canSchedule: ask.kind === "bot" && ask.canSchedule,
    notes: ask.kind === "bot" ? ask.notes : ask.precheck ? [t("schedule.askPrecheck", { command: ask.precheck }).trim()] : [],
    until: ask.until,
    ...(ask.kind === "bot" && ask.handle ? { handle: ask.handle } : {}),
  };
}

/** The phone's answer in the shape the PC's dialog sends (approval.ts replyOf shapes and checks it, as it does the dialog's). */
export function approvalRaw(answer: PhoneApprovalAnswer): unknown {
  if (answer?.answer !== "allowed") return { answer: "refused" };
  const jobs: unknown[] = Array.isArray(answer.jobs) ? answer.jobs : [];
  if (answer.as === "schedule") {
    const job = (typeof jobs[0] === "object" && jobs[0] !== null ? jobs[0] : {}) as Record<string, unknown>;
    return { answer: "allowed", as: "schedule", name: answer.name, when: job.when, instructions: job.instructions };
  }
  return { answer: "allowed", as: answer.as, name: answer.name, executor: answer.executor, role: answer.role, jobs };
}

/** The phone side of the app: pushes, what a phone may read, pairing and the relay link, and their IPC handlers. */
export function startPhoneHost(deps: PhoneHostDeps): PhoneHost {
  const { userData, window, ipcMain, safeStorage, nodes, sessions, screens, sessionExecutor, shareOutages, lastInputAt, lineSentAt, readTokenStats, workflowOf, accountsOf, machineOf, stopSessionKey } = deps;

  // The sessions as the window sees them (see PhoneSession). A session that
  // turns to "waiting" here is the same turn the desktop notification fires
  // on, but the push goes out whether the window has focus or not: the
  // operator it is for is the one who is not at the desk.
  const phone = new PhoneStore(join(userData, "phone.json"));
  // The Authenticator key, sealed as the relay key is (sealSecret). One an
  // earlier build kept in the clear (bare base32, never "safe:"/"plain:") is
  // sealed on this start, so the phone's existing setup keeps working.
  const kept = phone.get().totpSecret;
  if (kept !== undefined && !/^(safe|plain):/.test(kept)) phone.set({ totpSecret: sealSecret(Buffer.from(kept), safeStorage) });
  /** Undefined when there is none, or it no longer opens (another OS user, a new keyring): set up again then. */
  const totpSecret = (): string | undefined => {
    const sealed = phone.get().totpSecret;
    return sealed === undefined ? undefined : openSecret(sealed, safeStorage)?.toString("utf8");
  };
  /** The last 30-second step a twoFactor code was taken for: one code opens once. */
  let usedStep = -1;
  let twoFactorMisses = 0;
  let twoFactorLockedUntil = 0;
  const twoFactorMiss = () => {
    if (++twoFactorMisses < TWO_FACTOR_TRIES) return;
    twoFactorMisses = 0;
    twoFactorLockedUntil = Date.now() + TWO_FACTOR_LOCK_MS;
  };
  /** Told when a key whose code was typed back is replaced. */
  const renewed = new Set<() => void>();
  const phoneAuth = new PhoneAuth(phone.get().sessions, (sessions) => phone.set({ sessions }));
  let phoneSessions: PhoneSession[] = [];
  let phoneProblem: PhoneSettingsView["problem"];
  let phoneCount = 0;
  const repoOf = (node: NodeConfig | undefined, repoId: string | null | undefined) =>
    deps.repoOf ? deps.repoOf(node, repoId) : node?.repos.find((candidate) => candidate.id === repoId);
  /** The node and folder behind a phone session, from the window's snapshot. */
  const phoneSessionPlace = (key: string) => {
    const session = phoneSessions.find((candidate) => candidate.key === key);
    const node = nodes.list().find((candidate) => candidate.id === session?.nodeId);
    const repo = repoOf(node, session?.repoId);
    return node && repo ? { node, repo } : undefined;
  };
  const phoneCache = new Map<string, { at: number; value: Promise<unknown> }>();
  const showHidden = () => phone.get().showHidden === true;
  const phoneCached = <T>(key: string, make: () => Promise<T>): Promise<T> => {
    const hit = phoneCache.get(key);
    if (hit && Date.now() - hit.at < 60_000) return hit.value as Promise<T>;
    // A failure is not kept: the next ask tries again.
    const value = make().catch(() => {
      phoneCache.delete(key);
      return [] as unknown as T;
    });
    phoneCache.set(key, { at: Date.now(), value });
    return value;
  };
  /** Which record a session's agent keeps, if any: what it launched with, as workflowOf reads it. */
  const recordFormat = (key: string, node: NodeConfig) => {
    const executor = sessionExecutor.get(key) ?? node.agent;
    return isAgentKind(executor) ? agents[executor].can.transcript : null;
  };
  /** Whose record a session reads: its bot's, by slug or, for those from before slug, by name (owner.ts); none, a person's. */
  const recordOwner = (key: string, place: { node: NodeConfig; repo: { id: string } }): BotNames | undefined => {
    const slug = botOfKey(key);
    return slug === undefined ? undefined : [slug, deps.botName?.(place.node.id, place.repo.id, slug) ?? slug];
  };
  /** Each session's last read workflow and its record's stamp: an unchanged record is not read or parsed again. */
  const phoneFlows = new Map<string, { stamp: string; result: SessionWorkflowResult }>();
  /**
   * Each session's AskUserQuestion set while the menu shows one: from the file Claude's hook saved as it asked
   * (phone/ask.ts hookForm), else read from its record (askForm). Once per set, over SSH too, and again a few times, as
   * the questions can show before either is there. Dropped when the menu goes, with the hook's file, so the same
   * questions asked again are read again; read again when the menu shows another set.
   */
  const askForms = new Map<string, { form?: PhoneAskForm; reading: boolean; drop?: () => void }>();
  /** The window is told each set as it is read, and when it goes: the chat's card shows what a short pane hides. */
  const tellForm = (key: string, form: PhoneAskForm | undefined) => {
    if (!window.isDestroyed()) window.webContents.send(channels.askForm, key, form);
  };
  const readAskForms = (list: PhoneSession[]): void => {
    // A session gone from the list (closed) lets go of its set as one whose menu went: its key may come back.
    const listed = new Set(list.map((session) => session.key));
    const gone = [...askForms.keys()].filter((key) => !listed.has(key)).map((key) => ({ key, ask: undefined, askUser: undefined }));
    for (const { key, ask, askUser } of [...list, ...gone]) {
      const kept = askForms.get(key);
      if (!ask || !askUser) {
        kept?.drop?.();
        if (kept?.form) tellForm(key, undefined);
        askForms.delete(key);
        continue;
      }
      if (kept && (kept.reading || !kept.form || formFits(kept.form, ask))) continue;
      kept?.drop?.();
      if (kept?.form) tellForm(key, undefined);
      const entry: { form?: PhoneAskForm; reading: boolean; drop?: () => void } = { reading: true };
      askForms.set(key, entry);
      const place = phoneSessionPlace(key);
      if (!place || recordFormat(key, place.node) !== "claude") {
        entry.reading = false;
        continue;
      }
      const machine = machineOf(place.node);
      const fits = (form: PhoneAskForm | undefined): form is PhoneAskForm => {
        const now = phoneSessions.find((session) => session.key === key)?.ask;
        return form !== undefined && now !== undefined && formFits(form, now);
      };
      const found = async (): Promise<{ form: PhoneAskForm; drop?: () => void } | undefined> => {
        // One saved in a folder inside this one may be another session's: only when the screen asks it, word for word.
        const asked = (form: PhoneAskForm, inside: boolean) => {
          const now = phoneSessions.find((session) => session.key === key)?.ask;
          return inside ? now !== undefined && formAsked(form, now) : fits(form);
        };
        const hooked = hookForm(await machine.askHooks().catch(() => []), place.repo.path, machine.windows, asked);
        if (hooked) return { form: hooked.form, drop: () => void machine.dropAskHook(hooked.name).catch(() => undefined) };
        const jsonl = await machine.record("claude", place.repo.path, recordOwner(key, place)).catch(() => undefined);
        const form = jsonl === undefined ? undefined : askForm(jsonl);
        return fits(form) ? { form } : undefined;
      };
      // Still none after the last try: no form, and the phone goes question by question.
      const attempt = (left: number): void => {
        void found().then((got) => {
          if (askForms.get(key) !== entry) return;
          if (got) {
            Object.assign(entry, got, { reading: false });
            tellForm(key, got.form);
            api.changed();
          } else if (left > 0) setTimeout(() => attempt(left - 1), 1500);
          else entry.reading = false;
        });
      };
      attempt(4);
    }
  };
  /** Each question set's typing the window was asked for (POST /api/answer), by request id: told how it went. */
  const pendingAnswers = new Map<string, (result: PhoneAnswerResult) => void>();
  ipcMain.on(channels.phoneAnswerReply, (_event, requestId: string, result: PhoneAnswerResult) => pendingAnswers.get(requestId)?.(result));
  /** Each switch (its menu, or a pick) the window was asked for (GET and POST /api/switch), by request id. */
  const pendingSwitches = new Map<string, (reply: PhoneSwitchReply) => void>();
  ipcMain.on(channels.phoneSwitchReply, (_event, requestId: string, reply: PhoneSwitchReply) => pendingSwitches.get(requestId)?.(reply));
  const askSwitch = (key: string, pick?: { kind: PhoneSwitchKind; id: string }): Promise<PhoneSwitchReply | { error: "timeout" }> => {
    if (window.isDestroyed()) return Promise.resolve({ error: "offline" });
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const done = (reply: PhoneSwitchReply | { error: "timeout" }) => {
        clearTimeout(timer);
        pendingSwitches.delete(requestId);
        resolve(reply);
      };
      const timer = setTimeout(() => done({ error: "timeout" }), PHONE_SWITCH_MS);
      pendingSwitches.set(requestId, done);
      window.webContents.send(channels.phoneSwitch, requestId, key, pick);
    });
  };
  /** Each phone input waiting on the person at the window (onPhoneInputWait), by request id: where, what, and the phone's mark. */
  const pendingInputs = new Map<string, { key: string; pieces: string[]; n?: string; answer: (step: "go" | "queued" | "gone") => void }>();
  ipcMain.on(channels.phoneInputReply, (_event, requestId: string, step: "go" | "queued" | "gone") => pendingInputs.get(requestId)?.answer(step));
  // A window that loads again, or whose page died, has lost the lines it held: each dropped, and the phone told.
  const dropWaits = () => [...pendingInputs.values()].forEach((one) => one.answer("gone"));
  window.webContents.on?.("did-finish-load", dropWaits);
  window.webContents.on?.("render-process-gone", dropWaits);
  /** The phone's marks of texts typed lately: one sent again after its answer was lost is not typed twice. ponytail: the last 50. */
  const typedMarks: string[] = [];
  /** Per session, the phone's lines told kept and then dropped by the window, newest last (PhoneSession dropped). ponytail: the last 20 each. */
  const phoneDropped = new Map<string, string[]>();
  /** Working sessions whose main AI's turn is over (turnOver), as last read. */
  let mainFree = new Set<string>();
  /** When the phone last told each session something (MAIN_TOLD_MS). */
  const mainToldAt = new Map<string, number>();
  /** The .md files last listed per session: the only ones the phone may read. */
  const phoneDocs = new Map<string, { root: string; nodeId: string; files: Set<string> }>();
  /**
   * A push (waiting, or all done; phone/push.ts): through Expo's push
   * service to the paired phone's token, and only while the phone switch is
   * on. Content-free: the PC's name and the opaque session id, never the
   * folder or agent output. Failures are only logged; a token Expo calls
   * DeviceNotRegistered is dropped.
   */
  /** The request a push last went out for: one push a request, however often the state changes. */
  let pushedApproval: string | undefined;
  const pushTo = (): string | undefined => phone.get().allowed === true ? phone.get().relay?.phone?.pushToken : undefined;
  const sendPush = async (to: string, sent: { data: Record<string, unknown> }): Promise<boolean> => {
    try {
      // Which PC it is from, for a phone paired with several: its key's first bytes, public and the same across pairings.
      // Read, never made here: making one forgets the paired phone (relayPcKey).
      const sealed = relaySettings().pcKey;
      const raw = sealed === undefined ? undefined : openSecret(sealed, safeStorage);
      if (raw?.length === 32) sent.data = { ...sent.data, pc: Buffer.from(keyPairFromPrivate(raw).publicKey).toString("hex").slice(0, 16) };
      const response = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify(sent),
        signal: AbortSignal.timeout(10_000),
      });
      const reply = await response.json().catch(() => undefined) as { data?: unknown } | undefined;
      const paired = phone.get().relay?.phone;
      if (pushTokenGone(reply) && paired?.pushToken === to) phone.set({ relay: { ...phone.get().relay, phone: { ...paired, pushToken: undefined } } });
      if (!response.ok) console.log(`phone push: ${response.status}`);
      return response.ok && [reply?.data].flat().some((ticket) => (ticket as { status?: unknown } | null)?.status === "ok");
    } catch (error) {
      console.log(`phone push: ${error instanceof Error ? error.name : "failed"}`);
      return false;
    }
  };

  type SessionNotice = { scope: string; state: string };
  const notified = new Map<string, { at: number; state: string; order: number }>();
  const sending = new Set<string>();
  let pushOrder = 0;
  const freshNotice = (to: string, { scope, state }: SessionNotice): boolean => {
    const recent = notified.get(JSON.stringify([to, scope]));
    return !sending.has(JSON.stringify([to, scope, state])) &&
      (recent?.state !== state || Date.now() - recent.at >= DUPLICATE_PUSH_MS);
  };
  // Count each session in a grouped push and start its clock only when Expo accepts the message.
  const sendSessionPush = <T extends SessionNotice>(list: T[], message: (to: string, fresh: T[]) => { data: Record<string, unknown> }): void => {
    const to = pushTo();
    if (to === undefined) return;
    for (const [key, notice] of notified) if (Date.now() - notice.at >= DUPLICATE_PUSH_MS) notified.delete(key);
    const fresh = list.filter((notice) => freshNotice(to, notice));
    if (fresh.length === 0) return;
    const order = ++pushOrder;
    for (const { scope, state } of fresh) sending.add(JSON.stringify([to, scope, state]));
    void sendPush(to, message(to, fresh)).then((accepted) => {
      const at = Date.now();
      for (const { scope, state } of fresh) {
        sending.delete(JSON.stringify([to, scope, state]));
        const key = JSON.stringify([to, scope]);
        if (accepted && (notified.get(key)?.order ?? 0) < order) notified.set(key, { at, state, order });
      }
    });
  };

  /** The phone app is open on a live link. Typing at the PC holds nothing back: the owner answers on whichever is at hand. */
  const looking = (): boolean => api.looking() === true;
  // The folder and its AI (the owner's choice, 11/10), and another PC only by a
  // name the operator gave it: an unnamed remote PC's label is its address.
  // Never what the AI wrote: the push goes through Expo, Apple and Google.
  const titleOf = (session: PhoneSession): string => {
    const node = nodes.list().find((candidate) => candidate.id === session.nodeId);
    const kind = sessionExecutor.get(session.key);
    return pushTitle(session.folder, isAgentKind(kind) ? agents[kind].label : undefined, node?.kind === "local" ? undefined : node?.name?.trim() || undefined);
  };
  const asksLine = { approve: "phone.pushApprove", choose: "phone.pushChoose" } as const;
  /** A partial repaint can lose a menu while the session still waits. Only the push keeps the last readable question. */
  let waitingSessions: PhoneSession[] = [];
  // Best effort: a phone that misses one push still has the list.
  const waitingTurned = pushGate({
    now: Date.now,
    later: (run, ms) => void setTimeout(run, ms).unref(),
    looking,
    // One whose limit is on screen has the stop push instead: one ring, not two.
    waiting: () => {
      const to = pushTo();
      if (to === undefined) return [];
      return waitingSessions.filter((session) => !session.limited)
        .map((session): Waiting & SessionNotice => {
          const title = titleOf(session);
          return {
            scope: `wait:${session.key}`, state: JSON.stringify([title, waitingState(session)]), session: sessionId(session.key),
            title, asks: session.asks ?? "choose", autoAt: session.auto?.at,
          };
        }).filter((notice) => freshNotice(to, notice));
    },
    send: (waiting) => sendSessionPush(waiting, (to, list) => {
      if (list.length > 1) {
        const count = (asks: Waiting["asks"]) => list.filter((one) => one.asks === asks).length;
        const kinds = [["approve", "phone.pushKindApprove"], ["choose", "phone.pushKindChoose"]] as const;
        const tally = kinds.filter(([asks]) => count(asks) > 0).map(([asks, key]) => t(key, { n: count(asks) })).join(", ");
        return waitingPush(to, `${t("phone.pushBodyMany", { n: list.length })} · ${tally}`);
      }
      const first = list[0]!;
      // When it answers itself, if nobody does: the time only, never the option's words.
      const auto = first.autoAt === undefined ? "" : ` · ${t("phone.pushAuto", { time: new Date(first.autoAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) })}`;
      return waitingPush(to, `${t(asksLine[first.asks])}${auto}`, first.session, first.title);
    }),
  });

  /** The paired phone's app answers held hook cards, and the phone switch is on: it is shown them (held.ts withHeld). */
  const phoneShows = (): boolean => phone.get().allowed === true && phone.get().relay?.phone?.holds === true;
  /**
   * And it takes pushes, so a question kept for it is heard of: only then does main keep held questions from the
   * terminal (hook-holds.ts keepAsks). With no push token, nobody would hear of one held out of sight.
   */
  const phoneHolds = (): boolean => phoneShows() && pushTo() !== undefined;
  /**
   * Per session: when its held card went without an answer (to the terminal, which asks the same again a moment later),
   * or came over a question already waiting (a permission drawn before its hook): the same question in another
   * reading, so no second push within HELD_QUIET_MS -- its state is taken as the one pushed -- but only if the reading
   * it replaces (`state`, as notified keeps it) was pushed or is on its way: one still held back (pushGate) goes.
   * Marked only while the phone is shown held cards: an older app never saw one, and its pushes stay as they were.
   */
  const heldMoved = new Map<string, { at: number; state: string }>();
  const noticeState = (session: PhoneSession) => JSON.stringify([titleOf(session), waitingState(session)]);
  const markMoved = (key: string, at: number) => {
    const was = waitingSessions.find((session) => session.key === key);
    if (was) heldMoved.set(key, { at, state: noticeState(was) });
  };
  const permissionWords = (): PermissionWords => ({ ask: (tool) => t("bots.perm.ask", { tool }), allow: t("bots.perm.allow"), always: t("bots.perm.always"), deny: t("bots.perm.deny") });
  /** Per session: the screen's ask a held card was answered over, hidden until the screen reads another one. */
  const answeredOver = new Map<string, string>();
  let heldBefore: ReturnType<PhoneHostDeps["hooks"]["cards"]> = [];
  /** The sessions as a phone that answers held cards sees them; as they are for any other. */
  const heldView = <T extends PhoneSession>(list: T[]): T[] => {
    if (!phoneShows()) return list;
    const cards = deps.hooks.cards();
    const words = permissionWords();
    return list.map((session) => withHeld(session, cards, words, answeredOver.get(session.key)));
  };
  /** The sessions waiting now, held cards counted: whether one began waiting or asks something new (a push). */
  const sawWaiting = (list: PhoneSession[]): boolean => {
    const previous = new Map(waitingSessions.map((session) => [session.key, session]));
    const waiting = heldView(list).filter((session) => session.mood === "waiting").map((session) => {
      const last = previous.get(session.key);
      return !session.ask && last?.ask ? { ...session, asks: last.asks, ask: last.ask } : session;
    });
    const now = Date.now();
    const to = pushTo();
    const fresh = newlyWaiting(waitingSessions, waiting).filter((session) => {
      const moved = heldMoved.get(session.key);
      if (to === undefined || moved === undefined || now - moved.at >= HELD_QUIET_MS) return true;
      const key = JSON.stringify([to, `wait:${session.key}`]);
      if (notified.get(key)?.state !== moved.state && !sending.has(JSON.stringify([to, `wait:${session.key}`, moved.state]))) return true;
      notified.set(key, { at: now, state: noticeState(session), order: pushOrder });
      return false;
    });
    waitingSessions = waiting;
    return fresh.length > 0;
  };
  const heldChanged = (): void => {
    const cards = deps.hooks.cards();
    const now = Date.now();
    for (const card of heldBefore) {
      if (cards.some((one) => one.id === card.id)) continue;
      if (!deps.hooks.answered(card.id)) {
        if (phoneShows()) markMoved(card.session, now);
        continue;
      }
      const ask = phoneSessions.find((session) => session.key === card.session)?.ask;
      if (ask) answeredOver.set(card.session, ask.id);
    }
    for (const card of cards) {
      if (heldBefore.some((one) => one.id === card.id)) continue;
      const was = waitingSessions.find((session) => session.key === card.session);
      if (phoneShows() && was?.ask && !was.ask.form?.id.startsWith(HELD)) markMoved(card.session, now);
    }
    heldBefore = cards;
    const turned = sawWaiting(phoneSessions);
    api.changed();
    if (turned) waitingTurned();
  };

  ipcMain.on(channels.phoneSnapshot, (_event, list: PhoneSession[]) => {
    if (!Array.isArray(list)) return;
    for (const [key, id] of answeredOver) if (list.find((session) => session.key === key)?.ask?.id !== id) answeredOver.delete(key);
    const turned = sawWaiting(list);
    const stopped = newlyStopped(phoneSessions, list);
    phoneSessions = list;
    readAskForms(list);
    for (const { key, mood } of list) if (mood !== "working") mainFree.delete(key);
    api.changed();
    if (turned) waitingTurned();
    // An AI that stopped on its own (the owner's choice, 11/10): at once, unless the phone is open.
    if (stopped.length && !looking()) {
      sendSessionPush(stopped.map((one) => ({
        ...one, scope: `stop:${one.session.key}`, state: JSON.stringify([one.why, titleOf(one.session), one.session.preview?.replace(/\s+/g, " ").trim(), one.session.summary?.progress?.since]),
      })), (to, fresh) => fresh.length > 1
        ? stopPush(to, "Lepons", t("phone.pushStoppedMany", { n: fresh.length }))
        : stopPush(to, titleOf(fresh[0]!.session), t(fresh[0]!.why === "failed" ? "phone.pushFailed" : "phone.pushLimit"), sessionId(fresh[0]!.session.key)));
    }
  });
  const phoneView = (): PhoneSettingsView => {
    const settings = phone.get();
    return {
      allowed: settings.allowed === true,
      showHidden: settings.showHidden === true,
      hasPassword: settings.passwordHash !== undefined,
      hasTotp: settings.totpSecret !== undefined,
      totpReady: settings.totpSecret !== undefined && settings.totpUnconfirmed !== true,
      ...(phoneProblem === undefined ? {} : { problem: phoneProblem }),
      phones: phoneCount,
      relay: {
        status: relayStatus.kind,
        ...(relayStatus.kind === "confirm" ? { code: relayStatus.code, label: relayStatus.label } : settings.relay?.phone ? { label: settings.relay.phone.label } : {}),
        paired: settings.relay?.phone !== undefined,
        server: relayServer(),
        ...(relayPairing ? { qr: relayPairing.qr, qrUntil: relayPairing.until } : {}),
      },
    };
  };
  const sendPhoneView = (): void => {
    if (!window.isDestroyed()) window.webContents.send(channels.phoneChanged, phoneView());
  };

  /**
   * The phone's input typed, the same write the window's own keystrokes make (a bot's; a person's the window types,
   * onPhoneInputWait). False: the session is not open to take it.
   */
  const typeNow = (key: string, pieces: string[]): boolean => {
    const session = sessions.get(key);
    if (session?.state.kind !== "ready") return false;
    const [first, ...rest] = pieces;
    session.write(first!);
    const at = Date.now();
    lastInputAt.set(key, at);
    // Text and its Enter, or a bare Enter, leave no draft; Esc, an arrow or a digit may sit on top of one typed at the PC.
    if (rest.length > 0 || first === "\r") lineSentAt.set(key, at);
    // After the text has landed, or the agent reads the Enter as part of it.
    if (rest.length > 0) setTimeout(() => sessions.get(key)?.write(rest.join("")), 300);
    told(key, pieces);
    return true;
  };
  /** A bot session's oldest open card the phone's form can carry, with that form. */
  const openCard = (key: string): { item: FeedItem; ask: PhoneAsk & { form: PhoneAskForm } } | undefined => {
    for (const { key: of, name, item } of deps.decisions()) {
      const ask = of === key ? decisionAsk(name, item) : undefined;
      if (ask) return { item, ask };
    }
    return undefined;
  };
  /** A line typed into a bot's chat that @-names other bots carries the note the PC's composer adds (renderer botChatDeps); a "/" command none. */
  const mentionNoted = (key: string, pieces: string[]): string[] => {
    const [text, enter] = pieces;
    if (pieces.length !== 2 || enter !== "\r" || text!.startsWith("/")) return pieces;
    return [withMentionNote(text!, mentionsIn(text!, deps.bots.list().filter((bot) => botKey(bot) !== key))), enter];
  };
  /** The phone's input once typed: told on the desktop and logged -- when, where, how many bytes, never the text. */
  const told = (key: string, pieces: string[]): void => {
    void appendFile(join(userData, "phone-audit.log"), auditLine(new Date(), key, pieces)).catch(() => undefined);
    if (!window.isDestroyed()) window.webContents.send(channels.phoneInput, key);
    // Told something, it is on it now. Typing at the desk shows at the next read.
    mainToldAt.set(key, Date.now());
    if (mainFree.delete(key)) api.changed();
  };

  const phoneDeps: PhoneDeps = {
    tokenStats: readTokenStats,
    credentials: () => ({ passwordHash: phone.get().passwordHash, totpSecret: totpSecret() }),
    sessions: () => heldView(phoneSessions.map((session) => {
      const kind = sessionExecutor.get(session.key);
      const form = askForms.get(session.key)?.form;
      // A bot that asked with ask_you has ended its turn: with no menu on screen, its oldest open card is its question.
      const card = !session.ask && botOfKey(session.key) !== undefined ? openCard(session.key) : undefined;
      return {
        ...session,
        ...(session.bot ? { bot: deps.botName?.(session.nodeId, session.repoId, session.bot) ?? session.bot } : {}),
        ...(session.ask && form ? { ask: { ...session.ask, form } } : {}),
        // Only a turn that ended waits on the person; one at work, or failed, says so still.
        ...(card ? { ...(session.mood === "done" || session.mood === "idle" ? { mood: "waiting" as const } : {}), ask: card.ask } : {}),
        ...(phoneDeps.isAgent(session.key) && isAgentKind(kind) ? { agentName: agents[kind].label } : {}),
        ...(session.mood === "working" && mainFree.has(session.key) && sessions.get(session.key)?.state.kind === "ready" ? { mainFree: true } : {}),
        ...(phoneDropped.has(session.key) ? { dropped: phoneDropped.get(session.key) } : {}),
      };
    })),
    // An agent's session, not a plain terminal's: the phone's chat and its
    // agent-only refusals go to agents; shell lines go to terminals (input.ts).
    isAgent: (key) => !key.endsWith("::terminal") && isAgentKind(sessionExecutor.get(key)),
    screen: (key) => {
      const screen = screens.get(key);
      return screen && sessions.has(key) ? { data: screen.ring.bytes().toString("utf8"), cols: screen.cols, rows: screen.rows } : undefined;
    },
    // What the rail's PC lamp says (shared/status.ts).
    pcs: () => nodes.list().map((node) => ({
      nodeId: node.id,
      label: machineLabel(node),
      state: pcState([...sessions].filter(([key]) => key === node.id || key.startsWith(`${node.id}::`)).map(([, s]) => s.state), shareOutages.has(node.id)),
    })),
    // Never over what the person at the PC is typing in that pane, nor onto a question come up since: the window types
    // it beside the screen it reads (onPhoneInputWait) and says so ("go"), or that it is kept ("queued", typed later), or
    // that it was dropped ("gone"). Kept is said here too, PHONE_ACK_MS on, whatever the window is doing (busy, throttled
    // behind other windows, or failed): the phone hears well within its 20 s, and is not left to fail and send again. A
    // line kept and then dropped is named on its session (phoneDropped), so the phone gives its words back. The same words
    // sent again while kept, or a text the phone marks as one already typed (`n`), are not typed twice. A bot's session
    // keeps its own rules.
    write: (key, pieces, n) => {
      if (sessions.get(key)?.state.kind !== "ready") return false;
      if (botOfKey(key) !== undefined) return typeNow(key, mentionNoted(key, pieces));
      if (window.isDestroyed()) return typeNow(key, pieces);
      if (n !== undefined && typedMarks.includes(n)) return true;
      // Words only (a key is one piece): a menu's down, down is two presses.
      const twin = pieces.length > 1 ? [...pendingInputs].find(([, one]) => one.key === key && one.pieces.length > 1 && ((n !== undefined && one.n === n) || one.pieces.join("\0") === pieces.join("\0")))?.[0] : undefined;
      if (twin !== undefined) return Promise.resolve({ queued: twin });
      const requestId = randomUUID();
      return new Promise((resolve) => {
        let answered = false;
        const answer = (step: "go" | "queued" | "gone") => {
          if (step !== "queued") {
            clearTimeout(ack);
            clearTimeout(giveUp);
            pendingInputs.delete(requestId);
            if (step === "go") {
              told(key, pieces);
              if (n !== undefined) typedMarks.splice(0, typedMarks.push(n) - 50);
            } else if (answered) {
              phoneDropped.set(key, [...phoneDropped.get(key) ?? [], requestId].slice(-20));
              api.changed();
            }
            if (!answered) resolve(step === "go");
          } else if (!answered) resolve({ queued: requestId });
          answered = true;
        };
        const ack = setTimeout(() => answer("queued"), PHONE_ACK_MS);
        const giveUp = setTimeout(() => {
          // The phone hears it was dropped and gets its words back: the window must never type it after that.
          if (!window.isDestroyed()) window.webContents.send(channels.phoneInputCancel, requestId);
          answer("gone");
        }, PHONE_GIVE_UP_MS);
        pendingInputs.set(requestId, { key, pieces, ...(n === undefined ? {} : { n }), answer });
        window.webContents.send(channels.phoneInputWait, requestId, key, pieces);
      });
    },
    // The window types it, beside the terminal it reads (renderer phoneAnswer): logged and told on the desktop as write is.
    answer: (key, formId, answers) => {
      // A bot's card: checked against that bot's open card here, then answered through the feed as the window's is.
      if (formId.startsWith(DECISION)) {
        const card = openCard(key);
        if (card?.ask.form.id !== formId) return Promise.resolve("stale");
        if (!answersFit(card.ask.form, answers)) return Promise.resolve("bad");
        const answer = answers[0]!;
        return deps.feedAnswer(card.item.id, decisionChoice("text" in answer ? { text: answer.text } : { pick: answer.picks[0]! }))
          .catch(() => ({ ok: false as const, error: "failed" }))
          .then((done): Awaited<ReturnType<PhoneDeps["answer"]>> => {
            if (done.ok) {
              told(key, [JSON.stringify(answers)]);
              return { ok: true };
            }
            // "stale" only when the card was answered or went meanwhile; any other refusal says why.
            const code = done.error.split(":")[0]!;
            return code === "paused" || code === "empty" ? code : code === "bad_pick" ? "bad" : ["gone", "already", "unknown_feed"].includes(code) ? "stale" : "failed";
          });
      }
      // A held card: answered as its chat card is (hook-holds.ts), nothing typed. The first answer wins, the PC's or this.
      if (formId.startsWith(HELD)) {
        const id = formId.slice(HELD.length);
        const late = () => Promise.resolve(deps.hooks.answered(id) ? "answered" as const : "stale" as const);
        const card = deps.hooks.cards().find((one) => one.id === id && one.session === key);
        if (!card) return late();
        const answer = hookAnswerOf(card, answers);
        if (!answer) return Promise.resolve("bad");
        if (!deps.hooks.answer(id, answer)) return late();
        told(key, [JSON.stringify(answers)]);
        return Promise.resolve({ ok: true });
      }
      const form = askForms.get(key)?.form;
      if (form?.id !== formId) return Promise.resolve("stale");
      if (!answersFit(form, answers)) return Promise.resolve("bad");
      if (sessions.get(key)?.state.kind !== "ready" || window.isDestroyed()) return Promise.resolve({ ok: false, step: 0, reason: "closed" });
      void appendFile(join(userData, "phone-audit.log"), auditLine(new Date(), key, [JSON.stringify(answers)])).catch(() => undefined);
      window.webContents.send(channels.phoneInput, key);
      mainToldAt.set(key, Date.now());
      const requestId = randomUUID();
      return new Promise<PhoneAnswerResult>((resolve) => {
        const timer = setTimeout(() => done({ ok: false, step: 0, reason: "timeout" }), 45_000);
        const done = (result: PhoneAnswerResult) => {
          clearTimeout(timer);
          pendingAnswers.delete(requestId);
          resolve(result);
        };
        pendingAnswers.set(requestId, done);
        window.webContents.send(channels.phoneAnswer, requestId, key, form, answers);
      });
    },
    phoneEvents: (key) => (phoneSessionPlace(key)?.node.kind === "local" ? PHONE_EVENTS.local : PHONE_EVENTS.remote),
    workflow: async (key, before) => {
      const session = phoneSessions.find((candidate) => candidate.key === key);
      if (!session || session.terminal) return { ok: false, reason: "no_transcript" };
      if (before !== undefined) return workflowOf(session.nodeId, session.repoId, true, before, botOfKey(session.key)).catch(() => ({ ok: false as const, reason: "no_transcript" as const }));
      const place = phoneSessionPlace(key);
      const format = place && recordFormat(key, place.node);
      const stamp = place && format ? await machineOf(place.node).recordStamp(format, place.repo.path, recordOwner(key, place)).catch(() => undefined) : undefined;
      const kept = phoneFlows.get(key);
      if (stamp !== undefined && kept?.stamp === stamp) return kept.result;
      // Stamped before the read: a record that moves between the two is only read once more.
      const result = await workflowOf(session.nodeId, session.repoId, true, undefined, botOfKey(session.key)).catch(() => ({ ok: false as const, reason: "no_transcript" as const }));
      if (stamp !== undefined && result.ok) phoneFlows.set(key, { stamp, result });
      else phoneFlows.delete(key);
      return result;
    },
    // The folder's .md files and nothing else. A file is read only if the
    // last listing named it: a listing holds regular files only (no
    // symlinks), so a phone cannot climb out of the folder by naming a path.
    docs: async (key) => {
      const session = phoneSessions.find((candidate) => candidate.key === key);
      const node = nodes.list().find((candidate) => candidate.id === session?.nodeId);
      const repo = repoOf(node, session?.repoId);
      if (!node || !repo) return [];
      const list = (await machineOf(node).viewableFiles(repo.path, showHidden())).sort().slice(0, 500);
      const previous = phoneDocs.get(key);
      const files = previous?.root === repo.path && previous.nodeId === node.id ? previous.files : new Set<string>();
      for (const file of list) files.add(file);
      phoneDocs.set(key, { root: repo.path, nodeId: node.id, files });
      return list;
    },
    doc: async (key, relative) => {
      const listed = phoneDocs.get(key);
      if (!listed?.files.has(relative) || !viewable(relative) || !relative.toLowerCase().endsWith(".md")) return undefined;
      const bytes = await phoneDeps.docBytes(key, relative);
      return bytes?.toString("utf8");
    },
    docBytes: async (key, relative) => {
      const listed = phoneDocs.get(key);
      if (!listed?.files.has(relative) || !phoneMayOpen(relative, showHidden())) return undefined;
      const node = nodes.list().find((candidate) => candidate.id === listed.nodeId);
      return node && machineOf(node).readInside(listed.root, relative, 20 * 1024 * 1024);
    },
    // Checked in this order: a place that keeps keys, then the record, then the file's real place.
    outside: async (key, printed) => {
      const place = phoneSessionPlace(key);
      const format = place && recordFormat(key, place.node);
      if (!place || !format) return undefined;
      const places = outsidePlaces(printed, place.node.kind === "local" ? homedir() : place.node.home);
      if (!places) return undefined;
      if (places.some(outsideSecret)) return "secret";
      const machine = machineOf(place.node);
      const record = await machine.record(format, place.repo.path, recordOwner(key, place)).catch(() => undefined);
      if (!record || !printedIn(record, printed)) return undefined;
      const found = await readOutside(machine, places, 20 * 1024 * 1024).catch(() => undefined);
      if (typeof found !== "object") return found;
      if (outsideSecret(found.path)) return "secret";
      const masked = maskForEgress(found.path.replace(/\\/g, "/"), found.bytes, key);
      return masked.binary ? found.bytes : masked.content;
    },
    // "/" and "@" for the phone's input box, asked once per session view
    // and kept a minute: the phone filters as the operator types.
    commands: (key) => phoneCached(`commands\0${key}`, async () => {
      const found = phoneSessionPlace(key);
      if (!found) return [];
      const { node, repo } = found;
      // The session's own agent, or nothing: a plain shell has no such commands.
      return sessionCommands(sessionExecutor.get(key) ?? node.agent, repo.path, node.home, machineOf(node));
    }),
    directory: async (key, relative) => {
      const found = phoneSessionPlace(key);
      if (!found) return undefined;
      const { node, repo } = found;
      // Left out what a read would refuse anyway: hidden and secret-shaped names.
      const entries = (await machineOf(node).listInside(repo.path, relative))
        ?.filter((entry) => phoneMayOpen(relative ? `${relative}/${entry.name}` : entry.name, showHidden()));
      if (!entries) return undefined;
      const previous = phoneDocs.get(key);
      const files = previous?.root === repo.path && previous.nodeId === node.id ? previous.files : new Set<string>();
      for (const entry of entries) if (!entry.directory) files.add(relative ? `${relative}/${entry.name}` : entry.name);
      phoneDocs.set(key, { root: repo.path, nodeId: node.id, files });
      return entries;
    },
    files: (key) => phoneCached(`files\0${key}`, async () => {
      const found = phoneSessionPlace(key);
      if (!found) return [];
      return machineOf(found.node).allFiles(found.repo.path, showHidden() && "safe");
    }),
    // The composer's clip, saved where a desktop paste for that PC goes (index.ts pasteImage):
    // its temp folder, readable by that account only, the path then typed into the agent.
    upload: async (key, name, bytes) => {
      const found = phoneSessionPlace(key);
      if (!found) return undefined;
      const { node } = found;
      const dir = node.kind === "local" ? tmpdir() : node.windows ? `${node.home}/AppData/Local/Temp` : "/tmp";
      const path = node.kind === "local" ? join(dir, name) : `${dir}/${name}`;
      const written = await machineOf(node).create(path, bytes).catch(() => ({ ok: false as const }));
      return written.ok ? path : undefined;
    },
    ...(deps.phoneCameToFront ? { streamOpened: deps.phoneCameToFront } : {}),
    signedIn: (count) => {
      phoneCount = count;
      sendPhoneView();
    },
    // Kept with the paired phone, so unpairing (dropPairing) forgets it too.
    pushToken: (token, done, holds) => {
      const showed = phoneShows();
      const paired = phone.get().relay?.phone;
      if (paired) phone.set({ relay: { ...phone.get().relay, phone: { ...paired, pushToken: token, pushDone: done ? undefined : false, holds: holds ? true : undefined } } });
      // Held cards show, or go back to the screen's, as the app says it answers them: the same questions, not new ones.
      if (phoneShows() !== showed) {
        for (const card of deps.hooks.cards()) markMoved(card.session, Date.now());
        sawWaiting(phoneSessions);
      }
      api.changed();
    },
    // The rail's "다시 연결" lives in the window: asked there, as phoneInput tells it of typing.
    reconnectPc: (nodeId) => {
      if (!window.isDestroyed()) window.webContents.send(channels.phoneReconnect, nodeId);
    },
    folders: () => nodes.list().flatMap((node) => node.repos.map((repo) => {
      const original = repo.worktree && node.repos.find((candidate) => candidate.id === repo.worktree!.of);
      return { nodeId: node.id, repoId: repo.id, pc: machineLabel(node), folder: repo.label, ...(original ? { worktreeOf: original.label } : {}) };
    })),
    // Asked on the phone: its PC told to stop it if it can be reached, and gone from this one either way.
    closeSession: async (key) => {
      const session = phoneSessions.find((candidate) => candidate.key === key);
      if (!session) return "stopped";
      const told = await stopSessionKey(session.nodeId, key, true).catch(() => false);
      if (!window.isDestroyed()) window.webContents.send(channels.phoneForgot, key);
      return told ? "stopped" : "here";
    },
    openFolder: (nodeId, repoId) => {
      if (!window.isDestroyed()) window.webContents.send(channels.phoneOpen, nodeId, repoId);
    },
    switchMenu: async (key) => {
      const menu = await askSwitch(key);
      return "agent" in menu || "error" in menu ? menu : { error: "gone" };
    },
    // The window does it, but for Claude's model line: typed as the phone's own words are, past the person at the PC.
    switchTo: async (key, kind, id) => {
      const done = await askSwitch(key, { kind, id });
      if ("error" in done) return done;
      if (!("ok" in done)) return { error: "gone" };
      if (done.line === undefined) {
        told(key, [`switch ${kind}`]);
        return done.later ? { later: true } : {};
      }
      const written = await phoneDeps.write(key, [done.line, "\r"]);
      return written === false ? { error: "offline" } : typeof written === "object" ? { later: true } : {};
    },
    keepWaiting: (key) => {
      if (!window.isDestroyed()) window.webContents.send(channels.phoneAutoKeep, key);
    },
    openTerminal: (nodeId, repoId) => {
      if (!window.isDestroyed()) window.webContents.send(channels.phoneTerminal, nodeId, repoId);
    },
    // The 자동화 view's bots by name only: their PC's label, their folder's, their AI's. The profile file only where
    // the phone's viewer would open it (숨김 폴더 보기), as it lives in .lepons/.
    bots: () => deps.bots.list().map((bot) => {
      const node = nodes.list().find((one) => one.id === bot.nodeId);
      const busy = deps.bots.busy(bot.id);
      return {
        bot, key: botKey(bot), nodeId: bot.nodeId, pc: node ? machineLabel(node) : "",
        folder: node?.repos.find((repo) => repo.id === bot.repoId)?.label ?? bot.folder.split(/[\\/]/).pop() ?? "",
        // A key bot by its key and model, cut to what the phone takes (validate.ts: 100), a long model name and all.
        executor: keyAiLabel(bot, bot.account === undefined ? [] : [{ id: bot.account, label: deps.bots.keyName?.(bot.account) ?? "" }], [])?.slice(0, 100) ?? agents[bot.executor]?.label ?? bot.executor,
        ...(busy ? { busy } : {}),
        ...(showHidden() ? { profile: botProfilePath(bot.folder, bot.slug).slice(bot.folder.length + 1) } : {}),
      };
    }),
    executors: () => delegateAgents.map((kind) => ({ kind, label: agents[kind].label })),
    feed: () => deps.bots.feed(),
    templates: () => deps.bots.templates(),
    room: () => deps.room.items(),
    sendRoom: (text) => deps.room.send(text),
    // Only a bot the phone may list: never the hidden 만들기 도우미.
    botMemory: async (id) => (deps.bots.list().some((one) => one.id === id) ? deps.bots.memory(id) : undefined),
    botHelper: (nodeId, repoId) => deps.bots.helper(nodeId, repoId),
    newBot: async (nodeId, repoId, bot) => {
      const saved = await deps.bots.create({ nodeId, repoId, ...bot });
      return saved.ok ? { ok: true } : { ok: false, error: saved.error };
    },
    approval: () => {
      const ask = deps.approvals.current();
      return ask ? phoneApproval(ask) : undefined;
    },
    answerApproval: (answer) => deps.approvals.reply(answer.id, approvalRaw(answer)),
    seeApproval: (id) => deps.approvals.seen(id),
    runBot: (id, jobId) => deps.bots.run(id, jobId),
    pauseBot: (id, paused) => deps.bots.pause(id, paused),
    settleMissed: (id, run) => deps.bots.settleMissed(id, run),
    // Not over one up or connecting: an open would close and reopen it. One still being opened (a run's, an earlier
    // press's) is joined where opens are made (index.ts openOrRestart).
    openBot: (id) => {
      const bot = deps.bots.list().find((one) => one.id === id);
      if (!bot) return;
      const kind = sessions.get(botKey(bot))?.state.kind;
      if (kind !== "ready" && kind !== "connecting") void deps.bots.open(bot).catch(() => undefined);
    },
    // What the AI accounts tab shows, for every PC; kept a minute like the suggestions.
    accounts: () => phoneCached("accounts", () => Promise.all(nodes.list().map(async (node) => ({
      pc: machineLabel(node),
      // A PC that could not be asked (SSH down) is not kept for a minute as "no agents".
      agents: (await accountsOf(node).catch(() => {
        queueMicrotask(() => phoneCache.delete("accounts"));
        return [];
      })).map((account) => ({ ...account, name: agents[account.kind].label })),
    })))),
  };
  const api = createPhoneApi(phoneDeps, phoneAuth);

  // While a phone looks: which working sessions have only background work left.
  // The terminal's rhythm cannot say (background-turn.test.ts), and nothing else asks
  // the record while output goes on. ponytail: a read per working session each pass; use the stamp if many.
  const readMainFree = async (): Promise<void> => {
    const started = Date.now();
    const working = api.looking() ? phoneSessions.filter((session) => session.mood === "working" && !session.terminal) : [];
    const free = await Promise.all(working.map(async ({ key }) => {
      const place = phoneSessionPlace(key);
      const format = place && recordFormat(key, place.node);
      return place && format && await readTurnOver(() => machineOf(place.node).recordTail(format, place.repo.path, recordOwner(key, place)), format) ? [key] : [];
    }));
    const next = new Set(free.flat().filter((key) => started - (mainToldAt.get(key) ?? -Infinity) >= MAIN_TOLD_MS));
    const same = next.size === mainFree.size && [...next].every((key) => mainFree.has(key));
    mainFree = next;
    if (!same) api.changed();
  };
  let readingMainFree = false;
  const mainFreeTimer = setInterval(() => {
    if (readingMainFree) return;
    readingMainFree = true;
    void readMainFree().catch(() => undefined).finally(() => { readingMainFree = false; });
  }, MAIN_FREE_MS);
  mainFreeTimer.unref();

  // The phone app's way in from anywhere: wss://relay.lepons.app (or the
  // operator's own), sealed end to end (relay/). Up only while the phone
  // switch is on and a phone is paired or a pairing is open. The pairing
  // secret lives in memory only: a restart mid-pairing needs a new QR.
  let relay: RelayClient | undefined;
  let relayStatus: RelayStatus = { kind: "off" };
  let relayPairing: { secret: Buffer; qr: string; until: number } | undefined;
  /** What the running client was made for: a new room or server makes a new one. */
  let relayFor = "";
  const relaySettings = () => phone.get().relay ?? {};
  const relayServer = () => relaySettings().server ?? DEFAULT_SERVER;
  /** Made once. One that no longer opens (another OS user, a new keyring) is replaced, and the phone pairs again. */
  const relayPcKey = (): KeyPair => {
    const sealed = relaySettings().pcKey;
    const raw = sealed === undefined ? undefined : openSecret(sealed, safeStorage);
    if (raw?.length === 32) return keyPairFromPrivate(raw);
    const fresh = generateKeyPair();
    phone.set({ relay: { ...relaySettings(), pcKey: sealSecret(fresh.privateKey, safeStorage), phone: undefined } });
    return fresh;
  };
  /** An open pairing lasts two minutes; then its secret and room are thrown away. */
  let relayExpiry: ReturnType<typeof setTimeout> | undefined;
  const dropPairing = (): void => {
    clearTimeout(relayExpiry);
    relayPairing = undefined;
    phone.set({ relay: { ...relaySettings(), roomId: newRoomId(), phone: undefined } });
  };
  const armPairingExpiry = (): void => {
    clearTimeout(relayExpiry);
    relayExpiry = setTimeout(() => {
      if (relaySettings().phone !== undefined || !relayPairing) return;
      dropPairing();
      void syncPhone();
    }, 120_000);
  };
  const applyRelay = (): void => {
    const pcStatic = relaySettings().roomId === undefined ? undefined : relayPcKey();
    // Read after relayPcKey, which may just have forgotten the phone.
    const settings = relaySettings();
    const wanted = pcStatic !== undefined && phone.get().allowed === true && (settings.phone !== undefined || relayPairing !== undefined);
    const target = wanted ? JSON.stringify([relayServer(), settings.roomId, relayPairing?.qr]) : "";
    if (target === relayFor) return;
    relay?.stop();
    relay = undefined;
    relayFor = target;
    relayStatus = { kind: "off" };
    if (!wanted) return;
    relay = new RelayClient({
      server: relayServer(),
      roomId: settings.roomId!,
      pcStatic,
      knownPhone: settings.phone ? Buffer.from(settings.phone.key, "base64") : undefined,
      pairingSecret: relayPairing?.secret,
      connect: (url) => new WebSocket(url) as unknown as RelaySocket,
      status: (status) => {
        relayStatus = status;
        sendPhoneView();
      },
      // The same client goes on serving the phone it just paired.
      paired: (key, label) => {
        clearTimeout(relayExpiry);
        relayPairing = undefined;
        relayFor = JSON.stringify([relayServer(), settings.roomId, undefined]);
        phone.set({ relay: { ...relaySettings(), phone: { key: key.toString("base64"), label } } });
        sendPhoneView();
      },
      open: relayBridge(api),
      log: (line) => void appendRelayLog(join(userData, "relay.log"), line).catch(() => undefined),
    });
    relay.start();
  };

  /** Off signs every phone out; on, the relay serves once a password and key are set. */
  const applyPhone = (): void => {
    const settings = phone.get();
    if (settings.allowed !== true) {
      phoneProblem = undefined;
      if (relay) api.dropAll();
      return;
    }
    phoneProblem = !settings.passwordHash || !settings.totpSecret ? "setup" : undefined;
  };
  // One at a time: a switch flicked twice must not start two relay links.
  let phoneQueue = Promise.resolve();
  const syncPhone = (): Promise<PhoneSettingsView> => {
    phoneQueue = phoneQueue.then(applyPhone).catch(() => undefined).then(applyRelay).catch(() => undefined);
    return phoneQueue.then(() => {
      sendPhoneView();
      return phoneView();
    });
  };
  void syncPhone();

  ipcMain.handle(channels.phoneSettings, () => syncPhone());
  ipcMain.handle(channels.setPhoneAllowed, (_event, on: boolean) => {
    phone.set({ allowed: on === true });
    return syncPhone();
  });
  ipcMain.handle(channels.setShowHidden, (_event, on: boolean) => {
    phone.set({ showHidden: on === true });
    // The "@" list is kept a minute: the next one asked is listed under the new setting.
    phoneCache.clear();
    return syncPhone();
  });
  ipcMain.handle(channels.setPhonePassword, async (_event, password: string) => {
    if (typeof password !== "string" || password.length < 8) return t("phone.passwordShort");
    phone.set({ passwordHash: await hashPassword(password) });
    api.dropAll();
    void syncPhone();
    return undefined;
  });
  // The key the Authenticator app scans, made new on request -- a new one
  // signs every phone out, the old codes being void. Once its code was typed
  // back it is never shown again: whoever saw it could make the codes that
  // open the phone and 내 API 키. A new phone registers anew.
  ipcMain.handle(channels.phoneTotp, async (_event, renew: boolean) => {
    let secret = totpSecret();
    if (secret !== undefined && renew !== true && phoneView().totpReady) return undefined;
    if (secret === undefined || renew === true) {
      const confirmed = secret !== undefined && phoneView().totpReady;
      secret = newTotpSecret();
      phone.set({ totpSecret: sealSecret(Buffer.from(secret), safeStorage), totpUnconfirmed: true });
      usedStep = -1;
      if (confirmed) for (const listener of renewed) listener();
      api.dropAll();
      void syncPhone();
    }
    const uri = otpauthUri(secret, hostname());
    return { secret, uri, qr: await toDataURL(uri, { ...QR_OPTIONS, width: 220 }) };
  });
  // A bad scan is caught here, not at the phone's login. No last-step note: the
  // same code still opens the phone a moment later, its replay check being the login's.
  // Its misses count with twoFactor.check's: five and both stop listening for five minutes.
  ipcMain.handle(channels.phoneTotpCheck, (_event, code: unknown) => {
    if (Date.now() < twoFactorLockedUntil) return false;
    const secret = totpSecret();
    if (secret === undefined || typeof code !== "string" || matchTotp(secret, code, Date.now()) === undefined) {
      twoFactorMiss();
      return false;
    }
    twoFactorMisses = 0;
    phone.set({ totpUnconfirmed: undefined });
    void syncPhone();
    return true;
  });
  ipcMain.on(channels.dropPhones, () => api.dropAll());
  ipcMain.handle(channels.relayAction, (_event, action: unknown, value: unknown) => {
    if (action === "pair") {
      // A new room and secret each time; a phone paired before is let go.
      const pcStatic = relayPcKey();
      const roomId = newRoomId();
      const secret = newPairingSecret();
      // Asking to pair is asking for the phone switch: the relay runs only while it is on.
      phone.set({ allowed: true, relay: { ...relaySettings(), roomId, phone: undefined } });
      api.dropAll();
      relayPairing = { secret, until: Date.now() + 120_000, qr: encodeQr({ roomId, pcStaticPub: pcStatic.publicKey, pairingSecret: secret, server: relayServer() }) };
      armPairingExpiry();
    } else if (action === "approve") relay?.approve();
    else if (action === "refuse") {
      relay?.refuse();
      dropPairing();
    } else if (action === "unpair") {
      // Before the link goes: a phone on it now forgets this PC at once. One offline then never hears.
      relay?.unpair();
      dropPairing();
      // A phone let go keeps no sign-in it was given.
      api.dropAll();
    }
    else if (action === "reconnect") relay?.start();
    else if (action === "server") {
      const server = typeof value === "string" ? value.trim().replace(/\/+$/, "") : "";
      // validServer lets ws:// through for tests; the operator's field takes wss:// only.
      if (server !== "" && (!server.startsWith("wss://") || !validServer(server))) return t("phone.relayServerBad");
      phone.set({ relay: { ...relaySettings(), server: server === "" || server === DEFAULT_SERVER ? undefined : server } });
      // An open QR names the server: it is made again for the new one.
      if (relayPairing && relaySettings().roomId !== undefined) {
        relayPairing = {
          secret: relayPairing.secret,
          until: relayPairing.until,
          qr: encodeQr({ roomId: relaySettings().roomId!, pcStaticPub: relayPcKey().publicKey, pairingSecret: relayPairing.secret, server: relayServer() }),
        };
      }
    }
    return syncPhone();
  });

  ipcMain.handle(channels.phoneQr, (_event, text: string) => toDataURL(String(text), { ...QR_OPTIONS, width: 264 }));

  return {
    api,
    deps: phoneDeps,
    showHidden,
    scheduleRan: (id, title, body) => {
      const to = pushTo();
      if (to !== undefined) void sendPush(to, schedulePush(to, id, title, body));
    },
    approvalChanged: () => {
      api.changed();
      const ask = deps.approvals.current();
      if (!ask || ask.requestId === pushedApproval) return;
      const to = pushTo();
      if (to === undefined) return;
      // Marked once it goes: a phone that gets its push token a moment later still hears of this one.
      pushedApproval = ask.requestId;
      // Names only, as every push: the folder and the PC, and a fixed line; what the AI asked stays on the screens.
      const folder = ask.folder.split(/[\\/]/).filter(Boolean).pop() ?? ask.folder;
      void sendPush(to, approvalPush(to, pushTitle(folder, undefined, ask.machine), t(ask.kind === "bot" ? "approval.pushBot" : "approval.pushSchedule")));
    },
    // Paired and let in: it sees the request on its 봇 tab whether or not it takes pushes.
    phonePaired: () => phone.get().allowed === true && phone.get().relay?.phone !== undefined,
    phoneHolds,
    heldChanged,
    twoFactor: {
      ready: () => phoneView().totpReady,
      // Five wrong codes and it stops listening for five minutes: six digits are few, and the window asking may not be the owner's.
      check: (code) => {
        if (Date.now() < twoFactorLockedUntil) return false;
        const secret = totpSecret();
        const step = secret === undefined || !phoneView().totpReady ? undefined : matchTotp(secret, code.replace(/\s/g, ""), Date.now());
        if (step === undefined || step <= usedStep) {
          twoFactorMiss();
          return false;
        }
        twoFactorMisses = 0;
        usedStep = step;
        return true;
      },
      onRenew: (listener) => void renewed.add(listener),
    },
    stop: () => {
      clearInterval(mainFreeTimer);
      relay?.stop();
      relay = undefined;
    },
    relayWake: (why, awayMs) => relay?.wake(why, awayMs),
  };
}
