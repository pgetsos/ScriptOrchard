import { categoriesOf, startingCategories } from "./categories.ts";
import { append } from "./doc.ts";
import { unwritten } from "./imports.ts";
import { blank, id, type Project } from "./model.ts";

// Puts what a file holds into a project that has work of its own, and takes it
// out again.

/** Lists that simply get longer. Each item has an id. */
const lists = [
  "entries",
  "snippets",
  "chats",
  "events",
  "promises",
  "connections",
  "relationshipHistory",
  "maps",
  "structures",
  "templates",
  "prompts",
  "assistants",
] as const;

/** Fields that name something by its id. */
const references = new Set(
  "id cast location dependsOn parent other scene source target place setup payoff due character npc start path".split(
    " ",
  ),
);
const uuid = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi;
/** Every id, wherever it is. Categories are known by their name instead. */
function idsOf(value: unknown, found = new Set<string>()) {
  // Notes are part of the text they belong to.
  if (typeof value === "string")
    for (const [, key] of value.matchAll(/data-footnote="([\w-]{8,64})"/g))
      found.add(key);
  if (!value || typeof value !== "object") return found;
  if (Array.isArray(value)) for (const item of value) idsOf(item, found);
  else
    for (const [key, part] of Object.entries(value))
      if (key === "id" && typeof part === "string") found.add(part);
      else if (key !== "categories") idsOf(part, found);
  return found;
}
/** A copy in which ids that are taken already are new, wherever they stand. */
function withFreshIds(from: Project, taken: Set<string>): Project {
  const fresh = new Map<string, string>();
  for (const key of idsOf(from)) if (taken.has(key)) fresh.set(key, id());
  if (!fresh.size) return structuredClone(from);
  const copy = (value: unknown, key = ""): unknown => {
    if (typeof value === "string") {
      // Text of a scene names Codex entries and notes by their id.
      const next = value.replace(uuid, (x) => fresh.get(x) ?? x);
      return next === value && references.has(key)
        ? (fresh.get(value) ?? value)
        : next;
    }
    if (Array.isArray(value)) return value.map((x) => copy(x, key));
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, part]) => [key, copy(part, key)]),
    );
  };
  return copy(from) as Project;
}

type Game = NonNullable<Project["game"]>;
const hasGame = (game?: Game) =>
  !!game &&
  !!(game.lines.length || game.quests.length || game.variables.length);
/** Two games can't be joined, as both decide what happens first. */
export const gamesClash = (p: Project, from: Project) =>
  hasGame(p.game) && hasGame(from.game);

/** What was added, so that it can be taken out again. */
export type Added = {
  ids: Set<string>;
  /** Fields that hold something else now: before and after. */
  fields: Map<keyof Project, [before: unknown, after: unknown]>;
  /** The first new scene. */
  scene: string;
};
/**
 * Adds a file to a project. Its chapters go after the last one, or its acts if
 * it has any. Title page, goals and settings of the project stay.
 */
export function addProject(p: Project, file: Project): Added {
  const from = withFreshIds(file, idsOf(p));
  const added: Added = {
    ids: new Set(),
    fields: new Map(),
    scene: from.acts[0].chapters[0].scenes[0].id,
  };
  const note = (items: readonly { id: string }[]) => {
    for (const item of items) added.ids.add(item.id);
  };
  const change = <K extends keyof Project>(key: K, value: Project[K]) => {
    added.fields.set(key, [structuredClone(p[key]), structuredClone(value)]);
    p[key] = value;
  };
  // A new project starts with an empty scene that nobody misses.
  if (unwritten(p)) p.acts = [];
  if (p.acts.length && from.acts.length === 1 && !from.acts[0].title.trim()) {
    const { chapters } = from.acts[0];
    note(chapters);
    append(p.acts.at(-1)!.chapters, chapters);
  } else {
    note(from.acts);
    append(p.acts, from.acts);
  }
  // Sharing an entry with other projects is a decision of its own.
  for (const entry of from.entries) delete entry.shared;
  const known = new Set(categoriesOf(p).map((c) => c.title)),
    categories = from.categories?.filter((c) => !known.has(c.title));
  if (categories?.length)
    change("categories", [
      ...(p.categories ?? startingCategories()),
      ...categories,
    ]);
  for (const key of lists) {
    const items = from[key] as { id: string }[] | undefined;
    if (!items?.length) continue;
    note(items);
    append(((p as Record<string, unknown>)[key] ??= []) as unknown[], items);
  }
  const words = new Set(p.dictionary);
  if (from.dictionary?.some((word) => !words.has(word)))
    change("dictionary", [...new Set([...words, ...from.dictionary])]);
  const glossary = from.glossary?.trim();
  if (glossary && !p.glossary?.includes(glossary))
    change(
      "glossary",
      [p.glossary?.trim(), glossary].filter(Boolean).join("\n"),
    );
  if (hasGame(from.game) && !hasGame(p.game)) change("game", from.game);
  return added;
}

/** Takes out what was added. Other changes made since then stay. */
export function takeOut(p: Project, { ids, fields }: Added) {
  const rest = <T extends { id: string }>(items: T[]) =>
    items.filter((item) => !ids.has(item.id));
  p.acts = rest(p.acts)
    .map((act) => ({ ...act, chapters: rest(act.chapters) }))
    .filter((act) => act.chapters.length);
  if (!p.acts.length) p.acts = blank().acts;
  for (const key of lists) {
    const items = p[key] as { id: string }[] | undefined;
    if (items) Object.assign(p, { [key]: rest(items) });
  }
  for (const [key, [before, after]] of fields) {
    // Saving moves the recordings of a game out of the project.
    if (key !== "game" && JSON.stringify(p[key]) !== JSON.stringify(after))
      continue;
    if (before === undefined) delete p[key];
    else Object.assign(p, { [key]: before });
  }
}
