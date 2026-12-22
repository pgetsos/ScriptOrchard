import type { DatabaseSync } from "node:sqlite";
import type { RequestHandler } from "express";
import type { Identity } from "./accounts.ts";

export type Role = Identity["role"];
export type User = { name: string; role: Role };

/**
 * What a role may do in a project. Routes ask for an ability, never for a
 * role name, so a new role is one more line here.
 */
const abilities = {
  // Reads the copy that shared/reader.ts makes, and nothing else.
  viewer: ["read"],
  // Also sees unfinished work: drafts, notes, history and shared rooms.
  editor: ["read", "desk", "write"],
  // The person who runs the workspace: accounts, backups, AI connections.
  owner: ["read", "desk", "write", "manage"],
} as const satisfies Record<Role, readonly string[]>;
export type Ability = (typeof abilities)[Role][number];
export const can = (role: Role, ability: Ability) =>
  (abilities[role] as readonly Ability[] | undefined)?.includes(ability) ??
  false;

const refusals: Record<Ability, string> = {
  read: "Your account has no access to this project.",
  desk: "Your account can read this project, but not its drafts, notes or history.",
  write: "This project is read only.",
  manage: "Only the workspace owner can do this.",
};
/**
 * Refuses a request unless the signed-in person has the ability. Before a
 * project is chosen this looks at the account, afterwards at the role in that
 * project.
 */
export const allow =
  (ability: Ability): RequestHandler =>
  (_req, res, next) => {
    if (can(res.locals.user.role, ability)) return next();
    res.status(403).json({ error: refusals[ability] });
  };

export function permissions(db: DatabaseSync) {
  function assign(name: string, book: string, role: string) {
    if (
      !["none", "viewer", "editor"].includes(role) ||
      !db.prepare("SELECT 1 FROM writers WHERE name=?").get(name) ||
      !db.prepare("SELECT 1 FROM books WHERE id=?").get(book)
    )
      throw Error("Invalid permission");
    db.prepare("INSERT OR REPLACE INTO project_access VALUES(?,?,?)").run(
      name,
      book,
      role,
    );
  }
  function role(user: User, book: string): Role | "none" {
    if (user.role === "owner") return "owner";
    const found = db
      .prepare("SELECT role FROM project_access WHERE name=? AND book=?")
      .get(user.name, book)?.role;
    return found === "viewer" || found === "editor" ? found : "none";
  }
  return {
    assign,
    role,
    forget: (name: string) =>
      db.prepare("DELETE FROM project_access WHERE name=?").run(name),
  };
}
