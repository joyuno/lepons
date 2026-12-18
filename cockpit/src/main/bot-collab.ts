import { randomBytes } from "node:crypto";

import { askYouProblem, clip, decisionChoice, leponsTag, lookAroundDue, lookCommand, lookSuggestions, MAX_HOPS, MAX_TEXT, mentionsIn, messageProblem, roomTargets, withMentionNote, type AskYouRequest, type DecisionAnswer } from "../agent/bot-collab.ts";
import type { AgentKind } from "../agent/agents.ts";
import { handleProblem, type Bot } from "../agent/bots.ts";
import { t } from "../i18n/i18n.ts";
import { botKey, type FeedItem, type RoomItem } from "../shared/ipc.ts";
import type { TurnEvent } from "./bot-scheduler.ts";
import type { BotInput } from "./bots.ts";
import type { BotFeedStore, RoomStore, TextMapStore } from "./stores.ts";

export type Result<T = {}> = ({ ok: true } & T) | { ok: false; error: string };

export interface CollabDeps {
  /** Every bot, the helper too: the engine leaves helpers out itself. */
  bots(): Bot[];
  feed: BotFeedStore;
  room: RoomStore;
  looks: TextMapStore;
  /** `answer`: the reply to the bot's own ask, which still reaches it when it is paused (BotScheduler). */
  send(botId: string, message: { id: string; text: string; answer?: boolean }): void;
  busy(botId: string): boolean;
  /** Whether Lepons can read the bot's answers back (its AI keeps Claude or Codex records). */
  canAnswer(bot: Bot): boolean;
  /** Runs the read-only one-shot look-around and resolves with what it printed (Task 5). */
  look(bot: Bot, command: string): Promise<string>;
  changed?(): void;
  clock?(): number;
  newId?(): string;
}

/**
 * Closes every line that ends with words someone else wrote (a bot's answer, a person's choice, a suggestion), so no
 * foreign text ends a Lepons line: owner.ts names a record's bot by a preamble at the end of its first Lepons line.
 */
export const LINE_END = " (Lepons relayed this.)";

type Chain = { id: string; origin: "chat" | "room"; hops: number; path: string[] };
type Sent = {
  botId: string; kind: "ask" | "handoff" | "answer" | "room" | "decision" | "start"; chain: Chain; replyTo?: string; from?: string; decisionId?: string; typed: boolean;
  /** The receiver's handle when sent: the answer's tag keeps it after the bot is removed. */
  handle?: string;
  /** Bots this turn already messaged: a repeat is refused. */
  asked?: Set<string>;
};

const CHIEF_NOTE = " (You are the chief of the group room: split the work with message_bot (list_bots names the bots). If no existing bot fits, make one with create_bot (list_repos gives the repo id; the person approves each new bot). Your last message is shown in the room.)";
const ROOM_NOTE = " (From the group room; your last message is shown there.)";
const CONTROL = /[\x00-\x1f\x7f\x80-\x9f]/g;
const DAY = 24 * 3600_000;
const chainId = (): string => randomBytes(6).toString("hex");
const handleOf = (to: string): string => to.replace(/^@/, "").replace(/[A-Z]/g, (c) => c.toLowerCase());

/**
 * Bots messaging each other (ask and handoff) and the 지휘실 routing, with the chain limits.
 * ponytail: in memory only, so a restart drops in-flight chains and an ask out at quit never gets its answer back.
 * Persist #sent if that bites.
 */
export class BotCollab {
  readonly #deps: CollabDeps;
  readonly #sent = new Map<string, Sent>();
  /** Bots whose look-around run is going. */
  readonly #looking = new Set<string>();

  constructor(deps: CollabDeps) {
    this.#deps = deps;
  }

