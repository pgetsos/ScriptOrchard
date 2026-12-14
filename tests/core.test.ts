import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { strFromU8, strToU8, zipSync, unzipSync } from "fflate";
import { importArchive } from "../server/import.ts";
import { openStore } from "../server/storage.ts";
import { schema } from "../server/schema.ts";
import { outline, blank, mentions, id, newChapter } from "../server/model.ts";
import { context, manuscript } from "../server/ai.ts";

test("revision history, optimistic concurrency and restart persistence", () => {
  const dir = mkdtempSync(join(tmpdir(), "nw-db-"));
  const file = join(dir, "test.sqlite");
  try {
    let store = openStore(file);
    const { rev, project } = store.load()!;
    project.title = "New title";
    assert.equal(store.save(rev, project, "Autosave"), 2);
    assert.equal(store.save(rev, blank(), "Autosave"), null);
    assert.notEqual(store.load(1)?.project.title, project.title);
    store.close();
    store = openStore(file, "does-not-exist.zip");
    assert.deepEqual(store.load()?.project, project);
    assert.equal(store.history().length, 2);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("Codex matching, exclusions, pinned notes, outline and full text scopes", () => {
  const p = blank();
  const scene = outline(p)[0].scene;
  scene.body = "I met Lou.";
  scene.summary = "At the park.";
  const other = newChapter();
  p.acts[0].chapters.push(other);
  other.scenes[0].body = "Another scene";
  const entry = {
    id: id(),
    title: "Louise",
    aliases: ["Lou"],
    tags: [],
    category: "Characters",
    body: "Lives nearby.",
    always: false,
    manual: false,
  };
  p.entries.push(
    entry,
    { ...entry, id: id(), title: "Tone", always: true, aliases: [] },
    { ...entry, id: id(), title: "Private note", manual: true },
  );
  assert(!mentions(entry, "Louder"));
  const q = {
    rev: 1,
    chat: "",
    scene: scene.id,
    prompt: "Review it",
    model: "test",
    auto: true,
    extra: [],
  };
  const chosen = context(p, { ...q, scope: "Scene" });
  assert.deepEqual(chosen.sources, ["Louise", "Tone"]);
  assert(!chosen.messages[0].content.includes("Another scene"));
  assert(
    context(p, { ...q, scope: "Full manuscript" }).messages[0].content.includes(
      "Another scene",
    ),
  );
  const plan = context(p, { ...q, scope: "Outline" }).messages[0].content;
  assert(plan.includes("At the park.") && !plan.includes("I met Lou."));
  assert.deepEqual(
    context(p, { ...q, scope: "None", extra: [entry.id] }).sources,
    ["Louise", "Tone"],
  );
  assert(manuscript(p).includes("I met Lou."));
});
test("minimal NovelCrafter fixture, validation and invalid imports", () => {
  const zip = Buffer.from(
    zipSync({
      "novel.md": strToU8(
        "# Example\nby Test\n\n## Act\n\n### Chapter 1: Welcome\n\nSummary\n\n---\n\nHello\n\n* * *\n\nWorld",
      ),
    }),
  );
  const p = importArchive(zip);
  assert.deepEqual(
    outline(p).map((r) => [r.scene.summary, r.scene.body]),
    [
      ["Summary", "Hello"],
      ["", "World"],
    ],
  );
  assert.throws(() => importArchive(Buffer.from("invalid")));
  assert.throws(() => schema.parse({ ...p, acts: [] }));
  assert.throws(() => schema.parse({ ...p, acts: [p.acts[0], p.acts[0]] }));
});
test("full Markdown archive preserves dialogue, Codex, notes and chat without inventing chapters", () => {
  const buf = Buffer.from(
    zipSync({
      "novel.md": strToU8(
        "# Evening Train\nby Test\n\n## Act I\n### Chapter 1: Arrival\nMeet the conductor.\n---\nThe whistle sounds.\n* * *\nDoors close.\n### Chapter 2: Journey\nLights dim.",
      ),
      "characters/one/metadata.json": strToU8(
        JSON.stringify({
          id: "conductor",
          attributes: {
            name: "Lee",
            alwaysIncludeInContext: true,
            aliases: ["Captain"],
            tags: ["crew"],
          },
        }),
      ),
      "characters/one/entry.md": strToU8(
        "---\ntitle: Lee\n---\nThe conductor carries a map.",
      ),
      "snippets/2026-01-01.md": strToU8("---\ntitle: Sign\n---\nMind the gap."),
      "chats/2026-01-01.md": strToU8(
        "---\ntitle: Plan\n---\n## User\nWhat next?\n\n## AI\nA detour.",
      ),
    }),
  );
  const files = unzipSync(buf);
  const text = (path: string) => strFromU8(files[path]).replace(/\r/g, "");
  const p = importArchive(buf);
  const rows = outline(p);
  assert.equal(rows.length, 3);
  assert.equal(p.acts[0].chapters.length, 2);
  assert.equal(p.entries.length, 1);
  assert.equal(p.snippets.length, 1);
  assert.equal(p.chats.length, 1);
  assert.equal(p.chats[0].messages.length, 2);
  assert.equal(rows.filter((r) => r.scene.summary).length, 1);
  const paragraphs = text("novel.md")
    .split("\n")
    .filter((l) => l.trim() && !/^(#|by |---$|\* \* \*$)/.test(l))
    .map((l) => l.trim());
  const imported = rows
    .flatMap((r) => [r.scene.summary, r.scene.body])
    .flatMap((b) => b.split("\n"))
    .map((l) => l.trim())
    .filter(Boolean);
  assert.deepEqual(imported, paragraphs);
  for (const path of Object.keys(files)) {
    if (path.endsWith("/entry.md")) {
      const m = JSON.parse(text(path.replace("entry.md", "metadata.json")));
      const e = p.entries.find((x) => x.id === m.id)!;
      assert.equal(e.title, m.attributes.name);
      assert.deepEqual(e.aliases, m.attributes.aliases);
      assert.deepEqual(e.tags, m.attributes.tags);
      assert.equal(e.always, m.attributes.alwaysIncludeInContext);
      assert.equal(
        e.body,
        text(path).split("\n---\n").slice(1).join("\n---\n"),
      );
    }
    if (path.startsWith("snippets/"))
      assert(
        p.snippets.some(
          (x) =>
            x.body === text(path).split("\n---\n").slice(1).join("\n---\n"),
        ),
      );
    if (path.startsWith("chats/")) {
      const body = text(path).split("\n---\n").slice(1).join("\n---\n").trim();
      assert(
        p.chats.some(
          (c) =>
            c.messages
              .map(
                (m) =>
                  "## " +
                  (m.role === "user" ? "User" : "AI") +
                  "\n" +
                  m.content,
              )
              .join("\n\n")
              .trim() === body,
        ),
      );
    }
  }
  assert.deepEqual(schema.parse(JSON.parse(JSON.stringify(p))), p);
});
