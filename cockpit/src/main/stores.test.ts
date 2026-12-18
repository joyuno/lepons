import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratchDir } from "../scratch-dir.ts";
import { upgradeBots } from "../agent/bots.ts";
import { wireRepoId } from "../mcp/catalog.ts";

import { BotFeedStore, BotStore, GrantStore, IdSetStore, JobCacheStore, RoomStore, SaltStore, TextMapStore, TokenStore, openSecret, preferredSharePort, sealSecret, writeJson, type SecretBox } from "./stores.ts";

const scratch = () => join(scratchDir("lepons-store-"), "store.json");

// The line an operator pastes on a node names this port. If it moved between
// launches, that configuration would go quietly stale.
test("a node's share port is stable and in the ephemeral range", () => {
  const id = "192.0.2.10:22:dev";
  const port = preferredSharePort(id);

  assert.equal(port, preferredSharePort(id));
  assert.ok(port >= 40000 && port < 60000, `out of range: ${port}`);
  assert.notEqual(port, preferredSharePort("198.51.100.10:22:admin"));
});

// Same reason: a token that changed every launch would break the node's
// configuration without saying so.
test("a node's token survives a restart", () => {
  const path = scratch();
  const first = new TokenStore(path).for("node-c");
  const afterRestart = new TokenStore(path).for("node-c");

  assert.equal(afterRestart, first);
  assert.ok(first.length >= 40);
});

test("each node gets its own token", () => {
  const store = new TokenStore(scratch());
  assert.notEqual(store.for("node-b"), store.for("node-c"));
});

test("revoking a token issues a new one next time", () => {
  const store = new TokenStore(scratch());
  const before = store.for("node-c");
  store.revoke("node-c");

  assert.notEqual(store.for("node-c"), before);
});

// A moved salt would report every masked value as changed, which is the same
// as reporting nothing.
test("a repository's masking salt survives a restart and is unique", () => {
  const path = scratch();
  const first = new SaltStore(path).for("node-c /srv/api");
  const afterRestart = new SaltStore(path).for("node-c /srv/api");

  assert.equal(afterRestart, first);
  assert.notEqual(new SaltStore(path).for("node-c /srv/other"), first);
  assert.ok(first.length >= 40);
});

test("a remembered id survives a restart and is forgotten when cleared", () => {
  const path = scratch();
  new IdSetStore(path).set("pc-b", true);
  const reread = new IdSetStore(path);
  assert.equal(reread.has("pc-b"), true);
  reread.set("pc-b", false);
  assert.equal(new IdSetStore(path).has("pc-b"), false);
});

test("ids can be dropped by what they start with", () => {
  const path = scratch();
  const store = new IdSetStore(path);
  store.set("pc-a SHA256:x", true);
  store.set("pc-a SHA256:y", true);
  store.set("pc-b SHA256:x", true);
  store.dropPrefix("pc-a ");
  const reread = new IdSetStore(path);
  assert.equal(reread.has("pc-a SHA256:x"), false);
  assert.equal(reread.has("pc-a SHA256:y"), false);
  assert.equal(reread.has("pc-b SHA256:x"), true);
});

test("grants to a PC that is gone, or of something no longer offered, are dropped", () => {
  const path = scratch();
  const store = new GrantStore(path);
  store.set("pc-a", "r-folder", true);
  store.set("pc-a", "r-gone-data", true);
  store.set("pc-gone", "r-folder", true);
  store.prune(new Set(["pc-a", "pc-b"]), new Set(["r-folder"]));
  const reread = new GrantStore(path);
  assert.deepEqual([...reread.for("pc-a")], ["r-folder"]);
  assert.equal(reread.for("pc-gone").size, 0);
});

