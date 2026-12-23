import { outline, type Project, type Scene } from "../shared/model.ts";

// Where project-wide search looks. tests/find-places.test.ts walks the project
// schema and fails when a text is neither listed here nor in `leftAlone`, so a
// new field can't be forgotten.

export type Kind = keyof typeof places;
type Place = {
  /** What it covers, in the words of the interface. */
  covers: string;
  /** Searched only when someone asks for it. */
  extra?: boolean;
  game?: boolean;
};
export const places = {
  Scenes: {
    covers: "Text, footnotes, picture descriptions, titles and summaries",
  },
  Planning: {
    covers:
      "Project, act and chapter titles, recaps, beats, plot threads, labels, locations, setups and outline templates",
  },
  Codex: {
    covers:
      "Names, aliases, tags, descriptions, voices, fields, learned facts, turning points, relationship notes and entry templates",
  },
  Snippets: { covers: "Titles and text" },
  World: { covers: "Timeline events and map names" },
  Comments: { covers: "Comments on scenes" },
  Assistant: {
    covers: "Shared prompts, editor profiles and the translation glossary",
  },
  Dialogue: {
    covers:
      "Lines, speakers, directions, choices, consequences, translations, quests, variables, schedules and tests",
    game: true,
  },
  "Title page": {
    covers:
      "Author, credits, contact, copyright, dedication and the other pages around the story",
  },
  Chats: { covers: "Conversations with the assistant", extra: true },
  Drafts: {
    covers: "Saved drafts, text before tracked changes and earlier prompts",
    extra: true,
  },
  Trash: { covers: "Deleted scenes, entries, snippets and chats", extra: true },
  "Game code": {
    covers:
      "Keys, start names, world events, animations and cues. Your game may look for these names, so change them there too",
    extra: true,
    game: true,
  },
} satisfies Record<string, Place>;
export const kinds = Object.keys(places) as Kind[];
const place = (kind: Kind): Place => places[kind];
export const shownKinds = (game: boolean) =>
  kinds.filter((kind) => game || !place(kind).game);
/** Where "Everywhere" looks. */
export const usualKinds = (game: boolean) =>
  shownKinds(game).filter((kind) => !place(kind).extra);

/**
 * Text that search never shows or changes, by its path in the project. "*" is
 * any name in a list of translations. Changing one of these would break a
 * link, a game or a record of what happened.
 */
