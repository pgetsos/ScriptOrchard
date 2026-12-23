// Comments and replies. They have a way of their own into the project, so
// people who may not write can use it, and nobody's comment is lost to a save
// that runs at the same time: each change goes into the newest version.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { mapScenes } from "../shared/clean.ts";
import {
  longestComment,
  longestQuote,
  type About,
  type CommentAction,
  type Note,
  type Reply,
} from "../shared/comments.ts";
import { outline, type Project, type Scene } from "../shared/model.ts";
import { accepted, finder } from "../shared/reader.ts";
import { refusal, type Message, type Values } from "../shared/message.ts";
import { can, type User } from "./access.ts";
import { transaction } from "./migrate.ts";
import type { openStore } from "./storage.ts";

const key = z.string().min(1).max(100);
const body = z.string().trim().min(1).max(longestComment);
const request = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    scene: key,
    body,
    quote: z.string().max(longestQuote).default(""),
    from: z.number().int().min(0).max(1e9).default(0),
  }),
  z.object({ action: z.literal("reply"), id: key, body }),
  z.object({
    action: z.literal("edit"),
    id: key,
    reply: key.optional(),
    body,
  }),
  z.object({ action: z.literal("delete"), id: key, reply: key.optional() }),
  z.object({ action: z.literal("resolve"), id: key, resolved: z.boolean() }),
  z.object({
    action: z.literal("seen"),
    seen: z
      .record(key, z.string().regex(/^\d{4}-\d\d-\d\dT[\d:]{8}\.\d{3}Z$/))
      .refine((x) => Object.keys(x).length <= 500),
  }),
]) satisfies z.ZodType<CommentAction>;
/** Sent along with an action. */
const envelope = z.object({
  /** Chosen by the browser, so sending something twice adds it once. */
  key: z.uuid().optional(),
  /** The name the owner writes under. Everybody else's is known here. */
  name: z.string().max(200).optional(),
});

/** Most comments and replies one reader, or all readers of a link, may leave. */
const each = 1000,
  repliesPerNote = 500;
/** Most comments of one scene: those still open, and with the resolved ones. */
const openPerScene = 2000,
  notesPerScene = 10_000;

type Failure = { status: number; error: string } & Partial<Message>;
const failure = (status: number, error: string, values?: Values): Failure => ({
  status,
  ...(values ? refusal(error, values) : { error }),
});
const gone = failure(
  404,
  "This comment is no longer here. Somebody may have resolved or deleted it.",
);

/** Who somebody is, apart from the name they are shown with. */
export const personOf = (user: User) =>
  user.guest ? user.guest.person : "account:" + user.name;

