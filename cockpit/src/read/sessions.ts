import { createReadStream } from "node:fs";
import { lstat, open, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

import { posixQuote } from "../session/state.ts";
import { runRemoteStatus } from "../ssh/capabilities.ts";
import type { ConnectOptions } from "../ssh/connect.ts";
import { headBytes } from "../workflow/codex.ts";
import { projectSlug } from "../workflow/transcript.ts";
import { readError, type ReadResponse } from "./envelope.ts";
import { maxMatches, grepRemote, type GrepMatch, type GrepResult } from "./grep.ts";
import { grepLocal } from "./grep-local.ts";
import { readLocalFile } from "./local.ts";
import { readRemoteFile } from "./remote.ts";
import { normalizeWirePath } from "./wire-path.ts";

/**
 * A shared folder's Claude and Codex session records, read-only under this name in the folder itself: shared, read
 * and taken away with the folder, and a read of them is a read of that folder. Nothing else of ~/.claude or ~/.codex
 * is reachable -- no settings, skills, sign-ins or other folders' records.
 */
export const HISTORY = ".lepons-sessions";

/**
 * The most of one record read or searched. A session record runs to tens of MB (33 MB seen here), far past what a read
 * returns: it is read whole, masked, and then cut to a range or its end (lastPart).
 */
export const HISTORY_MAX_BYTES = 50 << 20;

/** A text's last `bytes` at most, starting on a line: those lines, the first one's number and the text's line count. */
export function lastPart(text: string, bytes: number): { text: string; from: number; total: number } {
  const all = Buffer.from(text, "utf8");
  // As lineRange counts: a trailing newline ends the last line, it does not start another.
  const body = all.at(-1) === 0x0a ? all.subarray(0, -1) : all;
  const lines = (buffer: Buffer) => { let n = 1; for (const byte of buffer) if (byte === 0x0a) n++; return n; };
  const total = body.length === 0 ? 0 : lines(body);
  if (all.length <= bytes) return { text, from: 1, total };
  const start = body.indexOf(0x0a, all.length - bytes - 1) + 1;
  // One line longer than the whole budget: its end, cut where it must be.
  const cut = start === 0 ? body.length - bytes : start;
  return { text: body.subarray(cut).toString("utf8"), from: lines(body.subarray(0, cut)), total };
}

/** A shared folder, where its owner's agents keep records (`home`), and how to reach that PC (none: this one). */
export interface HistorySource { root: string; home: string; salt: string; connect?: ConnectOptions }

/** What follows HISTORY/ in a path ("" for HISTORY itself); undefined for a path of the folder's own. */
export function historyPath(path: string): string | undefined {
  if (path === HISTORY || path === `${HISTORY}/`) return "";
  return path.startsWith(`${HISTORY}/`) ? path.slice(HISTORY.length + 1) : undefined;
}

/** Whether a session's cwd is `folder` or inside it. A drive-letter folder (Windows) ignores case and takes \ for /. */
export function within(cwd: string, folder: string): boolean {
  const windows = /^[A-Za-z]:[\\/]/.test(folder);
  const plain = (path: string) => {
    const composed = path.normalize("NFC");
    return (windows ? composed.replaceAll("\\", "/").toLowerCase() : composed).replace(/\/+$/, "");
  };
  const [at, top] = [plain(cwd), plain(folder)];
  return at === top || at.startsWith(`${top}/`);
}

/** The first `"cwd":"…"` in a record's text, decoded. */
export function cwdIn(text: string): string | undefined {
  const found = /"cwd":("(?:[^"\\]|\\.)*")/.exec(text)?.[1];
  try {
    return found === undefined ? undefined : (JSON.parse(found) as string);
  } catch {
    return undefined;
  }
}

/** A record file: path under its folder, bytes, modified time in seconds, and the first cwd written in it. */
interface Record_ { path: string; size: number; at: number; cwd?: string }
/**
 * What may be the folder's: Claude project folders named one of its slugs, or one and "-", each with every top-level
 * record (`<id>.jsonl`) and the folders beside them (a record's `<id>/`, `memory/`); and Codex rollouts. `allowed` decides.
 */
export interface Listing {
  claude: Array<{ slug: string; files: Record_[]; dirs: string[] }>;
  codex: Record_[];
}
/** One Claude folder or one rollout instead of all, to check a path before it is read. */
type Only = { claude: string } | { codex: string };

