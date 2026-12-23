import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposableSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
import { migrate, upgrades, version } from "../server/migrate.ts";
import { encodeRevision } from "../server/revisions.ts";
import { activityDay, openStore, readStored } from "../server/storage.ts";
import { projectSummary } from "../server/projects.ts";
import { changesSince } from "../server/routes/changes.ts";
import { rehearse } from "../server/verification.ts";
import { blank, newScene, outline, type Project } from "../shared/model.ts";
import { copy, digest } from "../shared/patch.ts";
import { marker, random, randomEdit, sampleBook } from "./random.ts";

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const day = 86400000;
const folder = () => mkdtempDisposableSync(join(tmpdir(), "so-revisions-"));
const rows = (db: DatabaseSync, book = "main") =>
  db
    .prepare(
      "SELECT id,label,base,damaged,length(body) AS bytes FROM revisions WHERE book=? ORDER BY id",
    )
    .all(book) as {
    id: number;
    label: string;
    base: number | null;
    damaged: number;
    bytes: number;
  }[];
/** Puts the time of every revision further back. */
const age = (db: DatabaseSync, ms: number) =>
  db.exec(
    `UPDATE revisions SET created=strftime('%Y-%m-%dT%H:%M:%fZ',created,'-${ms / 1000} seconds')`,
  );

/** What should be stored: every revision of every project, as plain JSON. */
class Expected {
  books = new Map<string, Map<number, Project>>();
  add(book: string, rev: number, project: Project) {
    if (!this.books.has(book)) this.books.set(book, new Map());
    this.books.get(book)!.set(rev, json(project));
  }
  check(db: DatabaseSync) {
    let differences = 0;
    for (const [book, revisions] of this.books) {
      const found = rows(db, book);
      for (const { id, base, damaged } of found) {
        assert.equal(damaged, 0);
        if (base !== null) differences++;
        assert.deepEqual(readStored(db, book, id)!.project, revisions.get(id));
        // A difference builds on a full copy of the same project.
        if (base !== null)
          assert.equal(found.find((r) => r.id === base)?.base, null);
      }
      for (const id of revisions.keys())
        if (!found.some((r) => r.id === id)) revisions.delete(id);
      assert.ok(revisions.size, "a project keeps at least one revision");
    }
    return differences;
  }
}

// REVISION_STEPS=20000 REVISION_SEED=… runs this for longer.
test("every stored revision stays exactly what was saved", () => {
  using dir = folder();
  const file = join(dir.path, "t.sqlite");
  const steps = Number(process.env.REVISION_STEPS || 300);
  const r = random(Number(process.env.REVISION_SEED || 21));
  const expected = new Expected();
  let store = openStore(file),
    differences = 0,
    pruned = 0;
  const head = (book: string) => store.head(book)!;
  const save = (book: string, project: Project, label = "Autosave") => {
    const sent = json(project),
      siblings = store
        .books()
        .filter((b) => b.id !== book && b.universe === store.universe(book))
        .map((b) => [b.id, store.latest(b.id)] as const);
    const rev = store.save(head(book).rev, project, label, book)!;
    // Imports and restores keep the shared entries of the project.
    const kept = label === "Restore" || label === "Import";
    expected.add(book, rev, kept ? head(book).project : sent);
    for (const [id, before] of siblings)
      if (store.latest(id) !== before)
        expected.add(id, store.latest(id), head(id).project);
  };
  expected.add("main", 1, head("main").project);
  save("main", sampleBook(r, 25));
  try {
    for (let step = 0; step < steps; step++) {
      const books = store.books().map((b) => b.id),
        book = r.pick(books),
        next = store.load(undefined, book)!.project;
      const kind = r.next();
      if (kind < 0.75) {
        for (let n = 1 + r.below(3); n; n--) randomEdit(next, r);
        save(book, next, r.chance(0.1) ? "Snapshot" : "Autosave");
      } else if (kind < 0.78) {
        // So much at once that a full copy is due.
        for (const { scene } of outline(next).slice(0, 5))
          scene.body = "<p>" + (marker() + " ").repeat(900) + "</p>";
        save(book, next);
      } else if (kind < 0.8) {
        if (next.entries.length) {
          const entry = r.pick(next.entries);
          entry.shared = !entry.shared;
          entry.body = marker();
        }
        save(book, next);
      } else if (kind < 0.81) {
        // Another book takes its place, with a portrait embedded in the file.
        const other = sampleBook(r, 10 + r.below(30));
        other.entries[1].portrait =
          "data:image/png;base64," + Buffer.from(marker()).toString("base64");
        const { acts } = json(other);
        save(book, other, "Import");
        assert.deepEqual(json(head(book).project.acts), acts);
        assert.match(head(book).project.entries[1].portrait!, /^media:/);
      } else if (kind < 0.85) {
        const old = r.pick(rows(store.db, book)).id;
        save(book, store.load(old, book)!.project, "Restore");
      } else if (kind < 0.9) {
        age(store.db, r.pick([3600000, 7200000, day, 9 * day, 40 * day]));
        store.close();
        store = openStore(file);
      } else if (kind < 0.95) {
        pruned += store.prune(book);
      } else if (kind < 0.97 && books.length < 5) {
        const id = r.chance(0.5)
          ? store.create(marker(), undefined, book)
          : store.create(marker(), book);
        expected.add(id, store.latest(id), head(id).project);
      } else if (kind < 0.98 && books.length > 1) {
        store.remove(book);
        assert.equal(rows(store.db, book).length, 0);
        expected.books.delete(book);
      } else {
        store.close();
        store = openStore(file);
      }
      for (const { id } of store.books())
        assert.equal(head(id).rev, Math.max(...expected.books.get(id)!.keys()));
      if (step % 25 === 0) differences += expected.check(store.db);
    }
    differences += expected.check(store.db);
    assert.ok(differences > steps / 2, differences + " differences read");
    assert.ok(pruned > 0);
    for (const [book, revisions] of expected.books)
      for (const [id, project] of revisions)
        assert.deepEqual(json(store.load(id, book)!.project), project);
  } finally {
    store.close();
  }
});

