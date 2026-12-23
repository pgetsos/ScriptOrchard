import { useEffect, useRef, useState } from "react";
import { id } from "../shared/model";
import { phrase, title } from "./linkNames";
import { groupOf, groupColor, type Link } from "./links";
import type { Studio } from "./store";
import { t } from "./i18n";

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
      {first.map((k) => {
        const at = pos.get(k)!;
        return (
          <small
            key={"label" + k}
            className="edge-label"
            style={{ left: (cx + at.x) / 2, top: (cy + at.y) / 2 }}
          >
            {touching(center)
              .filter((l) => other(l, center) === k)
              .map((l) => (
                <span key={l.key}>
                  {l.store === "relation" && l.note ? l.note : phrase(l.kind)}
                </span>
              ))}
          </small>
        );
      })}
      {[...pos].map(([key, at]) => (
        <button
          key={key}
          className={"entity" + (key === center ? " primary" : "")}
          data-ring={key === center ? 0 : first.includes(key) ? 1 : 2}
          style={{ left: at.x, top: at.y }}
          title={
            key === center ? t("Open in Codex") : t("Centre the graph here")
          }
          onClick={() => (key === center ? s.showEntry(key) : setCenter(key))}
        >
          {title(p, key)}
        </button>
      ))}
      {!first.length && (
        <p className="graph-empty">
          {t(
            "{name} has no relationships in this filter yet. Use the form to add one.",
            { name: title(p, center) },
          )}
        </p>
      )}
    </div>
  );
}
