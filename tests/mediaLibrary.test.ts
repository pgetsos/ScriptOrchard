import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  embeddedSize,
  keepUnused,
  mediaLibrary,
  mediaQuota,
} from "../server/mediaLibrary.ts";
import type { Project } from "../shared/model.ts";
import { startApp, until, type RunningApp } from "./inProcess.ts";

const DAY = 86400000;
const newEntry = () => ({
  id: randomUUID(),
  title: "",
  category: "Characters",
  tags: [],
  aliases: [],
  body: "",
  always: false,
  manual: false,
});
const png = (size = 40) =>
  Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), randomBytes(size)]);
const names = (app: RunningApp, book = "main") =>
  app.store.db
    .prepare("SELECT title FROM media WHERE book=? ORDER BY title")
    .all(book)
    .map((row) => String(row.title));
function add(app: RunningApp, title: string, book = "main") {
  const id = randomUUID();
  app.store.db
    .prepare("INSERT INTO media VALUES(?,?,?,?,?)")
    .run(book, id, title, "image/png", png());
  return id;
}
/** Stores the project with a change and returns the revision. */
function save(
  app: RunningApp,
  change: (p: Project) => void,
  label = "Autosave",
) {
  const { rev, project } = app.store.load()!;
  change(project);
  return app.store.save(rev, project, label)!;
}

test("the quota is a number of megabytes, 2048 unless set", () => {
  assert.equal(mediaQuota(undefined), 2048 * 1024 * 1024);
  assert.equal(mediaQuota(""), 2048 * 1024 * 1024);
  assert.equal(mediaQuota("10"), 10 * 1024 * 1024);
  assert.equal(mediaQuota("0"), Infinity);
  for (const wrong of ["-1", "2 GB", "none"])
    assert.throws(() => mediaQuota(wrong), /MEDIA_QUOTA_MB/);
});

test("uploads and embedded files stop at the quota, saves go on", async () => {
  process.env.MEDIA_QUOTA_MB = "1";
  const app = await startApp();
  delete process.env.MEDIA_QUOTA_MB;
  try {
    const editor = await app.person("ann", "editor");
    const half = 800 * 1024;
    assert.equal((await app.call("/api/media", editor, png(half))).status, 200);
    const refused = await app.call("/api/media", editor, png(half));
    assert.equal(refused.status, 413);
    assert.match((await refused.json()).error, /limit of 1 MB/);
    const put = async (portrait?: string) => {
      const now = await (await app.call("/api/project", editor)).json();
      const entry = { ...newEntry(), title: "Ann", portrait };
      now.project.entries = [entry];
      return app.call("/api/project", editor, now, "PUT");
    };
    const data = (size: number) =>
      "data:image/png;base64," + png(size).toString("base64");
    const embedded = await put(data(320 * 1024));
    assert.equal(embedded.status, 413);
    assert.match((await embedded.json()).error, /limit of 1 MB/);
    assert.equal((await put(data(1000))).status, 200);
    assert.equal((await put()).status, 200);
    // Another project has its own space.
    const other = app.store.create("Other");
    app.services.access.assign("ann", other, "editor");
    const there = await app.call("/api/media?book=" + other, editor, png(half));
    assert.equal(there.status, 200);
    // Pictures that come along with pasted text count too, and it says why.
    const { id } = await there.json();
    const copied = await app.call("/api/media/copy", editor, {
      from: other,
      ids: [id],
    });
    assert.equal(copied.status, 413);
    assert.match((await copied.json()).error, /limit of 1 MB/);
  } finally {
    await app.stop();
  }
});