/** A store whose main project has a full copy and `count` differences. */
function filled(file: string, count: number, seed = 4) {
  const r = random(seed),
    store = openStore(file),
    expected = new Map<number, Project>();
  const save = (project: Project, label = "Autosave") => {
    const rev = store.save(store.latest(), project, label)!;
    expected.set(rev, json(project));
    return rev;
  };
  const full = save(sampleBook(r, 25));
  for (let i = 0; i < count; i++) {
    const next = store.load()!.project;
    outline(next)[i % 12].scene.title = marker();
    save(next);
  }
  return { store, expected, full, save };
}

test("a private entry in a linked project never blocks a save", () => {
  using dir = folder();
  const { store } = filled(join(dir.path, "t.sqlite"), 0);
  try {
    const change = (
      book: string,
      edit: (p: Project) => void,
      label: string,
    ) => {
      const next = store.load(undefined, book)!.project;
      edit(next);
      const rev = store.save(store.latest(book), next, label, book);
      assert.ok(rev);
      return rev;
    };
    const share = (on: boolean) => (p: Project) => {
      p.entries[0].shared = on;
    };
    const shared = change("main", share(true), "Autosave");
    const sequel = store.create("Sequel", "main");
    const key = store.head()!.project.entries[0].id;
    // Unsharing removes the copy in the sequel. Restoring brings it back there
    // as a private entry with the same id.
    const old = store.load(undefined, sequel)!.project;
    change("main", share(false), "Autosave");
    assert.equal(store.head(sequel)!.project.entries.length, 0);
    change(sequel, (p) => (p.entries = old.entries), "Restore");
    change(sequel, (p) => (p.entries[0].body = "Private notes"), "Autosave");
    const before = store.latest(sequel);
    change("main", share(true), "Autosave");
    change("main", (p) => (p.entries[0].body = "For everyone"), "Autosave");
    const entry = store
      .head(sequel)!
      .project.entries.find((e) => e.id === key)!;
    assert.equal(entry.body, "Private notes");
    assert.equal(entry.shared, false);
    // Nothing changed there, so there is no revision either.
    assert.equal(store.latest(sequel), before);
    assert.ok(shared);
  } finally {
    store.close();
  }
});

