import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import { sessionId } from "../phone/server.ts";
import { stepOf, totpAt } from "../phone/totp.ts";
import { machineFor, type MachineReach } from "../machine/machine.ts";
import type { ConnectOptions } from "../ssh/connect.ts";
import { channels, type FeedItem, type NodeConfig, type PhoneSession, type PhoneSettingsView } from "../shared/ipc.ts";
import { create } from "qrcode";
import { approvalRaw, PHONE_ACK_MS, PHONE_GIVE_UP_MS, phoneApproval, QR_OPTIONS, startPhoneHost, type PhoneHostDeps } from "./phone-host.ts";
import { hookHolds } from "./hook-holds.ts";
import { agents } from "../agent/agents.ts";
import type { Bot } from "../agent/bots.ts";
import type { Session } from "../session/state.ts";

const KEY = "pc::repo";
const TOKEN = "ExponentPushToken[abc]";
const session = (mood: PhoneSession["mood"], repoId = "repo"): PhoneSession =>
  ({ key: KEY, nodeId: "pc", repoId, mood }) as PhoneSession;

const until = async (ok: () => boolean) => {
  for (let tries = 0; tries < 500 && !ok(); tries++) await new Promise((done) => setTimeout(done, 10));
};

/** A fake machine: a real temp folder for a local PC, recorded scripts for an SSH one. */
function setup(t: TestContext, options: { kind?: "local" | "ssh"; saved?: object; overrides?: Partial<PhoneHostDeps>; reach?: Partial<MachineReach> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "phone-host-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const root = join(dir, "repo");
  const other = join(dir, "other");
  const outside = join(dir, "outside");
  for (const folder of [root, join(root, "docs"), other, outside]) mkdirSync(folder);
  writeFileSync(join(outside, "secret.md"), "secret");
  if (options.saved) writeFileSync(join(dir, "phone.json"), JSON.stringify(options.saved));

  const repos = [{ id: "repo", label: "repo", path: root }, { id: "other", label: "other", path: other }];
  const node = (options.kind === "ssh"
    ? { id: "pc", kind: "ssh", label: "pc", name: "내 서버", home: "/home/me", destination: "me@pc", useTmux: false, repos }
    : { id: "pc", kind: "local", label: "pc", home: dir, repos }) as unknown as NodeConfig;

  const on = new Map<string, (...args: unknown[]) => void>();
  /** The window's own events (did-finish-load …). */
  const web = new Map<string, () => void>();
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
  const sent: unknown[][] = [];
  const scripts: string[] = [];
  const reach: MachineReach = {
    ensureKeyReady: async () => ({ ok: true }),
    sshOptions: () => ({}) as ConnectOptions,
    runRemote: async (_options, script) => { scripts.push(script); return undefined; },
    runRemoteStatus: async (_options, script) => { scripts.push(script); return undefined; },
    trash: async () => { throw new Error("not used"); },
    probePool: { run: async () => undefined },
    probeCache: new Map(),
    ...options.reach,
  };
  const host = startPhoneHost({
    userData: dir,
    window: { isDestroyed: () => false, webContents: { send: (...args: unknown[]) => void sent.push(args), on: ((event: string, listener: () => void) => void web.set(event, listener)) as never } },
    ipcMain: {
      on: (channel: string, listener: never) => on.set(channel, listener),
      handle: (channel: string, listener: never) => handlers.set(channel, listener),
    } as never,
    safeStorage: { isEncryptionAvailable: () => false, encryptString: (text) => Buffer.from(text), decryptString: (data) => data.toString() },
    nodes: { list: () => [node] },
    sessions: new Map(),
    lastInputAt: new Map(),
    lineSentAt: new Map(),
    screens: new Map(),
    sessionExecutor: new Map(),
    shareOutages: new Map(),
    readTokenStats: async () => { throw new Error("not used"); },
    workflowOf: async () => ({ ok: false, reason: "no_transcript" }),
    accountsOf: async () => [],
    machineOf: (machine) => machineFor(machine, reach),
    stopSessionKey: async () => true,
    bots: { list: () => [], busy: () => undefined, run: async () => {}, pause: () => {}, settleMissed: async () => {}, open: async () => undefined, create: async () => ({ ok: true }), feed: () => [], templates: () => [], memory: async () => undefined, helper: async () => undefined },
    room: { items: () => undefined, send: async () => ({ ok: true }) },
    approvals: { current: () => undefined, reply: () => false, seen: () => false },
    decisions: () => [],
    feedAnswer: async () => ({ ok: true }),
    hooks: { cards: () => [], answer: () => false, answered: () => false },
    ...options.overrides,
  });
  t.after(() => host.stop());
  const snapshot = (list: PhoneSession[]) => on.get(channels.phoneSnapshot)!({}, list);
  const settings = () => JSON.parse(readFileSync(join(dir, "phone.json"), "utf8"));
  const action = (what: string, value?: string) => handlers.get(channels.relayAction)!({}, what, value) as Promise<PhoneSettingsView | string>;
  /** The window's word on the last phone input waiting on the person at the PC (renderer onPhoneInputWait). */
  const reply = (step: "go" | "queued" | "gone") => on.get(channels.phoneInputReply)!({}, sent.findLast(([channel]) => channel === channels.phoneInputWait)![1], step);
  /** The phone's input with nobody typing at the PC: the window says go at once. */
  const typeIn = (key: string, pieces: string[]) => {
    const written = host.deps.write(key, pieces);
    reply("go");
    return written;
  };
  return { host, deps: host.deps, dir, root, other, outside, snapshot, on, web, handlers, sent, scripts, settings, action, reply, typeIn };
}

// ---- what a phone may read ----------------------------------------------

test("a file the last listing did not name is not read, even when it exists", async (t) => {
  const { deps, snapshot, root } = setup(t);
  writeFileSync(join(root, "note.md"), "hello");
  snapshot([session("idle")]);
  assert.equal(await deps.docBytes(KEY, "note.md"), undefined);
  assert.equal(await deps.doc(KEY, "note.md"), undefined);

  assert.deepEqual(await deps.docs(KEY), ["note.md"]);
  assert.equal((await deps.docBytes(KEY, "note.md"))?.toString(), "hello");
  assert.equal(await deps.doc(KEY, "note.md"), "hello");
  writeFileSync(join(root, "later.md"), "not listed yet");
  assert.equal(await deps.docBytes(KEY, "later.md"), undefined);
});

test("no session means no listing, and another session's listing admits nothing here", async (t) => {
  const { deps, snapshot, root } = setup(t);
  writeFileSync(join(root, "note.md"), "hello");
  assert.deepEqual(await deps.docs(KEY), []);
  snapshot([session("idle")]);
  await deps.docs(KEY);
  assert.equal(await deps.docBytes("pc::elsewhere", "note.md"), undefined);
});

test("a path out of the folder is refused, however it is spelled", async (t) => {
  const { deps, snapshot, root } = setup(t);
  writeFileSync(join(root, "note.md"), "hello");
  snapshot([session("idle")]);
  await deps.docs(KEY);
  for (const path of ["../outside/secret.md", "docs/../../outside/secret.md", join(root, "note.md"), "/etc/passwd"]) {
    assert.equal(await deps.docBytes(KEY, path), undefined, path);
  }
});

test("hidden and secret-shaped files are neither listed nor read, even when named", async (t) => {
  const { deps, snapshot, root } = setup(t);
  mkdirSync(join(root, ".git"));
  for (const file of [".env", ".git/config", "id_ed25519", "server.pem", "code.ts"]) writeFileSync(join(root, file), "x");
  snapshot([session("idle")]);
  const names = (await deps.directory(KEY, ""))?.map((entry) => entry.name).sort();
  assert.deepEqual(names, ["code.ts", "docs"]);
  await deps.directory(KEY, ".git");
  for (const path of [".env", ".git/config", "id_ed25519", "server.pem"]) assert.equal(await deps.docBytes(KEY, path), undefined, path);
  assert.equal((await deps.docBytes(KEY, "code.ts"))?.toString(), "x");
  assert.equal((await deps.files(KEY)).includes(".env"), false);
});

test("숨김 폴더 보기 lists and opens dot folders, never the secret ones, and off again closes them", async (t) => {
  const { deps, snapshot, root, handlers } = setup(t);
  for (const dir of [".git", ".local-assets", ".claude"]) mkdirSync(join(root, dir));
  for (const file of [".env", ".git/config", ".local-assets/a.png", ".claude/x.md", "code.ts"]) writeFileSync(join(root, file), "x");
  snapshot([session("idle")]);
  assert.equal((await deps.files(KEY)).includes(".local-assets/a.png"), false);
  const view = await handlers.get(channels.setShowHidden)!({}, true) as PhoneSettingsView;
  assert.equal(view.showHidden, true);
  assert.deepEqual((await deps.directory(KEY, ""))?.map((entry) => entry.name).sort(), [".local-assets", "code.ts", "docs"]);
  assert.deepEqual(await deps.directory(KEY, ".local-assets"), [{ name: "a.png", directory: false }]);
  assert.equal((await deps.docBytes(KEY, ".local-assets/a.png"))?.toString(), "x");
  for (const path of [".env", ".git/config", ".claude/x.md"]) assert.equal(await deps.docBytes(KEY, path), undefined, path);
  assert.deepEqual((await deps.files(KEY)).sort(), [".local-assets/a.png", "code.ts"]);
  assert.deepEqual(await deps.docs(KEY), [".local-assets/a.png"]);
  await handlers.get(channels.setShowHidden)!({}, false);
  assert.equal(await deps.docBytes(KEY, ".local-assets/a.png"), undefined);
  assert.equal((await deps.files(KEY)).includes(".local-assets/a.png"), false);
});

test("a file swapped for a symlink after the listing is not followed", async (t) => {
  const { deps, snapshot, root, outside } = setup(t);
  writeFileSync(join(root, "note.md"), "hello");
  snapshot([session("idle")]);
  await deps.docs(KEY);
  rmSync(join(root, "note.md"));
  try {
    symlinkSync(join(outside, "secret.md"), join(root, "note.md"), "file");
  } catch {
    t.skip("no symlink privilege on this machine");
    return;
  }
  assert.equal(await deps.docBytes(KEY, "note.md"), undefined);
  assert.equal(await deps.doc(KEY, "note.md"), undefined);
});

test("a folder swapped for a link after the listing is not walked through", async (t) => {
  const { deps, snapshot, root, outside } = setup(t);
  writeFileSync(join(root, "docs", "secret.md"), "listed");
  snapshot([session("idle")]);
  assert.deepEqual(await deps.docs(KEY), ["docs/secret.md"]);
  renameSync(join(root, "docs"), join(root, "docs-moved"));
  // A junction needs no privilege on Windows, and lstat calls it a link all the same.
  symlinkSync(outside, join(root, "docs"), "junction");
  assert.equal(await deps.docBytes(KEY, "docs/secret.md"), undefined);
});

test("a directory or a removed file reads as nothing, and past 20 MB is refused", async (t) => {
  const { deps, snapshot, root } = setup(t);
  writeFileSync(join(root, "big.png"), "");
  writeFileSync(join(root, "gone.png"), "x");
  mkdirSync(join(root, "dir.png"));
  snapshot([session("idle")]);
  const entries = await deps.directory(KEY, "");
  assert.ok(entries?.some((entry) => entry.name === "big.png"));
  truncateSync(join(root, "big.png"), 20 * 1024 * 1024 + 1);
  rmSync(join(root, "gone.png"));
  assert.equal(await deps.docBytes(KEY, "big.png"), undefined);
  assert.equal(await deps.docBytes(KEY, "gone.png"), undefined);
  assert.equal(await deps.docBytes(KEY, "dir.png"), undefined);
});

test("doc() gives Markdown text only; docBytes() gives the rest of what was listed", async (t) => {
  const { deps, snapshot, root } = setup(t);
  writeFileSync(join(root, "shot.png"), "png");
  writeFileSync(join(root, "code.ts"), "ts");
  snapshot([session("idle")]);
  assert.deepEqual(await deps.docs(KEY), ["shot.png"]);
  assert.equal(await deps.doc(KEY, "shot.png"), undefined);
  assert.equal((await deps.docBytes(KEY, "shot.png"))?.toString(), "png");
  assert.equal(await deps.docBytes(KEY, "code.ts"), undefined);

  await deps.directory(KEY, "");
  assert.equal((await deps.docBytes(KEY, "code.ts"))?.toString(), "ts");
  assert.equal(await deps.doc(KEY, "code.ts"), undefined);
});

test("a session moved to another folder keeps nothing of the old listing", async (t) => {
  const { deps, snapshot, root, other } = setup(t);
  writeFileSync(join(root, "code.ts"), "old");
  // The same name there: only the allow-list tells them apart.
  writeFileSync(join(other, "code.ts"), "never listed");
  writeFileSync(join(other, "new.md"), "new");
  mkdirSync(join(other, "sub"));
  for (const listAgain of [() => deps.docs(KEY), () => deps.directory(KEY, "sub")]) {
    snapshot([session("idle")]);
    await deps.directory(KEY, "");
    assert.equal((await deps.docBytes(KEY, "code.ts"))?.toString(), "old");
    snapshot([session("idle", "other")]);
    await listAgain();
    assert.equal(await deps.docBytes(KEY, "code.ts"), undefined);
  }
});

test("an SSH listing's unsafe names are dropped, and a read checks every path part for links", async (t) => {
  const scripts: string[] = [];
  const listing = ["./docs/it's.md", "../secret.md", "/etc/passwd.md", "./evil\n/etc/shadow.md"].join("\0");
  let reply: { code: number; output: string } | undefined = { code: 0, output: "aGVs\nbG8=\n" };
  const { deps, snapshot, root } = setup(t, {
    kind: "ssh",
    reach: {
      runRemote: async () => listing,
      runRemoteStatus: async (_options, script) => { scripts.push(script); return reply; },
    },
  });
  snapshot([session("idle")]);
  assert.deepEqual(await deps.docs(KEY), ["docs/it's.md"]);
  assert.equal(await deps.docBytes(KEY, "../secret.md"), undefined);
  assert.equal(scripts.length, 0);

  assert.equal((await deps.docBytes(KEY, "docs/it's.md"))?.toString(), "hello");
  const script = scripts[0]!;
  const base = root.replace(/\/+$/, "");
  assert.ok(script.includes(`[ ! -L '${base}/docs' ]`), script);
  assert.ok(script.includes(`[ ! -L '${base}/docs/it'\\''s.md' ]`), script);
  assert.ok(script.includes(`[ -f '${base}/docs/it'\\''s.md' ]`), script);
  assert.ok(script.includes(`-le ${20 * 1024 * 1024} ]`), script);
  assert.ok(script.indexOf("[ ! -L") < script.indexOf("base64"), script);

  reply = { code: 1, output: "" };
  assert.equal(await deps.docBytes(KEY, "docs/it's.md"), undefined);
  reply = undefined;
  assert.equal(await deps.docBytes(KEY, "docs/it's.md"), undefined);
});

test("an SSH PC whose key is not ready lists nothing and is not asked", async (t) => {
  const { deps, snapshot, scripts } = setup(t, { kind: "ssh", reach: { ensureKeyReady: async () => ({ ok: false, reason: "locked" }) } });
  snapshot([session("idle")]);
  assert.deepEqual(await deps.docs(KEY), []);
  assert.equal(await deps.directory(KEY, ""), undefined);
  assert.deepEqual(scripts, []);
});

// ---- typing -------------------------------------------------------------

test("a plain terminal is never an agent, and a session not ready takes no typing", async (t) => {
  const typed: string[] = [];
  const open = (kind: string) => ({ state: { kind }, write: (text: string) => typed.push(text) });
  const { deps, sent, dir, reply } = setup(t, {
    overrides: {
      sessions: new Map([["pc::ready", open("ready")], ["pc::down", open("connecting")], ["pc::repo::bot:tidy", open("ready")]]) as never,
      sessionExecutor: new Map([["pc::ready", "claude"], ["pc::ready::terminal", "claude"]]) as never,
    },
  });
  assert.equal(deps.isAgent("pc::ready"), true);
  assert.equal(deps.isAgent("pc::ready::terminal"), false);
  assert.equal(deps.isAgent("pc::unknown"), false);
  assert.equal(deps.write("pc::down", ["hi"]), false);
  assert.equal(deps.write("pc::none", ["hi"]), false);
  assert.deepEqual(typed, []);
  // The window types it, beside the screen it reads: never over the person typing at the PC, nor onto a question
  // come up since. Main never writes a person's session itself; it logs and tells once the window says it typed.
  const toldNow = () => sent.filter(([channel, key]) => channel === channels.phoneInput && key === "pc::ready").length;
  const written = deps.write("pc::ready", ["hi", "\r"]);
  assert.ok(sent.some(([channel, , key, pieces]) => channel === channels.phoneInputWait && key === "pc::ready" && JSON.stringify(pieces) === '["hi","\\r"]'));
  assert.equal(toldNow(), 0);
  reply("go");
  assert.equal(await written, true);
  assert.equal(toldNow(), 1, "told on the desktop once typed");
  // Kept past the window's wait: the phone hears so at once, and it is typed as they stop.
  const kept = deps.write("pc::ready", ["later"]);
  reply("queued");
  assert.deepEqual(await kept, { queued: sent.findLast(([channel]) => channel === channels.phoneInputWait)![1] });
  assert.equal(toldNow(), 1);
  reply("go");
  assert.equal(toldNow(), 2);
  // Its session closed for good before the wait was over: the phone hears it was not typed (409 "closed").
  const dropped = deps.write("pc::ready", ["never"]);
  reply("gone");
  assert.equal(await dropped, false);
  assert.equal(toldNow(), 2);
  assert.deepEqual(typed, [], "a person's session is typed into by the window only");
  // A bot's session keeps its own rules: typed by main at once.
  assert.equal(deps.write("pc::repo::bot:tidy", ["bot"]), true);
  assert.deepEqual(typed, ["bot"]);
  const audit = join(dir, "phone-audit.log");
  await until(() => existsSync(audit) && readFileSync(audit, "utf8").split("\n").length > 3);
  // When, where, how many bytes; never the text.
  assert.match(readFileSync(audit, "utf8"), /pc::ready\t3\n/);
});

test("the phone hears within PHONE_ACK_MS that its line is kept, the same line sent again follows the first, and one dropped later is named on its session", async (t) => {
  const { deps, sent, on, snapshot } = setup(t, {
    overrides: { sessions: new Map([[KEY, { state: { kind: "ready" }, write: () => {} }]]) as never, sessionExecutor: new Map([[KEY, "claude"]]) as never },
  });
  snapshot([session("working")]);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const waits = () => sent.filter(([channel]) => channel === channels.phoneInputWait);
  const toldNow = () => sent.filter(([channel]) => channel === channels.phoneInput).length;
  const answer = (id: unknown, step: "go" | "queued" | "gone") => on.get(channels.phoneInputReply)!({}, id, step);
  const kept = deps.write(KEY, ["later", "\r"]);
  const id = waits().at(-1)![1];
  t.mock.timers.tick(PHONE_ACK_MS);
  assert.deepEqual(await kept, { queued: id }, "the window said nothing yet (busy, throttled, or it threw): main answers for it");
  // The phone lost that answer and sent it again: not a second line, and it follows the first one's fate.
  assert.deepEqual(await deps.write(KEY, ["later", "\r"]), { queued: id });
  assert.equal(waits().length, 1);
  answer(id, "queued");
  answer(id, "go");
  assert.equal(toldNow(), 1, "typed later: told on the desktop as ever");
  assert.equal(deps.sessions().find((one) => one.key === KEY)?.dropped, undefined, "typed, not dropped");
  const never = deps.write(KEY, ["never", "\r"]);
  const dropped = waits().at(-1)![1];
  t.mock.timers.tick(PHONE_ACK_MS);
  assert.deepEqual(await never, { queued: dropped });
  answer(dropped, "gone");
  assert.equal(toldNow(), 1);
  assert.deepEqual(deps.sessions().find((one) => one.key === KEY)?.dropped, [dropped], "the phone learns its kept line was dropped, and gives the words back");
  // A text the phone heard no answer for and sends again with its mark: typed once, kept or typed already.
  const marked = deps.write(KEY, ["once", "\r"], "m1");
  const once = waits().at(-1)![1];
  assert.deepEqual(await deps.write(KEY, ["once", "\r"], "m1"), { queued: once }, "still kept: it follows the first");
  answer(once, "go");
  assert.equal(await marked, true);
  assert.equal(deps.write(KEY, ["once", "\r"], "m1"), true, "typed already: answered as typed, nothing typed again");
  assert.equal(waits().length, 3);
  assert.equal(toldNow(), 2);
  // Dropped before the phone was told it is kept: the phone hears it in the answer itself, as ever.
  const quick = deps.write(KEY, ["quick", "\r"]);
  answer(waits().at(-1)![1], "gone");
  assert.equal(await quick, false);
  assert.deepEqual(deps.sessions().find((one) => one.key === KEY)?.dropped, [dropped]);
});

test("keys are never joined, however alike: a menu's down, down, enter goes in whole", async (t) => {
  const { deps, sent, snapshot } = setup(t, {
    overrides: { sessions: new Map([[KEY, { state: { kind: "ready" }, write: () => {} }]]) as never, sessionExecutor: new Map([[KEY, "claude"]]) as never },
  });
  snapshot([session("waiting")]);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const press of [["\x1b[B"], ["\x1b[B"], ["\r"]]) {
    const written = deps.write(KEY, press);
    t.mock.timers.tick(PHONE_ACK_MS);
    await written;
  }
  assert.deepEqual(sent.filter(([channel]) => channel === channels.phoneInputWait).map(([, , , pieces]) => JSON.stringify(pieces)), ['["\\u001b[B"]', '["\\u001b[B"]', '["\\r"]']);
});

