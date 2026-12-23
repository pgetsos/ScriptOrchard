// Webhooks belong to the owner, because they report about every project.
import type { Express, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { audit } from "../migrate.ts";
import { recognise } from "../../shared/connection.ts";
import { answer } from "../../shared/message.ts";

export function webhookRoutes(app: Express, tools: Services) {
  const { db, webhooks } = tools;
  const path = "/api/server/webhooks",
    few = rateLimit({ windowMs: 60000, limit: 20 }),
    body = json("16kb");
  const note = (res: Response, id: string, what: string) => {
    const hook = webhooks.find(id)!;
    audit(
      db,
      "*",
      res.locals.user.name,
      "Webhook",
      `${what} ${hook.label} · ${new URL(hook.shown).host} · ${hook.events.join(", ")}`,
    );
  };
  /** Makes or changes one, after the password. */
  async function save(
    req: Request,
    res: Response,
    what: string,
    work: () => { id: string; secret?: string },
  ) {
    if (!(await tools.confirm(String(req.body.password ?? ""))))
      return res.status(403).json({ error: "Check the owner password." });
    let made;
    try {
      made = work();
    } catch (error) {
      return res.status(400).json(answer(error));
    }
    note(res, made.id, what);
    res.set("Cache-Control", "no-store").json(made);
  }
  const existing = (req: Request, res: Response) => {
    const id = String(req.body.id);
    if (webhooks.find(id)) return id;
    res.status(404).json({ error: "This webhook was removed before." });
  };
  app.get(path, (_req, res) => res.json(webhooks.list()));
  app.post(path, few, body, (req, res) =>
    save(req, res, "Added", () => webhooks.create(req.body)),
  );
  app.put(path, few, body, (req, res) => {
    const id = existing(req, res);
    if (id)
      return save(
        req,
        res,
        req.body.on === false ? "Turned off" : "Saved",
        () => webhooks.change(id, req.body),
      );
  });
  app.delete(path, few, body, (req, res) => {
    const id = existing(req, res);
    if (!id) return;
    note(res, id, "Removed");
    webhooks.remove(id);
    res.json({ ok: true });
  });
  app.post(path + "/test", few, body, async (req, res) => {
    const id = existing(req, res);
    if (!id) return;
    const { signal } = tools.controller(res);
    const { status, error } = await webhooks.test(id, signal);
    if (signal.aborted) return;
    if (error) return res.status(502).json({ error, ...recognise(error) });
    res.json({ status });
  });
}
