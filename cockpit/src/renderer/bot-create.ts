/**
 * The 봇 만들기 screen: with the 만들기 도우미 (its chat, and its proposal card among the chat's lines), from one of
 * eight templates, a blank bot, or a bot file. A made bot (template, blank) opens on its first chat. Every save goes
 * through main's botSave, which asks for approval on this PC. Bot and AI text goes in as textContent.
 */
import { agents, type AgentKind } from "../agent/agents.ts";
import { pickPictures } from "../agent/bot-pictures.ts";
import { firstChatPrompt, TEMPLATES, type BotTemplate } from "../agent/bot-templates.ts";
import { defaultHandle, defaultPermit, handleProblem, MAX_BOT_NAME, normalHandle } from "../agent/bots.ts";
import { describeWhen, parseWhen } from "../agent/schedule.ts";
import { t } from "../i18n/i18n.ts";
import type { BotForm, BotProposal, BotRow, FeedItem } from "../shared/ipc.ts";
import { botPicture } from "./bot-picture.ts";
import { feedWords, saveError } from "./bots-model.ts";
import { botsDeps, botsEscape, botsState, openBot, openChatIn, openRoute, setEscape } from "./bots-view.ts";
import { lucideIcon } from "./lucide.ts";

type Where = { nodeId: string; repoId: string };
type How = "helper" | "templates" | "blank" | "import";

/** A template as a new bot's form: asking in chat, its suggested schedule made paused, its handle unless another bot has it. */
export function templateForm(tpl: BotTemplate, where: Where, executor: AgentKind, picture: string, taken: readonly string[]): BotForm {
  return {
    ...where,
    name: tpl.name,
    role: tpl.role,
    executor,
    fresh: false,
    jobs: tpl.schedule ? [{ when: tpl.schedule.when, instructions: tpl.schedule.instructions, paused: true }] : [],
    handle: handleProblem(tpl.handle, taken) ? defaultHandle(tpl.handle, taken) : tpl.handle,
    picture,
    intro: tpl.intro,
    permit: defaultPermit(executor),
    ...(tpl.browser ? { browser: true } : {}),
  };
}

/** Which of a proposal's bots exist now, by handle; the hidden helper never counts. */
export function madeOf(proposal: readonly BotProposal[], bots: readonly BotRow[]): boolean[] {
  const have = new Set(bots.filter((bot) => !bot.helper).map((bot) => normalHandle(bot.handle)));
  return proposal.map((p) => have.has(normalHandle(p.handle)));
}

/** The answer that picks `label` among a proposal's options (the helper's role names them); its place `at` when none is. */
export function proposalPick(options: ReadonlyArray<{ label: string }>, label: string, at: number): string {
  const found = options.findIndex((option) => option.label === label);
  return `pick:${found >= 0 ? found : at}`;
}

// --- the screen

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
};
const button = (cls: string, text: string, click: () => void): HTMLButtonElement => {
  const b = make("button", cls, text);
  b.type = "button";
  b.addEventListener("click", click);
  return b;
};
/** A picture beside its own name: screen readers skip it. */
const face = (picture: string, px: number): HTMLElement => {
  const pic = botPicture(picture, px);
  pic.setAttribute("aria-hidden", "true");
  return pic;
};
const listed = () => botsState().bots.filter((bot) => !bot.helper);
const aiLabel = (executor: AgentKind, llm?: string) => (llm ? t("bots.llm", { name: llm }) : agents[executor]?.short ?? executor);

/** The PC · 폴더 the new bots go in, kept across the tabs; the first folder (this PC's first) until one is picked. */
let where: Where | undefined;
/** The template whose inline form is open. */
let openTpl: string | undefined;

const ORDER: readonly How[] = ["helper", "templates", "blank", "import"];

