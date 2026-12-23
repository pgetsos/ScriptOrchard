import { manuscriptWords } from "../shared/text.ts";
import {
  projectPresetKey,
  bookPresetSuffix,
  presetPrefix,
  type Preset,
} from "../shared/presets.ts";
import { migrate, audit, auditSave, changes } from "./migrate.ts";
import { freeze, outsize, schema, stored } from "../shared/schema.ts";
import { apply, copy, digest, same } from "../shared/patch.ts";
import { cleanProject } from "../shared/clean.ts";
import { keepComments } from "../shared/comments.ts";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { blank, type Entry, type Project } from "../shared/model.ts";
import { importArchive } from "./import.ts";
import {
  dropRevisions,
  encodeDifference,
  follow,
  fullCopyEvery,
  markDamaged,
  readFullCopy,
  readRevision,
  readRow,
  readStored,
  reading,
  Unreadable,
} from "./revisions.ts";
import { externalize, copyMedia, hasInlineMedia, referenced } from "./media.ts";
import { log } from "./log.ts";
import { spare } from "./spare.ts";
import { writing } from "./writing.ts";
import type { Saved } from "./webhooks.ts";

export { readRevision, readStored };
const HOUR = 3600000,
  DAY = 24 * HOUR;
const megabyte = 1024 * 1024;
/** Snapshots, imports and restores kept for one day of a project, for good. */
export const keptPerDay = 50;
// Newest versions kept in memory, so an autosave doesn't have to read, check
// and compress the whole project again.
const memoryLimit = 96 * megabyte,
  idleLimit = 10 * 60000,
  recentVersions = 8;

type Version = {
  rev: number;
  /** Frozen. Copy it before changing anything. */
  project: Project;
  /** Upper bound of the project's size as JSON. */
  size: number;
  /** The full copy that new revisions are compared with. */
  full?: {
    id: number;
    project: Project;
    size: number;
    /** Compressed bytes of the copy, and of the differences built on it. */
    stored: number;
    spent: number;
    uses: number;
  };
  recent: Map<number, Project>;
  used: number;
};
/** A checked and frozen project from the JSON of a revision. */
const checked = (content: unknown): Project =>
  reading(() => freeze(stored.parse(content)));
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const automatic = (label: string) =>
  label === "Autosave" || label === "Universe" || label === "Comment";
const scenesOf = (p: Project) =>
  p.acts.flatMap((a) => a.chapters.flatMap((c) => c.scenes));

/** Net words between two versions. Scenes both share aren't counted. */
export function wordChange(before: Project, after: Project) {
  const old = scenesOf(before),
    next = scenesOf(after);
  const was = new Set(old),
    is = new Set(next);
  return (
    manuscriptWords(next.filter((s) => !was.has(s))) -
    manuscriptWords(old.filter((s) => !is.has(s)))
  );
}

/**
 * The date a writer's words count for: theirs, when it is a real date within
 * a day of the server's, which covers every time zone. Otherwise the server's.
 */
export function activityDay(day: unknown, now = Date.now()) {
  const server = new Date(now).toISOString().slice(0, 10);
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day))
    return server;
  const time = Date.parse(day + "T00:00:00Z");
  return Math.abs(time - Date.parse(server + "T00:00:00Z")) <= DAY &&
    new Date(time).toISOString().slice(0, 10) === day
    ? day
    : server;
}

export function openStore(path: string, seed?: string) {
  const db = new DatabaseSync(path);
  try {
    return initializeStore(db, path, seed);
  } catch (error) {
    db.close();
    throw error;
  }
}