test("what other projects wrote about a shared entry outlives the sharing", () => {
  using dir = folder();
  const { store } = filled(join(dir.path, "t.sqlite"), 0);
  try {
    const change = (book: string, edit: (p: Project) => void) => {
      const next = store.load(undefined, book)!.project;
      edit(next);
      assert.ok(store.save(store.latest(book), next, "Autosave", book));
    };
    change("main", (p) => (p.entries[0].shared = true));
    const shared = store.head()!.project.entries[0],
      key = shared.id;
    const sequel = store.create("Sequel", "main"),
      prequel = store.create("Prequel", "main");
    const entry = (book: string) =>
      store.head(book)!.project.entries.find((e) => e.id === key);
    const { scene } = outline(store.head(sequel)!.project)[0];
    const note = (body: string) => (p: Project) => {
      const e = p.entries.find((e) => e.id === key)!;
      e.progression = [{ id: "turn", scene: scene.id, body }];
      e.knowledge = [{ id: "fact", scene: scene.id, body: "Knows " + body }];
      e.edited = body;
    };
    const share = (on: boolean) => (p: Project) => {
      p.entries.find((e) => e.id === key)!.shared = on;
    };
    const remove = (p: Project) =>
      void (p.entries = p.entries.filter((e) => e.id !== key));
    const undo = (p: Project) => void p.entries.unshift(json(shared));
    change(sequel, note("the storm"));

    for (const [end, again] of [
      [share(false), share(true)],
      [remove, undo],
    ]) {
      change("main", end);
      // Nothing was written there, so the entry goes as it did before.
      assert.equal(entry(prequel), undefined);
      assert.equal(entry(sequel)!.shared, false);
      assert.equal(entry(sequel)!.body, shared.body);
      assert.equal(entry(sequel)!.progression![0].body, "the storm");
      assert.equal(entry(sequel)!.knowledge![0].body, "Knows the storm");
      // Writing on in the meantime doesn't keep it from being shared again.
      change(sequel, note("the calm"));
      change("main", again);
      for (const book of [sequel, prequel])
        assert.equal(entry(book)!.shared, true);
      assert.equal(entry(sequel)!.progression![0].body, "the calm");
      assert.equal(entry(sequel)!.knowledge![0].body, "Knows the calm");
      assert.equal(entry(prequel)!.progression, undefined);
      change("main", (p) => (p.entries[0].body += " More."));
      assert.equal(entry(sequel)!.body, entry("main")!.body);
      change("main", (p) => (p.entries[0].body = shared.body));
      change(sequel, note("the storm"));
    }

    // Changed where it was shared from, it arrives as it is now.
    change("main", share(false));
    change("main", (p) => (p.entries[0].body = "Older and wiser"));
    assert.equal(entry(sequel)!.body, shared.body);
    change("main", share(true));
    assert.equal(entry(sequel)!.body, "Older and wiser");
    assert.equal(entry(sequel)!.progression![0].body, "the storm");

    // Changed in the other project, it is an entry of its own.
    change("main", share(false));
    change(sequel, (p) => {
      p.entries.find((e) => e.id === key)!.body = "Only in the sequel";
    });
    change("main", share(true));
    change("main", (p) => (p.entries[0].body = "For everyone"));
    assert.equal(entry(prequel)!.body, "For everyone");
    assert.equal(entry(sequel)!.body, "Only in the sequel");
    assert.equal(entry(sequel)!.shared, false);
    assert.equal(entry(sequel)!.progression![0].body, "the storm");

    // Its writer shares it for a moment. After that it is private by choice.
    change(sequel, share(true));
    assert.equal(entry("main")!.body, "Only in the sequel");
    change("main", share(false));
    change(sequel, share(true));
    change(sequel, share(false));
    assert.equal(entry("main")!.shared, false);
    change("main", share(true));
    assert.equal(entry(sequel)!.shared, false);

    // Nothing of this stays when a project is removed.
    const parted = () =>
      store.db.prepare("SELECT count(*) AS n FROM parted").get()!.n;
    change(sequel, share(true));
    change("main", share(false));
    assert.equal(parted(), 1);
    store.remove(sequel);
    assert.equal(parted(), 0);
  } finally {
    store.close();
  }
});

test("a new full copy comes after forty differences or when they are large", () => {
  using dir = folder();
  const { store, full } = filled(join(dir.path, "t.sqlite"), 45);
  try {
    const list = rows(store.db);
    assert.deepEqual(
      list.filter((r) => r.base === null).map((r) => r.id),
      [1, full, full + 41],
    );
    assert.ok(list.at(-1)!.bytes < list[1].bytes / 10);
    // Differences that together outweigh their copy are no use.
    let copies = 0;
    for (let i = 0; i < 40; i++) {
      const next = store.load()!.project;
      outline(next)[0].scene.body = Array.from({ length: 300 }, marker).join();
      store.save(store.latest(), next, "Autosave");
      if (rows(store.db).at(-1)!.base === null) copies++;
    }
    assert.ok(copies > 1 && copies < 40, copies + " copies");
  } finally {
    store.close();
  }
});

test("names that can't be part of a patch are stored whole", () => {
  using dir = folder();
  const { store, save } = filled(join(dir.path, "t.sqlite"), 1);
  try {
    for (const name of ["constructor", "prototype", "toString", "__proto__"]) {
      const next = store.load()!.project;
      next.game!.lines[0].translations = JSON.parse(`{"${name}":"Ivo"}`);
      next.game!.lines[1].id = name;
      next.entries[0].id = name;
      const rev = save(next);
      const wanted = json(next);
      // The schema leaves this one out, in every release.
      if (name === "__proto__") wanted.game!.lines[0].translations = {};
      assert.deepEqual(readStored(store.db, "main", rev)!.project, wanted);
      const change = store.load()!.project;
      change.game!.lines[0].translations = JSON.parse(`{"${name}":"Nell"}`);
      change.entries.reverse();
      change.entries.push({ ...change.entries[0], id: "after " + name });
      const again = save(change);
      const second = json(change);
      if (name === "__proto__") second.game!.lines[0].translations = {};
      assert.deepEqual(readStored(store.db, "main", again)!.project, second);
      assert.deepEqual(json(store.head()!.project), second);
    }
  } finally {
    store.close();
  }
});

