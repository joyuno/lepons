import type { MapState } from "../shared/ipc.ts";
import { t } from "../i18n/i18n.ts";
import { attachHover } from "./hover.ts";
import { agents, type AgentKind } from "../agent/agents.ts";

export interface MapActions {
  grant(repoWireId: string, consumerNodeId: string): Promise<void>;
  setMcpAgents(nodeId: string, agents: AgentKind[]): Promise<void>;
  revoke(repoWireId: string, consumerNodeId: string): Promise<void>;
  /** Stops suggesting a share. */
  dismiss(repoWireId: string, consumerNodeId: string): void;
}

/** A change to what a PC reads that is still being applied there, or that failed. */
export type ApplyState = { kind: "busy" } | { kind: "failed"; detail: string; retry: () => void };

const svgNamespace = "http://www.w3.org/2000/svg";

/** Fixed column pitch so the auto-layout grid stays regular; card heights still vary. */
const CARD_W = 224;
// Room between columns for a trunk to split into its branches and carry its label.
const GAP_X = 160;
const GAP_Y = 48;
/** Column gap when no PCs with lines sit next to each other: they are a column apart, or there are none. */
const PACK_GAP_X = 64;
/** How far the gaps may grow to spread the cards over a wide or tall map. */
const MAX_GAP_X = 400;
const MAX_GAP_Y = 160;
// Matches .mapPad's own padding: absolutely-positioned cards ignore a container's
// CSS padding as a positioning inset, so the same numbers are re-applied here in JS.
const PAD_X = 28;
const PAD_Y = 26;
/** Extra canvas beyond the content bounds, so panning always has room. */
const PAN_SLACK = 240;

/**
 * Where each card currently sits, keyed by node id.
 *
 * `renderMap` rebuilds every card from scratch on every call (a grant or
 * revoke only ever touches `state.edges`), so an arrangement the operator
 * dragged into place has to survive that rebuild somewhere outside the DOM.
 * This module is a per-window singleton, so module scope is a safe enough
 * home for it without a new storage layer.
 */
const layout = new Map<string, { x: number; y: number }>();
/**
 * Cards the operator moved by hand; the automatic layout leaves those alone.
 * Only these are kept across launches -- the rest are laid out afresh anyway.
 * Read on the first render, not at import, which the layout tests do in Node.
 */
const placedByHand = new Set<string>();
let placedRead = false;
const savePlaced = (): void =>
  localStorage.setItem("mapPlaced", JSON.stringify(Object.fromEntries([...placedByHand].map((id) => [id, layout.get(id)]))));
/**
 * How the operator bent each line or moved each fan's hub, by key, in board
 * units (unzoomed), with the PCs it is between -- kept across launches like
 * the cards, and dropped with a PC like them. Read on the first render.
 */
let bends = new Map<string, Bend>();
let bendsRead = false;
const saveBends = (): void => localStorage.setItem("mapBends", JSON.stringify(Object.fromEntries(bends)));
/** The latest edge drawing: a drag that outlives a rebuilt map draws into the new one. */
let redrawEdges: (() => void) | undefined;
/** Taps on lines, handles and hubs: double ones, and a line's cut held until it cannot be one. */
const taps = tapper();

interface Point {
  x: number;
  y: number;
}

/** A saved bend or hub move, and the PCs whose line or hub it belongs to. */
export interface Bend extends Point {
  pcs: string[];
}

type Side = "left" | "right" | "top" | "bottom";

interface DragState {
  startClientX: number;
  startClientY: number;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  frameScheduled: boolean;
}

/**
 * The sharing map.
 *
 * A line is a grant, not a picture of one: dragging a repository onto a node
 * creates the permission and clicking a line removes it. Nothing here is
 * decorative, because a diagram that merely describes configuration is the
 * thing that goes quietly out of date.
 */
