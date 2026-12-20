// Pure rules for the pane browser's web tab: which error card to show, which AI session
// gets a screenshot or picked element, and the text sent for a picked element.
import { t } from "../i18n/i18n.ts";
import { FILE_SCHEME } from "../shared/file-address.ts";
import { hostLabel, isDevAddress, typedToUrl, type RouteFailure } from "../shared/web-url.ts";

export type CardAction = "retry" | "external" | "reconnect" | "proceed";

// A route failure only ever concerns a dev address: other addresses load from this PC.
export function failureCard(i: { error: string; url: string; route?: RouteFailure; pc?: string }): { text: string; actions: CardAction[] } | undefined {
  const basic: CardAction[] = ["retry", "external"];
  const host = hostLabel(i.url);
  const pc = i.pc ?? "";
  if (i.error === "ERR_ABORTED") return undefined;
  if (i.route === "down") return { text: t("web.pcDown", { pc }), actions: ["reconnect", ...basic] };
  if (i.route === "prohibited") return { text: t("web.forwardBlocked", { pc }), actions: basic };
  if (i.route === "unresolved" || i.error === "ERR_NAME_NOT_RESOLVED") return { text: t("web.noHost", { host }), actions: basic };
  if (i.route === "refused" || i.error === "ERR_CONNECTION_REFUSED") return { text: t("web.noServer", { host }), actions: basic };
  if (i.error.startsWith("ERR_CERT_")) {
    return { text: t("web.badCert"), actions: isDevAddress(i.url) ? [...basic, "proceed"] : ["external"] };
  }
  return { text: t("web.loadFailed", { code: i.error }), actions: basic };
}

// The pane's most recently seen AI session, else the folder's. Unseen counts as 0; a tie keeps the earlier key.
export function pickAiSession(paneKeys: readonly string[], folderKeys: readonly string[], seenAt: ReadonlyMap<string, number>, isAi: (key: string) => boolean): string | undefined {
  const latest = (keys: readonly string[]) => {
    let best: string | undefined;
    for (const key of keys) {
      if (isAi(key) && (best === undefined || (seenAt.get(key) ?? 0) > (seenAt.get(best) ?? 0))) best = key;
    }
    return best;
  };
  return latest(paneKeys) ?? latest(folderKeys);
}

export function pickedBlock(p: { selector: string; url: string; html: string; truncated: boolean; styles: Record<string, string> }, imagePath?: string): string {
  const lines = [`${t("web.pickHead")} ${p.selector} · ${p.url}`, p.html];
  if (p.truncated) lines.push(t("web.pickCut"));
  lines.push(`${t("web.pickStyles")} ${Object.entries(p.styles).map(([name, value]) => `${name}: ${value}`).join("; ")}`);
  if (imagePath) lines.push(imagePath);
  return lines.join("\n");
}

/**
 * The address box's text. A file's tab shows its path, focused or not: its address carries a token, and Enter on it
 * would go nowhere useful. Another page shows its host, and its address while focused. `pc`: another PC's name.
 */
export function addressText(web: { url: string; file?: string }, focused: boolean, pc?: string): string {
  if (focused && web.file === undefined) return web.url === "about:blank" ? "" : web.url;
  const host = web.file ?? hostLabel(web.url);
  return host && pc ? `${host} · ${pc}` : host;
}

/** What Enter in the box does: "file", the file's path as shown, loads the file again; a file address goes as typed, never to a search. */
export function enterAddress(typed: string, web: { url: string; file?: string }, pc?: string): "file" | { url: string } | null {
  const text = typed.trim();
  if (web.file !== undefined && (text === addressText(web, true, pc) || text === web.file)) return "file";
  if (text.toLowerCase().startsWith(`${FILE_SCHEME}:`)) return { url: text };
  return typedToUrl(text);
}
