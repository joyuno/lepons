import { createReadStream } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

import { gatedMatch, maxMatches, type GrepMatch, type GrepResult } from "./grep.ts";
import { containedBy, normalizeWirePath } from "./wire-path.ts";

/** Skipped for the same reason the remote command excludes them. */
const skipDirectories = new Set([".git", "node_modules", ".venv", "dist", "build", "__pycache__"]);
const maxFileBytes = 2 << 20;

/**
 * Searches a repository on this machine.
 *
 * Deliberately the same shape and the same gate as the remote search: an agent
 * asking about the workstation's repository must not get a different contract,
 * and a matched line here is file content exactly as it is there.
 */
export async function grepLocal(request: {
  root: string;
  pattern: string;
  salt: string;
  /** A folder or file under the root, or several. */
  subPath?: string | readonly string[];
  /** Files larger are skipped; 2 MB unless said (a session record is searched to read/sessions.ts HISTORY_MAX_BYTES). */
  maxFileBytes?: number;
}): Promise<GrepResult> {
  if (request.pattern === "") {
    return { ok: false, reason: "search_failed", detail: "pattern is empty" };
  }
  const starts: string[] = [];
  for (const sub of request.subPath === undefined ? [] : typeof request.subPath === "string" ? [request.subPath] : request.subPath) {
    const wire = normalizeWirePath(sub);
    if (!wire.ok) return { ok: false, reason: "invalid_path", detail: "path is invalid" };
    starts.push(join(request.root, wire.path));
  }
  if (request.subPath === undefined) starts.push(request.root);

  let needle: RegExp;
  try {
    needle = new RegExp(request.pattern);
  } catch (error) {
    return {
      ok: false,
      reason: "search_failed",
      detail: error instanceof Error ? error.message : "invalid pattern",
    };
  }

  const matches: GrepMatch[] = [];
  let truncated = false;
  try {
    const canonicalRoot = (await realpath(request.root)).replaceAll("\\", "/");

    const walk = async (directory: string): Promise<void> => {
      if (matches.length >= maxMatches) {
        truncated = true;
        return;
      }
      const entries = await readdir(directory, { withFileTypes: true });
      for (const entry of entries) {
        if (matches.length >= maxMatches) {
          truncated = true;
          return;
        }
        const full = join(directory, entry.name);
        // Symlinks are not followed, so a link inside the repository cannot
        // drag the search outside it -- the same rule as the remote -r.
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (skipDirectories.has(entry.name)) continue;
          await walk(full);
          continue;
        }
        if (!entry.isFile()) continue;
        await scan(full);
        if (truncated) return;
      }
    };

    const scan = async (full: string): Promise<void> => {
      const info = await stat(full);
      if (info.size > (request.maxFileBytes ?? maxFileBytes)) return;

      // Sliced past the root and its separator; a drive root ("C:/") already ends in one.
      const relative = full.replaceAll("\\", "/").slice(canonicalRoot.replace(/\/+$/, "").length + 1);
      let number = 0;
      // False once the search is full.
      const test = (line: string): boolean => {
        number++;
        if (matches.length >= maxMatches) {
          truncated = true;
          return false;
        }
        if (needle.test(line)) matches.push(gatedMatch(relative, number, line, request.salt));
        return true;
      };
      // Line by line as it is read, so a large file is never held whole; split on \n only, as before.
      const decoder = new StringDecoder("utf8");
      let rest = "";
      let first = true;
      for await (const chunk of createReadStream(full) as AsyncIterable<Buffer>) {
        // A binary file has no readable line to return, and the gate would
        // withhold it anyway.
        if (first && chunk.subarray(0, 8000).includes(0)) return;
        first = false;
        const lines = (rest + decoder.write(chunk)).split("\n");
        rest = lines.pop()!;
        for (const line of lines) if (!test(line)) return;
      }
      test(rest + decoder.end());
    };

    for (const start of starts) {
      // A file named as the path is searched alone, as grep does over SSH; one through a link out of the root is refused here.
      let canonicalStart: string;
      try {
        canonicalStart = (await realpath(start)).replaceAll("\\", "/");
      } catch (error) {
        // One of several gone since they were listed (a record removed meanwhile) takes none of the others with it.
        if (starts.length > 1) continue;
        throw error;
      }
      if (!containedBy(canonicalRoot, canonicalStart)) {
        return { ok: false, reason: "invalid_path", detail: "path is invalid" };
      }
      try {
        if ((await stat(canonicalStart)).isFile()) await scan(canonicalStart);
        else await walk(canonicalStart);
      } catch (error) {
        if (starts.length > 1) continue;
        throw error;
      }
      if (truncated) break;
    }
    return { ok: true, matches, truncated };
  } catch (error) {
    return {
      ok: false,
      reason: "search_failed",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}
