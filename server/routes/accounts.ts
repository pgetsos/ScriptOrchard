// The list of people: adding, removing, access and password resets.
import express, { type Express } from "express";
import { strongPassword } from "../accounts.ts";
import { accountRole, can, isGiven, refusals, type User } from "../access.ts";
import type { Services } from "../app.ts";
import { needsBody } from "../body.ts";
import { log } from "../log.ts";
import { audit } from "../migrate.ts";
import { projectSummary } from "../projects.ts";

export function accountRoutes(app: Express, tools: Services) {
  const { access, db, factors, preferences, sessions, store, users } = tools;
  /** The people of the projects that somebody looks after. */
  function list(user: User) {
    const books = store
      .books()
      .filter((b) => access.may(user, b.id, "people"))
      .map((b) => ({ id: b.id, title: projectSummary(store, b.id).title }));
    const everyone = can(user.role, "manage");
    return users
      .list()
      .map((u) => ({
        name: u.name,
        role: u.role,
        projects: books.map((b) => ({ ...b, role: access.role(u, b.id) })),
      }))
      .filter((u) => everyone || u.projects.some((p) => p.role !== "none"));
  }
  app.get("/api/accounts", (_req, res) => res.json(list(res.locals.user)));
  // Owner reset: keeps project access and two-step sign-in. Ends all sessions
  // and removes passkeys.
  app.post(
    "/api/accounts/password",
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
      // A passkey signs in without the password, so it would outlive this.
      const passkeys = tools.passkeys.removeAll(name);
      const revoked = sessions.endAll(name);
      audit(
        db,
        "*",
        res.locals.user.name,
        "Account",
        name + " · password reset" + (passkeys ? ", passkeys removed" : ""),
      );
      log("info", "Password reset by owner", {
        requestId: res.locals.requestId,
        user: name,
        revoked,
      });
      res.json({ ok: true, revoked, passkeys });
    },
  );
  app.post(
    "/api/accounts",
    express.json({ limit: "4kb" }),
    needsBody,
    async (req, res) => {
      const { body } = req,
        { user } = res.locals;
      const name = String(body.name || "")
        .trim()
        .toLowerCase();
      const target = String(body.project || res.locals.book);
      if (!store.universe(target))
        return res.status(400).json({ error: "Unknown project." });
      if (body.permission) {
        const from = access.role({ name, role: "viewer" }, target),
          to = String(body.permission);
        if (!access.mayGive(user, target, from, to))
          return res.status(403).json({ error: refusals.people });
        // Names of people from other projects are not theirs to try out.
        if (from === "none" && !can(user.role, "manage"))
          return res.status(403).json({
            error: "Invite this person to add them to the project.",
          });
        try {
          access.assign(name, target, to);
        } catch {
          return res
            .status(400)
            .json({ error: "Choose a writer and access level." });
        }
        // Accounts work in every project, so they are for the owner.
      } else if (!can(user.role, "manage"))
        return res.status(403).json({ error: refusals.manage });
      else if (body.remove) {
        if (name === "owner") return res.sendStatus(400);
        access.forget(name);
        users.remove(name);
        factors.remove(name);
        preferences.forget(name);
        tools.ai.forget(name);
        tools.writing.forget(name);
        sessions.endAll(name);
      } else
        try {
          if (!isGiven(body.role)) throw Error("Invalid role");
          await users.add(
            name,
            String(body.password || ""),
            accountRole(body.role),
          );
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
        user.name,
        "Account",
        name + " · " + (body.remove ? "removed" : body.permission || body.role),
      );
      res.json(list(user));
    },
  );
}
