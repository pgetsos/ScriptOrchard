import { Summary } from "./Summary";
import { Analysis } from "./Reading";
import { Cork } from "./Cork";
import { Insights, Character } from "./World";
import { useState, useEffect, useMemo } from "react";
import { api, book, writer, type Studio } from "./store";
import {
  outline,
  mentions,
  newScene,
  id,
  type Scene,
  type Entry,
  type Project,
  type Position,
} from "../server/model";
import { continuity } from "../server/game";
import { diffWords } from "diff";
import { GripVertical, Plus, Sparkles, ArrowRight } from "lucide-react";
import DOMPurify from "dompurify";
const label = (r: Position) =>
  r.n + "." + (r.si + 1) + "  " + (r.scene.title || "Untitled scene");
function documentOf(s: Scene) {
  const root = document.createElement("div");
  root.innerHTML = DOMPurify.sanitize(s.body, {
    FORBID_TAGS: ["img", "svg", "style"],
  });
  return root;
}
const plain = (s: Scene) =>
  s.html
    ? Array.from(documentOf(s).children)
        .map((el) => el.textContent)
        .join("\n")
    : s.body;
const appearances = (r: Position, entries: Entry[]) =>
  entries.filter(
    (e) => r.scene.cast?.includes(e.id) || mentions(e, plain(r.scene)),
  );