export function renderMap(
  host: HTMLElement,
  state: MapState,
  actions: MapActions,
  sessionPreviews: Map<string, string>,
  zoom: number,
  applying: ReadonlyMap<string, ApplyState> = new Map(),
): void {
  // Agent data is no longer drawn: its chips and lines made the map look busy.
  // ponytail: drop once shared/ipc.ts no longer has RepoKind "agentData".
  state = { ...state, repos: state.repos.filter((repo) => repo.kind !== "agentData") };
  if (!placedRead) {
    placedRead = true;
    // A bad saved value must not keep the map from drawing: skip it.
    try {
      const saved = JSON.parse(localStorage.getItem("mapPlaced") ?? "{}") as Record<string, { x?: unknown; y?: unknown } | null>;
      for (const [id, pos] of Object.entries(saved)) {
        if (!Number.isFinite(pos?.x) || !Number.isFinite(pos?.y)) continue;
        layout.set(id, { x: pos!.x as number, y: pos!.y as number });
        placedByHand.add(id);
      }
    } catch { /* not ours: start unplaced */ }
  }
  host.replaceChildren();
  // A hovered chip's mouseleave never fires once it is gone (a drag-to-share
  // redraws mid-hover): its dim must not outlive it on this lasting element.
  host.classList.remove("mapHot");
  // This PC's entry is there from the first start (main's default 총괄): with no other PC and no folder, nothing is set up yet.
  if (state.nodes.every((node) => node.kind === "local") && state.repos.length === 0) {
    const empty = document.createElement("div");
    empty.className = "mapEmpty";
    empty.textContent = t("map.empty");
    host.append(empty);
    return;
  }

  // A node the operator removed should not leave its position behind forever.
  const liveIds = new Set(state.nodes.map((node) => node.id));
  for (const id of [...layout.keys()]) {
    if (!liveIds.has(id)) layout.delete(id);
  }
  if ([...placedByHand].some((id) => !liveIds.has(id))) {
    for (const id of [...placedByHand]) if (!liveIds.has(id)) placedByHand.delete(id);
    savePlaced();
  }
  // Bends go with their PCs, not their lines: a share cut and made again
  // gets the shape the operator gave it back.
  let savedBends: unknown = Object.fromEntries(bends);
  if (!bendsRead) {
    bendsRead = true;
    try { savedBends = JSON.parse(localStorage.getItem("mapBends") ?? "{}"); } catch { /* not ours: none bent */ }
  }
  bends = keptBends(savedBends, liveIds);
  if (typeof savedBends === "object" && savedBends !== null && Object.keys(savedBends).length !== bends.size) saveBends();

  const board = document.createElement("div");
  board.className = "mapBoard mapPad";
  // What an arrow means, said once where every arrow can be seen: the
  // direction was the one thing operators kept guessing at. After the board
  // so it can stick to the view's bottom edge, clear of the top-left cards.
  const legend = document.createElement("div");
  legend.className = "mapLegend";
  const legendText = document.createElement("span");
  legendText.textContent = t("map.legend");
  legend.append(legendText);
  host.append(board, legend);

  // The SVG comes AFTER the board in the DOM, so edges paint over it and
  // stay hoverable/clickable -- underneath, the board (a full-area element)
  // swallowed every pointer event aimed at a line, which silently killed
  // click-to-revoke. The svg root itself is pointer-events:none; only the
  // strokes take events, so card and canvas gestures pass through.
  const lines = document.createElementNS(svgNamespace, "svg");
  lines.classList.add("mapLines");
  host.append(lines);

  // Dragging the empty canvas pans the whole map -- the gesture every
  // freely-positionable board teaches. Card drags never reach here: their
  // pointerdown starts on a .mapCard descendant, which this guard skips.
  let pan: { startX: number; startY: number; left: number; top: number } | null = null;
  board.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest(".mapCard")) return;
    board.setPointerCapture(event.pointerId);
    pan = { startX: event.clientX, startY: event.clientY, left: host.scrollLeft, top: host.scrollTop };
    document.body.classList.add("mapDragging");
  });
  board.addEventListener("pointermove", (event) => {
    if (!pan) return;
    host.scrollLeft = pan.left - (event.clientX - pan.startX);
    host.scrollTop = pan.top - (event.clientY - pan.startY);
  });
  const endPan = (event: PointerEvent): void => {
    if (!pan) return;
    board.releasePointerCapture(event.pointerId);
    pan = null;
    document.body.classList.remove("mapDragging");
  };
  board.addEventListener("pointerup", endPan);
  board.addEventListener("pointercancel", endPan);

  const cards = new Map<string, HTMLElement>();
  const chips = new Map<string, HTMLElement>();

  for (const node of state.nodes) {
    const card = document.createElement("div");
    card.className = "mapCard";

    const head = document.createElement("div");
    head.className = "mapCardHead";
    // One dot only: the activity lamp (same .lamp/.lamp.live the rail uses).
    // A second sharing-state dot used to sit next to it and read as a
    // duplicate "working" indicator -- removed on direct user feedback.
    const activity = document.createElement("span");
    activity.className = "lamp" + (node.active ? " live" : "");
    if (node.active) {
      const preview = [...sessionPreviews.entries()].find(
        ([key]) => key === node.id || key.startsWith(node.id + "::"),
      )?.[1];
      attachHover(activity, () => preview ?? t("state.ready"));
    }
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = node.label;
    const kind = document.createElement("span");
    kind.className = "kindTag";
    kind.textContent = node.kind === "local" ? "LOCAL" : "SSH";
    head.append(activity, name, kind);
    card.append(head);
    // Which of this PC's agents get what is shared to it, one switch each:
    // only on a PC something is shared to, the one place it means anything.
    if (state.edges.some((edge) => edge.consumerNodeId === node.id)) {
      const row = document.createElement("div");
      row.className = "mapAgents";
      const label = document.createElement("span");
      label.textContent = t("map.mcpFor");
      row.append(label);
      // Only the agents that are on: all five did not fit a card and stood one letter per line.
      // The rest wait behind "+", which turns into them in place.
      const switchFor = (agent: AgentKind): HTMLButtonElement => {
        const on = node.mcpAgents.includes(agent);
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = `agentTag ${agent}` + (on ? " on" : " off");
        toggle.textContent = agents[agent].short;
        attachHover(toggle, () => t(on ? "map.mcpOn" : "map.mcpOff", { agent: toggle.textContent ?? agent }));
        toggle.addEventListener("pointerdown", (event) => event.stopPropagation());
        toggle.addEventListener("click", () => {
          const next = on ? node.mcpAgents.filter((other) => other !== agent) : [...node.mcpAgents, agent];
          void actions.setMcpAgents(node.id, next);
        });
        return toggle;
      };
      const all = Object.keys(agents) as AgentKind[];
      for (const agent of all.filter((kind) => node.mcpAgents.includes(kind))) row.append(switchFor(agent));
      const off = all.filter((kind) => !node.mcpAgents.includes(kind));
      if (off.length) {
        const more = document.createElement("button");
        more.type = "button";
        more.className = "agentTag more";
        more.textContent = "+";
        attachHover(more, () => t("map.mcpMore"));
        more.addEventListener("pointerdown", (event) => event.stopPropagation());
        more.addEventListener("click", () => more.replaceWith(...off.map(switchFor)));
        row.append(more);
      }
      card.append(row);
    }
    // Registering on another PC takes seconds; without this the line or the
    // switch looked as if nothing had happened, and was clicked again.
    const apply = applying.get(node.id);
    if (apply?.kind === "busy") {
      const busy = document.createElement("div");
      busy.className = "mapApplying";
      busy.textContent = t("map.applying");
      card.append(busy);
    } else if (apply?.kind === "failed") {
      const failed = document.createElement("button");
      failed.type = "button";
      failed.className = "warn mapApplyFailed";
      failed.textContent = t("map.applyFailed");
      if (apply.detail) attachHover(failed, () => apply.detail);
      failed.addEventListener("pointerdown", (event) => event.stopPropagation());
      failed.addEventListener("click", apply.retry);
      card.append(failed);
    }
    if (node.reconnecting) {
      const down = document.createElement("div");
      down.className = "warn";
      down.textContent = t("share.reconnecting");
      card.append(down);
    }

    // Card repositioning runs on Pointer Events, a separate pipeline from the
    // native HTML5 drag-and-drop below (chip -> card grants), so the two
    // never compete for the same gesture.
    let dragState: DragState | null = null;

    const applyDragFrame = (): void => {
      if (!dragState) return;
      dragState.frameScheduled = false;
      const x = dragState.startX + dragState.dx;
      const y = dragState.startY + dragState.dy;
      layout.set(node.id, { x, y });
      card.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      resizeBoard(host, board, cards, zoom);
      drawEdges(host, lines, state, cards, chips, actions, zoom);
    };

    head.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      head.setPointerCapture(event.pointerId);
      const pos = layout.get(node.id) ?? { x: 0, y: 0 };
      dragState = {
        startClientX: event.clientX,
        startClientY: event.clientY,
        startX: pos.x,
        startY: pos.y,
        dx: 0,
        dy: 0,
        frameScheduled: false,
      };
      card.classList.add("dragging");
      document.body.classList.add("mapDragging");
    });
    head.addEventListener("pointermove", (event) => {
      if (!dragState) return;
      dragState.dx = event.clientX - dragState.startClientX;
      dragState.dy = event.clientY - dragState.startClientY;
      if (!dragState.frameScheduled) {
        dragState.frameScheduled = true;
        requestAnimationFrame(applyDragFrame);
      }
    });
    const endDrag = (event: PointerEvent): void => {
      if (!dragState) return;
      if (dragState.dx !== 0 || dragState.dy !== 0) {
        placedByHand.add(node.id);
        savePlaced();
      }
      head.releasePointerCapture(event.pointerId);
      card.classList.remove("dragging");
      document.body.classList.remove("mapDragging");
      dragState = null;
    };
    head.addEventListener("pointerup", endDrag);
    head.addEventListener("pointercancel", endDrag);

    const owned = state.repos.filter((repo) => repo.ownerNodeId === node.id);
    if (owned.length === 0) {
      const none = document.createElement("div");
      none.className = "mapNoRepo";
      none.textContent = t("map.noRepo");
      card.append(none);
    }
    if (owned.length > 0) {
      const header = document.createElement("div");
      header.className = "mapGroupHead";
      header.textContent = t("map.folders");
      card.append(header);
      for (const repo of owned) {
        const chip = document.createElement("div");
        chip.className = "mapRepo";
        chip.dataset.repos = repo.wireId;
        const chipName = document.createElement("span");
        chipName.className = "mapRepoName";
        chipName.textContent = repo.label;
        // Shown when no PC can read it, or the hovered line's reader cannot.
        const noShare = document.createElement("span");
        noShare.className = "mapNoShare";
        noShare.textContent = t("map.notShared");
        chip.append(chipName, noShare);
        chip.draggable = true;
        attachHover(chip, () => t("map.dragHint"));
        chip.addEventListener("mouseenter", () => lightUp(host, repo.wireId));
        chip.addEventListener("mouseleave", () => lightUp(host, undefined));
        chip.addEventListener("dragstart", (event) => {
          event.dataTransfer?.setData("text/plain", repo.wireId);
          chip.classList.add("dragging");
        });
        chip.addEventListener("dragend", () => chip.classList.remove("dragging"));
        chips.set(repo.wireId, chip);
        card.append(chip);
      }
    }

    // A node cannot be granted its own repository, so it does not accept one:
    // refusing the drop is clearer than accepting it and silently doing nothing.
    card.addEventListener("dragover", (event) => {
      const wireId = event.dataTransfer?.getData("text/plain");
      if (wireId && state.repos.find((r) => r.wireId === wireId)?.ownerNodeId === node.id) return;
      event.preventDefault();
      card.classList.add("dropTarget");
    });
    card.addEventListener("dragleave", () => card.classList.remove("dropTarget"));
    card.addEventListener("drop", (event) => {
      event.preventDefault();
      card.classList.remove("dropTarget");
      const wireId = event.dataTransfer?.getData("text/plain");
      if (!wireId) return;
      const repo = state.repos.find((candidate) => candidate.wireId === wireId);
      if (!repo || repo.ownerNodeId === node.id) return;
      void actions.grant(wireId, node.id);
    });

    cards.set(node.id, card);
    board.append(card);
  }

  // Two-pass: every card is in the DOM (stacked invisibly at 0,0) so its real
  // height can be measured, then positions -- stored ones reused verbatim, new
  // ones from the auto-layout grid -- are assigned and applied together.
  assignGridLayout(host, state, cards, zoom);
  for (const node of state.nodes) {
    const pos = layout.get(node.id);
    const card = cards.get(node.id);
    if (!pos || !card) continue;
    card.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
  }
  resizeBoard(host, board, cards, zoom);

  // Positions only exist after layout, so the edges are drawn on the next frame.
  requestAnimationFrame(() => drawEdges(host, lines, state, cards, chips, actions, zoom));
}