export const leftAlone: Record<string, string[]> = {
  "IDs and links between items": [
    "acts.id",
    "acts.chapters.id",
    "acts.chapters.scenes.id",
    "acts.chapters.scenes.cast",
    "acts.chapters.scenes.dependsOn",
    "acts.chapters.scenes.comments.id",
    "acts.chapters.scenes.comments.replies.id",
    "acts.chapters.scenes.drafts.id",
    "entries.id",
    "entries.parent",
    "entries.knowledge.id",
    "entries.knowledge.scene",
    "entries.fields.id",
    "entries.relations.id",
    "entries.relations.other",
    "entries.progression.id",
    "entries.progression.scene",
    "connections.id",
    "connections.source",
    "connections.target",
    "relationshipHistory.id",
    "relationshipHistory.scene",
    "relationshipHistory.links.id",
    "relationshipHistory.links.key",
    "relationshipHistory.links.source",
    "relationshipHistory.links.target",
    "promises.id",
    "promises.setup",
    "promises.payoff",
    "promises.due",
    "maps.id",
    "maps.pins.id",
    "maps.pins.place",
    "events.id",
    "events.scene",
    "snippets.id",
    "chats.id",
    "assistants.id",
    "prompts.id",
    "templates.id",
    "categories.id",
    "structures.id",
    "trash.id",
    "trash.parent",
    "game.lines.id",
    "game.lines.scene",
    "game.lines.character",
    "game.lines.requirements.variable",
    "game.lines.requirements.any.variable",
    "game.lines.sequence.id",
    "game.lines.choices.id",
    "game.lines.choices.target",
    "game.lines.choices.quest",
    "game.lines.choices.conditions.variable",
    "game.lines.choices.conditions.any.variable",
    "game.lines.choices.effects.variable",
    "game.scenarios.id",
    "game.scenarios.start",
    "game.scenarios.path",
    "game.scenarios.expected",
    "game.schedule.id",
    "game.schedule.line",
    "game.variables.id",
    "game.variables.character",
    "game.quests.id",
    "game.quests.dependencies",
    "game.quests.steps.id",
    "game.quests.steps.conditions.variable",
    "game.quests.steps.conditions.any.variable",
    "game.quests.failure.variable",
    "game.quests.failure.any.variable",
    "game.quests.conditions.variable",
    "game.quests.conditions.any.variable",
    "game.quests.effects.variable",
  ],
  "categories, types and statuses": [
    "acts.chapters.scenes.status",
    "entries.category",
    "templates.category",
    "categories.title",
    "connections.kind",
    "relationshipHistory.links.kind",
    "structures.kind",
    "trash.kind",
    "language",
    "proofLanguages",
    "game.lines.kind",
    "game.lines.recording",
    "game.lines.sequence.kind",
    "game.variables.kind",
    "game.lines.takes.*.status",
  ],
  "names of commenters, dates and models": [
    "acts.chapters.scenes.comments.author",
    "acts.chapters.scenes.comments.at",
    "acts.chapters.scenes.comments.replies.author",
    "acts.chapters.scenes.comments.replies.at",
    "acts.chapters.scenes.tracking.author",
    "acts.chapters.scenes.tracking.date",
    "entries.edited",
    "snippets.date",
    "chats.date",
    "chats.messages.model",
    "chats.messages.versions.model",
    "deadline",
    "publishing.isbn",
  ],
  "saved choices for exports": [
    "publishing.presets.id",
    "publishing.presets.name",
    "publishing.presets.options.*",
  ],
  "media, recorded takes and approved translations": [
    "entries.imageId",
    "entries.portrait",
    "maps.image",
    "publishing.cover",
    "game.lines.audio",
    "game.lines.takes.*.audio",
    "game.lines.takes.*.script",
    "game.lines.takes.*.speaker",
    "game.lines.approvals.*.text",
    "game.lines.approvals.*.source",
    "game.lines.choices.approvals.*.text",
    "game.lines.choices.approvals.*.source",
    "game.speakers.approvals.*.text",
    "game.speakers.approvals.*.source",
  ],
  "the project dictionary": ["dictionary"],
  "conflicts that wait for a decision": [
    "conflicts.id",
    "conflicts.path",
    "conflicts.after",
    "conflicts.base",
    "conflicts.mine",
    "conflicts.theirs",
    "conflicts.author",
    "conflicts.date",
  ],
  // These follow the text they belong to, see carryOut in find.ts.
  "copies that follow their text": [
    "acts.chapters.scenes.comments.quote",
    "game.lines.translatedFrom.*",
    "game.lines.choices.translatedFrom.*",
    "game.speakers.id",
    "game.speakers.text",
    "game.speakers.translatedFrom.*",
  ],
};

export type Target = {
  type:
    | "project"
    | "act"
    | "chapter"
    | "scene"
    | "entry"
    | "snippet"
    | "event"
    | "map"
    | "promise"
    | "line"
    | "comment"
    | "drafts"
    | "chat"
    | "templates"
    | "outline-templates"
    | "prompts"
    | "workshop"
    | "quest"
    | "variable"
    | "schedule"
    | "test"
    | "trash";
  id: string;
};
type Rules = {
  html?: boolean;
  /** The longest text the project accepts here. */
  max?: number;
  /** A name that must stay unique in this list. */
  unique?: "variables" | "quests" | "starts";
  /** Comments on this text, which quote the passage they are about. */
  comments?: Scene["comments"];
};
export type Field = Rules & {
  key: string;
  kind: Kind;
  label: string;
  html: boolean;
  target: Target;
  get: () => string;
  set: (value: string) => void;
};
export const codeName = /^[a-z][a-z0-9_]{0,63}$/;
const uuid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
const longestName = 20_000,
  longestText = 20_000_000;

