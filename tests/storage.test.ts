import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { openStore, readRevision } from "../server/storage.ts";
import { migrate, version } from "../server/migrate.ts";
import { restore, status } from "../server/database.ts";
import { apply, diff } from "../shared/patch.ts";
import {
  externalize,
  referenced,
  selfContained,
  sniff,
} from "../server/media.ts";
import { withVoiceFiles, readInline } from "../shared/voice.ts";
import { blank, id, newChapter, outline } from "../shared/model.ts";
import { line } from "../shared/game.ts";

const temp = () => mkdtempSync(join(tmpdir(), "so-storage-"));
const wav = (n = 64) => {
  const bytes = new Uint8Array(44 + n);
  bytes.set(new TextEncoder().encode("RIFF"), 0);
  bytes.set(new TextEncoder().encode("WAVE"), 8);
  for (let i = 44; i < bytes.length; i++) bytes[i] = i % 251;
  return bytes;
};
const dataUri = (bytes: Uint8Array, mime = "audio/wav") =>
  "data:" + mime + ";base64," + Buffer.from(bytes).toString("base64");

test("patches rebuild projects from changed paths and keyed arrays", () => {
  const a = blank();
  a.entries.push(
    {
      id: "e1",
      title: "Nell",
      category: "Characters",
      tags: [],
      aliases: [],
      body: "",
      always: false,
      manual: false,
    },
    {
      id: "e2",
      title: "Ivo",
      category: "Characters",
      tags: [],
      aliases: [],
      body: "",
      always: false,
      manual: false,
    },
  );
  const b = structuredClone(a);
  outline(b)[0].scene.body = "<p>The tide came in.</p>";
  b.entries.reverse();
  b.entries[0].body = "A courier";
  b.entries.push({ ...b.entries[1], id: "e3", title: "Mara" });
  b.acts[0].chapters.push(newChapter());
  delete (b as any).snippets;
  b.goal = 500;
  const ops = diff(a, b);
  assert.deepEqual(
    apply(a, JSON.parse(JSON.stringify(ops))),
    JSON.parse(JSON.stringify(b)),
  );
  // An edit inside one scene only sends that scene's body.
  const c = structuredClone(a);
  outline(c)[0].scene.body = "Changed";
  const small = diff(a, c);
  assert.equal(small.length, 1);
  assert.deepEqual(small[0].p.slice(-1), ["body"]);
  // Patches never reach outside the project or invent items.
  assert.throws(() => apply(a, [{ p: ["__proto__", "x"], v: 1 }]));
  assert.throws(() =>
    apply(a, [{ p: ["entries"], ids: ["missing"], items: {} }]),
  );
  assert.throws(() => apply(a, [{ p: ["acts", 9, "title"], v: "x" }]));
  assert.throws(() => apply(a, "nope"));
});

test("embedded recordings and portraits move to media and back", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE media(book TEXT,id TEXT,title TEXT,mime TEXT,body BLOB,PRIMARY KEY(book,id))",
  );
  const p: any = blank();
  const sound = dataUri(wav());
  p.game = {
    variables: [],
    quests: [],
    lines: [
      {
        ...line("s"),
        audio: sound,
        takes: { "": { audio: sound }, el: { audio: sound } },
      },
    ],
  };
  p.entries.push({
    id: "e",
    title: "Nell",
    category: "Characters",
    tags: [],
    aliases: [],
    body: "",
    always: false,
    manual: false,
    portrait: dataUri(
      new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
      "image/png",
    ),
  });
  assert.equal(externalize(db, "main", p), 4);
  assert.match(p.game.lines[0].audio, /^media:[a-f0-9]{32}$/);
  assert.equal(p.game.lines[0].takes.el.audio, p.game.lines[0].audio);
  assert.equal(referenced(p).size, 2);
  assert.equal(
    Number(db.prepare("SELECT count(*) AS n FROM media").get()!.n),
    2,
  );
  let text = "";
  for await (const piece of selfContained(db, "main", p).pieces())
    text += piece;
  assert.equal(JSON.parse(text).game.lines[0].audio, sound);
});