// What start does now that ~/.claude and ~/.codex are no longer offered (index.ts candidateRepos, then grants.prune):
// their grants go, a PC with only those has none left (so no share is opened for it), and folder grants stay.
test("grants on the old Claude/Codex data roots are dropped at start, folder grants kept", () => {
  const path = scratch();
  const store = new GrantStore(path);
  const folder = wireRepoId("mac", "/Users/u/proj");
  store.set("pc-a", folder, true);
  store.set("pc-a", wireRepoId("mac", "/Users/u/.claude"), true);
  store.set("pc-b", wireRepoId("mac", "/Users/u/.codex"), true);
  store.prune(new Set(["pc-a", "pc-b", "mac"]), new Set([folder]));
  const reread = new GrantStore(path);
  assert.deepEqual([...reread.for("pc-a")], [folder]);
  assert.equal(reread.for("pc-b").size, 0);
});

test("a relay key is sealed by the OS where it can be, and opens only there", () => {
  const raw = Buffer.alloc(32, 7);
  const box = (available: boolean, mask = 0x5a): SecretBox => ({
    isEncryptionAvailable: () => available,
    encryptString: (text) => Buffer.from(Buffer.from(text).map((byte) => byte ^ mask)),
    decryptString: (data) => {
      const text = Buffer.from(data.map((byte) => byte ^ mask)).toString();
      if (!/^[A-Za-z0-9+/=]+$/.test(text)) throw new Error("not ours");
      return text;
    },
  });
  const sealed = sealSecret(raw, box(true));
  assert.match(sealed, /^safe:/);
  assert.ok(!sealed.includes(raw.toString("base64")));
  assert.deepEqual(openSecret(sealed, box(true)), raw);
  assert.equal(openSecret(sealed, box(true, 0x33)), undefined);
  const plain = sealSecret(raw, box(false));
  assert.equal(plain, `plain:${raw.toString("base64")}`);
  assert.deepEqual(openSecret(plain, box(false)), raw);
  assert.equal(openSecret("other", box(true)), undefined);
});

test("a saved or removed bot tells its listeners, a run does not", () => {
  const store = new BotStore(scratch());
  let told = 0;
  store.onChange(() => told++);
  store.set({ id: "b1", name: "bot", slug: "bot", handle: "bot", picture: "pic:01", permit: { chat: "ask", scheduled: "auto" }, nodeId: "n", repoId: "r", folder: "/f", executor: "claude", role: "", fresh: false, jobs: [] });
  store.addRun("b1", { jobId: "j", startedAt: "t", status: "done" });
  store.remove("b1");
  assert.equal(told, 2);
});

// bots.json is written often; a write cut off part way must not read back as no bots at all.
test("a write that fails part way leaves the old file whole", () => {
  const path = scratch();
  const store = new BotStore(path);
  store.set({ id: "b1", name: "bot", slug: "bot", handle: "bot", picture: "pic:01", permit: { chat: "ask", scheduled: "auto" }, nodeId: "n", repoId: "r", folder: "/f", executor: "claude", role: "", fresh: false, jobs: [] });
  mkdirSync(`${path}.tmp`);
  assert.throws(() => store.set({ id: "b2", name: "two", slug: "two", handle: "two", picture: "pic:01", permit: { chat: "ask", scheduled: "auto" }, nodeId: "n", repoId: "r", folder: "/f", executor: "claude", role: "", fresh: false, jobs: [] }));
  assert.deepEqual(new BotStore(path).list().map((bot) => bot.id), ["b1"]);
  store.beat(5);
  assert.equal(new BotStore(path).heartbeat(), 5, "the heartbeat is a file of its own");
  assert.ok(!readFileSync(path, "utf8").includes("heartbeat"));
});

// A virus scanner on Windows holds a just-written file for a moment.
test("a move refused for a moment is tried again; one refused for good leaves the old file", () => {
  const path = scratch();
  const held = () => { throw Object.assign(new Error("held"), { code: "EPERM" }); };
  let refusals = 2;
  writeJson(path, { v: 1 }, (from, to) => (refusals-- > 0 ? held() : renameSync(from, to)));
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { v: 1 });
  assert.throws(() => writeJson(path, { v: 2 }, held), /held/);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { v: 1 });
});