/**
 * Positions for every card the operator has not placed by hand, from the
 * view's room in board units (see `gridLayout`).
 */
function assignGridLayout(host: HTMLElement, state: MapState, cards: Map<string, HTMLElement>, zoom: number): void {
  // The board is scaled by the zoom from its top-left corner, so a zoomed-out
  // board has the view's room in board units: unscaled, it was laid out for
  // the full view and then shrunk into its top-left part.
  // Zoomed in, it only magnifies: the layout stays the one made for zoom 1.
  const room = Math.min(zoom, 1);
  // Every card the operator has not moved is laid out again, so a new line
  // on the map pulls its two PCs together instead of leaving them where the
  // list order put them.
  for (const id of [...layout.keys()]) if (!placedByHand.has(id)) layout.delete(id);
  const heights = new Map([...cards].map(([id, card]) => [id, card.offsetHeight]));
  const owner = new Map(state.repos.map((repo) => [repo.wireId, repo.ownerNodeId]));
  const links = state.edges.flatMap((edge) => {
    const from = owner.get(edge.repoWireId);
    return from === undefined ? [] : [[from, edge.consumerNodeId] as [string, string]];
  });
  const at = gridLayout({
    ids: state.nodes.map((node) => node.id),
    heights,
    links,
    fixed: [...layout].map(([id, pos]) => ({ id, ...pos, h: heights.get(id) ?? 0 })),
    availW: host.clientWidth / room - PAD_X * 2,
    availH: host.clientHeight / room - PAD_Y * 2,
  });
  for (const [id, pos] of at) layout.set(id, pos);
}

/**
 * Where the cards not in `fixed` go, following how the operator arranges
 * the map by hand when left to it:
 * - PCs with lines come first, at the top. When three columns fit, they sit
 *   a column apart and the empty column between them carries the trunks,
 *   hubs and labels; side by side in adjacent columns those were squeezed
 *   into the gap and ran over each other.
 * - PCs without lines are packed below them, every column and the plain row
 *   gap, so they take no room where the lines are.
 * - Columns line up on one pitch, and each row is as tall as its tallest
 *   card, so rows never overlap.
 * `fixed`: cards the operator placed; never covered, and then nothing is
 * re-centred or restacked around them. `ids` are every PC, in list order.
 */
export function gridLayout(input: {
  ids: readonly string[];
  heights: ReadonlyMap<string, number>;
  links: ReadonlyArray<readonly [string, string]>;
  fixed: readonly (Occupied & { id: string })[];
  availW: number;
  availH: number;
}): Map<string, Point> {
  const { ids, heights, links, fixed, availW, availH } = input;
  const height = (id: string) => heights.get(id) ?? 0;
  const known = new Set(ids);
  const linked = new Set(links.filter(([a, b]) => a !== b && known.has(a) && known.has(b)).flat());
  const pinned = new Set(fixed.map((card) => card.id));
  const order = connectedFirst(ids, links).filter((id) => !pinned.has(id));
  const top = order.filter((id) => linked.has(id));
  const rest = order.filter((id) => !linked.has(id));
  const out = new Map<string, Point>();
  if (order.length === 0) return out;

  const fit = (gap: number) => Math.max(1, Math.floor((availW + gap) / (CARD_W + gap)));
  const channel = linked.size > 1 && fit(PACK_GAP_X) >= 3;
  // Linked PCs in adjacent columns need the gap itself for their lines.
  const adjacent = linked.size > 1 && !channel;
  const minGap = adjacent ? GAP_X : PACK_GAP_X;
  const perRow = (cols: number) => (channel ? Math.ceil(cols / 2) : cols);
  let columns = fit(minGap);
  // No wider than the cards need: two PCs are not spread over five columns.
  columns = Math.min(columns, Math.max(
    1,
    channel ? 2 * Math.min(perRow(columns), top.length) - 1 : Math.min(columns, top.length),
    Math.min(columns, rest.length),
  ));
  // Exactly one empty column between linked PCs, out to both edges: an odd
  // count, linked on every other one (3 -> 0,2; 5 -> 0,2,4). With 4, two
  // empty columns put them twice the hand layout's distance apart.
  if (channel && columns > 2 && columns % 2 === 0) columns -= 1;
  const across = perRow(columns);
  const linkCols = Array.from({ length: across }, (_, i) => i * 2);
  // A channel is at most the widest gap adjacent columns get, so linked PCs
  // never end up a window apart; packed rows need no more than that either.
  const gapX = fillGap(availW, columns * CARD_W, columns, minGap, adjacent ? MAX_GAP_X : (MAX_GAP_X - CARD_W) / 2);
  const pitch = CARD_W + gapX;

  const tallTop = Math.max(0, ...top.map(height));
  const tallRest = Math.max(0, ...rest.map(height));
  const rowsTop = Math.ceil(top.length / across);
  const rowsRest = Math.ceil(rest.length / columns);
  const restH = rowsRest * tallRest + Math.max(0, rowsRest - 1) * GAP_Y;
  // The linked rows (and the step down to the packed ones) spread to fill the view.
  const gapY = fillGap(availH - restH, rowsTop * tallTop, rowsTop + (rowsRest > 0 ? 1 : 0), GAP_Y, MAX_GAP_Y);
  const gridW = columns * CARD_W + (columns - 1) * gapX;
  const gridH = rowsTop * tallTop + Math.max(0, rowsTop - 1) * gapY + (rowsTop > 0 && rowsRest > 0 ? gapY : 0) + restH;
  // Absolutely-positioned cards ignore the container's CSS padding as an
  // inset, so the origin is measured from the unpadded edge and the padding
  // re-added -- not clamped to it.
  const originX = PAD_X + Math.max(0, (availW - gridW) / 2);
  const originY = PAD_Y + Math.max(0, (availH - gridH) / 2);

  // Linked: as few lines through other cards as possible, then short ones;
  // past the search, connectedFirst's order into the first free slots.
  const taken: Occupied[] = [...fixed];
  const topSlots: Point[] = [];
  for (let row = 0; row < top.length; row++) {
    for (const col of linkCols) topSlots.push({ x: originX + col * pitch, y: originY + row * (tallTop + gapY) });
  }
  const searched = placeClear(top, heights, topSlots, fixed, links);
  for (const id of top) {
    const spot = searched?.get(id) ?? firstFreeSlot(topSlots, height(id), taken);
    out.set(id, spot);
    taken.push({ ...spot, h: height(id) });
  }

  // The rest, packed under the linked rows laid out here; a card placed by
  // hand only keeps them off the spot it covers. With every linked PC placed
  // by hand, those cards are the line area, and the rest go under them.
  const lineArea = top.length > 0
    ? top.map((id) => ({ ...out.get(id)!, h: height(id) }))
    : fixed.filter((card) => linked.has(card.id));
  const restTop = lineArea.length > 0 ? Math.max(...lineArea.map((card) => card.y + card.h)) + gapY : originY;
  const restSlots: Point[] = [];
  for (let row = 0; row < rest.length; row++) {
    for (let col = 0; col < columns; col++) restSlots.push({ x: originX + col * pitch, y: restTop + row * (tallRest + GAP_Y) });
  }
  for (const id of rest) {
    const spot = firstFreeSlot(restSlots, height(id), taken);
    out.set(id, spot);
    taken.push({ ...spot, h: height(id) });
  }
  if (fixed.length > 0) return out;

  // Nothing placed by hand: each row as tall as its own tallest card, then
  // the whole map centred in the view.
  let y = 0;
  let started = false;
  for (const [band, gap] of [[top, gapY], [rest, GAP_Y]] as const) {
    const rows = [...new Set(band.map((id) => out.get(id)!.y))]
      .sort((p, q) => p - q)
      .map((row) => band.filter((id) => out.get(id)!.y === row));
    for (const inRow of rows) {
      if (started) y += inRow === rows[0] ? gapY : gap;
      started = true;
      for (const id of inRow) out.set(id, { x: out.get(id)!.x, y });
      y += Math.max(...inRow.map(height));
    }
  }
  const left = Math.min(...[...out.values()].map((pos) => pos.x));
  const width = Math.max(...[...out.values()].map((pos) => pos.x)) + CARD_W - left;
  const dx = PAD_X + Math.max(0, (availW - width) / 2) - left;
  const dy = PAD_Y + Math.max(0, (availH - y) / 2);
  for (const [id, pos] of out) out.set(id, { x: pos.x + dx, y: pos.y + dy });
  return out;
}

