import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { readerProject, readerRules, type Rule } from "../shared/reader.ts";
import { copy } from "../shared/patch.ts";
import { freeze, itemType, schema, stored } from "../shared/schema.ts";
import { fullProject, media, open, secret } from "./readerProject.ts";

/** Removes the wrappers that don't change which fields a value has. */
function inside(type: any): any {
  for (;;) {
    const next = itemType(type) ?? type.def.innerType;
    if (!next) return type;
    type = next;
  }
}
const objects = (type: any): boolean => {
  const at = inside(type);
  if (at instanceof z.ZodObject) return true;
  if (at instanceof z.ZodArray) return objects(at.element);
  if (at instanceof z.ZodRecord) return objects(at.valueType);
  if (at instanceof z.ZodUnion) return at.options.some(objects);
  return false;
};
/** Lists fields without a decision, and decisions without a field. */
function undecided(type: any, rule: Rule | undefined, path: string): string[] {
  if (rule === undefined) return [path + " has no decision"];
  if (rule === "drop" || (typeof rule === "object" && "instead" in rule))
    return [];
  const at = inside(type);
  if (rule === "keep")
    return objects(at) ? [path + " is kept with fields nobody decided on"] : [];
  if ("each" in rule) {
    if (at instanceof z.ZodArray)
      return undecided(at.element, rule.each, path + "[]");
    if (at instanceof z.ZodRecord)
      return undecided(at.valueType, rule.each, path + "{}");
    return [path + " is not a list"];
  }
  const options = at instanceof z.ZodUnion ? at.options.map(inside) : [at];
  const shape: Record<string, unknown> = {};
  for (const option of options) {
    if (!(option instanceof z.ZodObject)) return [path + " has no fields"];
    Object.assign(shape, option.shape);
  }
  return [
    ...Object.keys(shape).flatMap((key) =>
      undecided(
        shape[key],
        Object.hasOwn(rule.fields, key) ? rule.fields[key] : undefined,
        path + "." + key,
      ),
    ),
    ...Object.keys(rule.fields)
      .filter((key) => !Object.hasOwn(shape, key))
      .map((key) => path + "." + key + " is not in the schema"),
  ];
}

test("every field of the schema has a decision for readers", () => {
  assert.deepEqual(undecided(stored, readerRules, "project"), []);
  // The walk itself notices a new field, also deep inside lists and items.
  const wider = z.object({
    ...inside(stored).shape,
    acts: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        chapters: z.array(
          z.object({
            id: z.string(),
            title: z.string(),
            recap: z.string(),
            scenes: z.array(
              inside(
                inside(
                  inside(inside(stored).shape.acts.element).shape.chapters
                    .element,
                ).shape.scenes.element,
              ).extend({ diary: z.string() }),
            ),
          }),
        ),
      }),
    ),
    novelty: z.array(z.object({ text: z.string() })),
  });
  assert.deepEqual(undecided(wider, readerRules, "project"), [
    "project.acts[].chapters[].scenes[].diary has no decision",
    "project.novelty has no decision",
  ]);
});

/** Paths of all fields that hold something. */
function paths(value: unknown, at = "", found = new Set<string>()) {
  if (Array.isArray(value)) for (const x of value) paths(x, at + "[]", found);
  else if (value && typeof value === "object")
    for (const [key, x] of Object.entries(value))
      paths(x, at + "." + key, found);
  if (at) found.add(at);
  return found;
}

test("a reader's copy is a valid project without the writers' desk", () => {
  const project = fullProject();
  const before = JSON.stringify(project);
  const reader = readerProject(project);
  const text = JSON.stringify(reader);
  assert.ok(before.includes(secret));
  assert.ok(!text.includes(secret));
  assert.ok(
    !text.includes("98700"),
    "targets and pacing stay with the writers",
  );
  assert.ok(!text.includes("2031-12-31"));
  assert.ok(!text.includes(media.trashed));
  // Everything meant for readers is there.
  const count = (s: string) => s.split(open).length;
  assert.equal(count(text), count(before));
  assert.deepEqual(schema.parse(copy(reader)), reader);
  assert.equal(JSON.stringify(project), before, "the project stays as it was");

  const scene = reader.acts[0].chapters[0].scenes[0];
  assert.equal(scene.body, "<p>" + open + " accepted text</p>");
  assert.deepEqual(Object.keys(scene).sort(), [
    "body",
    "cast",
    "html",
    "id",
    "location",
    "status",
    "summary",
    "title",
  ]);
  assert.deepEqual([reader.chats, reader.snippets], [[], []]);
  assert.equal(reader.entries[0].always || reader.entries[0].manual, false);
  // The example has every field the schema knows, or this test proves little.
  const known = (type: any, at: string): string[] => {
    const x = inside(type);
    if (x instanceof z.ZodArray) return known(x.element, at + "[]");
    if (x instanceof z.ZodRecord) return [];
    if (x instanceof z.ZodUnion) return [];
    if (!(x instanceof z.ZodObject)) return [];
    return Object.entries(x.shape).flatMap(([key, t]) => [
      at + "." + key,
      ...known(t, at + "." + key),
    ]);
  };
  const present = paths(project);
  assert.deepEqual(
    known(stored, "").filter((path) => !present.has(path)),
    [],
  );
});

test("reader copies share what did not change and never follow a changed object", () => {
  const first = freeze(fullProject());
  const second = freeze({
    ...first,
    title: "New title",
    chats: [],
  });
  const a = readerProject(first),
    b = readerProject(second);
  assert.equal(readerProject(first), a);
  assert.equal(a.acts, b.acts);
  assert.equal(b.title, "New title");
  const loose = copy(first);
  assert.equal(readerProject(loose).title, first.title);
  loose.title = "Changed";
  assert.equal(readerProject(loose).title, "Changed");
});

test("text that was stored before scenes were cleaned is clean for readers", () => {
  const project = fullProject();
  const scene = project.acts[0].chapters[0].scenes[0];
  scene.tracking!.body = '<p onclick="x()">Text<!-- note --></p>';
  assert.equal(
    readerProject(project).acts[0].chapters[0].scenes[0].body,
    "<p>Text</p>",
  );
});
