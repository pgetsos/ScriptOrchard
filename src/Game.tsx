import { Canvas } from "./game/Canvas";
import { Conversation } from "./Conversation";
import "./game.css";
import "./workbench.css";
import { Simulation, type PlaySession } from "./Playtest";
import { SceneOverview } from "./SceneOverview";
import { Readiness } from "./Readiness";
import { Cutscenes, sceneName } from "./Cutscenes";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  Clapperboard,
  Flag,
  Languages,
  ListChecks,
  Map as MapIcon,
  MessagesSquare,
  Mic,
  Play,
  Plus,
  Route,
  SlidersHorizontal,
  Upload,
  Waypoints,
} from "lucide-react";
import type { Choice, Game, Line } from "../shared/model";
import { reply, turns } from "../shared/conversations";
import { freshGame, line, parseBranches } from "../shared/game";
import { gameContext } from "../shared/graph";
import { saveTake } from "../shared/production";
import { Atlas, Audit } from "./Director";
import { Schedule } from "./Events";
import {
  useLayout,
  PanelGrip,
  LayoutControls,
  useGameViewport,
} from "./GameLayout";
import { Production } from "./Production";
import { offers } from "./pages";
import { Sections } from "./Sections";
import type { Studio } from "./store";
import { notify } from "./ui";
import { useCodeKeys } from "./game/CodeKey";
import { Export } from "./game/Export";
import { LineDetails } from "./game/LineDetails";
import { LineIndex } from "./game/LineIndex";
import { Localization, useTranslationView } from "./game/Localization";
import { Quests } from "./game/Quests";
import { State } from "./game/State";
import { display, lineWords } from "./game/labels";
import type { Edit } from "./game/edit";
import type { VirtualList } from "./Virtual";
import { Picker } from "./Picker";
import { lineIn, rootOf, useShape } from "./game/shape";
import { t } from "./i18n";
/** The first page of each group gives it a name. */
// i18n
const activities = {
  Dialogue: "Write",
  Flowchart: "Design",
  Routes: "Playtest",
  Readiness: "Deliver",
};
/** Ways to see a conversation. The names are kept as choices of the view. */
// i18n
const dialogueViews = ["Script", "Conversation", "Flowchart"];
/** A chat with the assistant is a conversation too, with a word of its own. */
const viewName = (view: string) =>
  view === "Conversation" ? t("Conversation", {}, "dialogue") : t(view);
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
  const turnList = useRef<VirtualList>(null);
  const caret = useRef<{ id: string; start: number; end: number } | null>(null);
  const [session, setSession] = useState<PlaySession>();
  const [query, filter] = useState(""),
    [kind, category] = useState(""),
    [browsing, browse] = useState(false),
    [scope, setScope] = useState(""),
    // A start line picked in Flowchart or Play, and the conversation start
    // that was showing when it was picked.
    [pinned, pin] = useState<{ id: string; from: string }>();
  const translation = useTranslationView();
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
  const edit: Edit = (fn, undo) => {
    const change = (p: { game?: Game }) => fn((p.game ??= freshGame()));
    if (undo) s.undoable(undo, change);
    else s.update(change);
  };
  function patch(fields: Partial<Line>, undo?: string) {
    // A take can finish after its line was deleted.
    if (
      fields.audio &&
      !s.latest.current.game?.lines.some((l) => l.id === current.id)
    )
      return notify(t("The line was deleted, so its new take was not kept."), {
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
          t(
            "This recording would leave too little room for edits in the 32 MiB project. Use a smaller file or remove other takes.",
          ),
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
    }, undo);
  }
  function open(l: Line) {
    select(l.id);
    setOrigin("");
    browse(false);
    if (page !== "Dialogue") arrange({ inspect: true });
    if (!layout.inspect && page === "Dialogue") turnList.current?.reveal(l.id);
    navigate("Dialogue");
    if (!matches(l)) clearFilters();
  }
  const shape = useShape(g);
  const lineOf = (id: string) => lineIn(g, shape, id);
  const previous = (shape.parents.get(current?.id) ?? []).map((id) =>
    lineOf(id)!,
  );
  const fromOrigin = useMemo(
    () =>
      new Set(
        origin && shape.places.has(origin)
          ? turns(shape.game, origin).map((l) => l.id)
          : [],
      ),
    [shape, origin],
  );
  const startLine = lineOf(
    current && fromOrigin.has(current.id)
      ? origin
      : rootOf(shape, current?.id ?? ""),
  )!;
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
      notify(t("Add a choice first, then open its Conditions and effects."));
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
    if (!current) return;
    turnList.current?.reveal(current.id, {
      block: "nearest",
      found: () => {
        const pos = caret.current;
        const field = document.getElementById("turn-" + current.id);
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
      },
    });
  }
  // Flowchart and Play start where the conversation starts. A line picked in
  // "Start at" stays until a line from another conversation is selected.
  const pinnedLine = pinned && g.lines.find((l) => l.id === pinned.id);
  const opening =
    pinnedLine &&
    (pinned?.from === startLine?.id ||
      rootOf(shape, pinnedLine.id) === startLine?.id)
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
  const keys = useCodeKeys(edit);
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
      if (language) translation.locale(language);
      translation.searchTranslations(id);
      translation.showTranslations("All");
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
  function suggest() {
    const l = current,
      snapshot = gameContext(g);
    const instruction =
      "Propose three different player choices as a JSON array only. Each object has text and consequence strings, target (one existing dialogue ID or empty string to end), variable (one existing variable ID or empty string), delta (numeric change, 0 without variable). Respect the current conditions, quest logic, relationships and tone. Do not invent IDs.\nCurrent line " +
      l.id +
      "\nGame data " +
      snapshot;
    s.compose({
      // not translated: the name of a prompt, which the composer translates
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
  const term = query.trim().toLowerCase();
  const names = new Map(s.rows.map((r) => [r.scene.id, sceneName(r)]));
  const title = (id: string) =>
    id ? names.get(id) || t("Missing scene") : t("Any scene");
  function matches(l: Line) {
    return (
      (!scope || scope === l.scene) &&
      (!kind || kind === l.kind) &&
      (!term ||
        [l.speaker, l.text, l.entry, l.id, title(l.scene)]
          .join(" ")
          .toLowerCase()
          .includes(term))
    );
  }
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
        groups={activities}
        value={page}
        select={navigate}
        has={(tab) => offers(s, "Game", tab)}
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
          <LineIndex
            s={s}
            g={g}
            shape={shape}
            current={current}
            filters={{
              query,
              filter,
              scope,
              setScope,
              kind,
              category,
              matches,
              clear: clearFilters,
            }}
            title={title}
            browsing={browsing}
            browse={browse}
            open={open}
            add={add}
          />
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
                  <div role="group" aria-label={t("Dialogue view")}>
                    {dialogueViews.map((tab) => (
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
                        {viewName(tab)}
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
                    {t("Play from start")}
                  </button>
                  {session && g.lines.some((l) => l.id === session.first) && (
                    <button
                      className="game-outline"
                      onClick={() => {
                        pin({ from: startLine.id, id: session.first });
                        navigate("Play");
                      }}
                    >
                      {t("Resume playtest")}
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
                  list={turnList}
                />
              </section>
              {layout.inspect && (
                <>
                  <PanelGrip side="right" panels={panels} />
                  <LineDetails
                    key={current.id}
                    s={s}
                    g={g}
                    line={current}
                    startLine={startLine}
                    previous={previous}
                    names={names}
                    patch={patch}
                    select={select}
                    open={open}
                    follow={follow}
                    suggest={suggest}
                    closeDetails={closeDetails}
                  />
                </>
              )}
            </>
          ) : (
            <section className="line-empty">
              <MessagesSquare />
              <h2>{t("Start a conversation", {}, "dialogue")}</h2>
              <p>
                {t(
                  "Choose New dialogue to write a line in {scene}. Use Add next line for a reply or Add choice for a decision.",
                  { scene: title(s.row.scene.id) },
                )}
              </p>
              <button
                className="game-outline"
                onClick={() => navigate("Cutscenes")}
              >
                <Clapperboard />
                {t("Open Cutscenes")}
              </button>
            </section>
          )}
        </div>
      )}
      {page === "State" && <State s={s} g={g} edit={edit} keys={keys} />}
      {page === "Quests" && <Quests s={s} g={g} edit={edit} keys={keys} />}
      {["Flowchart", "Play"].includes(page) &&
        (!current ? (
          <section className="line-empty">
            <MessagesSquare />
            <h2>
              {page === "Play"
                ? t("Play a conversation")
                : t("Map a conversation")}
            </h2>
            <p>{t("Write a line and connect a reply to get started.")}</p>
            <button
              className="primary"
              onClick={add}
              disabled={s.user.role === "viewer"}
            >
              <Plus />
              {t("New dialogue")}
            </button>
          </section>
        ) : (
          <>
            <div className="game-start flow">
              <label>
                {t("Start at")}
                <Picker
                  label={t("Start at")}
                  value={opening.id}
                  items={g.lines}
                  itemKey={(l) => l.id}
                  text={(l) =>
                    (l === startLine ? t("Conversation start") + " · " : "") +
                    display(l)
                  }
                  words={lineWords}
                  onChange={(id) => pin({ id, from: startLine.id })}
                />
              </label>
              <button className="game-outline" onClick={() => open(opening)}>
                <MessagesSquare />
                {viewer ? t("Inspect start line") : t("Edit start line")}
              </button>
              {page === "Flowchart" && (
                <button
                  className="game-outline"
                  onClick={() => {
                    navigate("Dialogue");
                    closeDetails();
                  }}
                >
                  <ArrowLeft /> {t("Back to {name}", { name: viewName(mode) })}
                </button>
              )}
              {page === "Flowchart" ? (
                <button
                  className="game-outline"
                  onClick={() => navigate("Play")}
                >
                  <Play />
                  {t("Play from here")}
                </button>
              ) : (
                <button
                  className="game-outline"
                  onClick={() => navigate("Flowchart")}
                >
                  <Waypoints />
                  {t("Show flowchart")}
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
        <Localization
          s={s}
          g={g}
          view={translation}
          title={title}
          edit={edit}
          open={open}
          add={add}
        />
      )}
      {page === "Export" && (
        <Export s={s} g={g} open={open} add={add} navigate={navigate} />
      )}
    </div>
  );
}
