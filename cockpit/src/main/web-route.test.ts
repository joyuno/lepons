import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import net from "node:net";
import { PassThrough, type Duplex } from "node:stream";

import { connectDirect, createWebRoute, type ForwardClient } from "./web-route.ts";

type ForwardErr = Error & { reason?: number | string };

/** A fake ssh2 client: `answer` decides each forwardOut (undefined = success with a PassThrough). */
function fakeClient(answer: (dstIP: string, dstPort: number) => ForwardErr | undefined = () => undefined) {
  const events = new EventEmitter();
  const calls: [string, number, string, number][] = [];
  let ended = 0;
  const client: ForwardClient = {
    forwardOut(srcIP, srcPort, dstIP, dstPort, cb) {
      calls.push([srcIP, srcPort, dstIP, dstPort]);
      const err = answer(dstIP, dstPort);
      setImmediate(() => cb(err, new PassThrough()));
    },
    end: () => void ended++,
    once: (event, listener) => events.once(event, listener),
  };
  return { client, calls, close: () => events.emit("close"), ended: () => ended };
}

/** A route whose dial counts its calls and hands out `next()`'s client, or fails when it returns a string. */
function route(next: () => ForwardClient | string, opts: { tabs?: boolean; direct?: (h: string, p: number) => Promise<Duplex | 0x01 | 0x02 | 0x04 | 0x05>; timeoutMs?: number } = {}) {
  let dials = 0;
  const r = createWebRoute({
    dial: async () => {
      dials++;
      const c = next();
      return typeof c === "string" ? { ok: false, detail: c } : { ok: true, client: c };
    },
    hasTabs: () => opts.tabs ?? true,
    direct: opts.direct ?? (async () => assert.fail("direct must not be used")),
    ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
  });
  return { r, dials: () => dials };
}

const err = (reason: number | string, message: string): ForwardErr => Object.assign(new Error(message), { reason });
const isStream = (v: unknown) => typeof v === "object" && v !== null && "pipe" in v;

test("concurrent requests with no link share one dial", async () => {
  const fake = fakeClient();
  const { r, dials } = route(() => fake.client);
  const got = await Promise.all([r.open("localhost", 3000), r.open("localhost", 3001), r.open("127.0.0.1", 5173)]);
  assert.equal(dials(), 1);
  assert.ok(got.every(isStream));
});

test("after the link closes, the next request dials again", async () => {
  const fake = fakeClient();
  const { r, dials } = route(() => fake.client);
  assert.ok(isStream(await r.open("localhost", 3000)));
  fake.close();
  assert.ok(isStream(await r.open("localhost", 3000)));
  assert.equal(dials(), 2);
});

test("a forward the PC never answers fails only that request: the link and other forwards stay up", async () => {
  const events = new EventEmitter();
  let ended = 0;
  const client: ForwardClient = {
    forwardOut: (_s, _p, _h, port, cb) => void (port !== 9 && setImmediate(() => cb(undefined, new PassThrough()))),
    end: () => void ended++,
    once: (event, listener) => events.once(event, listener),
  };
  const { r, dials } = route(() => client, { timeoutMs: 20 });
  const other = await r.open("localhost", 3000);
  assert.equal(await r.open("10.255.255.1", 9), 0x01);
  assert.equal(ended, 0);
  assert.equal(r.failure("10.255.255.1", 9), undefined);
  assert.equal(r.failure("localhost", 3000), undefined);
  assert.ok(isStream(other) && !(other as Duplex).destroyed);
  assert.ok(isStream(await r.open("localhost", 3001)));
  assert.equal(dials(), 1);
});

test("the link closing by itself reads as down until a dial succeeds", async () => {
  const fake = fakeClient();
  const { r } = route(() => fake.client);
  assert.ok(isStream(await r.open("localhost", 3000)));
  fake.close();
  assert.equal(r.failure("localhost", 3000), "down");
  assert.ok(isStream(await r.open("localhost", 3000)));
  assert.equal(r.failure("localhost", 3000), undefined);
});

test("with no tab open, a request is refused 0x01 without dialing", async () => {
  const { r, dials } = route(() => fakeClient().client, { tabs: false });
  assert.equal(await r.open("localhost", 3000), 0x01);
  assert.equal(dials(), 0);
});

test("forwardOut gets the host name and port as given", async () => {
  const fake = fakeClient();
  const { r } = route(() => fake.client);
  await r.open("localhost", 3000);
  assert.deepEqual(fake.calls, [["127.0.0.1", 0, "localhost", 3000]]);
});

test("failure kinds map to SOCKS codes and are remembered per target", async () => {
  let broken = true;
  const fake = fakeClient((host, port) => {
    if (host === "localhost" && port === 1) return err(1, "Administratively prohibited");
    if (host === "localhost" && port === 2) return broken ? err(2, "Connection refused") : undefined;
    if (host === "localhost" && port === 3) return err(2, "getaddrinfo: Name or service not known");
    if (host === "localhost" && port === 4) return err(2, "No such host is known.");
    if (host === "localhost" && port === 5) return err(3, "Something else");
    return undefined;
  });
  let dialFails = false;
  const { r } = route(() => (dialFails ? "auth failed" : fake.client));

  assert.equal(await r.open("localhost", 1), 0x02);
  assert.equal(r.failure("localhost", 1), "prohibited");
  assert.equal(await r.open("localhost", 2), 0x05);
  assert.equal(r.failure("localhost", 2), "refused");
  assert.equal(await r.open("localhost", 3), 0x04);
  assert.equal(r.failure("localhost", 3), "unresolved");
  assert.equal(await r.open("localhost", 4), 0x04);
  assert.equal(await r.open("localhost", 5), 0x01);
  assert.equal(r.failure("localhost", 9), undefined);

  broken = false;
  assert.ok(isStream(await r.open("localhost", 2)));
  assert.equal(r.failure("localhost", 2), undefined);

  fake.close();
  dialFails = true;
  assert.equal(await r.open("localhost", 3000), 0x01);
  assert.equal(r.failure("localhost", 3000), "down");
  assert.equal(r.failure("10.0.0.5", 80), "down");
});

