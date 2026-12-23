import { useState } from "react";
import { id } from "../shared/model";
import { phrase, allLinks, title } from "./links";
import type { Studio } from "./store";
import { ask, sceneLabel } from "./ui";
import { Graph } from "./LinkGraph";

/** Only explicit scene snapshots are history. Never backfill past links
 * using today's graph, especially for a shared entry in a different book. */
export function RelationshipHistory({
  s,
  entry,
}: {
  s: Studio;
  entry?: string;
}) {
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