export function drawCreate(host: HTMLElement, how: How): void {
  const root = make("div", `botMake${how === "helper" ? " botMakeFill" : ""}`);
  const head = make("div", "botMakeHead");
  const back = button("botIconBtn", "", () => void botsEscape());
  back.append(lucideIcon("arrowLeft"));
  back.setAttribute("aria-label", t("bots.make.back"));
  back.title = t("bots.make.back");
  const tabs = make("div", "botTabs botMakeTabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", t("bots.make.ways"));
  const panel = make("div", "botMakePanel");
  panel.id = "botMakePanel";
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", `botMakeTab-${how}`);
  for (const each of ORDER) {
    const b = button("", t(`bots.make.${each}`), () => openRoute({ at: "create", how: each }));
    b.id = `botMakeTab-${each}`;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(each === how));
    b.setAttribute("aria-controls", panel.id);
    b.tabIndex = each === how ? 0 : -1;
    tabs.append(b);
  }
  tabs.addEventListener("keydown", (event) => {
    const at = ORDER.indexOf(how);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: ORDER.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    openRoute({ at: "create", how: ORDER[(to + ORDER.length) % ORDER.length]! });
    document.querySelector<HTMLElement>('.botMakeTabs [aria-selected="true"]')?.focus();
  });
  head.append(back, make("h1", "botMakeTitle", t("bots.make.title")), tabs);
  root.append(head, panel);
  host.append(root);
  if (how === "helper") drawHelper(panel);
  else if (how === "templates") drawTemplates(panel);
  else if (how === "blank") drawBlank(panel);
  else drawImport(panel);
}

/** The PC · 폴더 select (each PC a group, this PC first); `change` with the pick. Disabled when no PC has a folder. */
function whereSelect(change?: () => void): HTMLElement {
  const pcs = botsDeps()?.pcs() ?? [];
  const select = make("select");
  const key = (w: Where) => `${w.nodeId}\n${w.repoId}`;
  for (const pc of pcs) {
    if (pc.folders.length === 0) continue;
    const group = make("optgroup");
    group.label = pc.label;
    group.append(...pc.folders.map((folder) => new Option(folder.label, key({ nodeId: pc.nodeId, repoId: folder.id }))));
    select.append(group);
  }
  const first = pcs.find((pc) => pc.folders.length > 0);
  if (!where || !pcs.some((pc) => pc.nodeId === where!.nodeId && pc.folders.some((f) => f.id === where!.repoId))) {
    where = first ? { nodeId: first.nodeId, repoId: first.folders[0]!.id } : undefined;
  }
  if (where) select.value = key(where);
  select.disabled = !where;
  select.addEventListener("change", () => {
    const [nodeId, repoId] = select.value.split("\n");
    where = { nodeId: nodeId!, repoId: repoId! };
    change?.();
  });
  return field(t("bots.make.where"), select);
}

function field(label: string, control: HTMLElement, ...after: HTMLElement[]): HTMLElement {
  const box = make("label", "botSetField");
  box.append(make("span", "botSetLabel", label), control, ...after);
  return box;
}

function say(line: HTMLElement, text: string, bad = false): void {
  line.textContent = text;
  line.classList.toggle("bad", bad);
}

// --- 도우미와 만들기

type HelperDone = { ok: true; id: string } | { ok: false; error: string };
/** botHelper's answers by folder; `failed` marks one that was not ok. */
export type HelperCache = Map<string, { answer: Promise<HelperDone>; failed?: true }>;

/**
 * A folder's botHelper answer. One under way is shared and an ok one is kept for the run. A failed one stands while the
 * screen is only drawn again (a refusal's dialog must not come back by itself), and is asked again when `again`: the
 * person opened the tab or picked the folder.
 */
export function helperAnswer(cache: HelperCache, key: string, again: boolean, ask: () => Promise<HelperDone>): Promise<HelperDone> {
  const had = cache.get(key);
  if (had && !(had.failed && again)) return had.answer;
  const entry: { answer: Promise<HelperDone>; failed?: true } = { answer: ask().catch((error: unknown) => ({ ok: false as const, error: String(error) })) };
  cache.set(key, entry);
  void entry.answer.then((done) => {
    if (!done.ok) entry.failed = true;
  });
  return entry.answer;
}

/** Bumped by each start of the helper: one that lands after a newer one is dropped. */
let helperSeq = 0;
const helpers: HelperCache = new Map();
/** A folder picked in the select starts its helper only once the pick settles: skimming folders makes none. */
let helperTimer: ReturnType<typeof setTimeout> | undefined;
const SETTLE_MS = 500;

