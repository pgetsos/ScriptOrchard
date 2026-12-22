import { Sections } from "./Sections";
import { ask } from "./ui";
import { Maps, Timeline } from "./StoryLab";
import { Relationships } from "./Relations";
import { worldTabs } from "./Palette";
import { useEffect, useRef, useState, useEffectEvent } from "react";
import { api, type Studio } from "./store";
import { GoalFields, paceText, useActivity } from "./Goals";
import { sceneText } from "../shared/text";
import { signed } from "./wordGoals";
import { recall, streamText } from "./generation";
import { Search } from "lucide-react";
export function World({ s }: { s: Studio }) {
  const tab = s.view("World", "Timeline");
  return (
    <div className="game scroll world">
      <Sections
        name="World"
        items={worldTabs}
        value={worldTabs.includes(tab) ? tab : "Timeline"}
        select={(t) => s.setView("World", t)}
      />
      {tab === "Relationships" ? (
        <Relationships s={s} />
      ) : tab === "Maps" ? (
        <Maps s={s} />
      ) : (
        <Timeline s={s} />
      )}
    </div>
  );
}
export function Insights({ s }: { s: Studio }) {
  const [query, type] = useState(""),
    [status, info] = useState(""),
    [hits, list] = useState<Awaited<ReturnType<typeof recall>>["hits"]>([]),
    [audit, report] = useState(""),
    [auto, enable] = useState(localStorage.getItem("auto-audit") === "true");
  const [across, include] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  // Refreshed after every save, not only when Review opens.
  const activity = useActivity(s);
  const stats = activity.log;
  async function scan(manual = false) {
    ctl.current?.abort();
    const controller = (ctl.current = new AbortController());
    const signal = controller.signal;
    try {
      report("Checking chapter continuity…");
      const rev = await s.save(),
        models = await api<string[]>("models");
      const model = manual
        ? models.find((m) => m === localStorage.getItem("model")) || models[0]
        : models.find((m) => !/^(ChatGPT|Claude|API) · /.test(m));
      if (!model)
        throw Error(
          manual
            ? window.orchard
              ? "Connect Codex or Claude in Settings → AI."
              : "Open the Desktop Bridge for Codex or Claude."
            : "Automatic checks require a local model. Use Check chapters now for subscriptions.",
        );
      if (
        /^(ChatGPT|Claude|API) · /.test(model) &&
        !(await ask({
          title: "Send the manuscript to " + model + "?",
          body: "The manuscript is sent in sections with relevant Codex context for a plot review.",
          confirm: "Send for review",
        }))
      ) {
        report("");
        return;
      }
      const parts = s.rows.flatMap((r) => {
        const x = r.scene,
          body = [x.summary, x.threads, x.beats, sceneText(x)]
            .filter(Boolean)
            .join("\n");
        const name = "Chapter " + r.n + ", scene " + (r.si + 1) + " " + x.title;
        return (body.match(/[\s\S]{1,9500}/gu) || []).map((text, i) => ({
          name: name + " · " + (i + 1),
          text,
          scene: x.id,
        }));
      });
      const results: string[] = [],
        facts: string[] = [];
      for (const [i, part] of parts.entries()) {
        const previous = facts
          .map((f) => f.slice(0, Math.floor(15000 / Math.max(i, 1))))
          .join("\n");
        const prompt =
          "Check this entire passage for plot holes, inconsistent voice, timelines, motives and knowledge against the earlier ledger and Codex. Cite lines and identify speculative concerns. Start with a brief updated ledger of established facts for later checks.\n" +
          previous +
          "\n" +
          part.name +
          "\n" +
          part.text;
        const progress = "Checking passage " + (i + 1) + " / " + parts.length;
        report(progress);
        const piece = await streamText(
          {
            rev,
            scene: part.scene,
            model,
            chat: "",
            prompt,
            scope: "None",
            auto: true,
            extra: [],
            future: false,
          },
          signal,
          (v) => report(progress + "\n" + v),
        );
        facts.push(part.name + " " + piece.content);
        results.push(part.name + "\n" + piece.content);
      }
      report(results.join("\n\n") || "Add script text to check the plot.");
    } catch (e: any) {
      if (!signal.aborted) report(e.message);
    }
  }
  const review = useEffectEvent(() => void scan());
  useEffect(() => {
    const timer = auto ? setTimeout(() => review(), 2000) : undefined;
    return () => {
      clearTimeout(timer);
      ctl.current?.abort();
    };
  }, [auto, s.p.acts]);
  const goal = s.p.goal || 0,
    written = activity.today,
    plan = paceText(s, activity.total, written, activity.day);
  return (
    <section className="stack">
      <h2>Daily progress</h2>
      <GoalFields s={s} />
      <progress
        aria-label="Daily word goal progress"
        max={goal || 1}
        value={Math.max(0, Math.min(goal || 1, written))}
      />
      <small>
        {written.toLocaleString()} net words today
        {goal ? " of " + goal.toLocaleString() : ""} · UTC ·{" "}
        {signed(activity.session)} this session
      </small>
      {plan && (
        <>
          <progress
            aria-label="Manuscript word target progress"
            max={s.p.totalTarget || 1}
            value={Math.min(s.p.totalTarget || 1, activity.total)}
          />
          <small>{plan}</small>
        </>
      )}
      <details>
        <summary>Daily totals</summary>
        {stats.map((row) => (
          <p key={row.day}>
            {row.day} · {row.words}
          </p>
        ))}
      </details>
      <h2>Story memory</h2>
      {s.user.role === "owner" && (
        <label>
          <input
            type="checkbox"
            checked={across}
            onChange={(e) => include(e.target.checked)}
          />
          Include all projects
        </label>
      )}
      <div className="flow">
        <input
          placeholder="Search by meaning"
          value={query}
          onChange={(e) => type(e.target.value)}
        />
        <button
          title="Search story memory"
          disabled={!query.trim()}
          onClick={async () => {
            try {
              info("Searching…");
              const found = await recall(query, await s.save(), "", across);
              list(found.hits);
              info(
                found.mode === "semantic"
                  ? "Semantic matches"
                  : "Keyword fallback · run all-minilm in Ollama for semantic search",
              );
            } catch (e: any) {
              info(e.message);
            }
          }}
        >
          <Search />
        </button>
      </div>
      <small>{status}</small>
      {hits.map((h, i) => (
        <button
          className="event"
          key={i}
          onClick={async () => {
            if (!h.book) return s.go(h.scene);
            await s.save();
            localStorage.setItem("scene" + h.book, h.scene);
            location.assign("/?book=" + encodeURIComponent(h.book));
          }}
        >
          {h.label} · {h.text.slice(0, 160)}
        </button>
      ))}
      <h2>Plot holes</h2>
      <label>
        <input
          type="checkbox"
          checked={auto}
          onChange={(e) => {
            enable(e.target.checked);
            localStorage.setItem("auto-audit", String(e.target.checked));
          }}
        />
        Automatically check chapters in Review with local Ollama
      </label>
      <small>
        Scans all scene text in sections using a condensed record of earlier
        facts. Check findings against the manuscript.
      </small>
      <div className="flow">
        <button onClick={() => scan(true)}>Check chapters now</button>
        <button
          onClick={() => {
            ctl.current?.abort();
            report("");
          }}
        >
          Clear
        </button>
      </div>
      <p className="preserve">{audit}</p>
    </section>
  );
}
