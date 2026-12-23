import { Summary } from "./Summary";
import { ask, notify, sceneLabel } from "./ui";
import { BeatEditor, openOverview } from "./SceneOverview";
import { scenePlace } from "./scenes";
import { Analysis } from "./Reading";
import { Cork } from "./Cork";
import { moveNotice, placeScene } from "./moves";
import { Insights } from "./Insights";
import { Pacing } from "./Pacing";
import { Threads } from "./PlotThreads";
import { boardViews, offers } from "./pages";
import { ownText } from "./direction";
import { useState, useEffect, useId, useMemo, useDeferredValue } from "react";
import { api, book, recentBooks, type Studio } from "./store";
import { Virtual } from "./Virtual";
import { saveAndLeave } from "./leaving";
import { projectAddress } from "./route";
import {
  outline,
  newScene,
  untouched,
  type Scene,
  type Project,
  type Position,
} from "../shared/model";
import { continuity } from "../shared/game";
import { diffWords } from "diff";
import {
  ArrowRight,
  BookOpen,
  FilePlus,
  FolderOpen,
  GripVertical,
  Plus,
  Server,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { openDesktopFile } from "./desktopMenu";
import { nameMatcher } from "./names";
import {
  everyWord,
  excerpt,
  lowerText,
  sceneText,
  wordCount,
} from "../shared/text";
import { FindReplace } from "./FindReplace";
import { modelList, preference } from "./generation";
import { assess, requestParts, scopeText } from "./tokens";
const label = (r: Position) => sceneLabel(r);
const plain = (s: Scene) => sceneText(s);
/** Open details elements, so their content renders only while visible. */
function useOpen() {
  const [open, set] = useState(new Set<string>());
  const toggle =
    (key: string) => (ev: React.SyntheticEvent<HTMLDetailsElement>) => {
      const value = ev.currentTarget.open;
      set((previous) => {
        if (previous.has(key) === value) return previous;
        const next = new Set(previous);
        if (value) next.add(key);
        else next.delete(key);
        return next;
      });
    };
  return [open, toggle] as const;
}
export function Board({ s }: { s: Studio }) {
  const { board, setBoard } = s;
  // Summaries are notes of the writers. Readers see how a scene starts.
  const summary = (scene: Scene) =>
    s.user.role === "viewer" ? excerpt(scene) : scene.summary;
  const [arranging, arrange] = useState(new Set<string>());
  const [detailed, showDetails] = useOpen();
  const needle = useDeferredValue(board.search.trim().toLowerCase());
  // One shared matcher, rebuilt only when names or aliases change. Scene text
  // and its matches are cached by body, so an edit rescans only that scene.
  const matcher = nameMatcher(s.p.entries);
  const indexed = useMemo(
    () =>
      s.rows.map((r) => {
        const x = r.scene;
        const hit = new Set([...(x.cast || []), ...matcher.find(everyWord(x))]);
        const cast = hit.size ? s.p.entries.filter((e) => hit.has(e.id)) : [];
        const status = x.status || "Planned";
        return {
          r,
          cast,
          status,
          words: wordCount(x),
          body: lowerText(x),
          keywords: [
            label(r),
            r.act.title,
            r.chapter.title,
            x.summary,
            x.beats,
            x.labels,
            x.threads,
            scenePlace(s.p, x)?.title || x.location,
            ...cast.flatMap((e) => [e.title, ...e.aliases]),
          ]
            .join(" ")
            .toLowerCase(),
        };
      }),
    [s.rows, s.p, matcher],
  );
  const matches = indexed.filter(
    (x) =>
      (!board.status || board.status === x.status) &&
      (x.keywords.includes(needle) || x.body.includes(needle)),
  );
  const filtered = !!(needle || board.status);
  const reset = () => setBoard({ ...board, status: "", search: "" });
  const charts = board.view === "Pacing" || board.view === "Threads";
  const statuses = ["Planned", "Draft", "Review", "Complete"];
  const chapters = s.p.acts.flatMap((a) => a.chapters);
  const viewer = s.user.role === "viewer";
  function move(key: string, to: string, before = "") {
    // A drop where the card already was moves nothing.
    if (viewer || !placeScene(structuredClone(s.p), key, to, before)) return;
    s.undoable(moveNotice(s.p, key, to), (p) => placeScene(p, key, to, before));
  }
  return (
    <>
      <div className="flow modes board-tools">
        <div className="board-switch" role="group" aria-label="Board view">
          {boardViews
            .filter((view) => offers(s, "Board", view))
            .map((view) => (
              <button
                key={view}
                aria-label={view === "Outline" ? "Outline view" : view}
                aria-pressed={board.view === view}
                onClick={() => setBoard({ ...board, view })}
              >
                {view}
              </button>
            ))}
        </div>
        {!charts && (
          <>
            <input
              type="search"
              aria-label="Search scenes"
              placeholder="Search scenes, cast, labels…"
              value={board.search}
              onChange={(e) => setBoard({ ...board, search: e.target.value })}
            />
            <select
              aria-label="Filter scenes by status"
              value={board.status}
              onChange={(e) => setBoard({ ...board, status: e.target.value })}
            >
              <option value="">All statuses</option>
              {statuses.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <small role="status">
              {matches.length} of {indexed.length}{" "}
              {indexed.length === 1 ? "scene" : "scenes"}
            </small>
            {filtered && <button onClick={reset}>Clear filters</button>}
          </>
        )}
      </div>
      {board.view === "Pacing" ? (
        <div className="scroll game">
          <Pacing s={s} />
        </div>
      ) : board.view === "Threads" ? (
        <div className="scroll game">
          <Threads s={s} />
        </div>
      ) : !matches.length ? (
        <div className="empty">
          <h2>No matching scenes</h2>
          <p>Try a different title, character, phrase or status.</p>
        </div>
      ) : board.view === "Corkboard" ? (
        <Cork s={s} visible={new Set(matches.map((x) => x.r.scene.id))} />
      ) : board.view === "Outline" ? (
        <div className="scroll outline-list">
          {matches.map(({ r, status, words }, i) => (
            <section key={r.scene.id}>
              {matches[i - 1]?.r.chapter !== r.chapter && (
                <h2>
                  Act {r.ai + 1} · Chapter {r.n}
                  {r.chapter.title && " — " + r.chapter.title}
                </h2>
              )}
              <button onClick={() => s.go(r.scene.id)}>
                <span>
                  <strong>{label(r)}</strong>
                </span>
                <small>
                  {status} · {words.toLocaleString()}{" "}
                  {words === 1 ? "word" : "words"}
                </small>
                <ArrowRight />
              </button>
              <Summary
                sceneId={r.scene.id}
                text={summary(r.scene) || r.scene.beats || ""}
              />
            </section>
          ))}
        </div>
      ) : (
        <div className="board">
          {chapters.map((c, i) => {
            const visible = matches.filter((x) => x.r.chapter === c);
            if (!visible.length) return null;
            return (
              <div
                className="column"
                key={c.id}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  move(e.dataTransfer.getData("text/plain"), c.id);
                }}
              >
                <div className="flow">
                  <strong>Chapter {i + 1}</strong>
                  <small>
                    {visible.length} {visible.length === 1 ? "scene" : "scenes"}{" "}
                    ·{" "}
                    {visible
                      .reduce((sum, x) => sum + x.words, 0)
                      .toLocaleString()}{" "}
                    words
                  </small>
                  {!viewer && (
                    <button
                      title="New scene"
                      onClick={() => {
                        reset();
                        s.update((p) =>
                          p.acts
                            .flatMap((a) => a.chapters)
                            [i].scenes.push(newScene()),
                        );
                      }}
                    >
                      <Plus />
                    </button>
                  )}
                </div>
                {c.title && <h2>{c.title}</h2>}
                {visible.map(({ r, cast, words }) => {
                  const x = r.scene;
                  const edit = (patch: Partial<Scene>) =>
                    s.update((p) =>
                      Object.assign(
                        outline(p).find((y) => y.scene.id === x.id)!.scene,
                        patch,
                      ),
                    );
                  return (
                    <section
                      key={x.id}
                      draggable={s.user.role !== "viewer"}
                      onDragStart={(e) =>
                        e.dataTransfer.setData("text/plain", x.id)
                      }
                      onDrop={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        move(e.dataTransfer.getData("text/plain"), c.id, x.id);
                      }}
                    >
                      <div className="flow">
                        <GripVertical />
                        <button onClick={() => s.go(x.id)}>
                          {label(r)}
                          <ArrowRight />
                        </button>
                      </div>
                      <select
                        aria-label="Status"
                        disabled={viewer}
                        value={x.status || "Planned"}
                        onChange={(e) => edit({ status: e.target.value })}
                      >
                        {statuses.map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                      <Summary
                        sceneId={x.id}
                        text={summary(x)}
                        onChange={
                          s.user.role === "viewer"
                            ? undefined
                            : (value) => edit({ summary: value })
                        }
                      />
                      {!!x.target && (
                        <div className="scene-target">
                          <meter
                            aria-label={
                              "Scene word target: " +
                              words.toLocaleString() +
                              " of " +
                              x.target.toLocaleString() +
                              " words"
                            }
                            min={0}
                            max={x.target}
                            value={Math.min(words, x.target)}
                          />
                          {words.toLocaleString()} / {x.target.toLocaleString()}
                        </div>
                      )}
                      <small>
                        {words.toLocaleString()} words
                        {[
                          scenePlace(s.p, x)?.title || x.location,
                          ...cast.map((e) => e.title),
                          x.labels,
                        ]
                          .filter(Boolean)
                          .map((v) => " · " + v)
                          .join("")}
                      </small>
                      {s.gameTools && (
                        <>
                          <button
                            className="link-entry"
                            onClick={() => openOverview(s, x.id)}
                          >
                            Open scene overview
                          </button>
                          {/* Beats and plans stay with the writers. */}
                          {!viewer && (
                            <details
                              onToggle={(ev) => {
                                const open = ev.currentTarget.open;
                                arrange((previous) => {
                                  const next = new Set(previous);
                                  if (open) next.add(x.id);
                                  else next.delete(x.id);
                                  return next;
                                });
                              }}
                            >
                              <summary>Arrange beats and prerequisites</summary>
                              {arranging.has(x.id) && (
                                <BeatEditor s={s} scene={x} />
                              )}
                            </details>
                          )}
                        </>
                      )}
                      {!viewer && (
                        <details
                          data-remember={"details:" + x.id}
                          onToggle={showDetails(x.id)}
                        >
                          <summary>Scene details</summary>
                          {detailed.has(x.id) && (
                            <>
                              {(
                                [
                                  "title",
                                  "location",
                                  "labels",
                                  "threads",
                                  "beats",
                                ] as const
                              ).map((k) => (
                                <label key={k}>
                                  {
                                    {
                                      title: "Title",
                                      location: "Location",
                                      labels: "Labels",
                                      threads: "Plot threads",
                                      beats: "Scene beats",
                                    }[k]
                                  }
                                  <textarea
                                    {...ownText(s.p)}
                                    rows={k === "beats" ? 4 : 1}
                                    value={
                                      k === "location"
                                        ? scenePlace(s.p, x)?.title ||
                                          x.location ||
                                          ""
                                        : x[k] || ""
                                    }
                                    readOnly={s.user.role === "viewer"}
                                    onChange={(e) =>
                                      edit({ [k]: e.target.value })
                                    }
                                  />
                                </label>
                              ))}
                              <label>
                                Word target
                                <input
                                  type="number"
                                  min={0}
                                  step={50}
                                  value={x.target || 0}
                                  readOnly={s.user.role === "viewer"}
                                  onChange={(e) => {
                                    const value = Math.max(
                                      0,
                                      Math.round(Number(e.target.value) || 0),
                                    );
                                    s.update((p) => {
                                      const y = outline(p).find(
                                        (y) => y.scene.id === x.id,
                                      )!.scene;
                                      if (value) y.target = value;
                                      else delete y.target;
                                    });
                                  }}
                                />
                              </label>
                              <details onToggle={showDetails("cast:" + x.id)}>
                                <summary>Assign cast</summary>
                                {detailed.has("cast:" + x.id) &&
                                  s.p.entries.map((e) => (
                                    <label key={e.id}>
                                      <input
                                        type="checkbox"
                                        checked={!!x.cast?.includes(e.id)}
                                        onChange={(ev) =>
                                          edit({
                                            cast: ev.target.checked
                                              ? [...(x.cast || []), e.id]
                                              : x.cast?.filter(
                                                  (k) => k !== e.id,
                                                ),
                                          })
                                        }
                                      />
                                      {e.title}
                                    </label>
                                  ))}
                              </details>
                              <label>
                                Move to chapter
                                <select
                                  value={c.id}
                                  onChange={(e) => move(x.id, e.target.value)}
                                >
                                  {chapters.map((ch, j) => (
                                    <option key={ch.id} value={ch.id}>
                                      {j + 1} {ch.title}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </>
                          )}
                        </details>
                      )}
                    </section>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
/**
 * Warn before the lore check sends a manuscript larger than the chosen
 * model's context window. Resolves false when the writer cancels.
 */
async function loreCheckFits(s: Studio, scene: string) {
  const { names, context } = await modelList().catch(() => ({
    names: [] as string[],
    context: 16384,
  }));
  const preferred = preference("Check consistency with lore").preferred;
  const model =
    [preferred, localStorage.getItem("model") || ""].find((m) =>
      names.includes(m),
    ) ||
    names[0] ||
    "";
  if (!model) return true;
  const q = {
    scene,
    scope: "Full manuscript",
    prompt: s.promptBody("Check consistency with lore"),
    extra: [],
    auto: true,
    characters: true,
    lore: true,
    previous: true,
    future: true,
  };
  const script = scopeText(s.p, q, sceneText);
  const matcher = nameMatcher(s.p.entries);
  const { total } = requestParts(s.p, q, script, new Set(matcher.find(script)));
  const fit = assess(total, model, context);
  if (!fit.over) return true;
  return ask({
    title: "The manuscript is too long for " + model,
    body:
      "The full manuscript with its Codex context is about " +
      total.toLocaleString() +
      " tokens, but " +
      model +
      " can read about " +
      fit.limit.toLocaleString() +
      ". The request would fail or lose text. Continue to choose a smaller scope or another model before generating.",
    confirm: "Continue",
  });
}
export function Desk({ s }: { s: Studio }) {
  const data = useMemo(
      () => s.rows.map((r) => ({ ...r, words: wordCount(r.scene) })),
      [s.rows],
    ),
    total = data.reduce((n, r) => n + r.words, 0),
    most = Math.max(1, ...data.map((x) => x.words)),
    issues = useMemo(() => continuity(s.analysisProject), [s.analysisProject]);
  return (
    <div className="desk scroll">
      <div className="twins">
        <section>
          <h2>Writing statistics</h2>
          <Analysis s={s} />
          <p className="total">{total.toLocaleString()} words</p>
          <small>
            {Math.ceil(total / 210)} min read ·{" "}
            {data.filter((x) => x.scene.status === "Complete").length} of{" "}
            {data.length} scenes complete
            {s.gameTools &&
              " · " + (s.p.game?.lines.length || 0) + " dialogue lines"}
          </small>
          <Virtual
            items={data}
            itemKey={(r) => r.scene.id}
            estimate={38}
            label="Words in each scene"
            className="meters"
          >
            {(r) => (
              <button className="meter" onClick={() => s.go(r.scene.id)}>
                <span>{label(r)}</span>
                <meter min={0} max={most} value={r.words} />
                {r.words}
              </button>
            )}
          </Virtual>
          <h2>Continuity</h2>
          {issues.length ? (
            issues.map((x) => <p key={x}>{x}</p>)
          ) : (
            <small>No conflicting fields or broken references found.</small>
          )}
          {s.user.role !== "viewer" && (
            <button
              onClick={async () => {
                const scene = data.at(-1)!.scene.id;
                if (!(await loreCheckFits(s, scene))) return;
                s.compose({
                  title: "Check consistency with lore",
                  scene,
                  scope: "Full manuscript",
                });
              }}
            >
              <Sparkles />
              Check script against lore
            </button>
          )}
        </section>
        <FindReplace s={s} />
        <Insights s={s} />{" "}
      </div>
    </div>
  );
}
export function Compare({
  gameTools,
  before,
  after,
}: {
  gameTools: boolean;
  before: Project;
  after: Project;
}) {
  const snapshot = (p: Project) =>
    [
      p.title,
      p.author,
      ...outline(p).map((r) =>
        [
          r.act.title,
          r.chapter.title,
          r.scene.title,
          r.scene.summary,
          everyWord(r.scene),
        ].join("\n"),
      ),
      ...[...p.entries, ...p.snippets].map((x) => x.title + "\n" + x.body),
      ...(gameTools ? [JSON.stringify(p.game || {})] : []),
    ].join("\n\n");
  const changes = diffWords(snapshot(before), snapshot(after), {
    timeout: 400,
  });
  return (
    <details>
      <summary>Compare manuscript and notes with current version</summary>
      <div className="preserve">
        {changes
          ? changes.map((d, i) =>
              d.added ? (
                <ins key={i}>{d.value}</ins>
              ) : d.removed ? (
                <del key={i}>{d.value}</del>
              ) : (
                d.value
              ),
            )
          : "Too many differences for an inline comparison."}
      </div>
    </details>
  );
}
type Listing = {
  id: string;
  title: string;
  universe: string;
  words?: number;
  edited?: string;
  untouched?: boolean;
};
function StartOption({
  icon: Icon,
  title,
  detail,
  id,
  expanded,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
  id?: string;
  /** Set when the button opens a card below. */
  expanded?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const note = useId();
  return (
    <button
      className="start-option"
      id={id}
      aria-describedby={note}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon aria-hidden="true" />
      <span>
        <strong>{title}</strong>
        {/* Read as the description, so the name stays short. */}
        <small id={note} aria-hidden="true">
          {detail}
        </small>
      </span>
    </button>
  );
}
export function ProjectsPage({ s }: { s: Studio }) {
  const owner = s.user.role === "owner";
  const [compare, preview] = useState<Project>();
  const [projects, list] = useState<Listing[]>(),
    [title, type] = useState(""),
    [creating, start] = useState(false),
    [template, pickTemplate] = useState(
      s.preset === "screen" ? "screenplay" : "blank",
    ),
    [matchTemplate, setMatch] = useState(true),
    [share, toggle] = useState(false),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [renaming, rename] = useState<{ id: string; value: string }>(),
    [deleting, remove] = useState<{ id: string; typed: string }>();
  const refresh = () =>
    api<Listing[]>("projects")
      .then(list)
      .catch((e) => fail(e.message));
  useEffect(() => {
    void refresh();
  }, []);
  async function run(fn: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e: any) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  const open = (id: string) =>
    run(async () => {
      await saveAndLeave(s);
      location.assign(projectAddress(id));
    });
  const create = (body: object) =>
    run(async () => {
      await saveAndLeave(s);
      const { id, preset } = await api("projects", "POST", body);
      location.assign(
        projectAddress(id, preset === "all" ? "game" : "manuscript"),
      );
    });
  const all = (projects || []).map((x) =>
    x.id === book ? { ...x, title: s.p.title } : x,
  );
  // The blank project a new workspace starts with is not listed as the
  // writer's own until they use it.
  const blank = untouched(book, s.p);
  const own = all.filter((x) => (x.id === book ? !blank : !x.untouched));
  const loading = !projects && !error;
  const fresh = !!projects && !own.length;
  const recent = recentBooks(s.user.name);
  const ranked = [...own].sort(
    (a, b) =>
      (recent.indexOf(a.id) + 1 || 999) - (recent.indexOf(b.id) + 1 || 999) ||
      (b.edited || "").localeCompare(a.edited || ""),
  );
  const named = (x: Listing) => x.title.trim() || "Untitled project";
  const resume = own.find((x) => x.id === book) || ranked[0];
  return (
    <div className="game scroll projects-page">
      {!(loading && blank) && (
        <section className="welcome-band" aria-labelledby="welcome-heading">
          <small>Script Orchard {window.orchard ? "Desktop" : "Studio"}</small>
          <h2 id="welcome-heading">
            {fresh ? "Welcome to Script Orchard" : "Welcome back"}
          </h2>
          <p>
            {!fresh
              ? "Continue where you left off or begin a new story."
              : owner
                ? "Start your first story, or bring in one you are already working on."
                : "Projects shared with you will appear here."}
          </p>
          {resume && (
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                resume.id === book ? s.jump("Manuscript") : open(resume.id)
              }
            >
              Continue {named(resume)}
            </button>
          )}
          {owner && (
            <div className="start-options">
              <StartOption
                icon={FilePlus}
                id="new-project-button"
                title="New project"
                detail="Pick a template and a title"
                expanded={creating}
                onClick={() => {
                  if (creating) return start(false);
                  pickTemplate(
                    s.preset === "all"
                      ? "game"
                      : s.preset === "screen"
                        ? "screenplay"
                        : "novel",
                  );
                  start(true);
                  requestAnimationFrame(() =>
                    document.getElementById("template-picker")?.focus(),
                  );
                }}
              />
              <StartOption
                icon={FolderOpen}
                title={window.orchard ? "Open a file" : "Import a file"}
                detail="Script Orchard, Word, Markdown, text or a screenplay"
                disabled={busy}
                onClick={() =>
                  window.orchard
                    ? void run(() => openDesktopFile(s))
                    : s.open("Export")
                }
              />
              <StartOption
                icon={BookOpen}
                title="Create sample project"
                detail="Look around The Lantern Tide"
                disabled={busy}
                onClick={() => create({ sample: true })}
              />
              {window.orchard && (
                <StartOption
                  icon={Server}
                  title="Hosted workspace"
                  detail="Connect to your team’s server"
                  onClick={() => s.open("Hosted workspace")}
                />
              )}
            </div>
          )}
        </section>
      )}
      {owner && creating && (
        <form
          id="new-project"
          onSubmit={(e) => {
            e.preventDefault();
            void create({ title, share, template, matchTemplate });
          }}
        >
          <section className="stack" aria-labelledby="new-project-heading">
            <h2 id="new-project-heading">New project</h2>
            <label>
              Template
              <select
                id="template-picker"
                value={template}
                onChange={(e) => pickTemplate(e.target.value)}
              >
                <option value="blank">Blank · one empty scene</option>
                <option value="novel">Novel · three acts and chapters</option>
                <option value="screenplay">
                  Screenplay · sequences and scene headings
                </option>
                {s.gameTools && (
                  <option value="game">
                    Game · opening dialogue and two paths
                  </option>
                )}
              </select>
            </label>
            <label>
              Title
              <input
                placeholder="New project title"
                maxLength={150}
                value={title}
                onChange={(e) => type(e.target.value)}
              />
            </label>
            {template !== "blank" && (
              <label>
                <input
                  type="checkbox"
                  checked={matchTemplate}
                  onChange={(e) => setMatch(e.target.checked)}
                />
                Use this template’s writing preset for this project
              </label>
            )}
            {!blank && (
              <label>
                <input
                  type="checkbox"
                  checked={share}
                  onChange={(e) => toggle(e.target.checked)}
                />
                Join this universe and sync shared Codex entries
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="flow">
              <button className="primary" disabled={busy || !title.trim()}>
                Create project
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  start(false);
                  document.getElementById("new-project-button")?.focus();
                }}
              >
                Cancel
              </button>
            </div>
          </section>
        </form>
      )}
      {fresh && !creating && error && <p role="alert">{error}</p>}
      {!fresh && (
        <section className="stack" aria-labelledby="projects-heading">
          <h2 id="projects-heading">Your projects</h2>
          {loading && <p role="status">Loading projects…</p>}
          <ul className="project-cards">
            {ranked.map((x, index) => {
              const series = own.filter(
                (o) => o.universe === x.universe && o.id !== x.id,
              );
              const current = x.id === book;
              return (
                <li
                  key={x.id}
                  className="project-card"
                  aria-current={current || undefined}
                >
                  <span
                    className="book-thumbnail"
                    aria-hidden="true"
                    data-hue={index % 4}
                  >
                    {named(x).slice(0, 1).toUpperCase()}
                  </span>
                  {renaming?.id === x.id ? (
                    <form
                      className="flow"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const value = renaming.value.trim().slice(0, 150);
                        if (!value) return;
                        run(async () => {
                          if (current) s.update((p) => void (p.title = value));
                          else
                            await api(
                              "projects/" + encodeURIComponent(x.id),
                              "PATCH",
                              { title: value },
                            );
                          rename(undefined);
                          await refresh();
                        });
                      }}
                    >
                      <input
                        aria-label="Project title"
                        autoFocus
                        maxLength={150}
                        value={renaming.value}
                        onChange={(e) =>
                          rename({ id: x.id, value: e.target.value })
                        }
                      />
                      <button
                        className="primary"
                        disabled={busy || !renaming.value.trim()}
                      >
                        Save title
                      </button>
                      <button type="button" onClick={() => rename(undefined)}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <h3>
                      {named(x)}
                      {current && <small className="badge">Open now</small>}
                    </h3>
                  )}
                  <p className="project-meta">
                    <span>
                      {(x.words ?? 0).toLocaleString()}{" "}
                      {x.words === 1 ? "word" : "words"}
                    </span>
                    {x.edited && (
                      <span>
                        Edited{" "}
                        <time dateTime={x.edited}>
                          {new Date(x.edited).toLocaleString(undefined, {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </time>
                      </span>
                    )}
                    <span>
                      {series.length
                        ? "Universe with " + series.map(named).join(", ")
                        : "Standalone"}
                    </span>
                  </p>
                  <div className="flow">
                    {!current && (
                      <button
                        className="primary"
                        aria-label={"Open " + named(x)}
                        disabled={busy}
                        onClick={() => open(x.id)}
                      >
                        Open
                      </button>
                    )}
                    {owner && (
                      <>
                        <button
                          aria-label={"Rename " + named(x)}
                          disabled={busy}
                          onClick={() => rename({ id: x.id, value: x.title })}
                        >
                          Rename
                        </button>
                        <button
                          aria-label={"Duplicate " + named(x)}
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              if (current) await s.save();
                              await api("projects", "POST", {
                                title: named(x) + " copy",
                                branch: x.id,
                              });
                              notify("Duplicated as " + named(x) + " copy");
                              await refresh();
                            })
                          }
                        >
                          Duplicate
                        </button>
                        <button
                          className="danger"
                          aria-label={"Delete " + named(x)}
                          disabled={busy || all.length < 2}
                          title={
                            all.length < 2
                              ? "The last project cannot be deleted"
                              : undefined
                          }
                          onClick={() => remove({ id: x.id, typed: "" })}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                  {deleting?.id === x.id && (
                    <form
                      className="stack delete-project"
                      onSubmit={(e) => {
                        e.preventDefault();
                        run(async () => {
                          const reply = await api(
                            "projects/" + encodeURIComponent(x.id),
                            "DELETE",
                            { title: deleting.typed },
                          );
                          remove(undefined);
                          if (current) {
                            const next = ranked.find((o) => o.id !== x.id);
                            location.assign(
                              next
                                ? projectAddress(next.id)
                                : "/?book=main#/projects",
                            );
                            return;
                          }
                          notify(
                            "Deleted " +
                              named(x) +
                              ". Safety copy " +
                              reply.backup,
                            { seconds: 10 },
                          );
                          await refresh();
                        });
                      }}
                    >
                      <p>
                        Deleting removes every revision, image, shared draft and
                        access rule of <strong>{x.title}</strong>. A full server
                        backup is saved first under Settings · Workspace ·
                        Server backups.
                      </p>
                      <label>
                        Type the project title to confirm
                        <input
                          autoFocus
                          value={deleting.typed}
                          placeholder={x.title}
                          onChange={(e) =>
                            remove({ id: x.id, typed: e.target.value })
                          }
                        />
                      </label>
                      <div className="flow">
                        <button
                          className="danger"
                          disabled={
                            busy || deleting.typed.trim() !== x.title.trim()
                          }
                        >
                          Delete project
                        </button>
                        <button type="button" onClick={() => remove(undefined)}>
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
          {owner && own.length > 0 && (
            <small>
              A duplicate is an independent copy with private Codex entries.
            </small>
          )}
          {error && !creating && <p role="alert">{error}</p>}
        </section>
      )}
      {own.some((x) => x.id !== book) && (
        <section className="stack" aria-labelledby="compare-heading">
          <h2 id="compare-heading">Compare branches</h2>
          <label>
            Compare branches
            <select
              defaultValue=""
              onChange={async (e) => {
                const key = e.target.value;
                preview(undefined);
                if (!key) return;
                try {
                  const reply = await fetch("/api/project", {
                    headers: { "X-Project": key },
                  });
                  if (!reply.ok) throw Error();
                  preview((await reply.json()).project);
                } catch {
                  fail("Branch unavailable");
                }
              }}
            >
              <option value="">Select another project</option>
              {own
                .filter((x) => x.id !== book)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {named(x)}
                  </option>
                ))}
            </select>
          </label>
          {compare && (
            <>
              <Compare gameTools={s.gameTools} before={compare} after={s.p} />
              {outline(compare).map(({ scene }) => {
                const ours = s.rows.find((r) => r.scene.id === scene.id)?.scene;
                if (!ours || scene.body === ours.body) return null;
                return (
                  <details key={scene.id}>
                    <summary>{scene.title || "Scene"} · changed</summary>
                    <p className="preserve">{plain(scene)}</p>
                    <button
                      onClick={() =>
                        s.update((p) => {
                          const dest = outline(p).find(
                            (r) => r.scene.id === scene.id,
                          )!.scene;
                          (dest.drafts ??= []).push({
                            id:
                              globalThis.crypto.randomUUID?.() ||
                              String(Date.now()),
                            title: compare.title,
                            body: scene.body,
                            html: scene.html,
                          });
                        })
                      }
                    >
                      Copy to scene drafts
                    </button>
                  </details>
                );
              })}
            </>
          )}
        </section>
      )}
      {!window.orchard && (
        <small>
          Your collaboration display name is under Settings · Account.
        </small>
      )}
    </div>
  );
}
