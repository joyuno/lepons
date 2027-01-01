import { open } from "node:fs/promises";

import { posixQuote } from "../session/state.ts";

/**
 * Whose record a file is, when a bot and a person work in one folder: a bot's
 * first prompt is its preamble (botPreamble, `너는 "<slug>" 봇이다. …`): a
 * hand-opened bot session types it first, and a scheduled run (or a message) that
 * opens the session types its Lepons line (`[레폰스:예약] …`) with the preamble after.
 * So a record is the bot's whose opening holds a typed prompt that starts with its
 * preamble, or, only when no such plain-preamble prompt began the record, whose first
 * Lepons-line prompt ends with its preamble; and a person's when it holds neither.
 * Lepons lines carry other people's words (plan 2's room and replies), so only the
 * first one counts, only its closing preamble names the bot,
 * and a preamble quoted inside it names no one.
 * Only a prompt's own shape counts: a tool's output that quotes a preamble
 * (Claude keeps those as arrays or "stdout") is no prompt.
 */

/** How much of a record's start is its opening: past the hooks' and instructions' output (a first prompt came by ~50 KB in 40 transcripts). */
export const ownerBytes = 256 * 1024;
/** Records looked at, here and over SSH, newest first, for the one that is theirs: a night of fresh bot runs is not to hide the person's. A bot's is read once (settled). */
export const ownerScan = 50;

/**
 * A typed prompt that starts with a bot's preamble, as each agent writes one: alike in grep (basic) and RegExp.
 * Claude (2.1, real transcripts): `"role":"user","content":"<text>"`, a whole paste as `\n\n<pasted_content id="…">\n<text>`.
 * Codex: a response_item user message's input_text, an older user_message event, and item_completed's UserMessage
 * (no `[` between its type and its content, which holds an id or two).
 * A literal backslash is `[\\]`: Git for Windows' grep 3.0 does not match `\\n` against a backslash and an n.
 */
const prompts = [
  String.raw`"role":"user","content":"너는 [\\]"`,
  String.raw`"role":"user","content":"[\\n]*<pasted_content id=[\\]"[^"\\]*[\\]">[\\]n너는 [\\]"`,
  String.raw`"role":"user"[^[]*\[{"type":"input_text","text":"너는 [\\]"`,
  String.raw`"type":"user_message","message":"너는 [\\]"`,
  String.raw`"type":"UserMessage"[^[]*\[{"type":"text","text":"너는 [\\]"`,
];
/** The same shapes for a prompt that starts with a Lepons line (agent/bots.ts leponsLine). */
const tagged = prompts.map((prompt) => prompt.replace(String.raw`너는 [\\]"`, String.raw`\[레폰스:`));
/**
 * Such a prompt whose text ends with a preamble: its opening words, its last words, then the string's close, or the
 * paste's (Claude 2.1: `\n</pasted_content id="…">`, and a line break after it since 2.1.358).
 */
const closing = tagged.map((prompt) =>
  String.raw`${prompt}.*너는 [\\]".*[\\]" 봇이다\..*덧붙인다\.${prompt.includes("pasted_content") ? String.raw`[\\n]*</pasted_content[^>]*>[\\n]*` : ""}"`);
/** A plain prompt's shape with a preamble's opening words after it: what `named` reads, for grep. */
const plainNamed = prompts.map((prompt) => String.raw`${prompt}.*[\\]" 봇이다\.`);
const PREAMBLE = String.raw`너는 \"`;
const NAMED = String.raw`\" 봇이다.`;
const json = (name: string) => JSON.stringify(name).slice(1, -1);
/** Each prompt shape with the preamble's name after it, as JSON wrote it (a quote in it escaped too). */
const named = prompts.map((prompt) => new RegExp(`${prompt}(.*?)\\\\" 봇이다\\.`, "g"));
/** One bot's preamble in such a prompt's line, for grep -F. */
const needle = (name: string) => `너는 \\"${json(name)}\\" 봇이다.`;

/**
 * Each file's bots, once settled: a whole opening read, or one naming a bot. An opening is never written again.
 * ponytail: kept while Lepons runs, a short list per record file it ever looked at.
 */
const settled = new Map<string, string[]>();

