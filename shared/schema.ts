import { z } from "zod";
const text = z.string();
// The server keeps the newest version of a project in memory and frozen, and a
// save shares every unchanged part with it. An item that was checked and has
// been frozen since can't have become invalid, so it isn't checked again.
const checked = new WeakMap<object, z.ZodType>();
const contents = new WeakMap<z.ZodType, z.ZodType>();
/** What an item is checked against, for code that walks the schema. */
export const itemType = (type: z.ZodType) => contents.get(type);
function item<T extends z.ZodType>(inner: T) {
  const type = z.any().transform((value, ctx): z.output<T> => {
    if (checked.get(value) === inner && Object.isFrozen(value)) return value;
    const result = inner.safeParse(value);
    if (!result.success) {
      for (const { message, path } of result.error.issues)
        ctx.addIssue({ code: "custom", message, path });
      return z.NEVER;
    }
    if (result.data && typeof result.data === "object")
      checked.set(result.data, inner);
    return result.data;
  });
  contents.set(type, inner);
  return type;
}
/** Freezes a checked project. Parts that are frozen already are skipped. */
export function freeze<T>(value: T): T {
  if (!value || typeof value !== "object" || Object.isFrozen(value))
    return value;
  for (const part of Object.values(value)) freeze(part);
  return Object.freeze(value);
}
const record = z.object({ id: text.min(1), title: text });
const reply = z.object({ id: text, author: text, at: text, body: text });
const note = z.object({
  id: text,
  quote: text,
  body: text,
  author: text,
  from: z.number(),
  resolved: z.boolean(),
  /** When it was written. Unknown for comments from before 0.13. */
  at: text.optional(),
  replies: z.array(reply).optional(),
});
const comparison = z.object({
  variable: text,
  op: z.enum(["=", "!=", ">=", "<=", ">", "<"]),
  value: z.number(),
});
// A list of conditions must all hold. One level of { any } grouping lets a
// single item hold when at least one of its comparisons holds.
const condition = z.union([
  comparison,
  z.object({ any: z.array(comparison).min(1).max(50) }),
]);
// Optional stable names for game code, e.g. values["trust"].
const codeKey = text
  .max(64)
  .regex(/^[a-z][a-z0-9_]*$/)
  .optional();
const effect = z.object({
  variable: text,
  op: z.enum(["set", "add"]),
  value: z.number(),
});
const coords = z.object({
  // A chain of 5,000 cards in the Flowchart is 2,000,000 wide.
  x: z.number().min(0).max(10_000_000),
  y: z.number().min(0).max(10_000_000),
});
// Recordings and portraits are stored as media and referenced as "media:<id>".
// Inline data URIs are still accepted from older clients and backups; the
// server moves them into media storage when it saves.
const mediaRef = /^media:[A-Za-z0-9-]{8,64}$/;
const audio = text
  .max(2900000)
  .refine(
    (s) =>
      mediaRef.test(s) ||
      /^data:audio\/(wav|x-wav|mpeg|ogg|webm|mp4);base64,[A-Za-z0-9+/=]+$/.test(
        s,
      ),
    "Invalid audio",
  );
