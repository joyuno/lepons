import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { Readable, Writable } from "node:stream";

import { CUA_NO_UPDATE } from "./cua-pin.ts";
import type { McpContent } from "./mcp-content.ts";

export interface ChildIo {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  pid?: number;
  once(event: "exit", listener: (code: number | null) => void): unknown;
}

/**
 * `too_large`: one reply line went over MAX_LINE; that call fails and the child keeps going.
 * `structured`: the reply's structuredContent as sent (list_apps and list_windows keep their data only there).
 */
export type CallResult =
  | { ok: true; content: McpContent[]; isError: boolean; structured?: unknown }
  | { ok: false; error: "stopped" | "timeout" | "exited" | "too_large"; detail?: string };

export interface CuaChild {
  call(name: string, args: Record<string, unknown>, timeoutMs: number): Promise<CallResult>;
  kill(): Promise<void>;
  readonly alive: boolean;
}

type Failure = Extract<CallResult, { ok: false }>;
type Reply = { result?: unknown; error?: { message?: unknown } };
type Job = { method: string; params: unknown; timeoutMs: number; done: (r: { reply: Reply } | Failure) => void };

/** One stdout line past this fails its call (a screenshot is a few MB); the rest of that line is skipped. */
export const MAX_LINE = 32 * 1024 * 1024;
const STDERR_TAIL = 64 * 1024;
const KEEP = ["PATH", "SystemRoot", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA"];

/**
 * The child's whole environment: a few system variables (whatever their case in `base`), no update check,
 * no telemetry, standard permission mode. Nothing else from the app's env, which may hold tokens.
 */
export function childEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = {};
  for (const name of KEEP) {
    const key = Object.keys(base).find((k) => k.toUpperCase() === name.toUpperCase());
    if (key !== undefined && base[key] !== undefined) env[name] = base[key];
  }
  // A cast: the phone app's types make NODE_ENV required, a variable the child is meant not to get.
  return { ...env, ...CUA_NO_UPDATE.env, CUA_DRIVER_PERMISSION_MODE: "standard" } as unknown as NodeJS.ProcessEnv;
}

/**
 * A spawned process as ChildIo. "exit" is reported on Node's "close", after stdout has ended, so a reply
 * written just before exiting is not lost (a grandchild holding the pipe is left to the call timeout).
 * A spawn error counts as an exit.
 */
export function childIo(child: ChildProcessWithoutNullStreams): ChildIo {
  return {
    stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, pid: child.pid,
    once: (_event, listener) => { child.once("error", () => listener(null)); return child.once("close", (code) => listener(code)); },
  };
}

/** The real `cua-driver mcp`, with no console window. */
export const spawnCua = (exe: string) =>
  childIo(spawn(exe, ["mcp", ...CUA_NO_UPDATE.args], { env: childEnv(process.env), stdio: "pipe", windowsHide: true }));

/** The whole tree, once, with no console window. */
export const killTree = (pid: number) => new Promise<void>((done) => {
  execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, () => done());
});

const pick = (item: unknown): McpContent[] => {
  const o = item as Record<string, unknown> | null;
  if (o?.type === "text" && typeof o.text === "string") return [{ type: "text", text: o.text }];
  if (o?.type === "image" && typeof o.data === "string" && typeof o.mimeType === "string") {
    return [{ type: "image", data: o.data, mimeType: o.mimeType }];
  }
  return [];
};

/**
 * Starts one `cua-driver mcp` child and resolves once it has answered `initialize`. Line JSON-RPC over stdio,
 * one request in flight at a time. A timeout or kill() takes the whole tree down once; releasing stuck keys
 * afterwards is the caller's job (desktop-release.ts).
 */
