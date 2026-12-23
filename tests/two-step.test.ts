import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openStore } from "../server/storage.ts";
import { ownerPassword, serve, testFolder } from "./serve.ts";

const command = (dir: string, ...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["server/two-step.ts", ...args],
    { env: { ...process.env, DATA_DIR: dir }, encoding: "utf8" },
  );
  return { status, out: stdout.trim(), problem: stderr.trim() };
};

test("a command on the running server lets a locked-out owner back in", async (t) => {
  const { dir, remove } = testFolder();
  const s = await serve(dir);
  t.after(async () => {
    await s.close();
    remove();
  });
  const cookie = await s.login();
  // Both the authenticator and every recovery code are lost.
  const lose = (name: string) =>
    s.db
      .prepare("INSERT INTO factors VALUES(?,?,0,'[]')")
      .run(name, new Uint8Array(20));
  lose("owner");
  await s.add(cookie, "anna");
  lose("anna");
  s.db.prepare("INSERT INTO lockouts VALUES('owner',5,?)").run(Date.now() * 2);
  // Wrong codes have locked it on top of that.
  assert.equal(await s.login(), "429");
  assert.equal(
    command(dir, "list").out,
    "Two-step sign-in is on for anna, owner.",
  );

  const wrong = command(dir, "off", "nobody");
  assert.equal(wrong.status, 1);
  assert.match(wrong.problem, /^Two-step sign-in is not on for "nobody"\./);
  assert.equal(await s.login(), "429");

  const done = command(dir, "off", "Owner");
  assert.equal(done.status, 0, done.problem);
  assert.match(done.out, /^Two-step sign-in is off for owner\. 1 device was/);
  // Whoever was signed in has to sign in again, and only the password counts.
  assert.equal(await s.who(cookie), undefined);
  const again = await s.login();
  assert.equal(await s.who(again), "owner");
  assert.equal(await s.login("owner", ownerPassword + "x"), "401");
  assert.equal(command(dir, "list").out, "Two-step sign-in is on for anna.");
  const [entry] = ((await s.json("audit?show=account", again)) as any[]).filter(
    (x) => x.action === "Two-step sign-in",
  );
  assert.equal(entry.actor, "server");
  assert.equal(
    entry.detail,
    "Turned off for owner with a command on the server",
  );
});

test("the command refuses folders and words it doesn't know", (t) => {
  const { dir, remove } = testFolder();
  t.after(remove);
  for (const args of [[], ["on", "owner"], ["off"], ["off", "a", "b"]]) {
    const { status, problem } = command(dir, ...args);
    assert.equal(status, 1);
    assert.match(problem, /^Use: node server\/two-step\.ts list, or/);
  }
  assert.match(
    command(join(dir, "missing"), "off", "owner").problem,
    /There is no workspace at .+ Set DATA_DIR/,
  );
  mkdirSync(join(dir, "data"));
  const store = openStore(join(dir, "data", "writer.sqlite"));
  store.db.exec("PRAGMA user_version=999");
  store.close();
  assert.match(
    command(join(dir, "data"), "off", "owner").problem,
    /belongs to a newer release/,
  );
});
