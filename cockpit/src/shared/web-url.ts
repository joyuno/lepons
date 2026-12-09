// Address rules for the pane browser: which addresses are the remote PC's dev servers
// (they go through its SSH connection), and what the user typed into the address bar.
import { localNodeId } from "./ipc.ts";

export type RouteFailure = "down" | "prohibited" | "refused" | "unresolved";

// Matched against a WHATWG-normalised hostname (lowercase, dotted IPv4, compressed bracketed IPv6).
// [::ffff:7fxx:xxxx] is IPv4-mapped 127/8. IPv6 ULA (fc00::/7) and link-local (fe80::/10) are left out: not in the spec.
const devHost = /^(?:localhost|.+\.localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|\[::\]|\[::ffff:7f[\da-f]{2}:[\da-f]{1,4}\]|10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+)$/;

const web = (url: string): URL | null => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
  } catch {
    return null;
  }
};

// Takes a bare host as the SOCKS server hands it over: IPv6 may come expanded and unbracketed.
export function isDevHost(host: string): boolean {
  let name = host.endsWith(".") ? host.slice(0, -1) : host;
  if (name.includes(":") && !name.startsWith("[")) name = `[${name}]`;
  try {
    return devHost.test(new URL(`http://${name}`).hostname);
  } catch {
    return false;
  }
}

export function isDevAddress(url: string): boolean {
  const parsed = web(url);
  return !!parsed && isDevHost(parsed.hostname);
}

export function typedToUrl(text: string): { url: string; search: boolean } | null {
  const typed = text.trim();
  if (!typed) return null;
  const search = { url: `https://www.google.com/search?q=${encodeURIComponent(typed)}`, search: true };
  if (/\s/.test(typed)) return search;
  if (typed.toLowerCase() === "about:blank") return { url: "about:blank", search: false };
  const hostPort = /^[^/:]+:\d+(?:[/?#]|$)/.test(typed);
  let candidate: string | null = null;
  if (/^https?:\/\//i.test(typed)) candidate = typed;
  else if (/^[a-z][a-z\d+.-]*:/i.test(typed) && !hostPort) candidate = null; // javascript:, file:, mailto: ...
  else if (typed.includes(".") || hostPort || typed.startsWith("[") || /^localhost(?:[/?#]|$)/i.test(typed)) candidate = `http://${typed}`;
  const parsed = candidate === null ? null : web(candidate);
  return parsed ? { url: withoutCredentials(parsed.href), search: false } : search;
}

// Each character outside [a-z0-9-] becomes _<hex code point>_, so two ids never share a name. Uppercase is escaped
// too: Electron lower-cases the partition folder on disk, and "Bob@h" must not share cookies with "bob@h".
export function partitionFor(nodeId: string): string {
  if (nodeId === localNodeId) return "persist:lepons-web-local";
  return `persist:lepons-web-node-${nodeId.replace(/[^a-z0-9-]/gu, (c) => `_${c.codePointAt(0)!.toString(16)}_`)}`;
}

export function withoutCredentials(url: string): string {
  const parsed = web(url);
  if (!parsed) return url;
  parsed.username = "";
  parsed.password = "";
  return parsed.href;
}

export function hostLabel(url: string): string {
  return web(url)?.host ?? "";
}
