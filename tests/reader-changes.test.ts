import test from "node:test";
import assert from "node:assert/strict";
import { apply, digest } from "../shared/patch.ts";
import { readerProject } from "../shared/reader.ts";
import { startApp } from "./inProcess.ts";
import { fullProject, open, secret } from "./readerProject.ts";

test("a viewer's changes lead from one reader's copy to the next", async () => {
  const app = await startApp();
  try {
    const { store } = app;
    const from = store.save(store.latest(), fullProject(), "Autosave")!;
    const viewer = await app.person("reader", "viewer");
    const before = readerProject(store.head()!.project);
    const next = structuredClone(store.head()!.project);
    const [scene] = next.acts[0].chapters[0].scenes;
    scene.title = open + " new title";
    scene.beats = secret + " new beats";
    next.goal = 4321;
    const rev = store.save(from, next, "Autosave")!;
    const get = async (since: number) => {
      const r = await app.call("/api/project/changes?from=" + since, viewer);
      assert.equal(r.status, 200);
      const text = await r.text();
      assert.ok(!text.includes(secret), "since " + since);
      assert.ok(!text.includes("4321"), "since " + since);
      return JSON.parse(text);
    };
    const now = readerProject(store.head()!.project);
    const changes = await get(from);
    assert.equal(changes.rev, rev);
    assert.deepEqual(apply(before, changes.patch), now);
    assert.equal(changes.sum, digest(now));
    // Without a known revision, all of the reader's copy.
    assert.deepEqual((await get(0)).project, JSON.parse(JSON.stringify(now)));
  } finally {
    await app.stop();
  }
});
