// Signing in and out, and what people manage about their own sign-in.
import express, {
  type Express,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { rateLimit } from "express-rate-limit";
import type { User } from "../access.ts";
import { strongPassword } from "../accounts.ts";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { auditFailure } from "../housekeeping.ts";
import { log, logEvery } from "../log.ts";
import { audit } from "../migrate.ts";
import {
  clearSession,
  isLinkId,
  readDevice,
  readLink,
  readSession,
  setDevice,
  setSession,
} from "../cookies.ts";
import { deviceName } from "../device.ts";
import { refuseLink } from "./links.ts";

/** Signs a person in on this device, once everything about them is checked. */
export function welcome(
  { db, guesses, sessions }: Services,
  req: Request,
  res: Response,
  user: User,
  detail: string = user.role,
) {
  audit(db, "*", user.name, "Sign in", detail);
  const { token, session, expiry } = sessions.start(
    user,
    deviceName(req.get("user-agent")),
  );
  setSession(req, res, token, expiry);
  setDevice(req, res, guesses.remember(user.name));
  return session;
}

const busy =
  "Too many sign-in attempts for this account. Wait a minute and try again, or use a browser that has signed in here before.";

export function loginRoute(app: Express, tools: Services) {
  const { db, factors, guesses, owner, passkeys, users, local } = tools;
  app.post(
    "/api/login",
    rateLimit({ windowMs: 60000, limit: 12, skipSuccessfulRequests: true }),
    // An answer from a passkey takes a few kilobytes.
    express.json({ limit: "32kb" }),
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
      // Checked first, because nothing may wait once the password is right.
      const device =
        !!req.body?.passkey &&
        (await passkeys.verify(req.body.passkey, "second", name).then(
          () => true,
          () => false,
        ));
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
        auditFailure(db, who, reason, req.ip);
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
        !device &&
        !factors.verify(name, code, () => {
          recovered = true;
        })
      ) {
        failed(
          code || req.body.passkey
            ? "Missing or invalid two-step code"
            : "Right password, second step missing",
        );
        const { status, error } = factors.refusal(name);
        // Only somebody with the right password learns that there are any.
        const passkey = await passkeys.askSecond(name, req);
        if (passkey)
          return res.status(403).json({
            error: error.includes("passkey")
              ? error
              : "Use your passkey, or a fresh authenticator or recovery code.",
            passkey,
          });
        return res.status(status).json({ error });
      }
      const session = welcome(tools, req, res, user);
      if (local && name === "owner" && recovered)
        factors.recoveryLogin(session);
      res.json({ ok: true });
    },
  );
}

/** Checks the password of a signed-in person again. */
export const rightPassword = async (
  { confirm, users }: Services,
  name: string,
  password: unknown,
) =>
  name === "owner"
    ? confirm(String(password ?? ""))
    : !!(await users.verify(name, String(password ?? "")));

/** Everything under /api from here on needs a session. */
export function authenticate({ links, sessions }: Services): RequestHandler {
  return (req, res, next) => {
    // The reading page names its link. Then only the link counts, whoever is
    // signed in to this browser.
    const link = req.get("X-Link") ?? req.query.link;
    if (link !== undefined) {
      const guest = isLinkId(link)
        ? links.find(link, readLink(req, link))
        : undefined;
      if (!guest?.user) return refuseLink(res, guest?.state ?? "unknown");
      res.locals.user = guest.user;
      res.locals.session = guest.session;
      return next();
    }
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
  const { db, factors, local, owner, sessions, users } = tools;
  app.post("/api/logout", (req, res) => {
    sessions.end(res.locals.session);
    clearSession(req, res);
    res.json({ ok: true });
  });
  factors.routes(
    app,
    (name, password) => rightPassword(tools, name, password),
    (name, answer) =>
      tools.passkeys.verify(answer, "second", name).then(
        () => true,
        () => false,
      ),
  );
  app.post(
    "/api/password",
    rateLimit({ windowMs: 60000, limit: 8 }),
    json("4kb"),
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
      // The owner may reset the password while this one is prepared, which
      // ends the session.
      const allowed = () => sessions.valid(res.locals.session);
      const changed =
        name === "owner"
          ? await owner.set(next, allowed)
          : await users.setPassword(name, next, allowed);
      if (!changed)
        return res
          .status(401)
          .json({ error: "You were signed out. Sign in and try again." });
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
