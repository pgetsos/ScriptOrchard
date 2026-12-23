// For the owner: how the server is doing, and what it lets people use.
import type { Express, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { allow } from "../access.ts";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { optional } from "../features.ts";
import { audit } from "../migrate.ts";
import { overview } from "../overview.ts";

const names = {
  passkeys: "Passkeys",
  tokens: "Access tokens",
  updates: "Check for new releases",
};

export function serverRoutes(app: Express, tools: Services) {
  const { db, features, offsite, sessions, users, updates } = tools;
  const owner = allow("manage");
  app.get("/api/server", owner, (_req, res) => {
    res.set("Cache-Control", "no-store").json(overview(tools));
  });
  app.get("/api/server/features", owner, (_req, res) =>
    res.json(features.all()),
  );
  app.put("/api/server/features", owner, json("4kb"), (req, res) => {
    for (const feature of optional) {
      const value = req.body[feature];
      if (typeof value !== "boolean" || value === features.on(feature))
        continue;
      features.set(feature, value);
      audit(
        db,
        "*",
        res.locals.user.name,
        names[feature],
        value ? "Turned on" : "Turned off",
      );
    }
    res.json(features.all());
  });
  // Nothing is asked for before the owner turned the check on.
  app.post(
    "/api/server/updates",
    owner,
    rateLimit({ windowMs: 60000, limit: 5 }),
    json("4kb"),
    async (_req, res) => {
      if (features.on("updates")) await updates.check();
      res.json(updates.status());
    },
  );
  // Copies in other storage. The password is asked for because whoever sets
  // this up receives the whole workspace.
  const few = rateLimit({ windowMs: 60000, limit: 20 });
  const allowed = async (req: Request, res: Response) => {
    if (await tools.confirm(String(req.body.password ?? ""))) return true;
    res.status(403).json({ error: "Check the owner password." });
    return false;
  };
  app.get("/api/server/offsite", owner, (_req, res) =>
    res.json(offsite.status()),
  );
  app.put("/api/server/offsite", owner, few, json("16kb"), async (req, res) => {
    if (!(await allowed(req, res))) return;
    try {
      offsite.save(req.body);
    } catch (error) {
      return res.status(400).json({ error: (error as Error).message });
    }
    const { settings } = offsite.status();
    audit(
      db,
      "*",
      res.locals.user.name,
      "Off-site backups",
      `${settings!.on ? "On" : "Off"} · ${new URL(settings!.url).host} · keeps ${settings!.keep}`,
    );
    res.json(offsite.status());
  });
  app.delete(
    "/api/server/offsite",
    owner,
    few,
    json("4kb"),
    async (req, res) => {
      if (!(await allowed(req, res))) return;
      offsite.remove();
      audit(db, "*", res.locals.user.name, "Off-site backups", "Removed");
      res.json(offsite.status());
    },
  );
  app.post(
    "/api/server/offsite/test",
    owner,
    few,
    json("4kb"),
    async (_req, res) => {
      const { signal } = tools.controller(res);
      try {
        await offsite.test(
          AbortSignal.any([signal, AbortSignal.timeout(90000)]),
        );
      } catch (error) {
        const { name, message } = error as Error;
        if (!signal.aborted)
          res.status(502).json({
            error:
              name === "TimeoutError"
                ? "The storage did not answer in time."
                : message,
          });
        return;
      }
      res.json({ ok: true });
    },
  );
  app.post("/api/server/offsite/send", owner, few, json("4kb"), (_req, res) => {
    try {
      offsite.now(res.locals.user.name);
    } catch (error) {
      return res.status(400).json({ error: (error as Error).message });
    }
    res.status(202).json(offsite.status());
  });
  app.post("/api/server/sign-out", owner, json("4kb"), (req, res) => {
    const name = String(req.body.name || "");
    const { user, session } = res.locals;
    if (name !== "owner" && !users.exists(name))
      return res.status(404).json({ error: "Choose an existing account." });
    const ended =
      name === user.name
        ? sessions.endOthers(name, session)
        : sessions.endAll(name);
    audit(db, "*", user.name, "Signed out", `${name} · ${ended} devices`);
    res.json({ ended, people: overview(tools).people });
  });
}
