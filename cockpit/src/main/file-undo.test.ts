import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { after, before, describe, test } from "node:test";

import { localMachine, machineFor, type Machine } from "../machine/machine.ts";
import { scratchDir } from "../scratch-dir.ts";
import type { FileUndoResult, NodeConfig } from "../shared/ipc.ts";
import { runRemote, runRemoteStatus } from "../ssh/capabilities.ts";
import { generateHostKey, startFakeNode } from "../ssh/fake-node.ts";
import { findGitBash } from "./allow-ssh.ts";
import { copyFileHistory, lastUndo, redoFiles, undoFiles } from "./file-undo.ts";

const windows = process.platform === "win32";
const shell = windows ? findGitBash() : "bash";
const slashes = (path: string) => path.replaceAll("\\", "/");
const id = "95c7d9d4-d741-4643-9f06-2e0f431f1a40";
const trash = async (path: string) => rmSync(path);

/** One hunk, as Claude records it: no CR, no mark for a missing last newline. */
function hunks(was: string, is: string) {
  const [old, now] = [was, is].map((text) => text.replaceAll("\r", "").split("\n").slice(0, text.endsWith("\n") || text === "" ? -1 : undefined)) as [string[], string[]];
  let same = 0;
  while (same < old.length && same < now.length && old[same] === now[same]) same++;
  const near = Math.max(0, same - 3);
  return [{ oldStart: near + 1, oldLines: old.length - near, newStart: near + 1, newLines: now.length - near, lines: [...old.slice(near, same).map((l) => ` ${l}`), ...old.slice(same).map((l) => `-${l}`), ...now.slice(same).map((l) => `+${l}`)] }];
}

/** A folder, and a Claude at work in it that keeps its record and its copies as the real one does. */
function world() {
  const root = slashes(realpathSync(scratchDir("undo-")));
  const folder = `${root}/repo`;
  const recordPath = `${root}/config/projects/repo/${id}.jsonl`;
  const history = `${root}/config/file-history/${id}`;
  for (const dir of [folder, dirname(recordPath), history]) mkdirSync(dir, { recursive: true });
  let clock = Date.parse("2026-12-28T01:00:00Z");
  const now = () => new Date((clock += 1000)).toISOString();
  const tracked = new Map<string, { backupFileName: string | null; version: number; backupTime: string; realParentDir: string }>();
  let prompt = "";
  const lines: string[] = [];
  const at = (path: string) => (/^([A-Za-z]:)?\//.test(path) ? path : `${folder}/${path}`);
  const native = (path: string) => (windows ? at(path).replaceAll("/", "\\") : at(path));
  const on = (path: string) => (existsSync(at(path)) ? readFileSync(at(path), "utf8") : null);
  const put = (path: string, text: string) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), text); };
  const write = (entry: object, to = lines) => {
    to.push(JSON.stringify(entry));
    writeFileSync(recordPath, `${lines.join("\n")}\n`);
  };
  const copy = (path: string, version: number) => {
    const name = existsSync(at(path)) ? `${createHash("sha256").update(at(path)).digest("hex").slice(0, 16)}@v${version}` : null;
    if (name) writeFileSync(`${history}/${name}`, readFileSync(at(path)));
    return { backupFileName: name, version, backupTime: now(), realParentDir: dirname(native(path)) };
  };
  const track = (path: string) => {
    if (tracked.has(path)) return;
    tracked.set(path, copy(path, 1));
    write({ type: "file-history-delta", messageId: "a", snapshotMessageId: prompt, trackingPath: path, backup: tracked.get(path), timestamp: tracked.get(path)!.backupTime });
  };
  const result = (toolUseResult: object, to?: string[]) => write({ type: "user", uuid: `r${clock}`, timestamp: now(), toolUseResult }, to);
  return {
    root, folder, recordPath, history, on, put, native, track, result, lines, now, write, args: { key: "pc/repo", folder, recordPath, userUuid: "one" }, store: `${root}/store`,
    say(uuid: string, snapshot = true) {
      prompt = uuid;
      write({ type: "user", uuid, timestamp: now(), message: { content: "해 줘" }, origin: { kind: "human" } });
      for (const [path, was] of tracked) tracked.set(path, copy(path, was.version + 1));
      if (snapshot) write({ type: "file-history-snapshot", messageId: uuid, isSnapshotUpdate: false, snapshot: { messageId: uuid, timestamp: now(), trackedFileBackups: Object.fromEntries(tracked) } });
    },
    edit(path: string, from: string, to: string, to2?: string[]) {
      track(path);
      const was = on(path)!;
      put(path, was.replace(from, to));
      result({ filePath: native(path), oldString: from, newString: to, originalFile: null, structuredPatch: hunks(was, on(path)!), userModified: false, replaceAll: false }, to2);
    },
    writeFile(path: string, content: string) {
      track(path);
      const was = on(path);
      put(path, content);
      result({ type: was === null ? "create" : "update", filePath: native(path), content, structuredPatch: was === null ? [] : hunks(was, content), originalFile: null, userModified: false });
    },
    /** A command: Claude keeps no copy before one, and lists after it what changed. */
    command(path: string, to: string | null, more: object = {}) {
      const was = on(path);
      if (to === null) rmSync(at(path));
      else put(path, to);
      result({ stdout: "", bashEditDiff: { files: [{ filePath: native(path), hunks: hunks(was ?? "", to ?? ""), ...(was === null ? { created: true } : {}), ...(to === null ? { deleted: true } : {}) }], changedFiles: [native(path)], moreFiles: 0, ...more } });
    },
  };
}
const ok = (result: FileUndoResult) => {
  assert.ok(result.ok, JSON.stringify(result));
  return result;
};
const whys = (result: FileUndoResult) => Object.fromEntries(ok(result).left.map(({ path, why }) => [path, why]));