const approvals = z.record(text, z.object({ text, source: text })).optional();
const choice = z.object({
  id: text,
  text,
  target: text,
  consequence: text,
  conditions: z.array(condition),
  effects: z.array(effect),
  quest: text,
  // A handoff between NPC lines: the game advances without a player choice.
  auto: z.boolean().optional(),
  translations: z.record(text, text),
  approvals,
  translatedFrom: z.record(text, text).optional(),
});
export const gameSchema = z
  .object({
    scenarios: z
      .array(
        record.extend({
          start: text,
          path: z.array(text).max(500),
          expected: text,
        }),
      )
      .max(200)
      .optional(),
    schedule: z
      .array(
        z.object({
          id: text,
          npc: text,
          place: text,
          from: z.number(),
          until: z.number(),
          line: text,
        }),
      )
      .optional(),
    variables: z.array(
      record.extend({
        key: codeKey,
        kind: text,
        initial: z.number(),
        character: text,
      }),
    ),
    quests: z.array(
      record.extend({
        key: codeKey,
        position: coords.optional(),
        steps: z
          .array(
            record.extend({
              optional: z.boolean(),
              conditions: z.array(condition),
            }),
          )
          .optional(),
        failure: z.array(condition).optional(),
        objectives: text,
        requirements: text,
        rewards: text,
        dependencies: z.array(text),
        conditions: z.array(condition),
        effects: z.array(effect),
      }),
    ),
    lines: z.array(
      item(
        z.object({
          id: text,
          position: coords.optional(),
          entry: text.optional(),
          trigger: text.optional(),
          requirements: z.array(condition).optional(),
          sequence: z
            .array(
              z.object({
                id: text,
                at: z.number().nonnegative(),
                kind: text,
                value: text,
              }),
            )
            .optional(),
          cue: text.optional(),
          animation: text.optional(),
          emotion: text.optional(),
          direction: text.optional(),
          recording: text.optional(),
          audio: audio.optional(),
          takes: z
            .record(
              text,
              z.object({
                audio: audio.optional(),
                script: text.optional(),
                speaker: text.optional(),
                status: text.optional(),
                seconds: z.number().min(0).max(600).optional(),
              }),
            )
            .optional(),
          speaker: text,
          character: text.optional(),
          scene: text,
          kind: text,
          text,
          choices: z.array(choice),
          translations: z.record(text, text),
          approvals,
          translatedFrom: z.record(text, text).optional(),
        }),
      ),
    ),
    // The names of speakers in other languages. `text` is the name as the
    // lines have it.
    speakers: z
      .array(
        z.object({
          id: text,
          text,
          translations: z.record(text, text),
          approvals,
          translatedFrom: z.record(text, text).optional(),
        }),
      )
      .optional(),
  })
  .refine((g) => {
    const ids = [
      ...(g.scenarios || []),
      ...g.variables,
      ...g.quests,
      ...g.lines.flatMap((l) => [l, ...l.choices]),
    ].map((r) => r.id);
    return ids.every(Boolean) && ids.length === new Set(ids).size;
  }, "Duplicate or empty game ID")
  .refine(
    (g) =>
      [g.variables, g.quests].every((list: { id: string; key?: string }[]) => {
        const keys = list.flatMap((r) => (r.key ? [r.key] : []));
        const ids = new Set(list.map((r) => r.id));
        return (
          new Set(keys).size === keys.length &&
          list.every((r) => !r.key || r.key === r.id || !ids.has(r.key))
        );
      }),
    "Duplicate variable or quest key",
  );