test("a window that loads again drops the lines it held, said to the phone; nothing stale swallows a later send", async (t) => {
  const { deps, sent, on, web, snapshot } = setup(t, {
    overrides: { sessions: new Map([[KEY, { state: { kind: "ready" }, write: () => {} }]]) as never, sessionExecutor: new Map([[KEY, "claude"]]) as never },
  });
  snapshot([session("working")]);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const waits = () => sent.filter(([channel]) => channel === channels.phoneInputWait);
  const kept = deps.write(KEY, ["계속", "\r"]);
  const lost = waits().at(-1)![1];
  t.mock.timers.tick(PHONE_ACK_MS);
  assert.deepEqual(await kept, { queued: lost });
  web.get("did-finish-load")!();
  assert.deepEqual(deps.sessions().find((one) => one.key === KEY)?.dropped, [lost], "the phone gives the words back");
  const again = deps.write(KEY, ["계속", "\r"]);
  assert.equal(waits().length, 2, "a new line, not the dead one's twin");
  on.get(channels.phoneInputReply)!({}, waits().at(-1)![1], "go");
  assert.equal(await again, true);
  // A line the window never answers for (it failed without loading again): dropped all the same, past the window's own end.
  const silent = deps.write(KEY, ["조용히", "\r"]);
  const id = waits().at(-1)![1];
  t.mock.timers.tick(PHONE_ACK_MS);
  await silent;
  t.mock.timers.tick(PHONE_GIVE_UP_MS);
  assert.deepEqual(deps.sessions().find((one) => one.key === KEY)?.dropped, [lost, id]);
  assert.ok(sent.some(([channel, requestId]) => channel === channels.phoneInputCancel && requestId === id), "the window is told to drop it too: never typed after the phone got its words back");
  on.get(channels.phoneInputReply)!({}, id, "go");
  assert.equal(sent.filter(([channel]) => channel === channels.phoneInput).length, 1, "a late go from the window is not told as typed");
});

