import { idsOf, withFreshIds } from "./ids.ts";
import { untangle } from "./merge.ts";
import { outline, type Project } from "./model.ts";
import { copy, share } from "./patch.ts";

/** Whether a problem that the schema found is one that `mend` knows. */
export const isRepairable = ({ message }: { message: string }) =>
  message === "Duplicate identifiers" ||
  message === "Duplicate or circular scene dependencies";
/**
 * Puts right what would keep a whole project from being stored although every
 * part of it is fine: two items with the same id, and scenes that wait for each
 * other. No text changes. Returns the same object when there is nothing to do.
 */
export function mend(project: Project): Project {
  const p = copy(project),
    used = new Set<string>();
  let changed = false;
  const own = <T extends { id: string }>(list: T[]) => {
    list.forEach((x, i) => {
      if (used.has(x.id)) {
        // What is inside an act or chapter gets its turn below.
        const inner = "chapters" in x || "scenes" in x;
        list[i] = withFreshIds(x, inner ? new Set([x.id]) : idsOf(x));
        changed = true;
      }
      used.add(list[i].id);
    });
  };
  own(p.acts);
  for (const act of p.acts) {
    own(act.chapters);
    for (const chapter of act.chapters) own(chapter.scenes);
  }
  own(p.entries);
  own(p.chats);
  own(p.snippets);
  const scenes = outline(p).map((r) => r.scene);
  for (const scene of scenes) {
    const once = [...new Set(scene.dependsOn)];
    if (once.length === (scene.dependsOn?.length ?? 0)) continue;
    scene.dependsOn = once;
    changed = true;
  }
  if (untangle(scenes, new Set(scenes.map((s) => s.id)))) changed = true;
  return changed ? share(project, p) : project;
}
