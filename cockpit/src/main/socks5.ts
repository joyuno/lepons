import net from "node:net";
import type { Duplex } from "node:stream";

/** SOCKS5 reply codes `open` may fail with: general failure, not allowed, host unreachable, connection refused. */
export type SocksFailure = 0x01 | 0x02 | 0x04 | 0x05;
/** Opens a stream to `host:port`. `host` is passed as the client sent it: a domain name is not resolved here. */
export type SocksOpen = (host: string, port: number) => Promise<Duplex | SocksFailure>;

const reply = (code: number) => Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]);

type Request = { cmd: number; host: string; port: number; end: number };

/** Reads a SOCKS5 request from the front of `buf`: null while incomplete, "bad" when malformed. */
function parseRequest(buf: Buffer): Request | "bad" | null {
  if (buf.length < 5) return null;
  if (buf[0] !== 5 || buf[2] !== 0) return "bad";
  const atyp = buf[3];
  const nameLen = buf.readUInt8(4);
  const addrEnd = atyp === 1 ? 8 : atyp === 4 ? 20 : atyp === 3 ? 5 + nameLen : 0;
  if (!addrEnd || (atyp === 3 && nameLen === 0)) return "bad";
  if (buf.length < addrEnd + 2) return null;
  const host =
    atyp === 1
      ? [...buf.subarray(4, 8)].join(".")
      : atyp === 4
        ? Array.from({ length: 8 }, (_, i) => buf.readUInt16BE(4 + i * 2).toString(16)).join(":")
        : buf.subarray(5, addrEnd).toString("latin1");
  const port = buf.readUInt16BE(addrEnd);
  if (port === 0) return "bad";
  return { cmd: buf.readUInt8(1), host, port, end: addrEnd + 2 };
}

function handle(sock: net.Socket, open: SocksOpen, timeoutMs: number): void {
  const timer = setTimeout(() => sock.destroy(), timeoutMs);
  sock.on("close", () => clearTimeout(timer));
  sock.on("error", () => {});
  // Replies, then drains what the client still sends so the close is clean rather than a reset that could eat the reply.
  const refuse = (bytes: Buffer) => {
    sock.off("data", onData);
    sock.resume();
    sock.end(bytes);
  };
  let buf = Buffer.alloc(0);
  let greeted = false;

  const onData = (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    if (!greeted) {
      if (buf.length < 2) return;
      if (buf[0] !== 5) return void sock.destroy();
      const methodsEnd = 2 + buf.readUInt8(1);
      if (buf.length < methodsEnd) return;
      if (!buf.subarray(2, methodsEnd).includes(0)) return refuse(Buffer.from([5, 0xff]));
      sock.write(Buffer.from([5, 0]));
      buf = buf.subarray(methodsEnd);
      greeted = true;
    }
    const req = parseRequest(buf);
    if (req === null) return;
    sock.off("data", onData);
    sock.pause();
    if (req === "bad") return void sock.destroy();
    if (req.cmd !== 1) return refuse(reply(0x07));
    // The handshake is done; open() keeps its own limits (an SSH dial may wait on a host-key prompt).
    clearTimeout(timer);
    void connect(req, buf.subarray(req.end));
  };

  const connect = async (req: Request, rest: Buffer) => {
    let target: Duplex | SocksFailure;
    try {
      target = await open(req.host, req.port);
    } catch {
      target = 0x01;
    }
    if (typeof target === "number") return refuse(reply(target));
    if (sock.destroyed) return void target.destroy();
    sock.setNoDelay(true); // HMR and WebSocket frames are small; Nagle would hold them back.
    if (target instanceof net.Socket) target.setNoDelay(true);
    sock.write(reply(0));
    if (rest.length) target.write(rest);
    target.on("error", () => sock.destroy());
    // A closed target ends the client (end, not destroy, so queued response bytes still flush). A closed client
    // destroys the target: a FIN alone would leave it open forever if the remote stays quiet.
    target.on("close", () => sock.end());
    sock.on("close", () => target.destroy());
    sock.pipe(target).pipe(sock);
  };

  sock.on("data", onData);
}

/** Starts an unauthenticated SOCKS5 server (CONNECT only) on 127.0.0.1 at a free port. Each CONNECT is handed to
 *  `open`; a client that has not finished the handshake within `timeoutMs` is dropped. */
export function startSocksServer(open: SocksOpen, timeoutMs = 10_000): Promise<{ port: number; close(): void }> {
  // Kept so close() also ends the live ones: server.close() alone leaves a long WebSocket running.
  const live = new Set<net.Socket>();
  const server = net.createServer((sock) => {
    live.add(sock);
    sock.on("close", () => live.delete(sock));
    handle(sock, open, timeoutMs);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({
        port: (server.address() as net.AddressInfo).port,
        close: () => {
          server.close();
          for (const sock of live) sock.destroy();
        },
      });
    });
  });
}
