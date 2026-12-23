// The interface for programs, version 1. docs/api.md and docs/openapi.json
// describe it. Fields may be added. Nothing here is removed or changes its
// meaning without a new version, because people's scripts depend on it.
import express, {
  type Express,
  type RequestHandler,
  type Response,
} from "express";
import { rateLimit } from "express-rate-limit";
import { cleanProject, mapScenes } from "../../shared/clean.ts";
import type { Format } from "../../shared/exports.ts";
import { outline, type Project } from "../../shared/model.ts";
import { manuscriptWords, wordCount } from "../../shared/text.ts";
import { scopeFor } from "../access.ts";
import type { Services } from "../app.ts";
import { signed } from "../authors.ts";
import { json } from "../body.ts";
import { onError } from "../http.ts";
import { ImportError } from "../imports/problem.ts";
import { embeddedSize } from "../mediaLibrary.ts";
import { convert, isFormat, isLong, type Conversion } from "../sceneText.ts";
import { manuscripts } from "./exports.ts";

const files: Record<string, Format> = {
  epub: "epub",
  pdf: "pdf",
  screenplay: "screenplay",
  word: "word",
  markdown: "markdown",
};
const sceneOf = (project: Project, id: string) =>
  outline(project).find((r) => r.scene.id === id)?.scene;

