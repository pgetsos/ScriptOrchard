import assert from "node:assert/strict";
import test from "node:test";
import {
  actionNames,
  actions,
  bindings,
  shortcutProblem,
} from "../src/bindings.ts";
import {
  ariaKeys,
  comboOf,
  composing,
  keyLabel,
  pressedKey,
  shortcut,
  type KeyPress,
} from "../src/keys.ts";

const press = (
  key: string,
  code: string,
  held = "",
  more: Partial<KeyPress> = {},
): KeyPress => ({
  key,
  code,
  ctrlKey: held.includes("ctrl"),
  metaKey: held.includes("meta"),
  altKey: held.includes("alt"),
  shiftKey: held.includes("shift"),
  ...more,
});

test("shortcuts are read from the letter, or the physical key of another alphabet", () => {
  for (const [layout, key, code] of [
    ["English", "k", "KeyK"],
    ["Caps Lock", "K", "KeyK"],
    ["Greek", "κ", "KeyK"],
    ["Russian", "л", "KeyK"],
    ["Hebrew", "ל", "KeyK"],
    ["Arabic", "ن", "KeyK"],
    // Dvorak has K on another key, and a different letter on that of K.
    ["Dvorak", "k", "KeyV"],
  ])
    assert.ok(shortcut(press(key, code, "ctrl"), "mod+k"), layout);
  assert.ok(!shortcut(press("t", "KeyK", "ctrl"), "mod+k"), "Dvorak T");
  // An Arabic key that types two letters.
  assert.ok(shortcut(press("لا", "KeyB", "ctrl"), "mod+b"));
  // Greek and Hebrew type punctuation with some letter keys.
  assert.equal(pressedKey(press(";", "KeyQ", "ctrl", { keyCode: 81 })), "q");
  assert.equal(pressedKey(press("/", "KeyQ", "ctrl", { keyCode: 81 })), "q");
  // The key of Q is an apostrophe on Dvorak.
  assert.equal(pressedKey(press("'", "KeyQ", "ctrl", { keyCode: 222 })), "'");
});

test("modifiers must match, and either Ctrl or Command counts", () => {
  assert.ok(shortcut(press("k", "KeyK", "meta"), "mod+k"));
  for (const held of ["", "ctrl meta", "ctrl alt", "ctrl shift", "alt"])
    assert.ok(!shortcut(press("k", "KeyK", held), "mod+k"), held);
  assert.ok(shortcut(press("K", "KeyK", "ctrl shift"), "mod+shift+k"));
  assert.ok(shortcut(press("˚", "KeyK", "meta alt"), "mod+alt+k"), "Option");
  assert.ok(shortcut(press("Dead", "KeyE", "meta alt"), "mod+alt+e"));
  assert.ok(!shortcut(press("k", "KeyK", "ctrl"), ""));
});

test("typing with AltGr or an input method is never a shortcut", () => {
  const altGr = { getModifierState: (name: string) => name === "AltGraph" };
  // Polish ę, German @ and the euro sign arrive as Ctrl+Alt on Windows.
  for (const [key, code] of [
    ["ę", "KeyE"],
    ["@", "KeyQ"],
    ["€", "KeyE"],
  ]) {
    const e = press(key, code, "ctrl alt", altGr);
    assert.ok(!shortcut(e, "mod+alt+" + code[3].toLowerCase()), key);
    assert.equal(comboOf(e), "");
  }
  assert.ok(shortcut(press("e", "KeyE", "ctrl alt", altGr), "mod+alt+e"));
  const word = press("Enter", "Enter", "ctrl", { isComposing: true });
  assert.ok(composing(word) && !shortcut(word, "mod+enter"));
  // The last key of a composition in Safari.
  assert.ok(composing(press("Enter", "Enter", "", { keyCode: 229 })));
});

test("combinations are recorded and shown the way people write them", () => {
  assert.equal(comboOf(press("κ", "KeyK", "ctrl alt")), "mod+alt+k");
  assert.equal(comboOf(press("F9", "F9")), "f9");
  assert.equal(comboOf(press("Control", "ControlLeft", "ctrl")), "");
  assert.equal(keyLabel("mod+alt+k", "+", false), "Ctrl+Alt+K");
  assert.equal(keyLabel("mod+alt+shift+k", "+", true), "⌥⇧⌘K");
  assert.equal(keyLabel("", "+", true), "");
  assert.equal(ariaKeys("mod+shift+f", false), "Control+Shift+F");
  assert.equal(ariaKeys("mod+k", true), "Meta+K");
  assert.equal(ariaKeys(""), undefined);
});

test("stored shortcuts survive an update and damaged values", () => {
  const usual = bindings({});
  assert.equal(usual.palette, "mod+k");
  assert.equal(new Set(Object.values(usual)).size, actionNames.length);
  // Version 0.12 stored one letter for Ctrl+Alt.
  const old = bindings({ shortcut: "m", codex: "" });
  assert.equal(old.shortcut, "mod+alt+m");
  assert.equal(old.manuscript, "", "the new default gives way");
  assert.equal(old.codex, "");
  const broken = bindings({
    codex: 5,
    board: "mod+<script>+x",
    world: "x".repeat(99),
    game: null,
  });
  for (const name of ["codex", "board", "world", "game"] as const)
    assert.equal(broken[name], actions[name][1]);
});

test("keys that writing or the browser needs can't be taken", () => {
  const keys = bindings({});
  assert.equal(shortcutProblem("mod+alt+j", "codex", keys), "");
  assert.equal(shortcutProblem("f9", "codex", keys), "");
  assert.equal(shortcutProblem("mod+alt+c", "codex", keys), "");
  for (const [combo, reason] of [
    ["mod+alt+m", /already used for “Manuscript”/],
    ["mod+b", /bold/],
    ["mod+t", /browser/],
    ["f5", /browser/],
    ["f7", /proofreading/],
    ["k", /with a letter/],
    ["alt+k", /with a letter/],
    ["mod+enter", /with a letter/],
  ] as const)
    assert.match(shortcutProblem(combo, "codex", keys), reason, combo);
  // A page that is hidden doesn't hold its keys.
  const available = actionNames.filter((name) => name !== "game");
  assert.equal(shortcutProblem("mod+alt+g", "codex", keys, available), "");
});
