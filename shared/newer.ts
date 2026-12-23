/** Lists that have a better name than their key: one item, several items. */
const lists: Record<string, [string, string]> = {
  acts: ["act", "acts"],
  chapters: ["chapter", "chapters"],
  scenes: ["scene", "scenes"],
  drafts: ["draft", "drafts"],
  entries: ["Codex entry", "Codex entries"],
  snippets: ["snippet", "snippets"],
  chats: ["chat", "chats"],
  messages: ["chat message", "chat messages"],
  lines: ["line of dialogue", "lines of dialogue"],
  choices: ["choice", "choices"],
  quests: ["quest", "quests"],
  maps: ["map", "maps"],
  pins: ["map pin", "map pins"],
  events: ["event", "events"],
  prompts: ["prompt", "prompts"],
  trash: ["deleted item", "deleted items"],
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
    const [one, many] = Object.hasOwn(lists, list)
      ? lists[list]
      : [words(list), words(list)];
    return `${field} in ${count} ${count === 1 ? one : many}`;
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
/** What a writer reads before something is read without some of its parts. */
export function lossText(lost: string[], what = "This file") {
  const shown = lost.slice(0, 8);
  if (lost.length > shown.length)
    shown.push(`${lost.length - shown.length} more`);
  return `${what} has data that this version of Script Orchard does not know, probably because a newer version saved it. This would be lost: ${shown.join(", ")}. Update Script Orchard first to keep it.`;
}