const cut = (db: DatabaseSync, id: number) =>
  db.exec(
    `UPDATE revisions SET body=substr(body,1,length(body)/2) WHERE id=${id}`,
  );
const logged = (t: { mock: any }) => {
  const lines: string[] = [];
  const write = (text: string) => (lines.push(String(text)), true);
  t.mock.method(process.stdout, "write", write);
  t.mock.method(process.stderr, "write", write);
  t.mock.method(console, "error", write);
  t.mock.method(console, "log", write);
  return lines;
};

test("a damaged newest revision gives way to the one before", (t) => {
  using dir = folder();
  const file = join(dir.path, "t.sqlite");
  const { store, expected, full } = filled(file, 5);
  store.close();
  using raw = new DatabaseSync(file);
  cut(raw, full + 5);
  // Readable JSON that is no project counts as damaged too.
  raw
    .prepare("UPDATE revisions SET body=?,base=NULL WHERE id=?")
    .run(gzipSync('{"title":5}'), full + 4);
  const lines = logged(t);
  const again = openStore(file);
  try {
    assert.equal(again.head()!.rev, full + 3);
    t.mock.restoreAll();
    assert.equal(
      lines.filter((l) => /unreadable revision/.test(l)).length,
      2,
      lines.join(""),
    );
    assert.deepEqual(json(again.head()!.project), expected.get(full + 3));
    assert.deepEqual(
      again
        .history()
        .slice(0, 3)
        .map((h: any) => [h.id, !!h.unreadable]),
      [
        [full + 5, true],
        [full + 4, true],
        [full + 3, false],
      ],
    );
    // The next save continues from there and never reuses a number.
    const next = again.load()!.project;
    next.title = "Continued";
    const rev = again.save(full + 3, next, "Autosave")!;
    assert.equal(rev, full + 6);
    assert.equal(again.load()!.project.title, "Continued");
    assert.equal(rows(raw).length, full + 6);
  } finally {
    again.close();
  }
});

test("a revision that can be read again returns at the next start", (t) => {
  using dir = folder();
  const file = join(dir.path, "t.sqlite");
  const { store, expected, full } = filled(file, 5);
  store.close();
  using raw = new DatabaseSync(file);
  cut(raw, full + 2);
  raw.exec("UPDATE revisions SET damaged=1");
  logged(t);
  const again = openStore(file);
  try {
    assert.equal(again.head()!.rev, full + 5);
    assert.deepEqual(json(again.head()!.project), expected.get(full + 5));
    assert.deepEqual(
      rows(raw)
        .filter((r) => r.damaged)
        .map((r) => r.id),
      [full + 2],
    );
  } finally {
    again.close();
  }
});

test("a project without a readable revision doesn't hide the others", (t) => {
  using dir = folder();
  const file = join(dir.path, "t.sqlite");
  const { store, full } = filled(file, 2);
  const other = store.create("Second", undefined);
  store.close();
  using raw = new DatabaseSync(file);
  raw.exec("UPDATE revisions SET body=x'1F8B00' WHERE book='main'");
  logged(t);
  const again = openStore(file);
  try {
    assert.equal(projectSummary(again, "main").title, "Unreadable project");
    assert.equal(projectSummary(again, other).title, "Second");
    assert.equal(again.load(), undefined);
    assert.equal(again.history().length, full + 2);
    assert.equal(again.save(full + 2, blank(), "Autosave"), null);
    assert.equal(changesSince(again, "main", full), undefined);
    const reply = again.receive("main", { rev: full + 2, patch: [] });
    assert.ok("status" in reply && reply.status === 409);
    again.prune("main");
    assert.equal(rows(raw).length, full + 2);
  } finally {
    again.close();
  }
});

test("a damaged full copy takes its differences along and nothing else", (t) => {
  using dir = folder();
  const file = join(dir.path, "t.sqlite");
  const { store, expected, full } = filled(file, 45);
  store.close();
  using raw = new DatabaseSync(file);
  cut(raw, full);
  logged(t);
  const again = openStore(file);
  try {
    // The newest ones build on the second full copy.
    assert.equal(again.head()!.rev, full + 45);
    assert.equal(again.load(full + 10), undefined);
    for (let id = full + 41; id <= full + 45; id++)
      assert.deepEqual(json(again.load(id)!.project), expected.get(id));
    // Pruning keeps what is damaged for as long as daily copies.
    age(raw, 2 * day);
    const write = () => {
      const next = again.load()!.project;
      next.title = marker();
      again.save(again.latest(), next, "Autosave");
    };
    for (let i = 0; i < 55; i++) write();
    again.prune("main");
    const left = rows(raw);
    assert.ok(left.some((r) => r.id === full));
    assert.ok(left.some((r) => r.id === full + 10 && r.damaged));
    for (let i = 0; i < 90; i++) {
      age(raw, day);
      write();
    }
    again.prune("main");
    assert.equal(rows(raw).filter((r) => r.damaged).length, 0);
    assert.ok(again.head());
  } finally {
    again.close();
  }
});