test("a phone line or Enter into a bot's session counts as a whole line; Esc, arrows or a digit leave the PC's draft a keystroke", (t) => {
  const key = "pc::repo::bot:tidy";
  const lastInputAt = new Map<string, number>([[key, 1]]);
  const lineSentAt = new Map<string, number>();
  const { deps } = setup(t, { overrides: { lastInputAt, lineSentAt, sessions: new Map([[key, { state: { kind: "ready" }, write: () => {} }]]) as never } });
  /** The bot scheduler's word: a whole line went in last, so a message may follow in seconds. */
  const lineLast = () => (lineSentAt.get(key) ?? -Infinity) >= lastInputAt.get(key)!;
  for (const press of [["\x1b"], ["\x1b[A"], ["1"]]) {
    assert.equal(deps.write(key, press), true);
    assert.equal(lineLast(), false, JSON.stringify(press));
  }
  assert.equal(deps.write(key, ["hi", "\r"]), true);
  assert.equal(lineLast(), true, "text and its Enter");
  lastInputAt.set(key, lastInputAt.get(key)! + 1);
  assert.equal(deps.write(key, ["\r"]), true);
  assert.equal(lineLast(), true, "a bare Enter sends whatever was there");
});

// ---- closing from the phone ----------------------------------------------

test("a session closed from the phone is let go of by the window, said 'here' when its PC was not told", async (t) => {
  const stops: Array<[string, string, boolean]> = [];
  const { deps, sent, snapshot } = setup(t, {
    overrides: { stopSessionKey: async (nodeId, key, anyway) => (stops.push([nodeId, key, anyway]), key !== "pc::repo") },
  });
  snapshot([{ ...session("failed"), key: "pc::repo", nodeId: "pc", repoId: "repo" }, { ...session("done"), key: "pc::other", nodeId: "pc", repoId: "other" }]);
  assert.equal(await deps.closeSession("pc::repo"), "here");
  assert.equal(await deps.closeSession("pc::other"), "stopped");
  assert.deepEqual(stops, [["pc", "pc::repo", true], ["pc", "pc::other", true]]);
  assert.deepEqual(sent.filter(([channel]) => channel === channels.phoneForgot).map(([, key]) => key), ["pc::repo", "pc::other"]);
});

test("a worktree folder names its original to the phone", (t) => {
  const repos = [{ id: "repo", label: "repo", path: "/r" }, { id: "wt", label: "작업 1", path: "/w", worktree: { of: "repo", branch: "lepons/1", base: "main" } }];
  const node = { id: "pc", kind: "local", label: "pc", home: "/", repos } as unknown as NodeConfig;
  const { deps } = setup(t, { overrides: { nodes: { list: () => [node] } } });
  assert.deepEqual(deps.folders().map((one) => one.worktreeOf), [undefined, "repo"]);
});

test("the Authenticator check stops listening after five wrong codes in a row", async (t) => {
  const { host, handlers } = setup(t, { saved: { allowed: false } });
  await handlers.get(channels.setPhonePassword)!({}, "long enough now");
  const { secret } = await handlers.get(channels.phoneTotp)!({}, false) as { secret: string };
  const step = stepOf(Date.now());
  assert.equal(await handlers.get(channels.phoneTotpCheck)!({}, totpAt(secret, step)), true);
  assert.equal(host.twoFactor.check(totpAt(secret, step)), true);
  for (let i = 0; i < 5; i++) assert.equal(host.twoFactor.check("000000"), false);
  assert.equal(host.twoFactor.check(totpAt(secret, step + 1)), false, "even the right code waits out the lock");
});

// ---- what the phone reads off a session ----------------------------------

test("a session says which AI it runs; a plain terminal says nothing", (t) => {
  const executors = new Map([["pc::a", "claude"], ["pc::b", "codex"], ["pc::a::terminal", "claude"], ["pc::c", "shell"]]) as never;
  const { deps, snapshot } = setup(t, { overrides: { sessionExecutor: executors } });
  snapshot(["pc::a", "pc::b", "pc::a::terminal", "pc::c", "pc::unknown"].map((key) => ({ ...session("done"), key })));
  assert.deepEqual(deps.sessions().map((one) => one.agentName), ["Claude Code", "Codex", undefined, undefined, undefined]);
});

test("an unchanged record is neither read nor parsed again; a moved one, or one with no stamp, is", async (t) => {
  let stamp: string | undefined = "one";
  let reads = 0;
  const { deps, snapshot } = setup(t, {
    overrides: {
      sessionExecutor: new Map([[KEY, "claude"]]) as never,
      machineOf: () => ({ recordStamp: async () => stamp }) as never,
      workflowOf: async () => {
        reads++;
        return { ok: true, workflow: { events: [] } };
      },
    },
  });
  snapshot([session("working")]);
  await deps.workflow(KEY);
  const kept = await deps.workflow(KEY);
  assert.equal(reads, 1);
  assert.ok(kept.ok);
  stamp = "two";
  await deps.workflow(KEY);
  await deps.workflow(KEY);
  assert.equal(reads, 2);
  stamp = undefined;
  await deps.workflow(KEY);
  await deps.workflow(KEY);
  assert.equal(reads, 4);
});

