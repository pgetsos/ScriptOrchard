// Both halves of saving together: the browser's module and the real server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempDisposableSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app.ts";
import { openStore } from "../server/storage.ts";
import { createSync, type Clock, type Env } from "../src/sync.ts";
import { newScene, outline, type Project } from "../shared/model.ts";
import { copy, same } from "../shared/patch.ts";
import { fakeClock } from "./clock.ts";

test("two pages save to the real server, which tidies what they send", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "so-saving-"));
  const store = openStore(join(dir.path, "t.sqlite"));
  const password = crypto.randomUUID();
  const { app, stop } = createApp({
    store,
    dir: dir.path,
    backupDir: join(dir.path, "backups"),
    password,
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/`;
  const headers = { "X-Writer": "1", "Content-Type": "application/json" };
  try {
    const login = await fetch(base + "login", {
      method: "POST",
      headers,
      body: JSON.stringify({ password }),
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const asked: string[] = [];
    /** Runs while a save is on its way back. */
    let meanwhile = () => {};
    const api = (async (path, method = "GET", data) => {
      asked.push(method + " " + path.split("?")[0]);
      const r = await fetch(base + path, {
        method,
        headers: { ...headers, cookie },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      const result = await r.json();
      if (method === "PUT") meanwhile();
      if (!r.ok) throw Object.assign(Error(result.error), { status: r.status });
      return result;
    }) as Env["api"];
    const first = await api<{
      rev: number;
      project: Project;
      user: Env["user"];
    }>("project");
    // Nothing is saved by the clock here, only when the test asks for it.
    const clock: Clock = fakeClock();
    const page = () =>
      createSync(copy({ rev: first.rev, project: first.project }), {
        api,
        clock,
        user: first.user,
        online: () => true,
        interval: () => 750,
        day: () => "2026-01-01",
        copy: { on: () => false, write: async () => {} },
      });
    const [one, two] = [page(), page()];
    const write = (sync: typeof one, body: string) => {
      const next = copy(sync.project.get());
      Object.assign(outline(next)[0].scene, { html: true, body });
      sync.change(next);
    };
    const text = (p: Project) => outline(p)[0].scene.body;

    write(one, '<p onclick="x()">One <blink>big</blink> day.</p>');
    meanwhile = () => {
      meanwhile = () => {};
      write(one, '<p onclick="x()">One <blink>big</blink> day and more.</p>');
    };
    await one.save();
    assert.equal(text(one.project.get()), "<p>One big day and more.</p>");
    assert.ok(same(one.project.get(), store.head()!.project));
    assert.equal(one.project.get().conflicts, undefined);
    assert.equal(one.status.get(), "Saved");

    // The other page hears of it, and gets only the change.
    asked.length = 0;
    await two.hear(store.latest());
    assert.ok(same(two.project.get(), store.head()!.project));
    assert.deepEqual(asked, ["GET project/changes"]);

    // Both write at once. The second save is refused and brought together.
    const added = copy(two.project.get());
    added.acts[0].chapters[0].scenes.push({ ...newScene(), title: "New" });
    write(one, "<p>One big day and more. Later.</p>");
    two.change(added);
    await one.save();
    asked.length = 0;
    await two.save();
    assert.deepEqual(asked, [
      "PUT project",
      "GET project/changes",
      "PUT project",
    ]);
    const { project } = store.head()!;
    assert.equal(text(project), "<p>One big day and more. Later.</p>");
    assert.ok(outline(project).some((r) => r.scene.title === "New"));
    assert.ok(same(two.project.get(), project));
    assert.equal(project.conflicts, undefined);
  } finally {
    server.close();
    server.closeAllConnections();
    await stop();
    store.close();
  }
});
