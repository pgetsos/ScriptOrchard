import { ownText } from "./direction";
import { composing } from "./keys";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import type { Studio } from "./store";
import { id } from "../shared/model";
import { sceneLabel, sceneNumber } from "./ui";
import {
  outOfDateOrder,
  placeByDate,
  shiftEvent,
  sortByDate,
  sortEvents,
  type Event,
} from "./timeline";
import {
  linesByScene,
  scenePlace,
  speakerMatches,
  threadNames,
} from "./scenes";
import { t } from "./i18n";

/** Events without a timeline of their own are on "Main". */
const trackName = (track: string) =>
  track === "Main" ? t("Main", {}, "timeline") : track;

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
    names.forEach((name) => storylines.add(name));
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
  function date(when: string) {
    update((p) => {
      p.events!.find((x) => x.id === event!.id)!.when = when;
      placeByDate(p, event!.id);
    });
  }
  function add(track?: string) {
    clear();
    const key = id();
    update((p) => {
      (p.events ??= []).push({
        id: key,
        title: "",
        when: event?.when || "Day " + (columns.length + 1),
        track: track ?? event?.track,
        scene: s.row.scene.id,
        body: "",
      });
      placeByDate(p, key);
    });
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
          <h2 className="grow">{t("Story timeline")}</h2>
          {!viewer && outOfDateOrder(allEvents) && (
            <button
              title={t("Some events were moved by hand")}
              onClick={() => s.undoable(t("Events sorted by date"), sortByDate)}
            >
              {t("Sort by date")}
            </button>
          )}
          {!viewer && (
            <button className="primary" onClick={() => add()}>
              <Plus /> {t("Add event")}
            </button>
          )}
        </div>
        {(allEvents.length > 0 || filtered || turning.length > 0) && (
          <div className="scene-filters">
            <label>
              {t("Cast member")}
              <select value={cast} onChange={(e) => byCast(e.target.value)}>
                <option value="">{t("All characters")}</option>
                {p.entries.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("Location")}
              <select value={place} onChange={(e) => byPlace(e.target.value)}>
                <option value="">{t("All locations")}</option>
                {[...locations].map(([key, title]) => (
                  <option key={key} value={key}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("Storyline")}
              <select value={thread} onChange={(e) => byThread(e.target.value)}>
                <option value="">{t("All threads")}</option>
                {[...storylines].map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {filtered && <button onClick={clear}>{t("Clear filters")}</button>}
          </div>
        )}
        {filtered && !events.length ? (
          <p role="status">{t("No linked events match these filters.")}</p>
        ) : !events.length ? (
          <div className="empty-state">
            <h3>{t("Plot what happens when")}</h3>
            <p>
              {t(
                "Add events with a day or date. Give parallel storylines their own timeline (for example “Kingdom” and “Rebels”) to see them side by side, and link each event to the scene that shows it.",
              )}
            </p>
          </div>
        ) : (
          <div
            className="swimlanes"
            role="region"
            aria-label={t("Timeline lanes")}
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
                  {c.when || t("Undated")}
                </strong>
              ))}
              {tracks.map((track) => (
                <div
                  key={track}
                  className="lane-row"
                  style={{ display: "contents" }}
                >
                  <span className="lane-name">
                    {trackName(track)}
                    {!viewer && (
                      <button
                        className="icon"
                        title={t("Add an event to {timeline}", {
                          timeline: trackName(track),
                        })}
                        aria-label={t("Add an event to {timeline}", {
                          timeline: trackName(track),
                        })}
                        onClick={() => add(track === "Main" ? "" : track)}
                      >
                        <Plus />
                      </button>
                    )}
                  </span>
                  {columns.map((c, i) => (
                    <div key={i} className="lane-cell">
                      {c.events
                        .filter((e) => (e.track?.trim() || "Main") === track)
                        .map((e) => (
                          <button
                            key={e.id}
                            className="lane-event"
                            aria-pressed={e.id === active}
                            onClick={() => select(e.id === active ? "" : e.id)}
                          >
                            {e.title || t("Untitled event")}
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
            <summary>
              {t("Character turning points · {n}", { n: turning.length })}
            </summary>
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
          aria-label={t("Event details")}
        >
          <div className="flow">
            <h3 className="grow">{t("Event")}</h3>
            <button
              className="icon"
              title={t("Move earlier")}
              aria-label={t("Move earlier")}
              disabled={index <= 0 || viewer || filtered}
              onClick={() => update((p) => shiftEvent(p, event.id, -1))}
            >
              <ArrowUp />
            </button>
            <button
              className="icon"
              title={t("Move later")}
              aria-label={t("Move later")}
              disabled={index >= events.length - 1 || viewer || filtered}
              onClick={() => update((p) => shiftEvent(p, event.id, 1))}
            >
              <ArrowDown />
            </button>
            <button
              className="icon"
              title={t("Close")}
              aria-label={t("Close event details")}
              onClick={() => select("")}
            >
              <X />
            </button>
          </div>
          <label>
            {t("Event title")}
            <input
              autoFocus
              {...ownText(s.p)}
              value={event.title}
              disabled={viewer}
              onChange={(e) => edit({ title: e.target.value })}
            />
          </label>
          <div className="twins">
            <label>
              {t("Story date or day")}
              <input
                list="event-whens"
                value={event.when}
                disabled={viewer}
                onChange={(e) => date(e.target.value)}
              />
              <datalist id="event-whens">
                {whens.map((w) => (
                  <option key={w} value={w} />
                ))}
              </datalist>
            </label>
            <label>
              {t("Timeline")}
              {newTrack ? (
                <input
                  autoFocus
                  placeholder={t("New timeline name")}
                  {...ownText(s.p)}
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
                  {[...new Set(["Main", ...tracks])].map((track) => (
                    <option key={track} value={track}>
                      {trackName(track)}
                    </option>
                  ))}
                  <option value={"\u0000new"}>{t("New timeline…")}</option>
                </select>
              )}
            </label>
          </div>
          <small className="hint-text">
            {t(
              "Days and dates sort in story order (“Day 2” before “Day 10”). Use the arrows to fine-tune. A new date moves the event again.",
            )}
          </small>
          <label>
            {t("What happens")}
            <textarea
              rows={5}
              {...ownText(s.p)}
              value={event.body}
              disabled={viewer}
              onChange={(e) => edit({ body: e.target.value })}
            />
          </label>
          <label>
            {t("Linked scene")}
            <select
              value={event.scene}
              disabled={viewer}
              onChange={(e) => edit({ scene: e.target.value })}
            >
              <option value="">{t("Unlinked")}</option>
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
              {t("Open scene")}
            </button>
            <div className="grow" />
            <button
              className="danger"
              disabled={viewer}
              onClick={() => {
                select("");
                s.undoable(t("Event deleted"), (p) => {
                  p.events = p.events?.filter((x) => x.id !== event.id);
                });
              }}
            >
              <Trash2 /> {t("Delete event")}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
