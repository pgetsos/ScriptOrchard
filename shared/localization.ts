import type { Game } from "./model.ts";
import { isAuto } from "./game.ts";
import { parseCsv, plainCell } from "./csv.ts";
import { speakerItem, speakerNames, type Item } from "./speakers.ts";
import { signProblems } from "./translation/placeholders.ts";
import { plain, sameText, unitLabel, units } from "./translation/units.ts";
import { english, message, problem, type Say } from "./message.ts";

// Columns written by dialogueCsv and the Excel export beside the languages.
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
  "conversation",
  "notes",
  "limit",
]);
/**
 * The code to store a language under: pt_BR, pt-br and PT-BR all give pt-BR,
 * or the spelling that the project uses already. Empty if it is not a code.
 */
export function languageTag(text: string, known: Iterable<string> = []) {
  const name = text.trim();
  const plain = (code: string) => code.toLowerCase().replaceAll("_", "-");
  let spelling = "";
  for (const code of known) {
    if (code === name) return code;
    if (!spelling && plain(code) === plain(name)) spelling = code;
  }
  if (!/^[a-z]{2,3}([-_][a-z0-9]{2,8})*$/i.test(name)) return "";
  return (
    spelling ||
    plain(name)
      .split("-")
      .map((part, i) =>
        !i || (part.length !== 2 && part.length !== 4)
          ? part
          : part.length === 2
            ? part.toUpperCase()
            : part[0].toUpperCase() + part.slice(1),
      )
      .join("-")
  );
}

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
  /** Variables, formatting or plural rules that the translation broke. */
  problems?: string[];
  /** Characters above the limit that the file names. */
  over?: number;
};
export type TranslationPlan = {
  languages: string[];
  changes: TranslationChange[];
  /** Would replace a translation, but the source wording changed since. */
  held: TranslationChange[];
  /** Lost or changed something the game needs. Applied only on request. */
  broken: TranslationChange[];
  unchanged: number;
  unknown: string[];
  duplicates: string[];
  /** Handoffs between NPC lines have no wording to translate. */
  skipped: number;
  ignored: string[];
  /** What else the person should know about the file. */
  notes: string[];
};
/** What a file from a translator says, whatever its format. */
export type Incoming = {
  /** Codes as the file writes them. */
  languages: string[];
  rows: {
    id: string;
    /** The wording that was translated, if the file has it. */
    source?: string;
    texts: Map<string, string>;
    /** The longest text the file allows, in characters. */
    limit?: number;
  }[];
  ignored?: string[];
  notes?: string[];
};

/** Reads a table with a header row: a CSV file or a sheet. */
export function fromTable(rows: Iterable<string[]>): Incoming {
  let names: string[] | undefined;
  let idAt = -1,
    sourceAt = -1,
    limitAt = -1;
  const columns: { at: number; code: string }[] = [],
    ignored: string[] = [],
    found: Incoming["rows"] = [];
  for (const row of rows) {
    if (!names) {
      // Excel writes the separator above the header, or leaves rows empty.
      if (!row.some((cell) => cell.trim()) || /^sep=/i.test(row[0])) continue;
      names = row.map((h) => h.trim());
      const at = (name: string) =>
        names!.findIndex((h) => h.toLowerCase() === name);
      idAt = at("id");
      sourceAt = at("source");
      limitAt = at("limit");
      if (idAt < 0)
        throw Error(
          "The file needs an id column. Start from an exported Dialogue CSV.",
        );
      names.forEach((name, at) => {
        if (!name || fixed.has(name.toLowerCase())) return;
        if (languageTag(name)) columns.push({ at, code: name });
        else ignored.push(name.slice(0, 80));
      });
      // Every row is read once for each language.
      if (columns.length > 200)
        throw Error("This file has more than 200 languages. Split it.");
      continue;
    }
    const id = (row[idAt] ?? "").trim();
    if (!id) continue;
    const limit = Number(row[limitAt]);
    found.push({
      id,
      ...(sourceAt < 0 ? {} : { source: row[sourceAt] ?? "" }),
      texts: new Map(columns.map(({ at, code }) => [code, row[at] ?? ""])),
      ...(limit > 0 ? { limit } : {}),
    });
  }
  if (!names) throw Error("The file is empty.");
  if (!columns.length)
    throw Error("Add at least one language column, such as fr or pt-BR.");
  return { languages: columns.map((c) => c.code), rows: found, ignored };
}
export const fromCsv = (csv: string) =>
  fromTable(parseCsv(csv).map((row) => row.map(plainCell)));

