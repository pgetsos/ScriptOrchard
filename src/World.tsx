import { Sections } from "./Sections";
import { StoryLab } from "./StoryLab";
import { useEffect, useRef, useState } from "react";
import { api, today, type Studio } from "./store";
import { type Entry, id } from "../server/model";
import { recall, streamText } from "./generation";
import { Plus, Search } from "lucide-react";
const title = (s: Studio, key: string) => {
  const r = s.rows.find((r) => r.scene.id === key);
  return r ? r.n + "." + (r.si + 1) + " " + r.scene.title : "Unlinked";
};
function allowed(s: Studio, parent: Entry) {
  const seen = new Set([s.target]);
  let next: Entry | undefined = parent;
  while (next) {
    if (seen.has(next.id)) return false;
    seen.add(next.id);
    const key: string | undefined = next.parent;
    next = s.p.entries.find((e) => e.id === key);
  }
  return true;
}
export function Character({
  s,
  data,
  set,
}: {
  s: Studio;
  data: Partial<Entry>;
  set: (d: Partial<Entry>) => void;
}) {
  const facts = data.knowledge || [];
  return (
    <>
      <label>
        Parent location or faction
        <select
          value={data.parent || ""}
          onChange={(e) => set({ ...data, parent: e.target.value })}
        >
          <option value="">No parent</option>
          {s.p.entries
            .filter((e) => allowed(s, e))
            .map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
        </select>
      </label>
      <label>
        Voice profile
        <textarea
          placeholder="Vocabulary, cadence, favorite expressions, jokes to avoid…"
          value={data.voice || ""}
          onChange={(e) => set({ ...data, voice: e.target.value })}
        />
      </label>
      <h3>Character knowledge</h3>
      {facts.map((f) => (
        <div key={f.id}>
          <select
            aria-label="Learned in"
            value={f.scene}
            onChange={(e) =>
              set({
                ...data,
                knowledge: facts.map((x) =>
                  x === f ? { ...x, scene: e.target.value } : x,
                ),
              })
            }
          >
            {s.rows.map((r) => (
              <option key={r.scene.id} value={r.scene.id}>
                {title(s, r.scene.id)}
              </option>
            ))}
          </select>
          <textarea
            placeholder="Fact learned here"
            value={f.body}
            onChange={(e) =>
              set({
                ...data,
                knowledge: facts.map((x) =>
                  x === f ? { ...x, body: e.target.value } : x,
                ),
              })
            }
          />
          <button
            type="button"
            onClick={() =>
              set({ ...data, knowledge: facts.filter((x) => x !== f) })
            }
          >
            Remove fact
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() =>
          set({
            ...data,
            knowledge: [
              ...facts,
              { id: id(), scene: s.row.scene.id, body: "" },
            ],
          })
        }
      >
        Add learned fact
      </button>
    </>
  );
}
export function TemplatePicker({
  s,
  set,
}: {
  s: Studio;
  set: (d: Partial<Entry>) => void;
}) {
  return (
    <label>
      Entry template
      <select
        defaultValue=""
        onChange={(e) => {
          const template = s.p.templates?.find((t) => t.id === e.target.value);
          const form = e.target.form;
          if (!template || !form) return;
          (form.elements.namedItem("category") as HTMLInputElement).value =
            template.category;
          (form.elements.namedItem("body") as HTMLTextAreaElement).value =
            template.body;
          set({
            fields: template.fields
              .split(",")
              .map((x) => x.trim())
              .filter(Boolean)
              .map((name) => ({ name, id: id(), value: "" })),
          });
        }}
      >
        <option value="">Blank entry</option>
        {s.p.templates?.map((t) => (
          <option key={t.id} value={t.id}>
            {t.title}
          </option>
        ))}
      </select>
    </label>
  );
}
export function World({ s }: { s: Studio }) {
  const [tab, page] = useState("Timeline"),
    [active, select] = useState(""),
    [focus, focusOn] = useState("");
  const { p, update } = s;
  const events = [...(p.events || [])].sort((a, b) =>
    a.when.localeCompare(b.when, undefined, { numeric: true }),
  );
  const event = events.find((e) => e.id === active) || events[0];
  const center =
    p.entries.find((x) => x.id === focus) ||
    p.entries.find((x) => x.relations?.length) ||
    p.entries[0];
  const edges = p.entries
    .flatMap(
      (e) =>
        e.relations?.map((r) => ({
          from: e,
          to: p.entries.find((x) => x.id === r.other),
          label: r.description,
        })) || [],
    )
    .filter((r) => r.to && (r.from === center || r.to === center));
  const height = Math.max(300, edges.length * 90 + 40);
  const threads = [
    ...new Set(
      s.rows.flatMap((r) =>
        (r.scene.threads || "")
          .split(/[,\n]/)
          .map((x) => x.trim())
          .filter(Boolean),
      ),
    ),
  ];
  function tree(e: Entry, seen: Set<string>): React.ReactNode {
    if (seen.has(e.id)) return null;
    return (
      <div key={e.id} className="world-tree">
        <button onClick={() => s.open("Codex entry", e.id)}>
          {e.title} <small>{e.category}</small>
        </button>
        {p.entries
          .filter((x) => x.parent === e.id)
          .map((x) => tree(x, new Set([...seen, e.id])))}
      </div>
    );
  }
  return (
    <div className="game scroll">
      <Sections
        name="World"
        items={[
          "Timeline",
          "Relationships",
          "Maps",
          "Family",
          "Politics",
          "Arcs & pacing",
          "Hierarchy",
          "Plot threads",
          "Templates",
        ]}
        value={tab}
        select={page}
      />
      {["Maps", "Family", "Politics", "Arcs & pacing"].includes(tab) && (
        <StoryLab key={tab} s={s} tab={tab} />
      )}
      {tab === "Timeline" && (
        <details>
          <summary>Compare timelines</summary>
          <div className="tracks">
            {[...new Set(events.map((e) => e.when))].map((day) => (
              <div key={day}>
                <strong>{day}</strong>
                {[...new Set(events.map((e) => e.track || "Main"))].map(
                  (track) => (
                    <div key={track}>
                      <small>{track}</small>
                      {events
                        .filter(
                          (e) =>
                            e.when === day && (e.track || "Main") === track,
                        )
                        .map((e) => (
                          <button key={e.id} onClick={() => select(e.id)}>
                            {e.title || "Untitled event"}
                          </button>
                        ))}
                    </div>
                  ),
                )}
              </div>
            ))}
          </div>
        </details>
      )}
      {tab === "Timeline" && (
        <div className="twins">
          <section className="stack">
            <button
              className="primary"
              onClick={() => {
                const key = id();
                update((p) =>
                  (p.events ??= []).push({
                    id: key,
                    title: "",
                    when: "Day " + (events.length + 1),
                    scene: s.row.scene.id,
                    body: "",
                  }),
                );
                select(key);
              }}
            >
              <Plus />
              Add event
            </button>
            {events.map((e) => (
              <button
                className="event"
                key={e.id}
                aria-pressed={e === event}
                onClick={() => select(e.id)}
              >
                <small>{e.when}</small>
                {e.title || "Untitled event"}
              </button>
            ))}
            <h3>Character turning points</h3>
            {s.rows.flatMap((r) =>
              p.entries.flatMap(
                (e) =>
                  e.progression
                    ?.filter((x) => x.scene === r.scene.id)
                    .map((x) => (
                      <button
                        key={x.id}
                        onClick={() => s.open("Codex entry", e.id)}
                      >
                        {title(s, x.scene)} · {e.title} · {x.body}
                      </button>
                    )) || [],
              ),
            )}
          </section>
          {event ? (
            <section>
              <label>
                Timeline name
                <input
                  placeholder="Main"
                  value={event.track || ""}
                  onChange={(e) =>
                    update(
                      (p) =>
                        (p.events!.find((x) => x.id === event.id)!.track =
                          e.target.value),
                    )
                  }
                />
              </label>
              {(["when", "title", "body"] as const).map((k) => (
                <label key={k}>
                  {
                    {
                      when: "Story date or day",
                      title: "Event title",
                      body: "What happens",
                    }[k]
                  }
                  <textarea
                    rows={k === "body" ? 6 : 1}
                    value={event[k]}
                    onChange={(e) =>
                      update(
                        (p) =>
                          (p.events!.find((x) => x.id === event.id)![k] =
                            e.target.value),
                      )
                    }
                  />
                </label>
              ))}
              <label>
                Linked scene
                <select
                  value={event.scene}
                  onChange={(e) =>
                    update(
                      (p) =>
                        (p.events!.find((x) => x.id === event.id)!.scene =
                          e.target.value),
                    )
                  }
                >
                  <option value="">Unlinked</option>
                  {s.rows.map((r) => (
                    <option key={r.scene.id} value={r.scene.id}>
                      {title(s, r.scene.id)}
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={!event.scene} onClick={() => s.go(event.scene)}>
                Open scene
              </button>
              <button
                onClick={() => {
                  if (confirm("Delete event?"))
                    update(
                      (p) =>
                        (p.events = p.events?.filter((x) => x.id !== event.id)),
                    );
                }}
              >
                Remove event
              </button>
            </section>
          ) : (
            <section>
              <h2>World timeline</h2>Link events to script scenes. Use dates or
              numbered days to order them.
            </section>
          )}
        </div>
      )}
      {tab === "Relationships" && (
        <section>
          <label>
            Center graph on
            <select
              value={center?.id || ""}
              onChange={(e) => focusOn(e.target.value)}
            >
              {p.entries.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
          </label>
          {center && (
            <div className="graph-area">
              <div className="map" style={{ height, width: 760 }}>
                <svg>
                  <defs>
                    <marker
                      id="arrow"
                      markerWidth="8"
                      markerHeight="8"
                      refX="7"
                      refY="3"
                      orient="auto-start-reverse"
                    >
                      <path fill="#ceb3f3" d="M0,0 L7,3 L0,6Z" />
                    </marker>
                  </defs>
                  {edges.map((r, i) => (
                    <g key={i}>
                      <path
                        d={
                          "M200," +
                          height / 2 +
                          " C280," +
                          height / 2 +
                          " 310," +
                          (60 + i * 90) +
                          " 535," +
                          (60 + i * 90)
                        }
                        fill="none"
                        stroke="#a797bd"
                        strokeWidth="1.6"
                        markerStart={r.to === center ? "url(#arrow)" : ""}
                        markerEnd={r.from === center ? "url(#arrow)" : ""}
                      />
                    </g>
                  ))}
                </svg>
                <button
                  className="entity primary"
                  style={{ top: height / 2 - 24, left: 10 }}
                  onClick={() => s.open("Codex entry", center.id)}
                >
                  {center.title}
                </button>
                {edges.map((r, i) => {
                  const target = r.from === center ? r.to! : r.from;
                  return (
                    <div key={i}>
                      <small
                        className="edge-label"
                        style={{ top: 30 + i * 90 }}
                      >
                        {r.label}
                      </small>
                      <button
                        className="entity"
                        style={{ top: 36 + i * 90, left: 544 }}
                        onClick={() => focusOn(target.id)}
                      >
                        {target.title}
                      </button>
                    </div>
                  );
                })}
                {!edges.length && (
                  <p>
                    No connections yet. Open the highlighted entry to add
                    relationships.
                  </p>
                )}
              </div>
            </div>
          )}
        </section>
      )}
      {tab === "Hierarchy" && (
        <section>
          <h2>Locations and factions</h2>
          {p.entries
            .filter(
              (e) =>
                !p.entries.some((x) => x.id === e.parent) &&
                (/location|faction/i.test(e.category) ||
                  p.entries.some((x) => x.parent === e.id)),
            )
            .map((e) => tree(e, new Set()))}
          <button onClick={() => s.open("Codex entry")}>New entry</button>
        </section>
      )}
      {tab === "Plot threads" && (
        <section>
          <h2>Threads across chapters</h2>
          <p>
            Add comma-separated names in Board → Scene details → Plot threads.
          </p>
          {threads.map((t) => (
            <div className="thread" key={t}>
              <strong>{t}</strong>
              {s.rows
                .filter((r) =>
                  r.scene.threads?.split(/[,\n]/).some((x) => x.trim() === t),
                )
                .map((r) => (
                  <button
                    key={r.scene.id}
                    title={r.scene.summary}
                    onClick={() => s.go(r.scene.id)}
                  >
                    {title(s, r.scene.id)} · {r.scene.status || "Planned"}
                  </button>
                ))}
            </div>
          ))}
        </section>
      )}
      {tab === "Templates" && (
        <section>
          <button
            onClick={() =>
              update((p) =>
                (p.templates ??= []).push({
                  id: id(),
                  title: "",
                  category: "Characters",
                  fields: "",
                  body: "",
                }),
              )
            }
          >
            <Plus />
            New template
          </button>
          {p.templates?.map((t) => (
            <div key={t.id}>
              {(["title", "category", "fields", "body"] as const).map((k) => (
                <label key={k}>
                  {
                    {
                      title: "Template name",
                      category: "Category",
                      fields: "Field names, separated by commas",
                      body: "Starting description",
                    }[k]
                  }
                  <textarea
                    rows={k === "body" ? 4 : 1}
                    value={t[k]}
                    onChange={(e) =>
                      update(
                        (p) =>
                          (p.templates!.find((x) => x.id === t.id)![k] =
                            e.target.value),
                      )
                    }
                  />
                </label>
              ))}
              <button
                onClick={() =>
                  update(
                    (p) =>
                      (p.templates = p.templates?.filter((x) => x.id !== t.id)),
                  )
                }
              >
                Delete template
              </button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
export function Insights({ s }: { s: Studio }) {
  const [stats, show] = useState<{ day: string; words: number }[]>([]),
    [query, type] = useState(""),
    [status, info] = useState(""),
    [hits, list] = useState<Awaited<ReturnType<typeof recall>>["hits"]>([]),
    [audit, report] = useState(""),
    [auto, enable] = useState(localStorage.getItem("auto-audit") === "true");
  const [across, include] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => {
    s.save()
      .then(() => api("activity"))
      .then(show)
      .catch(() => {});
  }, []);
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
        : models.find((m) => !/^(ChatGPT|Claude) · /.test(m));
      if (!model)
        throw Error(
          manual
            ? "Open the Desktop Bridge for Codex or Claude."
            : "Automatic checks require a local model. Use Check chapters now for subscriptions.",
        );
      if (
        /^(ChatGPT|Claude) · /.test(model) &&
        !confirm(
          "Send the manuscript in sections and relevant Codex context to " +
            model +
            " for a plot review?",
        )
      ) {
        report("");
        return;
      }
      const parts = s.rows.flatMap((r) => {
        const x = r.scene,
          body = [
            x.summary,
            x.threads,
            x.beats,
            x.body.replace(/<[^>]+>/g, " "),
          ]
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
  useEffect(() => {
    const timer = auto ? setTimeout(scan, 2000) : undefined;
    return () => {
      clearTimeout(timer);
      ctl.current?.abort();
    };
  }, [auto, s.p.acts]);
  const goal = s.p.goal || 0,
    written = stats.find((x) => x.day === today())?.words || 0;
  return (
    <section className="stack">
      <h2>Daily progress</h2>
      <label>
        Daily word goal
        <input
          type="number"
          min={0}
          value={goal}
          onChange={(e) =>
            s.update((p) => (p.goal = Math.max(0, +e.target.value)))
          }
        />
      </label>
      <progress max={goal || 1} value={Math.max(written, 0)} />
      <small>{written} net words today · UTC</small>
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
