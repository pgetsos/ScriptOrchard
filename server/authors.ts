// Who wrote a comment or started tracking changes. Clients send names along,
// and the server decides which of them are true.
import { mapScenes, scenesById } from "../shared/clean.ts";
import type { Project, Scene } from "../shared/model.ts";
import { same } from "../shared/patch.ts";

type Note = NonNullable<Scene["comments"]>[number];

/**
 * A project as somebody other than the owner may store it. New comments and
 * tracked changes get their name. Comments that were there keep their author,
 * and their text unless they are their own. Anybody may resolve them.
 *
 * `versions` are the stored project and a few before it, the newest first, so
 * that undoing a deletion brings comments back as they were. `brought` is for
 * projects from a file or from history: their comments can have other authors.
 */
export function signed(
  project: Project,
  versions: Project[],
  name: string,
  brought = false,
): Project {
  const before = scenesById(versions[0]);
  let known: ReturnType<typeof index> | undefined;
  const added = " (added by " + name + ")";
  /** A name the server knows nothing about. In a file it can be true. */
  const claimed = (author: string) =>
    !brought || !author.trim() || author === name
      ? name
      : author.endsWith(added)
        ? author
        : author.slice(0, 200) + added;

  const note = (x: Note): Note => {
    known ??= index(versions);
    const old = known.notes.get(x.id);
    if (old) {
      const body = old.author === name ? x.body : old.body;
      return x.author === old.author && x.body === body
        ? x
        : { ...x, author: old.author, body };
    }
    // A copied scene has copies of its comments.
    if (x.author === name || known.words.has(key(x.author, x.body))) return x;
    return { ...x, author: claimed(x.author) };
  };
  return mapScenes(project, (scene) => {
    const old = before.get(scene.id);
    if (old === scene) return scene;
    let next = scene;
    if (scene.comments && !same(scene.comments, old?.comments)) {
      const comments = scene.comments.map(note);
      if (comments.some((x, i) => x !== scene.comments![i]))
        next = { ...next, comments };
    }
    const { tracking } = scene;
    if (tracking && !same(tracking, old?.tracking)) {
      known ??= index(versions);
      const author =
        known.tracking.get(key(scene.id, tracking.date)) ??
        claimed(tracking.author);
      if (author !== tracking.author)
        next = { ...next, tracking: { ...tracking, author } };
    }
    return next;
  });
}

const key = (...parts: string[]) => JSON.stringify(parts);
function index(versions: Project[]) {
  const notes = new Map<string, Note>(),
    words = new Set<string>(),
    tracking = new Map<string, string>();
  for (const version of versions)
    for (const scene of scenesById(version).values()) {
      for (const x of scene.comments ?? []) {
        if (!notes.has(x.id)) notes.set(x.id, x);
        words.add(key(x.author, x.body));
      }
      const { tracking: t } = scene;
      if (t && !tracking.has(key(scene.id, t.date)))
        tracking.set(key(scene.id, t.date), t.author);
    }
  return { notes, words, tracking };
}
