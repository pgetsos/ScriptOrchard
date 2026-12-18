import { useEffect, useRef, useState, useEffectEvent } from "react";
import { mediaSrc } from "./media";
import {
  ArrowRight,
  CornerUpLeft,
  RotateCcw,
  Pencil,
  ListChecks,
  RotateCw,
  Square,
} from "lucide-react";
import { reasons, type State } from "../server/game";
import { id, type Choice, type Game, type Line } from "../server/model";
import { replay, type Scenario } from "../server/narrative";
import { take } from "../server/production";
import { book, type Studio } from "./store";
import { Debug } from "./Events";
import { useCoverage } from "./GameTools";
import { ask, notify, sceneLabel } from "./ui";
import {
  beginSession,
  changesSince,
  coveragePath,
  followChoice,
  rewind,
  stepSession,
  type PlaySession,
} from "./playSession";
import "./playtest.css";
export type { PlaySession } from "./playSession";

type Props = {
  s: Studio;
  g: Game;
  first: string;
  open: (l: Line) => void;
  session: PlaySession | undefined;
  onSession: (session: PlaySession) => void;
};

function LineText({ text, animate }: { text: string; animate: boolean }) {
  const [length, reveal] = useState(0);
  const end = Array.from(text).length;
  useEffect(() => {
    reveal(0);
    if (!animate || !end) return;
    const began = performance.now();
    const timer = setInterval(() => {
      const now = Math.ceil((performance.now() - began) / 32);
      reveal((n) => Math.max(n, now));
      if (now >= end) clearInterval(timer);
    }, 32);
    return () => clearInterval(timer);
  }, [text, animate, end]);
  const showing = animate && length < end;
  return (
    <>
      <h2 aria-label={text}>
        {showing ? Array.from(text).slice(0, length).join("") : text}
      </h2>
      {showing && <button onClick={() => reveal(end)}>Show full line</button>}
    </>
  );
}

function Stage({
  s,
  line,
  locale,
  preview,
  animate,
}: {
  s: Studio;
  line: Line;
  locale: string;
  preview: boolean;
  animate: boolean;
}) {
  const speaker = s.p.entries.find((e) =>
    line.character
      ? e.id === line.character
      : line.speaker && e.title === line.speaker,
  );
  const row = s.rows.find((r) => r.scene.id === line.scene);
  const location = row?.scene.location;
  const place = location
    ? s.p.entries.find((e) => e.id === location || e.title === location)
    : undefined;
  const map =
    place &&
    s.p.maps?.find(
      (m) => m.image && m.pins.some((pin) => pin.place === place.id),
    );
  const artwork = place?.imageId || map?.image;
  const [missing, hide] = useState(false);
  const backdrop =
    !missing && artwork
      ? "/api/media/" +
        encodeURIComponent(artwork) +
        "?book=" +
        encodeURIComponent(book)
      : mediaSrc(place?.portrait);
  const spoken = line.translations[locale] || line.text;
  const recording = take(
    line,
    locale && line.translations[locale] ? locale : "",
  );
  const sound = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const clip = sound.current;
    return () => clip?.pause();
  }, [recording.audio]);
  return (
    <>
      <div className="play-context">
        <span>{row ? sceneLabel(row) : "Unlinked scene"}</span>
        {location && <span>{place?.title || location}</span>}
      </div>
      <div
        className="play-stage"
        data-art={(preview && !!backdrop) || undefined}
      >
        {preview && backdrop && (
          <img
            className="play-art"
            src={backdrop}
            alt=""
            onError={() => hide(true)}
          />
        )}
        {preview && speaker?.portrait && (
          <img
            className="play-portrait"
            alt={speaker.title}
            src={mediaSrc(speaker.portrait)}
          />
        )}
        <div className="play-caption">
          {preview && (
            <small>
              {[line.cue, line.animation, line.emotion]
                .filter(Boolean)
                .join(" · ")}
            </small>
          )}
          <strong>{speaker?.title || line.speaker || "Narration"}</strong>
          <LineText text={spoken || "…"} animate={animate} />
        </div>
      </div>
      {recording.audio && (
        <div className="play-audio">
          <audio
            controls
            aria-label="Voice take"
            src={mediaSrc(recording.audio)}
            ref={sound}
          />
          <button
            onClick={() => {
              const el = sound.current;
              if (!el) return;
              el.currentTime = 0;
              void el.play().catch(() =>
                notify("This recording could not be played.", {
                  tone: "error",
                }),
              );
            }}
          >
            Replay voice
          </button>
          {recording.stale && <small>Recording needs review</small>}
        </div>
      )}
    </>
  );
}

