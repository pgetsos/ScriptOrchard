import { useMemo, useState, useEffect } from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronRight,
  CircleHelp,
  ListChecks,
  RefreshCw,
  Search,
  TriangleAlert,
} from "lucide-react";
import {
  areas,
  readiness,
  type BridgeStatus,
  type Severity,
} from "../shared/readiness";
import type { Game } from "../shared/model";
import type { CutSource } from "./Cutscenes";
import { api, type Studio } from "./store";
import "./readiness.css";
import { number, plural, t } from "./i18n";

/** Named in English in the code, and shown with t(). */
// i18n
const kinds = ["Blocker", "Review", "Unverified"] as const;
const icon = {
  Blocker: AlertCircle,
  Review: TriangleAlert,
  Unverified: CircleHelp,
};

export function Readiness({
  s,
  g,
  source,
  go,
}: {
  s: Studio;
  g: Game;
  source: CutSource;
  go: (page: string, id?: string, language?: string) => void;
}) {
  const owner = s.user.role === "owner";
  const [bridge, setBridge] = useState<BridgeStatus>(
    owner ? "Checking" : "Owner only",
  );
  const [revision, rerun] = useState(0);
  const [area, selectArea] = useState("");
  const [priority, filter] = useState<Severity | "">("");
  const [query, search] = useState("");
  const [limit, show] = useState(40);
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    setBridge("Checking");
    api("godot-status", "GET", undefined, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted)
          setBridge(
            !result?.bridge
              ? "Disconnected"
              : result.configured
                ? "Connected"
                : "Unconfigured",
          );
      })
      .catch(() => {
        if (!controller.signal.aborted) setBridge("Unavailable");
      });
    return () => controller.abort();
  }, [owner, revision]);
  const book = source.file?.book;
  const items = useMemo(
    () => readiness(s.p, g, book, bridge, t),
    [s.p, g, book, bridge],
  );
  const counts = kinds.map((k) => items.filter((x) => x.severity === k).length);
  const text = query.trim().toLocaleLowerCase();
  const result = items
    .filter(
      (x) =>
        (!area || x.area === area) &&
        (!priority || priority === x.severity) &&
        (!text ||
          [x.subject, x.detail, x.area, t(x.area), x.id, x.language]
            .join(" ")
            .toLocaleLowerCase()
            .includes(text)),
    )
    .sort((a, b) => kinds.indexOf(a.severity) - kinds.indexOf(b.severity));
  function reset() {
    search("");
    selectArea("");
    filter("");
    show(40);
  }
  return (
    <div className="delivery-review">
      <div className="flow">
        <h2 className="grow">
          <ListChecks aria-hidden="true" /> {t("Production readiness")}
        </h2>
        <button
          className="secondary"
          onClick={() => rerun((x) => x + 1)}
          disabled={owner && bridge === "Checking"}
        >
          <RefreshCw aria-hidden="true" /> {t("Recheck")}
        </button>
        <button className="game-outline" onClick={() => go("Export")}>
          {t("Game export")} <ArrowRight aria-hidden="true" />
        </button>
      </div>
      <p>
        {[
          plural(g.lines.length, { one: "{n} line", other: "{n} lines" }),
          plural(g.scenarios?.length || 0, {
            one: "{n} saved test",
            other: "{n} saved tests",
          }),
          source.file
            ? t("Comparing {name}", { name: source.file.name })
            : t("No comparison file"),
          t("Godot bridge"),
        ].join(" · ")}{" "}
        · {t(bridge)}
      </p>
      <div
        className="review-summary"
        role="group"
        aria-label={t("Filter by priority")}
      >
        {kinds.map((k, i) => {
          const Icon = icon[k];
          return (
            <button
              key={k}
              data-kind={k}
              aria-pressed={priority === k}
              onClick={() => {
                filter(priority === k ? "" : k);
                show(40);
              }}
            >
              <Icon aria-hidden="true" />
              <strong>{number(counts[i])}</strong>
              {k === "Blocker"
                ? t("Blockers")
                : k === "Review"
                  ? t("For review")
                  : t(k)}
            </button>
          );
        })}
      </div>
      <div className="review-layout">
        <nav aria-label={t("Readiness categories")}>
          {["", ...areas].map((a) => {
            const count = a
              ? items.filter((x) => x.area === a).length
              : items.length;
            return (
              <button
                key={a}
                aria-pressed={area === a}
                onClick={() => {
                  selectArea(a);
                  show(40);
                }}
              >
                {a ? t(a) : t("All checks")}
                <span>
                  {count || (
                    <>
                      <Check aria-hidden="true" />
                      <span className="sr-only">0</span>
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </nav>
        <div>
          <div className="review-filter">
            <label>
              <Search aria-hidden="true" />
              <input
                type="search"
                aria-label={t("Filter readiness findings")}
                placeholder={t("Search a line, language or finding")}
                value={query}
                onChange={(e) => {
                  search(e.target.value);
                  show(40);
                }}
              />
            </label>
            {(priority || area || query) && (
              <button className="secondary" onClick={reset}>
                {t("Clear filters")}
              </button>
            )}
          </div>
          <div className="review-label" role="status">
            {area ? t(area) : t("All checks")} ·{" "}
            {plural(result.length, {
              one: "{n} finding",
              other: "{n} findings",
            })}
            {priority && " · " + t(priority)}
          </div>
          {result.length > 0 ? (
            <ol aria-label={t("Readiness findings")}>
              {result.slice(0, limit).map((x, i) => {
                const Icon = icon[x.severity];
                return (
                  <li key={i}>
                    <button
                      onClick={() => go(x.page, x.id, x.language)}
                      data-kind={x.severity}
                    >
                      <span>
                        <small>
                          <Icon aria-hidden="true" /> {t(x.severity)} ·{" "}
                          {t(x.area)}
                          {x.language !== undefined &&
                            " · " + (x.language || t("Source", {}, "language"))}
                        </small>
                        <strong>{x.subject}</strong>
                        <span>{x.detail}</span>
                      </span>
                      <span>
                        {t(x.page)}
                        <ChevronRight aria-hidden="true" />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="empty-state">
              {result.length === items.length
                ? t("No outstanding findings in the checked data.")
                : t("No findings match these filters.")}
            </p>
          )}
          {limit < result.length && (
            <button className="secondary" onClick={() => show((n) => n + 40)}>
              {t("Show more findings")}
            </button>
          )}
        </div>
      </div>
      <small>
        {t(
          "Checks update as you edit. Recordings and translations are production tasks. Reachability follows links from starts, triggers and schedules. Use Routes for live conditions. Storyboard checks use the loaded file. Reload it to see external changes. The bridge checks project setup, not assets inside Godot.",
        )}
      </small>
    </div>
  );
}
