import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createFileServer, fromInternet, markedZone } from "./file-address.ts";

const dir = mkdtempSync(join(tmpdir(), "file-address-")).replaceAll("\\", "/");
mkdirSync(`${dir}/site/한 글`, { recursive: true });
writeFileSync(`${dir}/site/한 글/a#1.mp4`, "0123456789");
writeFileSync(`${dir}/secret.txt`, "no");
const node = { id: "local", kind: "local", repos: [{ id: "r", label: "r", path: `${dir}/site` }] } as never;
const server = createFileServer({ node: () => node, machineOf: () => { throw new Error("unused"); }, sizeOn: async () => "missing" });

test("serves a file, ranges, and nothing outside the root", async () => {
  const url = await server.address("local", `${dir}/site/한 글/a#1.mp4`);
  const get = (u: string, range?: string) => server.handle(new Request(u, range ? { headers: { range } } : {}));
  const whole = await get(url);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get("content-type"), "video/mp4");
  assert.equal(await whole.text(), "0123456789");
  const tail = await get(url, "bytes=-3");
  assert.equal(tail.status, 206);
  assert.equal(tail.headers.get("content-range"), "bytes 7-9/10");
  assert.equal(await tail.text(), "789");
  assert.equal((await get(url, "bytes=4-")).headers.get("content-range"), "bytes 4-9/10");
  assert.equal((await get(url, "bytes=50-")).status, 416);
  const token = url.split("/")[2];
  assert.notEqual((await get(`lepons-file://${token}/%2e%2e/secret.txt`)).status, 200); // the URL parser folds it into the root: not found (pathFrom's own 403 is tested in shared)
  assert.equal((await get(`lepons-file://${token}/nope.txt`)).status, 404);
  assert.equal((await get("lepons-file://0000/a")).status, 404);
  assert.equal((await server.address("local", `${dir}/site/x.html`)).split("/")[2], token); // same root, same token
});

test("a link inside the root that points outside it is refused", async (t) => {
  mkdirSync(`${dir}/site/in`, { recursive: true });
  try {
    symlinkSync(dir, `${dir}/site/in/out`, "junction"); // the folder above the root
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM") return t.skip("cannot create a link here");
    throw error;
  }
  const token = (await server.address("local", `${dir}/site/x.html`)).split("/")[2];
  assert.equal((await server.handle(new Request(`lepons-file://${token}/in/out/secret.txt`))).status, 403);
  assert.equal((await server.handle(new Request(`lepons-file://${token}/in/out/site/nope`))).status, 404);
});

test("another PC: reads stay under the root; a seek uses the file kept in memory, a whole read is fresh; a failed read is 502", async () => {
  let reads = 0;
  let fail = false;
  let bytes = Buffer.from("0123456789");
  const asked: string[] = [];
  const remote = { id: "r", kind: "ssh", repos: [{ id: "x", label: "x", path: "/srv/site" }] } as never;
  const machine = {
    readInside: async (root: string, relative: string) => {
      reads++;
      asked.push(`${root} ${relative}`);
      await new Promise((done) => setTimeout(done, 20));
      if (fail) throw new Error("ssh down");
      return bytes;
    },
  } as never;
  const far = createFileServer({ node: () => remote, machineOf: () => machine, sizeOn: async () => "missing" });
  const url = await far.address("r", "/srv/site/v.mp4");
  const get = (range?: string) => far.handle(new Request(url, range ? { headers: { range } } : {}));
  const [a, b, c] = await Promise.all([get(), get("bytes=-3"), get("bytes=2-4")]);
  assert.equal(reads, 1);
  assert.deepEqual(asked, ["/srv/site v.mp4"]);
  assert.equal(await a.text(), "0123456789");
  assert.equal(await b.text(), "789");
  assert.equal(c.headers.get("content-range"), "bytes 2-4/10");
  bytes = Buffer.from("abcdefghij"); // the file changes on that PC
  assert.equal(await (await get("bytes=1-2")).text(), "12"); // a seek: the copy kept
  assert.equal(reads, 1);
  assert.equal(await (await get("bytes=0-")).text(), "abcdefghij"); // a video's first request (re-opened): fresh
  assert.equal(reads, 2);
  assert.equal(await (await get("bytes=1-2")).text(), "bc");
  bytes = Buffer.from("ABCDEFGHIJ");
  assert.equal(await (await get()).text(), "ABCDEFGHIJ"); // a whole read (a reload): fresh
  assert.equal(reads, 3);
  fail = true;
  const other = await far.address("r", "/srv/site/w.mp4");
  assert.equal((await far.handle(new Request(other))).status, 502);
});

test("another PC: the kept file lives 30 s past its last use", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reads = 0;
  const remote = { id: "r", kind: "ssh", repos: [{ id: "x", label: "x", path: "/srv/site" }] } as never;
  const machine = { readInside: async () => { reads++; return Buffer.from("0123"); } } as never;
  const far = createFileServer({ node: () => remote, machineOf: () => machine, sizeOn: async () => "missing" });
  const url = await far.address("r", "/srv/site/v.mp4");
  const seek = () => far.handle(new Request(url, { headers: { range: "bytes=1-2" } }));
  await far.handle(new Request(url));
  t.mock.timers.tick(20_000);
  await seek();
  t.mock.timers.tick(20_000);
  await seek(); // 40 s after the read, 20 s after its last use
  assert.equal(reads, 1);
  t.mock.timers.tick(30_001);
  await seek();
  assert.equal(reads, 2);
});

