import { test } from "node:test";
import assert from "node:assert/strict";

import { setLocale } from "../i18n/i18n.ts";
import { addressText, enterAddress, failureCard, pickAiSession, pickedBlock } from "./web-tab-rules.ts";

setLocale("ko");

test("failureCard picks the spec's message and buttons", () => {
  assert.equal(failureCard({ error: "ERR_ABORTED", url: "http://localhost:3000/" }), undefined);
  assert.deepEqual(failureCard({ error: "ERR_SOCKS_CONNECTION_FAILED", url: "http://localhost:3000/", route: "down", pc: "맥북" }),
    { text: "맥북 연결이 끊겼어요. 다시 연결되면 자동으로 불러와요.", actions: ["reconnect", "retry", "external"] });
  assert.deepEqual(failureCard({ error: "ERR_SOCKS_CONNECTION_FAILED", url: "http://localhost:3000/", route: "prohibited", pc: "맥북" })!.actions, ["retry", "external"]);
  assert.equal(failureCard({ error: "ERR_CONNECTION_REFUSED", url: "http://localhost:3000/" })!.text, "localhost:3000에 연결할 수 없어요. 서버가 켜져 있는지 확인해 주세요.");
  assert.equal(failureCard({ error: "ERR_X", url: "http://localhost:3000/", route: "refused", pc: "맥북" })!.text, "localhost:3000에 연결할 수 없어요. 서버가 켜져 있는지 확인해 주세요.");
  assert.equal(failureCard({ error: "ERR_NAME_NOT_RESOLVED", url: "http://nope.test/" })!.text, "주소를 찾을 수 없어요: nope.test");
  assert.deepEqual(failureCard({ error: "ERR_CERT_AUTHORITY_INVALID", url: "https://localhost:8443/" })!.actions, ["retry", "external", "proceed"]);
  assert.deepEqual(failureCard({ error: "ERR_CERT_AUTHORITY_INVALID", url: "https://self-signed.badssl.com/" })!.actions, ["external"]);
  assert.equal(failureCard({ error: "ERR_TIMED_OUT", url: "http://x.dev/" })!.text, "페이지를 열지 못했어요 (ERR_TIMED_OUT)");
});

test("pickAiSession: the pane's most recently seen AI, else the folder's, else none", () => {
  const seen = new Map([["p::a", 5], ["p::a::bot:x", 9], ["p::a::terminal", 99]]);
  const ai = (k: string) => !k.endsWith("::terminal");
  assert.equal(pickAiSession(["p::a", "p::a::bot:x", "p::a::terminal"], [], seen, ai), "p::a::bot:x");
  assert.equal(pickAiSession(["p::a::terminal"], ["p::a"], seen, ai), "p::a");
  assert.equal(pickAiSession([], [], seen, ai), undefined);
});

test("pickAiSession: unseen counts as 0 and a tie goes to the earlier key", () => {
  const ai = () => true;
  assert.equal(pickAiSession(["x", "y"], [], new Map(), ai), "x");
  assert.equal(pickAiSession(["x", "y"], [], new Map([["y", 1]]), ai), "y");
});

test("pickedBlock: head, html, styles, picture path", () => {
  assert.equal(pickedBlock({ selector: "#save", url: "http://localhost:3000/", html: "<button id=\"save\">저장</button>", truncated: false,
    styles: { display: "flex", color: "rgb(0, 0, 0)" } }, "/tmp/p.png"),
    "[요소] #save · http://localhost:3000/\n<button id=\"save\">저장</button>\n스타일: display: flex; color: rgb(0, 0, 0)\n/tmp/p.png");
  assert.match(pickedBlock({ selector: "a", url: "u", html: "x", truncated: true, styles: {} }), /^\[요소\] a · u\nx\n\(앞 8 KB만\)\n스타일: $/);
});

test("a file's tab shows its path in the box, focused too; a web page shows its host, focused its address", () => {
  const file = { url: "lepons-file://0123abcd/docs/a.html", file: "C:/site/docs/a.html" };
  assert.equal(addressText(file, false), "C:/site/docs/a.html");
  assert.equal(addressText(file, true), "C:/site/docs/a.html");
  assert.equal(addressText({ ...file, file: "/srv/a.html" }, true, "맥북"), "/srv/a.html · 맥북");
  assert.equal(addressText({ url: "http://localhost:3000/x" }, false, "맥북"), "localhost:3000 · 맥북");
  assert.equal(addressText({ url: "http://localhost:3000/x" }, true), "http://localhost:3000/x");
  assert.equal(addressText({ url: "about:blank" }, true), "");
});

test("Enter on a file's tab: its path unchanged loads the file again; a file address is never searched for", () => {
  const file = { url: "lepons-file://0123abcd/a%20b.html", file: "C:/site/a b.html" };
  assert.equal(enterAddress("C:/site/a b.html", file), "file");
  assert.equal(enterAddress(" /srv/a.html · 맥북 ", { url: file.url, file: "/srv/a.html" }, "맥북"), "file");
  assert.equal(enterAddress("/srv/a.html", { url: file.url, file: "/srv/a.html" }, "맥북"), "file");
  for (const typed of [file.url, "LEPONS-FILE://0123abcd/a b.html", "lepons-file:relative"]) {
    const next = enterAddress(typed, file);
    assert.ok(next !== "file" && next !== null && !next.url.includes("google"), typed);
  }
  assert.equal((enterAddress(file.url, { url: "https://example.com/" }) as { url: string }).url, file.url);
  assert.deepEqual(enterAddress("example.com", file), { url: "http://example.com/", search: false });
  assert.equal(enterAddress("   ", file), null);
});
