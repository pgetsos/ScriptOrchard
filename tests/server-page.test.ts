import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { scheduledBackup } from "../server/accounts.ts";
import { backupFiles, isScheduled } from "../server/backupFiles.ts";
import { errands } from "../server/errands.ts";
import { newer } from "../server/updates.ts";
import { ownerPassword, serve, testFolder } from "./serve.ts";

test("the owner sees what each project stores and who is signed in", async (t) => {
  const { dir, remove } = testFolder();
  const s = await serve(dir, { backupPlan: { schedule: "daily", keep: 7 } });
  t.after(async () => {
    await s.close();
    remove();
  });
  const owner = await s.login();
  await s.add(owner, "anna");
  const anna = await s.login("anna", "a-throwaway-writer-password");
  await s.login("anna", "a-throwaway-writer-password");
  s.db
    .prepare("INSERT INTO media VALUES('main','m1','Cover','image/png',?)")
    .run(randomBytes(5000));
  const file = await scheduledBackup(s.db, join(dir, "backups"));
  writeFileSync(join(dir, "backups", "notes.txt"), "not a backup");

  const page = await s.json("server", owner);
  assert.match(page.version, /^\d+\.\d+\.\d+$/);
  const [main] = page.projects;
  assert.equal(main.id, "main");
  assert.deepEqual(main.media, { files: 1, size: 5000 });
  assert.ok(main.text > 100 && main.history.size > 100);
  assert.ok(page.database.size > 5000 && page.database.free > 0);
  assert.equal(page.backups.schedule, "daily");
  assert.equal(page.backups.keep, 7);
  assert.equal(page.backups.count, 1);
  assert.ok(file!.endsWith(page.backups.latest.name));
  assert.equal(page.backups.failed, undefined);
  assert.deepEqual(page.backups.missing, []);
  s.services.backupDone(false);
  assert.ok((await s.json("server", owner)).backups.failed > 0);
  assert.deepEqual(page.features, {
    passkeys: false,
    tokens: false,
    updates: false,
  });
  assert.deepEqual(
    page.people.map((x: any) => [x.name, x.devices]),
    [
      ["owner", 1],
      ["anna", 2],
    ],
  );

  // Nobody else sees or ends anything here.
  assert.equal((await s.call("server", anna)).status, 403);
  assert.equal(
    (await s.call("server/sign-out", anna, { name: "owner" })).status,
    403,
  );
  const out = await s.call("server/sign-out", owner, { name: "anna" });
  assert.equal((await out.json()).ended, 2);
  assert.equal(await s.who(anna), undefined);
  // The owner's own device stays signed in.
  await s.login();
  await s.call("server/sign-out", owner, { name: "owner" });
  assert.equal(await s.who(owner), "owner");
  assert.equal((await s.json("server", owner)).people[0].devices, 1);
  assert.equal(
    (await s.call("server/sign-out", owner, { name: "nobody" })).status,
    404,
  );
});

test("backups from a clock that was ahead don't push out the ones made since", async (t) => {
  const { dir, remove } = testFolder();
  const s = await serve(dir);
  t.after(async () => {
    await s.close();
    remove();
  });
  const owner = await s.login(),
    folder = join(dir, "backups"),
    year = 366 * 86400;
  const seed = (name: string, ahead: number) => {
    writeFileSync(join(folder, name), "x");
    const time = Date.now() / 1000 + ahead;
    utimesSync(join(folder, name), time, time);
  };
  for (const n of [1, 2, 3]) {
    seed(`writer-2027-12-0${n}.sqlite`, year + n);
    seed(`writer-2026-12-0${n}.sqlite`, n - 100);
  }
  for (let n = 0; n < 20; n++) seed(`writer-manual-${1900e9 + n}.sqlite`, year);
  const daily = () => backupFiles(folder).filter(isScheduled);
  assert.equal(daily()[0].name, "writer-2026-12-03.sqlite");
  await scheduledBackup(s.db, folder, new Date("2026-12-04"), 3);
  assert.deepEqual(
    daily().map((file) => file.name),
    ["04", "03", "02"].map((day) => `writer-2026-12-${day}.sqlite`),
  );
  const before = Date.now();
  const r = await s.call("copies", owner, { password: ownerPassword });
  const manual = ((await r.json()) as string[]).filter((name) =>
    name.startsWith("writer-manual-"),
  );
  assert.equal(manual.length, 20);
  assert.ok(Number(/\d+/.exec(manual.at(-1)!)![0]) >= before);
  assert.equal(
    (await s.json("server", owner)).backups.latest.name,
    manual.at(-1),
  );
});

