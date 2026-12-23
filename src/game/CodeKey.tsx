import { useEffect, useRef, useState } from "react";
import { id, type Game } from "../../shared/model";
import { keyProblem, suggestKey } from "../../shared/game";
import type { Edit } from "./edit";
import { t } from "../i18n";
/**
 * An optional stable name for game code, e.g. values["trust"] instead of a
 * generated ID. Only valid, unique keys are saved.
 */
export function CodeKey({
  list,
  item,
  label,
  prefix,
  save,
}: {
  list: { id: string; key?: string }[];
  item: { id: string; key?: string; title: string };
  label: string;
  prefix: string;
  save: (key?: string) => void;
}) {
  const [draft, setDraft] = useState(item.key ?? "");
  useEffect(() => setDraft(item.key ?? ""), [item.key]);
  const problem = keyProblem(list, item.id, draft, t);
  const suggestion = item.key
    ? ""
    : suggestKey(item.title, list, item.id, prefix);
  // not translated: code
  const example = prefix + "_name";
  const help = "key-help-" + item.id;
  return (
    <div className="code-key flow">
      <label>
        {label}
        <input
          value={draft}
          spellCheck={false}
          autoComplete="off"
          placeholder={suggestion || t("e.g. {name}", { name: example })}
          aria-invalid={!!problem || undefined}
          aria-describedby={help}
          onChange={(e) => {
            const next = e.target.value;
            setDraft(next);
            if (!keyProblem(list, item.id, next)) save(next || undefined);
          }}
        />
      </label>
      {suggestion && !draft && (
        <button onClick={() => save(suggestion)}>
          {t("Use “{name}”", { name: suggestion })}
        </button>
      )}
      <small id={help} className={problem ? "rule-missing" : undefined}>
        {problem
          ? problem + " " + t("Not saved yet.")
          : t(
              "Optional. Game code can use this name instead of the ID. Keep it stable once your game uses it.",
            )}
      </small>
    </div>
  );
}
/** Adds variables and quests, and keeps their code keys in step with titles. */
export function useCodeKeys(edit: Edit) {
  // A variable or quest created during this visit takes its code key from
  // its title until the writer edits the key. Renaming later never changes
  // a key that game code may already use.
  const fresh = useRef(new Set<string>());
  function retitle(
    list: { id: string; key?: string }[],
    item: { id: string; key?: string; title: string },
    title: string,
    prefix: string,
  ) {
    item.title = title;
    if (!fresh.current.has(item.id)) return;
    const key = suggestKey(title, list, item.id, prefix);
    if (key) item.key = key;
    else delete item.key;
  }
  function setKey(item: { id: string; key?: string }, key?: string) {
    fresh.current.delete(item.id);
    if (key) item.key = key;
    else delete item.key;
  }
  function newVariable() {
    const key = id();
    fresh.current.add(key);
    edit((g) =>
      g.variables.push({
        id: key,
        title: "",
        kind: "Number",
        initial: 0,
        character: "",
      }),
    );
  }
  function newQuest() {
    const key = id();
    fresh.current.add(key);
    edit((g) =>
      g.quests.push({
        id: key,
        title: "",
        objectives: "",
        requirements: "",
        rewards: "",
        dependencies: [],
        conditions: [],
        effects: [],
      }),
    );
  }
  return { retitle, setKey, newVariable, newQuest };
}
export type CodeKeys = ReturnType<typeof useCodeKeys>;
