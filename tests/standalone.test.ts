import { openStore } from "../server/storage.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  utimesSync,
  symlinkSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { start, checkWorkspaceKey, checkRuntime } = createRequire(
  import.meta.url,
)("../packaging/standalone/session.cjs");

import { createServer } from "node:net";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { openai } from "../server/openai.ts";
import { settingsNavigation } from "../src/settingItems.ts";
import { DatabaseSync } from "node:sqlite";
import { scheduledBackup } from "../server/accounts.ts";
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
  assert.equal(workspace.gameTools, null);
  assert.equal(
    (await api("writing-tools", "PUT", { gameTools: "false" })).status,
    400,
  );
  assert.equal(
    (await api("writing-tools", "PUT", { gameTools: false })).status,
    200,
  );
  assert.equal((await (await api("workspace")).json()).gameTools, false);
  assert.deepEqual(workspace.prompts, {});
  const prompts = [{ id: "mine", title: "Harsher", body: "Be harsher." }];
  for (const [body, status] of [
    [{ preset: "novel", prompts }, 400],
    [{ preset: "writing", prompts: "x" }, 400],
    [{ preset: "writing", prompts }, 200],
    [{ preset: "screen", prompts: [] }, 200],
    [{ preset: "screen", prompts: null }, 200],
  ] as const)
    assert.equal((await api("prompts", "PUT", body)).status, status);
  assert.deepEqual((await (await api("workspace")).json()).prompts, {
    writing: prompts,
  });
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
  assert.equal((await (await api("workspace")).json()).gameTools, false);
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
  assert.deepEqual(app.books, new Set(["main"]));
  assert.equal(
    (await api("desktop-recover", "POST", { project: {} })).status,
    400,
  );
  const recovered = await api("desktop-recover", "POST", {
    project: workspace.project,
  });
  assert.equal(recovered.status, 200);
  const { id } = await recovered.json();
  assert.notEqual(id, "main");
  assert.deepEqual(
    (await (await api("project?book=" + id)).json()).project,
    workspace.project,
  );
  assert.equal(
    (await (await api("workspace")).json()).project.title,
    "A Lantern in the Rain",
  );
  assert.equal(await app.stop(), true);
  assert.equal(failure, undefined);
});

test(
  "Desktop names the system library that its Node.js needs",
  { skip: process.platform !== "linux" },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "orchard-runtime-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const node = join(dir, "node");
    writeFileSync(
      node,
      "#!/bin/sh\necho 'error while loading shared libraries: libatomic.so.1' >&2\nexit 127\n",
      { mode: 0o700 },
    );
    assert.throws(() => checkRuntime(node), /Install the package libatomic1/);
    checkRuntime(process.execPath);
  },
);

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
  const { db } = openStore(":memory:");
  t.after(() => {
    db.close();
    rmSync(home, { recursive: true, force: true });
  });
  db.exec("CREATE TABLE texts(body TEXT)");
  const vault = profile(home, null);
  const folder = vault.configure(
    { schedule: "hourly", keep: 2 },
    join(home, "external"),
  ).folder;
  assert.equal(profile(home, null).settings().folder, folder);
  assert.throws(() => vault.configure({ schedule: "weekly", keep: 0 }));
  const run = (hour: number) =>
    scheduledBackup(db, folder, new Date(Date.UTC(2026, 1, 1, hour)), 2, true);
  const oldest = await run(1);
  assert.equal(await run(1), undefined);
  const second = await run(2);
  const latest = await run(3);
  assert.equal(existsSync(oldest!), false);
  assert.ok(existsSync(second!) && existsSync(latest!));
});

