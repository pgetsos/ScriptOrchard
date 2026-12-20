import {
  modelList,
  ollamaContext,
  recall,
  RevisionChanges,
} from "./generation";
import { ContextMeter } from "./ContextMeter";
import { ask } from "./ui";
import { book } from "./store";
import { gameContext } from "../server/graph";
import { useEffect, useRef, useState, useEffectEvent } from "react";
import type { Editor } from "@tiptap/react";
import { api, type Studio } from "./store";
import { id, outline, type Project, type Scene } from "../server/model";
import { streamText } from "./generation";
import { cloud } from "./Composer";
import { editorHTML, inlineContent } from "./markdown";
import { htmlText } from "./text";
export async function localModel() {
  const names = (await api<string[]>("models")).filter((x) => !cloud(x));
  const m = names.find((x) => x === localStorage.getItem("model")) || names[0];
  if (!m) throw Error("Connect local Ollama first.");
  return m;
}
export function Inline({
  editor,
  s,
  scene,
}: {
  editor: Editor;
  s: Studio;
  scene: string;
}) {
  const [hint, set] = useState<{
    text: string;
    x: number;
    y: number;
    at: number;
  }>();
  const latest = useRef(s);
  latest.current = s;
  useEffect(() => {
    let ctl = new AbortController(),
      timer: number;
    let draft: { text: string; at: number } | undefined;
    function clear() {
      ctl.abort();
      clearTimeout(timer);
      set(undefined);
      draft = undefined;
    }
    function key(e: KeyboardEvent) {
      if (!draft) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        clear();
      }
      if (
        e.key === "Tab" &&
        !e.shiftKey &&
        editor.state.selection.from === draft.at
      ) {
        e.preventDefault();
        e.stopPropagation();
        const text = draft.text;
        clear();
        // Keep emphasis from the suggestion as formatting, not asterisks.
        const content = inlineContent(text);
        if (content.length) editor.commands.insertContent(content);
      }
    }
    function update() {
      clear();
      if (!editor.isFocused || !editor.state.selection.empty) return;
      ctl = new AbortController();
      const { signal } = ctl;
      const before = editor.state.doc,
        at = editor.state.selection.from,
        prefix = before.textBetween(Math.max(0, at - 900), at, "\n");
      if (prefix.trim().length < 5) return;
      timer = window.setTimeout(async () => {
        try {
          const model = await localModel();
          const r = await streamText(
            {
              model,
              rev: await latest.current.save(),
              scene,
              chat: "",
              scope: "None",
              auto: false,
              extra: [],
              prompt:
                "Suggest only the next few words, without repeating the prefix. Prefix:\n" +
                prefix,
            },
            signal,
            () => {},
          );
          if (
            signal.aborted ||
            editor.isDestroyed ||
            !editor.isFocused ||
            editor.state.doc !== before ||
            at !== editor.state.selection.from
          )
            return;
          const spot = editor.view.coordsAtPos(at),
            text =
              (/\s$/.test(prefix) ? "" : " ") +
              r.content.trim().split("\n")[0].slice(0, 160);
          draft = { text, at };
          set({
            text,
            at,
            x: Math.max(4, Math.min(spot.left, innerWidth - 345)),
            y: Math.min(innerHeight - 105, spot.bottom + 3),
          });
        } catch (e) {
          if (!signal.aborted)
            set({
              text: "Autocomplete unavailable. Check local Ollama.",
              at,
              x: 16,
              y: 70,
            });
        }
      }, 1250);
    }
    editor.on("update", update);
    editor.on("blur", clear);
    const dom = editor.view.dom;
    dom.addEventListener("keydown", key, true);
    const cancel = () => {
      if (draft && editor.state.selection.from !== draft.at) clear();
    };
    editor.on("selectionUpdate", cancel);
    return () => {
      clear();
      dom.removeEventListener("keydown", key, true);
      editor.off("update", update);
      editor.off("blur", clear);
      editor.off("selectionUpdate", cancel);
    };
  }, [editor, scene]);
  return hint ? (
    <div className="hint" style={{ left: hint.x, top: hint.y }}>
      {hint.text}
      <small> Tab to insert · Esc to dismiss</small>
    </div>
  ) : null;
}
type Work = {
  type: string;
  scene: string;
  label: string;
  prompt: string;
  source?: string;
  line?: string;
  lang?: string;
  previous?: string;
  key?: string;
};
type Job = Work & {
  id: string;
  state: string;
  model: string;
  problem: string;
  answer: string;
};
type Stats = {
  model: string;
  runs: number;
  successes: number;
  ms: number;
  chars: number;
};
const agents = {
  "Co-writer":
    "Develop the scene using its existing premise and subtext. Keep events consistent.",
  "Dialogue editor":
    "Check speakers against learned facts and speech patterns. Polish pacing and subtext.",
  "Comedy specialist":
    "Improve sarcasm, surprise, timing and callbacks. Resist explaining jokes.",
  "Lore keeper":
    "Extract new facts and distinguish speculation from established lore.",
  "Continuity editor":
    "Find plot holes, contradictions and impossible character knowledge. Cite lines.",
  "Game designer":
    "Check choice agency, rewards, pacing, hidden dependencies and consequences.",
  Translator:
    "Localize dialogue idiomatically while preserving names, variables and jokes.",
};
const extract =
  "Extract characters, places, factions and lore with supporting facts from this scene. Return a JSON array only, each object with title, category and body strings. One item per subject. Use established spellings. Only new facts.";
