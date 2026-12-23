// The book for the reading page, for readers with a link or an account.
import type { Express } from "express";
import { bookOf, type Book } from "../../shared/reading.ts";
import { guestMark } from "../../shared/comments.ts";
import { commenterProject } from "../../shared/reader.ts";
import { can } from "../access.ts";
import { extend } from "../answers.ts";
import type { Services } from "../app.ts";
import { changesText } from "./changes.ts";

export function readingRoutes(app: Express, tools: Services) {
  const { access, links, view } = tools;
  app.get("/api/reading", (req, res) => {
    const { book, session, user } = res.locals;
    const changes = changesText(
      tools,
      { book, user },
      "book",
      // Writers see here what their readers see, not their suggestions.
      (project): Book =>
        bookOf(
          project,
          can(user.role, "desk")
            ? commenterProject(project)
            : view(user, project),
        ),
      Number(req.query.from),
    )!;
    const { guest } = user;
    res.type("json").send(
      extend(changes, {
        user: {
          name: guest ? user.name.slice(0, -guestMark.length) : user.name,
          may: access.told(user, book).may,
        },
        ...(guest ? { expires: links.expires(session) } : {}),
      }),
    );
  });
}
