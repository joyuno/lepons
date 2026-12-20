// Serves `lepons-file://<token>/<path>` (shared/file-address.ts): the token names a PC and a root folder, and a request
// may read only under that root. This PC streams from disk with ranges; another PC's file is read whole, up to a cap,
// through no link at all.
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { Readable } from "node:stream";

import { within } from "../read/sessions.ts";
import type { Machine } from "../machine/machine.ts";
import { addressFor, FILE_SCHEME, mimeFor, pathFrom, rangeOf, rootFor } from "../shared/file-address.ts";
import type { NodeConfig } from "../shared/ipc.ts";

/** What a file on another PC may weigh: it is read whole into memory (the SSH read has no ranges). */
const REMOTE_CAP = 200 * 1024 * 1024;
/** How long the last file read from another PC stays in memory. */
const REMOTE_KEEP_MS = 30_000;

/**
 * A file this PC got from the internet (fromInternet) goes out with this; any other file behaves as in a browser
 * (owner, 2026-12-20). Its page's scripts run, but its data stays in: fetch, XHR, WebSocket, EventSource and
 * sendBeacon reach only its own address (and data:/blob:), and a form posts only there. Nothing else is held back,
 * so images, styles, fonts, scripts and frames from the internet still load. Not stopped, and accepted by the owner:
 * an image URL carrying data out (`new Image().src = ...?d=`), and navigating the tab elsewhere.
 */
const KEEP_DATA_IN = "connect-src 'self' data: blob:; form-action 'self'";
/**
 * A file from the internet reached under a plain token (a plain page's link or frame): its page gets an origin of its
 * own, so it cannot script the plain files beside it. ponytail: such a page loses storage, cookies and fetching its own
 * folder's files (now another origin); a redirect to its
 * own token would keep them, if Electron's protocol.handle is shown to follow one.
 */
const KEEP_DATA_IN_ALONE = `${KEEP_DATA_IN}; sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads`;

/** A Zone.Identifier stream's text names zone 3 (internet) or 4 (restricted). Nulls dropped: some write it as UTF-16. */
export function markedZone(text: string): boolean {
  return /^\s*ZoneId\s*=\s*[34]\s*$/m.test(text.replaceAll("\0", ""));
}

/** The Mark of the Web a download or mail attachment gets on Windows (its NTFS stream). Any error, or another system: none. */
export async function fromInternet(path: string): Promise<boolean> {
  return process.platform === "win32" && markedZone(await readFile(`${path}:Zone.Identifier`, "utf8").catch(() => ""));
}