test("revisions are compressed, legacy rows are compacted and history thins by age", () => {
  const dir = temp();
  const file = join(dir, "test.sqlite");
  let store = openStore(file);
  try {
    const { project } = store.load()!;
    // A pre-upgrade revision with an embedded recording, stored as text.
    const legacy: any = structuredClone(project);
    legacy.title = "Legacy";
    legacy.game = {
      variables: [],
      quests: [],
      lines: [{ ...line("s"), audio: dataUri(wav(4096)) }],
    };
    store.db
      .prepare("INSERT INTO revisions(created,label,body,book) VALUES(?,?,?,?)")
      .run(
        new Date().toISOString(),
        "Autosave",
        JSON.stringify(legacy),
        "main",
      );
    // 0.9.1 left the database at version 1, before compression.
    store.db.exec("DROP TABLE lockouts; PRAGMA user_version=1");
    store.close();
    store = openStore(file);
    const row = store.db
      .prepare("SELECT body FROM revisions ORDER BY id DESC LIMIT 1")
      .get()!;
    assert(row.body instanceof Uint8Array);
    const stored = readRevision(row.body);
    assert.match(stored.game.lines[0].audio, /^media:/);
    assert.equal(store.load()!.project.title, "Legacy");
    // A copy of the database as it was is kept, once.
    const copies = readdirSync(dir).filter((f) =>
      f.startsWith("test.sqlite.v1-"),
    );
    assert.equal(copies.length, 1);
    const old = new DatabaseSync(join(dir, copies[0]), { readOnly: true });
    try {
      assert.equal(
        old
          .prepare("SELECT count(*) n FROM revisions WHERE typeof(body)='text'")
          .get()!.n,
        1,
      );
    } finally {
      old.close();
    }

    // Old autosaves: many in one hour two days ago and one per day for months.
    const insert = store.db.prepare(
      "INSERT INTO revisions(created,label,body,book) VALUES(?,?,?,'main')",
    );
    const body = store.db
      .prepare("SELECT body FROM revisions ORDER BY id DESC LIMIT 1")
      .get()!.body;
    const now = Date.now();
    for (let d = 120; d >= 1; d--)
      insert.run(new Date(now - d * 86400000).toISOString(), "Autosave", body);
    for (let i = 0; i < 30; i++)
      insert.run(
        new Date(now - 2 * 86400000 + i * 1000).toISOString(),
        "Autosave",
        body,
      );
    insert.run(new Date(now - 200 * 86400000).toISOString(), "Snapshot", body);
    for (let i = 0; i < 60; i++)
      insert.run(
        new Date(now - 60000 + i * 100).toISOString(),
        "Autosave",
        body,
      );
    const removed = store.prune("main");
    assert(removed > 0);
    const left = store.db
      .prepare(
        "SELECT created,label FROM revisions WHERE book='main' ORDER BY id",
      )
      .all() as { created: string; label: string }[];
    const automatic = left.filter((r) => r.label === "Autosave");
    // Nothing automatic survives past 90 days, snapshots always do.
    assert(
      automatic.every(
        (r) => now - Date.parse(r.created) <= 90 * 86400000 + 1000,
      ),
    );
    assert(left.some((r) => r.label === "Snapshot"));
    // At most one autosave per hour outside the newest 50.
    const older = automatic.slice(0, -50).map((r) => r.created.slice(0, 13));
    assert.equal(new Set(older).size, older.length);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("failed schema upgrades reuse the original copy and reject a changed copy", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "so-migration-"));
  const file = join(dir.path, "test.sqlite");
  using db = new DatabaseSync(file);
  db.exec("CREATE TABLE revisions(id INTEGER PRIMARY KEY, body TEXT)");
  const good = ["CREATE TABLE extras(id INT)"];
  const fail = () => migrate(db, file, [...good, "INVALID"]);
  const copies = (from: number) =>
    readdirSync(dir.path).filter((f) =>
      f.startsWith("test.sqlite.v" + from + "-"),
    );
  assert.throws(fail, /syntax error/);
  const originals = copies(0);
  assert.equal(originals.length, 1);
  assert.throws(fail, /syntax error/);
  assert.deepEqual(copies(0), originals);
  const copy = join(dir.path, originals[0]);
  const before = readFileSync(copy);
  {
    using changed = new DatabaseSync(copy);
    changed.exec("INSERT INTO revisions(body) VALUES('changed')");
  }
  const run = () => migrate(db, file, good);
  assert.throws(run, /Pre-upgrade copy missing or changed/);
  rmSync(copy);
  assert.throws(run, /Restore .*test\.sqlite\.v0-/);
  assert.equal(version(db), 0);
  writeFileSync(copy, before);
  run();
  assert.deepEqual(copies(0), originals);
  assert.equal(version(db), 1);
  migrate(db, file, [...good, "CREATE TABLE more(id INT)"]);
  assert.equal(copies(1).length, 1);
  // An older release refuses the database instead of misreading it.
  assert.throws(run, /Newer database/);
});