const adapters: Array<{ name: string; skip: boolean; start(): Promise<{ machine: Machine; stop(): Promise<void> }> }> = [
  { name: "this PC", skip: false, start: async () => ({ machine: localMachine(trash), stop: async () => {} }) },
  {
    name: "over SSH", skip: shell === undefined,
    start: async () => {
      const home = slashes(realpathSync(scratchDir("undo-home-")));
      const node = await startFakeNode(generateHostKey(), { home, shell: shell! });
      const config = { kind: "ssh", id: "pc", label: "pc", agent: "claude", home, destination: "me@pc", useTmux: false, repos: [], ...(windows ? { windows: true } : {}) } as unknown as NodeConfig;
      return {
        machine: machineFor(config, { ensureKeyReady: async () => ({ ok: true }), sshOptions: () => node.options, runRemote, runRemoteStatus, trash, probePool: { run: async () => undefined }, probeCache: new Map() }),
        stop: () => node.close(),
      };
    },
  },
];

for (const adapter of adapters) {
  describe(`undo files: ${adapter.name}`, { skip: adapter.skip }, () => {
    let machine: Machine;
    let stop: () => Promise<void>;
    before(async () => { ({ machine, stop } = await adapter.start()); });
    after(() => stop());

    test("everything the AI did since the message goes back, byte for byte, and can be taken back", async () => {
      const w = world();
      w.put("src/edit.ts", "one\ntwo\nthree\n");
      w.put("write.md", "old\n");
      w.put("gone.txt", "still here\n");
      w.put("run.sh", "echo 1\n");
      w.put("crlf.txt", "\uFEFFa\r\nb\r\nc\r\n");
      w.put("same.txt", "x\n");
      w.say("zero");
      w.edit("src/edit.ts", "one", "ONE"); // before the message: stays
      w.say("one");
      w.edit("src/edit.ts", "two", "TWO");
      w.writeFile("write.md", "new\nwhole\n");
      w.writeFile("deep/er/made.ts", "made\n");
      w.edit("run.sh", "1", "2");
      w.command("run.sh", "echo 2\necho 3\n");
      w.edit("gone.txt", "still", "not");
      w.command("gone.txt", null);
      // Claude records an edit over several lines without the file's CR.
      w.track("crlf.txt");
      w.put("crlf.txt", "\uFEFFa\r\nB\r\nc\r\n");
      w.result({ filePath: w.native("crlf.txt"), oldString: "a\nb", newString: "a\nB", structuredPatch: hunks("a\nb\nc\n", "a\nB\nc\n"), userModified: false, replaceAll: false });
      w.edit("same.txt", "x", "y");
      w.say("two");
      w.edit("src/edit.ts", "three", "THREE");
      w.edit("same.txt", "y", "x");
      const files = ["src/edit.ts", "write.md", "deep/er/made.ts", "run.sh", "gone.txt", "crlf.txt"];
      const after = files.map(w.on);
      const result = ok(await undoFiles(machine, w.store, w.args));
      assert.deepEqual(result.left, []);
      assert.deepEqual([...result.done].sort(), [...files].sort(), "same.txt ended as it began: not touched");
      assert.deepEqual(files.map(w.on), ["ONE\ntwo\nthree\n", "old\n", null, "echo 1\n", "still here\n", "\uFEFFa\r\nb\r\nc\r\n"]);
      assert.ok(existsSync(`${w.folder}/deep/er`), "a folder left empty stays");
      assert.deepEqual(readdirSync(w.folder).filter((name) => name.includes("lepons")), []);

      assert.deepEqual({ ...await lastUndo(w.store, w.args.key), at: 0 }, { id: result.id, at: 0, files: 6 });
      assert.equal(await lastUndo(w.store, "pc/other"), undefined);
      assert.equal((await redoFiles(machine, w.store, { ...w.args, key: "pc/other", id: result.id! })).ok, false, "another folder's");
      const back = ok(await redoFiles(machine, w.store, { ...w.args, id: result.id! }));
      assert.deepEqual([[...back.done].sort(), back.left], [[...files].sort(), []]);
      assert.deepEqual(files.map(w.on), after);
      assert.equal(await lastUndo(w.store, w.args.key), undefined);
    });

    test("a file someone else wrote in is left as it is", async () => {
      const w = world();
      for (const name of ["after.ts", "between.ts", "over.ts", "mine.ts", "ai.ts"]) w.put(name, "one\ntwo\nthree\nfour\nfive\nsix\nseven\n");
      w.say("one");
      w.edit("after.ts", "two", "2");
      w.put("after.ts", `${w.on("after.ts")}the person's\n`);
      w.edit("between.ts", "one", "1");
      w.put("between.ts", `${w.on("between.ts")}the person's\n`);
      w.edit("between.ts", "two", "2");
      // Read with the person's line in it and written whole: the disk is all the AI's writing, the line is not.
      w.edit("over.ts", "one", "1");
      w.put("over.ts", `${w.on("over.ts")}the person's\n`);
      w.writeFile("over.ts", w.on("over.ts")!.replace("two", "2"));
      w.track("mine.ts");
      w.put("mine.ts", "rewritten before allowing\n");
      w.result({ filePath: w.native("mine.ts"), oldString: "one", newString: "x", structuredPatch: hunks("one\ntwo\nthree\nfour\nfive\nsix\nseven\n", w.on("mine.ts")!), userModified: true });
      w.writeFile("new.ts", "new\n");
      w.put("new.ts", "new\nand the person's\n");
      w.edit("ai.ts", "one", "1");
      const names = ["after.ts", "between.ts", "over.ts", "mine.ts", "new.ts"];
      const was = names.map(w.on);
      const result = await undoFiles(machine, w.store, w.args);
      assert.deepEqual(whys(result), { "after.ts": "person", "between.ts": "person", "over.ts": "unknown", "mine.ts": "person", "new.ts": "person" });
      assert.deepEqual(ok(result).done, ["ai.ts"]);
      assert.deepEqual(names.map(w.on), was);
    });

    test("what cannot be known is left: no copy, changed before the copy, binary, only named, maybe another's, outside, through a link", async () => {
      const w = world();
      for (const name of ["nocopy.ts", "late.ts", "named.ts", "shared.ts", "lost.ts"]) w.put(name, "one\ntwo\n");
      w.put(`${w.root}/elsewhere/out.ts`, "one\n");
      symlinkSync(`${w.root}/elsewhere`, `${w.folder}/link`, "junction");
      w.say("one");
      w.command("nocopy.ts", "ONE\ntwo\n");
      w.command("made-by-command.ts", "x\n");
      w.put("late.ts", "ONE\ntwo\n");
      w.result({ bashEditDiff: { files: [], changedFiles: [w.native("late.ts")], moreFiles: 1 } });
      w.edit("late.ts", "two", "TWO");
      w.track("named.ts");
      w.put("named.ts", "two\n");
      w.result({ bashEditDiff: { files: [], changedFiles: [w.native("named.ts")], moreFiles: 1 } });
      w.track("shared.ts");
      w.command("shared.ts", "x\n", { shared: true });
      w.edit("lost.ts", "one", "1");
      rmSync(`${w.history}/${JSON.parse(w.lines.findLast((line) => line.includes("lost.ts") && line.includes("backupFileName"))!).backup.backupFileName}`);
      w.track("bin");
      writeFileSync(`${w.folder}/bin`, Buffer.from([1, 0, 2, 255]));
      w.result({ bashEditDiff: { files: [], changedFiles: [w.native("bin")], moreFiles: 1 } });
      w.edit(`${w.root}/elsewhere/out.ts`, "one", "1");
      w.edit("link/out.ts", "1", "2");
      w.track("untold.ts");
      w.put("untold.ts", "by something this record does not name\n");
      w.result({ filePath: `${w.native("")}..${windows ? "\\" : "/"}climb.ts`, oldString: "", newString: "x", structuredPatch: [] });
      const names = ["nocopy.ts", "late.ts", "named.ts", "shared.ts", "lost.ts", "made-by-command.ts", "link/out.ts", "untold.ts"];
      const was = names.map(w.on);
      const result = ok(await undoFiles(machine, w.store, w.args));
      assert.deepEqual(whys(result), {
        "nocopy.ts": "unknown", "made-by-command.ts": "unknown", "late.ts": "unknown", "named.ts": "unknown", "shared.ts": "unknown", "lost.ts": "unknown",
        "bin": "unknown", [`${w.root}/elsewhere/out.ts`]: "outside", "link/out.ts": "outside", "untold.ts": "unknown", "../climb.ts": "outside",
      });
      assert.deepEqual([result.done, result.id, names.map(w.on)], [[], undefined, was]);
      assert.equal(await lastUndo(w.store, w.args.key), undefined, "nothing done, nothing kept");
    });

    test("a subagent's changes are in its own record", async () => {
      const w = world();
      w.put("a.ts", "one\ntwo\n");
      w.put("b.ts", "one\n");
      w.say("one");
      w.edit("a.ts", "one", "1");
      const sub: string[] = [];
      const nested: string[] = [];
      w.edit("a.ts", "two", "2", sub);
      w.result({ agentId: "a11" }, sub);
      w.edit("b.ts", "one", "1", nested);
      w.result({ content: "Async agent launched.\nagentId: a10 (internal)" });
      const dir = `${w.recordPath.slice(0, -6)}/subagents`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/agent-a10.jsonl`, sub.join("\n"));
      writeFileSync(`${dir}/agent-a11.jsonl`, nested.join("\n"));
      const result = ok(await undoFiles(machine, w.store, w.args));
      assert.deepEqual([[...result.done].sort(), result.left, w.on("a.ts"), w.on("b.ts")], [["a.ts", "b.ts"], [], "one\ntwo\n", "one\n"]);
    });

    test("nothing is undone when what is there cannot be kept", async () => {
      const w = world();
      w.put("a.ts", "one\n");
      w.say("one");
      w.edit("a.ts", "one", "1");
      writeFileSync(w.store, "a file, where the folder should be");
      assert.deepEqual(await undoFiles(machine, w.store, w.args), { ok: false, reason: "failed" });
      assert.equal(w.on("a.ts"), "1\n");
    });

    test("one file that cannot be written fails alone, whole, and stays kept until it is taken back", async () => {
      const w = world();
      for (const name of ["a.ts", "b.ts", "c.ts"]) w.put(name, "one\n");
      w.say("one");
      for (const name of ["a.ts", "b.ts", "c.ts"]) w.edit(name, "one", "1");
      let stuck = true;
      // In use: neither the file server nor the shell can swap b.ts.
      const machineStuck: Machine = {
        ...machine,
        run: async (command, options) => (stuck && command.includes("/b.ts") ? { code: 1, output: "in use" } : machine.run(command, options)),
        withFiles: (use) => machine.withFiles((files) => use({ ...files, replace: async (from, to) => (stuck && to.endsWith("/b.ts") ? Promise.reject(new Error("in use")) : files.replace(from, to)) })),
      };
      const result = ok(await undoFiles(machineStuck, w.store, w.args));
      assert.deepEqual([result.done, result.left], [["a.ts", "c.ts"], [{ path: "b.ts", why: "failed" }]]);
      assert.deepEqual([w.on("a.ts"), w.on("b.ts"), w.on("c.ts")], ["one\n", "1\n", "one\n"]);
      assert.deepEqual(readdirSync(w.folder).sort(), ["a.ts", "b.ts", "c.ts"], "no half file left beside it");
      // Undone after all, then stuck again while taken back: only that one waits for the next try.
      w.put("b.ts", "one\n");
      const back = ok(await redoFiles(machineStuck, w.store, { ...w.args, id: result.id! }));
      assert.deepEqual([back.done, back.left], [["a.ts", "c.ts"], [{ path: "b.ts", why: "failed" }]]);
      assert.equal((await lastUndo(w.store, w.args.key))?.files, 1);
      stuck = false;
      assert.deepEqual(ok(await redoFiles(machineStuck, w.store, { ...w.args, id: result.id! })).done, ["b.ts"]);
      assert.deepEqual([w.on("b.ts"), await lastUndo(w.store, w.args.key)], ["1\n", undefined]);
    });

    test("taking an undo back leaves a file changed since", async () => {
      const w = world();
      w.put("a.ts", "one\n");
      w.put("b.ts", "one\n");
      w.say("one");
      w.edit("a.ts", "one", "1");
      w.edit("b.ts", "one", "1");
      w.writeFile("made.ts", "made\n");
      const { id: undo } = ok(await undoFiles(machine, w.store, w.args));
      w.put("a.ts", "one, and the person's\n");
      w.put("made.ts", "the person's own\n");
      const back = await redoFiles(machine, w.store, { ...w.args, id: undo! });
      assert.deepEqual([ok(back).done, whys(back)], [["b.ts"], { "a.ts": "person", "made.ts": "person" }]);
      assert.deepEqual([w.on("a.ts"), w.on("made.ts")], ["one, and the person's\n", "the person's own\n"]);
      // The AI's versions are in no other place.
      const rest = (await lastUndo(w.store, w.args.key))!;
      assert.equal(rest.files, 2);
      w.put("a.ts", "one\n");
      rmSync(`${w.folder}/made.ts`);
      assert.deepEqual(ok(await redoFiles(machine, w.store, { ...w.args, id: rest.id })).done, ["a.ts", "made.ts"]);
      assert.deepEqual([w.on("a.ts"), w.on("made.ts"), await lastUndo(w.store, w.args.key)], ["1\n", "made\n", undefined]);
    });

    test("a file that could not come back does not keep an older undo out of reach", async () => {
      const w = world();
      w.put("a.ts", "one\n");
      w.put("b.ts", "one\n");
      w.say("one");
      w.edit("b.ts", "one", "1");
      const first = ok(await undoFiles(machine, w.store, w.args)).id!;
      w.say("two");
      w.edit("a.ts", "one", "1");
      const second = ok(await undoFiles(machine, w.store, { ...w.args, userUuid: "two" })).id!;
      w.put("a.ts", "the person's\n");
      assert.deepEqual(whys(await redoFiles(machine, w.store, { ...w.args, id: second })), { "a.ts": "person" });
      assert.equal((await lastUndo(w.store, w.args.key))?.id, first);
      assert.deepEqual(ok(await redoFiles(machine, w.store, { ...w.args, id: first })).done, ["b.ts"]);
      assert.equal((await lastUndo(w.store, w.args.key))?.files, 1);
    });

    test("what could not come back is kept with as many undos as there may be", async () => {
      const w = world();
      w.put("a.ts", "one\n");
      w.say("one");
      w.edit("a.ts", "one", "1");
      const undo = ok(await undoFiles(machine, w.store, w.args)).id!;
      const own = readFileSync(`${w.store}/${undo}.json`, "utf8");
      for (let n = 1; n < 20; n++) writeFileSync(`${w.store}/${undo.slice(0, 16)}-${1000 + n}-0000000${(n % 16).toString(16)}.json`, own);
      w.put("a.ts", "the person's\n");
      assert.deepEqual(whys(await redoFiles(machine, w.store, { ...w.args, id: undo })), { "a.ts": "person" });
      const names = readdirSync(w.store);
      assert.equal(names.length, 20);
      assert.ok(names.includes(`${undo.replace(/-\d+-/, "-0-")}.json`));
    });

    test("what a person did before the AI deleted the file, or to its line endings since, is not undone over", async () => {
      const w = world();
      w.put("a.ts", "one\ntwo\n");
      w.put("crlf.ts", "one\r\ntwo\r\n");
      w.say("one");
      w.edit("a.ts", "one", "1");
      w.put("a.ts", "1\ntwo\nthe person's\n");
      w.command("a.ts", null);
      w.edit("crlf.ts", "one", "1");
      w.put("crlf.ts", "1\ntwo\n");
      const result = await undoFiles(machine, w.store, w.args);
      assert.deepEqual([ok(result).done, whys(result)], [[], { "a.ts": "unknown", "crlf.ts": "person" }]);
      assert.equal(w.on("crlf.ts"), "1\ntwo\n");
    });

    test("a file made while its folder is made again is left", async () => {
      const w = world();
      w.put("in/a.ts", "one\n");
      w.say("one");
      w.edit("in/a.ts", "one", "1");
      w.command("in/a.ts", null);
      rmSync(`${w.folder}/in`, { recursive: true });
      const racing: Machine = { ...machine, makeDirs: async (path) => { await machine.makeDirs(path); w.put("in/a.ts", "the person's\n"); } };
      const result = await undoFiles(racing, w.store, w.args);
      assert.deepEqual([ok(result).done, whys(result), w.on("in/a.ts")], [[], { "in/a.ts": "person" }, "the person's\n"]);
    });

    test("a workflow's agents' changes are found in its own folder", async () => {
      const w = world();
      w.put("a.ts", "one\n");
      w.say("one");
      w.track("a.ts");
      w.result({ status: "async_launched", runId: "wf_abc-1" });
      // One of them started one of its own.
      const agent: string[] = [];
      w.edit("a.ts", "one", "1", agent);
      const dir = `${w.recordPath.slice(0, -6)}/subagents/workflows/wf_abc-1`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/agent-x1.jsonl`, `${JSON.stringify({ toolUseResult: { agentId: "y2" } })}\n`);
      writeFileSync(`${w.recordPath.slice(0, -6)}/subagents/agent-y2.jsonl`, `${agent.join("\n")}\n`);
      const unlisted: Machine = { ...machine, allFiles: async () => [] };
      assert.deepEqual(await undoFiles(unlisted, w.store, w.args), { ok: false, reason: "failed" });
      assert.deepEqual([ok(await undoFiles(machine, w.store, w.args)).done, w.on("a.ts")], [["a.ts"], "one\n"]);
    });

    test("a file saved while the undo is at work is left", async () => {
      const w = world();
      w.put("a.ts", "one\n");
      w.say("one");
      w.edit("a.ts", "one", "1");
      w.writeFile("made.ts", "made\n");
      const saving: Machine = {
        ...machine,
        withFiles: (use) => machine.withFiles((files) => use({
          ...files,
          read: async (path) => {
            const bytes = await files.read(path);
            if (path.startsWith(w.folder) && !bytes.includes("person")) writeFileSync(path, "the person's\n");
            return bytes;
          },
        })),
      };
      const result = await undoFiles(saving, w.store, w.args);
      assert.deepEqual([ok(result).done, whys(result)], [[], { "a.ts": "person", "made.ts": "person" }]);
      assert.deepEqual([w.on("a.ts"), w.on("made.ts")], ["the person's\n", "the person's\n"]);
    });

    test("a folder reached through a link: Claude names its files by the real place", async () => {
      const w = world();
      w.put("a.ts", "one\n");
      w.say("one");
      w.edit("a.ts", "one", "1");
      symlinkSync(w.folder, `${w.root}/linked`, "junction");
      const result = ok(await undoFiles(machine, w.store, { ...w.args, folder: `${w.root}/linked` }));
      // Over SSH a Windows PC's shell cannot say the real place: left, not lost.
      if (windows && machine.connection()) assert.deepEqual([result.done, w.on("a.ts")], [[], "1\n"]);
      else assert.deepEqual([result.done, w.on("a.ts")], [["a.ts"], "one\n"]);
    });

    test("a conversation's copies go with it to its new id", async () => {
      const w = world();
      w.put("a.ts", "one\n");
      w.say("one");
      w.edit("a.ts", "one", "1");
      const next = "01a18035-32ea-7882-aea8-6af87bac56f9";
      assert.equal(await copyFileHistory(machine, w.recordPath, next), true);
      assert.deepEqual(readdirSync(`${w.root}/config/file-history/${next}`), readdirSync(w.history));
      assert.equal(await copyFileHistory(machine, w.recordPath, "../x"), false);
    });
  });
}

