import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  outline,
  type Entry,
  type Project,
  type Scene,
} from "../shared/model.ts";
import { log } from "./log.ts";
import { compressRevisions, addRevisionColumns } from "./revisions.ts";
import { same } from "../shared/patch.ts";

/**
 * A schema upgrade is SQL or a function. Neighbouring ones run in a single
 * transaction. Work on every stored row is a `batch` instead: each call
 * converts a few rows in its own transaction and returns how many, and the
 * upgrade counts as done once a call finds none left.
 */
type Upgrade =
  | string
  | ((db: DatabaseSync) => void)
  | { batch: (db: DatabaseSync) => number };

// The position in this list is the database's user_version, and a release
// refuses a database with a higher one. Every change to stored data that older
// releases can't read needs an entry here, as does every new table.
export const upgrades: Upgrade[] = [
  `
CREATE TABLE audit(stamp INTEGER,book TEXT,actor TEXT,action TEXT,detail TEXT);
CREATE INDEX audit_book ON audit(book,stamp);
CREATE TABLE factors(name TEXT PRIMARY KEY,secret BLOB,counter INTEGER,codes TEXT);
CREATE TABLE media(book TEXT,id TEXT,title TEXT,mime TEXT,body BLOB,PRIMARY KEY(book,id));
CREATE TABLE rooms(book TEXT,scene TEXT,base TEXT,state BLOB,PRIMARY KEY(book,scene));
`,
  // Up to 0.9.1 these tables were created while starting, so a database may
  // already have any of them. New ones belong in later entries without
  // IF NOT EXISTS.
  (db) => {
    db.exec(`
CREATE TABLE IF NOT EXISTS revisions(id INTEGER PRIMARY KEY, created TEXT NOT NULL, label TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY, universe TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity(book TEXT,day TEXT,words INTEGER,PRIMARY KEY(book,day));
CREATE TABLE IF NOT EXISTS writers(name TEXT PRIMARY KEY,role TEXT,salt TEXT,digest BLOB);
CREATE TABLE IF NOT EXISTS project_access(name TEXT, book TEXT, role TEXT, PRIMARY KEY(name,book));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, name TEXT, role TEXT, expiry INTEGER);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,book TEXT,stamp INTEGER,model TEXT,state TEXT,task TEXT,messages TEXT,answer TEXT,problem TEXT,tag TEXT,elapsed INTEGER);
CREATE TABLE IF NOT EXISTS measurements(book TEXT,model TEXT,stamp INTEGER,duration INTEGER,chars INTEGER,success INTEGER);
CREATE TABLE IF NOT EXISTS holds(book TEXT PRIMARY KEY);
`);
    if (
      !db
        .prepare("PRAGMA table_info(revisions)")
        .all()
        .some((c) => c.name === "book")
    )
      db.exec(
        "ALTER TABLE revisions ADD COLUMN book TEXT NOT NULL DEFAULT 'main'",
      );
    db.exec("CREATE INDEX IF NOT EXISTS rev_book ON revisions(book,id)");
  },
  "CREATE TABLE lockouts(name TEXT PRIMARY KEY, failures INTEGER NOT NULL, until INTEGER NOT NULL)",
  { batch: compressRevisions },
  addRevisionColumns,
];

