// Signing in and out, and what people manage about their own sign-in.
import express, { type Express, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { strongPassword } from "../accounts.ts";
import type { Services } from "../app.ts";
import { log } from "../log.ts";
import { audit } from "../migrate.ts";
import { sessionAge, sessionCookie, tokenOf } from "../sessions.ts";

const cookieOptions = {
  httpOnly: true,
  secure: process.env.SECURE_COOKIE === "true",
  sameSite: "strict" as const,
  path: "/api",
};

export function loginRoute(app: Express, tools: Services) {
  const { db, factors, sessions, isOwner, users, local } = tools;
  app.post(
    "/api/login",
    rateLimit({ windowMs: 60000, limit: 12, skipSuccessfulRequests: true }),
    express.json({ limit: "2kb" }),
    async (req, res) => {
      const name =
          String(req.body?.name || "owner")
            .trim()
            .toLowerCase() || "owner",
        password = String(req.body?.password ?? "");
      const user =
        name === "owner"
          ? isOwner(password)
            ? { name, role: "owner" as const }
            : null
          : await users.verify(name, password);
      // Failed attempts are logged and audited without the password.
      const failed = (reason: string) => {
        const who = name.slice(0, 64);
        log("warn", "Sign-in failed", {
          requestId: res.locals.requestId,
          user: who,
          ip: req.ip,
          reason,
        });
        audit(db, "*", who, "Sign-in failed", reason + " · " + req.ip);
      };
      if (!user) {
        failed("Wrong username or password");
        res.sendStatus(401);
        return;
      }
      let recovered = false;
      const code = String(req.body.code || "").trim();
      if (
        factors.row(name) &&
        !factors.verify(name, code, () => {
          recovered = true;
        })
      ) {
        failed("Missing or invalid two-step code");
        const { status, error } = factors.refusal(name);
        return res.status(status).json({ error });
      }
      audit(db, "*", name, "Sign in", user.role);
      const { token, session } = sessions.start(user);
      if (local && name === "owner" && recovered)
        factors.recoveryLogin(session);
      res
        .cookie(sessionCookie, token, {
          ...cookieOptions,
          secure:
            cookieOptions.secure || req.get("x-forwarded-proto") === "https",
          maxAge: sessionAge,
        })
        .json({ ok: true });
    },
  );
}

/** Everything under /api from here on needs a session. */
export function authenticate({ sessions }: Services): RequestHandler {
  return (req, res, next) => {
    const token = tokenOf(req);
    const found = token && sessions.find(token);
    if (!found) {
      if (req.path === "/workspace" && req.method === "GET") {
        res.json(null);
        return;
      }
      res.sendStatus(401);
      return;
    }
    res.locals.user = found.user;
    res.locals.session = found.session;
    next();
  };
}

/**
 * These come before project access checks, so viewers and writers without
 * access to the open project can still manage their own sign-in.
 */
export function sessionRoutes(app: Express, tools: Services) {
  const { db, factors, sessions, users, confirm } = tools;
  app.post("/api/logout", (_req, res) => {
    sessions.end(res.locals.session);
    res.clearCookie(sessionCookie, cookieOptions).json({ ok: true });
  });
  factors.routes(app, async (name, password) =>
    name === "owner"
      ? confirm(password)
      : !!(await users.verify(name, password)),
  );
  app.post(
    "/api/password",
    rateLimit({ windowMs: 60000, limit: 8 }),
    express.json({ limit: "4kb" }),
    async (req, res) => {
      const { name, role } = res.locals.user;
      if (role === "owner")
        return res.status(400).json({
          error:
            "The owner password is WRITER_PASSWORD in the server environment. Change it there and restart the server.",
        });
      const current = String(req.body?.current ?? ""),
        next = String(req.body?.password ?? "");
      if (!(await users.verify(name, current))) {
        log("warn", "Password change refused", {
          requestId: res.locals.requestId,
          user: name,
          ip: req.ip,
        });
        return res.status(403).json({ error: "Check your current password." });
      }
      if (!strongPassword(next))
        return res
          .status(400)
          .json({ error: "Use 16 to 256 characters for the new password." });
      if (next === current)
        return res
          .status(400)
          .json({ error: "Choose a password you have not used here." });
      await users.setPassword(name, next);
      const revoked = sessions.endOthers(name, res.locals.session);
      audit(db, "*", name, "Password", "Changed · other sessions signed out");
      log("info", "Password changed", {
        requestId: res.locals.requestId,
        user: name,
        revoked,
      });
      res.json({ ok: true, revoked });
    },
  );
  app.post("/api/sessions/revoke-others", (_req, res) => {
    const { name } = res.locals.user;
    const revoked = sessions.endOthers(name, res.locals.session);
    audit(db, "*", name, "Sessions", "Signed out other devices");
    log("info", "Other sessions revoked", {
      requestId: res.locals.requestId,
      user: name,
      revoked,
    });
    res.json({ revoked });
  });
}