test("a full copy that was replaced is noticed", (t) => {
  using dir = folder();
  const file = join(dir.path, "t.sqlite");
  const { store, expected, full } = filled(file, 3);
  store.close();
  using raw = new DatabaseSync(file);
  // Everything decodes and every path of the differences fits.
  const other = json(expected.get(full)!);
  other.entries[0].body = "Someone else's words";
  raw
    .prepare("UPDATE revisions SET body=? WHERE id=?")
    .run(encodeRevision(other), full);
  logged(t);
  const again = openStore(file);
  try {
    assert.equal(again.head()!.rev, full);
    assert.equal(again.load(full + 1), undefined);
  } finally {
    again.close();
  }
});

test("too little memory or a busy disk marks nothing as damaged", (t) => {
  using dir = folder();
  const file = join(dir.path, "t.sqlite");
  const { store, full } = filled(file, 3);
  store.close();
  const parse = JSON.parse;
  const again = openStore(file);
  try {
    t.mock.method(JSON, "parse", () => {
      throw new RangeError("Array buffer allocation failed");
    });
    assert.throws(() => again.head(), /allocation failed/);
    t.mock.restoreAll();
    assert.equal(JSON.parse, parse);
    assert.equal(again.head()!.rev, full + 3);
    assert.ok(rows(again.db).every((r) => !r.damaged));
  } finally {
    again.close();
  }
});

test("a save that fails leaves the newest version as it was", () => {
  using dir = folder();
  const { store, expected, full } = filled(join(dir.path, "t.sqlite"), 3);
  try {
    store.db.exec(
      "CREATE TRIGGER full AFTER INSERT ON audit BEGIN SELECT RAISE(ABORT,'Disk full'); END",
    );
    const lost = store.load()!.project;
    lost.title = "Lost";
    assert.throws(() => store.save(full + 3, lost, "Snapshot"), /Disk full/);
    assert.deepEqual(json(store.head()!.project), expected.get(full + 3));
    store.db.exec("DROP TRIGGER full");
    // A disk without room, as SQLite reports it.
    const pages = store.db.prepare("PRAGMA page_count").get()!.page_count;
    store.db.exec("PRAGMA max_page_count=" + pages);
    outline(lost)[0].scene.body = Array.from({ length: 90000 }, marker).join();
    assert.throws(() => store.save(full + 3, lost, "Snapshot"), /is full/);
    assert.deepEqual(json(store.head()!.project), expected.get(full + 3));
    store.db.exec("PRAGMA max_page_count=1000000");
    // The number of the failed revision goes to this one.
    const kept = store.load()!.project;
    kept.author = "Mara";
    assert.equal(store.save(full + 3, kept, "Snapshot"), full + 4);
    assert.deepEqual(json(store.head()!.project), json(kept));
    assert.deepEqual(
      readStored(store.db, "main", full + 4)!.project,
      json(kept),
    );
  } finally {
    store.close();
  }
});

test("another program's changes to the database are noticed", () => {
  using dir = folder();
  const file = join(dir.path, "t.sqlite");
  const { store, expected, full } = filled(file, 6);
  try {
    assert.equal(store.head()!.rev, full + 6);
    using raw = new DatabaseSync(file);
    raw.exec(`DELETE FROM revisions WHERE id>${full + 2}`);
    assert.equal(store.head()!.rev, full + 2);
    assert.deepEqual(json(store.head()!.project), expected.get(full + 2));
    const next = store.load()!.project;
    next.title = "After";
    assert.equal(store.save(full + 2, next, "Autosave"), full + 3);
    assert.deepEqual(readStored(raw, "main")!.project, json(next));
    // Also when the newest number stays the same.
    const other = { ...next, title: "Put back" };
    raw
      .prepare("UPDATE revisions SET body=?,base=NULL WHERE id=?")
      .run(encodeRevision(other), full + 3);
    assert.deepEqual(json(store.head()!.project), json(other));
  } finally {
    store.close();
  }
});

