import { test } from "node:test";
import assert from "node:assert/strict";
import { day } from "../src/dates.ts";

test("stored days are written for people, without moving to the day before", () => {
  assert.equal(day("2026-11-02", "en-GB"), "2 Nov 2026");
  assert.equal(day("2026-11-02T23:59:00Z", "en-GB"), "2 Nov 2026");
  assert.equal(day("2026-11-02", "el"), "2 Νοε 2026");
  for (const other of ["", "Day 3", "2026-02-31", "2026-13-01"])
    assert.equal(day(other, "en-GB"), other);
});