export function createFileServer(deps: {
  node(id: string): NodeConfig | undefined;
  machineOf(node: NodeConfig): Machine;
  sizeOn(node: NodeConfig, path: string): Promise<number | "dir" | "missing">;
  /** Whether this PC's file came from the internet; fromInternet unless a test gives its own. */
  marked?(path: string): Promise<boolean>;
}) {
  const marked = deps.marked ?? fromInternet;
  // In memory only: tokens die with the app. ponytail: never pruned; two at most per (PC, root), so it stays small.
  // A file from the internet gets a token of its own, and every file under that token goes out with KEEP_DATA_IN:
  // else its page could frame or open a plain file beside it (same token, same origin) and send data out from there.
  const tokens = new Map<string, { nodeId: string; root: string; internet: boolean }>();

  /** Whether a web tab's file came from the internet, for its notice; another PC's file is never marked. */
  const fileMarked = async (nodeId: string, path: string): Promise<boolean> => deps.node(nodeId)?.kind === "local" && marked(path);

  const address = async (nodeId: string, path: string): Promise<string> => {
    const node = deps.node(nodeId);
    if (!node) throw new Error(`unknown node ${nodeId}`);
    const root = rootFor(path, node.repos.map((repo) => repo.path));
    const internet = await fileMarked(nodeId, path);
    let token = [...tokens].find(([, v]) => v.nodeId === nodeId && v.root === root && v.internet === internet)?.[0];
    if (!token) {
      token = randomBytes(16).toString("hex");
      tokens.set(token, { nodeId, root, internet });
    }
    return addressFor(token, root, path);
  };

  // Another PC's reads, one at a time per PC (each opens an SSH connection, and a page asks for many files at once),
  // and the last file read kept while a video seeks in it: a seek (a range starting past 0) is served from it, and each
  // use keeps it REMOTE_KEEP_MS longer. A load or reload (whole, or from byte 0) reads the file again, so a change shows.
  // ponytail: one at a time and one file per PC; a connection that reads ranges would lift both.
  const chains = new Map<string, Promise<unknown>>();
  const lastRead = new Map<string, { path: string; bytes: Buffer; timer: NodeJS.Timeout }>();
  const keep = (nodeId: string, path: string, bytes: Buffer): void => {
    clearTimeout(lastRead.get(nodeId)?.timer);
    lastRead.set(nodeId, { path, bytes, timer: setTimeout(() => lastRead.delete(nodeId), REMOTE_KEEP_MS).unref() });
  };
  const readRemote = (node: NodeConfig, root: string, path: string, seek: boolean): Promise<Buffer | undefined> => {
    const run = async () => {
      const kept = lastRead.get(node.id);
      if (seek && kept?.path === path) {
        keep(node.id, path, kept.bytes);
        return kept.bytes;
      }
      // Under the root with no link on the way (a link inside it may point anywhere on that PC): pathFrom made the path
      // `${root}/${relative}`.
      const top = root.replace(/\/+$/, "");
      const bytes = await deps.machineOf(node).readInside(top, path.slice(top.length + 1), REMOTE_CAP);
      if (bytes) keep(node.id, path, bytes);
      return bytes;
    };
    const next = (chains.get(node.id) ?? Promise.resolve()).then(run);
    chains.set(node.id, next.catch(() => undefined));
    return next;
  };

  const answer = (status: number, body: BodyInit | null, headers: Record<string, string> = {}) =>
    new Response(body, { status, headers: { "Accept-Ranges": "bytes", ...headers } });

  const handle = async (request: Request): Promise<Response> => {
    const entry = tokens.get(new RegExp(`^${FILE_SCHEME}://([^/?#]*)`).exec(request.url)?.[1] ?? "");
    const node = entry && deps.node(entry.nodeId);
    if (!entry || !node) return answer(404, null);
    // Under an internet token every answer keeps its data in, an error's empty page too: it is a document of that origin.
    let policy = entry.internet ? KEEP_DATA_IN : undefined;
    const send = (status: number, body: BodyInit | null, headers: Record<string, string> = {}) =>
      answer(status, body, policy ? { ...headers, "Content-Security-Policy": policy } : headers);
    const path = pathFrom(request.url, entry.root);
    if (path === undefined) return send(403, null);
    const type = mimeFor(path);
    const range = request.headers.get("range");
    const reply = (size: number, body: (start: number, end: number) => BodyInit | null) => {
      const r = rangeOf(range, size);
      if (r === "bad") return send(416, null, { "Content-Range": `bytes */${size}` });
      if (r === undefined) return send(200, size === 0 ? null : body(0, size - 1), { "Content-Type": type, "Content-Length": String(size) });
      return send(206, body(r.start, r.end), {
        "Content-Type": type, "Content-Length": String(r.end - r.start + 1), "Content-Range": `bytes ${r.start}-${r.end}/${size}`,
      });
    };
    if (node.kind === "local") {
      try {
        // A link inside the root may point outside it: judge the real file against the real root.
        const [real, top] = await Promise.all([realpath(path), realpath(entry.root)]);
        if (!within(real, top)) return send(403, null);
        const info = await stat(real);
        if (!info.isFile()) return send(404, null);
        if (!policy && await marked(real)) policy = KEEP_DATA_IN_ALONE;
        return reply(info.size, (start, end) => Readable.toWeb(createReadStream(real, { start, end })) as unknown as ReadableStream);
      } catch {
        return send(404, null);
      }
    }
    try {
      // A seek (a range past the start) may use the copy kept; a load, a video's first `bytes=0-` included, reads afresh.
      const bytes = await readRemote(node, entry.root, path, range !== null && !/^bytes=0+-/.test(range));
      if (!bytes) { // readInside() answers the same for gone, too big and linked: the size tells too big apart
        const size = await deps.sizeOn(node, path);
        return send(typeof size === "number" && size > REMOTE_CAP ? 413 : 404, null);
      }
      return reply(bytes.length, (start, end) => bytes.subarray(start, end + 1) as unknown as BodyInit); // a view, no copy
    } catch {
      return send(502, null); // the link to that PC failed, not the file
    }
  };

  return { address, handle, marked: fileMarked };
}