/**
 * Whether letters became question marks. That happens when a program saves
 * Greek or Japanese in an encoding that has no such letters.
 */
const lostLetters = (source: string, text: string) =>
  (text.includes("\ufffd") && !source.includes("\ufffd")) ||
  (/\?\?/.test(text) &&
    !/\?\?/.test(source) &&
    text.split("?").length > source.split("?").length + 2);

/**
 * Compare a translated file with the game by line and choice ID. Empty cells
 * never clear an existing translation, and nothing changes before the plan is
 * applied.
 */
export function planImport(
  g: Game,
  file: Incoming,
  say: Say = english,
): TranslationPlan {
  // Programs trim cells and drop signs that a file can't hold.
  const name = (id: string) => plain(id).trim();
  const items = new Map(units(g).map((u) => [name(u.id), u]));
  const handoffs = new Set(
    g.lines
      .flatMap((l) => l.choices.filter((c) => isAuto(c, l)))
      .map((c) => c.id),
  );
  const known = new Set(
    [...g.lines.flatMap((l) => [l, ...l.choices]), ...speakerNames(g)].flatMap(
      (x) => Object.keys(x.translations),
    ),
  );
  const codes = new Map<string, string>();
  for (const column of file.languages) {
    const code = languageTag(column, known);
    if (!code)
      throw problem("“{code}” is not a language code.", {
        code: column.slice(0, 80),
      });
    codes.set(column, code);
  }
  if (
    codes.size < file.languages.length ||
    new Set(codes.values()).size < codes.size
  )
    throw Error("A language appears in two columns. Remove one of them.");
  const plan: TranslationPlan = {
    languages: [...codes.values()],
    changes: [],
    held: [],
    broken: [],
    unchanged: 0,
    unknown: [],
    duplicates: [],
    skipped: 0,
    ignored: file.ignored ?? [],
    notes: file.notes ?? [],
  };
  const seen = new Set<string>();
  for (const row of file.rows) {
    const unit = items.get(name(row.id));
    if (!unit) {
      if (handoffs.has(name(row.id))) plan.skipped++;
      else plan.unknown.push(row.id.slice(0, 200));
      continue;
    }
    const { item } = unit;
    if (seen.has(unit.id)) {
      plan.duplicates.push(unit.id);
      continue;
    }
    seen.add(unit.id);
    // Only a real change of the wording marks the translation for review.
    const outdated =
      row.source !== undefined && !sameText(row.source, item.text);
    for (const [column, text] of row.texts) {
      const language = codes.get(column)!,
        after = plain(text);
      if (!after.trim()) continue;
      const before = item.translations[language] ?? "";
      if (sameText(before, after)) {
        plan.unchanged++;
        continue;
      }
      const source = outdated ? plain(row.source!) : item.text;
      const change: TranslationChange = {
        id: unit.id,
        language,
        kind: before.trim() ? "changed" : "new",
        before,
        after,
        source,
        outdated,
        label: unitLabel(unit, say),
      };
      const problems = signProblems(
          source.trim() ? source : item.text,
          after,
          language,
          say,
        ),
        over = row.limit ? [...after].length - row.limit : 0;
      if (lostLetters(item.text, after))
        problems.unshift(
          say(message("Letters were lost when the file was saved")),
        );
      if (over > 0) change.over = over;
      if (problems.length) change.problems = problems;
      if (outdated && change.kind === "changed") plan.held.push(change);
      else if (problems.length) plan.broken.push(change);
      else plan.changes.push(change);
    }
  }
  return plan;
}
export const planTranslations = (g: Game, csv: string) =>
  planImport(g, fromCsv(csv));

/**
 * Apply reviewed changes. Skips any translation that changed after the
 * preview. Records the source wording so review and approval still work.
 */
export function applyTranslations(
  g: Game,
  { changes }: Pick<TranslationPlan, "changes">,
) {
  const items = new Map<string, Item>();
  for (const l of g.lines) {
    items.set(l.id, l);
    for (const c of l.choices) if (!isAuto(c, l)) items.set(c.id, c);
  }
  const names = new Map(speakerNames(g).map((s) => [s.id, s.text]));
  let applied = 0;
  for (const change of changes) {
    const name = names.get(change.id);
    const item =
      items.get(change.id) ??
      (name === undefined ? undefined : speakerItem(g, name));
    if (!item || (item.translations[change.language] ?? "") !== change.before)
      continue;
    item.translations[change.language] = change.after;
    (item.translatedFrom ??= {})[change.language] = change.source;
    applied++;
  }
  return applied;
}