function drawHelper(panel: HTMLElement): void {
  const box = make("div", "botMakeHelper");
  const said = make("p", "botSetSaid");
  said.setAttribute("role", "status");
  const hello = make("div", "botMakeHello");
  const pic = make("span", "botMakeHelloPic");
  const talk = make("div", "botMakeHelloText");
  talk.append(make("span", "botName", t("bots.make.helperName")), make("span", "", t("bots.make.helperHello")));
  hello.append(pic, talk);
  const frame = make("div", "botChatFrame");
  const pick = whereSelect(() => {
    clearTimeout(helperTimer);
    helperSeq++;
    frame.replaceChildren();
    helperTimer = setTimeout(() => void start(true), SETTLE_MS);
  });
  box.append(pick, said, hello, frame);
  panel.append(box);
  if (!where) say(said, t("bots.make.noFolder"));
  // Drawn in answer to a click or key (the tab opened): a failed answer is asked again. Drawn by itself (bots-view's
  // first read): it stands.
  void start(navigator.userActivation?.isActive ?? true);

  async function start(again: boolean): Promise<void> {
    clearTimeout(helperTimer);
    const seq = ++helperSeq;
    frame.replaceChildren();
    // A settle that fires after the person left the tab starts nothing.
    if (!where || !frame.isConnected) return;
    const at = where;
    const key = `${at.nodeId}\n${at.repoId}`;
    const made = await helperAnswer(helpers, key, again, () => window.cockpit.botHelper(at.nodeId, at.repoId));
    if (seq !== helperSeq || !frame.isConnected) return;
    if (!made.ok) return say(said, helperError(made.error), true);
    const helper = (await window.cockpit.botList().catch(() => [] as BotRow[])).find((bot) => bot.id === made.id);
    if (seq !== helperSeq || !frame.isConnected) return;
    if (!helper) {
      // The helper was removed: the next open makes it again.
      helpers.delete(key);
      return say(said, saveError("unknown_bot"), true);
    }
    say(said, "");
    pic.replaceChildren(face(helper.picture, 32));
    // Its composer's own words come from main's botChatDeps.
    await openChatIn(frame, helper);
  }
}

/** botHelper's refusal in words: `helper_file` is an older bot's profile where the helper's goes. */
function helperError(error: string): string {
  const code = error.split(":")[0]!.trim();
  return code === "helper_file" ? t("bots.make.helperFile") : saveError(error);
}

/** The pictures drawn once: a card drawn again does not rise again. */
const risen = new Set<string>();
/** Proposals answered and not yet settled by the feed: a card drawn again meanwhile keeps its buttons off. */
const answering = new Set<string>();

