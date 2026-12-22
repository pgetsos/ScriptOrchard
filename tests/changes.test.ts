import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempDisposableSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import type { Role } from "../server/access.ts";
import { createApp } from "../server/app.ts";
import {
  changeRoutes,
  changesSince,
  type Changes,
} from "../server/routes/changes.ts";
import { openStore } from "../server/storage.ts";
import { outline, type Project } from "../shared/model.ts";
import { apply, copy, digest, same } from "../shared/patch.ts";
import { random, randomEdit, sampleBook } from "./random.ts";

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));
/** What a client does with the reply. */
function follow(mine: { rev: number; project: Project }, reply: Changes) {
  if ("project" in reply) return reply;
  assert.equal(reply.from, mine.rev);
  const project = apply(mine.project, reply.patch);
  assert.equal(digest(project), reply.sum);
  return { rev: reply.rev, project };
}

test("someone else's copy follows every revision through small patches", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "so-changes-"));
  const store = openStore(join(dir.path, "t.sqlite"));
  try {
    const r = random(5);
    const save = (project: Project) =>
      store.save(store.latest(), project, "Autosave")!;
    save(sampleBook(r, 8));
    const start = json(store.load()!);
    let near = start,
      far = start,
      patches = 0;
    for (let i = 0; i < 80; i++) {
      const next = store.load()!.project;
      randomEdit(next, r);
      save(next);
      const reply = json(changesSince(store, "main", near.rev)!);
      if ("patch" in reply) patches++;
      near = follow(near, reply);
      assert.ok(same(near.project, store.head()!.project));
      // Someone who was away for a while catches up from an old revision.
      if (i % 13 === 0) {
        far = follow(far, json(changesSince(store, "main", far.rev)!));
        assert.ok(same(far.project, store.head()!.project));
      }
    }
    assert.ok(patches > 70, patches + " patches");
    const none = changesSince(store, "main", store.latest())!;
    assert.deepEqual("patch" in none && none.patch, []);
    // Revisions that never existed, are gone or come after the newest.
    for (const from of [0, -1, 1.5, NaN, store.latest() + 1])
      assert.ok("project" in changesSince(store, "main", from)!, String(from));
    assert.equal(changesSince(store, "nowhere", 1), undefined);
  } finally {
    store.close();
  }
});

test("a reader's patch leaves out what the reader may not see", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "so-changes-"));
  const store = openStore(join(dir.path, "t.sqlite"));
  try {
    const view = (p: Project): Project => ({ ...p, entries: [], chats: [] });
    store.save(store.latest(), sampleBook(random(6), 8), "Autosave");
    const mine = { rev: store.latest(), project: view(store.head()!.project) };
    const next = store.load()!.project;
    next.entries[0].body = "The killer is Ivo.";
    outline(next)[0].scene.title = "Low water";
    store.save(store.latest(), next, "Autosave");
    const reply = json(changesSince(store, "main", mine.rev, view)!);
    assert.ok("patch" in reply);
    assert.doesNotMatch(JSON.stringify(reply), /killer|entries/);
    const now = follow(mine, reply);
    assert.equal(outline(now.project)[0].scene.title, "Low water");
    assert.ok(same(now.project, view(next)));
    const all = changesSince(store, "main", 0, view)!;
    assert.ok("project" in all && !all.project.entries.length);
  } finally {
    store.close();
  }
});

test("GET /api/project/changes answers signed-in people only", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "so-changes-"));
  const store = openStore(join(dir.path, "t.sqlite"));
  const password = crypto.randomUUID();
  const { app, services, stop } = createApp({
    store,
    dir: dir.path,
    backupDir: join(dir.path, "backups"),
    password,
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/`;
  try {
    const url = base + "project/changes?from=" + store.latest();
    assert.equal((await fetch(url)).status, 401);
    const login = await fetch(base + "login", {
      method: "POST",
      headers: { "X-Writer": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const next = copy(store.head()!.project);
    next.title = "Tide";
    const from = store.latest();
    const rev = store.save(from, next, "Autosave");
    const roles: [Role, number][] = [
      ["viewer", 403],
      ["editor", 200],
    ];
    for (const [role, status] of roles) {
      // Readers may see less, so they get nothing from here by accident.
      const alone = express();
      alone.use((_req, res, next) => {
        res.locals.book = "main";
        res.locals.user = { name: "ivo", role };
        next();
      });
      changeRoutes(alone, services);
      const listener = alone.listen(0, "127.0.0.1");
      await once(listener, "listening");
      const { port } = listener.address() as AddressInfo;
      const path = "/api/project/changes?from=" + from;
      const answer = await fetch("http://127.0.0.1:" + port + path);
      listener.close();
      listener.closeAllConnections();
      assert.equal(answer.status, status, role);
      if (status === 403)
        assert.doesNotMatch(await answer.text(), /Tide|patch/);
    }
    const reply = await fetch(url, { headers: { cookie } });
    assert.deepEqual(await reply.json(), {
      rev,
      from,
      patch: [{ p: ["title"], v: "Tide" }],
      sum: digest(next),
      role: "owner",
    });
  } finally {
    server.close();
    server.closeAllConnections();
    await stop();
    store.close();
  }
});