export function startCuaChild(
  spawnIt: () => ChildIo,
  killTree: (pid: number) => Promise<void>,
  opts: { version?: string; initTimeoutMs?: number } = {},
): Promise<CuaChild> {
  const io = spawnIt();
  let queue: Job[] = [];
  let current: { id: number; job: Job; timer: NodeJS.Timeout } | undefined;
  let ended: Failure | undefined;
  let killing: Promise<void> | undefined;
  let nextId = 0;
  let stderr = "";

  const settleCurrent = (r: { reply: Reply } | Failure) => {
    if (!current) return;
    const { job, timer } = current;
    clearTimeout(timer);
    current = undefined;
    job.done(r);
  };
  const end = (r: Failure) => {
    ended = r;
    settleCurrent(r);
    for (const job of queue) job.done(r);
    queue = [];
  };
  const kill = () => killing ??= (async () => {
    end({ ok: false, error: "stopped" });
    if (io.pid !== undefined) await killTree(io.pid).catch(() => {});
  })();
  const pump = () => {
    if (current || ended) return;
    const job = queue.shift();
    if (!job) return;
    const id = ++nextId;
    const timer = setTimeout(() => {
      if (current?.id !== id) return;
      current = undefined;
      void kill().then(() => job.done({ ok: false, error: "timeout" }));
    }, job.timeoutMs);
    current = { id, job, timer };
    io.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method: job.method, params: job.params }) + "\n");
  };
  const request = (method: string, params: unknown, timeoutMs: number) =>
    new Promise<{ reply: Reply } | Failure>((done) => {
      if (ended) return done(ended);
      queue.push({ method, params, timeoutMs, done });
      pump();
    });

  const onLine = (line: string) => {
    let m: unknown;
    try { m = JSON.parse(line); } catch { return; }
    const msg = m as { id?: unknown; method?: unknown } | null;
    // A request from the driver: ping gets {}, anything else Method not found.
    if (msg?.method !== undefined && msg.id !== undefined) {
      if (ended) return;
      const answer = msg.method === "ping" ? { result: {} } : { error: { code: -32601, message: "Method not found" } };
      io.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...answer }) + "\n");
      return;
    }
    if (!current || msg?.id !== current.id || msg.method !== undefined) return;
    settleCurrent({ reply: msg as Reply });
    pump();
  };
  const tooLarge = () => {
    settleCurrent({ ok: false, error: "too_large" });
    pump();
  };

  // Lines may be split across chunks or share one; anything that is not a reply to the call in flight is dropped.
  let parts: string[] = [];
  let size = 0;
  let skipping = false;
  io.stdout.setEncoding("utf8");
  io.stdout.on("data", (chunk: string) => {
    let i;
    while ((i = chunk.indexOf("\n")) >= 0) {
      const head = chunk.slice(0, i);
      chunk = chunk.slice(i + 1);
      if (!skipping) {
        if (size + head.length > MAX_LINE) tooLarge();
        else onLine((parts.join("") + head).replace(/\r$/, ""));
      }
      parts = [];
      size = 0;
      skipping = false;
    }
    if (skipping || !chunk) return;
    parts.push(chunk);
    size += chunk.length;
    if (size > MAX_LINE) {
      tooLarge();
      parts = [];
      size = 0;
      skipping = true;
    }
  });
  io.stderr.setEncoding("utf8");
  io.stderr.on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-STDERR_TAIL); });
  for (const s of [io.stdin, io.stdout, io.stderr]) s.on("error", () => {});
  io.once("exit", (code) => {
    if (ended) return;
    killing = Promise.resolve();
    const last = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop();
    end({ ok: false, error: "exited", detail: last ?? `exit code ${code}` });
  });

  const child: CuaChild = {
    async call(name, args, timeoutMs) {
      const r = await request("tools/call", { name, arguments: args }, timeoutMs);
      if ("ok" in r) return r;
      if (r.reply.error) return { ok: true, content: [{ type: "text", text: String(r.reply.error.message ?? "error") }], isError: true };
      const result = r.reply.result as { content?: unknown; isError?: unknown; structuredContent?: unknown } | undefined;
      const content = Array.isArray(result?.content) ? result.content.flatMap(pick) : [];
      const isError = result?.isError === true;
      return result?.structuredContent === undefined ? { ok: true, content, isError } : { ok: true, content, isError, structured: result.structuredContent };
    },
    kill,
    get alive() { return !ended; },
  };

  return (async () => {
    const init = await request("initialize", {
      protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "lepons", version: opts.version ?? "0" },
    }, opts.initTimeoutMs ?? 15_000);
    const failed = "ok" in init ? (init.detail ? `${init.error}: ${init.detail}` : init.error)
      : init.reply.error ? `initialize: ${String(init.reply.error.message)}` : undefined;
    if (failed !== undefined) {
      await kill();
      throw new Error(failed);
    }
    io.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    return child;
  })();
}
