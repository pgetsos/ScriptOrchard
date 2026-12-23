import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../server/storage.ts";
import { pack, unpack } from "../server/portable.ts";
import { missingFiles, rehearse } from "../server/verification.ts";
import { upgrades } from "../server/migrate.ts";
import { seal, locked, unlock } from "../src/portable.ts";
import { scheduledBackup } from "../server/accounts.ts";
import { readdirSync } from "node:fs";
import {
  deletionBackup,
  templateProject,
  wordCount,
} from "../server/projects.ts";
import { newScene, outline } from "../shared/model.ts";
const { locations, report } = createRequire(import.meta.url)(
  "../packaging/standalone/workspace.cjs",
);
function scratch(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "orchard-preview-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("portable files carry map images, portraits and audio and reject missing or altered media", async (t) => {
  const store = openStore(":memory:");
  t.after(() => store.db.close());
  const p = templateProject("game");
  const id = crypto.randomUUID();
  p.maps = [{ id: crypto.randomUUID(), title: "World", image: id, pins: [] }];
  p.entries.push({
    id: crypto.randomUUID(),
    title: "Ada",
    category: "Character",
    aliases: [],
    tags: [],
    always: false,
    manual: false,
    body: "",
    imageId: id,
    portrait: "data:image/png;base64,iVBORw0KGgo=",
  });
  p.game!.lines[0].audio = "data:audio/wav;base64,UklGRgAAAABXQVZF";
  store.db
    .prepare("INSERT INTO media VALUES(?,?,?,?,?)")
    .run(
      "main",
      id,
      "Map",
      "image/png",
      Buffer.from("89504e470d0a1a0a", "hex"),
    );
  assert.ok(store.save(store.latest(), p, "Snapshot"));
  const input = pack(store.db, "main", store.load()!.project, 1e6);
  const { project, files } = unpack(JSON.parse(input));
  assert.equal(files.length, 3);
  const imported = store.create("Other", undefined, undefined, project, files);
  assert.equal(
    JSON.parse(pack(store.db, imported, project, 1e6)).media.length,
    3,
  );
  const damaged = JSON.parse(input);
  damaged.media[0].data = "AAAA";
  assert.throws(() => unpack(damaged));
  damaged.media.shift();
  assert.throws(() => unpack(damaged));
  // Only for a writer who knows what is missing.
  assert.equal(unpack({ ...damaged, incomplete: true }).missing.size, 1);
  assert.throws(() => pack(store.db, imported, project, 10));
  const bytes = new TextEncoder().encode(input);
  const phrase = "An invented passphrase";
  const data = await (await seal(bytes.buffer, phrase)).arrayBuffer();
  assert.ok(locked(new Uint8Array(data)));
  assert.equal(new TextDecoder().decode(await unlock(data, phrase)), input);
  await assert.rejects(unlock(data, "wrong phrase"));
  new Uint8Array(data)[data.byteLength - 1] ^= 1;
  await assert.rejects(unlock(data, phrase));
});
test("custom workspaces never overwrite unrelated files or silently recreate lost databases", (t) => {
  const dir = scratch(t),
    web = join(dir, "dist"),
    parent = join(dir, "personal");
  mkdirSync(web);
  mkdirSync(parent);
  const paths = locations(dir, web);
  assert.equal(paths.active(), join(dir, "local"));
  assert.throws(() => paths.choose(web));
  const path = paths.choose(parent);
  assert.equal(paths.active(), path);
  paths.begin(path);
  writeFileSync(join(path, "owner.key"), "pending");
  assert.equal(paths.active(), path);
  paths.begin(path);
  paths.initialized(path);
  assert.throws(() => paths.active());
  assert.equal(paths.choose(null), paths.original);
  assert.throws(() => paths.choose(parent), /database is missing/);
  assert.equal(paths.active(), paths.original);
  mkdirSync(paths.original);
  writeFileSync(join(paths.original, "owner.key"), "key");
  assert.throws(() => paths.active(), /database is missing/);
  mkdirSync(join(dir, "ScriptOrchard"));
  assert.throws(() => paths.choose(dir));
  report(dir, "1", "renderer");
  const result = report(dir, "1");
  assert.equal(result.events[0].reason, "renderer");
  assert.ok(!JSON.stringify(result).includes(dir));
});
test("verify upgrades and refuse a newer workspace or corrupt manuscript", async (t) => {
  const dir = scratch(t),
    path = join(dir, "writer.sqlite");
  const store = openStore(path);
  store.db.close();
  await rehearse(path);
  const newer = openStore(path);
  newer.db.exec("PRAGMA user_version=" + (upgrades.length + 1));
  newer.db.close();
  const saved = readFileSync(path);
  assert.throws(() => openStore(path), /Newer database/);
  assert.deepEqual(readFileSync(path), saved);
  await assert.rejects(rehearse(path));
  writeFileSync(join(dir, "broken.sqlite"), "bad data");
  await assert.rejects(rehearse(join(dir, "broken.sqlite")));
});
for (const words of [200000, 500000])
  test("large manuscript round trip " + words, async (t) => {
    const path = join(scratch(t), "writer.sqlite");
    const store = openStore(path);
    const p = templateProject("blank");
    p.acts[0].chapters[0].scenes = Array.from(
      { length: words / 2000 },
      (_, i) => ({
        ...newScene(),
        title: "Scene " + i,
        body: "There was once a lighthouse. ".repeat(400),
      }),
    );
    const rev = store.save(store.latest(), p, "Snapshot")!;
    const data = unpack(
      JSON.parse(
        pack(store.db, "main", store.load(rev)!.project, 128 * 1024 * 1024),
      ),
    );
    assert.equal(wordCount(data.project), words);
    assert.equal(outline(data.project).length, words / 2000);
    store.db.close();
    await rehearse(path);
  });

