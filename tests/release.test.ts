import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { accounts, scheduledBackup } from "../server/accounts.ts";
import { migrate } from "../server/migrate.ts";
import { epub, pdf } from "../server/publish.ts";
import { blank, newScene } from "../server/model.ts";
import { passages } from "../server/memory.ts";
import { line, choice, freshGame, dialogueCsv } from "../server/game.ts";
import { analyze, gameContext, impossible } from "../server/graph.ts";
test("branch checks distinguish loops, disconnected scenes and empty ranges", () => {
  const g = freshGame(),
    a = line(""),
    b = line(""),
    c = line("");
  g.lines.push(a, b, c);
  a.choices = [{ ...choice(), target: b.id }];
  b.choices = [
    { ...choice(), target: a.id },
    {
      ...choice(),
      target: c.id,
      conditions: [
        { op: ">", variable: "trust", value: 5 },
        { op: "<=", variable: "trust", value: 5 },
      ],
    },
  ];
  const { issues, depth } = analyze(g);
  assert.equal(issues.length, 3);
  assert.equal(depth.get(b.id), 1);
  assert.equal(depth.has(c.id), false);
  assert.equal(
    impossible([
      { op: ">=", variable: "v", value: 5 },
      { op: "<=", variable: "v", value: 5 },
    ]),
    false,
  );
  a.audio = "secret recording";
  a.direction = "Pause";
  a.recording = "Recorded";
  assert.ok(!gameContext(g).includes("secret recording"));
  assert.match(dialogueCsv(g), /Pause/);
});
test("story memory omits future scenes and respects a missing reference", () => {
  const p = blank(),
    scenes = p.acts[0].chapters[0].scenes;
  scenes[0].body = "First scene";
  const later = newScene();
  later.body = "Spoiler";
  scenes.push(later);
  assert.deepEqual(
    passages(p, later.id).map((x) => x.text),
    ["First scene"],
  );
  assert.deepEqual(passages(p, "unknown"), []);
});
test("print and EPUB support multilingual prose and safe XML", async () => {
  const p = blank();
  p.title = "A & B";
  p.acts[0].chapters[0].scenes[0].body = "Ένα φως & Кирилл";
  const files = unzipSync(epub(p));
  assert.equal(strFromU8(files.mimetype), "application/epub+zip");
  assert.match(strFromU8(files["c1.xhtml"]), /Ένα φως &amp; Кирилл/);
  assert.match(strFromU8(files["package.opf"]), /A &amp; B/);
  assert.equal((await pdf(p)).subarray(0, 5).toString(), "%PDF-");
});
test("writer accounts and daily backup survive a verified SQLite restore", async () => {
  const dir = mkdtempSync(join(tmpdir(), "nw-test-"));
  const db = new DatabaseSync(join(dir, "source.db"));
  try {
    migrate(db, ":memory:");
    const users = accounts(db),
      password = crypto.randomUUID();
    await assert.rejects(users.add("other", password, "owner"));
    await users.add("test-user", password, "editor");
    assert.equal(await users.verify("test-user", "wrong"), null);
    for (let i = 1; i <= 31; i++)
      await scheduledBackup(db, dir, new Date(Date.UTC(2026, 0, i)));
    users.remove("test-user");
    await scheduledBackup(db, dir, new Date(Date.UTC(2026, 0, 31)));
    // BACKUP_KEEP defaults to 14 daily copies.
    assert.equal(
      readdirSync(dir).filter((n) => n.endsWith(".sqlite")).length,
      14,
    );
    assert.ok(!readdirSync(dir).includes("writer-2026-01-17.sqlite"));
    const copy = new DatabaseSync(join(dir, "writer-2026-01-31.sqlite"), {
      readOnly: true,
    });
    try {
      assert.equal(
        (await accounts(copy).verify("test-user", password))?.role,
        "editor",
      );
    } finally {
      copy.close();
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
