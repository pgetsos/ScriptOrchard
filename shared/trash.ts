import { id, type Project } from "./model.ts";

/** Move an outline item, entry, chat or snippet to the trash. */
export function discard(p: Project, target: string) {
  const groups: [string, string, { id: string; title: string }[]][] = [
    ["Chat", "", p.chats],
    ["Codex entry", "", p.entries],
    ["Snippet", "", p.snippets],
    ["Act", "", p.acts],
  ];
  for (const a of p.acts) {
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
      item: item as NonNullable<Project["trash"]>[number]["item"],
    });
    return true;
  }
  return false;
}
