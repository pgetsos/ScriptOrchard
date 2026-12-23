// Reading and writing comments, for everybody who may take part in them.
import type { Express } from "express";
import type { Services } from "../app.ts";
import { json } from "../body.ts";

export function commentRoutes(app: Express, tools: Services) {
  const { comments, live, store, view } = tools;
  app.get("/api/comments", (_req, res) =>
    res.json(comments.about(res.locals.user, res.locals.book)),
  );
  app.post("/api/comments", json("32kb"), (req, res) => {
    const { book, user } = res.locals;
    const before = store.latest(book);
    const result = comments.perform(user, book, req.body);
    if ("error" in result) {
      const { status, ...why } = result;
      return res.status(status).json(why);
    }
    if (result.rev !== before) live.changed(book);
    res.json({
      ...result,
      ...comments.about(user, book),
      // As this person sees it now, unless nothing in it changed. The reading
      // page fetches the difference itself.
      ...(result.rev === before || user.guest || req.body.brief
        ? {}
        : { project: view(user, store.head(book)!.project) }),
    });
  });
}
