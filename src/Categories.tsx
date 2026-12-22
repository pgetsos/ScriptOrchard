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

const newOption = "\n";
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
      Category
      {adding ? (
        <input
          autoFocus
          maxLength={60}
          placeholder="New category name"
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name) change(name);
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
          aria-label="Category"
          value={value}
          disabled={disabled}
          onChange={(e) =>
            e.target.value === newOption ? add(true) : change(e.target.value)
          }
        >
          {names.map((c) => (
            <option key={c} value={c}>
              {c.trim() || "No category"}
            </option>
          ))}
          <option value={newOption}>New category…</option>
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
  const list = categoriesOf(p);
  const isCharacter = characterTest(p);
  const taken = list.some((c) => c.title === name.trim());
  const used = (c: string) => p.entries.filter((e) => e.category === c).length;
  const entries = (n: number) => n + (n === 1 ? " entry" : " entries");
  async function rename(from: string, input: HTMLInputElement) {
    const to = input.value.trim();
    if (to === from) return;
    if (
      !to ||
      (list.some((c) => c.title === to) &&
        !(await ask({
          title: "Merge “" + from + "” into “" + to + "”?",
          body:
            "A category with that name exists. " +
            entries(used(from)) +
            " will move to it.",
          confirm: "Merge",
        })))
    ) {
      input.value = from;
      return;
    }
    s.undoable("Renamed “" + from + "” to “" + to + "”", (x) =>
      renameCategory(x, from, to),
    );
  }
  function drop(title: string, to?: string) {
    remove("");
    s.undoable("Deleted “" + title + "”", (x) => removeCategory(x, title, to));
  }
  return (
    <section className="stack categories">
      <h2>Categories</h2>
      <p className="hint-text">
        Categories group the entries of this project. Renaming one updates every
        entry in it. The person button marks categories that hold characters, so
        the assistant and dialogue tools treat their entries as people.
      </p>
      <ol className="arrange" aria-label="Categories">
        {list.map((c, i) => {
          const n = used(c.title),
            cast = isCharacter({ category: c.title });
          return (
            <li key={c.title}>
              <div className="arrange-row">
                <input
                  aria-label={"Name of " + c.title}
                  defaultValue={c.title}
                  maxLength={60}
                  disabled={viewer}
                  onBlur={(e) => void rename(c.title, e.target)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Escape") e.currentTarget.value = c.title;
                    if (e.key === "Enter" || e.key === "Escape") {
                      e.preventDefault();
                      e.currentTarget.blur();
                    }
                  }}
                />
                <small className="arrange-count" title={entries(n)}>
                  {n}
                  <span className="sr-only">
                    {n === 1 ? " entry" : " entries"}
                  </span>
                </small>
                <button
                  className="icon"
                  title={c.title + " holds characters"}
                  aria-label={c.title + " holds characters"}
                  aria-pressed={cast}
                  disabled={viewer}
                  onClick={() =>
                    s.update((x) => markCharacters(x, c.title, !cast))
                  }
                >
                  <UserRound />
                </button>
                <Reorder
                  name={c.title}
                  index={i}
                  count={list.length}
                  disabled={viewer}
                  move={(by) => s.update((x) => moveCategory(x, c.title, by))}
                />
                <button
                  className="icon danger"
                  title={"Delete " + c.title}
                  aria-label={"Delete " + c.title}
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
                    Move {entries(n)} to
                    <select
                      autoFocus
                      value={target}
                      onChange={(e) => aim(e.target.value)}
                    >
                      {list
                        .filter((x) => x !== c)
                        .map((x) => (
                          <option key={x.title}>{x.title}</option>
                        ))}
                    </select>
                  </label>
                  <div className="grow" />
                  <button onClick={() => remove("")}>Cancel</button>
                  <button
                    className="danger"
                    onClick={() => drop(c.title, target)}
                  >
                    Move and delete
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
          aria-label="New category"
          placeholder="New category, for example Magic or Timeline"
          maxLength={60}
          value={name}
          disabled={viewer}
          onChange={(e) => setName(e.target.value)}
        />
        <button disabled={viewer || !name.trim() || taken}>
          <Plus /> Add category
        </button>
      </form>
      {taken && <small role="status">That category is already listed.</small>}
    </section>
  );
}
