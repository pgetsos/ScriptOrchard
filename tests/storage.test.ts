import { test } from "node:test";
import assert from "node:assert/strict";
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
import { migrate } from "../server/migrate.ts";
import { apply, diff } from "../server/patch.ts";
import { externalize, internalize, referenced } from "../server/media.ts";
import { withVoiceFiles, readInline } from "../server/voice.ts";
import { sniff } from "../server/services.ts";
import { blank, id, newChapter, outline } from "../server/model.ts";
import { line } from "../server/game.ts";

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

test("embedded recordings and portraits move to media and back", () => {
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
  internalize(db, "main", p);
  assert.equal(p.game.lines[0].audio, sound);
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
      f.startsWith("test.sqlite.pre-compression-"),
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
    const removed = store.prune("main", now);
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
  const fail = () =>
    migrate(db, file, ["CREATE TABLE extras(id INT)", "INVALID"]);
  const copies = () =>
    readdirSync(dir.path).filter((f) => f.startsWith("test.sqlite.v0-"));
  assert.throws(fail, /syntax error/);
  const originals = copies();
  assert.equal(originals.length, 1);
  assert.throws(fail, /syntax error/);
  assert.deepEqual(copies(), originals);
  const copy = join(dir.path, originals[0]);
  const before = readFileSync(copy);
  {
    using changed = new DatabaseSync(copy);
    changed.exec("INSERT INTO revisions(body) VALUES('changed')");
  }
  assert.throws(() => migrate(db, file), /Pre-upgrade copy missing or changed/);
  rmSync(copy);
  assert.throws(() => migrate(db, file), /Restore .*test\.sqlite\.v0-/);
  assert.equal(db.prepare("PRAGMA user_version").get()!.user_version, 0);
  writeFileSync(copy, before);
  migrate(db, file);
  assert.deepEqual(copies(), originals);
  assert.equal(db.prepare("PRAGMA user_version").get()!.user_version, 1);
  migrate(db, file, ["", "CREATE TABLE extras(id INT)"]);
  assert.equal(
    readdirSync(dir.path).filter((f) => f.startsWith("test.sqlite.v1-")).length,
    1,
  );
});

for (const numbered of [true, false]) {
  test(`failed compression retries keep one original copy ${numbered ? "with" : "without"} a numbered upgrade`, () => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "so-compression-"));
    const file = join(dir.path, "test.sqlite");
    const copies = () =>
      readdirSync(dir.path).filter(
        (f) => f.startsWith("test.sqlite.") && f.endsWith(".sqlite"),
      );
    const body = JSON.stringify(blank());
    {
      using db = new DatabaseSync(file);
      if (!numbered) migrate(db, file);
      db.exec(
        "CREATE TABLE revisions(id INTEGER PRIMARY KEY, created TEXT, label TEXT, body TEXT)",
      );
      const insert = db.prepare(
        "INSERT INTO revisions(created,label,body) VALUES('now','Autosave',?)",
      );
      for (let i = 0; i < 25; i++) insert.run(body);
      insert.run("invalid");
    }

    // The first batch commits before the malformed second batch fails.
    assert.throws(() => openStore(file), SyntaxError);
    const originals = copies();
    assert.equal(originals.length, 1);
    assert.ok(
      originals[0].startsWith(
        numbered ? "test.sqlite.v0-" : "test.sqlite.pre-compression-",
      ),
    );
    const copy = join(dir.path, originals[0]);
    const before = readFileSync(copy);
    assert.throws(() => openStore(file), SyntaxError);
    assert.deepEqual(copies(), originals);

    {
      using repair = new DatabaseSync(file);
      assert.equal(
        repair
          .prepare("SELECT count(*) n FROM revisions WHERE typeof(body)='blob'")
          .get()!.n,
        25,
      );
      repair.prepare("UPDATE revisions SET body=? WHERE id=26").run(body);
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
    assert.equal(
      original.prepare("PRAGMA user_version").get()!.user_version,
      numbered ? 0 : 1,
    );
  });
}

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
