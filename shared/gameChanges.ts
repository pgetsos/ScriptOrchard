import { english, message, type Say } from "./message.ts";
import type { Game, Project } from "./model.ts";
import { blank, newAct, newScene } from "./model.ts";
import { schema } from "./schema.ts";

export type Part = {
  name: string;
  added: string[];
  changed: string[];
  removed: string[];
};
const clip = (text: string, most = 60) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > most ? line.slice(0, most).trimEnd() + "…" : line;
};
const lineLabel = (l: Game["lines"][number], say: Say) =>
  clip(l.speaker || say(message("Narration"))) + " · " + (clip(l.text) || l.id);
/** The same content gives the same text. Which file a recording is in is not part of it. */
const content = (value: unknown) =>
  JSON.stringify(value, (key, part) => {
    if (key === "audio") return !!part;
    if (!part || typeof part !== "object" || Array.isArray(part)) return part;
    return Object.fromEntries(
      Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  });
function compare<T extends { id: string }>(
  name: string,
  before: T[] = [],
  after: T[] = [],
  title: (item: T) => string,
): Part {
  const old = new Map(before.map((x) => [x.id, x])),
    now = new Set(after.map((x) => x.id));
  const part: Part = { name, added: [], changed: [], removed: [] };
  for (const x of after) {
    const was = old.get(x.id);
    if (!was) part.added.push(title(x));
    else if (content(was) !== content(x)) part.changed.push(title(x));
  }
  for (const x of before) if (!now.has(x.id)) part.removed.push(title(x));
  return part;
}
const recordings = (g: Game) =>
  g.lines.reduce(
    (n, l) =>
      n +
      new Set(
        [l.audio, ...Object.values(l.takes ?? {}).map((t) => t.audio)].filter(
          Boolean,
        ),
      ).size,
    0,
  );
/** What changes in a project when `after` takes the place of its game. */
export function gameChanges(before: Game, after: Game, say: Say = english) {
  const parts = [
    compare(say(message("Lines")), before.lines, after.lines, (l) =>
      lineLabel(l, say),
    ),
    compare(
      say(message("Variables")),
      before.variables,
      after.variables,
      (v) => clip(v.title) || v.id,
    ),
    compare(
      say(message("Quests")),
      before.quests,
      after.quests,
      (q) => clip(q.title) || q.id,
    ),
    compare(say(message("Schedule")), before.schedule, after.schedule, (x) =>
      [
        clip(x.npc),
        clip(x.place),
        say(message("{from} to {until}", { from: x.from, until: x.until })),
      ]
        .filter(Boolean)
        .join(" · "),
    ),
    compare(
      say(message("Saved tests")),
      before.scenarios,
      after.scenarios,
      (x) => clip(x.title) || x.id,
    ),
    compare(
      say(message("Translated speaker names")),
      before.speakers,
      after.speakers,
      (x) => clip(x.text),
    ),
  ].filter((p) => p.added.length || p.changed.length || p.removed.length);
  const ids = (g: Game) =>
    [g.lines, g.variables, g.quests].map((list) => list.map((x) => x.id));
  return {
    parts,
    /** The same items in another order. The first line can start a game. */
    moved: !parts.length && content(ids(before)) !== content(ids(after)),
    recordings: { before: recordings(before), after: recordings(after) },
  };
}

/** What a game names that a project doesn't have. */
export function looseEnds(p: Project, g: Game, say: Say = english) {
  const scenes = new Set(
      p.acts.flatMap((a) =>
        a.chapters.flatMap((c) => c.scenes.map((s) => s.id)),
      ),
    ),
    names = new Map(p.entries.map((e) => [e.id, e.title]));
  return {
    scenes: g.lines
      .filter((l) => l.scene && !scenes.has(l.scene))
      .map((l) => lineLabel(l, say)),
    characters: g.lines
      .filter((l) => l.character && !names.has(l.character))
      .map((l) => lineLabel(l, say)),
    /** Lines of a character carry the name of its Codex entry. */
    renamed: [
      ...new Set(
        g.lines.flatMap((l) => {
          const name = l.character && names.get(l.character);
          return name?.trim() && name !== l.speaker
            ? [
                say(
                  message("{name} becomes {now}", {
                    name: clip(l.speaker || say(message("Narration"))),
                    now: clip(name),
                  }),
                ),
              ]
            : [];
        }),
      ),
    ],
  };
}

/**
 * A project around a game. Its scenes and characters aren't in the file, so
 * the lines get empty ones to belong to.
 */
export function projectAround(title: string, game: Game): Project {
  // The project keeps these names, so they are in English.
  // not translated: saved
  const p = { ...blank(), title: title.trim() ? title : "Restored game", game };
  const wanted = [...new Set(game.lines.map((l) => l.scene).filter(Boolean))];
  const act = newAct();
  if (wanted.length)
    act.chapters[0].scenes = wanted.map((id, i) => ({
      ...newScene(),
      id,
      title: "Scene " + (i + 1),
    }));
  const speakers = new Map<string, Set<string>>();
  for (const l of game.lines)
    if (l.character)
      speakers.set(
        l.character,
        (speakers.get(l.character) ?? new Set()).add(l.speaker),
      );
  const entries = [...speakers].flatMap(([id, names]) => {
    const [name] = names;
    // Several names for one character would become one name in every line.
    return names.size > 1 || !name.trim()
      ? []
      : [
          {
            id,
            title: name,
            category: "Characters",
            tags: [],
            aliases: [],
            body: "",
            always: false,
            manual: false,
          },
        ];
  });
  const whole = { ...p, acts: [act], entries };
  // Ids that can't be used, such as one for a scene and a character.
  return schema.safeParse(whole).success ? whole : p;
}
