import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Plus, Trash2 } from "lucide-react";
import { id, type Entry, type Project } from "../shared/model";
import { categoryOrder, characterTest } from "../shared/categories";
import type { Studio } from "./store";
import { ask, sceneLabel } from "./ui";
import "./scenes.css";

/*
 * One relationship model for the whole app. Links are read from, and written
 * back to, the three places projects already store them, so the AI context,
 * exports and shared-universe sync keep working unchanged:
 *   - entry.relations  → free-form "Relationship" links
 *   - project.connections → family and faction links
 *   - entry.parent     → "Part of" (places and factions inside each other)
 */
export const groups = {
  Personal: ["Relationship"],
  Family: ["Parent", "Partner", "Sibling", "Guardian"],
  Factions: [
    "Member",
    "Leader",
    "Alliance",
    "Rivalry",
    "Treaty",
    "Debt",
    "Betrayal",
  ],
  Places: ["Part of"],
} as const;
export type Group = keyof typeof groups;
const phrases: Record<string, string> = {
  Relationship: "is related to",
  Parent: "is a parent of",
  Partner: "is the partner of",
  Sibling: "is a sibling of",
  Guardian: "is the guardian of",
  Member: "is a member of",
  Leader: "leads",
  Alliance: "is allied with",
  Rivalry: "is a rival of",
  Treaty: "has a treaty with",
  Debt: "owes a debt to",
  Betrayal: "betrayed",
  "Part of": "is part of",
};
export const phrase = (kind: string) =>
  phrases[kind] || "is linked to (" + kind + ")";
export function groupOf(kind: string): Group {
  for (const [g, kinds] of Object.entries(groups))
    if ((kinds as readonly string[]).includes(kind)) return g as Group;
  return "Personal";
}
export const groupColor: Record<Group, string> = {
  Personal: "var(--link-line)",
  Family: "var(--series-1)",
  Factions: "var(--series-3)",
  Places: "var(--series-2)",
};

export type Link = {
  key: string;
  id: string;
  source: string;
  target: string;
  kind: string;
  note: string;
  store: "relation" | "connection" | "parent";
};
export function allLinks(p: Project): Link[] {
  const ids = new Set(p.entries.map((e) => e.id));
  const list: Link[] = [];
  for (const e of p.entries) {
    for (const r of e.relations || [])
      if (ids.has(r.other))
        list.push({
          key: "r:" + e.id + ":" + r.id,
          id: r.id,
          source: e.id,
          target: r.other,
          kind: "Relationship",
          note: r.description,
          store: "relation",
        });
    if (e.parent && ids.has(e.parent))
      list.push({
        key: "p:" + e.id,
        id: e.id,
        source: e.id,
        target: e.parent,
        kind: "Part of",
        note: "",
        store: "parent",
      });
  }
  for (const c of p.connections || [])
    if (ids.has(c.source) && ids.has(c.target))
      list.push({
        key: "c:" + c.id,
        id: c.id,
        source: c.source,
        target: c.target,
        kind: c.kind,
        note: c.note,
        store: "connection",
      });
  return list;
}
/** Would making `child` part of `parent` create a loop? */
export function wouldLoop(p: Project, child: string, parent: string) {
  let next: string | undefined = parent;
  const seen = new Set<string>();
  while (next && !seen.has(next)) {
    if (next === child) return true;
    seen.add(next);
    next = p.entries.find((e) => e.id === next)?.parent;
  }
  return false;
}
export function addLink(
  p: Project,
  l: { source: string; target: string; kind: string; note: string },
) {
  const source = p.entries.find((e) => e.id === l.source);
  if (!source || l.source === l.target) return;
  if (l.kind === "Part of") {
    if (!wouldLoop(p, l.source, l.target)) source.parent = l.target;
  } else if (l.kind === "Relationship")
    (source.relations ??= []).push({
      id: id(),
      other: l.target,
      description: l.note,
    });
  else
    (p.connections ??= []).push({
      id: id(),
      source: l.source,
      target: l.target,
      kind: l.kind,
      note: l.note,
    });
}
export function removeLink(p: Project, l: Link) {
  const source = p.entries.find((e) => e.id === l.source);
  if (l.store === "parent" && source) delete source.parent;
  if (l.store === "relation" && source)
    source.relations = source.relations?.filter((r) => r.id !== l.id);
  if (l.store === "connection")
    p.connections = p.connections?.filter((c) => c.id !== l.id);
}
export function setNote(p: Project, l: Link, note: string) {
  if (l.store === "relation") {
    const r = p.entries
      .find((e) => e.id === l.source)
      ?.relations?.find((r) => r.id === l.id);
    if (r) r.description = note;
  }
  if (l.store === "connection") {
    const c = p.connections?.find((c) => c.id === l.id);
    if (c) c.note = note;
  }
}

