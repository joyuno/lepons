/**
 * The renderer's answers to the browser hub (main/browser-drive.ts): a folder's web tabs, and opening or closing one
 * for an AI. An open answers after the new document's dom-ready, so the hub never reads the page it replaced.
 */
import type { TabInfo } from "../main/browser-drive.ts";
import type { DriveRequest } from "../shared/ipc.ts";
import { nextDomReady, sharpen, typingHere, webContentsIdOf, webTabId } from "./web-tab.ts";
import type { PaneLeaf, PaneWeb } from "./workspace.ts";

export interface WebDriveDeps {
  leaves(): PaneLeaf[];
  /** A new web tab in the folder's pane, without taking the keyboard; undefined when there is no room. */
  open(project: string, url: string): PaneWeb | undefined;
  close(web: PaneWeb): void;
}

const FULL = { error: "tabs_full: close a tab with browser_close" };

function tabsOf(leaves: PaneLeaf[], project: string): Array<{ web: PaneWeb; info: TabInfo }> {
  return leaves.filter((leaf) => leaf.project === project).flatMap((leaf) => leaf.tabs.flatMap((tab, index) => tab.kind !== "web" ? [] : [{
    web: tab.web,
    info: { tab: webTabId(tab.web), contentsId: webContentsIdOf(tab.web), title: tab.web.title ?? "", url: tab.web.url, nodeId: tab.web.nodeId, project, active: index === leaf.active },
  }]));
}

export async function answerDrive(deps: WebDriveDeps, request: DriveRequest): Promise<unknown> {
  if (request.op === "close") {
    const found = deps.leaves().flatMap((leaf) => leaf.tabs).find((tab) => tab.kind === "web" && webTabId(tab.web) === request.tab);
    if (found?.kind === "web") deps.close(found.web);
    return undefined;
  }
  if (request.op === "typing") return typingHere();
  if (request.op === "sharpen") return sharpen(request.tab, request.on);
  if (request.op === "tabs") return tabsOf(deps.leaves(), request.project).map(({ info }) => info);
  const old = request.newTab ? undefined : tabsOf(deps.leaves(), request.project).find(({ info }) => info.tab === request.tab)?.web;
  // The tab to navigate is gone (closed meanwhile): never a new one in its place, which the hub would drive without a band.
  if (!request.newTab && !old) return { error: "unknown_tab: call browser_tabs" };
  const web = old ?? deps.open(request.project, request.url);
  if (!web) return FULL;
  const contentsId = await nextDomReady(web, old ? request.url : undefined);
  const info = tabsOf(deps.leaves(), request.project).find((each) => each.web === web)?.info;
  if (!info) return { error: "unknown_tab: call browser_tabs" };
  // Only a dom-ready of this document counts: without one the hub says "still loading".
  return { ...info, contentsId };
}