test("a file is unused only when nothing stored names it", async () => {
  const app = await startApp();
  try {
    const { db } = app.store;
    const ids = Object.fromEntries(
      [
        "portrait",
        "artwork",
        "map",
        "old portrait",
        "snapshot",
        "trash",
        "in text",
        "shared draft",
        "job",
        "unused",
      ].map((title) => [title, add(app, title)]),
    );
    const entry = (more: object) => ({ ...newEntry(), title: "x", ...more });
    save(app, (p) =>
      p.entries.push(entry({ portrait: "media:" + ids["old portrait"] })),
    );
    save(
      app,
      (p) => (p.entries = [entry({ portrait: "media:" + ids.snapshot })]),
      "Snapshot",
    );
    save(app, (p) => {
      p.entries = [
        entry({ portrait: "media:" + ids.portrait, imageId: ids.artwork }),
      ];
      p.maps = [{ id: "m", title: "", image: ids.map, pins: [] }];
      p.trash = [
        {
          id: "t",
          kind: "Entry",
          parent: "",
          index: 0,
          item: entry({ portrait: "media:" + ids.trash }),
        },
      ];
      const scene = p.acts[0].chapters[0].scenes[0];
      scene.html = true;
      // No rule of this release knows pictures in text.
      scene.body = `<p>See /api/media/${ids["in text"]}</p>`;
    });
    db.prepare("INSERT INTO rooms VALUES('main','s','1',?)").run(
      Buffer.concat([
        randomBytes(20),
        Buffer.from(ids["shared draft"]),
        randomBytes(9),
      ]),
    );
    db.prepare("INSERT INTO jobs(id,book,task) VALUES('j','main',?)").run(
      ids.job,
    );
    const removed = await app.services.media.remove(
      "main",
      Object.values(ids),
      "owner",
    );
    assert.deepEqual(removed, [ids.unused]);
    assert.ok(!names(app).includes("unused"));
    assert.equal(names(app).length, Object.keys(ids).length - 1);
  } finally {
    await app.stop();
  }
});

test("unused files go after a month, and not while anything needs them", async () => {
  const app = await startApp();
  try {
    const { media } = app.services;
    const now = Date.now();
    const lost = add(app, "lost"),
      back = add(app, "back");
    const portrait = (id: string) => (p: Project) =>
      (p.entries = [{ ...newEntry(), title: "x", portrait: "media:" + id }]);
    assert.equal(await media.tidy(now), 0);
    assert.equal(await media.tidy(now + keepUnused - DAY), 0);
    // Used again, then no more: the month starts from the beginning.
    save(app, portrait(back));
    await media.tidy(now + keepUnused - DAY);
    assert.equal(await media.tidy(now + keepUnused), 1);
    assert.deepEqual(names(app), ["back"]);
    assert.ok(lost);
    app.store.db.exec("DELETE FROM revisions WHERE id=" + app.store.latest());
    const again = now + keepUnused + DAY;
    assert.equal(await media.tidy(again), 0);
    assert.equal(await media.tidy(again + keepUnused - 1), 0);
    assert.equal(await media.tidy(again + keepUnused), 1);
    assert.deepEqual(names(app), []);
  } finally {
    await app.stop();
  }
});

test("a file named only in a stored difference is still in use", async () => {
  const app = await startApp();
  try {
    const { db } = app.store;
    // Differences hold only what changed. These ids differ in a few letters.
    const image = (id: string) => (p: Project) => {
      const scene = p.acts[0].chapters[0].scenes[0];
      scene.html = true;
      scene.body = `<p>Before</p><img src="/api/media/${id}"><p>After</p>`;
    };
    const id = (end: string) => "aaaaaaaa-1111-4111-8111-1111111111" + end;
    for (const end of ["01", "02", "03"])
      db.prepare("INSERT INTO media VALUES('main',?,?,'image/png',?)").run(
        id(end),
        end,
        png(),
      );
    save(app, (p) => {
      p.entries.push({ ...newEntry(), body: "A long entry. ".repeat(4000) });
    });
    save(app, image(id("01")), "Snapshot");
    const between = save(app, image(id("02")), "Snapshot");
    save(app, image(id("01")), "Snapshot");
    const row = db
      .prepare("SELECT base FROM revisions WHERE id=?")
      .get(between)!;
    assert.ok(row.base, "this revision is a difference");
    const library = mediaLibrary(app.store);
    assert.deepEqual(
      [...(await library.check("main")).since.keys()],
      [id("03")],
    );
    const soon = Date.now() + keepUnused + DAY;
    assert.equal(await library.tidy(soon), 1);
    assert.deepEqual(names(app), ["01", "02"]);
  } finally {
    await app.stop();
  }
});