test("releases are looked up only after the owner turned it on", async (t) => {
  let asked = 0,
    answer: [number, string] = [200, '{"tag_name":"v99.1.0"}'];
  const seen: string[] = [];
  const feed = createServer((req, res) => {
    asked++;
    seen.push(JSON.stringify(req.headers));
    res.writeHead(answer[0]).end(answer[1]);
  }).listen(0, "127.0.0.1");
  await once(feed, "listening");
  const { dir, remove } = testFolder();
  const s = await serve(dir, {
    releaseFeed: `http://127.0.0.1:${(feed.address() as AddressInfo).port}/`,
  });
  t.after(async () => {
    await s.close();
    feed.close();
    remove();
  });
  const owner = await s.login();
  const { updates } = s.services;
  const never = new AbortController().signal;
  const now = Date.now(),
    day = 86400000;
  await updates.due(never, now);
  const check = async () =>
    (await s.call("server/updates", owner, {})).json() as Promise<any>;
  assert.deepEqual(await check(), { on: false });
  assert.equal(asked, 0);

  await s.call("server/features", owner, { updates: true }, "PUT");
  await updates.due(never, now);
  assert.equal(asked, 1);
  await updates.due(never, now + day / 2);
  assert.equal(asked, 1);
  await updates.due(never, now + day + 1);
  assert.equal(asked, 2);
  const { available } = (await s.json("server", owner)).updates;
  assert.deepEqual(available, {
    version: "99.1.0",
    page: "https://github.com/pgetsos/ScriptOrchard/releases/tag/v99.1.0",
  });
  // The request says nothing about this workspace.
  assert.doesNotMatch(seen.join(), /cookie|authorization|referer|0\.1\d\.\d/i);

  // A page of the service can't choose the text or the link.
  answer = [200, '{"tag_name":"v1.2.3\\" onclick","html_url":"https://x"}'];
  const strange = await check();
  assert.equal(strange.error, "The list of releases could not be read.");
  assert.equal(strange.available.version, "99.1.0");
  answer = [403, "slow down"];
  assert.equal(
    (await check()).error,
    "The list of releases answered with 403.",
  );
  answer = [200, "<html>"];
  assert.match((await check()).error, /could not be read/);

  await s.call("server/features", owner, { updates: false }, "PUT");
  assert.deepEqual((await s.json("server", owner)).updates, { on: false });
});

test("release numbers are compared as numbers", () => {
  assert.ok(newer("0.13.0", "0.12.9"));
  assert.ok(newer("v1.0.0", "0.99.99"));
  assert.ok(newer("0.10.0", "0.9.0"));
  for (const [a, b] of [
    ["0.12.0", "0.12.0"],
    ["0.9.0", "0.10.0"],
    ["", "0.1.0"],
    ["1.0.0-beta", "0.1.0"],
    ["1.0.0", "development"],
  ])
    assert.equal(newer(a, b), false, a + " " + b);
});

test("background work has turns, survives errors and ends with the server", async () => {
  const runs: string[] = [];
  let release = () => {};
  const work = errands(
    {
      slow: async (signal) => {
        runs.push("slow");
        await new Promise<void>((done) => {
          release = done;
          signal.addEventListener("abort", () => done());
        });
      },
      broken: async () => {
        runs.push("broken");
        throw Error("expected in this test");
      },
    },
    5,
  );
  const first = work.run("slow");
  await work.run("broken");
  await work.run("broken");
  // Asked for twice while it runs, so it runs once more, not twice.
  void work.run("slow");
  void work.run("slow");
  assert.deepEqual(runs, ["slow", "broken", "broken"]);
  release();
  await new Promise((done) => setTimeout(done, 10));
  assert.equal(runs.filter((x) => x === "slow").length, 2);
  await work.stop();
  await first;
  await work.run("broken");
  assert.equal(runs.length, 4);
});
