import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readSync, unlinkSync } from "node:fs";
import { outline, type Project } from "./model.ts";
import { log } from "./log.ts";
const upgrades = [
  `
CREATE TABLE audit(stamp INTEGER,book TEXT,actor TEXT,action TEXT,detail TEXT);
CREATE INDEX audit_book ON audit(book,stamp);
CREATE TABLE factors(name TEXT PRIMARY KEY,secret BLOB,counter INTEGER,codes TEXT);
CREATE TABLE media(book TEXT,id TEXT,title TEXT,mime TEXT,body BLOB,PRIMARY KEY(book,id));
CREATE TABLE rooms(book TEXT,scene TEXT,base TEXT,state BLOB,PRIMARY KEY(book,scene));
`,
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
function saveUpgradeCopy(db: DatabaseSync, path: string, label: string) {
  if (
    db.prepare("SELECT 1 FROM sqlite_master WHERE name='pending_upgrade'").get()
  ) {
    const pending = db
      .prepare("SELECT suffix, digest FROM pending_upgrade")
      .get();
    const suffix = String(pending?.suffix);
    if (!/^\.(v\d+|pre-compression)-\d+\.sqlite$/.test(suffix))
      throw Error("Invalid pre-upgrade copy filename in pending_upgrade");
    const copy = path + suffix;
    if (!existsSync(copy) || checksum(copy) !== pending?.digest)
      throw Error(
        `Pre-upgrade copy missing or changed. Restore ${copy} before retrying.`,
      );
    return;
  }

  const suffix = "." + label + "-" + Date.now() + ".sqlite";
  const copy = path + suffix;
  closeSync(openSync(copy, "wx", 0o600));
  try {
    db.prepare("VACUUM INTO ?").run(copy);
    const snapshot = new DatabaseSync(copy, { readOnly: true });
    try {
      if (snapshot.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
        throw Error("Pre-upgrade copy failed integrity check");
    } finally {
      snapshot.close();
    }
    db.prepare(
      "CREATE TABLE pending_upgrade AS SELECT ? AS suffix, ? AS digest",
    ).run(suffix, checksum(copy));
  } catch (error) {
    unlinkSync(copy);
    throw error;
  }
  log("info", "Saved a pre-upgrade copy", { copy });
}

export function finishUpgrade(db: DatabaseSync) {
  db.exec("DROP TABLE IF EXISTS pending_upgrade");
}

export function migrate(db: DatabaseSync, path: string, steps = upgrades) {
  const n = Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (n > steps.length) throw Error("Newer database. Use a matching release.");
  const existing = db
    .prepare("SELECT 1 FROM sqlite_master WHERE name='revisions'")
    .get();
  const compress =
    !!existing &&
    !!db
      .prepare("SELECT 1 FROM revisions WHERE typeof(body)='text' LIMIT 1")
      .get();
  if (path !== ":memory:" && existing && (n < steps.length || compress))
    saveUpgradeCopy(db, path, n < steps.length ? "v" + n : "pre-compression");
  if (n < steps.length) applySteps(db, n, steps);
  if (!compress) finishUpgrade(db);
  return compress;
}

function applySteps(db: DatabaseSync, n: number, steps: string[]) {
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