test("the word that the main AI is free does not hold while it connects, nor just after it was told something", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
  const tail = JSON.stringify({ type: "assistant", timestamp: "2026-11-04T01:00:00Z", message: { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] } });
  const live = { state: { kind: "ready" }, write() {} };
  let asked = 0;
  let gate: Promise<void> | undefined;
  const { host, deps, snapshot, handlers, typeIn } = setup(t, {
    saved: { allowed: false },
    overrides: {
      sessions: new Map([[KEY, live]]) as never,
      sessionExecutor: new Map([[KEY, "claude"]]) as never,
      machineOf: () => ({ recordTail: async () => { asked++; await gate; return { tail, now: 0 }; } }) as never,
    },
  });
  const settled = async (before: number) => {
    await until(() => asked > before);
    await new Promise((done) => setImmediate(done));
  };
  const free = () => deps.sessions().find((one) => one.key === KEY)?.mainFree;
  snapshot([session("working")]);
  await handlers.get(channels.setPhonePassword)!({}, "long enough now");
  const { secret } = await handlers.get(channels.phoneTotp)!({}, false) as { secret: string };
  const login = await host.api.call({ method: "POST", path: "/api/login", body: { password: "long enough now", code: totpAt(secret, stepOf(Date.now())) } });
  const opened = host.api.watch(login.token, null, { send() {}, end() {} })!;
  t.after(() => opened.stop());

  let before = asked;
  t.mock.timers.tick(10_000);
  await settled(before);
  assert.equal(free(), true);

  // A session reconnecting reads "working" (status.ts), and POST /api/input answers 409 until it is ready.
  live.state = { kind: "connecting" };
  assert.equal(free(), undefined, "connecting: nothing can be told to it");
  live.state = { kind: "ready" };
  assert.equal(free(), true);

  // A read under way when the phone's text goes in still shows the last turn's end.
  let open = () => {};
  gate = new Promise((done) => { open = done; });
  before = asked;
  t.mock.timers.tick(10_000);
  await until(() => asked > before);
  typeIn(KEY, ["next"]);
  open();
  await new Promise((done) => setImmediate(done));
  gate = undefined;
  assert.equal(free(), undefined, "told during a read");

  // So does a read just after: the record has not got the prompt yet.
  t.mock.timers.tick(9_500);
  typeIn(KEY, ["next"]);
  before = asked;
  t.mock.timers.tick(500);
  await settled(before);
  assert.equal(free(), undefined, "told just before a read");

  // Later, what the record says stands: a key press writes no prompt there.
  before = asked;
  t.mock.timers.tick(10_000);
  await settled(before);
  assert.equal(free(), true);
});

test("a working session with only background work left says its main AI is free, while a phone looks", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
  const over = JSON.stringify({ type: "assistant", timestamp: "2026-11-04T01:00:00Z", message: { stop_reason: "end_turn", content: [{ type: "text", text: "done" }] } });
  const running = JSON.stringify({ type: "assistant", timestamp: "2026-11-04T01:00:00Z", message: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t" }] } });
  let tail = over;
  let asked = 0;
  const typed: string[] = [];
  const { host, deps, snapshot, handlers, typeIn } = setup(t, {
    saved: { allowed: false },
    overrides: {
      sessions: new Map([[KEY, { state: { kind: "ready" }, write: (text: string) => typed.push(text) }]]) as never,
      sessionExecutor: new Map([[KEY, "claude"]]) as never,
      machineOf: () => ({ recordTail: async () => { asked++; return { tail, now: 0 }; } }) as never,
    },
  });
  const pass = async () => {
    const before = asked;
    t.mock.timers.tick(10_000);
    await until(() => asked > before);
    await new Promise((done) => setImmediate(done));
  };
  const free = () => deps.sessions().find((one) => one.key === KEY)?.mainFree;
  snapshot([session("working")]);
  t.mock.timers.tick(10_000);
  await new Promise((done) => setImmediate(done));
  assert.equal(asked, 0, "nobody looking: no reads");

  await handlers.get(channels.setPhonePassword)!({}, "long enough now");
  const { secret } = await handlers.get(channels.phoneTotp)!({}, false) as { secret: string };
  const login = await host.api.call({ method: "POST", path: "/api/login", body: { password: "long enough now", code: totpAt(secret, stepOf(Date.now())) } });
  const events: Array<[string, unknown]> = [];
  const opened = host.api.watch(login.token, null, { send: (name, data) => void events.push([name, data]), end() {} })!;
  t.after(() => opened.stop());

  await pass();
  assert.equal(free(), true);
  assert.equal(events.length, 1, "the phone hears of it");

  typeIn(KEY, ["next"]);
  assert.equal(free(), undefined, "told something, it is on it");
  assert.equal(events.length, 2);

  tail = running;
  await pass();
  assert.equal(free(), undefined);

  tail = over;
  await pass();
  assert.equal(free(), true);
  snapshot([session("done")]);
  assert.equal(free(), undefined, "the word is for a working session only");
  snapshot([session("working")]);
  assert.equal(free(), undefined, "and is read again when work comes back");
});

test("a question set is read from the record while Claude's question shows, with no tab line needed, and the window types it", async (t) => {
  let reads = 0;
  const jsonl = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_1", name: "AskUserQuestion", input: { questions: [
    { header: "A", question: "Which apple?", options: [{ label: "x" }, { label: "y" }] }, { header: "B", question: "Which bean?", options: [{ label: "z" }, { label: "w" }] }] } }] } });
  const { deps, snapshot, on, sent } = setup(t, { overrides: {
    sessionExecutor: new Map([[KEY, "claude"]]),
    sessions: new Map([[KEY, { state: { kind: "ready" } }]]) as never,
    machineOf: () => ({ askHooks: async () => [], record: async () => (reads++, jsonl) }) as never,
  } });
  const asking = (question: string, id = "aa", askUser = true): PhoneSession =>
    ({ ...session("waiting"), ...(askUser ? { askUser: true as const } : {}), ask: { id, question, options: [{ n: 1, label: "x" }] } });
  const form = () => deps.sessions()[0]?.ask?.form;
  snapshot([asking("Which apple?", "aa", false)]);
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(reads, 0, "another menu (a permission prompt, the plan) is not read for");
  snapshot([asking("Which apple?")]);
  await until(() => form() !== undefined);
  assert.equal(form()?.id, "toolu_1");
  snapshot([asking("Which bean?", "bb")]);
  assert.equal(form()?.id, "toolu_1", "the next question of the same set");
  assert.equal(reads, 1, "read once per set");

  // The window types it and says how it went; a set no longer on screen, or answers that do not fit it, are refused here.
  const typing = deps.answer(KEY, "toolu_1", [{ picks: [1] }, { text: "beans" }]);
  const [channel, requestId, key, typed] = sent.at(-1)!;
  assert.deepEqual([channel, key, (typed as { id: string }).id], [channels.phoneAnswer, KEY, "toolu_1"]);
  on.get(channels.phoneAnswerReply)!({}, requestId, { ok: true });
  assert.deepEqual(await typing, { ok: true });
  assert.equal(await deps.answer(KEY, "toolu_0", [{ picks: [1] }, { picks: [0] }]), "stale");
  assert.equal(await deps.answer(KEY, "toolu_1", [{ picks: [1] }]), "bad");

  snapshot([asking("Which colour?", "cc")]);
  await until(() => reads === 2);
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(form(), undefined, "a record whose set is not the one on screen drives nothing");
  snapshot([session("working")]);
  assert.equal(await deps.answer(KEY, "toolu_1", [{ picks: [1] }, { picks: [0] }]), "stale", "the menu went: so did its form");
});

test("a question set Claude's hook saved for this folder comes first, and its file goes when the menu does", async (t) => {
  let records = 0;
  const dropped: string[] = [];
  const questions = [{ header: "A", question: "Which apple?", options: [{ label: "x" }, { label: "y" }] }];
  const { deps, snapshot, root, sent } = setup(t, { overrides: {
    sessionExecutor: new Map([[KEY, "claude"]]),
    machineOf: () => ({
      windows: false,
      askHooks: async () => [
        { name: "2-1.json", text: JSON.stringify({ cwd: "/elsewhere", tool_name: "AskUserQuestion", tool_use_id: "toolu_far", tool_input: { questions } }) },
        { name: "1-1.json", text: JSON.stringify({ cwd: root, tool_name: "AskUserQuestion", tool_use_id: "toolu_hook", tool_input: { questions } }) },
      ],
      dropAskHook: async (name: string) => void dropped.push(name),
      record: async () => (records++, ""),
    }) as never,
  } });
  const form = () => deps.sessions()[0]?.ask?.form;
  snapshot([{ ...session("waiting"), askUser: true, ask: { id: "aa", question: "Which apple?", options: [{ n: 1, label: "x" }] } }]);
  await until(() => form() !== undefined);
  assert.equal(form()?.id, "toolu_hook", "the one asked in this session's folder");
  assert.equal(records, 0, "the record is not read");
  const told = () => sent.filter(([channel]) => channel === channels.askForm).map(([, key, form]) => [key, (form as { id: string } | undefined)?.id]);
  assert.deepEqual(told(), [[KEY, "toolu_hook"]], "the window is told it too: the chat's card shows what a short pane hides");
  snapshot([session("working")]);
  assert.deepEqual(dropped, ["1-1.json"]);
  assert.deepEqual(told(), [[KEY, "toolu_hook"], [KEY, undefined]], "and when it goes");

  // Its session closed while the question showed: the set goes as well, not kept for a session opened again under that key.
  snapshot([{ ...session("waiting"), askUser: true, ask: { id: "aa", question: "Which apple?", options: [{ n: 1, label: "x" }] } }]);
  await until(() => form() !== undefined);
  snapshot([]);
  assert.deepEqual(dropped, ["1-1.json", "1-1.json"]);
  assert.deepEqual(told().slice(2), [[KEY, "toolu_hook"], [KEY, undefined]], "the window lets go of it too");
});

// ---- pushes -------------------------------------------------------------

const fakeFetch = (t: TestContext, reply: unknown = { data: { status: "ok", id: "ticket" } }) => {
  const bodies: Array<Record<string, unknown>> = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify(reply));
  });
  return bodies;
};
const pairedWithPush = { allowed: true, relay: { phone: { key: "a2V5", label: "폰", pushToken: TOKEN } } };

test("looking at the same question in a split pane does not ring again for 20 minutes", async (t) => {
  const bodies = fakeFetch(t);
  let now = 1;
  t.mock.method(Date, "now", () => now);
  const { snapshot } = setup(t, { saved: pairedWithPush });
  const waiting: PhoneSession = { ...session("waiting"), folder: "lepons", asks: "approve",
    ask: { id: "first", question: "Run this?", options: [{ n: 1, label: "Yes", keys: ["down", "enter"] }] },
  };
  snapshot([waiting]);
  await new Promise((done) => setImmediate(done));
  now += 20 * 60_000 - 1;
  snapshot([{ ...waiting, mood: "done", pane: { n: 2, tab: 0, shown: true } }]);
  const repainted: PhoneSession = { ...waiting, auto: { at: now + 60_000, n: 1, option: "Yes" },
    ask: { id: "repaint", question: "Run this?", options: [{ n: 1, label: "Yes", keys: ["enter"] }] },
  };
  snapshot([repainted]);
  assert.equal(bodies.length, 1);
  now++;
  snapshot([{ ...repainted, mood: "done" }]);
  snapshot([repainted]);
  assert.equal(bodies.length, 2, "the same alert can ring again after 20 minutes");
});