function SavePath({ s, g, run }: { s: Studio; g: Game; run: PlaySession }) {
  const [name, rename] = useState("");
  const [expected, expectLine] = useState(run.state.at);
  const [saved, record] = useState("");
  const disabled =
    s.user.role === "viewer" ||
    (g.scenarios?.length ?? 0) >= 200 ||
    run.choices.length > 500;
  async function save() {
    const test: Scenario = {
      id: id(),
      title: name.trim() || "Playthrough " + ((g.scenarios?.length ?? 0) + 1),
      start: run.first,
      path: run.choices.slice(),
      expected,
    };
    const result = replay(g, test);
    if (
      !result.passed &&
      !(await ask({
        title: "Save a failing test?",
        body:
          "Step " +
          result.step +
          " · " +
          result.error +
          ". Tests run with the project’s initial state and follow recorded choices only.",
        confirm: "Save test",
      }))
    )
      return;
    if (s.latest.current.game !== g) {
      notify("The project changed. Review the path again.", { tone: "error" });
      return;
    }
    s.update((p) => {
      if (p.game) (p.game.scenarios ??= []).push(test);
    });
    s.setView("Routes:test", test.id);
    record(test.id);
    notify("Narrative test saved");
  }
  return (
    <details className="save-play-path">
      <summary>
        <ListChecks /> Save path as test
      </summary>
      <div className="stack">
        <small>
          {run.choices.length} choices · Tests use initial values and exclude
          temporary overrides and triggers.
        </small>
        <label>
          Test name
          <input
            value={name}
            onChange={(e) => rename(e.target.value)}
            placeholder="Name this playthrough"
          />
        </label>
        <label>
          Expected result
          <select value={expected} onChange={(e) => expectLine(e.target.value)}>
            <option value="">Any ending</option>
            {g.lines.map((l, i) => (
              <option key={l.id} value={l.id}>
                {i + 1} · {l.speaker} · {l.text.slice(0, 55)}
              </option>
            ))}
          </select>
        </label>
        {disabled && (
          <small>
            {s.user.role === "viewer"
              ? "Only editors can save tests."
              : run.choices.length > 500
                ? "Tests support up to 500 choices."
                : "The project already has 200 tests."}
          </small>
        )}
        <div className="flow">
          <button
            className="primary"
            disabled={disabled || !!saved}
            onClick={() => void save()}
          >
            Save test
          </button>
          {saved && (
            <button
              onClick={() => {
                s.setView("Routes:test", saved);
                s.jump("Game", "Routes");
              }}
            >
              Open saved test
            </button>
          )}
        </div>
      </div>
    </details>
  );
}
export function Simulation({ g, s, first, open, session, onSession }: Props) {
  // These choices belong to the preview, including after an edit or graph visit.
  const player = s.view("Play:mode", "Developer") === "Player";
  const preview = s.view("Play:preview", "on") === "on";
  const typing = s.view("Play:typing", "off") === "on";
  const [reduce, setReduce] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [error, fail] = useState("");
  const [queue, replayChoices] = useState<string[]>([]);
  const coverage = useCoverage(g, first);
  const incoming = session?.first === first ? session : undefined;
  const run = incoming || beginSession(g, first);
  const { state, frames } = run;
  const at = g.lines.find((l) => l.id === state.at);
  const delta = changesSince(g, run);
  const replaying = queue.length > 0;
  const options =
    at?.choices.map((c) => ({ c, blocked: reasons(g, state, c) })) || [];
  const languages = [
    ...new Set(
      g.lines
        .flatMap((l) => [l, ...l.choices])
        .flatMap((l) => Object.keys(l.translations)),
    ),
  ];
  const requested = s.view("Play:language", "");
  const locale = languages.includes(requested) ? requested : "";
  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduce(preference.matches);
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);
  const begin = useEffectEvent(() => {
    if (!incoming) onSession(beginSession(g, first));
  });
  useEffect(() => {
    begin();
    replayChoices([]);
    fail("");
  }, [first]);
  function commit(next: PlaySession) {
    onSession(next);
    coverage.record(coveragePath(next));
    fail("");
  }
  function follow(c: Choice) {
    try {
      commit(followChoice(g, run, c));
      replayChoices(queue.slice(1));
    } catch (e) {
      fail(
        e instanceof Error ? e.message : "This response could not be played.",
      );
      replayChoices([]);
    }
  }
  function reset(repeat = false) {
    replayChoices(repeat ? run.choices.slice() : []);
    commit(beginSession(g, first));
  }
  function back(index?: number) {
    replayChoices([]);
    commit(rewind(run, index));
  }
  function trial(next: State, label: string) {
    replayChoices([]);
    commit(stepSession(run, next, label));
  }
  const replayNext = useEffectEvent(() => {
    const option = options.find(({ c }) => c.id === queue[0]);
    if (option && !option.blocked.length) return follow(option.c);
    fail(
      "Replay stopped at choice " +
        (run.choices.length + 1) +
        " · " +
        (option?.blocked.join(", ") || "Missing choice"),
    );
    replayChoices([]);
  });
  useEffect(() => {
    if (!queue.length) return;
    const timer = setTimeout(() => replayNext(), 1400);
    return () => clearTimeout(timer);
  }, [queue, g, incoming]);
  const stepKey = JSON.stringify([
    state.at,
    frames.length,
    locale,
    at?.text,
    at?.translations[locale],
  ]);
  return (
    <div className="playtest stack">
      <div className="flow play-actions">
        <div role="group" aria-label="Playback mode" className="play-mode">
          <button
            aria-pressed={player}
            onClick={() => s.setView("Play:mode", "Player")}
          >
            Player
          </button>
          <button
            aria-pressed={!player}
            onClick={() => s.setView("Play:mode", "Developer")}
          >
            Developer
          </button>
        </div>
        <div className="grow" />
        <button disabled={!frames.length} onClick={() => back()}>
          <CornerUpLeft />
          Step back
        </button>
        <button onClick={() => reset()}>
          <RotateCcw />
          Restart here
        </button>
        {replaying ? (
          <button onClick={() => replayChoices([])}>
            <Square />
            Stop replay
          </button>
        ) : (
          <button
            disabled={!run.choices.length}
            title="Repeat choices using initial state"
            onClick={() => reset(true)}
          >
            <RotateCw />
            Replay path
          </button>
        )}
        {at && (
          <button className="game-outline" onClick={() => open(at)}>
            <Pencil />
            {s.user.role === "viewer" ? "Inspect this line" : "Edit this line"}
          </button>
        )}
      </div>
      <div className="play-layout" data-player={player || undefined}>
        <section className="stack play-body">
          <div className="flow play-preferences">
            <button
              aria-pressed={preview}
              onClick={() => s.setView("Play:preview", preview ? "off" : "on")}
            >
              Scene preview
            </button>
            <button
              aria-pressed={typing && !reduce}
              disabled={reduce}
              title={
                reduce
                  ? "Disabled by your reduced motion preference"
                  : "Reveal the line gradually"
              }
              onClick={() => s.setView("Play:typing", typing ? "off" : "on")}
            >
              Typewriter
            </button>
            <select
              aria-label="Preview language"
              value={locale}
              onChange={(e) => s.setView("Play:language", e.target.value)}
            >
              <option value="">Original</option>
              {languages.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </div>
          {replaying && (
            <small role="status">
              Replaying recorded choices · {queue.length} remaining
            </small>
          )}
          {at ? (
            <>
              <Stage
                key={stepKey}
                s={s}
                line={at}
                locale={locale}
                preview={preview}
                animate={typing && !reduce}
              />
              <div className="play-replies">
                {options.map(({ c, blocked }) =>
                  player && blocked.length ? null : (
                    <div key={c.id}>
                      <button
                        disabled={!!blocked.length || replaying}
                        onClick={() => follow(c)}
                      >
                        {c.translations[locale] || c.text || "Continue"}
                        <ArrowRight />
                      </button>
                      {!player && blocked.length > 0 && (
                        <small>{blocked.join(" · ")}</small>
                      )}
                    </div>
                  ),
                )}
              </div>
              {!at.choices.length && <small>End of dialogue</small>}
              {!!at.choices.length &&
                options.every((o) => o.blocked.length > 0) && (
                  <small>
                    No eligible choices. Check the quest and state requirements.
                  </small>
                )}
            </>
          ) : state.at ? (
            <p role="alert">
              This line was removed. Step back or restart to continue.
            </p>
          ) : (
            <h2>End of dialogue</h2>
          )}
          {error && <p role="alert">{error}</p>}
          {!player && (
            <>
              <SavePath key={stepKey} s={s} g={g} run={run} />
              <details className="play-history" open>
                <summary>History · {frames.length} steps</summary>
                {!frames.length && (
                  <small>
                    Choices, triggers and temporary edits appear here.
                  </small>
                )}
                <ol>
                  {frames.map((frame, i) => {
                    const source = g.lines.find((l) => l.id === frame.prior.at);
                    return (
                      <li key={i}>
                        <span>
                          {source?.speaker || source?.kind || "Simulation"} ·{" "}
                          {frame.label}
                        </span>
                        <button disabled={!source} onClick={() => back(i)}>
                          Rewind to step {i + 1}
                        </button>
                      </li>
                    );
                  })}
                </ol>
                <details>
                  <summary>Transcript</summary>
                  {state.log.map((t, i) => (
                    <p key={i}>{t}</p>
                  ))}
                </details>
              </details>
            </>
          )}
        </section>
        {!player && (
          <section className="stack play-debug">
            <h2>Playthrough state</h2>
            <small>Changes in this playthrough are temporary.</small>
            {!!delta.length && (
              <div className="play-delta" role="status">
                {delta.map((text, i) => (
                  <strong key={i}>{text}</strong>
                ))}
              </div>
            )}
            {g.quests.map((q) => (
              <p key={q.id}>
                {q.title} ·{" "}
                {state.done.includes(q.id)
                  ? "Complete"
                  : state.failed?.includes(q.id)
                    ? "Failed"
                    : "Open"}
              </p>
            ))}
            <details>
              <summary>Runtime identifiers</summary>
              <p>Scene · {at?.scene || "None"}</p>
              <p>Line · {state.at || "End"}</p>
              {at?.entry && <p>Entry · {at.entry}</p>}
              {options.map(({ c, blocked }) => (
                <p key={c.id}>
                  {c.text || "Continue"} · {c.id} → {c.target || "End"} ·{" "}
                  {blocked.length ? "Locked" : "Available"}
                </p>
              ))}
            </details>
            {g.variables.map((v) => (
              <label key={v.id}>
                {v.title} · {v.kind}
                <input
                  type="number"
                  value={state.values[v.id] ?? v.initial}
                  onChange={(e) => {
                    const value = e.target.valueAsNumber;
                    if (Number.isFinite(value))
                      trial(
                        {
                          ...state,
                          values: { ...state.values, [v.id]: value },
                        },
                        v.title + " → " + value,
                      );
                  }}
                />
              </label>
            ))}
            {["Item", "Knowledge"].map((kind) => {
              const active = g.variables.filter(
                (v) => v.kind === kind && state.values[v.id] > 0,
              );
              return active.length ? (
                <div key={kind}>
                  <strong>
                    {kind === "Item" ? "Inventory" : "Known facts"}
                  </strong>
                  {active.map((v) => (
                    <p key={v.id}>
                      {s.p.entries.find((e) => e.id === v.character)?.title}{" "}
                      {v.title} × {state.values[v.id]}
                    </p>
                  ))}
                </div>
              ) : null;
            })}
            <Debug
              g={g}
              state={state}
              load={(next) =>
                trial(
                  next,
                  next.at !== state.at
                    ? "Jump to " +
                        (g.lines.find((l) => l.id === next.at)?.speaker ||
                          next.at)
                    : "Temporary override",
                )
              }
            />
            {coverage.report}
          </section>
        )}
      </div>
    </div>
  );
}
