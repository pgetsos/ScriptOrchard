// Signing in and out, and what people manage about their own sign-in.
import express, { type Express, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { strongPassword } from "../accounts.ts";
import type { Services } from "../app.ts";
import { log, logEvery } from "../log.ts";
import { audit } from "../migrate.ts";
import {
  clearSession,
  readDevice,
  readSession,
  setDevice,
  setSession,
} from "../cookies.ts";
import { deviceName } from "../device.ts";

const busy =
  "Too many sign-in attempts for this account. Wait a minute and try again, or use a browser that has signed in here before.";

export function loginRoute(app: Express, tools: Services) {
  const { db, factors, guesses, sessions, owner, users, local } = tools;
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
      const right = await guesses.turn(name, readDevice(req));
      if (!right) {
        logEvery("guesses:" + name, 60000, "warn", "Sign-in attempts slowed", {
          user: name.slice(0, 64),
          ip: req.ip,
        });
        return res.status(429).set("Retry-After", "60").json({ error: busy });
      }
      const user =
        name === "owner"
          ? (await owner.verify(password))
            ? { name, role: "owner" as const }
            : null
          : await users.verify(name, password);
      // Nothing below waits, so a password reset or a removed account cannot
      // slip in between the check and the new session.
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
      right();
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
      const { token, session, expiry } = sessions.start(
        user,
        deviceName(req.get("user-agent")),
      );
      if (local && name === "owner" && recovered)
        factors.recoveryLogin(session);
      setSession(req, res, token, expiry);
      setDevice(req, res, guesses.remember(name));
      res.json({ ok: true });
    },
  );
}

/** Everything under /api from here on needs a session. */
export function authenticate({ sessions }: Services): RequestHandler {
  return (req, res, next) => {
    const device = deviceName(req.get("user-agent"));
    const found = readSession(req, res, (token) =>
      sessions.find(token, device),
    );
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
  const { db, factors, live, local, owner, sessions, users, confirm } = tools;
  app.post("/api/logout", (req, res) => {
    sessions.end(res.locals.session);
    live.recheck();
    clearSession(req, res);
    res.json({ ok: true });
  });
  factors.routes(
    app,
    async (name, password) =>
      name === "owner"
        ? confirm(password)
        : !!(await users.verify(name, password)),
    live.recheck,
  );
  app.post(
    "/api/password",
    rateLimit({ windowMs: 60000, limit: 8 }),
    express.json({ limit: "4kb" }),
    async (req, res) => {
      const { name } = res.locals.user;
      if (local)
        return res
          .status(400)
          .json({ error: "The Desktop app protects this workspace itself." });
      const current = String(req.body?.current ?? ""),
        next = String(req.body?.password ?? "");
      const right =
        name === "owner"
          ? await owner.verify(current)
          : await users.verify(name, current);
      if (!right || !sessions.valid(res.locals.session)) {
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
      if (name === "owner") await owner.set(next);
      else await users.setPassword(name, next);
      const revoked = sessions.endOthers(name, res.locals.session);
      live.recheck();
      audit(db, "*", name, "Password", "Changed · other sessions signed out");
      log("info", "Password changed", {
        requestId: res.locals.requestId,
        user: name,
        revoked,
      });
      res.json({ ok: true, revoked });
    },
  );
  // The devices signed in to this account.
  app.get("/api/sessions", (_req, res) =>
    res.json({
      sessions: sessions.list(res.locals.user.name, res.locals.session),
      idleDays: tools.sessionIdleDays,
    }),
  );
  app.delete("/api/sessions/:id", (req, res) => {
    const { name } = res.locals.user;
    if (!sessions.endOne(name, req.params.id))
      return res
        .status(404)
        .json({ error: "This device is already signed out." });
    live.recheck();
    audit(db, "*", name, "Sessions", "Signed out one device");
    log("info", "Session revoked", {
      requestId: res.locals.requestId,
      user: name,
    });
    res.json({ revoked: 1 });
  });
  const endOthers: RequestHandler = (_req, res) => {
    const { name } = res.locals.user;
    const revoked = sessions.endOthers(name, res.locals.session);
    live.recheck();
    audit(db, "*", name, "Sessions", "Signed out other devices");
    log("info", "Other sessions revoked", {
      requestId: res.locals.requestId,
      user: name,
      revoked,
    });
    res.json({ revoked });
  };
  app.delete("/api/sessions", endOthers);
  // The name pages from 0.12.0 use, which may still be open.
  app.post("/api/sessions/revoke-others", endOthers);
}
