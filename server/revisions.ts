import type { DatabaseSync } from "node:sqlite";
import { gzipSync, gunzipSync } from "node:zlib";
import { apply, diff, same } from "../shared/patch.ts";
import { externalize } from "./media.ts";
import { log } from "./log.ts";

// A revision is a full copy of the project, or the difference between the
// project and one full copy, named in its `base` column. A difference never
// builds on another difference, so reading any revision takes two rows. Both
// are gzip-compressed JSON. Rows from before 0.9.2 held plain text.

/** A new full copy is written this often, to limit what one bad row costs. */
export const fullCopyEvery = 40;
/** Small projects are always stored whole. */
const smallProject = 20_000;

/** The JSON stored in a row: a project, or the operations of a difference. */
export function readRevision(body: unknown) {
  return JSON.parse(
    body instanceof Uint8Array
      ? gunzipSync(body).toString("utf8")
      : String(body),
  );
}
export const encodeRevision = (value: unknown) =>
  gzipSync(JSON.stringify(value), { level: 6 });

/**
 * The stored difference from `base` to `project`, or undefined when a full
 * copy is the better choice. The result is read back before it is trusted.
 */
export function encodeDifference(
  base: unknown,
  project: unknown,
  fullSize: number,
) {
  if (fullSize < smallProject) return;
  const text = JSON.stringify(diff(base, project));
  if (text.length > fullSize / 5) return;
  if (!same(apply(base, JSON.parse(text)), project)) return;
  return { body: gzipSync(text, { level: 6 }), size: Buffer.byteLength(text) };
}

/** A stored revision that can't be read. A failing disk throws other errors. */
export class Unreadable extends Error {}
const decode = (body: unknown) => {
  try {
    return readRevision(body);
  } catch (cause) {
    throw new Unreadable("Damaged revision", { cause });
  }
};

/** Whether a database can hold differences. Backups can be from any release. */
const hasBases = (db: DatabaseSync) =>
  !!db
    .prepare("SELECT 1 FROM pragma_table_info('revisions') WHERE name='base'")
    .get();

/** One stored row: a project, or a difference when `base` names a full copy. */
export function readRow(db: DatabaseSync, book: string, id?: number) {
  const bases = hasBases(db);
  const newest = id === undefined;
  const row = db
    .prepare(
      `SELECT id,body${bases ? ",base" : ""} FROM revisions WHERE book=?` +
        (newest
          ? `${bases ? " AND damaged=0" : ""} ORDER BY id DESC LIMIT 1`
          : " AND id=?"),
    )
    .get(...(newest ? [book] : [book, id]));
  if (!row) return;
  return {
    id: Number(row.id),
    base: (row.base ?? null) as number | null,
    content: decode(row.body),
  };
}
export function readFullCopy(db: DatabaseSync, book: string, id: number) {
  const row = db
    .prepare(
      "SELECT body FROM revisions WHERE book=? AND id=? AND base IS NULL",
    )
    .get(book, id);
  if (!row) throw new Unreadable("The full copy of this revision is missing");
  return decode(row.body);
}
/** The project after a stored difference. */
export function follow<T>(base: T, operations: unknown): T {
  try {
    return apply(base, operations);
  } catch (cause) {
    throw new Unreadable("Damaged revision", { cause });
  }
}
/**
 * The project in a revision, or in the newest readable one. Works on backups
 * from any release. Check the result with the schema before using it.
 */
export function readStored(
  db: DatabaseSync,
  book: string,
  id?: number,
): { id: number; project: unknown } | undefined {
  const row = readRow(db, book, id);
  if (!row) return;
  return {
    id: row.id,
    project:
      row.base === null
        ? row.content
        : follow(readFullCopy(db, book, row.base), row.content),
  };
}

/**
 * Deletes revisions. When others build on one of them, the oldest of those
 * becomes a full copy and the rest build on it. The caller owns the
 * transaction.
 */
