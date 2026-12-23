import { timing } from "./production.ts";
import { baseline } from "./exchange.ts";
import { direction } from "./screenplay.ts";
import { isAuto, line } from "./game.ts";
import { english, message, type Message, type Say } from "./message.ts";
import type { Game, Line } from "./model.ts";

// Storyboard JSON v1. The receiving editor owns staging and asset validation.
// Preserve all fields outside the dialogue contract when updating a copy.
type Translation = { speaker: string; text: string };
type Route = Record<string, unknown> & {
  label: string;
  dest: string;
  loc_id?: string;
  translations?: Record<string, Partial<Translation>>;
};
type Shot = Record<string, unknown> & {
  uid?: string;
  title?: string;
  key?: string;
  speaker?: string;
  text?: string;
  orchardLine?: string;
  orchardBase?: string;
  orchardScene?: string;
  orchardCharacter?: string;
  routes?: Route[];
  translations?: Record<string, Translation>;
};
export type Book = Record<string, unknown> & { version: 1; shots: Shot[] };
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function localized(value: unknown, optional = false) {
  if (value === undefined) return true;
  return (
    object(value) &&
    Object.values(value).every(
      (v) =>
        object(v) &&
        (typeof v.text === "string" || (optional && v.text === undefined)) &&
        (typeof v.speaker === "string" ||
          (optional && v.speaker === undefined)),
    )
  );
}
function route(value: unknown): value is Route {
  return (
    object(value) &&
    typeof value.label === "string" &&
    typeof value.dest === "string" &&
    (value.loc_id === undefined || typeof value.loc_id === "string") &&
    localized(value.translations, true)
  );
}
function shot(value: unknown): value is Shot {
  if (!object(value)) return false;
  for (const field of [
    "uid",
    "title",
    "key",
    "speaker",
    "text",
    "orchardLine",
    "orchardBase",
    "orchardScene",
    "orchardCharacter",
  ]) {
    if (field in value && typeof value[field] !== "string") return false;
  }
  return (
    localized(value.translations) &&
    (value.routes === undefined ||
      (Array.isArray(value.routes) && value.routes.every(route)))
  );
}
export function parseBook(source: string): Book {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw Error("Choose a valid JSON file.");
  }
  if (
    !object(data) ||
    data.version !== 1 ||
    !Array.isArray(data.shots) ||
    !data.shots.length ||
    !data.shots.every(shot)
  ) {
    throw Error(
      "Choose a valid version 1 storyboard JSON file with at least one shot.",
    );
  }
  return { ...data, version: 1, shots: data.shots };
}
function versions(translations: Record<string, string>, speaker = "") {
  return Object.fromEntries(
    Object.entries(translations)
      .filter(([, text]) => text.trim())
      .map(([code, text]) => [code.replaceAll("-", "_"), { speaker, text }]),
  );
}
function words(l: Line) {
  return {
    speaker: l.speaker,
    text: l.text,
    translations: versions(l.translations, l.speaker),
  };
}

export function duration(text: string) {
  return Math.min(600, Math.max(3, Math.ceil(text.length / 16)));
}

export function estimateShot(
  text: string,
  cues: { kind: string; at: number; value: string }[],
) {
  return cues.reduce(
    (seconds, c) =>
      Math.max(
        seconds,
        c.at +
          (c.kind === "Pause" && Number.isFinite(Number(c.value))
            ? Math.max(0.1, Number(c.value))
            : 0.1),
      ),
    duration(text),
  );
}

export function narration(
  title: string,
  paragraphs: string[],
  scene?: string,
): Book {
  return {
    version: 1,
    shots: paragraphs.map((text, i) => ({
      ...(scene ? { orchardScene: scene } : {}),
      uid: "paragraph_" + (i + 1),
      title: title + " · " + (i + 1),
      text,
      speaker: "",
      duration: duration(text),
      auto: false,
    })),
  };
}

/** "Shot 3 · The matching line is empty." */
const atShot = (index: number, text: Message, say: Say) =>
  say(message("Shot {n} · {text}", { n: String(index + 1), text: say(text) }));