function checksum(path: string) {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = openSync(path, "r");
  try {
    for (;;) {
      const n = readSync(fd, buffer);
      if (!n) return hash.digest("hex");
      hash.update(buffer.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
}

// Track the original snapshot in the live database, outside the transactions
// that may roll back. Restoring the original copy starts a fresh upgrade.
export function pendingUpgrade(db: DatabaseSync, path: string) {
  if (
    !db
      .prepare("SELECT 1 FROM sqlite_master WHERE name='pending_upgrade'")
      .get()
  )
    return;
  const pending = db
    .prepare("SELECT suffix, digest FROM pending_upgrade")
    .get();
  const suffix = String(pending?.suffix);
  const match = /^\.(?:v\d+|pre-compression)-(\d+)\.sqlite$/.exec(suffix);
  if (!match)
    throw Error("Invalid pre-upgrade copy filename in pending_upgrade");
  const copy = path + suffix;
  return {
    copy,
    time: Number(match[1]),
    verify(file = copy) {
      if (!existsSync(file) || checksum(file) !== pending?.digest)
        throw Error(
          `Pre-upgrade copy missing or changed. Restore ${copy} before retrying.`,
        );
    },
  };
}

/** Waits until a file, or what a folder lists, is on the disk. */
function sync(path: string, flags = "r+") {
  const fd = openSync(path, flags);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

// A large database takes minutes to copy, and the server can be stopped in
// between. So only a complete and checked copy gets the name of one.
function saveUpgradeCopy(db: DatabaseSync, path: string, label: string) {
  const folder = dirname(path);
  for (const name of readdirSync(folder))
    if (
      name.startsWith(basename(path) + ".v") &&
      /\.v\d+-\d+\.sqlite\.partial(?:-journal)?$/.test(name)
    )
      rmSync(join(folder, name), { force: true });
  const suffix = "." + label + "-" + Date.now() + ".sqlite";
  const copy = path + suffix,
    partial = copy + ".partial";
  closeSync(openSync(partial, "wx", 0o600));
  try {
    db.prepare("VACUUM INTO ?").run(partial);
    const snapshot = new DatabaseSync(partial, { readOnly: true });
    try {
      if (snapshot.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
        throw Error("Pre-upgrade copy failed integrity check");
    } finally {
      snapshot.close();
    }
    const digest = checksum(partial);
    // SQLite leaves this to the system after VACUUM INTO.
    sync(partial);
    renameSync(partial, copy);
    if (process.platform !== "win32") sync(folder, "r");
    db.prepare(
      "CREATE TABLE pending_upgrade AS SELECT ? AS suffix, ? AS digest",
    ).run(suffix, digest);
  } catch (error) {
    for (const file of [partial, copy]) rmSync(file, { force: true });
    throw error;
  }
  log("info", "Saved a pre-upgrade copy", { copy });
}

export function migrate(
  db: DatabaseSync,
  path: string,
  steps: Upgrade[] = upgrades,
  { deployment = false } = {},
) {
  const n = version(db);
  if (n > steps.length) throw Error("Newer database. Use a matching release.");
  // Opening the candidate server must not finalize a deployment. Jenkins
  // still needs the original snapshot until the health check has passed.
  if (n === steps.length && !deployment) return;
  const pending = pendingUpgrade(db, path);
  if (pending) pending.verify();
  else if (
    n < steps.length &&
    path !== ":memory:" &&
    db.prepare("SELECT 1 FROM sqlite_master WHERE name='revisions'").get()
  )
    saveUpgradeCopy(db, path, "v" + n);
  applySteps(db, n, steps);
  if (!deployment) finishUpgrade(db);
}

export function finishUpgrade(db: DatabaseSync) {
  db.exec("DROP TABLE IF EXISTS pending_upgrade");
}

export const version = (db: DatabaseSync) =>
  Number(db.prepare("PRAGMA user_version").get()?.user_version);

export function transaction<T>(db: DatabaseSync, run: () => T) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw e;
  }
}

function applySteps(db: DatabaseSync, n: number, steps: Upgrade[]) {
  const reached = (version: number) => {
    if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
      throw Error("Migration failed integrity check");
    db.exec("PRAGMA user_version=" + version);
  };
  while (n < steps.length) {
    const step = steps[n];
    if (typeof step !== "object") {
      n = transaction(db, () => {
        let at = n;
        for (; at < steps.length; at++) {
          const next = steps[at];
          if (typeof next === "object") break;
          if (typeof next === "string") db.exec(next);
          else next(db);
        }
        reached(at);
        return at;
      });
      continue;
    }
    let total = 0;
    for (let rows = 1; rows; total += rows)
      rows = transaction(db, () => {
        const converted = step.batch(db);
        if (!converted) reached(n + 1);
        return converted;
      });
    if (total)
      log("info", "Converted stored data", { upgrade: n + 1, rows: total });
    n++;
  }
}
export function audit(
  db: DatabaseSync,
  book: string,
  user: string,
  action: string,
  detail: string,
  now = Date.now(),
) {
  db.prepare("INSERT INTO audit VALUES(?,?,?,?,?)").run(
    now,
    book,
    user,
    action,
    detail.slice(0, 2000),
  );
}
const separator = " · ";
/**
 * Records a save as "Label #revision" with what it changed. Automatic saves by
 * one writer share an entry per hour, so the log shows who worked on what
 * without burying sign-ins and other account events.
 */
export function auditSave(
  db: DatabaseSync,
  book: string,
  user: string,
  label: string,
  rev: number,
  changed: string[],
  now = Date.now(),
) {
  const automatic =
    label === "Autosave" || label === "Universe" || label === "Comment";
  if (automatic && !changed.length) return;
  const open = automatic
    ? db
        .prepare(
          "SELECT rowid,action,detail FROM audit WHERE book=? AND actor=? AND action LIKE ? AND stamp>? ORDER BY stamp DESC,rowid DESC LIMIT 1",
        )
        .get(book, user, label + " #%", now - 3600000)
    : undefined;
  if (!open) {
    const detail = changed.join(separator) || "No content changes";
    return audit(db, book, user, label + " #" + rev, detail);
  }
  let detail = String(open.detail);
  for (const item of changed)
    if (
      !(separator + detail + separator).includes(separator + item + separator)
    )
      detail += separator + item;
  const first = /#\d+/.exec(String(open.action))![0];
  db.prepare("UPDATE audit SET action=?,detail=? WHERE rowid=?").run(
    label + " " + first + "–#" + rev,
    detail.slice(0, 2000),
    open.rowid,
  );
}
/** Entries about writing rather than accounts, sign-ins and backups. */
export const edits =
  "(action LIKE '% #%' OR action IN ('Universe','Uploaded','Removed media','Shared draft','Closed shared draft'))";
/** Entries about the people of one project, for its co-owners. */
const people = "action IN ('Created','Account','Reader link','Invitation')";
/**
 * `lead` leaves out what is about the workspace: sign-ins, backups and the
 * owner's connections. That is only for the owner, whichever project is open.
 */
export function auditLog(
  db: DatabaseSync,
  book: string,
  show = "",
  before = Number.MAX_SAFE_INTEGER,
  lead = false,
) {
  return db
    .prepare(
      "SELECT rowid AS id,* FROM audit WHERE " +
        (lead ? `book=? AND (${edits} OR ${people})` : "book IN (?, '*')") +
        " AND rowid<?" +
        (show === "edits"
          ? " AND " + edits
          : show === "account"
            ? " AND NOT " + edits
            : "") +
        " ORDER BY rowid DESC LIMIT 200",
    )
    .all(book, before);
}
/**
 * What a save changed, by name. Scenes and entries are followed by their id, so
 * adding a chapter doesn't list every scene that got a new number after it.
 */
export function changes(a: Project, b: Project) {
  if (a === b) return [];
  const list: string[] = [];
  function compare<T extends { id: string }>(
    kind: string,
    old: readonly T[],
    next: readonly T[],
    oldName: (x: T) => string,
    name: (x: T) => string,
  ) {
    const left = new Map(old.map((x) => [x.id, x]));
    const added: string[] = [],
      changed: string[] = [];
    for (const x of next) {
      const before = left.get(x.id);
      left.delete(x.id);
      if (!before) added.push("Added " + name(x));
      else if (!same(before, x)) changed.push(name(x));
    }
    const removed = [...left.values()].map((x) => "Removed " + oldName(x));
    for (const [group, verb] of [
      [changed, "Changed"],
      [added, "Added"],
      [removed, "Removed"],
    ] as const)
      if (group.length > 12) list.push(verb + " " + group.length + " " + kind);
      else list.push(...group);
  }
  const scenes = (p: Project) => {
    const rows = outline(p);
    const names = new Map(
      rows.map((r) => [
        r.scene,
        "Scene " + r.n + "." + (r.si + 1) + " " + r.scene.title,
      ]),
    );
    return [rows.map((r) => r.scene), (x: Scene) => names.get(x)!] as const;
  };
  const [oldScenes, oldName] = scenes(a),
    [newScenes, newName] = scenes(b);
  compare("scenes", oldScenes, newScenes, oldName, newName);
  const entry = (e: Entry) => "Codex " + e.title + " · " + e.id.slice(0, 6);
  compare("Codex entries", a.entries, b.entries, entry, entry);
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (key === "acts" || key === "entries") continue;
    const before = a[key as keyof Project],
      after = b[key as keyof Project];
    if (before === undefined && after !== undefined) list.push("Added " + key);
    else if (before !== undefined && after === undefined)
      list.push("Removed " + key);
    else if (!same(before, after)) list.push(key);
  }
  const structure = (p: Project) =>
    p.acts.map((act) => [
      act.title,
      act.chapters.map((c) => [c.title, c.recap, c.scenes.map((x) => x.id)]),
    ]);
  if (a.acts !== b.acts && !same(structure(a), structure(b)))
    list.push("Structure");
  return list;
}
