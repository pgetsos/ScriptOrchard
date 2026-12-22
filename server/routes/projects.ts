// The project list, creation (blank, universe, duplicate or sample), rename
// and deletion. Changes are for the owner.
import express, { type Express } from "express";
import policy from "../../packaging/standalone/policy.json" with { type: "json" };
import { allow } from "../access.ts";
import type { Services } from "../app.ts";
import { unpack } from "../portable.ts";
import {
  deletionBackup,
  forgetSummary,
  projectSummary,
  templateProject,
} from "../projects.ts";
import { sampleProject } from "../sample.ts";

export function projectListRoutes(app: Express, tools: Services) {
  const { access, backupDir, live, store } = tools;
  const json = express.json({ limit: "4kb" });
  const title = (value: unknown) =>
    String(value || "")
      .trim()
      .slice(0, 150);
  app.get("/api/projects", (_req, res) =>
    res.json(
      store
        .books()
        .filter((b) => access.role(res.locals.user, b.id) !== "none")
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
  app.post(
    "/api/projects/portable",
    allow("manage"),
    express.json({ limit: policy.portableLimit }),
    (req, res) => {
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
  app.post("/api/projects", allow("manage"), json, (req, res) => {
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
  app.patch("/api/projects/:id", allow("manage"), json, (req, res) => {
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
  app.delete("/api/projects/:id", allow("manage"), json, async (req, res) => {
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
      return res.status(400).json({ error: e.message });
    }
    forgetSummary(store, book);
    live.send(book, "message", "changed");
    res.json({ backup: name });
  });
}
