import { categoriesOf, startingCategories } from "./categories.ts";
import { cleanHtml } from "./clean.ts";
import { append } from "./doc.ts";
import { idsOf, withFreshIds } from "./ids.ts";
import { unwritten } from "./imports.ts";
import { english, message, type Message, type Say } from "./message.ts";
import { outline, type Project } from "./model.ts";
import { copy, plain } from "./patch.ts";
import { titleOf } from "./scenes.ts";
import { discard, fill } from "./trash.ts";

// Puts what a file holds into a project that has work of its own, and takes it
// out again.

/** Lists that simply get longer. Each item has an id. */
// i18n
const lists = {
  entries: "a Codex entry",
  snippets: "a snippet",
  chats: "a chat",
  events: "an event",
  promises: "a setup",
  connections: "a relationship",
  relationshipHistory: "a relationship snapshot",
  maps: "a map",
  structures: "a structure",
  templates: "a template",
  prompts: "a prompt",
  assistants: "an assistant",
} as const;
type List = keyof typeof lists;
/** The trash has no place for the others. */
const trashed = new Set<List>(["entries", "snippets", "chats"]);

type Game = NonNullable<Project["game"]>;
const hasGame = (game?: Game) =>
  !!game &&
  !!(game.lines.length || game.quests.length || game.variables.length);
/** Two games can't be joined, as both decide what happens first. */
export const gamesClash = (p: Project, from: Project) =>
  hasGame(p.game) && hasGame(from.game);

type Part = { id: string; title?: string } & Record<string, unknown>;
/** What was added, so that it can be taken out again. */
export type Added = {
  /** Every part as it was in the file: acts, chapters, scenes, entries, ... */
  parts: Map<string, Part>;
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
    parts: new Map(),
    fields: new Map(),
    scene: from.acts[0].chapters[0].scenes[0].id,
  };
  // Copies, because people go on working on what was added.
  const note = (items: readonly { id: string }[]) => {
    for (const item of copy(items) as Part[]) {
      added.parts.set(item.id, item);
      note(inside(item));
    }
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
  for (const key of Object.keys(lists) as List[]) {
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

/** The chapters of an act, or the scenes of a chapter. */
const inside = (item: object) =>
  ("chapters" in item
    ? item.chapters
    : "scenes" in item
      ? item.scenes
      : []) as Part[];
/**
 * Whether a part still says what the file said. The server tidies a file when
 * it stores it: formatting, names of authors, recordings in the text.
 */
function intact(now: unknown, was: unknown, key = ""): boolean {
  if (now === was || (!now && !was) || key === "author" || key === "at")
    return true;
  if (typeof now === "string" && typeof was === "string")
    return key === "body"
      ? now === cleanHtml(was)
      : was.startsWith("data:") && now.startsWith("media:");
  if (Array.isArray(now) && Array.isArray(was))
    return now.length === was.length && now.every((x, i) => intact(x, was[i]));
  if (!plain(now) || !plain(was)) return false;
  return [...new Set([...Object.keys(now), ...Object.keys(was)])].every(
    (k) =>
      // These are looked at one by one, and a speaker is named by the Codex.
      k === "chapters" ||
      k === "scenes" ||
      (k === "speaker" && !!now.character) ||
      intact(now[k], was[k], k),
  );
}
/**
 * What somebody changed in the added parts, with a name for each. An act or a
 * chapter that now holds something of their own counts as well.
 */
export function changedParts(
  p: Project,
  { parts, fields }: Added,
  say: Say = english,
) {
  const changed = new Map<string, string>();
  const look = (item: { id: string; title?: string }, name: Message) => {
    const was = parts.get(item.id);
    if (
      !was ||
      (intact(item, was) && inside(item).every((x) => parts.has(x.id)))
    )
      return;
    const title = titleOf({ title: item.title ?? "" });
    changed.set(item.id, say(title ? message("“{title}”", { title }) : name));
  };
  p.acts.forEach((act, i) => look(act, message("Act {n}", { n: i + 1 })));
  let last = "";
  for (const { chapter, n, scene, si } of outline(p)) {
    if (chapter.id !== last) look(chapter, message("Chapter {n}", { n }));
    last = chapter.id;
    look(scene, message("Scene {n}", { n: `${n}.${si + 1}` }));
  }
  for (const [key, one] of Object.entries(lists))
    for (const item of (p[key as List] ?? []) as Part[])
      look(item, message(one));
  if (fields.has("game") && !intact(p.game, fields.get("game")![1]))
    changed.set("game", say(message("the game")));
  return {
    changed,
    /** Those that stay in the project, as the trash has no place for them. */
    stay: [...changed].flatMap(([key, name]) =>
      key === "game" ||
      Object.keys(lists).some(
        (list) =>
          !trashed.has(list as List) &&
          (p[list as List] as Part[] | undefined)?.some((x) => x.id === key),
      )
        ? [name]
        : [],
    ),
  };
}

/**
 * Takes out what was added. If any of it was changed since, all of it goes to
 * the trash, except for changed parts that the trash can't hold: they stay.
 * What was not in the file stays where it is.
 */
export function takeOut(p: Project, added: Added) {
  const { parts, fields } = added,
    { changed } = changedParts(p, added);
  const trash = p.trash && [...p.trash];
  const whole = (item: Part): boolean =>
    parts.has(item.id) && inside(item).every(whole);
  const out = (items: Part[]): string[] =>
    items.flatMap((x) => (whole(x) ? [x.id] : out(inside(x))));
  for (const key of out(p.acts)) discard(p, key);
  for (const key of trashed)
    for (const x of (p[key] as Part[]).filter((x) => parts.has(x.id)))
      discard(p, x.id);
  if (!changed.size) {
    if (trash) p.trash = trash;
    else delete p.trash;
  }
  fill(p);
  for (const key of Object.keys(lists) as List[]) {
    const items = p[key] as Part[] | undefined;
    if (items?.some((x) => parts.has(x.id)))
      Object.assign(p, {
        [key]: items.filter((x) => !parts.has(x.id) || changed.has(x.id)),
      });
  }
  for (const [key, [before, after]] of fields) {
    if (
      key === "game"
        ? changed.has(key)
        : JSON.stringify(p[key]) !== JSON.stringify(after)
    )
      continue;
    if (before === undefined) delete p[key];
    else Object.assign(p, { [key]: before });
  }
}