export function apiRoutes(
  app: Express,
  tools: Services,
  turns: RequestHandler,
) {
  const { db, features, live, media, store, tokens, view } = tools;
  const api = express.Router({ caseSensitive: true });
  const perMinute = (limit: number, method: RequestHandler): RequestHandler => {
    const count = rateLimit({
      windowMs: 60000,
      limit,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (_req, res) => res.locals.token.id,
      handler: (_req, res) => {
        res
          .status(429)
          .json({ error: "Too many requests with this token. Slow down." });
      },
    });
    return (req, res, next) =>
      count(req, res, (error?: unknown) =>
        error ? next(error) : method(req, res, next),
      );
  };

  // Guessing a token is hopeless. This only tells a broken script to slow
  // down. It counts nobody else, because without TRUST_PROXY everyone behind a
  // proxy has the same address.
  const refused = rateLimit({
    windowMs: 60000,
    limit: 60,
    legacyHeaders: false,
    message: { error: "Too many refused requests. Try again in a minute." },
  });
  // Cookies are never looked at, so no website can use somebody's session.
  const known: RequestHandler = (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!features.on("tokens"))
      return void res.status(403).json({
        error: "The workspace owner has not turned on access tokens.",
      });
    const sent = /^Bearer ([\w-]{1,100})$/i.exec(
      req.get("authorization") ?? "",
    );
    const token = sent && tokens.find(sent[1]);
    if (!token)
      return void refused(req, res, (error?: unknown) => {
        if (error) return next(error);
        res
          .status(401)
          .set("WWW-Authenticate", "Bearer")
          .json({ error: "Send a valid access token." });
      });
    res.locals.token = token;
    res.locals.user = { name: token.name, role: token.role };
    res.locals.book = token.book;
    next();
  };
  api.use(known);
  // The table in access.ts says which permission an address needs.
  const allowed: RequestHandler = (req, res, next) => {
    const scope = scopeFor(req.method, req.baseUrl + req.path);
    if (!scope)
      return void res
        .status(404)
        .json({ error: "There is nothing at this address." });
    if (res.locals.token.scopes.includes(scope)) return next();
    res
      .status(403)
      // not translated: programs read this
      .json({ error: `This token has no permission to ${scope}.` });
  };
  const ours: RequestHandler = (req, res, next) => {
    if (req.params.project === res.locals.book) return next();
    // Whether another project exists is not this token's business.
    res.status(404).json({ error: "This token belongs to another project." });
  };
  const reading = perMinute(600, allowed),
    writing = perMinute(120, allowed),
    exporting = perMinute(30, allowed);
  /** The converted text, or nothing after an answer that says why not. */
  async function converted(work: Conversion, res: Response) {
    if (!isLong(work)) return convert(work);
    const { signal } = tools.controller(res);
    try {
      return await tools.texts.convert(work, res.locals.token.id, signal);
    } catch (error) {
      if (signal.aborted) return;
      if (!(error instanceof ImportError)) throw error;
      if (error.busy)
        res.status(503).set("Retry-After", "10").json({
          error:
            "Other long texts are still being read. Try again in a moment.",
        });
      else
        res.status(422).json({
          error:
            "to" in work
              ? "This scene is too long to convert. Ask for its text, or split it."
              : "This text is too long to read as Markdown. Send HTML, or split the scene.",
        });
    }
  }
  /** The newest version, as the person behind the token may see it. */
  function current({ book, user }: express.Response["locals"]) {
    const { rev, project } = store.head(book)!;
    return { revision: rev, project: view(user, project) };
  }
  const summary = (
    { revision, project }: ReturnType<typeof current>,
    id: string,
  ) => ({
    id,
    title: project.title,
    revision,
    words: manuscriptWords(outline(project).map((r) => r.scene)),
  });

  api.get("/projects", reading, (_req, res) => {
    res.json({ projects: [summary(current(res.locals), res.locals.book)] });
  });
  api.get("/projects/:project", reading, ours, (_req, res) => {
    res.json(summary(current(res.locals), res.locals.book));
  });
  api.get("/projects/:project/outline", reading, ours, (_req, res) => {
    const { revision, project } = current(res.locals);
    res.json({
      revision,
      acts: project.acts.map((act) => ({
        id: act.id,
        title: act.title,
        chapters: act.chapters.map((chapter) => ({
          id: chapter.id,
          title: chapter.title,
          scenes: chapter.scenes.map((scene) => ({
            id: scene.id,
            title: scene.title,
            status: scene.status || null,
            words: wordCount(scene),
          })),
        })),
      })),
    });
  });
  api.get("/projects/:project/words", reading, ours, (_req, res) => {
    const { revision, project } = current(res.locals);
    res.json({
      revision,
      words: manuscriptWords(outline(project).map((r) => r.scene)),
      days: db
        .prepare(
          "SELECT day,words FROM activity WHERE book=? ORDER BY day DESC LIMIT 60",
        )
        .all(res.locals.book),
    });
  });
  api.get(
    "/projects/:project/scenes/:scene",
    reading,
    ours,
    async (req, res) => {
      const { revision, project } = current(res.locals),
        scene = sceneOf(project, String(req.params.scene)),
        format = req.query.format ?? "html";
      if (!isFormat(format))
        return void res
          .status(400)
          .json({ error: "Use html, markdown or text as the format." });
      if (!scene)
        return void res
          .status(404)
          .json({ error: "There is no scene with this id." });
      const { body, html } = scene;
      const text = await converted({ scene: { body, html }, to: format }, res);
      if (text === undefined) return;
      res.json({
        id: scene.id,
        title: scene.title,
        status: scene.status || null,
        words: wordCount(scene),
        revision,
        format,
        text,
      });
    },
  );
  api.put(
    "/projects/:project/scenes/:scene",
    writing,
    ours,
    json("8mb"),
    async (req, res, next) => {
      const { revision, format, text } = req.body;
      if (!isFormat(format) || typeof text !== "string")
        return void res.status(400).json({
          error: "Send the text and its format: html, markdown or text.",
        });
      if (!Number.isSafeInteger(revision))
        return void res
          .status(400)
          .json({ error: "Send the revision that you read the scene with." });
      const body = await converted({ text, from: format }, res);
      if (body === undefined) return;
      req.body = { revision, body };
      next();
    },
    // The token, or what its person may do, can have ended meanwhile.
    known,
    allowed,
    ours,
    (req, res) => {
      const { book, user, token } = res.locals,
        id = String(req.params.scene);
      const { revision, body } = req.body;
      const head = store.head(book)!,
        now = sceneOf(head.project, id);
      if (!now)
        return void res
          .status(404)
          .json({ error: "There is no scene with this id." });
      // Work elsewhere in the project is no conflict. Text of this scene that
      // the program has not seen is.
      const seen =
        revision === head.rev ? head.project : store.version(book, revision);
      const known = seen && sceneOf(seen, id);
      if (!known || known.body !== now.body || known.html !== now.html)
        return void res.status(409).json({
          error: "The scene has changed since. Read it again.",
          revision: head.rev,
        });
      if (
        db.prepare("SELECT 1 FROM rooms WHERE book=? AND scene=?").get(book, id)
      )
        return void res.status(409).json({
          error: "People are writing in a shared draft of this scene.",
          revision: head.rev,
        });
      const received = store.receive(book, {
        project: mapScenes(head.project, (scene) =>
          scene.id === id ? { ...scene, body, html: true } : scene,
        ),
      });
      if (!("project" in received))
        return void res.status(received.status).json({ error: received.error });
      let project = cleanProject(received.project, head.project);
      if (user.role !== "owner")
        project = signed(project, [head.project], user.name);
      const embedded = embeddedSize(project),
        full = embedded && media.full(book, embedded);
      if (full) return void res.status(413).json({ error: full.error });
      const rev = store.save(
        head.rev,
        project,
        "Autosave",
        book,
        `${user.name} · ${token.label}`,
        undefined,
        undefined,
        false,
        user.name,
      )!;
      live.changed(book);
      const saved = sceneOf(store.head(book)!.project, id)!;
      res.json({ id, revision: rev, words: wordCount(saved) });
    },
  );
  api.get("/projects/:project/codex", reading, ours, (_req, res) => {
    const { revision, project } = current(res.locals);
    res.json({
      revision,
      entries: project.entries.map((entry) => ({
        id: entry.id,
        title: entry.title,
        category: entry.category,
        tags: entry.tags,
        aliases: entry.aliases,
      })),
    });
  });
  api.get("/projects/:project/codex/:entry", reading, ours, (req, res) => {
    const { revision, project } = current(res.locals),
      entry = project.entries.find((x) => x.id === req.params.entry);
    if (!entry)
      return void res
        .status(404)
        .json({ error: "There is no Codex entry with this id." });
    res.json({
      id: entry.id,
      title: entry.title,
      category: entry.category,
      tags: entry.tags,
      aliases: entry.aliases,
      revision,
      text: entry.body,
      fields: (entry.fields ?? []).map(({ name, value }) => ({ name, value })),
      relations: (entry.relations ?? []).map(({ other, description }) => ({
        entry: other,
        description,
      })),
    });
  });
  const { link } = manuscripts(tools);
  api.get(
    "/projects/:project/exports/:format",
    exporting,
    ours,
    (req, res, next) => {
      const format = String(req.params.format);
      if (!Object.hasOwn(files, format))
        return void res.status(404).json({
          error: "Export epub, pdf, screenplay, word or markdown.",
        });
      res.locals.format = files[format];
      next();
    },
    turns,
    (req, res, next) => link(res.locals.format)(req, res, next),
  );
  api.use((_req, res) => {
    res.status(404).json({ error: "There is nothing at this address." });
  });
  api.use(onError);
  app.use("/api/v1", api);
  return api;
}
