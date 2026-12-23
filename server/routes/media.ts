// Images and recordings of a project.
import { randomUUID } from "node:crypto";
import express, { type Express, type Response } from "express";
import { z } from "zod";
import { readPicture } from "../../shared/pictures.ts";
import { can } from "../access.ts";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { filesInTransit } from "../limits.ts";
import { copyMedia, mediaIds, scenePictures, sniff } from "../media.ts";
import { audit } from "../migrate.ts";

/** The largest file, in bytes. */
const largest = 64 * 1024 * 1024;

export function mediaRoutes(
  app: Express,
  { access, db, media, store, view }: Services,
) {
  const inTransit = filesInTransit();
  type Reader = { book: string; user: Response["locals"]["user"] };
  /** Whether someone may see a file: readers only those of their copy. */
  function visible({ book, user }: Reader) {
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
      // Without a size it could be any.
      inTransit(res, Math.min(size || largest, largest), next);
    },
    express.raw({ type: "application/octet-stream", limit: largest }),
    (req, res) => {
      if (!Buffer.isBuffer(req.body) || req.body.length < 12)
        return res.sendStatus(400);
      const mime = sniff(req.body);
      if (!mime)
        return res.status(400).json({
          error: "Use PNG, JPEG, GIF or WebP images, or WAV, OGG or MP3 audio.",
        });
      // Photos say where and when they were taken. That is nobody's business.
      const data = readPicture(req.body)?.clean ?? req.body;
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
  // Text that was copied from another project keeps its pictures.
  app.post("/api/media/copy", json("64kb"), (req, res) => {
    const { book, user } = res.locals;
    const asked = z
      .object({
        from: z.string().max(100),
        ids: z.array(z.string().regex(/^[A-Za-z0-9-]{8,64}$/)).max(100),
      })
      .safeParse(req.body);
    if (!asked.success)
      return res.status(400).json({ error: "Choose the pictures to copy." });
    const { from } = asked.data,
      ids = [...new Set(asked.data.ids)];
    const role = store.universe(from) ? access.role(user, from) : "none";
    if (role === "none")
      return res
        .status(404)
        .json({ error: "You can’t open the project these pictures are from." });
    const seen = visible({ book: from, user: { ...user, role } });
    const sizes = db.prepare(
      "SELECT length(body) AS size,mime FROM media WHERE book=? AND id=?",
    );
    const found = ids.filter((id) => {
      const item = seen(id) && sizes.get(from, id);
      return !!item && String(item.mime).startsWith("image/");
    });
    const fresh = found.filter((id) => !sizes.get(book, id));
    const more = fresh.reduce(
      (n, id) => n + Number(sizes.get(from, id)!.size),
      0,
    );
    const error = media.full(book, more);
    if (error) return res.status(413).json({ error });
    copyMedia(db, from, book, fresh);
    if (fresh.length)
      audit(db, book, user.name, "Uploaded", "Pictures of another project");
    res.json({ copied: found });
  });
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
