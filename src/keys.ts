import type { KeyboardEvent as ReactKeyboardEvent } from "react";

// Keyboard shortcuts by letter, whatever the keyboard layout. On a Greek or
// Russian layout the browser reports the letter that would be typed ("κ" for
// K), so those presses are read from the physical key instead.

export type KeyPress = Pick<
  KeyboardEvent,
  "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
> & {
  isComposing?: boolean;
  keyCode?: number;
  getModifierState?: (name: string) => boolean;
};

export const isMac =
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad|ipod/i.test(navigator.platform || "");

/**
 * Whether a key belongs to an input method, for example to choose a Japanese
 * word. Safari sends the last of these keys after the composition has ended.
 */
export const composing = (e: KeyPress | ReactKeyboardEvent) =>
  !!("nativeEvent" in e ? e.nativeEvent : e).isComposing || e.keyCode === 229;

/** The shortcut key of a press: "k", "7", "f7", "enter". */
export function pressedKey(e: KeyPress) {
  const key = e.key.toLowerCase();
  if (/^[a-z0-9]$/.test(key)) return key;
  const physical = /^(?:Key([A-Z])|(?:Digit|Numpad)(\d))$/.exec(e.code || "");
  const letter = (physical?.[1] ?? physical?.[2] ?? "").toLowerCase();
  if (!letter) return key;
  // Option on a Mac, and dead keys, hide the letter behind an accent.
  if (key === "dead" || key === "unidentified") return letter;
  // Letters of another alphabet, one or more characters long.
  if ([...key].some((c) => c > "\u007f")) return letter;
  // Hebrew and Greek have punctuation on some letter keys, and so does Dvorak,
  // where that key is not the letter. The browser's key code tells them apart.
  return e.keyCode === letter.toUpperCase().charCodeAt(0) ? letter : key;
}

/**
 * AltGr types characters such as "ę" and "@", and Windows treats Ctrl+Alt as
 * AltGr on layouts that have them. Some browsers also report Option on a Mac
 * as AltGr, where it is part of shortcuts.
 */
const typing = (e: KeyPress) =>
  !isMac &&
  !!e.getModifierState?.("AltGraph") &&
  [...e.key].length === 1 &&
  !/^[a-z0-9]$/i.test(e.key);

function parse(combo: string) {
  const parts = combo.toLowerCase().split("+");
  const key = parts.pop() || "";
  return {
    key,
    mod: parts.includes("mod"),
    alt: parts.includes("alt"),
    shift: parts.includes("shift"),
  };
}
/** Whether a press is this shortcut, e.g. shortcut(event, "mod+shift+k"). */
export function shortcut(e: KeyPress, combo: string) {
  if (!combo || composing(e) || typing(e)) return false;
  const c = parse(combo);
  // Ctrl or ⌘, as either may be the habit. Both together are the system's.
  return (
    (c.mod ? e.ctrlKey !== e.metaKey : !e.ctrlKey && !e.metaKey) &&
    e.altKey === c.alt &&
    e.shiftKey === c.shift &&
    pressedKey(e) === c.key
  );
}

/** The combination being pressed, or "" while only modifiers are down. */
export function comboOf(e: KeyPress) {
  if (composing(e) || typing(e) || (e.ctrlKey && e.metaKey)) return "";
  const key = pressedKey(e);
  if (/^(control|shift|alt|altgraph|meta|os|capslock|fn|dead|)$/.test(key))
    return "";
  return (
    (e.ctrlKey || e.metaKey ? "mod+" : "") +
    (e.altKey ? "alt+" : "") +
    (e.shiftKey ? "shift+" : "") +
    key
  );
}

const names: Record<string, string> = {
  enter: "Enter",
  escape: "Esc",
  " ": "Space",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
};
const keyName = (key: string) =>
  names[key] ?? (key[0] ?? "").toUpperCase() + key.slice(1);
/** How people read a shortcut: "Ctrl+Alt+K", or "⌥⌘K" on a Mac. */
export function keyLabel(combo: string, gap = "+", mac = isMac) {
  if (!combo) return "";
  const c = parse(combo);
  if (mac)
    return (
      (c.alt ? "⌥" : "") +
      (c.shift ? "⇧" : "") +
      (c.mod ? "⌘" : "") +
      keyName(c.key)
    );
  return [c.mod && "Ctrl", c.alt && "Alt", c.shift && "Shift", keyName(c.key)]
    .filter(Boolean)
    .join(gap);
}
/** The same for the aria-keyshortcuts attribute. */
export function ariaKeys(combo: string, mac = isMac) {
  if (!combo) return undefined;
  const c = parse(combo);
  return [
    c.mod && (mac ? "Meta" : "Control"),
    c.alt && "Alt",
    c.shift && "Shift",
    names[c.key] ? c.key : keyName(c.key),
  ]
    .filter(Boolean)
    .join("+");
}