const scene = item(
  record.extend({
    tension: z.number().optional(),
    emotion: z.number().optional(),
    tracking: z
      .object({ author: text, date: text, body: text, html: z.boolean() })
      .optional(),
    drafts: z
      .array(record.extend({ body: text, html: z.boolean() }))
      .optional(),
    pin: coords.optional(),
    body: text,
    summary: text,
    status: text.optional(),
    labels: text.optional(),
    cast: z.array(text).optional(),
    location: text.optional(),
    threads: text.optional(),
    beats: text.optional(),
    dependsOn: z.array(text.min(1)).optional(),
    // Optional word target for this scene.
    target: z.number().int().nonnegative().optional(),
    comments: z.array(note).optional(),
    html: z.boolean().default(false),
  }),
);
const chapter = item(
  record.extend({
    recap: text.optional(),
    scenes: z.array(scene).min(1),
  }),
);
const act = item(record.extend({ chapters: z.array(chapter).min(1) }));
const entry = item(
  record.extend({
    category: text,
    tags: z.array(text),
    aliases: z.array(text),
    body: text,
    always: z.boolean(),
    manual: z.boolean(),
    shared: z.boolean().optional(),
    voice: text.optional(),
    parent: text.optional(),
    knowledge: z
      .array(z.object({ id: text, scene: text, body: text }))
      .optional(),
    imageId: z.string().uuid().optional(),
    portrait: text
      .max(450000)
      .refine(
        (s) =>
          mediaRef.test(s) ||
          /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s),
        "Invalid portrait",
      )
      .optional(),
    fields: z.array(z.object({ id: text, name: text, value: text })).optional(),
    relations: z
      .array(z.object({ id: text, other: text, description: text }))
      .optional(),
    progression: z
      .array(z.object({ id: text, scene: text, body: text }))
      .optional(),
    edited: text.optional(),
  }),
);
const snippet = item(
  record.extend({ body: text, pinned: z.boolean(), date: text }),
);
const answer = z.object({
  content: text,
  model: text.optional(),
  /** The reply ended before the model was done. */
  stopped: z.boolean().optional(),
});
const message = answer.extend({
  role: z.enum(["user", "assistant"]),
  /** Every answer to the question before, including the one shown. */
  versions: z.array(answer).optional(),
});
const chat = item(
  record.extend({
    messages: z.array(message),
    date: text,
    pinned: z.boolean(),
  }),
);
// What one of two writers changed when both changed the same thing. The
// project keeps the other version until someone decides, see shared/merge.ts.
// Any field can be affected, so the values are JSON.
const conflict = item(
  z.object({
    id: text.min(1),
    // Keys on the way to the value, and "#" plus an id for items of a list.
    path: z.array(text).max(64),
    kind: z.enum(["passage", "value", "order", "deleted"]),
    // The paragraph before a passage, to find its place again.
    after: text.optional(),
    base: text.optional(),
    mine: text.optional(),
    theirs: text.optional(),
    author: text,
    date: text,
  }),
);
// The choices of an export under a name. What each one may be is checked when
// it is used, so that a preset from a newer version stays as it is.
const preset = z.object({
  id: text.min(1).max(64),
  name: text.max(100),
  options: z.record(
    text.max(40),
    z.union([text.max(40), z.boolean(), z.number()]),
  ),
});
// What the pages around the story need. Everything is optional.
const publishing = z.object({
  contact: text.max(2000).optional(),
  copyright: text.max(4000).optional(),
  dedication: text.max(4000).optional(),
  epigraph: text.max(4000).optional(),
  acknowledgements: text.max(20000).optional(),
  // About the author, and other books of the same author.
  about: text.max(20000).optional(),
  alsoBy: text.max(4000).optional(),
  // Screenplay title pages: "written by", "based on ..." and the draft date.
  credit: text.max(500).optional(),
  source: text.max(2000).optional(),
  draft: text.max(200).optional(),
  isbn: text.max(40).optional(),
  cover: text
    .max(2900000)
    .refine(
      (s) =>
        mediaRef.test(s) ||
        /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(s),
      "Invalid cover",
    )
    .optional(),
  presets: z.array(preset).max(50).optional(),
});
/** Accepts every project an earlier release stored, whatever its size. */
export const stored = z
  .object({
    version: z.literal(1),
    title: text,
    author: text,
    // The language the manuscript is written in, as a BCP 47 tag such as
    // "en-GB". Exports, hyphenation and fonts follow it.
    language: text
      .max(35)
      .regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/)
      .optional(),
    publishing: publishing.optional(),
    maps: z
      .array(
        record.extend({
          image: text,
          pins: z.array(
            z.object({ id: text, place: text, x: z.number(), y: z.number() }),
          ),
        }),
      )
      .optional(),
    connections: z
      .array(
        z.object({
          id: text,
          source: text,
          target: text,
          kind: text,
          note: text,
        }),
      )
      .optional(),
    promises: z
      .array(record.extend({ setup: text, payoff: text, due: text.optional() }))
      .optional(),
    relationshipHistory: z
      .array(
        z.object({
          id: text.min(1),
          scene: text.min(1),
          links: z.array(
            z.object({
              key: text,
              id: text,
              source: text,
              target: text,
              kind: text,
              note: text,
              store: z.enum(["relation", "connection", "parent"]),
            }),
          ),
        }),
      )
      .optional(),
    acts: z.array(act).min(1),
    entries: z.array(entry),
    snippets: z.array(snippet),
    chats: z.array(chat),
    assistants: z.array(record.extend({ body: text })).optional(),
    glossary: text.optional(),
    prompts: z
      .array(
        record.extend({
          body: text,
          history: z.array(text).optional(),
          // Offered as a way to start a chat.
          chat: z.boolean().optional(),
        }),
      )
      .optional(),
    game: item(gameSchema).optional(),
    events: z
      .array(
        record.extend({
          track: text.optional(),
          order: z.number().optional(),
          when: text,
          scene: text,
          body: text,
        }),
      )
      .optional(),
    templates: z
      .array(record.extend({ category: text, fields: text, body: text }))
      .optional(),
    // Codex categories in the writer's order. Without a list, the defaults apply.
    categories: z
      .array(record.extend({ characters: z.boolean().optional() }))
      .optional(),
    // Edits waiting for a writer's decision.
    conflicts: z.array(conflict).optional(),
    // Words that proofreading accepts in this project.
    dictionary: z.array(text).optional(),
    // Languages to proofread in. Without a list, they are recognised.
    proofLanguages: z.array(text).optional(),
    structures: z.array(record.extend({ kind: text, body: text })).optional(),
    trash: z
      .array(
        z.object({
          id: text,
          kind: text,
          parent: text,
          index: z.number().int().nonnegative(),
          item: z.union([scene, chapter, act, entry, snippet, chat]),
        }),
      )
      .optional(),
    goal: z.number().nonnegative().optional(),
    // Manuscript word target and the date (YYYY-MM-DD) to reach it.
    totalTarget: z.number().int().nonnegative().optional(),
    deadline: text
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .or(z.literal(""))
      .optional(),
  })
  .refine((p) => {
    const rows = [
      ...p.entries,
      ...p.chats,
      ...p.snippets,
      ...p.acts,
      ...p.acts.flatMap((a) => a.chapters.flatMap((c) => [c, ...c.scenes])),
    ];
    return new Set(rows.map((r) => r.id)).size === rows.length;
  }, "Duplicate identifiers")
  .refine((p) => {
    const history = p.relationshipHistory || [];
    return (
      new Set(history.map((h) => h.id)).size === history.length &&
      new Set(history.map((h) => h.scene)).size === history.length
    );
  }, "Duplicate relationship snapshots")
  .refine((p) => {
    // Missing references can be repaired after a deletion. Reject cycles
    // among live scenes, without recursive calls on long manuscripts.
    const scenes = p.acts.flatMap((a) => a.chapters.flatMap((c) => c.scenes));
    if (!scenes.some((s) => s.dependsOn?.length)) return true;
    const degree = new Map(scenes.map((s) => [s.id, 0]));
    const next = new Map<string, string[]>();
    for (const scene of scenes) {
      const dependencies = scene.dependsOn || [];
      if (new Set(dependencies).size !== dependencies.length) return false;
      for (const key of dependencies) {
        if (!degree.has(key)) continue;
        const out = next.get(key) || [];
        out.push(scene.id);
        next.set(key, out);
        degree.set(scene.id, degree.get(scene.id)! + 1);
      }
    }
    const queue = scenes.filter((s) => !degree.get(s.id)).map((s) => s.id);
    for (const key of queue) {
      for (const target of next.get(key) || []) {
        const left = degree.get(target)! - 1;
        degree.set(target, left);
        if (!left) queue.push(target);
      }
    }
    return queue.length === scenes.length;
  }, "Duplicate or circular scene dependencies");

