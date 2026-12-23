import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { mediaSrc } from "./media";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  GitBranch,
  Plus,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { choice, isAuto } from "../shared/game";
import { id, type Game, type Line } from "../shared/model";
import { reply } from "../shared/conversations";
import type { Studio } from "./store";
import { Speaker } from "./game/Speaker";
import { lineIn, useShape } from "./game/shape";
import { Virtual, type VirtualList } from "./Virtual";
import {
  authorOutline,
  isHandoff,
  nextCue,
  readingTime,
  recentVoices,
  speakerTint,
} from "./author";
import type { Edit } from "./game/edit";
import "./conversation.css";
import { language, plural, t } from "./i18n";

// People type the first word. The second is the kind of a cue, which is saved
// in English.
// i18n
const kinds = {
  choice: "Player response",
  camera: "Camera",
  wait: "Pause",
  condition: "Branch rules",
  emotion: "Emotion",
  action: "Action",
  music: "Music",
  sound: "Sound effect",
} as const;
type Command = keyof typeof kinds;
const commands = Object.entries(kinds) as [Command, (typeof kinds)[Command]][];
type Menu = {
  line: string;
  query: string;
  from: number;
  to: number;
  value: string;
  command?: Command;
};
/** Remembered per line, as a line on screen is never changed in place. */
const times = new WeakMap<Line, number>();
function timeOf(l: Line) {
  let time = times.get(l);
  if (time === undefined) times.set(l, (time = readingTime(l)));
  return time;
}
const turnField = (key: string) =>
  document.getElementById("turn-" + key) as HTMLTextAreaElement | null;

