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
import { t } from "./i18n";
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
          variable: t("Rule variable"),
          value: t("Threshold"),
          add: t("Add requirement"),
        }}
      />
      {!g.variables.length && (
        <small>{t("Create a state variable first.")}</small>
      )}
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
      <summary>{t("Objectives and failure rules")}</summary>
      <small>
        {t(
          "All requirements on a step must hold at completion. Optional steps never block completion.",
        )}
      </small>
      {steps.map((step) => {
        function change(p: object, undo?: string) {
          set(
            { steps: steps.map((x) => (step === x ? { ...x, ...p } : x)) },
            undo,
          );
        }
        return (
          <section key={step.id}>
            <input
              placeholder={t("Objective")}
              value={step.title}
              onChange={(e) => change({ title: e.target.value })}
            />
            <label>
              <input
                type="checkbox"
                checked={step.optional}
                onChange={(e) => change({ optional: e.target.checked })}
              />
              {t("Optional")}
            </label>
            <Gate
              g={g}
              rules={step.conditions}
              set={(conditions, undo) => change({ conditions }, undo)}
            />
            <button
              onClick={() =>
                set(
                  { steps: steps.filter((x) => x !== step) },
                  t("Objective removed"),
                )
              }
            >
              {t("Remove objective")}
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
        {t("Add objective")}
      </button>
      <h3>{t("Fail permanently if all these rules match")}</h3>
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
      <summary>{t("Triggers and cutscene timeline")}</summary>
      <label>
        {t("World event")}
        <input
          placeholder={t("e.g. enter_market")}
          value={line.trigger || ""}
          onChange={(e) => patch({ trigger: e.target.value })}
        />
      </label>
      <Gate
        g={g}
        rules={line.requirements || []}
        set={(requirements, undo) => patch({ requirements }, undo)}
      />
      <h3>{t("Timed cues")}</h3>
      <Staging s={s} line={line} patch={patch} />
      <small>
        {t(
          "Times in seconds from when the line appears. Keys are interpreted by the game.",
        )}
      </small>
      {events.map((cue) => {
        function set(p: object) {
          patch({
            sequence: events.map((x) => (x === cue ? { ...x, ...p } : x)),
          });
        }
        return (
          <div className="flow" key={cue.id}>
            <NumberField
              aria-label={t("Seconds")}
              min={0}
              step=".1"
              value={cue.at}
              onChange={(at) => set({ at })}
            />
            <select
              aria-label={t("Cue type")}
              value={cue.kind}
              onChange={(e) => set({ kind: e.target.value })}
            >
              {directions.map((k) => (
                <option key={k} value={k}>
                  {t(k)}
                </option>
              ))}
            </select>
            <input
              placeholder={t("Cue key or line")}
              value={cue.value}
              onChange={(e) => set({ value: e.target.value })}
            />
            <button
              onClick={() =>
                patch(
                  { sequence: events.filter((x) => x !== cue) },
                  t("Cue removed"),
                )
              }
            >
              {t("Remove cue")}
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
        {t("Add cue")}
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
      <h2>{t("NPC schedules")}</h2>
      <label>
        {t("Preview hour")} · {hour}:00
        <input
          type="range"
          min="0"
          max="23"
          value={hour}
          onChange={(e) => time(+e.target.value)}
        />
      </label>
      {items.map((shift) => {
        const active =
          shift.from < shift.until
            ? hour >= shift.from && hour < shift.until
            : hour >= shift.from || hour < shift.until;
        function change(fields: object) {
          edit((g) =>
            Object.assign(
              g.schedule!.find((x) => x.id === shift.id)!,
              fields,
            ),
          );
        }
        return (
          <section key={shift.id} id={"record-" + shift.id}>
            <strong>{active ? t("On location") : t("Away")}</strong>
            <fieldset className="detail-controls stack" disabled={viewer}>
              <div className="twins">
                <label>
                  {t("NPC")}
                  <input
                    list="actors"
                    value={shift.npc}
                    onChange={(e) => change({ npc: e.target.value })}
                  />
                </label>
                <label>
                  {t("Place")}
                  <input
                    list="places"
                    value={shift.place}
                    onChange={(e) => change({ place: e.target.value })}
                  />
                </label>
                {(["from", "until"] as const).map((k) => (
                  <label key={k}>
                    {k === "from" ? t("from") : t("until")}
                    <NumberField
                      value={shift[k]}
                      min={0}
                      max={23}
                      onChange={(hour) => change({ [k]: hour })}
                    />
                  </label>
                ))}
              </div>
              <label>
                {t("Interaction", {}, "schedule")}
                <Picker
                  label={t("Interaction", {}, "schedule")}
                  value={shift.line}
                  blank={t("None")}
                  missing={t("Missing line")}
                  items={g.lines}
                  itemKey={(l) => l.id}
                  text={(l) => l.speaker + " · " + l.text}
                  words={lineWords}
                  onChange={(line) => change({ line })}
                />
              </label>
            </fieldset>
            <button
              disabled={!active || !g.lines.some((l) => l.id === shift.line)}
              onClick={() => open(g.lines.find((l) => l.id === shift.line)!)}
            >
              {t("Open active interaction")}
            </button>
            <button
              disabled={viewer}
              onClick={() =>
                edit(
                  (g) =>
                    (g.schedule = g.schedule!.filter((x) => x.id !== shift.id)),
                  t("Shift deleted"),
                )
              }
            >
              {t("Delete shift")}
            </button>
          </section>
        );
      })}
      <datalist id="actors">
        {s.p.entries.map((e) => (
          <option key={e.id} value={e.title} />
        ))}
      </datalist>
      <datalist id="places">
        {s.p.entries.map((e) => (
          <option key={e.id} value={e.title} />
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
        {t("Add shift")}
      </button>
      <h2>{t("World events")}</h2>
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
    const timers = sequence()?.map((cue) =>
      setTimeout(() => set(cue.at), cue.at * 1000),
    );
    return () => timers?.forEach((timer) => clearTimeout(timer));
  }, [state.at]);
  return (
    <details open>
      <summary>{t("Narrative debugger")}</summary>
      {node?.sequence
        ?.filter((cue) => cue.at <= tick)
        .sort((a, b) => a.at - b.at)
        .map((cue) => (
          <p key={cue.id}>
            {t("{n}s", { n: cue.at })} · {t(cue.kind)} → {cue.value}
          </p>
        ))}
      {node?.choices.map((c) => {
        const why = reasons(g, state, c, t);
        return why.length ? (
          <p key={c.id}>
            {c.text} · {why.join(", ")}
          </p>
        ) : null;
      })}
      {g.quests.map((q) => (
        <div key={q.id}>
          {q.steps?.map((step) => (
            <small key={step.id}>
              {step.title} {step.optional ? t("(optional)") : ""} ·{" "}
              {meets(state, step.conditions)
                ? t("Met")
                : t("Pending", {}, "objective")}{" "}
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
                log: [...state.log, t("Event") + " · " + l.trigger],
              })
            }
          >
            {t("Trigger", {}, "action")} · {l.trigger}
          </button>
        ))}
      <div className="flow">
        <button
          onClick={() => {
            localStorage.setItem(key, JSON.stringify({ ...state, log: [] }));
            info(t("Checkpoint saved on this browser"));
          }}
        >
          {t("Save simulation")}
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
              info(t("Loaded checkpoint"));
            } catch {
              info(t("No compatible checkpoint."));
            }
          }}
        >
          {t("Load simulation")}
        </button>
      </div>
      <small>{notice}</small>
      {g.quests.map((q) => (
        <label key={q.id}>
          {t("{name} state", { name: q.title })}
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
            <option value="Open">{t("Open", {}, "quest")}</option>
            <option value="Complete">{t("Complete")}</option>
            <option value="Failed">{t("Failed")}</option>
          </select>
        </label>
      ))}
    </details>
  );
}
