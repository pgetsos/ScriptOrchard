import { pack, unpack } from "./portable.ts";
import policy from "../packaging/standalone/policy.json" with { type: "json" };
import express from "express";
import { manualBackup } from "./verification.ts";
import type { openStore } from "./storage.ts";
import { freshGame, line, choice } from "./game.ts";
import { blank, newAct, outline, untouched, type Project } from "./model.ts";
import { sampleProject } from "./sample.ts";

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
  outline(p).reduce(
    (n, { scene }) =>
      n +
      (scene.html
        ? scene.body.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/g, " ")
        : scene.body
      )
        .split(/\s+/)
        .filter(Boolean).length,
    0,
  );

// Parsing every project on each request is slow for large manuscripts, so
// summaries are kept until the project gets a new revision.
const caches = new WeakMap<Store, Map<string, Summary>>();
export function projectSummary(store: Store, book: string) {
  let cache = caches.get(store);
  if (!cache) caches.set(store, (cache = new Map()));
  const rev = store.latest(book);
  const hit = cache.get(book);
  if (hit?.rev === rev) return hit;
  const { project } = store.load(rev, book)!;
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

/**
 * The project list, creation (blank, universe, duplicate or sample), rename
 * and deletion. Changes are owner only, which the API middleware enforces for
 * every non-GET request under /api/projects.
 */
export function projects(
  app: express.Express,
  store: Store,
  folder: string,
  visible: (user: { name: string; role: string }, book: string) => boolean,
  send: (book: string, event: string, data: unknown) => void,
) {
  const json = express.json({ limit: "4kb" });
  const title = (value: unknown) =>
    String(value || "")
      .trim()
      .slice(0, 150);
  app.get("/api/portable", (_, res) => {
    const { book } = res.locals;
    try {
      const data = pack(
        store.db,
        book,
        store.load(undefined, book)!.project,
        policy.portableLimit - 128,
      );
      res.set("Cache-Control", "no-store").type("application/json").send(data);
    } catch {
      res.status(400).json({
        error: "Check for missing media and the 128 MiB portable size limit.",
      });
    }
  });
  app.post(
    "/api/projects/portable",
    express.json({ limit: policy.portableLimit }),
    (req, res) => {
      if (res.locals.user.role !== "owner") return res.sendStatus(403);
      try {
        const { project, files } = unpack(req.body);
        const id = store.create(
          project.title || "Imported project",
          undefined,
          undefined,
          project,
          files,
        );
        res.json({ id });
      } catch {
        res.status(400).json({
          error:
            "Could not import this project. Check the file format, media and free space.",
        });
      }
    },
  );
  app.get("/api/projects", (_req, res) =>
    res.json(
      store
        .books()
        .filter((b) => visible(res.locals.user, b.id))
        .map((b) => {
          const { title, words, edited, untouched } = projectSummary(
            store,
            b.id,
          );
          return {
            ...b,
            title,
            words,
            edited,
            ...(untouched ? { untouched } : {}),
          };
        }),
    ),
  );
  app.post("/api/projects", json, (req, res) => {
    const sample = req.body.sample === true;
    const name = title(req.body.title) || (sample ? "The Lantern Tide" : "");
    if (!name) return res.status(400).json({ error: "Enter a title" });
    const branch =
      typeof req.body.branch === "string"
        ? req.body.branch
        : req.body.branch
          ? res.locals.book
          : undefined;
    if (branch && !store.universe(branch))
      return res.status(400).json({ error: "Unknown project." });
    const preset =
      !branch && !sample && req.body.matchTemplate === true
        ? req.body.template === "game"
          ? "all"
          : req.body.template === "screenplay"
            ? "screen"
            : req.body.template === "novel"
              ? "writing"
              : undefined
        : undefined;
    const id = store.create(
      name,
      req.body.share && !sample && !branch ? res.locals.book : undefined,
      sample ? undefined : branch,
      sample ? sampleProject() : templateProject(req.body.template),
      [],
      preset ? { name: res.locals.user.name, preset } : undefined,
    );
    res.json({ id, preset });
  });
  app.patch("/api/projects/:id", json, (req, res) => {
    const book = req.params.id;
    const name = title(req.body.title);
    if (!store.universe(book))
      return res.status(404).json({ error: "Project unavailable" });
    if (!name) return res.status(400).json({ error: "Enter a title" });
    const { rev, project } = store.load(undefined, book)!;
    if (project.title === name) return res.json({ rev });
    project.title = name;
    const next = store.save(rev, project, "Rename", book, res.locals.user.name);
    if (!next)
      return res.status(409).json({ error: "The project changed. Retry." });
    send(book, "message", "changed");
    res.json({ rev: next });
  });
  app.delete("/api/projects/:id", json, async (req, res) => {
    const book = req.params.id;
    if (!store.universe(book))
      return res.status(404).json({ error: "Project unavailable" });
    const current = projectSummary(store, book).title;
    if (title(req.body?.title) !== current.trim())
      return res
        .status(400)
        .json({ error: "Type the project title exactly to delete it." });
    if (store.books().length < 2)
      return res
        .status(400)
        .json({ error: "The last project cannot be deleted." });
    // A full snapshot comes first, so the project can still be recovered.
    let name;
    try {
      name = await deletionBackup(store, folder, book);
      if (!name)
        return res.status(409).json({
          error: "Project changed during backup. Review it before deleting.",
        });
    } catch {
      return res
        .status(500)
        .json({ error: "The safety backup failed, so nothing was deleted." });
    }
    try {
      store.remove(
        book,
        res.locals.user.name,
        current + " · " + book + " · safety copy " + name,
      );
    } catch (e: any) {
      return res.status(400).json({ error: e.message });
    }
    caches.get(store)?.delete(book);
    send(book, "message", "changed");
    res.json({ backup: name });
  });
}