/** The folder's slugs: a Mac keeps a Korean name decomposed, which slugs to more dashes than the composed one. */
export const slugsOf = (folder: string): string[] => [...new Set([projectSlug(folder.normalize("NFC")), projectSlug(folder.normalize("NFD"))])];
const candidate = (name: string, slugs: readonly string[]) => slugs.some((slug) => name === slug || name.startsWith(`${slug}-`));

/**
 * The folder's own, record by record. A slug maps every character but a-z and 0-9 to "-", so one Claude folder can
 * hold sessions of several folders (`lepons_pet`, `lepons-pet`, `lepons/pet`; Korean names of one length): each
 * top-level record is judged by its own cwd, a record's `<id>/` follows that record, and `memory/` -- notes of the
 * whole Claude folder -- only when every record there is the folder's. Rollouts by their session_meta cwd.
 */
export function allowed(listing: Listing, folder: string): Listing {
  const slugs = slugsOf(folder);
  const mine = (file: Record_) => file.cwd !== undefined && within(file.cwd, folder);
  const seen = new Set<string>();
  return {
    claude: listing.claude.flatMap((dir) => {
      const files = candidate(dir.slug, slugs) ? dir.files.filter(mine) : [];
      if (files.length === 0) return [];
      const whole = files.length === dir.files.length;
      return [{ slug: dir.slug, files, dirs: dir.dirs.filter((name) => (name === "memory" ? whole : files.some((file) => file.path === `${name}.jsonl`))) }];
    }),
    codex: listing.codex.filter((file) => mine(file) && !seen.has(file.path) && Boolean(seen.add(file.path))),
  };
}

const claudeSlug = /^[A-Za-z0-9-]+$/;
const rolloutPath = /^\d{4}\/\d{2}\/\d{2}\/rollout-[A-Za-z0-9._-]+\.jsonl$/;
/**
 * The cwd in a record, for the remote side. No backslash anywhere in what is sent: a Windows PC whose SSH shell is Git
 * Bash gets the command through a Windows command line, which turns `\\` into `\` and eats `\"` (seen with the test
 * node on Windows). A path holding a quote is cut short here, and then fails cwdIn: left out, never let in.
 */
const cwdPattern = `"cwd":"[^"]*"`;

async function head(path: string, bytes: number): Promise<string> {
  const handle = await open(path, "r").catch(() => undefined);
  if (!handle) return "";
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * How far into a Claude record its first cwd is looked for; none by then, not the folder's. 2 MB, not 64 KB: real
 * records here put it as late as 786 KB (line 55, after big snapshot lines), and 7 of 73 past 64 KB.
 */
const cwdWithin = 2 << 20;

/** The first cwd in a Claude record within cwdWithin. */
async function firstCwd(path: string): Promise<string | undefined> {
  const decoder = new StringDecoder("utf8");
  let carry = "";
  try {
    for await (const chunk of createReadStream(path, { end: cwdWithin - 1 }) as AsyncIterable<Buffer>) {
      const text = carry + decoder.write(chunk);
      const cwd = cwdIn(text);
      if (cwd !== undefined) return cwd;
      // Enough of the end for a cwd cut in two by the chunk.
      carry = text.slice(-8192);
    }
  } catch { /* gone or unreadable: no cwd, so not the folder's */ }
  return undefined;
}

/** Regular files only (no links) in `dir` passing `keep`, with size and time. */
async function filesIn(dir: string, keep: (name: string) => boolean): Promise<Array<Record_ & { full: string }>> {
  const found: Array<Record_ & { full: string }> = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !keep(entry.name)) continue;
    const info = await stat(join(dir, entry.name)).catch(() => undefined);
    if (info) found.push({ path: entry.name, full: join(dir, entry.name), size: info.size, at: Math.floor(info.mtimeMs / 1000) });
  }
  return found;
}

