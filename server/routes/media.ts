// Images and recordings of a project.
import { randomUUID } from "node:crypto";
import express, { type Express, type Response } from "express";
import { z } from "zod";
import { can } from "../access.ts";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { filesInTransit } from "../limits.ts";
import { mediaIds, scenePictures, sniff } from "../media.ts";
import { audit } from "../migrate.ts";

/** The largest file, in bytes. */
const largest = 64 * 1024 * 1024;

export function mediaRoutes(
  app: Express,
  { db, media, store, view }: Services,
) {
  const inTransit = filesInTransit();
  /** Whether someone may see a file: readers only those of their copy. */
  function visible({ book, user }: Response["locals"]) {
    if (can(user.role, "desk")) return () => true;
    const seen = view(user, store.head(book)!.project);
    const ids = mediaIds(seen),
      pictures = scenePictures(seen);
    return (id: string) => ids.has(id) || pictures.has(id);
  }
  app.post(
    "/api/media",
    // Refused before the file is read, when its size is known.
    (req, res, next) => {
      const size = Number(req.get("content-length")) || 0,
        error = media.full(res.locals.book, size);
      if (error) return res.status(413).json({ error });
      inTransit(res, Math.min(size, largest), next);
    },
    express.raw({ type: "application/octet-stream", limit: largest }),
    (req, res) => {
      const data = req.body;
      if (!Buffer.isBuffer(data) || data.length < 12)
        return res.sendStatus(400);
      const mime = sniff(data);
      if (!mime)
        return res.status(400).json({
          error: "Use PNG, JPEG or WebP images, or WAV, OGG or MP3 audio.",
        });
      const error = media.full(res.locals.book, data.length);
      if (error) return res.status(413).json({ error });
      const id = randomUUID(),
        title = String(req.query.title || "Image").slice(0, 120);
      db.prepare("INSERT INTO media VALUES(?,?,?,?,?)").run(
        res.locals.book,
        id,
        title,
        mime,
        data,
      );
      audit(db, res.locals.book, res.locals.user.name, "Uploaded", title);
      res.json({ id, title });
    },
  );
  // What the project stores and which files nothing uses, for its owner.
  app.get("/api/media-usage", async (_req, res) => {
    res.json(await media.usage(res.locals.book));
  });
  app.delete("/api/media", json("64kb"), async (req, res) => {
    const ids = z.array(z.string().max(100)).max(1000).safeParse(req.body.ids);
    if (!ids.success)
      return res.status(400).json({ error: "Choose the files to remove." });
    const { book, user } = res.locals;
    const removed = await media.remove(book, ids.data, user.name);
    res.json({
      removed,
      kept: ids.data.filter((id) => !removed.includes(id)),
    });
  });
  app.get("/api/media", (_req, res) => {
    const seen = visible(res.locals);
    res.json(
      db
        .prepare(
          "SELECT id,title,mime,length(body) AS size FROM media WHERE book=? ORDER BY rowid DESC",
        )
        .all(res.locals.book)
        .filter((item) => seen(String(item.id))),
    );
  });
  app.get("/api/media/:id", (req, res) => {
    const { book } = res.locals,
      id = req.params.id;
    const found = visible(res.locals)(id)
      ? db
          .prepare(
            "SELECT mime,length(body) AS size FROM media WHERE book=? AND id=?",
          )
          .get(book, id)
      : undefined;
    if (!found) return res.sendStatus(404);
    // A media id (random, or a hash of the bytes) always names the same content.
    // Asking again after an hour costs little and notices lost access.
    // A link can end at any moment, so its readers ask each time.
    res.set(
      "Cache-Control",
      res.locals.user.guest
        ? "private, no-cache"
        : "private, max-age=3600, must-revalidate",
    );
    if (/^[\w-]{1,100}$/.test(id)) res.set("ETag", '"' + id + '"');
    if (req.fresh) return res.status(304).end();
    inTransit(res, Number(found.size), () => {
      const body = db
        .prepare("SELECT body FROM media WHERE book=? AND id=?")
        .get(book, id)?.body as Uint8Array | undefined;
      // It may have been removed while this request waited.
      if (!body) return res.sendStatus(404);
      res
        .type(String(found.mime))
        .send(Buffer.from(body.buffer, body.byteOffset, body.byteLength));
    });
  });
}
