// Access tokens for programs, such as a script that counts words. A token
// belongs to one person and one project and does less than that person may.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  can,
  scopes,
  type permissions,
  type Role,
  type Scope,
} from "./access.ts";
import { spare } from "./spare.ts";
import { problem } from "../shared/message.ts";

const DAY = 86400000;
export const tokenLimit = 20,
  longest = 366;
const start = "sorch_";
/** How often the last use is written down. */
const useInterval = 60000;

export function tokenTables(db: DatabaseSync) {
  db.exec(`
CREATE TABLE IF NOT EXISTS tokens(id TEXT PRIMARY KEY,hash TEXT NOT NULL UNIQUE,name TEXT NOT NULL,label TEXT NOT NULL,book TEXT NOT NULL,scopes TEXT NOT NULL,created INTEGER NOT NULL,expiry INTEGER NOT NULL,used INTEGER);
CREATE INDEX IF NOT EXISTS token_owner ON tokens(name);
CREATE TRIGGER IF NOT EXISTS token_account AFTER DELETE ON writers BEGIN DELETE FROM tokens WHERE name=old.name; END;
CREATE TRIGGER IF NOT EXISTS token_project AFTER DELETE ON books BEGIN DELETE FROM tokens WHERE book=old.id; END;
`);
}
// A token is 256 random bits, so nothing slower is needed.
const fingerprint = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export type Token = {
  id: string;
  name: string;
  label: string;
  book: string;
  scopes: Scope[];
  created: number;
  expiry: number;
  used: number | null;
};
const read = (row: Record<string, unknown>): Token => ({
  id: String(row.id),
  name: String(row.name),
  label: String(row.label),
  book: String(row.book),
  scopes: String(row.scopes).split(",") as Scope[],
  created: Number(row.created),
  expiry: Number(row.expiry),
  used: row.used === null ? null : Number(row.used),
});

export function tokens(
  db: DatabaseSync,
  access: Pick<ReturnType<typeof permissions>, "role">,
) {
  tokenTables(db);
  const columns = "id,name,label,book,scopes,created,expiry,used";
  const exists = db.prepare("SELECT 1 FROM writers WHERE name=?"),
    project = db.prepare("SELECT 1 FROM books WHERE id=?");
  /** The role somebody has in a project right now. */
  function roleOf(name: string, book: string): Role | "none" {
    if (!project.get(book)) return "none";
    if (name === "owner") return "owner";
    return exists.get(name)
      ? access.role({ name, role: "editor" }, book)
      : "none";
  }
  const useful = (name: string, book: string) => {
    const role = roleOf(name, book);
    return role !== "none" && can(role, "program");
  };
  const drop = (id: string) =>
    Number(db.prepare("DELETE FROM tokens WHERE id=?").run(id).changes);
  const all = () =>
    db
      .prepare(`SELECT ${columns} FROM tokens ORDER BY created DESC`)
      .all()
      .map(read);
  return {
    /** Makes a token and returns it, the only time it can be read. */
    create(
      name: string,
      wanted: { label: string; book: string; scopes: Scope[]; days: number },
      now = Date.now(),
    ) {
      if (!useful(name, wanted.book))
        throw Error("Choose a project you can write in.");
      db.prepare("DELETE FROM tokens WHERE expiry<=?").run(now);
      const { n } = db
        .prepare("SELECT count(*) AS n FROM tokens WHERE name=?")
        .get(name)!;
      if (Number(n) >= tokenLimit)
        throw problem(
          "You have {n} tokens already. Remove one you no longer use.",
          { n: tokenLimit },
        );
      const token = start + randomBytes(32).toString("base64url"),
        id = randomUUID();
      db.prepare("INSERT INTO tokens VALUES(?,?,?,?,?,?,?,?,NULL)").run(
        id,
        fingerprint(token),
        name,
        wanted.label,
        wanted.book,
        scopes.filter((x) => wanted.scopes.includes(x)).join(","),
        now,
        now + wanted.days * DAY,
      );
      return { token, id };
    },
    /** The token of a request with the role its person has at this moment. */
    find(token: string, now = Date.now()) {
      if (!token.startsWith(start) || token.length > 100) return;
      const row = db
        .prepare(`SELECT ${columns} FROM tokens WHERE hash=?`)
        .get(fingerprint(token));
      if (!row) return;
      const found = read(row);
      const role = roleOf(found.name, found.book);
      // It doesn't come back to life when the person gets their role again.
      if (found.expiry <= now || role === "none" || !can(role, "program")) {
        spare(db, "access tokens", () => drop(found.id));
        return;
      }
      if (!found.used || now - found.used > useInterval || found.used > now)
        spare(db, "access tokens", () =>
          db.prepare("UPDATE tokens SET used=? WHERE id=?").run(now, found.id),
        );
      return { ...found, role };
    },
    list: (name: string, now = Date.now()) =>
      all().filter((x) => x.name === name && x.expiry > now),
    all: (now = Date.now()) => all().filter((x) => x.expiry > now),
    /** Removes one, of this person if a name is given. */
    remove(id: string, name?: string) {
      const found = all().find(
        (x) => x.id === id && (name === undefined || x.name === name),
      );
      if (found) drop(found.id);
      return found;
    },
    forget: (name: string) =>
      Number(db.prepare("DELETE FROM tokens WHERE name=?").run(name).changes),
    /** Ends the tokens of everybody who was removed or may write no more. */
    recheck() {
      for (const { id, name, book } of all()) if (!useful(name, book)) drop(id);
    },
  };
}
