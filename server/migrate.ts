import type { DatabaseSync } from "node:sqlite";
import { chmodSync } from "node:fs";
import { outline, type Project } from "./model.ts";
const upgrades = [
  `
CREATE TABLE audit(stamp INTEGER,book TEXT,actor TEXT,action TEXT,detail TEXT);
CREATE INDEX audit_book ON audit(book,stamp);
CREATE TABLE factors(name TEXT PRIMARY KEY,secret BLOB,counter INTEGER,codes TEXT);
CREATE TABLE media(book TEXT,id TEXT,title TEXT,mime TEXT,body BLOB,PRIMARY KEY(book,id));
CREATE TABLE rooms(book TEXT,scene TEXT,base TEXT,state BLOB,PRIMARY KEY(book,scene));
`,
];
export function migrate(db: DatabaseSync, path: string, steps = upgrades) {
  const n = Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (n > steps.length) throw Error("Newer database. Use a matching release.");
  if (n === steps.length) return;
  if (
    path !== ":memory:" &&
    db.prepare("SELECT name FROM sqlite_master WHERE name='revisions'").get()
  ) {
    const copy = path + ".v" + n + "-" + Date.now() + ".sqlite";
    db.prepare("VACUUM INTO ?").run(copy);
    chmodSync(copy, 0o600);
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    for (let i = n; i < steps.length; i++) {
      db.exec(steps[i]);
      db.exec("PRAGMA user_version=" + (i + 1));
    }
    if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
      throw Error("Migration failed integrity check");
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
export function audit(
  db: DatabaseSync,
  book: string,
  user: string,
  action: string,
  detail: string,
) {
  db.prepare("INSERT INTO audit VALUES(?,?,?,?,?)").run(
    Date.now(),
    book,
    user,
    action,
    detail.slice(0, 2000),
  );
}
export function changes(a: Project, b: Project) {
  const describe = (p: Project) =>
    new Map([
      ...outline(p).map(
        (r) =>
          [
            "Scene " + r.n + "." + (r.si + 1) + " " + r.scene.title,
            r.scene,
          ] as const,
      ),
      ...p.entries.map(
        (e) => ["Codex " + e.title + " · " + e.id.slice(0, 6), e] as const,
      ),
      ...Object.entries(p).filter(([k]) => !["acts", "entries"].includes(k)),
      [
        "Structure",
        p.acts.map((a) => [
          a.title,
          a.chapters.map((c) => [c.title, c.recap, c.scenes.map((s) => s.id)]),
        ]),
      ],
    ] as [string, unknown][]);
  const left = describe(a),
    right = describe(b);
  return (
    [...new Set([...left.keys(), ...right.keys()])]
      .filter(
        (k) => JSON.stringify(left.get(k)) !== JSON.stringify(right.get(k)),
      )
      .map((k) =>
        !left.has(k) ? "Added " + k : !right.has(k) ? "Removed " + k : k,
      )
      .join(" · ") || "No content changes"
  );
}
