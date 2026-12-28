import { createReadStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { pipeline, type Readable } from "node:stream";
import { createZstdDecompress } from "node:zlib";

import type { PastConversation, PastFound } from "../shared/ipc.ts";
import { posixQuote } from "../session/state.ts";
import { cwdPatterns, fileTail, headBytes, onePathALine, parseCodexRollout, same } from "./codex.ts";
import { claudeEntry, codexEntry, codexNames, parsePastListing } from "./past.ts";
import { parseTranscript, projectSlug } from "./transcript.ts";

/**
 * The search window's look through what was said in a folder's past conversations: past.ts's list, but every record of
 * it, and by the words. Two steps, as records run to hundreds of MB: a fast pass over the raw bytes for lines that may
 * hold the query (`rough`), then those few lines read as the chat reads them, so only what the person or the AI said
 * counts. On another PC grep does the first step and the lines it finds are read here.
 */

type Agent = PastConversation["agent"];

/** The most conversations a folder gives. */
const foundLimit = 30;
/** Read from each end of a transcript for its title and who drove it, as past.ts does. */
const endBytes = 64 * 1024;
const sdkMark = '"entrypoint":"sdk';
/** In a subagent's session_meta (codex.ts): its "person" is another AI. */
const subagentMark = '"source":{"subagent"';

/** A pasted query is cut: it travels in a command line. */
const asked = (query: string) => query.trim().normalize("NFC").slice(0, 200);

/** The query in a message's own text, whatever the case. */
const exact = (query: string) => new RegExp(asked(query).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");

/**
 * The query as a record's JSON holds it, a pattern both RegExp and grep -E read alike, over bytes. Either case of each
 * letter is spelled out: grep -i needs a UTF-8 locale for É or Д, which a PC may not have. It holds no quote or
 * backslash of its own -- a Windows PC's command line eats those -- so what JSON escapes is any two bytes and `'` and
 * `^` any one: a line too many is dropped when read.
 */
function rough(query: string): string {
  return [...asked(query)].map((char) => {
    if (char === "'" || char === "^") return ".";
    if (JSON.stringify(char).length > 3) return "..";
    if (/[\x21-\x7e]/.test(char) && !/[a-z0-9\]]/i.test(char)) return `[${char}]`;
    const cases = [...new Set([char, char.toLowerCase(), char.toUpperCase()])];
    return cases.length === 1 ? char : `(${cases.join("|")})`;
  }).join("");
}

/** What was said in one record line that holds the query, with a little around it; the last of it, when a line says more. */
function saidIn(agent: Agent, line: string, query: RegExp): string | undefined {
  // ponytail: these keep a message's first 20,000 characters, so words further into a long paste are not found.
  const { events } = agent === "claude" ? parseTranscript(line, true) : parseCodexRollout(line, true);
  let found: string | undefined;
  for (const event of events) {
    if (event.kind !== "prompt" && event.kind !== "note") continue;
    const hit = query.exec(event.text);
    if (hit) found = around(event.text, hit.index, hit[0].length);
  }
  return found;
}

/** About 80 characters around a match, on one line. */
function around(text: string, at: number, length: number): string {
  const from = Math.max(0, at - 30);
  const to = at + length + 50;
  // A cut through an emoji leaves half of it.
  const cut = text.slice(from, to).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "").replace(/\s+/g, " ").trim();
  return `${from > 0 ? "…" : ""}${cut}${to < text.length ? "…" : ""}`;
}

