import { createHmac, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Request } from "express";
import type { User } from "./access.ts";

const DAY = 86400000;
export const sessionCookie = "nw_session";
export const sessionAge = 30 * DAY;

export const tokenOf = (req: Request) =>
  req.headers.cookie?.match(/(?:^|;\s*)nw_session=([a-f0-9]{64})(?:;|$)/)?.[1];

/** Signed-in devices. The database holds a fingerprint, never the cookie. */
export function sessions(db: DatabaseSync, secret: string) {
  const fingerprint = (token: string) =>
    createHmac("sha256", secret).update(token).digest("hex");
  const count = (result: { changes: number | bigint }) =>
    Number(result.changes);
  return {
    start(user: User) {
      db.prepare("DELETE FROM sessions WHERE expiry<=?").run(Date.now());
      const token = randomBytes(32).toString("hex");
      const session = fingerprint(token);
      db.prepare("INSERT INTO sessions VALUES (?,?,?,?)").run(
        session,
        user.name,
        user.role,
        Date.now() + sessionAge,
      );
      return { token, session };
    },
    find(token: string) {
      const session = fingerprint(token);
      const user = db
        .prepare("SELECT name,role FROM sessions WHERE token=? AND expiry>?")
        .get(session, Date.now()) as User | undefined;
      return user && { user, session };
    },
    valid: (session: string) =>
      !!db
        .prepare("SELECT 1 FROM sessions WHERE token=? AND expiry>?")
        .get(session, Date.now()),
    end: (session: string) =>
      count(db.prepare("DELETE FROM sessions WHERE token=?").run(session)),
    /** Signs out the other devices of a person. */
    endOthers: (name: string, session: string) =>
      count(
        db
          .prepare(
            "DELETE FROM sessions WHERE name=? AND (token<>? OR expiry<=?)",
          )
          .run(name, session, Date.now()),
      ),
    endAll: (name: string) =>
      count(db.prepare("DELETE FROM sessions WHERE name=?").run(name)),
  };
}
