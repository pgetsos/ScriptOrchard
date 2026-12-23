// Invitations for new people, or for somebody's account to join a project.
import type { DatabaseSync } from "node:sqlite";
import { givenRoles, isGiven, type GivenRole } from "./access.ts";
import { fingerprint, isToken, newId, newToken } from "./linkTokens.ts";
import { spare } from "./spare.ts";

const DAY = 86400000;
/** How long an invitation works. */
export const invitationDays = 7;
/** An invitation that was used or ended stays in the list for a while. */
const remembered = 30 * DAY;

export type InvitationState = "open" | "used" | "expired" | "withdrawn";
type Row = {
  id: string;
  /** Where it was sent. Empty for one that was only copied. */
  email: string;
  /** Who invites, as the invited person knows them. */
  sender: string;
  creator: string;
  created: number;
  expires: number;
  withdrawn: number | null;
  used: number | null;
  /** The account that came of it. */
  name: string | null;
};
export type Place = { book: string; role: GivenRole };
export type Invitation = Row & { state: InvitationState; places: Place[] };

/** The one of two roles that allows more. */
export const higher = (a: string, b: GivenRole): GivenRole =>
  isGiven(a) && givenRoles.indexOf(a) > givenRoles.indexOf(b) ? a : b;

export function invitations(db: DatabaseSync) {
  db.exec(`
CREATE TABLE IF NOT EXISTS invitations(id TEXT PRIMARY KEY,token TEXT NOT NULL UNIQUE,email TEXT NOT NULL,sender TEXT NOT NULL,creator TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,withdrawn INTEGER,used INTEGER,name TEXT);
CREATE TABLE IF NOT EXISTS invitation_places(invitation TEXT NOT NULL,book TEXT NOT NULL,role TEXT NOT NULL,PRIMARY KEY(invitation,book));
CREATE TRIGGER IF NOT EXISTS invitations_book AFTER DELETE ON books BEGIN DELETE FROM invitation_places WHERE book=old.id; END;
CREATE TRIGGER IF NOT EXISTS invitations_places AFTER DELETE ON invitations BEGIN DELETE FROM invitation_places WHERE invitation=old.id; END;
CREATE TRIGGER IF NOT EXISTS invitations_writer AFTER DELETE ON writers BEGIN
  UPDATE invitations SET withdrawn=unixepoch()*1000 WHERE creator=old.name AND used IS NULL AND withdrawn IS NULL;
END;
`);
  function whole(row: Row, now = Date.now()): Invitation {
    const places = (
      db
        .prepare(
          "SELECT book,role FROM invitation_places WHERE invitation=? ORDER BY rowid",
        )
        .all(row.id) as { book: string; role: string }[]
    ).filter((x): x is Place => isGiven(x.role));
    return {
      ...row,
      places,
      state: row.used
        ? "used"
        : row.withdrawn || !places.length
          ? "withdrawn"
          : row.expires <= now
            ? "expired"
            : "open",
    };
  }
  const columns = "id,email,sender,creator,created,expires,withdrawn,used,name";
  const purge = (now = Date.now()) =>
    db
      .prepare(
        "DELETE FROM invitations WHERE coalesce(used,withdrawn,expires)<?",
      )
      .run(now - remembered);
  return {
    purge,
    /** Makes an invitation. The token is in the answer and nowhere else. */
    create(
      invitation: Pick<Row, "email" | "sender" | "creator">,
      places: readonly Place[],
      now = Date.now(),
    ) {
      const { email, sender, creator } = invitation,
        id = newId(),
        token = newToken();
      db.prepare(
        "INSERT INTO invitations VALUES(?,?,?,?,?,?,?,NULL,NULL,NULL)",
      ).run(
        id,
        fingerprint(token),
        email,
        sender,
        creator,
        now,
        now + invitationDays * DAY,
      );
      const add = db.prepare("INSERT INTO invitation_places VALUES(?,?,?)");
      for (const { book, role } of places) add.run(id, book, role);
      return { id, token };
    },
    /** Gives an invitation a new token and seven more days. */
    renew(id: string, now = Date.now()) {
      const token = newToken();
      db.prepare(
        "UPDATE invitations SET token=?,expires=? WHERE id=? AND used IS NULL AND withdrawn IS NULL",
      ).run(fingerprint(token), now + invitationDays * DAY, id);
      return token;
    },
    /** All of them, or those that one person made. The newest first. */
    list(creator?: string, now = Date.now()) {
      spare(db, "invitations", () => purge(now));
      return (
        db
          .prepare(
            `SELECT ${columns} FROM invitations WHERE ?1 IS NULL OR creator=?1 ORDER BY created DESC,id`,
          )
          .all(creator ?? null) as Row[]
      ).map((row) => whole(row, now));
    },
    get(id: string) {
      const row = db
        .prepare(`SELECT ${columns} FROM invitations WHERE id=?`)
        .get(id) as Row | undefined;
      return row && whole(row);
    },
    byToken(token: unknown) {
      const row = isToken(token)
        ? (db
            .prepare(`SELECT ${columns} FROM invitations WHERE token=?`)
            .get(fingerprint(token)) as Row | undefined)
        : undefined;
      return row && whole(row);
    },
    withdraw: (id: string, now = Date.now()) =>
      void db
        .prepare(
          "UPDATE invitations SET withdrawn=? WHERE id=? AND used IS NULL",
        )
        .run(now, id),
    use: (id: string, name: string, now = Date.now()) =>
      void db
        .prepare("UPDATE invitations SET used=?,name=? WHERE id=?")
        .run(now, name, id),
  };
}
