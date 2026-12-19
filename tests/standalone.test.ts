import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { start } = createRequire(import.meta.url)(
  "../packaging/standalone/session.cjs",
);

import { createServer } from "node:net";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { dailyBackup } from "../server/accounts.ts";
const { profile } = createRequire(import.meta.url)(
  "../packaging/standalone/profile.cjs",
);
const phrase = "my temporary test phrase";
const noPrompt = async () => {
  throw Error("Unexpected prompt");
};
test("standalone requires its window token, persists edits and reuses the local profile", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-local-"));
  const vault = profile(home, null);
  const password = await vault.open(async () => phrase);
  let failure;
  const boot = () =>
    start({
      root: process.cwd(),
      node: process.execPath,
      home,
      password,
      settings: vault.settings(),
      prompt: noPrompt,
      onFailure: (err: Error) => {
        failure = err;
      },
    });
  let app = await boot();
  t.after(async () => {
    await app.stop();
    rmSync(home, { recursive: true, force: true });
  });
  const first = app;
  const session = "nw_session=" + app.cookie;
  const api = async (path: string, method = "GET", body?: unknown) =>
    fetch(app.origin + "/api/" + path, {
      method,
      headers: {
        ...app.headers,
        cookie: "nw_session=" + app.cookie,
        "X-Writer": "1",
        origin: app.origin,
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  assert.equal(
    (
      await fetch(app.origin + "/api/workspace", {
        headers: { cookie: session },
      })
    ).status,
    403,
  );
  assert.equal(
    await (
      await fetch(app.origin + "/api/workspace", { headers: app.headers })
    ).json(),
    null,
  );
  const workspace = await (await api("workspace")).json();
  assert.equal(workspace.user.role, "owner");
  workspace.project.title = "A Lantern in the Rain";
  const saved = await api("project", "PUT", {
    rev: workspace.rev,
    project: workspace.project,
  });
  assert.equal(saved.status, 200, await saved.text());
  assert.equal((await (await api("godot-status")).json()).bridge, true);
  const copies = await (
    await api("copies", "POST", { rev: workspace.rev + 1 })
  ).json();
  assert.ok(copies.some((name: string) => name.startsWith("writer-manual-")));
  workspace.project.title = "Revised";
  const revised = await api("project", "PUT", {
    project: workspace.project,
    rev: (await (await api("workspace")).json()).rev,
  });
  assert.equal(revised.status, 200);
  const rev = (await revised.json()).rev;
  const restored = await api("copies", "POST", {
    rev,
    name: copies.find((s: string) => s.startsWith("writer-manual-")),
  });
  assert.equal(restored.status, 200);
  assert.equal(
    (await (await api("workspace")).json()).project.title,
    "A Lantern in the Rain",
  );
  assert.equal(await app.stop(), true);
  app = await boot();
  assert.equal(app.origin, first.origin);
  assert.notDeepEqual(app.headers, first.headers);
  assert.notEqual(app.cookie, first.cookie);
  assert.equal(await profile(home, null).open(async () => phrase), password);
  assert.equal(
    (await (await api("workspace")).json()).project.title,
    "A Lantern in the Rain",
  );
  assert.equal(await app.stop(), true);
  const busy = createServer();
  busy.listen(Number(new URL(app.origin).port), "127.0.0.1");
  await once(busy, "listening");
  t.after(() => {
    busy.close();
  });
  app = await boot();
  assert.notEqual(app.origin, first.origin);
  assert.equal(
    (await (await api("workspace")).json()).project.title,
    "A Lantern in the Rain",
  );
  assert.equal(await app.stop(), true);
  assert.equal(failure, undefined);
});

test("Preview 1 credentials survive migration, keyring failures and recovery", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-profile-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const file = join(home, "owner-password.txt");
  const password = "e".repeat(64);
  writeFileSync(file, password);
  const bad = {
    encryptString() {
      throw Error("keyring unavailable");
    },
  };
  await assert.rejects(profile(home, bad).open(noPrompt), /keyring/);
  assert.equal(readFileSync(file, "utf8"), password);
  const safe = {
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  };
  assert.equal(await profile(home, safe).open(noPrompt), password);
  assert.equal(existsSync(file), false);
  const vault = profile(home, safe);
  assert.equal(await vault.open(noPrompt), password);
  vault.save(password, phrase);
  assert.equal(
    readFileSync(join(home, "owner.key"), "utf8").includes(password),
    false,
  );
  assert.equal(
    await profile(home, null).open(async (m: string) =>
      m === "unlock" ? "wrong" : null,
    ),
    null,
  );
  await assert.rejects(
    profile(home, null).open(async () => "a".repeat(64)),
    /does not match/,
  );
  assert.equal(
    await profile(home, null).open(async (m: string) =>
      m === "recover" ? password : m === "unlock" ? "wrong" : phrase + "2",
    ),
    password,
  );
  assert.equal(
    await profile(home, null).open(async () => phrase + "2"),
    password,
  );
});
test("draft acknowledgements may not clear newer or unrelated work", (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-recover-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { journal } = profile(home, null);
  for (const id of ["a", "b"])
    journal("main", { id, rev: 3, project: { title: id } });
  journal("main", { id: "a", clear: true });
  assert.equal(journal("second"), undefined);
  assert.equal(profile(home, null).pendingBook(), "main");
  assert.equal(profile(home, null).journal("main").project.title, "b");
  journal("main", { id: "b", clear: true });
  assert.equal(journal("main"), undefined);
  assert.equal(profile(home, null).pendingBook(), undefined);
});
test("desktop hourly snapshots honor the chosen folder and retention", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-copies-"));
  const db = new DatabaseSync(":memory:");
  t.after(() => {
    db.close();
    rmSync(home, { recursive: true, force: true });
  });
  db.exec("CREATE TABLE texts(body TEXT)");
  const vault = profile(home, null);
  const folder = join(home, "external");
  vault.configure({ schedule: "hourly", keep: 2 }, folder);
  assert.equal(profile(home, null).settings().folder, folder);
  assert.throws(() => vault.configure({ schedule: "weekly", keep: 0 }));
  const run = (hour: number) =>
    dailyBackup(db, folder, new Date(Date.UTC(2026, 1, 1, hour)), 2, true);
  const oldest = await run(1);
  assert.equal(await run(1), undefined);
  const second = await run(2);
  const latest = await run(3);
  assert.equal(existsSync(oldest!), false);
  assert.ok(existsSync(second!) && existsSync(latest!));
});
