import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  addDays,
  addMonths,
  dayHere,
  isDay,
  monthOf,
  streaks,
  sums,
  weekOf,
  weekday,
  type Writing,
} from "../shared/writingDays.ts";
import { startApp, type RunningApp } from "./inProcess.ts";
import { random } from "./random.ts";
import { openStore } from "../server/storage.ts";

const none = { weekdays: [], days: [] };

test("dates stay dates through months, leap days and changes of the clock", () => {
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2027-03-28", 1), "2027-03-29");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
  assert.equal(addMonths("2026-12-31", 1), "2027-01-01");
  assert.equal(addMonths("2026-01-15", -1), "2025-12-01");
  assert.equal(monthOf("2026-12-22"), "2026-12-01");
  assert.equal(weekday("2026-12-22"), 2);
  assert.equal(weekOf("2026-12-22"), "2026-12-21");
  assert.equal(weekOf("2026-12-20"), "2026-12-14");
  assert.equal(weekOf("2026-12-20", 0), "2026-12-20");
  assert.equal(dayHere(new Date(2026, 0, 31, 23, 59)), "2026-01-31");
  assert.ok(isDay("2028-02-29"));
  for (const wrong of ["2027-02-29", "2026-1-1", "", null, "9999999-01-01", 7])
    assert.ok(!isDay(wrong), String(wrong));
});

test("a streak passes over days of rest and waits for today", () => {
  const today = "2026-12-22"; // A Tuesday.
  const week = ["2026-12-17", "2026-12-18", "2026-12-21"];
  assert.deepEqual(streaks(week, none, today), { current: 1, best: 2 });
  const weekend = { weekdays: [0, 6], days: [] };
  assert.deepEqual(streaks(week, weekend, today), { current: 3, best: 3 });
  // Writing on a day of rest counts.
  assert.equal(streaks([...week, "2026-12-20"], weekend, today).current, 4);
  // Yesterday without words ends it, a holiday doesn't.
  const early = week.slice(0, 2);
  assert.deepEqual(streaks(early, weekend, today), { current: 0, best: 2 });
  assert.deepEqual(
    streaks(early, { ...weekend, days: ["2026-12-21"] }, today),
    { current: 2, best: 2 },
  );
  assert.deepEqual(streaks([], weekend, today), { current: 0, best: 0 });
  // Days that lie ahead of this device's clock don't count yet.
  assert.equal(streaks(["2026-12-23"], none, today).current, 0);
});

test("streaks agree with counting day by day", () => {
  const r = random(20261222);
  for (let round = 0; round < 300; round++) {
    const start = "2026-02-01",
      length = 1 + r.below(60),
      today = addDays(start, length - 1);
    const all = Array.from({ length }, (_, i) => addDays(start, i));
    const written = all.filter(() => r.chance(0.6));
    const rest = {
      weekdays: [0, 1, 2, 3, 4, 5, 6].filter(() => r.chance(0.2)),
      days: all.filter(() => r.chance(0.1)),
    };
    let current = 0,
      best = 0;
    for (const day of all)
      if (written.includes(day)) best = Math.max(best, ++current);
      else if (
        day !== today &&
        !rest.days.includes(day) &&
        !rest.weekdays.includes(weekday(day))
      )
        current = 0;
    assert.deepEqual(streaks(written, rest, today), { current, best });
  }
});

test("sums add up what one key brings together", () => {
  const days = [
    { day: "2026-12-20", book: "a", words: 5 },
    { day: "2026-12-21", book: "a", words: 7 },
    { day: "2026-12-21", book: "b", words: -3 },
  ];
  assert.deepEqual(
    [...sums(days, (x) => weekOf(x.day))],
    [
      ["2026-12-14", 5],
      ["2026-12-21", 4],
    ],
  );
  assert.equal(sums(days, (x) => x.book).get("a"), 12);
});

/** Adds a sentence to the first scene, as this person. */
async function write(
  call: RunningApp["call"],
  cookie: string,
  words: string,
  book = "main",
  day?: string,
) {
  const headers = { "X-Project": book };
  const read = await call("/api/project", cookie, undefined, "GET", headers);
  const { rev, project } = await read.json();
  const scene = project.acts[0].chapters[0].scenes[0];
  Object.assign(scene, { html: true, body: scene.body + `<p>${words}</p>` });
  const saved = await call(
    "/api/project",
    cookie,
    { rev, project, label: "Autosave", day },
    "PUT",
    headers,
  );
  assert.equal(saved.status, 200);
}

