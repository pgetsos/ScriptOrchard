import { DatabaseSync } from "node:sqlite";
import { queueTables, createQueue } from "../server/jobs.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  readdirSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { openStore } from "../server/storage.ts";
import { blank, newScene } from "../shared/model.ts";
import { wordCount } from "../server/projects.ts";
import { paragraphs, cue, pageEstimate } from "../shared/scriptLayout.ts";
import { pdf } from "../server/publish.ts";
const load = createRequire(import.meta.url);
const { projectFiles, hostedOrigin, runArchive } = load(
  "../packaging/standalone/library.cjs",
);
const { profile, write } = load("../packaging/standalone/profile.cjs");
const { locations } = load("../packaging/standalone/workspace.cjs");
function scratch(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "orchard-rc-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("hosted access accepts only secure server origins or explicit loopback", () => {
  assert.equal(
    hostedOrigin("https://writer.example.org/"),
    "https://writer.example.org",
  );
  assert.equal(hostedOrigin("http://127.0.0.1:7777"), "http://127.0.0.1:7777");
  // People type an address without the scheme. Only HTTPS is assumed.
  assert.equal(
    hostedOrigin(" writer.example.org "),
    "https://writer.example.org",
  );
  assert.equal(
    hostedOrigin("writer.example.org:8443"),
    "https://writer.example.org:8443",
  );
  for (const url of [
    "https://me:pwd@example.org",
    "http://server.local",
    "https://example.org/book",
    "file:///tmp/",
    "javascript:alert(1)",
    "",
    "https://example.org/?token=value",
  ])
    assert.throws(() => hostedOrigin(url));
});
test("linked files reject stale tokens, concurrent edits and encryption changes and preserve earlier bytes", (t) => {
  const dir = scratch(t),
    file = join(dir, "book.scriptorchard"),
    links = projectFiles();
  const data = Buffer.from("one");
  writeFileSync(file, data);
  const token = links.preview(file, data);
  assert.throws(() => links.bind("main", "bad"));
  links.bind("main", token);
  assert.throws(() => links.bind("other", token));
  const previous = links.writeBack("main", Buffer.from("two"));
  assert.deepEqual(readFileSync(join(dir, previous)), data);
  assert.equal(links.source("main").data.toString(), "two");
  writeFileSync(file, "three");
  assert.throws(() => links.writeBack("main", data), /changed/);
  assert.equal(readFileSync(file, "utf8"), "three");
  const encrypted = Buffer.from("OrchardLock1payload");
  writeFileSync(file, encrypted);
  links.bind("main", links.preview(file, encrypted));
  assert.throws(() => links.writeBack("main", data), /encryption/);
});
test("encrypted backups on drives without hard links preserve existing files", async (t) => {
  const dir = scratch(t);
  const staged = join(dir, "partial"),
    target = join(dir, "book.orchardbackup");
  const archiveModule = "../packaging/standalone/archive.mjs";
  const { publishArchive } = await import(archiveModule);
  const unsupported = () => {
    throw Object.assign(Error("unsupported"), { code: "ENOTSUP" });
  };
  writeFileSync(staged, "first");
  publishArchive(staged, target, unsupported);
  writeFileSync(staged, "second");
  assert.throws(() => publishArchive(staged, target, unsupported), {
    code: "EEXIST",
  });
  assert.equal(readFileSync(target, "utf8"), "first");
});
test("encrypted workspace transfer, relocation and upgrade snapshots keep history, settings and the original database", async (t) => {
  const userData = scratch(t),
    root = join(userData, "dist"),
    home = join(userData, "local"),
    password = "ab".repeat(32),
    phrase = "mock encrypted archive",
    file = join(userData, "novel.orchardbackup");
  const dbfile = join(home, "workspace", "writer.sqlite");
  mkdirSync(root);
  mkdirSync(join(home, "workspace"), { recursive: true });
  const store = openStore(dbfile);
  store.db
    .prepare("INSERT INTO settings VALUES('desktop-owner',?)")
    .run(createHash("sha256").update(password).digest("hex"));
  store.db.exec(
    "INSERT INTO settings VALUES('tools:owner','screen');INSERT INTO sessions VALUES('x','owner','owner',9000)",
  );
  const p = blank();
  p.title = "Senna under the trees";
  store.save(store.latest(), p, "Snapshot");
  store.close();
  mkdirSync(join(home, "integrations"));
  const queue = new DatabaseSync(
    join(home, "integrations", "assistant.sqlite"),
  );
  queue.exec(queueTables);
  queue.exec(
    "INSERT INTO jobs(id,book,state,task,messages) VALUES ('1','main','queued','{}','[]'),('2','second','working','{}','[]')",
  );
  queue.close();
  profile(home, null).save(password, phrase);
  write(join(home, "desktop.json"), { startup: "projects" });
  const run = (options: Record<string, unknown>) =>
    runArchive(process.execPath, resolve("."), {
      root,
      home,
      userData,
      password,
      phrase,
      version: "1.0.0-rc.1",
      ...options,
    });
  await run({ action: "upgrade" });
  assert.equal(readdirSync(join(home, "upgrades")).length, 1);
  const webPath = join(root, "private.orchardbackup");
  await assert.rejects(run({ action: "export", target: webPath }));
  assert.ok(!existsSync(webPath));
  const queuePath = join(home, "integrations", "assistant.sqlite");
  const damaged = new DatabaseSync(queuePath);
  damaged.exec("DROP TABLE holds");
  damaged.close();
  await assert.rejects(run({ action: "export", target: file }));
  assert.ok(!existsSync(file));
  const repaired = new DatabaseSync(queuePath);
  repaired.exec(queueTables);
  repaired.close();
  await run({ action: "export", target: file });
  const live = new DatabaseSync(queuePath, { readOnly: true });
  assert.equal(live.prepare("SELECT count(*) n FROM holds").get()?.n, 0);
  live.close();
  const original = new DatabaseSync(dbfile, { readOnly: true });
  assert.equal(original.prepare("SELECT count(*) n FROM sessions").get()?.n, 1);
  original.close();
  // Simulate interruption after authenticated decryption, before SQLite materialization.
  const interrupted = join(userData, "interrupted");
  mkdirSync(join(interrupted, "workspace"), { recursive: true });
  writeFileSync(join(interrupted, "workspace", "writer.sqlite"), "occupied");
  const archiveModule = "../packaging/standalone/archive.mjs";
  const { unseal } = await import(archiveModule);
  await assert.rejects(unseal(file, phrase, interrupted), /EEXIST/);
  assert.ok(!readFileSync(join(interrupted, "payload")).includes(password));
  assert.equal(
    readFileSync(join(interrupted, "workspace", "writer.sqlite"), "utf8"),
    "occupied",
  );
  const raw = readFileSync(file);
  assert.ok(!raw.includes(password) && !raw.includes(p.title));
  await assert.rejects(run({ action: "export", target: file }));
  const target = join(userData, "new");
  mkdirSync(target);
  const paths = locations(userData, root);
  await assert.rejects(
    run({ action: "restore", file, phrase: "incorrect phrase", target }),
  );
  assert.equal(paths.active(), home);
  assert.deepEqual(readdirSync(target), []);
  raw[raw.length - 1] ^= 1;
  writeFileSync(file, raw);
  await assert.rejects(run({ action: "restore", file, target }));
  raw[raw.length - 1] ^= 1;
  writeFileSync(file, raw);
  await run({ action: "restore", file, target });
  const next = paths.active();
  assert.equal(next, join(target, "ScriptOrchard"));
  const recovered = new DatabaseSync(
    join(next, "integrations", "assistant.sqlite"),
  );
  let calls = 0;
  const worker = createQueue(recovered, async () => {
    calls++;
    return "done";
  });
  try {
    assert.equal(worker.list("main").paused, true);
    assert.equal(worker.list("second").paused, true);
    await new Promise((r) => setTimeout(r, 850));
    assert.equal(calls, 0);
  } finally {
    await worker.close();
    recovered.close();
  }
  assert.ok(!readFileSync(join(next, "owner.key")).includes(password));
  assert.equal(await profile(next, null).open(async () => phrase), password);
  assert.equal(profile(next, null).settings().startup, "projects");
  const result = openStore(join(next, "workspace", "writer.sqlite"));
  try {
    assert.equal(result.load()?.project.title, p.title);
    assert.equal(result.history().length, 2);
    assert.equal(
      result.db
        .prepare("SELECT value FROM settings WHERE key='tools:owner'")
        .get()?.value,
      "screen",
    );
    assert.equal(
      result.db.prepare("SELECT count(*) n FROM sessions").get()?.n,
      0,
    );
  } finally {
    result.close();
  }
  await assert.rejects(run({ action: "move", target }));
  assert.equal(paths.active(), next);
  const dest = join(userData, "other");
  mkdirSync(dest);
  await run({ action: "move", target: dest });
  assert.equal(paths.active(), join(dest, "ScriptOrchard"));
  assert.ok(existsSync(dbfile));
});
test("screenplay cues, page estimate and PDF handle Unicode screenplay text", async () => {
  assert.equal(cue("INT. LIGHTHOUSE - NIGHT"), "heading");
  assert.equal(cue("ΑΝΝΑ"), "character");
  assert.equal(cue("Look here.", "character"), "dialogue");
  assert.equal(cue("(quietly)"), "aside");
  assert.equal(cue("CUT TO:"), "transition");
  const html = {
    body: "<p><b>MARA</b></p><p>It’s late &amp; cold.</p><p></p><p>INT. LIGHTHOUSE</p>",
    html: true,
  };
  const rows = paragraphs(html);
  assert.deepEqual(rows, ["MARA", "It’s late & cold.", "", "INT. LIGHTHOUSE"]);
  assert.equal(cue(rows[1], cue(rows[0])), "dialogue");
  assert.equal(pageEstimate([html]), 1);
  html.body = "x\n".repeat(60);
  assert.equal(pageEstimate([html]), 2);
  const p = blank();
  p.acts[0].chapters[0].scenes[0].body = "INT. HOUSE\nΑΝΝΑ\nHello.";
  assert.equal((await pdf(p, true)).subarray(0, 5).toString(), "%PDF-");
});
test("one million words survive repeated saves and reopening", async (t) => {
  const path = join(scratch(t), "writer.sqlite");
  let store = openStore(path);
  const p = blank();
  p.acts[0].chapters[0].scenes = Array.from({ length: 500 }, (_, i) => ({
    ...newScene(),
    title: "Scene " + i,
    body: "The lighthouse beam swept past. ".repeat(400),
  }));
  const start = performance.now();
  try {
    for (let i = 0; i < 6; i++) {
      p.title = "Test " + i;
      assert.ok(store.save(store.latest(), p, "Snapshot"));
      assert.equal(wordCount(store.load()!.project), 1000000);
    }
    store.close();
    store = openStore(path);
    assert.equal(wordCount(store.load()!.project), 1000000);
    assert.equal(store.load()!.project.title, "Test 5");
    t.diagnostic(
      "Six saves and reopen " +
        Math.round(performance.now() - start) +
        " ms, RSS " +
        Math.round(process.memoryUsage().rss / 1048576) +
        " MiB",
    );
  } finally {
    store.close();
  }
});

