import { useMemo } from "react";
import { GitBranch, Plus, Search } from "lucide-react";
import type { Game, Line } from "../../shared/model";
import { sceneName } from "../Cutscenes";
import type { Studio } from "../store";
import { Picker } from "../Picker";
import { Virtual } from "../Virtual";
import { lineIn, openings, type Shape } from "./shape";
import { display, kinds } from "./labels";
import { number, plural, t } from "../i18n";
export type LineFilters = {
  query: string;
  filter: (x: string) => void;
  scope: string;
  setScope: (x: string) => void;
  kind: string;
  category: (x: string) => void;
  matches: (l: Line) => boolean;
  clear: () => void;
};
export function LineIndex({
  s,
  g,
  shape,
  current,
  filters,
  title,
  browsing,
  browse,
  open,
  add,
}: {
  s: Studio;
  g: Game;
  shape: Shape;
  current: Line | undefined;
  filters: LineFilters;
  title: (scene: string) => string;
  browsing: boolean;
  browse: (x: boolean) => void;
  open: (l: Line) => void;
  add: () => void;
}) {
  const { query, filter, scope, setScope, kind, category } = filters;
  const clearFilters = filters.clear;
  const visible = g.lines.filter(filters.matches);
  const roots = useMemo(() => openings(shape), [shape]);
  const groups = new Map<string, Map<string, Line[]>>();
  for (const l of visible) {
    if (!groups.has(l.scene)) groups.set(l.scene, new Map());
    const scene = groups.get(l.scene)!;
    const root = roots.get(l.id)!;
    if (!scene.has(root)) scene.set(root, []);
    scene.get(root)!.push(l);
  }
  /** The lines of a scene. Several conversations get a heading each. */
  function entries(lines: Map<string, Line[]>) {
    const rows: { id: string; root?: Line; line?: Line }[] = [];
    for (const [id, set] of lines) {
      if (lines.size > 1) rows.push({ id, root: lineIn(g, shape, id)! });
      for (const line of set) rows.push({ id: line.id, line });
    }
    return rows;
  }
  return (
    <div className="line-index" data-expanded={browsing}>
      <button
        className="primary"
        title={t("Start a separate conversation")}
        onClick={add}
        disabled={s.user.role === "viewer"}
      >
        <Plus />
        {t("New dialogue")}
      </button>
      {g.lines.length > 0 && (
        <>
          <button
            className="browse-lines game-outline"
            aria-expanded={browsing}
            onClick={() => browse(!browsing)}
          >
            <Search />
            {browsing
              ? plural(g.lines.length, {
                  one: "Hide {n} line",
                  other: "Hide {n} lines",
                })
              : plural(g.lines.length, {
                  one: "Browse {n} line",
                  other: "Browse {n} lines",
                })}
          </button>
          <div className="line-search">
            <Search />
            <input
              type="search"
              aria-label={t("Find speaker or line")}
              placeholder={t("Find speaker or line")}
              value={query}
              onChange={(e) => filter(e.target.value)}
            />
          </div>
          <div className="line-filters">
            <label>
              {t("Scene")}
              <Picker
                label={t("Filter by scene")}
                value={scope}
                blank={t("All scenes")}
                items={s.rows}
                itemKey={(r) => r.scene.id}
                text={sceneName}
                onChange={setScope}
              />
            </label>
            <label>
              {t("Interaction")}
              <select
                aria-label={t("Filter by interaction")}
                value={kind}
                onChange={(e) => category(e.target.value)}
              >
                <option value="">{t("All interactions")}</option>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {t(k)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flow">
            <small className="grow" role="status">
              {plural(visible.length, { one: "{n} line", other: "{n} lines" })}
            </small>
            {(query || scope || kind) && (
              <button onClick={clearFilters}>{t("Clear filters")}</button>
            )}
          </div>
          <div className="line-list">
            {!visible.length && <small>{t("No matching lines.")}</small>}
            {Array.from(groups, ([scene, lines]) => (
              <details key={scene} open>
                <summary>
                  {title(scene)}{" "}
                  <small>
                    (
                    {number(
                      Array.from(lines.values()).reduce(
                        (n, rows) => n + rows.length,
                        0,
                      ),
                    )}
                    )
                  </small>
                </summary>
                <Virtual
                  items={entries(lines)}
                  itemKey={(x) => (x.line ? "" : "start:") + x.id}
                  label={title(scene)}
                  estimate={58}
                  whole={visible.length > 300 ? 0 : Infinity}
                >
                  {({ line: l, root }) =>
                    !l ? (
                      <span className="line-start">
                        {root!.entry || display(root!)}
                      </span>
                    ) : (
                      <button
                        aria-description={
                          l.choices.length > 1 ? t("Branching line") : undefined
                        }
                        aria-pressed={current === l}
                        onClick={() => open(l)}
                      >
                        <span className="line-initial" aria-hidden="true">
                          {Array.from(
                            l.speaker.trim() || t("Narration"),
                          )[0].toUpperCase()}
                        </span>
                        <span>
                          <b>{l.speaker || t("Narration")}</b>
                          <span>{l.text || t("Empty line")}</span>
                        </span>
                        {l.choices.length > 1 && (
                          <GitBranch aria-hidden="true" />
                        )}
                      </button>
                    )
                  }
                </Virtual>
              </details>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