async function listLocal(home: string, folder: string, only?: Only): Promise<Listing> {
  const slugs = slugsOf(folder);
  const projects = join(home, ".claude", "projects");
  const names = only ? ("claude" in only ? [only.claude] : [])
    : (await readdir(projects, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && candidate(entry.name, slugs)).map((entry) => entry.name);
  const claude: Listing["claude"] = [];
  for (const name of names) {
    const dir = join(projects, name);
    // A link or junction is no Claude folder (lstat: a junction is a link, not a directory, here too).
    if (!(await lstat(dir).catch(() => undefined))?.isDirectory()) continue;
    const files: Record_[] = [];
    for (const file of await filesIn(dir, (entry) => entry.endsWith(".jsonl"))) {
      const cwd = await firstCwd(file.full);
      files.push({ path: file.path, size: file.size, at: file.at, ...(cwd === undefined ? {} : { cwd }) });
    }
    const dirs = (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    claude.push({ slug: name, files, dirs });
  }

  const sessions = join(home, ".codex", "sessions");
  const codex: Listing["codex"] = [];
  const days: string[] = [];
  if (only) {
    if ("codex" in only) days.push(only.codex.slice(0, only.codex.lastIndexOf("/")));
  } else {
    const below = async (dir: string) => (await readdir(join(sessions, dir), { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory()).map((entry) => dir ? `${dir}/${entry.name}` : entry.name);
    for (const year of await below("")) for (const month of await below(year)) days.push(...(await below(month)));
  }
  for (const day of days) {
    const keep = (name: string) => (only && "codex" in only ? `${day}/${name}` === only.codex : name.startsWith("rollout-") && name.endsWith(".jsonl"));
    for (const file of await filesIn(join(sessions, day), keep)) {
      const cwd = cwdIn(await head(file.full, headBytes));
      codex.push({ path: `${day}/${file.path}`, size: file.size, at: file.at, ...(cwd === undefined ? {} : { cwd }) });
    }
  }
  return { claude, codex };
}

/**
 * The same listing on another PC, in one command, tab-separated lines: `D slug`, `F slug name size time cwd` for each
 * top-level record, `S slug name` for each folder beside them, and `C path size time cwd` for rollouts. Rollouts are
 * narrowed there by the folder's path as their cwd starts (composed and decomposed, either slash on Windows) so only a
 * few are stat'ed; `allowed` still decides. `files`: sizes and times too (the index), otherwise 0.
 */
export function remoteListScript(home: string, folder: string, files: boolean, only?: Only): string {
  const time = (f: string) => (files ? `$(stat -c %Y ${f} 2>/dev/null || stat -f %m ${f})` : "0");
  const size = (f: string) => (files ? `$(wc -c <${f} | tr -d ' ')` : "0");
  const dirs = only ? ("claude" in only ? `"$H"/.claude/projects/${only.claude}` : "")
    : slugsOf(folder).map((slug) => `"$H"/.claude/projects/${slug} "$H"/.claude/projects/${slug}-*`).join(" ");
  const claude = dirs === "" ? "" :
    // `seen`: a folder both slugs' patterns match is listed once.
    `seen=; for d in ${dirs}; do [ -d "$d" ] && [ ! -L "$d" ] || continue; s=\${d##*/}; ` +
    `case " $seen " in *" $s "*) continue;; esac; seen="$seen $s"; printf 'D\\t%s\\n' "$s"; ` +
    // -m1 within cwdWithin: its first cwd, as listLocal reads it.
    `for f in "$d"/*.jsonl; do [ -f "$f" ] && [ ! -L "$f" ] || continue; ` +
    `printf 'F\\t%s\\t%s\\t%s\\t%s\\t%s\\n' "$s" "\${f##*/}" "${size('"$f"')}" "${time('"$f"')}" "$(head -c ${cwdWithin} "$f" | LC_ALL=C grep -m1 -oE ${posixQuote(cwdPattern)} | head -1)"; done; ` +
    `for x in "$d"/*/; do y=\${x%/}; [ -d "$y" ] && [ ! -L "$y" ] && printf 'S\\t%s\\t%s\\n' "$s" "\${y##*/}"; done; ` +
    `done; `;
  const windows = /^[A-Za-z]:\//.test(folder);
  // The cwd as JSON writes it, without its closing quote: the folder and anything under it, and some neighbours.
  const spellings = windows ? [folder, folder.replaceAll("/", "\\")] : [folder];
  // A basic expression, as Git for Windows' grep 3.0 aborts on -F with -i; every character a backslash would escape
  // (or that JSON escaped with one) matches any, for the reason at cwdPattern. Looser, never stricter: allowed() decides.
  const needles = [...new Set(spellings.flatMap((path) => [path.normalize("NFC"), path.normalize("NFD")]))]
    .map((path) => `-e ${posixQuote(`"cwd":${JSON.stringify(path).slice(0, -1)}`.replace(/[\\.[\]*^$]/g, "."))}`).join(" ");
  const start = only ? ("codex" in only ? `"$H"/.codex/sessions/${posixQuote(only.codex)}` : "") : `"$H"/.codex/sessions`;
  const codex = start === "" ? "" :
    // -m1: the first cwd is session_meta's, on the first line. /dev/null makes grep name the file even when given one.
    `LC_ALL=C find ${start} -type f -name 'rollout-*.jsonl' -exec grep -m1 -oE ${posixQuote(cwdPattern)} /dev/null {} + 2>/dev/null | LC_ALL=C grep${windows ? " -i" : ""} ${needles} | ` +
    `while IFS= read -r line; do f=\${line%%:?cwd?:*}; printf 'C\\t%s\\t%s\\t%s\\t%s\\n' "\${f#"$H"/.codex/sessions/}" "${size('"$f"')}" "${time('"$f"')}" "\${line#"$f":}"; done`;
  return `H=${posixQuote(home.replace(/\/+$/, ""))}; ${claude}${codex}`;
}

/** remoteListScript's lines as a Listing; a line that does not parse is left out. */
export function parseRemoteListing(output: string): Listing {
  const claude = new Map<string, Listing["claude"][number]>();
  const codex: Listing["codex"] = [];
  for (const line of output.split("\n")) {
    const [kind, ...fields] = line.replace(/\r$/, "").split("\t");
    if (kind === "D" && fields[0] && !claude.has(fields[0])) {
      claude.set(fields[0], { slug: fields[0], files: [], dirs: [] });
    } else if (kind === "F" && fields.length === 5) {
      const cwd = cwdIn(fields[4]!);
      claude.get(fields[0]!)?.files.push({ path: fields[1]!, size: Number(fields[2]), at: Number(fields[3]), ...(cwd === undefined ? {} : { cwd }) });
    } else if (kind === "S" && fields.length === 2) {
      claude.get(fields[0]!)?.dirs.push(fields[1]!);
    } else if (kind === "C" && fields.length === 4 && rolloutPath.test(fields[0]!)) {
      const cwd = cwdIn(fields[3]!);
      codex.push({ path: fields[0]!, size: Number(fields[1]), at: Number(fields[2]), ...(cwd === undefined ? {} : { cwd }) });
    }
  }
  return { claude: [...claude.values()], codex };
}

/** The folder's records, or undefined when its PC cannot be asked. */
async function listing(source: HistorySource, files: boolean, only?: Only): Promise<Listing | undefined> {
  if (source.home === "") return { claude: [], codex: [] };
  if (!source.connect) return allowed(await listLocal(source.home, source.root, only), source.root);
  const ran = await runRemoteStatus(source.connect, remoteListScript(source.home, source.root, files, only));
  return ran === undefined ? undefined : allowed(parseRemoteListing(ran.output), source.root);
}

const claudeRoot = (source: HistorySource, slug: string) => `${source.home.replace(/\/+$/, "")}/.claude/projects/${slug}`;
const codexRoot = (source: HistorySource) => `${source.home.replace(/\/+$/, "")}/.codex/sessions`;
const offline = (id: string) => readError(id, "node_offline", "node is not reachable");
const notHere = (id: string) => readError(id, "invalid_path", `not one of this folder's session records; read_file ${HISTORY} lists them`);

/** One record, by the path under HISTORY/ that the index or a search gave: the same envelope, limits and masking as any read. */
export async function readHistory(source: HistorySource, id: string, rest: string): Promise<ReadResponse> {
  if (!normalizeWirePath(rest).ok) return readError(id, "invalid_path", "path is invalid");
  const [kind, slug, ...inner] = rest.split("/");
  const read = (root: string, path: string) =>
    source.connect ? readRemoteFile(source.connect, { id, root, path, salt: source.salt, maxBytes: HISTORY_MAX_BYTES }) : readLocalFile({ id, root, path, salt: source.salt, maxBytes: HISTORY_MAX_BYTES });
  if (kind === "claude" && slug !== undefined && claudeSlug.test(slug) && inner.length > 0) {
    const found = await listing(source, false, { claude: slug });
    if (!found) return offline(id);
    const dir = found.claude.find((each) => each.slug === slug);
    // A record by its own verdict; below its <id>/ or memory/ as allowed() let them.
    const mine = dir !== undefined && (inner.length === 1 ? dir.files.some((file) => file.path === inner[0]) : dir.dirs.includes(inner[0]!));
    return mine ? read(claudeRoot(source, slug), inner.join("/")) : notHere(id);
  }
  const rollout = rest.slice("codex/".length);
  if (kind === "codex" && rolloutPath.test(rollout)) {
    const found = await listing(source, false, { codex: rollout });
    if (!found) return offline(id);
    return found.codex.some((file) => file.path === rollout) ? read(codexRoot(source), rollout) : notHere(id);
  }
  return notHere(id);
}

const mb = (bytes: number) => (bytes >= 1 << 20 ? `${(bytes / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** The folder's records, newest first, one `path  size  time` line each; undefined when its PC cannot be asked. */
export async function historyIndex(source: HistorySource): Promise<string | undefined> {
  const found = await listing(source, true);
  if (!found) return undefined;
  const all = [
    ...found.claude.flatMap((dir) => dir.files.map((file) => ({ ...file, path: `${HISTORY}/claude/${dir.slug}/${file.path}` }))),
    ...found.codex.map((file) => ({ ...file, path: `${HISTORY}/codex/${file.path}` })),
  ].sort((a, b) => b.at - a.at);
  if (all.length === 0) return "No Claude or Codex session records for this folder.";
  return all.map((file) => `${file.path}  ${mb(file.size)}  ${new Date(file.at * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`).join("\n") +
    (found.claude.length > 0 ? `\n\nA Claude record's subagents and tool results are in the folder named after it (${HISTORY}/claude/<folder>/<session id>/); search_repo finds them.` : "");
}

/** search_repo under HISTORY/: `rest` narrows it to claude, one Claude folder (and below), codex, or a day or rollout. */
export async function grepHistory(source: HistorySource, rest: string, pattern: string): Promise<GrepResult> {
  if (rest !== "" && !normalizeWirePath(rest).ok) return { ok: false, reason: "invalid_path", detail: "path is invalid" };
  const [kind, first, ...more] = rest === "" ? [] : rest.split("/");
  if (kind !== undefined && kind !== "claude" && kind !== "codex") return { ok: false, reason: "invalid_path", detail: "path is invalid" };
  const found = await listing(source, false);
  if (!found) return { ok: false, reason: "node_offline", detail: "node is not reachable" };
  // Always a list, never a whole folder: only what allowed() let through is searched.
  const grep = (root: string, subPath: readonly string[]) => {
    const request = { root, pattern, salt: source.salt, subPath, maxFileBytes: HISTORY_MAX_BYTES };
    return source.connect ? grepRemote(source.connect, request) : grepLocal(request);
  };

  const runs: Array<{ prefix: string; result: () => Promise<GrepResult> }> = [];
  if (kind === undefined || kind === "claude") {
    for (const dir of found.claude) {
      if (first !== undefined && dir.slug !== first) continue;
      const top = more[0];
      const targets = top === undefined ? [...dir.files.map((file) => file.path), ...dir.dirs]
        : dir.dirs.includes(top) || (more.length === 1 && dir.files.some((file) => file.path === top)) ? [more.join("/")] : [];
      if (targets.length > 0) runs.push({ prefix: `${HISTORY}/claude/${dir.slug}/`, result: () => grep(claudeRoot(source, dir.slug), targets) });
    }
  }
  if (kind === undefined || kind === "codex") {
    const under = rest.slice("codex/".length);
    const files = found.codex.map((file) => file.path).filter((path) => kind === undefined || first === undefined || path === under || path.startsWith(`${under}/`));
    if (files.length > 0) runs.push({ prefix: `${HISTORY}/codex/`, result: () => grep(codexRoot(source), files) });
  }

  const matches: GrepMatch[] = [];
  let truncated = false;
  for (const run of runs) {
    // One at a time: over SSH each is a connection of its own.
    const result = await run.result();
    // A record gone between the listing and the search is no failure of the rest.
    if (!result.ok) {
      if (result.reason === "node_offline" || result.reason === "timeout" || result.reason === "invalid_path") return result;
      continue;
    }
    truncated ||= result.truncated;
    matches.push(...result.matches.map((match) => ({ ...match, path: `${run.prefix}${match.path}` })));
  }
  return { ok: true, matches: matches.slice(0, maxMatches), truncated: truncated || matches.length > maxMatches };
}