export function dropRevisions(db: DatabaseSync, book: string, drop: number[]) {
  const ids = JSON.stringify(drop);
  const left = db
    .prepare(
      `SELECT id,base FROM revisions WHERE book=? AND base IN (SELECT value FROM json_each(?))
       AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY id`,
    )
    .all(book, ids, ids) as { id: number; base: number }[];
  const update = db.prepare(
    "UPDATE revisions SET body=?,base=? WHERE id=? AND book=?",
  );
  const heirs = new Map<
    number,
    { id: number; project: unknown; size: number }
  >();
  for (const { id, base } of left) {
    let project;
    try {
      project = readStored(db, book, id)!.project;
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      markDamaged(db, book, id, error);
      continue;
    }
    const heir = heirs.get(base);
    const difference =
      heir && encodeDifference(heir.project, project, heir.size);
    if (difference) {
      update.run(difference.body, heir.id, id, book);
      continue;
    }
    const text = JSON.stringify(project);
    update.run(gzipSync(text, { level: 6 }), null, id, book);
    if (!heir) heirs.set(base, { id, project, size: Buffer.byteLength(text) });
  }
  db.prepare(
    "DELETE FROM revisions WHERE book=? AND id IN (SELECT value FROM json_each(?))",
  ).run(book, ids);
}

/** Keeps the row, so nothing is lost, and leaves it out of everything else. */
export function markDamaged(
  db: DatabaseSync,
  book: string,
  id: number,
  error: unknown,
) {
  db.prepare("UPDATE revisions SET damaged=1 WHERE book=? AND id=?").run(
    book,
    id,
  );
  log("error", "Skipped an unreadable revision", { book, revision: id, error });
}

/**
 * Rewrites the next few revisions from before compression and media storage:
 * moves embedded recordings and portraits into media and stores the JSON
 * compressed. Returns how many rows it converted, 0 when none are left.
 */
export function compressRevisions(db: DatabaseSync) {
  const rows = db
    .prepare(
      "SELECT id,book,body FROM revisions WHERE typeof(body)='text' ORDER BY id LIMIT 25",
    )
    .all() as { id: number; book: string; body: string }[];
  const update = db.prepare("UPDATE revisions SET body=? WHERE id=?");
  for (const row of rows) {
    let project;
    try {
      project = JSON.parse(row.body);
      if (!project || typeof project !== "object") throw Error("Not a project");
    } catch (error) {
      // One damaged row must not keep every project closed. Its bytes stay as
      // they are, and the next upgrade marks what isn't compressed.
      update.run(Buffer.from(row.body), row.id);
      log("error", "Skipped an unreadable revision", {
        book: row.book,
        revision: row.id,
        error,
      });
      continue;
    }
    externalize(db, row.book, project);
    update.run(encodeRevision(project), row.id);
  }
  return rows.length;
}

/** Room for differences and for marking revisions that can't be read. */
export function addRevisionColumns(db: DatabaseSync) {
  const known = db
    .prepare("SELECT name FROM pragma_table_info('revisions')")
    .all()
    .map((c) => c.name);
  // Every index names a column stored behind the project itself, so queries
  // about revisions never have to read past megabytes of text.
  if (!known.includes("base"))
    db.exec("ALTER TABLE revisions ADD COLUMN base INTEGER");
  if (!known.includes("damaged"))
    db.exec(
      "ALTER TABLE revisions ADD COLUMN damaged INTEGER NOT NULL DEFAULT 0",
    );
  db.exec(`
UPDATE revisions SET damaged=1 WHERE typeof(body)<>'blob' OR substr(body,1,2)<>x'1F8B';
CREATE INDEX IF NOT EXISTS rev_head ON revisions(book,id) WHERE damaged=0;
CREATE INDEX IF NOT EXISTS rev_damaged ON revisions(book,id) WHERE damaged=1;
CREATE INDEX IF NOT EXISTS rev_base ON revisions(book,base) WHERE base IS NOT NULL;
`);
}