test("a copy from before an upgrade is whole, or doesn't have the name of one", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "so-cut-copy-"));
  const file = join(dir.path, "test.sqlite");
  {
    using db = new DatabaseSync(file);
    db.exec(`
CREATE TABLE revisions(id INTEGER PRIMARY KEY, body BLOB);
WITH n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<60)
INSERT INTO revisions(body) SELECT randomblob(1000000) FROM n;`);
  }
  const code = `
import { DatabaseSync } from "node:sqlite";
import { migrate } from "./server/migrate.ts";
migrate(new DatabaseSync(process.argv[1]), process.argv[1], ["CREATE TABLE extras(id INT)"]);`;
  const copies = () =>
    readdirSync(dir.path).filter((name) => name.includes(".v0-"));
  const whole = (name: string) => {
    using db = new DatabaseSync(join(dir.path, name), { readOnly: true });
    assert.equal(db.prepare("PRAGMA quick_check").get()!.quick_check, "ok");
    assert.equal(db.prepare("SELECT count(*) n FROM revisions").get()!.n, 60);
  };
  // Killed as soon as the copy begins.
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", code, file],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  const ended = once(child, "exit");
  while (!copies().length && child.exitCode === null)
    await new Promise((done) => setTimeout(done, 1));
  child.kill("SIGKILL");
  assert.deepEqual(await ended, [null, "SIGKILL"]);
  assert.ok(copies().length);
  for (const name of copies()) if (name.endsWith(".sqlite")) whole(name);
  // What is left of it goes at the next start.
  using db = new DatabaseSync(file);
  migrate(db, file, ["CREATE TABLE extras(id INT)"]);
  assert.equal(version(db), 1);
  const [name, ...others] = copies();
  assert.match(name, /\.v0-\d+\.sqlite$/);
  assert.deepEqual(others, []);
  whole(name);
});

/**
 * A database as release `from` left it: 0 before numbered upgrades, 1 in 0.9.1.
 * Converting the row `stuck` fails like a full disk would.
 */
function legacy(file: string, from: 0 | 1, bodies: string[], stuck = 0) {
  using db = new DatabaseSync(file);
  db.exec(
    "CREATE TABLE revisions(id INTEGER PRIMARY KEY, created TEXT, label TEXT, body TEXT)",
  );
  if (from)
    db.exec(`
CREATE TABLE audit(stamp INTEGER,book TEXT,actor TEXT,action TEXT,detail TEXT);
CREATE TABLE media(book TEXT,id TEXT,title TEXT,mime TEXT,body BLOB,PRIMARY KEY(book,id));
CREATE TABLE writers(name TEXT PRIMARY KEY,role TEXT,salt TEXT,digest BLOB);
INSERT INTO writers VALUES('mara','editor','','');
PRAGMA user_version=1`);
  const insert = db.prepare(
    "INSERT INTO revisions(created,label,body) VALUES('now','Autosave',?)",
  );
  for (const body of bodies) insert.run(body);
  if (stuck)
    db.exec(
      "CREATE TRIGGER stuck BEFORE UPDATE ON revisions WHEN old.id=" +
        stuck +
        " BEGIN SELECT RAISE(ABORT,'Disk full'); END",
    );
}