test("a job's given name survives a restart; an empty one removes it", () => {
  const path = scratch();
  new TextMapStore(path).set("pc\nlaunchd:/x.plist", "백업");
  const reread = new TextMapStore(path);
  assert.deepEqual(reread.all(), { "pc\nlaunchd:/x.plist": "백업" });
  assert.equal(reread.get("constructor"), undefined);
  reread.set("pc\nlaunchd:/x.plist", "");
  assert.deepEqual(new TextMapStore(path).all(), {});
});

test("each PC's last job list survives a restart and is replaced by the next", () => {
  const path = scratch();
  const job = { id: "cron:x", source: "cron" as const, label: "x", command: "x", enabled: true };
  new JobCacheStore(path).set("mac", "2026-11-25T01:00:00.000Z", [job]);
  const again = new JobCacheStore(path);
  assert.deepEqual(again.all(), { mac: { at: "2026-11-25T01:00:00.000Z", jobs: [job] } });
  again.set("mac", "2026-11-25T02:00:00.000Z", []);
  assert.deepEqual(new JobCacheStore(path).all(), { mac: { at: "2026-11-25T02:00:00.000Z", jobs: [] } });
});

test("the same job list again is not written within the hour, and PCs no longer configured are dropped", () => {
  const path = scratch();
  const job = { id: "cron:x", source: "cron" as const, label: "x", command: "x", enabled: true };
  const store = new JobCacheStore(path);
  store.set("mac", "2026-11-25T01:00:00.000Z", [job]);
  store.set("pc", "2026-11-25T01:00:00.000Z", []);
  writeFileSync(path, "{}");
  // Unchanged within the hour: no write (the file stays as it was put).
  store.set("mac", "2026-11-25T01:30:00.000Z", [job]);
  assert.equal(readFileSync(path, "utf8"), "{}");
  // An hour on, the same list is written with its new time.
  store.set("mac", "2026-11-25T02:00:00.000Z", [job]);
  assert.equal(new JobCacheStore(path).all().mac?.at, "2026-11-25T02:00:00.000Z");
  // Known ids given: "pc" is not configured any more and goes.
  store.set("mac", "2026-11-25T02:10:00.000Z", [job], ["mac"]);
  assert.deepEqual(Object.keys(new JobCacheStore(path).all()), ["mac"]);
});

test("an old bots.json is upgraded once, backed up byte for byte, and read the same next time", () => {
  const dir = scratchDir("lepons-upgrade-");
  const path = join(dir, "bots.json");
  const original = JSON.stringify({ bots: [{ id: "b1", name: "아침 브리핑", nodeId: "n1", repoId: "r1", folder: "/a", executor: "claude", role: "r", fresh: true, jobs: [] }], runs: { b1: [] } });
  writeFileSync(path, original);
  const first = new BotStore(path).list()[0]!;
  assert.equal(first.slug, "아침-브리핑");
  assert.equal(first.handle, "아침브리핑");
  assert.equal(readFileSync(join(dir, "bots.json.pre-multibot"), "utf8"), original);
  const upgraded = readFileSync(path, "utf8");
  assert.deepEqual(new BotStore(path).list()[0], first);
  assert.equal(readFileSync(path, "utf8"), upgraded, "nothing written the second time");
  assert.equal(readFileSync(join(dir, "bots.json.pre-multibot"), "utf8"), original, "the backup is never overwritten");
});

const OLD_BOTS = JSON.stringify({ bots: [{ id: "b1", name: "리뷰어", nodeId: "n1", repoId: "r1", folder: "/a", executor: "claude", role: "r", fresh: true, jobs: [] }] });

test("a backup left from before is kept as it is while the file is upgraded", () => {
  const dir = scratchDir("lepons-upgrade-");
  const path = join(dir, "bots.json");
  writeFileSync(join(dir, "bots.json.pre-multibot"), "older backup");
  writeFileSync(path, OLD_BOTS);
  new BotStore(path);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).bots[0].handle, "리뷰어");
  assert.equal(readFileSync(join(dir, "bots.json.pre-multibot"), "utf8"), "older backup");
});