test("everyone sees only the days they wrote themselves", async (t) => {
  const app = await startApp();
  t.after(app.stop);
  const { call } = app;
  const mine = async (cookie: string): Promise<Writing> =>
    (await call("/api/writing", cookie)).json();
  const total = (w: Writing) => w.days.reduce((n, x) => n + x.words, 0);
  const owner = await app.login(),
    anna = await app.person("anna", "editor"),
    reader = await app.person("rea", "viewer");
  await write(call, owner, "one two three");
  await write(call, anna, "four five");
  assert.equal(total(await mine(owner)), 3);
  assert.equal(total(await mine(anna)), 2);
  assert.equal(total(await mine(reader)), 0);
  // Nothing in a request changes whose days they are.
  for (const path of [
    "/api/writing?name=owner",
    "/api/writing?user=owner&account=owner",
  ])
    assert.equal(total(await (await call(path, anna)).json()), 2);
  assert.equal((await call("/api/writing")).status, 401);

  // Words count for the date where the writer is, if that can be true.
  const yesterday = addDays(new Date().toISOString().slice(0, 10), -1);
  await write(call, anna, "late words", "main", yesterday);
  await write(call, anna, "old words", "main", "2001-01-01");
  const { days } = await mine(anna);
  assert.equal(days.find((x) => x.day === yesterday)?.words, 2);
  assert.ok(!days.some((x) => x.day.startsWith("2001")));

  // Readers may rest and sprint too. It is their own list.
  const sprint = {
    id: "11111111-aaaa",
    start: Date.now() - 1500_000,
    minutes: 25,
    words: 412,
  };
  const sprints = [sprint, { ...sprint, id: "22222222-aaaa", words: -5 }];
  for (const cookie of [anna, anna, reader])
    assert.equal(
      (await call("/api/writing/sprints", cookie, { sprints })).status,
      200,
    );
  assert.equal((await mine(anna)).sprints.length, 2);
  assert.equal((await mine(reader)).sprints.length, 2);
  assert.equal((await mine(owner)).sprints.length, 0);
  for (const wrong of [
    { minutes: 61 },
    { minutes: 0 },
    { words: 1.5 },
    { words: 1e9 },
    { start: Date.now() * 2 },
    { id: "x" },
  ])
    assert.equal(
      (
        await call("/api/writing/sprints", anna, {
          sprints: [{ ...sprint, id: "33333333-aaaa", ...wrong }],
        })
      ).status,
      400,
    );

  const rest = { weekdays: [6, 0, 6], days: ["2026-12-25", "2026-12-24"] };
  assert.equal(
    (await call("/api/writing/rest", anna, rest, "PUT")).status,
    200,
  );
  assert.deepEqual((await mine(anna)).rest, {
    weekdays: [0, 6],
    days: ["2026-12-24", "2026-12-25"],
  });
  assert.deepEqual((await mine(owner)).rest, none);
  for (const wrong of [
    { weekdays: [7], days: [] },
    { weekdays: [], days: ["2026-02-30"] },
    { weekdays: "0" },
  ])
    assert.equal(
      (await call("/api/writing/rest", anna, wrong, "PUT")).status,
      400,
    );

  // Removing them takes away one's own and nothing else.
  assert.equal(
    (await call("/api/writing", anna, { everything: true }, "DELETE")).status,
    200,
  );
  const empty = await mine(anna);
  assert.deepEqual([empty.days, empty.sprints, empty.rest], [[], [], none]);
  assert.equal(total(await mine(owner)), 3);
  assert.equal((await mine(reader)).sprints.length, 2);

  // An account that is removed leaves nothing for the next with its name.
  await write(call, anna, "again");
  await call("/api/accounts", owner, { name: "anna", remove: true });
  assert.equal(total(await mine(await app.person("anna", "editor"))), 0);
});

test("a deleted project keeps its days, and titles stay with those who may read them", async (t) => {
  const app = await startApp();
  t.after(app.stop);
  const { call, store } = app;
  const anna = await app.person("anna", "editor");
  const second = store.create("Second");
  app.services.access.assign("anna", second, "editor");
  await write(call, anna, "one two three", second);
  await write(call, anna, "four");
  const mine = async (): Promise<Writing> =>
    (await call("/api/writing", anna)).json();
  assert.ok((await mine()).projects.some((p) => p.title === "Second"));
  // Without access the title is gone, the words are not.
  app.services.access.assign("anna", second, "none");
  const { days, projects } = await mine();
  assert.ok(!projects.some((p) => p.title === "Second"));
  assert.equal(days.length, 2);
  store.remove(second);
  const after = (await mine()).days;
  assert.deepEqual(after.map((x) => [x.book, x.words]).sort(), [
    ["", 3],
    ["main", 1],
  ]);
});

test("earlier words of a project go to the owner when nobody else writes", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "script-orchard-days-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const people of [0, 1]) {
    const path = join(dir, people + ".sqlite");
    const old = openStore(path);
    old.db.exec(
      "INSERT INTO activity VALUES('main','2026-05-01',120),('main','2026-05-02',-4); DROP TABLE writing_days",
    );
    if (people)
      old.db.exec("INSERT INTO writers(name,role) VALUES('anna','editor')");
    old.close();
    const store = openStore(path);
    const { n } = store.db
      .prepare("SELECT count(*) AS n FROM writing_days WHERE name='owner'")
      .get()!;
    assert.equal(n, people ? 0 : 2);
    store.close();
  }
});
