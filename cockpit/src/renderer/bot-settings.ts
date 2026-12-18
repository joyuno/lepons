/**
 * A bot's 설정 tab: picture and names, intro and role, the AI (내 API 키 and 내 LLM too),
 * permissions, working with other bots, linked OS jobs, and export, pause and
 * delete. Saving goes through main's botSave, which asks for approval on this
 * PC. The edits are kept here by bot id while unsaved, so a redraw of the same
 * bot keeps them.
 */
import { agents, type AgentKind } from "../agent/agents.ts";
import { lookCommand } from "../agent/bot-collab.ts";
import { PICTURES } from "../agent/bot-pictures.ts";
import { botProfilePath, CHIEF_REPO, handleProblem, MAX_BOT_NAME, normalPermit, type BotPermit, type Permit } from "../agent/bots.ts";
import { DEFAULT_LOGIN, isLoginAccount, type ClaudeAccounts } from "../agent/claude-accounts.ts";
import { isLlmPlatform, LLM_PLATFORMS, validModel, type LlmPlatform, type LocalLlm } from "../agent/local-llm.ts";
import type { OsJob } from "../agent/os-jobs.ts";
import { t } from "../i18n/i18n.ts";
import type { LlmKey } from "../main/llm-keys.ts";
import type { BotForm, BotRow, FeedItem } from "../shared/ipc.ts";
import { botPicture } from "./bot-picture.ts";
import { formOf, linkable, picUsage, saveError } from "./bots-model.ts";
import { botsDeps, botsState, openRoute } from "./bots-view.ts";

/** Normalized as main's normalPermit stores it: chat 알아서 means scheduled 알아서; a non-Claude AI has one setting for both. */
export const permitOf = (executor: AgentKind, chat: Permit, scheduled: Permit): BotPermit => normalPermit({ chat, scheduled }, executor);

export const lookShown = (executor: AgentKind): boolean => lookCommand(executor) !== undefined;

/** The i18n keys of what stops the save: the name, and the handle (by handleProblem's code). The hidden helper's handle does not count. */
export function settingsProblems(form: BotForm, others: readonly BotRow[]): { name?: string; handle?: string } {
  const out: { name?: string; handle?: string } = {};
  const name = form.name.trim();
  if (!name || name.length > MAX_BOT_NAME) out.name = "bots.set.nameProblem";
  const problem = handleProblem(form.handle ?? "", others.filter((o) => !o.helper && o.id !== form.id).map((o) => o.handle));
  if (problem) out.handle = `bots.handle.${problem.slice("handle_".length, problem.indexOf(":"))}`;
  return out;
}

const AIS = ["claude", "codex", "opencode"] as const;

type KeyRow = Pick<LlmKey, "id" | "platform" | "label">;

/**
 * The AI list: the three AIs on their subscriptions, every 내 API 키 key of an LLM platform (no 기타 or server keys:
 * those are for storage and 내 LLM servers), the 내 LLMs, and the way to 설정 › 내 API 키.
 */
export function aiOptions(llms: readonly LocalLlm[], keys: readonly KeyRow[] = []): Array<{ value: string; label: string; group?: "key" | "llm" }> {
  return [
    ...AIS.map((kind) => ({ value: kind, label: agents[kind].label })),
    ...keys.flatMap((key) => (isLlmPlatform(key.platform) ? [{ value: `key:${key.platform}:${key.id}`, label: `${LLM_PLATFORMS[key.platform].label} · ${key.label}`, group: "key" as const }] : [])),
    ...llms.map((llm) => ({ value: `llm:${llm.id}`, label: llm.name, group: "llm" as const })),
    { value: "add", label: t("bots.set.llmAdd") },
  ];
}

/** A pick of the list. A key's: Anthropic's runs Claude on that key (API billing); any other platform's runs OpenCode, as a 내 LLM. */
export function aiOf(value: string): { executor: AgentKind; llmId?: string; key?: { platform: LlmPlatform; id: string } } | "add" {
  if (value === "add") return "add";
  if (value.startsWith("key:")) {
    const rest = value.slice(4);
    const platform = rest.slice(0, rest.indexOf(":")) as LlmPlatform;
    return { executor: platform === "anthropic" ? "claude" : "opencode", key: { platform, id: rest.slice(rest.indexOf(":") + 1) } };
  }
  return value.startsWith("llm:") ? { executor: "opencode", llmId: value.slice(4) } : { executor: value as AgentKind };
}

/** The 내 LLM already made for a key and model, which a save reuses rather than make a second. */
export const llmFor = (llms: readonly LocalLlm[], platform: LlmPlatform, keyId: string, model: string): LocalLlm | undefined =>
  llms.find((llm) => llm.platform === platform && llm.keyId === keyId && llm.model === model);

/** A key's models as read: the list, or why there is none; undefined while it is read. */
type Listed = readonly string[] | "refused" | "nokey" | "failed" | undefined;

/**
 * What stops the save of a key's AI (an i18n key): a refused or deleted key, no model, or one the platform's list
 * does not have. With no list (still read, or the network gave none) a typed, valid model may go.
 */
export function modelProblem(ai: string, model: string, listed: Listed, base?: { ai: string; model: string }): string | undefined {
  const picked = aiOf(ai);
  if (picked === "add" || !picked.key) return undefined;
  // As saved (a retired model, a refused key): never blocks the other edits; any change of AI or model is checked.
  if (base && base.ai === ai && base.model === model) return undefined;
  if (listed === "refused") return "keys.refused";
  if (listed === "nokey") return "llm.nokey";
  if (typeof listed === "object") return validModel(model) && listed.includes(model) ? undefined : "bots.set.modelProblem";
  return validModel(model) ? undefined : "bots.set.modelTypeIt";
}