export function comments(
  store: ReturnType<typeof openStore>,
  view: (user: User, project: Project) => Project,
) {
  const { db } = store;
  // Names can be chosen and shared, so who may change a comment is kept apart
  // from the name on it. Comments without a row are from an earlier release or
  // from a file, and belong to the account of that name.
  db.exec(`
CREATE TABLE IF NOT EXISTS comment_authors(book TEXT NOT NULL,id TEXT NOT NULL,person TEXT NOT NULL,PRIMARY KEY(book,id));
CREATE TABLE IF NOT EXISTS comment_seen(book TEXT NOT NULL,person TEXT NOT NULL,id TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(book,person,id));
CREATE TRIGGER IF NOT EXISTS comments_book AFTER DELETE ON books BEGIN
  DELETE FROM comment_authors WHERE book=old.id;
  DELETE FROM comment_seen WHERE book=old.id;
END;
CREATE TRIGGER IF NOT EXISTS comments_writer AFTER DELETE ON writers BEGIN
  UPDATE comment_authors SET person='' WHERE person='account:'||old.name;
  DELETE FROM comment_seen WHERE person='account:'||old.name;
END;
`);
  const sign = db.prepare(
      "INSERT OR REPLACE INTO comment_authors VALUES(?,?,?)",
    ),
    unsign = db.prepare("DELETE FROM comment_authors WHERE book=? AND id=?"),
    look = db.prepare(
      "INSERT INTO comment_seen VALUES(?,?,?,?) ON CONFLICT(book,person,id) DO UPDATE SET at=max(at,excluded.at)",
    );
  /** Tells whether somebody wrote something with this id and author. */
  function owns(user: User, book: string) {
    const known = new Map(
      db
        .prepare("SELECT id,person FROM comment_authors WHERE book=?")
        .all(book)
        .map((row) => [String(row.id), String(row.person)]),
    );
    const me = personOf(user),
      owner = !user.guest && can(user.role, "manage");
    let names: Set<string> | undefined;
    return ({ id, author }: { id: string; author: string }) => {
      const person = known.get(id);
      if (person !== undefined) return person === me;
      if (user.guest) return false;
      if (!owner) return author === user.name;
      // The owner writes under any name. What isn't somebody else's is theirs.
      names ??= new Set(
        db
          .prepare("SELECT name FROM writers")
          .all()
          .map((row) => String(row.name)),
      );
      return !names.has(author) && !author.endsWith(")");
    };
  }
  /** When somebody last saw each comment. */
  const seenBy = (person: string, book: string) =>
    new Map(
      db
        .prepare("SELECT id,at FROM comment_seen WHERE book=? AND person=?")
        .all(book, person)
        .map((row) => [String(row.id), String(row.at)]),
    );
  function about(user: User, book: string): About {
    const project = view(user, store.head(book)!.project),
      own = owns(user, book);
    const mine: string[] = [],
      here = new Set<string>();
    for (const { scene } of outline(project))
      for (const note of scene.comments ?? []) {
        here.add(note.id);
        for (const x of [note, ...(note.replies ?? [])])
          if (own(x)) mine.push(x.id);
      }
    const seen = [...seenBy(personOf(user), book)];
    return {
      mine,
      seen: Object.fromEntries(seen.filter(([id]) => here.has(id))),
    };
  }

  /** Does what somebody asked for, or says why not. */
  function perform(
    user: User,
    book: string,
    input: unknown,
    now = new Date(),
  ): { rev: number; id?: string } | Failure {
    const extra = envelope.safeParse(input),
      parsed = request.safeParse(input);
    if (!parsed.success || !extra.success) {
      const text = (input as { body?: unknown } | undefined)?.body,
        length = typeof text === "string" ? text.trim().length : -1;
      if (length > longestComment)
        return failure(400, "A comment can have up to {n} characters.", {
          n: longestComment,
        });
      return failure(
        400,
        !length
          ? "Write a comment first."
          : "This comment could not be read. Reload the page and try again.",
      );
    }
    const ask = parsed.data;
    const { rev, project } = store.head(book)!;
    // Only what this person can see can be answered or changed.
    const visible = outline(view(user, project)).map((row) => row.scene);
    const at = now.toISOString(),
      me = personOf(user);
    if (ask.action === "seen") {
      const before = seenBy(me, book),
        news: [string, string][] = [];
      for (const scene of visible)
        for (const { id } of scene.comments ?? []) {
          if (!Object.hasOwn(ask.seen, id)) continue;
          const seen = ask.seen[id] < at ? ask.seen[id] : at;
          if (seen > (before.get(id) ?? "")) news.push([id, seen]);
        }
      // All at once, as every write of its own waits for the disk.
      if (news.length)
        transaction(db, () => {
          for (const [id, seen] of news) look.run(book, me, id, seen);
        });
      return { rev };
    }

    const own = owns(user, book),
      writes = can(user.role, "write"),
      leads = can(user.role, "lead");
    const author =
      !user.guest && can(user.role, "manage")
        ? extra.data.name?.replace(/\s+/g, " ").trim().slice(0, 30) || "Writer"
        : user.name;
    function save(scene: string, change: (notes: Note[]) => Note[]) {
      const next = mapScenes(project, (x) =>
        x.id === scene ? { ...x, comments: change(x.comments ?? []) } : x,
      );
      // Nothing waits between reading the newest version and this.
      const saved = store.save(rev, next, "Comment", book, user.name);
      if (!saved) throw Error("The project changed while a comment was saved");
      return saved;
    }
    /** Changes one comment and leaves the others alone. */
    const change = (scene: Scene, id: string, next: (note: Note) => Note) =>
      save(scene.id, (notes) => notes.map((x) => (x.id === id ? next(x) : x)));

    if (ask.action === "add" || ask.action === "reply") {
      // A lost answer is asked for again with the same key.
      const id = extra.data.key ?? randomUUID();
      for (const { scene } of outline(project))
        for (const note of scene.comments ?? [])
          for (const x of [note, ...(note.replies ?? [])])
            if (x.id === id)
              return own(x)
                ? { rev, id }
                : failure(409, "Send this comment again.");
      if (!writes) {
        const { n } = db
          .prepare(
            "SELECT count(*) AS n FROM comment_authors WHERE book=?1 AND (person=?2 OR person>=?2||':' AND person<?2||';')",
          )
          .get(book, user.guest ? "link:" + user.guest.link : me) as {
          n: number;
        };
        if (n >= each)
          return failure(
            429,
            "There are {n} comments from you, which is the most one reader can leave.",
            { n: each },
          );
      }
      if (ask.action === "add") {
        const scene = visible.find((x) => x.id === ask.scene);
        if (!scene)
          return failure(
            404,
            "This scene is no longer here. Copy your comment and reload the page.",
          );
        // Not from `visible`, where commenters see only the open ones.
        const all =
          outline(project).find((row) => row.scene.id === scene.id)!.scene
            .comments ?? [];
        if (all.filter((x) => !x.resolved).length >= openPerScene)
          return failure(
            409,
            "This scene has too many open comments. Resolve some of them first.",
          );
        if (all.length >= notesPerScene)
          return failure(
            409,
            "This scene has {n} comments, which is the most it can hold. The owner can delete resolved ones.",
            { n: notesPerScene },
          );
        // Writers can also quote what the reading page shows, which is the
        // text without open suggestions.
        if (!finder(scene)(ask.quote) && !finder(accepted(scene))(ask.quote))
          return failure(
            409,
            "The text you selected has changed. Select it again.",
          );
        sign.run(book, id, me);
        look.run(book, me, id, at);
        const note: Note = {
          id,
          quote: ask.quote.trim() ? ask.quote : "",
          body: ask.body,
          author,
          from: ask.from,
          resolved: false,
          at,
        };
        return { rev: save(scene.id, (notes) => [...notes, note]), id };
      }
      const scene = visible.find((x) =>
        x.comments?.some((note) => note.id === ask.id),
      );
      if (!scene) return gone;
      const note = scene.comments!.find((x) => x.id === ask.id)!;
      if ((note.replies?.length ?? 0) >= repliesPerNote)
        return failure(409, "This conversation is full. Start a new comment.");
      sign.run(book, id, me);
      look.run(book, me, ask.id, at);
      const reply: Reply = { id, author, at, body: ask.body };
      return {
        rev: change(scene, ask.id, (x) => ({
          ...x,
          replies: [...(x.replies ?? []), reply],
        })),
        id,
      };
    }

    const scene = visible.find((x) =>
      x.comments?.some((note) => note.id === ask.id),
    );
    if (!scene) return gone;
    const note = scene.comments!.find((x) => x.id === ask.id)!;
    if (ask.action === "resolve") {
      if (!writes && !own(note))
        return failure(403, "You can resolve the comments you wrote.");
      return {
        rev: change(scene, ask.id, (x) => ({ ...x, resolved: ask.resolved })),
      };
    }
    const target = ask.reply
      ? note.replies?.find((x) => x.id === ask.reply)
      : note;
    if (!target) return gone;
    if (ask.action === "edit") {
      if (!own(target))
        return failure(403, "You can change the comments you wrote.");
      const text = ask.body;
      return {
        rev: change(scene, ask.id, (x) =>
          ask.reply
            ? {
                ...x,
                replies: x.replies!.map((y) =>
                  y.id === ask.reply ? { ...y, body: text } : y,
                ),
              }
            : { ...x, body: text },
        ),
      };
    }
    if (!leads) {
      if (!own(target))
        return failure(403, "You can delete the comments you wrote.");
      if (!ask.reply && note.replies?.some((x) => !own(x)))
        return failure(
          409,
          "Others have answered this comment. Resolve it instead of deleting it.",
        );
    }
    const deleted = ask.reply
      ? change(scene, ask.id, (x) => ({
          ...x,
          replies: x.replies!.filter((y) => y.id !== ask.reply),
        }))
      : save(scene.id, (notes) => notes.filter((x) => x.id !== ask.id));
    for (const { id } of ask.reply ? [target] : [note, ...(note.replies ?? [])])
      unsign.run(book, id);
    return { rev: deleted };
  }
  return { about, perform };
}
