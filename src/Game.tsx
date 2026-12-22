import { Production } from "./Production";
import { Menu, notify } from "./ui";
import { approve, review, saveTake } from "../shared/production";
import storyboard from "./storyboard.gd?raw";
import { Mic } from "lucide-react";
import { Conversation } from "./Conversation";
import { reply } from "../shared/conversations";
import "./game.css";
import "./workbench.css";
import {
  useLayout,
  PanelGrip,
  LayoutControls,
  useGameViewport,
} from "./GameLayout";
import { PanelRightClose } from "lucide-react";
import { turns } from "../shared/conversations";
import { Simulation, type PlaySession } from "./Playtest";
import { SceneOverview } from "./SceneOverview";
import { Readiness } from "./Readiness";
import { ListChecks, BookOpen } from "lucide-react";
import { Cutscenes, sceneName } from "./Cutscenes";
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
import { Objectives, Schedule, Sequence } from "./Events";
import { Director, Atlas, Audit, SyncGame } from "./Director";
import { Canvas, Speaker, Voice } from "./GameTools";
import { ConditionList, VariableSelect } from "./Conditions";
import { analyze, gameContext } from "../shared/graph";
import { zipSync, strToU8 } from "fflate";
import { listProblems, withVoiceFiles } from "../shared/voice";
import { exportAudio } from "./media";
import godotLicense from "../LICENSE?raw";
import player from "./player.gd?raw";
import plugin from "./plugin.gd?raw";
import config from "./plugin.cfg?raw";
import adapter from "./adapter.gd?raw";
import runtime from "./script_orchard.gd?raw";
import { useEffect, useRef, useState, useEffectEvent } from "react";