test("a changed question or a different session rings within 20 minutes, without grouping an unchanged question", async (t) => {
  const bodies = fakeFetch(t);
  let now = 1;
  t.mock.method(Date, "now", () => now);
  const { snapshot } = setup(t, { saved: pairedWithPush });
  const waiting: PhoneSession = { ...session("waiting"), folder: "lepons", asks: "approve",
    ask: { id: "first", question: "Run this?", options: [{ n: 1, label: "Yes", detail: "Run command A" }] },
  };
  snapshot([waiting]);
  await new Promise((done) => setImmediate(done));
  now += 60_000;
  const changed = { ...waiting, ask: { ...waiting.ask!, options: [{ n: 1, label: "Yes", detail: "Run command B" }] } };
  snapshot([changed]);
  assert.equal(bodies.length, 2, "a new command can ask without leaving waiting");
  await new Promise((done) => setImmediate(done));
  now += 60_000;
  const other = { ...waiting, key: "pc::other", repoId: "other" };
  snapshot([changed, other]);
  assert.equal(bodies.length, 3);
  assert.deepEqual(bodies[2]!.data, { session: sessionId(other.key) });
  await new Promise((done) => setImmediate(done));
  now += 60_000;
  snapshot([waiting, other]);
  assert.equal(bodies.length, 4, "switching back after a real change is also a change");
  assert.deepEqual(bodies[3]!.data, { session: sessionId(waiting.key) });
});

test("a partial menu redraw does not send the question again, even when another session rings", async (t) => {
  const bodies = fakeFetch(t);
  let now = 1;
  t.mock.method(Date, "now", () => now);
  const { snapshot } = setup(t, { saved: pairedWithPush });
  const waiting: PhoneSession = { ...session("waiting"), folder: "lepons", asks: "approve",
    ask: { id: "first", question: "Run this?", options: [{ n: 1, label: "Yes" }] },
  };
  snapshot([waiting]);
  await new Promise((done) => setImmediate(done));
  now += 60_000;
  const redraw = { ...waiting, ask: undefined, asks: undefined, preview: "Run this?" };
  snapshot([redraw]);
  assert.equal(bodies.length, 1, "the unparsed frame is not a new question");
  const other = { ...redraw, key: "pc::other", repoId: "other" };
  snapshot([redraw, other]);
  assert.equal(bodies.length, 2, "another session can ring without a parsed menu");
  assert.deepEqual(bodies[1]!.data, { session: sessionId(other.key) });
  await new Promise((done) => setImmediate(done));
  now += 60_000;
  snapshot([{ ...waiting, ask: { ...waiting.ask!, id: "changed", question: "Run a different command?" } }, other]);
  assert.equal(bodies.length, 3, "the next parsed question can ring");
  assert.deepEqual(bodies[2]!.data, { session: sessionId(waiting.key) });
});

test("an in-flight duplicate is held and a rejected push can ring on the next transition", async (t) => {
  const replies: Array<(response: Response) => void> = [];
  t.mock.method(globalThis, "fetch", () => new Promise<Response>((resolve) => replies.push(resolve)));
  const { snapshot } = setup(t, { saved: pairedWithPush });
  const fail = () => {
    snapshot([{ ...session("working"), folder: "lepons" }]);
    snapshot([{ ...session("failed"), folder: "lepons" }]);
  };
  fail();
  fail();
  assert.equal(replies.length, 1);
  replies[0]!(new Response(JSON.stringify({ data: { status: "error" } })));
  await new Promise((done) => setImmediate(done));
  fail();
  assert.equal(replies.length, 2);
  replies[1]!(new Response(JSON.stringify({ data: { status: "ok", id: "ticket" } })));
  await new Promise((done) => setImmediate(done));
  fail();
  assert.equal(replies.length, 2, "only a successful ticket starts the 20 minutes");
});

test("a session turning to waiting pushes its folder's name, a named PC and why, never the folder's path", async (t) => {
  const bodies = fakeFetch(t);
  // With the PC's relay key: the push names the PC by its key's first bytes, for a phone paired with several.
  const pcKey = `plain:${Buffer.alloc(32, 7).toString("base64")}`;
  const { snapshot, root } = setup(t, { kind: "ssh", saved: { ...pairedWithPush, relay: { ...pairedWithPush.relay, pcKey } } });
  const named = (mood: PhoneSession["mood"], extra: Partial<PhoneSession> = {}) => ({ ...session(mood), folder: "lepons", ...extra });
  snapshot([named("working")]);
  assert.equal(bodies.length, 0);
  snapshot([named("waiting", { asks: "approve" })]);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0]!.to, TOKEN);
  const { pc, ...data } = bodies[0]!.data as Record<string, unknown>;
  assert.deepEqual(data, { session: sessionId(KEY) });
  assert.match(String(pc), /^[0-9a-f]{16}$/);
  assert.match(String(bodies[0]!.title), /^lepons · .*내 서버$/);
  assert.equal(bodies[0]!.body, "실행하거나 고쳐도 될지 묻고 있어요");
  assert.ok(!JSON.stringify(bodies[0]).includes(root.replaceAll("\\", "\\\\")));
});

test("an AI that fails or hits its limit pushes once, in its own slot", async (t) => {
  const bodies = fakeFetch(t);
  const { snapshot } = setup(t, { kind: "ssh", saved: pairedWithPush });
  snapshot([{ ...session("working"), folder: "lepons" }]);
  snapshot([{ ...session("idle"), folder: "lepons", limited: true }]);
  snapshot([{ ...session("idle"), folder: "lepons", limited: true }]);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0]!.body, "사용량 한도가 차서 멈췄어요");
  assert.equal(bodies[0]!.tag, "lepons-stop");
  snapshot([{ ...session("failed"), folder: "lepons" }]);
  assert.equal(bodies.length, 1, "it was not at work when it closed");
  snapshot([{ ...session("working"), folder: "lepons" }]);
  snapshot([{ ...session("failed"), folder: "lepons" }]);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1]!.body, "오류로 멈췄어요");
});

test("a limit menu rings once: the stop push, not a waiting push beside it", async (t) => {
  const bodies = fakeFetch(t);
  const { snapshot } = setup(t, { kind: "ssh", saved: pairedWithPush });
  snapshot([{ ...session("working"), folder: "lepons" }]);
  snapshot([{ ...session("waiting"), folder: "lepons", asks: "choose", limited: true }]);
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual(bodies.map((body) => body.body), ["사용량 한도가 차서 멈췄어요"]);
});

test("no push with the phone switch off, with no token, or while someone is at the desk", async (t) => {
  const bodies = fakeFetch(t);
  const turn = (ctx: { snapshot(list: PhoneSession[]): void }) => {
    ctx.snapshot([session("working")]);
    ctx.snapshot([session("waiting")]);
  };
  turn(setup(t, { saved: { ...pairedWithPush, allowed: false } }));
  turn(setup(t, { saved: { allowed: true, relay: { phone: { key: "a2V5", label: "폰" } } } }));
  assert.equal(bodies.length, 0);
});

test("work ending pushes nothing: only a menu rings", async (t) => {
  const bodies = fakeFetch(t);
  const first = setup(t, { saved: pairedWithPush });
  first.snapshot([session("working")]);
  first.snapshot([{ ...session("done"), turn: "finished" }]);
  assert.equal(bodies.length, 0);
});

test("a session that only connected, or was stopped, pushes nothing", async (t) => {
  const bodies = fakeFetch(t);
  const connected = setup(t, { saved: pairedWithPush });
  connected.snapshot([{ ...session("working"), turn: "starting" }]);
  connected.snapshot([session("done")]);
  const stopped = setup(t, { saved: pairedWithPush });
  stopped.snapshot([session("working")]);
  stopped.snapshot([session("done")]);
  assert.equal(bodies.length, 0);
});

test("a token Expo calls gone is forgotten; pushToken() keeps it with the paired phone only", async (t) => {
  fakeFetch(t, { data: { details: { error: "DeviceNotRegistered" } } });
  const { snapshot, settings, deps } = setup(t, { saved: pairedWithPush });
  snapshot([session("working")]);
  snapshot([session("waiting")]);
  await until(() => settings().relay.phone.pushToken === undefined);
  assert.equal(settings().relay.phone.pushToken, undefined);
  assert.equal(settings().relay.phone.key, "a2V5");

  deps.pushToken(TOKEN, false, false);
  assert.equal(settings().relay.phone.pushToken, TOKEN);
  assert.equal(settings().relay.phone.pushDone, false);

  const unpaired = setup(t);
  unpaired.deps.pushToken(TOKEN, true, true);
  assert.throws(() => unpaired.settings());
});

// ---- pairing and the relay link -----------------------------------------

/** Stands in for the global WebSocket, so nothing here reaches the real relay. */
function fakeSockets(t: TestContext) {
  const urls: string[] = [];
  const closed: string[] = [];
  const real = globalThis.WebSocket;
  globalThis.WebSocket = class {
    binaryType = "";
    onopen = null;
    onmessage = null;
    onclose = null;
    onerror = null;
    url: string;
    constructor(url: string) {
      this.url = url;
      urls.push(url);
    }
    send() {}
    close() {
      closed.push(this.url);
    }
  } as unknown as typeof WebSocket;
  t.after(() => {
    globalThis.WebSocket = real;
  });
  return { urls, closed };
}

