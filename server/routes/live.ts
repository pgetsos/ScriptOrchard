// Change notices and presence for the open project.
import type { Express, RequestHandler } from "express";
import { can } from "../access.ts";
import type { Services } from "../app.ts";
import { presence } from "../live.ts";

/**
 * Any change may sign somebody out or take away their access, so afterwards
 * the streams of people without access end at once. Writing changes nothing
 * about that, and its requests are the frequent ones.
 */
export function endLostStreams({ live }: Services): RequestHandler {
  const writing =
    /^\/(?:project|room|media|comments|proof|chat|prompt|recall|passages|preview)(?:\/|$)/;
  return (req, res, next) => {
    if (req.method !== "GET" && !writing.test(req.path))
      res.once("finish", () => live.recheck());
    next();
  };
}

export function liveRoutes(app: Express, tools: Services) {
  const { access, links, live, sessions, store, view } = tools;
  const peers = presence();
  app.get("/api/changes", (_req, res) => {
    const { book, session, user } = res.locals;
    const opened = live.open(res, {
      book,
      session,
      name: user.guest?.person ?? user.name,
      role: () =>
        user.guest
          ? links.role(session)
          : sessions.valid(session)
            ? access.role(user, book)
            : "none",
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
    const { names, cursors } = peers.others(book, session, tab),
      { role, access: now } = access.told(user, book);
    res.json({
      names,
      cursors: desk ? cursors : [],
      rev,
      role,
      access: now,
      ...(rev > Number(req.query.rev) ? { project: view(user, project) } : {}),
    });
  });
}
