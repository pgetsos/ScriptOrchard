// Reader links: making and ending them, and coming in with one.
import type { Express, Request, Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { z } from "zod";
import { refusals } from "../access.ts";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { clearLink, readLink, setLink } from "../cookies.ts";
import { linkDays, linksPerProject, type LinkState } from "../links.ts";
import { counter } from "../limits.ts";
import { log } from "../log.ts";
import { audit } from "../migrate.ts";
import { plainName } from "../linkTokens.ts";
import { refusal } from "../../shared/message.ts";

// i18n
export const ended: Record<Exclude<LinkState, "open"> | "unknown", string> = {
  expired: "This link has expired. Ask the person who sent it for a new one.",
  revoked:
    "This link no longer works, because its sender ended it. Ask them for a new one.",
  unknown:
    "This link does not work. Check that you copied all of it, or ask for a new one.",
};
export function refuseLink(res: Response, state: keyof typeof ended) {
  res.status(401).json({ error: ended[state], state });
}
const wanted = z.object({
  name: z.string().max(500).default(""),
  role: z.enum(["viewer", "commenter"]),
  days: z.number().int().min(1).max(linkDays.most).default(linkDays.usual),
  passcode: z.string().min(6).max(64).optional(),
  chapters: z.array(z.string().min(1).max(100)).min(1).max(2000).optional(),
});

/** Tells people behind one address apart from others, in IPv6 as well. */
const addressOf = (req: Request) => ipKeyGenerator(req.ip ?? "");
const hour = 3600000;
const refuseReader = (res: Response, error: string) =>
  res.status(429).set("Retry-After", "600").json({ error });

/** Coming in with a link. This comes before anybody is signed in. */
export function linkEntry(app: Express, { guesses, links }: Services) {
  // New readers of a link. Whoever was here before comes in without this.
  const arrivals = [
    counter({ windowMs: hour, limit: 60 }),
    counter({ windowMs: hour, limit: 300 }),
  ];
  // Wrong passcodes from everywhere together, far above honest mistakes.
  const mistakes = counter({ windowMs: hour, limit: 5000 });
  app.post(
    "/api/link",
    rateLimit({ windowMs: 60000, limit: 20, skipSuccessfulRequests: true }),
    json("2kb"),
    async (req, res) => {
      const { token, passcode } = req.body;
      const link = links.byToken(token);
      if (!link) return refuseLink(res, "unknown");
      const state = links.stateOf(link);
      if (state !== "open") return refuseLink(res, state);
      const { id } = link;
      // This browser was here before.
      if (links.find(id, readLink(req, id))?.state === "open")
        return res.json({ link: id });
      const name = link.name || plainName(req.body.name);
      const missing = {
        name: !name,
        passcode: !!link.salt && (typeof passcode !== "string" || !passcode),
      };
      if (missing.name || missing.passcode)
        return res.json({
          needs: { name: !link.name, passcode: !!link.salt },
        });
      if (link.salt) {
        // Someone who tries passcodes only slows down their own address.
        const right =
          mistakes.has(id) && (await guesses.turn(id + " " + addressOf(req)));
        if (!right)
          return res
            .status(429)
            .set("Retry-After", "60")
            .json({ error: "Too many attempts. Wait a minute and try again." });
        if (!(await links.unlocks(link, String(passcode).slice(0, 200)))) {
          mistakes.add(id);
          log("warn", "Reader link passcode refused", {
            requestId: res.locals.requestId,
            link: id,
            ip: req.ip,
          });
          return res.status(403).json({ error: "Check the passcode." });
        }
        right();
        // It may have been ended while the passcode was checked.
        const now = links.byToken(token);
        if (!now || links.stateOf(now) !== "open")
          return refuseLink(res, now ? "revoked" : "unknown");
      }
      const [here, everywhere] = arrivals,
        place = id + " " + addressOf(req);
      if (!here.has(place) || !everywhere.has(id))
        return refuseReader(
          res,
          "Many new readers came with this link in the last hour. Try again later.",
        );
      const secret = links.enter(link, name);
      if (!secret)
        return refuseReader(
          res,
          "This link has as many readers as it can have. Ask the person who sent it for another one.",
        );
      here.add(place);
      everywhere.add(id);
      setLink(req, res, id, secret, link.expires);
      res.json({ link: id });
    },
  );
}

/** Making and ending links, for people who look after a project. */
export function linkRoutes(
  app: Express,
  { access, db, links, sessions, store }: Services,
) {
  app.delete("/api/link", (req, res) => {
    const { guest } = res.locals.user;
    if (!guest)
      return res.status(400).json({ error: "You did not come with a link." });
    links.leave(res.locals.session);
    clearLink(req, res, guest.link);
    res.json({ ok: true });
  });
  app.get("/api/links", (_req, res) => res.json(links.list(res.locals.book)));
  app.post("/api/links", json("128kb"), async (req, res) => {
    const { book, user } = res.locals,
      asked = wanted.safeParse(req.body);
    if (!asked.success)
      return res.status(400).json({
        error: asked.error.issues.some((x) => x.path[0] === "passcode")
          ? "Use 6 to 64 characters for the passcode."
          : "Check the choices for this link and try again.",
      });
    const { role, days, passcode, chapters } = asked.data;
    const name = plainName(asked.data.name);
    if (asked.data.name.trim() && !name)
      return res
        .status(400)
        .json({ error: "Use letters or digits in the name." });
    const known = store
      .head(book)!
      .project.acts.flatMap((act) => act.chapters.map((c) => c.id));
    if (chapters?.some((id) => !known.includes(id)))
      return res.status(409).json({
        error: "One of these chapters is gone. Choose the chapters again.",
      });
    if (links.count(book) >= linksPerProject)
      return res
        .status(409)
        .json(
          refusal(
            "This project has {n} links that work, which is the most it can have. End some of them first.",
            { n: linksPerProject },
          ),
        );
    const made = await links.create(
      {
        book,
        creator: user.name,
        name,
        role,
        days,
        passcode,
        chapters: chapters && [...new Set(chapters)],
      },
      () =>
        sessions.valid(res.locals.session) && access.may(user, book, "people"),
    );
    if (!made) return res.status(403).json({ error: refusals.people });
    audit(db, book, user.name, "Reader link", about({ name, role }) + "made");
    res.json(made);
  });
  app.delete("/api/links/:id", (req, res) => {
    const { book, user } = res.locals;
    const link = links.revoke(book, req.params.id);
    if (!link)
      return res.status(404).json({ error: "This link is already gone." });
    if (!link.revoked)
      audit(db, book, user.name, "Reader link", about(link) + "ended");
    res.json(links.list(book));
  });
}
const about = ({ name, role }: { name: string; role: string }) =>
  (name || "Readers give their name") + " · " + role + " · ";
