import { isMac, keyLabel } from "./keys.ts";

/** Everything a shortcut can do. Names are stored, so they stay as they are. */
export const actions = {
  palette: ["Search", "mod+k"],
  save: ["Save now", "mod+s"],
  find: ["Find in scene", "mod+f"],
  // ⌘H hides the window on a Mac.
  replace: ["Find and replace in scene", isMac ? "mod+shift+f" : "mod+h"],
  footnote: ["Insert or open a footnote", "mod+alt+n"],
  synonyms: ["Synonyms for a word", "mod+alt+y"],
  readAloud: ["Read aloud, or pause", "mod+alt+a"],
  shortcut: ["Open review", "mod+alt+k"],
  focus: ["Focus mode", "mod+alt+f"],
  projects: ["Projects", "mod+alt+p"],
  codex: ["Codex", "mod+alt+c"],
  workshop: ["Workshop", "mod+alt+w"],
  manuscript: ["Manuscript", "mod+alt+m"],
  board: ["Board", "mod+alt+b"],
  world: ["World", "mod+alt+o"],
  game: ["Game", "mod+alt+g"],
  settings: ["Settings", "mod+alt+s"],
  search: ["Search, second shortcut", "mod+alt+h"],
  exportFile: ["Export", "mod+alt+e"],
  notices: ["Recent messages and Undo", "f8"],
} as const;
export type Action = keyof typeof actions;
export const actionNames = Object.keys(actions) as Action[];
export type Bindings = Record<Action, string>;

/** A stored shortcut. Earlier versions kept one letter for Ctrl+Alt. */
function read(value: unknown) {
  if (typeof value !== "string") return;
  if (/^[a-z0-9]$/.test(value)) return "mod+alt+" + value;
  return !value || /^((mod|alt|shift)\+)*[^+\s]{1,12}$/.test(value)
    ? value
    : undefined;
}
export function bindings(saved: Partial<Record<Action, unknown>>) {
  const keys = {} as Bindings;
  const chosen = (name: Action) => Number(read(saved[name]) !== undefined);
  // Shortcuts someone chose take priority over new defaults.
  const used = new Set<string>();
  for (const name of [...actionNames].sort((a, b) => chosen(b) - chosen(a))) {
    const value = read(saved[name]) ?? actions[name][1];
    keys[name] = used.has(value) ? "" : value;
    used.add(value);
  }
  return keys;
}

// Taking these over would break writing or the browser.
const taken: Record<string, string> = {
  "mod+a": "selects everything",
  "mod+b": "makes text bold",
  "mod+i": "makes text italic",
  "mod+u": "underlines text",
  "mod+c": "copies",
  "mod+x": "cuts",
  "mod+v": "pastes",
  "mod+shift+v": "pastes plain text",
  "mod+z": "undoes the last change",
  "mod+shift+z": "repeats an undone change",
  "mod+y": "repeats an undone change",
  "mod+p": "prints",
  f7: "opens proofreading",
};
const browser =
  /^(mod\+(shift\+)?[nqrtw]|mod\+[l0-9-]|mod\+shift\+[cij]|f(1|3|5|6|10|11|12))$/;

/** Why a combination can't be the shortcut of an action, or "". */
export function shortcutProblem(
  combo: string,
  action: Action,
  keys: Bindings,
  available: readonly Action[] = actionNames,
) {
  const label = keyLabel(combo);
  if (!/^(mod\+(alt\+)?(shift\+)?[a-z0-9,./;'\\[\]`-]|f\d{1,2})$/.test(combo))
    return (
      "Use " +
      (isMac ? "⌘" : "Ctrl") +
      " with a letter, number or punctuation key, or a function key."
    );
  if (taken[combo]) return label + " " + taken[combo] + ". Choose another.";
  if (browser.test(combo))
    return label + " belongs to the browser. Choose another.";
  const other = available.find((x) => x !== action && keys[x] === combo);
  return other
    ? label + " is already used for “" + actions[other][0] + "”."
    : "";
}