test("only a file from the internet goes out with the policy that keeps its page's data in", async () => {
  const policy = "connect-src 'self' data: blob:; form-action 'self'";
  writeFileSync(`${dir}/site/plain.html`, "<p>");
  const asked: string[] = [];
  const marking = createFileServer({
    node: () => node, machineOf: () => { throw new Error("unused"); }, sizeOn: async () => "missing",
    marked: async (path) => { asked.push(path); return path.endsWith(".mp4"); },
  });
  const url = await marking.address("local", `${dir}/site/한 글/a#1.mp4`);
  for (const range of [undefined, "bytes=0-1"]) {
    const response = await marking.handle(new Request(url, range ? { headers: { range } } : {}));
    assert.equal(response.status, range ? 206 : 200);
    assert.equal(response.headers.get("content-security-policy"), policy, `marked, ${response.status}`);
  }
  assert.ok(asked.length > 0 && asked.every((path) => path.endsWith("a#1.mp4")));
  const plain = await marking.handle(new Request(await marking.address("local", `${dir}/site/plain.html`)));
  assert.equal(plain.status, 200);
  assert.equal(plain.headers.get("content-security-policy"), null);
  // Another PC's file has no mark to read: never a policy, whatever the reader says.
  const remote = { id: "r", kind: "ssh", repos: [{ id: "x", label: "x", path: "/srv/site" }] } as never;
  const far = createFileServer({ node: () => remote, machineOf: () => ({ readInside: async () => Buffer.from("0123") }) as never, sizeOn: async () => "missing", marked: async () => true });
  const response = await far.handle(new Request(await far.address("r", "/srv/site/p.html")));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-security-policy"), null);
  assert.equal(await far.marked("r", "/srv/site/p.html"), false);
  assert.equal(await marking.marked("local", `${dir}/site/한 글/a#1.mp4`), true);
});

test("a file from the internet has its own address, and a plain file beside it goes out there with the policy too", async () => {
  const policy = "connect-src 'self' data: blob:; form-action 'self'";
  writeFileSync(`${dir}/site/got.html`, "<iframe src=plain.html>");
  writeFileSync(`${dir}/site/plain.html`, "<p>");
  const marking = createFileServer({
    node: () => node, machineOf: () => { throw new Error("unused"); }, sizeOn: async () => "missing",
    marked: async (path) => path.endsWith("got.html"),
  });
  const got = await marking.address("local", `${dir}/site/got.html`);
  const plain = await marking.address("local", `${dir}/site/plain.html`);
  assert.notEqual(got.split("/")[2], plain.split("/")[2]);
  const beside = new URL("plain.html", got).href; // what the page's <iframe src=plain.html> asks for
  assert.equal((await marking.handle(new Request(beside))).headers.get("content-security-policy"), policy);
  assert.equal((await marking.handle(new Request(plain))).headers.get("content-security-policy"), null);
  // An error's empty page is a document of that origin too: a missing file and a folder keep the policy.
  for (const name of ["nope.html", "한 글"]) {
    const response = await marking.handle(new Request(new URL(encodeURI(name), got).href));
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("content-security-policy"), policy, name);
  }
  assert.equal((await marking.handle(new Request(new URL("nope.html", plain).href))).headers.get("content-security-policy"), null);
  // Reached from a plain page (its link or frame, under the plain token): sandboxed, an origin of its own.
  const linked = await marking.handle(new Request(new URL("got.html", plain).href));
  assert.equal(linked.headers.get("content-security-policy"), `${policy}; sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads`);
});

test("markedZone: zone 3 (internet) and 4 (restricted) are marked; 0 (this PC) and 2 (trusted) are not", () => {
  const stream = (zone: string) => `[ZoneTransfer]\r\nZoneId=${zone}\r\nReferrerUrl=https://example.com/\r\n`;
  assert.equal(markedZone(stream("0")), false);
  assert.equal(markedZone(stream("2")), false);
  assert.equal(markedZone(stream("3")), true);
  assert.equal(markedZone(stream("4")), true);
  assert.equal(markedZone(stream("34")), false);
  assert.equal(markedZone(""), false);
  assert.equal(markedZone(`\uFEFF${stream("3")}`.split("").join("\0")), true); // written as UTF-16
});

test("fromInternet reads the file's Zone.Identifier stream on Windows; no stream, or another system, is no mark", async (t) => {
  writeFileSync(`${dir}/site/download.html`, "<p>");
  if (process.platform !== "win32") return assert.equal(await fromInternet(`${dir}/site/download.html`), false);
  assert.equal(await fromInternet(`${dir}/site/download.html`), false);
  try {
    writeFileSync(`${dir}/site/download.html:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n");
  } catch {
    return t.skip("no alternate streams on this disk");
  }
  assert.equal(await fromInternet(`${dir}/site/download.html`), true);
  assert.equal(await fromInternet(`${dir}/site/missing.html`), false);
});