export function Conversation({
  g,
  root,
  s,
  edit,
  inspect,
  title,
  mode,
  active,
  select,
  list,
}: {
  g: Game;
  root: string;
  s: Studio;
  edit: Edit;
  inspect: (l: Line, section?: string) => void;
  title: (id: string) => string;
  mode: "Conversation" | "Script";
  active: string;
  select: (l: Line) => void;
  /** Brings a turn on screen, also one that is not drawn yet. */
  list: RefObject<VirtualList | null>;
}) {
  const [folded, fold] = useState(new Set<string>());
  const [menu, setMenu] = useState<Menu>();
  const menuRef = useRef<HTMLDivElement>(null);
  const viewer = s.user.role === "viewer";
  const script = mode === "Script";
  const shape = useShape(g);
  const outline = useMemo(
    () => authorOutline(shape.game, root, folded),
    [shape, root, folded],
  );
  const { numbers, incoming, visible } = outline;
  const rows = outline.rows.map((l) => lineIn(g, shape, l.id)!);
  const seconds = rows.reduce((sum, l) => sum + timeOf(l), 0);
  const activeHidden = numbers.has(active) && !visible.has(active);
  useEffect(() => {
    if (activeHidden) fold(new Set());
  }, [activeHidden]);
  useEffect(() => {
    setMenu(undefined);
    fold(new Set());
  }, [root, mode]);
  useEffect(() => {
    setMenu((open) => (open?.line === active ? open : undefined));
  }, [active, menu?.line]);
  useEffect(() => {
    if (!menu?.line) return;
    const dismiss = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(undefined);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [menu?.line]);

  const focusTurn = (key: string, speaker = false) =>
    list.current?.reveal(key, {
      block: "nearest",
      found: () => {
        const field = speaker
          ? document.getElementById("who-" + key)
          : turnField(key);
        field?.focus();
        field?.scrollIntoView({ block: "nearest" });
      },
    });
  function append(l: Line, branch?: string) {
    if (viewer) return;
    edit((game) => {
      const added = reply(game, l.id, branch);
      if (added) {
        select(added);
        focusTurn(added.id, !added.speaker);
      }
    });
  }

  return (
    <div className="conversation author" data-script={script}>
      <div className="author-summary">
        <small
          title={t(
            "Estimated reading time for all turns, including alternative paths",
          )}
        >
          {plural(
            rows.length,
            {
              one: "{n} turn · ~{minutes}m {seconds}s across all branches",
              other: "{n} turns · ~{minutes}m {seconds}s across all branches",
            },
            { minutes: Math.floor(seconds / 60), seconds: seconds % 60 },
          )}
        </small>
        {!!folded.size && (
          <button onClick={() => fold(new Set())}>{t("Expand all")}</button>
        )}
        {!viewer && (
          <details>
            <summary>{t("Shortcuts")}</summary>
            <small>
              {t(
                "Ctrl or ⌘ + Enter adds the next turn. Add Shift for a choice. Press / at a word boundary for directions and rules. Escape cancels.",
              )}
            </small>
          </details>
        )}
      </div>
      <Virtual
        ref={list}
        items={rows.filter((l) => visible.has(l.id))}
        itemKey={(l) => l.id}
        label={t("Turns")}
        estimate={150}
      >
        {(l) => {
          const n = numbers.get(l.id)!,
            i = n - 1,
            // A number that names a turn has no separators.
            turn = { n: String(n) };
          const current = active === l.id;
          const portrait =
            l.character &&
            s.p.entries.find((e) => e.id === l.character)?.portrait;
          const parents = incoming.get(l.id) ?? [];
          const panel = menu?.line === l.id ? menu : undefined;
          const asked = panel?.query.toLowerCase() || "";
          const options = commands.filter(
            ([name, label]) =>
              name.startsWith(asked) ||
              // The commands are English words. Others find them by their name.
              (language !== "en" && t(label).toLowerCase().startsWith(asked)),
          );
          const cueKind = commands.find(
            ([name]) => name === panel?.command,
          )?.[1];
          const cue = panel && cueKind && nextCue(l, cueKind, panel.value);
          const emotion = panel?.command === "emotion";
          const selected = () => {
            if (!current) select(l);
          };
          function change(fn: (x: Line) => void) {
            if (viewer) return;
            edit((game) => {
              const live = game.lines.find((x) => x.id === l.id);
              if (live) fn(live);
            });
          }
          function addAnswer() {
            const c = choice();
            change((x) => x.choices.push(c));
            requestAnimationFrame(() =>
              document.getElementById("answer-" + c.id)?.focus(),
            );
          }
          function launch(command?: Command) {
            selected();
            const field = turnField(l.id);
            setMenu({
              line: l.id,
              query: "",
              from: field?.selectionStart ?? l.text.length,
              to: field?.selectionEnd ?? l.text.length,
              command,
              value: command === "emotion" ? l.emotion || "" : "",
            });
          }
          function finish() {
            setMenu(undefined);
            requestAnimationFrame(() => {
              const field = turnField(l.id);
              field?.focus();
              if (panel) field?.setSelectionRange(panel.from, panel.to);
            });
          }
          function choose(cmd: Command) {
            if (!panel) return;
            if (cmd === "choice") {
              setMenu(undefined);
              addAnswer();
            } else if (cmd === "condition") {
              setMenu(undefined);
              inspect(l, "condition");
            } else {
              setMenu({
                ...panel,
                command: cmd,
                value: cmd === "emotion" ? l.emotion || "" : "",
              });
            }
          }
          function insert() {
            if (!panel) return;
            if (emotion) {
              change((x) => {
                x.emotion = panel.value.trim();
              });
            } else if (cue) {
              change((x) => (x.sequence ??= []).push({ ...cue, id: id() }));
            } else return;
            finish();
          }
          function follow(target: string) {
            if (folded.size && !visible.has(target)) fold(new Set());
            focusTurn(target);
          }
          return (
            <article
              className="author-turn"
              aria-label={t("Turn {n}", turn) + " · " + title(l.scene)}
              aria-current={current ? "true" : undefined}
              style={{ "--voice": speakerTint(l) } as CSSProperties}
              onFocusCapture={(event) => {
                // Selecting a turn reveals its actions. Wait for buttons to
                // activate so the layout cannot move between down and up.
                if (!event.target.closest("button")) selected();
              }}
            >
              {(!i || rows[i - 1].scene !== l.scene) && (
                <div className="author-scene">{title(l.scene)}</div>
              )}
              {parents.length > 1 && (
                <div className="author-join">
                  <GitBranch aria-hidden="true" /> {t("Joins")}
                  {parents.map((from) => (
                    <button key={from.id} onClick={() => follow(from.id)}>
                      {t("Turn {n}", { n: String(numbers.get(from.id)) })}
                    </button>
                  ))}
                </div>
              )}
              <div className="author-speaker">
                <small className="author-count">{n}</small>
                {portrait && (
                  <img alt="" src={mediaSrc(portrait)} width={30} height={30} />
                )}
                {viewer ? (
                  <b>{l.speaker || t("Narration")}</b>
                ) : (
                  <Speaker
                    s={s}
                    line={l}
                    id={"who-" + l.id}
                    label={t("Speaker {n}", turn)}
                    hideLabel
                    next={"turn-" + l.id}
                    tabToNext
                    patch={(fields) =>
                      change((x) => {
                        Object.assign(x, fields);
                        if (!x.character) delete x.character;
                      })
                    }
                  />
                )}
                {(l.emotion || (current && !viewer)) && (
                  <button
                    className="author-mood"
                    onClick={() => launch("emotion")}
                    disabled={viewer}
                    aria-label={t("Edit emotion for turn {n}", turn)}
                  >
                    {l.emotion ? "(" + l.emotion + ")" : t("+ Emotion")}
                  </button>
                )}
                <small className="author-time">
                  ~{t("{n}s", { n: readingTime(l) })}
                </small>
                <button
                  aria-label={t("Inspect turn {n}", turn)}
                  title={t("Edit the speaker, choices, triggers and timing")}
                  onClick={() => inspect(l)}
                >
                  <SlidersHorizontal aria-hidden="true" /> {t("Inspect")}
                </button>
              </div>
              {!viewer && current && !l.speaker && i > 0 && (
                <div className="author-voices">
                  {recentVoices(rows, i).map((prior) => (
                    <button
                      key={prior.id}
                      onClick={() => {
                        change((x) => {
                          x.speaker = prior.speaker;
                          x.character = prior.character;
                        });
                        focusTurn(l.id);
                      }}
                    >
                      {prior.speaker}
                    </button>
                  ))}
                </div>
              )}
              {l.direction && <div className="author-note">{l.direction}</div>}
              {l.sequence?.map((item) => (
                <div className="author-note" key={item.id}>
                  <span>
                    {t("{n}s", { n: item.at })} · {t(item.kind)}
                  </span>{" "}
                  {item.kind === "Pause"
                    ? t("{n}s", { n: item.value })
                    : item.value}
                </div>
              ))}
              <textarea
                readOnly={viewer}
                rows={Math.min(
                  10,
                  Math.max(
                    1,
                    l.text.split("\n").length,
                    Math.ceil(l.text.length / 64),
                  ),
                )}
                id={"turn-" + l.id}
                data-size-key={"turn:" + l.id}
                aria-label={t("Turn {n}", turn)}
                placeholder={
                  viewer
                    ? t("No dialogue")
                    : t("Write dialogue or type / for directions…")
                }
                value={l.text}
                onKeyDown={(e) => {
                  if (viewer || e.nativeEvent.isComposing || e.altKey) return;
                  const field = e.currentTarget;
                  const ctrl = e.ctrlKey || e.metaKey;
                  if (
                    e.key === "/" &&
                    (ctrl ||
                      (field.selectionStart === field.selectionEnd &&
                        (!field.selectionStart ||
                          /\s/.test(l.text[field.selectionStart - 1]))))
                  ) {
                    e.preventDefault();
                    launch();
                  } else if (ctrl && e.key === "Enter") {
                    e.preventDefault();
                    if (e.shiftKey) addAnswer();
                    else if (!l.choices.length) append(l);
                    else if (
                      l.choices.length === 1 &&
                      numbers.has(l.choices[0].target)
                    )
                      follow(l.choices[0].target);
                    else
                      document
                        .getElementById("answer-" + l.choices[0].id)
                        ?.focus();
                  }
                }}
                onChange={(e) =>
                  change((x) => {
                    x.text = e.target.value;
                  })
                }
              />
              {panel && !viewer && (
                <div
                  className="author-menu"
                  ref={menuRef}
                  role="group"
                  aria-label={t("Turn commands")}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      finish();
                    }
                  }}
                >
                  <div className="author-command">
                    <label>
                      {panel.command === "wait"
                        ? t("Wait in seconds")
                        : t(cueKind ?? "Insert")}
                      <input
                        key={panel.command || "query"}
                        autoFocus
                        value={panel.command ? panel.value : panel.query}
                        placeholder={
                          panel.command
                            ? t("Enter a value")
                            : t("/choice, /camera, /wait, /condition…")
                        }
                        onChange={(e) =>
                          setMenu(
                            panel.command
                              ? { ...panel, value: e.target.value }
                              : {
                                  ...panel,
                                  query: e.target.value.replace(/^\//, ""),
                                },
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.key !== "Enter")
                            return;
                          e.preventDefault();
                          if (panel.command) insert();
                          else if (options.length) choose(options[0][0]);
                        }}
                      />
                    </label>
                    {panel.command && (
                      <button
                        className="game-outline"
                        onClick={insert}
                        disabled={!emotion && !cue}
                      >
                        {emotion ? t("Save emotion") : t("Add cue")}
                      </button>
                    )}
                    <button aria-label={t("Cancel command")} onClick={finish}>
                      <X />
                    </button>
                  </div>
                  {panel.command && !emotion && panel.value.trim() && !cue && (
                    <small role="alert">
                      {t(
                        "Use a positive pause and keep the cue within 599 seconds.",
                      )}
                    </small>
                  )}
                  {!panel.command && (
                    <div className="author-actions">
                      {options.map(([cmd, label]) => (
                        <button
                          key={cmd}
                          title={t(label)}
                          onClick={() => choose(cmd)}
                        >
                          /{cmd}
                          {language !== "en" && <small>{t(label)}</small>}
                        </button>
                      ))}
                      <button
                        onClick={() => {
                          change((x) => {
                            x.text =
                              x.text.slice(0, panel.from) +
                              "/" +
                              panel.query +
                              x.text.slice(panel.from);
                          });
                          setMenu(undefined);
                          requestAnimationFrame(() => {
                            const field = turnField(l.id);
                            const point = panel.from + 1 + panel.query.length;
                            field?.focus();
                            field?.setSelectionRange(point, point);
                          });
                        }}
                      >
                        {t("Insert literal {text}", {
                          text: "/" + panel.query,
                        })}
                      </button>
                    </div>
                  )}
                </div>
              )}
              {l.choices.map((c, j) => {
                const to = numbers.get(c.target);
                const compact = isHandoff(l, c) && to;
                const closed = folded.has(c.id);
                return (
                  <div
                    key={c.id}
                    className={compact ? "author-link" : "author-answer"}
                  >
                    {compact ? (
                      <CornerDownRight aria-hidden="true" />
                    ) : (
                      <input
                        id={"answer-" + c.id}
                        aria-label={t("Turn {n} answer {answer}", {
                          ...turn,
                          answer: String(j + 1),
                        })}
                        readOnly={viewer}
                        value={c.text}
                        placeholder={
                          isAuto(c, l)
                            ? t("Continues automatically")
                            : t("Player response")
                        }
                        onChange={(e) =>
                          change((x) => {
                            const edge = x.choices.find((y) => y.id === c.id);
                            if (!edge) return;
                            // A label turns a handoff into a player choice.
                            if (isAuto(edge, x)) edge.auto = false;
                            edge.text = e.target.value;
                          })
                        }
                      />
                    )}
                    {c.target ? (
                      to ? (
                        <>
                          <button
                            title={
                              rows[to - 1].speaker + " · " + rows[to - 1].text
                            }
                            onClick={() => follow(c.target)}
                          >
                            <ArrowRight aria-hidden="true" />{" "}
                            {to <= n
                              ? t("Return to turn {n}", { n: String(to) })
                              : t("Turn {n}", { n: String(to) })}
                          </button>
                          {!compact && to > n && (
                            <button
                              aria-expanded={!closed}
                              aria-label={
                                closed
                                  ? t("Expand branch to turn {n}", {
                                      n: String(to),
                                    })
                                  : t("Collapse branch to turn {n}", {
                                      n: String(to),
                                    })
                              }
                              onClick={() => {
                                selected();
                                fold((prev) => {
                                  const next = new Set(prev);
                                  if (closed) next.delete(c.id);
                                  else next.add(c.id);
                                  return next;
                                });
                              }}
                            >
                              {closed ? <ChevronRight /> : <ChevronDown />}
                            </button>
                          )}
                        </>
                      ) : (
                        <button
                          className="author-error"
                          onClick={() => inspect(l)}
                        >
                          {t("Missing turn")}
                        </button>
                      )
                    ) : !viewer ? (
                      <button
                        aria-label={t("Reply to {place}", {
                          place: n + "." + (j + 1),
                        })}
                        onClick={() => append(l, c.id)}
                      >
                        <Plus /> {t("Reply")}
                      </button>
                    ) : (
                      <small>{t("End")}</small>
                    )}
                  </div>
                );
              })}
              {!viewer && (current || !l.choices.length) && (
                <div className="author-actions">
                  {!l.choices.length && (
                    <button className="game-outline" onClick={() => append(l)}>
                      <Plus /> {t("Next turn")}
                    </button>
                  )}
                  <button
                    onClick={addAnswer}
                    aria-label={t("Add answer to turn {n}", turn)}
                  >
                    <GitBranch /> {t("Add answer")}
                  </button>
                  <button
                    onClick={() => launch()}
                    aria-label={t("Commands for turn {n}", turn)}
                  >
                    {t("/ Commands")}
                  </button>
                </div>
              )}
            </article>
          );
        }}
      </Virtual>
    </div>
  );
}
