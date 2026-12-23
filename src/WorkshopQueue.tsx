import { lazy, Suspense, useState } from "react";
import { id, outline, type Project } from "../shared/model";
import { recognise } from "../shared/recognise";
import { visibleJob } from "./AutoTeam";
import { useKept } from "./kept";
import { ask } from "./ui";
import { today, type Studio } from "./store";
import type { useWorkshop } from "./useWorkshop";
import { note, preview, run } from "./workQueue";
import { chapterSource, jobName, type Job } from "./workTasks";
import { plural, t } from "./i18n";

const RevisionChanges = lazy(() =>
  import("./RevisionChanges").then((m) => ({ default: m.RevisionChanges })),
);
/** Where a job is, as the server says it. */
// i18n
const states: Record<string, string> = {
  queued: "queued",
  working: "working",
  ready: "ready",
  failed: "failed",
};
/** Why a job failed. The queue keeps the sentence in English. */
// i18n
const failures = [
  "Could not reach the AI endpoint at {host}. Check the address and that the service is running.",
  "The AI endpoint returned {status}: {detail}. Check the API key.",
  "The AI endpoint returned {status}: {detail}.",
  "The AI endpoint returned {status}. Check the API key.",
  "The AI endpoint returned {status}.",
  "The AI endpoint stopped with an error: {detail}",
];
const nothing = { html: true, body: "" };
function rows(p: Project) {
  return (p.game?.lines || []).flatMap((l) => [l, ...l.choices]);
}
function entries(raw: string) {
  try {
    return (
      JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/gi, "")) as any[]
    ).filter(
      (x) =>
        typeof x?.title === "string" &&
        x.title.trim() &&
        typeof x.body === "string" &&
        typeof x.category === "string",
    );
  } catch {
    return [];
  }
}
/** The queue with its results, which wait here until someone uses them. */
export function WorkshopQueue({
  s,
  w,
}: {
  s: Studio;
  w: ReturnType<typeof useWorkshop>;
}) {
  const { state, message, show } = w;
  const [edits, edit] = useKept<Record<string, string>>(
    "workshop-edits:" + s.epoch,
    {},
  );
  const [reviewing, review] = useState("");
  const info = note.set;
  function value(j: Job) {
    return edits[j.id] ?? j.answer;
  }
  async function apply(list: Job[]) {
    const valid = list.filter((j) => {
      const line = rows(s.latest.current).find((x) => x.id === j.line);
      return (
        line &&
        line.text === j.source &&
        line.translations[j.lang!] === j.previous &&
        value(j)?.trim()
      );
    });
    s.update((p) => {
      const a = rows(p);
      for (const j of valid) {
        const line = a.find((x) => x.id === j.line)!;
        line.translations[j.lang!] = value(j).trim();
        (line.translatedFrom ??= {})[j.lang!] = line.text;
      }
    });
    await finish(valid);
    info(
      plural(valid.length, {
        one: "{n} applied. Changed sources stay queued for review.",
        other: "{n} applied. Changed sources stay queued for review.",
      }),
    );
  }
  async function finish(items: Job[]) {
    try {
      await s.save();
      await run("drop", { ids: items.map((x) => x.id) });
    } catch (e: any) {
      info(t(e));
    }
  }
  function save(j: Job) {
    const row = s.rows.find((r) => r.scene.id === j.scene);
    const text = value(j);
    if (!text.trim()) return;
    if (j.type === "Revision" || j.type === "Summary") {
      if (
        !row ||
        (j.type === "Revision" ? row.scene.body : chapterSource(row)) !==
          j.source
      )
        return info(t("Source changed. Review before replacing."));
      // A revision is reviewed paragraph by paragraph before it replaces text.
      if (j.type === "Revision") return review(j.id);
      s.update((p) => {
        p.acts[row.ai].chapters[row.ci].recap = text;
      });
    } else
      s.update((p) =>
        p.snippets.unshift({
          id: id(),
          title: j.label,
          body: text,
          date: today(),
          pinned: false,
        }),
      );
    void finish([j]);
  }
  /** Replace the scene with the reviewed revision, keeping a backup draft. */
  function applyRevision(j: Job, html: string) {
    const row = outline(s.latest.current).find((r) => r.scene.id === j.scene);
    if (!row || row.scene.body !== j.source)
      return info(t("Source changed. Review before replacing."));
    s.update((p) => {
      const x = outline(p).find((r) => r.scene.id === j.scene)?.scene;
      if (!x) return;
      (x.drafts ??= []).push({
        id: id(),
        // not translated: saved with the scene
        title: "Before AI revision",
        html: x.html,
        body: x.body,
      });
      x.body = html;
      x.html = true;
    });
    review("");
    info(t("Revision applied. The previous text is in Drafts."));
    void finish([j]);
  }
  const { jobs: allJobs, paused, stats } = state;
  const jobs = allJobs.filter((j) => visibleJob(s, j));
  const translated = jobs.filter((j) => j.line && j.state === "ready");
  return (
    <section className="stack">
      <h2>{t("Generation queue · {n}", { n: jobs.length })}</h2>
      <small>
        {t(
          "Jobs and prompts are stored on this worker. It continues when you close the tab. Subscription tools run on your computer.",
        )}
      </small>
      {message && <p role="status">{message}</p>}
      <div className="flow">
        <button onClick={() => run(paused ? "resume" : "pause")}>
          {paused ? t("Resume queue") : t("Pause queue")}
        </button>
        {jobs.length === allJobs.length && (
          <button
            onClick={async () => {
              if (
                await ask({
                  title: t("Clear the queue?"),
                  body: t(
                    "All queued jobs and their results will be discarded.",
                  ),
                  confirm: t("Clear queue"),
                  danger: true,
                })
              )
                run("clear");
            }}
          >
            {t("Clear queue")}
          </button>
        )}
        {translated.length > 0 && (
          <button onClick={() => apply(translated)}>
            {plural(translated.length, {
              one: "Apply {n} translation",
              other: "Apply {n} translations",
            })}
          </button>
        )}
      </div>
      {show && (
        <div>
          <button onClick={() => preview.set("")}>{t("Close context")}</button>
          <pre className="preserve">{show}</pre>
        </div>
      )}
      <details>
        <summary>{t("Usage and performance")}</summary>
        {stats.map((x) => (
          <p key={x.model}>
            {x.model} ·{" "}
            {t(
              "{done}/{runs} completed · {ms} ms average · {chars} output characters",
              { done: x.successes, runs: x.runs, ms: x.ms, chars: x.chars },
            )}
          </p>
        ))}
      </details>
      {jobs.map((j) => (
        <section
          className="stack"
          key={j.id}
          role="group"
          aria-label={jobName(j)}
        >
          <strong>{jobName(j)}</strong>
          <small>
            {j.model} · {t(states[j.state] ?? j.state)}
          </small>
          {j.state === "ready" && (
            <>
              <textarea
                aria-label={t("Generated draft")}
                rows={6}
                value={value(j)}
                onChange={(e) => edit({ ...edits, [j.id]: e.target.value })}
              />
              {j.type === "Codex" &&
                entries(value(j)).map((item, i) => (
                  <button
                    key={i}
                    onClick={() =>
                      s.update((p) => {
                        const old = p.entries.find(
                          (x) =>
                            x.title.toLowerCase() === item.title.toLowerCase(),
                        );
                        if (old) {
                          if (!old.body.includes(item.body))
                            old.body += "\n" + item.body;
                        } else
                          p.entries.push({
                            id: id(),
                            title: item.title,
                            category: item.category,
                            body: item.body,
                            tags: [],
                            aliases: [],
                            manual: false,
                            always: false,
                          });
                      })
                    }
                  >
                    {t("Add facts · {title}", { title: item.title })}
                  </button>
                ))}
              {reviewing === j.id && (
                <Suspense fallback={null}>
                  <RevisionChanges
                    scene={
                      s.rows.find((r) => r.scene.id === j.scene)?.scene ??
                      nothing
                    }
                    answer={value(j)}
                    apply={(html) => applyRevision(j, html)}
                    cancel={() => review("")}
                  />
                </Suspense>
              )}
              <button
                hidden={reviewing === j.id}
                onClick={() => (j.line ? apply([j]) : save(j))}
              >
                {j.line
                  ? t("Apply translation")
                  : j.type === "Summary"
                    ? t("Use chapter recap")
                    : j.type === "Revision"
                      ? t("Accept revision")
                      : t("Save to snippets")}
              </button>
            </>
          )}
          {j.problem && (
            <>
              <small role="status">
                {t(recognise(j.problem, failures) ?? j.problem)}
              </small>
              <button onClick={() => run("retry", { id: j.id })}>
                {t("Retry job")}
              </button>
            </>
          )}
          <div className="flow">
            <button onClick={() => run("detail", { id: j.id })}>
              {t("View exact prompt")}
            </button>
            <button onClick={() => run("drop", { ids: [j.id] })}>
              {t("Discard")}
            </button>
          </div>
        </section>
      ))}
    </section>
  );
}
