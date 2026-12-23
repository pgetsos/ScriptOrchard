import { schema, type Project } from "../shared/schema.ts";

/** In every text that only the writers may see. */
// In two parts, or the source archive that every server offers would contain it.
export const secret = "WRITER" + "S-ONLY";
/** In every text a reader gets. */
export const open = "FOR-READERS";
export const media = {
  portrait: "11111111-1111-4111-8111-111111111111",
  artwork: "22222222-2222-4222-8222-222222222222",
  map: "33333333-3333-4333-8333-333333333333",
  audio: "44444444-4444-4444-8444-444444444444",
  take: "55555555-5555-4555-8555-555555555555",
  cover: "66666666-6666-4666-8666-666666666666",
  /** In the trash, in history and in no other place. */
  trashed: "77777777-7777-4777-8777-777777777777",
  unused: "88888888-8888-4888-8888-888888888888",
};

const rule = { variable: "v1", op: ">=" as const, value: 2 };
const effect = { variable: "v1", op: "add" as const, value: 1 };
/** Every field of the schema, each with text that says who may read it. */
export function fullProject(): Project {
  const hidden = (what: string) => secret + " " + what,
    shown = (what: string) => open + " " + what;
  const scene = {
    id: "s1",
    title: shown("scene title"),
    // Suggestions of a co-writer, not accepted yet.
    body: "<p>" + hidden("suggested text") + "</p>",
    html: true,
    tracking: {
      author: hidden("tracking author"),
      date: "2026-01-01",
      body: "<p>" + shown("accepted text") + "</p>",
      html: true,
    },
    summary: hidden("summary"),
    status: "Draft",
    labels: hidden("labels"),
    cast: ["e1"],
    location: "e2",
    threads: hidden("threads"),
    beats: hidden("beats"),
    dependsOn: ["s2"],
    target: 987001,
    tension: 987002,
    emotion: 987003,
    pin: { x: 987, y: 988 },
    drafts: [
      {
        id: "d1",
        title: hidden("draft title"),
        body: "<p>" + hidden("draft text") + "</p>",
        html: true,
      },
    ],
    comments: [
      {
        id: "n1",
        quote: hidden("quote"),
        body: hidden("comment"),
        author: hidden("commenter"),
        from: 1,
        resolved: false,
        at: "2026-01-02T03:04:05.000Z",
        replies: [
          {
            id: "r1",
            author: hidden("answering"),
            at: "2026-01-03T03:04:05.000Z",
            body: hidden("answer"),
          },
        ],
      },
    ],
  };
  return schema.parse({
    version: 1,
    title: shown("title"),
    author: shown("author"),
    language: "en-GB",
    publishing: {
      contact: hidden("address"),
      copyright: shown("copyright"),
      dedication: shown("dedication"),
      epigraph: shown("epigraph"),
      acknowledgements: shown("acknowledgements"),
      about: shown("about the author"),
      alsoBy: shown("other books"),
      presets: [
        {
          id: "preset",
          name: hidden("preset"),
          options: { format: hidden("preset format") },
        },
      ],
      credit: shown("credit"),
      source: shown("source"),
      draft: shown("draft"),
      isbn: "978-0-00-000000-2",
      cover: "media:" + media.cover,
    },
    acts: [
      {
        id: "a1",
        title: shown("act"),
        chapters: [
          {
            id: "c1",
            title: shown("chapter"),
            recap: hidden("recap"),
            scenes: [
              scene,
              {
                id: "s2",
                title: shown("second scene"),
                body: shown("plain text"),
                html: false,
                summary: hidden("summary"),
              },
            ],
          },
        ],
      },
    ],
    entries: [
      {
        id: "e1",
        title: shown("entry"),
        category: "Characters",
        tags: [shown("tag")],
        aliases: [shown("alias")],
        body: shown("description"),
        always: true,
        manual: true,
        shared: true,
        voice: shown("voice"),
        parent: "e2",
        knowledge: [{ id: "k1", scene: "s1", body: shown("fact") }],
        portrait: "media:" + media.portrait,
        fields: [{ id: "f1", name: "Age", value: shown("field") }],
        relations: [{ id: "r1", other: "e2", description: shown("relation") }],
        progression: [{ id: "p1", scene: "s1", body: shown("arc") }],
        edited: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "e2",
        title: shown("place"),
        category: "Locations",
        tags: [],
        aliases: [],
        body: "",
        always: false,
        manual: false,
        imageId: media.artwork,
      },
    ],
    categories: [{ id: "g1", title: "Characters", characters: true }],
    maps: [
      {
        id: "m1",
        title: shown("map"),
        image: media.map,
        pins: [{ id: "x1", place: "e2", x: 1, y: 2 }],
      },
    ],
    connections: [
      {
        id: "o1",
        source: "e1",
        target: "e2",
        kind: "Ally",
        note: shown("note"),
      },
    ],
    relationshipHistory: [
      {
        id: "h1",
        scene: "s1",
        links: [
          {
            key: "l",
            id: "o1",
            source: "e1",
            target: "e2",
            kind: "Ally",
            note: shown("earlier note"),
            store: "connection",
          },
        ],
      },
    ],
    events: [
      {
        id: "t1",
        title: shown("event"),
        track: "Main",
        order: 1,
        when: "Monday",
        scene: "s1",
        body: shown("event text"),
      },
    ],
    game: {
      scenarios: [
        {
          id: "z1",
          title: hidden("test"),
          start: "l1",
          path: ["q1"],
          expected: "l2",
        },
      ],
      schedule: [
        { id: "y1", npc: "e1", place: "e2", from: 1, until: 2, line: "l1" },
      ],
      variables: [
        {
          id: "v1",
          title: shown("variable"),
          key: "trust",
          kind: "Relationship",
          initial: 1,
          character: "e1",
        },
      ],
      quests: [
        {
          id: "u1",
          title: shown("quest"),
          key: "quest",
          position: { x: 1, y: 2 },
          steps: [
            {
              id: "w1",
              title: shown("step"),
              optional: false,
              conditions: [rule, { any: [rule] }],
            },
          ],
          failure: [rule],
          objectives: shown("objectives"),
          requirements: shown("requirements"),
          rewards: shown("rewards"),
          dependencies: [],
          conditions: [rule],
          effects: [effect],
        },
      ],
      lines: [
        {
          id: "l1",
          position: { x: 1, y: 2 },
          entry: "start",
          trigger: "door",
          requirements: [rule],
          sequence: [{ id: "i1", at: 1, kind: "Sound", value: shown("sound") }],
          cue: shown("cue"),
          animation: shown("animation"),
          emotion: shown("emotion"),
          direction: hidden("direction"),
          recording: hidden("recording status"),
          audio: "media:" + media.audio,
          takes: {
            el: {
              audio: "media:" + media.take,
              script: shown("script"),
              speaker: shown("speaker"),
              status: hidden("take status"),
              seconds: 2,
            },
          },
          speaker: shown("speaker"),
          character: "e1",
          scene: "s1",
          kind: "Dialogue",
          text: shown("line"),
          translations: { el: shown("translation") },
          approvals: { el: { text: hidden("approved"), source: "x" } },
          translatedFrom: { el: hidden("source") },
          choices: [
            {
              id: "q1",
              text: shown("choice"),
              target: "l2",
              consequence: shown("consequence"),
              conditions: [rule],
              effects: [effect],
              quest: "u1",
              auto: false,
              translations: { el: shown("translated choice") },
              approvals: { el: { text: hidden("approved"), source: "x" } },
              translatedFrom: { el: hidden("source") },
            },
          ],
        },
        {
          id: "l2",
          speaker: "",
          scene: "s1",
          kind: "Dialogue",
          text: shown("second line"),
          translations: {},
          choices: [],
        },
      ],
      speakers: [
        {
          id: "n1-name",
          text: shown("name"),
          translations: { el: shown("translated name") },
          approvals: { el: { text: hidden("approved"), source: "x" } },
          translatedFrom: { el: hidden("source") },
        },
      ],
    },
    promises: [
      { id: "b1", title: hidden("promise"), setup: "s1", payoff: "", due: "" },
    ],
    snippets: [
      {
        id: "n2",
        title: hidden("snippet"),
        body: hidden("snippet text"),
        pinned: true,
        date: "2026-01-01",
      },
    ],
    chats: [
      {
        id: "j1",
        title: hidden("chat"),
        date: "2026-01-01",
        pinned: false,
        messages: [
          {
            role: "assistant",
            content: hidden("answer"),
            model: hidden("model"),
            stopped: true,
            versions: [
              {
                content: hidden("other answer"),
                model: hidden("model"),
                stopped: false,
              },
            ],
          },
        ],
      },
    ],
    assistants: [
      { id: "k2", title: hidden("assistant"), body: hidden("role") },
    ],
    glossary: hidden("glossary"),
    prompts: [
      {
        id: "k3",
        title: hidden("prompt"),
        body: hidden("prompt text"),
        history: [hidden("old prompt")],
        chat: true,
      },
    ],
    templates: [
      {
        id: "k4",
        title: hidden("template"),
        category: "Characters",
        fields: hidden("fields"),
        body: "",
      },
    ],
    structures: [
      {
        id: "k5",
        title: hidden("structure"),
        kind: "Act",
        body: hidden("plan"),
      },
    ],
    conflicts: [
      {
        id: "k6",
        path: ["acts"],
        kind: "passage",
        after: hidden("after"),
        base: hidden("base"),
        mine: hidden("mine"),
        theirs: hidden("theirs"),
        author: hidden("author"),
        date: "2026-01-01",
      },
    ],
    dictionary: [hidden("word")],
    proofLanguages: [hidden("language")],
    trash: [
      {
        id: "k7",
        kind: "Entry",
        parent: "",
        index: 0,
        item: {
          id: "e3",
          title: hidden("deleted entry"),
          category: "Characters",
          tags: [],
          aliases: [],
          body: hidden("deleted text"),
          always: false,
          manual: false,
          portrait: "media:" + media.trashed,
        },
      },
    ],
    goal: 987004,
    totalTarget: 987005,
    deadline: "2031-12-31",
  });
}
