import { day } from "./dates";
import { Search } from "lucide-react";
import { useState } from "react";
import { recall, upToDate } from "./generation";
import { GoalFields, paceText, useActivity } from "./Goals";
import { saveAndLeave } from "./leaving";
import { PlotCheck } from "./PlotCheck";
import type { Studio } from "./store";
import { signed } from "./wordGoals";
import { t } from "./i18n";

/** Progress, story memory and the plot check on the Review page. */
export function Insights({ s }: { s: Studio }) {
  // Refreshed after every save, not only when Review opens.
  const activity = useActivity(s);
  const stats = activity.log;
  const goal = s.p.goal || 0,
    written = activity.today,
    plan = paceText(s, activity.total, written, activity.day);
  return (
    <section className="stack">
      {/* Goals and what was written each day stay with the writers. */}
      {s.user.role !== "viewer" && (
        <>
          <h2>{t("Daily progress")}</h2>
          <GoalFields s={s} />
          <progress
            aria-label={t("Daily word goal progress")}
            max={goal || 1}
            value={Math.max(0, Math.min(goal || 1, written))}
          />
          <small>
            {goal
              ? t("{n} net words today of {goal}", { n: written, goal })
              : t("{n} net words today", { n: written })}{" "}
            · {t("{n} this session", { n: signed(activity.session) })}
          </small>
          {plan && (
            <>
              <progress
                aria-label={t("Manuscript word target progress")}
                max={s.p.totalTarget || 1}
                value={Math.min(s.p.totalTarget || 1, activity.total)}
              />
              <small>{plan}</small>
            </>
          )}
          <button
            className="secondary"
            onClick={() => s.open("Writing statistics")}
          >
            {t("Your writing days, streaks and sprints")}
          </button>
          <details>
            <summary>{t("Daily totals")}</summary>
            {stats.map((row) => (
              <p key={row.day}>
                {day(row.day)} · {row.words}
              </p>
            ))}
          </details>
        </>
      )}
      <MemorySearch s={s} />
      <PlotCheck s={s} />
    </section>
  );
}
/** Finds earlier passages by what they are about. */
function MemorySearch({ s }: { s: Studio }) {
  const [query, type] = useState(""),
    [status, info] = useState(""),
    [searching, wait] = useState(false),
    [hits, list] = useState<Awaited<ReturnType<typeof recall>>["hits"]>([]),
    [across, include] = useState(false);
  async function search() {
    wait(true);
    info(t("Searching…"));
    try {
      const found = await upToDate(s, new AbortController().signal, (rev) =>
        recall(query, rev, "", across),
      );
      list(found.hits);
      info(
        !found.hits.length
          ? t("Nothing found.")
          : found.mode === "semantic"
            ? t("Semantic matches")
            : t(
                "Keyword fallback · run all-minilm in Ollama for semantic search",
              ),
      );
    } catch (e: any) {
      info(t(e));
    } finally {
      wait(false);
    }
  }
  if (s.user.role === "viewer")
    return (
      <>
        <h2>{t("Story memory")}</h2>
        <small>
          {t(
            "Your account can only read this project. Use Search to find words in it.",
          )}
        </small>
      </>
    );
  return (
    <>
      <h2>{t("Story memory")}</h2>
      {s.user.role === "owner" && (
        <label>
          <input
            type="checkbox"
            checked={across}
            onChange={(e) => include(e.target.checked)}
          />
          {t("Include all projects")}
        </label>
      )}
      <form
        className="flow"
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim() && !searching) void search();
        }}
      >
        <input
          aria-label={t("Search by meaning")}
          placeholder={t("Search by meaning")}
          value={query}
          onChange={(e) => type(e.target.value)}
        />
        <button
          title={t("Search story memory")}
          aria-label={t("Search story memory")}
          disabled={!query.trim() || searching}
        >
          <Search />
        </button>
      </form>
      <small role="status">{status}</small>
      {hits.map((h, i) => (
        <button
          className="event"
          key={i}
          onClick={async () => {
            if (!h.book) return s.go(h.scene);
            await saveAndLeave(s);
            localStorage.setItem("scene" + h.book, h.scene);
            location.assign("/?book=" + encodeURIComponent(h.book));
          }}
        >
          {h.label} · {h.text.slice(0, 160)}
        </button>
      ))}
    </>
  );
}
