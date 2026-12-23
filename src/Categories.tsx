import { useState } from "react";
import { Plus, Trash2, UserRound } from "lucide-react";
import type { Project } from "../shared/model";
import {
  addCategory,
  categoriesOf,
  characterTest,
  markCharacters,
  moveCategory,
  removeCategory,
  renameCategory,
} from "../shared/categories";
import type { Studio } from "./store";
import { ask, Reorder } from "./ui";
import { categoryName } from "./categoryNames";
import { plural, T, t } from "./i18n";

const newOption = "\n";
/**
 * The category that somebody means who types a name. The first ones are saved in
 * English and shown in the language of the interface, so both names find them.
 */
const meant = (titles: string[], typed: string) =>
  titles.find((x) => x === typed) ??
  titles.find((x) => categoryName(x) === typed) ??
  typed;
/** Pick a category, or name a new one without leaving the entry. */
export function CategoryField({
  p,
  value,
  disabled,
  className,
  change,
}: {
  p: Project;
  value: string;
  disabled?: boolean;
  className?: string;
  change: (category: string) => void;
}) {
  const [adding, add] = useState(false);
  const names = categoriesOf(p).map((c) => c.title);
  if (!names.includes(value)) names.push(value);
  return (
    <label className={className}>
      {t("Category")}
      {adding ? (
        <input
          autoFocus
          maxLength={60}
          placeholder={t("New category name")}
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name) change(meant(names, name));
            add(false);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") e.currentTarget.value = "";
            if (e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              e.currentTarget.blur();
            }
          }}
        />
      ) : (
        <select
          aria-label={t("Category")}
          value={value}
          disabled={disabled}
          onChange={(e) =>
            e.target.value === newOption ? add(true) : change(e.target.value)
          }
        >
          {names.map((c) => (
            <option key={c} value={c}>
              {c.trim() ? categoryName(c) : t("No category")}
            </option>
          ))}
          <option value={newOption}>{t("New category…")}</option>
        </select>
      )}
    </label>
  );
}

/** Add, rename, reorder and delete the project's Codex categories. */
export function Categories({ s }: { s: Studio }) {
  const { p } = s;
  const viewer = s.user.role === "viewer";
  const [removing, remove] = useState("");
  const [target, aim] = useState("");
  const [name, setName] = useState("");
  const list = categoriesOf(p),
    titles = list.map((c) => c.title);
  const isCharacter = characterTest(p);
  const taken = titles.includes(meant(titles, name.trim()));
  const used = (c: string) => p.entries.filter((e) => e.category === c).length;

  async function rename(from: string, input: HTMLInputElement) {
    const to = meant(titles, input.value.trim()),
      names = { from: categoryName(from), to: categoryName(to) };
    if (to === from) return;
    if (
      !to ||
      (titles.includes(to) &&
        !(await ask({
          title: t("Merge “{from}” into “{to}”?", names),
          body: plural(used(from), {
            one: "A category with that name exists. {n} entry will move to it.",
            other:
              "A category with that name exists. {n} entries will move to it.",
          }),
          confirm: t("Merge"),
        })))
    ) {
      input.value = names.from;
      return;
    }
    s.undoable(t("Renamed “{from}” to “{to}”", names), (x) =>
      renameCategory(x, from, to),
    );
  }
  function drop(title: string, to?: string) {
    remove("");
    s.undoable(t("Deleted “{name}”", { name: categoryName(title) }), (x) =>
      removeCategory(x, title, to),
    );
  }
  return (
    <section className="stack categories">
      <h2>{t("Categories")}</h2>
      <p className="hint-text">
        {t(
          "Categories group the entries of this project. Renaming one updates every entry in it. The person button marks categories that hold characters, so the assistant and dialogue tools treat their entries as people.",
        )}
      </p>
      <ol className="arrange" aria-label={t("Categories")}>
        {list.map((c, i) => {
          const name = categoryName(c.title),
            n = used(c.title),
            cast = isCharacter({ category: c.title });
          return (
            <li key={c.title}>
              <div className="arrange-row">
                <input
                  aria-label={t("Name of {name}", { name })}
                  defaultValue={name}
                  maxLength={60}
                  disabled={viewer}
                  onBlur={(e) => void rename(c.title, e.target)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Escape") e.currentTarget.value = name;
                    if (e.key === "Enter" || e.key === "Escape") {
                      e.preventDefault();
                      e.currentTarget.blur();
                    }
                  }}
                />
                <small
                  className="arrange-count"
                  title={plural(n, { one: "{n} entry", other: "{n} entries" })}
                >
                  <T
                    text={{
                      one: "{n}<1> entry</1>",
                      other: "{n}<1> entries</1>",
                    }}
                    n={n}
                    parts={{ 1: <span className="sr-only" /> }}
                  />
                </small>
                <button
                  className="icon"
                  title={t("{name} holds characters", { name })}
                  aria-label={t("{name} holds characters", { name })}
                  aria-pressed={cast}
                  disabled={viewer}
                  onClick={() =>
                    s.update((x) => markCharacters(x, c.title, !cast))
                  }
                >
                  <UserRound />
                </button>
                <Reorder
                  name={name}
                  index={i}
                  count={list.length}
                  disabled={viewer}
                  move={(by) => s.update((x) => moveCategory(x, c.title, by))}
                />
                <button
                  className="icon danger"
                  title={t("Delete {name}", { name })}
                  aria-label={t("Delete {name}", { name })}
                  aria-expanded={n ? removing === c.title : undefined}
                  disabled={viewer || (n > 0 && list.length < 2)}
                  onClick={() => {
                    if (!n) return drop(c.title);
                    aim(list.find((x) => x !== c)!.title);
                    remove(removing === c.title ? "" : c.title);
                  }}
                >
                  <Trash2 />
                </button>
              </div>
              {removing === c.title && n > 0 && (
                <div className="arrange-form flow">
                  <label className="inline-label">
                    {plural(n, {
                      one: "Move {n} entry to",
                      other: "Move {n} entries to",
                    })}
                    <select
                      autoFocus
                      value={target}
                      onChange={(e) => aim(e.target.value)}
                    >
                      {list
                        .filter((x) => x !== c)
                        .map((x) => (
                          <option key={x.title} value={x.title}>
                            {categoryName(x.title)}
                          </option>
                        ))}
                    </select>
                  </label>
                  <div className="grow" />
                  <button onClick={() => remove("")}>{t("Cancel")}</button>
                  <button
                    className="danger"
                    onClick={() => drop(c.title, target)}
                  >
                    {t("Move and delete")}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <form
        className="flow"
        onSubmit={(e) => {
          e.preventDefault();
          const title = name.trim();
          if (!title || taken || viewer) return;
          s.update((x) => addCategory(x, title));
          setName("");
        }}
      >
        <input
          className="grow"
          aria-label={t("New category")}
          placeholder={t("New category, for example Magic or Timeline")}
          maxLength={60}
          value={name}
          disabled={viewer}
          onChange={(e) => setName(e.target.value)}
        />
        <button disabled={viewer || !name.trim() || taken}>
          <Plus /> {t("Add category")}
        </button>
      </form>
      {taken && (
        <small role="status">{t("That category is already listed.")}</small>
      )}
    </section>
  );
}
