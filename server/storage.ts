import { migrate, audit, changes } from "./migrate.ts";
import { schema } from "./schema.ts";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { blank, type Project } from "./model.ts";
import { importArchive } from "./import.ts";

export function openStore(path: string, seed?: string) {
  const db = new DatabaseSync(path);
  migrate(db, path);
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS revisions(id INTEGER PRIMARY KEY, created TEXT NOT NULL, label TEXT NOT NULL, body TEXT NOT NULL)",
  );
  if (
    !db
      .prepare("PRAGMA table_info(revisions)")
      .all()
      .some((c) => c.name === "book")
  )
    db.exec(
      "ALTER TABLE revisions ADD COLUMN book TEXT NOT NULL DEFAULT 'main'",
    );
  db.exec(
    "CREATE INDEX IF NOT EXISTS rev_book ON revisions(book,id); CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY, universe TEXT NOT NULL); INSERT OR IGNORE INTO books VALUES('main','main')",
  );
  db.exec(
    "CREATE TABLE IF NOT EXISTS activity(book TEXT,day TEXT,words INTEGER,PRIMARY KEY(book,day))",
  );
  const write = db.prepare(
    "INSERT INTO revisions(created,label,body,book) VALUES(?,?,?,?)",
  );
  function insert(project: Project, label: string, book = "main") {
    return Number(
      write.run(new Date().toISOString(), label, JSON.stringify(project), book)
        .lastInsertRowid,
    );
  }
  const latest = (book = "main") =>
    Number(
      db.prepare("SELECT max(id) as id FROM revisions WHERE book=?").get(book)
        ?.id,
    );
  if (!latest()) {
    let archive: Buffer | undefined;
    if (seed) {
      try {
        archive = readFileSync(seed);
      } catch (e: any) {
        if (e.code !== "ENOENT" || process.env.REQUIRE_SEED === "true") throw e;
      }
    }
    insert(
      archive ? importArchive(archive) : blank(),
      archive ? "NovelCrafter import" : "New project",
    );
  }
  function load(rev?: number, book = "main") {
    const row = db
      .prepare("SELECT body FROM revisions WHERE id=? AND book=?")
      .get(rev ?? latest(book), book);
    if (!row) return;
    return {
      rev: rev ?? latest(book),
      project: schema.parse(JSON.parse(String(row.body))),
    };
  }
  function save(
    expected: number,
    p: Project,
    label: string,
    book = "main",
    actor = "owner",
  ) {
    db.exec("BEGIN IMMEDIATE");
    try {
      if (expected !== latest(book)) {
        db.exec("ROLLBACK");
        return null;
      }
      const before = load(expected, book)!.project;
      const sharing = label !== "Import" && label !== "Restore";
      const published = (project: Project) =>
        project.entries
          .filter((e) => e.shared)
          .map(({ progression, knowledge, imageId, ...e }) => e);
      if (
        sharing &&
        JSON.stringify(published(before)) !== JSON.stringify(published(p))
      ) {
        const old = published(before),
          changed = published(p);
        for (const other of books().filter(
          (b) => b.id !== book && b.universe === universe(book),
        )) {
          const sibling = load(undefined, other.id)!.project;
          sibling.entries = sibling.entries.filter(
            (e) =>
              !e.shared ||
              !old.some((o) => o.id === e.id) ||
              changed.some((c) => c.id === e.id),
          );
          for (const e of changed) {
            const at = sibling.entries.findIndex((x) => x.id === e.id);
            if (at < 0) sibling.entries.push(e);
            else if (sibling.entries[at].shared)
              sibling.entries[at] = {
                ...e,
                progression: sibling.entries[at].progression,
                knowledge: sibling.entries[at].knowledge,
                imageId:
                  sibling.entries[at].portrait === e.portrait
                    ? sibling.entries[at].imageId
                    : undefined,
              };
            else throw Error("Conflicting private entry");
          }
          insert(schema.parse(sibling), "Universe", other.id);
          audit(db, other.id, actor, "Universe", "Shared Codex update");
        }
      }
      if (!sharing) {
        const historical = new Map(
          p.entries.map((e) => [
            e.id,
            { progression: e.progression, knowledge: e.knowledge },
          ]),
        );
        const keep = before.entries.filter((e) => e.shared);
        p.entries = p.entries
          .filter((e) => !keep.some((k) => k.id === e.id))
          .map((e) => ({ ...e, shared: false }));
        p.entries.push(...keep.map((e) => ({ ...e, ...historical.get(e.id) })));
      }
      if (sharing) {
        const count = (project: Project) =>
          project.acts
            .flatMap((a) => a.chapters.flatMap((c) => c.scenes))
            .reduce(
              (n, s) =>
                n +
                s.body
                  .replace(/<[^>]*>/g, " ")
                  .split(/\s+/)
                  .filter(Boolean).length,
              0,
            );
        const change = count(p) - count(before);
        if (change)
          db.prepare(
            "INSERT INTO activity VALUES(?,?,?) ON CONFLICT(book,day) DO UPDATE SET words=words+excluded.words",
          ).run(book, new Date().toISOString().slice(0, 10), change);
      }
      const rev = insert(schema.parse(p), label, book);
      audit(db, book, actor, label + " #" + rev, changes(before, p));
      db.prepare(
        "DELETE FROM revisions WHERE book=? AND label='Autosave' AND id NOT IN (SELECT id FROM revisions WHERE book=? ORDER BY id DESC LIMIT 200) AND id NOT IN (SELECT max(b.id) FROM revisions a JOIN revisions b ON a.book=b.book AND b.id<a.id WHERE a.book=? AND a.label IN ('Import','Restore') GROUP BY a.id)",
      ).run(book, book, book);
      db.exec("COMMIT");
      return rev;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  function books() {
    return db.prepare("SELECT id,universe FROM books").all() as {
      id: string;
      universe: string;
    }[];
  }
  function universe(book: string) {
    return books().find((b) => b.id === book)?.universe;
  }
  function create(title: string, source?: string, branch?: string) {
    const id = crypto.randomUUID();
    let parent = source && universe(source);
    const p = branch ? load(undefined, branch)!.project : blank();
    if (branch) {
      parent = undefined;
      source = undefined;
      for (const e of p.entries) e.shared = false;
    }
    p.title = title;
    if (source && parent)
      p.entries = load(undefined, source)!
        .project.entries.filter((e) => e.shared)
        .map(({ progression, knowledge, imageId, ...e }) => e);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("INSERT INTO books VALUES(?,?)").run(id, parent || id);
      insert(p, "New project", id);
      audit(db, id, "owner", "Created", title);
      if (branch)
        db.prepare(
          "INSERT INTO media SELECT ?,id,title,mime,body FROM media WHERE book=?",
        ).run(id, branch);
      db.exec("COMMIT");
      return id;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  return {
    db,
    load,
    latest,
    create,
    books,
    universe,
    save,
    history: (book = "main") =>
      db
        .prepare(
          "SELECT id,created,label FROM revisions WHERE book=? ORDER BY id DESC",
        )
        .all(book),
    close: () => db.close(),
  };
}
