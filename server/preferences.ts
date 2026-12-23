// Settings that belong to one writer: workspace presets, prompts, words and
// the language of the interface.
import type { DatabaseSync } from "node:sqlite";
import {
  isPreset,
  projectPresetKey,
  writerPresetPrefix,
} from "../shared/presets.ts";
import { readPromptLists } from "../shared/prompts.ts";

export function preferences(db: DatabaseSync) {
  const read = (key: string) =>
    db.prepare("SELECT value FROM settings WHERE key=?").get(key)?.value;
  const write = (key: string, value: string) =>
    db
      .prepare(
        "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(key, value);
  const drop = (key: string) =>
    db.prepare("DELETE FROM settings WHERE key=?").run(key);
  const presetKey = (name: string, book?: string) =>
    book ? projectPresetKey(name, book) : "tools:" + name;
  /** The chosen preset, for one project or as the writer's default. */
  function preset(name: string, book?: string) {
    const value = read(presetKey(name, book));
    return isPreset(value) ? value : null;
  }
  return {
    preset,
    setPreset(name: string, value: string | null, book?: string) {
      if (value === null) drop(presetKey(name, book));
      else write(presetKey(name, book), value);
    },
    gameTools(name: string, book: string) {
      const choice = preset(name, book) ?? preset(name);
      return choice === null ? null : choice === "all";
    },
    /** Assistant prompts a writer changed, one list per workspace preset. */
    prompts: (name: string) => readPromptLists(read("prompts:" + name) ?? "{}"),
    setPrompts: (name: string, lists: unknown) =>
      write("prompts:" + name, JSON.stringify(lists)),
    /** Words proofreading accepts in every project of one writer. */
    words: (name: string): string[] =>
      JSON.parse(String(read("dictionary:" + name) ?? "[]")),
    setWords: (name: string, words: string[]) =>
      write("dictionary:" + name, JSON.stringify(words)),
    /** The language of the interface. Null follows the browser. */
    language: (name: string) => {
      const code = read("language:" + name);
      return code === undefined ? null : String(code);
    },
    setLanguage(name: string, code: string | null) {
      if (code === null) drop("language:" + name);
      else write("language:" + name, code);
    },
    /** Everything above, when an account is removed. */
    forget: (name: string) =>
      db
        .prepare(
          "DELETE FROM settings WHERE key IN (?,?,?,?) OR instr(key,?)=1",
        )
        .run(
          "language:" + name,
          "tools:" + name,
          "prompts:" + name,
          "dictionary:" + name,
          writerPresetPrefix(name),
        ),
  };
}
