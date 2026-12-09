import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { Duplex, PassThrough } from "node:stream";

import { startSocksServer, type SocksFailure } from "./socks5.ts";

const GREET = [5, 1, 0];
const OK = [5, 0, 0, 1, 0, 0, 0, 0, 0, 0];
const connectByName = (name: string, port: number) => [5, 1, 0, 3, name.length, ...Buffer.from(name), port >> 8, port & 0xff];
const ascii = (s: string) => [...Buffer.from(s)];

/** A fake `open` that records each call and answers with an echo stream or the given failure. */
function fakeOpen(answer?: SocksFailure) {
  const calls: [string, number][] = [];
  const open = async (host: string, port: number) => {
    calls.push([host, port]);
    return answer ?? new PassThrough();
  };
  return { calls, open };
}

/** Writes `chunks` over loopback TCP (with `gapMs` or a setImmediate between them) and collects the replies until the
 *  server closes or `want` bytes have arrived. A 2 s safety stop ends a talk that gets neither. */
function talk(port: number, chunks: number[][], opts: { gapMs?: number; want?: number } = {}): Promise<{ reply: number[]; closed: boolean }> {
  return new Promise((resolve) => {
    const sock = net.connect(port, "127.0.0.1");
    sock.setNoDelay(true);
    const got: number[] = [];
    const finish = (closed: boolean) => {
      clearTimeout(safety);
      sock.destroy();
      resolve({ reply: got, closed });
    };
    const safety = setTimeout(() => finish(false), 2000);
    sock.on("data", (d: Buffer) => {
      got.push(...d);
      if (opts.want !== undefined && got.length >= opts.want) finish(false);
    });
    sock.on("close", () => finish(true));
    sock.on("error", () => {});
    sock.on("connect", async () => {
      for (const c of chunks) {
        sock.write(Buffer.from(c));
        await new Promise((r) => (opts.gapMs === undefined ? setImmediate(r) : setTimeout(r, opts.gapMs)));
      }
    });
  });
}

/** Opens a client through `port` to localhost:3000 and resolves once the success reply has arrived. */
function connected(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, "127.0.0.1", () => sock.write(Buffer.from([...GREET, ...connectByName("localhost", 3000)])));
    let got = 0;
    const onData = (d: Buffer) => {
      got += d.length;
      if (got < 12) return;
      sock.off("data", onData);
      resolve(sock);
    };
    sock.on("data", onData);
    sock.on("error", reject);
  });
}

const closes = (s: net.Socket | Duplex) => new Promise<void>((r) => (s.destroyed ? r() : s.once("close", () => r())));

test("no-auth greeting, CONNECT by name passes the name unresolved", async () => {
  const { calls, open } = fakeOpen();
  const srv = await startSocksServer(open);
  try {
    const { reply } = await talk(srv.port, [GREET, connectByName("localhost", 3000), ascii("ping")], { gapMs: 50, want: 16 });
    assert.deepEqual(calls, [["localhost", 3000]]);
    assert.deepEqual(reply, [5, 0, ...OK, ...ascii("ping")]);
  } finally {
    srv.close();
  }
});

test("IPv4 and IPv6 targets reach open() as text", async () => {
  const { calls, open } = fakeOpen();
  const srv = await startSocksServer(open);
  try {
    const v4 = await talk(srv.port, [GREET, [5, 1, 0, 1, 127, 0, 0, 1, 0x1f, 0x90]], { want: 12 });
    const v6 = await talk(srv.port, [GREET, [5, 1, 0, 4, ...Array(15).fill(0), 1, 0x1f, 0x90]], { want: 12 });
    assert.deepEqual(calls, [["127.0.0.1", 8080], ["0:0:0:0:0:0:0:1", 8080]]);
    assert.deepEqual(v4.reply, [5, 0, ...OK]);
    assert.deepEqual(v6.reply, [5, 0, ...OK]);
  } finally {
    srv.close();
  }
});

test("greeting and request sent one byte at a time still parse", async () => {
  const { calls, open } = fakeOpen();
  const srv = await startSocksServer(open);
  try {
    const bytes = [...GREET, ...connectByName("dev.local", 5173)].map((b) => [b]);
    const { reply } = await talk(srv.port, bytes, { want: 12 });
    assert.deepEqual(calls, [["dev.local", 5173]]);
    assert.deepEqual(reply, [5, 0, ...OK]);
  } finally {
    srv.close();
  }
});

test("greeting, request and payload in one write: the payload reaches the target", async () => {
  const { calls, open } = fakeOpen();
  const srv = await startSocksServer(open);
  try {
    const { reply } = await talk(srv.port, [[...GREET, ...connectByName("localhost", 3000), ...ascii("GET / HTTP/1.1\r\n")]], { want: 28 });
    assert.deepEqual(calls, [["localhost", 3000]]);
    assert.deepEqual(reply, [5, 0, ...OK, ...ascii("GET / HTTP/1.1\r\n")]);
  } finally {
    srv.close();
  }
});

test("a command other than CONNECT gets 0x07 and is closed; open() never runs", async () => {
  const { calls, open } = fakeOpen();
  const srv = await startSocksServer(open);
  try {
    const { reply, closed } = await talk(srv.port, [GREET, [5, 2, 0, 1, 127, 0, 0, 1, 0, 80]]);
    assert.deepEqual(reply, [5, 0, 5, 7, 0, 1, 0, 0, 0, 0, 0, 0]);
    assert.equal(closed, true);
    assert.deepEqual(calls, []);
  } finally {
    srv.close();
  }
});