test("pairing turns the switch on and opens a link; unpairing closes it and forgets the phone", async (t) => {
  const { urls, closed } = fakeSockets(t);
  const { action, settings, handlers, sent } = setup(t);
  const before = await handlers.get(channels.phoneSettings)!({}) as PhoneSettingsView;
  assert.equal(before.allowed, false);
  assert.equal(before.relay.status, "off");
  assert.equal(urls.length, 0);

  const pairing = await action("pair") as PhoneSettingsView;
  assert.equal(pairing.allowed, true);
  assert.equal(pairing.relay.paired, false);
  assert.ok(pairing.relay.qr);
  assert.equal(urls.length, 1);
  const roomId = settings().relay.roomId;
  assert.ok(urls[0]!.includes(roomId));
  assert.ok(sent.some(([channel]) => channel === channels.phoneChanged));
  // The secret stays in memory: the settings file holds the room and the PC's sealed key only.
  assert.deepEqual(Object.keys(settings().relay).sort(), ["pcKey", "roomId"]);

  const unpaired = await action("unpair") as PhoneSettingsView;
  assert.equal(unpaired.relay.qr, undefined);
  assert.equal(unpaired.relay.status, "off");
  assert.equal(closed.length, 1);
  assert.notEqual(settings().relay.roomId, roomId);
});

test("a saved pairing comes back up only while the switch is on; stop() takes the link down", async (t) => {
  const { urls, closed } = fakeSockets(t);
  const pcKey = `plain:${Buffer.alloc(32, 7).toString("base64")}`;
  const saved = { relay: { roomId: "room", pcKey, phone: { key: Buffer.alloc(32, 9).toString("base64"), label: "폰" } } };
  const { host, handlers } = setup(t, { saved: { ...saved, allowed: true } });
  await handlers.get(channels.phoneSettings)!({});
  assert.equal(urls.length, 1);
  host.stop();
  assert.equal(closed.length, 1);

  const off = setup(t, { saved: { ...saved, allowed: false } });
  await off.handlers.get(channels.phoneSettings)!({});
  assert.equal(urls.length, 1);
});

test("a relay address other than wss:// is refused and not saved", async (t) => {
  fakeSockets(t);
  const { action, settings } = setup(t);
  assert.equal(typeof await action("server", "http://example.com"), "string");
  assert.equal(typeof await action("server", "ws://example.com"), "string");
  const saved = await action("server", "wss://relay.example.com/") as PhoneSettingsView;
  assert.equal(saved.relay.server, "wss://relay.example.com");
  assert.equal(settings().relay.server, "wss://relay.example.com");
});

test("a short phone password is refused and the hash is untouched", async (t) => {
  const { handlers, dir } = setup(t);
  assert.equal(typeof await handlers.get(channels.setPhonePassword)!({}, "short"), "string");
  assert.throws(() => readFileSync(join(dir, "phone.json")));
  assert.equal(await handlers.get(channels.setPhonePassword)!({}, "long enough now"), undefined);
  const view = await handlers.get(channels.phoneSettings)!({}) as PhoneSettingsView;
  assert.equal(view.hasPassword, true);
});

test("a new authenticator key counts as registered only once its code comes back right", async (t) => {
  const { handlers, settings } = setup(t);
  const view = async () => await handlers.get(channels.phoneSettings)!({}) as PhoneSettingsView;
  const check = (code: unknown) => handlers.get(channels.phoneTotpCheck)!({}, code);
  assert.equal(await check("123456"), false, "no key yet");
  const { secret } = await handlers.get(channels.phoneTotp)!({}, false) as { secret: string };
  assert.deepEqual([(await view()).hasTotp, (await view()).totpReady], [true, false]);
  const right = totpAt(secret, stepOf(Date.now()));
  assert.equal(await check(right === "000000" ? "000001" : "000000"), false);
  assert.equal(await check(right.slice(0, 5)), false);
  assert.equal(await check(undefined), false);
  assert.equal((await view()).totpReady, false, "a wrong code leaves it unregistered");
  // Asked again, the same key: a closed dialog resumes with what was scanned.
  assert.equal((await handlers.get(channels.phoneTotp)!({}, false) as { secret: string }).secret, secret);
  assert.equal(await check(totpAt(secret, stepOf(Date.now()))), true);
  assert.equal((await view()).totpReady, true);
  assert.equal("totpUnconfirmed" in settings(), false);
  const renewed = await handlers.get(channels.phoneTotp)!({}, true) as { secret: string };
  assert.notEqual(renewed.secret, secret);
  assert.equal((await view()).totpReady, false, "a new key has to be proved again");
});

test("five wrong codes at the key's check stop it listening, the right one too", async (t) => {
  const { handlers } = setup(t);
  const check = (code: unknown) => handlers.get(channels.phoneTotpCheck)!({}, code);
  const { secret } = await handlers.get(channels.phoneTotp)!({}, false) as { secret: string };
  const right = totpAt(secret, stepOf(Date.now()));
  for (let i = 0; i < 5; i++) assert.equal(await check(right === "000000" ? "000001" : "000000"), false);
  assert.equal(await check(totpAt(secret, stepOf(Date.now()))), false, "locked");
});

test("a key saved before the check existed stays registered", async (t) => {
  const { handlers } = setup(t, { saved: { totpSecret: "JBSWY3DPEHPK3PXP" } });
  const view = await handlers.get(channels.phoneSettings)!({}) as PhoneSettingsView;
  assert.equal(view.totpReady, true);
});

test("a key an earlier build kept in the clear is sealed on start, and stays the same key", async (t) => {
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: (text: string) => Buffer.from(`box:${text}`), decryptString: (data: Buffer) => data.toString().slice(4) };
  const { handlers, settings } = setup(t, { saved: { totpSecret: "JBSWY3DPEHPK3PXP" }, overrides: { safeStorage } });
  assert.match(settings().totpSecret, /^safe:/);
  assert.equal(JSON.stringify(settings()).includes("JBSWY3DPEHPK3PXP"), false);
  assert.equal(await handlers.get(channels.phoneTotp)!({}, false), undefined, "a confirmed key is never shown again");
  assert.equal(await handlers.get(channels.phoneTotpCheck)!({}, totpAt("JBSWY3DPEHPK3PXP", stepOf(Date.now()))), true, "the same key opens");
  const renewed = await handlers.get(channels.phoneTotp)!({}, true) as { secret: string };
  assert.equal(JSON.stringify(settings()).includes(renewed.secret), false, "a new key is sealed too");
});

test("the 봇 tab's bots go by names, the profile only where the phone's viewer opens it", async (t) => {
  const bot: Bot = { id: "b1", name: "정리봇", slug: "정리봇", handle: "정리봇", picture: "pic:01", permit: { chat: "ask", scheduled: "auto" }, nodeId: "pc", repoId: "repo", folder: "/x/repo", executor: "claude", role: "", fresh: true,
    jobs: [{ id: "j1", when: { minute: 0, hour: 9 }, cron: "0 9 * * *", instructions: "a" }] };
  const { deps, handlers } = setup(t, { overrides: { bots: {
    list: () => [bot], busy: () => "waiting", run: async () => {}, pause: () => {}, settleMissed: async () => {}, open: async () => undefined,
    create: async () => ({ ok: true as const }), feed: () => [], templates: () => [],
    memory: async (id) => ({ role: "r", memory: [id] }), helper: async () => undefined,
  } } });
  // Only a listed bot's memory: index.ts lists no 만들기 도우미, so its id reads nothing.
  assert.deepEqual(await deps.botMemory("b1"), { role: "r", memory: ["b1"] });
  assert.equal(await deps.botMemory("helper-1"), undefined);
  const [first] = deps.bots();
  assert.equal(first!.folder, "repo");
  assert.equal(first!.executor, agents.claude.label);
  assert.equal(first!.busy, "waiting");
  assert.equal(first!.key, "pc::repo::bot:정리봇");
  assert.equal(first!.profile, undefined, "a dot folder stays hidden from the phone by default");
  await handlers.get(channels.setShowHidden)!({}, true);
  assert.equal(deps.bots()[0]!.profile, ".lepons/bots/정리봇.md");
});

test("대화 열기 opens a bot's session unless it is up or connecting", async (t) => {
  const bot: Bot = { id: "b1", name: "정리봇", slug: "정리봇", handle: "정리봇", picture: "pic:01", permit: { chat: "ask", scheduled: "auto" }, nodeId: "pc", repoId: "repo", folder: "/x/repo", executor: "claude", role: "", fresh: true, jobs: [] };
  const key = "pc::repo::bot:정리봇";
  const opened: string[] = [];
  const sessions = new Map<string, Session>();
  const { deps } = setup(t, { overrides: { sessions, bots: {
    list: () => [bot], busy: () => undefined, run: async () => {}, pause: () => {}, settleMissed: async () => {},
    open: async (one) => void opened.push(one.id), create: async () => ({ ok: true as const }), feed: () => [], templates: () => [],
    memory: async () => undefined, helper: async () => undefined,
  } } });
  deps.openBot("nope");
  deps.openBot("b1");
  assert.deepEqual(opened, ["b1"]);
  sessions.set(key, { state: { kind: "ready" } } as unknown as Session);
  deps.openBot("b1");
  assert.deepEqual(opened, ["b1"], "one up is left as it is");
  sessions.set(key, { state: { kind: "connecting" } } as unknown as Session);
  deps.openBot("b1");
  assert.deepEqual(opened, ["b1"], "one connecting is left as it is");
  sessions.set(key, { state: { kind: "closed" } } as unknown as Session);
  deps.openBot("b1");
  assert.deepEqual(opened, ["b1", "b1"], "a closed one is opened again");
});

test("QR codes carry error correction H", () => {
  // The centre icon hides part of the code; H is what lets it still read.
  for (const text of ["otpauth://totp/Lepons:pc?secret=ABCDEFGHIJKLMNOP&issuer=Lepons", "x".repeat(700)]) {
    assert.equal(create(text, QR_OPTIONS).errorCorrectionLevel.bit, 2);
  }
});