test("a revision that cannot be read keeps every file", async () => {
  const app = await startApp();
  try {
    const id = add(app, "maybe");
    const bad = save(app, (p) => (p.title = "One"));
    save(app, (p) => (p.title = "Two"));
    app.store.db
      .prepare("UPDATE revisions SET body=? WHERE id=?")
      .run(Buffer.from("1f8b0800ffffffff", "hex"), bad);
    const { media } = app.services;
    await assert.rejects(media.remove("main", [id], "owner"));
    assert.equal(await media.tidy(Date.now() + 90 * DAY), 0);
    assert.equal(await media.tidy(Date.now() + 200 * DAY), 0);
    assert.deepEqual(names(app), ["maybe"]);
  } finally {
    await app.stop();
  }
});

test("a save during the check protects its files", async () => {
  const app = await startApp();
  try {
    const id = add(app, "just in time");
    for (let i = 0; i < 30; i++) save(app, (p) => (p.title = "Title " + i));
    const checking = app.services.media.remove("main", [id], "owner");
    save(app, (p) =>
      p.entries.push({ ...newEntry(), portrait: "media:" + id }),
    );
    assert.deepEqual(await checking, []);
    assert.deepEqual(names(app), ["just in time"]);
  } finally {
    await app.stop();
  }
});

test("owners see what is stored and remove what is unused", async () => {
  const app = await startApp();
  try {
    const owner = await app.login(),
      editor = await app.person("ann", "editor");
    const used = add(app, "used"),
      unused = add(app, "unused");
    save(app, (p) =>
      p.entries.push({ ...newEntry(), portrait: "media:" + used }),
    );
    const usage = await (await app.call("/api/media-usage", owner)).json();
    assert.deepEqual(
      [usage.files, usage.used, usage.quota, usage.unused.length],
      [2, 96, 2048 * 1024 * 1024, 1],
    );
    assert.deepEqual(
      [usage.unused[0].id, usage.unused[0].title, usage.unused[0].size],
      [unused, "unused", 48],
    );
    assert.equal(usage.unused[0].removal - usage.unused[0].since, keepUnused);
    const remove = (cookie: string, body: unknown) =>
      app.call("/api/media", cookie, body, "DELETE");
    assert.equal((await app.call("/api/media-usage", editor)).status, 403);
    assert.equal((await remove(editor, { ids: [unused] })).status, 403);
    assert.equal((await remove(owner, {})).status, 400);
    const answer = await (
      await remove(owner, { ids: [used, unused, "x"] })
    ).json();
    assert.deepEqual(answer, { removed: [unused], kept: [used, "x"] });
    assert.deepEqual(names(app), ["used"]);
    const log = await (await app.call("/api/audit", owner)).text();
    assert.ok(log.includes("Removed media"));
  } finally {
    await app.stop();
  }
});

test("a long history is read without holding up other requests", async () => {
  const app = await startApp();
  try {
    const text = Array.from({ length: 12000 }, () => randomUUID()).join(" ");
    for (let i = 0; i < 25; i++)
      save(app, (p) => {
        p.acts[0].chapters[0].scenes[0].body = i + text.slice(i * 500);
      });
    const ids = Array.from({ length: 80 }, (_, i) => add(app, "file " + i));
    let longest = 0,
      last = performance.now(),
      done = false;
    const watch = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 1);
    const library = mediaLibrary(app.store);
    void library.check("main").then(({ since }) => {
      done = since.size === ids.length;
    });
    await until(() => done, 20000);
    clearInterval(watch);
    assert.ok(longest < 500, "blocked for " + Math.round(longest) + " ms");
  } finally {
    await app.stop();
  }
});

test("embedded files are counted, stored ones are not", () => {
  const value = "data:image/png;base64," + "A".repeat(4000);
  const size = embeddedSize({
    entries: [{ portrait: value }, { body: value }],
  });
  assert.ok(size > 2900 && size < 3100);
  assert.equal(embeddedSize({ a: { portrait: "media:12345678" } }), 0);
});