test("missing owner.key rejects a foreign key before changing credentials, including legacy encrypted settings", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-key-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const password = "e".repeat(64),
    foreign = "c".repeat(64);
  const options = {
    checkKey: checkWorkspaceKey(process.execPath, process.cwd()),
  };
  const key = join(home, "owner.key");
  mkdirSync(join(home, "workspace"));
  const file = join(home, "workspace/writer.sqlite");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)");
  db.close();
  const attempt = (value: string) =>
    profile(home, null, options).open(async (mode: string) =>
      mode === "missing" ? value : phrase,
    );
  await assert.rejects(attempt(foreign), /Cannot verify/);
  assert.equal(existsSync(key), false);
  for (const version of ["legacy", "current"]) {
    const store = new DatabaseSync(file);
    try {
      if (version === "legacy")
        openai(store, password, {}).save({
          baseUrl: "https://example.org",
          apiKey: "test-value",
        });
      else {
        store.exec("DELETE FROM settings");
        store
          .prepare("INSERT INTO settings VALUES('desktop-owner',?)")
          .run(createHash("sha256").update(password).digest("hex"));
      }
    } finally {
      store.close();
    }
    await assert.rejects(attempt(foreign), /does not match/);
    assert.equal(existsSync(key), false);
    assert.equal(await attempt(password), password);
    assert.equal(
      await profile(home, null, options).open(async () => phrase),
      password,
    );
    rmSync(key);
  }
});
test("shared external destinations isolate workspace retention and preserve unowned legacy copies", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-shared-"));
  const { db } = openStore(":memory:");
  t.after(() => {
    db.close();
    rmSync(home, { recursive: true, force: true });
  });
  db.exec("CREATE TABLE texts(body TEXT); INSERT INTO texts VALUES('A')");
  const location = join(home, "Script Orchard Backups");
  mkdirSync(location);
  const legacy = join(location, "writer-2026-02-01T10.sqlite");
  writeFileSync(legacy, "legacy");
  const settings = { schedule: "hourly", keep: 1 };
  const a = join(home, "a"),
    b = join(home, "b");
  mkdirSync(a);
  writeFileSync(
    join(a, "preferences.json"),
    JSON.stringify({ ...settings, folder: location }),
  );
  const first = profile(a, null).settings().folder;
  const second = profile(b, null).configure(settings, location).folder;
  assert.notEqual(first, second);
  assert.equal(profile(a, null).configure(settings, location).folder, first);
  assert.equal(profile(b, null).settings().folder, second);
  const take = (folder: string, hour: number) =>
    scheduledBackup(db, folder, new Date(Date.UTC(2026, 1, 1, hour)), 1, true);
  const original = await take(first, 11);
  db.exec("UPDATE texts SET body='B'");
  const older = await take(second, 11);
  assert.ok(original && older);
  assert.ok(await take(second, 12));
  assert.equal(existsSync(older), false);
  const preserved = new DatabaseSync(original, { readOnly: true });
  try {
    assert.equal(preserved.prepare("SELECT body FROM texts").get()?.body, "A");
  } finally {
    preserved.close();
  }
  assert.equal(readFileSync(legacy, "utf8"), "legacy");
});
test("a broken latest journal is preserved and skipped at launch and when opening a book", (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-damage-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const warnings: string[] = [];
  const vault = profile(home, null, {
    warn: (message: string) => warnings.push(message),
  });
  const data = { id: "draft", rev: 5, project: { title: "still here" } };
  vault.journal("second", data);
  vault.journal("main", data);
  const dir = join(home, "recovery");
  const file = join(
    dir,
    createHash("sha256").update("main").digest("hex") + ".json",
  );
  writeFileSync(file, '{"project":');
  utimesSync(file, new Date(), new Date(Date.now() + 10000));
  assert.equal(vault.pendingBook(), "second");
  assert.equal(vault.journal("main"), undefined);
  assert.equal(vault.journal("second").project.title, "still here");
  assert.equal(warnings.length, 1);
  const broken = readdirSync(dir).find((x) => x.endsWith(".damaged"));
  assert.ok(broken);
  assert.equal(readFileSync(join(dir, broken), "utf8"), '{"project":');
  writeFileSync(file, "null");
  assert.equal(vault.journal("main"), undefined);
  assert.equal(
    readdirSync(dir).filter((x) => x.endsWith(".damaged")).length,
    2,
  );
  assert.equal(warnings.length, 1); // Warn once per affected book.
});
test("a Preview 1 owner can replace a lost authenticator after using the last recovery code", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-factor-"));
  const password = "a".repeat(64);
  const code = "0123456789abcdef";
  const boot = (entry: string) =>
    start({
      root: process.cwd(),
      node: process.execPath,
      home,
      password,
      settings: { ...profile(home, null).settings(), schedule: "off" },
      prompt: async (mode: string) => {
        assert.equal(mode, "code");
        return entry;
      },
      onFailure: assert.fail,
    });
  let app = await boot("");
  t.after(async () => {
    await app.stop();
    rmSync(home, { recursive: true, force: true });
  });
  await app.stop();
  const db = new DatabaseSync(join(home, "workspace/writer.sqlite"));
  try {
    db.prepare("INSERT INTO factors VALUES(?,?,?,?)").run(
      "owner",
      Buffer.alloc(20),
      0,
      JSON.stringify([createHash("sha256").update(code).digest("hex")]),
    );
  } finally {
    db.close();
  }
  await assert.rejects(boot("invalid"), /authenticator/);
  app = await boot(code);
  const factor = async (action?: string) => {
    const response = await fetch(app.origin + "/api/factor", {
      method: action ? "POST" : "GET",
      headers: {
        ...app.headers,
        cookie: "nw_session=" + app.cookie,
        "X-Writer": "1",
        origin: app.origin,
        "content-type": "application/json",
      },
      body: action ? JSON.stringify({ action }) : undefined,
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.ok(
    settingsNavigation(true, true).items.some(
      (item) => item.key === "two-step",
    ),
  );
  assert.deepEqual(await factor(), { enabled: true, recovered: true });
  assert.equal((await factor("disable")).enabled, false);
  assert.deepEqual(await factor(), { enabled: false });
  assert.ok((await factor("setup")).key);
  await app.stop();
  app = await boot("");
  assert.equal((await factor()).enabled, false);
});
test("switching hourly to daily retains the newly written snapshot", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "orchard-retention-"));
  const { db } = openStore(":memory:");
  t.after(() => {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  });
  db.exec("CREATE TABLE texts(body TEXT)");
  const earlier = await scheduledBackup(
    db,
    folder,
    new Date("2026-02-01T11:00Z"),
    1,
    true,
  );
  db.exec("INSERT INTO texts VALUES('new')");
  const latest = await scheduledBackup(
    db,
    folder,
    new Date("2026-02-01T12:00Z"),
    1,
    false,
  );
  assert.ok(latest && existsSync(latest));
  assert.ok(earlier && !existsSync(earlier));
});
test("backup locations cannot resolve inside dist even through a junction", (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-root-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, "dist"),
    link = join(home, "alias");
  mkdirSync(root);
  symlinkSync(root, link, "junction");
  const vault = profile(home, null, { root });
  for (const path of [root, link])
    assert.throws(
      () =>
        vault.configure(
          { schedule: "daily", keep: 3 },
          join(path, "Script Orchard Backups"),
        ),
      /web root/,
    );
  assert.deepEqual(readdirSync(root), []);
});

