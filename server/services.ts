import {
  manualBackup,
  verifyDatabase,
  verifyMedia,
  rehearse,
} from "./verification.ts";
import express from "express";
import { randomUUID, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  statfsSync,
  statSync,
  readdirSync,
  mkdirSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import * as Y from "yjs";
import { outline } from "../shared/model.ts";
import { readRevision, type openStore } from "./storage.ts";
import { audit, auditLog } from "./migrate.ts";
import { schema } from "../shared/schema.ts";
import { review, suggest } from "./proof.ts";
import { readLanguages } from "../shared/languages.ts";
import { rateLimit } from "express-rate-limit";
import { log } from "./log.ts";
const hash = (x: Uint8Array) => createHash("sha256").update(x).digest("hex");
/** Detects accepted media from magic bytes. Audio is limited to formats Godot plays. */
export function sniff(data: Buffer) {
  const ascii = (from: number, to: number) => data.toString("ascii", from, to);
  if (data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a")
    return "image/png";
  if (data.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "audio/wav";
  if (ascii(0, 4) === "OggS") return "audio/ogg";
  if (ascii(0, 3) === "ID3" || (data[0] === 0xff && (data[1] & 0xe6) === 0xe2))
    return "audio/mpeg";
  return "";
}
export function services(
  app: express.Express,
  store: ReturnType<typeof openStore>,
  folder: string,
  confirm: (v: string) => boolean,
  send: (book: string, event: string, data: unknown) => void,
) {
  const { db } = store;
  app.get("/api/audit", (req, res) => {
    if (res.locals.user.role !== "owner") return res.sendStatus(403);
    res.json(
      auditLog(
        db,
        res.locals.book,
        String(req.query.show || ""),
        Number(req.query.before) || undefined,
      ),
    );
  });
  function copies() {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return readdirSync(folder, { withFileTypes: true })
      .filter(
        (x) =>
          x.isFile() &&
          /^writer-(?:\d{4}-\d\d-\d\d(?:T\d\d)?|manual-\d+)\.sqlite$/.test(
            x.name,
          ),
      )
      .map((x) => x.name)
      .sort()
      .reverse();
  }
  // Manual and pre-restore copies are kept up to this count. Daily copies
  // follow BACKUP_KEEP.
  const manualKeep = 20;
  function prune(restoring?: string) {
    for (const name of copies()
      .filter((n) => n.startsWith("writer-manual-") && n !== restoring)
      .slice(manualKeep))
      unlinkSync(join(folder, name));
  }
  app.get("/api/copies", (_, res) =>
    res.locals.user.role === "owner" ? res.json(copies()) : res.sendStatus(403),
  );
  app.get(
    "/api/backup-health",
    rateLimit({ limit: 30, windowMs: 60000 }),
    async (req, res) => {
      if (res.locals.user.role !== "owner") return res.sendStatus(403);
      const files = copies()
        .map((name) => {
          const stat = statSync(join(folder, name));
          return { name, modified: stat.mtimeMs, size: stat.size };
        })
        .sort((a, b) => b.modified - a.modified);
      const space = statfsSync(folder),
        disk = statfsSync(process.env.DATA_DIR || "data");
      const free = space.bavail * space.bsize,
        localFree = disk.bavail * disk.bsize;
      const latest = files[0];
      let verified;
      if (req.query.verify === "1" && latest) {
        try {
          await rehearse(join(folder, latest.name));
          verified = true;
        } catch {
          verified = false;
        }
      }
      res.set("Cache-Control", "no-store").json({
        count: files.length,
        latest,
        free,
        localFree,
        low:
          localFree < 256 * 1024 * 1024 ||
          free < Math.max(256 * 1024 * 1024, (latest?.size ?? 0) * 2),
        verified,
      });
    },
  );
  function backupProject(old: DatabaseSync, book: string) {
    verifyDatabase(old);
    const row = old
      .prepare(
        "SELECT body FROM revisions WHERE book=? ORDER BY id DESC LIMIT 1",
      )
      .get(book);
    if (!row) return;
    const project = schema.parse(readRevision(row.body));
    verifyMedia(old, book, project);
    return project;
  }
  app.post(
    "/api/copies/preview",
    rateLimit({ limit: 30, windowMs: 60000 }),
    express.json({ limit: "4kb" }),
    (req, res) => {
      if (
        res.locals.user.role !== "owner" ||
        !confirm(String(req.body?.password))
      )
        return res.status(403).json({ error: "Check the owner password." });
      if (!copies().includes(req.body.name)) return res.sendStatus(404);
      const old = new DatabaseSync(join(folder, req.body.name), {
        readOnly: true,
      });
      try {
        const project = backupProject(old, res.locals.book);
        if (!project)
          return res.status(404).json({ error: "Project absent from backup." });
        res.json(project);
      } catch {
        res.status(400).json({ error: "Backup failed verification." });
      } finally {
        old.close();
      }
    },
  );
  app.delete(
    "/api/copies/:name",
    rateLimit({ limit: 20, windowMs: 60000 }),
    express.json({ limit: "4kb" }),
    (req, res) => {
      const { book, user } = res.locals;
      if (user.role !== "owner" || !confirm(String(req.body?.password)))
        return res.status(403).json({ error: "Check the owner password." });
      // Only names from the listing can be removed, never arbitrary paths.
      const name = String(req.params.name);
      if (!copies().includes(name))
        return res.status(404).json({ error: "Backup not found." });
      unlinkSync(join(folder, name));
      audit(db, book, user.name, "Backup", "Deleted " + name);
      log("info", "Backup deleted", {
        requestId: res.locals.requestId,
        file: name,
      });
      res.json(copies());
    },
  );
  app.post(
    "/api/copies",
    rateLimit({ limit: 8, windowMs: 60000 }),
    express.json({ limit: "4kb" }),
    async (req, res) => {
      const { book, user } = res.locals;
      if (user.role !== "owner" || !confirm(String(req.body.password)))
        return res.status(403).json({ error: "Check the owner password." });
      const { name } = req.body;
      if (name && !copies().includes(name)) return res.sendStatus(400);
      let old: DatabaseSync | undefined;
      try {
        let project;
        if (name) {
          try {
            old = new DatabaseSync(join(folder, name), { readOnly: true });
            old.exec("BEGIN");
            project = backupProject(old, book);
          } catch {
            return res.status(400).json({
              error: "Backup failed verification or requires a newer release.",
            });
          }
          if (!project)
            return res
              .status(404)
              .json({ error: "Project absent from backup." });
          if (req.body.rev !== store.latest(book))
            return res.status(409).json({ error: "Project changed. Retry." });
        }
        let copy;
        try {
          copy = await manualBackup(
            db,
            folder,
            !!project && req.body.scene === undefined,
          );
        } catch (error) {
          log("error", "Manual backup failed", {
            requestId: res.locals.requestId,
            dir: folder,
            error,
          });
          return res.status(500).json({
            error: "Backup failed. Check the backup folder and space.",
          });
        }
        if (copy) prune(name);
        audit(
          db,
          book,
          user.name,
          "Backup",
          copy ? "Manual snapshot" : "Incomplete safety copy kept separately",
        );
        if (old && project) {
          if (req.body.rev !== store.latest(book))
            return res.status(409).json({ error: "Project changed. Retry." });
          if (
            req.body.scene === undefined &&
            old.prepare("SELECT 1 FROM sqlite_master WHERE name='media'").get()
          )
            for (const item of old
              .prepare("SELECT * FROM media WHERE book=?")
              .iterate(book))
              db.prepare(
                `INSERT INTO media VALUES(?,?,?,?,?)
               ON CONFLICT(book,id) DO UPDATE SET body=excluded.body, mime=excluded.mime
               WHERE coalesce(length(media.body),0)=0 AND length(excluded.body)>0`,
              ).run(book, item.id, item.title, item.mime, item.body);
          let target = project;
          if (req.body.scene !== undefined) {
            const source = outline(project).find(
              (r) => r.scene.id === req.body.scene,
            )?.scene;
            target = store.load(undefined, book)!.project;
            let dest = outline(target).find(
              (r) => r.scene.id === req.body.scene,
            )?.scene;
            if (!source)
              return res
                .status(409)
                .json({ error: "This scene is no longer available." });
            if (!dest) {
              dest = {
                id: randomUUID(),
                title: source.title,
                summary: "",
                body: "",
                html: false,
              };
              target.acts[0].chapters[0].scenes.push(dest);
            } else
              (dest.drafts ??= []).push({
                id: randomUUID(),
                title: "Before backup recovery",
                body: dest.body,
                html: dest.html,
              });
            dest.body = source.body;
            dest.html = source.html;
          }
          if (
            !store.save(
              req.body.rev,
              target,
              req.body.scene !== undefined ? "Snapshot" : "Restore",
              book,
              user.name,
            )
          )
            return res.sendStatus(409);
          audit(db, book, user.name, "Recovered", name);
          send(book, "message", "changed");
        }
      } finally {
        old?.close();
      }
      res.json(copies());
    },
  );
  app.post(
    "/api/media",
    express.raw({ type: "application/octet-stream", limit: "64mb" }),
    (req, res) => {
      const data = req.body;
      if (!Buffer.isBuffer(data) || data.length < 12)
        return res.sendStatus(400);
      const mime = sniff(data);
      if (!mime)
        return res.status(400).json({
          error: "Use PNG, JPEG or WebP images, or WAV, OGG or MP3 audio.",
        });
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
  app.get("/api/media", (_, res) =>
    res.json(
      db
        .prepare(
          "SELECT id,title,length(body) AS size FROM media WHERE book=? ORDER BY rowid DESC",
        )
        .all(res.locals.book),
    ),
  );
  app.get("/api/media/:id", (req, res) => {
    const { book } = res.locals,
      id = req.params.id;
    if (!db.prepare("SELECT 1 FROM media WHERE book=? AND id=?").get(book, id))
      return res.sendStatus(404);
    // A media id (random, or a hash of the bytes) always names the same content.
    res.set("Cache-Control", "private, max-age=31536000, immutable");
    if (/^[\w-]{1,100}$/.test(id)) res.set("ETag", '"' + id + '"');
    if (req.fresh) return res.status(304).end();
    const item = db
      .prepare("SELECT body,mime FROM media WHERE book=? AND id=?")
      .get(book, id)!;
    res.type(String(item.mime)).send(Buffer.from(item.body as Uint8Array));
  });
  app.post("/api/proof", express.json({ limit: "2mb" }), (req, res) => {
    const { text, ignore, languages, before } = req.body;
    res.json(
      review(
        String(text),
        Array.isArray(ignore) ? ignore.slice(0, 20000).map(String) : [],
        readLanguages(languages),
        readLanguages(before),
      ),
    );
  });
  app.post("/api/proof/word", express.json({ limit: "2kb" }), (req, res) =>
    res.json(
      suggest(String(req.body.word ?? ""), readLanguages([req.body.lang])[0]),
    ),
  );
  const room = (book: string, scene: string) =>
    db
      .prepare(
        "SELECT rowid AS revision,base,state FROM rooms WHERE book=? AND scene=?",
      )
      .get(book, scene);
  app.get("/api/room/:scene", (req, res) => {
    const record = room(res.locals.book, req.params.scene);
    if (!record) return res.json(null);
    const state = Buffer.from(record.state as Uint8Array);
    res.json({
      base: record.base,
      revision: record.revision,
      state: state.toString("base64"),
      version: hash(state),
    });
  });
  app.post("/api/room/:scene", express.json({ limit: "8mb" }), (req, res) => {
    const { book, user } = res.locals,
      scene = req.params.scene,
      prior = room(book, scene);
    const { base, update, init, finish, rev, html } = req.body;
    if (finish !== undefined) {
      if (
        !prior ||
        prior.base !== base ||
        hash(prior.state as Uint8Array) !== finish
      )
        return res
          .status(409)
          .json({ error: "New edits arrived. Reopen the room to review." });
      const current = store.load(undefined, book)!;
      const dest = outline(current.project).find(
        (r) => r.scene.id === scene,
      )?.scene;
      if (!dest || rev !== current.rev || typeof html !== "string")
        return res
          .status(409)
          .json({ error: "Manuscript changed. Reopen the room to review." });
      (dest.drafts ??= []).push({
        id: randomUUID(),
        title: "Before co-writing",
        body: dest.body,
        html: dest.html,
      });
      dest.html = true;
      dest.body = html;
      const project = schema.safeParse(current.project);
      if (!project.success)
        return res
          .status(400)
          .json({ error: "The draft exceeds the manuscript limits." });
      const saved = store.save(rev, project.data, "Snapshot", book, user.name, {
        scene,
        revision: Number(prior.revision),
      });
      if (!saved)
        return res
          .status(409)
          .json({ error: "New edits arrived. Reopen the room to review." });
      send(book, "room", { scene, closed: true });
      send(book, "message", "changed");
      return res.json({ rev: saved, project: project.data });
    }
    if ((init && prior) || (!init && (!prior || base !== prior.base)))
      return res.status(409).json({ error: "Room changed. Reopen the draft." });
    if (init) {
      const current = store.load(undefined, book)!;
      if (
        !outline(current.project).some((r) => r.scene.id === scene) ||
        base !== current.rev
      )
        return res.status(409).json({ error: "Scene changed. Retry." });
    }
    const doc = new Y.Doc();
    try {
      if (prior) Y.applyUpdate(doc, prior.state as Uint8Array);
      Y.applyUpdate(doc, Buffer.from(update, "base64"));
      const state = Buffer.from(Y.encodeStateAsUpdate(doc));
      if (state.length > 5e6) return res.sendStatus(413);
      // REPLACE allocates a fresh rowid while the previous row still exists.
      // It increases within this room's lifetime, even for identical Yjs states.
      const result = db
        .prepare("INSERT OR REPLACE INTO rooms VALUES(?,?,?,?)")
        .run(book, scene, String(base), state);
      if (
        !prior ||
        !db
          .prepare(
            "SELECT 1 FROM audit WHERE book=? AND actor=? AND action='Shared draft' AND detail=? AND stamp>?",
          )
          .get(book, user.name, scene, Date.now() - 60000)
      )
        audit(db, book, user.name, "Shared draft", scene);
      const stamp = {
        version: hash(state),
        revision: Number(result.lastInsertRowid),
        previous: prior?.revision,
      };
      send(book, "room", { scene, base, update, ...stamp, actor: user.name });
      res.json(stamp);
    } finally {
      doc.destroy();
    }
  });
}
