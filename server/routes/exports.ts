// The manuscript, and the whole project, as files to download.
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import express, {
  type Express,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import pkg from "../../package.json" with { type: "json" };
import policy from "../../packaging/standalone/policy.json" with { type: "json" };
import {
  chosenIn,
  fileName,
  formats,
  hasPreview,
  noticeHeader,
  readOptions,
  readParts,
  type ExportOptions,
  type Format,
} from "../../shared/exports.ts";
import type { Project } from "../../shared/model.ts";
import { copy } from "../../shared/patch.ts";
import { can } from "../access.ts";
import type { Services } from "../app.ts";
import { manuscriptOf } from "../export/edition.ts";
import { loadPictures } from "../export/pictures.ts";
import { ExportError } from "../export/worker.ts";
import { internalize, mediaId } from "../media.ts";
import { pack } from "../portable.ts";

const types: Record<Format, string> = {
  epub: "application/epub+zip",
  pdf: "application/pdf",
  screenplay: "application/pdf",
  finalDraft: "application/xml",
  word: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  markdown: "text/markdown; charset=utf-8",
  chapters: "application/zip",
  text: "text/plain; charset=utf-8",
};

/**
 * Reading programs know a book by an identifier that never changes. Projects
 * have one, except the first, whose id is the same in every workspace.
 */
function bookId(db: DatabaseSync, book: string) {
  if (/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(book)) return book;
  const key = "export-id:" + book;
  db.prepare("INSERT OR IGNORE INTO settings VALUES(?,?)").run(
    key,
    randomUUID(),
  );
  return String(
    db.prepare("SELECT value FROM settings WHERE key=?").get(key)!.value,
  );
}
function coverOf(db: DatabaseSync, book: string, p: Project) {
  const cover = p.publishing?.cover;
  if (!cover) return;
  const id = mediaId(cover);
  if (!id) return { data: Buffer.from(cover.split(",")[1] ?? "", "base64") };
  const row = db
    .prepare("SELECT body FROM media WHERE book=? AND id=?")
    .get(book, id);
  // An empty picture is reported as one that can't be read.
  return { data: (row?.body as Uint8Array) ?? new Uint8Array() };
}

/** Answers with the manuscript of the open project in one of the formats. */
export function manuscripts({ db, store, view, exports }: Services) {
  type Wanted = {
    options: ExportOptions;
    /** Acts, chapters and scenes to print. All of them if absent. */
    parts?: string[];
    preview?: boolean;
  };
  async function send(
    req: Request,
    res: Response,
    { options, parts, preview = false }: Wanted,
  ) {
    const { book, user } = res.locals,
      { format } = options;
    const { rev, project: whole } = store.head(book)!;
    const seen = view(user, whole);
    const chosen = parts && chosenIn(seen.acts, parts);
    if (chosen && !chosen.size)
      return void res
        .status(400)
        .json({ error: "Choose at least one chapter or scene." });
    // People who see different copies must not get each other's files.
    const seenAs = (["desk", "comment", "read"] as const).find((x) =>
      can(user.role, x),
    );
    const key = createHash("sha256")
      .update(
        JSON.stringify([
          pkg.version,
          book,
          rev,
          seenAs,
          options,
          parts,
          preview,
        ]),
      )
      .digest("base64url");
    // Weak, as a file made again can differ in ways nobody sees.
    const tag = `W/"${key.slice(0, 27)}"`;
    if (req.method === "GET") {
      res.set("ETag", tag);
      // Not req.fresh: fetch() adds "no-cache" to every such request.
      const known = req.get("If-None-Match")?.split(",") ?? [];
      if (known.some((x) => x.trim() === tag))
        return void res.status(304).end();
    }
    const left = new AbortController();
    res.once("close", () => left.abort());
    try {
      const { data, notice } = await exports.make(
        key,
        () => {
          const saved = db
            .prepare("SELECT created FROM revisions WHERE id=?")
            .get(rev)?.created;
          const manuscript = manuscriptOf(seen, options, chosen);
          return {
            manuscript,
            options,
            preview,
            extra: {
              id: bookId(db, book),
              date: new Date(String(saved ?? Date.now())),
              cover: options.cover ? coverOf(db, book, seen) : undefined,
              // Only those in text that this person may read.
              pictures: loadPictures(db, book, manuscript, format),
            },
          };
        },
        left.signal,
        preview,
      );
      if (notice) res.set(noticeHeader, encodeURIComponent(notice));
      if (preview) res.set("Cache-Control", "no-store").type("json");
      else
        res
          .attachment(fileName(seen.title, formats[format].extension))
          .type(types[format]);
      res.send(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    } catch (error) {
      if (left.signal.aborted) return;
      if (!(error instanceof ExportError)) throw error;
      res.removeHeader("ETag");
      if (error.busy) res.set("Retry-After", "10");
      res.status(error.busy ? 503 : 422).json({ error: error.message });
    }
  }
  const unknown = (res: Response, name: string) =>
    void res.status(400).json({ error: `Unknown value for "${name}".` });

  /** A file with all chapters, from an address with its options. */
  const link =
    (format: Format): RequestHandler =>
    (req, res) => {
      const kind =
        format === "pdf" && req.query.layout === "screenplay"
          ? "screenplay"
          : format;
      const options = readOptions(kind, req.query);
      return typeof options === "string"
        ? unknown(res, options)
        : send(req, res, { options });
    };
  /** A file, or its first pages, with chosen chapters and scenes. */
  const ask =
    (preview: boolean): RequestHandler =>
    (req, res) => {
      const { format, parts, ...given } = Object(req.body);
      if (typeof format !== "string" || !Object.hasOwn(formats, format))
        return unknown(res, "format");
      const options = readOptions(format as Format, given);
      if (typeof options === "string") return unknown(res, options);
      const list = readParts(parts);
      if (parts !== undefined && !list) return unknown(res, "parts");
      if (preview && !hasPreview(options.format))
        return void res
          .status(400)
          .json({ error: "There is no preview for this format." });
      return send(req, res, { options, parts: list, preview });
    };
  return { link, ask };
}

export function exportRoutes(app: Express, tools: Services) {
  const { db, store, view } = tools;
  /** The newest version, as the person who asks may see it. */
  const project = ({ book, user }: Response["locals"]) =>
    view(user, store.head(book)!.project);
  const { link, ask } = manuscripts(tools);
  const body = express.json({ limit: "2mb" });
  app.post("/api/export", body, ask(false));
  app.post("/api/export/preview", body, ask(true));
  app.get("/api/pdf", link("pdf"));
  app.get("/api/epub", link("epub"));
  app.get("/api/word", link("word"));
  app.get("/api/final-draft", link("finalDraft"));
  app.get("/api/manuscript", link("markdown"));
  app.get("/api/chapters", link("chapters"));
  app.get("/api/text", link("text"));

  // These two hold the whole project. A reader's copy would look like a backup
  // and lose everything else when somebody restored it.
  app.get("/api/backup", (_req, res) => {
    const { book } = res.locals;
    res
      .attachment("script-orchard.json")
      .json(internalize(db, book, copy(project(res.locals))));
  });
  app.get("/api/portable", (_req, res) => {
    const { book } = res.locals;
    try {
      const data = pack(
        db,
        book,
        project(res.locals),
        policy.portableLimit - 128,
      );
      res.set("Cache-Control", "no-store").type("application/json").send(data);
    } catch {
      res.status(400).json({
        error: "Check for missing media and the 128 MiB portable size limit.",
      });
    }
  });
}