test("each failure from open() is answered with its own code", async () => {
  for (const code of [0x01, 0x02, 0x04, 0x05] as const) {
    const { open } = fakeOpen(code);
    const srv = await startSocksServer(open);
    try {
      const { reply, closed } = await talk(srv.port, [GREET, connectByName("localhost", 3000)]);
      assert.deepEqual(reply, [5, 0, 5, code, 0, 1, 0, 0, 0, 0, 0, 0]);
      assert.equal(closed, true);
    } finally {
      srv.close();
    }
  }
});

test("open() that throws is answered with 0x01", async () => {
  const srv = await startSocksServer(async () => {
    throw new Error("boom");
  });
  try {
    const { reply, closed } = await talk(srv.port, [GREET, connectByName("localhost", 3000)]);
    assert.deepEqual(reply, [5, 0, 5, 1, 0, 1, 0, 0, 0, 0, 0, 0]);
    assert.equal(closed, true);
  } finally {
    srv.close();
  }
});

test("no acceptable auth method gets [5,0xFF] and is closed", async () => {
  const { calls, open } = fakeOpen();
  const srv = await startSocksServer(open);
  try {
    const { reply, closed } = await talk(srv.port, [[5, 1, 2], connectByName("localhost", 3000)]);
    assert.deepEqual(reply, [5, 0xff]);
    assert.equal(closed, true);
    assert.deepEqual(calls, []);
  } finally {
    srv.close();
  }
});

test("a SOCKS4 greeting or a silent client is dropped", async () => {
  const { calls, open } = fakeOpen();
  const srv = await startSocksServer(open, 100);
  try {
    const v4 = await talk(srv.port, [[4, 1, 0, 80, 127, 0, 0, 1, 0]]);
    assert.deepEqual(v4, { reply: [], closed: true });
    const started = Date.now();
    const silent = await talk(srv.port, []);
    assert.deepEqual(silent, { reply: [], closed: true });
    assert.ok(Date.now() - started < 500, `took ${Date.now() - started} ms`);
    assert.deepEqual(calls, []);
  } finally {
    srv.close();
  }
});

test("the handshake timer stops once the request is read: a slow open() still connects", async () => {
  const srv = await startSocksServer(async () => {
    await new Promise((r) => setTimeout(r, 300));
    return new PassThrough();
  }, 100);
  try {
    const sock = await connected(srv.port);
    sock.destroy();
  } finally {
    srv.close();
  }
});

test("close() also ends connections already open", async () => {
  const targets: PassThrough[] = [];
  const srv = await startSocksServer(async () => {
    const t = new PassThrough();
    targets.push(t);
    return t;
  });
  const sock = await connected(srv.port);
  srv.close();
  await Promise.all([closes(sock), closes(targets[0]!)]);
});

test("a zero port, an empty domain or a bad request version is dropped without a reply", async () => {
  const { calls, open } = fakeOpen();
  const srv = await startSocksServer(open);
  try {
    for (const req of [connectByName("localhost", 0), [5, 1, 0, 3, 0, 0, 80], [4, 1, 0, 1, 127, 0, 0, 1, 0, 80], [5, 1, 0, 9, 0, 0]]) {
      assert.deepEqual(await talk(srv.port, [GREET, req]), { reply: [5, 0], closed: true }, `request ${req}`);
    }
    assert.deepEqual(calls, []);
  } finally {
    srv.close();
  }
});

test("destroying the client destroys a quiet target that ignores the FIN", { timeout: 2000 }, async () => {
  // Never ends its readable side, like a remote that stays silent after our FIN.
  const target = new Duplex({ read() {}, write: (_c, _e, cb) => cb() });
  const srv = await startSocksServer(async () => target);
  try {
    const client = await connected(srv.port);
    client.destroy();
    await closes(target);
  } finally {
    srv.close();
  }
});

test("after connect, an error or a close on the target closes the client", { timeout: 2000 }, async () => {
  for (const end of [(t: PassThrough) => t.destroy(new Error("remote reset")), (t: PassThrough) => t.destroy()]) {
    let target!: PassThrough;
    const srv = await startSocksServer(async () => (target = new PassThrough()));
    try {
      const client = await connected(srv.port);
      client.on("error", () => {});
      end(target);
      await closes(client);
    } finally {
      srv.close();
    }
  }
});

test("a client that never finishes its request is cut at the handshake timeout", { timeout: 2000 }, async () => {
  const { calls, open } = fakeOpen();
  const srv = await startSocksServer(open, 50);
  try {
    const started = Date.now();
    const { reply, closed } = await talk(srv.port, [GREET, connectByName("localhost", 3000).slice(0, 6)]);
    assert.deepEqual(reply, [5, 0]);
    assert.equal(closed, true);
    assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
    assert.deepEqual(calls, []);
  } finally {
    srv.close();
  }
});

test("a target that arrives after the client went away is destroyed", { timeout: 2000 }, async () => {
  const late = new PassThrough();
  let deliver!: () => void;
  let asked!: () => void;
  const opened = new Promise<void>((r) => (asked = r));
  const server = await startSocksServer(() => new Promise((r) => {
    deliver = () => r(late);
    asked();
  }));
  try {
    const client = net.connect(server.port, "127.0.0.1", () => client.write(Buffer.from([...GREET, ...connectByName("localhost", 3000)])));
    client.on("error", () => {});
    await opened;
    client.destroy();
    await new Promise((r) => setTimeout(r, 50)); // the server sees the client's close
    deliver();
    await closes(late);
  } finally {
    server.close();
  }
});
