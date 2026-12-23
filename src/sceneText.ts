import { reconcile } from "../shared/merge.ts";
import { id, outline, type Project, type Scene } from "../shared/model.ts";
import { sceneNotes } from "../shared/text.ts";

// How text from the editor gets into the project.

export const findScene = (p: Project, key: string): Scene | undefined =>
  outline(p).find((r) => r.scene.id === key)?.scene;

/** How many footnotes the chapter has before this scene. */
export function notesBefore(p: Project, key: string) {
  for (const { chapters } of p.acts)
    for (const { scenes } of chapters) {
      const at = scenes.findIndex((x) => x.id === key);
      if (at >= 0)
        return scenes
          .slice(0, at)
          .reduce((n, scene) => n + sceneNotes(scene).length, 0);
    }
  return 0;
}

/** The project with another text in one scene. */
const withText = (p: Project, key: string, body: string): Project => ({
  ...p,
  acts: p.acts.map((a) => ({
    ...a,
    chapters: a.chapters.map((c) => ({
      ...c,
      scenes: c.scenes.map((x) =>
        x.id === key ? { ...x, html: true, body } : x,
      ),
    })),
  })),
});
export type Written = {
  /** The text of the project that the editor started from, and its HTML. */
  from: string;
  fromHtml: () => string;
  html: string;
  /** A scene as HTML. Older ones hold plain text. */
  open: (scene: Scene) => string;
};
/**
 * Stores what someone wrote. When the scene changed in the meantime, both
 * changes go in. If they are about the same words, what is being written stays
 * and the other version becomes a draft of the scene, which gives false.
 */
export function writeScene(
  p: Project,
  key: string,
  { from, fromHtml, html, open }: Written,
) {
  const scene = findScene(p, key);
  if (!scene) return true;
  let body = html,
    fits = true;
  if (scene.body !== from) {
    const theirs = open(scene);
    try {
      const merged = reconcile(
        withText(p, key, fromHtml()),
        withText(p, key, html),
        withText(p, key, theirs),
      );
      body = findScene(merged, key)!.body;
    } catch {
      fits = false;
      // The list still belongs to the project before this change.
      scene.drafts = [
        ...(scene.drafts ?? []),
        {
          id: id(),
          // not translated: saved in the project. Drafts shows it with t()
          title: "Changed at the same time",
          body: theirs,
          html: true,
        },
      ];
    }
  }
  Object.assign(scene, { html: true, body });
  return fits;
}