/** The bots `botId` hands off to most (by its handoff rows), three at most. */
export function oftenTo(feed: readonly FeedItem[], botId: string): string[] {
  const count = new Map<string, number>();
  for (const item of feed) if (item.kind === "handoff" && item.botId === botId) count.set(item.to, (count.get(item.to) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => id);
}

/** An account's name as 설정 → AI 계정 shows it: its own name, a 내 API 키's, 기본, a login, or the AI's. */
export function accountName(list: ClaudeAccounts, keys: ReadonlyMap<string, string> | undefined, executor: AgentKind, id: string): string {
  return list.names?.[id] ?? keys?.get(id) ?? (id === DEFAULT_LOGIN ? t("accounts.default") : isLoginAccount(id) ? t("accounts.login") : agents[executor].short);
}

// --- the tab

/** The select's value for a 내 LLM or API key that was deleted: shown picked and disabled, and it stops the save. */
const GONE = "gone";

/** What the tab edits. */
type Fields = {
  name: string;
  handle: string;
  picture: string;
  intro: string;
  role: string;
  ai: string;
  /** null: 기본, the account order. */
  account: string | null;
  /** A key's model ("" none yet); unused for any other AI. */
  model: string;
  chat: Permit;
  scheduled: Permit;
  chief: boolean;
  look: boolean;
  browser: boolean;
  desktop: boolean;
  linked: string[];
};
/** The edits of one bot. `base`: the fields as the bot had them when the draft was made, so a save sends only what changed. */
export type Draft = Fields & { id: string; base: Fields; dirty: boolean; edits: number };
/** Each bot's unsaved edits, by its id: opening another bot's 설정 drops none. */
const drafts = new Map<string, Draft>();
let llms: LocalLlm[] | undefined;
/** 내 API 키, without the keys, read with the 내 LLM list. */
let keys: KeyRow[] | undefined;
/** Each key's models as its platform lists them, read once a key is picked; read again with the 내 LLM list. */
const modelLists = new Map<string, string[] | "refused" | "nokey" | "failed">();
/** An AI the info panel's list picked that this tab finishes (a key needs its model), by bot id. */
const pickedElsewhere = new Map<string, string>();
/** Claude's and Codex's accounts (설정 → AI 계정) and 내 API 키's names, read with the 내 LLM list. */
let accounts: { claude: ClaudeAccounts; codex: ClaudeAccounts; keys: Map<string, string> } | undefined;
/** "+ 내 LLM 추가…" was picked: the list is read again on the next draw, even over unsaved edits. */
let llmsStale = false;
let openProfile: ((bot: BotRow) => void) | undefined;

/** The info panel's pick of a key: this tab opens with it picked, waiting for its model. */
export function pickInSettings(botId: string, ai: string): void {
  pickedElsewhere.set(botId, ai);
}

/** Main's way to open the bot's profile file (role and memory); the 파일로 열기 link shows only once it is set. */
export function setOpenProfile(fn: ((bot: BotRow) => void) | undefined): void {
  openProfile = fn;
}

/**
 * The delete button's press: a double click's second click never counts, and the press that deletes must come
 * REMOVE_MS after the one that armed it. `detail` 0 is a key press.
 */
const REMOVE_MS = 400;
export function removePress(armedAt: number | undefined, now: number, detail: number): "arm" | "ignore" | "remove" {
  if (detail > 1) return "ignore";
  if (armedAt === undefined) return "arm";
  return now - armedAt < REMOVE_MS ? "ignore" : "remove";
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
};
const button = (cls: string, text: string, click: (event: MouseEvent) => void): HTMLButtonElement => {
  const b = make("button", cls, text);
  b.type = "button";
  b.addEventListener("click", click);
  return b;
};
const checkbox = (text: string, on: boolean, change: (on: boolean) => void): { label: HTMLLabelElement; box: HTMLInputElement } => {
  const label = make("label", "autoCheck");
  const box = make("input");
  box.type = "checkbox";
  box.checked = on;
  box.addEventListener("change", () => change(box.checked));
  label.append(box, make("span", "", text));
  return { label, box };
};
/** A labelled control, its hints and problem lines under the label, read out through aria-describedby. */
const field = (text: string, control: HTMLElement, input: HTMLElement, ...notes: HTMLElement[]): HTMLElement => {
  const box = make("div", "botSetField");
  const label = make("label", "botSetField");
  label.append(make("span", "botSetLabel", text), control);
  box.append(label, ...notes);
  describe(input, notes);
  return box;
};
let noteIds = 0;
/** Points `input` at the notes that show now. */
function describe(input: HTMLElement, notes: readonly HTMLElement[]): void {
  for (const note of notes) note.id ||= `botSetNote${++noteIds}`;
  const ids = notes.filter((note) => !note.hidden && note.textContent).map((note) => note.id);
  if (ids.length) input.setAttribute("aria-describedby", ids.join(" "));
  else input.removeAttribute("aria-describedby");
}

const fieldsOf = (d: Fields): Fields => ({
  name: d.name, handle: d.handle, picture: d.picture, intro: d.intro, role: d.role, ai: d.ai, account: d.account, model: d.model, chat: d.chat, scheduled: d.scheduled,
  chief: d.chief, look: d.look, browser: d.browser, desktop: d.desktop, linked: [...d.linked],
});

/**
 * `keys`: 내 API 키 as read; given, a Claude bot on an Anthropic key no longer there is gone.
 * `llms`: the 내 LLMs; given, an OpenCode bot on the 내 LLM made for a key (sendable) reopens as that key and its model.
 */
export function draftOf(bot: BotRow, ids: readonly string[], keys?: readonly KeyRow[], llms?: readonly LocalLlm[]): Draft {
  const onKey = bot.executor === "claude" && bot.model !== undefined && bot.account !== undefined;
  const made = bot.executor === "opencode" ? llms?.find((llm) => llm.id === bot.llmId && llm.keyId !== undefined && keys?.some((key) => key.id === llm.keyId)) : undefined;
  const gone = (bot.executor === "opencode" && bot.llmId !== undefined && !ids.includes(bot.llmId))
    || (onKey && keys !== undefined && !keys.some((key) => key.id === bot.account));
  const fields: Fields = {
    name: bot.name, handle: bot.handle, picture: bot.picture, intro: bot.intro ?? "", role: bot.role,
    ai: gone ? GONE : onKey ? `key:anthropic:${bot.account}` : made ? `key:${made.platform}:${made.keyId}` : bot.executor === "opencode" && bot.llmId !== undefined ? `llm:${bot.llmId}` : bot.executor,
    account: bot.account ?? null,
    model: onKey ? bot.model! : made?.model ?? "",
    chat: bot.permit.chat, scheduled: bot.permit.scheduled, chief: bot.chief === true, look: bot.lookAround === true,
    browser: bot.browser === true, desktop: bot.desktop === true, linked: [...(bot.linked ?? [])],
  };
  return { ...fields, id: bot.id, base: fieldsOf(fields), dirty: false, edits: 0 };
}

/**
 * What a save sends: the bot as it is now (`formOf`) with only the fields the person changed on top. A field left
 * alone follows the bot, so a change made elsewhere meanwhile (the 총괄 moved to another bot, a job added) is kept.
 */
export function formFrom(now: BotRow, d: Draft, ids: readonly string[], desktopShown: boolean): BotForm {
  const changed = (key: keyof Fields) => JSON.stringify(d[key]) !== JSON.stringify(d.base[key]);
  const form = formOf(now, ids);
  const ai = changed("ai") && d.ai !== GONE ? aiOf(d.ai) : "add";
  const executor = ai === "add" ? now.executor : ai.executor;
  form.executor = executor;
  form.llmId = ai === "add" ? form.llmId ?? null : ai.llmId ?? null;
  form.permit = permitOf(executor, changed("chat") ? d.chat : now.permit.chat, changed("scheduled") ? d.scheduled : now.permit.scheduled);
  form.chief = changed("chief") ? d.chief : now.chief === true;
  form.lookAround = lookShown(executor) && (changed("look") ? d.look : now.lookAround === true);
  for (const key of ["name", "handle", "picture", "intro", "role"] as const) if (changed(key)) form[key] = d[key];
  if (changed("browser")) form.browser = d.browser;
  if (!desktopShown) delete form.desktop;
  else if (changed("desktop")) form.desktop = d.desktop;
  if (changed("linked")) form.linked = d.linked;
  if (changed("account")) form.account = d.account;
  // An Anthropic key: Claude on that key and its model, sent with a change of either. Another platform's key is sent
  // as its 내 LLM (sendable). Any other AI drops the model, and the key that was its account.
  const picked = d.ai === GONE ? "add" : aiOf(d.ai);
  if (picked !== "add" && picked.key?.platform === "anthropic" && (changed("ai") || changed("model"))) {
    form.account = picked.key.id;
    form.model = d.model;
  } else if (ai !== "add" && now.model !== undefined) {
    form.model = null;
    if (!changed("account")) form.account = null;
  }
  return form;
}

/**
 * The info panel's one-value save (`change`), built on the bot as it is in `bots` now: the panel can be drawn from an
 * older row (it is not redrawn while a field in it has the keyboard), and a save from that would undo a change since.
 */
export function quickForm(bots: readonly BotRow[], shown: BotRow, change: (d: Draft) => void, ids: readonly string[], keys: readonly KeyRow[], llms: readonly LocalLlm[], desktopShown: boolean): BotForm {
  const now = bots.find((each) => each.id === shown.id) ?? shown;
  const d = draftOf(now, ids, keys, llms);
  change(d);
  return formFrom(now, d, ids, desktopShown);
}

/** Draws bot `botId`'s 설정 tab into `host`. `focus` "chief": the 총괄 checkbox gets the keyboard (from the 지휘실). */
export function drawSettings(host: HTMLElement, botId: string, focus?: "chief"): void {
  const bot = botsState().bots.find((each) => each.id === botId);
  if (!bot) return;
  // Unsaved edits of this bot stay; anything else is read again from the bot.
  if (drafts.get(botId)?.dirty === false && !pickedElsewhere.has(botId)) drafts.delete(botId);
  const withPick = (d: Draft): Draft => {
    const ai = pickedElsewhere.get(botId);
    pickedElsewhere.delete(botId);
    if (ai !== undefined && ai !== d.ai) Object.assign(d, { ai, model: "", dirty: true, edits: d.edits + 1 });
    return d;
  };
  const kept = drafts.get(botId);
  if (kept && llms && !llmsStale) return draw(host, bot, withPick(kept), llms, focus);
  // The 내 LLM list as saved comes first: formOf with an empty one would clear an OpenCode bot's LLM.
  const wait = make("p", "autoMuted botSoon", t("schedules.loading"));
  host.replaceChildren(wait);
  // The accounts are read apart: without them the tab still draws, with no account picker.
  const read = Promise.all([window.cockpit.claudeAccounts("claude"), window.cockpit.claudeAccounts("codex")]).catch(() => undefined);
  void Promise.all([window.cockpit.llmList(), read]).then(
    ([saved, both]) => {
      llms = saved.llms;
      keys = saved.keys;
      modelLists.clear();
      accounts = both && { claude: both[0], codex: both[1], keys: new Map(saved.keys.map((key) => [key.id, key.label])) };
      llmsStale = false;
      // Gone from the page: the person moved on while it read.
      if (!wait.isConnected) return;
      const d = withPick(drafts.get(botId) ?? draftOf(bot, llms.map((m) => m.id), keys, llms));
      drafts.set(botId, d);
      draw(host, bot, d, llms, focus);
    },
    (error: unknown) => {
      wait.textContent = saveError(String(error));
    },
  );
}

function draw(host: HTMLElement, bot: BotRow, d: Draft, models: LocalLlm[], focus?: "chief"): void {
  const deps = botsDeps();
  const ids = models.map((m) => m.id);
  const { bots, feed } = botsState();
  const pc = deps?.pcs().find((each) => each.nodeId === bot.nodeId);
  const desktopShown = navigator.platform.startsWith("Win") && pc?.local === true;
  const touched = () => {
    d.dirty = true;
    d.edits++;
    refresh();
  };

  const root = make("div", "botSet");
  const toc = make("nav", "botSetToc");
  toc.setAttribute("aria-label", t("bots.set.toc"));
  const back = button("botSetBack", "", () => openRoute({ at: "bot", id: bot.id, tab: "chat" }));
  const backText = make("span", "botSetBackText");
  backText.append(make("span", "botName", bot.name), make("span", "botSub", t("bots.set.back", { name: bot.name })));
  const backPic = botPicture(bot.picture, 32);
  backPic.setAttribute("aria-hidden", "true");
  back.append(backPic, backText);
  toc.append(back);

  const main = make("div", "botSetMain");
  const page = make("div", "botSetPage");
  page.append(make("h1", "botSetTitle", t("bots.set.title")));
  const section = (key: string): HTMLElement => {
    const box = make("section", "botSetSection");
    const h = make("h2", "", t(key));
    h.id = `botSet-${key.slice("bots.set.sec".length)}`;
    box.setAttribute("aria-labelledby", h.id);
    box.append(h);
    page.append(box);
    toc.append(button("botSetTocItem", t(key), () => box.scrollIntoView({ block: "start" })));
    return box;
  };

  // 그림과 이름
  const who = section("bots.set.secPicture");
  const pics = make("div", "botSetPics");
  pics.setAttribute("role", "radiogroup");
  pics.setAttribute("aria-label", t("bots.set.pictures"));
  const used = picUsage(bots.filter((each) => !each.helper), bot.id);
  const numberOf = (picture: string) => Number(picture.slice(4, 6));
  const radios: HTMLButtonElement[] = [];
  const pick = (n: number) => {
    // The same number keeps a recoloured picture's colour.
    if (numberOf(d.picture) !== n) d.picture = `pic:${String(n).padStart(2, "0")}`;
    for (const [i, radio] of radios.entries()) {
      radio.setAttribute("aria-checked", String(i + 1 === n));
      radio.tabIndex = i + 1 === n ? 0 : -1;
    }
    touched();
  };
  for (const { n } of PICTURES) {
    const nn = String(n).padStart(2, "0");
    const radio = button("botSetPic", "", () => pick(n));
    radio.setAttribute("role", "radio");
    radio.setAttribute("aria-checked", String(numberOf(d.picture) === n));
    radio.tabIndex = numberOf(d.picture) === n ? 0 : -1;
    radio.setAttribute("aria-label", `${nn} ${t(`bots.pic.${nn}`)}`);
    const look = botPicture(numberOf(d.picture) === n ? d.picture : `pic:${nn}`, 52);
    look.setAttribute("aria-hidden", "true");
    radio.append(look);
    if (used.has(n)) {
      radio.title = t("bots.set.picInUse");
      radio.append(make("span", "botSetPicDot"));
    }
    radios.push(radio);
  }
  // Arrows move the pick, as in any radio group.
  pics.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const at = (numberOf(d.picture) - 1 + step + radios.length) % radios.length;
    pick(at + 1);
    radios[at]!.focus();
  });
  pics.append(...radios);
  const names = make("div", "botSetRow");
  const name = make("input");
  name.type = "text";
  name.value = d.name;
  name.addEventListener("input", () => { d.name = name.value; touched(); });
  const nameProblem = make("span", "botSetProblem");
  nameProblem.id = "botSetNameProblem";
  const handleBox = make("span", "botSetAt");
  const handle = make("input");
  handle.type = "text";
  handle.value = d.handle;
  handle.addEventListener("input", () => { d.handle = handle.value; touched(); });
  handleBox.append(make("span", "botSetAtSign", "@"), handle);
  const handleHint = make("span", "botSetHint");
  const handleProblemLine = make("span", "botSetProblem");
  handleProblemLine.id = "botSetHandleProblem";
  names.append(field(t("bots.set.name"), name, name, nameProblem), field(t("bots.set.handle"), handleBox, handle, handleHint, handleProblemLine));
  who.append(pics, names);

  // 하는 일
  const work = section("bots.set.secWork");
  const intro = make("input");
  intro.type = "text";
  intro.maxLength = 120;
  intro.value = d.intro;
  intro.addEventListener("input", () => { d.intro = intro.value; touched(); });
  const role = make("textarea");
  role.rows = 5;
  role.value = d.role;
  role.addEventListener("input", () => { d.role = role.value; touched(); });
  work.append(field(t("bots.set.intro"), intro, intro), field(t("bots.set.role"), role, role));
  // The profile file holds the role and the memory; main opens it when it has said how.
  if (openProfile) {
    const open = openProfile;
    const link = button("botMemLink", t("bots.set.openProfile"), () => open(bot));
    link.title = botProfilePath(bot.folder, bot.slug);
    work.append(link);
  }

  // AI와 폴더
  const aiBox = section("bots.set.secAi");
  const ai = make("select");
  const options = aiOptions(models, keys);
  const groups = { key: make("optgroup"), llm: make("optgroup") };
  groups.key.label = t("bots.set.keyGroup");
  groups.llm.label = t("bots.set.llmGroup");
  const known = options.some((o) => o.value === d.ai);
  const keyBot = bot.model !== undefined;
  if (d.ai === GONE) ai.append(Object.assign(new Option(t(keyBot ? "bots.set.keyGone" : "bots.set.llmGone"), GONE, true, true), { disabled: true }));
  // An AI other than the three (an older bot's): still shown, so a save does not change it unseen.
  else if (!known) ai.append(new Option(agents[d.ai as AgentKind]?.label ?? d.ai, d.ai));
  for (const o of options) {
    const option = new Option(o.label, o.value);
    if (!o.group) ai.append(option);
    else {
      // Each group where its first entry comes: the list's order stays.
      if (!groups[o.group].parentNode) ai.append(groups[o.group]);
      groups[o.group].append(option);
    }
  }
  ai.value = d.ai;
  ai.addEventListener("change", () => {
    if (ai.value === "add") {
      ai.value = d.ai;
      llmsStale = true;
      deps?.openLlmSettings();
      return;
    }
    d.ai = ai.value;
    // Back to the key it had: its model too. Another key starts with none.
    d.model = d.ai === d.base.ai ? d.base.model : "";
    modelInput.value = d.model;
    touched();
  });
  const aiNote = make("span", "botSetHint");
  const aiGone = make("span", "botSetProblem");
  const folderLabel = pc?.folders.find((f) => f.id === bot.repoId)?.label;
  const folder = make("span", "botSetValue", pc && folderLabel ? `${pc.label} · ${folderLabel}` : bot.folder);
  const aiRow = make("div", "botSetRow");
  const folderField = make("div", "botSetField");
  folderField.append(make("span", "botSetLabel", t("bots.set.folder")), folder);
  // Claude and Codex only: 기본 first, then the PC's accounts as 설정 → AI 계정 names them. Drawn for the AI picked now.
  const account = make("select");
  account.addEventListener("change", () => {
    d.account = account.selectedIndex === 0 ? null : accountIds[account.selectedIndex - 1] ?? null;
    touched();
  });
  let accountIds: string[] = [];
  const accountField = field(t("bots.set.account"), account, account);
  // A key's AI: the model field instead of the account's, its list searchable as one types (OpenRouter has hundreds).
  const modelInput = make("input");
  modelInput.type = "text";
  modelInput.value = d.model;
  modelInput.placeholder = t("llm.modelSearch");
  modelInput.autocomplete = "off";
  modelInput.spellcheck = false;
  const modelChoices = make("datalist");
  modelChoices.id = "botSetModels";
  modelInput.setAttribute("list", modelChoices.id);
  modelInput.addEventListener("input", () => { d.model = modelInput.value.trim(); touched(); });
  const modelSaid = make("span", "botSetHint");
  modelSaid.setAttribute("role", "status");
  const modelProblemLine = make("span", "botSetProblem");
  const modelLogin = make("span", "botSetHint", t("bots.set.noteLlmLogin"));
  const modelField = field(t("llm.model"), modelInput, modelInput, modelSaid, modelProblemLine, modelLogin);
  modelField.append(modelChoices);
  aiRow.append(field(t("bots.set.ai"), ai, ai, aiNote, aiGone), accountField, modelField, folderField);
  aiBox.append(aiRow);
  /** The key's models: asked once a key is picked (no Authenticator: the key itself stays hidden), then from memory. */
  const drawModels = (key: { platform: LlmPlatform; id: string } | undefined): Listed => {
    modelField.hidden = !key;
    if (!key) return undefined;
    const listed = modelLists.get(key.id);
    if (listed === undefined && !modelChoices.dataset.asking) {
      modelChoices.dataset.asking = key.id;
      void window.cockpit.llmPlatformModels(key.platform, key.id).then((got) => got ?? "failed", () => "failed" as const).then((got) => {
        modelLists.set(key.id, got);
        delete modelChoices.dataset.asking;
        if (modelField.isConnected) refresh();
      });
    }
    modelSaid.textContent = listed === undefined ? t("llm.checking") : Array.isArray(listed) ? t("llm.models", { n: listed.length })
      : t(listed === "refused" ? "keys.refused" : listed === "nokey" ? "llm.nokey" : "llm.noAnswerApi");
    const shown = Array.isArray(listed) ? key.id : "";
    if (modelChoices.dataset.key !== shown) {
      modelChoices.dataset.key = shown;
      modelChoices.replaceChildren(...(Array.isArray(listed) ? listed : []).map((one) => Object.assign(make("option"), { value: one })));
    }
    return listed;
  };
  const drawAccounts = (executor: AgentKind, shown: boolean) => {
    const list = shown && (executor === "claude" || executor === "codex") ? accounts?.[executor] : undefined;
    accountField.hidden = !list;
    if (!list) return;
    const nameOf = (id: string) => accountName(list, accounts?.keys, executor, id);
    accountIds = list.order;
    account.replaceChildren(new Option(t("bots.set.accountOrder")), ...accountIds.map((id) => new Option(nameOf(id))));
    // Another AI's account, or one no longer in the order, is 기본: what its session starts on, and what a save sends.
    if (d.account !== null && !accountIds.includes(d.account)) d.account = null;
    account.selectedIndex = d.account === null ? 0 : accountIds.indexOf(d.account) + 1;
  };

  // 권한: drawn for the AI picked now.
  const permitBox = section("bots.set.secPermit");
  const permitBody = make("div", "botSetPermit");
  const tools = make("div", "botSetChecks");
  tools.append(
    checkbox(t("bot.allowBrowser"), d.browser, (on) => { d.browser = on; touched(); }).label,
    ...(desktopShown ? [checkbox(t("bot.allowDesktop"), d.desktop, (on) => { d.desktop = on; touched(); }).label] : []),
  );
  permitBox.append(permitBody, tools);
  const radioSet = (legend: string, group: string, value: Permit, choices: Array<{ value: Permit; note?: string; label?: string; disabled?: boolean }>, choose: (value: Permit) => void, after?: string): HTMLFieldSetElement => {
    const box = make("fieldset", "botSetRadios");
    box.append(make("legend", "", legend));
    for (const c of choices) {
      // The note sits beside the label, not in it, and is read out through aria-describedby.
      const row = make("div", "botSetRadio");
      const label = make("label", "botSetRadio");
      const input = make("input");
      input.type = "radio";
      input.name = group;
      input.checked = c.value === value;
      input.disabled = c.disabled === true;
      input.addEventListener("change", () => { if (input.checked) choose(c.value); });
      label.append(input, make("span", "", c.label ?? t(c.value === "ask" ? "bots.set.ask" : "bots.set.auto")));
      row.append(label);
      if (c.note) {
        const note = make("span", "botSetHint", c.note);
        row.append(note);
        describe(input, [note]);
      }
      box.append(row);
    }
    if (after) box.append(make("p", "botSetHint", after));
    return box;
  };
  const drawPermit = (executor: AgentKind) => {
    if (executor === "claude") {
      const follows = d.chat === "auto";
      permitBody.replaceChildren(
        radioSet(t("bots.set.chat"), "botSetChat", d.chat, [{ value: "ask", note: t("bots.set.chatAskNote") }, { value: "auto" }], (v) => { d.chat = v; touched(); }),
        radioSet(t("bots.set.scheduled"), "botSetSched", follows ? "auto" : d.scheduled, [
          { value: "auto", note: t("bots.set.schedAutoNote") },
          { value: "ask", label: t("bots.set.schedAsk"), note: t("bots.set.schedAskNote"), disabled: follows },
        ], (v) => { d.scheduled = v; touched(); }, follows ? t("bots.set.schedFollows") : undefined),
      );
    } else {
      permitBody.replaceChildren(radioSet(t("bots.set.secPermit"), "botSetOne", d.chat, [{ value: "ask", note: t("bots.set.chatAskNote") }, { value: "auto" }], (v) => { d.chat = v; touched(); }, t("bots.set.oneNote")));
    }
  };

  // 함께 일하기
  const together = section("bots.set.secTogether");
  const chief = checkbox(t("bots.set.chief"), d.chief, (on) => { d.chief = on; touched(); });
  const look = checkbox(t("bots.set.look"), d.look, (on) => { d.look = on; touched(); });
  const lookBox = make("div", "botSetLook");
  const lookNote = make("p", "botSetHint", t("bots.set.lookNote"));
  lookBox.append(look.label, lookNote);
  describe(look.box, [lookNote]);
  together.append(chief.label, lookBox);
  const often = oftenTo(feed, bot.id).flatMap((id) => bots.filter((each) => each.id === id));
  if (often.length > 0) {
    const row = make("div", "botSetOften");
    row.append(make("span", "botSetLabel", t("bots.set.often")));
    for (const other of often) {
      const chip = make("span", "botSetChip");
      const face = botPicture(other.picture, 18);
      face.setAttribute("aria-hidden", "true");
      chip.append(face, `@${other.handle}`);
      row.append(chip);
    }
    together.append(row);
  }
  together.append(button("botMemLink", t("bots.set.schedLink", { n: bot.jobs.length }), () => deps?.openSchedules(bot.id)));
  // The PC's own jobs grouped under this bot: read when the fold opens.
  const linkedFold = make("details", "botSetFold");
  const linkedTitle = make("summary", "", t("bots.set.linked", { n: d.linked.length }));
  const links = make("div", "botSetLinks");
  linkedFold.append(linkedTitle, make("p", "botSetHint", t("bots.set.linkedNote")), links);
  let asked = false;
  linkedFold.addEventListener("toggle", () => {
    if (!linkedFold.open || asked) return;
    asked = true;
    links.replaceChildren(make("p", "botSetHint", t("schedules.loading")));
    void window.cockpit.osJobs(bot.nodeId).then(
      (read) => (read.ok ? showLinks(read.jobs) : links.replaceChildren(make("p", "botSetProblem", saveError(read.error)))),
      (error: unknown) => links.replaceChildren(make("p", "botSetProblem", saveError(String(error)))),
    );
  });
  const showLinks = (jobs: OsJob[]) => {
    const mine = linkable(bots, jobs, bot.id);
    const ticked = new Set(d.linked);
    if (mine.length === 0) return links.replaceChildren(make("p", "botSetHint", t("automation.noJobs")));
    links.replaceChildren(...mine.map((job) => checkbox(job.label, ticked.has(job.id), (on) => {
      if (on) ticked.add(job.id);
      else ticked.delete(job.id);
      d.linked = [...ticked];
      linkedTitle.textContent = t("bots.set.linked", { n: ticked.size });
      touched();
    }).label));
  };
  together.append(linkedFold);

  // 기억 is its own tab: the contents entry opens it.
  toc.append(button("botSetTocItem", t("bots.set.secMemory"), () => openRoute({ at: "bot", id: bot.id, tab: "memory" })));

  // 공유·지우기
  const share = section("bots.set.secShare");
  const shareSaid = make("p", "botSetSaid");
  shareSaid.setAttribute("role", "status");
  let withMemory = false;
  const exportRow = make("div", "botSetRow botSetInline");
  const exportButton = button("autoBtn", t("bots.set.export"), () => {
    exportButton.disabled = true;
    void window.cockpit.botExport(bot.id, withMemory).then(
      (done) => (done.ok ? flash(shareSaid, t("bots.set.saved")) : say(shareSaid, done.error === "cancelled" ? "" : saveError(done.error), true)),
      (error: unknown) => say(shareSaid, saveError(String(error)), true),
    ).finally(() => { exportButton.disabled = false; });
  });
  exportRow.append(exportButton, checkbox(t("bots.set.withMemory"), false, (on) => { withMemory = on; }).label);
  let paused = bot.paused === true;
  const pause = button("autoBtn", t(paused ? "bots.set.resume" : "bots.set.pause"), () => {
    pause.disabled = true;
    void window.cockpit.botPause(bot.id, !paused).then(
      (done) => {
        if (done.ok) paused = !paused;
        pause.textContent = t(paused ? "bots.set.resume" : "bots.set.pause");
        say(shareSaid, done.ok ? "" : saveError(done.error), !done.ok);
      },
      (error: unknown) => say(shareSaid, saveError(String(error)), true),
    ).finally(() => { pause.disabled = false; });
  });
  const pauseRow = make("div", "botSetRow botSetInline");
  const pauseNote = make("span", "botSetHint", t("bots.set.pauseNote"));
  pauseRow.append(pause, pauseNote);
  describe(pause, [pauseNote]);
  // Asks twice (removePress); leaving the button disarms it. botRemove asks nothing more.
  let armedAt: number | undefined;
  const remove = button("autoBtn botSetRemove", t("bots.set.remove"), (event) => {
    const press = removePress(armedAt, Date.now(), event.detail);
    if (press === "ignore") return;
    if (press === "arm") {
      armedAt = Date.now();
      remove.textContent = t("bots.set.removeAgain");
      return;
    }
    remove.disabled = true;
    void window.cockpit.botRemove(bot.id).then(
      (done) => {
        if (done.ok) {
          drafts.delete(bot.id);
          openRoute({ at: "room" });
          // The button went with the page: the keyboard goes to the 지휘실's row, not to the window.
          document.querySelector<HTMLElement>('.botSide [data-focus="room"]')?.focus();
        } else say(shareSaid, saveError(done.error), true);
      },
      (error: unknown) => say(shareSaid, saveError(String(error)), true),
    ).finally(() => { remove.disabled = false; });
  });
  remove.addEventListener("blur", () => {
    armedAt = undefined;
    remove.textContent = t("bots.set.remove");
  });
  const exportNote = make("p", "botSetHint", t("bots.set.exportNote"));
  describe(exportButton, [exportNote]);
  // The default 총괄 stays: no delete (main refuses it too).
  share.append(exportRow, exportNote, pauseRow, ...(bot.repoId === CHIEF_REPO ? [] : [remove]), shareSaid);

  // Foot
  const foot = make("div", "botSetFoot");
  const said = make("p", "botSetSaid");
  said.setAttribute("role", "status");
  const cancel = button("autoBtn", t("bots.set.cancel"), () => {
    drafts.delete(bot.id);
    drawSettings(host, bot.id);
  });
  let saving = false;
  const save = button("go", t("bots.set.save"), () => {
    const now = botsState().bots.find((each) => each.id === bot.id);
    if (!now || saving) return;
    // Edits made while the approval card waits are not what was saved: they stay unsaved.
    const edits = d.edits;
    const fields = fieldsOf(d);
    saving = true;
    refresh();
    say(said, t("schedules.working"), false);
    // A 내 LLM made for this save goes again when the bot is not saved (refused, unanswered, failed): nothing else uses it yet.
    let made: string | undefined;
    const unmake = () => {
      if (made === undefined) return;
      const id = made;
      made = undefined;
      void window.cockpit.llmRemove(id).then((left) => { llms = left.llms; }, () => undefined);
    };
    void sendable(fields, llms ?? models, (llm) => window.cockpit.llmSave(llm)).then((ready) => {
      llms = ready.llms;
      made = ready.made;
      const sent = formFrom(now, { ...ready.fields, id: d.id, base: d.base, dirty: d.dirty, edits }, ready.llms.map((m) => m.id), desktopShown);
      // A changed AI, key, model or chat permission reaches a running session only from its next chat (main sets `retired`).
      const reopens = sent.executor !== now.executor || (sent.llmId ?? undefined) !== now.llmId || sent.permit!.chat !== now.permit.chat
        || (sent.model !== undefined && ((sent.model ?? undefined) !== now.model || (sent.account ?? undefined) !== now.account));
      return window.cockpit.botSave(sent).then((done) => {
        if (!done.ok) {
          unmake();
          return say(said, saveError(done.error), true);
        }
        made = undefined;
        d.base = fields;
        if (d.edits === edits) d.dirty = false;
        flash(said, t(reopens ? "bots.set.savedNext" : "bots.set.saved"));
      });
    }).catch((error: unknown) => {
      unmake();
      say(said, saveError(error instanceof Error ? error.message : String(error)), true);
    }).finally(() => {
      saving = false;
      refresh();
    });
  });
  foot.append(said, cancel, save);
  main.append(page, foot);
  root.append(toc, main);
  host.replaceChildren(root);

  /** Everything that follows the edits: problems, the AI's note, 권한, 둘러보기, and whether 저장 can be pressed. */
  function refresh(): void {
    const now = botsState().bots.find((each) => each.id === bot.id) ?? bot;
    const problems = settingsProblems(formFrom(now, d, ids, desktopShown), bots.filter((each) => each.id !== bot.id));
    const show = (line: HTMLElement, input: HTMLElement, key: string | undefined) => {
      line.textContent = key ? t(key) : "";
      line.hidden = !key;
      if (key) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    };
    show(nameProblem, name, problems.name);
    show(handleProblemLine, handle, problems.handle);
    handleHint.textContent = t("bots.set.handleHint", { handle: d.handle.trim().replace(/^@/, "") });
    describe(name, [nameProblem]);
    describe(handle, [handleHint, handleProblemLine]);
    const choice = aiOf(d.ai === GONE ? bot.executor : d.ai);
    const executor = choice === "add" ? bot.executor : choice.executor;
    const key = choice === "add" ? undefined : choice.key;
    aiNote.textContent = d.ai === GONE || key ? "" : executor === "claude" ? t("bots.set.noteClaude") : executor === "codex" ? t("bots.set.noteCodex")
      : choice !== "add" && choice.llmId ? `${t("bots.set.noteLlm")} · ${t("bots.set.noteLlmLogin")}` : "";
    aiNote.hidden = !aiNote.textContent;
    aiGone.textContent = d.ai === GONE ? t(keyBot ? "bots.set.keyGoneNote" : "bots.set.llmGoneNote") : "";
    aiGone.hidden = d.ai !== GONE;
    describe(ai, [aiNote, aiGone]);
    const badModel = modelProblem(d.ai, d.model, drawModels(key), d.base);
    show(modelProblemLine, modelInput, badModel);
    // The problem line already says a refused or deleted key: the status line says it once.
    if (badModel === "keys.refused" || badModel === "llm.nokey") modelSaid.textContent = "";
    describe(modelInput, [modelSaid, modelProblemLine, modelLogin]);
    const kept = document.activeElement;
    if (kept !== account) drawAccounts(executor, !key && d.ai !== GONE);
    drawPermit(executor);
    if (kept instanceof HTMLInputElement && kept.name && !kept.isConnected) permitBody.querySelector<HTMLInputElement>(`input[name="${kept.name}"]:checked`)?.focus();
    lookBox.hidden = !lookShown(executor);
    save.disabled = saving || d.ai === GONE || badModel !== undefined || Object.keys(problems).length > 0;
  }
  refresh();
  if (focus === "chief") {
    chief.box.focus();
    chief.box.scrollIntoView({ block: "center" });
  }
}

