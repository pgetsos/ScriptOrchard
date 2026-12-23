import { cleanHtml } from "./clean.ts";
import type { Project, Scene } from "./schema.ts";
import { sceneText } from "./text.ts";

// What people who may read a project, but not work on it, receive: the
// manuscript, the world around it and a game they can play. Everything that
// belongs to the desk of the writers stays on the server.
//
// The table below decides about every field of shared/schema.ts. A field that
// is missing here is not sent, and tests/reader.test.ts fails until somebody
// decides about it.
//
// People who may also comment get one more rule. A reader link gets a page of
// its own, see shared/reading.ts.

/** Sent as it is. Only for values without fields of their own. */
const keep = "keep";
/** Left out. */
const drop = "drop";
/** The schema needs the field, so it is sent without its content. */
const instead = (value: unknown) => ({ instead: Object.freeze(value) });
/** Every item of a list, or every value of a record. */
const each = (rule: Fields) => ({ each: rule });
type Fields = {
  fields: Record<string, Rule>;
  /** Prepares an object before its fields are chosen. */
  from?: (value: any) => object;
};
export type Rule =
  | typeof keep
  | typeof drop
  | ReturnType<typeof instead>
  | ReturnType<typeof each>
  | Fields;

/**
 * The text everybody agreed on. While changes are tracked, `body` holds the
 * suggestions and `tracking` the text from before them.
 */
export function accepted(scene: Scene): Scene {
  const { body, html } = scene.tracking ?? scene;
  return { ...scene, html, body: html ? cleanHtml(body) : body };
}

type Note = NonNullable<Scene["comments"]>[number];
const squeeze = (text: string) => text.replace(/\s+/g, "");
/**
 * Tells whether a scene has a passage. Spaces don't count, because selecting
 * across paragraphs can leave out what is between them.
 */
export function finder(scene: Scene) {
  let text: string | undefined;
  return (passage: string) => {
    const wanted = squeeze(passage);
    return !wanted || (text ??= squeeze(sceneText(scene))).includes(wanted);
  };
}
/**
 * A scene with the comments that are still open. A passage that only the
 * writers can see, such as a suggestion, is not quoted.
 */
function discussed(scene: Scene): Scene {
  const seen = accepted(scene),
    holds = finder(seen);
  const comments = scene.comments
    ?.filter((note) => !note.resolved)
    .map((note): Note =>
      holds(note.quote) ? note : { ...note, quote: "", from: 0 },
    );
  return { ...seen, comments };
}

const position: Fields = { fields: { x: keep, y: keep } };
// A comparison, or a group of them under "any".
const condition: Fields = {
  fields: {
    variable: keep,
    op: keep,
    value: keep,
    any: each({ fields: { variable: keep, op: keep, value: keep } }),
  },
};
const effect: Fields = { fields: { variable: keep, op: keep, value: keep } };

const game: Fields = {
  fields: {
    scenarios: drop, // the writers' tests
    schedule: each({
      fields: {
        id: keep,
        npc: keep,
        place: keep,
        from: keep,
        until: keep,
        line: keep,
      },
    }),
    variables: each({
      fields: {
        id: keep,
        title: keep,
        key: keep,
        kind: keep,
        initial: keep,
        character: keep,
      },
    }),
    quests: each({
      fields: {
        id: keep,
        title: keep,
        key: keep,
        position,
        steps: each({
          fields: {
            id: keep,
            title: keep,
            optional: keep,
            conditions: each(condition),
          },
        }),
        failure: each(condition),
        objectives: keep,
        requirements: keep,
        rewards: keep,
        dependencies: keep,
        conditions: each(condition),
        effects: each(effect),
      },
    }),
    lines: each({
      fields: {
        id: keep,
        position,
        entry: keep,
        trigger: keep,
        requirements: each(condition),
        sequence: each({
          fields: { id: keep, at: keep, kind: keep, value: keep },
        }),
        cue: keep,
        animation: keep,
        emotion: keep,
        direction: drop, // notes for the actor
        recording: drop, // progress of the recording
        audio: keep,
        takes: each({
          fields: {
            audio: keep,
            // The words that were recorded, to notice an outdated recording.
            script: keep,
            speaker: keep,
            status: drop,
            seconds: keep,
          },
        }),
        speaker: keep,
        character: keep,
        scene: keep,
        kind: keep,
        text: keep,
        choices: each({
          fields: {
            id: keep,
            text: keep,
            target: keep,
            consequence: keep, // shown to players
            conditions: each(condition),
            effects: each(effect),
            quest: keep,
            auto: keep,
            translations: keep,
            approvals: drop, // progress of the translation
            translatedFrom: drop,
          },
        }),
        translations: keep,
        approvals: drop,
        translatedFrom: drop,
      },
    }),
    speakers: each({
      fields: {
        id: keep,
        text: keep,
        translations: keep,
        approvals: drop,
        translatedFrom: drop,
      },
    }),
  },
};

const scene: Fields = {
  from: accepted,
  fields: {
    id: keep,
    title: keep,
    body: keep,
    html: keep,
    status: keep, // tells a reader what is still a draft
    cast: keep,
    location: keep,
    // Plans and notes, often about scenes nobody wrote yet.
    summary: instead(""),
    beats: drop,
    threads: drop,
    labels: drop,
    dependsOn: drop,
    tension: drop,
    emotion: drop,
    target: drop,
    pin: drop, // the writers' corkboard
    // Text that isn't part of the manuscript, and talk about it.
    tracking: drop,
    drafts: drop,
    comments: drop,
  },
};