test("an upgrade that cannot be written at start keeps Lepons starting, upgraded in memory", () => {
  const dir = scratchDir("lepons-upgrade-");
  const path = join(dir, "bots.json");
  writeFileSync(path, OLD_BOTS);
  mkdirSync(`${path}.tmp`);
  const store = new BotStore(path);
  assert.equal(store.list()[0]!.handle, "리뷰어");
  assert.equal(readFileSync(path, "utf8"), OLD_BOTS);
});

// A directory at the backup path refuses the copy with EPERM on Windows; elsewhere it reads as EEXIST.
test("a backup that cannot be made leaves the original at start, and the first later write tries it again", { skip: process.platform !== "win32" && "the planted directory fails the copy only on Windows" }, () => {
  const dir = scratchDir("lepons-upgrade-");
  const path = join(dir, "bots.json");
  const backup = join(dir, "bots.json.pre-multibot");
  writeFileSync(path, OLD_BOTS);
  mkdirSync(backup);
  const store = new BotStore(path);
  assert.equal(store.list()[0]!.handle, "리뷰어");
  assert.equal(readFileSync(path, "utf8"), OLD_BOTS, "not written over without its backup");
  rmdirSync(backup);
  store.addRun("b1", { jobId: "j", startedAt: "t", status: "done" });
  assert.equal(readFileSync(backup, "utf8"), OLD_BOTS);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).bots[0].handle, "리뷰어");
});

test("a bots.json that is null, a number or has no list of bots opens empty and is left on disk as it was", () => {
  for (const text of ["null", "5", JSON.stringify({ bots: "x" }), JSON.stringify({ bots: { b1: {} } })]) {
    const path = join(scratchDir("lepons-upgrade-"), "bots.json");
    writeFileSync(path, text);
    assert.deepEqual(new BotStore(path).list(), [], text);
    assert.equal(readFileSync(path, "utf8"), text, text);
  }
});

test("a bots.json that cannot be read is copied aside before the first write, even with an upgrade backup there", () => {
  for (const text of ["{ cut off", JSON.stringify({ bots: "x" })]) {
    const dir = scratchDir("lepons-upgrade-");
    const path = join(dir, "bots.json");
    writeFileSync(join(dir, "bots.json.pre-multibot"), "older backup");
    writeFileSync(path, text);
    const store = new BotStore(path);
    assert.equal(readFileSync(path, "utf8"), text, "not written at start");
    store.set({ ...upgradeBots(JSON.parse(OLD_BOTS).bots).bots[0]! });
    assert.equal(readFileSync(`${path}.unreadable`, "utf8"), text, text);
    assert.equal(readFileSync(join(dir, "bots.json.pre-multibot"), "utf8"), "older backup");
  }
});

test("a row in bots.json that is not an object stays in the file, out of list(), while bots are set, read and removed", () => {
  const path = join(scratchDir("lepons-upgrade-"), "bots.json");
  writeFileSync(path, JSON.stringify({ bots: [null, JSON.parse(OLD_BOTS).bots[0]] }));
  const store = new BotStore(path);
  const two = { ...store.get("b1")!, id: "b2", slug: "two", handle: "two" };
  store.set(two);
  store.set({ ...two, name: "둘" });
  assert.equal(store.get("b2")!.name, "둘");
  store.remove("b1");
  assert.deepEqual(store.list().map((bot) => bot.id), ["b2"], "list() hands out object rows only");
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).bots.map((bot: { id: string } | null) => bot?.id ?? null), [null, "b2"], "the file keeps the odd row");
});

