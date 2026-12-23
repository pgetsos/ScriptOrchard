import { useEffect, useState } from "react";
import { ArrowLeftRight, Plus, Trash2 } from "lucide-react";
import type { Project } from "../shared/model";
import { categoryOrder, characterTest } from "../shared/categories";
import { ownText } from "./direction";
import {
  groups,
  phrase,
  groupOf,
  groupColor,
  allLinks,
  addLink,
  removeLink,
  setNote,
  wouldLoop,
  type Link,
  title,
} from "./links";
import type { Studio } from "./store";

/** Entry options grouped by category, characters first. */
export function EntryOptions({ p, exclude }: { p: Project; exclude?: string }) {
  const { entries } = p;
  const isCharacter = characterTest(p),
    order = categoryOrder(p);
  const rank = (category: string) => Number(!isCharacter({ category }));
  const cats = [...new Set(entries.map((e) => e.category || "Other"))].sort(
    (a, b) => rank(a) - rank(b) || order(a, b),
  );
  return (
    <>
      {cats.map((c) => (
        <optgroup key={c} label={c}>
          {entries
            .filter((e) => (e.category || "Other") === c && e.id !== exclude)
            .sort((a, b) => a.title.localeCompare(b.title))
            .map((e) => (
              <option key={e.id} value={e.id}>
                {e.title || "Untitled entry"}
              </option>
            ))}
        </optgroup>
      ))}
    </>
  );
}
function KindOptions() {
  return (
    <>
      {Object.entries(groups).map(([g, kinds]) => (
        <optgroup key={g} label={g}>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {k === "Relationship" ? "is related to (describe)" : phrase(k)}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

/** "[A] is a parent of [B]" form. With `fixed`, A is the given entry. */
export function AddLink({
  s,
  fixed,
  defaultSource,
  defaultKind = "Relationship",
}: {
  s: Studio;
  fixed?: string;
  defaultSource?: string;
  defaultKind?: string;
}) {
  const p = s.p;
  const [source, setSource] = useState(fixed || defaultSource || "");
  const [target, setTarget] = useState("");
  const [kind, setKind] = useState(defaultKind);
  const [note, setNoteText] = useState("");
  const [flip, setFlip] = useState(false);
  useEffect(() => {
    if (fixed) setSource(fixed);
  }, [fixed]);
  useEffect(() => setKind(defaultKind), [defaultKind]);
  const a = fixed ? (flip ? target : fixed) : source,
    b = fixed ? (flip ? fixed : target) : target;
  const loop = kind === "Part of" && !!a && !!b && wouldLoop(p, a, b);
  const duplicate =
    kind !== "Relationship" &&
    allLinks(p).some(
      (l) => l.source === a && l.target === b && l.kind === kind,
    );
  const valid = !!a && !!b && a !== b && !loop && !duplicate;
  const viewer = s.user.role === "viewer";
  if (p.entries.length < 2)
    return (
      <p className="empty-state">
        Add at least two Codex entries to connect them.
      </p>
    );
  const pick = (value: string, set: (v: string) => void, label: string) =>
    fixed && value === fixed ? (
      <strong className="link-fixed">{title(p, fixed)}</strong>
    ) : (
      <select
        aria-label={label}
        value={value}
        onChange={(e) => set(e.target.value)}
      >
        <option value="">Choose an entry…</option>
        <EntryOptions p={p} exclude={fixed} />
      </select>
    );
  return (
    <form
      className="add-link"
      aria-label="Add a relationship"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        s.update((copy) => addLink(copy, { source: a, target: b, kind, note }));
        setTarget("");
        setNoteText("");
      }}
    >
      <div className="link-sentence">
        {fixed
          ? flip
            ? pick(target, setTarget, "First entry")
            : pick(fixed, () => {}, "First entry")
          : pick(source, setSource, "First entry")}
        <select
          aria-label="Relationship kind"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <KindOptions />
        </select>
        {fixed
          ? flip
            ? pick(fixed, () => {}, "Second entry")
            : pick(target, setTarget, "Second entry")
          : pick(target, setTarget, "Second entry")}
        {fixed && (
          <button
            type="button"
            className="icon"
            title="Swap direction"
            aria-label="Swap direction"
            onClick={() => setFlip(!flip)}
          >
            <ArrowLeftRight />
          </button>
        )}
      </div>
      {kind !== "Part of" && (
        <input
          aria-label={
            kind === "Relationship"
              ? "How are they related?"
              : "Context or stakes"
          }
          placeholder={
            kind === "Relationship"
              ? "How are they related? e.g. mentor of, owes her life to"
              : "Context or stakes (optional)"
          }
          value={note}
          onChange={(e) => setNoteText(e.target.value)}
        />
      )}
      {duplicate && (
        <small role="status">That relationship already exists.</small>
      )}
      {loop && (
        <small role="alert">
          That would place an entry inside itself. Choose a different parent.
        </small>
      )}
      <button className="secondary" disabled={!valid || viewer}>
        <Plus /> Add relationship
      </button>
    </form>
  );
}

/** Readable list of links with editable notes and Undo-able removal. */
export function LinkList({
  s,
  links,
  focus,
}: {
  s: Studio;
  links: Link[];
  focus?: string;
}) {
  const p = s.p;
  if (!links.length)
    return <p className="empty-state">No relationships here yet.</p>;
  const name = (key: string) =>
    focus === key ? (
      <strong>{title(p, key)}</strong>
    ) : (
      <button className="link-entry" onClick={() => s.showEntry(key)}>
        {title(p, key)}
      </button>
    );
  return (
    <ul className="link-list">
      {links.map((l) => (
        <li key={l.key} style={{ borderColor: groupColor[groupOf(l.kind)] }}>
          <span className="link-text">
            {name(l.source)}{" "}
            <span className="link-kind">
              {l.store === "relation" && l.note ? l.note : phrase(l.kind)}
            </span>{" "}
            {name(l.target)}
          </span>
          {l.store !== "parent" && (
            <input
              aria-label="Relationship note"
              placeholder={
                l.store === "relation"
                  ? "How are they related?"
                  : "Context or stakes"
              }
              {...ownText(s.p)}
              value={l.note}
              disabled={s.user.role === "viewer"}
              onChange={(e) =>
                s.update((copy) => setNote(copy, l, e.target.value))
              }
            />
          )}
          <button
            className="icon danger"
            aria-label={
              "Remove relationship: " +
              title(p, l.source) +
              " " +
              phrase(l.kind) +
              " " +
              title(p, l.target)
            }
            title="Remove relationship"
            disabled={s.user.role === "viewer"}
            onClick={() =>
              s.undoable("Relationship removed", (copy) => removeLink(copy, l))
            }
          >
            <Trash2 />
          </button>
        </li>
      ))}
    </ul>
  );
}
