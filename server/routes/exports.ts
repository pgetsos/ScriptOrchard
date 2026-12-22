// The manuscript, and the whole project, as files to download.
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Express, RequestHandler, Response } from "express";
import pkg from "../../package.json" with { type: "json" };
import policy from "../../packaging/standalone/policy.json" with { type: "json" };
import {
  fileName,
  formats,
  noticeHeader,
  readOptions,
  type Format,
} from "../../shared/exports.ts";
import type { Project } from "../../shared/model.ts";
import { copy } from "../../shared/patch.ts";
import { allow, can } from "../access.ts";
import type { Services } from "../app.ts";
import { manuscriptOf } from "../export/edition.ts";
import { ExportError } from "../export/worker.ts";
import { internalize, mediaId } from "../media.ts";
import { pack } from "../portable.ts";

const types: Record<Format, string> = {
  epub: "application/epub+zip",
  pdf: "application/pdf",
  screenplay: "application/pdf",
  word: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  markdown: "text/markdown; charset=utf-8",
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

export function exportRoutes(app: Express, tools: Services) {
  const { db, store, view, exports } = tools;
  /** The newest version, as the person who asks may see it. */
  const project = ({ book, user }: Response["locals"]) =>
    view(user.role, store.head(book)!.project);

  const send =
    (format: Format): RequestHandler =>
    async (req, res) => {
      const { book, user } = res.locals;
      const kind =
        format === "pdf" && req.query.layout === "screenplay"
          ? "screenplay"
          : format;
      const options = readOptions(kind, req.query);
      if (typeof options === "string")
        return void res
          .status(400)
          .json({ error: `Unknown value for "${options}".` });
      const { rev, project: whole } = store.head(book)!;
      const desk = can(user.role, "desk");
      const key = JSON.stringify([pkg.version, book, rev, desk, options]);
      // Weak, as a file made again can differ in ways nobody sees.
      const hash = createHash("sha256").update(key).digest("base64url");
      const tag = `W/"${hash.slice(0, 27)}"`;
      res.set("ETag", tag);
      // Not req.fresh: fetch() adds "no-cache" to every such request.
      const known = req.get("If-None-Match")?.split(",") ?? [];
      if (known.some((x) => x.trim() === tag))
        return void res.status(304).end();
      const seen = view(user.role, whole);
      const left = new AbortController();
      res.once("close", () => left.abort());
      try {
        const { data, notice } = await exports.make(
          key,
          () => {
            const saved = db
              .prepare("SELECT created FROM revisions WHERE id=?")
              .get(rev)?.created;
            return {
              manuscript: manuscriptOf(seen, options),
              options,
              extra: {
                id: bookId(db, book),
                date: new Date(String(saved ?? Date.now())),
                cover: coverOf(db, book, seen),
              },
            };
          },
          left.signal,
        );
        if (notice) res.set(noticeHeader, encodeURIComponent(notice));
        res
          .attachment(fileName(seen.title, formats[kind].extension))
          .type(types[kind])
          .send(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
      } catch (error) {
        if (left.signal.aborted) return;
        if (!(error instanceof ExportError)) throw error;
        res.removeHeader("ETag");
        if (error.busy) res.set("Retry-After", "10");
        res.status(error.busy ? 503 : 422).json({ error: error.message });
      }
    };
  app.get("/api/pdf", send("pdf"));
  app.get("/api/epub", send("epub"));
  app.get("/api/word", send("word"));
  app.get("/api/manuscript", send("markdown"));

  // These two hold the whole project. A reader's copy would look like a backup
  // and lose everything else when somebody restored it.
  app.get("/api/backup", allow("desk"), (_req, res) => {
    const { book } = res.locals;
    res
      .attachment("script-orchard.json")
      .json(internalize(db, book, copy(project(res.locals))));
  });
  app.get("/api/portable", allow("desk"), (_req, res) => {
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