test("Preview 3 resumes recent projects and prioritizes recovery over all startup choices", (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-start-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const fresh = () => profile(home, null);
  const local = fresh();
  assert.equal(local.destination(), "/");
  assert.throws(() => local.visit("../example"));
  assert.throws(() => local.startup("invalid"));
  for (let i = 0; i < 10; i++) local.visit("story-" + i);
  local.visit("story-4");
  const restored = fresh();
  assert.equal(restored.recent().length, 8);
  assert.equal(new Set(restored.recent()).size, 8);
  assert.equal(restored.destination(), "/?book=story-4");
  restored.startup("main");
  assert.equal(fresh().destination(), "/");
  restored.startup("projects");
  assert.equal(fresh().destination(), "/#/projects");
  restored.journal("story-2", {
    rev: 12,
    id: "a",
    project: { title: "Lost chapter" },
  });
  assert.equal(fresh().destination(), "/?book=story-2");
  const drafts = fresh().drafts();
  assert.equal(drafts[0].title, "Lost chapter");
  assert.equal(drafts[0].project, undefined);
  restored.journal("story-2", { id: "a", clear: true });
  assert.equal(fresh().destination(), "/#/projects");
  assert.equal(fresh().drafts().length, 0);
});
test("orphaned journals stay available for recovery without overriding startup", (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-orphan-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const local = profile(home, null);
  local.visit("main");
  local.visit("removed");
  const available = new Set(["main", "second"]);
  const draft = { rev: 12, id: "a", project: { title: "Lost chapter" } };
  local.journal("removed", draft);
  assert.equal(local.destination(available), "/?book=main");
  local.startup("projects");
  assert.equal(local.destination(available), "/#/projects");
  local.journal("second", { ...draft, id: "b" });
  const orphan = join(
    home,
    "recovery",
    createHash("sha256").update("removed").digest("hex") + ".json",
  );
  utimesSync(orphan, new Date(), new Date(Date.now() + 10000));
  assert.equal(local.destination(available), "/?book=second");
  assert.equal(local.drafts()[0].id, "a");
  assert.deepEqual(local.journal("removed").project, draft.project);
  local.journal("removed", { id: "stale", clear: true });
  assert.ok(local.journal("removed"));
  local.journal("removed", { id: "a", clear: true });
  assert.equal(local.journal("removed"), undefined);
  assert.ok(local.journal("second"));
});
test("desktop window placement survives relaunch and avoids disconnected monitors", (t) => {
  const home = mkdtempSync(join(tmpdir(), "orchard-layout-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const area = { x: 0, y: 0, width: 1920, height: 1080 };
  const bounds = { x: -1400, y: 100, width: 1100, height: 850 };
  profile(home, null).saveWindow(bounds, true);
  const saved = profile(home, null);
  assert.equal(saved.maximized(), true);
  assert.deepEqual(saved.windowBounds([area, { ...area, x: -1920 }]), bounds);
  assert.equal(saved.windowBounds([area]), undefined);
  saved.saveWindow({ ...bounds, x: 5, width: 400 }, false);
  assert.equal(profile(home, null).windowBounds([area]), undefined);
});

test("update checks compare preview numbers and ignore bridge files and missing digests", () => {
  const { candidate } = createRequire(import.meta.url)(
    "../packaging/standalone/updates.cjs",
  );
  const release = (n: number) => ({
    tag_name: "desktop-v0.10.0-preview." + n,
    assets: [
      {
        name:
          "ScriptOrchard-Desktop-0.10.0-preview." +
          n +
          "-windows-x64-Setup.exe",
        id: n,
        size: 20,
        digest: "sha256:" + "a".repeat(64),
      },
    ],
  });
  const missing = release(12);
  missing.assets[0].digest = "";
  const bridge = release(11);
  bridge.assets[0].name = bridge.assets[0].name.replace(
    "Desktop",
    "DesktopBridge",
  );
  const linux = release(10);
  linux.assets[0].name =
    "ScriptOrchard-Desktop-0.10.0-preview.10-linux-" +
    (process.arch === "x64" ? "x64.AppImage" : process.arch + ".tar.gz");
  assert.equal(
    candidate([linux], "0.10.0-preview.4", "linux").assets[0].name,
    linux.assets[0].name,
  );
  const all = [
    release(9),
    release(10),
    missing,
    bridge,
    { ...release(15), tag_name: "v0.10.0-preview.15" },
  ];
  assert.equal(
    candidate(all, "0.10.0-preview.4", "win32").version,
    "0.10.0-preview.10",
  );
  assert.equal(candidate(all, "0.10.0", "win32"), undefined);
  assert.equal(candidate(all, "0.10.0-preview.4", "linux"), undefined);
});

test("update downloads reject mismatched content and never overwrite an existing file", async (t) => {
  const { download } = createRequire(import.meta.url)(
    "../packaging/standalone/updates.cjs",
  );
  const home = mkdtempSync(join(tmpdir(), "orchard-update-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const file = join(home, "release.AppImage");
  const body = Buffer.from("fake installer");
  const asset = {
    id: 100,
    size: body.length,
    name: "Desktop.AppImage",
    digest: "sha256:" + createHash("sha256").update(body).digest("hex"),
  };
  t.mock.method(globalThis, "fetch", async () => new Response(body));
  await assert.rejects(
    download({ ...asset, digest: "sha256:" + "0".repeat(64) }, file),
  );
  assert.deepEqual(readdirSync(home), []);
  await download(asset, file);
  assert.deepEqual(readFileSync(file), body);
  writeFileSync(file, "preserve");
  await assert.rejects(download(asset, file));
  assert.equal(readFileSync(file, "utf8"), "preserve");
});
