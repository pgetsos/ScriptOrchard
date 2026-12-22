import { composing } from "./keys";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Minus, Plus, Trash2, X } from "lucide-react";
import { api, book, type Studio } from "./store";
import { id, outline, type Entry, type Project } from "../shared/model";
import { ask, FilePicker, sceneLabel, sceneNumber, sceneTitle } from "./ui";
import {
  linesByScene,
  measures,
  payoffStatus,
  scenePlace,
  speakerMatches,
  threadNames,
} from "./scenes";
import "./scenes.css";

type Event = NonNullable<Project["events"]>[number];

/* ───────────────────────────── Timeline ───────────────────────────── */

/** Order of `when` values: real dates by date, "Day 2"/"Day 10" by number. */
export function compareWhen(a: string, b: string) {
  const da = Date.parse(a),
    db = Date.parse(b);
  if (!isNaN(da) && !isNaN(db) && /\d{3,4}/.test(a) && /\d{3,4}/.test(b))
    return da - db;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}
export function sortEvents(events: Event[]) {
  const ordered = events.length > 0 && events.every((e) => e.order != null);
  return [...events].sort((a, b) =>
    ordered ? a.order! - b.order! : compareWhen(a.when, b.when),
  );
}
/** Swap an event with its neighbour, fixing an explicit order first. */
function shift(p: Project, key: string, by: -1 | 1) {
  const list = sortEvents(p.events || []);
  list.forEach((e, i) => {
    const x = p.events!.find((y) => y.id === e.id)!;
    x.order = i;
  });
  const i = list.findIndex((e) => e.id === key),
    j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return;
  const a = p.events!.find((y) => y.id === list[i].id)!,
    b = p.events!.find((y) => y.id === list[j].id)!;
  [a.order, b.order] = [b.order, a.order];
}

