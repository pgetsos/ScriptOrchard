import type { Choice, Game, Line } from "./model.ts";
import { isAuto } from "./game.ts";
import { parseCsv, plainCell } from "./csv.ts";

// Columns written by dialogueCsv before the language columns.
const fixed = new Set([
  "id",
  "parent",
  "kind",
  "speaker",
  "scene",
  "source",
  "target",
  "consequence",
  "quest",
  "conditions",
  "effects",
  "emotion",
  "direction",
  "recording",
]);
const languageCode = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;
const normalize = (text: string) => text.replace(/\r\n?/g, "\n");

export type TranslationChange = {
  id: string;
  language: string;
  kind: "new" | "changed";
  before: string;
  after: string;
  /** Source wording the translation was made from. */
  source: string;
  /** The file was exported before the source wording last changed. */
  outdated: boolean;
  label: string;
};
export type TranslationPlan = {
  languages: string[];
  changes: TranslationChange[];
  unchanged: number;
  unknown: string[];
  duplicates: string[];
  /** Handoffs between NPC lines have no wording to translate. */
  skipped: number;
  ignored: string[];
};

/**
 * Compare a translated Dialogue CSV with the game by line and choice ID.
 * Empty cells never clear an existing translation.
 */
export function planTranslations(g: Game, csv: string): TranslationPlan {
  const [header, ...rows] = parseCsv(csv);
  if (!header) throw Error("The file is empty.");
  const names = header.map((h) => h.trim());
  const idAt = names.findIndex((h) => h.toLowerCase() === "id");
  if (idAt < 0)
    throw Error(
      "The file needs an id column. Start from an exported Dialogue CSV.",
    );
  const sourceAt = names.findIndex((h) => h.toLowerCase() === "source");
  const items = new Map<
    string,
    { item: Line | Choice; auto: boolean; label: string }
  >();
  const known = new Map<string, string>();
  for (const l of g.lines) {
    items.set(l.id, {
      item: l,
      auto: false,
      label: (l.speaker || "Narration") + " · " + l.text,
    });
    for (const c of l.choices)
      items.set(c.id, {
        item: c,
        auto: isAuto(c, l),
        label: "Player · " + c.text,
      });
    for (const row of [l, ...l.choices])
      for (const code of Object.keys(row.translations))
        known.set(code.toLowerCase(), code);
  }
  const columns: { at: number; code: string }[] = [];
  const ignored: string[] = [];
  names.forEach((name, at) => {
    if (!name || fixed.has(name.toLowerCase())) return;
    if (!languageCode.test(name)) return void ignored.push(name);
    // Reuse the project's spelling of a language code, e.g. pt-BR.
    const code = known.get(name.toLowerCase()) ?? name;
    if (columns.some((c) => c.code.toLowerCase() === code.toLowerCase()))
      throw Error("The language " + name + " appears in two columns.");
    columns.push({ at, code });
  });
  if (!columns.length)
    throw Error("Add at least one language column, such as fr or pt-BR.");
  const plan: TranslationPlan = {
    languages: columns.map((c) => c.code),
    changes: [],
    unchanged: 0,
    unknown: [],
    duplicates: [],
    skipped: 0,
    ignored,
  };
  const seen = new Set<string>();
  for (const row of rows) {
    const id = plainCell(row[idAt] ?? "").trim();
    if (!id) continue;
    const found = items.get(id);
    if (!found) {
      plan.unknown.push(id);
      continue;
    }
    if (found.auto) {
      plan.skipped++;
      continue;
    }
    if (seen.has(id)) {
      plan.duplicates.push(id);
      continue;
    }
    seen.add(id);
    const text = found.item.text;
    const exported =
      sourceAt < 0 ? undefined : normalize(plainCell(row[sourceAt] ?? ""));
    // Spreadsheets may trim or re-wrap cells. Only a real wording change
    // marks the imported translation for review.
    const outdated =
      exported !== undefined && exported.trim() !== normalize(text).trim();
    for (const { at, code } of columns) {
      const after = normalize(plainCell(row[at] ?? ""));
      if (!after.trim()) continue;
      const before = found.item.translations[code] ?? "";
      if (before === after) {
        plan.unchanged++;
        continue;
      }
      plan.changes.push({
        id,
        language: code,
        kind: before.trim() ? "changed" : "new",
        before,
        after,
        source: outdated ? exported! : text,
        outdated,
        label: found.label,
      });
    }
  }
  return plan;
}

/**
 * Apply a reviewed plan. Skips any translation that changed after the
 * preview. Records the source wording so review and approval still work.
 */
export function applyTranslations(g: Game, plan: TranslationPlan) {
  const items = new Map<string, Line | Choice>();
  for (const l of g.lines) {
    items.set(l.id, l);
    for (const c of l.choices) if (!isAuto(c, l)) items.set(c.id, c);
  }
  let applied = 0;
  for (const change of plan.changes) {
    const item = items.get(change.id);
    if (!item || (item.translations[change.language] ?? "") !== change.before)
      continue;
    item.translations[change.language] = change.after;
    (item.translatedFrom ??= {})[change.language] = change.source;
    applied++;
  }
  return applied;
}
