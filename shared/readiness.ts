import {
  outline,
  type Choice,
  type Game,
  type Project,
  type Line,
} from "./model.ts";
import { review, take } from "./production.ts";
import { impossible } from "./graph.ts";
import { replay } from "./narrative.ts";
import { namedStarts, startLines } from "./story.ts";
import { changes, reviewShots } from "./exchange.ts";
import { refresh, type Book } from "./storyboard.ts";
import { comparisons, isAuto, meets, start } from "./game.ts";
import type { Condition } from "./model.ts";
import { english, message, type Message, type Say } from "./message.ts";

/** Named in English in the code. The interface translates them. */
// i18n
export const areas = [
  "Unfinished dialogue",
  "Broken branches",
  "Unreachable lines",
  "Translations",
  "Recordings",
  "Storyboard",
  "Godot references",
  "Narrative tests",
] as const;
type Area = (typeof areas)[number];
export type Severity = "Blocker" | "Review" | "Unverified";
export type Destination =
  | "Dialogue"
  | "Localization"
  | "Production"
  | "Cutscenes"
  | "Routes"
  | "Export"
  | "Quests"
  | "Schedules"
  | "State";
export type CheckItem = {
  area: Area;
  severity: Severity;
  subject: string;
  detail: string;
  page: Destination;
  id?: string;
  language?: string;
};
export type BridgeStatus =
  | "Checking"
  | "Connected"
  | "Disconnected"
  | "Unconfigured"
  | "Unavailable"
  | "Owner only";

/** What there is to do about the bridge. */
// i18n
const bridges = {
  Checking: "Checking the desktop bridge…",
  Disconnected: "No desktop bridge. File export remains available.",
  Unconfigured: "Choose a Godot project in the desktop bridge.",
  Unavailable: "Could not check the desktop bridge. Try again.",
  "Owner only": "Only the workspace owner can check the desktop bridge.",
} satisfies Partial<Record<BridgeStatus, string>>;

// Check structural reachability from the runtime's actual entry points.
// Triggers and schedules can enter a graph even when it has no incoming edge.
// Dynamic eligibility and state exploration belong to Routes.
function reachable(game: Game) {
  const index = new Map(game.lines.map((l) => [l.id, l]));
  const seen = new Set(startLines(game).map((l) => l.id));
  for (const item of game.schedule || []) if (item.line) seen.add(item.line);
  const quests = new Map(game.quests.map((q) => [q.id, q]));
  for (const id of seen) {
    for (const c of index.get(id)?.choices || []) {
      const q = quests.get(c.quest);
      if (
        c.target &&
        (!c.quest || q) &&
        !impossible([...c.conditions, ...(q?.conditions || [])])
      )
        seen.add(c.target);
    }
  }
  return { seen, roots: namedStarts(game) };
}

