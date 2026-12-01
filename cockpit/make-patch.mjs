// Run after electron-builder: this build's app-only patch, under the name an install of the same
// runtime looks for (src/main/app-patch.ts). It goes up to the release beside the installer.
// Windows: the packaged app.asar inside a small silent NSIS exe, so it is code-signed with the
// installer (an update never runs code that skipped signing); it writes only <dir>/app.asar.new,
// <dir> read from LEPONS_PATCH_DIR, and Lepons moves it into place on quit. Mac: the gzipped archive.
import { execFileSync } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { PATCH_DIR_ENV, patchAssetName, runtimeFingerprint } from "./src/main/app-patch.ts";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
// electron-builder's output for this machine, which is what dist:win and
// dist:mac build for.
const asar = process.platform === "win32"
  ? "release/win-unpacked/resources/app.asar"
  : `release/mac${process.arch === "arm64" ? "-arm64" : ""}/Lepons.app/Contents/Resources/app.asar`;
if (!existsSync(asar)) {
  console.error(`make-patch: no ${asar}, no patch made`);
  process.exit(1);
}
const name = patchAssetName(version, process.platform, process.arch, runtimeFingerprint("."));

if (process.platform === "win32") {
  // The makensis electron-builder itself just used, from its cache.
  const require = createRequire(import.meta.url);
  const { getMakeNsisPath } = require("app-builder-lib/out/toolsets/windows.js");
  const makensis = await getMakeNsisPath(undefined, undefined);
  // VIProductVersion takes four numbers: a beta's "-beta.n" is dropped there, kept in ProductVersion.
  const numeric = `${version.split("-")[0]}.0`;
  const script = `Unicode true
SilentInstall silent
RequestExecutionLevel user
SetCompressor /SOLID lzma
Name "Lepons"
OutFile "${resolve("release", name)}"
VIProductVersion "${numeric}"
VIAddVersionKey "ProductName" "Lepons"
VIAddVersionKey "ProductVersion" "${version}"
VIAddVersionKey "FileVersion" "${version}"
VIAddVersionKey "FileDescription" "Lepons app update"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 joyuno"
Function .onInit
  ReadEnvStr $INSTDIR ${PATCH_DIR_ENV}
  StrCmp $INSTDIR "" 0 +3
    SetErrorLevel 2
    Quit
FunctionEnd
Section
  SetOutPath "$INSTDIR"
  ClearErrors
  File "/oname=app.asar.new" "${resolve(asar)}"
  IfErrors 0 +2
    SetErrorLevel 3
SectionEnd
`;
  const nsi = resolve("release", "patch.nsi");
  writeFileSync(nsi, script);
  try {
    execFileSync(makensis.path, ["-V2", nsi], { env: { ...process.env, ...(makensis.env ?? {}) }, stdio: "inherit" });
  } finally {
    rmSync(nsi, { force: true });
  }
} else {
  await pipeline(createReadStream(asar), createGzip({ level: 9 }), createWriteStream(`release/${name}`));
}
console.log(`make-patch: release/${name}`);
