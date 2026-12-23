// Who wrote a comment or started tracking changes. Clients send names along,
// and the server decides which of them are true.
import { mapScenes, scenesById } from "../shared/clean.ts";
import type { Note } from "../shared/comments.ts";
import type { Project } from "../shared/model.ts";
import { same } from "../shared/patch.ts";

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
  const now = new Date().toISOString();
  /** A time that a client sent, if it can be true. */
  const past = (at = "") =>
    Date.parse(at) <= Date.parse(now) ? new Date(at).toISOString() : undefined;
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
    const replies = x.replies?.map((y) => {
      const was = old?.replies?.find((z) => z.id === y.id);
      if (was) return was.author === name ? { ...was, body: y.body } : was;
      return y.author === name || known!.words.has(key(y.author, y.body))
        ? { ...y, at: past(y.at) ?? now }
        : { ...y, author: claimed(y.author), at: past(y.at) ?? now };
    });
    if (replies && !same(replies, x.replies)) x = { ...x, replies };
    if (old) {
      const { author, at } = old,
        body = author === name ? x.body : old.body;
      if (x.author === author && x.body === body && x.at === at) return x;
      const next = { ...x, author, body, at };
      if (!at) delete next.at;
      return next;
    }
    // One without a date is older than dates are.
    if (x.at && !past(x.at)) x = { ...x, at: now };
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
        for (const y of [x, ...(x.replies ?? [])])
          words.add(key(y.author, y.body));
      }
      const { tracking: t } = scene;
      if (t && !tracking.has(key(scene.id, t.date)))
        tracking.set(key(scene.id, t.date), t.author);
    }
  return { notes, words, tracking };
}
