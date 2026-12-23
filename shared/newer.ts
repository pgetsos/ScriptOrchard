import { english, type Forms } from "./message.ts";

/** Parts of a list that have a name for writers. src/fileNotices.ts reads them again. */
// i18n
export const lostIn: Record<string, Forms> = {
  acts: { one: "{field} in {n} act", other: "{field} in {n} acts" },
  chapters: { one: "{field} in {n} chapter", other: "{field} in {n} chapters" },
  scenes: { one: "{field} in {n} scene", other: "{field} in {n} scenes" },
  drafts: { one: "{field} in {n} draft", other: "{field} in {n} drafts" },
  entries: {
    one: "{field} in {n} Codex entry",
    other: "{field} in {n} Codex entries",
  },
  snippets: { one: "{field} in {n} snippet", other: "{field} in {n} snippets" },
  chats: { one: "{field} in {n} chat", other: "{field} in {n} chats" },
  messages: {
    one: "{field} in {n} chat message",
    other: "{field} in {n} chat messages",
  },
  lines: {
    one: "{field} in {n} line of dialogue",
    other: "{field} in {n} lines of dialogue",
  },
  choices: { one: "{field} in {n} choice", other: "{field} in {n} choices" },
  quests: { one: "{field} in {n} quest", other: "{field} in {n} quests" },
  maps: { one: "{field} in {n} map", other: "{field} in {n} maps" },
  pins: { one: "{field} in {n} map pin", other: "{field} in {n} map pins" },
  events: { one: "{field} in {n} event", other: "{field} in {n} events" },
  prompts: { one: "{field} in {n} prompt", other: "{field} in {n} prompts" },
  trash: {
    one: "{field} in {n} deleted item",
    other: "{field} in {n} deleted items",
  },
};
/** "soundDesign" and "sound_design" as words. */
const words = (key: string) =>
  key
    .slice(0, 60)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\s]+/g, " ")
    .trim()
    .toLowerCase();
const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object";
/** A field that holds nothing is no loss. */
const isEmpty = (value: unknown) =>
  value == null ||
  value === "" ||
  (isObject(value) && !Object.keys(value).length);

/**
 * What a file holds that was left out when it was read, by name. A project
 * saved by a newer release can have parts that this one does not know.
 */
export function leftOut(raw: unknown, read: unknown) {
  const found = new Map<
    string,
    { field: string; list?: string; count: number }
  >();
  function compare(from: unknown, to: unknown, place: string, list?: string) {
    if (!isObject(from) || !isObject(to) || from === to) return;
    if (Array.isArray(from)) {
      if (Array.isArray(to))
        for (const [i, value] of from.entries())
          compare(value, to[i], place, place);
      return;
    }
    for (const key of Object.keys(from)) {
      if (Object.hasOwn(to, key)) {
        compare(from[key], to[key], key);
        continue;
      }
      if (isEmpty(from[key])) continue;
      const id = JSON.stringify([place, !!list, key]);
      const known = found.get(id);
      if (known) known.count++;
      else if (found.size < 500)
        found.set(id, {
          field: words(key) + (place && !list ? " in " + words(place) : ""),
          list,
          count: 1,
        });
    }
  }
  compare(raw, read, "");
  return [...found.values()].map(({ field, list, count }) => {
    if (!list) return field;
    if (!Object.hasOwn(lostIn, list))
      return `${field} in ${count} ${words(list)}`;
    return english({ text: lostIn[list], values: { field, n: count } });
  });
}

/** Whether a file says itself that this release can't read it. */
export function isNewer(file: unknown) {
  if (!isObject(file)) return false;
  const { format, project = file } = file;
  return (
    (isObject(project) &&
      typeof project.version === "number" &&
      project.version > 1) ||
    (typeof format === "string" &&
      /^ScriptOrchard\/\d{1,6}$/.test(format) &&
      format !== "ScriptOrchard/1")
  );
}
// i18n
export const newerFile =
  "This file was saved by a newer version of Script Orchard. Update Script Orchard to open it.";
// i18n
export const losses = {
  file: "This file has data that this version of Script Orchard does not know, probably because a newer version saved it. This would be lost: {lost}. Update Script Orchard first to keep it.",
  backup:
    "This backup has data that this version of Script Orchard does not know, probably because a newer version saved it. This would be lost: {lost}. Update Script Orchard first to keep it.",
};
export const mostLost = 8;
/** What a writer reads before something is read without some of its parts. */
export function lossText(lost: string[], what: keyof typeof losses = "file") {
  const shown = lost.slice(0, mostLost);
  if (lost.length > shown.length)
    shown.push(`${lost.length - shown.length} more`);
  return losses[what].replace("{lost}", () => shown.join(", "));
}