/**
 * The order cards fill the grid in: PCs that share with each other first and
 * next to each other, unconnected ones after. Each group of linked PCs is
 * walked breadth-first from its busiest member, so a PC lands beside the ones
 * it has lines to and the lines stay short instead of crossing other cards
 * on the way; the busiest one sits between its first two neighbours. Bigger and busier groups first; ties keep the list's order.
 */
export function connectedFirst(ids: readonly string[], links: ReadonlyArray<readonly [string, string]>): string[] {
  const neighbours = new Map(ids.map((id) => [id, new Set<string>()]));
  for (const [a, b] of links) {
    if (a === b || !neighbours.has(a) || !neighbours.has(b)) continue;
    neighbours.get(a)!.add(b);
    neighbours.get(b)!.add(a);
  }
  const degree = (id: string) => neighbours.get(id)!.size;
  const busiest = (group: readonly string[]) =>
    [...group].sort((a, b) => degree(b) - degree(a) || ids.indexOf(a) - ids.indexOf(b));

  const seen = new Set<string>();
  const groups: string[][] = [];
  for (const start of busiest(ids)) {
    if (seen.has(start)) continue;
    const group: string[] = [];
    const queue = [start];
    seen.add(start);
    while (queue.length > 0) {
      const id = queue.shift()!;
      group.push(id);
      for (const next of busiest([...neighbours.get(id)!])) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    // The busiest PC goes second, between its first two neighbours: first,
    // it sat at the row's end and its line to the far neighbour ran across
    // the card between them.
    if (group.length >= 3) [group[0], group[1]] = [group[1]!, group[0]!];
    groups.push(group);
  }
  const weight = (group: readonly string[]) => group.reduce((sum, id) => sum + degree(id), 0);
  groups.sort((a, b) => b.length - a.length || weight(b) - weight(a) || ids.indexOf(a[0]!) - ids.indexOf(b[0]!));
  return groups.flat();
}

export interface Occupied extends Point {
  h: number;
}

/**
 * The first slot no card already sits on.
 *
 * Index alone used to decide this, and that is what made a newly connected
 * machine look like it had never been added: stored positions are absolute
 * pixels from whenever a card was last placed or dragged, while the grid's
 * origin re-centres on every render as the board grows. Once those two
 * frames drift apart, the slot computed for a new card lands on top of an
 * existing one and the operator sees a stack instead of a new machine.
 * Occupancy decides, so overlap cannot be reintroduced by drift, a resize,
 * or an arrangement the operator dragged into place.
 */
export function firstFreeSlot(
  slots: readonly Point[],
  height: number,
  taken: readonly Occupied[],
): Point {
  const clear = slots.find(
    (slot) =>
      !taken.some(
        (other) =>
          slot.x < other.x + CARD_W &&
          slot.x + CARD_W > other.x &&
          slot.y < other.y + other.h &&
          slot.y + height > other.y,
      ),
  );
  if (clear) return clear;
  // Every slot spoken for: go below everything rather than on top of anything.
  const floor = taken.reduce((low, other) => Math.max(low, other.y + other.h), PAD_Y);
  return { x: slots[0]?.x ?? PAD_X, y: floor + GAP_Y };
}

// ponytail: exhaustive search -- 5 PCs all sharing with each other is ~75ms,
// 6 is ~1s. Past this the reading-order fill takes over; a smarter search
// (or a cache keyed on the links) if larger maps become common.
const SEARCH_LIMIT = 5;
/**
 * What a line between two cards in one column costs on top of its length:
 * it has to bow out round their side, away from the other cards, where one
 * to the next column runs straight across. Less than a crossing, more than any length on a screen.
 */
const STACKED = 10_000;

/**
 * Positions for `ids` such that as few lines as possible run through a card
 * they do not belong to, then the shortest lines, then the earliest slots.
 *
 * Reading order alone put three PCs that all share with one another in a
 * row, and the line between the two ends ran through the middle card. Every
 * assignment of these cards to the first free slots is tried, cutting any
 * branch that already scores worse than the best found. `fixed` are cards the operator moved:
 * never covered, and their own lines count. Undefined past SEARCH_LIMIT.
 */
export function placeClear(
  ids: readonly string[],
  heights: ReadonlyMap<string, number>,
  slots: readonly Point[],
  fixed: readonly (Occupied & { id?: string })[],
  links: ReadonlyArray<readonly [string, string]>,
): Map<string, Point> | undefined {
  if (ids.length > SEARCH_LIMIT) return undefined;
  const tallest = Math.max(0, ...ids.map((id) => heights.get(id) ?? 0));
  const free = slots
    .filter((slot) => !fixed.some((other) => overlapsBox({ ...slot, h: tallest }, other)))
    .slice(0, ids.length + SEARCH_LIMIT);
  const boxes = new Map<string, Occupied>();
  for (const card of fixed) if (card.id !== undefined) boxes.set(card.id, card);

  // A partial placement only gets worse as cards are added -- more lines
  // drawn, more cards to cross -- so its score bounds every completion and
  // a branch that already loses is dropped.
  const score = (slotCost: number): number => {
    let length = 0;
    for (const [a, b] of links) {
      const from = boxes.get(a);
      const to = boxes.get(b);
      // Rows sit closer than columns; doubled, a chain stays a row on a wide board.
      if (from && to) length += Math.abs(from.x - to.x) + 2 * Math.abs(from.y - to.y) + (Math.abs(from.x - to.x) < CARD_W ? STACKED : 0);
    }
    return lineCrossings(boxes, links) * 1e6 + length + slotCost;
  };
  let best: { score: number; at: Map<string, Point> } | undefined;
  const used = new Set<number>();
  const visit = (i: number, slotCost: number): void => {
    const now = score(slotCost);
    if (best && now >= best.score) return;
    if (i === ids.length) {
      best = { score: now, at: new Map(ids.map((id) => [id, { x: boxes.get(id)!.x, y: boxes.get(id)!.y }])) };
      return;
    }
    const id = ids[i]!;
    for (let s = 0; s < free.length; s++) {
      if (used.has(s)) continue;
      const box = { ...free[s]!, h: heights.get(id) ?? 0 };
      if ([...boxes.values()].some((other) => overlapsBox(box, other))) continue;
      used.add(s);
      boxes.set(id, box);
      visit(i + 1, slotCost + s);
      boxes.delete(id);
      used.delete(s);
    }
  };
  visit(0, 0);
  return best?.at;
}

function overlapsBox(a: Occupied, b: Occupied): boolean {
  return a.x < b.x + CARD_W && a.x + CARD_W > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/**
 * How many lines pass through a card that is neither of their ends. A line
 * is taken centre to centre, and cards are widened by the most a drawn
 * curve bows, so a near miss counts as a hit.
 */
export function lineCrossings(
  boxes: ReadonlyMap<string, Occupied>,
  links: ReadonlyArray<readonly [string, string]>,
): number {
  const bow = 16;
  let count = 0;
  for (const [a, b] of links) {
    const from = boxes.get(a);
    const to = boxes.get(b);
    if (!from || !to || a === b) continue;
    const p = { x: from.x + CARD_W / 2, y: from.y + from.h / 2 };
    const q = { x: to.x + CARD_W / 2, y: to.y + to.h / 2 };
    for (const [id, box] of boxes) {
      if (id === a || id === b) continue;
      if (segmentHitsRect(p, q, box.x - bow, box.y - bow, box.x + CARD_W + bow, box.y + box.h + bow)) count++;
    }
  }
  return count;
}

/** Liang-Barsky: whether the segment p-q enters the rectangle at all. */
function segmentHitsRect(p: Point, q: Point, left: number, top: number, right: number, bottom: number): boolean {
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  let t0 = 0;
  let t1 = 1;
  for (const [edge, dist] of [[-dx, p.x - left], [dx, right - p.x], [-dy, p.y - top], [dy, bottom - p.y]] as const) {
    if (edge === 0) {
      if (dist < 0) return false;
      continue;
    }
    const t = dist / edge;
    if (edge < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

/**
 * Absolutely-positioned cards no longer contribute to the board's intrinsic
 * size, so it has to be sized explicitly after every layout or drag update --
 * otherwise #map's overflow:auto has nothing to scroll to and a card dragged
 * past the initial viewport becomes unreachable.
 */
function resizeBoard(
  host: HTMLElement,
  board: HTMLElement,
  cards: Map<string, HTMLElement>,
  zoom: number,
): void {
  let maxRight = 0;
  let maxBottom = 0;
  for (const [nodeId, pos] of layout) {
    const card = cards.get(nodeId);
    if (!card) continue;
    maxRight = Math.max(maxRight, pos.x + card.offsetWidth);
    maxBottom = Math.max(maxBottom, pos.y + card.offsetHeight);
  }
  // PAN_SLACK of extra canvas past the content bounds, so there is always
  // somewhere to pan into and room to drag a card outward -- an exactly
  // content-sized board would make the pan gesture a no-op until a card
  // had already been dragged past the edge some other way.
  // The view in board units, so a zoomed-out board still covers all of it.
  const room = Math.min(zoom, 1);
  const width = Math.max(host.clientWidth / room, maxRight + PAD_X) + PAN_SLACK;
  const height = Math.max(host.clientHeight / room, maxBottom + PAD_Y) + PAN_SLACK;
  board.style.width = `${width}px`;
  board.style.height = `${height}px`;
  // A transform does not change layout, so without the margin the scroll area
  // stays the unscaled size and a zoomed-in board loses its far edge.
  board.style.transformOrigin = "0 0";
  board.style.transform = `scale(${zoom})`;
  board.style.marginRight = `${width * (zoom - 1)}px`;
  board.style.marginBottom = `${height * (zoom - 1)}px`;
}

function drawEdges(
  host: HTMLElement,
  lines: SVGSVGElement,
  state: MapState,
  cards: Map<string, HTMLElement>,
  chips: Map<string, HTMLElement>,
  actions: MapActions,
  zoom: number,
): void {
  redrawEdges = () => drawEdges(host, lines, state, cards, chips, actions, zoom);
  const frame = host.getBoundingClientRect();
  lines.setAttribute("viewBox", `0 0 ${frame.width} ${frame.height}`);
  lines.setAttribute("width", String(frame.width));
  lines.setAttribute("height", String(frame.height));
  lines.replaceChildren();

  // Two markers rather than one. `context-stroke` (letting the arrowhead pick
  // up whatever colour the path currently has) paints nothing in this Electron
  // build -- confirmed live, not just in a headless test -- so a hovered edge
  // keeps its grey head while the line changes colour, and the head is the
  // part the eye lands on. A second marker in the hover colour, swapped by CSS
  // on :hover, buys the whole edge one colour for a few lines of markup.
  const defs = document.createElementNS(svgNamespace, "defs");
  for (const [id, fill] of [
    ["mapArrow", "var(--muted)"],
    ["mapArrowHot", "var(--live)"],
  ] as const) {
    const hot = document.createElementNS(svgNamespace, "marker");
    hot.setAttribute("id", id);
    hot.setAttribute("viewBox", "0 0 10 10");
    hot.setAttribute("refX", "8.5");
    hot.setAttribute("refY", "5");
    hot.setAttribute("markerWidth", "7");
    hot.setAttribute("markerHeight", "7");
    hot.setAttribute("orient", "auto-start-reverse");
    const head = document.createElementNS(svgNamespace, "path");
    head.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
    head.setAttribute("fill", fill);
    hot.append(head);
    defs.append(hot);
  }
  lines.append(defs);

  // The SVG scrolls with the board, so its points live in content
  // coordinates -- viewport-relative math has to add the scroll offset
  // back, or every edge drawn while the map is panned lands shifted.
  const scrollX = host.scrollLeft;
  const scrollY = host.scrollTop;
  const boxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { x: r.left - frame.left + scrollX, y: r.top - frame.top + scrollY, w: r.width, h: r.height };
  };
  const input = {
    cards: new Map([...cards].map(([id, card]) => {
      const head = boxOf(card.querySelector(".mapCardHead") ?? card);
      return [id, { ...boxOf(card), headY: head.y + head.h / 2 }];
    })),
    chips: new Map([...chips].map(([wireId, chip]) => [wireId, boxOf(chip)])),
    repos: state.repos,
    edges: state.edges,
  };
  // Kept unzoomed, drawn in the view's pixels like everything else here.
  const geo = shareLines({
    ...input,
    bends: new Map([...bends].map(([key, bend]) => [key, { x: bend.x * zoom, y: bend.y * zoom }])),
  });
  for (const [wireId, chip] of chips) chip.classList.toggle("off", geo.unshared.has(wireId));
  // A trunk's hover dim; cleared here too, since the trunk it came from is
  // replaced above and its mouseleave will never fire.
  const undim = () => chips.forEach((chip) => (chip.style.opacity = ""));
  undim();
  const nameOf = (id: string) => state.nodes.find((node) => node.id === id)?.label ?? id;

  const labelOf = (wireId: string) => state.repos.find((repo) => repo.wireId === wireId)?.label ?? wireId;
  // A suggestion is its own line, beside any real one between the same PCs:
  // dashed, made with a click, waved off with a right-click.
  for (const suggestion of state.suggestions ?? []) {
    const repo = state.repos.find((candidate) => candidate.wireId === suggestion.repoWireId);
    const fromCard = repo && cards.get(repo.ownerNodeId);
    const toCard = cards.get(suggestion.consumerNodeId);
    if (!repo || !fromCard || !toCard) continue;
    const chip = chips.get(repo.wireId);
    const a = fromCard.getBoundingClientRect();
    const b = toCard.getBoundingClientRect();
    const aCenter: Point = { x: a.left - frame.left + a.width / 2, y: a.top - frame.top + a.height / 2 };
    const bCenter: Point = { x: b.left - frame.left + b.width / 2, y: b.top - frame.top + b.height / 2 };

    // Both ends anchor on their card's outer border, at the folder's row; the
    // receiving end has no matching chip, so it takes the sending side's row.
    const p1 = cardAnchor(fromCard, chip ? [chip] : [], frame, bCenter);
    const p2 = cardAnchor(toCard, [], frame, aCenter, p1.point.y);
    p1.point.x += scrollX;
    p1.point.y += scrollY;
    p2.point.x += scrollX;
    p2.point.y += scrollY;

    // Curviness as a fraction of the endpoint distance, clamped: never
    // overshoots when two cards are dragged close together, never goes flat
    // when they are far apart.
    const dist = Math.hypot(p2.point.x - p1.point.x, p2.point.y - p1.point.y);
    const offset = Math.min(96, Math.max(24, dist * 0.4));
    const c1 = movePoint(p1.point, p1.side, offset);
    const c2 = movePoint(p2.point, p2.side, offset);
    // Bowed to the right of its direction of travel, so it never lies on top
    // of a real line between the same cards.
    if (dist > 0) {
      const bowX = (-(p2.point.y - p1.point.y) / dist) * 14;
      const bowY = ((p2.point.x - p1.point.x) / dist) * 14;
      c1.x += bowX;
      c1.y += bowY;
      c2.x += bowX;
      c2.y += bowY;
    }

    const path = document.createElementNS(svgNamespace, "path");
    path.setAttribute("d", curve(p1.point, c1, c2, p2.point).d);
    path.setAttribute("marker-end", "url(#mapArrow)");
    path.classList.add("mapEdge", "suggested");
    path.dataset.repos = repo.wireId;
    path.addEventListener("click", () => void actions.grant(suggestion.repoWireId, suggestion.consumerNodeId));
    path.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      actions.dismiss(suggestion.repoWireId, suggestion.consumerNodeId);
    });
    attachHover(path, () => t("map.suggest", {
      reader: nameOf(suggestion.consumerNodeId), owner: nameOf(repo.ownerNodeId), items: repo.label, name: suggestion.name,
    }));
    lines.append(path);
  }

  // Folders: a trunk per PC pair, a branch per folder the reader may read.
  // Each reader has its own colour, on its branches and its arrowhead.
  const ownerOf = (wireId: string) => state.repos.find((repo) => repo.wireId === wireId)?.ownerNodeId;
  const colourOf = (id: string) => `var(--series${READER_SERIES[state.nodes.findIndex((node) => node.id === id) % READER_SERIES.length]})`;
  const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] => {
    const node = document.createElementNS(svgNamespace, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
    return node;
  };
  // Dragging a line, its handle or a fan's hub moves what `key` bends: `next`
  // turns how far the pointer went (in board units) into the new bend. A
  // press that never moved DRAG_PX is a tap instead -- and only that: a press
  // that moved never cuts a share.
  const draggable = (node: SVGElement, key: string, pcs: string[], next: (start: Point, moved: Point) => Point, tap: () => void): void => {
    node.addEventListener("pointerdown", (down) => {
      if (down.button !== 0) return;
      down.preventDefault();
      taps.press(key);
      const from = { x: down.clientX, y: down.clientY };
      const start = bends.get(key) ?? { x: 0, y: 0 };
      let moved = false;
      let scheduled = false;
      let done = false;
      // Captured by the map itself: a redraw replaces this node, and a
      // capture on it would go with it.
      host.setPointerCapture(down.pointerId);
      const finish = (released: boolean): void => {
        if (done) return;
        done = true;
        host.removeEventListener("pointermove", move);
        host.removeEventListener("pointerup", up);
        host.removeEventListener("pointercancel", lost);
        host.removeEventListener("lostpointercapture", lost);
        window.removeEventListener("blur", lost);
        if (host.hasPointerCapture(down.pointerId)) host.releasePointerCapture(down.pointerId);
        document.body.classList.remove("mapDragging");
        if (moved) saveBends();
        else if (released) {
          tap();
          // The pointer was the map's until now, so :hover may still sit on it:
          // the handle takes the second tap anyway while it can be a double one.
          const knob = node.classList.contains("mapBend") ? node : node.nextElementSibling;
          if (knob?.classList.contains("mapBend")) {
            knob.classList.add("armed");
            setTimeout(() => knob.classList.remove("armed"), DOUBLE_TAP_MS);
          }
        }
      };
      const up = (): void => finish(true);
      const lost = (): void => finish(false);
      const move = (at: PointerEvent): void => {
        // Released where this window never heard it (another window, a webview).
        if (!(at.buttons & 1)) return lost();
        const to = { x: at.clientX, y: at.clientY };
        if (!moved && !isDrag(from, to)) return;
        if (!moved) document.body.classList.add("mapDragging");
        moved = true;
        bends.set(key, { ...next(start, { x: (to.x - from.x) / zoom, y: (to.y - from.y) / zoom }), pcs });
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
          scheduled = false;
          redrawEdges?.();
        });
      };
      host.addEventListener("pointermove", move);
      host.addEventListener("pointerup", up);
      host.addEventListener("pointercancel", lost);
      host.addEventListener("lostpointercapture", lost);
      window.addEventListener("blur", lost);
    });
  };
  // Tapped twice, a line, handle or hub takes its own shape again (by hand:
  // the map holds the pointer, so the browser's dblclick lands on the map).
  // A line's cut waits out the second tap: a double tap meant as a reset
  // must not have cut every share between two PCs on its first tap.
  const tapped = (key: string, cut?: () => void) => (): void => {
    if (taps.tap(key, performance.now(), cut) !== "double" || !bends.delete(key)) return;
    saveBends();
    redrawEdges?.();
  };
  // A line's handle, at its midpoint, shown while the line is hovered.
  const handle = (key: string, pcs: string[], mid: Point, colour: string | undefined): void => {
    const knob = svg("circle", { cx: mid.x, cy: mid.y, r: 5, class: "mapBend" });
    if (colour) knob.style.setProperty("--c", colour);
    attachHover(knob, () => t("map.bendHint"));
    draggable(knob, key, pcs, bendAfterDrag, tapped(key));
    lines.append(knob);
  };
  for (const trunk of geo.trunks) {
    const path = svg("path", { d: trunk.d, class: "mapEdge mapTrunk" });
    path.dataset.repos = trunk.grants.map((grant) => grant.repoWireId).join("\n");
    if (trunk.oneWay) {
      const id = `mapArrow-${state.nodes.findIndex((node) => node.id === trunk.oneWay!.reader)}`;
      if (!defs.querySelector(`#${id}`)) {
        const marker = defs.querySelector("#mapArrow")!.cloneNode(true) as SVGMarkerElement;
        marker.id = id;
        marker.firstElementChild!.setAttribute("fill", colourOf(trunk.oneWay.reader));
        defs.append(marker);
      }
      path.style.setProperty("--c", colourOf(trunk.oneWay.reader));
      path.setAttribute(`marker-${trunk.oneWay.at}`, `url(#${id})`);
    }
    // The trunk is every share between the two PCs; a tap cuts them all, a drag bends it.
    draggable(path, trunk.key, trunk.ends, bendAfterDrag, tapped(trunk.key, () => {
      for (const grant of trunk.grants) void actions.revoke(grant.repoWireId, grant.consumerNodeId);
    }));
    const readers = [...new Set(trunk.grants.map((grant) => grant.consumerNodeId))];
    const sentences = readers.map((reader) => {
      const own = trunk.grants.filter((grant) => grant.consumerNodeId === reader);
      return t("map.reads", { reader: nameOf(reader), owner: nameOf(ownerOf(own[0]!.repoWireId) ?? ""), items: own.map((grant) => labelOf(grant.repoWireId)).join(", ") });
    });
    attachHover(path, () => `${sentences.join("\n")}\n${t("map.cutAll")}`);
    // What each end's reader cannot read, dimmed while the trunk is hovered --
    // dimmed only: a PC across the map may read it, so it is not "공유 안 됨".
    path.addEventListener("mouseenter", () => {
      for (const reader of trunk.ends) {
        for (const wireId of geo.dimmed.get(reader) ?? []) {
          const chip = chips.get(wireId);
          if (chip && trunk.ends.includes(ownerOf(wireId) ?? "")) chip.style.opacity = TRUNK_DIM;
        }
      }
    });
    path.addEventListener("mouseleave", undim);
    lines.append(path);
    handle(trunk.key, trunk.ends, trunk.mid, trunk.oneWay && colourOf(trunk.oneWay.reader));
  }
  for (const branch of geo.branches) {
    const { repoWireId, consumerNodeId } = branch.grant;
    const path = svg("path", { d: branch.d, class: "mapEdge mapBranch" });
    path.dataset.repos = repoWireId;
    path.style.setProperty("--c", colourOf(consumerNodeId));
    // A branch is one folder's share: a tap cuts that one only, a drag bends it.
    const pcs = [ownerOf(repoWireId) ?? "", consumerNodeId];
    draggable(path, branch.bendKey, pcs, bendAfterDrag, tapped(branch.bendKey, () => void actions.revoke(repoWireId, consumerNodeId)));
    attachHover(path, () => `${t("map.reads", { reader: nameOf(consumerNodeId), owner: nameOf(ownerOf(repoWireId) ?? ""), items: labelOf(repoWireId) })}\n${t("map.cutHint")}`);
    lines.append(path);
    handle(branch.bendKey, pcs, branch.mid, colourOf(consumerNodeId));
  }
  for (const fan of geo.fans) {
    const repos = geo.branches.filter((branch) => branch.key === fan.key && branch.grant.consumerNodeId === fan.reader).map((branch) => branch.grant.repoWireId).join("\n");
    const right = fan.side === "right";
    const hub = svg("circle", { cx: fan.hub.x, cy: fan.hub.y, r: 3.5, class: "mapHub" });
    const tag = svg("text", { x: fan.hub.x + (right ? 6 : -6), y: fan.hub.y + (fan.above ? -6 : 14), "text-anchor": right ? "start" : "end", class: "mapFan" });
    tag.textContent = t("map.fan", { reader: nameOf(fan.reader), n: fan.count });
    for (const node of [hub, tag]) {
      node.dataset.repos = repos;
      node.style.setProperty("--c", colourOf(fan.reader));
    }
    // The hub moves with the pointer; the trunk, its branches and the label follow.
    attachHover(hub, () => t("map.bendHint"));
    draggable(hub, fan.bendKey, [fan.owner, fan.reader], (start, moved) => ({ x: start.x + moved.x, y: start.y + moved.y }), tapped(fan.bendKey));
    // Under the label, so the hub stays on top of it to grab.
    lines.append(tag, hub);
  }
}

