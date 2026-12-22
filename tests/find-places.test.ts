import assert from "node:assert/strict";
import test from "node:test";
import { stored } from "../shared/schema.ts";
import { fields, leftAlone, shownKinds, usualKinds } from "../src/places.ts";
import { build, leaves, livePaths, texts } from "./schema-walk.ts";

/** One of everything, with a different text in every place. */
function everything(union: number) {
  let n = 0;
  return build({
    text(path, limited) {
      const mark = String(++n).padStart(8, "0");
      if (!limited || /(\.id|Id|scene|dependsOn|copyright)$/.test(path))
        return path.endsWith("imageId")
          ? "11111111-1111-4111-8111-1111" + mark
          : "text-" + mark;
      if (path.endsWith(".key")) return "key_" + mark;
      if (path === "language") return "en-" + mark;
      if (path === "deadline") return "2027-01-01";
      if (/audio|portrait|cover$/.test(path)) return "media:" + mark;
      return "text-" + mark;
    },
    number: () => 1,
    boolean: () => true,
    many: () => 1,
    keep: () => true,
    pick: (list) => list[union % list.length],
  });
}

test("every text in the schema is searched, or left alone for a reason", () => {
  const alone = new Set(Object.values(leftAlone).flat());
  const seen = new Set<string>();
  // Each round puts another kind of item in the trash.
  for (let round = 0; round < 6; round++) {
    const project = everything(round);
    const checked = stored.safeParse(project);
    assert.ok(checked.success, String(checked.error));
    const searched = new Set(fields(project).map((f) => f.get()));
    for (const { path, value } of texts(project)) {
      const listed = livePaths(path).some((p) => alone.has(p));
      seen.add(path);
      if (path === "chats.messages.role" || path.endsWith(".role")) continue;
      if (/\.(op|store)$|^conflicts\.kind$/.test(path)) continue;
      assert.ok(
        searched.has(value) !== listed,
        listed
          ? path + " is searched, but leftAlone in src/places.ts lists it"
          : path +
              " is new: search it in fields(), or list it in leftAlone, in src/places.ts",
      );
    }
  }
  const all = leaves().filter((leaf) => leaf.type === "string");
  assert.ok(all.length > 250);
  for (const { path } of all) assert.ok(seen.has(path), path + " not tested");
  const known = new Set(all.map((leaf) => leaf.path));
  for (const path of alone) assert.ok(known.has(path), path + " is gone");
});

test("search keys are unique, and items in the trash form one group", () => {
  const project = everything(0);
  project.entries.push(structuredClone(project.entries[0]));
  project.trash.push(structuredClone(project.trash[0]));
  const list = fields(project);
  assert.equal(new Set(list.map((f) => f.key)).size, list.length);
  for (const f of list)
    assert.equal(f.kind === "Trash", f.key.startsWith("trash:"), f.key);
});

test("locations and speakers that point to the Codex are not text", () => {
  const project = everything(0);
  const [scene] = project.acts[0].chapters[0].scenes,
    [line] = project.game.lines,
    entry = project.entries[0];
  const keys = () => fields(project).map((f) => f.key);
  const has = (end: string) => keys().some((k) => k.endsWith(end));
  assert.ok(has(scene.id + ":location"));
  assert.ok(has(line.id + ":speaker"));
  for (const id of [entry.id, project.trash[0].item.id, crypto.randomUUID()]) {
    scene.location = id;
    assert.ok(!keys().includes("scene:" + scene.id + ":location"), id);
  }
  line.character = entry.id;
  assert.ok(!has(line.id + ":speaker"));
});

test("chats, drafts, the trash and game names are only searched on request", () => {
  assert.deepEqual(
    shownKinds(true).filter((kind) => !usualKinds(true).includes(kind)),
    ["Chats", "Drafts", "Trash", "Game code"],
  );
  assert.ok(!shownKinds(false).includes("Dialogue"));
  assert.ok(!shownKinds(false).includes("Game code"));
});