for (const from of [0, 1] as const) {
  test(`a failed conversion from version ${from} resumes from one original copy`, () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "so-compression-"));
    const file = join(dir.path, "test.sqlite");
    const copies = () =>
      readdirSync(dir.path).filter(
        (f) => f.startsWith("test.sqlite.") && f.endsWith(".sqlite"),
      );
    const body = JSON.stringify(blank());
    legacy(file, from, Array(26).fill(body), 26);

    // The first batch commits before the second batch fails.
    assert.throws(() => openStore(file), /Disk full/);
    const originals = copies();
    assert.equal(originals.length, 1);
    assert.ok(originals[0].startsWith("test.sqlite.v" + from + "-"));
    const copy = join(dir.path, originals[0]);
    const before = readFileSync(copy);
    assert.throws(() => openStore(file), /Disk full/);
    assert.deepEqual(copies(), originals);

    {
      using repair = new DatabaseSync(file);
      // Partly converted revisions are already out of reach of 0.9.1.
      assert.ok(version(repair) > 1);
      assert.equal(
        repair
          .prepare("SELECT count(*) n FROM revisions WHERE typeof(body)='blob'")
          .get()!.n,
        25,
      );
      repair.exec("DROP TRIGGER stuck");
    }
    const store = openStore(file);
    try {
      assert.equal(store.load()!.rev, 26);
      assert.equal(
        store.db
          .prepare("SELECT count(*) n FROM revisions WHERE typeof(body)='text'")
          .get()!.n,
        0,
      );
      assert.equal(
        store.db.prepare("SELECT count(*) n FROM writers").get()!.n,
        from,
      );
    } finally {
      store.close();
    }
    openStore(file).close();
    assert.deepEqual(copies(), originals);
    assert.deepEqual(readFileSync(copy), before);
    using original = new DatabaseSync(copy, { readOnly: true });
    assert.equal(
      original
        .prepare("SELECT count(*) n FROM revisions WHERE typeof(body)='text'")
        .get()!.n,
      26,
    );
    assert.equal(version(original), from);
  });
}

test("rollback refuses the same changed snapshot that blocked migration", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "so-changed-copy-"));
  const file = join(dir.path, "writer.sqlite");
  legacy(file, 1, [JSON.stringify(blank())], 1);
  assert.throws(() => openStore(file), /Disk full/);
  const before = status(file);
  const copy = file + ".v1-" + before[1] + ".sqlite";
  {
    using changed = new DatabaseSync(copy);
    changed.exec("DROP TRIGGER stuck; UPDATE revisions SET label='changed'");
    assert.equal(
      changed.prepare("PRAGMA quick_check").get()!.quick_check,
      "ok",
    );
  }
  assert.throws(() => openStore(file), /missing or changed/);
  assert.throws(() => restore(file, ...before), /missing or changed/);
  using live = new DatabaseSync(file);
  assert.ok(version(live) > 1);
  assert.equal(
    live.prepare("SELECT label FROM revisions").get()!.label,
    "Autosave",
  );
});

test("a rolled back deployment gets its database from before the upgrade", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "so-rollback-"));
  const file = join(dir.path, "writer.sqlite");
  const body = JSON.stringify(blank());
  legacy(file, 1, [body, body]);
  const since = Date.now();
  // Nothing ran yet, so there is nothing to undo.
  assert.equal(restore(file, 1, since), undefined);
  openStore(file).close();
  // A finished upgrade has no automatic rollback. The manual command takes
  // the exact timestamp from the operator's chosen filename.
  assert.equal(restore(file), undefined);
  const copy = readdirSync(dir.path).find((f) =>
    f.startsWith("writer.sqlite.v1-"),
  )!;
  const result = restore(file, 1, Number(copy.split("-")[1].split(".")[0]))!;
  {
    using db = new DatabaseSync(file);
    assert.equal(version(db), 1);
    assert.equal(
      db
        .prepare("SELECT count(*) n FROM revisions WHERE typeof(body)='text'")
        .get()!.n,
      2,
    );
    using kept = new DatabaseSync(result.aside, { readOnly: true });
    assert.ok(version(kept) > 1, "the upgraded database is kept");
  }
  // A copy from an earlier deployment is never put back.
  openStore(file).close();
  assert.throws(() => restore(file, 1, Date.now() + 1), /copy is missing/);
  // The next attempt upgrades normally.
  openStore(file).close();
});

