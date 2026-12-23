import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { routes } from "../server/access.ts";
import { newScene } from "../shared/model.ts";
import { copy } from "../shared/patch.ts";
import { startApp } from "./inProcess.ts";

const DAY = 86400000,
  metricsToken = "m".repeat(40);

/** Routes that can't answer here, or that answer without an end. */
const others = new Set(["GET /api/changes", "GET /api/desktop-backups"]);

test("everything can be read and downloaded while nothing can be written", async () => {
  const app = await startApp({ metricsToken });
  const before = process.env.DATA_DIR;
  process.env.DATA_DIR = app.dir;
  try {
    const { db } = app.store,
      { services } = app;
    const owner = await app.login(),
      ann = await app.person("ann", "editor");
    services.features.set("tokens", true);
    const file = Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      randomBytes(40),
    ]);
    const { id: media } = await (
      await app.call("/api/media", owner, file)
    ).json();
    const p = copy(app.store.head()!.project);
    p.acts[0].chapters[0].scenes.push({
      ...newScene(),
      html: true,
      body: "<p>Words to read.</p>",
    });
    const rev = app.store.save(app.store.latest(), p, "Snapshot")!;

    const token = (name: string) =>
      services.tokens.create(name, {
        label: "script",
        book: "main",
        scopes: ["read", "write", "export"],
        days: 30,
      }).token;
    const program = token("owner"),
      left = token("ann");
    const link = (await services.links.create({
      book: "main",
      creator: "owner",
      name: "Rita",
      role: "commenter",
      days: 30,
    }))!;
    const visit = await app.call("/api/link", "", { token: link.token });
    const guest = visit.headers.get("set-cookie")!.split(";")[0];

    // Everything that reading would write down or clear away is due.
    const gone = (await services.links.create({
      book: "main",
      creator: "owner",
      name: "Old",
      role: "viewer",
      days: 1,
    }))!;
    db.prepare("UPDATE reader_links SET expires=1 WHERE id=?").run(gone.id);
    db.exec(
      "INSERT INTO ai_usage VALUES('ann','2020-01-01',1); UPDATE session_details SET used=used-3600000; UPDATE reader_visits SET used=used-3600000",
    );
    // A session from before the workspace had a key of its own.
    const old = randomBytes(32).toString("hex"),
      stored = createHmac("sha256", app.password).update(old).digest("hex");
    db.prepare("INSERT INTO sessions VALUES(?,'ann','editor',?)").run(
      stored,
      Date.now() + DAY,
    );
    db.prepare("INSERT INTO session_details VALUES(?,'old',0,?,'')").run(
      stored,
      Date.now(),
    );
    services.access.assign("ann", "main", "viewer");

    db.exec("PRAGMA query_only=1");
    const read = async (
      path: string,
      cookie = owner,
      headers: Record<string, string> = {},
      body?: unknown,
    ) => {
      const r = await app.call(path, cookie, body, undefined, headers);
      return { status: r.status, text: await r.text() };
    };
    const bearer = { authorization: "Bearer " + program };
    for (const route of Object.keys(routes)) {
      const [method, pattern] = route.split(" ");
      if (method !== "GET" || others.has(route)) continue;
      const path = pattern
        .replace("history/:id", "history/" + rev)
        .replace("media/:id", "media/" + media)
        .replace("projects/:project", "projects/main")
        .replace(
          "scenes/:scene",
          "scenes/" + p.acts[0].chapters[0].scenes[0].id,
        )
        .replace("exports/:format", "exports/markdown")
        .replace(/:\w+/, "x");
      const { status, text } = await read(
        path,
        owner,
        path.startsWith("/api/v1")
          ? bearer
          : path === "/api/metrics"
            ? { authorization: "Bearer " + metricsToken }
            : {},
      );
      assert.ok(
        status === 200 ||
          // Without a Codex entry, and without a finished build.
          (status === 404 && /codex|source/.test(path)),
        `${route} answered ${status} ${text.slice(0, 200)}`,
      );
    }
    for (const format of ["epub", "word"]) {
      const { status } = await read("/api/export", ann, {}, { format });
      assert.equal(status, 200, format);
    }
    const reader = { "X-Link": link.id };
    for (const path of ["/api/reading", "/api/comments"])
      assert.equal((await read(path, guest, reader)).status, 200, path);
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await read("/api/project", "nw_session=" + old)).status,
        200,
      );
    // The files that could go are listed, for whoever has to make room.
    const usage = JSON.parse((await read("/api/media-usage")).text);
    assert.deepEqual(
      usage.unused.map((x: { id: string }) => x.id),
      [media],
    );
    assert.ok(usage.unused[0].since > Date.now() - 60000);
    // Not being able to write lets nobody in.
    const refused = await read("/api/v1/projects", "", {
      authorization: "Bearer " + left,
    });
    assert.equal(refused.status, 401);
    // Saving says so instead of pretending.
    const save = await app.call(
      "/api/project",
      owner,
      { rev, project: p, label: "Autosave" },
      "PUT",
    );
    assert.equal(save.status, 500);

    db.exec("PRAGMA query_only=0");
    assert.equal((await read("/api/project", "nw_session=" + old)).status, 200);
    assert.equal((await read("/api/project")).status, 200);
    const { n } = db
      .prepare("SELECT count(*) AS n FROM sessions WHERE token=?")
      .get(stored)!;
    assert.equal(n, 0, "the old session got its new name");
  } finally {
    if (before === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = before;
    await app.stop();
  }
});

test("a damaged revision is passed over while it can't be marked", async () => {
  const app = await startApp();
  try {
    const { store } = app,
      owner = await app.login();
    const p = copy(store.head()!.project);
    p.title = "Still readable";
    const good = store.save(store.latest(), p, "Snapshot")!;
    p.title = "Damaged";
    const bad = store.save(good, p, "Snapshot")!;
    // From outside, so the server reads the revision again.
    using other = new DatabaseSync(join(app.dir, "writer.sqlite"));
    other.prepare("UPDATE revisions SET body=x'1F8B00' WHERE id=?").run(bad);
    store.db.exec("PRAGMA query_only=1");
    for (let i = 0; i < 2; i++) {
      const r = await app.call("/api/project", owner);
      assert.equal(r.status, 200);
      const { rev, project } = await r.json();
      assert.deepEqual([rev, project.title], [good, "Still readable"]);
    }
    assert.equal((await app.call("/api/history/" + bad, owner)).status, 404);
    store.db.exec("PRAGMA query_only=0");
    assert.equal(store.head()!.rev, good);
    assert.equal(store.latest(), good);
  } finally {
    await app.stop();
  }
});