/** The helper's proposal (`.botPropose`), for its chat's lines: what each bot would be, which were made, and the three answers. */
export function proposalCard(item: FeedItem): HTMLElement {
  const box = make("div", "botPropose");
  if (item.kind !== "decision" || !item.proposal) return box;
  const proposal = item.proposal;
  const bots = listed();
  const made = madeOf(proposal, bots);
  const byHandle = new Map(bots.map((bot) => [normalHandle(bot.handle), bot]));
  // A preview: each create_bot save picks by the same rule, from the pictures worn by the bots this card did not make.
  const pics = pickPictures(bots.filter((bot) => !proposal.some((p) => normalHandle(p.handle) === normalHandle(bot.handle))).map((bot) => bot.picture), proposal.length);
  const rise = !risen.has(item.id);
  risen.add(item.id);
  box.append(make("p", "botProposeHead", t("bots.make.propose", { n: proposal.length })));
  proposal.forEach((p, i) => {
    const bot = made[i] ? byHandle.get(normalHandle(p.handle)) : undefined;
    const card = make("div", `botProposeCard${bot ? " made" : ""}${rise ? " fresh" : ""}`);
    if (rise) card.style.animationDelay = `${i * 40}ms`;
    const words = make("div", "botProposeWords");
    const line = make("div", "botHeadLine");
    line.append(make("span", "botName", p.name), make("span", "botSub", `@${p.handle}`), make("span", "botChip", aiLabel(p.executor, p.llm)));
    words.append(line, make("p", "botProposeIntro", p.intro));
    card.append(face(bot?.picture ?? pics[i]!, 44), words);
    if (bot) {
      const done = make("span", "botProposeMade");
      done.append(lucideIcon("check"));
      done.setAttribute("aria-label", t("bots.make.made"));
      card.append(done, button("autoBtn", t("bots.make.openChat"), () => openBot(bot.id, "chat")));
    }
    box.append(card);
  });
  if (item.why) box.append(make("p", "chatAskWhy", item.why));
  if (item.done) {
    const label = item.done.choice?.startsWith("pick:") ? item.options[Number(item.done.choice.slice(5))]?.label : undefined;
    if (label !== undefined) box.append(make("p", "botAskDone", t("bots.ask.picked", { label })));
    return box;
  }
  const note = make("p", "botSetSaid bad");
  const acts = make("div", "botAll");
  const answer = (choice: string, after?: () => void) => () => {
    if (answering.has(item.id)) return;
    answering.add(item.id);
    for (const each of box.querySelectorAll<HTMLButtonElement>(".botAll button")) each.disabled = true;
    say(note, "");
    void window.cockpit.botFeedAnswer(item.id, choice).then((done) => (done.ok ? undefined : feedWords(done.error)), (error: unknown) => feedWords(String(error))).then((why) => {
      // Answered: the buttons stay locked until the feed folds the card.
      if (why === undefined) return after?.();
      answering.delete(item.id);
      // The card on screen now: a chat redraw may have drawn it again meanwhile.
      const shown = [...document.querySelectorAll<HTMLElement>(".botPropose")].find((each) => each.dataset.id === item.id) ?? box;
      for (const each of shown.querySelectorAll<HTMLButtonElement>(".botAll button")) each.disabled = false;
      const said = shown.querySelector<HTMLElement>(".botSetSaid");
      if (said) say(said, why, true);
    });
  };
  acts.append(
    // The labels helperRole (main/bot-collab.ts) gives the options.
    button("autoBtn", t("bots.make.stop"), answer(proposalPick(item.options, "그만두기", 2))),
    button("autoBtn", t("bots.make.more"), answer(proposalPick(item.options, "고쳐서 만들기", 1), () => box.closest(".chatView")?.querySelector<HTMLElement>("textarea")?.focus())),
    button("go", t("bots.make.all", { n: proposal.length }), answer(proposalPick(item.options, "모두 만들기", 0))),
  );
  box.append(note, acts);
  box.dataset.id = item.id;
  if (answering.has(item.id)) for (const each of acts.querySelectorAll("button")) each.disabled = true;
  return box;
}

// --- 템플릿, 빈 봇: made, then its first chat

/**
 * Saves `form` (main asks for approval), then opens the new bot on its first chat. The session is started with the
 * first prompt before the 대화 tab is drawn: that tab's own open would otherwise start it without one.
 */
async function createAndStart(form: BotForm, tasks: readonly string[], go: HTMLButtonElement, said: HTMLElement): Promise<void> {
  if (go.dataset.busy) return;
  go.dataset.busy = "1";
  go.disabled = true;
  const screen = go.closest(".botMake");
  say(said, t("schedules.working"));
  const free = () => {
    delete go.dataset.busy;
    go.disabled = false;
  };
  const done = await window.cockpit.botSave(form).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
  if (!done.ok) {
    free();
    return say(said, saveError(done.error), true);
  }
  const bot = (await window.cockpit.botList().catch(() => [] as BotRow[]))
    .find((each) => !each.helper && each.nodeId === form.nodeId && each.repoId === form.repoId && normalHandle(each.handle) === normalHandle(form.handle ?? ""));
  if (!bot) {
    free();
    return say(said, saveError("unknown_bot"), true);
  }
  const opened = await botsDeps()?.openChat(bot, firstChatPrompt(bot.name, tasks)).catch((error: unknown) => ({ error: String(error) }));
  // The person went elsewhere meanwhile: not pulled back.
  if (!screen?.isConnected) return;
  if (opened && "error" in opened) {
    // Made, its first chat not started: said here, with the way to its chat (making it again would be a second bot).
    say(said, [t("bots.chat.failed"), opened.error].filter(Boolean).join(" · "), true);
    said.append(" ", button("botMemLink", t("bots.make.openChat"), () => openBot(bot.id, "chat")));
    return;
  }
  openBot(bot.id, "chat");
}

