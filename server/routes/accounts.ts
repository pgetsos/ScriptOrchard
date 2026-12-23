// The owner's list of people: adding, removing, access and password resets.
import express, { type Express } from "express";
import { allow } from "../access.ts";
import { strongPassword } from "../accounts.ts";
import type { Services } from "../app.ts";
import { needsBody } from "../body.ts";
import { log } from "../log.ts";
import { audit } from "../migrate.ts";
import { projectSummary } from "../projects.ts";

export function accountRoutes(app: Express, tools: Services) {
  const { access, db, factors, preferences, sessions, store, users } = tools;
  const list = () =>
    users.list().map((u) => ({
      name: u.name,
      role: u.role,
      projects: store.books().map((b) => ({
        id: b.id,
        title: projectSummary(store, b.id).title,
        role: access.role(u, b.id),
      })),
    }));
  app.get("/api/accounts", allow("manage"), (_req, res) => res.json(list()));
  // Owner reset: keeps project access and two-step sign-in, ends all sessions.
  app.post(
    "/api/accounts/password",
    allow("manage"),
    express.json({ limit: "4kb" }),
    needsBody,
    async (req, res) => {
      const name = String(req.body?.name || "")
        .trim()
        .toLowerCase();
      const password = String(req.body?.password ?? "");
      if (name === "owner" || !users.exists(name))
        return res.status(404).json({ error: "Choose an existing account." });
      if (!strongPassword(password))
        return res
          .status(400)
          .json({ error: "Use 16 to 256 characters for the new password." });
      await users.setPassword(name, password);
      // Whoever was guessing codes knew the password that just changed.
      factors.unlock(name);
      tools.tokens.forget(name);
      const revoked = sessions.endAll(name);
      audit(
        db,
        "*",
        res.locals.user.name,
        "Account",
        name + " · password reset",
      );
      log("info", "Password reset by owner", {
        requestId: res.locals.requestId,
        user: name,
        revoked,
      });
      res.json({ ok: true, revoked });
    },
  );
  app.post(
    "/api/accounts",
    allow("manage"),
    express.json({ limit: "4kb" }),
    needsBody,
    async (req, res) => {
      const body = req.body ?? {};
      const name = String(body.name || "")
        .trim()
        .toLowerCase();
      const target = String(body.project || req.get("X-Project") || "main");
      if (!store.universe(target))
        return res.status(400).json({ error: "Unknown project." });
      if (body.permission) {
        try {
          access.assign(name, target, body.permission);
        } catch {
          return res
            .status(400)
            .json({ error: "Choose a writer and access level." });
        }
      } else if (body.remove) {
        if (name === "owner") return res.sendStatus(400);
        access.forget(name);
        users.remove(name);
        factors.remove(name);
        preferences.forget(name);
        tools.ai.forget(name);
        sessions.endAll(name);
      } else
        try {
          await users.add(name, String(body.password || ""), body.role);
          access.assign(name, target, body.role);
        } catch {
          res.status(400).json({
            error:
              "Use a unique username and at least 16 characters for the password.",
          });
          return;
        }
      tools.tokens.recheck();
      audit(
        db,
        target,
        "owner",
        "Account",
        name + " · " + (body.remove ? "removed" : body.permission || body.role),
      );
      res.json(list());
    },
  );
}