/** Every searchable text in a project, in reading order. */
export function fields(p: Project): Field[] {
  const list: Field[] = [];
  const keys = new Set<string>();
  /** Items in the trash all belong to one group. */
  let within: {
    kind: Kind;
    key: string;
    label: string;
    target: Target;
  } | null = null;
  function add(
    o: any,
    prop: string | number,
    key: string,
    kind: Kind,
    label: string,
    target: Target,
    rules: Rules = {},
  ) {
    if (typeof o?.[prop] !== "string") return;
    if (within) {
      ({ kind, target } = within);
      key = within.key + key;
      label = within.label + label;
    }
    // Old projects can hold two items with the same ID.
    while (keys.has(key)) key += "~";
    keys.add(key);
    list.push({
      max: prop === "title" || prop === "name" ? longestName : longestText,
      ...rules,
      key,
      kind,
      label,
      html: !!rules.html,
      target,
      get: () => o[prop],
      set: (v) => (o[prop] = v),
    });
  }
  const entryIds = new Set(
    [...p.entries, ...(p.trash || []).map((t) => t.item)].map((e) => e.id),
  );

  type Acts = Project["acts"];
  function sceneFields(x: Scene, name: string) {
    const where: Target = { type: "scene", id: x.id },
      k = "scene:" + x.id + ":";
    add(x, "title", k + "title", "Scenes", name + " · Title", where);
    add(x, "body", k + "body", "Scenes", name, where, {
      html: x.html,
      comments: x.comments,
    });
    add(x, "summary", k + "summary", "Scenes", name + " · Summary", where);
    for (const [prop, title] of [
      ["beats", "Beats"],
      ["threads", "Plot threads"],
      ["labels", "Labels"],
    ])
      add(x, prop, k + prop, "Planning", name + " · " + title, where);
    // A location may hold an entry ID instead of a name.
    if (!entryIds.has(x.location ?? "") && !uuid.test(x.location ?? ""))
      add(
        x,
        "location",
        k + "location",
        "Planning",
        name + " · Location",
        where,
      );
    for (const n of x.comments || []) {
      const at: Target = { type: "comment", id: x.id },
        key = k + "comment:" + n.id;
      add(n, "body", key, "Comments", name + " · Comment", at);
      for (const r of n.replies || [])
        add(
          r,
          "body",
          key + ":" + r.id,
          "Comments",
          name + " · Reply to a comment",
          at,
        );
    }
    const drafts: Target = { type: "drafts", id: x.id };
    if (x.tracking)
      add(
        x.tracking,
        "body",
        k + "tracking",
        "Drafts",
        name + " · Before tracked changes",
        drafts,
        { html: x.tracking.html },
      );
    for (const d of x.drafts || []) {
      const draft = name + " · Draft “" + (d.title || "Untitled") + "”";
      add(d, "title", k + "draft-title:" + d.id, "Drafts", draft, drafts);
      add(d, "body", k + "draft:" + d.id, "Drafts", draft, drafts, {
        html: d.html,
      });
    }
  }
  function actField(a: Acts[number]) {
    const where: Target = { type: "act", id: a.id };
    add(a, "title", "act:" + a.id + ":title", "Planning", "Act title", where);
  }
  function chapterFields(c: Acts[number]["chapters"][number], name: string) {
    const where: Target = { type: "chapter", id: c.id },
      k = "chapter:" + c.id + ":";
    add(c, "title", k + "title", "Planning", name + " · Title", where);
    add(c, "recap", k + "recap", "Planning", name + " · Recap", where);
  }
  function entryFields(e: Project["entries"][number]) {
    const name = e.title || "Untitled entry",
      where: Target = { type: "entry", id: e.id },
      k = "entry:" + e.id + ":";
    const put = (o: any, prop: string | number, key: string, label: string) =>
      add(o, prop, k + key, "Codex", name + " · " + label, where);
    put(e, "title", "title", "Name");
    e.aliases.forEach((_, i) => put(e.aliases, i, "alias:" + i, "Alias"));
    e.tags.forEach((_, i) => put(e.tags, i, "tag:" + i, "Tag"));
    put(e, "body", "body", "Description");
    put(e, "voice", "voice", "Voice");
    for (const f of e.fields || []) {
      put(f, "name", "field-name:" + f.id, "Field name");
      put(f, "value", "field:" + f.id, f.name || "Field");
    }
    for (const f of e.knowledge || [])
      put(f, "body", "knowledge:" + f.id, "Learned fact");
    for (const f of e.progression || [])
      put(f, "body", "progression:" + f.id, "Turning point");
    for (const f of e.relations || [])
      put(f, "description", "relation:" + f.id, "Relationship");
  }
  function snippetFields(x: Project["snippets"][number]) {
    const where: Target = { type: "snippet", id: x.id },
      k = "snippet:" + x.id + ":",
      name = x.title || "Untitled snippet";
    add(x, "title", k + "title", "Snippets", name + " · Title", where);
    add(x, "body", k + "body", "Snippets", name, where);
  }
  function chatFields(x: Project["chats"][number]) {
    const where: Target = { type: "chat", id: x.id },
      k = "chat:" + x.id + ":",
      name = x.title || "Untitled chat";
    add(x, "title", k + "title", "Chats", name + " · Title", where);
    x.messages.forEach((m, i) => {
      const who = m.role === "user" ? "You" : "Assistant";
      add(m, "content", k + i, "Chats", name + " · " + who, where);
      m.versions?.forEach((v, j) =>
        add(
          v,
          "content",
          k + i + ":" + j,
          "Chats",
          name + " · Another answer",
          where,
        ),
      );
    });
  }

  const project: Target = { type: "project", id: "" };
  add(p, "title", "project:title", "Planning", "Project title", project);
  for (const a of p.acts) actField(a);
  let n = 0;
  for (const a of p.acts)
    for (const c of a.chapters) chapterFields(c, "Chapter " + ++n);
  for (const r of outline(p))
    sceneFields(
      r.scene,
      r.n + "." + (r.si + 1) + " " + (r.scene.title.trim() || "Untitled scene"),
    );
  for (const t of p.structures || []) {
    const name = "Outline template · " + (t.title || "Untitled"),
      where: Target = { type: "outline-templates", id: t.id };
    add(t, "title", "structure:" + t.id + ":title", "Planning", name, where);
    add(t, "body", "structure:" + t.id + ":body", "Planning", name, where);
  }

  for (const e of p.entries) entryFields(e);
  const names = new Map(p.entries.map((e) => [e.id, e.title]));
  const link = (l: { source: string; target: string }) =>
    (names.get(l.source) || "?") + " → " + (names.get(l.target) || "?");
  for (const c of p.connections || [])
    add(
      c,
      "note",
      "connection:" + c.id + ":note",
      "Codex",
      link(c) + " · Relationship note",
      { type: "entry", id: c.source },
    );
  for (const h of p.relationshipHistory || [])
    h.links.forEach((l, i) =>
      add(
        l,
        "note",
        "history:" + h.id + ":" + i,
        "Codex",
        link(l) + " · Earlier relationship note",
        { type: "entry", id: l.source },
      ),
    );
  for (const t of p.templates || []) {
    const name = "Entry template · " + (t.title || "Untitled"),
      where: Target = { type: "templates", id: t.id };
    for (const prop of ["title", "fields", "body"])
      add(t, prop, "template:" + t.id + ":" + prop, "Codex", name, where);
  }

  for (const x of p.snippets) snippetFields(x);

  for (const x of p.events || []) {
    const where: Target = { type: "event", id: x.id },
      name = "Timeline · " + (x.title || "Event"),
      k = "event:" + x.id + ":";
    add(x, "title", k + "title", "World", name, where);
    add(x, "body", k + "body", "World", name + " · Notes", where);
    add(x, "when", k + "when", "World", name + " · When", where);
    add(x, "track", k + "track", "World", name + " · Track", where);
  }
  for (const x of p.promises || [])
    add(
      x,
      "title",
      "promise:" + x.id + ":title",
      "Planning",
      "Setup and payoff · " + (x.title || "Untitled"),
      { type: "promise", id: x.id },
    );
  for (const x of p.maps || [])
    add(
      x,
      "title",
      "map:" + x.id + ":title",
      "World",
      "Map · " + (x.title || "Untitled"),
      { type: "map", id: x.id },
    );

  for (const x of p.prompts || []) {
    const name = "Prompt · " + (x.title || "Untitled"),
      where: Target = { type: "prompts", id: x.id },
      k = "prompt:" + x.id + ":";
    add(x, "title", k + "title", "Assistant", name, where);
    add(x, "body", k + "body", "Assistant", name, where);
    x.history?.forEach((_, i) =>
      add(
        x.history,
        i,
        k + "history:" + i,
        "Drafts",
        name + " · Earlier",
        where,
      ),
    );
  }
  for (const x of p.assistants || []) {
    const name = "Editor profile · " + (x.title || "Untitled"),
      where: Target = { type: "workshop", id: x.id },
      k = "assistant:" + x.id + ":";
    add(x, "title", k + "title", "Assistant", name, where);
    add(x, "body", k + "body", "Assistant", name, where);
  }
  add(p, "glossary", "project:glossary", "Assistant", "Translation glossary", {
    type: "workshop",
    id: "",
  });

  const g = p.game;
  const spoken = new Map<string, string>();
  for (const l of g?.lines || [])
    if (!spoken.has(l.speaker)) spoken.set(l.speaker, l.id);
  for (const x of g?.speakers || []) {
    for (const lang of Object.keys(x.translations))
      add(
        x.translations,
        lang,
        x.id + ":tr:" + lang,
        "Dialogue",
        x.text + " · Speaker name · " + lang,
        { type: "line", id: spoken.get(x.text) ?? "" },
      );
  }
  for (const l of g?.lines || []) {
    const where: Target = { type: "line", id: l.id },
      k = "line:" + l.id + ":",
      who = l.speaker || "Narration";
    // A speaker linked to the Codex follows the name of its entry.
    if (!(l.character && names.get(l.character)?.trim()))
      add(l, "speaker", k + "speaker", "Dialogue", who + " · Speaker", where);
    add(l, "text", k + "text", "Dialogue", who, where);
    for (const lang of Object.keys(l.translations))
      add(
        l.translations,
        lang,
        k + "tr:" + lang,
        "Dialogue",
        who + " · " + lang,
        where,
      );
    add(
      l,
      "direction",
      k + "direction",
      "Dialogue",
      who + " · Direction",
      where,
    );
    add(l, "emotion", k + "emotion", "Dialogue", who + " · Emotion", where);
    for (const c of l.choices) {
      const choice = "choice:" + c.id + ":";
      add(c, "text", choice + "text", "Dialogue", who + " · Choice", where);
      add(
        c,
        "consequence",
        choice + "consequence",
        "Dialogue",
        who + " · Consequence",
        where,
      );
      for (const lang of Object.keys(c.translations))
        add(
          c.translations,
          lang,
          choice + "tr:" + lang,
          "Dialogue",
          who + " · Choice · " + lang,
          where,
        );
    }
    add(l, "entry", k + "entry", "Game code", who + " · Start name", where, {
      unique: "starts",
    });
    for (const [prop, title] of [
      ["trigger", "World event"],
      ["animation", "Animation"],
      ["cue", "Stage cue"],
    ])
      add(l, prop, k + prop, "Game code", who + " · " + title, where);
    for (const t of l.sequence || [])
      add(
        t,
        "value",
        k + "cue:" + t.id,
        "Game code",
        who + " · Timed cue",
        where,
      );
  }
  for (const q of g?.quests || []) {
    const name = "Quest · " + (q.title || "Untitled"),
      where: Target = { type: "quest", id: q.id },
      k = "quest:" + q.id + ":";
    add(q, "title", k + "title", "Dialogue", name, where);
    for (const [prop, title] of [
      ["objectives", "Objectives"],
      ["requirements", "Requirements"],
      ["rewards", "Rewards"],
    ])
      add(q, prop, k + prop, "Dialogue", name + " · " + title, where);
    for (const t of q.steps || [])
      add(t, "title", k + "step:" + t.id, "Dialogue", name + " · Step", where);
    add(q, "key", k + "key", "Game code", name + " · Key", where, {
      unique: "quests",
    });
  }
  for (const v of g?.variables || []) {
    const name = "Variable · " + (v.title || "Untitled"),
      where: Target = { type: "variable", id: v.id },
      k = "variable:" + v.id + ":";
    add(v, "title", k + "title", "Dialogue", name, where);
    add(v, "key", k + "key", "Game code", name + " · Key", where, {
      unique: "variables",
    });
  }
  for (const x of g?.schedule || []) {
    const where: Target = { type: "schedule", id: x.id },
      k = "schedule:" + x.id + ":",
      name = "Schedule · " + (x.npc || "Someone");
    add(x, "npc", k + "npc", "Dialogue", name, where);
    add(x, "place", k + "place", "Dialogue", name + " · Place", where);
  }
  for (const x of g?.scenarios || [])
    add(
      x,
      "title",
      "scenario:" + x.id + ":title",
      "Dialogue",
      "Test · " + (x.title || "Untitled"),
      { type: "test", id: x.id },
    );

  add(p, "author", "project:author", "Title page", "Author", project);
  for (const [prop, title, max] of [
    ["contact", "Contact", 2000],
    ["copyright", "Copyright", 4000],
    ["dedication", "Dedication", 4000],
    ["epigraph", "Epigraph", 4000],
    ["acknowledgements", "Acknowledgements", 20000],
    ["about", "About the author", 20000],
    ["alsoBy", "Also by", 4000],
    ["credit", "Credit", 500],
    ["source", "Based on", 2000],
    ["draft", "Draft date", 200],
  ] as const)
    add(
      p.publishing,
      prop,
      "publishing:" + prop,
      "Title page",
      title,
      project,
      {
        max,
      },
    );

  for (const c of p.chats) chatFields(c);

  for (const t of p.trash || []) {
    within = {
      kind: "Trash",
      key: "trash:" + t.id + ":",
      label: "Deleted · ",
      target: { type: "trash", id: t.id },
    };
    const x: any = t.item;
    if (Array.isArray(x.chapters)) {
      actField(x);
      for (const c of x.chapters) {
        chapterFields(c, c.title || "Chapter");
        for (const scene of c.scenes)
          sceneFields(scene, scene.title || "Scene");
      }
    } else if (Array.isArray(x.scenes)) {
      chapterFields(x, x.title || "Chapter");
      for (const scene of x.scenes) sceneFields(scene, scene.title || "Scene");
    } else if (Array.isArray(x.messages)) chatFields(x);
    else if (Array.isArray(x.aliases)) entryFields(x);
    else if (typeof x.summary === "string") sceneFields(x, x.title || "Scene");
    else snippetFields(x);
  }
  return list;
}
