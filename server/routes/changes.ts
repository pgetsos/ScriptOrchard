// What changed in a project since a revision, for people who have it open.
import type { Express } from "express";
import type { Project } from "../../shared/model.ts";
import { diff, digest, type Op } from "../../shared/patch.ts";
import { can, type User } from "../access.ts";
import { extend } from "../answers.ts";
import type { Services } from "../app.ts";

/** What a person sees of a project. Someone who only reads gets less of it. */
export type View = (project: Project, user: User) => Project;
export type Changes<T = Project> =
  /** Apply `patch` to revision `from`. The result has the digest `sum`. */
  | { rev: number; from: number; patch: Op[]; sum: number }
  /** Replace what you have. */
  | { rev: number; project: T };

/**
 * The newest version of a project for someone who has revision `from`: the
 * difference when that is worth it, otherwise all of it. Both sides go through
 * `view` first, so a patch never holds more than its reader may see.
 */
export function changesSince<T extends object = Project>(
  store: Services["store"],
  book: string,
  from: number,
  view: (project: Project) => T = (project) => project as unknown as T,
): Changes<T> | undefined {
  const head = store.head(book);
  if (!head) return;
  const { rev } = head,
    project = view(head.project);
  const whole = { rev, project };
  // A number above the newest means an earlier database was put back.
  if (!Number.isSafeInteger(from) || from < 1 || from > rev) return whole;
  const before = from === rev ? head.project : store.version(book, from);
  if (!before) return whole;
  const patch = from === rev ? [] : diff(view(before), project);
  if (JSON.stringify(patch).length > head.size / 2) return whole;
  return { rev, from, patch, sum: digest(project) };
}

/**
 * The same as text, for `user`. `kind` tells apart what different pages get.
 * Without a revision it is the whole project.
 */
export function changesText<T extends object>(
  { answers, seenAs, store }: Services,
  { book, user }: { book: string; user: User },
  kind: string,
  view: (project: Project) => T,
  from = 0,
) {
  const head = store.head(book);
  if (!head) return;
  // Putting an old version together takes a while. Guests get the whole book
  // instead, which is ready.
  const known =
    from >= 1 && from <= head.rev && (!user.guest || store.atHand(book, from));
  const since = known ? from : 0;
  return answers(
    book,
    head.project,
    [kind, seenAs(user), since].join(" "),
    () => JSON.stringify(changesSince(store, book, since, view)),
  );
}

export function changeRoutes(app: Express, tools: Services, view?: View) {
  const { access } = tools;
  // /api/changes is the event stream that says when to ask here.
  app.get("/api/project/changes", (req, res) => {
    const { book, user } = res.locals;
    // Without a view for them, readers have to fetch what /api/project gives.
    if (!view && !can(user.role, "write"))
      return res.status(403).json({ error: "Reload the whole project." });
    const changes = changesText(
      tools,
      { book, user },
      "project",
      (project) => (view ? view(project, user) : project),
      Number(req.query.from),
    );
    // Readers get less. The page must not mix that with a writer's version.
    // It knows the role by the same name that /api/project gave it.
    if (changes)
      res
        .type("json")
        .send(extend(changes, { role: access.told(user, book).role }));
    else res.status(404).json({ error: "Project unavailable" });
  });
}
