import { useState } from "react";
import { ArrowDown, ArrowUp, GripVertical, Trash2 } from "lucide-react";
import { outline, type Scene } from "../shared/model";
import { ownText } from "./direction";
import type { Studio } from "./store";
import {
  addDependency,
  blockedDependencies,
  measures,
  moveBeat,
  payoffStatus,
  scenePlace,
  speakerMatches,
} from "./scenes";
import { sceneLabel, sceneTitle } from "./ui";
import { categoryName } from "./categoryNames";
import { plural, t } from "./i18n";

export function openOverview(s: Studio, scene: string) {
  s.setView("Scene overview", scene);
  s.jump("Game", "Scene overview");
}

export function previewScene(s: Studio, key: string, line?: string) {
  s.setSource((prev) => ({
    ...prev,
    scene: key,
    mode: line ? "Conversation" : "Manuscript",
    first: line || prev.first,
  }));
  s.jump("Game", "Cutscenes");
}

function updateScene(s: Studio, key: string, edit: (scene: Scene) => void) {
  s.update((p) => {
    const row = outline(p).find((r) => r.scene.id === key);
    if (row) edit(row.scene);
  });
}

export function BeatEditor({ s, scene }: { s: Studio; scene: Scene }) {
  const [drag, setDrag] = useState<number>();
  const [message, report] = useState("");
  const raw = scene.beats || "";
  const beats = raw ? raw.split(/\r?\n/) : [];
  const viewer = s.user.role === "viewer";
  function move(from: number, to: number) {
    if (viewer || to < 0 || to >= beats.length || from === to) return;
    s.undoable(t("Beat moved"), (p) => {
      const row = outline(p).find((r) => r.scene.id === scene.id);
      if (row && row.scene.beats === raw)
        row.scene.beats = moveBeat(raw, from, to);
    });
    report(
      t("Beat {n} moved to position {place}", {
        n: String(from + 1),
        place: String(to + 1),
      }),
    );
    requestAnimationFrame(() =>
      document.getElementById("beat-" + scene.id + "-" + to)?.focus(),
    );
  }
  const blocked = blockedDependencies(
    s.rows.map((r) => r.scene),
    scene.id,
  );
  const position = s.rows.findIndex((r) => r.scene.id === scene.id);
  return (
    <div className="scene-beats stack">
      <label>
        {t("Story beats · one per line")}
        <textarea
          {...ownText(s.p)}
          value={raw}
          rows={3}
          readOnly={viewer}
          onChange={(e) =>
            updateScene(s, scene.id, (x) => {
              x.beats = e.target.value;
            })
          }
        />
      </label>
      {beats.length > 1 && (
        <>
          <small>
            {t(
              "Drag a beat, use its arrows or press Alt + ↑ or ↓ on its handle.",
            )}
          </small>
          <ol>
            {beats.map((beat, i) => (
              <li
                key={i}
                onDragOver={(e) => {
                  if (drag !== undefined) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (drag !== undefined) move(drag, i);
                  setDrag(undefined);
                }}
              >
                <span
                  id={"beat-" + scene.id + "-" + i}
                  tabIndex={viewer ? -1 : 0}
                  draggable={!viewer}
                  onDragStart={(e) => {
                    e.stopPropagation();
                    e.dataTransfer.setData(
                      "application/x-orchard-beat",
                      String(i),
                    );
                    e.dataTransfer.effectAllowed = "move";
                    setDrag(i);
                  }}
                  onDragEnd={() => setDrag(undefined)}
                  onKeyDown={(e) => {
                    if (!e.altKey || !["ArrowDown", "ArrowUp"].includes(e.key))
                      return;
                    e.preventDefault();
                    move(i, i + (e.key === "ArrowUp" ? -1 : 1));
                  }}
                >
                  <GripVertical aria-hidden="true" />
                  {i + 1}. {beat || t("Blank line")}
                </span>
                <button
                  disabled={viewer || i === 0}
                  aria-label={t("Move beat {n} up", { n: String(i + 1) })}
                  onClick={() => move(i, i - 1)}
                >
                  <ArrowUp />
                </button>
                <button
                  disabled={viewer || i === beats.length - 1}
                  aria-label={t("Move beat {n} down", { n: String(i + 1) })}
                  onClick={() => move(i, i + 1)}
                >
                  <ArrowDown />
                </button>
              </li>
            ))}
          </ol>
          <small role="status">{message}</small>
        </>
      )}
      <label>
        {t("Scene prerequisites")}
        <select
          disabled={viewer}
          value=""
          onChange={(e) => {
            const key = e.currentTarget.value;
            if (key)
              s.update((p) => {
                addDependency(p, scene.id, key);
              });
          }}
        >
          <option value="">{t("Add an earlier event…")}</option>
          {s.rows
            .filter(
              (r) =>
                !blocked.has(r.scene.id) &&
                !scene.dependsOn?.includes(r.scene.id),
            )
            .map((r) => (
              <option key={r.scene.id} value={r.scene.id}>
                {sceneLabel(r)}
              </option>
            ))}
        </select>
      </label>
      {scene.dependsOn?.map((key) => {
        const at = s.rows.findIndex((r) => r.scene.id === key);
        return (
          <div key={key} className="flow">
            <button
              className="link-entry"
              disabled={at < 0}
              onClick={() => openOverview(s, key)}
            >
              {at < 0 ? t("Missing scene") : sceneLabel(s.rows[at])}
            </button>
            {at >= position && (
              <small className="scene-warning">
                {t("Appears later in the manuscript")}
              </small>
            )}
            <button
              disabled={viewer}
              aria-label={
                at < 0
                  ? t("Remove prerequisite missing scene")
                  : t("Remove prerequisite {name}", {
                      name: sceneLabel(s.rows[at]),
                    })
              }
              onClick={() =>
                updateScene(s, scene.id, (x) => {
                  x.dependsOn = x.dependsOn?.filter((k) => k !== key);
                })
              }
            >
              <Trash2 />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function SceneOverview({ s }: { s: Studio }) {
  const { p, rows } = s;
  const key = s.view("Scene overview", s.row.scene.id);
  const row = rows.find((r) => r.scene.id === key) || s.row;
  const scene = row.scene;
  const viewer = s.user.role === "viewer";
  const lines = p.game?.lines.filter((l) => l.scene === scene.id) || [];
  const cast = p.entries.filter(
    (e) =>
      scene.cast?.includes(e.id) || lines.some((l) => speakerMatches(l, e)),
  );
  const place = scenePlace(p, scene);
  const linked = new Set(
    lines.flatMap((l) => l.choices.map((c) => c.quest)).filter(Boolean),
  );
  const stats = measures(scene, lines);
  const keys = new Set(p.game?.lines.map((l) => l.id));
  const issues = lines.filter(
    (l) =>
      (!l.text.trim() && !l.sequence?.length) ||
      l.choices.some((c) => c.target && !keys.has(c.target)),
  );
  const pos = (id: string) => rows.findIndex((r) => r.scene.id === id);
  const promises =
    p.promises?.filter((q) => [q.setup, q.due, q.payoff].includes(scene.id)) ||
    [];
  const dependents = rows.filter((r) => r.scene.dependsOn?.includes(scene.id));
  const visuals = lines.filter(
    (l) => l.sequence?.length || l.cue || l.animation || l.direction,
  );
  function board(view: string) {
    s.setBoard({ ...s.board, view });
    s.jump("Board");
  }
  return (
    <section className="scene-overview stack">
      <div className="flow">
        <h2 className="grow">{t("Scene overview")}</h2>
        <select
          aria-label={t("Overview scene")}
          value={scene.id}
          onChange={(e) => s.setView("Scene overview", e.target.value)}
        >
          {rows.map((r) => (
            <option key={r.scene.id} value={r.scene.id}>
              {sceneLabel(r)}
            </option>
          ))}
        </select>
      </div>
      <div className="scene-columns">
        <div className="stack">
          <section className="panel stack">
            <h3>{sceneTitle(scene)}</h3>
            <small>
              {[
                t(scene.status || "Planned"),
                plural(stats.words, { one: "{n} word", other: "{n} words" }),
                plural(lines.length, { one: "{n} line", other: "{n} lines" }),
                t("~{n}s of dialogue", { n: stats.seconds }),
                plural(stats.branches, {
                  one: "{n} decision",
                  other: "{n} decisions",
                }),
              ].join(" · ")}
            </small>
            {scene.summary && <p className="preserve">{scene.summary}</p>}
            <div className="flow">
              <button className="primary" onClick={() => s.go(scene.id)}>
                {t("Open manuscript")}
              </button>
              <button
                className="secondary"
                onClick={() => s.open("Scene", scene.id)}
              >
                {t("Scene details")}
              </button>
            </div>
            <h4>{t("Cast and setting")}</h4>
            <div className="flow">
              {cast.map((e) => (
                <button
                  key={e.id}
                  className="link-entry"
                  onClick={() => s.showEntry(e.id)}
                >
                  {e.title || t("Untitled entry")}
                </button>
              ))}
              {!cast.length && <small>{t("No cast linked")}</small>}
            </div>
            <div className="flow">
              {place && (
                <button
                  className="link-entry"
                  onClick={() => s.showEntry(place.id)}
                >
                  {t("Open {name}", { name: place.title })}
                </button>
              )}
              <select
                aria-label={t("Scene location")}
                value={place?.id || ""}
                disabled={viewer}
                onChange={(e) =>
                  updateScene(s, scene.id, (x) => {
                    x.location = e.target.value;
                  })
                }
              >
                <option value="">
                  {!place && scene.location ? scene.location : t("No location")}
                </option>
                {p.entries.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title} · {categoryName(e.category)}
                  </option>
                ))}
              </select>
            </div>
          </section>
          {!viewer && (
            <section className="panel stack">
              <h3>{t("Beats and dependencies")}</h3>
              <BeatEditor key={scene.id} s={s} scene={scene} />
              {dependents.length > 0 && (
                <div className="flow">
                  {t("Required by")}
                  {dependents.map((r) => (
                    <button
                      className="link-entry"
                      key={r.scene.id}
                      onClick={() => openOverview(s, r.scene.id)}
                    >
                      {sceneLabel(r)}
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
        <div className="stack">
          <section className="panel stack">
            <h3>{t("Dialogue and cutscenes")}</h3>
            <button
              className="secondary"
              onClick={() => previewScene(s, scene.id)}
            >
              {t("Storyboard from manuscript")}
            </button>
            <small>
              {plural(visuals.length, {
                one: "{n} line with direction",
                other: "{n} lines with direction",
              })}{" "}
              · {t("Choose a starting line to preview a conversation.")}
            </small>
            {lines.map((l) => (
              <div key={l.id} className="scene-line">
                <button onClick={() => s.showLine(l.id)}>
                  <b>{l.speaker || t("Narration")}</b>{" "}
                  {l.text || t("Visual beat")}
                </button>
                <button
                  className="link-entry"
                  onClick={() => previewScene(s, scene.id, l.id)}
                >
                  {t("Storyboard")}
                </button>
              </div>
            ))}
            {!lines.length && (
              <small>{t("No dialogue in this scene yet.")}</small>
            )}
          </section>
          <section className="panel stack">
            <h3>{t("Quests and open work")}</h3>
            {!linked.size && (
              <small>
                {t("No quest completions linked to these choices.")}
              </small>
            )}
            {[...linked].map((id) => {
              const quest = p.game?.quests.find((q) => q.id === id);
              return (
                <button
                  key={id}
                  className="link-entry"
                  onClick={() => {
                    s.setGame({ quest: id });
                    s.jump("Game", "Quests");
                  }}
                >
                  {quest?.title ||
                    (quest ? t("Untitled quest") : t("Missing quest"))}
                </button>
              );
            })}
            {issues.map((l) => (
              <button
                className="scene-warning"
                key={l.id}
                onClick={() => s.showLine(l.id)}
              >
                {l.speaker || t("Narration")} ·{" "}
                {l.choices.some((c) => c.target && !keys.has(c.target))
                  ? t("Broken destination")
                  : t("Empty line")}
              </button>
            ))}
            {promises.map((x) => (
              <button key={x.id} onClick={() => board("Threads")}>
                {x.title || t("Untitled setup")} ·{" "}
                {t(payoffStatus(x, pos, pos(scene.id))[0])}
              </button>
            ))}
            {scene.comments
              ?.filter((c) => !c.resolved)
              .map((c) => (
                <button key={c.id} onClick={() => s.go(scene.id)}>
                  {t("Open comment")} · {c.body}
                </button>
              ))}
            {!viewer && (
              <div className="flow">
                <button onClick={() => board("Threads")}>
                  {t("Plot threads")}
                </button>
                <button
                  onClick={() => {
                    s.setView("Pacing scene", scene.id);
                    board("Pacing");
                  }}
                >
                  {t("Review pacing")}
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}