async function botsOf(path: string): Promise<string[] | undefined> {
  const known = settled.get(path);
  if (known) return known;
  const handle = await open(path, "r").catch(() => undefined);
  if (!handle) return undefined;
  try {
    const head = Buffer.alloc(ownerBytes);
    const { bytesRead } = await handle.read(head, 0, ownerBytes, 0);
    const text = head.toString("utf8", 0, bytesRead);
    const found = named.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1]!));
    // Only when no preamble prompt began it (a bot session opened by hand gets reply lines later): the first
    // Lepons-line prompt, as grep -m1, named by its last preamble, as sed keeps it.
    const at = found.length > 0 ? Infinity : Math.min(...tagged.map((prompt) => new RegExp(prompt).exec(text)?.index ?? Infinity));
    const end = text.indexOf("\n", at);
    const line = at === Infinity ? "" : text.slice(text.lastIndexOf("\n", at) + 1, end < 0 ? undefined : end);
    if (closing.some((prompt) => new RegExp(prompt).test(line))) {
      const rest = line.slice(line.lastIndexOf(PREAMBLE) + PREAMBLE.length);
      const cut = rest.indexOf(NAMED);
      if (cut >= 0) found.push(rest.slice(0, cut));
    }
    if (found.length > 0 || bytesRead === ownerBytes) settled.set(path, found);
    return found;
  } finally {
    await handle.close();
  }
}

/**
 * The names a bot's preamble may carry: its slug, and its name for records from before slug, whose preamble named it.
 * ponytail: a bot renamed again after the upgrade matches only its current name, not the one its old records hold; and
 * a name may equal a twin's slug (a bot named "리뷰어-2" beside the second 리뷰어), which then reads that twin's records.
 * Upgrade path: keep the name a bot had at the upgrade in bots.json and pass that instead of the current one.
 */
export type BotNames = string | readonly string[];
const namesOf = (bot: BotNames): string[] => [...new Set(typeof bot === "string" ? [bot] : bot)];

/** Whether the record at `path` is the bot `bot`'s (by any of its names), or with none, a person's. */
export async function owns(path: string, bot: BotNames | undefined): Promise<boolean> {
  const found = await botsOf(path);
  return found !== undefined && (bot === undefined ? found.length === 0 : namesOf(bot).some((name) => found.includes(json(name))));
}

/**
 * The same in sh, of the file in "$f": succeeds when it is theirs. The preamble prompts' lines cut to their leading
 * preamble, or with none, the first Lepons-line prompt cut to its last one when it ends with one; each then cut after
 * its name (`너는 \"<name>\" 봇이다.`), as JS reads it, and matched whole against the bot's names, or for a person, none.
 */
export const ownsScript = (bot: BotNames | undefined): string => {
  const grep = (flags: string, list: string[]) => `LC_ALL=C grep ${flags}${list.map((prompt) => `-e ${posixQuote(prompt)}`).join(" ")}`;
  const sed = (list: string[]) => `LC_ALL=C sed ${list.map((script) => `-e ${posixQuote(script)}`).join(" ")}`;
  const head = `head -c ${ownerBytes} "$f"`;
  const preamble = PREAMBLE.replace("\\", "\\\\");
  // To the line's first preamble, which is the prompt's own (nothing before a prompt's text holds one). Not by the shapes:
  // GNU sed reads `[\\n]` in a bracket apart from grep. A one-byte mark stands in for a non-greedy match.
  const leading = sed([`s/${preamble}/\x01&/`, "s/^[^\x01]*\x01//"]);
  const last = sed([`s/.*${preamble}/${preamble}/`]);
  const named = sed([String.raw`s/\\" 봇이다\..*/\\" 봇이다./`]);
  const lines = `{ ${head} | ${grep("-q ", plainNamed)} && ${head} | ${grep("", plainNamed)} | ${leading} || ${head} | ${grep("-m1 ", tagged)} | ${grep("", closing)} | ${last}; } | ${named}`;
  return bot === undefined
    // Most records name no bot anywhere in their opening: one look tells, where the whole takes ten programs a file.
    ? `! { ${head} | LC_ALL=C grep -qF ${posixQuote(NAMED)} && ${lines} | LC_ALL=C grep -q ${posixQuote(String.raw`[\\]" 봇이다\.$`)}; }`
    : `${lines} | LC_ALL=C grep -qxF ${namesOf(bot).map((name) => `-e ${posixQuote(needle(name))}`).join(" ")}`;
};

/** In sh: the newest of the records `glob` names that are theirs, among the newest few. Prints its path, or nothing. Run it in `$(…)`: it sets IFS, as a home folder's name may hold a space. */
export const pickScript = (glob: string, bot: BotNames | undefined): string =>
  `IFS='\n'; for f in $(ls -t ${glob} 2>/dev/null | head -${ownerScan}); do ${ownsScript(bot)} && { echo "$f"; break; }; done`;
