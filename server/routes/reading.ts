// The book for the reading page, for readers with a link or an account.
import type { Express } from "express";
import { bookOf, type Book } from "../../shared/reading.ts";
import { guestMark } from "../../shared/comments.ts";
import { commenterProject } from "../../shared/reader.ts";
import { can } from "../access.ts";
import type { Services } from "../app.ts";
import { changesSince } from "./changes.ts";

export function readingRoutes(
  app: Express,
  { access, links, store, view }: Services,
) {
  app.get("/api/reading", (req, res) => {
    const { book, session, user } = res.locals;
    const changes = changesSince(
      store,
      book,
      Number(req.query.from),
      // Writers see here what their readers see, not their suggestions.
      (project): Book =>
        bookOf(
          project,
          can(user.role, "desk")
            ? commenterProject(project)
            : view(user, project),
        ),
    )!;
    const { guest } = user;
    res.json({
      ...changes,
      user: {
        name: guest ? user.name.slice(0, -guestMark.length) : user.name,
        may: access.told(user, book).may,
      },
      ...(guest ? { expires: links.expires(session) } : {}),
    });
  });
}
