// The `open` behind a remote PC's SOCKS proxy: its dev addresses go over one SSH link to that PC, shared by every
// request; everything else is connected straight from this PC.
import net from "node:net";
import type { Duplex } from "node:stream";

import type { SocksFailure, SocksOpen } from "./socks5.ts";
import { isDevHost, type RouteFailure } from "../shared/web-url.ts";
import { forwardTimeoutMs } from "../ssh/tunnel.ts";

/** The part of an ssh2 Client this uses. */
export interface ForwardClient {
  forwardOut(
    srcIP: string,
    srcPort: number,
    dstIP: string,
    dstPort: number,
    cb: (err: (Error & { reason?: number | string }) | undefined, channel: Duplex) => void,
  ): unknown;
  end(): void;
  once(event: "close", listener: () => void): unknown;
}

export interface WebRoute {
  open: SocksOpen;
  /** Ends the SSH link (the PC's last remote tab closed). */
  drop(): void;
  /** Why the last request to a dev address over SSH failed, if it did. */
  failure(host: string, port: number): RouteFailure | undefined;
}

/** Connects from this PC, resolving once the TCP connection is up. */
export function connectDirect(host: string, port: number): Promise<Duplex | SocksFailure> {
  return new Promise((resolve) => {
    const sock = net.connect(port, host);
    const onError = (err: NodeJS.ErrnoException) => {
      sock.destroy();
      resolve(err.code === "ENOTFOUND" || err.code === "EAI_AGAIN" ? 0x04 : err.code === "ECONNREFUSED" ? 0x05 : 0x01);
    };
    sock.once("error", onError);
    sock.once("connect", () => {
      sock.off("error", onError);
      resolve(sock);
    });
  });
}

const unresolved = /resolv|getaddrinfo|nodename|name or service|no such host|unknown host/i;
// A host the client sent with URL syntax or a control character (NUL cuts the name for getaddrinfo) in it could parse to a dev hostname while meaning something else.
const badHost = /[/#@?\\\s\x00-\x1f\x7f]/;

// One key per target however the address was written: SOCKS hands IPv6 over expanded and bare, a URL compressed in [].
const keyOf = (host: string, port: number): string => {
  if (!host.includes(":")) return `${host}:${port}`;
  try {
    return `${new URL(`http://[${host.replace(/^\[|\]$/g, "")}]`).hostname}:${port}`;
  } catch {
    return `${host}:${port}`;
  }
};

export function createWebRoute(deps: {
  dial(): Promise<{ ok: true; client: ForwardClient } | { ok: false; detail: string }>;
  hasTabs(): boolean;
  direct?(host: string, port: number): Promise<Duplex | SocksFailure>;
  timeoutMs?: number;
}): WebRoute {
  const direct = deps.direct ?? connectDirect;
  const timeoutMs = deps.timeoutMs ?? forwardTimeoutMs;
  let client: ForwardClient | null = null;
  let pending: Promise<ForwardClient | null> | null = null;
  let generation = 0; // bumped by drop(), so a dial that was in flight when it ran is thrown away
  let down = false;
  const failures = new Map<string, RouteFailure>();

  const link = (): Promise<ForwardClient | null> => {
    if (client) return Promise.resolve(client);
    if (pending) return pending;
    const mine = generation;
    const p = deps
      .dial()
      .catch((e: unknown) => ({ ok: false as const, detail: String(e) }))
      .then((r) => {
        if (pending === p) pending = null;
        if (mine !== generation) {
          if (r.ok) r.client.end();
          return null;
        }
        down = !r.ok;
        if (!r.ok) return null;
        const c = r.client;
        client = c;
        c.once("close", () => {
          if (client !== c) return; // drop() let it go: not a failure
          client = null;
          down = true;
        });
        return c;
      });
    pending = p;
    return p;
  };

  const overSsh = async (host: string, port: number): Promise<Duplex | SocksFailure> => {
    if (!deps.hasTabs()) return 0x01;
    const c = await link();
    if (!c) return 0x01;
    const key = keyOf(host, port);
    return new Promise((resolve) => {
      // An address the PC cannot reach can hold the request until TCP gives up there: fail only this request. The
      // link and its other forwards stay; it reads as down only when it closes (keepalive gives up on a sleeping PC).
      let late = false;
      const timer = setTimeout(() => {
        late = true;
        resolve(0x01);
      }, timeoutMs);
      try {
        c.forwardOut("127.0.0.1", 0, host, port, (err, channel) => {
          clearTimeout(timer);
          if (late) {
            if (!err) channel.destroy(); // answered after the timeout: nobody is waiting
            return;
          }
          if (!err) {
            failures.delete(key);
            return resolve(channel);
          }
          const kind: RouteFailure | undefined =
            err.reason === 1 ? "prohibited" : err.reason === 2 ? (unresolved.test(err.message) ? "unresolved" : "refused") : undefined;
          if (kind) failures.set(key, kind);
          resolve(kind === "prohibited" ? 0x02 : kind === "unresolved" ? 0x04 : kind === "refused" ? 0x05 : 0x01);
        });
      } catch {
        clearTimeout(timer);
        if (client === c) client = null; // ssh2 throws when the link died between dial and now
        resolve(0x01);
      }
    });
  };

  return {
    open: async (host, port) => {
      if (badHost.test(host)) return 0x01;
      return isDevHost(host) ? overSsh(host, port) : direct(host, port);
    },
    drop() {
      generation++;
      pending = null;
      down = false;
      const c = client;
      client = null;
      c?.end();
    },
    failure(host, port) {
      if (!isDevHost(host)) return undefined; // direct traffic never touches the link
      return down ? "down" : failures.get(keyOf(host, port));
    },
  };
}