function initializeStore(db: DatabaseSync, path: string, seed?: string) {
  migrate(db, path);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL");
  const write = db.prepare(
    "INSERT INTO revisions(created,label,body,book,base) VALUES(?,?,?,?,?)",
  );
  const newest = db.prepare(
    "SELECT id FROM revisions WHERE book=? AND damaged=0 ORDER BY id DESC LIMIT 1",
  );
  /** The newest readable revision of a project, 0 without one. */
  const latest = (book = "main") => Number(newest.get(book)?.id ?? 0);
  const earlier = db.prepare(
    "SELECT id FROM revisions WHERE book=? AND damaged=0 AND id<? ORDER BY id DESC LIMIT 1",
  );
  /** Leaves a revision out from now on. The next one is read either way. */
  const skip = (book: string, rev: number, error: unknown) =>
    void spare(db, "damaged revisions", () =>
      markDamaged(db, book, rev, error),
    );

  const people = writing(db);
  const versions = new Map<string, Version>();
  const changedElsewhere = db.prepare("PRAGMA data_version");
  let dataVersion = 0;
  const idle = setInterval(() => {
    for (const [book, v] of versions)
      if (Date.now() - v.used > idleLimit) versions.delete(book);
  }, 60000);
  idle.unref();
  function remember(book: string, version: Version) {
    versions.delete(book);
    versions.set(book, version);
    let total = 0;
    for (const v of versions.values()) total += v.size;
    const oldest = [...versions].sort(([, a], [, b]) => a.used - b.used);
    for (const [other, v] of oldest) {
      if (total <= memoryLimit) break;
      if (other === book) continue;
      versions.delete(other);
      total -= v.size;
    }
    return version;
  }
  const weight = db.prepare(
    "SELECT length(body) AS n FROM revisions WHERE id=?",
  );
  const built = db.prepare(
    "SELECT count(*) AS uses, coalesce(sum(length(body)),0) AS spent FROM revisions WHERE book=? AND base=?",
  );
  function open(book: string, rev: number): Version | undefined {
    const row = readRow(db, book, rev);
    if (!row) return;
    const id = row.base ?? row.id;
    const content =
      row.base === null ? row.content : readFullCopy(db, book, row.base);
    const base = checked(content);
    // A copy from an earlier release can lack fields that have a default now.
    // New differences must fit the stored copy exactly.
    const exact = same(base, content);
    const project =
      row.base === null
        ? base
        : checked(follow(exact ? base : content, row.content));
    const { uses, spent } = built.get(book, id)!;
    return {
      rev,
      project,
      size: bytes(project),
      full: exact
        ? {
            id,
            project: base,
            size: bytes(base),
            stored: Number(weight.get(id)!.n),
            spent: Number(spent),
            uses: Number(uses),
          }
        : undefined,
      recent: new Map(),
      used: Date.now(),
    };
  }
  /**
   * The newest version of a project, shared by everyone who asks. It is
   * frozen. Use load() for a copy to change.
   */
  function head(book = "main"): Version | undefined {
    // Another program wrote to the database, for example a manual restore.
    const seen = Number(changedElsewhere.get()!.data_version);
    if (seen !== dataVersion) {
      versions.clear();
      dataVersion = seen;
    }
    let rev = latest(book);
    while (rev) {
      const known = versions.get(book);
      if (known?.rev === rev) {
        known.used = Date.now();
        return known;
      }
      try {
        const version = open(book, rev);
        return version && remember(book, version);
      } catch (error) {
        // Continue with the newest revision that can be read.
        if (!(error instanceof Unreadable)) throw error;
        skip(book, rev, error);
        rev = Number(earlier.get(book, rev)?.id ?? 0);
      }
    }
  }
  /** An earlier version, sharing what it can with the newest one. Frozen. */
  function version(book: string, rev: number): Project | undefined {
    const now = head(book);
    if (!now || rev > now.rev) return;
    if (rev === now.rev) return now.project;
    const recent = now.recent.get(rev);
    if (recent) return recent;
    try {
      const row = readRow(db, book, rev);
      if (!row) return;
      if (row.base === null) return checked(row.content);
      const base =
        now.full?.id === row.base
          ? now.full.project
          : readFullCopy(db, book, row.base);
      return checked(follow(base, row.content));
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      skip(book, rev, error);
    }
  }
  /** Whether a version is at hand, without putting it together again. */
  function atHand(book: string, rev: number) {
    const now = head(book);
    return !!now && (rev === now.rev || now.recent.has(rev));
  }
  /** A copy of a revision, or of the newest one, that can be changed. */
  function load(rev?: number, book = "main") {
    const now = head(book);
    if (rev === undefined)
      return now && { rev: now.rev, project: copy(now.project) };
    const project = version(book, rev);
    return project && { rev, project: copy(project) };
  }

  // Versions written by the open transaction. They count once it commits.
  const written = new Map<string, Version>();
  function transaction<T>(run: () => T) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = run();
      db.exec("COMMIT");
      for (const [book, version] of written) remember(book, version);
      return result;
    } catch (error) {
      // SQLite has already undone it by itself after some errors, such as a full disk.
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    } finally {
      written.clear();
    }
  }
  function insert(value: Project, label: string, book = "main") {
    const known = versions.get(book);
    const before = known && known.rev === latest(book) ? known : undefined;
    // Every way into the database passes here, so no route can forget it.
    const project = freeze(stored.parse(cleanProject(value, before?.project)));
    // Differences that take more room than the copy they save are no use.
    const full =
      before?.full &&
      before.full.uses < fullCopyEvery &&
      before.full.spent <= before.full.stored
        ? before.full
        : undefined;
    const difference =
      full && encodeDifference(full.project, project, full.size);
    const text = difference ? "" : JSON.stringify(project);
    const body = difference?.body ?? gzipSync(text, { level: 6 });
    const rev = Number(
      write.run(
        new Date().toISOString(),
        label,
        body,
        book,
        difference ? full!.id : null,
      ).lastInsertRowid,
    );
    const size = difference
      ? full!.size + difference.size
      : Buffer.byteLength(text);
    written.set(book, {
      rev,
      project,
      size,
      full: difference
        ? {
            ...full!,
            uses: full!.uses + 1,
            spent: full!.spent + body.length,
          }
        : { id: rev, project, size, stored: body.length, spent: 0, uses: 0 },
      recent: new Map(
        before
          ? [...before.recent, [before.rev, before.project] as const].slice(
              -recentVersions,
            )
          : [],
      ),
      used: Date.now(),
    });
    return { rev, project };
  }

  const limit =
    (Number(process.env.PROJECT_LIMIT_MB) > 0
      ? Number(process.env.PROJECT_LIMIT_MB)
      : 64) * megabyte;
  /**
   * Checks what a writer sent, changes to a revision or a whole project, and
   * returns the project it makes. Nothing is stored yet.
   */
  function receive(
    book: string,
    input: { rev?: unknown; patch?: unknown; project?: unknown },
  ): { project: Project } | { status: 400 | 409 | 413; error: string } {
    const before = head(book);
    if (!before || (input.patch !== undefined && input.rev !== before.rev))
      return {
        status: 409,
        error:
          "A newer revision exists. Download your unsaved copy before reloading.",
      };
    let next = input.project,
      size = 0;
    if (input.patch !== undefined) {
      try {
        next = apply<unknown>(before.project, input.patch);
      } catch {
        return { status: 400, error: "Invalid project changes" };
      }
      size = before.size + bytes(input.patch);
    } else if (next && typeof next === "object") size = bytes(next);
    // The sum above is never too small. Measure only when it could matter. A
    // project from before the limit stays editable, and can grow a little with
    // every save.
    if (
      size > limit &&
      bytes(next) > Math.max(limit, bytes(before.project) + megabyte)
    )
      return {
        status: 413,
        error:
          "This project is larger than the server accepts. Move part of it to a new project.",
      };
    let parsed = schema.safeParse(next);
    if (!parsed.success && outsize(before.project, () => false))
      parsed = stored.safeParse(next);
    return parsed.success
      ? { project: parsed.data }
      : { status: 400, error: "Invalid project data" };
  }

  const pruned = new Map<string, number>();
  /**
   * Keeps automatic revisions by age: the newest 50, then the latest one per
   * hour for a week and the latest one per day for 90 days. Snapshots,
   * imports, restores and the revision before each import or restore stay.
   * Only when there are more than 50 of them in one day, the oldest of that
   * day go after a week. The newest readable revision always stays.
   *
   * Age is the number of days with a revision since then. The clock has no
   * say in it, because one that is a year ahead would make everything old.
   */
  function prune(book: string) {
    const rows = db
      .prepare(
        "SELECT id,created,label FROM revisions WHERE book=? ORDER BY id DESC",
      )
      .all(book) as { id: number; created: string; label: string }[];
    const damaged = new Set(unreadable(book));
    const readable = rows.filter((row) => !damaged.has(row.id));
    const protect = new Set(readable.slice(0, 1).map((row) => row.id));
    readable.forEach((row, i) => {
      if (
        (row.label === "Import" || row.label === "Restore") &&
        readable[i + 1]
      )
        protect.add(readable[i + 1].id);
    });
    const passed = new Set<string>(),
      hours = new Set<string>(),
      days = new Set<string>(),
      named = new Map<string, number>(),
      drop: number[] = [];
    let recent = 0,
      discussed = 0;
    for (const row of rows) {
      const hour = row.created.slice(0, 13),
        day = row.created.slice(0, 10);
      passed.add(day);
      const age = passed.size - 1;
      // What can't be read must not take the place of what can.
      if (damaged.has(row.id)) {
        if (age > 90 && automatic(row.label)) drop.push(row.id);
        continue;
      }
      if (!automatic(row.label)) {
        const count = (named.get(day) ?? 0) + 1;
        named.set(day, count);
        if (count > keptPerDay && age > 7 && !protect.has(row.id))
          drop.push(row.id);
        continue;
      }
      // Many comments in a short time must not push out what somebody wrote.
      const newer = row.label === "Comment" ? discussed++ : recent++;
      if (
        newer < 50 ||
        protect.has(row.id) ||
        (age <= 7 && !hours.has(hour)) ||
        (age <= 90 && !days.has(day))
      ) {
        hours.add(hour);
        days.add(day);
      } else drop.push(row.id);
    }
    if (drop.length) {
      transaction(() => dropRevisions(db, book, drop));
      // The copy that new revisions build on is a different one now.
      const full = versions.get(book)?.full;
      if (full && drop.includes(full.id)) versions.delete(book);
    }
    pruned.set(book, Date.now());
    return drop.length;
  }
  /** Tidies up after the reply to a save, at most every ten minutes. */
  function pruneSoon(book: string) {
    if (Date.now() - (pruned.get(book) || 0) <= 10 * 60000) return;
    pruned.set(book, Date.now());
    setTimeout(() => {
      try {
        if (db.isOpen) prune(book);
      } catch (error) {
        log("error", "Could not thin out old revisions", { book, error });
      }
    }, 500).unref();
  }
  const unreadable = (book: string) =>
    db
      .prepare("SELECT id FROM revisions WHERE book=? AND damaged=1")
      .all(book)
      .map((r) => Number(r.id));

  // A revision stays marked although the reason can go away: a repaired disk,
  // or a release that reads what an earlier one couldn't. Newest first, for a
  // moment only, so a long list doesn't delay the start.
  const recheck = Date.now() + 2000;
  for (const row of db
    .prepare("SELECT id,book FROM revisions WHERE damaged=1 ORDER BY id DESC")
    .all()) {
    if (Date.now() > recheck) break;
    const [book, id] = [String(row.book), Number(row.id)];
    try {
      open(book, id);
      db.prepare("UPDATE revisions SET damaged=0 WHERE id=?").run(id);
      log("info", "A damaged revision can be read again", {
        book,
        revision: id,
      });
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
    }
  }

  // A new database starts with one project. "main" may later be deleted
  // while other projects remain, so it is not recreated.
  if (
    !db
      .prepare("SELECT 1 FROM books UNION ALL SELECT 1 FROM revisions LIMIT 1")
      .get()
  )
    db.exec("INSERT INTO books VALUES('main','main')");
  else if (
    db.prepare("SELECT 1 FROM revisions WHERE book='main' LIMIT 1").get() &&
    !universe("main")
  )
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
    transaction(() =>
      insert(
        archive ? importArchive(archive) : blank(),
        archive ? "NovelCrafter import" : "New project",
      ),
    );
  }

  /**
   * Stores a new revision and returns its number, or null when `expected` is
   * no longer the newest. The project passed in stays as it is: read the
   * stored one from head(), where embedded media have become references.
   */
  let watcher: ((change: Saved) => void) | undefined;
  function save(
    expected: number,
    value: Project,
    label: string,
    book = "main",
    actor = "owner",
    closeRoom?: { scene: string; revision: number },
    day?: unknown,
    /** Whether a named version stays for good, or is thinned out by age. */
    keep = true,
    /** Whose words these are. The actor can name a program too. */
    person = actor,
  ) {
    const before = watcher && head(book)?.project;
    const rev = transaction(() => {
      const before = head(book)?.project;
      if (!before || expected !== latest(book)) return null;
      if (closeRoom) {
        const closed = db
          .prepare("DELETE FROM rooms WHERE book=? AND scene=? AND rowid=?")
          .run(book, closeRoom.scene, closeRoom.revision);
        if (!closed.changes) return null;
        audit(db, book, actor, "Closed shared draft", closeRoom.scene);
      }
      let p = label === "Comment" ? value : keepComments(value, before);
      // Older clients and backups embed recordings and portraits.
      if (hasInlineMedia(p)) externalize(db, book, (p = copy(p)));
      const shared = (project: Project) =>
        project.entries.filter((e) => e.shared);
      if (label === "Import" || label === "Restore") {
        const historical = new Map(
          p.entries.map((e) => [
            e.id,
            { progression: e.progression, knowledge: e.knowledge },
          ]),
        );
        const keep = shared(before);
        p = {
          ...p,
          entries: [
            ...p.entries
              .filter((e) => !keep.some((k) => k.id === e.id))
              .map((e) => ({ ...e, shared: false })),
            ...keep.map((e) => ({ ...e, ...historical.get(e.id) })),
          ],
        };
      } else {
        publish(book, actor, shared(before), shared(p));
        const words = wordChange(before, p);
        if (words) {
          const date = activityDay(day);
          db.prepare(
            "INSERT INTO activity VALUES(?,?,?) ON CONFLICT(book,day) DO UPDATE SET words=words+excluded.words",
          ).run(book, date, words);
          people.wrote(person, book, date, words);
        }
      }
      const kept = keep ? label : "Autosave";
      const next = insert(p, kept, book);
      auditSave(db, book, actor, kept, next.rev, changes(before, next.project));
      return next.rev;
    });
    if (rev) {
      pruneSoon(book);
      if (watcher && before)
        watcher({
          book,
          rev,
          label,
          actor,
          before,
          project: head(book)!.project,
        });
    }
    return rev;
  }
  // Entries that stayed in a project for its own notes when sharing ended,
  // each with a digest of the rest of it.
  db.exec(
    "CREATE TABLE IF NOT EXISTS parted(book TEXT,id TEXT,sum INTEGER,PRIMARY KEY(book,id))",
  );
  const part = db.prepare("INSERT OR REPLACE INTO parted VALUES(?,?,?)"),
    rejoin = db.prepare("DELETE FROM parted WHERE book=? AND id=? AND sum=?"),
    forget = db.prepare("DELETE FROM parted WHERE book=? AND id=?");
  /** Tells whether somebody changed an entry, apart from the notes on it. */
  const sumOf = ({
    progression,
    knowledge,
    imageId,
    shared,
    edited,
    ...entry
  }: Entry) => digest(entry);
  /**
   * Copies changes to shared Codex entries to the other projects. What each of
   * them wrote about an entry is its own. When sharing ends, a project with
   * such notes keeps the entry for itself, and it is the shared one again when
   * sharing starts again, unless somebody changed it there since.
   */
  function publish(
    book: string,
    actor: string,
    before: Project["entries"],
    after: Project["entries"],
  ) {
    if (
      before.length === after.length &&
      before.every((e, i) => e === after[i])
    )
      return;
    const content = (list: Project["entries"]) =>
      list.map(({ progression, knowledge, imageId, ...e }) => e);
    const old = content(before),
      changed = content(after);
    if (same(old, changed)) return;
    for (const e of changed) forget.run(book, e.id);
    for (const other of books().filter(
      (b) => b.id !== book && b.universe === universe(book),
    )) {
      const sibling = head(other.id)?.project;
      if (!sibling) continue;
      copyMedia(db, book, other.id, referenced(changed));
      const entries = sibling.entries.flatMap((e) => {
        if (
          !e.shared ||
          !old.some((o) => o.id === e.id) ||
          changed.some((c) => c.id === e.id)
        )
          return [e];
        if (!e.progression?.length && !e.knowledge?.length) return [];
        part.run(other.id, e.id, sumOf(e));
        return [{ ...e, shared: false }];
      });
      for (const e of changed) {
        const at = entries.findIndex((x) => x.id === e.id);
        if (at < 0) {
          forget.run(other.id, e.id);
          entries.push(e);
        } else if (
          entries[at].shared ||
          rejoin.run(other.id, e.id, sumOf(entries[at])).changes
        )
          entries[at] = {
            ...e,
            progression: entries[at].progression,
            knowledge: entries[at].knowledge,
            imageId:
              entries[at].portrait === e.portrait
                ? entries[at].imageId
                : undefined,
          };
        // A private entry with this id stays private, for example after an old
        // version was restored there. It must not block writing here.
      }
      if (same(entries, sibling.entries)) continue;
      const { rev } = insert({ ...sibling, entries }, "Universe", other.id);
      auditSave(db, other.id, actor, "Universe", rev, ["Shared Codex update"]);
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
    media: Iterable<{
      id: string;
      title: string;
      mime: string;
      body: Uint8Array;
    }> = [],
    preference?: { name: string; preset: Preset },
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
      p.entries = head(source)!
        .project.entries.filter((e) => e.shared)
        .map(({ progression, knowledge, imageId, ...e }) => e);
    return transaction(() => {
      db.prepare("INSERT INTO books VALUES(?,?)").run(id, parent || id);
      if (preference)
        db.prepare("INSERT INTO settings VALUES(?,?)").run(
          projectPresetKey(preference.name, id),
          preference.preset,
        );
      if (source && parent) copyMedia(db, source, id, referenced(p.entries));
      for (const item of media)
        db.prepare("INSERT INTO media VALUES(?,?,?,?,?)").run(
          id,
          item.id,
          item.title,
          item.mime,
          item.body,
        );
      let project = p;
      if (hasInlineMedia(p)) externalize(db, id, (project = copy(p)));
      insert(project, "New project", id);
      audit(db, id, "owner", "Created", title);
      if (branch)
        db.prepare(
          "INSERT INTO media SELECT ?,id,title,mime,body FROM media WHERE book=?",
        ).run(id, branch);
      return id;
    });
  }
  // Remove a project and everything stored for it. Audit entries stay, and
  // the deletion is logged for the whole workspace.
  function remove(book: string, actor = "owner", detail = book) {
    if (!universe(book)) throw Error("Unknown project");
    transaction(() => {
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
        "parted",
      ])
        db.prepare("DELETE FROM " + table + " WHERE book=?").run(book);
      people.leaveProject(book);
      const suffix = bookPresetSuffix(book);
      db.prepare(
        "DELETE FROM settings WHERE instr(key,?)=1 AND substr(key,-length(?))=?",
      ).run(presetPrefix, suffix, suffix);
      db.prepare("DELETE FROM books WHERE id=?").run(book);
      audit(db, "*", actor, "Deleted project", detail);
    });
    versions.delete(book);
  }
  return {
    db,
    head,
    atHand,
    version,
    load,
    latest,
    receive,
    create,
    remove,
    books,
    universe,
    save,
    /** Calls this after every save. */
    watch(next: typeof watcher) {
      watcher = next;
    },
    prune,
    /** Every revision, newest first, with a mark on those that can't be read. */
    history(book = "main") {
      const damaged = new Set(unreadable(book));
      return db
        .prepare(
          "SELECT id,created,label FROM revisions WHERE book=? ORDER BY id DESC",
        )
        .all(book)
        .map((row) =>
          damaged.has(Number(row.id)) ? { ...row, unreadable: true } : row,
        );
    },
    close() {
      clearInterval(idle);
      db.close();
    },
  };
}