test("an AI's request reaches the phone by names, its times read; the phone's answer goes back in the dialog's shape", () => {
  const until = Date.now() + 600_000;
  const schedule = phoneApproval({
    kind: "schedule", source: "Claude Code", machine: "이 PC", folder: "C:\\work\\shop-web", agent: "Claude Code", executor: "claude",
    name: "아침 테스트", when: "0 9 * * 1-5", instructions: "npm test", precheck: "test -f package.json", canBot: true,
    requestId: "r1", until, waitMs: 600_000,
  });
  assert.equal(schedule.folder, "shop-web", "the folder's name, never its path");
  assert.deepEqual(schedule.jobs, [{ when: "0 9 * * 1-5", at: { minute: 0, hour: 9, days: [1, 2, 3, 4, 5] }, instructions: "npm test" }]);
  assert.equal(schedule.canBot, true);
  assert.equal(schedule.canSchedule, false);
  assert.match(schedule.notes[0]!, /test -f package\.json/);
  const bot = phoneApproval({
    kind: "bot", source: "Codex", machine: "mac", folder: "/home/me/app", editing: true, name: "리뷰어", executor: "codex",
    role: "PR을 본다", jobs: [{ id: "j1", when: "hourly", instructions: "본다" }], notes: ["파일이 있어요"], canSchedule: false,
    requestId: "r2", until, waitMs: 120_000,
  });
  assert.deepEqual([bot.editing, bot.role, bot.jobs[0]!.id, bot.notes], [true, "PR을 본다", "j1", ["파일이 있어요"]]);
  assert.equal("handle" in bot, false, "a request with no 부르는 이름 sends none");
  assert.equal(phoneApproval({
    kind: "bot", source: "Codex", machine: "mac", folder: "/home/me/app", editing: false, name: "리뷰어", handle: "리뷰", executor: "codex",
    role: "r", jobs: [], notes: [], canSchedule: false, requestId: "r3", until, waitMs: 120_000,
  }).handle, "리뷰");

  assert.deepEqual(approvalRaw({ id: "r1", answer: "refused" }), { answer: "refused" });
  assert.deepEqual(approvalRaw({ id: "r1", answer: "allowed", as: "schedule", name: "n", executor: "claude", role: "", jobs: [{ when: "daily 10:00", instructions: "i" }] }),
    { answer: "allowed", as: "schedule", name: "n", when: "daily 10:00", instructions: "i" });
  assert.deepEqual(approvalRaw({ id: "r1", answer: "allowed", as: "bot", name: "n", executor: "codex", role: "r", jobs: [] }),
    { answer: "allowed", as: "bot", name: "n", executor: "codex", role: "r", jobs: [] });
  assert.deepEqual(approvalRaw({ id: "r1", answer: "maybe" } as never), { answer: "refused" }, "anything else is a no");
});

test("a bot session's open decision is its ask form, ★ kept; the phone's pick goes to the feed answer", async (t) => {
  const key = "pc::repo::bot:정리봇";
  const typed: string[] = [];
  const answered: Array<[string, string]> = [];
  const bot = (id: string, handle: string): Bot => ({ id, name: handle, slug: handle, handle, picture: "pic:01", permit: { chat: "ask", scheduled: "auto" }, nodeId: "pc", repoId: "repo", folder: "/x/repo", executor: "claude", role: "", fresh: true, jobs: [] });
  const decision = { id: "f-0a1b2c3d", botId: "b1", at: "2026-12-15T09:00:00Z", kind: "decision" as const, question: "어느 쪽으로 고칠까요?", options: [{ label: "A" }, { label: "B", detail: "느리지만 안전" }], recommended: 1 };
  let open: Array<{ key: string; name: string; item: FeedItem }> = [{ key, name: "정리봇", item: decision }];
  let reply: { ok: true } | { ok: false; error: string } = { ok: true };
  const { deps, snapshot } = setup(t, { overrides: {
    sessions: new Map([[key, { state: { kind: "ready" }, write: (text: string) => typed.push(text) }]]) as never,
    sessionExecutor: new Map([[key, "claude"]]) as never,
    decisions: () => open,
    feedAnswer: async (id, choice) => (answered.push([id, choice]), reply),
    bots: {
      list: () => [{ ...bot("b1", "정리봇") }, { ...bot("b2", "검토봇") }], busy: () => undefined, run: async () => {}, pause: () => {}, settleMissed: async () => {}, open: async () => undefined,
      create: async () => ({ ok: true as const }), feed: () => [], templates: () => [], memory: async () => undefined, helper: async () => undefined,
    },
  } });
  snapshot([{ key, nodeId: "pc", repoId: "repo", terminal: false, pc: "pc", folder: "repo", mood: "done", bot: "정리봇" }]);
  const form = { id: "decision-f-0a1b2c3d", questions: [{ header: "정리봇", question: "어느 쪽으로 고칠까요?", multiSelect: false, options: [{ label: "A" }, { label: "B", description: "느리지만 안전" }], recommended: 1 }] };
  const view = deps.sessions().find((one) => one.key === key)!;
  assert.equal(view.mood, "waiting", "a turn waits on the person");
  // Only a turn that ended waits: one at work goes on, a failed one stays failed; the card is there either way.
  for (const mood of ["idle", "working", "failed"] as const) {
    snapshot([{ key, nodeId: "pc", repoId: "repo", terminal: false, pc: "pc", folder: "repo", mood, bot: "정리봇" }]);
    assert.equal(deps.sessions()[0]!.mood, mood === "idle" ? "waiting" : mood, mood);
    assert.equal(deps.sessions()[0]!.ask!.form!.id, "decision-f-0a1b2c3d", mood);
  }
  snapshot([{ key, nodeId: "pc", repoId: "repo", terminal: false, pc: "pc", folder: "repo", mood: "done", bot: "정리봇" }]);
  assert.deepEqual(view.ask, { id: Buffer.from("f-0a1b2c3d").toString("hex"), question: "어느 쪽으로 고칠까요?", options: [{ n: 1, label: "A" }, { n: 2, label: "B", detail: "느리지만 안전" }], form });

  assert.deepEqual(await deps.answer(key, form.id, [{ picks: [1] }]), { ok: true });
  assert.deepEqual(await deps.answer(key, form.id, [{ text: "둘 다 아니고 C" }]), { ok: true });
  assert.deepEqual(answered, [["f-0a1b2c3d", "pick:1"], ["f-0a1b2c3d", "text:둘 다 아니고 C"]]);
  // Checked here before the engine hears of it: a pick out of range, two picks, another bot's card, one gone.
  assert.equal(await deps.answer(key, form.id, [{ picks: [2] }]), "bad");
  assert.equal(await deps.answer(key, form.id, [{ picks: [0, 1] }]), "bad");
  assert.equal(await deps.answer("pc::repo::bot:검토봇", form.id, [{ picks: [0] }]), "stale");
  assert.equal(await deps.answer(key, "decision-f-ffffffff", [{ picks: [0] }]), "stale");
  assert.equal(answered.length, 2, "none of those reached the feed");
  // Settled meanwhile (already/gone): the form moved.
  reply = { ok: false, error: "already: pick:0" };
  assert.equal(await deps.answer(key, form.id, [{ picks: [0] }]), "stale");
  // Any other refusal says why, for the phone to word.
  for (const [error, said] of [["gone", "stale"], ["unknown_feed: f-0a1b2c3d", "stale"], ["paused: @정리봇 is paused", "paused"], ["empty", "empty"], ["bad_pick", "bad"], ["not_ready: Lepons is still starting", "failed"]] as const) {
    reply = { ok: false, error };
    assert.equal(await deps.answer(key, form.id, [{ picks: [0] }]), said, error);
  }
  assert.deepEqual(typed, [], "a decision is answered through the feed, never typed as keys");

  // The menu on screen comes first; with no card left, the session is as it was.
  snapshot([{ key, nodeId: "pc", repoId: "repo", terminal: false, pc: "pc", folder: "repo", mood: "waiting", bot: "정리봇", ask: { id: "a1", options: [{ n: 1, label: "Yes" }] } }]);
  assert.equal(deps.sessions()[0]!.ask!.id, "a1");
  open = [];
  snapshot([{ key, nodeId: "pc", repoId: "repo", terminal: false, pc: "pc", folder: "repo", mood: "done", bot: "정리봇" }]);
  assert.equal(deps.sessions()[0]!.mood, "done");
  assert.equal(deps.sessions()[0]!.ask, undefined);

  // The helper's proposal: each bot it would make in the question, its options as given.
  open = [{ key, name: "정리봇", item: { ...decision, question: "이렇게 만들까요?", options: [{ label: "모두 만들기" }, { label: "그만두기" }], recommended: 0,
    proposal: [{ name: "검토", handle: "검토봇", intro: "PR을 읽어요", role: "r", executor: "claude" }] } }];
  const asked = deps.sessions()[0]!.ask!.form!.questions[0]!;
  assert.equal(asked.question, `이렇게 만들까요?\n@검토봇 — PR을 읽어요 (${agents.claude.label})`);
  assert.deepEqual(asked.options, [{ label: "모두 만들기" }, { label: "그만두기" }]);

  // A line typed into a bot's chat that @-names another bot carries the note the PC's composer adds.
  assert.equal(deps.write(key, ["@검토봇 봐 줘", "\r"]), true);
  assert.equal(typed[0], '@검토봇 봐 줘 (@검토봇 is the bot "검토봇"; reach it with message_bot.)');
});

// ---- Claude's hook cards held on the PC ----------------------------------

/** A real hookHolds, its chat on screen, wired to the host as index.ts wires it. */
function heldSetup(t: TestContext, saved: object) {
  let host: ReturnType<typeof setup> | undefined;
  let n = 0;
  const holds = hookHolds({ changed: () => host?.host.heldChanged(), idleSeconds: () => 0, every: () => {}, newId: () => `hold${++n}` });
  holds.views([KEY]);
  host = setup(t, { saved, overrides: { hooks: holds, sessions: new Map([[KEY, { state: { kind: "ready" }, write: () => assert.fail("never typed") }]]) as never, sessionExecutor: new Map([[KEY, "claude"]]) as never } });
  return { ...host, holds };
}
const askHook = { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions: [{ header: "Fruit", question: "Which fruit?", multiSelect: false, options: [{ label: "Apple" }, { label: "Pear" }] }] } };
const permHook = { hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "npm test" } };
const live = new AbortController().signal;

test("an older app (no holds) sees held cards as before: not at all, the screen's ask only", async (t) => {
  const { deps, snapshot, holds, host } = heldSetup(t, pairedWithPush);
  snapshot([{ ...session("working"), terminal: false }]);
  void holds.hold(KEY, askHook, live);
  assert.equal(deps.sessions()[0]!.ask, undefined);
  assert.equal(deps.sessions()[0]!.mood, "working");
  assert.equal(host.phoneHolds(), false);
});