test("embedded media leave a large project once and history keeps them", () => {
  using dir = folder();
  const { store, full, save } = filled(join(dir.path, "t.sqlite"), 2);
  try {
    const portrait =
      "data:image/png;base64," + Buffer.alloc(60000, 7).toString("base64");
    const next = store.load()!.project;
    next.entries[0].portrait = portrait;
    const rev = save(next);
    const last = rows(store.db).at(-1)!;
    assert.equal(last.base, full);
    assert.ok(last.bytes < 1000);
    assert.match(
      (readStored(store.db, "main", rev)!.project as Project).entries[0]
        .portrait!,
      /^media:/,
    );
    // Saving did not touch the project that was passed in.
    assert.equal(next.entries[0].portrait, portrait);
    assert.match(store.head()!.project.entries[0].portrait!, /^media:/);
    const after = store.load()!.project;
    after.title = "Later";
    save(after);
    assert.equal(
      store.db.prepare("SELECT count(*) AS n FROM media").get()!.n,
      1,
    );
  } finally {
    store.close();
  }
});

test("snapshots stay, and more than fifty in a day thin out after a week", () => {
  using dir = folder();
  const { store, expected, full } = filled(join(dir.path, "t.sqlite"), 0);
  try {
    for (let i = 0; i < 70; i++) {
      const next = store.load()!.project;
      next.title = marker();
      store.save(store.latest(), next, i % 10 ? "Snapshot" : "Autosave");
    }
    const named = () =>
      rows(store.db)
        .filter((r) => r.label === "Snapshot")
        .map((r) => r.id);
    const all = named();
    assert.equal(all.length, 63);
    const write = (days: number) => {
      for (; days; days--) {
        age(store.db, day);
        const next = store.load()!.project;
        next.title = marker();
        store.save(store.latest(), next, "Autosave");
      }
      store.prune("main");
    };
    store.prune("main");
    write(5);
    assert.deepEqual(named(), all);
    write(5);
    // Fifty of that day stay for good. Midnight can fall between two saves.
    const kept = named();
    assert.ok(kept.length >= 50 && kept.length < 63 + 1, String(kept.length));
    assert.deepEqual(kept, all.slice(-kept.length));
    age(store.db, 1000 * day);
    store.prune("main");
    assert.deepEqual(named(), kept);
    assert.ok(expected.get(full));
    for (const id of kept) assert.ok(store.load(id));
  } finally {
    store.close();
  }
});

test("a clock that was wrong for a moment costs no history", (t) => {
  using dir = folder();
  const { store, save } = filled(join(dir.path, "t.sqlite"), 0);
  try {
    const now = Date.now();
    const edit = (at: number) => {
      t.mock.timers.setTime(at);
      const next = store.load()!.project;
      next.title = marker();
      return save(next);
    };
    t.mock.timers.enable({ apis: ["Date"], now });
    for (let back = 80; back; back--) edit(now - back * day);
    for (let i = 0; i < 60; i++) edit(now + i);
    store.prune("main");
    const days = () =>
      new Set(
        store.db
          .prepare("SELECT substr(created,1,10) AS day FROM revisions")
          .all()
          .map((r) => String(r.day)),
      );
    const before = days();
    assert.ok(before.size > 80, String(before.size));
    for (const wrong of [now + 366 * day, 0]) {
      edit(wrong);
      store.prune("main");
      edit(now + 1000);
      store.prune("main");
      assert.deepEqual(
        [...before].filter((x) => !days().has(x)),
        [],
      );
    }
    for (let next = 1; next < 60; next++) edit(now + next * day);
    store.prune("main");
    // The newest day and the 90 with revisions before it.
    assert.equal(days().size, 91);
  } finally {
    store.close();
  }
});