// Far beyond any real project. They stop a request from building lists and
// names that would slow down every screen and every other writer.
const limits = { id: 300, name: 20_000, text: 20_000_000, list: 200_000 };
const names = new Set(["title", "name", "category", "kind", "status", "key"]);
/** The first field that is out of proportion, or nothing. */
export function outsize(
  value: unknown,
  skip: (part: object) => boolean = Object.isFrozen,
  key = "",
): string {
  if (typeof value === "string") {
    const limit =
      key === "id" ? limits.id : names.has(key) ? limits.name : limits.text;
    return value.length > limit ? key || "text" : "";
  }
  if (!value || typeof value !== "object" || skip(value)) return "";
  const parts = Object.entries(value);
  if (parts.length > limits.list) return key || "list";
  for (const [name, part] of parts) {
    if (name.length > limits.name) return key || "name";
    const found = outsize(part, skip, Array.isArray(value) ? "" : name);
    if (found) return found;
  }
  return "";
}
/** Checks what a writer sends or imports. */
export const schema = stored.superRefine((project, ctx) => {
  const field = outsize(project);
  if (field) ctx.addIssue({ code: "custom", message: "Too large: " + field });
});
export type Publishing = z.infer<typeof publishing>;
export type ExportPreset = z.infer<typeof preset>;
export type Project = z.infer<typeof stored>;
export type Conflict = NonNullable<Project["conflicts"]>[number];
export type Act = Project["acts"][number];
export type Chapter = Act["chapters"][number];
export type Scene = Chapter["scenes"][number];
export type Entry = Project["entries"][number];
export type Snippet = Project["snippets"][number];
export type Chat = Project["chats"][number];
export type Message = Chat["messages"][number];

export type Game = z.infer<typeof gameSchema>;
export type Line = Game["lines"][number];
export type Choice = Line["choices"][number];
export type Condition = Choice["conditions"][number];
export type Comparison = z.infer<typeof comparison>;
export type Variable = Game["variables"][number];
export type Quest = Game["quests"][number];