export function Details({
  s,
  data,
  set,
}: {
  s: Studio;
  data: Partial<Entry>;
  set: (d: Partial<Entry>) => void;
}) {
  const [error, fail] = useState("");
  const { fields = [], relations = [], progression = [] } = data;
  const original = s.p.entries.find((e) => e.id === s.target);
  const timeline = original
    ? s.rows.filter((r) => appearances(r, [original]).length)
    : [];
  return (
    <details className="advanced">
      <summary>Portrait, relationships and timeline</summary>
      <Character s={s} data={data} set={set} />
      <div className="stack">
        <label>
          <input
            type="checkbox"
            checked={!!data.shared}
            onChange={(e) => set({ ...data, shared: e.target.checked })}
          />
          Share this entry across the universe
        </label>
        <small>
          Shared edits and deletions affect linked projects. Timeline changes
          stay in this project.
        </small>
        {data.portrait && (
          <div>
            <img className="portrait" src={data.portrait} alt="Portrait" />
            {data.imageId && (
              <a
                href={
                  "/api/media/" +
                  data.imageId +
                  "?book=" +
                  encodeURIComponent(book)
                }
                target="_blank"
                rel="noopener"
              >
                View original in this project
              </a>
            )}
            <button
              type="button"
              onClick={() =>
                set({ ...data, portrait: undefined, imageId: undefined })
              }
            >
              Clear portrait
            </button>
          </div>
        )}
        <label
          className="drop-photo"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const input = e.currentTarget.querySelector("input");
            if (input) {
              input.files = e.dataTransfer.files;
              input.dispatchEvent(new Event("change", { bubbles: true }));
            }
          }}
        >
          Drop a portrait or choose an image
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                if (
                  file.size > 64 * 1024 * 1024 ||
                  !/^image\/(jpeg|png|webp)$/.test(file.type)
                )
                  throw Error();
                const image = await createImageBitmap(file);
                const canvas = document.createElement("canvas"),
                  ratio = Math.min(
                    1,
                    220 / Math.max(image.width, image.height),
                  );
                canvas.width = Math.max(1, image.width * ratio);
                canvas.height = Math.max(1, image.height * ratio);
                canvas
                  .getContext("2d")!
                  .drawImage(image, 0, 0, canvas.width, canvas.height);
                image.close();
                const portrait = canvas.toDataURL("image/webp", 0.82);
                if (portrait.length > 450000) throw Error();
                const media = await api(
                  "media?title=" + encodeURIComponent(file.name),
                  "POST",
                  file,
                );
                set({ ...data, portrait, imageId: media.id });
                fail("");
              } catch {
                fail(
                  "Check your connection and choose a JPEG, PNG or WebP up to 64 MiB.",
                );
              }
            }}
          />
        </label>
        {error && <small role="alert">{error}</small>}
        {fields.map((f, i) => (
          <div className="flow" key={f.id}>
            {(["name", "value"] as const).map((k) => (
              <input
                key={k}
                placeholder={"Field " + k}
                value={f[k]}
                onChange={(e) =>
                  set({
                    ...data,
                    fields: fields.map((x, j) =>
                      j === i ? { ...x, [k]: e.target.value } : x,
                    ),
                  })
                }
              />
            ))}
            <button
              type="button"
              onClick={() =>
                set({ ...data, fields: fields.filter((x) => x !== f) })
              }
            >
              Remove
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            set({
              ...data,
              fields: [...fields, { id: id(), name: "", value: "" }],
            })
          }
        >
          Add field
        </button>
        {relations.map((r, i) => (
          <div className="flow" key={r.id}>
            <select
              aria-label="Related entry"
              value={r.other}
              onChange={(e) =>
                set({
                  ...data,
                  relations: relations.map((x, j) =>
                    i === j ? { ...x, other: e.target.value } : x,
                  ),
                })
              }
            >
              <option value="">Select entry</option>
              {s.p.entries
                .filter((e) => e !== original)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                  </option>
                ))}
            </select>
            <input
              placeholder="Relationship"
              value={r.description}
              onChange={(e) =>
                set({
                  ...data,
                  relations: relations.map((x, j) =>
                    i === j ? { ...x, description: e.target.value } : x,
                  ),
                })
              }
            />
            <button
              type="button"
              onClick={() =>
                set({ ...data, relations: relations.filter((x) => x !== r) })
              }
            >
              Remove
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            set({
              ...data,
              relations: [
                ...relations,
                { id: id(), other: "", description: "" },
              ],
            })
          }
        >
          Add relationship
        </button>
        <h3>Appearances</h3>
        {timeline.length ? (
          timeline.map((r) => <small key={r.scene.id}>{label(r)}</small>)
        ) : (
          <small>No matching scenes</small>
        )}
        <h3>Character progression</h3>
        <small>
          These changes enter AI context starting at the selected scene.
        </small>
        {progression.map((r, i) => (
          <div key={r.id}>
            <select
              aria-label="Applies from"
              value={r.scene}
              onChange={(e) =>
                set({
                  ...data,
                  progression: progression.map((x, j) =>
                    i === j ? { ...x, scene: e.target.value } : x,
                  ),
                })
              }
            >
              {s.rows.map((r) => (
                <option key={r.scene.id} value={r.scene.id}>
                  {label(r)}
                </option>
              ))}
            </select>
            <textarea
              placeholder="What changes here?"
              value={r.body}
              onChange={(e) =>
                set({
                  ...data,
                  progression: progression.map((x, j) =>
                    i === j ? { ...x, body: e.target.value } : x,
                  ),
                })
              }
            />
            <button
              type="button"
              onClick={() =>
                set({
                  ...data,
                  progression: progression.filter((x) => x !== r),
                })
              }
            >
              Remove
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            set({
              ...data,
              progression: [
                ...progression,
                { id: id(), body: "", scene: s.row.scene.id },
              ],
            })
          }
        >
          Add turning point
        </button>
      </div>
    </details>
  );
}
export function Board({ s }: { s: Studio }) {
  const { board, setBoard } = s;
  const needle = board.search.trim().toLowerCase();
  const indexed = useMemo(
    () =>
      s.rows.map((r) => {
        const x = r.scene,
          body = plain(x);
        const cast = s.p.entries.filter(
          (e) => x.cast?.includes(e.id) || mentions(e, body),
        );
        const status = x.status || "Planned";
        return {
          r,
          cast,
          status,
          words: body.split(/\s+/).filter(Boolean).length,
          keywords: [
            label(r),
            r.act.title,
            r.chapter.title,
            x.summary,
            x.beats,
            body,
            x.labels,
            x.threads,
            x.location,
            ...cast.flatMap((e) => [e.title, ...e.aliases]),
          ]
            .join(" ")
            .toLowerCase(),
        };
      }),
    [s.rows, s.p.entries],
  );
  const matches = indexed.filter(
    (x) =>
      (!board.status || board.status === x.status) &&
      x.keywords.includes(needle),
  );
  const filtered = !!(needle || board.status);
  const reset = () => setBoard({ ...board, status: "", search: "" });
  const statuses = ["Planned", "Draft", "Review", "Complete"];
  const chapters = s.p.acts.flatMap((a) => a.chapters);
  function move(key: string, to: string, before = "") {
    if (key === before) return;
    s.update((p) => {
      const src = outline(p).find((r) => r.scene.id === key),
        dest = p.acts.flatMap((a) => a.chapters).find((c) => c.id === to);
      if (!src || !dest) return;
      src.chapter.scenes.splice(src.si, 1);
      dest.scenes.splice(
        before
          ? dest.scenes.findIndex((x) => x.id === before)
          : dest.scenes.length,
        0,
        src.scene,
      );
      if (!src.chapter.scenes.length) src.chapter.scenes.push(newScene());
    });
  }
  return (
    <>
      <div className="flow modes board-tools">
        <div className="board-switch">
          {["Chapters", "Outline", "Corkboard"].map((view) => (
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
      </div>
      {!matches.length ? (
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
                <h3>
                  Act {r.ai + 1} · Chapter {r.n}
                  {r.chapter.title && " — " + r.chapter.title}
                </h3>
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
                text={r.scene.summary || r.scene.beats || ""}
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
                </div>
                <h2>{c.title}</h2>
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
                      draggable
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
                        value={x.status || "Planned"}
                        onChange={(e) => edit({ status: e.target.value })}
                      >
                        {statuses.map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                      <Summary
                        sceneId={x.id}
                        text={x.summary}
                        onChange={
                          s.user.role === "viewer"
                            ? undefined
                            : (value) => edit({ summary: value })
                        }
                      />
                      <small>
                        {words.toLocaleString()} words
                        {[x.location, ...cast.map((e) => e.title), x.labels]
                          .filter(Boolean)
                          .map((v) => " · " + v)
                          .join("")}
                      </small>
                      <details data-remember={"details:" + x.id}>
                        <summary>Scene details</summary>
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
                              rows={k === "beats" ? 4 : 1}
                              value={x[k] || ""}
                              onChange={(e) => edit({ [k]: e.target.value })}
                            />
                          </label>
                        ))}
                        <details>
                          <summary>Assign cast</summary>
                          {s.p.entries.map((e) => (
                            <label key={e.id}>
                              <input
                                type="checkbox"
                                checked={!!x.cast?.includes(e.id)}
                                onChange={(ev) =>
                                  edit({
                                    cast: ev.target.checked
                                      ? [...(x.cast || []), e.id]
                                      : x.cast?.filter((k) => k !== e.id),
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
                      </details>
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
function search(p: Project, term: string, replace?: string) {
  const hits: { where: string; value: string; count: number; key?: string }[] =
    [];
  function field(o: any, k: string, where: string, key?: string) {
    const value = o[k];
    if (typeof value !== "string" || !value.includes(term)) return;
    hits.push({ where, value, count: value.split(term).length - 1, key });
    if (replace !== undefined) o[k] = value.replaceAll(term, () => replace);
  }
  field(p, "title", "Project");
  for (const a of p.acts) {
    field(a, "title", "Act");
    for (const c of a.chapters) field(c, "title", "Chapter");
  }
  for (const r of outline(p)) {
    const x = r.scene;
    for (const k of [
      "title",
      "summary",
      "location",
      "beats",
      "threads",
      "labels",
    ])
      field(x, k, label(r), x.id);
    if (!x.html) field(x, "body", label(r), x.id);
    else {
      const root = documentOf(x),
        walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const before = hits.length;
      while (walker.nextNode())
        field(walker.currentNode, "nodeValue", label(r), x.id);
      if (replace !== undefined && hits.length > before)
        x.body = root.innerHTML;
    }
  }
  for (const e of [...p.entries, ...p.snippets]) {
    field(e, "title", e.title);
    field(e, "body", e.title);
    if ("aliases" in e) {
      for (const f of e.fields || []) field(f, "value", e.title);
      for (const f of e.progression || []) field(f, "body", e.title);
    }
  }
  for (const l of p.game?.lines || [])
    for (const x of [l, ...l.choices]) {
      field(x, "text", l.speaker || "Dialogue");
      for (const k of Object.keys(x.translations)) field(x.translations, k, k);
    }
  return hits;
}
export function Desk({ s }: { s: Studio }) {
  const [query, find] = useState(""),
    [replacement, type] = useState(""),
    [status, notify] = useState("");
  const hits = query ? search(s.p, query) : [];
  const data = s.rows.map((r) => ({
      ...r,
      words: plain(r.scene).trim().split(/\s+/).filter(Boolean).length,
    })),
    total = data.reduce((n, r) => n + r.words, 0),
    issues = continuity(s.p);
  return (
    <div className="desk scroll">
      <div className="twins">
        <section>
          <h2>Writing statistics</h2>
          <Analysis s={s} />
          <h1>{total.toLocaleString()} words</h1>
          <small>
            {Math.ceil(total / 210)} min read ·{" "}
            {data.filter((x) => x.scene.status === "Complete").length} of{" "}
            {data.length} scenes complete · {s.p.game?.lines.length || 0}{" "}
            dialogue lines
          </small>
          {data.map((r) => (
            <button
              key={r.scene.id}
              className="meter"
              onClick={() => s.go(r.scene.id)}
            >
              <span>{label(r)}</span>
              <meter
                min={0}
                max={Math.max(1, ...data.map((x) => x.words))}
                value={r.words}
              />
              {r.words}
            </button>
          ))}
          <h2>Continuity</h2>
          {issues.length ? (
            issues.map((x) => <p key={x}>{x}</p>)
          ) : (
            <small>No conflicting fields or broken references found.</small>
          )}
          <button
            onClick={() =>
              s.compose({
                title: "Check consistency with lore",
                scene: data.at(-1)!.scene.id,
                scope: "Full manuscript",
              })
            }
          >
            <Sparkles />
            Check script against lore
          </button>
        </section>
        <section className="stack">
          <h2>Find and replace</h2>
          <small>
            Case-sensitive across scenes, planning notes, Codex, snippets and
            dialogue. Rich text matches within individual formatting runs.
          </small>
          <input
            placeholder="Find text"
            value={query}
            onChange={(e) => find(e.target.value)}
          />
          <input
            placeholder="Replace with"
            value={replacement}
            onChange={(e) => type(e.target.value)}
          />
          <button
            className="primary"
            disabled={!hits.length}
            onClick={async () => {
              if (!confirm("Replace all matches? A snapshot will be kept."))
                return;
              try {
                await s.save("Snapshot");
                s.update((p) => search(p, query, replacement));
                notify("Replaced matches");
              } catch (e: any) {
                notify(e.message);
              }
            }}
          >
            Replace all ({hits.reduce((n, h) => n + h.count, 0)})
          </button>
          <small>{status}</small>
          {hits.map((h, i) => (
            <div key={i}>
              <button disabled={!h.key} onClick={() => s.go(h.key!)}>
                {h.where}
              </button>
              <p>
                {h.value.slice(
                  Math.max(0, h.value.indexOf(query) - 45),
                  h.value.indexOf(query) + query.length + 70,
                )}
              </p>
            </div>
          ))}
        </section>
        <Insights s={s} />{" "}
      </div>
    </div>
  );
}
export function Compare({
  before,
  after,
}: {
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
          plain(r.scene),
        ].join("\n"),
      ),
      ...[...p.entries, ...p.snippets].map((x) => x.title + "\n" + x.body),
      JSON.stringify(p.game || {}),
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
export function Projects({ s }: { s: Studio }) {
  const [compare, preview] = useState<Project>();
  const [projects, list] = useState<
      { id: string; title: string; universe: string }[]
    >([]),
    [title, type] = useState(""),
    [share, toggle] = useState(false),
    [error, fail] = useState("");
  useEffect(() => {
    api("projects")
      .then(list)
      .catch((e) => fail(e.message));
  }, []);
  async function open(key?: string, branch = false) {
    try {
      await s.save();
      const id =
        key || (await api("projects", "POST", { title, share, branch })).id;
      location.assign("/?book=" + encodeURIComponent(id));
    } catch (e: any) {
      fail(e.message);
    }
  }
  return (
    <div className="stack">
      <label>
        Collaboration display name
        <input
          defaultValue={writer()}
          maxLength={30}
          onChange={(e) => localStorage.setItem("writer", e.target.value)}
        />
      </label>
      <small>The owner can assign access for each project in Settings.</small>
      <h3>Projects</h3>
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
          {projects
            .filter((x) => x.id !== book)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
        </select>
      </label>
      {compare && (
        <>
          <Compare before={compare} after={s.p} />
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
      {projects.map((x) => (
        <button key={x.id} disabled={x.id === book} onClick={() => open(x.id)}>
          {x.title}
          {x.universe === projects.find((p) => p.id === book)?.universe
            ? " · same universe"
            : ""}
        </button>
      ))}
      {s.user.role === "owner" && (
        <>
          <input
            placeholder="New project title"
            value={title}
            onChange={(e) => type(e.target.value)}
          />
          <label>
            <input
              type="checkbox"
              checked={share}
              onChange={(e) => toggle(e.target.checked)}
            />
            Join this universe and sync shared Codex entries
          </label>
          <button
            className="primary"
            disabled={!title.trim()}
            onClick={() => open()}
          >
            Create project
          </button>
          <button
            disabled={!title.trim() || share}
            onClick={() => open(undefined, true)}
          >
            Branch current project
          </button>
          <small>
            Branches start as independent copies with private Codex entries.
          </small>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
