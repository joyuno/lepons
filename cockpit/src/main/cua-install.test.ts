import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";

import { CUA_NO_UPDATE, CUA_PIN } from "./cua-pin.ts";
import { cuaDir, exeIntact, installCua, signedBy, type InstallDeps } from "./cua-install.ts";

const SUBJECT = 'CN="Cua AI, Inc.", O="Cua AI, Inc.", L=San Francisco, S=California, C=US';
const staged = join("D.new", CUA_PIN.exe);

const good = (over: Partial<InstallDeps> = {}): InstallDeps & { log: string[] } => {
  const log: string[] = [];
  return {
    log,
    download: async () => { log.push("download"); },
    unzip: async (zip, dir) => { log.push(`unzip:${zip}>${dir}`); },
    hash: async (file) => { log.push(`hash:${file}`); return CUA_PIN.exeSha256; },
    signature: async (file) => { log.push(`signature:${file}`); return { status: "Valid", subject: SUBJECT }; },
    remove: async (path) => { log.push(`remove:${path}`); },
    rename: async (from, to) => { log.push(`rename:${from}>${to}`); },
    ...Object.fromEntries(Object.entries(over).map(([k, f]) => [k, async (...a: unknown[]) => {
      log.push(k);
      return (f as (...a: unknown[]) => unknown)(...a);
    }])),
  } as InstallDeps & { log: string[] };
};

test("download, unzip into a side folder, exe hash, signature, then rename into place", async () => {
  const deps = good();
  const done = await installCua("D", deps, () => {}, "win32-x64");
  assert.deepEqual(done, { ok: true, exe: join("D", CUA_PIN.exe) });
  assert.deepEqual(deps.log, [
    "remove:D.new", "download", "unzip:D.zip>D.new", `hash:${staged}`, `signature:${staged}`,
    "remove:D", "rename:D.new>D", "remove:D.zip",
  ]);
});

test("a bad zip stops before unzip, and nothing is left", async () => {
  const deps = good({ download: async () => { throw new Error("checksum does not match the release"); } });
  assert.deepEqual(await installCua("D", deps, () => {}, "win32-x64"), { ok: false, error: "download" });
  assert.ok(!deps.log.some((l) => l.startsWith("unzip")));
  for (const p of ["remove:D.new", "remove:D", "remove:D.zip"]) assert.ok(deps.log.includes(p), p);
  assert.ok(!deps.log.some((l) => l.startsWith("rename")));
});

test("an unzip failure is its own error", async () => {
  const deps = good({ unzip: async () => { throw new Error("no entry"); } });
  assert.deepEqual(await installCua("D", deps, () => {}, "win32-x64"), { ok: false, error: "unzip" });
  assert.ok(!deps.log.some((l) => l.startsWith("hash") || l.startsWith("rename")));
});

test("a changed exe is never asked about its signature, and the folder goes", async () => {
  for (const hash of [async () => "00", async () => { throw new Error("gone"); }]) {
    const deps = good({ hash });
    assert.deepEqual(await installCua("D", deps, () => {}, "win32-x64"), { ok: false, error: "exe_hash" });
    assert.ok(!deps.log.some((l) => l.startsWith("signature") || l.startsWith("rename")));
    assert.ok(deps.log.includes("remove:D") && deps.log.includes("remove:D.zip"));
  }
});

test("an invalid or foreign signature fails and the folder goes", async () => {
  for (const sig of [{ status: "NotSigned" }, { status: "Valid", subject: 'CN="Evil, Inc."' }, { status: "HashMismatch", subject: SUBJECT }]) {
    const deps = good({ signature: async () => sig });
    assert.deepEqual(await installCua("D", deps, () => {}, "win32-x64"), { ok: false, error: "signature" });
    assert.ok(!deps.log.some((l) => l.startsWith("rename")));
    assert.ok(deps.log.includes("remove:D.new") && deps.log.includes("remove:D"));
  }
});

test("only x64 Windows installs; elsewhere nothing is downloaded", async () => {
  for (const host of ["win32-arm64", "darwin-arm64", "linux-x64"]) {
    const deps = good();
    assert.deepEqual(await installCua("D", deps, () => {}, host), { ok: false, error: "unsupported" });
    assert.deepEqual(deps.log, []);
  }
});

test("signedBy reads the CN, quoted or not", () => {
  assert.equal(signedBy(SUBJECT, "Cua AI, Inc."), true);
  assert.equal(signedBy("CN=Cua AI, Inc., O=Cua AI", "Cua AI, Inc."), true);
  assert.equal(signedBy('CN="Cua AI, Inc."', "Cua AI, Inc."), true);
  assert.equal(signedBy('CN="Cua AI, Inc. Evil"', "Cua AI, Inc."), false);
  assert.equal(signedBy('CN="Cua AI, Inc.Evil", O=x', "Cua AI, Inc."), false);
  assert.equal(signedBy('O="Cua AI, Inc.", CN=Other', "Cua AI, Inc."), false);
  assert.equal(signedBy('O="x, CN=Cua AI, Inc.", CN=Evil', "Cua AI, Inc."), false);
  assert.equal(signedBy(undefined, "Cua AI, Inc."), false);
});

test("exeIntact compares with the pin every time", async () => {
  assert.equal(await exeIntact("E", async () => CUA_PIN.exeSha256), true);
  assert.equal(await exeIntact("E", async () => "00"), false);
  assert.equal(await exeIntact("E", async () => { throw new Error("ENOENT"); }), false);
});

test("the pin is filled in", () => {
  for (const v of [CUA_PIN.zip.sha256, CUA_PIN.exeSha256]) assert.match(v, /^[0-9a-f]{64}$/);
  assert.equal(CUA_PIN.zip.size, 33_123_061);
  assert.equal(CUA_PIN.zip.url, `https://github.com/trycua/cua/releases/download/${CUA_PIN.tag}/${CUA_PIN.zip.name}`);
  assert.equal(cuaDir("U"), join("U", "cua-driver", "0.73.3"));
  assert.equal(CUA_NO_UPDATE.env.CUA_DRIVER_RS_UPDATE_CHECK, "false");
  assert.equal(CUA_NO_UPDATE.env.CUA_DRIVER_RS_TELEMETRY_ENABLED, "false");
});

test("a replace that cannot finish (locked exe, scanner) is an install failure, not a throw", async () => {
  const renaming = good();
  const rename = renaming.rename;
  renaming.rename = async (from, to) => { await rename(from, to); throw Object.assign(new Error("EPERM"), { code: "EPERM" }); };
  assert.deepEqual(await installCua("D", renaming, () => {}, "win32-x64"), { ok: false, error: "install" });
  assert.equal(renaming.log.filter((l) => l.startsWith("rename")).length, 3, "retried");
  assert.ok(renaming.log.includes("remove:D.zip"));
  assert.equal(renaming.log.at(-2), "remove:D.new", "the side folder goes");

  const removing = good();
  const remove = removing.remove;
  removing.remove = async (path) => { await remove(path); if (path === "D" || path === "D.zip") throw new Error("EBUSY"); };
  assert.deepEqual(await installCua("D", removing, () => {}, "win32-x64"), { ok: false, error: "install" });
  assert.ok(!removing.log.some((l) => l.startsWith("rename")));
  assert.ok(removing.log.includes("remove:D.zip"));
});
