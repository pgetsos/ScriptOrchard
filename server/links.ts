// Links for readers without an account. A link opens one project, or some of
// its chapters, and gives each browser that opens it a session of its own.
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Guest, User } from "./access.ts";
import { hash } from "./accounts.ts";
import { guestMark } from "../shared/comments.ts";
import { fingerprint, isToken, newId, newToken } from "./linkTokens.ts";
import { spare } from "./spare.ts";

const DAY = 86400000;
/** How long a link works, in days. */
export const linkDays = { usual: 30, most: 365 };
/** Links that ended stay in the list and explain themselves for a while. */
const remembered = 90 * DAY;
const useInterval = 5 * 60000;
/** Browsers that one link remembers. */
export const visitors = 500;
export const linksPerProject = 200;

export type LinkRole = Guest["role"];
export type LinkState = "open" | "expired" | "revoked";
export type NewLink = {
  book: string;
  creator: string;
  /** Empty when readers give their own name. */
  name: string;
  role: LinkRole;
  chapters?: string[];
  days: number;
  passcode?: string;
};
type Link = {
  id: string;
  book: string;
  name: string;
  role: LinkRole;
  chapters: string | null;
  salt: string | null;
  digest: Uint8Array | null;
  creator: string;
  created: number;
  expires: number;
  revoked: number | null;
  used: number | null;
};

