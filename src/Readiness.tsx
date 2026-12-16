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
} from "../server/readiness";
import type { Game } from "../server/model";
import type { CutSource } from "./Cutscenes";
import { api, type Studio } from "./store";
import "./readiness.css";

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
    () => readiness(s.p, g, book, bridge),
    [s.p, g, book, bridge, revision],
  );
  const counts = kinds.map((k) => items.filter((x) => x.severity === k).length);
  const text = query.trim().toLocaleLowerCase();
  const result = items
    .filter(
      (x) =>
        (!area || x.area === area) &&
        (!priority || priority === x.severity) &&
        (!text ||
          [x.subject, x.detail, x.area, x.id, x.language]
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
          <ListChecks aria-hidden="true" /> Production readiness
        </h2>
        <button
          className="secondary"
          onClick={() => rerun((x) => x + 1)}
          disabled={owner && bridge === "Checking"}
        >
          <RefreshCw aria-hidden="true" /> Recheck
        </button>
        <button className="game-outline" onClick={() => go("Export")}>
          Game export <ArrowRight aria-hidden="true" />
        </button>
      </div>
      <p>
        {g.lines.length} lines · {g.scenarios?.length || 0} saved tests ·{" "}
        {source.file ? "Comparing " + source.file.name : "No comparison file"} ·
        Godot bridge · {bridge}
      </p>
      <div
        className="review-summary"
        role="group"
        aria-label="Filter by priority"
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
              <strong>{counts[i]}</strong>
              {k === "Blocker" ? "Blockers" : k === "Review" ? "For review" : k}
            </button>
          );
        })}
      </div>
      <div className="review-layout">
        <nav aria-label="Readiness categories">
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
                {a || "All checks"}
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
                aria-label="Filter readiness findings"
                placeholder="Search a line, language or finding"
                value={query}
                onChange={(e) => {
                  search(e.target.value);
                  show(40);
                }}
              />
            </label>
            {(priority || area || query) && (
              <button className="secondary" onClick={reset}>
                Clear filters
              </button>
            )}
          </div>
          <div className="review-label" role="status">
            {area || "All checks"} · {result.length}{" "}
            {result.length === 1 ? "finding" : "findings"}
            {priority && " · " + priority}
          </div>
          {result.length > 0 ? (
            <ol aria-label="Readiness findings">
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
                          <Icon aria-hidden="true" /> {x.severity} · {x.area}
                          {x.language !== undefined &&
                            " · " + (x.language || "Source")}
                        </small>
                        <strong>{x.subject}</strong>
                        <span>{x.detail}</span>
                      </span>
                      <span>
                        {x.page}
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
                ? "No outstanding findings in the checked data."
                : "No findings match these filters."}
            </p>
          )}
          {limit < result.length && (
            <button className="secondary" onClick={() => show((n) => n + 40)}>
              Show more findings
            </button>
          )}
        </div>
      </div>
      <small>
        Checks update as you edit. Recordings and translations are production
        tasks. Reachability follows links from starts, triggers and schedules.
        Use Routes for live conditions. Storyboard checks use the loaded file.
        Reload it to see external changes. The bridge checks project setup, not
        assets inside Godot.
      </small>
    </div>
  );
}