function drawTemplates(panel: HTMLElement): void {
  const deps = botsDeps();
  const bots = listed();
  const pics = pickPictures(bots.map((bot) => bot.picture), TEMPLATES.length);
  const list = make("div", "botMakeList");
  TEMPLATES.forEach((tpl, i) => {
    const open = openTpl === tpl.id;
    const row = button(`botMakeTpl${open ? " open" : ""}`, "", () => {
      openTpl = open ? undefined : tpl.id;
      redraw(i);
    });
    row.setAttribute("aria-expanded", String(open));
    const words = make("span", "botMakeTplWords");
    words.append(make("span", "botName", tpl.name), make("span", "botSub", tpl.intro));
    const when = tpl.schedule && parseWhen(tpl.schedule.when);
    if (when?.ok) words.append(make("span", "botMakeSched", t("bots.make.tplSched", { when: describeWhen(when.when) })));
    row.append(face(pics[i]!, 40), words);
    list.append(row);
    if (!open) return;
    const form = make("div", "botMakeForm");
    const name = make("input");
    name.type = "text";
    name.value = tpl.name;
    name.maxLength = MAX_BOT_NAME;
    const said = make("p", "botSetSaid");
    said.setAttribute("role", "status");
    const go = button("go", t("bots.make.start"), () => {
      if (!where || !name.value.trim()) return;
      const made = templateForm(tpl, where, deps?.defaultAgent() ?? "claude", pics[i]!, bots.map((bot) => bot.handle));
      void createAndStart({ ...made, name: name.value.trim() }, tpl.firstTasks, go, said);
    });
    const sync = () => { go.disabled = !where || !name.value.trim() || go.dataset.busy === "1"; };
    name.addEventListener("input", sync);
    const place = whereSelect(sync);
    sync();
    const foot = make("div", "botMakeFoot");
    foot.append(said, go);
    form.append(field(t("bots.set.name"), name), place, foot);
    list.append(form);
  });
  panel.append(make("p", "botMakeNote", t("bots.make.tplNote")), list);
  // Esc closes the open form first.
  setEscape(() => {
    if (openTpl === undefined) return false;
    const at = TEMPLATES.findIndex((tpl) => tpl.id === openTpl);
    openTpl = undefined;
    redraw(at);
    return true;
  });

  /** Drawn again, the keyboard back on row `at`. */
  function redraw(at: number): void {
    panel.replaceChildren();
    drawTemplates(panel);
    panel.querySelectorAll<HTMLElement>(".botMakeTpl")[at]?.focus();
  }
}