/** How far into a line its kind is told. */
const kindBytes = 2048;
/** By its start, whether a line can be someone's words: most of a record is what tools gave back, and is not even parsed. */
const speaks: Record<Agent, (start: string) => boolean> = {
  claude: (start) => /"role":"(?:user|assistant)"|"type":"queued_command"/.test(start) && !/^\{"type":"api-request|"type":"tool_result"|"isSidechain":true/.test(start),
  codex: (start) => /"type":"(?:UserMessage|AgentMessage)"/.test(start),
};

/** A long line without its pictures: a prompt's are megabytes of base64 in its line. */
function unpictured(line: Buffer): Buffer {
  const parts: Buffer[] = [];
  let at = 0;
  for (let from; (from = line.indexOf('"data":"', at)) >= 0; ) {
    const end = line.indexOf('"', from + 8);
    if (end < 0) break;
    parts.push(line.subarray(at, from + 8));
    at = end;
  }
  return Buffer.concat([...parts, line.subarray(at)]);
}

/** A record's bytes; a rollout Codex packed (`.jsonl.zst`) unpacked on the way. */
const bytesOf = (path: string): Readable =>
  path.endsWith(".zst")
    ? pipeline(createReadStream(path), createZstdDecompress({ chunkSize: 1 << 19 }), () => {})
    : createReadStream(path, { highWaterMark: 1 << 19 });

/** The start of a record. */
async function opening(path: string, bytes: number): Promise<string> {
  const stream = path.endsWith(".zst") ? bytesOf(path) : createReadStream(path, { end: bytes - 1 });
  const parts: Buffer[] = [];
  let read = 0;
  for await (const chunk of stream) {
    parts.push(chunk as Buffer);
    if ((read += (chunk as Buffer).length) >= bytes) break;
  }
  return Buffer.concat(parts).toString("utf8", 0, bytes);
}

/** The newest words of a record that hold the query, read half a megabyte at a time: the app goes on between two. */
async function newestSaid(path: string, agent: Agent, near: RegExp, query: RegExp, signal: AbortSignal): Promise<string | undefined> {
  let found: string | undefined;
  const scan = (block: Buffer) => {
    // latin1: one character a byte, so `near` runs on the bytes and its places are theirs.
    const text = block.toString("latin1");
    near.lastIndex = 0;
    for (let hit; (hit = near.exec(text)); ) {
      const start = text.lastIndexOf("\n", hit.index) + 1;
      const next = text.indexOf("\n", hit.index);
      const end = next < 0 ? text.length : next;
      near.lastIndex = end + 1;
      if (speaks[agent](text.slice(start, Math.min(end, start + kindBytes)))) found = saidIn(agent, block.toString("utf8", start, end), query) ?? found;
    }
  };
  // The line the last chunk broke off in: kept in pieces, let go once its start says nobody is speaking.
  let line: Buffer[] = [];
  let size = 0;
  let dropped = false;
  const hold = (piece: Buffer) => {
    const known = size >= kindBytes;
    size += piece.length;
    if (dropped) return;
    line.push(piece);
    if (!known && size >= kindBytes) {
      line = [Buffer.concat(line)];
      dropped = !speaks[agent](line[0]!.toString("latin1", 0, kindBytes));
    }
    if (dropped) line = [];
  };
  const finish = () => {
    if (size > 0 && !dropped) scan(unpictured(Buffer.concat(line)));
    line = [];
    size = 0;
    dropped = false;
  };
  for await (const chunk of bytesOf(path) as AsyncIterable<Buffer>) {
    if (signal.aborted) break;
    const first = chunk.indexOf(10);
    if (first < 0) {
      hold(chunk);
      continue;
    }
    hold(chunk.subarray(0, first));
    finish();
    const last = chunk.lastIndexOf(10);
    if (last > first) scan(chunk.subarray(first + 1, last));
    if (last + 1 < chunk.length) hold(chunk.subarray(last + 1));
  }
  if (!signal.aborted) finish();
  return found;
}

/** Each rollout's folder, "" for a subagent's: written once, in its first line. ponytail: a short string per rollout, kept while Lepons runs. */
const rolloutCwds = new Map<string, string>();
async function rolloutCwd(path: string): Promise<string> {
  const known = rolloutCwds.get(path);
  if (known !== undefined) return known;
  const head = await opening(path, headBytes).catch(() => "");
  const written = /"cwd":("(?:[^"\\]|\\.)*")/.exec(head)?.[1];
  if (written === undefined) return "";
  const cwd = head.includes(subagentMark) ? "" : JSON.parse(written) as string;
  rolloutCwds.set(path, cwd);
  return cwd;
}