const summarize =
  "Write a concise chapter recap with turning points, unresolved threads and changes to character knowledge. Return only the summary.";
const clean = (s: string) => htmlText(s).replace(/\s+/g, " ").trim();
/** A scene body as editor HTML, converting Markdown scenes. */
function sceneHTML(scene?: Scene) {
  if (!scene) return "";
  return scene.html ? scene.body : editorHTML(scene.body);
}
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
export function Workshop({ s }: { s: Studio }) {
  const [allJobs, queue] = useState<Job[]>([]),
    [paused, pause] = useState(false),
    [stats, metrics] = useState<Stats[]>([]),
    [models, modelsSet] = useState<string[]>([]),
    [model, choose] = useState(""),
    [lang, locale] = useState("el"),
    [profile, pick] = useState(""),
    [agent, select] = useState<keyof typeof agents>("Dialogue editor"),
    [prompt, type] = useState(
      "Identify dialogue that breaks character and suggest alternatives.",
    ),
    [note, info] = useState(""),
    [show, preview] = useState(""),
    [style, guide] = useState(false),
    [memory, remember] = useState(true),
    [edits, edit] = useState<Record<string, string>>({}),
    [reviewing, review] = useState(""),
    [contextSize, setContextSize] = useState(ollamaContext);
  const autoKey = "auto-team:" + book + ":" + s.user.name;
  const [auto, enable] = useState(localStorage.getItem(autoKey) || "");
  const assistant = s.p.assistants?.find((a) => a.id === profile);
  const current = s.page === "Workshop";
  const recent = useRef(s);
  recent.current = s;
  const busy = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  async function run(action = "list", data: object = {}) {
    try {
      const r = await api(
        "jobs",
        action === "list" ? "GET" : "POST",
        action === "list" ? undefined : { action, ...data },
      );
      if (r.messages) {
        preview(
          r.messages
            .map((m: any) => m.role.toUpperCase() + "\n" + m.content)
            .join("\n\n"),
        );
        return;
      }
      queue(r.jobs);
      pause(r.paused);
      metrics(r.stats);
    } catch (e: any) {
      info(e.message);
    }
  }
  const [checking, check] = useState(false);
  function refreshModels() {
    check(true);
    return modelList()
      .then(({ names, context }) => {
        modelsSet(names);
        setContextSize(context);
        choose((old) => (names.includes(old) ? old : names[0] || ""));
      })
      .catch(() => {
        modelsSet([]);
        choose("");
      })
      .finally(() => check(false));
  }
  const owner = s.user.role === "owner";
  const key = "notify:" + s.user.name;
  const [alerts, enableAlerts] = useState(localStorage.getItem(key) === "on");
  useEffect(() => {
    const refresh = () => enableAlerts(localStorage.getItem(key) === "on");
    window.addEventListener("orchard-notify", refresh);
    return () => window.removeEventListener("orchard-notify", refresh);
  }, [key]);
  useEffect(() => {
    if (!alerts || !owner) return;
    let disposed = false,
      seen: Set<string> | undefined;
    async function checkReady() {
      try {
        const { jobs } = await api<{ jobs: Job[] }>("jobs");
        if (disposed) return;
        const ready = new Set(
          jobs
            .filter(
              (j) =>
                j.state === "ready" &&
                (s.gameTools || (!j.line && j.type !== "playtest")),
            )
            .map((j) => j.id),
        );
        const fresh = seen && Array.from(ready).some((id) => !seen!.has(id));
        seen = ready;
        if (fresh) {
          if (window.orchard) await window.orchard.jobDone();
          else if (
            "Notification" in window &&
            Notification.permission === "granted"
          )
            new Notification("Script Orchard", {
              body: "New results are ready in Workshop.",
            });
        }
      } catch {
        /* Notifications must never interrupt editing. */
      }
      if (!disposed) timer = window.setTimeout(checkReady, 10000);
    }
    let timer: number;
    void checkReady();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [alerts, owner, s.gameTools]);
  if (!s.gameTools && agent === "Game designer") select("Dialogue editor");
  useEffect(() => {
    if (!current || !owner) return;
    void run();
    void refreshModels();
    const timer = setInterval(() => void run(), 3000);
    return () => clearInterval(timer);
  }, [current, owner]);
  const task = (row: typeof s.row, kind: string): Work => {
    const original = row.scene.body;
    return {
      type: kind,
      scene: row.scene.id,
      source: original,
      label: row.n + "." + (row.si + 1) + " " + row.scene.title + " · " + kind,
      prompt:
        kind === "Codex"
          ? extract
          : [
              agents[agent],
              assistant?.body,
              prompt,
              style
                ? "Infer and match the style of the writer’s sample below. Keep sentence rhythm, idioms and comic timing.\n" +
                  s.rows
                    .slice(0, s.rows.indexOf(row) + 1)
                    .map((r) => clean(r.scene.body))
                    .join("\n")
                    .slice(-3800)
                : "",
              kind === "Revision"
                ? "Return only the full revised scene in Markdown, with no commentary."
                : "",
            ]
              .filter(Boolean)
              .join("\n"),
    };
  };
  function chapter(row: typeof s.row): Work {
    const source = row.chapter.scenes.map((x) => x.body).join("\n");
    return {
      label: "Chapter " + row.n + " summary",
      type: "Summary",
      scene: row.chapter.scenes.at(-1)!.id,
      source,
      prompt: summarize + "\n" + clean(source),
    };
  }
  async function submit(tasks: Work[], mode = "enqueue", chosen = model) {
    if (!tasks.length || !chosen)
      return info("Choose an available model and at least one source.");
    if (
      mode === "enqueue" &&
      cloud(chosen) &&
      !(await ask({
        title: "Send to " + chosen + "?",
        body:
          tasks.length +
          (tasks.length === 1 ? " request" : " requests") +
          " with scene context and selected material will be sent.",
        confirm: "Send",
      }))
    )
      return;
    if (busy.current) return;
    busy.current = true;
    setSubmitting(true);
    try {
      const rev = await s.save();
      const work = [];
      for (const t of tasks) {
        const hits =
          memory && !t.line && mode !== "automatic"
            ? await recall((t.source || t.prompt).slice(0, 800), rev, t.scene)
            : null;
        work.push({
          ...t,
          memory: hits?.hits
            .map((h) => h.label + "\n" + h.text)
            .join("\n\n")
            .slice(0, 7500),
        });
      }
      info(
        mode === "preview"
          ? "Preview ready"
          : work.length + " requests submitted",
      );
      await run(mode === "preview" ? mode : "enqueue", {
        tasks: work,
        rev,
        model: chosen,
      });
    } catch (e: any) {
      info(e.message);
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }
  const changed = useRef<Map<string, string> | null>(null);
  if (!changed.current)
    changed.current = new Map(
      s.rows.map((r) => [r.scene.id, r.scene.body + "|" + r.scene.status]),
    );
  const queueChanges = useEffectEvent(() => {
    const work: Work[] = [];
    const chapters = new Set<string>();
    for (const r of s.rows) {
      const key = r.scene.body + "|" + r.scene.status;
      if (changed.current!.get(r.scene.id) === key) continue;
      changed.current!.set(r.scene.id, key);
      if (!clean(r.scene.body)) continue;
      work.push({ ...task(r, "Codex"), key: "facts:" + r.scene.id });
      if (
        !chapters.has(r.chapter.id) &&
        r.chapter.scenes.every((x) => x.status === "Complete")
      ) {
        work.push({ ...chapter(r), key: "summary:" + r.chapter.id });
        chapters.add(r.chapter.id);
      }
    }
    if (work.length) void submit(work, "automatic", auto);
  });
  useEffect(() => {
    if (!auto || !owner) return;
    const timer = setTimeout(() => queueChanges(), 12000);
    return () => clearTimeout(timer);
  }, [auto, owner, s.p.acts]);
  function translations() {
    const tasks = (s.p.game?.lines || []).flatMap((l) =>
      [l, ...l.choices]
        .filter(
          (t) =>
            t.text.trim() &&
            (!t.translations[lang]?.trim() ||
              t.translatedFrom?.[lang] !== t.text),
        )
        .map((t) => ({
          type: "Translation",
          label: lang + " · " + t.text,
          scene:
            s.rows.find((r) => r.scene.id === l.scene)?.scene.id ||
            s.row.scene.id,
          line: t.id,
          lang,
          source: t.text,
          previous: t.translations[lang],
          prompt:
            agents.Translator +
            " Return only the translated source in " +
            lang +
            ". Glossary: " +
            (s.p.glossary || "") +
            "\nSpeaker: " +
            ("speaker" in t ? t.speaker : "Player") +
            "\nSituation: " +
            l.text +
            "\nSource: " +
            t.text,
        })),
    );
    void submit(tasks);
  }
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
        (j.type === "Revision"
          ? row.scene.body
          : row.chapter.scenes.map((x) => x.body).join("\n")) !== j.source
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
          date: new Date().toISOString().slice(0, 10),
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
  if (!current) return null;
  if (s.user.role !== "owner")
    return <p>The background worker is available to the workspace owner.</p>;
  const jobs = s.gameTools
    ? allJobs
    : allJobs.filter((job) => !job.line && job.type !== "playtest");
  const translated = jobs.filter((j) => j.line && j.state === "ready");
  return (
    <div className="game scroll">
      <div className="twins">
        <section className="stack">
          <h2>Writing team</h2>
          <small>
            These profiles are also available in the writing assistant.
          </small>
          <select
            aria-label="Profile"
            value={profile}
            onChange={(e) => pick(e.target.value)}
          >
            <option value="">Default editor</option>
            {s.p.assistants?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </select>
          <button
            onClick={() => {
              const key = id();
              s.update((p) =>
                (p.assistants ??= []).push({
                  id: key,
                  title: "New editor",
                  body: "",
                }),
              );
              pick(key);
            }}
          >
            New assistant
          </button>
          {assistant && (
            <>
              <label>
                Assistant name
                <input
                  value={assistant.title}
                  onChange={(e) =>
                    s.update(
                      (p) =>
                        (p.assistants!.find((x) => x.id === profile)!.title =
                          e.target.value),
                    )
                  }
                />
              </label>
              <label>
                Role and instructions
                <textarea
                  value={assistant.body}
                  rows={4}
                  onChange={(e) =>
                    s.update(
                      (p) =>
                        (p.assistants!.find((x) => x.id === profile)!.body =
                          e.target.value),
                    )
                  }
                />
              </label>
              <button
                onClick={() => {
                  s.update(
                    (p) =>
                      (p.assistants = p.assistants!.filter(
                        (x) => x.id !== profile,
                      )),
                  );
                  pick("");
                }}
              >
                Remove profile
              </button>
            </>
          )}

          <label>
            Specialist
            <select
              aria-label="Specialist"
              value={agent}
              onChange={(e) => select(e.target.value as keyof typeof agents)}
            >
              {Object.keys(agents)
                .filter((a) => s.gameTools || a !== "Game designer")
                .map((a) => (
                  <option key={a}>{a}</option>
                ))}
            </select>
          </label>
          <small>{agents[agent]}</small>
          <label>
            Worker model
            <select
              aria-label="Worker model"
              disabled={!models.length || checking}
              value={model}
              onChange={(e) => choose(e.target.value)}
            >
              {!models.length && (
                <option value="">
                  {checking ? "Checking connections…" : "No model connected"}
                </option>
              )}
              {models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          {!model && (
            <div className="model-help">
              <p>
                {window.orchard
                  ? "Sign in to Codex or Claude on this computer"
                  : "Use the Desktop Bridge for Codex or Claude"}
                , or connect an Ollama writing model. Your manuscript and
                planning tools work without AI.
              </p>
              {s.user.role === "owner" && (
                <button onClick={() => s.open("Connect AI")}>Connect AI</button>
              )}
              <button disabled={checking} onClick={refreshModels}>
                Refresh models
              </button>
            </div>
          )}
          <label>
            <input
              type="checkbox"
              checked={style}
              onChange={(e) => guide(e.target.checked)}
            />
            Match my writing using earlier prose
          </label>
          <label>
            <input
              type="checkbox"
              checked={memory}
              onChange={(e) => remember(e.target.checked)}
            />
            Retrieve earlier story context
          </label>
          <label>
            Scene task
            <textarea
              rows={4}
              aria-label="Scene task"
              value={prompt}
              onChange={(e) => type(e.target.value)}
            />
          </label>
          <fieldset
            style={{ padding: 0, margin: 0, border: 0, minWidth: 0 }}
            disabled={!model || submitting}
            className="flow"
          >
            <button onClick={() => submit([task(s.row, "Review")])}>
              Run for current scene
            </button>
            <button onClick={() => submit([task(s.row, "Review")], "preview")}>
              Preview context
            </button>
            <button
              onClick={() => submit(s.rows.map((r) => task(r, "Review")))}
            >
              Queue all scenes
            </button>
            <button
              onClick={() =>
                submit(
                  s.rows
                    .filter((r) => r.chapter.id === s.row.chapter.id)
                    .map((r) => task(r, "Revision")),
                )
              }
            >
              Propose chapter edits
            </button>
            <button onClick={() => submit([task(s.row, "Codex")])}>
              Extract Codex
            </button>
            <button onClick={() => submit([chapter(s.row)])}>
              Summarize chapter
            </button>
          </fieldset>
          {model && (
            <ContextMeter
              s={s}
              model={model}
              context={contextSize}
              request={{
                scene: s.row.scene.id,
                scope: "Scene",
                prompt: task(s.row, "Review").prompt,
                extra: [],
                auto: true,
                previous: true,
                future: false,
              }}
              note={
                "For the current scene." +
                (memory
                  ? " Retrieved story context adds up to about 1,900 tokens."
                  : "")
              }
            />
          )}
          {submitting && <small role="status">Preparing context…</small>}
          {s.row.chapter.recap && <p>{s.row.chapter.recap}</p>}
          <label>
            <input
              type="checkbox"
              checked={!!auto}
              disabled={!auto && !model}
              onChange={async (e) => {
                const checked = e.target.checked;
                if (
                  checked &&
                  !(await ask({
                    title: "Send scenes automatically?",
                    body:
                      "Changed scenes and completed chapters will be sent to " +
                      model +
                      " for Codex suggestions and summaries after editing pauses.",
                    confirm: "Turn on",
                  }))
                )
                  return;
                const m = checked ? model : "";
                localStorage.setItem(autoKey, m);
                enable(m);
                changed.current = new Map(
                  s.rows.map((r) => [
                    r.scene.id,
                    r.scene.body + "|" + r.scene.status,
                  ]),
                );
              }}
            />
            Auto-extract facts and summarize completed chapters{" "}
            {auto && " · " + auto}
          </label>
          {s.gameTools && (
            <>
              <h3>Playtester</h3>
              <div className="flow">
                {["Cautious", "Curious", "Impatient"].map((persona) => (
                  <button
                    key={persona}
                    disabled={!model || submitting || !s.p.game?.lines.length}
                    onClick={() =>
                      submit([
                        {
                          type: "playtest",
                          label: persona + " player",
                          scene: s.row.scene.id,
                          prompt:
                            "Simulate a " +
                            persona +
                            " player choosing from these conversations. Respect state and prerequisites. Give line IDs, a path and likely issues. Flag uncertainty. " +
                            gameContext(s.p.game),
                        },
                      ])
                    }
                  >
                    {persona}
                  </button>
                ))}
              </div>
              <h3>Localization</h3>
              <input
                aria-label="Target locale"
                value={lang}
                onChange={(e) => locale(e.target.value)}
              />
              <label>
                Translation glossary
                <textarea
                  rows={4}
                  value={s.p.glossary || ""}
                  onChange={(e) =>
                    s.update((p) => (p.glossary = e.target.value))
                  }
                />
              </label>
              <button
                disabled={
                  !model ||
                  submitting ||
                  !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang)
                }
                onClick={translations}
              >
                Translate missing or outdated lines
              </button>
            </>
          )}
        </section>
        <section className="stack">
          <h2>Generation queue · {jobs.length}</h2>
          <small>
            Jobs and prompts are stored on this worker. It continues when you
            close the tab. Subscription tools run on your computer.
          </small>
          {note && <p role="status">{note}</p>}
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
              <button onClick={() => preview("")}>Close context</button>
              <pre className="preserve">{show}</pre>
            </div>
          )}
          <details>
            <summary>Usage and performance</summary>
            {stats.map((x) => (
              <p key={x.model}>
                {x.model} · {x.successes}/{x.runs} completed · {x.ms} ms average
                · {x.chars} output characters
              </p>
            ))}
          </details>
          {jobs.map((j) => (
            <section className="stack" key={j.id}>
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
                                x.title.toLowerCase() ===
                                item.title.toLowerCase(),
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
                    <RevisionChanges
                      original={sceneHTML(
                        s.rows.find((r) => r.scene.id === j.scene)?.scene,
                      )}
                      revised={editorHTML(value(j))}
                      apply={(html) => applyRevision(j, html)}
                      cancel={() => review("")}
                    />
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
                  <small>{j.problem}</small>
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
      </div>
    </div>
  );
}