function drawBlank(panel: HTMLElement): void {
  const deps = botsDeps();
  const executor = deps?.defaultAgent() ?? "claude";
  const bots = listed();
  const taken = bots.map((bot) => bot.handle);
  const pics = pickPictures(bots.map((bot) => bot.picture), 5);
  let picture = pics[0]!;
  const picks = make("div", "botSetPics");
  picks.setAttribute("role", "radiogroup");
  picks.setAttribute("aria-label", t("bots.set.pictures"));
  const radios = pics.map((pic, i) => {
    const radio = button("botSetPic", "", () => pick(i));
    radio.setAttribute("role", "radio");
    const nn = pic.slice(4, 6);
    radio.setAttribute("aria-label", `${nn} ${t(`bots.pic.${nn}`)}`);
    radio.append(face(pic, 56));
    return radio;
  });
  const pick = (i: number) => {
    picture = pics[i]!;
    radios.forEach((radio, n) => {
      radio.setAttribute("aria-checked", String(n === i));
      radio.tabIndex = n === i ? 0 : -1;
    });
  };
  picks.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const at = (pics.indexOf(picture) + step + pics.length) % pics.length;
    pick(at);
    radios[at]!.focus();
  });
  picks.append(...radios);
  pick(0);

  const name = make("input");
  name.type = "text";
  name.maxLength = MAX_BOT_NAME;
  name.placeholder = t("bots.make.namePh");
  const handleBox = make("span", "botSetAt");
  const handle = make("input");
  handle.type = "text";
  handle.placeholder = t("bots.make.handlePh").replace(/^@/, "");
  handleBox.append(make("span", "botSetAtSign", "@"), handle);
  const problem = make("span", "botSetProblem");
  problem.id = "botMakeHandleProblem";
  const intro = make("input");
  intro.type = "text";
  intro.maxLength = 120;
  intro.placeholder = t("bots.make.introPh");
  let handleTouched = false;
  name.addEventListener("input", () => {
    if (!handleTouched) handle.value = name.value.trim() ? defaultHandle(name.value, taken) : "";
    sync();
  });
  handle.addEventListener("input", () => {
    handleTouched = handle.value !== "";
    sync();
  });
  intro.addEventListener("input", () => sync());

  const said = make("p", "botSetSaid");
  said.setAttribute("role", "status");
  const go = button("go", t("bots.make.start"), () => {
    if (!where || blocked()) return;
    const words = intro.value.trim();
    const form: BotForm = {
      ...where, name: name.value.trim(), role: words, executor, fresh: false, jobs: [], handle: normalHandle(handle.value), picture, intro: words, permit: defaultPermit(executor),
    };
    // firstChatPrompt adds "다른 일 말하기" itself.
    void createAndStart(form, [t("bots.make.blankFirst", { intro: words }), t("bots.make.blankLook")], go, said);
  });
  const handleIssue = () => {
    const code = handle.value.trim() ? handleProblem(handle.value, taken) : undefined;
    return code ? t(`bots.handle.${code.slice("handle_".length, code.indexOf(":"))}`) : undefined;
  };
  const blocked = () => !where || !name.value.trim() || !handle.value.trim() || !intro.value.trim() || handleIssue() !== undefined;
  function sync(): void {
    const issue = handleIssue();
    problem.textContent = issue ?? "";
    problem.hidden = issue === undefined;
    if (issue) {
      handle.setAttribute("aria-invalid", "true");
      handle.setAttribute("aria-describedby", problem.id);
    } else {
      handle.removeAttribute("aria-invalid");
      handle.removeAttribute("aria-describedby");
    }
    go.disabled = blocked() || go.dataset.busy === "1";
  }

  const names = make("div", "botSetRow");
  names.append(field(t("bots.set.name"), name), field(t("bots.set.handle"), handleBox, problem));
  const foot = make("div", "botMakeFoot");
  foot.append(said, go);
  const form = make("div", "botMakeForm botMakeBlank");
  form.append(picks, names, field(t("bots.make.introLabel"), intro), whereSelect(sync), make("p", "botMakeNote", t("bots.make.aiNote", { ai: agents[executor]?.short ?? executor })), foot);
  panel.append(form);
  sync();
}

function drawImport(panel: HTMLElement): void {
  const said = make("p", "botSetSaid");
  said.setAttribute("role", "status");
  const pickFile = button("go", t("bots.make.pickFile"), () => {
    if (!where || pickFile.disabled) return;
    pickFile.disabled = true;
    say(said, "");
    const at = where;
    void window.cockpit.botImport(at.nodeId, at.repoId).catch((error: unknown) => ({ ok: false as const, error: String(error) })).then((done) => {
      pickFile.disabled = !where;
      if (!done.ok) return say(said, done.error === "cancelled" ? "" : saveError(done.error), done.error !== "cancelled");
      if (!done.warning) return openBot(done.id, "chat");
      // Made, but its memory did not go in: said here, with the way to it.
      say(said, t("bots.make.importNoMemory"), true);
      said.append(" ", button("botMemLink", t("bots.make.openChat"), () => openBot(done.id, "chat")));
    });
  });
  const place = whereSelect(() => { pickFile.disabled = !where; });
  pickFile.disabled = !where;
  const form = make("div", "botMakeForm");
  const foot = make("div", "botMakeFoot");
  foot.append(said, pickFile);
  form.append(place, make("p", "botMakeNote", t("bots.make.importNote")), foot);
  panel.append(form);
}