/** On this PC: the folder's conversations whose words hold `query`, newest first. Stopped by `signal`, it gives what it had. */
export async function searchPastLocal(folder: string, label: string, query: string, signal: AbortSignal, home = homedir()): Promise<PastFound[]> {
  const records: Array<{ agent: Agent; path: string; at: number }> = [];
  const add = async (agent: Agent, path: string) => {
    const info = await stat(path).catch(() => undefined);
    if (info) records.push({ agent, path, at: info.mtimeMs });
  };
  const dir = join(home, ".claude", "projects", projectSlug(folder));
  for (const name of await readdir(dir).catch(() => [])) if (name.endsWith(".jsonl")) await add("claude", join(dir, name));
  const root = join(home, ".codex", "sessions");
  for (const name of (await readdir(root, { recursive: true }).catch(() => [])) as string[]) {
    if (signal.aborted) return [];
    if (/rollout-[^/\\]*\.jsonl(\.zst)?$/.test(name) && same(await rolloutCwd(join(root, name)), folder)) await add("codex", join(root, name));
  }
  const names = codexNames(await readFile(join(home, ".codex", "session_index.jsonl"), "utf8").catch(() => ""));

  // By bytes: the pattern's own beyond ASCII become the same latin1 characters the record's do.
  const near = new RegExp(Buffer.from(rough(query), "utf8").toString("latin1"), "g");
  const words = exact(query);
  const found = new Map<string, PastFound>();
  for (const { agent, path, at } of records.sort((a, b) => b.at - a.at)) {
    if (signal.aborted || found.size >= foundLimit) break;
    try {
      const past = agent === "claude"
        ? claudeEntry(path.slice(dir.length + 1, -".jsonl".length), at, `${await opening(path, endBytes)}\n${await fileTail(path, endBytes) ?? ""}`, label)
        : codexEntry(path.replace(/\.zst$/, ""), at, names);
      if (!past || found.has(past.id)) continue;
      const snippet = await newestSaid(path, agent, near, words, signal);
      if (snippet !== undefined) found.set(past.id, { past, snippet });
    } catch {
      // One record gone or unreadable costs only itself.
    }
  }
  return [...found.values()];
}

/** Of a record's lines that may hold the query, how many of the newest are brought over: grep can still take a program's line for words. */
const linesKept = 5;
/** And of those, at most so much: a message longer than that is not found on another PC. */
const linesBytes = 100_000;

/**
 * The same on another PC, `claudeDir` being its ~/.claude/projects/<slug> ("" when its home is unknown). Printed as
 * parsePastListing reads it, each conversation's title lines followed by its lines that may hold the query; `@@codex`
 * between the agents, `@@index` last, by which a whole answer is told from one cut off. POSIX sh and grep, all in the C
 * locale: bytes, so Korean matches as it is written and a record cut mid-character is no "binary file".
 * ponytail: rollouts Codex packed (.zst) are passed over there, as few PCs have zstd.
 */