export function readiness(
  project: Project,
  game: Game,
  book: Book | undefined,
  bridge: BridgeStatus,
  say: Say = english,
) {
  const issues: CheckItem[] = [];
  function add(
    area: Area,
    severity: Severity,
    subject: string,
    detail: string | Message,
    page: Destination,
    id?: string,
    language?: string,
  ) {
    issues.push({
      area,
      severity,
      subject,
      detail: typeof detail === "string" ? detail : say(detail),
      page,
      id,
      language,
    });
  }
  const lines = new Set(game.lines.map((l) => l.id));
  const names = new Set<string>();
  const scenes = new Set(outline(project).map((r) => r.scene.id));
  const entries = new Set(project.entries.map((e) => e.id));
  const variables = new Set(game.variables.map((v) => v.id));
  const quests = new Set(game.quests.map((q) => q.id));
  const { seen, roots } = reachable(game);
  const languages = new Set<string>();
  function reference(
    subject: string,
    detail: Message,
    page: Destination,
    id: string,
  ) {
    add("Godot references", "Blocker", subject, detail, page, id);
  }
  const missing = (rules: ({ variable: string } | Condition)[]) =>
    rules
      .flatMap((r) => ("any" in r ? comparisons([r]) : [r]))
      .some((r) => !variables.has(r.variable));
  const label = (l: Line) =>
    [l.speaker, l.text.slice(0, 68)].filter(Boolean).join(" · ") ||
    l.entry ||
    l.id;
  const words = (c: Choice) => c.text || say(message("Continue"));
  for (const l of game.lines) {
    for (const row of [l, ...l.choices.filter((c) => !isAuto(c, l))])
      for (const locale of Object.keys(row.translations))
        if (locale) languages.add(locale);
    for (const locale of Object.keys(l.takes || {}))
      if (locale) languages.add(locale);
  }
  if (!game.lines.length)
    add(
      "Unfinished dialogue",
      "Blocker",
      say(message("No dialogue yet")),
      message("Create a conversation before exporting a playable game."),
      "Dialogue",
    );
  for (const l of game.lines) {
    const subject = label(l);
    if (!l.text.trim() && !l.sequence?.length)
      add(
        "Unfinished dialogue",
        "Blocker",
        subject,
        message("Write the line or add a visual cue."),
        "Dialogue",
        l.id,
      );
    if (!seen.has(l.id))
      add(
        "Unreachable lines",
        "Review",
        subject,
        message(
          "No path from a start, trigger or schedule. Link this line or name its entry.",
        ),
        "Dialogue",
        l.id,
      );
    const key = l.entry?.trim();
    if (l.entry && !key)
      reference(
        subject,
        message("Start name has only spaces. Clear it or enter a name."),
        "Dialogue",
        l.id,
      );
    if (key) {
      if (names.has(key))
        reference(
          subject,
          message("Repeated start name · {name}", { name: key }),
          "Dialogue",
          l.id,
        );
      if (lines.has(key) && key !== l.id)
        reference(
          subject,
          message("Start name shadows another line ID."),
          "Dialogue",
          l.id,
        );
      names.add(key);
    }
    if (l.scene && !scenes.has(l.scene))
      reference(
        subject,
        message("Missing manuscript scene."),
        "Dialogue",
        l.id,
      );
    if (l.character && !entries.has(l.character))
      reference(
        subject,
        message("Broken Codex speaker link."),
        "Dialogue",
        l.id,
      );
    if (missing(l.requirements || []))
      reference(
        subject,
        message("Unknown variable in line conditions."),
        "Dialogue",
        l.id,
      );
    for (const c of l.choices) {
      if (c.target && !lines.has(c.target))
        add(
          "Broken branches",
          "Blocker",
          subject,
          message("{choice} leads to a missing line.", { choice: words(c) }),
          "Dialogue",
          l.id,
        );
      if (!c.text.trim() && l.choices.length > 1)
        add(
          "Unfinished dialogue",
          "Review",
          subject,
          message("A response has no label."),
          "Dialogue",
          l.id,
        );
      if (c.quest && !quests.has(c.quest))
        reference(
          subject,
          message("{choice} refers to a missing quest.", { choice: words(c) }),
          "Dialogue",
          l.id,
        );
      if (missing([...c.conditions, ...c.effects]))
        reference(
          subject,
          message("Unknown variable on {choice}.", { choice: words(c) }),
          "Dialogue",
          l.id,
        );
    }
    for (const language of languages) {
      for (const item of [l, ...l.choices.filter((c) => !isAuto(c, l))]) {
        if (!item.text.trim()) continue;
        const state = review(item, language);
        if (state !== "Approved")
          add(
            "Translations",
            "Review",
            item === l
              ? subject
              : say(
                  message("Choice · {text}", { text: item.text.slice(0, 70) }),
                ),
            state === "Missing"
              ? message("Translation missing.")
              : message("Translation needs approval."),
            "Localization",
            item.id,
            language,
          );
      }
    }
    if (!l.text.trim()) continue;
    for (const code of ["", ...languages]) {
      const t = take(l, code);
      if (!t.script.trim()) continue;
      const detail = t.stale
        ? message("Recording is stale or unverified.")
        : t.status === "Retake"
          ? message("Retake requested.")
          : !t.audio
            ? message("No audio attached.")
            : undefined;
      if (detail)
        add("Recordings", "Review", subject, detail, "Production", l.id, code);
    }
  }
  // A start may need an earlier conversation. Warn when nothing in the story
  // changes what it asks for. Routes checks the rest.
  const changed = new Set(
    [
      ...game.lines.flatMap((l) => l.choices.flatMap((c) => c.effects)),
      ...game.quests.flatMap((q) => q.effects),
    ].map((e) => e.variable),
  );
  const first = start(game);
  for (const root of roots) {
    const fixed = (root.requirements || []).filter(
      (rule) => !comparisons([rule]).some((c) => changed.has(c.variable)),
    );
    if (!meets(first, fixed))
      add(
        "Unreachable lines",
        "Review",
        label(root),
        message(
          "No choice in the story meets the requirements of this opening.",
        ),
        "Dialogue",
        root.id,
      );
  }
  for (const q of game.quests) {
    if (q.dependencies.some((id) => !quests.has(id)))
      reference(
        q.title,
        message("Missing prerequisite quest."),
        "Quests",
        q.id,
      );
    if (
      missing([
        ...q.effects,
        ...q.conditions,
        ...(q.failure || []),
        ...(q.steps || []).flatMap((t) => t.conditions),
      ])
    )
      reference(
        q.title,
        message("Unknown variable in quest rules."),
        "Quests",
        q.id,
      );
  }
  for (const item of game.schedule || [])
    if (item.line && !lines.has(item.line))
      reference(
        item.npc,
        message("Missing schedule interaction."),
        "Schedules",
        item.id,
      );
  for (const item of game.variables)
    if (item.character && !entries.has(item.character))
      reference(
        item.title,
        message("Missing Codex character."),
        "State",
        item.id,
      );
  if (bridge !== "Connected")
    add(
      "Godot references",
      "Unverified",
      say(message("Godot project")),
      message(bridges[bridge]),
      "Export",
    );
  if (!book) {
    add(
      "Storyboard",
      "Unverified",
      say(message("No storyboard loaded")),
      message("Open a storyboard to compare it with this project."),
      "Cutscenes",
    );
  } else {
    const statuses = reviewShots(book, game, changes(book, game));
    const updated = refresh(book, game);
    const uids = new Set(book.shots.map((s) => s.uid).filter(Boolean));
    const map = new Map(game.lines.map((l) => [l.id, l]));
    for (const [i, shot] of book.shots.entries()) {
      const next = updated.book.shots[i];
      const subject =
        say(message("Shot {n}", { n: String(i + 1) })) +
        " · " +
        (shot.title || shot.speaker || shot.key || say(message("Visual beat")));
      const status = statuses[i];
      const details: string[] = [];
      const linked = next.orchardLine ? map.get(next.orchardLine) : undefined;
      if (status !== "In sync" && status !== "Visual beat")
        details.push(say(message(status)));
      if (linked && !linked.text.trim() && !linked.sequence?.length)
        details.push(say(message("Source is empty")));
      if (linked && shot.key && shot.key !== next.key)
        details.push(say(message("Runtime key changed")));
      if (
        linked &&
        ["translations", "routes", "orchardDirection", "orchardTiming"].some(
          (k) =>
            JSON.stringify(shot[k] ?? {}) !== JSON.stringify(next[k] ?? {}),
        )
      )
        details.push(say(message("Refresh production data")));
      if (details.length)
        add(
          "Storyboard",
          status === "Unversioned" ? "Unverified" : "Review",
          subject,
          details.join(" · "),
          "Cutscenes",
          String(i),
        );
      const destinations = [...(shot.routes || []).map((r) => r.dest), shot.go];
      if (
        destinations.some(
          (d) => typeof d === "string" && d && d !== "END" && !uids.has(d),
        )
      )
        reference(
          subject,
          message("Missing storyboard destination."),
          "Cutscenes",
          String(i),
        );
    }
  }
  if (!game.scenarios?.length)
    add(
      "Narrative tests",
      "Unverified",
      say(message("No saved tests")),
      message("Save a route to check an expected ending."),
      "Routes",
    );
  for (const scenario of game.scenarios || []) {
    const result = replay(game, scenario, say);
    if (!result.passed)
      add(
        "Narrative tests",
        "Blocker",
        scenario.title || say(message("Untitled test")),
        message("Step {n} · {error}", {
          n: String(result.step),
          error: result.error!,
        }),
        "Routes",
        scenario.id,
      );
  }
  return issues;
}
