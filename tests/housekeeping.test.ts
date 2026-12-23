import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeUnfinished } from "../server/backupFiles.ts";
import {
  auditDays,
  auditFailure,
  compact,
  failuresPerDay,
  housekeeping,
  pruneAudit,
} from "../server/housekeeping.ts";
import { closeIndex, passages, useIndex } from "../server/memory.ts";
import { startApp, type RunningApp } from "./inProcess.ts";

const DAY = 86400000;
const actions = (app: RunningApp, where = "1") =>
  app.store.db
    .prepare("SELECT action FROM audit WHERE " + where + " ORDER BY rowid")
    .all()
    .map((row) => String(row.action));
function write(app: RunningApp, days: number, action: string, book = "main") {
  app.store.db
    .prepare("INSERT INTO audit VALUES(?,?,'ann',?,'')")
    .run(Date.now() - days * DAY, book, action);
}

test("saves leave the log after 90 days, account events after a year", async () => {
  const app = await startApp();
  try {
    const { db } = app.store;
    db.exec("DELETE FROM audit");
    for (const days of [1, 89, 91, 364, 366]) {
      write(app, days, "Autosave #" + days);
      write(app, days, "Uploaded " + days, "gone");
      write(app, days, "Sign in " + days, "*");
    }
    write(app, 91, "Uploaded");
    assert.equal(await pruneAudit(db, 0), 0);
    assert.equal(await pruneAudit(db), 6);
    assert.deepEqual(actions(app), [
      "Autosave #1",
      "Uploaded 1",
      "Sign in 1",
      "Autosave #89",
      "Uploaded 89",
      "Sign in 89",
      "Uploaded 91",
      "Sign in 91",
      "Uploaded 364",
      "Sign in 364",
    ]);
    // A longer time for saves holds for the rest as well.
    write(app, 390, "Sign in", "*");
    assert.equal(await pruneAudit(db, 400), 0);
    // More rows than one step removes.
    const add = db.prepare(
      "INSERT INTO audit VALUES(1,'main','ann','Autosave #1','')",
    );
    db.exec("BEGIN");
    for (let i = 0; i < 4500; i++) add.run();
    db.exec("COMMIT");
    assert.equal(await pruneAudit(db, 400), 4500);
  } finally {
    await app.stop();
  }
});

test("AUDIT_DAYS is a whole number of days", () => {
  assert.deepEqual(
    [undefined, "", "30", "0"].map((x) => auditDays(x)),
    [90, 90, 30, 0],
  );
  for (const wrong of ["-1", "1.5", "a year"])
    assert.throws(() => auditDays(wrong), /AUDIT_DAYS/);
});

test("failed sign-ins from one address share an entry with their number", async () => {
  const app = await startApp();
  try {
    const { db } = app.store;
    const now = Date.now();
    const rows = () =>
      db
        .prepare(
          "SELECT actor,detail FROM audit WHERE action='Sign-in failed' ORDER BY rowid",
        )
        .all()
        .map((row) => row.actor + ": " + row.detail);
    const wrong = "Wrong username or password";
    auditFailure(db, "ann", wrong, "::ffff:10.0.0.1", now);
    assert.deepEqual(rows(), ["ann: " + wrong + " · 10.0.0.1"]);
    for (const name of [
      "ann",
      "ben",
      "ben",
      "c, d · 9 attempts",
      "e",
      "f",
      "g",
      "h",
    ])
      auditFailure(db, name, wrong, "10.0.0.1", now);
    auditFailure(db, "ann", wrong, "10.0.0.11", now);
    assert.deepEqual(rows(), [
      `ann: ${wrong} · 10.0.0.1 · 9 attempts · also as ben, c d 9 attempts, e, f, g`,
      `ann: ${wrong} · 10.0.0.11`,
    ]);
    // One network, many addresses.
    for (let i = 1; i < 9; i++)
      auditFailure(db, "ann", wrong, "2001:db8:1:2::" + i, now);
    assert.equal(rows().length, 3);
    assert.match(rows()[2], / · 8 attempts$/);
    // The next day starts a new entry.
    auditFailure(db, "ann", wrong, "10.0.0.1", now + DAY + 1);
    assert.equal(rows().length, 4);
    // Strangers from everywhere cannot fill the log.
    for (let i = 0; i < 400; i++)
      auditFailure(db, "ann", wrong, "10.1." + (i >> 8) + "." + (i & 255), now);
    assert.equal(rows().length, failuresPerDay + 1);
    assert.match(rows().at(-1)!, / · further addresses · \d+ attempts$/);
  } finally {
    await app.stop();
  }
});