export function remotePastSearchScript(claudeDir: string, repoPath: string, query: string): string {
  // Inside one JSON string that is someone's words, from its opening quote on.
  const said = (keys: string) => posixQuote(`(${keys}):"([^"\\]|[\\].)*${rough(query)}`);
  const text = '"type":"[Tt]ext","text"';
  const notSaid = '^[{]"type":"api-request|"type":"tool_result"|"isSidechain":true|"isMeta":true|"isCompactSummary":true|"origin":[{]"kind":"[^h]|"role":"user","content":"<[^cp]';
  const each = (files: string, keys: string, drop: string, skip: string, titles: string) =>
    // The empty line first: once nobody reads this any more, writing it ends the script. Then one grep, as most records
    // have nothing and a process is slow to start on Windows.
    `n=0; for f in $(${files}); do echo || exit; [ $n -lt ${foundLimit} ] || break; grep -qE ${said(keys)} "$f" || continue; ${skip}` +
    `s=$(grep -E ${said(keys)} "$f" | grep ${drop} | tail -n ${linesKept} | sed 's|"data":"[^"]*"|"data":""|g' | tail -c ${linesBytes}); [ -n "$s" ] || continue; n=$((n+1)); ` +
    `echo "@@ $(stat -c %Y "$f" 2>/dev/null || stat -f %m "$f") $f"; ${titles}; printf '%s\\n' "$s"; done; `;
  const claude = claudeDir === "" ? "" : each(
    `ls -t ${posixQuote(claudeDir)}/*.jsonl`,
    `${text}|"role":"user","content"|"type":"queued_command","prompt"`,
    `-vE ${posixQuote(notSaid)}`,
    `head -c ${endBytes} "$f" | grep -qF ${posixQuote(sdkMark)} && continue; `,
    `{ head -c ${endBytes} "$f"; echo; tail -c ${endBytes} "$f"; } | grep -E '^[{]"type":"(ai-title|custom-title|last-prompt)"'`,
  );
  // Every rollout's head in one go, `==> <path> <==` before each (sed: one in someone's words is none); asked of each file on its own, hundreds take long.
  // Both parentheses of a case: a Mac's bash 3.2 ends $(…) at a lone one.
  const rollouts =
    `head -c ${headBytes} /dev/null $(ls -t "$HOME"/.codex/sessions/*/*/*/rollout-*.jsonl) | sed 's|\\(.\\)==> /|\\1==>/|g' | grep -F -e '==> /' ${cwdPatterns(repoPath)} | grep -vF ${posixQuote(subagentMark)} | ` +
    `while read -r l; do case $l in ("==> "*) p=\${l#"==> "}; p=\${p%" <=="};; (*) [ "$p" = "$q" ] || echo "$p"; q=$p;; esac; done`;
  const codex = each(rollouts, text, `-E '"type":"(UserMessage|AgentMessage)"'`, "", `id=\${f%.jsonl}; set -- "$@" -e "\${id##*-}"`);
  return (
    `{ export LC_ALL=C; set --; ${onePathALine}${claude}echo; echo @@codex; ${codex}` +
    `echo; echo @@index; [ $# -gt 0 ] && grep -hF "$@" "$HOME"/.codex/session_index.jsonl; } 2>/dev/null; true`
  );
}

/** That script's printout, newest first; null when it was cut off before its end. */
export function parsePastSearch(output: string, label: string, query: string): PastFound[] | null {
  const [listing = "", index] = `\n${output}`.split("\n@@index\n");
  if (index === undefined) return null;
  const words = exact(query);
  const found: PastFound[] = [];
  for (const [at, part] of listing.split("\n@@codex\n").entries()) {
    const agent = at === 0 ? "claude" : "codex";
    for (const block of part.split("\n@@ ").slice(1)) {
      const [past] = parsePastListing(agent, `@@ ${block}\n@@index\n${index}`, label);
      let snippet: string | undefined;
      for (const line of past ? block.split("\n").slice(1) : []) snippet = saidIn(agent, line, words) ?? snippet;
      if (past && snippet !== undefined) found.push({ past, snippet });
    }
  }
  return found.sort((a, b) => b.past.at - a.past.at).slice(0, foundLimit);
}

/** What a command prints, as it comes (ssh/capabilities.ts execInPty without its terminal), and dropping its connection. */
interface Going {
  channel: { setEncoding(encoding: "utf8"): unknown; on(event: "data" | "close", heard: (chunk: string) => void): unknown; stderr: { resume(): unknown } };
  end(): void;
}

/**
 * The search on another PC, on a connection of its own (`open`) so that `signal` can drop it: the script then ends at
 * its next record. Null when the PC could not be reached, or the search was cut off.
 */
export async function searchPastRemote(
  open: (script: string) => Promise<Going | undefined>, claudeDir: string, repoPath: string, label: string, query: string, signal: AbortSignal,
): Promise<PastFound[] | null> {
  if (signal.aborted) return null;
  const going = await open(remotePastSearchScript(claudeDir, repoPath, query));
  if (!going) return null;
  const { channel, end } = going;
  let output = "";
  await new Promise<void>((resolve) => {
    channel.setEncoding("utf8");
    channel.stderr.resume();
    channel.on("data", (chunk) => { output += chunk; });
    channel.on("close", () => resolve());
    const stop = () => { end(); resolve(); };
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
  return signal.aborted ? null : parsePastSearch(output, label, query);
}
