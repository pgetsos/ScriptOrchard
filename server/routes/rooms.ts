// Scenes that several people write in at the same time.
import { createHash, randomUUID } from "node:crypto";
import type { Express } from "express";
import * as Y from "yjs";
import { outline } from "../../shared/model.ts";
import { schema } from "../../shared/schema.ts";
import { allow } from "../access.ts";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { keepsVersion } from "../labels.ts";
import { audit } from "../migrate.ts";

const hash = (x: Uint8Array) => createHash("sha256").update(x).digest("hex");

export function roomRoutes(app: Express, tools: Services) {
  const { db, live, store } = tools;
  const room = (book: string, scene: string) =>
    db
      .prepare(
        "SELECT rowid AS revision,base,state FROM rooms WHERE book=? AND scene=?",
      )
      .get(book, scene);
  app.get("/api/room/:scene", allow("desk"), (req, res) => {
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
  app.post("/api/room/:scene", json("8mb"), (req, res) => {
    const { book, user } = res.locals,
      scene = String(req.params.scene),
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
      const saved = store.save(
        rev,
        project.data,
        "Snapshot",
        book,
        user.name,
        { scene, revision: Number(prior.revision) },
        undefined,
        keepsVersion(db, book, user.name, "Snapshot"),
      );
      if (!saved)
        return res
          .status(409)
          .json({ error: "New edits arrived. Reopen the room to review." });
      live.send(book, "room", { scene, closed: true }, "desk");
      live.send(book, "message", "changed");
      return res.json({ rev: saved, project: store.head(book)!.project });
    }
    if (typeof update !== "string")
      return res.status(400).json({ error: "Send the changes to the draft." });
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
      try {
        Y.applyUpdate(doc, Buffer.from(update, "base64"));
      } catch {
        return res
          .status(400)
          .json({ error: "These changes to the draft are damaged." });
      }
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
      live.send(
        book,
        "room",
        { scene, base, update, ...stamp, actor: user.name },
        "desk",
      );
      res.json(stamp);
    } finally {
      doc.destroy();
    }
  });
}