test("wrong passwords over HTTP end up in one entry", async () => {
  const app = await startApp();
  try {
    for (let i = 0; i < 4; i++)
      assert.equal(
        (
          await app.call("/api/login", "", {
            name: "ann",
            password: "wrong" + i,
          })
        ).status,
        401,
      );
    assert.deepEqual(actions(app, "book='*'"), ["Sign-in failed"]);
    const owner = await app.login();
    const log = await (await app.call("/api/audit", owner)).text();
    assert.match(log, /127\.0\.0\.1 · 4 attempts/);
    assert.ok(!log.includes("wrong0"));
  } finally {
    await app.stop();
  }
});

test("the daily round removes old timings and search data of deleted text", async () => {
  const app = await startApp();
  const dir = mkdtempSync(join(tmpdir(), "orchard-index-"));
  try {
    const { db } = app.store;
    const { createHash } = await import("node:crypto");
    const hash = (text: string) =>
      createHash("sha256").update(text).digest("hex");
    const { rev, project } = app.store.load()!;
    project.acts[0].chapters[0].scenes[0].body = "Still here";
    app.store.save(rev, project, "Autosave");
    useIndex(join(dir, "memory.sqlite"));
    const vectors = new DatabaseSync(join(dir, "memory.sqlite"));
    const add = vectors.prepare("INSERT INTO embeddings VALUES(?,?)");
    const [kept] = passages(app.store.head()!.project);
    for (const text of [kept.text, "A deleted scene"])
      add.run(hash(text), Buffer.alloc(8));
    const time = db.prepare(
      "INSERT INTO measurements VALUES('main','m',?,1,1,1)",
    );
    for (const days of [1, 89, 91]) time.run(Date.now() - days * DAY);
    await housekeeping({
      store: app.store,
      queue: db,
      media: app.services.media,
    }).run();
    assert.deepEqual(
      vectors
        .prepare("SELECT hash FROM embeddings")
        .all()
        .map((row) => row.hash),
      [hash(kept.text)],
    );
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM measurements").get()!.n,
      2,
    );
    vectors.close();
  } finally {
    closeIndex();
    await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("backups that were never finished are removed after a day", () => {
  const dir = mkdtempSync(join(tmpdir(), "orchard-unfinished-"));
  try {
    const old = [
      "writer-2026-12-20.sqlite",
      "writer-2026-12-21.sqlite.partial",
      "writer-manual-1797580800000.sqlite.partial",
      "writer-manual-1797580800000.sqlite.partial-journal",
      "my notes.sqlite.partial",
    ];
    for (const name of [...old, "writer-2026-12-23.sqlite.partial"])
      writeFileSync(join(dir, name), "x");
    mkdirSync(join(dir, ".verify-aB3dE6"));
    writeFileSync(join(dir, ".verify-aB3dE6", "workspace.sqlite"), "x");
    for (const name of [...old, ".verify-aB3dE6"])
      utimesSync(join(dir, name), new Date(), Date.now() / 1000 - 2 * 86400);
    removeUnfinished(dir);
    assert.deepEqual(readdirSync(dir).sort(), [
      "my notes.sqlite.partial",
      "writer-2026-12-20.sqlite",
      "writer-2026-12-23.sqlite.partial",
    ]);
    removeUnfinished(join(dir, "missing"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("free space is returned only when that is quick and safe", async () => {
  const app = await startApp();
  try {
    const { db } = app.store;
    const pages = () =>
      Number(db.prepare("PRAGMA page_count").get()!.page_count);
    assert.equal(compact(db), false);
    db.prepare("INSERT INTO media VALUES('main','x','','',?)").run(
      Buffer.alloc(3e6),
    );
    db.exec("DELETE FROM media");
    db.exec("INSERT INTO rooms VALUES('main','s','1',x'00')");
    const before = pages();
    assert.equal(compact(db), false, "a shared draft is open");
    db.exec("DELETE FROM rooms");
    assert.equal(compact(db), true);
    assert.ok(pages() < before / 4);
    const { rev, project } = app.store.load()!;
    assert.ok(app.store.save(rev, { ...project, title: "After" }, "Autosave"));
  } finally {
    await app.stop();
  }
});