const title = (p: Project, key: string) =>
  p.entries.find((e) => e.id === key)?.title || "Missing entry";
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

/** Only explicit scene snapshots are history. Never backfill past links
 * using today's graph, especially for a shared entry in a different book. */
function RelationshipHistory({ s, entry }: { s: Studio; entry?: string }) {
  const [key, choose] = useState(s.row.scene.id);
  const [center, focus] = useState(entry || "");
  const scene = s.rows.find((r) => r.scene.id === key) || s.row;
  const snapshots = s.p.relationshipHistory || [];
  const existing = snapshots.find((h) => h.scene === scene.scene.id);
  const viewer = s.user.role === "viewer";
  const points = s.rows.flatMap((row) => {
    const snapshot = snapshots.find((h) => h.scene === row.scene.id);
    if (!snapshot) return [];
    const links = snapshot.links.filter(
      (l) => !entry || l.source === entry || l.target === entry,
    );
    return [{ row, links }];
  });
  const graph =
    existing?.links.filter(
      (l) =>
        s.p.entries.some((e) => e.id === l.source) &&
        s.p.entries.some((e) => e.id === l.target),
    ) || [];
  const focal = s.p.entries.some((e) => e.id === center)
    ? center
    : graph[0]?.source;
  async function save() {
    if (
      existing &&
      !(await ask({
        title: "Replace this snapshot?",
        body: "The current relationship graph will replace the one saved for this scene.",
        confirm: "Replace snapshot",
      }))
    )
      return;
    s.undoable("Relationship snapshot saved", (p) => {
      const list = (p.relationshipHistory ??= []);
      const previous = list.find((h) => h.scene === scene.scene.id);
      if (previous?.id !== existing?.id) return;
      const links = allLinks(p);
      if (previous) previous.links = links;
      else list.push({ id: id(), scene: scene.scene.id, links });
    });
  }
  return (
    <details className="scene-history">
      <summary>Relationship history · {points.length} scenes</summary>
      <div className="stack">
        <small>
          Save a copy of the current graph at a scene. This records every
          relationship in this book. Only saved scenes appear below.
        </small>
        <div className="flow">
          <label>
            Snapshot scene
            <select
              value={scene.scene.id}
              onChange={(e) => choose(e.target.value)}
            >
              {s.rows.map((r) => (
                <option key={r.scene.id} value={r.scene.id}>
                  {sceneLabel(r)}
                </option>
              ))}
            </select>
          </label>
          <button className="secondary" disabled={viewer} onClick={save}>
            {existing ? "Replace snapshot" : "Save snapshot"}
          </button>
          {existing && (
            <button
              className="danger"
              disabled={viewer}
              onClick={() =>
                s.undoable("Snapshot removed", (p) => {
                  p.relationshipHistory = p.relationshipHistory?.filter(
                    (h) => h.id !== existing.id,
                  );
                })
              }
            >
              Remove snapshot
            </button>
          )}
        </div>
        {existing && !entry && focal && (
          <Graph
            s={s}
            links={graph}
            center={focal}
            setCenter={focus}
            depth={2}
          />
        )}
        {!existing && <small>No snapshot at this scene yet.</small>}
        <ol>
          {points.map(({ row, links }, i) => {
            const before = points[i - 1]?.links || [];
            const removed = before.filter(
              (a) =>
                !links.some((b) => a.key === b.key && a.target === b.target),
            );
            return (
              <li key={row.scene.id}>
                <button
                  aria-pressed={scene.scene.id === row.scene.id}
                  onClick={() => {
                    choose(row.scene.id);
                    focus(entry || links[0]?.source || "");
                  }}
                >
                  {sceneLabel(row)}
                </button>
                {!links.length && <small>No recorded connections</small>}
                {[...links, ...removed].map((l) => {
                  const old = before.find(
                    (b) => b.key === l.key && b.target === l.target,
                  );
                  const status = removed.includes(l)
                    ? "Removed"
                    : i === 0
                      ? "Recorded"
                      : !old
                        ? "Added"
                        : old.note !== l.note || old.kind !== l.kind
                          ? "Changed"
                          : "Unchanged";
                  return (
                    <div key={l.key + "-" + l.target}>
                      <small>{status}</small> · {title(s.p, l.source)}{" "}
                      {phrase(l.kind)} {title(s.p, l.target)}
                      {l.note ? " · " + l.note : ""}
                    </div>
                  );
                })}
              </li>
            );
          })}
        </ol>
      </div>
    </details>
  );
}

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

