import { createHmac, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { User } from "./access.ts";
import { transaction } from "./migrate.ts";
import { spare } from "./spare.ts";

const DAY = 86400000;
export const sessionAge = 30 * DAY;
// How often the last use of a session is written down.
const useInterval = 5 * 60000;

export type Session = {
  user: User;
  /** Fingerprint of the cookie, as stored. */
  session: string;
  expiry: number;
  /** Signed in with a release that used another cookie. See cookies.ts. */
  legacy: boolean;
};

/**
 * Signed-in devices. The database holds a fingerprint, never the cookie.
 * `earlier` is the key fingerprints were made with up to 0.12.0. A session
 * from that time gets a new fingerprint when it is next used.
 */
export function sessions(
  db: DatabaseSync,
  key: string,
  earlier?: string,
  idleDays = 14,
) {
  db.exec(`
CREATE TABLE IF NOT EXISTS session_details(token TEXT PRIMARY KEY,id TEXT NOT NULL UNIQUE,created INTEGER NOT NULL,used INTEGER NOT NULL,device TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS session_ended AFTER DELETE ON sessions BEGIN DELETE FROM session_details WHERE token=old.token; END;
`);
  // Sessions from before this table count as used when the server starts.
  db.prepare(
    `INSERT INTO session_details
     SELECT token,lower(hex(randomblob(8))),0,?,'' FROM sessions
     WHERE token NOT IN (SELECT token FROM session_details)`,
  ).run(Date.now());
  const fingerprint = (token: string, secret: string) =>
    createHmac("sha256", secret).update(token).digest("hex");
  const count = (result: { changes: number | bigint }) =>
    Number(result.changes);
  const idleSince = () => (idleDays ? Date.now() - idleDays * DAY : 0);
  // The role comes from the account, so a change applies to open sessions, and
  // a session never outlives its account.
  const open = `FROM sessions s JOIN session_details d ON d.token=s.token
    LEFT JOIN writers w ON w.name=s.name
    WHERE s.expiry>? AND d.used>? AND (s.name='owner' OR w.name IS NOT NULL)`;
  const get = (session: string) =>
    db
      .prepare(
        `SELECT s.name,coalesce(w.role,s.role) AS role,s.expiry,d.created,d.used,d.device ${open} AND s.token=?`,
      )
      .get(Date.now(), idleSince(), session);
  /** Forgets sessions that ran out. */
  const purge = () =>
    db
      .prepare(
        "DELETE FROM sessions WHERE expiry<=? OR token IN (SELECT token FROM session_details WHERE used<=?)",
      )
      .run(Date.now(), idleSince());
  return {
    start(user: User, device: string) {
      purge();
      const token = randomBytes(32).toString("hex");
      const session = fingerprint(token, key),
        now = Date.now();
      transaction(db, () => {
        db.prepare("INSERT INTO sessions VALUES (?,?,?,?)").run(
          session,
          user.name,
          user.role,
          now + sessionAge,
        );
        db.prepare("INSERT INTO session_details VALUES (?,?,?,?,?)").run(
          session,
          randomBytes(8).toString("hex"),
          now,
          now,
          device,
        );
      });
      return { token, session, expiry: now + sessionAge };
    },
    find(token: string, device = ""): Session | undefined {
      let session = fingerprint(token, key),
        row = get(session);
      if (!row && earlier) {
        const old = fingerprint(token, earlier);
        row = get(old);
        const renew = () =>
          transaction(db, () => {
            for (const table of ["sessions", "session_details"])
              db.prepare(`UPDATE ${table} SET token=? WHERE token=?`).run(
                session,
                old,
              );
          });
        if (row && !spare(db, "sessions", renew)) session = old;
      }
      if (!row) return;
      if (Number(row.used) < Date.now() - useInterval || !row.device)
        spare(db, "sessions", () =>
          db
            .prepare(
              "UPDATE session_details SET used=?,device=CASE device WHEN '' THEN ? ELSE device END WHERE token=?",
            )
            .run(Date.now(), device, session),
        );
      return {
        user: { name: String(row.name), role: row.role as User["role"] },
        session,
        expiry: Number(row.expiry),
        legacy: !row.created,
      };
    },
    valid: (session: string) => !!get(session),
    /** The devices of a person, the most recently used first. */
    list: (name: string, current: string) =>
      db
        .prepare(
          `SELECT s.token,d.id,d.device,d.created,d.used ${open} AND s.name=? ORDER BY d.used DESC LIMIT 100`,
        )
        .all(Date.now(), idleSince(), name)
        .map((row) => ({
          id: String(row.id),
          device: String(row.device),
          // Unknown for sessions from before the update.
          created: Number(row.created) || null,
          used: Number(row.used),
          current: row.token === current,
        })),
    /** How many devices each person is signed in on. */
    people: () =>
      db
        .prepare(
          `SELECT s.name,count(*) AS devices,max(d.used) AS used ${open} GROUP BY s.name`,
        )
        .all(Date.now(), idleSince())
        .map((row) => ({
          name: String(row.name),
          devices: Number(row.devices),
          used: Number(row.used),
        })),
    end: (session: string) =>
      count(db.prepare("DELETE FROM sessions WHERE token=?").run(session)),
    /** Signs out one device of a person, by its id in the list. */
    endOne: (name: string, id: string) =>
      count(
        db
          .prepare(
            "DELETE FROM sessions WHERE name=? AND token=(SELECT token FROM session_details WHERE id=?)",
          )
          .run(name, id),
      ),
    /** Signs out the other devices of a person. */
    endOthers(name: string, session: string) {
      purge();
      return count(
        db
          .prepare("DELETE FROM sessions WHERE name=? AND token<>?")
          .run(name, session),
      );
    },
    endAll: (name: string) =>
      count(db.prepare("DELETE FROM sessions WHERE name=?").run(name)),
  };
}
