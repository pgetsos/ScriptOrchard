import { lazy, Suspense, useState } from "react";
import { id, outline, type Project } from "../shared/model";
import { visibleJob } from "./AutoTeam";
import { useKept } from "./kept";
import { ask } from "./ui";
import { today, type Studio } from "./store";
import type { useWorkshop } from "./useWorkshop";
import { note, preview, run } from "./workQueue";
import { chapterSource, type Job } from "./workTasks";

const RevisionChanges = lazy(() =>
  import("./RevisionChanges").then((m) => ({ default: m.RevisionChanges })),
);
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
      const t = rows(s.latest.current).find((t) => t.id === j.line);
      return (
        t &&
        t.text === j.source &&
        t.translations[j.lang!] === j.previous &&
        value(j)?.trim()
      );
    });
    s.update((p) => {
      const a = rows(p);
      for (const j of valid) {
        const t = a.find((t) => t.id === j.line)!;
        t.translations[j.lang!] = value(j).trim();
        (t.translatedFrom ??= {})[j.lang!] = t.text;
      }
    });
    await finish(valid);
    info(valid.length + " applied. Changed sources stay queued for review.");
  }
  async function finish(items: Job[]) {
    try {
      await s.save();
      await run("drop", { ids: items.map((x) => x.id) });
    } catch (e: any) {
      info(e.message);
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
        return info("Source changed. Review before replacing.");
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
      return info("Source changed. Review before replacing.");
    s.update((p) => {
      const x = outline(p).find((r) => r.scene.id === j.scene)?.scene;
      if (!x) return;
      (x.drafts ??= []).push({
        id: id(),
        title: "Before AI revision",
        html: x.html,
        body: x.body,
      });
      x.body = html;
      x.html = true;
    });
    review("");
    info("Revision applied. The previous text is in Drafts.");
    void finish([j]);
  }
  const { jobs: allJobs, paused, stats } = state;
  const jobs = allJobs.filter((j) => visibleJob(s, j));
  const translated = jobs.filter((j) => j.line && j.state === "ready");
  return (
    <section className="stack">
      <h2>Generation queue · {jobs.length}</h2>
      <small>
        Jobs and prompts are stored on this worker. It continues when you close
        the tab. Subscription tools run on your computer.
      </small>
      {message && <p role="status">{message}</p>}
      <div className="flow">
        <button onClick={() => run(paused ? "resume" : "pause")}>
          {paused ? "Resume queue" : "Pause queue"}
        </button>
        {jobs.length === allJobs.length && (
          <button
            onClick={async () => {
              if (
                await ask({
                  title: "Clear the queue?",
                  body: "All queued jobs and their results will be discarded.",
                  confirm: "Clear queue",
                  danger: true,
                })
              )
                run("clear");
            }}
          >
            Clear queue
          </button>
        )}
        {translated.length > 0 && (
          <button onClick={() => apply(translated)}>
            Apply {translated.length} translations
          </button>
        )}
      </div>
      {show && (
        <div>
          <button onClick={() => preview.set("")}>Close context</button>
          <pre className="preserve">{show}</pre>
        </div>
      )}
      <details>
        <summary>Usage and performance</summary>
        {stats.map((x) => (
          <p key={x.model}>
            {x.model} · {x.successes}/{x.runs} completed · {x.ms} ms average ·{" "}
            {x.chars} output characters
          </p>
        ))}
      </details>
      {jobs.map((j) => (
        <section className="stack" key={j.id} role="group" aria-label={j.label}>
          <strong>{j.label}</strong>
          <small>
            {j.model} · {j.state}
          </small>
          {j.state === "ready" && (
            <>
              <textarea
                aria-label="Generated draft"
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
                    Add facts · {item.title}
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
                  ? "Apply translation"
                  : j.type === "Summary"
                    ? "Use chapter recap"
                    : j.type === "Revision"
                      ? "Accept revision"
                      : "Save to snippets"}
              </button>
            </>
          )}
          {j.problem && (
            <>
              <small role="status">{j.problem}</small>
              <button onClick={() => run("retry", { id: j.id })}>
                Retry job
              </button>
            </>
          )}
          <div className="flow">
            <button onClick={() => run("detail", { id: j.id })}>
              View exact prompt
            </button>
            <button onClick={() => run("drop", { ids: [j.id] })}>
              Discard
            </button>
          </div>
        </section>
      ))}
    </section>
  );
}