test("a copy first made after the AI had changed the file is not how it was: named, even when it is the same now", async () => {
  const w = world();
  w.say("one");
  w.command("made.txt", "by a command\n");
  w.say("two");
  w.track("made.txt");
  assert.deepEqual(whys(await undoFiles(localMachine(trash), w.store, w.args)), { "made.txt": "unknown" });
  assert.equal(w.on("made.txt"), "by a command\n");
});

test("a record without the message, or a Claude that kept nothing, undoes nothing", async () => {
  const machine = localMachine(trash);
  const w = world();
  w.put("a.ts", "one\n");
  w.say("one", false);
  w.put("a.ts", "1\n");
  w.result({ filePath: w.native("a.ts"), oldString: "one", newString: "1", structuredPatch: hunks("one\n", "1\n") });
  assert.deepEqual(await undoFiles(machine, w.store, w.args), { ok: false, reason: "no_backup" });
  assert.deepEqual(await undoFiles(machine, w.store, { ...w.args, userUuid: "nope" }), { ok: false, reason: "failed" });
  assert.deepEqual(await undoFiles(machine, w.store, { ...w.args, recordPath: `${w.root}/none.jsonl` }), { ok: false, reason: "failed" });
  assert.equal(w.on("a.ts"), "1\n");
});

test("the newest 20 undos of a folder are kept, another folder's apart", async () => {
  const machine = localMachine(trash);
  const w = world();
  w.put("a.ts", "one\n");
  w.say("one");
  w.edit("a.ts", "one", "1");
  await undoFiles(machine, w.store, { ...w.args, key: "pc/other" });
  let last: string | undefined;
  for (let n = 0; n < 22; n++) {
    w.put("a.ts", "1\n");
    last = ok(await undoFiles(machine, w.store, w.args)).id;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.equal(readdirSync(w.store).length, 21);
  assert.equal((await lastUndo(w.store, w.args.key))?.id, last);
  assert.ok(await lastUndo(w.store, "pc/other"));
});