  #bots(): Bot[] {
    return this.#deps.bots().filter((b) => !b.helper);
  }

  #newId(): string {
    return this.#deps.newId?.() ?? `m-${randomBytes(6).toString("hex")}`;
  }

  /**
   * Recorded before send: the scheduler fails a message to a removed bot inside send. Control characters become spaces:
   * one bot's words are typed into another's terminal, where ESC [ Z or ^C would act as keys.
   */
  #send(botId: string, text: string, entry: Omit<Sent, "botId" | "typed">): void {
    const id = this.#newId();
    this.#sent.set(id, { ...entry, botId, typed: false });
    this.#deps.send(botId, { id, text: text.replace(CONTROL, " "), ...(entry.kind === "answer" ? { answer: true } : {}) });
  }

  #feed(botId: string, body: Parameters<BotFeedStore["add"]>[1]): void {
    this.#deps.feed.add(botId, body);
    this.#deps.changed?.();
  }

  /** The chain of the turn the bot is in: its last message typed. */
  #current(botId: string): Sent | undefined {
    return [...this.#sent.values()].filter((s) => s.botId === botId && s.typed).at(-1);
  }

  #room(item: Parameters<RoomStore["add"]>[0]): void {
    this.#deps.room.add(item);
    this.#deps.changed?.();
  }

  messageBot(caller: string, request: { to: string; text: string; mode: "ask" | "handoff" }, visible: (bot: Bot) => boolean = () => true): Result<{ detail: string }> {
    const bots = this.#bots();
    const from = bots.find((b) => botKey(b) === caller);
    if (!from) return { ok: false, error: "not_a_bot: message_bot works in a bot's own session" };
    const handle = handleOf(request.to);
    const target = bots.filter(visible).find((b) => b.handle === handle);
    if (!target) return { ok: false, error: `unknown_bot: @${handle}. Try list_bots.` };
    if (target.id === from.id) return { ok: false, error: "self: that is you" };
    if (target.paused) return { ok: false, error: `paused: @${target.handle} is paused and takes no messages` };
    if (request.mode === "ask" && !this.#deps.canAnswer(target))
      return { ok: false, error: `unreadable: Lepons cannot read @${target.handle}'s answers back; hand the work over with mode handoff instead` };
    const current = this.#current(from.id);
    const chain = current?.chain ?? { id: chainId(), origin: "chat", hops: 0, path: [from.id] };
    const pending = [...this.#sent.values()].some((s) => s.from === from.id && s.botId === target.id);
    if (chain.path.includes(target.id) || current?.asked?.has(target.id) || pending)
      return { ok: false, error: `already_waiting: @${target.handle} is already part of this request; answer it instead of asking back` };
    if (chain.hops >= MAX_HOPS)
      return { ok: false, error: "chain_limit: one request may pass between bots at most 3 times; finish it yourself or use ask_you" };
    const problem = messageProblem(request.text);
    if (problem) return { ok: false, error: problem };

    const ask = request.mode === "ask";
    // Before send: the scheduler marks the bot busy as soon as it takes the message.
    const busy = this.#deps.busy(target.id) ? "; it is busy and gets this when free" : "";
    const body = ask
      ? `${request.text} (Answer in this turn; Lepons passes your last message back to @${from.handle}.)`
      : `${request.text} (@${from.handle} handed this to you; it is yours now.)`;
    const next: Chain = { ...chain, hops: chain.hops + 1, path: [...chain.path, target.id] };
    this.#send(target.id, leponsTag({ kind: ask ? "ask" : "handoff", from: from.handle, body }), {
      kind: ask ? "ask" : "handoff", chain: next, from: from.id, handle: target.handle, ...(ask ? { replyTo: from.id } : {}),
    });
    if (current) (current.asked ??= new Set()).add(target.id);
    this.#feed(from.id, { kind: "handoff", to: target.id, mode: request.mode, text: request.text });
    if (chain.origin === "room") this.#room({ kind: "handoff", from: from.id, to: target.id, mode: request.mode, text: request.text });
    const detail = ask
      ? `asked @${target.handle}${busy}. Its answer comes as your next message, starting [레폰스:@${target.handle} 답]. End your turn now.`
      : `handed to @${target.handle}${busy}. It is theirs now; end your turn.`;
    return { ok: true, detail };
  }

  turn(event: TurnEvent): void {
    const entry = this.#sent.get(event.messageId);
    if (!entry) return;
    if (event.status === "typed") {
      entry.typed = true;
      return;
    }
    this.#sent.delete(event.messageId);
    const room = entry.chain.origin === "room";
    if (entry.kind === "decision") {
      // Open again: the person can answer once more.
      if (event.status === "failed" && this.#deps.feed.reopen(entry.decisionId!, event.reason ?? "no_answer")) this.#deps.changed?.();
    } else if (entry.kind === "ask") {
      const asker = this.#bots().find((b) => b.id === entry.replyTo);
      if (!asker) return;
      const handle = entry.handle!;
      const text = event.answer ? clip(event.answer) : `(@${handle} could not answer: ${event.reason ?? "no answer could be read"})`;
      this.#send(asker.id, leponsTag({ kind: "reply", from: handle, body: event.answer ? text + LINE_END : text }), { kind: "answer", chain: entry.chain });
      if (room) this.#room({ kind: "handoff", from: entry.botId, to: asker.id, mode: "answer", text });
    } else if (room) {
      const bot = this.#deps.bots().find((b) => b.id === entry.botId);
      this.#room(event.answer
        ? { kind: "reply", bot: entry.botId, text: clip(event.answer) }
        : { kind: "reply", bot: entry.botId, failed: event.reason ?? (bot && !this.#deps.canAnswer(bot) ? "unreadable" : "no_answer") });
    }
  }

  /** A card in 내가 볼 것; the helper may ask too (its proposal card). The answer comes as the bot's next message. */
  askYou(caller: string, request: AskYouRequest): Result<{ id: string }> {
    const from = this.#deps.bots().find((b) => botKey(b) === caller);
    if (!from) return { ok: false, error: "not_a_bot: ask_you works in a bot's own session" };
    const problem = askYouProblem(request);
    if (problem) return { ok: false, error: problem };
    if (this.#deps.feed.open().filter((i) => i.botId === from.id && i.kind === "decision").length >= 3)
      return { ok: false, error: "too_many_open: wait for the person to answer your open cards" };
    const { question, options, recommended, why, proposal } = request;
    const item = this.#deps.feed.add(from.id, {
      kind: "decision", question, options: options.map(({ label, detail }) => (detail === undefined ? { label } : { label, detail })),
      ...(recommended !== undefined ? { recommended } : {}), ...(why !== undefined ? { why } : {}),
      ...(proposal ? { proposal: proposal.map(({ name, handle, intro, role, executor, llm }) => ({ name, handle, intro, role, executor, ...(llm !== undefined ? { llm } : {}) })) } : {}),
      ...(this.#current(from.id)?.chain.origin === "room" ? { room: true as const } : {}),
    });
    this.#deps.changed?.();
    return { ok: true, id: item.id };
  }

  /** The person's answer to a card: settled here, then typed into the bot. Dismissing sends nothing. */
  decide(id: string, answer: DecisionAnswer): Result {
    const item = this.#deps.feed.list().find((i) => i.id === id);
    if (!item || item.kind !== "decision" || item.done) return { ok: false, error: "gone" };
    const bot = this.#deps.bots().find((b) => b.id === item.botId);
    if (!bot) {
      if ("dismiss" in answer) {
        this.#deps.feed.settle(id, "dismiss");
        this.#deps.changed?.();
      }
      return { ok: false, error: "gone" };
    }
    if (!("dismiss" in answer)) {
      if (bot.paused) return { ok: false, error: `paused: @${bot.handle} is paused` };
      // The person's own words are kept and typed: no control characters, at most MAX_TEXT.
      const said = "pick" in answer ? item.options[answer.pick]?.label : clip(answer.text.replace(CONTROL, " ").trim());
      if (said === undefined) return { ok: false, error: "bad_pick" };
      if (!said) return { ok: false, error: "empty" };
      // Settled before send: a failure fired inside send reopens it.
      this.#deps.feed.settle(id, decisionChoice("text" in answer ? { text: said } : answer));
      const body = clip(`${item.question} → ${said}`, MAX_TEXT - LINE_END.length) + LINE_END;
      this.#send(bot.id, leponsTag({ kind: "answer", body }), {
        kind: "decision", decisionId: id, chain: this.#current(bot.id)?.chain ?? { id: chainId(), origin: "chat", hops: 0, path: [bot.id] },
      });
    } else this.#deps.feed.settle(id, "dismiss");
    this.#deps.changed?.();
    return { ok: true };
  }

  /** Open cards, failed ones too, oldest first. */
  openDecisions(): FeedItem[] {
    return this.#deps.feed.open().filter((i) => i.kind === "decision");
  }

  roomSend(said: string): Result {
    if (!said.trim()) return { ok: false, error: "empty" };
    const text = clip(said);
    const bots = this.#bots();
    const routed = roomTargets(text, bots);
    if (!routed.ok) return routed;
    this.#room({ kind: "user", text, mode: routed.chief ? "auto" : "at", to: routed.targets.map((b) => b.id) });
    for (const target of routed.targets) {
      const body = routed.chief
        ? withMentionNote(text, mentionsIn(text, bots).filter((b) => b.id !== target.id)) + CHIEF_NOTE
        : text + ROOM_NOTE;
      this.#send(target.id, leponsTag({ kind: "room", body }), { kind: "room", chain: { id: chainId(), origin: "room", hops: 0, path: [target.id] } });
    }
    return { ok: true };
  }

  suggest(caller: string, request: { title: string; why: string }): Result<{ id: string }> {
    const from = this.#bots().find((b) => botKey(b) === caller);
    if (!from) return { ok: false, error: "not_a_bot: suggest works in a bot's own session" };
    if (!request.title.trim() || !request.why.trim()) return { ok: false, error: "empty: a suggestion needs a title and a reason" };
    if (request.title.length > 80 || request.why.length > 300) return { ok: false, error: "too_long: title at most 80 characters, why at most 300" };
    if (this.#deps.feed.open().filter((i) => i.botId === from.id && i.kind === "suggestion").length >= 5)
      return { ok: false, error: "too_many_open: the person has 5 of your suggestions to look at" };
    const item = this.#deps.feed.add(from.id, { kind: "suggestion", title: request.title, why: request.why });
    this.#deps.changed?.();
    return { ok: true, id: item.id };
  }

  suggestion(id: string, start: boolean): Result {
    const item = this.#deps.feed.list().find((i) => i.id === id);
    if (!item || item.kind !== "suggestion" || item.done) return { ok: false, error: "gone: that suggestion is no longer open" };
    if (start) {
      const bot = this.#bots().find((b) => b.id === item.botId);
      if (!bot) {
        this.#deps.feed.settle(id, "skip");
        this.#deps.changed?.();
        return { ok: false, error: "gone: that bot no longer exists" };
      }
      if (bot.paused) return { ok: false, error: `paused: @${bot.handle} is paused` };
      this.#send(bot.id, leponsTag({ kind: "start", body: `${item.title} — ${item.why}${LINE_END}` }), { kind: "start", chain: { id: chainId(), origin: "chat", hops: 0, path: [bot.id] } });
    }
    this.#deps.feed.settle(id, start ? "start" : "skip");
    this.#deps.changed?.();
    return { ok: true };
  }

  /** Called on a timer: each due bot gets one read-only run of its own; what it prints becomes suggestions. */
  lookAround(now: number = this.#deps.clock?.() ?? Date.now()): void {
    for (const bot of this.#bots()) {
      const last = this.#deps.looks.get(bot.id);
      if (this.#looking.has(bot.id) || !lookAroundDue(bot, last === undefined || Number.isNaN(Date.parse(last)) ? undefined : Date.parse(last), new Date(now))) continue;
      this.#looking.add(bot.id);
      void (async () => {
        try {
          // In here: a file that cannot be written must not keep the bot in #looking, nor throw out of the timer.
          this.#deps.looks.set(bot.id, new Date(now).toISOString());
          const output = await this.#deps.look(bot, lookCommand(bot.executor)!);
          for (const s of lookSuggestions(output)) {
            try {
              this.suggest(botKey(bot), { title: clip(s.title, 80), why: clip(s.why, 300) });
            } catch (error) {
              console.warn(`look-around: a suggestion of ${bot.id} could not be saved`, error);
            }
          }
        } catch (error) {
          // A failed run leaves nothing in the feed; the 4 h wait still applies.
          console.warn(`look-around of ${bot.id} failed`, error);
        } finally {
          this.#looking.delete(bot.id);
        }
      })();
    }
  }

  room(): RoomItem[] {
    return this.#deps.room.list();
  }
}

/** The 만들기 도우미's role: it interviews, proposes on one ask_you card, and makes bots only after 모두 만들기. */
export const helperRole = (): string => [
  "You are Lepons' bot maker for this project folder. You help the person make bots: named AI sessions with a role, working in this folder.",
  "1. Call list_repos first to learn this folder's repository id and name; create_bot needs that id as `repo`.",
  "2. Find out what the person wants the bots to do. Ask at most 5 questions in all, mostly with ask_you (short options they can pick); end your turn after each ask_you and wait for the answer. An ask_you card always has its own free-text field: add no \"직접 입력\" or \"기타\" option.",
  '3. Then call ask_you once with `proposal`: the bots you suggest (at most 6, each with name, handle, intro, role, executor, and llm only for a 내 LLM on opencode), options exactly "모두 만들기", "고쳐서 만들기", "그만두기", and recommended 0.',
  '4. On "모두 만들기": call create_bot once per proposed bot, with repo, name, handle, intro, role, executor, llm when given, and jobs []. Leave permit to its default and give no picture: Lepons picks distinct ones. Each shows the person its own approval; tell them which were made and which were not.',
  '5. On "고쳐서 만들기": ask what to change, then propose again as in step 3. On "그만두기": make nothing and say so.',
  'Never call create_bot unless the person picked "모두 만들기" on your latest proposal. Write to the person in the language they use.',
].join("\n");

/** The folder's helper: found by its flag, never by slug, so a user bot named like it is never taken for it. */
export const findHelper = (bots: readonly Bot[], nodeId: string, repoId: string): Bot | undefined =>
  bots.find((b) => b.helper === true && b.nodeId === nodeId && b.repoId === repoId);

/**
 * The folder's hidden helper as saveBot takes it: no jobs, asking in chat, on the PC's AI when that one can use
 * ask_you and create_bot (Claude, Codex), else Claude. A user bot already called @도우미 keeps it: saveBot picks another.
 */
export function helperInput(node: { id: string; agent: AgentKind }, repo: { id: string; path: string }, bots: readonly Bot[]): BotInput {
  const handle = "도우미";
  return {
    helper: true, name: t("bot.helperName"),
    ...(handleProblem(handle, bots.filter((b) => !b.helper).map((b) => b.handle)) ? {} : { handle }),
    nodeId: node.id, repoId: repo.id, folder: repo.path, executor: node.agent === "codex" ? "codex" : "claude", role: helperRole(), fresh: false,
    jobs: [], permit: { chat: "ask", scheduled: "ask" },
  };
}

/** Counts in 내가 볼 것: an open card or suggestion of any age, an open missed or failed run of the last 24 h; never a handoff. */
export const collabNeedsYou = (item: FeedItem, now: number = Date.now()): boolean =>
  !item.done && (item.kind === "decision" || item.kind === "suggestion" ||
    ((item.kind === "missed" || item.kind === "failed") && now - Date.parse(item.at) <= DAY));
