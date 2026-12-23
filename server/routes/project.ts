// The open project: reading it, saving it, its history and searching it.
import { isDeepStrictEqual } from "node:util";
import express, { type Express, type Response } from "express";
import { cleanProject } from "../../shared/clean.ts";
import { keepComments } from "../../shared/comments.ts";
import { isEncoding } from "../../shared/encodings.ts";
import { isHeadingChoice } from "../../shared/imports.ts";
import type { Project } from "../../shared/model.ts";
import { can } from "../access.ts";
import { extend } from "../answers.ts";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { signed } from "../authors.ts";
import { ImportError } from "../imports/problem.ts";
import { keepsVersion, labelOf } from "../labels.ts";
import { embeddedSize } from "../mediaLibrary.ts";
import { passages, recall } from "../memory.ts";
import { changesText } from "./changes.ts";
import { answer } from "../../shared/message.ts";

export const conflict =
  "A newer revision exists. Download your unsaved copy before reloading.";

export function projectRoutes(app: Express, tools: Services) {
  const { access, db, live, media, preferences, relay, store, view } = tools;
  /** The newest version, as the person who asks may see it, and `more`. */
  function current(res: Response, more = {}) {
    const { book, user } = res.locals;
    const text = changesText(tools, { book, user }, "project", (project) =>
      view(user, project),
    )!;
    res.type("json").send(
      extend(text, {
        user: { name: user.name, ...access.told(user, book) },
        ...more,
      }),
    );
  }
  app.get("/api/project", (_req, res) => current(res));
  app.get("/api/workspace", (_req, res) => {
    const { book, user } = res.locals;
    current(res, {
      gameTools: preferences.gameTools(user.name, book),
      preset:
        preferences.preset(user.name, book) ?? preferences.preset(user.name),
      defaultPreset: preferences.preset(user.name),
      projectPreset: preferences.preset(user.name, book),
      prompts: preferences.prompts(user.name),
      dictionary: preferences.words(user.name),
      language: preferences.language(user.name),
    });
  });
  app.get("/api/activity", (_req, res) =>
    res.json(
      db
        .prepare(
          "SELECT day,words FROM activity WHERE book=? ORDER BY day DESC LIMIT 60",
        )
        .all(res.locals.book),
    ),
  );
  app.get("/api/history", (_req, res) =>
    res.json(store.history(res.locals.book)),
  );
  app.get("/api/history/:id", (req, res) => {
    const rev = Number(req.params.id);
    const project = store.version(res.locals.book, rev);
    if (!project) {
      res.sendStatus(404);
      return;
    }
    res.json({ rev, project });
  });
  // Reads a file and says what it holds. Nothing is saved.
  app.post(
    "/api/preview",
    express.raw({ type: "application/octet-stream", limit: "32mb" }),
    async (req, res) => {
      const { type, headings, encoding } = req.query;
      const ctl = tools.controller(res);
      try {
        const found = await tools.imports.read(
          Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
          {
            type: String(type ?? "").toLowerCase(),
            ...(isHeadingChoice(headings) ? { headings } : {}),
            ...(isEncoding(encoding) ? { encoding } : {}),
          },
          res.locals.user.name,
          ctl.signal,
        );
        res.type("json").end(found);
      } catch (error) {
        if (res.destroyed) return;
        if (!(error instanceof ImportError)) throw error;
        res.status(error.busy ? 503 : 400).json(answer(error));
      }
    },
  );
  const body = json("32mb");
  app.put("/api/project", body, (req, res) => {
    const { book, user } = res.locals;
    if (req.body.account && req.body.account !== user.name) {
      res.status(403).json({
        error: "Sign back in with the original account before syncing.",
      });
      return;
    }
    // Autosave sends a patch against the revision it last saved. A patch for an
    // older revision conflicts, exactly like a full upload would.
    const received = store.receive(book, req.body);
    if (!("project" in received)) {
      res.status(received.status).json({ error: received.error });
      return;
    }
    const stored = store.head(book)!;
    let project = cleanProject(received.project, stored.project);
    const label = labelOf(req.body.label);
    if (
      user.role !== "owner" &&
      store
        .books()
        .some(
          (b) =>
            b.universe === store.universe(book) &&
            !access.may(user, b.id, "write"),
        )
    ) {
      const shared = (p: Project) =>
        p.entries
          .filter((e) => e.shared)
          .map(({ knowledge, progression, imageId, ...item }) => item);
      if (!isDeepStrictEqual(shared(stored.project), shared(project)))
        return res.status(403).json({
          error:
            "Shared Codex changes need editing rights in every linked project.",
        });
    }
    if (user.role !== "owner")
      project = signed(
        project,
        [stored.project, ...[...stored.recent.values()].reverse()],
        user.name,
        label === "Import" || label === "Restore",
      );
    // The answer has to name comments that this client doesn't know yet.
    project = keepComments(project, stored.project);
    // Older clients and files embed images and recordings in the project.
    const embedded = embeddedSize(project),
      full = embedded && media.full(book, embedded);
    if (full) return void res.status(413).json(full);
    const adjusted = project !== received.project || embedded > 0;
    const rev = store.save(
      req.body.rev,
      project,
      label,
      book,
      user.name,
      undefined,
      req.body.day,
      keepsVersion(db, book, user.name, label),
    );
    if (!rev) {
      res.status(409).json({ error: conflict });
      return;
    }
    live.changed(book);
    res.json({
      rev,
      // The stored copy can differ from what was sent: shared entries after an
      // import, embedded media, formatting the editor doesn't know, names of
      // authors. The client continues from the stored one.
      ...(label === "Import" || label === "Restore" || adjusted
        ? { project: store.head(book)!.project }
        : {}),
    });
  });
  app.post(["/api/recall", "/api/passages"], body, async (req, res) => {
    const { book, user } = res.locals,
      owner = can(user.role, "manage");
    const source = store.head(book)!;
    if (source.rev !== req.body.rev)
      return res.status(409).json({ error: conflict });
    const corpus = passages(source.project, String(req.body.before || ""));
    if (req.body.across && owner)
      for (const other of store.books()) {
        if (other.id === book) continue;
        const p = store.head(other.id)!.project;
        for (const x of passages(p))
          corpus.push({
            ...x,
            book: other.id,
            label: p.title + " · " + x.label,
          });
      }
    if (req.path === "/api/passages") return res.json(corpus);
    const query = String(req.body.query || "");
    const ctl = tools.controller(res);
    if (relay.local() && owner) {
      const result = await relay.run(
        { kind: "search", corpus, query },
        ctl.signal,
      );
      if (result?.hits) return res.json(result);
    }
    const names = source.project.entries.flatMap((e) => [
      e.title,
      ...e.aliases,
    ]);
    res.json(
      await recall(
        corpus,
        query,
        ctl.signal,
        names,
        tools.ai.allowed(user.role),
      ),
    );
  });
}