test("drop() ends the link; the next request with tabs dials again", async () => {
  const fake = fakeClient();
  const { r, dials } = route(() => fake.client);
  await r.open("localhost", 3000);
  r.drop();
  assert.equal(fake.ended(), 1);
  assert.ok(isStream(await r.open("localhost", 3000)));
  assert.equal(dials(), 2);
});

test("drop() during a dial ends the late client and does not keep it", async () => {
  const fakes = [fakeClient(), fakeClient()];
  const { r, dials } = route(() => fakes[dials() - 1]!.client);
  const first = r.open("localhost", 3000);
  r.drop();
  assert.equal(await first, 0x01);
  assert.equal(fakes[0]!.ended(), 1);
  assert.ok(isStream(await r.open("localhost", 3000)));
  assert.equal(dials(), 2);
});

test("a non-dev host goes direct and never dials", async () => {
  const seen: [string, number][] = [];
  const stream = new PassThrough();
  const { r, dials } = route(() => fakeClient().client, {
    tabs: false,
    direct: async (h, p) => (seen.push([h, p]), stream),
  });
  assert.equal(await r.open("example.com", 443), stream);
  assert.deepEqual(seen, [["example.com", 443]]);
  assert.equal(dials(), 0);
  assert.equal(r.failure("example.com", 443), undefined);
});

test("an expanded IPv6 loopback goes over SSH", async () => {
  const fake = fakeClient();
  const { r } = route(() => fake.client);
  assert.ok(isStream(await r.open("0:0:0:0:0:0:0:1", 8080)));
  assert.deepEqual(fake.calls, [["127.0.0.1", 0, "0:0:0:0:0:0:0:1", 8080]]);
});

test("a host with / # @ ? \\, whitespace or a control character is refused 0x01 on either path", async () => {
  const { r, dials } = route(() => fakeClient().client);
  for (const host of ["localhost/x", "evil.com#.localhost", "evil.com@localhost", "localhost?", "a\\localhost", "local host", "localhost\t", "localhost\0x"]) {
    assert.equal(await r.open(host, 80), 0x01, host);
  }
  assert.equal(dials(), 0);
});

test("connectDirect opens a TCP stream, and a closed port answers 0x05", async () => {
  const server = net.createServer((s) => s.end("hi"));
  await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
  const port = (server.address() as net.AddressInfo).port;
  try {
    const sock = await connectDirect("127.0.0.1", port);
    assert.ok(sock instanceof net.Socket);
    const text = await new Promise<string>((res) => {
      let got = "";
      sock.on("data", (d) => (got += d));
      sock.on("end", () => res(got));
    });
    assert.equal(text, "hi");
  } finally {
    await new Promise((res) => server.close(res));
  }
  assert.equal(await connectDirect("127.0.0.1", port), 0x05);
});

test("a failing dial shared by 3 concurrent opens: 1 dial, all 0x01", async () => {
  const { r, dials } = route(() => "auth failed");
  const got = await Promise.all([r.open("localhost", 1), r.open("localhost", 2), r.open("localhost", 3)]);
  assert.deepEqual(got, [0x01, 0x01, 0x01]);
  assert.equal(dials(), 1);
});

test("down clears after a later successful dial, and on drop()", async () => {
  let fails = true;
  const { r } = route(() => (fails ? "auth failed" : fakeClient().client));
  await r.open("localhost", 3000);
  assert.equal(r.failure("localhost", 3000), "down");
  fails = false;
  assert.ok(isStream(await r.open("localhost", 3000)));
  assert.equal(r.failure("localhost", 3000), undefined);

  r.drop();
  fails = true;
  await r.open("localhost", 3000);
  assert.equal(r.failure("localhost", 3000), "down");
  r.drop();
  assert.equal(r.failure("localhost", 3000), undefined);
});

test("a forwardOut that throws answers 0x01 and drops the dead link", async () => {
  const dead: ForwardClient = {
    forwardOut: () => {
      throw new Error("Not connected");
    },
    end: () => {},
    once: () => undefined,
  };
  const fresh = fakeClient();
  const { r, dials } = route(() => (dials() === 1 ? dead : fresh.client));
  assert.equal(await r.open("localhost", 3000), 0x01);
  assert.ok(isStream(await r.open("localhost", 3000)));
  assert.equal(dials(), 2);
});

test("connectDirect answers 0x04 for a name that cannot resolve", async () => {
  assert.equal(await connectDirect("x.invalid", 80), 0x04); // RFC 6761: .invalid never resolves
});

test("an IPv6 failure is found however the address is written", async () => {
  const fake = fakeClient(() => err(2, "Connection refused"));
  const { r } = route(() => fake.client);
  assert.equal(await r.open("0:0:0:0:0:0:0:1", 3000), 0x05);
  assert.equal(r.failure("::1", 3000), "refused");
  assert.equal(r.failure("[::1]", 3000), "refused");
});
