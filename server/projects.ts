import { manuscriptWords } from "../shared/text.ts";
import { manualBackup } from "./verification.ts";
import type { openStore } from "./storage.ts";
import { freshGame, line, choice } from "../shared/game.ts";
import {
  blank,
  newAct,
  outline,
  untouched,
  type Project,
} from "../shared/model.ts";

export function templateProject(kind: unknown) {
  const p = blank();
  const scene = p.acts[0].chapters[0].scenes[0];
  if (kind === "novel" || kind === "screenplay") {
    p.acts = ["Setup", "Confrontation", "Resolution"].map((title, i) => {
      const act = newAct();
      act.title = title;
      act.chapters[0].title =
        (kind === "novel" ? "Chapter " : "Sequence ") + (i + 1);
      const opening = act.chapters[0].scenes[0];
      opening.title = ["Opening", "Turning point", "Final scene"][i];
      if (kind === "screenplay") opening.body = "INT. LOCATION - DAY\n\n";
      return act;
    });
  } else if (kind === "game") {
    scene.title = "Opening choice";
    const game = freshGame(),
      start = line(scene.id),
      left = line(scene.id),
      right = line(scene.id);
    start.text = "Which path will you take?";
    start.choices = [
      { ...choice(), text: "Left", target: left.id },
      { ...choice(), text: "Right", target: right.id },
    ];
    left.text = "The trail climbs.";
    right.text = "The path descends.";
    game.lines = [start, left, right];
    p.game = game;
  }
  return p;
}
type Store = ReturnType<typeof openStore>;
export async function deletionBackup(
  store: Store,
  folder: string,
  book: string,
) {
  const snapshot = () =>
    JSON.stringify([
      store.latest(book),
      store.db
        .prepare("SELECT scene,rowid FROM rooms WHERE book=? ORDER BY scene")
        .all(book),
    ]);
  const before = snapshot();
  try {
    const name = await manualBackup(store.db, folder);
    return before === snapshot() ? name : null;
  } catch (error) {
    // SQLite can interrupt its online backup when the source connection
    // writes. The same conflict must stop deletion whether the copy finished or not.
    if (before !== snapshot()) return null;
    throw error;
  }
}
type Summary = {
  rev: number;
  title: string;
  words: number;
  edited: string;
  untouched: boolean;
};

export const wordCount = (p: Project) =>
  manuscriptWords(outline(p).map(({ scene }) => scene));

// Parsing every project on each request is slow for large manuscripts, so
// summaries are kept until the project gets a new revision.
const caches = new WeakMap<Store, Map<string, Summary>>();
export function projectSummary(store: Store, book: string) {
  let cache = caches.get(store);
  if (!cache) caches.set(store, (cache = new Map()));
  const hit = cache.get(book);
  if (hit?.rev === store.latest(book)) return hit;
  // Opening it can turn out that the newest revision is damaged. A project
  // without a readable one must not hide the others.
  const head = store.head(book);
  if (!head)
    return {
      rev: 0,
      title: "Unreadable project",
      words: 0,
      edited: "",
      untouched: false,
    };
  const { rev, project } = head;
  const row = store.db
    .prepare("SELECT created FROM revisions WHERE id=?")
    .get(rev);
  const summary = {
    rev,
    title: project.title,
    words: wordCount(project),
    edited: String(row?.created || ""),
    untouched: untouched(book, project),
  };
  cache.set(book, summary);
  return summary;
}

/** Drops the cached summary of a deleted project. */
export const forgetSummary = (store: Store, book: string) =>
  caches.get(store)?.delete(book);
