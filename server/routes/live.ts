// Change notices and presence for the open project.
import type { Express, RequestHandler } from "express";
import { can } from "../access.ts";
import type { Services } from "../app.ts";
import { presence } from "../live.ts";

/**
 * After a request that signs people out or changes what they may do, their
 * open streams end at once.
 */
export function endLostStreams({ live }: Services): RequestHandler {
  const paths = /^\/(?:accounts|sessions|password|logout|factor)(?:\/|$)/;
  return (req, res, next) => {
    if (req.method !== "GET" && paths.test(req.path))
      res.once("finish", () => live.recheck());
    next();
  };
}

export function liveRoutes(app: Express, tools: Services) {
  const { access, live, sessions, store, view } = tools;
  const peers = presence();
  app.get("/api/changes", (_req, res) => {
    const { book, session, user } = res.locals;
    const opened = live.open(res, {
      book,
      session,
      name: user.name,
      role: () => (sessions.valid(session) ? access.role(user, book) : "none"),
    });
    if (!opened)
      res.status(429).set("Retry-After", "30").json({
        error:
          "Too many tabs of this workspace are open. Close some of them and reload.",
      });
  });
  app.get("/api/live", (req, res) => {
    const { book, session, user } = res.locals,
      tab = String(req.query.client || "").slice(0, 40);
    // Readers have the text from before tracked changes, so places in it don't
    // match those of the writers, and where writers work isn't theirs to see.
    const desk = can(user.role, "desk");
    if (tab)
      peers.seen(session, tab, {
        scene: desk ? String(req.query.scene || "").slice(0, 100) : "",
        from: Number(req.query.from) || 0,
        to: Number(req.query.to) || 0,
        name:
          user.role === "owner"
            ? String(req.query.name || "Writer").slice(0, 30)
            : user.name,
        book,
      });
    const { rev, project } = store.head(book)!;
    const { names, cursors } = peers.others(book, session, tab);
    res.json({
      names,
      cursors: desk ? cursors : [],
      rev,
      role: user.role,
      ...(rev > Number(req.query.rev)
        ? { project: view(user.role, project) }
        : {}),
    });
  });
}
