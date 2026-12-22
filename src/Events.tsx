import { Staging } from "./Staging";
import { directions } from "../shared/screenplay";
import { useState, useEffect, useEffectEvent } from "react";
import { type Game, type Line, type Choice, id } from "../shared/model";
import { type State, meets, reasons } from "../shared/game";
import { book, type Studio } from "./store";
import { ConditionList } from "./Conditions";
import { NumberField } from "./NumberField";
import { Picker } from "./Picker";
import { lineWords } from "./game/labels";
import type { Edit } from "./game/edit";
type Rules = Choice["conditions"];
type Q = Game["quests"][number];
function Gate({
  g,
  rules,
  set,
}: {
  g: Game;
  rules: Rules;
  set: (a: Rules, undo?: string) => void;
}) {
  return (
    <div>
      <ConditionList
        g={g}
        rules={rules}
        set={set}
        labels={{
          variable: "Rule variable",
          value: "Threshold",
          add: "Add requirement",
        }}
      />
      {!g.variables.length && <small>Create a state variable first.</small>}
    </div>
  );
}
export function Objectives({
  g,
  q,
  set,
}: {
  g: Game;
  q: Q;
  set: (x: Partial<Q>, undo?: string) => void;
}) {
  const steps = q.steps || [];
  return (
    <details>
      <summary>Objectives and failure rules</summary>
      <small>
        All requirements on a step must hold at completion. Optional steps never
        block completion.
      </small>
      {steps.map((t) => {
        function change(p: object, undo?: string) {
          set(
            { steps: steps.map((x) => (t === x ? { ...x, ...p } : x)) },
            undo,
          );
        }
        return (
          <section key={t.id}>
            <input
              placeholder="Objective"
              value={t.title}
              onChange={(e) => change({ title: e.target.value })}
            />
            <label>
              <input
                type="checkbox"
                checked={t.optional}
                onChange={(e) => change({ optional: e.target.checked })}
              />
              Optional
            </label>
            <Gate
              g={g}
              rules={t.conditions}
              set={(conditions, undo) => change({ conditions }, undo)}
            />
            <button
              onClick={() =>
                set(
                  { steps: steps.filter((x) => x !== t) },
                  "Objective removed",
                )
              }
            >
              Remove objective
            </button>
          </section>
        );
      })}
      <button
        onClick={() =>
          set({
            steps: [
              ...steps,
              { id: id(), title: "", optional: false, conditions: [] },
            ],
          })
        }
      >
        Add objective
      </button>
      <h3>Fail permanently if all these rules match</h3>
      <Gate g={g} rules={q.failure || []} set={(failure) => set({ failure })} />
    </details>
  );
}
export function Sequence({
  s,
  g,
  line,
  patch,
}: {
  s: Studio;
  g: Game;
  line: Line;
  patch: (x: Partial<Line>, undo?: string) => void;
}) {
  const events = line.sequence || [];
  return (
    <details>
      <summary>Triggers and cutscene timeline</summary>
      <label>
        World event
        <input
          placeholder="e.g. enter_market"
          value={line.trigger || ""}
          onChange={(e) => patch({ trigger: e.target.value })}
        />
      </label>
      <Gate
        g={g}
        rules={line.requirements || []}
        set={(requirements, undo) => patch({ requirements }, undo)}
      />
      <h3>Timed cues</h3>
      <Staging s={s} line={line} patch={patch} />
      <small>
        Times in seconds from when the line appears. Keys are interpreted by the
        game.
      </small>
      {events.map((t) => {
        function set(p: object) {
          patch({
            sequence: events.map((x) => (x === t ? { ...x, ...p } : x)),
          });
        }
        return (
          <div className="flow" key={t.id}>
            <NumberField
              aria-label="Seconds"
              min={0}
              step=".1"
              value={t.at}
              onChange={(at) => set({ at })}
            />
            <select
              aria-label="Cue type"
              value={t.kind}
              onChange={(e) => set({ kind: e.target.value })}
            >
              {directions.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <input
              placeholder="Cue key or line"
              value={t.value}
              onChange={(e) => set({ value: e.target.value })}
            />
            <button
              onClick={() =>
                patch(
                  { sequence: events.filter((x) => x !== t) },
                  "Cue removed",
                )
              }
            >
              Remove cue
            </button>
          </div>
        );
      })}
      <button
        onClick={() =>
          patch({
            sequence: [
              ...events,
              { id: id(), kind: "Camera", at: events.length, value: "" },
            ],
          })
        }
      >
        Add cue
      </button>
    </details>
  );
}
export function Schedule({
  g,
  s,
  edit,
  open,
}: {
  g: Game;
  s: Studio;
  edit: Edit;
  open: (l: Line) => void;
}) {
  const viewer = s.user.role === "viewer";
  const [hour, time] = useState(12),
    items = g.schedule || [];
  return (
    <section>
      <h2>NPC schedules</h2>
      <label>
        Preview hour · {hour}:00
        <input
          type="range"
          min="0"
          max="23"
          value={hour}
          onChange={(e) => time(+e.target.value)}
        />
      </label>
      {items.map((t) => {
        const active =
          t.from < t.until
            ? hour >= t.from && hour < t.until
            : hour >= t.from || hour < t.until;
        function change(fields: object) {
          edit((g) =>
            Object.assign(
              g.schedule!.find((x) => x.id === t.id)!,
              fields,
            ),
          );
        }
        return (
          <section key={t.id} id={"record-" + t.id}>
            <strong>{active ? "On location" : "Away"}</strong>
            <fieldset className="detail-controls stack" disabled={viewer}>
              <div className="twins">
                <label>
                  NPC
                  <input
                    list="actors"
                    value={t.npc}
                    onChange={(e) => change({ npc: e.target.value })}
                  />
                </label>
                <label>
                  Place
                  <input
                    list="places"
                    value={t.place}
                    onChange={(e) => change({ place: e.target.value })}
                  />
                </label>
                {(["from", "until"] as const).map((k) => (
                  <label key={k}>
                    {k}
                    <NumberField
                      value={t[k]}
                      min={0}
                      max={23}
                      onChange={(hour) => change({ [k]: hour })}
                    />
                  </label>
                ))}
              </div>
              <label>
                Interaction
                <Picker
                  label="Interaction"
                  value={t.line}
                  blank="None"
                  missing="Missing line"
                  items={g.lines}
                  itemKey={(l) => l.id}
                  text={(l) => l.speaker + " · " + l.text}
                  words={lineWords}
                  onChange={(line) => change({ line })}
                />
              </label>
            </fieldset>
            <button
              disabled={!active || !g.lines.some((l) => l.id === t.line)}
              onClick={() => open(g.lines.find((l) => l.id === t.line)!)}
            >
              Open active interaction
            </button>
            <button
              disabled={viewer}
              onClick={() =>
                edit(
                  (g) =>
                    (g.schedule = g.schedule!.filter((x) => x.id !== t.id)),
                  "Shift deleted",
                )
              }
            >
              Delete shift
            </button>
          </section>
        );
      })}
      <datalist id="actors">
        {s.p.entries.map((e) => (
          <option key={e.id}>{e.title}</option>
        ))}
      </datalist>
      <datalist id="places">
        {s.p.entries.map((e) => (
          <option key={e.id}>{e.title}</option>
        ))}
      </datalist>
      <button
        className="primary"
        disabled={viewer}
        onClick={() =>
          edit((g) =>
            (g.schedule ??= []).push({
              id: id(),
              npc: "",
              place: "",
              from: 8,
              until: 18,
              line: "",
            }),
          )
        }
      >
        Add shift
      </button>
      <h2>World events</h2>
      {g.lines
        .filter((l) => l.trigger)
        .map((l) => (
          <button key={l.id} onClick={() => open(l)}>
            {l.trigger} → {l.text}
          </button>
        ))}
    </section>
  );
}
export function Debug({
  g,
  state,
  load,
}: {
  g: Game;
  state: State;
  load: (x: State) => void;
}) {
  const key = "play-save:" + book;
  const [notice, info] = useState(""),
    [tick, set] = useState(0);
  const node = g.lines.find((l) => l.id === state.at);
  const sequence = useEffectEvent(() => node?.sequence);
  useEffect(() => {
    set(0);
    const timers = sequence()?.map((t) =>
      setTimeout(() => set(t.at), t.at * 1000),
    );
    return () => timers?.forEach((t) => clearTimeout(t));
  }, [state.at]);
  return (
    <details open>
      <summary>Narrative debugger</summary>
      {node?.sequence
        ?.filter((t) => t.at <= tick)
        .sort((a, b) => a.at - b.at)
        .map((t) => (
          <p key={t.id}>
            {t.at}s · {t.kind} → {t.value}
          </p>
        ))}
      {node?.choices.map((c) => {
        const why = reasons(g, state, c);
        return why.length ? (
          <p key={c.id}>
            {c.text} · {why.join(", ")}
          </p>
        ) : null;
      })}
      {g.quests.map((q) => (
        <div key={q.id}>
          {q.steps?.map((t) => (
            <small key={t.id}>
              {t.title} {t.optional ? "(optional)" : ""} ·{" "}
              {meets(state, t.conditions) ? "Met" : "Pending"}{" "}
            </small>
          ))}
        </div>
      ))}
      {g.lines
        .filter((l) => l.trigger)
        .map((l) => (
          <button
            key={l.id}
            disabled={!meets(state, l.requirements || [])}
            onClick={() =>
              load({
                ...state,
                at: l.id,
                log: [...state.log, "Event · " + l.trigger],
              })
            }
          >
            Trigger · {l.trigger}
          </button>
        ))}
      <div className="flow">
        <button
          onClick={() => {
            localStorage.setItem(key, JSON.stringify({ ...state, log: [] }));
            info("Checkpoint saved on this browser");
          }}
        >
          Save simulation
        </button>
        <button
          onClick={() => {
            try {
              const x = JSON.parse(localStorage.getItem(key) || "null");
              if (
                !x ||
                !g.lines.some((l) => l.id === x.at) ||
                g.variables.some((v) => !Number.isFinite(x.values[v.id]))
              )
                throw Error();
              load(x);
              info("Loaded checkpoint");
            } catch {
              info("No compatible checkpoint.");
            }
          }}
        >
          Load simulation
        </button>
      </div>
      <small>{notice}</small>
      {g.quests.map((q) => (
        <label key={q.id}>
          {q.title} state
          <select
            value={
              state.done.includes(q.id)
                ? "Complete"
                : state.failed?.includes(q.id)
                  ? "Failed"
                  : "Open"
            }
            onChange={(e) =>
              load({
                ...state,
                done: [
                  ...state.done.filter((x) => x !== q.id),
                  ...(e.target.value === "Complete" ? [q.id] : []),
                ],
                failed: [
                  ...(state.failed || []).filter((x) => x !== q.id),
                  ...(e.target.value === "Failed" ? [q.id] : []),
                ],
              })
            }
          >
            <option>Open</option>
            <option>Complete</option>
            <option>Failed</option>
          </select>
        </label>
      ))}
    </details>
  );
}