/** The least room between two fans' hubs on one side of a card: a label's height. */
const HUB_GAP = 26;

/** A chip the hovered trunk's reader cannot read: the same step back as an unshared one. */
const TRUNK_DIM = ".42";

/** The usage chart's series, one per reading PC: the share map's reader colours. */
const READER_SERIES = [0, 2, 3, 4, 5, 1];

/** Lights a folder chip and every line that carries it; the rest fade. */
function lightUp(host: HTMLElement, wireId: string | undefined): void {
  host.classList.toggle("mapHot", wireId !== undefined);
  for (const node of host.querySelectorAll<HTMLElement | SVGElement>("[data-repos]")) {
    node.classList.toggle("hot", wireId !== undefined && (node.dataset.repos ?? "").split("\n").includes(wireId));
  }
}

/**
 * Where a ray from `rect`'s center toward `target` crosses `rect`'s own
 * boundary, plus which side it crossed. The same formula used by React
 * Flow's floating-edges example: it collapses "left of / right of / above /
 * below / overlapping columns" into one calculation, no side-case branching.
 */
function boundaryPoint(rect: DOMRect, frame: DOMRect, target: Point): { point: Point; side: Side } {
  const hw = rect.width / 2;
  const hh = rect.height / 2;
  const cx = rect.left - frame.left + hw;
  const cy = rect.top - frame.top + hh;
  const dx = target.x - cx;
  const dy = target.y - cy;
  if (dx === 0 && dy === 0) return { point: { x: cx, y: cy }, side: "right" };

  const scale = 1 / Math.max(Math.abs(dx) / hw, Math.abs(dy) / hh);
  const point: Point = { x: cx + dx * scale, y: cy + dy * scale };
  const side: Side =
    Math.abs(dx) / hw >= Math.abs(dy) / hh ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
  return { point, side };
}

