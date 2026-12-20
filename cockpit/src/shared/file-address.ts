// The Lepons file address: `lepons-file://<token>/<path under a root>`. A web tab loads a page through it, so the page's
// own relative images, styles and media resolve. Pure rules, no Node or main imports: the renderer may import this.
export const FILE_SCHEME = "lepons-file";

const slashes = (path: string) => path.replaceAll("\\", "/");
const nfc = (path: string) => slashes(path).normalize("NFC");

/** Whether `cwd` is `folder` or inside it; a drive-letter folder (Windows) ignores case. Same rule as read/sessions.ts `within`. */
function within(cwd: string, folder: string): boolean {
  const windows = /^[A-Za-z]:[\\/]/.test(folder);
  const plain = (path: string) => (windows ? nfc(path).toLowerCase() : nfc(path)).replace(/\/+$/, "");
  const [at, top] = [plain(cwd), plain(folder)];
  return at === top || at.startsWith(`${top}/`);
}

/** The longest registered folder containing `path`, else the file's own folder; forward slashes. */
export function rootFor(path: string, folders: readonly string[]): string {
  const file = slashes(path);
  const best = folders.map(slashes).filter((folder) => within(file, folder)).sort((a, b) => b.length - a.length)[0];
  if (best !== undefined) return best;
  const parent = file.slice(0, Math.max(0, file.lastIndexOf("/")));
  return /^[A-Za-z]:$/.test(parent) || parent === "" ? `${parent}/` : parent;
}

/**
 * `path` is under `root` (rootFor made it so); each segment after the root is percent-encoded. NFC decides only
 * where the root ends: the rest keeps the path's own spelling, since NTFS and Linux do not normalise (a Mac's NFD
 * name is found only as written).
 */
export function addressFor(token: string, root: string, path: string): string {
  const [file, top] = [slashes(path), slashes(root).replace(/\/+$/, "")];
  const rest = within(file, top) ? file.split("/").slice(top.split("/").length) : [file.slice(file.lastIndexOf("/") + 1)];
  return `${FILE_SCHEME}://${token}/${rest.map(encodeURIComponent).join("/")}`;
}

/** The file name a file address ends in (a web tab's label); "" for any other address. */
export function addressName(url: string): string {
  if (!url.startsWith(`${FILE_SCHEME}://`)) return "";
  const name = url.replace(/[?#].*$/s, "").split("/").pop() ?? "";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** The file a URL names under `root`, or undefined when it would leave the root or is malformed. */
export function pathFrom(url: string, root: string): string | undefined {
  const top = slashes(root);
  const afterHost = /^[^:]+:\/\/[^/?#]*(.*)$/s.exec(url)?.[1];
  if (afterHost === undefined) return undefined;
  let relative: string;
  try {
    relative = afterHost.replace(/[?#].*$/s, "").split("/").map(decodeURIComponent).join("/");
  } catch {
    return undefined;
  }
  // Fold . and .. by hand; a .. with nothing left to pop would leave the root.
  const kept: string[] = [];
  for (const segment of slashes(relative).split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment !== "..") kept.push(segment);
    else if (kept.pop() === undefined) return undefined;
  }
  return kept.length === 0 ? top : `${top.replace(/\/+$/, "")}/${kept.join("/")}`;
}

/**
 * The file `url` shows, given that `from` -- an address with the same token -- shows `file`: a page's link to
 * another file under its root keeps the tab's file known. Undefined for any other address.
 */
export function fileAt(from: string, file: string, url: string): string | undefined {
  const token = (address: string) => new RegExp(`^${FILE_SCHEME}://([^/?#]+)`, "i").exec(address)?.[1];
  if (token(from) === undefined || token(from) !== token(url)) return undefined;
  const shown = pathFrom(from, "");
  const path = slashes(file);
  if (shown === undefined || !path.endsWith(shown)) return undefined;
  return pathFrom(url, path.slice(0, path.length - shown.length));
}

const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  avif: "image/avif", ico: "image/x-icon", bmp: "image/bmp", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf",
  otf: "font/otf", pdf: "application/pdf", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", m4v: "video/mp4",
  ogv: "video/ogg", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", m4a: "audio/mp4",
  aac: "audio/aac", flac: "audio/flac", opus: "audio/ogg", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8",
};

export function mimeFor(name: string): string {
  const dot = name.lastIndexOf(".");
  return (dot < 0 ? undefined : MIME[name.slice(dot + 1).toLowerCase()]) ?? "application/octet-stream";
}

/** A single `Range` header against a file of `size` bytes: the inclusive slice, "bad" (answer 416), or undefined (no header). */
export function rangeOf(header: string | null, size: number): { start: number; end: number } | "bad" | undefined {
  if (header === null) return undefined;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!m || (m[1] === "" && m[2] === "")) return "bad";
  let start: number;
  let end = size - 1;
  if (m[1] === "") {
    const n = Number(m[2]);
    if (n === 0) return "bad";
    start = Math.max(0, size - n);
  } else {
    start = Number(m[1]);
    if (m[2] !== "") end = Math.min(end, Number(m[2]));
    if (m[2] !== "" && Number(m[2]) < start) return "bad";
  }
  return start >= size ? "bad" : { start, end };
}