test("the feed keeps 200 items a bot, settles once, and drops a removed bot's", () => {
  const feed = new BotFeedStore(join(scratchDir("lepons-feed-"), "bot-feed.json"));
  let told = 0;
  feed.onChange(() => told++);
  for (let i = 0; i < 205; i++) feed.add("b1", { kind: "failed", jobId: "j1", reason: `r${i}` });
  const other = feed.add("b2", { kind: "suggestion", title: "t", why: "w" });
  assert.equal(feed.list().filter((i) => i.botId === "b1").length, 200);
  assert.equal(feed.settle(other.id, "dismiss")?.done?.choice, "dismiss");
  assert.equal(feed.settle(other.id), undefined, "once");
  assert.equal(feed.reopen(other.id, "unreachable")?.failed, "unreachable");
  assert.equal(feed.open().find((i) => i.id === other.id)?.failed, "unreachable", "an answer that could not be typed is open again");
  assert.equal(feed.settle(other.id, "dismiss")?.failed, undefined, "settling clears failed");
  feed.dropBot("b1");
  assert.deepEqual(feed.open(), []);
  assert.ok(told >= 207);
});

test("over a bot's 200 the answered go before the open, and a damaged file's odd rows are left out", () => {
  const path = join(scratchDir("lepons-feed-"), "bot-feed.json");
  const feed = new BotFeedStore(path);
  const open = feed.add("b1", { kind: "missed", jobId: "j1", due: "d" });
  for (let i = 0; i < 199; i++) feed.settle(feed.add("b1", { kind: "failed", jobId: "j1", reason: `r${i}` }).id, "dismiss");
  feed.add("b1", { kind: "failed", jobId: "j1", reason: "new" });
  assert.equal(feed.list().length, 200);
  assert.ok(feed.list().some((i) => i.id === open.id), "the oldest is open: an answered one went instead");
  const good = { id: "f-1", botId: "b1", at: "t", kind: "failed", jobId: "j", reason: "r" };
  writeFileSync(path, JSON.stringify([null, 5, good, { ...good, id: 7 }, { ...good, botId: undefined }, { ...good, kind: "party" }]));
  assert.deepEqual(new BotFeedStore(path).list(), [good]);
});

test("the room keeps the newest 500 items across a reload", () => {
  const path = join(scratchDir("lepons-room-"), "bot-room.json");
  const room = new RoomStore(path);
  let told = 0;
  room.onChange(() => told++);
  for (let i = 0; i < 502; i++) room.add({ kind: "user", text: String(i), mode: "auto", to: [] });
  const items = room.list();
  assert.equal(items.length, 500);
  assert.equal(items[0]!.kind === "user" && items[0]!.text, "2");
  assert.match(items[0]!.id, /^r-[0-9a-f]{8}$/);
  assert.deepEqual(new RoomStore(path).list(), items);
  assert.equal(told, 502);
});

test("a damaged room file does not stop startup and its odd rows are left out", () => {
  const path = join(scratchDir("lepons-room-"), "bot-room.json");
  const good = { id: "r-1", at: 1, kind: "reply", bot: "b1", text: "hi" };
  writeFileSync(path, JSON.stringify([null, 5, good, { ...good, id: 7 }, { ...good, at: "x" }, { ...good, kind: "party" }, { ...good, bot: undefined }]));
  assert.deepEqual(new RoomStore(path).list(), [good]);
  writeFileSync(path, "{not json");
  assert.deepEqual(new RoomStore(path).list(), []);
});

test("a text map drops a folder's keys by prefix, and a file that is null or not an object reads as empty", () => {
  const path = scratch();
  const store = new TextMapStore(path);
  store.set("n::a|claude", "=");
  store.set("n::a::terminal|claude", "=x");
  store.set("n::b|claude", "=y");
  store.dropPrefix("n::a|");
  assert.deepEqual(new TextMapStore(path).all(), { "n::a::terminal|claude": "=x", "n::b|claude": "=y" });
  store.dropPrefix("n::");
  assert.deepEqual(new TextMapStore(path).all(), {});
  for (const body of ["null", "[1]", "7"]) {
    writeFileSync(path, body);
    assert.deepEqual(new TextMapStore(path).all(), {});
  }
});
