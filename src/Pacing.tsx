import { useEffect, useRef, useState } from "react";
import type { Studio } from "./store";
import { id, outline } from "../shared/model";
import { sceneLabel, sceneNumber, sceneTitle } from "./ui";
import { linesByScene, measures } from "./scenes";
import { plural, T, t } from "./i18n";

// i18n: name, low, high
const series = [
  {
    field: "tension",
    name: "Tension",
    low: "calm",
    high: "intense",
    color: "var(--series-1)",
  },
  {
    field: "emotion",
    name: "Tone",
    low: "bleak",
    high: "joyful",
    color: "var(--series-2)",
  },
] as const;
export function Pacing({ s }: { s: Studio }) {
  const { rows, update } = s;
  const key = s.view("Pacing scene", s.row.scene.id);
  const set = (id: string) => s.setView("Pacing scene", id);
  const metrics = (
    [
      { key: "seconds", label: t("Dialogue seconds") },
      { key: "branches", label: t("Branch points") },
      { key: "words", label: t("Manuscript words") },
    ] as const
  ).filter((m) => s.gameTools || m.key === "words");
  const [metric, show] = useState<"seconds" | "branches" | "words" | "">("");
  const byScene = linesByScene(s.analysisProject);
  const values = rows.map((r) =>
    measures(r.scene, byScene.get(r.scene.id) || []),
  );
  const peak = metric ? values.reduce((n, m) => Math.max(n, m[metric]), 0) : 0;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setWidth(Math.max(320, e.contentRect.width)),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const row = rows.find((r) => r.scene.id === key) || s.row;
  const left = 34,
    right = 12,
    top = 12,
    plot = 180,
    height = top + plot + 30;
  const x = (i: number) =>
    left +
    (rows.length < 2
      ? (width - left - right) / 2
      : (i * (width - left - right)) / (rows.length - 1));
  const y = (v: number) => top + plot - (v * plot) / 10;
  const every = Math.max(
    1,
    Math.ceil((rows.length * 34) / Math.max(1, width - left - right)),
  );
  const rated = rows.filter(
    (r) => r.scene.tension != null || r.scene.emotion != null,
  ).length;
  return (
    <section className="pacing stack">
      <div className="flow">
        <h2 className="grow">{t("Tension and tone")}</h2>
        <div className="legend" aria-label={t("Legend")}>
          {series.map((x) => (
            <span key={x.field}>
              <i style={{ background: x.color }} className={x.field} />{" "}
              {t(x.name)} ({t(x.low)} → {t(x.high)})
            </span>
          ))}
          <span>
            <i className="hollow" /> {t("Not rated yet")}
          </span>
        </div>
      </div>
      {!rated && (
        <p className="hint-text">
          {t(
            "No scene is rated yet. Choose a scene below, or click a column in the chart, and set its tension and tone.",
          )}
        </p>
      )}
      <div className="scene-filters">
        <label>
          {t("Pacing overlay")}
          <select
            value={metric}
            onChange={(e) => show(e.target.value as typeof metric)}
          >
            <option value="">{t("Ratings only")}</option>
            {metrics.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        {metric && (
          <small>
            {t("Bars use a separate scale from 0 to {n}.", { n: peak })}
          </small>
        )}
        <small role="status">
          {metrics
            .map((m) => m.label + " · " + values[rows.indexOf(row)][m.key])
            .join(" / ")}
        </small>
      </div>
      <div ref={box} className="pace-box">
        <svg
          width={width}
          height={height}
          direction="ltr"
          role="img"
          aria-label={plural(rows.length, {
            one: "Tension and tone across {n} scene",
            other: "Tension and tone across {n} scenes",
          })}
        >
          {[0, 5, 10].map((v) => (
            <g key={v}>
              <line
                x1={left}
                x2={width - right}
                y1={y(v)}
                y2={y(v)}
                stroke="var(--edge)"
              />
              <text x={left - 8} y={y(v) + 4} textAnchor="end" className="axis">
                {v}
              </text>
            </g>
          ))}
          {rows.map((r, i) =>
            i > 0 && rows[i - 1].chapter !== r.chapter ? (
              <line
                key={"ch" + i}
                x1={(x(i) + x(i - 1)) / 2}
                x2={(x(i) + x(i - 1)) / 2}
                y1={top}
                y2={top + plot}
                stroke="var(--edge)"
                strokeDasharray="3 4"
              />
            ) : null,
          )}
          {rows.map((r, i) => (
            <rect
              key={"hit" + i}
              x={
                x(i) -
                Math.max(
                  6,
                  (width - left - right) / Math.max(1, rows.length) / 2,
                )
              }
              width={Math.max(
                12,
                (width - left - right) / Math.max(1, rows.length),
              )}
              y={top}
              height={plot + 30}
              className={"pace-col" + (r === row ? " active" : "")}
              onClick={() => set(r.scene.id)}
            >
              <title>
                {sceneLabel(r)}
                {metric
                  ? " · " +
                    values[i][metric] +
                    " " +
                    metrics.find((m) => m.key === metric)?.label
                  : ""}
              </title>
            </rect>
          ))}
          {metric &&
            peak > 0 &&
            values.map((m, i) => {
              const height = (plot * m[metric]) / peak;
              const w = Math.min(
                20,
                ((width - left - right) / values.length) * 0.6,
              );
              return (
                <rect
                  key={rows[i].scene.id}
                  x={x(i) - w / 2}
                  y={top + plot - height}
                  width={w}
                  height={height}
                  fill="var(--series-3)"
                  opacity=".34"
                  pointerEvents="none"
                />
              );
            })}
          {series.map((sr, j) => {
            // Break the line at unrated scenes instead of drawing them at 5.
            const parts: string[][] = [[]];
            rows.forEach((r, i) => {
              const v = r.scene[sr.field];
              if (v == null) parts.push([]);
              else parts.at(-1)!.push(x(i) + "," + y(v));
            });
            return (
              <g
                key={sr.field}
                style={{ color: sr.color }}
                pointerEvents="none"
              >
                {parts
                  .filter((p) => p.length > 1)
                  .map((p, k) => (
                    <polyline
                      key={k}
                      points={p.join(" ")}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeDasharray={j ? "6 4" : undefined}
                    />
                  ))}
                {rows.map((r, i) => {
                  const v = r.scene[sr.field];
                  const cy = v == null ? y(5) + (j ? 5 : -5) : y(v);
                  const big = r === row ? 1.5 : 1;
                  return j ? (
                    <rect
                      key={i}
                      x={x(i) - 3.5 * big}
                      y={cy - 3.5 * big}
                      width={7 * big}
                      height={7 * big}
                      fill={v == null ? "var(--base)" : "currentColor"}
                      stroke="currentColor"
                      strokeWidth="1.5"
                    />
                  ) : (
                    <circle
                      key={i}
                      cx={x(i)}
                      cy={cy}
                      r={4 * big}
                      fill={v == null ? "var(--base)" : "currentColor"}
                      stroke="currentColor"
                      strokeWidth="1.5"
                    />
                  );
                })}
              </g>
            );
          })}
          {rows.map((r, i) =>
            i % every === 0 || r === row ? (
              <text
                key={"x" + i}
                x={x(i)}
                y={top + plot + 18}
                textAnchor="middle"
                className={"axis" + (r === row ? " active" : "")}
                pointerEvents="none"
              >
                {sceneNumber(r)}
              </text>
            ) : null,
          )}
        </svg>
        <small>
          {t("Scenes (chapter.scene) · dashed lines separate chapters")}
        </small>
      </div>
      <div className="panel pace-editor">
        <label>
          {t("Scene")}
          <select value={row.scene.id} onChange={(e) => set(e.target.value)}>
            {rows.map((r) => (
              <option key={r.scene.id} value={r.scene.id}>
                {sceneLabel(r)}
              </option>
            ))}
          </select>
        </label>
        {series.map((sr) => {
          const v = row.scene[sr.field];
          return (
            <div key={sr.field} className="pace-slider">
              <label>
                <span>
                  <i style={{ background: sr.color }} className={sr.field} />{" "}
                  <T
                    text="{name} · {low} to {high}: <1/>"
                    values={{
                      name: t(sr.name),
                      low: t(sr.low),
                      high: t(sr.high),
                    }}
                    parts={{ 1: <strong>{v ?? t("not rated")}</strong> }}
                  />
                </span>
                <input
                  type="range"
                  min="0"
                  max="10"
                  value={v ?? 5}
                  disabled={s.user.role === "viewer"}
                  style={{ accentColor: sr.color }}
                  onChange={(e) =>
                    update((p) => {
                      const r = outline(p).find(
                        (r) => r.scene.id === row.scene.id,
                      );
                      if (r) r.scene[sr.field] = +e.target.value;
                    })
                  }
                />
              </label>
              {v != null && (
                <button
                  className="secondary"
                  onClick={() =>
                    update((p) => {
                      const r = outline(p).find(
                        (r) => r.scene.id === row.scene.id,
                      );
                      if (r) delete r.scene[sr.field];
                    })
                  }
                >
                  {t("Clear")}
                </button>
              )}
            </div>
          );
        })}
        <button
          className="secondary self-start"
          onClick={() => s.go(row.scene.id)}
        >
          {t("Open {name}", { name: sceneTitle(row.scene) })}
        </button>
      </div>
    </section>
  );
}
