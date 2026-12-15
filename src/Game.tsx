import { Production } from "./Production";
import { Menu, notify } from "./ui";
import { approve, review, saveTake } from "../server/production";
import storyboard from "./storyboard.gd?raw";
import { Mic } from "lucide-react";
import { Conversation } from "./Conversation";
import { reply } from "../server/conversations";
import "./game.css";
import { Cutscenes, sceneName, type CutSource } from "./Cutscenes";
import {
  Clapperboard,
  MessagesSquare,
  Search,
  Waypoints,
  Map as MapIcon,
  SlidersHorizontal,
  Flag,
  CalendarDays,
  Route,
  Play,
  Languages,
  Upload,
  GitBranch,
  ArrowLeft,
  ArrowRight,
  Plus,
  Sparkles,
  Trash2,
  Copy,
} from "lucide-react";
import { Sections } from "./Sections";
import { Objectives, Schedule, Sequence, Debug } from "./Events";
import { Director, Atlas, Audit, SyncGame } from "./Director";
import { Canvas, Speaker, Voice, useCoverage } from "./GameTools";
import { analyze, gameContext } from "../server/graph";
import { zipSync, strToU8 } from "fflate";
import godotLicense from "../LICENSE?raw";
import player from "./player.gd?raw";
import plugin from "./plugin.gd?raw";
import config from "./plugin.cfg?raw";
import adapter from "./adapter.gd?raw";
import runtime from "./script_orchard.gd?raw";
import { useEffect, useRef, useState } from "react";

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
const tools = {
  Dialogue: MessagesSquare,
  Cutscenes: Clapperboard,
  Flowchart: Waypoints,
  "Story map": MapIcon,
  State: SlidersHorizontal,
  Quests: Flag,
  Schedules: CalendarDays,
  Routes: Route,
  Play,
  Localization: Languages,
  Production: Mic,
  Export: Upload,
};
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
/** Variable kinds with the hint shown beside the kind selector. */
const variableKinds: Record<string, string> = {
  Number: "Any count or score.",
  Flag: "0 is off and 1 is on.",
  Item: "How many the chosen character carries. Require a value above 0 to check they have it.",
  Knowledge:
    "A fact the chosen character holds. Set it to 1 when learned and require a value above 0 to gate a response.",
  Friendship: "How close the player is to the chosen character.",
  Romance: "Romantic interest between the player and the chosen character.",
  Reputation: "How the chosen character or group regards the player.",
};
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
                  .filter(
                    (e) =>
                      e.portrait &&
                      (at.character
                        ? e.id === at.character
                        : e.title === at.speaker),
                  )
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
export function GameStudio({ s }: { s: Studio }) {
  const g = s.p.game || freshGame();
  // The tab lives in the store so Ctrl+K search can open any Game tab.
  const page = s.view("Game", "Dialogue");
  const [thread, showThread] = useState(false),
    [key, select] = useState(""),
    [query, filter] = useState(""),
    [translationSearch, searchTranslations] = useState(""),
    [translationFilter, showTranslations] = useState("All"),
    [editingTranslation, focusTranslation] = useState(""),
    [lang, locale] = useState("fr"),
    [kind, category] = useState(""),
    [browsing, browse] = useState(false),
    [scope, setScope] = useState(""),
    [source, setSource] = useState<CutSource>({
      mode: g.lines.length ? "Conversation" : "Manuscript",
      first: g.lines[0]?.id || "",
      scene: s.row.scene.id,
    }),
    // A start line picked in Flowchart or Play, and the conversation start
    // that was showing when it was picked.
    [pinned, pin] = useState<{ id: string; from: string }>();
  const staleSource =
    !source.first || !g.lines.some((l) => l.id === source.first);
  function navigate(next: string) {
    s.setView("Game", next);
    if (next === "Cutscenes" && staleSource)
      setSource({ ...source, first: current?.id || "" });
    document.querySelector(".game.scroll")?.scrollTo(0, 0);
  }
  // Search can open a tab without navigate(); give Cutscenes a source then too.
  useEffect(() => {
    if (page === "Cutscenes" && staleSource && current)
      setSource((x) => ({ ...x, first: current.id }));
  }, [page]);
  function clearFilters() {
    filter("");
    category("");
    setScope("");
  }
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
        notify(
          "This recording would leave too little room for edits in the 32 MiB project. Use a smaller file or remove other takes.",
          { tone: "error" },
        );
        return;
      }
    }
    edit((game) => {
      const l = game.lines.find((l) => l.id === current.id);
      if (!l) return;
      if ("audio" in fields || "recording" in fields) {
        saveTake(l, "", {
          ...("audio" in fields ? { audio: fields.audio } : {}),
          status: fields.recording,
        });
        if (fields.audio) {
          l.takes![""].speaker = current.speaker;
          l.takes![""].script = current.text;
        }
      }
      Object.assign(l, fields);
    });
  }
  function open(l: Line) {
    select(l.id);
    browse(false);
    navigate("Dialogue");
    if (!matches(l)) clearFilters();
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
  /** Follow every incoming branch. A join can still have a single opening. */
  function rootOf(l: Line | undefined) {
    if (!l) return;
    const pending = [l];
    const seen = new Set<string>();
    let root: Line | undefined;
    while (pending.length) {
      const node = pending.pop()!;
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      const incoming = parents.get(node.id);
      if (incoming) {
        for (const parent of incoming) pending.push(parent);
      } else {
        // Distinct conversations share this line. Don't guess which to play.
        if (root) return l;
        root = node;
      }
    }
    return root ?? l;
  }
  const startLine = rootOf(current)!;
  // Flowchart and Play start where the conversation starts. A line picked in
  // "Start at" stays until a line from another conversation is selected.
  const pinnedLine = pinned && g.lines.find((l) => l.id === pinned.id);
  const opening =
    pinnedLine &&
    (pinned?.from === startLine?.id || rootOf(pinnedLine) === startLine)
      ? pinnedLine
      : startLine;
  function follow(branch?: Choice) {
    edit((game) => {
      const next = reply(game, current.id, branch?.id);
      if (!next) return;
      open(next);
      clearFilters();
      requestAnimationFrame(() =>
        document
          .getElementById(next.speaker ? "line-text" : "line-speaker")
          ?.focus(),
      );
    });
  }
  function add() {
    const x = line(scope || s.row.scene.id);
    edit((g) => g.lines.push(x));
    open(x);
    clearFilters();
    if (!source.first)
      setSource({ ...source, mode: "Conversation", first: x.id });
  }
  function newVariable() {
    edit((g) =>
      g.variables.push({
        id: id(),
        title: "",
        kind: "Number",
        initial: 0,
        character: "",
      }),
    );
  }
  function newQuest() {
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
    );
  }
  // Requests from elsewhere (Ctrl+K, Codex): open a line, start a new
  // dialogue or filter by speaker. Clear each one so it fires only once.
  const request = s.game;
  const handled = useRef<typeof request>(undefined);
  useEffect(() => {
    if (handled.current === request || (!request.line && !request.speaker))
      return;
    handled.current = request;
    const target = g.lines.find((l) => l.id === request.line);
    if (request.line === "new") {
      if (s.user.role !== "viewer") add();
    } else if (target) open(target);
    if (request.speaker) {
      setScope("");
      category("");
      filter(request.speaker);
      browse(true);
    }
    s.setGame({});
  }, [request]);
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
  const term = query.trim().toLowerCase();
  const names = new Map(s.rows.map((r) => [r.scene.id, sceneName(r)]));
  const title = (id: string) =>
    id ? names.get(id) || "Missing scene" : "Any scene";
  function matches(l: Line) {
    return (
      (!scope || scope === l.scene) &&
      (!kind || kind === l.kind) &&
      [l.speaker, l.text, l.entry, l.id, title(l.scene)]
        .join(" ")
        .toLowerCase()
        .includes(term)
    );
  }
  const visible = page === "Dialogue" ? g.lines.filter(matches) : [];
  const groups = new Map<string, Line[]>();
  for (const l of visible) {
    if (!groups.has(l.scene)) groups.set(l.scene, []);
    groups.get(l.scene)!.push(l);
  }
  const translations =
    page === "Localization"
      ? g.lines.flatMap((parent) =>
          [parent, ...parent.choices].map((item) => ({ item, parent })),
        )
      : [];
  const results = translations.filter(({ item, parent }) => {
    if (item.id === editingTranslation) return true;
    if (translationFilter !== "All" && review(item, lang) !== translationFilter)
      return false;
    return [
      parent.speaker,
      parent.entry,
      title(parent.scene),
      item.text,
      item.id,
    ]
      .join(" ")
      .toLowerCase()
      .includes(translationSearch.trim().toLowerCase());
  });
  const valid = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang);
  return (
    <div className="game scroll">
      <Sections
        name="Game"
        items={Object.keys(tools)}
        icons={tools}
        groups={{
          Dialogue: "Write",
          Flowchart: "Design",
          Routes: "Test",
          Localization: "Deliver",
        }}
        value={page}
        select={navigate}
      />
      {page === "Cutscenes" && (
        <Cutscenes
          s={s}
          g={g}
          source={source}
          set={setSource}
          edit={edit}
          open={open}
          write={add}
        />
      )}
      {page === "Production" && (
        <Production g={g} s={s} edit={edit} open={open} />
      )}
      {page === "Routes" && <Audit g={g} s={s} open={open} />}
      {page === "Schedules" && <Schedule g={g} edit={edit} open={open} s={s} />}
      {page === "Story map" && <Atlas edit={edit} g={g} s={s} open={open} />}
      {page === "Dialogue" && (
        <div className="dialogues">
          <div className="line-index" data-expanded={browsing}>
            <button
              className="primary"
              title="Start a separate conversation"
              onClick={add}
              disabled={s.user.role === "viewer"}
            >
              <Plus />
              New dialogue
            </button>
            {g.lines.length > 0 && (
              <>
                <button
                  className="browse-lines game-outline"
                  aria-expanded={browsing}
                  onClick={() => browse(!browsing)}
                >
                  <Search />
                  {browsing ? "Hide" : "Browse"} {g.lines.length}{" "}
                  {g.lines.length === 1 ? "line" : "lines"}
                </button>
                <div className="line-search">
                  <Search />
                  <input
                    type="search"
                    aria-label="Find speaker or line"
                    placeholder="Find speaker or line"
                    value={query}
                    onChange={(e) => filter(e.target.value)}
                  />
                </div>
                <div className="line-filters">
                  <label>
                    Scene
                    <select
                      aria-label="Filter by scene"
                      value={scope}
                      onChange={(e) => setScope(e.target.value)}
                    >
                      <option value="">All scenes</option>
                      {s.rows.map((r) => (
                        <option key={r.scene.id} value={r.scene.id}>
                          {sceneName(r)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Interaction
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
                  </label>
                </div>
                <div className="flow">
                  <small className="grow" role="status">
                    {visible.length} {visible.length === 1 ? "line" : "lines"}
                  </small>
                  {(query || scope || kind) && (
                    <button onClick={clearFilters}>Clear filters</button>
                  )}
                </div>
                <div className="line-list">
                  {!visible.length && <small>No matching lines.</small>}
                  {Array.from(groups, ([scene, lines]) => (
                    <details key={scene} open>
                      <summary>
                        {title(scene)} <small>({lines.length})</small>
                      </summary>
                      {lines.map((l) => (
                        <button
                          key={l.id}
                          aria-label={display(l)}
                          aria-pressed={current === l}
                          onClick={() => open(l)}
                        >
                          <span className="line-initial">
                            {Array.from(l.speaker.trim())[0]?.toUpperCase() ||
                              "N"}
                          </span>
                          <span>
                            <b>{l.speaker || "Narration"}</b>
                            <span>{l.text || "Empty line"}</span>
                          </span>
                          {l.choices.length > 1 && (
                            <GitBranch aria-label="Branching line" />
                          )}
                        </button>
                      ))}
                    </details>
                  ))}
                </div>
              </>
            )}
          </div>
          {current ? (
            <section className="stack line-editor">
              <div className="turn-trail">
                <h2>
                  <Clapperboard />
                  {title(current.scene)}
                </h2>
                <button
                  aria-pressed={thread}
                  onClick={() => showThread(!thread)}
                >
                  <MessagesSquare />
                  {thread ? "Line editor" : "Conversation"}
                </button>
                <button
                  className="game-outline"
                  onClick={() => {
                    pin(undefined);
                    navigate("Play");
                  }}
                >
                  <Play />
                  Play from start
                </button>
              </div>
              {thread ? (
                <Conversation
                  g={g}
                  s={s}
                  edit={edit}
                  title={title}
                  root={startLine.id}
                  inspect={(l) => {
                    showThread(false);
                    open(l);
                  }}
                />
              ) : (
                <>
                  {previous.length > 0 && (
                    <div className="flow">
                      {previous.map((l) => (
                        <button
                          key={l.id}
                          aria-label={"Previous line · " + display(l)}
                          onClick={() => open(l)}
                        >
                          <ArrowLeft />
                          {display(l)}
                        </button>
                      ))}
                    </div>
                  )}
                  {current.character &&
                    !s.p.entries.some((e) => e.id === current.character) && (
                      <small role="alert">
                        Missing character. Choose a speaker to relink this line.
                      </small>
                    )}
                  <div className="line-meta">
                    <Speaker
                      key={current.id}
                      s={s}
                      line={current}
                      patch={patch}
                      id="line-speaker"
                      label="Speaker"
                      offerCodex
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
                    <label>
                      Scene
                      <select
                        value={current.scene}
                        onChange={(e) => patch({ scene: e.target.value })}
                      >
                        <option value="">Any scene</option>
                        {current.scene && !names.has(current.scene) && (
                          <option value={current.scene}>Missing scene</option>
                        )}
                        {s.rows.map((r) => (
                          <option key={r.scene.id} value={r.scene.id}>
                            {sceneName(r)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    Spoken line
                    <textarea
                      key={current.id}
                      aria-label="Spoken line"
                      id="line-text"
                      data-size-key={"line:" + current.id}
                      rows={3}
                      value={current.text}
                      onChange={(e) => patch({ text: e.target.value })}
                    />
                  </label>
                  <div className="flow line-stats">
                    <small className="grow">
                      {Array.from(current.text).length} characters
                    </small>
                    <button
                      aria-label="Preview conversation in Cutscenes"
                      onClick={() => {
                        setSource({
                          ...source,
                          mode: "Conversation",
                          scene: current.scene || s.row.scene.id,
                          first: startLine.id,
                        });
                        s.setView("Game", "Cutscenes");
                        document.querySelector(".game.scroll")?.scrollTo(0, 0);
                      }}
                    >
                      <Clapperboard />
                      Cutscenes
                    </button>
                  </div>
                  <div className="flow choice-bar">
                    <h3 className="grow">Player choices</h3>
                    {!current.choices.length && (
                      <button className="primary" onClick={() => follow()}>
                        <Plus />
                        Add next line
                      </button>
                    )}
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
                    const target = g.lines.find((l) => l.id === c.target);
                    function change(data: Partial<Choice>) {
                      patch({
                        choices: current.choices.map((x) =>
                          x === c ? { ...c, ...data } : x,
                        ),
                      });
                    }
                    return (
                      <div key={c.id} className="choice">
                        <label htmlFor={"answer-" + c.id}>
                          Player response
                        </label>
                        <div className="flow">
                          <input
                            id={"answer-" + c.id}
                            aria-label="Player response"
                            placeholder="Player response"
                            value={c.text}
                            onChange={(e) => change({ text: e.target.value })}
                          />
                          <button
                            title="Remove choice"
                            onClick={() =>
                              s.undoable("Choice removed", (p) => {
                                const l = p.game?.lines.find(
                                  (x) => x.id === current.id,
                                );
                                if (l)
                                  l.choices = l.choices.filter(
                                    (x) => x.id !== c.id,
                                  );
                              })
                            }
                          >
                            <Trash2 />
                          </button>
                        </div>
                        <div className="next-turn">
                          <label>
                            Next line
                            <select
                              value={c.target}
                              onChange={(e) =>
                                change({ target: e.target.value })
                              }
                            >
                              <option value="">End</option>
                              {g.lines.map((l) => (
                                <option key={l.id} value={l.id}>
                                  {display(l)}
                                </option>
                              ))}
                            </select>
                          </label>
                          {target ? (
                            <button
                              className="game-outline"
                              onClick={() => open(target)}
                            >
                              Open reply
                              <ArrowRight />
                            </button>
                          ) : (
                            <button
                              className="game-outline"
                              disabled={!!c.target}
                              onClick={() => follow(c)}
                            >
                              <MessagesSquare />
                              Create reply
                            </button>
                          )}
                        </div>
                        <div className="twins">
                          <label>
                            Consequence
                            <input
                              value={c.consequence}
                              onChange={(e) =>
                                change({ consequence: e.target.value })
                              }
                            />
                          </label>
                          <label>
                            Complete quest
                            <select
                              value={c.quest}
                              onChange={(e) =>
                                change({ quest: e.target.value })
                              }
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
                  <div className="line-options">
                    <Sequence
                      key={"sequence:" + current.id}
                      s={s}
                      g={g}
                      line={current}
                      patch={patch}
                    />
                    <Director
                      key={"d" + current.id}
                      line={current}
                      patch={patch}
                    />
                    <Voice
                      key={"voice:" + current.id}
                      line={current}
                      patch={patch}
                    />
                  </div>
                  <div className="flow line-footer">
                    <Menu label="More line actions">
                      {(close) => (
                        <>
                          <button
                            role="menuitem"
                            onClick={() => {
                              close();
                              // The clipboard API is missing on plain http.
                              (
                                navigator.clipboard?.writeText(current.id) ??
                                Promise.reject()
                              ).then(
                                () => notify("Line ID copied"),
                                () =>
                                  notify("Couldn’t copy the line ID.", {
                                    tone: "error",
                                  }),
                              );
                            }}
                          >
                            <Copy /> Copy line ID
                          </button>
                          <button
                            role="menuitem"
                            className="danger"
                            disabled={s.user.role === "viewer"}
                            onClick={() => {
                              close();
                              const gone = current.id;
                              select(previous[0]?.id || "");
                              // Incoming branches end where the line was.
                              s.undoable("Line deleted", (p) => {
                                if (!p.game) return;
                                p.game.lines = p.game.lines.filter(
                                  (l) => l.id !== gone,
                                );
                                for (const l of p.game.lines)
                                  for (const c of l.choices)
                                    if (c.target === gone) c.target = "";
                              });
                            }}
                          >
                            <Trash2 /> Delete line
                          </button>
                        </>
                      )}
                    </Menu>
                  </div>
                </>
              )}
            </section>
          ) : (
            <section className="line-empty">
              <MessagesSquare />
              <h2>Start a conversation</h2>
              <p>
                Choose New dialogue to write a line in {title(s.row.scene.id)}.
                Use Add next line for a reply or Add choice for a decision.
              </p>
              <button
                className="game-outline"
                onClick={() => navigate("Cutscenes")}
              >
                <Clapperboard />
                Open Cutscenes
              </button>
            </section>
          )}
        </div>
      )}
      {page === "State" && (
        <div className="stack game-state">
          <div>
            <h2>Game state</h2>
            <p className="game-intro">
              Variables are numbers your choices change and your conditions
              check. Use 0 and 1 for on/off flags.
            </p>
          </div>
          {!g.variables.length ? (
            <div className="empty-state">
              <h3>No variables yet</h3>
              <p>
                Track trust, coins, items carried or facts a character knows.
                Add an effect to a choice to change a variable, and a condition
                to require a value before a choice appears.
              </p>
              <button
                className="primary"
                onClick={newVariable}
                disabled={s.user.role === "viewer"}
              >
                <Plus />
                New variable
              </button>
            </div>
          ) : (
            <>
              <button onClick={newVariable}>
                <Plus />
                New variable
              </button>
              {g.variables.map((v, i) => {
                const change = (fields: Partial<typeof v>) =>
                  edit((g) => Object.assign(g.variables[i], fields));
                return (
                  <section key={v.id} className="variable">
                    <div className="flow">
                      <input
                        aria-label="Variable name"
                        placeholder="Variable name"
                        value={v.title}
                        onChange={(e) => change({ title: e.target.value })}
                      />
                      <select
                        aria-label="Type"
                        aria-describedby={"kind-" + v.id}
                        value={v.kind}
                        onChange={(e) => change({ kind: e.target.value })}
                      >
                        {[
                          ...new Set([...Object.keys(variableKinds), v.kind]),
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
                        onClick={() =>
                          s.undoable("Variable deleted", (p) => {
                            if (p.game)
                              p.game.variables = p.game.variables.filter(
                                (x) => x.id !== v.id,
                              );
                          })
                        }
                      >
                        <Trash2 />
                      </button>
                    </div>
                    <small id={"kind-" + v.id}>
                      {variableKinds[v.kind] ?? ""}
                    </small>
                  </section>
                );
              })}
            </>
          )}
        </div>
      )}
      {page === "Quests" && (
        <div className="stack">
          {!g.quests.length ? (
            <div className="empty-state">
              <h3>No quests yet</h3>
              <p>
                Quests track what the player is working toward. Give each one
                objectives and steps, prerequisites and rewards, rules that make
                it fail, and choose which player choices complete it.
              </p>
              <button
                className="primary"
                onClick={newQuest}
                disabled={s.user.role === "viewer"}
              >
                <Plus />
                New quest
              </button>
            </div>
          ) : (
            <>
              <details>
                <summary>Quest dependency graph</summary>
                <Canvas quests edit={edit} g={g} />
              </details>
              <button onClick={newQuest}>
                <Plus />
                New quest
              </button>
            </>
          )}
          {g.quests.map((q, i) => {
            const change = (fields: Partial<typeof q>) =>
              edit((g) => Object.assign(g.quests[i], fields));
            const used =
              g.quests.some((x) => x.dependencies.includes(q.id)) ||
              g.lines.some((l) => l.choices.some((c) => c.quest === q.id));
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
                  className="danger"
                  disabled={used}
                  title={
                    used
                      ? "Another quest requires this one or a choice completes it."
                      : undefined
                  }
                  onClick={() =>
                    s.undoable("Quest deleted", (p) => {
                      if (p.game)
                        p.game.quests = p.game.quests.filter(
                          (x) => x.id !== q.id,
                        );
                    })
                  }
                >
                  <Trash2 />
                  Delete quest
                </button>
              </section>
            );
          })}
        </div>
      )}
      {["Flowchart", "Play"].includes(page) &&
        (!current ? (
          <section className="line-empty">
            <MessagesSquare />
            <h2>
              {page === "Play" ? "Play a conversation" : "Map a conversation"}
            </h2>
            <p>Write a line and connect a reply to get started.</p>
            <button
              className="primary"
              onClick={add}
              disabled={s.user.role === "viewer"}
            >
              <Plus />
              New dialogue
            </button>
          </section>
        ) : (
          <>
            <div className="game-start flow">
              <label>
                Start at
                <select
                  value={opening.id}
                  onChange={(e) =>
                    pin({ id: e.target.value, from: startLine.id })
                  }
                >
                  {g.lines.map((l) => (
                    <option key={l.id} value={l.id}>
                      {(l === startLine ? "Conversation start · " : "") +
                        display(l)}
                    </option>
                  ))}
                </select>
              </label>
              <button className="game-outline" onClick={() => open(opening)}>
                <MessagesSquare />
                Edit start line
              </button>
              {page === "Flowchart" ? (
                <button
                  className="game-outline"
                  onClick={() => navigate("Play")}
                >
                  <Play />
                  Play from here
                </button>
              ) : (
                <button
                  className="game-outline"
                  onClick={() => navigate("Flowchart")}
                >
                  <Waypoints />
                  Show flowchart
                </button>
              )}
            </div>
            {page === "Play" ? (
              <Simulation s={s} key={opening.id} first={opening.id} g={g} />
            ) : (
              <Canvas edit={edit} first={opening.id} g={g} open={open} />
            )}
          </>
        ))}
      {page === "Localization" && (
        <div className="stack translations">
          <div className="translation-controls">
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
                  translations.flatMap(({ item }) =>
                    Object.keys(item.translations),
                  ),
                ),
              ].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </datalist>
            <label>
              Find source
              <input
                type="search"
                placeholder="Speaker, scene, key or line"
                value={translationSearch}
                onChange={(e) => searchTranslations(e.target.value)}
              />
            </label>
            <label>
              Show translations
              <select
                value={translationFilter}
                onChange={(e) => showTranslations(e.target.value)}
              >
                <option value="All">All</option>
                <option value="Missing">Missing</option>
                <option value="Review">Needs review</option>
                <option>Approved</option>
              </select>
            </label>
          </div>
          <small role="status">
            {valid
              ? translations.filter(({ item }) =>
                  item.translations[lang]?.trim(),
                ).length +
                " / " +
                translations.length +
                " translated"
              : "Use a language code such as el, en or pt-BR."}
          </small>
          {results.length === 0 &&
            (translations.length ? (
              <p>No lines match these filters.</p>
            ) : (
              <button onClick={add} disabled={s.user.role === "viewer"}>
                <Plus />
                New dialogue
              </button>
            ))}
          {results.map(({ item: l, parent }) => (
            <section key={l.id}>
              <div className="flow">
                <strong>
                  {"speaker" in l ? l.speaker || "Narration" : "Player"}
                </strong>
                <small className="grow">
                  {title(parent.scene)} {parent.entry && " · " + parent.entry}
                </small>
                <button onClick={() => open(parent)}>
                  Edit source
                  <ArrowRight />
                </button>
              </div>
              <p>{l.text}</p>
              <div className="flow">
                <small>{review(l, lang)}</small>
                <button
                  disabled={
                    s.user.role === "viewer" ||
                    !valid ||
                    !l.text.trim() ||
                    review(l, lang) !== "Review"
                  }
                  onClick={() =>
                    edit((game) =>
                      approve(
                        game.lines
                          .flatMap((n) => [n, ...n.choices])
                          .find((x) => x.id === l.id)!,
                        lang,
                      ),
                    )
                  }
                >
                  Approve translation
                </button>
              </div>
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
                onFocus={() => focusTranslation(l.id)}
                onBlur={() => focusTranslation("")}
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
            <h2>Cutscenes</h2>
            <p>
              Turn a scene or conversation into a storyboard, or update dialogue
              in an existing storyboard. Download JSON for a compatible editor
              or copy a linear script.
            </p>
            <button onClick={() => navigate("Cutscenes")}>
              <Clapperboard />
              Open Cutscenes
            </button>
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
                      "addons/script_orchard/storyboard.gd":
                        strToU8(storyboard),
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
