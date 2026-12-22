import { reconcile } from "../shared/merge.ts";
import { id, outline, type Project, type Scene } from "../shared/model.ts";

// How text from the editor gets into the project.

export const findScene = (p: Project, key: string): Scene | undefined =>
  outline(p).find((r) => r.scene.id === key)?.scene;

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
