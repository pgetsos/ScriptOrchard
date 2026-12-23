// The project list, creation (blank, universe, duplicate or sample), rename
// and deletion.
import type { Express } from "express";
import policy from "../../packaging/standalone/policy.json" with { type: "json" };
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { unpack } from "../portable.ts";
import {
  deletionBackup,
  forgetSummary,
  projectSummary,
  templateProject,
} from "../projects.ts";
import { sampleProject } from "../sample.ts";
import { answer } from "../../shared/message.ts";

export function projectListRoutes(app: Express, tools: Services) {
  const { access, backupDir, live, store } = tools;
  const body = json("4kb");
  const title = (value: unknown) =>
    String(value || "")
      .trim()
      .slice(0, 150);
  app.get("/api/projects", (_req, res) =>
    res.json(
      store
        .books()
        .map((b) => ({ ...b, role: access.role(res.locals.user, b.id) }))
        .filter((b) => b.role !== "none")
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
  app.post("/api/projects/portable", json(policy.portableLimit), (req, res) => {
    try {
      const { project, files, missing } = unpack(req.body);
      // A copy of the open project can refer to files that are still there.
      const found = store.db.prepare(
        "SELECT id,title,mime,body FROM media WHERE book=? AND id=?",
      );
      function* media() {
        yield* files;
        for (const id of missing) {
          const file = found.get(res.locals.book, id);
          if (file) yield file as (typeof files)[number];
        }
      }
      const id = store.create(
        project.title || "Imported project",
        undefined,
        undefined,
        project,
        media(),
      );
      res.json({ id });
    } catch {
      res.status(400).json({
        error:
          "Could not import this project. Check the file format, media and free space.",
      });
    }
  });
  app.post("/api/projects", body, (req, res) => {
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
  app.patch("/api/projects/:id", body, (req, res) => {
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
    live.send(book, "message", "changed");
    res.json({ rev: next });
  });
  app.delete("/api/projects/:id", body, async (req, res) => {
    const book = req.params.id;
    if (!store.universe(book))
      return res.status(404).json({ error: "Project unavailable" });
    const current = projectSummary(store, book).title;
    if (title(req.body.title) !== current.trim())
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
      name = await deletionBackup(store, backupDir, book);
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
      return res.status(400).json(answer(e));
    }
    forgetSummary(store, book);
    live.send(book, "message", "changed");
    res.json({ backup: name });
  });
}