// Keep IDs usable as identifiers across engines. Encode arbitrary imported IDs
// without losing distinctions such as "a-b" vs "a_b".
function uid(id: string, prefix = "line_") {
  return (
    prefix +
    Array.from(new TextEncoder().encode(id), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("")
  );
}

/** The book is a file, so it is in English. `say` is for what it lacks. */
export function conversation(
  g: Game,
  first: string,
  scenes: Map<string, string>,
  say: Say = english,
) {
  const index = new Map(g.lines.map((l) => [l.id, l]));
  const queue = new Set([first]);
  const issues: string[] = [],
    notes = new Set<string>();
  const shots: Book["shots"] = [];
  for (const id of queue) {
    const l = index.get(id);
    if (!l) {
      issues.push(
        say(
          message("A destination line is missing. Reconnect it in Dialogue."),
        ),
      );
      continue;
    }
    const problem = (text: Message) =>
      issues.push(atShot(shots.length, text, say));
    if (!l.text.trim() && !l.sequence?.length)
      problem(message("Write the spoken line."));
    if (
      l.requirements?.length ||
      l.choices.some((c) => c.conditions.length || c.effects.length || c.quest)
    )
      problem(
        message(
          "Game rules or quest changes require the game runtime. Use Game JSON to keep them.",
        ),
      );
    if (l.audio || Object.values(l.takes || {}).some((t) => t.audio))
      notes.add(say(message("Voice recordings stay in Script Orchard.")));

    const routes = l.choices.map((c) => {
      if (c.target) queue.add(c.target);
      return {
        label: c.text.trim() || "Continue",
        loc_id: uid(c.id, "choice_"),
        translations: versions(c.translations),
        dest: c.target ? uid(c.target) : "END",
        flag: "",
        equals: "",
      };
    });
    if (new Set(routes.map((r) => r.label)).size !== routes.length)
      problem(message("Give each answer a different label."));
    // A handoff plays straight on. So does a lone untranslated "Continue".
    const simple =
      routes.length === 1 &&
      (isAuto(l.choices[0], l) ||
        (routes[0].label === "Continue" &&
          !Object.keys(routes[0].translations).length));
    const clips = (l.sequence || []).map((t) => ({
      kind: "Marker",
      at: t.at,
      span: 0.1,
      value: t.kind + " · " + t.value,
      x: 0,
      y: 0,
      zoom: 1,
      gain: 0,
      ease: "Smooth",
    }));
    if (clips.length)
      notes.add(
        say(
          message(
            "Timed cues become timeline markers. Stage the actions in your cutscene editor.",
          ),
        ),
      );
    const seconds = estimateShot(l.text, l.sequence || []);
    if (seconds > 600) problem(message("Move timed cues before 600 seconds."));
    shots.push({
      ...words(l),
      ...timing(l),
      orchardBase: baseline(l),
      orchardDirection: direction(l),
      uid: uid(id),
      orchardLine: id,
      orchardScene: l.scene,
      orchardCharacter: l.character,
      key: l.entry?.trim() || "",
      title: [scenes.get(l.scene), l.speaker || "Narration", l.cue]
        .filter(Boolean)
        .join(" · "),
      duration: seconds,
      auto: false,
      clips,
      go: simple ? routes[0].dest : "END",
      routes: simple ? [] : routes,
    });
  }
  return { book: { version: 1, shots } as Book, issues, notes: [...notes] };
}

export function refresh(book: Book, g: Game, say: Say = english) {
  const byId = new Map(g.lines.map((l) => [l.id, l]));
  const byKey = new Map<string, Line | null>();
  for (const l of g.lines) {
    const key = l.entry?.trim();
    if (key) byKey.set(key, byKey.has(key) ? null : l);
  }
  const issues: string[] = [],
    notes: string[] = [];
  let matched = 0;
  const shots = book.shots.map((s, i) => {
    const l = s.orchardLine
      ? byId.get(s.orchardLine)
      : s.key
        ? byKey.get(s.key)
        : undefined;
    if (l === null)
      issues.push(
        atShot(
          i,
          message("Multiple lines use {name}. Give them unique start names.", {
            name: s.key!,
          }),
          say,
        ),
      );
    if (!l) {
      if (s.orchardLine)
        notes.push(
          atShot(i, message("Source line missing. Kept the staged shot."), say),
        );
      return s;
    }
    if (!l.text.trim() && !(l.sequence?.length && !s.text)) {
      issues.push(atShot(i, message("The matching line is empty."), say));
      return s;
    }
    matched++;
    const next = words(l);
    for (const [code, value] of Object.entries(next.translations)) {
      const prior = s.translations?.[code];
      if (prior)
        next.translations[code] = {
          ...prior,
          text: value.text,
          speaker: prior.speaker === s.speaker ? l.speaker : prior.speaker,
        };
    }
    // Never use route order or display text to identify a choice. An editor
    // can reorder, rename or add routes independently of the source graph.
    const choices = new Map(l.choices.map((c) => [uid(c.id, "choice_"), c]));
    const routes = s.routes?.map((r) => {
      if (!r.loc_id?.startsWith("choice_")) return r;
      const choice = choices.get(r.loc_id);
      if (!choice || (choice.text.trim() || "Continue") !== r.label) {
        notes.push(
          atShot(
            i,
            message(
              "A choice changed. Its existing label and translations were kept.",
            ),
            say,
          ),
        );
        return r;
      }
      const translations = { ...r.translations };
      for (const [code, value] of Object.entries(
        versions(choice.translations),
      )) {
        translations[code] = {
          ...value,
          ...translations[code],
          text: value.text,
        };
      }
      return { ...r, translations };
    });
    return {
      ...s,
      ...next,
      ...(s.orchardLine
        ? {
            orchardScene: l.scene,
            orchardCharacter: l.character,
            orchardDirection: {
              ...(object(s.orchardDirection) ? s.orchardDirection : {}),
              ...direction(l),
            },
          }
        : {}),
      ...(l.takes ? { orchardTiming: undefined, ...timing(l) } : {}),
      orchardBase: baseline(l),
      ...(routes ? { routes } : {}),
      orchardLine: l.id,
      key: s.key ? l.entry?.trim() || "" : "",
      translations: { ...s.translations, ...next.translations },
    };
  });
  const updated: Book = { ...book, shots };
  return { book: updated, issues, matched, notes };
}

export function missingShots(book: Book, g: Game) {
  const used = new Set(g.lines.map((l) => l.entry?.trim()));
  const additions: Book["shots"] = [];
  for (const s of book.shots) {
    if (
      s.orchardLine ||
      !s.key?.trim() ||
      s.key !== s.key.trim() ||
      !s.text?.trim() ||
      used.has(s.key)
    )
      continue;
    used.add(s.key);
    additions.push(s);
  }
  return additions;
}
export function missingLines(book: Book, g: Game, scene: string) {
  return missingShots(book, g).map((s) => {
    const draft = line(scene);
    draft.entry = s.key;
    draft.speaker = s.speaker || "";
    draft.text = s.text!;
    draft.translations = Object.fromEntries(
      Object.entries(s.translations || {}).map(([code, v]) => [
        code.replaceAll("_", "-"),
        v.text,
      ]),
    );
    return draft;
  });
}

// Compatible screenplay readers append a linear sequence and treat some
// speaker names as commands. Never flatten choices or emit ambiguous commands.
export function screenplay(book: Book, embedded = false) {
  const lines: string[] = [];
  for (const [i, s] of book.shots.entries()) {
    const speaker = s.speaker?.trim() || "NARRATE";
    if (
      !s.text?.trim() ||
      (Array.isArray(s.routes) && s.routes.length) ||
      (s.go && s.go !== (book.shots[i + 1]?.uid || "END")) ||
      (s.speaker?.trim() &&
        (/[:[\r\n]|^#| enters from | sits at table$/i.test(speaker) ||
          /^(scene|key|location|music|sfx|camera|wait|fade in|fade out|narrate|narrator)$/i.test(
            speaker,
          )))
    )
      return "";
    if (s.key && !embedded) {
      if (/[\r\n]/.test(s.key)) return "";
      lines.push("KEY: " + s.key);
    }
    lines.push(speaker + ": " + s.text.trim().replace(/[\r\n]+/g, " "));
  }
  return lines.join("\n");
}
