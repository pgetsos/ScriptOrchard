import { Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { changeWords, readWords, wordKey } from "../shared/dictionary";
import { languages, readLanguages, type Language } from "../shared/languages";
import { composing } from "./keys";
import { marksFindings } from "./proofMarks";
import type { Studio } from "./store";
import { Group, notify } from "./ui";
import { plural, t } from "./i18n";

function WordList({
  title,
  label,
  hint,
  words,
  disabled,
  change,
}: {
  title: string;
  /** What the field for new words is called. */
  label: string;
  hint: string;
  words: string[];
  disabled?: boolean;
  change: (add: string[], remove: string[]) => unknown;
}) {
  const [text, write] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const has = (w: string) => words.some((x) => wordKey(x) === wordKey(w));
  function add() {
    const list = readWords(text);
    const fresh = list.filter((w) => !has(w));
    if (!list.length) return;
    if (fresh.length) void change(fresh, []);
    else
      notify(
        list.length === 1
          ? t("“{word}” is already in this dictionary.", { word: list[0] })
          : t("Those words are already in this dictionary."),
      );
    write("");
  }
  function rename(from: string, input: HTMLInputElement) {
    const to = readWords(input.value);
    if (!to.length || (to.length === 1 && to[0] === from)) {
      input.value = from;
      return;
    }
    void change(to, [from]);
  }
  return (
    <Group
      title={title}
      hint={hint}
      action={
        <small>
          {plural(words.length, { one: "{n} word", other: "{n} words" })}
        </small>
      }
    >
      {!disabled && (
        <form
          className="word-add"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            ref={field}
            aria-label={label}
            placeholder={t("Add a word, or paste several")}
            maxLength={20000}
            spellCheck={false}
            value={text}
            onChange={(e) => write(e.target.value)}
          />
          <button disabled={!readWords(text).length}>
            <Plus />
            {t("Add")}
          </button>
        </form>
      )}
      {!!words.length && (
        <ul className="word-list" aria-label={title}>
          {words.map((w) => (
            <li key={w}>
              <input
                aria-label={t("Edit {name}", { name: w })}
                defaultValue={w}
                size={Math.max(3, w.length)}
                maxLength={60}
                spellCheck={false}
                disabled={disabled}
                onBlur={(e) => rename(w, e.target)}
                onKeyDown={(e) => {
                  if (composing(e)) return;
                  if (e.key === "Escape") e.currentTarget.value = w;
                  if (e.key === "Enter" || e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.blur();
                  }
                }}
              />
              {!disabled && (
                <button
                  className="icon"
                  title={t("Remove {name}", { name: w })}
                  aria-label={t("Remove {name}", { name: w })}
                  onClick={() => {
                    field.current?.focus();
                    void change([], [w]);
                  }}
                >
                  <X />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Group>
  );
}

// i18n: name
const automatic = { code: "", name: "Automatic" } as const;

/** Which languages a project is checked in. */
function Languages({ s }: { s: Studio }) {
  const chosen = readLanguages(s.p.proofLanguages);
  function choose(list: Language[]) {
    s.update((copy) => {
      if (list.length) copy.proofLanguages = readLanguages(list);
      else delete copy.proofLanguages;
    });
  }
  return (
    <Group
      title={t("Languages")}
      hint={t(
        "Automatic recognises the languages of each scene. Choose them yourself if it guesses wrong. Saved with this project.",
      )}
    >
      <div
        className="chips"
        role="group"
        aria-label={t("Proofreading languages")}
      >
        {[automatic, ...languages].map(({ code, name }) => (
          <button
            key={code}
            disabled={s.user.role === "viewer"}
            aria-pressed={code ? chosen.includes(code) : !chosen.length}
            onClick={() =>
              choose(
                !code
                  ? []
                  : chosen.includes(code)
                    ? chosen.filter((x) => x !== code)
                    : [...chosen, code],
              )
            }
          >
            {t(name)}
          </button>
        ))}
      </div>
    </Group>
  );
}

/** Languages, and words that proofreading accepts here or everywhere. */
export function Dictionaries({ s }: { s: Studio }) {
  const viewer = s.user.role === "viewer";
  return (
    <div className="stack dictionaries">
      <Languages s={s} />
      <WordList
        title={t("Project dictionary")}
        label={t("Add words to the project dictionary")}
        hint={t(
          "Words accepted in “{project}”, shared with everyone who writes in it. Codex names and aliases are accepted already.",
          { project: s.p.title || t("Untitled project") },
        )}
        words={s.p.dictionary ?? []}
        disabled={viewer}
        change={(add, remove) => {
          const change = (x: Studio["p"]) => {
            x.dictionary = changeWords(x.dictionary ?? [], { add, remove });
          };
          if (add.length) s.update(change);
          else s.undoable(t("Removed “{name}”", { name: remove[0] }), change);
        }}
      />
      <WordList
        title={t("General dictionary")}
        label={t("Add words to the general dictionary")}
        hint={t("Words accepted in all your projects.")}
        words={s.dictionary}
        change={(add, remove) =>
          s
            .saveWords({ add, remove })
            .then(() => {
              if (!add.length)
                notify(t("Removed “{name}”", { name: remove[0] }), {
                  undo: () => void s.saveWords({ add: remove }).catch(() => {}),
                });
            })
            .catch(() => {})
        }
      />
    </div>
  );
}

/** Proofreading choices in Settings. */
export function ProofSettings({ s }: { s: Studio }) {
  const [on, set] = useState(marksFindings);
  return (
    <div className="settings-groups" data-setting="dictionary">
      {s.user.role !== "viewer" && (
        <Group
          title={t("Proofreading")}
          hint={t(
            "Checks spelling and common slips. Right-click a marked word to correct it, or press F7 to review the whole scene.",
          )}
        >
          <label>
            <input
              type="checkbox"
              checked={on}
              onChange={(e) => {
                set(e.target.checked);
                localStorage.setItem("proof", e.target.checked ? "on" : "off");
              }}
            />
            {t("Mark mistakes while I write")}
          </label>
        </Group>
      )}
      <Dictionaries s={s} />
    </div>
  );
}
