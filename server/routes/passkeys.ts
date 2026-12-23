// Signing in with a passkey, and the passkeys of one's own account.
import type { Express, Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { auditFailure } from "../housekeeping.ts";
import { log } from "../log.ts";
import { audit } from "../migrate.ts";
import { labelOf, PasskeyError } from "../passkeys.ts";
import { rightPassword, welcome } from "./session.ts";
import { answer } from "../../shared/message.ts";

const off = "The workspace owner has not turned on passkeys.";
/** Answers with the reason when a passkey was refused. */
async function attempt(res: Response, status: number, run: () => unknown) {
  try {
    await run();
  } catch (error) {
    if (!(error instanceof PasskeyError)) throw error;
    if (!res.headersSent) res.status(status).json(answer(error));
  }
}

/** Before a session exists. */
export function passkeyLogin(app: Express, tools: Services) {
  const { db, features, passkeys, users } = tools;
  // Tells the sign-in page whether to offer it, and for which host name.
  app.get("/api/login/passkey", (req, res) => {
    const site = passkeys.site(req);
    res.json(
      features.on("passkeys") && "id" in site && passkeys.ready(site.id)
        ? { site: site.id }
        : {},
    );
  });
  app.post(
    "/api/login/passkey/options",
    rateLimit({ windowMs: 60000, limit: 30 }),
    json("4kb"),
    async (req, res) => {
      if (!features.on("passkeys"))
        return void res.status(403).json({ error: off });
      await attempt(res, 400, async () => res.json(await passkeys.ask(req)));
    },
  );
  app.post(
    "/api/login/passkey",
    rateLimit({ windowMs: 60000, limit: 12, skipSuccessfulRequests: true }),
    json("32kb"),
    async (req, res) => {
      if (!features.on("passkeys"))
        return void res.status(403).json({ error: off });
      await attempt(res, 403, async () => {
        const { name, label } = await passkeys
          .verify(req.body, "alone", "")
          .catch((error) => {
            log("warn", "Sign-in failed", {
              requestId: res.locals.requestId,
              ip: req.ip,
              reason: "Passkey refused",
            });
            auditFailure(db, "unknown", "Passkey refused", req.ip);
            throw error;
          });
        // Removing an account removes its passkeys, so this one still exists.
        const user = users.find(name);
        if (!user) throw new PasskeyError("This account no longer exists.");
        welcome(tools, req, res, user, user.role + " · passkey " + label);
        res.json({ ok: true });
      });
    },
  );
}

/** Behind a session, for the account that is signed in. */
export function passkeyRoutes(app: Express, tools: Services) {
  const { db, factors, features, passkeys, sessions } = tools;
  const few = rateLimit({ windowMs: 60000, limit: 20 });
  const onlySecond = (name: string) => factors.row(name)?.secret === null;
  app.get("/api/passkeys", (req, res) => {
    const { name } = res.locals.user,
      site = passkeys.site(req);
    res.json({
      on: features.on("passkeys"),
      ...("id" in site
        ? { site: site.id }
        : { problem: site.problem, message: site.message }),
      keys: passkeys.list(name),
      /** Two-step sign-in depends on them. */
      needed: onlySecond(name),
    });
  });
  app.post("/api/passkeys/options", few, json("4kb"), async (req, res) => {
    const { name } = res.locals.user;
    if (!features.on("passkeys"))
      return void res.status(403).json({ error: off });
    if (!(await rightPassword(tools, name, req.body.password)))
      return void res.status(403).json({ error: "Check your password." });
    await attempt(res, 400, async () =>
      res.json(await passkeys.begin(name, res.locals.session, req)),
    );
  });
  app.post("/api/passkeys", few, json("100kb"), async (req, res) => {
    const { name } = res.locals.user,
      { session } = res.locals;
    if (!features.on("passkeys"))
      return void res.status(403).json({ error: off });
    await attempt(res, 400, async () => {
      const label = labelOf(req.body.label);
      const id = await passkeys.finish(name, session, req.body.passkey, label);
      // The session may have ended while the device was asked.
      if (!sessions.valid(session)) {
        passkeys.remove(name, id);
        return res.sendStatus(401);
      }
      const added = passkeys.list(name).find((x) => x.id === id)!;
      audit(db, "*", name, "Passkey", "Added " + added.label);
      res.json(added);
    });
  });
  // For the second step inside the app, such as turning it off.
  app.post("/api/passkeys/check", few, json("4kb"), async (req, res) => {
    const options = await passkeys.askSecond(res.locals.user.name, req);
    if (options) res.json(options);
    else
      res
        .status(400)
        .json({ error: "You have no passkey for this address yet." });
  });
  // The id of a passkey can be too long for an address.
  app.patch("/api/passkeys", json("4kb"), (req, res) => {
    const label = labelOf(req.body.label);
    if (!label) return void res.status(400).json({ error: "Enter a name." });
    if (passkeys.rename(res.locals.user.name, String(req.body.id), label))
      res.json({ label });
    else res.status(404).json({ error: "This passkey was already removed." });
  });
  app.delete("/api/passkeys", json("4kb"), (req, res) => {
    const { name } = res.locals.user;
    if (onlySecond(name) && passkeys.count(name) < 2)
      return void res.status(409).json({
        error:
          "Two-step sign-in uses this passkey. Turn it off first, or add another passkey.",
      });
    const label = passkeys.remove(name, String(req.body.id));
    if (label === undefined)
      return void res
        .status(404)
        .json({ error: "This passkey was already removed." });
    audit(db, "*", name, "Passkey", "Removed " + label);
    res.json({ ok: true });
  });
}