test("the size limit counts the whole project and spares old large ones", () => {
  const before = process.env.PROJECT_LIMIT_MB;
  process.env.PROJECT_LIMIT_MB = "1";
  using dir = folder();
  const { store } = filled(join(dir.path, "t.sqlite"), 0);
  try {
    const text = "word ".repeat(30000);
    const body = ["acts", 0, "chapters", 0, "scenes", 0, "body"];
    const send = (v: string, at = body) =>
      store.receive("main", { rev: store.latest(), patch: [{ p: at, v }] });
    const accept = (v: string, at = body) => {
      const result = send(v, at);
      assert.ok("project" in result, JSON.stringify(result).slice(0, 200));
      store.save(store.latest(), result.project, "Autosave");
    };
    // The same text written many times is counted once.
    for (let i = 0; i < 12; i++) accept(text + i);
    const refused = send(text.repeat(8));
    assert.ok("status" in refused && refused.status === 413);
    assert.match(refused.error, /larger than the server accepts/);
    const project = { ...store.load()!.project, title: text.repeat(8) };
    const whole = store.receive("main", { rev: store.latest(), project });
    assert.ok("status" in whole && whole.status === 413);

    // A book from before the limit can still be written in.
    const large = store.load()!.project;
    outline(large)[0].scene.body = text.repeat(20);
    store.save(store.latest(), large, "Autosave");
    accept("Another sentence.", [
      "acts",
      0,
      "chapters",
      0,
      "scenes",
      1,
      "body",
    ]);
    accept(text.repeat(20) + "and on.");
    const twice = send(text.repeat(40));
    assert.ok("status" in twice && twice.status === 413);

    const reply = (input: object) => {
      const result = store.receive("main", input);
      return "status" in result ? result.status : 200;
    };
    const rev = store.latest();
    assert.equal(reply({ rev: rev - 1, patch: [] }), 409);
    assert.equal(reply({ patch: [] }), 409);
    assert.equal(reply({ rev, patch: [{ p: ["nowhere", "x"], v: 1 }] }), 400);
    assert.equal(reply({ rev, patch: [{ p: ["acts"], v: [] }] }), 400);
    assert.equal(reply({ rev, patch: "text" }), 400);
    assert.equal(reply({ rev }), 400);
    assert.equal(reply({ rev, project: null }), 400);
    assert.equal(reply({ rev, patch: [] }), 200);
  } finally {
    if (before === undefined) delete process.env.PROJECT_LIMIT_MB;
    else process.env.PROJECT_LIMIT_MB = before;
    store.close();
  }
});

test("words count for the writer's own date", () => {
  const now = Date.parse("2026-03-01T01:30:00Z");
  assert.equal(activityDay(undefined, now), "2026-03-01");
  assert.equal(activityDay("2026-02-28", now), "2026-02-28");
  assert.equal(activityDay("2026-03-02", now), "2026-03-02");
  for (const wrong of [
    "2026-02-27",
    "2026-03-03",
    "2026-02-30",
    "2026-3-1",
    "2026-03-01T00:00",
    "",
    5,
    null,
    ["2026-02-28"],
  ])
    assert.equal(activityDay(wrong, now), "2026-03-01");

  using dir = folder();
  const { store } = filled(join(dir.path, "t.sqlite"), 0);
  try {
    store.db.exec("DELETE FROM activity");
    const today = new Date().toISOString().slice(0, 10),
      yesterday = new Date(Date.now() - day).toISOString().slice(0, 10);
    const write = (words: string, on?: unknown) => {
      const next = store.load()!.project;
      outline(next)[2].scene.body += "<p>" + words + "</p>";
      store.save(
        store.latest(),
        next,
        "Autosave",
        "main",
        "owner",
        undefined,
        on,
      );
    };
    write("one two three", yesterday);
    write("four five");
    write("six", yesterday);
    write("seven", "1999-01-01");
    assert.deepEqual(
      store.db
        .prepare("SELECT day,words FROM activity ORDER BY day")
        .all()
        .map((r) => ({ ...r })),
      [
        { day: yesterday, words: 4 },
        { day: today, words: 3 },
      ],
    );
  } finally {
    store.close();
  }
});

test("the activity log names what changed after scenes moved", () => {
  using dir = folder();
  const { store } = filled(join(dir.path, "t.sqlite"), 0);
  try {
    const next = store.load()!.project;
    next.acts[0].chapters[0].scenes.unshift({
      ...newScene(),
      title: "Harbour",
    });
    next.acts[1].chapters[1].scenes[2].title = "Last light";
    store.save(store.latest(), next, "Snapshot");
    assert.deepEqual(
      String(
        store.db
          .prepare("SELECT detail FROM audit ORDER BY rowid DESC LIMIT 1")
          .get()!.detail,
      ).split(" · "),
      ["Scene 4.3 Last light", "Added Scene 1.1 Harbour", "Structure"],
    );
  } finally {
    store.close();
  }
});

/** A database as 0.12.0 leaves it: version 4, every revision a full copy. */
function release12(file: string, projects: Project[]) {
  using db = new DatabaseSync(file);
  migrate(db, file, upgrades.slice(0, 4));
  db.exec("INSERT INTO books VALUES('main','main')");
  const insert = db.prepare(
    "INSERT INTO revisions(created,label,body,book) VALUES(?,?,?,'main')",
  );
  projects.forEach((p, i) =>
    insert.run(
      new Date(Date.now() - (projects.length - i) * 60000).toISOString(),
      "Autosave",
      encodeRevision(p),
    ),
  );
}
const manuscripts = (count: number) => {
  const r = random(9),
    list = [sampleBook(r, 25)];
  while (list.length < count) {
    const next = copy(list.at(-1)!);
    randomEdit(next, r);
    list.push(next);
  }
  return list.map(json);
};