export function Timeline({ s }: { s: Studio }) {
  const { p, update } = s;
  const allEvents = sortEvents(p.events || []);
  const [cast, byCast] = useState("");
  const [place, byPlace] = useState("");
  const [thread, byThread] = useState("");
  const filtered = !!(cast || place || thread);
  const actor = p.entries.find((x) => x.id === cast);
  const indexByScene = linesByScene(s.analysisProject);
  const locations = new Map<string, string>();
  const storylines = new Set<string>();
  const matches = new Set<string>();
  for (const { scene } of s.rows) {
    const entry = scenePlace(p, scene);
    const location = entry?.id || scene.location;
    if (location) locations.set(location, entry?.title || location);
    const names = threadNames(scene.threads);
    names.forEach((t) => storylines.add(t));
    if (place && location !== place) continue;
    if (thread && !names.includes(thread)) continue;
    if (
      cast &&
      !scene.cast?.includes(cast) &&
      !actor?.progression?.some((a) => a.scene === scene.id) &&
      !indexByScene
        .get(scene.id)
        ?.some((l) => actor && speakerMatches(l, actor))
    )
      continue;
    matches.add(scene.id);
  }
  const events = filtered
    ? allEvents.filter((e) => matches.has(e.scene))
    : allEvents;
  const clear = () => {
    byCast("");
    byPlace("");
    byThread("");
  };
  const [active, select] = useState("");
  const [newTrack, setNewTrack] = useState(false);
  const event = events.find((e) => e.id === active);
  useEffect(() => setNewTrack(false), [active]);
  const tracks = [...new Set(events.map((e) => e.track?.trim() || "Main"))];
  const whens = [...new Set(events.map((e) => e.when.trim()))];
  const viewer = s.user.role === "viewer";
  // Columns follow the event order; events that share a "when" share one.
  const columns: { when: string; events: Event[] }[] = [];
  for (const e of events) {
    const last = columns.at(-1);
    if (last && last.when === e.when.trim()) last.events.push(e);
    else columns.push({ when: e.when.trim(), events: [e] });
  }
  function edit(fields: Partial<Event>) {
    update((p) =>
      Object.assign(
        p.events!.find((x) => x.id === event!.id)!,
        fields,
      ),
    );
  }
  function add(track?: string) {
    clear();
    const key = id();
    const ordered =
      allEvents.length > 0 && allEvents.every((e) => e.order != null);
    update((p) =>
      (p.events ??= []).push({
        id: key,
        title: "",
        when: event?.when || "Day " + (columns.length + 1),
        track: track ?? event?.track,
        scene: s.row.scene.id,
        body: "",
        ...(ordered
          ? { order: Math.max(...allEvents.map((e) => e.order!)) + 1 }
          : {}),
      }),
    );
    select(key);
  }
  const turning = s.rows.flatMap((r) =>
    p.entries.flatMap(
      (e) =>
        e.progression
          ?.filter(
            (x) =>
              x.scene === r.scene.id &&
              matches.has(x.scene) &&
              (!cast || cast === e.id),
          )
          .map((x) => ({ r, e, x })) || [],
    ),
  );
  const index = event ? events.indexOf(event) : -1;
  return (
    <div className="timeline-layout">
      <section className="stack">
        <div className="flow">
          <h2 className="grow">Story timeline</h2>
          <button className="primary" disabled={viewer} onClick={() => add()}>
            <Plus /> Add event
          </button>
        </div>
        {(allEvents.length > 0 || filtered || turning.length > 0) && (
          <div className="scene-filters">
            <label>
              Cast member
              <select value={cast} onChange={(e) => byCast(e.target.value)}>
                <option value="">All characters</option>
                {p.entries.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Location
              <select value={place} onChange={(e) => byPlace(e.target.value)}>
                <option value="">All locations</option>
                {[...locations].map(([key, title]) => (
                  <option key={key} value={key}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Storyline
              <select value={thread} onChange={(e) => byThread(e.target.value)}>
                <option value="">All threads</option>
                {[...storylines].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            {filtered && <button onClick={clear}>Clear filters</button>}
          </div>
        )}
        {filtered && !events.length ? (
          <p role="status">No linked events match these filters.</p>
        ) : !events.length ? (
          <div className="empty-state">
            <h3>Plot what happens when</h3>
            <p>
              Add events with a day or date. Give parallel storylines their own
              timeline (for example “Kingdom” and “Rebels”) to see them side by
              side, and link each event to the scene that shows it.
            </p>
          </div>
        ) : (
          <div
            className="swimlanes"
            role="region"
            aria-label="Timeline lanes"
            tabIndex={0}
          >
            <div
              className="lanes-grid"
              style={{
                gridTemplateColumns:
                  "minmax(90px, max-content) repeat(" +
                  columns.length +
                  ", minmax(150px, 1fr))",
              }}
            >
              <span className="lane-corner" />
              {columns.map((c, i) => (
                <strong key={i} className="lane-when">
                  {c.when || "Undated"}
                </strong>
              ))}
              {tracks.map((t) => (
                <div
                  key={t}
                  className="lane-row"
                  style={{ display: "contents" }}
                >
                  <span className="lane-name">
                    {t}
                    <button
                      className="icon"
                      title={"Add an event to " + t}
                      aria-label={"Add an event to " + t}
                      disabled={viewer}
                      onClick={() => add(t === "Main" ? "" : t)}
                    >
                      <Plus />
                    </button>
                  </span>
                  {columns.map((c, i) => (
                    <div key={i} className="lane-cell">
                      {c.events
                        .filter((e) => (e.track?.trim() || "Main") === t)
                        .map((e) => (
                          <button
                            key={e.id}
                            className="lane-event"
                            aria-pressed={e.id === active}
                            onClick={() => select(e.id === active ? "" : e.id)}
                          >
                            {e.title || "Untitled event"}
                            {e.scene && (
                              <small>
                                {(() => {
                                  const r = s.rows.find(
                                    (r) => r.scene.id === e.scene,
                                  );
                                  return r ? sceneNumber(r) : "";
                                })()}
                              </small>
                            )}
                          </button>
                        ))}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
        {turning.length > 0 && (
          <details>
            <summary>Character turning points · {turning.length}</summary>
            <ul className="turning">
              {turning.map(({ r, e, x }) => (
                <li key={x.id}>
                  <button
                    className="link-entry"
                    onClick={() => s.go(r.scene.id)}
                  >
                    {sceneNumber(r)}
                  </button>{" "}
                  <button
                    className="link-entry"
                    onClick={() => s.showEntry(e.id)}
                  >
                    {e.title}
                  </button>
                  : {x.body}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      {event && (
        <section
          className="panel stack event-editor"
          aria-label="Event details"
        >
          <div className="flow">
            <h3 className="grow">Event</h3>
            <button
              className="icon"
              title="Move earlier"
              aria-label="Move earlier"
              disabled={index <= 0 || viewer || filtered}
              onClick={() => update((p) => shift(p, event.id, -1))}
            >
              <ArrowUp />
            </button>
            <button
              className="icon"
              title="Move later"
              aria-label="Move later"
              disabled={index >= events.length - 1 || viewer || filtered}
              onClick={() => update((p) => shift(p, event.id, 1))}
            >
              <ArrowDown />
            </button>
            <button
              className="icon"
              title="Close"
              aria-label="Close event details"
              onClick={() => select("")}
            >
              <X />
            </button>
          </div>
          <label>
            Event title
            <input
              autoFocus
              value={event.title}
              disabled={viewer}
              onChange={(e) => edit({ title: e.target.value })}
            />
          </label>
          <div className="twins">
            <label>
              Story date or day
              <input
                list="event-whens"
                value={event.when}
                disabled={viewer}
                onChange={(e) => edit({ when: e.target.value })}
              />
              <datalist id="event-whens">
                {whens.map((w) => (
                  <option key={w} value={w} />
                ))}
              </datalist>
            </label>
            <label>
              Timeline
              {newTrack ? (
                <input
                  autoFocus
                  placeholder="New timeline name"
                  value={event.track || ""}
                  disabled={viewer}
                  onChange={(e) => edit({ track: e.target.value })}
                  onBlur={() => setNewTrack(false)}
                  onKeyDown={(e) =>
                    e.key === "Enter" && !composing(e) && setNewTrack(false)
                  }
                />
              ) : (
                <select
                  value={event.track?.trim() || "Main"}
                  disabled={viewer}
                  onChange={(e) => {
                    if (e.target.value === "\u0000new") {
                      edit({ track: "" });
                      setNewTrack(true);
                    } else
                      edit({
                        track: e.target.value === "Main" ? "" : e.target.value,
                      });
                  }}
                >
                  {[...new Set(["Main", ...tracks])].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                  <option value={"\u0000new"}>New timeline…</option>
                </select>
              )}
            </label>
          </div>
          <small className="hint-text">
            Days and dates sort in story order (“Day 2” before “Day 10”). Use
            the arrows to fine-tune.
          </small>
          <label>
            What happens
            <textarea
              rows={5}
              value={event.body}
              disabled={viewer}
              onChange={(e) => edit({ body: e.target.value })}
            />
          </label>
          <label>
            Linked scene
            <select
              value={event.scene}
              disabled={viewer}
              onChange={(e) => edit({ scene: e.target.value })}
            >
              <option value="">Unlinked</option>
              {s.rows.map((r) => (
                <option key={r.scene.id} value={r.scene.id}>
                  {sceneLabel(r)}
                </option>
              ))}
            </select>
          </label>
          <div className="flow">
            <button
              className="secondary"
              disabled={!s.rows.some((r) => r.scene.id === event.scene)}
              onClick={() => s.go(event.scene)}
            >
              Open scene
            </button>
            <div className="grow" />
            <button
              className="danger"
              disabled={viewer}
              onClick={() => {
                select("");
                s.undoable("Event deleted", (p) => {
                  p.events = p.events?.filter((x) => x.id !== event.id);
                });
              }}
            >
              <Trash2 /> Delete event
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

/* ─────────────────────────────── Maps ─────────────────────────────── */

const placeFirst = (a: Entry, b: Entry) => {
  const place = (e: Entry) =>
    /location|place|region|city|realm|world|building/i.test(e.category) ? 0 : 1;
  return (
    place(a) - place(b) ||
    a.category.localeCompare(b.category) ||
    a.title.localeCompare(b.title)
  );
};
export function Maps({ s }: { s: Studio }) {
  const [files, list] = useState<{ id: string; title: string }[]>([]),
    [error, fail] = useState(""),
    [place, choose] = useState(""),
    [pin, focus] = useState(""),
    [zoom, setZoom] = useState(1),
    [dragging, setDragging] = useState<{
      id: string;
      x: number;
      y: number;
    } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const viewer = s.user.role === "viewer";
  useEffect(() => {
    api("media")
      .then(list)
      .catch((e) => fail(e.message));
  }, []);
  useEffect(() => {
    if (!place) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        choose("");
      }
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [place]);
  const maps = s.p.maps || [];
  const active = s.view("Maps", "");
  const map = maps.find((m) => m.id === active) || maps[0];
  const entry = (key: string) => s.p.entries.find((e) => e.id === key);
  function edit(fn: (m: NonNullable<Project["maps"]>[number]) => void) {
    s.update((p) => {
      const m = p.maps?.find((m) => m.id === map.id);
      if (m) fn(m);
    });
  }
  const selected = map?.pins.find((x) => x.id === pin);
  function add(image = "", title = "New map") {
    const key = id();
    s.update((p) => (p.maps ??= []).push({ id: key, image, title, pins: [] }));
    s.setView("Maps", key);
  }
  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return {
      x: Math.min(100, Math.max(0, ((e.clientX - r.left) * 100) / r.width)),
      y: Math.min(100, Math.max(0, ((e.clientY - r.top) * 100) / r.height)),
    };
  };
  const sorted = [...s.p.entries].sort(placeFirst);
  const cats = [...new Set(sorted.map((e) => e.category))];
  return (
    <section className="stack">
      <div className="flow">
        <h2 className="grow">World maps</h2>
        <FilePicker
          label="Import map image"
          accept="image/png,image/jpeg,image/webp"
          disabled={viewer}
          onFile={async (f) => {
            try {
              const item = await api(
                "media?title=" + encodeURIComponent(f.name),
                "POST",
                f,
              );
              list([item, ...files]);
              add(item.id, item.title.replace(/\.[a-z]+$/i, ""));
              fail("");
            } catch (e: any) {
              fail(e.message);
            }
          }}
        />
        <button className="secondary" disabled={viewer} onClick={() => add()}>
          <Plus /> Blank map
        </button>
      </div>
      {maps.length > 1 && (
        <div className="chips" role="group" aria-label="Maps">
          {maps.map((x) => (
            <button
              key={x.id}
              aria-pressed={x === map}
              onClick={() => {
                s.setView("Maps", x.id);
                focus("");
              }}
            >
              {x.title || "Untitled map"}
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {!map ? (
        <div className="empty-state">
          <h3>Pin your places on a map</h3>
          <p>
            Upload a map image (PNG, JPEG or WebP, up to 64 MiB) or start from a
            blank grid, then pin Codex locations to it. Pins link to every scene
            set there.
          </p>
        </div>
      ) : (
        <>
          <div className="map-tools flow">
            <input
              aria-label="Map title"
              value={map.title}
              disabled={viewer}
              onChange={(e) => edit((m) => (m.title = e.target.value))}
            />
            <select
              aria-label="Background"
              value={map.image}
              disabled={viewer}
              onChange={(e) => edit((m) => (m.image = e.target.value))}
            >
              <option value="">Blank grid</option>
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title}
                </option>
              ))}
            </select>
            <select
              aria-label="Add a pin"
              value={place}
              disabled={viewer}
              onChange={(e) => {
                choose(e.target.value);
                focus("");
              }}
            >
              <option value="">Add a pin…</option>
              {cats.map((c) => (
                <optgroup key={c} label={c}>
                  {sorted
                    .filter((e) => e.category === c)
                    .map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.title}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <div className="grow" />
            <div className="zoom" role="group" aria-label="Zoom">
              <button
                className="icon"
                aria-label="Zoom out"
                title="Zoom out"
                disabled={zoom <= 1}
                onClick={() => setZoom(Math.max(1, zoom - 0.5))}
              >
                <Minus />
              </button>
              <button
                className="secondary"
                title="Fit to width"
                onClick={() => setZoom(1)}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                className="icon"
                aria-label="Zoom in"
                title="Zoom in"
                disabled={zoom >= 4}
                onClick={() => setZoom(Math.min(4, zoom + 0.5))}
              >
                <Plus />
              </button>
            </div>
          </div>
          {place && (
            <div className="pin-banner" role="status">
              Click the map to place <strong>{entry(place)?.title}</strong>.
              <button className="secondary" onClick={() => choose("")}>
                Cancel
              </button>
            </div>
          )}
          <div className="map-scroll">
            <div
              ref={box}
              className={"worldmap" + (place ? " pinning" : "")}
              style={{ width: zoom * 100 + "%" }}
              onClick={(e) => {
                if (!place || viewer) return;
                const key = id(),
                  { x, y } = at(e);
                edit((m) => m.pins.push({ id: key, place, x, y }));
                choose("");
                focus(key);
              }}
            >
              {map.image && (
                <img
                  alt={map.title}
                  draggable={false}
                  src={
                    "/api/media/" +
                    encodeURIComponent(map.image) +
                    "?book=" +
                    encodeURIComponent(book)
                  }
                />
              )}
              {map.pins.map((x) => {
                const live = dragging?.id === x.id ? dragging : x;
                return (
                  <button
                    key={x.id}
                    className="pin"
                    style={{ left: live.x + "%", top: live.y + "%" }}
                    aria-pressed={pin === x.id}
                    title={viewer ? undefined : "Drag to move"}
                    onPointerDown={(e) => {
                      if (viewer || place) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      moved.current = false;
                      setDragging({ id: x.id, x: x.x, y: x.y });
                    }}
                    onPointerMove={(e) => {
                      if (dragging?.id !== x.id) return;
                      moved.current = true;
                      setDragging({ id: x.id, ...at(e) });
                    }}
                    onPointerUp={() => {
                      if (dragging?.id === x.id && moved.current) {
                        const { x: nx, y: ny } = dragging;
                        edit((m) => {
                          const p = m.pins.find((y) => y.id === x.id);
                          if (p) Object.assign(p, { x: nx, y: ny });
                        });
                      }
                      setDragging(null);
                    }}
                    onKeyDown={(e) => {
                      const d = {
                        ArrowLeft: [-1, 0],
                        ArrowRight: [1, 0],
                        ArrowUp: [0, -1],
                        ArrowDown: [0, 1],
                      }[e.key];
                      if (!d || viewer) return;
                      e.preventDefault();
                      edit((m) => {
                        const p = m.pins.find((y) => y.id === x.id);
                        if (p) {
                          p.x = Math.min(100, Math.max(0, p.x + d[0] * 0.5));
                          p.y = Math.min(100, Math.max(0, p.y + d[1] * 0.5));
                        }
                      });
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!moved.current) focus(pin === x.id ? "" : x.id);
                      moved.current = false;
                    }}
                  >
                    <span aria-hidden="true">◆</span>{" "}
                    {entry(x.place)?.title || "Missing"}
                  </button>
                );
              })}
            </div>
          </div>
          <small className="hint-text">
            Drag a pin to move it, or select it and use the arrow keys.
          </small>
          {selected && (
            <div className="panel stack" aria-label="Pin details">
              <div className="flow">
                <button
                  className="link-entry grow"
                  onClick={() => s.showEntry(selected.place)}
                >
                  <strong>
                    {entry(selected.place)?.title || "Missing entry"}
                  </strong>
                </button>
                <button
                  className="danger"
                  disabled={viewer}
                  onClick={() => {
                    focus("");
                    s.undoable("Pin removed", (p) => {
                      const m = p.maps?.find((m) => m.id === map.id);
                      if (m)
                        m.pins = m.pins.filter((x) => x.id !== selected.id);
                    });
                  }}
                >
                  <Trash2 /> Remove pin
                </button>
              </div>
              {entry(selected.place)?.body && (
                <p className="excerpt">
                  {entry(selected.place)!.body.slice(0, 320)}
                </p>
              )}
              {(() => {
                const here = s.rows.filter(
                  (r) =>
                    r.scene.location === selected.place ||
                    (!!r.scene.location &&
                      r.scene.location === entry(selected.place)?.title),
                );
                return here.length ? (
                  <div className="flow">
                    <small>Scenes set here:</small>
                    {here.map((r) => (
                      <button
                        key={r.scene.id}
                        className="secondary"
                        onClick={() => s.go(r.scene.id)}
                      >
                        {sceneLabel(r)}
                      </button>
                    ))}
                  </div>
                ) : (
                  <small>No scenes use this location yet.</small>
                );
              })()}
            </div>
          )}
          <div className="flow">
            <div className="grow" />
            <button
              className="danger"
              disabled={viewer}
              onClick={() => {
                const gone = map.id;
                s.setView("Maps", "");
                s.undoable(
                  "Map removed. The image stays in your media library.",
                  (p) => {
                    p.maps = p.maps?.filter((x) => x.id !== gone);
                  },
                );
              }}
            >
              <Trash2 /> Remove map
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/* ────────────────────────── Board › Pacing ────────────────────────── */

const series = [
  {
    field: "tension",
    name: "Tension",
    low: "calm",
    high: "intense",
    color: "var(--series-1)",
  },
  {
    field: "emotion",
    name: "Tone",
    low: "bleak",
    high: "joyful",
    color: "var(--series-2)",
  },
] as const;
export function Pacing({ s }: { s: Studio }) {
  const { rows, update } = s;
  const key = s.view("Pacing scene", s.row.scene.id);
  const set = (id: string) => s.setView("Pacing scene", id);
  const metrics = (
    [
      { key: "seconds", label: "Dialogue seconds" },
      { key: "branches", label: "Branch points" },
      { key: "words", label: "Manuscript words" },
    ] as const
  ).filter((m) => s.gameTools || m.key === "words");
  const [metric, show] = useState<"seconds" | "branches" | "words" | "">("");
  const byScene = linesByScene(s.analysisProject);
  const values = rows.map((r) =>
    measures(r.scene, byScene.get(r.scene.id) || []),
  );
  const peak = metric ? values.reduce((n, m) => Math.max(n, m[metric]), 0) : 0;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setWidth(Math.max(320, e.contentRect.width)),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const row = rows.find((r) => r.scene.id === key) || s.row;
  const left = 34,
    right = 12,
    top = 12,
    plot = 180,
    height = top + plot + 46;
  const x = (i: number) =>
    left +
    (rows.length < 2
      ? (width - left - right) / 2
      : (i * (width - left - right)) / (rows.length - 1));
  const y = (v: number) => top + plot - (v * plot) / 10;
  const every = Math.max(
    1,
    Math.ceil((rows.length * 34) / Math.max(1, width - left - right)),
  );
  const rated = rows.filter(
    (r) => r.scene.tension != null || r.scene.emotion != null,
  ).length;
  return (
    <section className="pacing stack">
      <div className="flow">
        <h2 className="grow">Tension and tone</h2>
        <div className="legend" aria-label="Legend">
          {series.map((x) => (
            <span key={x.field}>
              <i style={{ background: x.color }} className={x.field} /> {x.name}{" "}
              ({x.low} → {x.high})
            </span>
          ))}
          <span>
            <i className="hollow" /> Not rated yet
          </span>
        </div>
      </div>
      {!rated && (
        <p className="hint-text">
          No scene is rated yet. Choose a scene below, or click a column in the
          chart, and set its tension and tone.
        </p>
      )}
      <div className="scene-filters">
        <label>
          Pacing overlay
          <select
            value={metric}
            onChange={(e) => show(e.target.value as typeof metric)}
          >
            <option value="">Ratings only</option>
            {metrics.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        {metric && <small>Bars use a separate scale from 0 to {peak}.</small>}
        <small role="status">
          {metrics
            .map((m) => m.label + " · " + values[rows.indexOf(row)][m.key])
            .join(" / ")}
        </small>
      </div>
      <div ref={box} className="pace-box">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={"Tension and tone across " + rows.length + " scenes"}
        >
          {[0, 5, 10].map((v) => (
            <g key={v}>
              <line
                x1={left}
                x2={width - right}
                y1={y(v)}
                y2={y(v)}
                stroke="var(--edge)"
              />
              <text x={left - 8} y={y(v) + 4} textAnchor="end" className="axis">
                {v}
              </text>
            </g>
          ))}
          {rows.map((r, i) =>
            i > 0 && rows[i - 1].chapter !== r.chapter ? (
              <line
                key={"ch" + i}
                x1={(x(i) + x(i - 1)) / 2}
                x2={(x(i) + x(i - 1)) / 2}
                y1={top}
                y2={top + plot}
                stroke="var(--edge)"
                strokeDasharray="3 4"
              />
            ) : null,
          )}
          {rows.map((r, i) => (
            <rect
              key={"hit" + i}
              x={
                x(i) -
                Math.max(
                  6,
                  (width - left - right) / Math.max(1, rows.length) / 2,
                )
              }
              width={Math.max(
                12,
                (width - left - right) / Math.max(1, rows.length),
              )}
              y={top}
              height={plot + 30}
              className={"pace-col" + (r === row ? " active" : "")}
              onClick={() => set(r.scene.id)}
            >
              <title>
                {sceneLabel(r)}
                {metric
                  ? " · " +
                    values[i][metric] +
                    " " +
                    metrics.find((m) => m.key === metric)?.label
                  : ""}
              </title>
            </rect>
          ))}
          {metric &&
            peak > 0 &&
            values.map((m, i) => {
              const height = (plot * m[metric]) / peak;
              const w = Math.min(
                20,
                ((width - left - right) / values.length) * 0.6,
              );
              return (
                <rect
                  key={rows[i].scene.id}
                  x={x(i) - w / 2}
                  y={top + plot - height}
                  width={w}
                  height={height}
                  fill="var(--series-3)"
                  opacity=".34"
                  pointerEvents="none"
                />
              );
            })}
          {series.map((sr, j) => {
            // Break the line at unrated scenes instead of drawing them at 5.
            const parts: string[][] = [[]];
            rows.forEach((r, i) => {
              const v = r.scene[sr.field];
              if (v == null) parts.push([]);
              else parts.at(-1)!.push(x(i) + "," + y(v));
            });
            return (
              <g
                key={sr.field}
                style={{ color: sr.color }}
                pointerEvents="none"
              >
                {parts
                  .filter((p) => p.length > 1)
                  .map((p, k) => (
                    <polyline
                      key={k}
                      points={p.join(" ")}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeDasharray={j ? "6 4" : undefined}
                    />
                  ))}
                {rows.map((r, i) => {
                  const v = r.scene[sr.field];
                  const cy = v == null ? y(5) + (j ? 5 : -5) : y(v);
                  const big = r === row ? 1.5 : 1;
                  return j ? (
                    <rect
                      key={i}
                      x={x(i) - 3.5 * big}
                      y={cy - 3.5 * big}
                      width={7 * big}
                      height={7 * big}
                      fill={v == null ? "var(--base)" : "currentColor"}
                      stroke="currentColor"
                      strokeWidth="1.5"
                    />
                  ) : (
                    <circle
                      key={i}
                      cx={x(i)}
                      cy={cy}
                      r={4 * big}
                      fill={v == null ? "var(--base)" : "currentColor"}
                      stroke="currentColor"
                      strokeWidth="1.5"
                    />
                  );
                })}
              </g>
            );
          })}
          {rows.map((r, i) =>
            i % every === 0 || r === row ? (
              <text
                key={"x" + i}
                x={x(i)}
                y={top + plot + 18}
                textAnchor="middle"
                className={"axis" + (r === row ? " active" : "")}
                pointerEvents="none"
              >
                {sceneNumber(r)}
              </text>
            ) : null,
          )}
          <text x={left} y={height - 6} className="axis">
            Scenes (chapter.scene) · dashed lines separate chapters
          </text>
        </svg>
      </div>
      <div className="panel pace-editor">
        <label>
          Scene
          <select value={row.scene.id} onChange={(e) => set(e.target.value)}>
            {rows.map((r) => (
              <option key={r.scene.id} value={r.scene.id}>
                {sceneLabel(r)}
              </option>
            ))}
          </select>
        </label>
        {series.map((sr) => {
          const v = row.scene[sr.field];
          return (
            <div key={sr.field} className="pace-slider">
              <label>
                <span>
                  <i style={{ background: sr.color }} className={sr.field} />{" "}
                  {sr.name} · {sr.low} to {sr.high}:{" "}
                  <strong>{v ?? "not rated"}</strong>
                </span>
                <input
                  type="range"
                  min="0"
                  max="10"
                  value={v ?? 5}
                  disabled={s.user.role === "viewer"}
                  style={{ accentColor: sr.color }}
                  onChange={(e) =>
                    update((p) => {
                      const r = outline(p).find(
                        (r) => r.scene.id === row.scene.id,
                      );
                      if (r) r.scene[sr.field] = +e.target.value;
                    })
                  }
                />
              </label>
              {v != null && (
                <button
                  className="secondary"
                  onClick={() =>
                    update((p) => {
                      const r = outline(p).find(
                        (r) => r.scene.id === row.scene.id,
                      );
                      if (r) delete r.scene[sr.field];
                    })
                  }
                >
                  Clear
                </button>
              )}
            </div>
          );
        })}
        <button
          className="secondary self-start"
          onClick={() => s.go(row.scene.id)}
        >
          Open {sceneTitle(row.scene)}
        </button>
      </div>
    </section>
  );
}

/* ────────────────────────── Board › Threads ───────────────────────── */

const names = threadNames;
export function Threads({ s }: { s: Studio }) {
  const { p, rows, update } = s;
  const viewer = s.user.role === "viewer";
  const threads = [...new Set(rows.flatMap((r) => names(r.scene.threads)))];
  const [draft, setDraft] = useState("");
  const [draftScene, setDraftScene] = useState(s.row.scene.id);
  const pos = (key: string) => rows.findIndex((r) => r.scene.id === key);
  const options = rows.map((r) => (
    <option key={r.scene.id} value={r.scene.id}>
      {sceneLabel(r)}
    </option>
  ));
  function setThreads(scene: string, fn: (list: string[]) => string[]) {
    update((p) => {
      const r = outline(p).find((r) => r.scene.id === scene);
      if (r) r.scene.threads = fn(names(r.scene.threads)).join(", ");
    });
  }
  async function rename(from: string, input: HTMLInputElement) {
    const next = input.value.replace(/[,\n]/g, " ").trim();
    input.value = from;
    if (!next || next === from) return;
    const merging = threads.includes(next);
    if (
      merging &&
      !(await ask({
        title: "Merge plot threads?",
        body: `All scenes in “${from}” will move to the existing thread “${next}”.`,
        confirm: "Merge threads",
        danger: true,
      }))
    )
      return;
    s.undoable(merging ? "Threads merged" : "Thread renamed", (p) => {
      for (const r of outline(p))
        if (names(r.scene.threads).includes(from))
          r.scene.threads = [
            ...new Set(
              names(r.scene.threads).map((x) => (x === from ? next : x)),
            ),
          ].join(", ");
    });
  }
  const dot = (i: number) =>
    rows.length < 2 ? 50 : (i * 100) / (rows.length - 1);
  return (
    <div className="threads stack">
      <p className="hint-text">
        A <strong>plot thread</strong> follows a storyline across many scenes. A{" "}
        <strong>setup and payoff</strong> tracks a single promise to the reader,
        from the scene that plants it to the one that pays it off.
      </p>
      <section className="stack">
        <h2>Plot threads</h2>
        {!threads.length && (
          <div className="empty-state">
            <h3>No plot threads yet</h3>
            <p>
              Name a storyline and the scene where it starts, then add the other
              scenes it runs through.
            </p>
          </div>
        )}
        {threads.map((t) => {
          const here = rows.filter((r) => names(r.scene.threads).includes(t));
          return (
            <div key={t} className="thread-row">
              <input
                className="thread-name"
                aria-label={"Rename thread " + t}
                defaultValue={t}
                disabled={viewer}
                onBlur={(e) => void rename(t, e.currentTarget)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  // Don't also activate the button focused by the merge dialog.
                  e.preventDefault();
                  e.currentTarget.blur();
                }}
              />
              <div className="thread-strip" aria-hidden="true">
                {here.map((r) => (
                  <i
                    key={r.scene.id}
                    style={{ left: dot(pos(r.scene.id)) + "%" }}
                    title={sceneLabel(r)}
                  />
                ))}
              </div>
              <div className="flow thread-scenes">
                {here.map((r) => (
                  <span key={r.scene.id} className="chip">
                    <button
                      onClick={() => s.go(r.scene.id)}
                      title={r.scene.summary || undefined}
                    >
                      {sceneLabel(r)} · {r.scene.status || "Planned"}
                    </button>
                    <button
                      className="icon"
                      aria-label={
                        "Remove " + t + " from " + sceneTitle(r.scene)
                      }
                      title="Remove from this scene"
                      disabled={viewer}
                      onClick={() =>
                        setThreads(r.scene.id, (l) => l.filter((x) => x !== t))
                      }
                    >
                      <X />
                    </button>
                  </span>
                ))}
                <select
                  aria-label={"Add " + t + " to a scene"}
                  value=""
                  disabled={viewer}
                  onChange={(e) =>
                    e.target.value &&
                    setThreads(e.target.value, (l) => [...l, t])
                  }
                >
                  <option value="">Add to scene…</option>
                  {rows
                    .filter((r) => !names(r.scene.threads).includes(t))
                    .map((r) => (
                      <option key={r.scene.id} value={r.scene.id}>
                        {sceneLabel(r)}
                      </option>
                    ))}
                </select>
              </div>
            </div>
          );
        })}
        <form
          className="flow"
          onSubmit={(e) => {
            e.preventDefault();
            const name = draft.replace(/[,\n]/g, " ").trim();
            if (!name || !draftScene) return;
            setThreads(draftScene, (l) => [...new Set([...l, name])]);
            setDraft("");
          }}
        >
          <input
            aria-label="New thread name"
            placeholder="New thread, e.g. The missing heir"
            value={draft}
            disabled={viewer}
            onChange={(e) => setDraft(e.target.value)}
          />
          <select
            aria-label="Starts in scene"
            value={draftScene}
            disabled={viewer}
            onChange={(e) => setDraftScene(e.target.value)}
          >
            {options}
          </select>
          <button className="secondary" disabled={!draft.trim() || viewer}>
            <Plus /> Add thread
          </button>
        </form>
      </section>
      <section className="stack">
        <h2>Setups and payoffs</h2>
        {!p.promises?.length && (
          <div className="empty-state">
            <h3>Nothing planted yet</h3>
            <p>
              Track a promise to the reader, such as a locked door or a
              prophecy, and make sure it pays off later.
            </p>
          </div>
        )}
        {p.promises?.map((t) => {
          const edit = (fields: object) =>
            update((p) =>
              Object.assign(
                p.promises!.find((x) => x.id === t.id)!,
                fields,
              ),
            );
          const state = payoffStatus(t, pos, pos(s.row.scene.id));
          return (
            <div key={t.id} className="promise">
              <input
                aria-label="What is being set up?"
                value={t.title}
                placeholder="What is being set up?"
                disabled={viewer}
                onChange={(e) => edit({ title: e.target.value })}
              />
              {(["setup", "due", "payoff"] as const).map((k) => (
                <label key={k} className="inline-label">
                  {k === "setup"
                    ? "Set up in"
                    : k === "due"
                      ? "Due by"
                      : "Paid off in"}
                  <select
                    value={t[k] || ""}
                    disabled={viewer}
                    onChange={(e) => edit({ [k]: e.target.value })}
                  >
                    <option value="">
                      {k === "due" ? "No deadline" : "Not yet"}
                    </option>
                    {options}
                  </select>
                </label>
              ))}
              <span className={"badge " + state[1]}>{state[0]}</span>
              <button
                className="icon danger"
                aria-label={"Delete setup " + (t.title || "")}
                title="Delete"
                disabled={viewer}
                onClick={() =>
                  s.undoable("Setup deleted", (p) => {
                    p.promises = p.promises?.filter((x) => x.id !== t.id);
                  })
                }
              >
                <Trash2 />
              </button>
            </div>
          );
        })}
        <button
          className="secondary self-start"
          disabled={viewer}
          onClick={() =>
            update((p) =>
              (p.promises ??= []).push({
                id: id(),
                title: "",
                setup: s.row.scene.id,
                payoff: "",
              }),
            )
          }
        >
          <Plus /> Add setup
        </button>
      </section>
    </div>
  );
}
