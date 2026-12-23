// Making and removing access tokens, for people with a session.
import type { Express } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { can, scopes } from "../access.ts";
import type { Services } from "../app.ts";
import { json } from "../body.ts";
import { audit } from "../migrate.ts";
import { projectSummary } from "../projects.ts";
import { longest } from "../tokens.ts";
import { rightPassword } from "./session.ts";
import { answer } from "../../shared/message.ts";

const wanted = z.object({
  label: z.string().trim().min(1).max(60),
  book: z.string().max(100),
  scopes: z.array(z.enum(scopes)).min(1).max(scopes.length),
  days: z.number().int().min(1).max(longest),
});

export function tokenRoutes(app: Express, tools: Services) {
  const { access, db, features, store, tokens } = tools;
  const title = (book: string) =>
    store.universe(book) ? projectSummary(store, book).title : book;
  const named = <T extends { book: string }>(list: T[]) =>
    list.map((x) => ({ ...x, project: title(x.book) }));
  // What counts is the role in each project, not the one of the account.
  app.get("/api/tokens", (_req, res) => {
    const { user } = res.locals;
    res.json({
      on: features.on("tokens"),
      tokens: named(tokens.list(user.name)),
      projects: store
        .books()
        .filter(({ id }) => {
          const role = access.role(user, id);
          return role !== "none" && can(role, "program");
        })
        .map(({ id }) => ({ id, title: title(id) })),
      // The owner answers for everything that can reach the workspace.
      ...(can(user.role, "manage")
        ? {
            others: named(tokens.all().filter((x) => x.name !== user.name)),
          }
        : {}),
    });
  });
  app.post(
    "/api/tokens",
    rateLimit({ windowMs: 60000, limit: 10 }),
    json("4kb"),
    async (req, res) => {
      const { name } = res.locals.user;
      if (!features.on("tokens"))
        return res.status(403).json({
          error: "The workspace owner has not turned on access tokens.",
        });
      const input = wanted.safeParse(req.body);
      if (!input.success)
        return res.status(400).json({
          error:
            "Give the token a name, a project, at least one permission and an end within a year.",
        });
      if (!(await rightPassword(tools, name, req.body.password)))
        return res.status(403).json({ error: "Check your password." });
      let made;
      try {
        made = tokens.create(name, input.data);
      } catch (error) {
        return res.status(400).json(answer(error));
      }
      const { label, book, scopes, days } = input.data;
      audit(
        db,
        "*",
        name,
        "Access token",
        `Created ${label} · ${title(book)} · ${scopes.join(", ")} · ${days} days`,
      );
      res.set("Cache-Control", "no-store").json(made);
    },
  );
  app.delete("/api/tokens", json("4kb"), (req, res) => {
    const { user } = res.locals;
    const gone = tokens.remove(
      String(req.body.id),
      can(user.role, "manage") ? undefined : user.name,
    );
    if (!gone)
      return res.status(404).json({ error: "This token was removed before." });
    audit(
      db,
      "*",
      user.name,
      "Access token",
      `Removed ${gone.label}` +
        (gone.name === user.name ? "" : " of " + gone.name),
    );
    res.json({ ok: true });
  });
}
