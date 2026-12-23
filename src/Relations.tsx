import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { Hierarchy } from "./Hierarchy";
import { groups, groupOf, groupColor, allLinks, type Group } from "./links";
import type { Studio } from "./store";
import { AddLink, EntryOptions, LinkList } from "./LinkList";
import { FamilyTree } from "./FamilyTree";
import { Graph } from "./LinkGraph";
import { RelationshipHistory } from "./LinkHistory";

/** All of one entry's relationships, used in the Codex entry editor. */
export function EntryRelations({ s, entry }: { s: Studio; entry: string }) {
  const links = useMemo(
    () => allLinks(s.p).filter((l) => l.source === entry || l.target === entry),
    [s.p, entry],
  );
  return (
    <div className="stack">
      <LinkList s={s} links={links} focus={entry} />
      <RelationshipHistory s={s} entry={entry} />
      <AddLink s={s} fixed={entry} />
    </div>
  );
}

/** World › Relationships: one place for every kind of link. */
export function Relationships({ s }: { s: Studio }) {
  const p = s.p;
  const all = useMemo(() => allLinks(p), [p]);
  const [filter, setFilter] = useState<Group | "All">("All");
  const mode = s.view("Relationships", "Graph");
  const setMode = (m: string) => s.setView("Relationships", m);
  const [depth, setDepth] = useState<1 | 2>(1);
  const busiest = useMemo(() => {
    const count = new Map<string, number>();
    for (const l of all)
      for (const k of [l.source, l.target])
        count.set(k, (count.get(k) || 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  }, [all]);
  const [chosen, setCenter] = useState("");
  const center =
    (p.entries.some((e) => e.id === chosen) && chosen) ||
    busiest ||
    p.entries[0]?.id ||
    "";
  const links =
    filter === "All" ? all : all.filter((l) => groupOf(l.kind) === filter);
  const counts = Object.fromEntries(
    (Object.keys(groups) as Group[]).map((g) => [
      g,
      all.filter((l) => groupOf(l.kind) === g).length,
    ]),
  );
  if (!p.entries.length)
    return (
      <div className="empty-state">
        <h2>Relationships start in the Codex</h2>
        <p>
          Add characters, places and factions to the Codex, then connect them
          here: family, allegiances, rivalries and where things are.
        </p>
        <button
          className="secondary"
          onClick={() => {
            s.jump("Codex");
            s.setEntry("new");
          }}
        >
          <Plus /> New Codex entry
        </button>
      </div>
    );
  return (
    <section className="relationships stack">
      <h2 className="sr-only">Relationships</h2>
      <RelationshipHistory s={s} />
      <div className="rel-toolbar">
        <div className="chips" role="group" aria-label="Relationship view">
          {["Graph", "Family tree", "Hierarchy", "List"].map((m) => (
            <button
              key={m}
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
            >
              {m}
            </button>
          ))}
        </div>
        {(mode === "Graph" || mode === "List") && (
          <div className="chips" role="group" aria-label="Show relationships">
            {(["All", ...Object.keys(groups)] as (Group | "All")[]).map((g) => (
              <button
                key={g}
                aria-pressed={filter === g}
                onClick={() => setFilter(g)}
              >
                {g !== "All" && (
                  <i
                    className="swatch"
                    style={{ background: groupColor[g as Group] }}
                  />
                )}
                {g}
                {g !== "All" && <small> {counts[g]}</small>}
              </button>
            ))}
          </div>
        )}
      </div>
      {mode === "Graph" && (
        <>
          <div className="flow">
            <label className="inline-label">
              Centre on
              <select
                value={center}
                onChange={(e) => setCenter(e.target.value)}
              >
                <EntryOptions p={p} />
              </select>
            </label>
            <label className="inline-check">
              <input
                type="checkbox"
                checked={depth === 2}
                onChange={(e) => setDepth(e.target.checked ? 2 : 1)}
              />
              Show their relationships too
            </label>
          </div>
          <Graph
            s={s}
            links={links}
            center={center}
            setCenter={setCenter}
            depth={depth}
          />
        </>
      )}
      {mode === "Family tree" && (
        <FamilyTree s={s} links={all} pick={(k) => s.showEntry(k)} />
      )}
      {mode === "Hierarchy" && <Hierarchy s={s} />}
      {mode === "List" && <LinkList s={s} links={links} />}
      {mode !== "Hierarchy" && s.user.role !== "viewer" && (
        <div className="panel">
          <h3>Add a relationship</h3>
          <AddLink
            s={s}
            defaultSource={mode === "Graph" ? center : undefined}
            defaultKind={
              mode === "Family tree"
                ? "Parent"
                : filter === "Factions"
                  ? "Member"
                  : filter === "Places"
                    ? "Part of"
                    : filter === "Family"
                      ? "Parent"
                      : "Relationship"
            }
            key={mode + center}
          />
        </div>
      )}
    </section>
  );
}
