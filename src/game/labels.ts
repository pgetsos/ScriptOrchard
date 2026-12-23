import type { Line, Position } from "../../shared/model";
import { t } from "../i18n";
import { sceneNumber } from "../ui";
export const display = (l: Line) =>
  [l.speaker || t("NPC"), l.text.slice(0, 55) || l.id.slice(0, 8)].join(" · ");
/** Everything a picker of lines finds a line by. */
export const lineWords = (l: Line) => [l.text, l.entry].join(" ");
/** Saved with a line in English. */
// i18n
export const kinds = [
  "Dialogue",
  "Event",
  "Greeting",
  "Idle",
  "Reaction",
  "Recurring",
  "Farewell",
];
/** A scene in an exported file, which is in English for everybody. */
export const nameInFile = (r: Position) =>
  // not translated: goes into the file
  sceneNumber(r) + " " + (r.scene.title.trim() || "Untitled scene");