export function links(db: DatabaseSync) {
  // A co-owner who loses the project takes no way in along: their links end.
  db.exec(`
CREATE TABLE IF NOT EXISTS reader_links(id TEXT PRIMARY KEY,book TEXT NOT NULL,token TEXT NOT NULL UNIQUE,name TEXT NOT NULL,role TEXT NOT NULL,chapters TEXT,salt TEXT,digest BLOB,creator TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,revoked INTEGER,used INTEGER);
CREATE INDEX IF NOT EXISTS reader_links_book ON reader_links(book);
CREATE TABLE IF NOT EXISTS reader_visits(session TEXT PRIMARY KEY,link TEXT NOT NULL,person TEXT NOT NULL,name TEXT NOT NULL,created INTEGER NOT NULL,used INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS reader_visits_link ON reader_visits(link);
CREATE TRIGGER IF NOT EXISTS links_book AFTER DELETE ON books BEGIN DELETE FROM reader_links WHERE book=old.id; END;
CREATE TRIGGER IF NOT EXISTS links_visits AFTER DELETE ON reader_links BEGIN DELETE FROM reader_visits WHERE link=old.id; END;
CREATE TRIGGER IF NOT EXISTS links_writer AFTER DELETE ON writers BEGIN
  UPDATE reader_links SET revoked=unixepoch()*1000 WHERE creator=old.name AND revoked IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS links_access AFTER INSERT ON project_access WHEN new.role<>'co-owner' BEGIN
  UPDATE reader_links SET revoked=unixepoch()*1000 WHERE creator=new.name AND book=new.book AND revoked IS NULL;
END;
`);
  const stateOf = (
    link: Pick<Link, "expires" | "revoked">,
    now = Date.now(),
  ): LinkState =>
    link.revoked ? "revoked" : link.expires <= now ? "expired" : "open";
  const visit = (session: string) =>
    db
      .prepare(
        `SELECT l.*,v.person,v.name AS visitor,v.used AS seen FROM reader_visits v
         JOIN reader_links l ON l.id=v.link WHERE v.session=?`,
      )
      .get(session) as
      (Link & { person: string; visitor: string; seen: number }) | undefined;
  const purge = (now = Date.now()) =>
    db
      .prepare("DELETE FROM reader_links WHERE coalesce(revoked,expires)<?")
      .run(now - remembered);

  return {
    purge,
    stateOf,
    count: (book: string, now = Date.now()) =>
      Number(
        db
          .prepare(
            "SELECT count(*) AS n FROM reader_links WHERE book=? AND revoked IS NULL AND expires>?",
          )
          .get(book, now)!.n,
      ),
    /**
     * Makes a link. The token is in the answer and nowhere else. Asks whether
     * it is still `allowed` right before.
     */
    async create(link: NewLink, allowed = () => true, now = Date.now()) {
      const { book, creator, name, role, chapters, days, passcode } = link;
      const id = newId(),
        token = newToken();
      const salt = passcode ? randomBytes(16).toString("hex") : null;
      const digest = passcode ? await hash(passcode, salt!) : null;
      // Its maker may have lost the project meanwhile.
      if (!allowed()) return;
      db.prepare(
        "INSERT INTO reader_links VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL,NULL)",
      ).run(
        id,
        book,
        fingerprint(token),
        name,
        role,
        chapters ? JSON.stringify(chapters) : null,
        salt,
        digest,
        creator,
        now,
        now + days * DAY,
      );
      return { id, token };
    },
    /** The links of a project, the newest first. */
    list(book: string, now = Date.now()) {
      spare(db, "reader links", () => purge(now));
      const people = db.prepare(
        "SELECT name,used FROM reader_visits WHERE link=? ORDER BY used DESC LIMIT 50",
      );
      return (
        db
          .prepare(
            "SELECT * FROM reader_links WHERE book=? ORDER BY created DESC,id",
          )
          .all(book) as Link[]
      ).map((link) => ({
        id: link.id,
        name: link.name,
        role: link.role,
        chapters: link.chapters
          ? (JSON.parse(link.chapters) as string[])
          : null,
        passcode: !!link.salt,
        creator: link.creator,
        created: link.created,
        expires: link.expires,
        used: link.used,
        state: stateOf(link, now),
        visitors: people
          .all(link.id)
          .map((x) => ({ name: String(x.name), used: Number(x.used) })),
      }));
    },
    /** Ends a link. Streams and requests of its readers stop at once. */
    revoke(book: string, id: string, now = Date.now()) {
      const link = db
        .prepare("SELECT * FROM reader_links WHERE book=? AND id=?")
        .get(book, id) as Link | undefined;
      if (link && !link.revoked)
        db.prepare("UPDATE reader_links SET revoked=? WHERE id=?").run(now, id);
      return link;
    },
    byToken: (token: unknown) =>
      isToken(token)
        ? (db
            .prepare("SELECT * FROM reader_links WHERE token=?")
            .get(fingerprint(token)) as Link | undefined)
        : undefined,
    async unlocks({ salt, digest }: Link, passcode: string) {
      if (!salt || !digest) return true;
      return timingSafeEqual(digest, await hash(passcode, salt));
    },
    /**
     * Starts a session for a browser that opened a link. Nothing when the link
     * has all the readers it can have: nobody who reads loses their place.
     */
    enter(link: Link, name: string, now = Date.now()) {
      const count = () =>
        Number(
          db
            .prepare("SELECT count(*) AS n FROM reader_visits WHERE link=?")
            .get(link.id)!.n,
        );
      if (count() >= visitors) {
        // Except those who never came back, or not for a long time.
        db.prepare(
          "DELETE FROM reader_visits WHERE link=? AND (used<? OR (used=created AND created<?))",
        ).run(link.id, now - 60 * DAY, now - DAY);
        if (count() >= visitors) return;
      }
      const secret = newToken();
      db.prepare("INSERT INTO reader_visits VALUES(?,?,?,?,?,?)").run(
        fingerprint(secret),
        link.id,
        // Somebody the link names is one person on every device.
        "link:" + link.id + (link.name ? "" : ":" + newId()),
        link.name || name,
        now,
        now,
      );
      db.prepare("UPDATE reader_links SET used=? WHERE id=?").run(now, link.id);
      return secret;
    },
    /** Who a request comes from, by the cookie for a link. */
    find(id: string, secret: string | undefined, now = Date.now()) {
      const session = isToken(secret) ? fingerprint(secret) : "";
      const row = session ? visit(session) : undefined;
      if (!row || row.id !== id) return;
      const state = stateOf(row, now);
      if (state !== "open") return { state };
      if (row.seen < now - useInterval)
        spare(db, "reader links", () => {
          db.prepare("UPDATE reader_visits SET used=? WHERE session=?").run(
            now,
            session,
          );
          db.prepare("UPDATE reader_links SET used=? WHERE id=?").run(now, id);
        });
      const user: User = {
        name: row.visitor + guestMark,
        role: row.role,
        guest: {
          link: id,
          person: row.person,
          book: row.book,
          role: row.role,
          ...(row.chapters ? { chapters: JSON.parse(row.chapters) } : {}),
        },
      };
      return { state, user, session };
    },
    /** The role behind a session now, for streams that are open. */
    role(session: string): LinkRole | "none" {
      const row = visit(session);
      return row && stateOf(row) === "open" ? row.role : "none";
    },
    expires: (session: string) => visit(session)?.expires,
    /** Forgets this browser. */
    leave: (session: string) =>
      void db.prepare("DELETE FROM reader_visits WHERE session=?").run(session),
  };
}
