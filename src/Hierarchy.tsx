import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import type { Entry } from "../shared/model";
import { categoryName } from "./categoryNames";
import { nesting } from "./links";
import type { Studio } from "./store";
import { notify } from "./ui";
import { Virtual } from "./Virtual";
import { t } from "./i18n";

/** Longer lists get a search field, and menus that fill when they open. */
const short = 60;

function PlaceMenu({
  entry,
  places,
  within,
  all,
  disabled,
  choose,
}: {
  entry: Entry;
  places: Entry[];
  within: (key: string) => Set<string>;
  /** Whether to list every place before anyone opens the menu. */
  all: boolean;
  disabled: boolean;
  choose: (parent: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const parent = places.some((x) => x.id === entry.parent) && entry.parent;
  const inside = all || open ? within(entry.id) : undefined;
  const options = places.filter((x) =>
    inside ? !inside.has(x.id) : x.id === parent,
  );
  const fill = () => setOpen(true);
  return (
    <select
      aria-label={t("Place {name} inside", { name: entry.title })}
      value={parent || ""}
      disabled={disabled}
      onPointerDown={fill}
      onFocus={fill}
      onBlur={() => setOpen(false)}
      onChange={(e) => choose(e.target.value)}
    >
      <option value="">{t("Top level")}</option>
      {options.map((x) => (
        <option key={x.id} value={x.id}>
          {t("Inside {name}", { name: x.title || t("Untitled entry") })}
        </option>
      ))}
    </select>
  );
}

/** Places and factions inside each other. */
export function Hierarchy({ s }: { s: Studio }) {
  const { entries } = s.p;
  const { places, rows, within } = useMemo(() => nesting(entries), [entries]);
  const [drag, setDrag] = useState("");
  const [query, search] = useState("");
  // What is being dragged can't go inside itself.
  const refused = useMemo(
    () => (drag ? within(drag) : undefined),
    [drag, within],
  );
  const viewer = s.user.role === "viewer";
  const long = rows.length > short;
  const needle = long ? query.trim().toLowerCase() : "";
  const shown = needle
    ? rows.filter(({ entry }) =>
        [entry.title, ...entry.aliases].some((x) =>
          x.toLowerCase().includes(needle),
        ),
      )
    : rows;
  function nest(child: string, parent: string) {
    const moved = entries.find((x) => x.id === child),
      inside = entries.find((x) => x.id === parent);
    if (!moved || child === parent || (moved.parent || "") === parent) return;
    const name = moved.title || t("Untitled entry"),
      place = inside && (inside.title || t("Untitled entry"));
    if (place && within(child).has(parent))
      return notify(
        t("“{place}” is inside “{name}”, so it can’t hold it.", {
          place,
          name,
        }),
      );
    const message = place
      ? t("Moved “{name}” inside “{place}”", { name, place })
      : t("Moved “{name}” to the top level", { name });
    s.undoable(message, (copy) => {
      const e = copy.entries.find((x) => x.id === child);
      if (!e) return;
      if (parent) e.parent = parent;
      else delete e.parent;
    });
  }
  if (!rows.length)
    return (
      <div className="empty-state">
        <h3>{t("No places or factions yet")}</h3>
        <p>
          {t(
            "Entries in categories such as Locations or Factions appear here so you can nest them: a tavern inside a town, a town inside a realm.",
          )}
        </p>
        {!viewer && (
          <button
            className="secondary"
            onClick={() => {
              s.jump("Codex");
              s.setEntry("new");
            }}
          >
            <Plus /> {t("New entry")}
          </button>
        )}
      </div>
    );
  return (
    <div className="hierarchy">
      {!viewer && (
        <p className="hint-text">
          {t(
            "Drag a place or faction onto another to put it inside, or use its “Top level / Inside…” menu. Drop here to move it back to the top level.",
          )}
        </p>
      )}
      {long && (
        <div className="flow">
          <input
            type="search"
            aria-label={t("Search places and factions")}
            placeholder={t("Search places and factions")}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <small role="status">
            {t("{shown} of {all}", { shown: shown.length, all: rows.length })}
          </small>
        </div>
      )}
      <div
        className="hier-root"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          nest(e.dataTransfer.getData("text/plain"), "");
          setDrag("");
        }}
      >
        {!shown.length && <p>{t("No matches")}</p>}
        <Virtual
          items={shown}
          itemKey={(row) => row.entry.id}
          whole={short}
          estimate={36}
          label={t("Places and factions")}
        >
          {({ entry: e, depth }) => (
            <div className="hier-line">
              {!needle &&
                Array.from({ length: depth }, (_, i) => <i key={i} />)}
              <div
                className="hier-row"
                draggable={!viewer}
                data-over={drag && !refused?.has(e.id) ? "" : undefined}
                onDragStart={(ev) => {
                  ev.dataTransfer.setData("text/plain", e.id);
                  // The focused row stays while the list scrolls under it.
                  ev.currentTarget.querySelector("button")?.focus();
                  setDrag(e.id);
                }}
                onDragEnd={() => setDrag("")}
                onDragOver={(ev) => ev.preventDefault()}
                onDrop={(ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  nest(ev.dataTransfer.getData("text/plain"), e.id);
                  setDrag("");
                }}
              >
                <button onClick={() => s.showEntry(e.id)}>
                  {e.title || t("Untitled entry")}
                </button>
                <small>{categoryName(e.category)}</small>
                <PlaceMenu
                  entry={e}
                  places={places}
                  within={within}
                  all={!long}
                  disabled={viewer}
                  choose={(parent) => nest(e.id, parent)}
                />
              </div>
            </div>
          )}
        </Virtual>
      </div>
    </div>
  );
}