/**
 * Where an edge attaches to a card: on the card's outer border, at the mean
 * row of the item chips this end represents. An end with no chips (a folder
 * grant's receiving side) takes `fallbackY` -- the sending side's row --
 * clamped into the card, so the line runs at the item's height rather than
 * the card's middle. Top/bottom approaches keep the plain boundary point,
 * where row alignment means nothing.
 */
function cardAnchor(
  card: HTMLElement,
  itemChips: HTMLElement[],
  frame: DOMRect,
  target: Point,
  fallbackY?: number,
): { point: Point; side: Side } {
  const rect = card.getBoundingClientRect();
  const base = boundaryPoint(rect, frame, target);
  if (base.side !== "left" && base.side !== "right") return base;
  let y: number | undefined;
  if (itemChips.length > 0) {
    y =
      itemChips.reduce((sum, chip) => {
        const r = chip.getBoundingClientRect();
        return sum + r.top - frame.top + r.height / 2;
      }, 0) / itemChips.length;
  } else if (fallbackY !== undefined) {
    y = Math.min(Math.max(fallbackY, rect.top - frame.top + 10), rect.bottom - frame.top - 10);
  }
  if (y === undefined) return base;
  return { point: { x: base.point.x, y }, side: base.side };
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Grant = MapState["edges"][number];

export interface ShareLines {
  /** One per PC pair; carries every folder grant between them, both ways. `mid`: where its bend handle sits. */
  trunks: Array<{ key: string; ends: [string, string]; d: string; mid: Point; grants: Grant[]; oneWay?: { reader: string; at: "start" | "end" } }>;
  /** Where a trunk splits at the owner's card, toward the folders that reader may read. `bendKey`: its hub's own, for moving it. */
  fans: Array<{ key: string; bendKey: string; owner: string; reader: string; hub: Point; side: "left" | "right"; count: number; above: boolean }>;
  /** `key` is the pair's (the fan's), `bendKey` the branch's own. */
  branches: Array<{ key: string; bendKey: string; grant: Grant; d: string; mid: Point; end: Point }>;
  /** Per reader, the other PCs' folders it cannot read. */
  dimmed: Map<string, Set<string>>;
  /** Folders no other PC can read. */
  unshared: Set<string>;
}

/**
 * The share map's lines, from where the cards and folder chips sit.
 *
 * One line per PC pair used to land on the middle of the sender's folders,
 * which could be a folder the reader cannot read -- and was read as shared.
 * Now the pair's trunk splits at the sender into one branch per folder that
 * reader may actually read, and a folder with no branch has none for a reason.
 * `bends`: the operator's offset per line key, added to both control points;
 * per fan key, it moves the hub, and the trunk and branches leave from there.
 */
export function shareLines(input: {
  cards: ReadonlyMap<string, Box & { headY: number }>;
  chips: ReadonlyMap<string, Box>;
  repos: MapState["repos"];
  edges: MapState["edges"];
  bends?: ReadonlyMap<string, Point>;
}): ShareLines {
  const { cards, chips, repos, edges, bends = new Map() } = input;
  const repoOf = new Map(repos.map((repo) => [repo.wireId, repo]));
  const out: ShareLines = { trunks: [], fans: [], branches: [], dimmed: new Map(), unshared: new Set() };
  const pairs = new Map<string, { a: string; b: string; grants: Grant[] }>();
  const readersOf = new Map<string, string[]>();
  for (const edge of edges) {
    const repo = repoOf.get(edge.repoWireId);
    if (!repo || !cards.has(repo.ownerNodeId) || !cards.has(edge.consumerNodeId) || !chips.has(edge.repoWireId)) continue;
    const [a, b] = [repo.ownerNodeId, edge.consumerNodeId].sort() as [string, string];
    const key = `pair:${a}|${b}`;
    if (!pairs.has(key)) pairs.set(key, { a, b, grants: [] });
    pairs.get(key)!.grants.push(edge);
    readersOf.set(edge.repoWireId, [...(readersOf.get(edge.repoWireId) ?? []), edge.consumerNodeId]);
  }

  const midY = (box: Box): number => box.y + box.h / 2;
  const edgeX = (box: Box, side: "left" | "right") => (side === "right" ? box.x + box.w : box.x);
  const sidesOf = (A: Box, B: Box) => {
    const dx = B.x + B.w / 2 - (A.x + A.w / 2);
    const dy = midY(B) - midY(A);
    // Side by side, each end faces the other; stacked, both use the right
    // edge so the trunk bows round the side instead of through a card.
    const facing = Math.abs(dx) / (A.w / 2) >= Math.abs(dy) / (A.h / 2);
    const sideA: "left" | "right" = facing && dx < 0 ? "left" : "right";
    const sideB: "left" | "right" = facing && sideA === "right" ? "left" : "right";
    return { sideA, sideB, facing };
  };
  const meanY = (ids: readonly Grant[]) => ids.reduce((sum, grant) => sum + midY(chips.get(grant.repoWireId)!), 0) / ids.length;
  // Fans leaving one side of one card took their folders' middle row, so two
  // of them could sit on one spot and the trunk to the higher PC could leave
  // from the lower hub and cross the other. On a side, the hubs keep their
  // rows but go top to bottom in the order their trunks' far ends do, at
  // least HUB_GAP apart. A hub the operator moved stays out of this: its
  // saved move is from where it used to be, and it must not jump.
  const sides = new Map<string, Array<{ fanKey: string; y: number; far: number }>>();
  for (const [key, { a, b, grants }] of pairs) {
    const { sideA, sideB } = sidesOf(cards.get(a)!, cards.get(b)!);
    for (const [owner, side, other] of [[a, sideA, b], [b, sideB, a]] as const) {
      const own = grants.filter((grant) => repoOf.get(grant.repoWireId)!.ownerNodeId === owner);
      if (own.length === 0 || bends.has(`fan:${key}>${owner}`)) continue;
      const at = `${owner}|${side}`;
      sides.set(at, [...(sides.get(at) ?? []), { fanKey: `fan:${key}>${owner}`, y: meanY(own), far: midY(cards.get(other)!) }]);
    }
  }
  const hubRow = new Map<string, number>();
  for (const fans of sides.values()) {
    const rows = fans.map((fan) => fan.y).sort((p, q) => p - q);
    for (let i = 1; i < rows.length; i++) rows[i] = Math.max(rows[i]!, rows[i - 1]! + HUB_GAP);
    [...fans].sort((p, q) => p.far - q.far || p.y - q.y).forEach((fan, i) => hubRow.set(fan.fanKey, rows[i]!));
  }
  for (const [key, { a, b, grants }] of pairs) {
    const A = cards.get(a)!;
    const B = cards.get(b)!;
    const { sideA, sideB, facing } = sidesOf(A, B);
    const gap = facing ? Math.abs(edgeX(B, sideB) - edgeX(A, sideA)) : 80;
    // Further into a wide gap, such as an empty column between the cards;
    // a moved hub keeps the old base its saved move was made from.
    const hubOff = (fanKey: string) => Math.min(bends.has(fanKey) ? 46 : 64, Math.max(12, gap * 0.3));

    const fan = (owner: string, box: Box, side: "left" | "right", reader: string) => {
      const own = grants.filter((grant) => repoOf.get(grant.repoWireId)!.ownerNodeId === owner);
      if (own.length === 0) return undefined;
      const x = edgeX(box, side);
      const ys = own.map((grant) => midY(chips.get(grant.repoWireId)!));
      const fanKey = `fan:${key}>${owner}`;
      const moved = bends.get(fanKey) ?? { x: 0, y: 0 };
      const off = hubOff(fanKey);
      const base = hubRow.get(fanKey) ?? ys.reduce((sum, y) => sum + y, 0) / ys.length;
      const hub = { x: x + (side === "right" ? off : -off) + moved.x, y: base + moved.y };
      const pull = (hub.x - x) * 0.55;
      own.forEach((grant, i) => {
        // Two readers on one folder: a few pixels apart, not on top of each other.
        const rs = readersOf.get(grant.repoWireId)!;
        const y = ys[i]! + (rs.length < 2 ? 0 : (rs.indexOf(reader) - (rs.length - 1) / 2) * 6);
        const bendKey = `branch:${grant.repoWireId}>${grant.consumerNodeId}`;
        out.branches.push({ key, bendKey, grant, end: { x, y }, ...curve(hub, { x: hub.x - pull, y: hub.y }, { x: x + pull, y }, { x, y }, bends.get(bendKey)) });
      });
      const made = { key, bendKey: fanKey, owner, reader, hub, side, count: own.length, above: true };
      out.fans.push(made);
      return made;
    };
    const fanA = fan(a, A, sideA, b);
    const fanB = fan(b, B, sideB, a);
    // A side with nothing to give gets the trunk's end at its card head instead.
    const s = fanA?.hub ?? { x: edgeX(A, sideA), y: A.headY };
    const e = fanB?.hub ?? { x: edgeX(B, sideB), y: B.headY };
    const bend = Math.max(24, Math.abs(e.x - s.x) / 2);
    const c1 = movePoint(s, sideA, bend);
    const c2 = movePoint(e, sideB, bend);
    if (fanA && fanB) fanB.above = !(fanA.above = fanB.hub.y >= fanA.hub.y);
    out.trunks.push({
      key,
      ends: [a, b],
      grants,
      ...curve(s, c1, c2, e, bends.get(key)),
      oneWay: !fanB ? { reader: b, at: "end" } : !fanA ? { reader: a, at: "start" } : undefined,
    });
  }
  // Hubs on one side of a card, moved ones included where they now sit: the
  // top one's label above it, the rest below theirs, so no label lands
  // between two hubs on another's.
  const onSide = new Map<string, ShareLines["fans"]>();
  for (const fan of out.fans) onSide.set(`${fan.owner}|${fan.side}`, [...(onSide.get(`${fan.owner}|${fan.side}`) ?? []), fan]);
  for (const group of onSide.values()) {
    if (group.length < 2) continue;
    group.sort((p, q) => p.hub.y - q.hub.y).forEach((fan, i) => (fan.above = i === 0));
  }

  const readable = new Set(edges.map((edge) => `${edge.repoWireId}>${edge.consumerNodeId}`));
  const shown = repos.filter((repo) => cards.has(repo.ownerNodeId));
  for (const reader of cards.keys()) {
    out.dimmed.set(reader, new Set(shown.filter((repo) => repo.ownerNodeId !== reader && !readable.has(`${repo.wireId}>${reader}`)).map((repo) => repo.wireId)));
  }
  if (cards.size > 1) {
    for (const repo of shown) {
      if ([...out.dimmed].every(([reader, cannot]) => reader === repo.ownerNodeId || cannot.has(repo.wireId))) out.unshared.add(repo.wireId);
    }
  }
  return out;
}

/**
 * A cubic from p0 to p3 whose two control points are both moved by `bend`,
 * and the point halfway along it (t = 0.5), where its handle sits. The ends
 * stay where they are, so a bent line stays on its cards as they move.
 */
export function curve(p0: Point, c1: Point, c2: Point, p3: Point, bend: Point = { x: 0, y: 0 }): { d: string; mid: Point } {
  const a = { x: c1.x + bend.x, y: c1.y + bend.y };
  const b = { x: c2.x + bend.x, y: c2.y + bend.y };
  return {
    d: `M ${p0.x} ${p0.y} C ${a.x} ${a.y}, ${b.x} ${b.y}, ${p3.x} ${p3.y}`,
    mid: { x: (p0.x + 3 * a.x + 3 * b.x + p3.x) / 8, y: (p0.y + 3 * a.y + 3 * b.y + p3.y) / 8 },
  };
}

/** The bend that puts a curve's midpoint `moved` further on: it moves 3/4 of what both control points do. */
export function bendAfterDrag(start: Point, moved: Point): Point {
  return { x: start.x + (moved.x * 4) / 3, y: start.y + (moved.y * 4) / 3 };
}

/**
 * Saved bends that are well-formed and whose PCs are all still on the map --
 * whether or not their line is drawn right now, as with card positions.
 */
export function keptBends(saved: unknown, nodes: ReadonlySet<string>): Map<string, Bend> {
  const kept = new Map<string, Bend>();
  if (typeof saved !== "object" || saved === null) return kept;
  for (const [key, bend] of Object.entries(saved as Record<string, { x?: unknown; y?: unknown; pcs?: unknown } | null>)) {
    const pcs = bend?.pcs;
    if (!Number.isFinite(bend?.x) || !Number.isFinite(bend?.y) || !Array.isArray(pcs) || pcs.length === 0) continue;
    if (!pcs.every((id) => typeof id === "string" && nodes.has(id))) continue;
    kept.set(key, { x: bend!.x as number, y: bend!.y as number, pcs: [...pcs] as string[] });
  }
  return kept;
}

/** How far a press must move to be a drag: under it, it is a tap (a cut, on a line). */
export const DRAG_PX = 3;
export const DOUBLE_TAP_MS = 500;

/**
 * A still tap on `key`, after `last`: the second of a double tap (a reset,
 * and a line's waiting cut called off) or a first one (a line's cut, held
 * DOUBLE_TAP_MS in case a second comes).
 */
export function tapKind(last: { key: string; at: number } | undefined, key: string, now: number): "first" | "double" {
  return last?.key === key && now - last.at <= DOUBLE_TAP_MS ? "double" : "first";
}

/**
 * Still taps by key, and the one line cut they may be holding. A press on a
 * line calls off that line's held cut: what follows is a drag or a second
 * tap, and neither may cut. A first tap holds its cut DOUBLE_TAP_MS; a tap
 * elsewhere lets a cut held for another line go at once.
 */
export function tapper(): {
  press(key: string): void;
  tap(key: string, now: number, cut?: () => void): "first" | "double";
} {
  let last: { key: string; at: number } | undefined;
  let held: { key: string; timer: ReturnType<typeof setTimeout>; run: () => void } | undefined;
  const release = (): typeof held => {
    const was = held;
    held = undefined;
    if (was) clearTimeout(was.timer);
    return was;
  };
  return {
    press(key) {
      if (held?.key === key) release();
    },
    tap(key, now, cut) {
      const kind = tapKind(last, key, now);
      last = kind === "double" ? undefined : { key, at: now };
      const other = release();
      if (kind === "double") return kind;
      other?.run();
      if (cut) {
        held = {
          key,
          run: cut,
          timer: setTimeout(() => {
            held = undefined;
            cut();
          }, DOUBLE_TAP_MS),
        };
      }
      return kind;
    },
  };
}

/** Whether the pointer went from `from` to `to` far enough to be a drag. */
export function isDrag(from: Point, to: Point): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= DRAG_PX;
}

/**
 * The gap that spreads `count` items across `avail`, half a gap left at each
 * end, never under `min` (so nothing is pushed off) nor over `max` (two
 * cards a window apart read as unrelated). `used` is what the items themselves take.
 */
export function fillGap(avail: number, used: number, count: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, (avail - used) / Math.max(1, count)));
}

function movePoint(point: Point, side: Side, dist: number): Point {
  switch (side) {
    case "right":
      return { x: point.x + dist, y: point.y };
    case "left":
      return { x: point.x - dist, y: point.y };
    case "top":
      return { x: point.x, y: point.y - dist };
    case "bottom":
      return { x: point.x, y: point.y + dist };
  }
}
