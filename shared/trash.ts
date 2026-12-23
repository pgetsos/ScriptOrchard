import { id, newAct, newChapter, newScene, type Project } from "./model.ts";

type Trashed = NonNullable<Project["trash"]>[number]["item"];

/** Move an outline item, entry, chat or snippet to the trash. */
export function discard(p: Project, target: string) {
  // i18n: 0
  const groups: [string, string, { id: string; title: string }[]][] = [
    ["Chat", "", p.chats],
    ["Codex entry", "", p.entries],
    ["Snippet", "", p.snippets],
    ["Act", "", p.acts],
  ];
  for (const a of p.acts) {
    // Both names are in src/pages.ts too.
    groups.push(["Chapter", a.id, a.chapters]);
    for (const c of a.chapters) groups.push(["Scene", c.id, c.scenes]);
  }
  for (const [kind, parent, items] of groups) {
    const index = items.findIndex((i) => i.id === target);
    if (index < 0) continue;
    const [item] = items.splice(index, 1);
    (p.trash ??= []).unshift({
      id: id(),
      kind,
      parent,
      index,
      item: item as Trashed,
    });
    return true;
  }
  return false;
}

/** A chapter always has a scene, and an act a chapter. */
export function fill(p: Project) {
  for (const a of p.acts) {
    for (const c of a.chapters) if (!c.scenes.length) c.scenes.push(newScene());
    if (!a.chapters.length) a.chapters.push(newChapter());
  }
  if (!p.acts.length) p.acts.push(newAct());
}
