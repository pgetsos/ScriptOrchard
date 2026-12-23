import { useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  id as newId,
  type Entry,
  type Line,
  type Project,
} from "../../shared/model";
import { characterCategory, characterTest } from "../../shared/categories";
import { mediaSrc } from "../media";
import type { Studio } from "../store";
import { notify } from "../ui";
import { t } from "../i18n";
/**
 * The Codex entry a speaker name refers to, characters first. Typing links
 * only an exact title so the field never rewrites text mid-word; leaving the
 * field also accepts aliases and any letter case.
 */
function castMember(p: Project, name: string, loose: boolean) {
  const key = loose ? name.trim().toLowerCase() : name;
  if (!key.trim()) return;
  const same = (x: string) =>
    loose ? x.trim().toLowerCase() === key : x === key;
  const hits = p.entries.filter((e) =>
    (loose ? [e.title, ...e.aliases] : [e.title]).some(same),
  );
  return hits.find(characterTest(p)) || hits[0];
}
/**
 * Speaker combobox: type any name or pick a Codex character. A name that
 * matches a Codex entry links line.character to it.
 */
export function Speaker({
  s,
  line,
  patch,
  id,
  label,
  hideLabel,
  offerCodex,
  next,
  tabToNext,
}: {
  s: Studio;
  line: Line;
  patch: (fields: Partial<Line>) => void;
  /** The input's id; focus code targets it. */
  id: string;
  label: string;
  /** Use label as the input's accessible name instead of a visible label. */
  hideLabel?: boolean;
  /** Offer to add an unknown speaker to the Codex as a character. */
  offerCodex?: boolean;
  /** The id of the line's text field. Enter moves there. */
  next?: string;
  /** Tab also moves to the text field, e.g. between turns. */
  tabToNext?: boolean;
}) {
  // index is -1 until the writer arrows to a suggestion. Only an actively
  // highlighted suggestion replaces the typed name.
  const [show, set] = useState(false),
    [query, search] = useState(""),
    [index, select] = useState(-1);
  const list = id + "-cast",
    option = (i: number) => id + "-cast-" + i;
  const isCharacter = characterTest(s.p);
  const options = s.p.entries
    .filter(
      (e) =>
        isCharacter(e) &&
        e.title.trim() &&
        [e.title, ...e.aliases].some((x) =>
          x.toLowerCase().includes(query.trim().toLowerCase()),
        ),
    )
    .sort((a, b) => a.title.localeCompare(b.title));
  const name = line.speaker.trim();
  const unknown =
    !!offerCodex &&
    s.user.role !== "viewer" &&
    !!name &&
    // The field is empty for narration. Some people write the word.
    !["narration", t("Narration").toLowerCase()].includes(name.toLowerCase()) &&
    !castMember(s.p, name, true);
  // Moving focus right after choosing blurs the field before it re-renders.
  // Don't let settle() relink the name that was typed before the choice.
  const chosen = useRef(false);
  function choose(i: number) {
    if (options[i]) {
      chosen.current = true;
      patch({ speaker: options[i].title, character: options[i].id });
    }
    set(false);
  }
  function proceed() {
    const field = next && document.getElementById(next);
    if (!field) return false;
    set(false);
    field.focus();
    return true;
  }
  function settle() {
    if (chosen.current) {
      chosen.current = false;
      return;
    }
    if (
      s.user.role === "viewer" ||
      (line.character && s.p.entries.some((e) => e.id === line.character))
    )
      return;
    const match = castMember(s.p, line.speaker, true);
    if (match) patch({ speaker: match.title, character: match.id });
  }
  function addToCodex() {
    const entry: Entry = {
      id: newId(),
      title: name,
      category: characterCategory(s.p),
      tags: [],
      aliases: [],
      body: "",
      always: false,
      manual: false,
    };
    s.update((p) => {
      p.entries.push(entry);
      const live = p.game?.lines.find((l) => l.id === line.id);
      if (live) {
        live.speaker = name;
        live.character = entry.id;
      }
    });
    set(false);
    notify(t("Added {name} to Codex", { name }));
  }
  return (
    <div
      className="speaker-field"
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return;
        set(false);
        settle();
      }}
    >
      {!hideLabel && <label htmlFor={id}>{label}</label>}
      <div>
        <input
          id={id}
          aria-label={hideLabel ? label : undefined}
          disabled={s.user.role === "viewer"}
          role="combobox"
          aria-controls={show ? list : undefined}
          aria-expanded={show}
          aria-autocomplete="list"
          aria-activedescendant={
            show && index >= 0 && options[index] ? option(index) : undefined
          }
          autoComplete="off"
          placeholder={hideLabel ? t("Narration") : t("Choose or type a name")}
          value={line.speaker}
          onFocus={() => {
            search("");
            select(-1);
            set(true);
          }}
          onClick={() => set(true)}
          onChange={(e) => {
            chosen.current = false;
            select(-1);
            search(e.target.value);
            patch({
              speaker: e.target.value,
              character: castMember(s.p, e.target.value, false)?.id,
            });
            set(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              set(false);
              e.stopPropagation();
            }
            const picked = show && index >= 0 && !!options[index];
            const plain =
              !e.nativeEvent.isComposing &&
              !e.ctrlKey &&
              !e.metaKey &&
              !e.altKey;
            if (e.key === "Enter" && plain) {
              // Accept the highlighted suggestion, then write the line.
              if (picked) choose(index);
              if (proceed() || picked) e.preventDefault();
            }
            if (e.key === "Tab" && !e.shiftKey && plain) {
              if (picked) choose(index);
              if (tabToNext && proceed()) e.preventDefault();
            }
            if (["ArrowDown", "ArrowUp"].includes(e.key) && options.length) {
              e.preventDefault();
              const n =
                show && index >= 0
                  ? (index +
                      (e.key === "ArrowDown" ? 1 : -1) +
                      options.length) %
                    options.length
                  : e.key === "ArrowDown"
                    ? 0
                    : options.length - 1;
              set(true);
              select(n);
              requestAnimationFrame(() =>
                document
                  .getElementById(option(n))
                  ?.scrollIntoView({ block: "nearest" }),
              );
            }
          }}
        />
        <button
          type="button"
          // Arrow keys open the same list from the field, so Tab skips this.
          tabIndex={-1}
          aria-label={
            hideLabel
              ? t("Choose a Codex character for {field}", {
                  field: label.toLowerCase(),
                })
              : t("Choose from Codex characters")
          }
          onMouseDown={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            // Typing never lands in the speaker from here. With a text field
            // the keystroke moves there; otherwise it is ignored.
            if (e.key.length !== 1 || e.key === " " || e.ctrlKey || e.metaKey)
              return;
            const field = next && document.getElementById(next);
            if (field) field.focus();
            else e.preventDefault();
          }}
          onClick={() => {
            search("");
            select(-1);
            set(!show);
            document.getElementById(id)?.focus();
          }}
        >
          <ChevronDown />
        </button>
        {show && (
          <div
            className="cast-picker"
            id={list}
            role="listbox"
            aria-label={t("Codex characters")}
          >
            {options.map((entry, i) => (
              <button
                type="button"
                role="option"
                tabIndex={-1}
                key={entry.id}
                id={option(i)}
                aria-selected={index === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  // Selecting a turn collapses the previous one, which can
                  // move this field and open its list under the pointer. The
                  // rest of a double-click must not pick the name that lands
                  // there.
                  if (e.detail > 1) return;
                  choose(i);
                }}
              >
                {entry.portrait && (
                  <img
                    alt=""
                    className="thumb"
                    src={mediaSrc(entry.portrait)}
                  />
                )}
                {entry.title}
              </button>
            ))}
            {!options.length && (
              <small>
                {t("No matching characters. You can type any speaker name.")}
              </small>
            )}
          </div>
        )}
      </div>
      {unknown && (
        <button
          type="button"
          className="secondary speaker-add"
          onClick={addToCodex}
        >
          {t("Add “{name}” to Codex", { name })}
        </button>
      )}
    </div>
  );
}
