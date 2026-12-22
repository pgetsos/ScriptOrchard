// Run with node --expose-gc tests/desktop-soak.mjs [seconds]. No real user profile.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { openStore } from "../server/storage.ts";
import { blank, newScene } from "../shared/model.ts";
import { wordCount } from "../server/projects.ts";
import { scheduledBackup } from "../server/accounts.ts";
const seconds = Number(process.argv[2] || 600);
assert.ok(Number.isFinite(seconds) && seconds > 0);
const home = mkdtempSync(join(tmpdir(), "orchard-soak-")),
  file = join(home, "writer.sqlite");
let store = openStore(file);
const project = blank();
project.acts[0].chapters[0].scenes = Array.from({ length: 500 }, (_, i) => ({
  ...newScene(),
  title: "Chapter " + i,
  body: "The lighthouse beam swept past. ".repeat(400),
}));
const start = performance.now();
let cycles = 0,
  peak = 0,
  baseline = 0,
  latest = 0;
try {
  do {
    project.title = "Cycle " + cycles;
    project.acts[0].chapters[0].scenes[cycles % 500].summary =
      "Revised " + cycles;
    assert.ok(store.save(store.latest(), project, "Autosave"));
    if (cycles % 20 === 0) {
      await scheduledBackup(
        store.db,
        join(home, "backups"),
        new Date(Date.UTC(2026, 1, 1, cycles)),
        2,
        true,
      );
      store.close();
      store = openStore(file);
    }
    const saved = store.load().project;
    assert.equal(saved.title, project.title);
    assert.equal(wordCount(saved), 1000000);
    if (cycles % 10 === 0) {
      global.gc?.();
      const stats = process.memoryUsage();
      latest = Math.round(stats.heapUsed / 1048576);
      peak = Math.max(peak, Math.round(stats.rss / 1048576));
      if (cycles === 20) baseline = latest;
      console.log({ cycles, latest, peak });
    }
    cycles++;
    await wait(550);
  } while (performance.now() - start < seconds * 1000);
  if (global.gc && baseline)
    assert.ok(latest < baseline + 100, "Unexpected retained heap growth");
  console.log({ cycles, seconds, baseline, latest, peak });
} finally {
  store.close();
  rmSync(home, { recursive: true, force: true });
}