test("saving moves media out and shares portraits with linked projects", () => {
  const dir = temp();
  try {
    const store = openStore(join(dir, "t.sqlite"));
    const { rev, project } = store.load()!;
    project.entries.push({
      id: id(),
      title: "Nell",
      category: "Characters",
      tags: [],
      aliases: [],
      body: "",
      always: false,
      manual: false,
      shared: true,
      portrait: dataUri(new Uint8Array(40).fill(7), "image/png"),
    });
    const sibling = store.create("Book two", "main");
    const next = store.save(rev, project, "Autosave")!;
    assert(next);
    const saved = store.load()!.project;
    assert.match(saved.entries[0].portrait!, /^media:/);
    const other = store.load(undefined, sibling)!.project;
    assert.equal(other.entries[0].portrait, saved.entries[0].portrait);
    const media = store.db
      .prepare("SELECT book FROM media ORDER BY book")
      .all()
      .map((r) => r.book);
    assert.deepEqual(media.sort(), ["main", sibling].sort());
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Godot exports write recordings as files beside game.json", async () => {
  const take = wav(),
    l = { ...line("s"), audio: dataUri(take) },
    m = {
      ...line("s"),
      audio: "media:" + "a".repeat(32),
      takes: { "fr-CA": { audio: "media:" + "b".repeat(32) } },
    };
  l.takes = { "": { audio: l.audio } };
  const game: any = { variables: [], quests: [], lines: [l, m] };
  const out = await withVoiceFiles(
    game,
    readInline(async (value) => {
      if (value.includes("b")) throw Error("gone");
      return { bytes: new Uint8Array([79, 103, 103, 83]), mime: "audio/ogg" };
    }),
  );
  assert.equal(out.game.lines[0].audio, "vo/" + l.id + ".default.wav");
  assert.equal(out.game.lines[0].takes![""].audio, out.game.lines[0].audio);
  assert.equal(out.game.lines[1].audio, "vo/" + m.id + ".default.ogg");
  assert.equal(out.game.lines[1].takes!["fr-CA"].audio, undefined);
  assert.deepEqual(out.missing, [m.id]);
  assert.deepEqual(
    Object.keys(out.files).sort(),
    [out.game.lines[0].audio, out.game.lines[1].audio].sort(),
  );
  assert.deepEqual([...out.files[out.game.lines[0].audio!]], [...take]);
  // The original game is untouched.
  assert.match(game.lines[0].audio, /^data:/);
});

test("media uploads accept images and the audio formats Godot plays", () => {
  assert.equal(sniff(Buffer.from(wav())), "audio/wav");
  assert.equal(sniff(Buffer.from("OggS\0\0\0\0\0\0\0\0")), "audio/ogg");
  assert.equal(
    sniff(Buffer.from("ID3\x04\0\0\0\0\0\0\0\0", "latin1")),
    "audio/mpeg",
  );
  assert.equal(
    sniff(Buffer.from([0xff, 0xfb, 0x90, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
    "audio/mpeg",
  );
  assert.equal(
    sniff(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0])),
    "",
  );
  assert.equal(
    sniff(Buffer.from("89504e470d0a1a0a00000000", "hex")),
    "image/png",
  );
});

test("publication rolls back room closure if the snapshot fails", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orchard-room-"));
  const store = openStore(join(dir, "writer.sqlite"));
  const { db } = store;
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { rev, project } = store.load()!;
  const scene = outline(project)[0].scene;
  const revision = Number(
    db
      .prepare("INSERT INTO rooms VALUES(?,?,?,?)")
      .run("main", scene.id, String(rev), Buffer.from("shared"))
      .lastInsertRowid,
  );
  const close = { scene: scene.id, revision };
  scene.body = "Published";
  const publish = (stamp = close) =>
    store.save(rev, project, "Snapshot", "main", "owner", stamp);
  assert.equal(publish({ ...close, revision: revision + 1 }), null);
  db.exec(
    "CREATE TRIGGER reject_snapshot BEFORE INSERT ON revisions BEGIN SELECT RAISE(ABORT,'Disk full'); END",
  );
  assert.throws(() => publish(), /Disk full/);
  assert.equal(store.load()!.rev, rev);
  assert.ok(db.prepare("SELECT 1 FROM rooms WHERE rowid=?").get(revision));
  db.exec("DROP TRIGGER reject_snapshot");
  assert.ok(publish());
  assert.equal(db.prepare("SELECT 1 FROM rooms").get(), undefined);
});