test("delete safety copies require a verified snapshot and unchanged project and rooms", async (t) => {
  const dir = scratch(t),
    store = openStore(":memory:");
  t.after(() => store.close());
  const book = store.create("Other");
  const pending = deletionBackup(store, dir, book);
  assert.ok(
    store.save(store.latest(book), templateProject("novel"), "Edit", book),
  );
  assert.equal(await pending, null);
  const writing = deletionBackup(store, dir, book);
  store.db
    .prepare("INSERT INTO rooms VALUES(?,?,?,?)")
    .run(book, "scene", "", Buffer.from("state"));
  assert.equal(await writing, null);
  assert.ok(await deletionBackup(store, dir, book));
  // A concurrent edit can interrupt the copy itself. Simulate an interrupted
  // backup deterministically with an unavailable destination.
  const blocked = join(dir, "unavailable");
  writeFileSync(blocked, "occupied");
  const failed = deletionBackup(store, blocked, book);
  assert.ok(
    store.save(store.latest(book), templateProject("novel"), "Edit", book),
  );
  assert.equal(await failed, null);
  await assert.rejects(deletionBackup(store, blocked, book));
  assert.equal(readFileSync(blocked, "utf8"), "occupied");
  assert.ok(store.universe(book));
  const prior = readdirSync(dir);
  store.db.exec("UPDATE revisions SET body='bad' WHERE book='main'");
  await assert.rejects(deletionBackup(store, dir, book));
  assert.deepEqual(readdirSync(dir), prior);
  assert.ok(store.universe(book));
});
test("backups are made without missing files, and the last whole one stays", async (t) => {
  const dir = scratch(t),
    store = openStore(":memory:");
  t.after(() => store.close());
  const logged: string[] = [];
  t.mock.method(process.stderr, "write", (line: string) =>
    Boolean(logged.push(line)),
  );
  const take = (day: number) =>
    scheduledBackup(store.db, dir, new Date(Date.UTC(2026, 1, day)), 1);
  const names = () => readdirSync(dir).sort();
  assert.ok(await take(1));
  const image = crypto.randomUUID(),
    map = crypto.randomUUID();
  const project = templateProject("blank");
  project.maps = [{ id: map, title: "The secret isle", image, pins: [] }];
  assert.ok(store.save(store.latest(), project, "Edit"));
  assert.deepEqual(logged, []);

  const missing = [
    {
      book: "main",
      title: project.title,
      count: 1,
      items: [{ kind: "map", id: map, title: "The secret isle" }],
    },
  ];
  const second = await take(2);
  assert.deepEqual(await rehearse(second!), missing);
  assert.deepEqual(missingFiles(store), missing);
  // The file could be in the one before, so that one stays.
  assert.deepEqual(names(), [
    "writer-2026-02-01.sqlite",
    "writer-2026-02-02.sqlite",
  ]);
  const { level, file, missing: found } = JSON.parse(logged[0]);
  assert.deepEqual(
    [level, file, found],
    [
      "warn",
      "writer-2026-02-02.sqlite",
      [{ project: "main", count: 1, items: ["map " + map] }],
    ],
  );
  assert.doesNotMatch(logged[0], /secret isle/);
  await take(3);
  assert.deepEqual(names(), [
    "writer-2026-02-01.sqlite",
    "writer-2026-02-03.sqlite",
  ]);

  // An empty file is as good as none.
  const add = store.db.prepare(
    "INSERT OR REPLACE INTO media VALUES(?,?,?,?,?)",
  );
  add.run("main", image, "Map", "image/png", Buffer.alloc(0));
  assert.deepEqual(missingFiles(store), missing);
  add.run("main", image, "Map", "image/png", Buffer.from("89504e47", "hex"));
  assert.deepEqual(missingFiles(store), []);
  await take(4);
  assert.deepEqual(names(), ["writer-2026-02-04.sqlite"]);

  // Without its projects a database is damaged.
  store.db.exec("DROP TABLE books");
  await assert.rejects(take(5), /books/);
  assert.deepEqual(names(), ["writer-2026-02-04.sqlite"]);
  assert.deepEqual(await rehearse(join(dir, names()[0])), []);
});
