import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";

import { copyModeGate, positionAt, thumbOf } from "./tmux-bar.ts";
import { tmuxAtLeast } from "../shared/ipc.ts";

test("a tmux pane's thumb: at the bottom when not scrolled, at the top at the oldest line, none with no history", () => {
  const view = { history: 960, position: 0, height: 40 };
  const bottom = thumbOf(view, 400)!;
  assert.equal(bottom.height, 24, "a long history keeps the thumb grabbable");
  assert.equal(bottom.top, 376);
  assert.equal(thumbOf({ ...view, position: 960 }, 400)!.top, 0);
  assert.equal(thumbOf({ ...view, position: 480 }, 400)!.top, 188);
  assert.equal(thumbOf({ history: 0, position: 0, height: 40 }, 400), undefined);
  assert.equal(thumbOf({ history: 40, position: 0, height: 40 }, 400)!.height, 200, "half history, half screen");
});

test("dragging the thumb asks for the view it stands at, clamped to the track", () => {
  const view = { history: 960, position: 0, height: 40 };
  assert.equal(positionAt(376, view, 400, 24), 0);
  assert.equal(positionAt(0, view, 400, 24), 960);
  assert.equal(positionAt(188, view, 400, 24), 480);
  assert.equal(positionAt(-50, view, 400, 24), 960);
  assert.equal(positionAt(999, view, 400, 24), 0);
});

// Execute the pane's real attach/read callbacks without starting Electron or xterm.
const source = stripTypeScriptTypes(readFileSync(new URL("./main.ts", import.meta.url), "utf8"));
const bars = source.slice(source.indexOf("const tmuxBars = "), source.indexOf("setInterval(() => {", source.indexOf("const tmuxBars = ")));

class Element {
  children: Element[] = [];
  hidden = false;
  className = "";
  classList = { add() {} };
  clientHeight = 400;
  style: Record<string, string> = {};
  append(child: Element) { this.children.push(child); }
  addEventListener() {}
}

for (const initial of ["1.8", undefined, "3.3a"]) {
  test(`an existing tmux pane follows refreshed versions (initially ${initial ?? "unknown"})`, async () => {
    let node = { kind: "ssh", useTmux: true, tmuxVersion: initial };
    let view = { history: 960, position: 0, height: 40, inMode: true };
    const pane = new Element();
    const { attachTmuxBar, readTmux } = runInNewContext(`${bars}\n({ attachTmuxBar, readTmux })`, {
      document: { createElement: () => new Element() },
      findByKey: () => ({ node }),
      states: new Map([["pc::repo", { kind: "ready" }]]),
      cockpit: { tmuxScroll: async () => view }, tmuxAtLeast, thumbOf, positionAt,
    });
    attachTmuxBar("pc::repo", pane);
    const visible = () => pane.children.some((child) => child.className === "tmuxBar" && !child.hidden);
    assert.equal(visible(), false, "hidden until the first history read");
    for (const version of [initial, "1.8", "3.3a", "1.8", "2.4"]) {
      node = { ...node, tmuxVersion: version };
      assert.equal(await readTmux("pc::repo"), view, "old tmux still reports copy mode for chat sends");
      assert.equal(visible(), tmuxAtLeast(version, 2, 4), `visibility after learning ${version ?? "unknown"}`);
      if (visible()) {
        const thumb = pane.children[0]?.children[0];
        assert.ok(thumb);
        assert.equal(thumb.style.top, "376px");
        assert.equal(thumb.style.height, "24px");
      }
    }
    view = { ...view, history: 0 };
    await readTmux("pc::repo");
    assert.equal(visible(), false, "a supported tmux with no history has no bar");
  });
}

test("a held line goes into a tmux pane only once it is out of copy mode, never judged by the old view", async () => {
  let now = 10_000;
  let inMode = true;
  let leaves = 0;
  const view = () => ({ history: 100, position: inMode ? 10 : 0, height: 40, inMode });
  const gate = copyModeGate(async () => { leaves++; inMode = false; return view(); }, () => now);
  // Scrolled up, an old line of the talk reads as a draft: not free, though the prompt below is empty.
  const free = () => !inMode;
  assert.equal(gate(free), false, "left first, nothing typed yet");
  await Promise.resolve();
  assert.equal(gate(() => assert.fail("read before the screen was drawn again")), false);
  now += 250;
  assert.equal(gate(free), true);
  assert.equal(leaves, 1);
  // Held a while by the person's own draft: they may scroll up and read, and are not pulled down until it can go.
  now += 60_000;
  inMode = true;
  assert.equal(gate(() => false), false);
  assert.equal(leaves, 1, "left alone while it is held");
  assert.equal(gate(() => true), false, "free now: out of copy mode once more before it goes");
  await Promise.resolve();
  now += 250;
  assert.equal(gate(() => true), true);
  assert.equal(leaves, 2);
});

test("a pane that would not leave copy mode is asked again, not typed into; one that cannot be read is taken as out", async () => {
  let now = 10_000;
  let leaves = 0;
  const stuck = copyModeGate(async () => { leaves++; return { history: 1, position: 1, height: 40, inMode: true }; }, () => now);
  for (let i = 0; i < 10; i++) {
    assert.equal(stuck(() => true), false);
    await Promise.resolve();
    now += 250;
  }
  assert.equal(leaves, 2, "every two seconds, not every look");
  const unread = copyModeGate(async () => undefined, () => now);
  assert.equal(unread(() => true), false);
  await Promise.resolve();
  now += 250;
  assert.equal(unread(() => true), true);
  assert.equal(copyModeGate(undefined)(() => true), true, "a local pane has no copy mode");
  assert.equal(copyModeGate(async () => assert.fail("left already"), () => now, now - 200)(() => true), true, "just left by the caller");
});
