import { strict as assert } from "node:assert";
import { test } from "node:test";

import { hostLabel, isDevAddress, isDevHost, partitionFor, typedToUrl, withoutCredentials } from "./web-url.ts";

const dev = ["http://localhost", "http://localhost:3000/a", "http://app.localhost:5173", "http://127.0.0.1:8080", "http://127.255.0.1",
  "http://0.0.0.0:3000", "http://[::1]:3000", "http://10.0.0.1", "http://172.16.0.1", "http://172.31.255.255", "http://192.168.0.10:80", "https://localhost:8443"];
const notDev = ["http://172.15.0.1", "http://172.32.0.1", "http://192.169.0.1", "http://11.0.0.1", "https://example.com",
  "http://localhost.example.com", "http://[::2]", "file:///etc/hosts", "ftp://localhost", "not a url"];
test("isDevAddress boundaries", () => {
  for (const url of dev) assert.equal(isDevAddress(url), true, url);
  for (const url of notDev) assert.equal(isDevAddress(url), false, url);
  for (const url of ["http://localhost.:3000", "http://app.localhost./", "http://LOCALHOST", "http://[0:0:0:0:0:0:0:1]", "http://[::]:3000", "http://[::ffff:127.0.0.1]"])
    assert.equal(isDevAddress(url), true, url);
  assert.equal(isDevAddress("http://localhost@evil.com/"), false);
});
test("isDevHost takes the bare host the SOCKS server hands over", () => {
  for (const host of ["localhost", "LOCALHOST", "localhost.", "app.localhost.", "127.0.0.1", "127.1", "0.0.0.0", "10.1.2.3", "172.16.0.1", "192.168.1.1",
    "::1", "[::1]", "0:0:0:0:0:0:0:1", "::", "[::]", "::ffff:127.0.0.1", "::ffff:7f00:1"])
    assert.equal(isDevHost(host), true, host);
  for (const host of ["example.com", "localhost..", "localhost.example.com", "172.32.0.1", "::2", "::ffff:10.0.0.1", "fd00::1", "fe80::1", "", ".", "localhost:3000"])
    assert.equal(isDevHost(host), false, host);
});
test("typedToUrl: addresses get http://, words search", () => {
  assert.deepEqual(typedToUrl("localhost"), { url: "http://localhost/", search: false });
  assert.deepEqual(typedToUrl("localhost:3000/api"), { url: "http://localhost:3000/api", search: false });
  assert.deepEqual(typedToUrl("[::1]:3000"), { url: "http://[::1]:3000/", search: false });
  assert.deepEqual(typedToUrl("example.com"), { url: "http://example.com/", search: false });
  assert.deepEqual(typedToUrl("https://x.dev/a?b=1"), { url: "https://x.dev/a?b=1", search: false });
  assert.deepEqual(typedToUrl("about:blank"), { url: "about:blank", search: false });
  assert.deepEqual(typedToUrl("react hooks"), { url: "https://www.google.com/search?q=react%20hooks", search: true });
  assert.equal(typedToUrl("react")!.search, true);
  assert.equal(typedToUrl("javascript:alert(1)")!.search, true);
  assert.equal(typedToUrl("file:///etc/passwd")!.search, true);
  assert.equal(typedToUrl("JavaScript:alert(1)")!.search, true);
  assert.equal(typedToUrl("data:text/html,<b>x</b>")!.search, true);
  assert.equal(typedToUrl("::1")!.search, true);
  assert.deepEqual(typedToUrl("react."), { url: "http://react./", search: false });
  assert.deepEqual(typedToUrl("LOCALHOST:3000"), { url: "http://localhost:3000/", search: false });
  assert.deepEqual(typedToUrl("localhost@evil.com"), { url: "http://evil.com/", search: false });
  assert.deepEqual(typedToUrl("https://u:p@x.dev/"), { url: "https://x.dev/", search: false });
  assert.equal(typedToUrl("   "), null);
});
test("partitionFor: stable, safe, local apart, no collisions", () => {
  assert.equal(partitionFor("local"), "persist:lepons-web-local");
  assert.equal(partitionFor("pc-1"), partitionFor("pc-1"));
  assert.notEqual(partitionFor("a.b"), partitionFor("a_b"));
  // Electron lower-cases the partition folder on disk: ids that differ only in case must still differ after that.
  assert.notEqual(partitionFor("Bob@h").toLowerCase(), partitionFor("bob@h").toLowerCase());
  for (const id of ["pc-1", "a.b", "a_b", "x/y z", "한글", "Bob@h"]) assert.equal(partitionFor(id), partitionFor(id).toLowerCase(), id);
  for (const id of ["pc-1", "a.b", "a_b", "x/y z", "한글"]) assert.match(partitionFor(id), /^persist:lepons-web-node-[A-Za-z0-9_-]+$/);
});
test("withoutCredentials and hostLabel", () => {
  assert.equal(withoutCredentials("http://u:p@localhost:3000/x"), "http://localhost:3000/x");
  assert.equal(withoutCredentials("about:blank"), "about:blank");
  assert.equal(hostLabel("http://localhost:3000/a"), "localhost:3000");
  assert.equal(hostLabel("https://example.com/"), "example.com");
  assert.equal(hostLabel("about:blank"), "");
});
