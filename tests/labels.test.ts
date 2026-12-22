import test from "node:test";
import assert from "node:assert/strict";
import {
  keepsVersion,
  keptForEditors,
  keptPerEditor,
  labelOf,
} from "../server/labels.ts";
import { audit } from "../server/migrate.ts";
import { keptPerDay } from "../server/storage.ts";
import { startApp } from "./inProcess.ts";

test("clients choose between three names and no others", () => {
  assert.deepEqual(
    ["Snapshot", "Import", "Restore", "Rename", "Universe", "", null, {}].map(
      labelOf,
    ),
    [
      "Snapshot",
      "Import",
      "Restore",
      "Autosave",
      "Autosave",
      "Autosave",
      "Autosave",
      "Autosave",
    ],
  );
});

test("editors keep some versions a day, and the owner's are safe", async () => {
  const app = await startApp();
  try {
    const { db } = app.store;
    const keeps = (user: string, label = "Snapshot", now?: number) =>
      keepsVersion(db, "main", user, label, now);
    const use = (user: string) => {
      let used = 0;
      while (keeps(user) && used < 200) {
        audit(db, "main", user, "Snapshot #" + used++, "");
      }
      return used;
    };
    assert.equal(keeps("ann", "Autosave"), false);
    assert.equal(use("ann"), keptPerEditor);
    assert.equal(keeps("ann", "Restore"), false);
    assert.equal(use("ben"), keptForEditors - keptPerEditor);
    assert.equal(use("cleo"), 0);
    assert.ok(keptForEditors < keptPerDay);
    assert.equal(keeps("owner"), true);
    // Another project, and another day.
    assert.equal(keepsVersion(db, "other", "ann", "Snapshot"), true);
    assert.equal(keeps("ann", "Snapshot", Date.now() + 86400000), true);
  } finally {
    await app.stop();
  }
});

test("a restore beyond that is stored in full, and thinned out later", async () => {
  const app = await startApp();
  try {
    const editor = await app.person("ann", "editor");
    const read = async () =>
      (await app.call("/api/project", editor)).json() as Promise<any>;
    for (let i = 0; i < keptPerEditor + 5; i++) {
      const now = await read();
      now.project.title = "Title " + i;
      const label = i % 2 ? "Restore" : "Snapshot";
      const r = await app.call(
        "/api/project",
        editor,
        { ...now, label },
        "PUT",
      );
      assert.equal(r.status, 200);
      assert.equal((await read()).project.title, "Title " + i);
    }
    const labels = app.store.history().map((row: any) => row.label);
    assert.equal(
      labels.filter((label: string) => label !== "Autosave").length,
      keptPerEditor + 1, // and the first version of the project
    );
    assert.deepEqual(labels.slice(0, 5), Array(5).fill("Autosave"));
  } finally {
    await app.stop();
  }
});