test("an app that answers held cards gets each as its session's one ask, a push, and its answer resolves the hook", async (t) => {
  const bodies = fakeFetch(t);
  const { deps, snapshot, holds, host, settings } = heldSetup(t, pairedWithPush);
  deps.pushToken(TOKEN, true, true);
  assert.equal(settings().relay.phone.holds, true);
  assert.equal(host.phoneHolds(), true);
  snapshot([{ ...session("working"), terminal: false }]);
  const reply = holds.hold(KEY, askHook, live);
  const view = deps.sessions()[0]!;
  assert.equal(view.mood, "waiting");
  assert.equal(view.ask?.form?.id, "hook-hold1");
  await until(() => bodies.length > 0);
  assert.equal(bodies.length, 1, "the same push a screen question gets");
  assert.deepEqual(bodies[0]!.data, { session: sessionId(KEY) }, "it opens that session");

  assert.equal(await deps.answer(KEY, "hook-hold1", [{ picks: [3] }]), "bad");
  assert.deepEqual(await deps.answer(KEY, "hook-hold1", [{ picks: [1] }]), { ok: true });
  assert.deepEqual(JSON.parse(await reply).hookSpecificOutput.updatedInput.answers, { "Which fruit?": "Pear" });
  assert.equal(deps.sessions()[0]!.ask, undefined, "gone with its answer");
  assert.equal(await deps.answer(KEY, "hook-hold1", [{ picks: [0] }]), "answered", "a second answer is told the first won");
  // One let go meanwhile (the chat left the screen): the terminal asks it now, the phone's answer is stale.
  void holds.hold(KEY, askHook, live);
  holds.views([]);
  assert.equal(await deps.answer(KEY, "hook-hold2", [{ picks: [0] }]), "stale");
  // Unpaired of the app's word (an older app signed in): back to the screen's.
  holds.views([KEY]);
  void holds.hold(KEY, permHook, live);
  assert.equal(deps.sessions()[0]!.ask?.form?.permission, true);
  deps.pushToken(TOKEN, true, false);
  assert.equal(deps.sessions()[0]!.ask, undefined);
});

test("a held permission is drawn in the terminal too: the phone shows only the held card, and not the dialog after its answer", async (t) => {
  fakeFetch(t);
  const { deps, snapshot, holds } = heldSetup(t, { ...pairedWithPush, relay: { phone: { ...pairedWithPush.relay.phone, holds: true } } });
  const dialog = { id: "d1a1", question: "Do you want to proceed?", options: [{ n: 1, label: "Yes" }, { n: 2, label: "No" }] };
  void holds.hold(KEY, permHook, live);
  snapshot([{ ...session("waiting"), terminal: false, ask: dialog }]);
  assert.equal(deps.sessions()[0]!.ask?.form?.id, "hook-hold1", "one card: the held one");
  assert.deepEqual(await deps.answer(KEY, "hook-hold1", [{ picks: [0] }]), { ok: true });
  assert.equal(deps.sessions()[0]!.ask, undefined, "the dialog still drawn is not a second question");
  snapshot([{ ...session("waiting"), terminal: false, ask: dialog }]);
  assert.equal(deps.sessions()[0]!.ask, undefined, "nor at the next read of it");
  snapshot([{ ...session("working"), terminal: false }]);
  const next = { ...dialog, id: "e2b2" };
  snapshot([{ ...session("waiting"), terminal: false, ask: next }]);
  assert.equal(deps.sessions()[0]!.ask, next, "the screen moved on: its questions show again");
});

const holdsSaved = { ...pairedWithPush, relay: { phone: { ...pairedWithPush.relay.phone, holds: true } } };

test("a held question let go to the terminal is not pushed again when the terminal draws it; a new one after the quiet time is", async (t) => {
  const bodies = fakeFetch(t);
  let now = 1;
  t.mock.method(Date, "now", () => now);
  const { snapshot, holds } = heldSetup(t, holdsSaved);
  snapshot([{ ...session("working"), terminal: false }]);
  void holds.hold(KEY, askHook, live);
  await until(() => bodies.length === 1);
  now = 70_000;
  holds.views([]);
  now = 70_600;
  const drawn = { id: "c0ffee", question: "Which fruit?", options: [{ n: 1, label: "Apple" }, { n: 2, label: "Pear" }, { n: 3, label: "Type something.", freeText: true as const }] };
  snapshot([{ ...session("waiting"), terminal: false, ask: drawn }]);
  await new Promise((done) => setImmediate(done));
  assert.equal(bodies.length, 1, "the same question, read off the terminal now");
  now = 80_000;
  snapshot([{ ...session("waiting"), terminal: false, ask: { ...drawn, id: "beef", question: "Another?" } }]);
  await until(() => bodies.length === 2);
  assert.equal(bodies.length, 2, "a question asked after it rings");
});

test("a permission dialog drawn before its hook is not pushed again when the held card comes over it", async (t) => {
  const bodies = fakeFetch(t);
  let now = 1;
  t.mock.method(Date, "now", () => now);
  const { snapshot, holds, deps } = heldSetup(t, holdsSaved);
  snapshot([{ ...session("waiting"), terminal: false, asks: "approve", ask: { id: "d1a1", question: "Do you want to proceed?", options: [{ n: 1, label: "Yes" }, { n: 2, label: "No" }] } }]);
  await until(() => bodies.length === 1);
  now = 70_000;
  void holds.hold(KEY, permHook, live);
  await new Promise((done) => setImmediate(done));
  assert.equal(deps.sessions()[0]!.ask?.form?.permission, true);
  assert.equal(bodies.length, 1);
});

test("held cards show to an app that answers them, but questions are kept from the terminal only while it takes pushes", (t) => {
  const { host, deps, snapshot, holds } = heldSetup(t, { allowed: true, relay: { phone: { key: "a2V5", label: "폰", holds: true } } });
  snapshot([{ ...session("working"), terminal: false }]);
  void holds.hold(KEY, askHook, live);
  assert.equal(deps.sessions()[0]!.ask?.form?.id, "hook-hold1", "shown");
  assert.equal(host.phoneHolds(), false, "no push token: nobody would hear of one kept out of sight");
  deps.pushToken(TOKEN, true, true);
  assert.equal(host.phoneHolds(), true);
});

test("an older app (no holds) keeps its pushes: a question let go to the terminal rings when drawn there, as before", async (t) => {
  const bodies = fakeFetch(t);
  let now = 1;
  t.mock.method(Date, "now", () => now);
  const { snapshot, holds } = heldSetup(t, pairedWithPush);
  // Waiting with no menu read (the held question shows nothing in the terminal): rung once.
  snapshot([{ ...session("waiting"), terminal: false, preview: "Claude is waiting" }]);
  void holds.hold(KEY, askHook, live);
  await until(() => bodies.length === 1);
  now = 70_000;
  holds.views([]);
  now = 70_600;
  snapshot([{ ...session("waiting"), terminal: false, ask: { id: "c0ffee", question: "Which fruit?", options: [{ n: 1, label: "Apple" }, { n: 2, label: "Pear" }] } }]);
  await until(() => bodies.length === 2);
  assert.equal(bodies.length, 2, "the question drawn in the terminal rings, as it did before held cards reached phones");
});

test("a push still held back (60 s since the last) is not swallowed when a held card comes over its dialog", async (t) => {
  const bodies = fakeFetch(t);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1 });
  const flush = () => new Promise((done) => setImmediate(done));
  const { snapshot, holds } = heldSetup(t, holdsSaved);
  const other: PhoneSession = { ...session("waiting"), key: "pc::other", repoId: "other", terminal: false, ask: { id: "aa", question: "Other?", options: [{ n: 1, label: "Yes" }] } };
  snapshot([other]);
  await flush();
  assert.equal(bodies.length, 1);
  t.mock.timers.tick(10_000);
  const dialog = { ...session("waiting"), terminal: false, asks: "approve" as const, ask: { id: "d1a1", question: "Do you want to proceed?", options: [{ n: 1, label: "Yes" }, { n: 2, label: "No" }] } };
  snapshot([other, dialog]);
  await flush();
  assert.equal(bodies.length, 1, "held back: within 60 s of the last push");
  t.mock.timers.tick(500);
  void holds.hold(KEY, permHook, live);
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(bodies.length, 2, "the held-back push goes, now for the held card");
  assert.deepEqual(bodies[1]!.data, { session: sessionId(KEY) });
});

test("a switch from the phone is asked of the window, and Claude's model line goes in as the phone's words do", async (t) => {
  const written: string[] = [];
  const { deps, snapshot, on, sent, reply } = setup(t, { overrides: {
    sessionExecutor: new Map([[KEY, "claude"]]),
    sessions: new Map([[KEY, { state: { kind: "ready" }, write: (data: string) => void written.push(data) }]]) as never,
  } });
  snapshot([session("idle")]);
  const asked = () => sent.findLast(([channel]) => channel === channels.phoneSwitch)!;
  const answer = (value: unknown) => on.get(channels.phoneSwitchReply)!({}, asked()[1], value);
  const menu = { agent: "Claude Code", models: [], accounts: [], ais: [], blocked: {} };
  const read = deps.switchMenu(KEY);
  assert.deepEqual(asked().slice(2), [KEY, undefined]);
  answer(menu);
  assert.deepEqual(await read, menu);

  const refused = deps.switchTo(KEY, "ai", "codex");
  assert.deepEqual(asked().slice(2), [KEY, { kind: "ai", id: "codex" }]);
  answer({ error: "question" });
  assert.deepEqual(await refused, { error: "question" });
  const account = deps.switchTo(KEY, "account", "a");
  answer({ ok: true, later: true });
  assert.deepEqual(await account, { later: true });
  assert.deepEqual(written, []);

  const model = deps.switchTo(KEY, "model", "opus");
  answer({ ok: true, line: "/model opus" });
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(sent.findLast(([channel]) => channel === channels.phoneInputWait)?.[2], KEY, "the window still guards the person typing there");
  reply("go");
  assert.deepEqual(await model, {});
  await until(() => written.join("").includes("/model opus"));
});