/** Comments, for people who may answer them. */
const notes = each({
  fields: {
    id: keep,
    quote: keep,
    body: keep,
    author: keep,
    from: keep,
    at: keep,
    replies: each({ fields: { id: keep, author: keep, at: keep, body: keep } }),
    resolved: keep,
  },
});

const entry: Fields = {
  fields: {
    id: keep,
    title: keep,
    category: keep,
    tags: keep,
    aliases: keep,
    body: keep,
    shared: keep,
    parent: keep,
    imageId: keep,
    portrait: keep,
    voice: keep,
    edited: keep,
    knowledge: each({ fields: { id: keep, scene: keep, body: keep } }),
    fields: each({ fields: { id: keep, name: keep, value: keep } }),
    relations: each({ fields: { id: keep, other: keep, description: keep } }),
    progression: each({ fields: { id: keep, scene: keep, body: keep } }),
    // Settings for the assistant.
    always: instead(false),
    manual: instead(false),
  },
};

export const readerRules: Fields = {
  fields: {
    version: keep,
    title: keep,
    author: keep,
    language: keep,
    publishing: {
      fields: {
        contact: drop, // the author's address and telephone
        copyright: keep,
        dedication: keep,
        epigraph: keep,
        acknowledgements: keep,
        about: keep,
        alsoBy: keep,
        credit: keep,
        source: keep,
        draft: keep,
        isbn: keep,
        cover: keep,
        presets: drop, // the writers' choices for exports
      },
    },
    acts: each({
      fields: {
        id: keep,
        title: keep,
        chapters: each({
          fields: {
            id: keep,
            title: keep,
            recap: drop, // a working summary for the assistant
            scenes: each(scene),
          },
        }),
      },
    }),
    // The world, as the Codex, World and Relations pages show it.
    entries: each(entry),
    categories: each({ fields: { id: keep, title: keep, characters: keep } }),
    maps: each({
      fields: {
        id: keep,
        title: keep,
        image: keep,
        pins: each({ fields: { id: keep, place: keep, x: keep, y: keep } }),
      },
    }),
    connections: each({
      fields: {
        id: keep,
        source: keep,
        target: keep,
        kind: keep,
        note: keep,
      },
    }),
    relationshipHistory: each({
      fields: {
        id: keep,
        scene: keep,
        links: each({
          fields: {
            key: keep,
            id: keep,
            source: keep,
            target: keep,
            kind: keep,
            note: keep,
            store: keep,
          },
        }),
      },
    }),
    events: each({
      fields: {
        id: keep,
        title: keep,
        track: keep,
        order: keep,
        when: keep,
        scene: keep,
        body: keep,
      },
    }),
    game,
    // Notes, conversations and plans.
    snippets: instead([]),
    chats: instead([]),
    promises: drop,
    structures: drop,
    trash: drop,
    conflicts: drop,
    goal: drop,
    totalTarget: drop,
    deadline: drop,
    // Tools of the writers.
    assistants: drop,
    glossary: drop,
    prompts: drop,
    templates: drop,
    dictionary: drop,
    proofLanguages: drop,
  },
};

// Stored projects are frozen and share what didn't change with the version
// before. So do their reader copies, and only what is new is copied.
const copies = new WeakMap<Rule & object, WeakMap<object, unknown>>();

function read(value: unknown, rule: Rule): unknown {
  if (typeof rule === "string" || !value || typeof value !== "object")
    return value;
  const stored = Object.isFrozen(value);
  let known = copies.get(rule);
  if (!known) copies.set(rule, (known = new WeakMap()));
  if (stored && known.has(value)) return known.get(value);
  let result: unknown;
  if ("each" in rule)
    result = Array.isArray(value)
      ? value.map((x) => read(x, rule.each))
      : Object.fromEntries(
          Object.entries(value).map(([key, x]) => [key, read(x, rule.each)]),
        );
  else if ("fields" in rule) {
    const from = (rule.from?.(value) ?? value) as Record<string, unknown>;
    const part: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(rule.fields)) {
      if (field === drop) continue;
      if (typeof field === "object" && "instead" in field)
        part[key] = field.instead;
      else if (from[key] !== undefined) part[key] = read(from[key], field);
    }
    result = part;
  }
  Object.freeze(result);
  if (stored) known.set(value, result);
  return result;
}

/** The same rules with another one for scenes. */
const withScene = (rule: Fields): Fields => {
  const { fields } = readerRules;
  return {
    fields: {
      ...fields,
      acts: each({
        fields: {
          id: keep,
          title: keep,
          chapters: each({
            fields: { id: keep, title: keep, recap: drop, scenes: each(rule) },
          }),
        },
      }),
    },
  };
};
export const commenterRules = withScene({
  from: discussed,
  fields: { ...scene.fields, comments: notes },
});

/** The reader's copy of a project. It is frozen and a valid project itself. */
export const readerProject = (project: Project) =>
  read(project, readerRules) as Project;
/** The same with open comments, for people who may comment. */
export const commenterProject = (project: Project) =>
  read(project, commenterRules) as Project;

/**
 * Whether readers can receive anything from a field, such as "chats" or
 * "acts.chapters.scenes.threads". The pages ask, so that they never offer
 * readers a list that is always empty.
 */
export function sentToReaders(path: string): boolean {
  let rule: Rule = readerRules;
  for (const name of path.split(".")) {
    while (typeof rule === "object" && "each" in rule) rule = rule.each;
    if (typeof rule !== "object" || !("fields" in rule)) return rule === keep;
    const next: Rule | undefined = rule.fields[name];
    if (next === undefined) throw Error("Unknown field: " + path);
    rule = next;
  }
  return rule !== drop && !(typeof rule === "object" && "instead" in rule);
}