/** Radial graph: the centre, its links, and optionally their links. */
export function Graph({
  s,
  links,
  center,
  setCenter,
  depth,
}: {
  s: Studio;
  links: Link[];
  center: string;
  setCenter: (key: string) => void;
  depth: 1 | 2;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(760);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setWidth(Math.max(320, e.contentRect.width)),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const touching = (key: string) =>
    links.filter((l) => l.source === key || l.target === key);
  const other = (l: Link, key: string) =>
    l.source === key ? l.target : l.source;
  const first = [...new Set(touching(center).map((l) => other(l, center)))];
  const second =
    depth === 2
      ? [
          ...new Set(
            first.flatMap((k) =>
              touching(k)
                .map((l) => other(l, k))
                .filter((x) => x !== center && !first.includes(x)),
            ),
          ),
        ]
      : [];
  const height = Math.round(
    depth === 2
      ? Math.min(680, Math.max(420, width * 0.65))
      : Math.min(520, Math.max(320, width * 0.5)),
  );
  const cx = width / 2,
    cy = height / 2;
  const r1 = Math.min(width, height) * (depth === 2 ? 0.27 : 0.36),
    r2 = Math.min(width, height) * 0.45;
  const pos = new Map<string, { x: number; y: number }>();
  pos.set(center, { x: cx, y: cy });
  first.forEach((k, i) => {
    const a = (i / Math.max(1, first.length)) * Math.PI * 2 - Math.PI / 2;
    pos.set(k, { x: cx + Math.cos(a) * r1 * 1.25, y: cy + Math.sin(a) * r1 });
  });
  second.forEach((k, i) => {
    // Place near the first-ring entry it hangs off.
    const parent = first.find((f) =>
      touching(f).some((l) => other(l, f) === k),
    );
    const base = pos.get(parent!) || { x: cx, y: cy };
    const a0 = Math.atan2(base.y - cy, base.x - cx);
    const siblings = second.filter((x) =>
      touching(parent!).some((l) => other(l, parent!) === x),
    );
    const j = siblings.indexOf(k);
    const a = a0 + (j - (siblings.length - 1) / 2) * 0.32;
    pos.set(k, { x: cx + Math.cos(a) * r2 * 1.25, y: cy + Math.sin(a) * r2 });
    void i;
  });
  // Keep every label inside the box.
  for (const [k, at] of pos)
    pos.set(k, {
      x: Math.min(width - 80, Math.max(80, at.x)),
      y: Math.min(height - 22, Math.max(22, at.y)),
    });
  const shown = new Set(pos.keys());
  const edges = links.filter(
    (l) =>
      shown.has(l.source) &&
      shown.has(l.target) &&
      (l.source === center ||
        l.target === center ||
        (depth === 2 &&
          (first.includes(l.source) || first.includes(l.target)))),
  );
  const p = s.p;
  return (
    <div className="rel-graph" ref={box} style={{ height }}>
      <svg width={width} height={height} aria-hidden="true">
        <defs>
          {Object.entries(groupColor).map(([g, color]) => (
            <marker
              key={g}
              id={"arrow-" + g}
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="3"
              orient="auto"
            >
              <path fill={color} d="M0,0 L7,3 L0,6Z" />
            </marker>
          ))}
        </defs>
        {edges.map((l) => {
          const a = pos.get(l.source)!,
            b = pos.get(l.target)!;
          const g = groupOf(l.kind);
          // Stop the line short of the target label so the arrow shows.
          const dx = b.x - a.x,
            dy = b.y - a.y,
            len = Math.hypot(dx, dy) || 1,
            pad = 34;
          return (
            <line
              key={l.key}
              x1={a.x + (dx / len) * pad}
              y1={a.y + (dy / len) * pad * 0.6}
              x2={b.x - (dx / len) * pad}
              y2={b.y - (dy / len) * pad * 0.6}
              stroke={groupColor[g]}
              strokeWidth={
                l.source === center || l.target === center ? 1.8 : 1.1
              }
              strokeDasharray={g === "Places" ? "5 4" : undefined}
              markerEnd={
                [
                  "Relationship",
                  "Partner",
                  "Sibling",
                  "Alliance",
                  "Rivalry",
                  "Treaty",
                ].includes(l.kind)
                  ? undefined
                  : "url(#arrow-" + g + ")"
              }
            />
          );
        })}
      </svg>
      {edges
        .filter((l) => l.source === center || l.target === center)
        .map((l) => {
          const a = pos.get(l.source)!,
            b = pos.get(l.target)!;
          return (
            <small
              key={"label" + l.key}
              className="edge-label"
              style={{ left: (a.x + b.x) / 2, top: (a.y + b.y) / 2 }}
            >
              {l.store === "relation" && l.note ? l.note : phrase(l.kind)}
            </small>
          );
        })}
      {[...pos].map(([key, at]) => (
        <button
          key={key}
          className={"entity" + (key === center ? " primary" : "")}
          data-ring={key === center ? 0 : first.includes(key) ? 1 : 2}
          style={{ left: at.x, top: at.y }}
          title={key === center ? "Open in Codex" : "Centre the graph here"}
          onClick={() => (key === center ? s.showEntry(key) : setCenter(key))}
        >
          {title(p, key)}
        </button>
      ))}
      {!first.length && (
        <p className="graph-empty">
          {title(p, center)} has no relationships in this filter yet. Use the
          form to add one.
        </p>
      )}
    </div>
  );
}

/** Family tree drawn from Parent/Guardian links, partners side by side. */
export function FamilyTree({
  s,
  links,
  pick,
}: {
  s: Studio;
  links: Link[];
  pick: (key: string) => void;
}) {
  const fam = links.filter((l) => groupOf(l.kind) === "Family");
  const down = (key: string) =>
    fam.filter(
      (l) => l.source === key && (l.kind === "Parent" || l.kind === "Guardian"),
    );
  const hasParent = (key: string) =>
    fam.some(
      (l) => l.target === key && (l.kind === "Parent" || l.kind === "Guardian"),
    );
  const people = [...new Set(fam.flatMap((l) => [l.source, l.target]))];
  const roots = people.filter((k) => !hasParent(k));
  const placed = new Set<string>();
  function node(key: string, trail: string[]): React.ReactNode {
    if (trail.includes(key)) return <small>Loop · {title(s.p, key)}</small>;
    placed.add(key);
    const partners = fam
      .filter(
        (l) => l.kind === "Partner" && (l.source === key || l.target === key),
      )
      .map((l) => (l.source === key ? l.target : l.source));
    partners.forEach((x) => placed.add(x));
    const kids = [key, ...partners]
      .flatMap(down)
      .filter((l, i, all) => all.findIndex((x) => x.target === l.target) === i);
    return (
      <li key={key}>
        <div className="family-couple">
          <button onClick={() => pick(key)}>{title(s.p, key)}</button>
          {partners.map((x) => (
            <span key={x}>
              <span aria-hidden="true">＋</span>
              <button onClick={() => pick(x)}>{title(s.p, x)}</button>
            </span>
          ))}
          {fam
            .filter(
              (l) =>
                l.kind === "Sibling" && (l.source === key || l.target === key),
            )
            .map((l) => {
              const sib = l.source === key ? l.target : l.source;
              return (
                <small key={l.key} className="family-note">
                  sibling of {title(s.p, sib)}
                </small>
              );
            })}
        </div>
        {kids.length > 0 && trail.length < 12 && (
          <ul>
            {kids.map((l) => (
              <li key={l.key}>
                {l.kind === "Guardian" && (
                  <small className="family-note">ward</small>
                )}
                <ul>{node(l.target, [...trail, key])}</ul>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  }
  if (!fam.length)
    return (
      <div className="empty-state">
        <h3>No family links yet</h3>
        <p>
          Choose “is a parent of”, “is the partner of”, “is a sibling of” or “is
          the guardian of” in the form to start a family tree.
        </p>
      </div>
    );
  // Partners render together, so skip a root already drawn beside one.
  const trees: React.ReactNode[] = [];
  for (const k of roots.length ? roots : people.slice(0, 1))
    if (!placed.has(k)) trees.push(<ul key={k}>{node(k, [])}</ul>);
  return <div className="family-tree">{trees}</div>;
}

/** Places and factions nested by "Part of". Drag to re-nest. */
export function Hierarchy({ s }: { s: Studio }) {
  const p = s.p;
  const [drag, setDrag] = useState("");
  const viewer = s.user.role === "viewer";
  const childrenOf = (key: string) =>
    p.entries
      .filter((e) => e.parent === key)
      .sort((a, b) => a.title.localeCompare(b.title));
  const exists = (key?: string) => !!key && p.entries.some((e) => e.id === key);
  const relevant = (e: Entry) =>
    /location|place|faction|region|world|city|realm/i.test(e.category) ||
    exists(e.parent) ||
    p.entries.some((x) => x.parent === e.id);
  const roots = p.entries
    .filter((e) => relevant(e) && !exists(e.parent))
    .sort((a, b) => a.title.localeCompare(b.title));
  function nest(child: string, parent: string) {
    if (!child || child === parent) return;
    if (parent && wouldLoop(p, child, parent)) return;
    s.update((copy) => {
      const e = copy.entries.find((x) => x.id === child);
      if (!e) return;
      if (parent) e.parent = parent;
      else delete e.parent;
    });
  }
  function row(e: Entry, trail: string[]): React.ReactNode {
    if (trail.includes(e.id)) return null;
    const kids = childrenOf(e.id);
    return (
      <li key={e.id}>
        <div
          className="hier-row"
          draggable={!viewer}
          data-over={
            drag && drag !== e.id && !wouldLoop(p, drag, e.id) ? "" : undefined
          }
          onDragStart={(ev) => {
            ev.dataTransfer.setData("text/plain", e.id);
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
            {e.title || "Untitled entry"}
          </button>
          <small>{e.category}</small>
          <select
            aria-label={"Place " + e.title + " inside"}
            value={e.parent || ""}
            disabled={viewer}
            onChange={(ev) => nest(e.id, ev.target.value)}
          >
            <option value="">Top level</option>
            {p.entries
              .filter(
                (x) =>
                  x.id !== e.id && relevant(x) && !wouldLoop(p, e.id, x.id),
              )
              .map((x) => (
                <option key={x.id} value={x.id}>
                  Inside {x.title}
                </option>
              ))}
          </select>
        </div>
        {kids.length > 0 && (
          <ul>{kids.map((k) => row(k, [...trail, e.id]))}</ul>
        )}
      </li>
    );
  }
  return (
    <div className="hierarchy">
      <p className="hint-text">
        Drag a place or faction onto another to put it inside, or use its “Top
        level / Inside…” menu. Drop here to move it back to the top level.
      </p>
      <ul
        className="hier-root"
        onDragOver={(ev) => ev.preventDefault()}
        onDrop={(ev) => {
          ev.preventDefault();
          nest(ev.dataTransfer.getData("text/plain"), "");
          setDrag("");
        }}
      >
        {roots.map((e) => row(e, []))}
      </ul>
      {!roots.length && (
        <div className="empty-state">
          <h3>No places or factions yet</h3>
          <p>
            Entries in categories such as Locations or Factions appear here so
            you can nest them: a tavern inside a town, a town inside a realm.
          </p>
          <button
            className="secondary"
            onClick={() => {
              s.jump("Codex");
              s.setEntry("new");
            }}
          >
            <Plus /> New entry
          </button>
        </div>
      )}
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
        <h3>Relationships start in the Codex</h3>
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
      {mode !== "Hierarchy" && (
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
