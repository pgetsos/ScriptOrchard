import { migrate, audit, changes } from "./migrate.ts";
import { schema } from "./schema.ts";
import { DatabaseSync } from "node:sqlite";
import { chmodSync, readFileSync } from "node:fs";
import { blank, type Project } from "./model.ts";
import { importArchive } from "./import.ts";
import { gzipSync, gunzipSync } from "node:zlib";
import { externalize, copyMedia, referenced } from "./media.ts";
import { log } from "./log.ts";

/** Revisions are stored gzip-compressed. Older rows hold plain JSON text. */
export function readRevision(body: unknown) {
  return JSON.parse(
    body instanceof Uint8Array
      ? gunzipSync(body).toString("utf8")
      : String(body),
  );
}
const encode = (project: Project) =>
  gzipSync(JSON.stringify(project), { level: 6 });
const HOUR = 3600000,
  DAY = 24 * HOUR;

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
    "CREATE INDEX IF NOT EXISTS rev_book ON revisions(book,id); CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY, universe TEXT NOT NULL)",
  );
  db.exec(
    "CREATE TABLE IF NOT EXISTS activity(book TEXT,day TEXT,words INTEGER,PRIMARY KEY(book,day))",
  );
  const write = db.prepare(
    "INSERT INTO revisions(created,label,body,book) VALUES(?,?,?,?)",
  );
  function insert(project: Project, label: string, book = "main") {
    return Number(
      write.run(new Date().toISOString(), label, encode(project), book)
        .lastInsertRowid,
    );
  }
  compact();
  /**
   * One-time upgrade of revisions written before compression and media
   * storage: moves embedded recordings and portraits into media and stores
   * the JSON compressed. Runs in small batches so each transaction is short.
   */
  function compact() {
    const batch = db.prepare(
      "SELECT id,book,body FROM revisions WHERE typeof(body)='text' ORDER BY id LIMIT 25",
    );
    const update = db.prepare("UPDATE revisions SET body=? WHERE id=?");
    // Older releases can't read compressed revisions, so keep a copy of the
    // database as it was, as numbered upgrades do.
    if (path !== ":memory:" && batch.get()) {
      const copy = path + ".pre-compression-" + Date.now() + ".sqlite";
      db.prepare("VACUUM INTO ?").run(copy);
      chmodSync(copy, 0o600);
      log("info", "Saved a copy before compressing revisions", { copy });
    }
    let total = 0;
    for (;;) {
      const rows = batch.all() as { id: number; book: string; body: string }[];
      if (!rows.length) break;
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const row of rows) {
          const project = JSON.parse(row.body);
          externalize(db, row.book, project);
          update.run(encode(project), row.id);
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      total += rows.length;
    }
    if (total)
      log("info", "Compressed stored revisions and moved embedded media", {
        revisions: total,
      });
  }
  const pruned = new Map<string, number>();
  /**
   * Keeps automatic revisions by age: the newest 50, then the latest one per
   * hour for a week and the latest one per day for 90 days. Snapshots,
   * imports, restores and the revision before each import or restore stay.
   */
  function prune(book: string, now = Date.now()) {
    const rows = db
      .prepare(
        "SELECT id,created FROM revisions WHERE book=? AND label IN ('Autosave','Universe') ORDER BY id DESC",
      )
      .all(book) as { id: number; created: string }[];
    const protect = new Set(
      db
        .prepare(
          "SELECT max(b.id) AS id FROM revisions a JOIN revisions b ON a.book=b.book AND b.id<a.id WHERE a.book=? AND a.label IN ('Import','Restore') GROUP BY a.id",
        )
        .all(book)
        .map((r) => Number(r.id)),
    );
    const hours = new Set<string>(),
      days = new Set<string>(),
      drop: number[] = [];
    rows.forEach((row, i) => {
      const age = now - Date.parse(row.created),
        hour = row.created.slice(0, 13),
        day = row.created.slice(0, 10);
      const keep =
        i < 50 ||
        protect.has(row.id) ||
        (age <= 7 * DAY && !hours.has(hour)) ||
        (age <= 90 * DAY && !days.has(day));
      if (!keep) return drop.push(row.id);
      hours.add(hour);
      days.add(day);
    });
    if (drop.length)
      db.prepare(
        "DELETE FROM revisions WHERE book=? AND id IN (SELECT value FROM json_each(?))",
      ).run(book, JSON.stringify(drop));
    pruned.set(book, now);
    return drop.length;
  }
  const latest = (book = "main") =>
    Number(
      db.prepare("SELECT max(id) as id FROM revisions WHERE book=?").get(book)
        ?.id,
    );
  // A new database starts with one project. "main" may later be deleted
  // while other projects remain, so it is not recreated.
  if (
    !db
      .prepare("SELECT 1 FROM books UNION ALL SELECT 1 FROM revisions LIMIT 1")
      .get()
  )
    db.exec("INSERT INTO books VALUES('main','main')");
  else if (latest() && !universe("main"))
    db.exec("INSERT OR IGNORE INTO books VALUES('main','main')");
  if (!db.prepare("SELECT 1 FROM revisions LIMIT 1").get()) {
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
      project: schema.parse(readRevision(row.body)),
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
      // Older clients and backups embed recordings and portraits.
      externalize(db, book, p);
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
          copyMedia(db, book, other.id, referenced(changed));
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
      if (Date.now() - (pruned.get(book) || 0) > 10 * 60000) prune(book);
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
  function create(
    title: string,
    source?: string,
    branch?: string,
    initial?: Project,
  ) {
    const id = crypto.randomUUID();
    let parent = source && universe(source);
    const p = branch ? load(undefined, branch)!.project : (initial ?? blank());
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
      if (source && parent) copyMedia(db, source, id, referenced(p.entries));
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
  // Remove a project and everything stored for it. Audit entries stay, and
  // the deletion is logged for the whole workspace.
  function remove(book: string, actor = "owner", detail = book) {
    if (!universe(book)) throw Error("Unknown project");
    db.exec("BEGIN IMMEDIATE");
    try {
      if (books().length < 2) throw Error("The last project cannot be deleted");
      for (const table of [
        "revisions",
        "media",
        "rooms",
        "project_access",
        "activity",
        "jobs",
        "measurements",
        "holds",
      ])
        if (
          db
            .prepare(
              "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
            )
            .get(table)
        )
          db.prepare("DELETE FROM " + table + " WHERE book=?").run(book);
      db.prepare("DELETE FROM books WHERE id=?").run(book);
      audit(db, "*", actor, "Deleted project", detail);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  return {
    db,
    load,
    latest,
    create,
    remove,
    books,
    universe,
    save,
    prune,
    history: (book = "main") =>
      db
        .prepare(
          "SELECT id,created,label FROM revisions WHERE book=? ORDER BY id DESC",
        )
        .all(book),
    close: () => db.close(),
  };
}
