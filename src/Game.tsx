import { Sections } from "./Sections";
import { Objectives, Schedule, Sequence, Debug } from "./Events";
import { Director, Atlas, Audit, SyncGame } from "./Director";
import { Canvas, Voice, useCoverage } from "./GameTools";
import { analyze, gameContext } from "../server/graph";
import { zipSync, strToU8 } from "fflate";
import godotLicense from "../LICENSE?raw";
import player from "./player.gd?raw";
import plugin from "./plugin.gd?raw";
import config from "./plugin.cfg?raw";
import adapter from "./adapter.gd?raw";
import runtime from "./script_orchard.gd?raw";
import { useState } from "react";
import { ArrowRight, Plus, Sparkles, Trash2 } from "lucide-react";
import { id, type Choice, type Game, type Line } from "../server/model";
import {
  freshGame,
  advance,
  available,
  start,
  line,
  choice,
  dialogueCsv,
  parseBranches,
  continuity,
} from "../server/game";
import type { Studio } from "./store";
type Rules = Pick<Choice, "conditions" | "effects">;
function Logic({
  g,
  data,
  change,
}: {
  g: Game;
  data: Rules;
  change: (a: Rules) => void;
}) {
  return (
    <details>
      <summary>
        Conditions ({data.conditions.length}) and effects ({data.effects.length}
        )
      </summary>
      {!g.variables.length && <small>Create a state variable first.</small>}
      {(["conditions", "effects"] as const).map((k) => {
        const list = data[k];
        return (
          <div key={k}>
            {list.map((r, i) => {
              function patch(obj: object) {
                change({
                  ...data,
                  [k]: list.map((x, j) => (j === i ? { ...x, ...obj } : x)),
                });
              }
              return (
                <div className="flow" key={i}>
                  <select
                    aria-label="Variable"
                    value={r.variable}
                    onChange={(e) => patch({ variable: e.target.value })}
                  >
                    {g.variables.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.title}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Operator"
                    value={r.op}
                    onChange={(e) => patch({ op: e.target.value })}
                  >
                    {(k === "effects"
                      ? ["set", "add"]
                      : ["=", "!=", ">=", "<=", ">", "<"]
                    ).map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                  <input
                    aria-label="Value"
                    type="number"
                    value={r.value}
                    onChange={(e) => patch({ value: +e.target.value })}
                  />
                  <button
                    title="Remove rule"
                    onClick={() =>
                      change({ ...data, [k]: list.filter((_, j) => j !== i) })
                    }
                  >
                    <Trash2 />
                  </button>
                </div>
              );
            })}
            <button
              disabled={!g.variables.length}
              onClick={() =>
                change({
                  ...data,
                  [k]: [
                    ...list,
                    {
                      variable: g.variables[0].id,
                      op: k === "effects" ? "add" : ">=",
                      value: 1,
                    },
                  ],
                })
              }
            >
              <Plus />
              {k === "effects" ? "Add effect" : "Add condition"}
            </button>
          </div>
        );
      })}
    </details>
  );
}
const display = (l: Line) =>
  [l.speaker || "NPC", l.text.slice(0, 55) || l.id.slice(0, 8)].join(" · ");
function Simulation({ g, first, s }: { s: Studio; g: Game; first: string }) {
  const coverage = useCoverage(g, first);
  const [state, play] = useState(() => start(g, first)),
    [err, fail] = useState("");
  const [locale, setLocale] = useState(""),
    [preview, show] = useState(true);
  const at = g.lines.find((l) => l.id === state.at);
  return (
    <div className="twins">
      <section className="stack">
        <div className="flow">
          <button aria-pressed={preview} onClick={() => show(!preview)}>
            Scene preview
          </button>
          <select
            aria-label="Preview language"
            value={locale}
            onChange={(e) => setLocale(e.target.value)}
          >
            <option value="">Original</option>
            {[
              ...new Set(
                g.lines
                  .flatMap((l) => [l, ...l.choices])
                  .flatMap((l) => Object.keys(l.translations)),
              ),
            ].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </div>
        <button
          onClick={() => {
            play(start(g, first));
            coverage.restart();
            fail("");
          }}
        >
          Restart here
        </button>
        {state.log.map((t, i) => (
          <small key={i}>{t}</small>
        ))}
        {at ? (
          <>
            <div className={preview ? "vn" : ""}>
              {preview &&
                s.p.entries
                  .filter((e) => e.portrait && e.title === at.speaker)
                  .map((e) => (
                    <img key={e.id} alt={e.title} src={e.portrait} />
                  ))}
              <small>
                {[at.cue, at.animation, at.emotion].filter(Boolean).join(" · ")}
              </small>
              <strong>{at.speaker}</strong>
              <h2>{at.translations[locale] || at.text}</h2>
            </div>
            {at.audio && <audio controls src={at.audio} />}
            {at.choices.map((c) => (
              <button
                key={c.id}
                disabled={!available(g, state, c)}
                onClick={() => {
                  try {
                    play(advance(g, state, c));
                    coverage.step(c.id, c.target);
                    fail("");
                  } catch (e: any) {
                    fail(e.message);
                  }
                }}
              >
                {c.translations[locale] || c.text || "Continue"}
                <ArrowRight />
              </button>
            ))}
            {!at.choices.length && <small>End of dialogue</small>}
            {at.choices.length > 0 &&
              at.choices.every((c) => !available(g, state, c)) && (
                <small>
                  No eligible choices. Check the quest and state requirements.
                </small>
              )}
          </>
        ) : (
          <h2>End of dialogue</h2>
        )}
        {err && <p role="alert">{err}</p>}
      </section>
      <section>
        <h2>Playthrough state</h2>
        <Debug g={g} state={state} load={play} />
        {["Item", "Knowledge"].map((kind) => (
          <div key={kind}>
            <strong>{kind === "Item" ? "Inventory" : "Known facts"}</strong>
            {g.variables
              .filter((v) => v.kind === kind && state.values[v.id] > 0)
              .map((v) => (
                <p key={v.id}>
                  {s.p.entries.find((e) => e.id === v.character)?.title}{" "}
                  {v.title} × {state.values[v.id]}
                </p>
              ))}
          </div>
        ))}
        {g.variables.map((v) => (
          <label key={v.id}>
            {v.title} · {v.kind}
            <input
              type="number"
              value={state.values[v.id] ?? v.initial}
              onChange={(e) =>
                play({
                  ...state,
                  values: { ...state.values, [v.id]: +e.target.value },
                })
              }
            />
          </label>
        ))}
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
        <small>Changes in this playthrough are temporary.</small>
        {coverage.report}
      </section>
    </div>
  );
}
function Speaker({
  s,
  current,
  patch,
}: {
  s: Studio;
  current: Line;
  patch: (fields: Partial<Line>) => void;
}) {
  const [show, set] = useState(false),
    [query, search] = useState(""),
    [index, select] = useState(0);
  const options = s.p.entries
    .filter(
      (e) =>
        /^characters?$/i.test(e.category.trim()) &&
        e.title.trim() &&
        [e.title, ...e.aliases].some((t) =>
          t.toLowerCase().includes(query.trim().toLowerCase()),
        ),
    )
    .sort((a, b) => a.title.localeCompare(b.title));
  function choose(i: number) {
    if (options[i]) patch({ speaker: options[i].title });
    set(false);
  }
  return (
    <div
      className="speaker-field"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) set(false);
      }}
    >
      <label htmlFor="line-speaker">Speaker</label>
      <div>
        <input
          id="line-speaker"
          role="combobox"
          aria-controls={show ? "cast-options" : undefined}
          aria-expanded={show}
          aria-autocomplete="list"
          aria-activedescendant={
            show && options[index] ? "cast-" + index : undefined
          }
          autoComplete="off"
          placeholder="Choose or type a name"
          value={current.speaker}
          onFocus={() => {
            search("");
            select(0);
            set(true);
          }}
          onClick={() => set(true)}
          onChange={(e) => {
            select(0);
            search(e.target.value);
            patch({ speaker: e.target.value });
            set(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              set(false);
              e.stopPropagation();
            }
            if (e.key === "Enter" && show && options[index]) {
              e.preventDefault();
              choose(index);
            }
            if (["ArrowDown", "ArrowUp"].includes(e.key) && options.length) {
              e.preventDefault();
              const n = show
                ? (index + (e.key === "ArrowDown" ? 1 : -1) + options.length) %
                  options.length
                : 0;
              set(true);
              select(n);
              requestAnimationFrame(() =>
                document
                  .getElementById("cast-" + n)
                  ?.scrollIntoView({ block: "nearest" }),
              );
            }
          }}
        />
        <button
          aria-label="Choose from Codex characters"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            search("");
            select(0);
            set(!show);
          }}
        >
          ▾
        </button>
      </div>
      {show && (
        <div
          className="cast-picker"
          id="cast-options"
          role="listbox"
          aria-label="Codex characters"
        >
          {options.map((entry, i) => (
            <button
              type="button"
              role="option"
              key={entry.id}
              id={"cast-" + i}
              aria-selected={index === i}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(i)}
            >
              {entry.portrait && (
                <img alt="" className="thumb" src={entry.portrait} />
              )}
              {entry.title}
            </button>
          ))}
          {!options.length && (
            <small>
              No matching characters. You can type any speaker name.
            </small>
          )}
        </div>
      )}
    </div>
  );
}
export function GameStudio({ s }: { s: Studio }) {
  const g = s.p.game || freshGame();
  const [page, go] = useState("Dialogue"),
    [key, select] = useState(""),
    [query, filter] = useState(""),
    [lang, locale] = useState("fr"),
    [kind, category] = useState("");
  const current = g.lines.find((l) => l.id === key) || g.lines[0];
  const issue =
    page === "Export" ? [...continuity(s.p), ...analyze(g).issues] : [];
  function edit(fn: (g: Game) => void) {
    s.update((p) => fn((p.game ??= freshGame())));
  }
  function patch(fields: Partial<Line>) {
    if (fields.audio) {
      const project = s.latest.current;
      const size =
        new Blob([JSON.stringify(project)]).size -
        (current.audio?.length || 0) +
        fields.audio.length;
      if (size > 30 * 1024 * 1024) {
        alert(
          "This recording would leave too little room for edits in the 32 MiB project. Use a smaller file or remove other takes.",
        );
        return;
      }
    }
    edit((g) =>
      Object.assign(
        g.lines.find((l) => l.id === current.id)!,
        fields,
      ),
    );
  }
  function open(l: Line) {
    select(l.id);
    go("Dialogue");
  }
  const parents = new Map<string, Line[]>();
  for (const l of g.lines)
    for (const c of l.choices)
      if (c.target) {
        const from = parents.get(c.target) || [];
        if (!from.includes(l)) from.push(l);
        parents.set(c.target, from);
      }
  const previous = parents.get(current?.id) || [];
  let startLine = current;
  const seen = new Set<string>();
  while (
    startLine &&
    parents.get(startLine.id)?.length === 1 &&
    !seen.has(startLine.id)
  ) {
    seen.add(startLine.id);
    startLine = parents.get(startLine.id)![0];
  }
  function follow(branch?: Choice) {
    const next = line(current.scene);
    if (previous.length === 1 && previous[0].speaker !== current.speaker)
      next.speaker = previous[0].speaker;
    edit((game) => {
      const at = game.lines.findIndex((x) => x.id === current.id);
      if (at < 0) return;
      const from = game.lines[at];
      if (branch) {
        const edge = from.choices.find((x) => x.id === branch.id);
        if (!edge || edge.target) return;
        edge.target = next.id;
      } else {
        if (from.choices.length) return;
        from.choices.push({ ...choice(), text: "Continue", target: next.id });
      }
      game.lines.splice(at + 1, 0, next);
    });
    open(next);
    filter("");
    category("");
    requestAnimationFrame(() =>
      document
        .getElementById(next.speaker ? "line-text" : "line-speaker")
        ?.focus(),
    );
  }
  function add() {
    const x = line(s.row.scene.id);
    edit((g) => g.lines.push(x));
    open(x);
    filter("");
    category("");
  }
  function save(csv = false) {
    const url = URL.createObjectURL(
      new Blob(
        [
          csv
            ? dialogueCsv(g)
            : JSON.stringify({ version: 1, project: s.p.title, ...g }, null, 2),
        ],
        { type: csv ? "text/csv;charset=utf-8" : "application/json" },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = csv ? "dialogue.csv" : "game.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function suggest() {
    const l = current,
      snapshot = gameContext(g);
    const instruction =
      "Propose three different player choices as a JSON array only. Each object has text and consequence strings, target (one existing dialogue ID or empty string to end), variable (one existing variable ID or empty string), delta (numeric change, 0 without variable). Respect the current conditions, quest logic, relationships and tone. Do not invent IDs.\nCurrent line " +
      l.id +
      "\nGame data " +
      snapshot;
    s.compose({
      title: "Alternative branches",
      instruction,
      scene:
        s.rows.find((r) => r.scene.id === l.scene)?.scene.id || s.row.scene.id,
      accept: (raw) => {
        if (gameContext(s.latest.current.game) !== snapshot)
          throw Error("Game data changed. Request new branches.");
        const proposed = parseBranches(raw, g);
        patch({ choices: [...l.choices, ...proposed] });
      },
    });
  }
  const kinds = [
    "Dialogue",
    "Event",
    "Greeting",
    "Idle",
    "Reaction",
    "Recurring",
    "Farewell",
  ];
  const translations = g.lines.flatMap((l) => [l, ...l.choices]);
  const valid = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang);
  return (
    <div className="game scroll">
      <Sections
        name="Game"
        items={[
          "Dialogue",
          "State",
          "Quests",
          "Flowchart",
          "Story map",
          "Schedules",
          "Routes",
          "Play",
          "Localization",
          "Export",
        ]}
        value={page}
        select={go}
      />
      {page === "Routes" && <Audit g={g} s={s} open={open} />}
      {page === "Schedules" && <Schedule g={g} edit={edit} open={open} s={s} />}
      {page === "Story map" && <Atlas edit={edit} g={g} s={s} open={open} />}
      {page === "Dialogue" && (
        <div className="dialogues">
          <div className="stack">
            <button
              className="primary"
              title="Start a separate conversation"
              onClick={add}
            >
              <Plus />
              New dialogue
            </button>
            <input
              placeholder="Find speaker or line"
              value={query}
              onChange={(e) => filter(e.target.value)}
            />
            <select
              aria-label="Filter by interaction"
              value={kind}
              onChange={(e) => category(e.target.value)}
            >
              <option value="">All interactions</option>
              {kinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            {g.lines
              .filter(
                (l) =>
                  (!kind || l.kind === kind) &&
                  [l.speaker, l.text, l.id]
                    .join(" ")
                    .toLowerCase()
                    .includes(query.toLowerCase()),
              )
              .map((l) => (
                <button
                  key={l.id}
                  aria-pressed={current === l}
                  onClick={() => open(l)}
                >
                  {display(l)}
                </button>
              ))}
          </div>
          {current ? (
            <section className="stack">
              <div className="turn-trail">
                {previous.map((l) => (
                  <button key={l.id} onClick={() => open(l)}>
                    ← {display(l)}
                  </button>
                ))}
                <button
                  onClick={() => {
                    select(startLine.id);
                    go("Play");
                  }}
                >
                  Play from start
                </button>
              </div>
              <div className="twins">
                <Speaker
                  key={current.id}
                  s={s}
                  current={current}
                  patch={patch}
                />
                <label>
                  Interaction
                  <select
                    value={current.kind}
                    onChange={(e) => patch({ kind: e.target.value })}
                  >
                    {kinds.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                Scene
                <select
                  value={current.scene}
                  onChange={(e) => patch({ scene: e.target.value })}
                >
                  <option value="">Any scene</option>
                  {s.rows.map((r) => (
                    <option key={r.scene.id} value={r.scene.id}>
                      {r.n}.{r.si + 1} {r.scene.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Spoken line
                <textarea
                  key={current.id}
                  id="line-text"
                  data-size-key={"line:" + current.id}
                  rows={3}
                  value={current.text}
                  onChange={(e) => patch({ text: e.target.value })}
                />
              </label>
              <div className="turn-actions">
                {!current.choices.length ? (
                  <>
                    <button className="primary" onClick={() => follow()}>
                      <Plus />
                      Add next line
                    </button>
                    <small>
                      Continue the conversation with another speaker. For a
                      player decision, add a choice instead.
                    </small>
                  </>
                ) : (
                  current.choices.map((c) => {
                    const to = g.lines.find((l) => l.id === c.target);
                    return to ? (
                      <button key={c.id} onClick={() => open(to)}>
                        {c.text || "Continue"} → {display(to)}
                      </button>
                    ) : (
                      <button key={c.id} onClick={() => follow(c)}>
                        Create reply for {c.text || "this choice"}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="flow">
                <h3>Player choices</h3>
                <button
                  onClick={() =>
                    patch({ choices: [...current.choices, choice()] })
                  }
                >
                  <Plus />
                  Add choice
                </button>
                <button onClick={suggest}>
                  <Sparkles />
                  Suggest branches
                </button>
              </div>
              {current.choices.map((c) => {
                function change(data: Partial<Choice>) {
                  patch({
                    choices: current.choices.map((x) =>
                      x === c ? { ...c, ...data } : x,
                    ),
                  });
                }
                return (
                  <div key={c.id} className="choice">
                    <div className="flow">
                      <input
                        aria-label="Player response"
                        placeholder="Player response"
                        value={c.text}
                        onChange={(e) => change({ text: e.target.value })}
                      />
                      <button
                        title="Remove choice"
                        onClick={() =>
                          patch({
                            choices: current.choices.filter((x) => x !== c),
                          })
                        }
                      >
                        <Trash2 />
                      </button>
                    </div>
                    <label>
                      Consequence
                      <input
                        value={c.consequence}
                        onChange={(e) =>
                          change({ consequence: e.target.value })
                        }
                      />
                    </label>
                    <div className="twins">
                      <label>
                        Next line
                        <select
                          value={c.target}
                          onChange={(e) => change({ target: e.target.value })}
                        >
                          <option value="">End</option>
                          {g.lines.map((l) => (
                            <option key={l.id} value={l.id}>
                              {display(l)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Complete quest
                        <select
                          value={c.quest}
                          onChange={(e) => change({ quest: e.target.value })}
                        >
                          <option value="">None</option>
                          {g.quests.map((q) => (
                            <option key={q.id} value={q.id}>
                              {q.title}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <Logic g={g} data={c} change={change} />
                  </div>
                );
              })}
              <Sequence g={g} line={current} patch={patch} />
              <Director key={"d" + current.id} line={current} patch={patch} />
              <Voice key={current.id} line={current} patch={patch} />
              <button
                onClick={() => {
                  if (
                    confirm(
                      "Delete this dialogue and its choices? Incoming branches will end here.",
                    )
                  )
                    edit((g) => {
                      g.lines = g.lines.filter((l) => l.id !== current.id);
                      for (const l of g.lines)
                        for (const c of l.choices)
                          if (c.target === current.id) c.target = "";
                    });
                }}
              >
                Delete line
              </button>
              <small>Line ID · {current.id}</small>
            </section>
          ) : (
            <section>
              <h2>Start a conversation</h2>
              <p>
                Choose New dialogue, pick a character and write the opening
                line. Use Add next line for each reply. After two speakers, the
                editor suggests whose turn comes next. Use Play from start to
                try the exchange.
              </p>
            </section>
          )}
        </div>
      )}
      {page === "State" && (
        <div className="stack">
          <small>
            Use Item for quantities and Knowledge for facts held by the selected
            character. Set a fact to 1 when learned. Require a value above 0 to
            gate a response.
          </small>
          <div>
            <h2>Game state and relationships</h2>
            <small>Variables hold numbers. Use 0 and 1 for on/off flags.</small>
          </div>
          <button
            onClick={() =>
              edit((g) =>
                g.variables.push({
                  id: id(),
                  title: "",
                  kind: "Number",
                  initial: 0,
                  character: "",
                }),
              )
            }
          >
            <Plus />
            New variable
          </button>
          {g.variables.map((v, i) => {
            const change = (fields: Partial<typeof v>) =>
              edit((g) => Object.assign(g.variables[i], fields));
            return (
              <section key={v.id} className="flow">
                <input
                  aria-label="Variable name"
                  placeholder="Variable name"
                  value={v.title}
                  onChange={(e) => change({ title: e.target.value })}
                />
                <select
                  aria-label="Type"
                  value={v.kind}
                  onChange={(e) => change({ kind: e.target.value })}
                >
                  {[
                    "Number",
                    "Flag",
                    "Item",
                    "Knowledge",
                    "Friendship",
                    "Romance",
                    "Reputation",
                  ].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
                <select
                  aria-label="Character"
                  value={v.character}
                  onChange={(e) => change({ character: e.target.value })}
                >
                  <option value="">Global</option>
                  {s.p.entries.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.title}
                    </option>
                  ))}
                </select>
                <label>
                  Initial value
                  <input
                    type="number"
                    value={v.initial}
                    onChange={(e) => change({ initial: +e.target.value })}
                  />
                </label>
                <button
                  title="Remove variable"
                  disabled={[
                    ...g.quests,
                    ...g.lines.flatMap((l) => l.choices),
                  ].some((x) =>
                    [...x.conditions, ...x.effects].some(
                      (r) => r.variable === v.id,
                    ),
                  )}
                  onClick={() => edit((g) => g.variables.splice(i, 1))}
                >
                  <Trash2 />
                </button>
              </section>
            );
          })}
        </div>
      )}
      {page === "Quests" && (
        <div className="stack">
          {g.quests.length > 0 && (
            <details>
              <summary>Quest dependency graph</summary>
              <Canvas quests edit={edit} g={g} />
            </details>
          )}
          <button
            onClick={() =>
              edit((g) =>
                g.quests.push({
                  id: id(),
                  title: "",
                  objectives: "",
                  requirements: "",
                  rewards: "",
                  dependencies: [],
                  conditions: [],
                  effects: [],
                }),
              )
            }
          >
            <Plus />
            New quest
          </button>
          {g.quests.map((q, i) => {
            const change = (fields: Partial<typeof q>) =>
              edit((g) => Object.assign(g.quests[i], fields));
            return (
              <section key={q.id}>
                <label>
                  Quest title
                  <input
                    value={q.title}
                    onChange={(e) => change({ title: e.target.value })}
                  />
                </label>
                {(["objectives", "requirements", "rewards"] as const).map(
                  (k) => (
                    <label key={k}>
                      {
                        {
                          objectives: "Objectives",
                          requirements: "Prerequisites",
                          rewards: "Rewards",
                        }[k]
                      }
                      <textarea
                        value={q[k]}
                        onChange={(e) => change({ [k]: e.target.value })}
                      />
                    </label>
                  ),
                )}
                <Objectives g={g} q={q} set={change} />
                <h3>Required quests</h3>
                {g.quests
                  .filter((x) => x !== q)
                  .map((x) => (
                    <label key={x.id}>
                      <input
                        type="checkbox"
                        checked={q.dependencies.includes(x.id)}
                        onChange={(e) =>
                          change({
                            dependencies: e.target.checked
                              ? [...q.dependencies, x.id]
                              : q.dependencies.filter((k) => k !== x.id),
                          })
                        }
                      />
                      {x.title || "Untitled quest"}
                    </label>
                  ))}
                <Logic g={g} data={q} change={change} />
                <button
                  disabled={
                    g.quests.some((x) => x.dependencies.includes(q.id)) ||
                    g.lines.some((l) => l.choices.some((c) => c.quest === q.id))
                  }
                  onClick={() => {
                    if (confirm("Delete quest?"))
                      edit((g) => g.quests.splice(i, 1));
                  }}
                >
                  Delete quest
                </button>
              </section>
            );
          })}
        </div>
      )}
      {["Flowchart", "Play"].includes(page) &&
        (!current ? (
          <button onClick={add}>New dialogue</button>
        ) : (
          <>
            <label>
              Start at
              <select
                value={current.id}
                onChange={(e) => select(e.target.value)}
              >
                {g.lines.map((l) => (
                  <option key={l.id} value={l.id}>
                    {display(l)}
                  </option>
                ))}
              </select>
            </label>
            {page === "Play" ? (
              <Simulation s={s} key={current.id} first={current.id} g={g} />
            ) : (
              <Canvas edit={edit} first={current.id} g={g} open={open} />
            )}
          </>
        ))}
      {page === "Localization" && (
        <div className="stack">
          <label>
            Language code
            <input
              list="languages"
              value={lang}
              onChange={(e) => locale(e.target.value)}
            />
          </label>
          <datalist id="languages">
            {[
              ...new Set(
                translations.flatMap((l) => Object.keys(l.translations)),
              ),
            ].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </datalist>
          <small>
            {valid
              ? translations.filter((x) => x.translations[lang]?.trim())
                  .length +
                " / " +
                translations.length +
                " translated"
              : "Use a language code such as el, en or pt-BR."}
          </small>
          {translations.map((l) => (
            <section key={l.id}>
              <small>
                {l.id} · {"speaker" in l ? l.speaker : "Player"}
              </small>
              <p>{l.text}</p>
              {l.translations[lang] && l.translatedFrom?.[lang] !== l.text && (
                <small role="status">
                  {l.translatedFrom?.[lang] === undefined
                    ? "Source version unknown"
                    : "Source changed"}{" "}
                  · review translation
                </small>
              )}
              <button
                disabled={!valid || !l.text.trim()}
                onClick={() => {
                  const parent = g.lines.find(
                    (n) =>
                      n.id === l.id || n.choices.some((c) => c.id === l.id),
                  )!;
                  const find = (game?: Game) =>
                    game?.lines
                      .flatMap((n) => [n, ...n.choices])
                      .find((x) => x.id === l.id);
                  s.compose({
                    title: "Localize dialogue",
                    scene: parent.scene || s.row.scene.id,
                    instruction:
                      "Adapt the source into " +
                      lang +
                      ". Return only the localized line. Keep variables, markup and names unchanged. Preserve character voice, comic timing and intent. Adapt wordplay idiomatically.\nSpeaker: " +
                      ("speaker" in l ? l.speaker : "Player") +
                      "\nContext: " +
                      [parent.text, parent.emotion, parent.direction].join(
                        " ",
                      ) +
                      "\nSource: " +
                      l.text,
                    accept: (raw) => {
                      const live = find(s.latest.current.game);
                      if (
                        !live ||
                        live.text !== l.text ||
                        live.translations[lang] !== l.translations[lang]
                      )
                        throw Error(
                          "The source or translation changed. Try again.",
                        );
                      edit((game) => {
                        find(game)!.translations[lang] = raw.trim();
                        (find(game)!.translatedFrom ??= {})[lang] = l.text;
                      });
                    },
                  });
                }}
              >
                <Sparkles />
                Localize with AI
              </button>
              <textarea
                disabled={!valid}
                aria-label={"Translation " + l.id}
                value={l.translations[lang] || ""}
                onChange={(e) =>
                  edit((g) => {
                    const t = g.lines
                      .flatMap((n) => [n, ...n.choices])
                      .find((x) => x.id === l.id)!;
                    t.translations[lang] = e.target.value;
                    (t.translatedFrom ??= {})[lang] = l.text;
                  })
                }
              />
            </section>
          ))}
        </div>
      )}
      {page === "Export" && (
        <div className="game-export">
          <section>
            <h2>Game files</h2>
            <p>
              {g.lines.length} dialogue{" "}
              {g.lines.length === 1 ? "line" : "lines"} · {g.variables.length}{" "}
              {g.variables.length === 1 ? "variable" : "variables"} ·{" "}
              {g.quests.length} {g.quests.length === 1 ? "quest" : "quests"}
            </p>
            {!g.lines.length && (
              <div className="export-empty">
                <p>Write your first line to start a playable conversation.</p>
                <button
                  className="primary"
                  onClick={add}
                  disabled={s.user.role === "viewer"}
                >
                  <Plus />
                  New dialogue
                </button>
              </div>
            )}
            {issue.length > 0 && (
              <details open>
                <summary>Review before exporting · {issue.length}</summary>
                {issue.map((x) => (
                  <p key={x}>{x}</p>
                ))}
              </details>
            )}
            <div className="file-grid">
              <div>
                <h3>Story data</h3>
                <p>
                  All dialogue, choices, quests, state and translations for your
                  game.
                </p>
                <button
                  className="primary"
                  disabled={!g.lines.length}
                  onClick={() => save()}
                >
                  Game JSON
                </button>
              </div>
              <div>
                <h3>Localization</h3>
                <p>
                  Source lines and translations in a spreadsheet for your team.
                </p>
                <button disabled={!g.lines.length} onClick={() => save(true)}>
                  Dialogue CSV
                </button>
              </div>
            </div>
          </section>
          <section>
            <h2>Godot 4</h2>
            <p>
              The plugin and runtime use the{" "}
              <a href="/godot-license.txt" target="_blank" rel="noopener">
                AGPLv3 license
              </a>
              . Your story data is separate.
            </p>
            <div className="file-grid">
              <div>
                <h3>Editor plugin</h3>
                <p>
                  Extract the add-on at your project root and enable Script
                  Orchard in Plugins. In Project → Tools, choose Import Script
                  Orchard story and select your JSON.
                </p>
                <button
                  onClick={() => {
                    const zip = zipSync({
                      "addons/script_orchard/SCRIPT_ORCHARD-LICENSE.txt":
                        strToU8(godotLicense),
                      "addons/script_orchard/player.gd": strToU8(player),
                      "addons/script_orchard/plugin.gd": strToU8(plugin),
                      "addons/script_orchard/plugin.cfg": strToU8(config),
                      "addons/script_orchard/adapter.gd": strToU8(adapter),
                      "addons/script_orchard/script_orchard.gd":
                        strToU8(runtime),
                    });
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(
                      new Blob([new Uint8Array(zip)], {
                        type: "application/zip",
                      }),
                    );
                    a.download = "ScriptOrchard-Godot.zip";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
                  }}
                >
                  Download add-on (.zip)
                </button>
              </div>
              <div>
                <h3>Standalone runtime</h3>
                <p>
                  Place the script and <code>game.json</code> at your project
                  root. Add the JSON file to your export preset.
                </p>
                <button
                  onClick={() => {
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(
                      new Blob([runtime], { type: "text/plain" }),
                    );
                    a.download = "script_orchard.gd";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
                  }}
                >
                  Download runtime (.gd)
                </button>
              </div>
            </div>
            <details>
              <summary>Using the runtime</summary>
              <p>
                Call <code>begin("intro")</code> to start at a named entry. For
                the plugin, load the runtime from{" "}
                <code>res://addons/script_orchard/</code> and the story from{" "}
                <code>res://script_orchard_generated/game.json</code>.
              </p>
              <pre>
                {
                  'var story = preload("res://script_orchard.gd").new()\nif story.load_game("res://game.json"):\n    print(story.current())'
                }
              </pre>
            </details>
            <SyncGame s={s} />
          </section>
        </div>
      )}
    </div>
  );
}
