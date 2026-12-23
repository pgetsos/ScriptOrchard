import { id, type Entry, type Project } from "./model.ts";

// i18n
/** What a project starts with until its writer changes the list. */
export const defaultCategories = [
  "Characters",
  "Locations",
  "Factions",
  "Objects/Items",
  "Lore",
  "Framework",
];
export type Category = NonNullable<Project["categories"]>[number];
type Source = Pick<Project, "categories" | "entries">;
export const startingCategories = (): Category[] =>
  defaultCategories.map((title) => ({ id: title, title }));

/** Categories in the writer's order, then any others that entries use. */
export function categoriesOf(p: Source): Category[] {
  const known = new Set<string>();
  // Two writers may have added the same name.
  const list = (p.categories ?? startingCategories()).filter(
    (c) => !known.has(c.title) && known.add(c.title),
  );
  const others = new Set(
    p.entries.map((e) => e.category).filter((c) => c.trim() && !known.has(c)),
  );
  return [
    ...list,
    ...[...others]
      .sort((a, b) => a.localeCompare(b))
      .map((title) => ({ id: "used:" + title, title })),
  ];
}
/** Whether an entry is a character, by the writer's mark or the name. */
export function characterTest(p: Pick<Project, "categories">) {
  const marks = new Map(p.categories?.map((c) => [c.title, c.characters]));
  return (e: Pick<Entry, "category">) =>
    marks.get(e.category) ?? /character|npc/i.test(e.category);
}
/** Where a new character belongs. */
export function characterCategory(p: Source) {
  const isCharacter = characterTest(p);
  return (
    categoriesOf(p).find((c) => isCharacter({ category: c.title }))?.title ??
    "Characters"
  );
}
/** Compares category names in the writer's order. */
export function categoryOrder(p: Source) {
  const places = new Map(categoriesOf(p).map((c, i) => [c.title, i]));
  const place = (c: string) => places.get(c) ?? places.size;
  return (a: string, b: string) => place(a) - place(b) || a.localeCompare(b);
}

// The functions below change the project they are given. The list is stored
// the first time a writer changes it. Names identify a category, so they are
// unique within the list.
function stored(p: Project) {
  const ids = new Set<string>();
  p.categories = categoriesOf(p).map((c) => {
    const key = ids.has(c.id) ? id() : c.id;
    ids.add(key);
    return { ...c, id: key };
  });
  return p.categories;
}
function refile(p: Project, from: string, to: string) {
  for (const item of [...p.entries, ...(p.templates ?? [])])
    if (item.category === from) item.category = to;
}
export function addCategory(p: Project, title: string) {
  const list = stored(p);
  if (!list.some((c) => c.title === title)) list.push({ id: id(), title });
}
/** Rename a category. Using the name of another one merges the two. */
export function renameCategory(p: Project, from: string, to: string) {
  if (from === to) return;
  const characters = characterTest(p)({ category: from });
  const list = stored(p);
  const item = list.find((c) => c.title === from);
  if (!item) return;
  if (list.some((c) => c.title === to))
    p.categories = list.filter((c) => c !== item);
  else {
    item.title = to;
    // "Characters" renamed to "Cast" still holds the characters.
    if (characterTest({})({ category: to }) !== characters)
      item.characters = characters;
  }
  refile(p, from, to);
}
export function markCharacters(p: Project, title: string, value: boolean) {
  const item = stored(p).find((c) => c.title === title);
  if (item) item.characters = value;
}
export function moveCategory(p: Project, title: string, by: number) {
  const list = stored(p);
  const from = list.findIndex((c) => c.title === title);
  if (from < 0 || !list[from + by]) return;
  list.splice(from + by, 0, ...list.splice(from, 1));
}
/** Remove a category. Its entries and templates move to another one. */
export function removeCategory(p: Project, title: string, to?: string) {
  if (to) refile(p, title, to);
  p.categories = stored(p).filter((c) => c.title !== title);
}
