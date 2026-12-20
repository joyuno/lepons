import { strict as assert } from "node:assert";
import { test } from "node:test";

import { addressFor, addressName, FILE_SCHEME, fileAt, mimeFor, pathFrom, rangeOf, rootFor } from "./file-address.ts";

test("rootFor: the longest registered folder containing the file, else the file's own folder", () => {
  assert.equal(rootFor("/home/u/proj/docs/a.html", ["/home/u", "/home/u/proj", "/other"]), "/home/u/proj");
  assert.equal(rootFor("/home/u/free/a.html", ["/home/u/proj"]), "/home/u/free");
  assert.equal(rootFor("/a.html", []), "/");
  assert.equal(rootFor("C:\\Users\\Me\\site\\index.html", ["c:/users/me"]), "c:/users/me");
  assert.equal(rootFor("C:\\Users\\Me\\site\\index.html", ["D:\\x"]), "C:/Users/Me/site");
  assert.equal(rootFor("C:\\a.html", []), "C:/");
  assert.equal(rootFor("/home/u/projx/a.html", ["/home/u/proj"]), "/home/u/projx");
});

test("addressFor encodes each segment: spaces, Korean, #", () => {
  assert.equal(FILE_SCHEME, "lepons-file");
  assert.equal(addressFor("tok", "/r", "/r/a b/한글/c#1.html"), "lepons-file://tok/a%20b/%ED%95%9C%EA%B8%80/c%231.html");
  assert.equal(addressFor("tok", "C:/Site", "C:\\site\\img\\x.png"), "lepons-file://tok/img/x.png");
});

test("pathFrom decodes and joins under the root", () => {
  assert.equal(pathFrom("lepons-file://tok/a%20b/%ED%95%9C%EA%B8%80/c%231.html", "/r"), "/r/a b/한글/c#1.html");
  assert.equal(pathFrom("lepons-file://tok/a/b.css?v=1#x", "/r"), "/r/a/b.css");
  assert.equal(pathFrom("lepons-file://tok/a/../b.css", "/r"), "/r/b.css");
  assert.equal(pathFrom("lepons-file://tok/x/y/../../z", "C:/Site"), "C:/Site/z");
  assert.equal(pathFrom("lepons-file://tok/", "/r"), "/r");
});

test("pathFrom refuses to leave the root", () => {
  for (const url of ["lepons-file://tok/../x", "lepons-file://tok/a/../../x", "lepons-file://tok/%2e%2e/x", "lepons-file://tok/%2E%2e/%2e%2E/x",
    "lepons-file://tok/a/%2e%2e%2f%2e%2e/x", "lepons-file://tok/..%2fx", "lepons-file://tok/%2e%2e%5cx", "lepons-file://tok/%zz"]) {
    assert.equal(pathFrom(url, "/r"), undefined, url);
    assert.equal(pathFrom(url, "C:/r"), undefined, url);
  }
  // An absolute path in the URL stays under the root (and so cannot exist there).
  assert.equal(pathFrom("lepons-file://tok//etc/passwd", "/r"), "/r/etc/passwd");
  assert.equal(pathFrom("lepons-file://tok/C:/Windows/x", "C:/r")?.startsWith("C:/r/"), true);
  // A sibling folder with the same prefix is outside.
  assert.equal(pathFrom("lepons-file://tok/../rx/a", "/r"), undefined);
});

test("pathFrom: a Windows root ignores case and takes backslashes", () => {
  assert.equal(pathFrom("lepons-file://tok/a%5Cb.css", "C:\\Site"), "C:/Site/a/b.css");
});

test("mimeFor", () => {
  const cases: Record<string, string> = {
    "a.HTML": "text/html; charset=utf-8", "a.htm": "text/html; charset=utf-8", "a.css": "text/css; charset=utf-8", "a.js": "text/javascript; charset=utf-8",
    "a.mjs": "text/javascript; charset=utf-8", "a.json": "application/json; charset=utf-8", "a.svg": "image/svg+xml", "a.png": "image/png",
    "a.jpg": "image/jpeg", "a.jpeg": "image/jpeg", "a.gif": "image/gif", "a.webp": "image/webp", "a.avif": "image/avif", "a.ico": "image/x-icon",
    "a.bmp": "image/bmp", "a.woff": "font/woff", "a.woff2": "font/woff2", "a.ttf": "font/ttf", "a.otf": "font/otf", "a.pdf": "application/pdf",
    "a.mp4": "video/mp4", "a.webm": "video/webm", "a.mov": "video/quicktime", "a.m4v": "video/mp4", "a.ogv": "video/ogg",
    "a.mp3": "audio/mpeg", "a.wav": "audio/wav", "a.ogg": "audio/ogg", "a.oga": "audio/ogg", "a.m4a": "audio/mp4", "a.aac": "audio/aac",
    "a.flac": "audio/flac", "a.opus": "audio/ogg", "a.txt": "text/plain; charset=utf-8", "a.md": "text/plain; charset=utf-8",
    "a.xyz": "application/octet-stream", "noext": "application/octet-stream",
  };
  for (const [name, mime] of Object.entries(cases)) assert.equal(mimeFor(name), mime, name);
});

