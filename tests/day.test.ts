import { test } from "node:test";
import assert from "node:assert/strict";
import { createSync } from "../src/sync.ts";
import { localDay } from "../src/wordGoals.ts";
import { copy } from "../shared/patch.ts";
import { fakeClock } from "./clock.ts";
import { random, sampleBook } from "./random.ts";

test("a day is the writer's own calendar date", () => {
  const zone = process.env.TZ;
  const evening = new Date("2026-06-30T22:30:00Z");
  try {
    for (const [place, day] of [
      ["UTC", "2026-06-30"],
      ["Europe/Athens", "2026-07-01"],
      ["Pacific/Kiritimati", "2026-07-01"],
      ["America/Los_Angeles", "2026-06-30"],
    ]) {
      process.env.TZ = place;
      assert.equal(localDay(evening), day, place);
    }
    process.env.TZ = "America/Los_Angeles";
    assert.equal(localDay(new Date("2026-01-01T07:59:00Z")), "2025-12-31");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("each save says which day it is for the writer", async () => {
  const clock = fakeClock(),
    base = sampleBook(random(1)),
    days: unknown[] = [];
  let day = "2026-01-31",
    rev = 10;
  const sync = createSync(
    { rev, project: base },
    {
      api: (async (_path: string, method = "GET", data: any) => {
        if (method !== "PUT") return { rev, project: base };
        days.push(data.day);
        return { rev: ++rev };
      }) as never,
      clock,
      user: { name: "me", role: "editor" },
      online: () => true,
      interval: () => 750,
      day: () => day,
      copy: { on: () => false, write: async () => {} },
    },
  );
  for (const title of ["One", "Two"]) {
    sync.change({ ...copy(base), title });
    await clock.pass(1000);
    day = "2026-02-01";
  }
  assert.deepEqual(days, ["2026-01-31", "2026-02-01"]);
});
