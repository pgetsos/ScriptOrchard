import express from "express";
import { randomUUID, createHash } from "node:crypto";
import { DatabaseSync, backup } from "node:sqlite";
import { readdirSync, mkdirSync, chmodSync, renameSync } from "node:fs";
import { join } from "node:path";
import * as Y from "yjs";
import { outline } from "./model.ts";
import type { openStore } from "./storage.ts";
import { audit } from "./migrate.ts";
import { schema } from "./schema.ts";
import { proof } from "./proof.ts";
import { rateLimit } from "express-rate-limit";
const hash = (x: Uint8Array) => createHash("sha256").update(x).digest("hex");
export function services(
  app: express.Express,
  store: ReturnType<typeof openStore>,
  folder: string,
  confirm: (v: string) => boolean,
  send: (book: string, event: string, data: unknown) => void,
) {
  const { db } = store;
  app.get("/api/audit", (_, res) => {
    if (res.locals.user.role !== "owner") return res.sendStatus(403);
    res.json(
      db
        .prepare(
          "SELECT * FROM audit WHERE book IN (?, '*') ORDER BY stamp DESC LIMIT 200",
        )
        .all(res.locals.book),
    );
  });
  function copies() {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return readdirSync(folder, { withFileTypes: true })
      .filter(
        (x) =>
          x.isFile() &&
          /^writer-(?:\d{4}-\d\d-\d\d|manual-\d+)\.sqlite$/.test(x.name),
      )
      .map((x) => x.name)
      .sort()
      .reverse();
  }
  app.get("/api/copies", (_, res) =>
    res.locals.user.role === "owner" ? res.json(copies()) : res.sendStatus(403),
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
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      const file = join(folder, "writer-manual-" + Date.now() + ".sqlite");
      await backup(db, file + ".partial");
      chmodSync(file + ".partial", 0o600);
      renameSync(file + ".partial", file);
      audit(db, book, user.name, "Backup", "Manual snapshot");
      if (name) {
        const old = new DatabaseSync(join(folder, name), { readOnly: true });
        try {
          if (old.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
            throw Error();
          const row = old
            .prepare(
              "SELECT body FROM revisions WHERE book=? ORDER BY id DESC LIMIT 1",
            )
            .get(book);
          if (!row)
            return res
              .status(404)
              .json({ error: "Project absent from backup." });
          const project = schema.parse(JSON.parse(String(row.body)));
          if (req.body.rev !== store.latest(book))
            return res.status(409).json({ error: "Project changed. Retry." });
          if (
            old.prepare("SELECT 1 FROM sqlite_master WHERE name='media'").get()
          )
            for (const item of old
              .prepare("SELECT * FROM media WHERE book=?")
              .iterate(book))
              db.prepare("INSERT OR IGNORE INTO media VALUES(?,?,?,?,?)").run(
                book,
                item.id,
                item.title,
                item.mime,
                item.body,
              );
          if (!store.save(req.body.rev, project, "Restore", book, user.name))
            return res.sendStatus(409);
          audit(db, book, user.name, "Recovered", name);
          send(book, "message", "changed");
        } finally {
          old.close();
        }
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
      const mime =
        data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
          ? "image/png"
          : data.subarray(0, 3).toString("hex") === "ffd8ff"
            ? "image/jpeg"
            : data.toString("ascii", 0, 4) === "RIFF" &&
                data.toString("ascii", 8, 12) === "WEBP"
              ? "image/webp"
              : "";
      if (!mime)
        return res.status(400).json({ error: "Use PNG, JPEG or WebP." });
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
    const item = db
      .prepare("SELECT body,mime FROM media WHERE book=? AND id=?")
      .get(res.locals.book, req.params.id);
    if (!item) return res.sendStatus(404);
    res.type(String(item.mime)).send(Buffer.from(item.body as Uint8Array));
  });
  app.post("/api/proof", express.json({ limit: "512kb" }), (req, res) =>
    res.json(
      proof(
        String(req.body.text),
        Array.isArray(req.body.ignore) ? req.body.ignore : [],
      ),
    ),
  );
  const room = (book: string, scene: string) =>
    db
      .prepare("SELECT base,state FROM rooms WHERE book=? AND scene=?")
      .get(book, scene);
  app.get("/api/room/:scene", (req, res) => {
    const record = room(res.locals.book, req.params.scene);
    if (!record) return res.json(null);
    const state = Buffer.from(record.state as Uint8Array);
    res.json({
      base: record.base,
      state: state.toString("base64"),
      version: hash(state),
    });
  });
  app.post("/api/room/:scene", express.json({ limit: "8mb" }), (req, res) => {
    const { book, user } = res.locals,
      scene = req.params.scene,
      prior = room(book, scene);
    const { base, update, init, finish } = req.body;
    if (finish) {
      if (
        !prior ||
        prior.base !== base ||
        hash(prior.state as Uint8Array) !== finish
      )
        return res
          .status(409)
          .json({ error: "New edits arrived. Reopen the room to review." });
      db.prepare("DELETE FROM rooms WHERE book=? AND scene=?").run(book, scene);
      audit(db, book, user.name, "Closed shared draft", scene);
      send(book, "room", { scene, closed: true });
      return res.json({});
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
      db.prepare("INSERT OR REPLACE INTO rooms VALUES(?,?,?,?)").run(
        book,
        scene,
        String(base),
        state,
      );
      if (
        !prior ||
        !db
          .prepare(
            "SELECT 1 FROM audit WHERE book=? AND actor=? AND action='Shared draft' AND detail=? AND stamp>?",
          )
          .get(book, user.name, scene, Date.now() - 60000)
      )
        audit(db, book, user.name, "Shared draft", scene);
      const version = hash(state);
      send(book, "room", { scene, base, update, version, actor: user.name });
      res.json({ version });
    } finally {
      doc.destroy();
    }
  });
}
