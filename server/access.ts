import type { DatabaseSync } from "node:sqlite";
export function permissions(db: DatabaseSync) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS project_access(name TEXT, book TEXT, role TEXT, PRIMARY KEY(name,book))",
  );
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
  function role(user: { name: string; role: string }, book: string) {
    if (user.role === "owner") return "owner";
    return String(
      db
        .prepare("SELECT role FROM project_access WHERE name=? AND book=?")
        .get(user.name, book)?.role || "none",
    );
  }
  return {
    assign,
    role,
    forget: (name: string) =>
      db.prepare("DELETE FROM project_access WHERE name=?").run(name),
  };
}
