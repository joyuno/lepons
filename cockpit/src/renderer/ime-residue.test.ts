import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { clearImeResidue, sendCutSyllable } from "./ime-residue.ts";

function field() {
  const on = new Map<string, Array<() => void>>();
  return {
    value: "",
    selectionStart: 0,
    selectionEnd: 0,
    addEventListener(type: string, listener: () => void) {
      on.set(type, [...(on.get(type) ?? []), listener]);
    },
    fire(type: string) {
      for (const listener of on.get(type) ?? []) listener();
    },
  };
}

test("the hidden textarea is emptied once the keys stop, never mid-composition or right after a key", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const box = field();
    clearImeResidue(box, 150);
    box.value = "한글 ABC";
    box.fire("keydown");
    mock.timers.tick(100);
    box.fire("keydown");
    mock.timers.tick(100);
    assert.equal(box.value, "한글 ABC", "a key re-arms the wait: xterm's 0 ms read after it still sees what it saw");
    mock.timers.tick(60);
    assert.equal(box.value, "", "quiet for 150 ms: emptied");

    box.value = "하";
    box.fire("compositionstart");
    mock.timers.tick(1000);
    assert.equal(box.value, "하", "a syllable being composed stays");
    box.fire("compositionend");
    mock.timers.tick(149);
    assert.equal(box.value, "하", "xterm reads the commit after compositionend first");
    mock.timers.tick(1);
    assert.equal(box.value, "");

    box.value = "copied text";
    box.selectionStart = 0;
    box.selectionEnd = 11;
    box.fire("paste");
    mock.timers.tick(200);
    assert.equal(box.value, "copied text", "a selection parked there for the copy menu stays");
  } finally {
    mock.timers.reset();
  }
});

test("a syllable cut by the keyboard leaving goes out once, and one xterm has read never twice", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const box = field();
    const sent: string[] = [];
    sendCutSyllable(box, (text) => sent.push(text));
    box.value = "앞";
    box.fire("compositionstart");
    box.value = "앞안";
    box.fire("compositionend");
    box.fire("blur");
    assert.deepEqual(sent, ["안"], "committed by the blur itself, before xterm's read");
    mock.timers.tick(1);

    box.value = "";
    box.fire("compositionstart");
    box.value = "녕";
    box.fire("compositionend");
    box.fire("compositionstart");
    box.value = "녕하";
    mock.timers.tick(1);
    box.fire("blur");
    assert.deepEqual(sent, ["안", "하"], "녕 was xterm's; only the one still composing is sent");

    box.value = "";
    box.fire("compositionstart");
    box.value = "세";
    box.fire("compositionend");
    mock.timers.tick(1);
    box.fire("blur");
    assert.deepEqual(sent, ["안", "하"], "all read: nothing to send");
  } finally {
    mock.timers.reset();
  }
});
