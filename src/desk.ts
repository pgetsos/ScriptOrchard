import { useSyncExternalStore } from "react";
import { ariaKeys, keyLabel, shortcut, type KeyPress } from "./keys";
import { keep, recall } from "./local";
import { actionNames, bindings, type Action, type Bindings } from "./bindings";
import { channel } from "./channel";

// How this browser shows the desk: theme, layout and keyboard shortcuts. Only
// what someone chose is stored, under "desk-v1", so new defaults can follow.

const looks = {
  theme: "Midnight",
  measure: 910,
  gutter: 7,
  paragraph: 1,
  highlight: "Off",
  font: "Literary",
  width: 310,
  panel: "Right",
  rail: "Left",
  chatSize: 360,
  line: 1.75,
  tabs: true,
};
export type Looks = typeof looks;
/** Ranges of the numbers, which style the page as they are. */
export const ranges = {
  measure: [520, 1200],
  gutter: [2, 20],
  paragraph: [0, 2],
  width: [230, 460],
  chatSize: [280, 520],
  line: [1.2, 2.4],
} as const;

type Saved = Partial<Record<Action | keyof Looks, unknown>>;
function resolve(saved: Saved): Looks & { keys: Bindings } {
  const value = { ...looks } as Record<string, unknown>;
  for (const [name, fallback] of Object.entries(looks)) {
    const chosen = saved[name as keyof Looks];
    if (typeof chosen !== typeof fallback) continue;
    const range = ranges[name as keyof typeof ranges];
    value[name] = range
      ? Math.min(range[1], Math.max(range[0], Number(chosen) || range[0]))
      : chosen;
  }
  return { ...(value as Looks), keys: bindings(saved) };
}
function stored(): Saved {
  const saved = recall<unknown>("desk-v1", {});
  return saved && typeof saved === "object" && !Array.isArray(saved)
    ? (saved as Saved)
    : {};
}
function apply(c: Looks) {
  const root = document.documentElement;
  root.dataset.theme =
    c.theme === "System"
      ? matchMedia("(prefers-color-scheme: dark)").matches
        ? "Midnight"
        : "Paper"
      : c.theme;
  // The browser's own bars take the colour of the header.
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute(
      "content",
      getComputedStyle(root).getPropertyValue("--header").trim() || "#18191d",
    );
  root.dataset.highlight = c.highlight;
  root.style.setProperty("--measure", c.measure + "px");
  root.style.setProperty("--text-inset", c.gutter + "%");
  root.style.setProperty("--para-gap", c.paragraph + "em");
  root.dataset.panel = c.panel;
  root.dataset.rail = c.rail;
  root.style.setProperty("--chat-size", c.chatSize + "px");
  root.style.setProperty(
    "--reader",
    c.font === "Literary"
      ? "var(--serif)"
      : c.font === "Mono"
        ? "Consolas,monospace"
        : "system-ui,sans-serif",
  );
  root.style.setProperty("--leading", String(c.line));
  root.style.setProperty("--sidebar-size", c.width + "px");
  root.dataset.tabs = String(c.tabs);
}

export const desk = channel(resolve(stored()));
function refresh() {
  desk.set(resolve(stored()));
  apply(desk.get());
}
apply(desk.get());
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () =>
  apply(desk.get()),
);
// Another tab changed the layout or a shortcut.
window.addEventListener("storage", (e) => {
  if (e.key === "desk-v1") refresh();
});

export const useDesk = () => useSyncExternalStore(desk.subscribe, desk.get);
/** Change the layout or shortcuts. Undefined goes back to the default. */
export function changeDesk(patch: Saved) {
  keep("desk-v1", { ...stored(), ...patch });
  refresh();
}
export const resetLooks = () =>
  changeDesk(Object.fromEntries(Object.keys(looks).map((k) => [k, undefined])));
export const resetKeys = () =>
  changeDesk(Object.fromEntries(actionNames.map((k) => [k, undefined])));
export const defaultLooks: Looks = looks;

// While someone records a new shortcut, the keys do nothing else.
let recording = false;
export const record = (on: boolean) => (recording = on);
/** Whether a press is the shortcut chosen for an action. */
export const pressed = (e: KeyPress, action: Action) =>
  !recording && shortcut(e, desk.get().keys[action]);
/** The action chosen for a press, among those available now. */
export const actionOf = (e: KeyPress, available: readonly Action[]) =>
  available.find((name) => pressed(e, name));

/** The labels of an action's shortcut, for buttons that mention it. */
export function useShortcut(action: Action) {
  const combo = useDesk().keys[action];
  return {
    label: keyLabel(combo),
    // " (Ctrl+K)" after a tooltip, or nothing when it has no shortcut.
    hint: combo ? " (" + keyLabel(combo) + ")" : "",
    keys: keyLabel(combo, " "),
    aria: ariaKeys(combo),
  };
}