test("a 0.12.0 database opens, keeps its history and passes a rehearsal", async (t) => {
  using dir = folder();
  const file = join(dir.path, "writer.sqlite");
  const projects = manuscripts(12);
  release12(file, projects);
  {
    using raw = new DatabaseSync(file);
    raw.exec("UPDATE revisions SET body=x'00FF' WHERE id=3");
    cut(raw, 12);
  }
  logged(t);
  const store = openStore(file);
  try {
    assert.equal(version(store.db), upgrades.length);
    const copies = readdirSync(dir.path).filter((f) =>
      /\.v4-\d+\.sqlite$/.test(f),
    );
    assert.equal(copies.length, 1);
    // Only what plainly isn't a revision is known to be damaged by now.
    assert.equal(rows(store.db)[2].damaged, 1);
    assert.equal(store.head()!.rev, 11);
    assert.equal(store.load(3), undefined);
    for (const id of [1, 2, 4, 5, 10, 11])
      assert.deepEqual(json(store.load(id)!.project), projects[id - 1]);
    // New revisions build on the last full copy of the old release.
    const next = store.load()!.project;
    next.title = "Upgraded";
    store.save(11, next, "Autosave");
    assert.equal(rows(store.db).at(-1)!.base, 11);
    // The copy is the old database, damaged rows included.
    using old = new DatabaseSync(join(dir.path, copies[0]), { readOnly: true });
    assert.equal(version(old), 4);
    assert.deepEqual(
      readStored(old, "main", 11)!.project,
      projects[10],
      "read without the new columns",
    );
    const backup = join(dir.path, "backup.sqlite");
    store.db.prepare("VACUUM INTO ?").run(backup);
    await rehearse(backup);
    using saved = new DatabaseSync(backup, { readOnly: true });
    assert.equal(
      (readStored(saved, "main")!.project as Project).title,
      "Upgraded",
    );
  } finally {
    store.close();
  }
});

/** Runs code in another process and stops it in the middle of its work. */
async function interrupt(code: string, args: string[], after: number) {
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", code, ...args],
    { stdio: ["ignore", "pipe", "inherit"], cwd: process.cwd() },
  );
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (text) => {
    if (!output) setTimeout(() => child.kill("SIGKILL"), after);
    output += text;
  });
  await once(child, "close");
  return output.split("\n").slice(0, -1);
}

test("stopping the server in the middle of saving loses nothing", async () => {
  using dir = folder();
  const file = join(dir.path, "t.sqlite");
  const { store } = filled(file, 10);
  store.close();
  // Each line promises a revision before it is written, or confirms it.
  const writer = `
import { writeSync } from "node:fs";
import { openStore } from "./server/storage.ts";
import { digest } from "./shared/patch.ts";
import { random, randomEdit } from "./tests/random.ts";
const store = openStore(process.argv[1]), r = random(Number(process.argv[2]));
for (;;) {
  const { project } = store.load();
  randomEdit(project, r);
  const rev = store.latest() + 1;
  writeSync(1, "try " + rev + " " + digest(project) + "\\n");
  store.save(store.latest(), project, "Autosave");
  writeSync(1, "done " + rev + "\\n");
  if (r.chance(0.2)) {
    store.db.exec("UPDATE revisions SET created=strftime('%Y-%m-%dT%H:%M:%fZ',created,'-20 minutes')");
    store.prune("main");
  }
}`;
  for (let round = 1; round <= 4; round++) {
    const lines = await interrupt(writer, [file, String(round)], 40 * round);
    const wanted = new Map(
      lines
        .filter((l) => l.startsWith("try"))
        .map((l) => l.split(" ").slice(1).map(Number) as [number, number]),
    );
    const done = lines
      .filter((l) => l.startsWith("done"))
      .map((l) => Number(l.split(" ")[1]));
    const again = openStore(file);
    try {
      assert.ok(again.latest() >= (done.at(-1) ?? 0));
      const list = rows(again.db);
      assert.ok(list.every((row) => !row.damaged));
      for (const { id } of list) {
        const { project } = readStored(again.db, "main", id)!;
        if (wanted.has(id)) assert.equal(digest(project), wanted.get(id));
      }
    } finally {
      again.close();
    }
  }
});

test("stopping the first start after an upgrade changes nothing", async () => {
  using dir = folder();
  const file = join(dir.path, "t.sqlite");
  const projects = manuscripts(30);
  release12(file, projects);
  const upgrade = `
import { writeSync } from "node:fs";
writeSync(1, "start\\n");
const { openStore } = await import("./server/storage.ts");
openStore(process.argv[1]).close();
writeSync(1, "end\\n");`;
  for (let round = 0; round < 8; round++)
    await interrupt(upgrade, [file], 30 + round * 12);
  const store = openStore(file);
  try {
    projects.forEach((project, i) =>
      assert.deepEqual(json(store.load(i + 1)!.project), project),
    );
  } finally {
    store.close();
  }
});