/**
 * The fields as a save sends them: a key of a platform other than Anthropic as its 내 LLM "<platform> · <model>" --
 * the one already made for that key and model, else one made now (`save`) -- so OpenCode runs it as any 내 LLM.
 * Also the 내 LLM list after it, and the id of one made now, which the caller removes if the bot is not saved.
 */
export async function sendable(fields: Fields, list: LocalLlm[], save: typeof window.cockpit.llmSave): Promise<{ fields: Fields; llms: LocalLlm[]; made?: string }> {
  const picked = aiOf(fields.ai);
  const key = picked === "add" ? undefined : picked.key;
  if (!key || key.platform === "anthropic") return { fields, llms: list };
  const before = llmFor(list, key.platform, key.id, fields.model);
  let after = list;
  let llm = before;
  if (!llm) {
    const saved = await save({ name: `${LLM_PLATFORMS[key.platform].label} · ${fields.model}`, platform: key.platform, keyId: key.id, baseUrl: "", model: fields.model });
    if (saved !== "invalid") after = saved.llms;
    llm = llmFor(after, key.platform, key.id, fields.model);
    if (!llm) throw new Error("no_model: the 내 LLM for this key and model could not be made");
  }
  return { fields: { ...fields, ai: `llm:${llm.id}` }, llms: after, ...(before ? {} : { made: llm.id }) };
}

function say(line: HTMLElement, text: string, bad: boolean): void {
  line.textContent = text;
  line.classList.toggle("bad", bad);
}

/** Says `text` for 2 s, unless something else was said meanwhile. */
function flash(line: HTMLElement, text: string): void {
  say(line, text, false);
  setTimeout(() => { if (line.textContent === text) say(line, "", false); }, 2000);
}
