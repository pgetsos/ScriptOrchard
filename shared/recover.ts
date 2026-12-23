import { idsOf, withFreshIds } from "./ids.ts";
import { untangle } from "./merge.ts";
import {
  newChapter,
  newScene,
  outline,
  type Project,
  type Scene,
} from "./model.ts";
import { uniqueNotes } from "./noteParts.ts";
import { same } from "./patch.ts";

// Puts back what a project had before, next to what it has now. Not in
// trash.ts, which the first screen loads.

type Trashed = NonNullable<Project["trash"]>[number]["item"];

/** Fields that hold no words, so a difference there makes no other version. */
const quiet = new Set(
  "status cast location dependsOn target tension emotion pin pinned date edited".split(
    " ",
  ),
);
/** Whether an item says everything that an older copy of it says. */
const says = (now: object, old: object) =>
  Object.entries(old).every(([key, value]) => {
    if (quiet.has(key)) return true;
    const own: unknown = (now as Record<string, unknown>)[key];
    return Array.isArray(value)
      ? value.every((x) => Array.isArray(own) && own.some((y) => same(x, y)))
      : same(value, own);
  });

export type Recovered = {
  /** Its title in quotes. */
  name: string;
  /** False when the project still has all of it. The trash keeps it then. */
  back: boolean;
  /** Titles of what stayed in the project unchanged, so it isn't added again. */
  still: string[];
  /** Titles of what has other text there now, so this is a second version. */
  second: string[];
  /** Some prerequisites are left out, or scenes would wait for each other. */
  untied: boolean;
};
// i18n
const untitled = { scene: "an untitled scene", other: "an untitled item" };
const named = (item: Trashed) =>
  item.title.trim()
    ? "“" + item.title.trim() + "”"
    : untitled["html" in item ? "scene" : "other"];
/**
 * Puts an item from the trash back. Parts of it can be in the project again, or
 * still, for example because somebody else had moved a scene out of a chapter
 * before it was deleted. Without its old parent, it goes where `near` is.
 */
export function recover(
  p: Project,
  key: string,
  near = "",
): Recovered | undefined {
  const trashed = p.trash?.find((x) => x.id === key);
  if (!trashed) return;
  const rows = outline(p);
  const here = rows.find((r) => r.scene.id === near) ?? rows[0];
  const { kind, parent, index } = trashed;
  const groups: Record<string, { id: string }[]> = {
    Chat: p.chats,
    Snippet: p.snippets,
    "Codex entry": p.entries,
    Act: p.acts,
    Chapter: (p.acts.find((a) => a.id === parent) ?? here.act).chapters,
    Scene: (rows.find((r) => r.chapter.id === parent) ?? here).chapter.scenes,
  };
  if (!Object.hasOwn(groups, kind)) return;
  const live = new Map<string, object>(
    [
      ...p.entries,
      ...p.chats,
      ...p.snippets,
      ...rows.flatMap((r) => [r.act, r.chapter, r.scene]),
    ].map((x) => [x.id, x]),
  );
  const still: string[] = [],
    second: string[] = [];
  /** What the project doesn't have, or nothing. */
  function missing<T extends Trashed>(item: T): T | undefined {
    const now = live.get(item.id);
    const inner = "chapters" in item ? "chapters" : "scenes";
    const parts = (item as Record<string, unknown>)[inner];
    if (Array.isArray(parts)) {
      const rest = parts.flatMap((x: Trashed) => missing(x) ?? []);
      if (!rest.length && now) return;
      // The scenes can all live elsewhere. The chapter has a title and a recap.
      if (!rest.length)
        rest.push(inner === "scenes" ? newScene() : newChapter());
      return { ...item, [inner]: rest };
    }
    if (!now) return item;
    if (says(now, item)) return void still.push(named(item));
    second.push(named(item));
    return item;
  }
  const name = named(trashed.item);
  const rest = missing(trashed.item);
  if (!rest) return { name, back: false, still, second, untied: false };
  const item = withFreshIds(
    rest,
    idsOf([p.acts, p.entries, p.chats, p.snippets]),
  );
  groups[kind].splice(index, 0, item);
  p.trash = p.trash!.filter((x) => x.id !== key);
  p.acts = uniqueNotes(p.acts);
  const untied = untangle(
    outline(p).map((r) => r.scene),
    idsOf(item),
  );
  return { name, back: true, still, second, untied };
}

/**
 * Gives a scene the words of an earlier version, with the changes that nobody
 * had decided on then. What was made since stays: drafts, comments, notes for
 * planning and the scenes it waits for.
 */
export function restoreWords(p: Project, old: Scene) {
  const scene = outline(p).find((r) => r.scene.id === old.id)?.scene;
  if (!scene) throw Error("The scene was removed.");
  const { title, summary, body, html, tracking } = old;
  Object.assign(scene, { title, summary, body, html });
  // Without it, readers would see suggestions as part of the text.
  if (tracking) scene.tracking = tracking;
  else delete scene.tracking;
  // A footnote can have moved to another scene since.
  p.acts = uniqueNotes(p.acts);
}
