// Change notices and presence for the open project.
import type { Express } from "express";
import type { Services } from "../app.ts";
import { presence } from "../live.ts";

export function liveRoutes(app: Express, tools: Services) {
  const { access, live, sessions, store } = tools;
  const peers = presence();
  app.get("/api/changes", (_req, res) => {
    const { book, session, user } = res.locals;
    live.open(
      res,
      book,
      () => sessions.valid(session) && access.role(user, book) !== "none",
    );
  });
  app.get("/api/live", (req, res) => {
    const { book, user } = res.locals,
      client = String(req.query.client || "").slice(0, 40);
    if (client)
      peers.seen(client, {
        scene: String(req.query.scene || "").slice(0, 100),
        from: Number(req.query.from) || 0,
        to: Number(req.query.to) || 0,
        name:
          user.role === "owner"
            ? String(req.query.name || "Writer").slice(0, 30)
            : user.name,
        book,
      });
    const rev = store.latest(book);
    res.json({
      ...peers.others(book, client),
      rev,
      ...(rev > Number(req.query.rev) ? store.load(rev, book) : {}),
    });
  });
}
