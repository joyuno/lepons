import { leponsItem, type ChatItem } from "./chat.ts";

/** The tags the PC types (cockpit agent/bot-collab.ts readLeponsLine's TAG): any other is the person's own words. */
const TAG = /^(?:답|지휘실|제안|예약|첫 대화|@[가-힣a-z0-9_]{1,16} (?:질문|답|넘김))$/u;

/**
 * A prompt in a bot's chat that Lepons typed (chat.ts leponsItem), with a tag the PC writes; undefined for the person's
 * own words. A preamble followed by a Lepons line (a first chat) reads as that line.
 */
export function botLine(text: string, at: number): Extract<ChatItem, { kind: "lepons" }> | undefined {
  const item = leponsItem(text, at);
  if (item?.tag === "preamble") return botLine(item.text.trim(), at) ?? item;
  return item && TAG.test(item.tag) ? item : undefined;
}

/** The PC's words for each kind of line (bot.line.*); `{from}`: the bot that sent it. */
export type LineWords = Record<"answer" | "ask" | "reply" | "handoff" | "room" | "start" | "scheduled" | "first" | "preamble", string>;
const PLAIN: Record<string, keyof LineWords> = { 답: "answer", 지휘실: "room", 제안: "start", 예약: "scheduled", "첫 대화": "first", preamble: "preamble" };
const FROM = { 질문: "ask", 답: "reply", 넘김: "handoff" } as const;

/** A Lepons line (botLine) as its row reads: its kind's words, then its text. `from`: the bot a handoff tag came from. */
export function leponsWords(tag: string, text: string, labels: LineWords): { words: string; from?: string } {
  const body = text.trim();
  const handoff = /^@(\S+) (질문|답|넘김)$/.exec(tag);
  const plain = PLAIN[tag];
  const label = handoff ? labels[FROM[handoff[2] as keyof typeof FROM]].replace("{from}", handoff[1]!) : plain ? labels[plain] : tag;
  return { words: body ? `${label} · ${body}` : label, ...(handoff ? { from: handoff[1]! } : {}) };
}

/** The PC's note on a line that @-names a bot (cockpit agent/bot-collab.ts withoutMentionNote, copied): off the end, the person's words stay. */
export const withoutMentionNote = (text: string): string =>
  text.replace(/(?: \(@[가-힣a-z0-9_]+ is the bot "(?:(?!"; reach it with message_bot\.\)).)*"; reach it with message_bot\.\))+$/, "");
