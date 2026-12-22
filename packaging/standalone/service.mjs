// Loaded only inside the private desktop backend. Keep the Preview 1 jobs database.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { schema } from "../../shared/schema.ts";
import { queueTables } from "../../server/jobs.ts";
import {
  godotDirectory,
  exchangeStoryboard,
  syncGame,
} from "../../sync-game.mjs";
import { providers, options, signIn } from "../../providers.mjs";
import { models } from "../../server/ai.ts";
export { generate, providers } from "../../providers.mjs";
export const supports = (model) => options.includes(model);
const folder = join(process.env.DATA_DIR, "../integrations");
mkdirSync(folder, { recursive: true });
export const queue = new DatabaseSync(join(folder, "assistant.sqlite"));
queue.exec(queueTables);
// The window sends the Godot folder that the person picked there.
process.on("message", (message) => {
  if (typeof message?.godot !== "string") return;
  if (message.godot) process.env.SCRIPT_ORCHARD_GODOT_DIR = message.godot;
  else delete process.env.SCRIPT_ORCHARD_GODOT_DIR;
  process.send({ godot: true });
});
let backupOK;
export function backupStatus(ok) {
  backupOK = ok;
}
export function install(app, store, backupDir) {
  app.post("/api/desktop-recover", (req, res) => {
    if (res.locals.user.role !== "owner") return res.sendStatus(403);
    const parsed = schema.safeParse(req.body?.project);
    if (!parsed.success)
      return res.status(400).json({
        error:
          "Cannot recover this draft. Save the JSON file for manual recovery.",
      });
    const project = parsed.data;
    const id = store.create(
      project.title || "Recovered project",
      undefined,
      undefined,
      project,
    );
    res.json({ id });
  });
  app.get("/api/desktop-backups", (_req, res) =>
    res.json({
      ok: backupOK,
      folder: backupDir,
      schedule: process.env.BACKUP_SCHEDULE,
      keep: Number(process.env.BACKUP_KEEP),
    }),
  );
  app.get("/api/providers", async (_req, res) => {
    if (res.locals.user.role !== "owner") return res.sendStatus(403);
    const [status, local] = await Promise.all([
      providers(true),
      models().catch(() => []),
    ]);
    res.json({ ...status, local, bridge: true, desktop: true });
  });
  // Answers when the provider's browser sign-in ends. Leaving stops it.
  app.post("/api/providers/sign-in", async (req, res) => {
    if (res.locals.user.role !== "owner") return res.sendStatus(403);
    const provider = req.body?.provider;
    if (provider !== "codex" && provider !== "claude")
      return res.status(400).json({ error: "Choose Codex or Claude." });
    const ctl = new AbortController();
    res.on("close", () => ctl.abort());
    try {
      await signIn(provider, ctl.signal);
      res.json({ ok: true });
    } catch (e) {
      if (!res.destroyed) res.status(409).json({ error: e.message });
    }
  });
  app.get("/api/godot-status", async (_req, res) =>
    res.json({
      bridge: true,
      configured: await godotDirectory().then(
        () => true,
        () => false,
      ),
    }),
  );
  app.post(["/api/storyboard", "/api/sync-game"], async (req, res) => {
    const { book, user } = res.locals;
    if (user.role !== "owner") return res.sendStatus(403);
    const { project, rev } = store.load(undefined, book);
    const storyboard = req.path === "/api/storyboard";
    const read = storyboard && req.body?.action === "read";
    if (!read && req.body?.rev !== rev)
      return res
        .status(409)
        .json({ error: "Project changed. Save it before syncing." });
    try {
      if (storyboard) {
        if (!read && req.body?.action !== "write") return res.sendStatus(400);
        const result = await exchangeStoryboard(read ? null : req.body);
        if (result.conflict)
          return res.status(409).json({
            error: "Storyboard changed. Reload from Godot before writing.",
          });
        return res.json(result);
      }
      if (!project.game?.lines.length)
        return res
          .status(409)
          .json({ error: "Save at least one dialogue first." });
      res.json(
        await syncGame(project, rev, async (value) => {
          const id = /^media:([A-Za-z0-9-]{8,64})$/.exec(value)?.[1];
          if (!id) throw Error();
          const item = store.db
            .prepare("SELECT body,mime FROM media WHERE book=? AND id=?")
            .get(book, id);
          return { bytes: item.body, mime: item.mime };
        }),
      );
    } catch (e) {
      res.status(400).json({
        error:
          e?.code === "GAME_INVALID"
            ? e.message
            : "Check the Godot project folder, media and write permissions.",
      });
    }
  });
}