import { id, type Choice, type Game, type Line } from "../shared/model";
import {
  freshGame,
  line,
  choice,
  dialogueCsv,
  parseBranches,
  continuity,
  entryIssues,
  isAuto,
  keyProblem,
  revisionOf,
  suggestKey,
  variableUsages,
} from "../shared/game";
import type { Studio } from "./store";
import {
  applyTranslations,
  planTranslations,
  type TranslationPlan,
} from "../shared/localization";
const tools = {
  Dialogue: MessagesSquare,
  Cutscenes: Clapperboard,
  "Scene overview": BookOpen,
  Flowchart: Waypoints,
  "Story map": MapIcon,
  State: SlidersHorizontal,
  Quests: Flag,
  Schedules: CalendarDays,
  Routes: Route,
  Play,
  Readiness: ListChecks,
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
  const effects = data.effects;
  return (
    <details className="rules">
      <summary>
        Conditions ({data.conditions.length}) and effects ({data.effects.length}
        )
      </summary>
      {!g.variables.length && <small>Create a state variable first.</small>}
      <div>
        <ConditionList
          g={g}
          rules={data.conditions}
          set={(conditions) => change({ ...data, conditions })}
          labels={{
            variable: "Variable",
            value: "Value",
            add: "Add condition",
            icon: true,
          }}
        />
      </div>
      <div>
        {effects.map((r, i) => {
          function patch(obj: Partial<Rules["effects"][number]>) {
            change({
              ...data,
              effects: effects.map((x, j) => (j === i ? { ...x, ...obj } : x)),
            });
          }
          return (
            <div className="flow" key={i}>
              <VariableSelect
                g={g}
                label="Variable"
                value={r.variable}
                onChange={(variable) => patch({ variable })}
              />
              <select
                aria-label="Operator"
                value={r.op}
                onChange={(e) => patch({ op: e.target.value as typeof r.op })}
              >
                {["set", "add"].map((o) => (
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
                  change({
                    ...data,
                    effects: effects.filter((_, j) => j !== i),
                  })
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
              effects: [
                ...effects,
                { variable: g.variables[0].id, op: "add", value: 1 },
              ],
            })
          }
        >
          <Plus />
          Add effect
        </button>
      </div>
    </details>
  );
}
/**
 * An optional stable name for game code, e.g. values["trust"] instead of a
 * generated ID. Only valid, unique keys are saved.
 */
function CodeKey({
  list,
  item,
  label,
  prefix,
  save,
}: {
  list: { id: string; key?: string }[];
  item: { id: string; key?: string; title: string };
  label: string;
  prefix: string;
  save: (key?: string) => void;
}) {
  const [draft, setDraft] = useState(item.key ?? "");
  useEffect(() => setDraft(item.key ?? ""), [item.key]);
  const problem = keyProblem(list, item.id, draft);
  const suggestion = item.key
    ? ""
    : suggestKey(item.title, list, item.id, prefix);
  const help = "key-help-" + item.id;
  return (
    <div className="code-key flow">
      <label>
        {label}
        <input
          value={draft}
          spellCheck={false}
          autoComplete="off"
          placeholder={suggestion || "e.g. " + prefix + "_name"}
          aria-invalid={!!problem || undefined}
          aria-describedby={help}
          onChange={(e) => {
            const next = e.target.value;
            setDraft(next);
            if (!keyProblem(list, item.id, next)) save(next || undefined);
          }}
        />
      </label>
      {suggestion && !draft && (
        <button onClick={() => save(suggestion)}>Use “{suggestion}”</button>
      )}
      <small id={help} className={problem ? "rule-missing" : undefined}>
        {problem
          ? problem + " Not saved yet."
          : "Optional. Game code can use this name instead of the ID. Keep it stable once your game uses it."}
      </small>
    </div>
  );
}
/** Preview a translated Dialogue CSV before changing any translation. */
function TranslationImport({
  name,
  plan,
  readOnly,
  apply,
  cancel,
}: {
  name: string;
  plan: TranslationPlan;
  readOnly: boolean;
  apply: () => void;
  cancel: () => void;
}) {
  const added = plan.changes.filter((c) => c.kind === "new").length;
  const outdated = plan.changes.filter((c) => c.outdated).length;
  const shown = plan.changes.slice(0, 200);
  return (
    <section className="translation-import" aria-label="Translation import">
      <h3>Review {name}</h3>
      <p role="status">
        {added} new · {plan.changes.length - added} changed · {plan.unchanged}{" "}
        unchanged · {plan.unknown.length} unknown{" "}
        {plan.unknown.length === 1 ? "ID" : "IDs"}
        {plan.skipped > 0 &&
          " · " +
            plan.skipped +
            (plan.skipped === 1 ? " handoff" : " handoffs") +
            " skipped"}
      </p>
      <small>Languages: {plan.languages.join(", ")}</small>
      {outdated > 0 && (
        <small>
          {outdated} {outdated === 1 ? "translation was" : "translations were"}{" "}
          made from older source wording. Localization marks them for review.
        </small>
      )}
      {plan.ignored.length > 0 && (
        <small>Ignored columns: {plan.ignored.join(", ")}</small>
      )}
      {plan.duplicates.length > 0 && (
        <small>
          Ignored repeated rows for {plan.duplicates.length}{" "}
          {plan.duplicates.length === 1 ? "ID" : "IDs"}.
        </small>
      )}
      {plan.unknown.length > 0 && (
        <details>
          <summary>Unknown IDs ({plan.unknown.length})</summary>
          <small>
            These rows match no line or player choice and will be skipped.
          </small>
          <ul>
            {plan.unknown.slice(0, 50).map((x, i) => (
              <li key={i}>
                <code>{x}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
      {plan.changes.length > 0 ? (
        <details open>
          <summary>Changes ({plan.changes.length})</summary>
          <div className="import-changes">
            {shown.map((c) => (
              <div key={c.id + "/" + c.language}>
                <small>
                  {c.language} · {c.kind === "new" ? "New" : "Changed"}
                  {c.outdated && " · older source"} · {c.label.slice(0, 80)}
                </small>
                {c.before && <del>{c.before}</del>}
                <ins>{c.after}</ins>
              </div>
            ))}
            {plan.changes.length > shown.length && (
              <small>
                {plan.changes.length - shown.length} more not shown.
              </small>
            )}
          </div>
        </details>
      ) : (
        <p>Nothing to import. Every translation in the file already matches.</p>
      )}
      <div className="flow">
        <button
          className="primary"
          disabled={readOnly || !plan.changes.length}
          onClick={apply}
        >
          Apply {plan.changes.length}{" "}
          {plan.changes.length === 1 ? "translation" : "translations"}
        </button>
        <button onClick={cancel}>Cancel import</button>
      </div>
    </section>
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
// Assign each line to the first reachable opening. Closed loops form a
// separate conversation rather than disappearing from the index.
function conversations(g: Game, parents: Map<string, Line[]>) {
  const byId = new Map(g.lines.map((l) => [l.id, l]));
  const roots = new Map<string, Line>();
  for (const root of [
    ...g.lines.filter((l) => !parents.has(l.id)),
    ...g.lines,
  ]) {
    if (roots.has(root.id)) continue;
    const pending = new Set([root.id]);
    for (const id of pending) {
      const l = byId.get(id);
      if (!l || roots.has(id)) continue;
      roots.set(id, root);
      for (const edge of l.choices) if (edge.target) pending.add(edge.target);
    }
  }
  return roots;
}
export function GameStudio({ s }: { s: Studio }) {
  const g = s.p.game || freshGame();
  const viewer = s.user.role === "viewer";
  // The tab lives in the store so Ctrl+K search can open any Game tab.
  const page = s.view("Game", "Dialogue");
  const panels = useLayout();
  const { layout, change: arrange } = panels;
  const { source, setSource } = s;
  useGameViewport();
  const key = s.view("Game:line", "");
  const select = (id: string) => s.setView("Game:line", id);
  const [origin, setOrigin] = useState("");
  const mode =
    s.view("Game:writing", "Conversation") === "Script"
      ? "Script"
      : "Conversation";
  const [pending, setPending] = useState("");
  const caret = useRef<{ id: string; start: number; end: number } | null>(null);
  const [session, setSession] = useState<PlaySession>();
  const [query, filter] = useState(""),
    [translationSearch, searchTranslations] = useState(""),
    [translationFilter, showTranslations] = useState("All"),
    [editingTranslation, focusTranslation] = useState(""),
    [lang, locale] = useState("fr"),
    [kind, category] = useState(""),
    [browsing, browse] = useState(false),
    [scope, setScope] = useState(""),
    // A start line picked in Flowchart or Play, and the conversation start
    // that was showing when it was picked.
    [pinned, pin] = useState<{ id: string; from: string }>();
  const csvPicker = useRef<HTMLInputElement>(null);
  const [incoming, setIncoming] = useState<{
    name: string;
    plan: TranslationPlan;
  }>();
  const [importError, setImportError] = useState("");
  const staleSource =
    !source.first || !g.lines.some((l) => l.id === source.first);
  function navigate(next: string) {
    if (next !== "Dialogue" && s.focus) s.setFocus(false);
    s.setView("Game", next);
    if (next === "Cutscenes" && staleSource)
      setSource({ ...source, first: current?.id || "" });
    document.querySelector(".game.scroll")?.scrollTo(0, 0);
  }
  // Search can open a tab without navigate(); give Cutscenes a source then too.
  const opened = useEffectEvent(() => {
    if (page === "Cutscenes" && staleSource && current)
      setSource((x) => ({ ...x, first: current.id }));
  });
  useEffect(() => opened(), [page]);
  const unfocus = useEffectEvent(() => {
    if ((page !== "Dialogue" || !g.lines.length) && s.focus) s.setFocus(false);
  });
  useEffect(() => unfocus(), [page, g.lines.length]);
  function clearFilters() {
    filter("");
    category("");
    setScope("");
  }
  const current = g.lines.find((l) => l.id === key) || g.lines[0];
  const issue =
    page === "Export" ? [...continuity(s.p), ...analyze(g).issues] : [];
  // Godot rejects the whole file when start names repeat.
  const blocking = page === "Export" ? entryIssues(g) : [];
  function edit(fn: (g: Game) => void) {
    s.update((p) => fn((p.game ??= freshGame())));
  }
  function patch(fields: Partial<Line>) {
    // A take can finish after its line was deleted.
    if (
      fields.audio &&
      !s.latest.current.game?.lines.some((l) => l.id === current.id)
    )
      return notify("The line was deleted, so its new take was not kept.", {
        tone: "error",
      });
    if (fields.audio?.startsWith("data:")) {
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
    setOrigin("");
    browse(false);
    if (page !== "Dialogue") arrange({ inspect: true });
    requestAnimationFrame(() => {
      if (!layout.inspect && page === "Dialogue") {
        const field = document.getElementById("turn-" + l.id);
        field?.scrollIntoView({ block: "center" });
      }
    });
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
  const anchor = g.lines.find((l) => l.id === origin);
  const startLine =
    anchor && turns(g, anchor.id).some((t) => t.id === current?.id)
      ? anchor
      : rootOf(current)!;
  function choose(l: Line) {
    if (!origin) setOrigin(startLine.id);
    select(l.id);
  }
  function inspect(l: Line, section?: string) {
    choose(l);
    setPending(section || "line");
    arrange({ inspect: true });
    browse(false);
  }
  useEffect(() => {
    if (page !== "Dialogue" || !layout.inspect || !pending) return;
    const target = document.querySelector<HTMLElement>(".orchard-inspector");
    const detail = target?.querySelector("details.rules");
    if (pending === "condition" && detail instanceof HTMLDetailsElement) {
      detail.open = true;
      detail.querySelector("summary")?.focus();
    } else if (pending === "condition") {
      target
        ?.querySelector<HTMLButtonElement>(
          ".choice-bar button[data-add-choice]",
        )
        ?.focus();
      notify("Add a choice first, then open its Conditions and effects.");
    } else {
      const field = document.getElementById("line-text");
      field?.focus({ preventScroll: true });
      if (field && target) {
        const heading = target.querySelector(".detail-heading");
        const area = field.getBoundingClientRect();
        if (
          area.top < (heading?.getBoundingClientRect().bottom ?? 0) + 10 ||
          area.bottom >
            Math.min(innerHeight - 70, target.getBoundingClientRect().bottom)
        )
          field.scrollIntoView({ block: "center", inline: "nearest" });
      }
    }
    setPending("");
  }, [pending, layout.inspect, page]);
  function closeDetails() {
    arrange({ inspect: false });
    requestAnimationFrame(() => {
      const pos = caret.current;
      const field = document.getElementById("turn-" + current?.id);
      if (field instanceof HTMLTextAreaElement) {
        field.focus({ preventScroll: true });
        if (pos && pos.id === current.id)
          field.setSelectionRange(pos.start, pos.end);
        if (
          field.getBoundingClientRect().bottom > innerHeight - 60 ||
          field.getBoundingClientRect().top < 80
        )
          field.scrollIntoView({ block: "center" });
      }
    });
  }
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
  // A variable or quest created during this visit takes its code key from
  // its title until the writer edits the key. Renaming later never changes
  // a key that game code may already use.
  const fresh = useRef(new Set<string>());
  function retitle(
    list: { id: string; key?: string }[],
    item: { id: string; key?: string; title: string },
    title: string,
    prefix: string,
  ) {
    item.title = title;
    if (!fresh.current.has(item.id)) return;
    const key = suggestKey(title, list, item.id, prefix);
    if (key) item.key = key;
    else delete item.key;
  }
  function setKey(item: { id: string; key?: string }, key?: string) {
    fresh.current.delete(item.id);
    if (key) item.key = key;
    else delete item.key;
  }
  function newVariable() {
    const key = id();
    fresh.current.add(key);
    edit((g) =>
      g.variables.push({
        id: key,
        title: "",
        kind: "Number",
        initial: 0,
        character: "",
      }),
    );
  }
  function newQuest() {
    const key = id();
    fresh.current.add(key);
    edit((g) =>
      g.quests.push({
        id: key,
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
  function reveal(id: string) {
    requestAnimationFrame(() => {
      const section = document.getElementById("record-" + id);
      section?.scrollIntoView({ block: "center" });
      section
        ?.querySelector<HTMLElement>("input,textarea,select")
        ?.focus({ preventScroll: true });
    });
  }
  function drill(next: string, id = "", language = "") {
    if (next === "Dialogue") {
      const l = g.lines.find((l) => l.id === id);
      if (l) {
        open(l);
        setPending("line");
        return;
      }
    }
    if (next === "Cutscenes")
      setSource((prev) => ({
        ...prev,
        mode: "Update storyboard",
        focusShot: id !== "" ? Number(id) : undefined,
      }));
    if (next === "Routes") s.setView("Routes:test", id);
    if (next === "Production") {
      s.setView("Production:focus", id);
      s.setView("Production:language", language);
    }
    if (next === "Localization") {
      if (language) locale(language);
      searchTranslations(id);
      showTranslations("All");
    }
    if (id && ["Quests", "State", "Schedules", "Localization"].includes(next))
      reveal(id);
    navigate(next);
  }
  const request = s.game;
  const handled = useRef<typeof request>(undefined);
  const answer = useEffectEvent(() => {
    if (request.quest && handled.current !== request) {
      handled.current = request;
      drill("Quests", request.quest);
      s.setGame({});
      return;
    }
    if (handled.current === request || (!request.line && !request.speaker))
      return;
    handled.current = request;
    const target = g.lines.find((l) => l.id === request.line);
    if (request.line === "new") {
      if (s.user.role !== "viewer") add();
    } else if (target) {
      open(target);
      arrange({ inspect: true });
    }
    if (request.speaker) {
      arrange({ collapsed: false, inspect: false });
      setScope("");
      category("");
      filter(request.speaker);
      browse(true);
    }
    s.setGame({});
  });
  useEffect(() => answer(), [request]);
  async function save(csv = false) {
    // Recordings travel as files in vo/ beside game.json, so a game with
    // recordings downloads as a ZIP.
    const voice = csv ? null : await withVoiceFiles(g, exportAudio);
    const json = voice
      ? JSON.stringify(
          {
            version: 1,
            project: s.p.title,
            revision: revisionOf(g),
            ...voice.game,
          },
          null,
          2,
        )
      : "";
    const zip = voice && Object.keys(voice.files).length > 0;
    if (voice?.unread.length)
      notify(
        "Left out of the export because the recording could not be read: " +
          listProblems(voice.unread, 3) +
          ". Try again before replacing files in your game.",
        { tone: "error", seconds: 20 },
      );
    if (voice?.unplayable.length)
      notify(
        "Convert these recordings to WAV. Godot cannot play them: " +
          listProblems(voice.unplayable, 3) +
          ".",
        { tone: "error", seconds: 20 },
      );
    const url = URL.createObjectURL(
      new Blob(
        [
          csv
            ? dialogueCsv(g)
            : zip
              ? new Uint8Array(
                  zipSync({ "game.json": strToU8(json), ...voice.files }),
                )
              : json,
        ],
        {
          type: csv
            ? "text/csv;charset=utf-8"
            : zip
              ? "application/zip"
              : "application/json",
        },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = csv ? "dialogue.csv" : zip ? "game-export.zip" : "game.json";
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
  const roots = conversations(g, parents);
  const groups = new Map<string, Map<string, Line[]>>();
  for (const l of visible) {
    if (!groups.has(l.scene)) groups.set(l.scene, new Map());
    const scene = groups.get(l.scene)!;
    const root = roots.get(l.id)!.id;
    if (!scene.has(root)) scene.set(root, []);
    scene.get(root)!.push(l);
  }
  const translations =
    page === "Localization"
      ? g.lines.flatMap((parent) =>
          [parent, ...parent.choices.filter((c) => !isAuto(c, parent))].map(
            (item) => ({ item, parent }),
          ),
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
    <div
      className="game game-workspace scroll"
      data-compact={layout.compact}
      style={panels.style}
    >
      <Sections
        name="Game"
        items={Object.keys(tools)}
        icons={tools}
        groups={{
          Dialogue: "Write",
          Flowchart: "Design",
          Routes: "Playtest",
          Readiness: "Deliver",
        }}
        value={page}
        select={navigate}
      />
      {page === "Readiness" && (
        <Readiness s={s} g={g} source={source} go={drill} />
      )}
      {page === "Scene overview" && <SceneOverview s={s} />}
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
        <div
          className="dialogues"
          data-nav={!layout.collapsed || !current}
          data-details={!!current && layout.inspect}
          onKeyDown={(e) => {
            if (
              e.key === "Escape" &&
              layout.inspect &&
              !e.defaultPrevented &&
              !document.querySelector('dialog[open],[role="menu"]')
            ) {
              e.preventDefault();
              e.stopPropagation();
              closeDetails();
            }
          }}
        >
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
                        {title(scene)}{" "}
                        <small>
                          (
                          {Array.from(lines.values()).reduce(
                            (n, rows) => n + rows.length,
                            0,
                          )}
                          )
                        </small>
                      </summary>
                      {Array.from(lines, ([id, rows]) => (
                        <div key={id} className="conversation-set">
                          {lines.size > 1 && (
                            <span className="line-start">
                              {roots.get(rows[0].id)?.entry ||
                                display(roots.get(rows[0].id)!)}
                            </span>
                          )}
                          {rows.map((l) => (
                            <button
                              key={l.id}
                              aria-description={
                                l.choices.length > 1
                                  ? "Branching line"
                                  : undefined
                              }
                              aria-pressed={current === l}
                              onClick={() => open(l)}
                            >
                              <span className="line-initial" aria-hidden="true">
                                {Array.from(
                                  l.speaker.trim(),
                                )[0]?.toUpperCase() || "N"}
                              </span>
                              <span>
                                <b>{l.speaker || "Narration"}</b>
                                <span>{l.text || "Empty line"}</span>
                              </span>
                              {l.choices.length > 1 && (
                                <GitBranch aria-hidden="true" />
                              )}
                            </button>
                          ))}
                        </div>
                      ))}
                    </details>
                  ))}
                </div>
              </>
            )}
          </div>
          {current ? (
            <>
              <PanelGrip side="left" panels={panels} />
              <section
                className="stack line-editor writing-pane"
                onBlurCapture={(e) => {
                  const el = e.target;
                  if (
                    el instanceof HTMLTextAreaElement &&
                    el.id.startsWith("turn-")
                  )
                    caret.current = {
                      id: el.id.slice(5),
                      start: el.selectionStart,
                      end: el.selectionEnd,
                    };
                }}
              >
                <div className="turn-trail">
                  <h2>
                    <Clapperboard />
                    {title(current.scene)}
                  </h2>
                  <LayoutControls
                    s={s}
                    panels={panels}
                    close={closeDetails}
                    inspect={() => inspect(current)}
                  />
                </div>
                <div className="writing-actions">
                  <div role="group" aria-label="Dialogue view">
                    {["Script", "Conversation", "Flowchart"].map((tab) => (
                      <button
                        key={tab}
                        aria-pressed={tab === mode}
                        onClick={() => {
                          if (tab === "Flowchart") navigate(tab);
                          else {
                            s.setView("Game:writing", tab);
                            if (layout.inspect) closeDetails();
                          }
                        }}
                      >
                        {tab}
                      </button>
                    ))}
                  </div>
                  <button
                    className="game-outline"
                    onClick={() => {
                      pin(undefined);
                      setSession(undefined);
                      navigate("Play");
                    }}
                  >
                    <Play />
                    Play from start
                  </button>
                  {session && g.lines.some((l) => l.id === session.first) && (
                    <button
                      className="game-outline"
                      onClick={() => {
                        pin({ from: startLine.id, id: session.first });
                        navigate("Play");
                      }}
                    >
                      Resume playtest
                    </button>
                  )}
                </div>
                <Conversation
                  g={g}
                  s={s}
                  edit={edit}
                  title={title}
                  root={startLine.id}
                  mode={mode}
                  active={current.id}
                  select={choose}
                  inspect={inspect}
                />
              </section>
              {layout.inspect && (
                <>
                  <PanelGrip side="right" panels={panels} />
                  <aside
                    className="line-editor orchard-inspector stack"
                    aria-label="Selected line details"
                    key={current.id}
                  >
                    <div className="detail-heading">
                      <h3>Line details</h3>
                      <button
                        aria-label="Close line details"
                        onClick={closeDetails}
                      >
                        <PanelRightClose />
                      </button>
                    </div>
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
                          Missing character. Choose a speaker to relink this
                          line.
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
                        next="line-text"
                      />
                      <label>
                        Interaction
                        <select
                          disabled={viewer}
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
                          disabled={viewer}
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
                        readOnly={viewer}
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
                          document
                            .querySelector(".game.scroll")
                            ?.scrollTo(0, 0);
                        }}
                      >
                        <Clapperboard />
                        Cutscenes
                      </button>
                    </div>
                    <div className="flow choice-bar">
                      <h3 className="grow">Player choices</h3>
                      {!viewer && !current.choices.length && (
                        <button className="primary" onClick={() => follow()}>
                          <Plus />
                          Add next line
                        </button>
                      )}
                      <button
                        data-add-choice=""
                        disabled={viewer}
                        onClick={() =>
                          patch({ choices: [...current.choices, choice()] })
                        }
                      >
                        <Plus />
                        Add choice
                      </button>
                      <button onClick={suggest} disabled={viewer}>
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
                      const auto = isAuto(c, current);
                      return (
                        <div key={c.id} className="choice">
                          {auto ? (
                            <strong>Handoff</strong>
                          ) : (
                            <label htmlFor={"detail-answer-" + c.id}>
                              Player response
                            </label>
                          )}
                          <div className="flow">
                            {auto ? (
                              <small className="grow">
                                Continues to the next line without a player
                                choice. The game shows its own Next control.
                              </small>
                            ) : (
                              <input
                                id={"detail-answer-" + c.id}
                                readOnly={viewer}
                                aria-label="Player response"
                                placeholder="Player response"
                                value={c.text}
                                onChange={(e) =>
                                  change({ text: e.target.value })
                                }
                              />
                            )}
                            <button
                              title="Remove choice"
                              disabled={viewer}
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
                          {current.choices.length === 1 && (
                            <label>
                              <input
                                type="checkbox"
                                disabled={viewer}
                                checked={auto}
                                onChange={(e) =>
                                  change({ auto: e.target.checked })
                                }
                              />
                              Continue without a player choice
                            </label>
                          )}
                          <div className="next-turn">
                            <label>
                              Next line
                              <select
                                value={c.target}
                                disabled={viewer}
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
                                disabled={viewer || !!c.target}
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
                                readOnly={viewer}
                                onChange={(e) =>
                                  change({ consequence: e.target.value })
                                }
                              />
                            </label>
                            <label>
                              Complete quest
                              <select
                                value={c.quest}
                                disabled={viewer}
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
                          <fieldset
                            className="detail-controls"
                            disabled={viewer}
                          >
                            <Logic g={g} data={c} change={change} />
                          </fieldset>
                        </div>
                      );
                    })}
                    <fieldset
                      className="line-options detail-controls"
                      disabled={viewer}
                    >
                      <Sequence
                        key={"sequence:" + current.id}
                        s={s}
                        g={g}
                        line={current}
                        patch={patch}
                      />
                      <Director
                        key={"d" + current.id}
                        g={g}
                        line={current}
                        patch={patch}
                      />
                      <Voice
                        key={"voice:" + current.id}
                        line={current}
                        patch={patch}
                      />
                    </fieldset>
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
                  </aside>
                </>
              )}
            </>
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
                const usages = variableUsages(g, v.id);
                return (
                  <section
                    key={v.id}
                    id={"record-" + v.id}
                    className="variable"
                  >
                    <div className="flow">
                      <input
                        aria-label="Variable name"
                        placeholder="Variable name"
                        value={v.title}
                        onChange={(e) =>
                          edit((g) =>
                            retitle(
                              g.variables,
                              g.variables[i],
                              e.target.value,
                              "var",
                            ),
                          )
                        }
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
                        aria-label="Remove variable"
                        title={
                          usages.length
                            ? "Used by " + usages.slice(0, 6).join("; ")
                            : "Remove variable"
                        }
                        disabled={!!usages.length}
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
                    <CodeKey
                      list={g.variables}
                      item={v}
                      label="Code key"
                      prefix="var"
                      save={(key) => edit((g) => setKey(g.variables[i], key))}
                    />
                    <small id={"kind-" + v.id}>
                      {variableKinds[v.kind] ?? ""}
                    </small>
                    {usages.length > 0 && (
                      <small>
                        Used by {usages.length}{" "}
                        {usages.length === 1 ? "rule" : "rules"}. Remove them to
                        delete this variable.
                      </small>
                    )}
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
                <Canvas
                  quests
                  edit={edit}
                  g={g}
                  readOnly={s.user.role === "viewer"}
                />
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
              <section key={q.id} id={"record-" + q.id}>
                <label>
                  Quest title
                  <input
                    value={q.title}
                    onChange={(e) =>
                      edit((g) =>
                        retitle(g.quests, g.quests[i], e.target.value, "quest"),
                      )
                    }
                  />
                </label>
                <CodeKey
                  list={g.quests}
                  item={q}
                  label="Quest code key"
                  prefix="quest"
                  save={(key) => edit((g) => setKey(g.quests[i], key))}
                />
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
                {viewer ? "Inspect start line" : "Edit start line"}
              </button>
              {page === "Flowchart" && (
                <button
                  className="game-outline"
                  onClick={() => {
                    navigate("Dialogue");
                    closeDetails();
                  }}
                >
                  <ArrowLeft /> Back to {mode}
                </button>
              )}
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
              <Simulation
                s={s}
                key={opening.id}
                first={opening.id}
                g={g}
                session={session}
                onSession={setSession}
                open={open}
              />
            ) : (
              <Canvas
                edit={edit}
                first={opening.id}
                g={g}
                open={open}
                current={current.id}
                path={session?.path}
                pathChoices={session?.choices}
                readOnly={s.user.role === "viewer"}
              />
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
            <button
              disabled={viewer || !g.lines.length}
              onClick={() => csvPicker.current?.click()}
            >
              <Upload />
              Import translations (CSV)
            </button>
            <input
              ref={csvPicker}
              hidden
              aria-label="Translated Dialogue CSV"
              type="file"
              accept=".csv,text/csv"
              onChange={async (e) => {
                const input = e.currentTarget,
                  file = input.files?.[0];
                input.value = "";
                if (!file) return;
                setImportError("");
                setIncoming(undefined);
                try {
                  if (file.size > 16 * 1024 * 1024)
                    throw Error("Choose a CSV file under 16 MiB.");
                  const plan = planTranslations(
                    s.latest.current.game || freshGame(),
                    await file.text(),
                  );
                  setIncoming({ name: file.name, plan });
                } catch (err) {
                  setImportError((err as Error).message);
                }
              }}
            />
          </div>
          {importError && (
            <p role="alert" className="rule-missing">
              {importError}
            </p>
          )}
          {incoming && (
            <TranslationImport
              name={incoming.name}
              plan={incoming.plan}
              readOnly={viewer}
              cancel={() => setIncoming(undefined)}
              apply={() => {
                const plan = incoming.plan;
                let applied = 0;
                s.undoable(
                  "Imported " +
                    plan.changes.length +
                    (plan.changes.length === 1
                      ? " translation"
                      : " translations"),
                  (p) => {
                    applied = applyTranslations((p.game ??= freshGame()), plan);
                  },
                );
                if (applied < plan.changes.length)
                  notify(
                    plan.changes.length -
                      applied +
                      " translations changed after the preview and were kept as they are.",
                  );
                setIncoming(undefined);
              }}
            />
          )}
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
            <section key={l.id} id={"record-" + l.id}>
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
            {blocking.length > 0 && (
              <div className="export-blocked" role="alert">
                <h3>Fix before exporting to Godot</h3>
                {blocking.map((x) => {
                  const target = g.lines.find((l) => l.id === x.line);
                  return (
                    <div className="flow" key={x.line}>
                      <p className="grow">{x.message}</p>
                      {target && (
                        <button onClick={() => open(target)}>
                          Open line
                          <ArrowRight />
                        </button>
                      )}
                    </div>
                  );
                })}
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
                  disabled={!g.lines.length || blocking.length > 0}
                  title={
                    blocking.length
                      ? "Fix the start names listed above first."
                      : undefined
                  }
                  onClick={() => save()}
                >
                  Game JSON
                </button>
              </div>
              <div>
                <h3>Localization</h3>
                <p>
                  Source lines and translations in a spreadsheet for your team.
                  Import the translated file under Localization.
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
            <SyncGame s={s} blocked={blocking.length > 0} />
          </section>
        </div>
      )}
    </div>
  );
}