test("RC update order, tamper rejection and AppImage rollback keep a working binary", async (t) => {
  const { newer, replaceAppImage } = load(
    "../packaging/standalone/updates.cjs",
  );
  assert.ok(newer("1.0.0-rc.1", "0.10.0-preview.50"));
  assert.ok(newer("1.0.0", "1.0.0-rc.1"));
  assert.ok(newer("1.0.0-rc.1", "0.10.0-rc.1"));
  assert.ok(!newer("0.10.0-preview.1", "1.0.0-rc.1"));
  const dir = scratch(t),
    current = join(dir, "Writer.AppImage"),
    staged = join(dir, "new.AppImage");
  const meta = (text: string) => ({
    size: text.length,
    digest: "sha256:" + createHash("sha256").update(text).digest("hex"),
  });
  writeFileSync(current, "old");
  writeFileSync(staged, "bad");
  await assert.rejects(
    replaceAppImage(current, staged, meta("new"), meta("old")),
  );
  assert.equal(readFileSync(current, "utf8"), "old");
  writeFileSync(staged, "new");
  const previous = await replaceAppImage(
    current,
    staged,
    meta("new"),
    meta("old"),
  );
  assert.equal(readFileSync(current, "utf8"), "new");
  await replaceAppImage(current, previous, meta("old"), meta("new"));
  assert.equal(readFileSync(current, "utf8"), "old");
});
