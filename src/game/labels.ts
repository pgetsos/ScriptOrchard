import type { Line } from "../../shared/model";
export const display = (l: Line) =>
  [l.speaker || "NPC", l.text.slice(0, 55) || l.id.slice(0, 8)].join(" · ");
/** Everything a picker of lines finds a line by. */
export const lineWords = (l: Line) => [l.text, l.entry].join(" ");
export const kinds = [
  "Dialogue",
  "Event",
  "Greeting",
  "Idle",
  "Reaction",
  "Recurring",
  "Farewell",
];