test("rangeOf", () => {
  assert.equal(rangeOf(null, 100), undefined);
  assert.deepEqual(rangeOf("bytes=0-9", 100), { start: 0, end: 9 });
  assert.deepEqual(rangeOf("bytes=1000-", 5000), { start: 1000, end: 4999 });
  assert.deepEqual(rangeOf("bytes=-500", 5000), { start: 4500, end: 4999 });
  assert.deepEqual(rangeOf("bytes=-500", 100), { start: 0, end: 99 });
  assert.deepEqual(rangeOf("bytes=10-9999", 100), { start: 10, end: 99 });
  for (const bad of ["bytes=100-", "bytes=100-200", "bytes=5-2", "bytes=-0", "bytes=-", "bytes=a-b", "items=0-1", "bytes=0-1,5-6", ""]) {
    assert.equal(rangeOf(bad, 100), "bad", bad);
  }
  assert.equal(rangeOf("bytes=0-0", 0), "bad");
});

test("addressFor: a decomposed (NFD) path under a composed (NFC) root still cuts at the root", () => {
  const nfd = "/r/한글/a.html".normalize("NFD");
  assert.equal(addressFor("tok", "/r/한글", nfd), "lepons-file://tok/a.html");
});

test("addressFor: an NFD name keeps its own bytes in the address (the disk does not normalise), and pathFrom gives the path back", () => {
  const nfd = "/r/한글/보고서.html".normalize("NFD");
  const url = addressFor("tok", "/r/한글", nfd);
  assert.equal(url, `lepons-file://tok/${encodeURIComponent("보고서.html".normalize("NFD"))}`);
  assert.equal(pathFrom(url, "/r/한글"), "/r/한글/" + "보고서.html".normalize("NFD"));
  const deep = "C:/Site/폴더/문서.pdf".normalize("NFD");
  const far = addressFor("tok", "c:/site", deep);
  assert.equal(pathFrom(far, "C:/Site"), deep);
  assert.equal(fileAt(far, deep, far.replace(/[^/]+$/, "b.png")), `${deep.slice(0, deep.lastIndexOf("/"))}/b.png`);
});

test("addressName: a file address's file name, for its tab; nothing for any other address", () => {
  assert.equal(addressName(addressFor("t", "C:/site", "C:/site/docs/보고서 #1.pdf")), "보고서 #1.pdf");
  assert.equal(addressName(`${FILE_SCHEME}://t/a/movie.mp4?x=1#t=3`), "movie.mp4");
  assert.equal(addressName(`${FILE_SCHEME}://t/bad%E0`), "bad%E0", "a malformed escape stays as written");
  assert.equal(addressName("https://example.com/a.pdf"), "");
  assert.equal(addressName("about:blank"), "");
});

test("fileAt: a page's link to another file under its root keeps the tab's file known", () => {
  const from = addressFor("t", "C:/site", "C:/site/docs/a b.html");
  assert.equal(fileAt(from, "C:\\site\\docs\\a b.html", `${FILE_SCHEME}://t/img/%ED%95%9C.png#x`), "C:/site/img/한.png");
  assert.equal(fileAt(from, "C:/site/docs/a b.html", `${from}#part`), "C:/site/docs/a b.html", "an in-page jump is the same file");
  assert.equal(fileAt(addressFor("t", "/", "/a.html"), "/a.html", `${FILE_SCHEME}://t/b.html`), "/b.html");
  assert.equal(fileAt(from, "C:/site/docs/a b.html", "https://example.com/"), undefined, "a web page is no file");
  assert.equal(fileAt(from, "C:/site/docs/a b.html", `${FILE_SCHEME}://other/a.html`), undefined, "another token is another root");
  assert.equal(fileAt(from, "C:/site/docs/a b.html", `${FILE_SCHEME}://t/../x`), undefined, "outside the root");
  // web-tab.ts keeps the last (address, file) pair through a detour to a web page: Back to the address knows the file.
  assert.equal(fileAt(from, "C:/site/docs/a b.html", "https://example.com/"), undefined);
  assert.equal(fileAt(from, "C:/site/docs/a b.html", from), "C:/site/docs/a b.html", "back from the detour");
});
