// For the owner: the activity log, backups and restoring from them.
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { statfsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { Express } from "express";
import { rateLimit } from "express-rate-limit";
import { outline } from "../../shared/model.ts";
import { leftOut, lossText } from "../../shared/newer.ts";
import { stored } from "../../shared/schema.ts";
import { can } from "../access.ts";
import type { Services } from "../app.ts";
import { backupFiles, backupNames, isScheduled } from "../backupFiles.ts";
import { json } from "../body.ts";
import { log } from "../log.ts";
import { picturesIn } from "../media.ts";
import { audit, auditLog } from "../migrate.ts";
import { readStored } from "../revisions.ts";
import {
  manualBackup,
  missingFiles,
  rehearse,
  verifyDatabase,
  wholeBackup,
} from "../verification.ts";

export function adminRoutes(app: Express, tools: Services) {
  const { backupDir, confirm, db, live, store } = tools;
  // What the owner should know about how the server is set up.
  app.get("/api/notices", (_req, res) =>
    res.json({
      proxy: tools.unnamedProxy() || null,
      // Only named when something is wrong.
      backup: tools.backupState.failed,
      offsite: tools.offsite.problem(),
    }),
  );
  app.get("/api/audit", (req, res) =>
    res.json(
      auditLog(
        db,
        res.locals.book,
        String(req.query.show || ""),
        Number(req.query.before) || undefined,
        !can(res.locals.user.role, "manage"),
      ),
    ),
  );
  const copies = () => backupNames(backupDir);
  // Manual and pre-restore copies are kept up to this count. Daily copies
  // follow BACKUP_KEEP.
  const manualKeep = 20;
  function prune(made: string, restoring?: string) {
    const whole = wholeBackup(db);
    for (const { name } of backupFiles(backupDir)
      .filter((file) => !isScheduled(file))
      .filter(({ name }) => name !== made && name !== restoring)
      .slice(manualKeep - 1))
      if (name !== whole) unlinkSync(join(backupDir, name));
  }
  app.get("/api/copies", (_req, res) => res.json(copies()));
  app.get(
    "/api/backup-health",
    rateLimit({ limit: 30, windowMs: 60000 }),
    async (req, res) => {
      const files = backupFiles(backupDir);
      const space = statfsSync(backupDir),
        disk = statfsSync(process.env.DATA_DIR || "data");
      const free = space.bavail * space.bsize,
        localFree = disk.bavail * disk.bsize;
      const latest = files[0];
      let verified, whole;
      if (req.query.verify === "1" && latest) {
        try {
          whole = !(await rehearse(join(backupDir, latest.name))).length;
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
        whole,
        missing: missingFiles(store),
      });
    },
  );
  function backupProject(old: DatabaseSync, book: string) {
    verifyDatabase(old);
    const row = readStored(old, book);
    if (!row) return;
    const project = stored.parse(row.project);
    return { project, lost: leftOut(row.project, project) };
  }
  app.post(
    "/api/copies/preview",
    rateLimit({ limit: 30, windowMs: 60000 }),
    json("4kb"),
    async (req, res) => {
      if (!(await confirm(String(req.body?.password))))
        return res.status(403).json({ error: "Check the owner password." });
      if (!copies().includes(req.body.name)) return res.sendStatus(404);
      const old = new DatabaseSync(join(backupDir, req.body.name), {
        readOnly: true,
      });
      try {
        const found = backupProject(old, res.locals.book);
        if (!found)
          return res.status(404).json({ error: "Project absent from backup." });
        res.json(found.project);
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
    json("4kb"),
    async (req, res) => {
      const { book, user } = res.locals;
      if (!(await confirm(String(req.body?.password))))
        return res.status(403).json({ error: "Check the owner password." });
      // Only names from the listing can be removed, never arbitrary paths.
      const name = String(req.params.name);
      if (!copies().includes(name))
        return res.status(404).json({ error: "Backup not found." });
      unlinkSync(join(backupDir, name));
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
    json("4kb"),
    async (req, res) => {
      const { book, user } = res.locals;
      if (!(await confirm(String(req.body?.password))))
        return res.status(403).json({ error: "Check the owner password." });
      const { name } = req.body;
      if (name && !copies().includes(name)) return res.sendStatus(400);
      let old: DatabaseSync | undefined;
      try {
        let project;
        if (name) {
          let found;
          try {
            old = new DatabaseSync(join(backupDir, name), { readOnly: true });
            old.exec("BEGIN");
            found = backupProject(old, book);
          } catch {
            return res.status(400).json({
              error: "Backup failed verification or requires a newer release.",
            });
          }
          if (!found)
            return res
              .status(404)
              .json({ error: "Project absent from backup." });
          // Restoring the text of a scene leaves the rest of the project alone.
          if (
            found.lost.length &&
            req.body.scene === undefined &&
            req.body.accept !== true
          )
            return res.status(409).json({
              error: lossText(found.lost, "This backup"),
              lost: found.lost,
            });
          project = found.project;
          if (req.body.rev !== store.latest(book))
            return res.status(409).json({ error: "Project changed. Retry." });
        }
        let copy;
        try {
          copy = await manualBackup(db, backupDir);
        } catch (error) {
          log("error", "Manual backup failed", {
            requestId: res.locals.requestId,
            dir: backupDir,
            error,
          });
          return res.status(500).json({
            error: "Backup failed. Check the backup folder and space.",
          });
        }
        prune(copy, name);
        audit(db, book, user.name, "Backup", "Manual snapshot");
        if (old && project) {
          if (req.body.rev !== store.latest(book))
            return res.status(409).json({ error: "Project changed. Retry." });
          const source = outline(project).find(
            (r) => r.scene.id === req.body.scene,
          )?.scene;
          // One scene brings only the pictures in its text, which can be gone.
          const only =
            req.body.scene === undefined
              ? null
              : JSON.stringify(
                  source ? picturesIn({ ...source, drafts: [] }) : [],
                );
          if (
            old.prepare("SELECT 1 FROM sqlite_master WHERE name='media'").get()
          )
            for (const item of old
              .prepare(
                `SELECT * FROM media WHERE book=?
                 AND (? IS NULL OR id IN (SELECT value FROM json_each(?)))`,
              )
              .iterate(book, only, only))
              db.prepare(
                `INSERT INTO media VALUES(?,?,?,?,?)
               ON CONFLICT(book,id) DO UPDATE SET body=excluded.body, mime=excluded.mime
               WHERE coalesce(length(media.body),0)=0 AND length(excluded.body)>0`,
              ).run(book, item.id, item.title, item.mime, item.body);
          let target = project;
          if (req.body.scene !== undefined) {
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
                summary: source.summary,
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
          live.send(book, "message", "changed");
        }
      } finally {
        old?.close();
      }
      res.json(copies());
    },
  );
}
