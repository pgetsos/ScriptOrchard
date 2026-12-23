import { NarrativeTests } from "./NarrativeTests";
import { exportAudio, uploadMedia } from "./media";
import {
  canRetry,
  discardTake,
  retryTake,
  startTake,
  stopTake,
  taking,
} from "./recorder";
import { sceneLabel, ask } from "./ui";
import { line, choice } from "../shared/game";
import {
  useState,
  useRef,
  useEffect,
  useEffectEvent,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { Line, Game } from "../shared/model";
import { api, type Studio } from "./store";
import { simulate } from "../shared/simulate";
import { startLines } from "../shared/story";
import { Virtual } from "./Virtual";
import { Square, Mic, Volume2 } from "lucide-react";
import { listProblems, type VoiceProblem } from "../shared/voice";
import type { Edit } from "./game/edit";
import { plural, T, t } from "./i18n";
/**
 * The name game code uses to start a conversation, e.g. "Tavern door".
 * Spaces inside the name are kept; surrounding spaces go when leaving the
 * field. Godot rejects a game whose start names repeat.
 */
function StartName({
  g,
  line,
  patch,
}: {
  g: Game;
  line: Line;
  patch: (f: Partial<Line>) => void;
}) {
  const value = line.entry || "";
  const name = value.trim();
  const other =
    name && g.lines.find((l) => l.id !== line.id && l.entry?.trim() === name);
  const problem = other
    ? t(
        "Another line already uses this start name ({line}). Godot rejects repeated start names.",
        {
          line:
            (other.speaker || t("Narration")) +
            " · " +
            (other.text.slice(0, 40) || other.id),
        },
      )
    : "";
  const help = "entry-error-" + line.id;
  return (
    <>
      <label>
        {t("Start name")}
        <input
          placeholder={t("Optional, e.g. Tavern")}
          value={value}
          aria-invalid={!!problem || undefined}
          aria-describedby={problem ? help : undefined}
          onChange={(e) => patch({ entry: e.target.value })}
          onBlur={(e) => {
            const trimmed = e.target.value.trim();
            if (trimmed !== e.target.value) patch({ entry: trimmed });
          }}
        />
      </label>
      {problem && (
        <small id={help} role="alert" className="rule-missing">
          {problem}
        </small>
      )}
    </>
  );
}
export function Director({
  g,
  line,
  patch,
}: {
  g: Game;
  line: Line;
  patch: (f: Partial<Line>, undo?: string) => void;
}) {
  const [error, fail] = useState("");
  const take = useSyncExternalStore(taking.subscribe, taking.get);
  const here = take?.line === line.id;
  const record = here && take.phase === "recording";
  const live = useRef(true);
  // Leaving the line ends its recording. The take is still stored on it.
  const leave = useEffectEvent(() => {
    if (taking.get()?.line === line.id) stopTake();
  });
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      leave();
      window.speechSynthesis?.cancel();
    };
  }, []);
  async function capture() {
    if (record) return stopTake();
    fail("");
    try {
      await startTake(
        line.id,
        (line.speaker || t("Narration")) +
          " · “" +
          (line.text.slice(0, 40) || t("Empty line")) +
          "”",
        (audio) =>
          patch(
            { audio, recording: "Recorded" },
            line.audio ? t("Take replaced") : undefined,
          ),
        () => live.current,
      );
    } catch {
      fail(
        window.orchard
          ? t("Allow microphone access or attach a file.")
          : t(
              "Use HTTPS or the Desktop Bridge workspace and allow microphone access. You can also attach a file.",
            ),
      );
    }
  }
  return (
    <details>
      <summary>{t("Direction and entry point")}</summary>
      <StartName g={g} line={line} patch={patch} />
      <label>
        {t("Camera or stage cue")}
        <input
          value={line.cue || ""}
          onChange={(e) => patch({ cue: e.target.value })}
        />
      </label>
      <label>
        {t("Animation trigger")}
        <input
          value={line.animation || ""}
          onChange={(e) => patch({ animation: e.target.value })}
        />
      </label>
      <div className="flow">
        <button
          disabled={!!take && !record}
          onClick={async () => {
            if (
              record ||
              !line.audio ||
              (await ask({
                title: t("Replace this take?"),
                body: t(
                  "The current recording for this line will be replaced.",
                ),
                confirm: t("Replace take"),
                danger: true,
              }))
            )
              void capture();
          }}
        >
          {record ? (
            <>
              <Square />
              {t("Stop recording")}
            </>
          ) : (
            <>
              <Mic />
              {t("Record take")}
            </>
          )}
        </button>
        <button
          disabled={!line.text || !window.speechSynthesis}
          onClick={() => {
            speechSynthesis.cancel();
            const v = speechSynthesis.getVoices().find((v) => v.localService);
            if (!v) return fail(t("No local system voice is installed."));
            const u = new SpeechSynthesisUtterance(line.text);
            u.voice = v;
            speechSynthesis.speak(u);
          }}
        >
          <Volume2 />
          {t("Read aloud")}
        </button>
      </div>
      {take?.phase === "storing" && (
        <small role="status">
          {here
            ? t("Storing the take…")
            : t("Storing the take for {name}…", { name: take.label })}
        </small>
      )}
      {take?.phase === "failed" && (
        <div className="flow">
          <small role="alert" className="grow">
            {here ? "" : take.label + " · "}
            {take.error && t(take.error)}
          </small>
          {canRetry() && <button onClick={retryTake}>{t("Try again")}</button>}
          <button onClick={discardTake}>
            {canRetry() ? t("Discard take") : t("Dismiss")}
          </button>
        </div>
      )}
      {error && <small role="alert">{error}</small>}
    </details>
  );
}
type Props = { s: Studio; g: Game; open: (l: Line) => void };
function Results<T>({
  title,
  items,
  children,
}: {
  title: string;
  items: T[];
  children: (item: T) => ReactNode;
}) {
  const rows = items.map((item, i) => ({ key: String(i), item }));
  if (!rows.length) return null;
  return (
    <>
      <h3>
        {title} · {rows.length}
      </h3>
      <Virtual
        items={rows}
        itemKey={(x) => x.key}
        label={title}
        estimate={40}
        gap={8}
      >
        {(x) => children(x.item)}
      </Virtual>
    </>
  );
}
export function Audit({ g, s, open }: Props) {
  const [last, set] = useState<{
    g: Game;
    data: ReturnType<typeof simulate>;
  }>();
  const report = last?.g === g ? last.data : undefined;
  const starts = g.lines.filter((l) => l.entry?.trim());
  const others = startLines(g).filter((l) => !starts.includes(l)).length;
  const find = (id: string) => g.lines.find((l) => l.id === id)!;
  const missing = (certain: boolean) => (
    <Results
      title={certain ? t("Unreachable") : t("Not decided")}
      items={report!.missing.filter((x) => x.certain === certain)}
    >
      {(x) => <button onClick={() => open(find(x.id))}>{x.label}</button>}
    </Results>
  );
  const unsure = report?.starts.filter((x) => !x.settled) || [];
  let places = starts.length
    ? starts
        .slice(0, 12)
        .map((l) => l.entry)
        .join(", ")
    : t("the first line");
  if (starts.length > 12)
    places +=
      ", " +
      plural(starts.length - 12, {
        one: "{n} more named start",
        other: "{n} more named starts",
      });
  if (others)
    places = plural(
      others,
      {
        one: "{places} and {n} line started by an event or a schedule",
        other: "{places} and {n} lines started by an event or a schedule",
      },
      { places },
    );
  return (
    <section className="stack">
      <NarrativeTests g={g} s={s} open={open} />
      <h2>{t("Route explorer")}</h2>
      <p>
        {t(
          "Starts from {places}. A conversation can begin as soon as its requirements hold, with what the earlier ones left behind.",
          { places },
        )}
      </p>
      <button
        disabled={!g.lines.length}
        className="primary"
        onClick={() => set({ g, data: simulate(g, undefined, undefined, t) })}
      >
        {t("Simulate routes")}
      </button>
      {report && (
        <>
          <strong>
            {[
              plural(report.states, {
                one: "{n} state",
                other: "{n} states",
              }),
              plural(report.endings.length, {
                one: "{n} ending",
                other: "{n} endings",
              }),
              plural(report.dead, {
                one: "{n} trapped state",
                other: "{n} trapped states",
              }),
            ].join(" · ")}
          </strong>
          {report.repeated > 0 && (
            <p>
              {plural(report.repeated, {
                one: "{n} more trapped state when a conversation is played again. If your game never repeats it, give its first line a requirement that says so.",
                other:
                  "{n} more trapped states when a conversation is played again. If your game never repeats it, give its first line a requirement that says so.",
              })}
            </p>
          )}

          {report.truncated && (
            <p role="alert">
              {t("This story has too many combinations to try them all.")}{" "}
              {unsure.length > 0 &&
                plural(
                  unsure.length,
                  {
                    one: "Traps may remain in the conversation that starts with “{text}”.",
                    other:
                      "Traps may remain in {n} conversations, such as the one that starts with “{text}”.",
                  },
                  {
                    text: (find(unsure[0].id).text || t("Untitled line")).slice(
                      0,
                      60,
                    ),
                  },
                )}
            </p>
          )}
          {report.outside.length > 0 && (
            <p>
              {t(
                "No choice changes {names}, so the search keeps the initial value. If your game code sets it, more routes are open.",
                {
                  names:
                    report.outside.length > 20
                      ? t("{names} and others", {
                          names: report.outside.slice(0, 20).join(", "),
                        })
                      : report.outside.join(", "),
                },
              )}
            </p>
          )}
          {report.locks.map((x, i) => (
            <div key={i}>
              <button onClick={() => open(find(x.at))}>
                {x.kind}
                {x.again && " · " + t("when played again")}
              </button>
              <p>{x.path}</p>
              <small>
                {g.variables
                  .map((v) => v.title + " " + x.values[v.id])
                  .join(" · ")}
              </small>
            </div>
          ))}
          {missing(true)}
          {missing(false)}
          {report.quests.map((q, i) => (
            <p key={i}>
              {t("Quest")} · {q}
            </p>
          ))}
          <Results
            title={t("Shortest route to each ending")}
            items={report.endings}
          >
            {(x) => <p>{x}</p>}
          </Results>
        </>
      )}
    </section>
  );
}
export function Atlas({ s, g, open, edit }: Props & { edit: Edit }) {
  const viewer = s.user.role === "viewer";
  const [focus, set] = useState(""),
    [source, link] = useState(""),
    [quest, reward] = useState("");
  const scenes = new Map(s.rows.map((r) => [r.scene.id, r]));
  const lines = new Map(g.lines.map((l) => [l.id, l]));
  const quests = new Map(g.quests.map((q) => [q.id, q]));
  const targets = new Set(lines.get(focus)?.choices.map((c) => c.target));
  const linesIn = new Map<string, Line[]>();
  for (const l of g.lines) {
    const id = scenes.has(l.scene) ? l.scene : "";
    if (!linesIn.has(id)) linesIn.set(id, []);
    linesIn.get(id)!.push(l);
  }
  const groups = [
    ...s.rows.map((r) => ({
      id: r.scene.id,
      name: sceneLabel(r),
      chapter: r.chapter.title || t("Chapter {n}", { n: String(r.n) }),
    })),
    { id: "", name: t("Unlinked"), chapter: "" },
  ];
  return (
    <div className="stack">
      <div className="flow">
        <h2>{t("Story map")}</h2>
        {source && (
          <>
            <span>{t("Choose a destination")}</span>
            <select
              aria-label={t("Complete quest on arrival")}
              value={quest}
              onChange={(e) => reward(e.target.value)}
            >
              <option value="">{t("No quest")}</option>
              {g.quests.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.title}
                </option>
              ))}
            </select>
            <button onClick={() => link("")}>{t("Cancel link")}</button>
          </>
        )}
        <button onClick={() => set("")}>{t("All chapters")}</button>
      </div>
      {groups.map((group) => {
        const here = linesIn.get(group.id) ?? [];
        if (!group.id && !here.length) return null;
        if (
          focus &&
          !here.some(
            (l) =>
              l.id === focus ||
              targets.has(l.id) ||
              l.choices.some((c) => c.target === focus),
          )
        )
          return null;
        return (
          <section key={group.id} className="atlas">
            <div>
              <small>{group.chapter}</small>
              <button disabled={!group.id} onClick={() => s.go(group.id)}>
                {group.name}
              </button>
              {group.id &&
                !viewer &&
                ["Dialogue", "Event"].map((kind) => (
                  <button
                    key={kind}
                    onClick={() => {
                      const l = { ...line(group.id), kind };
                      edit((g) => g.lines.push(l));
                      open(l);
                    }}
                  >
                    + {t(kind)}
                  </button>
                ))}
              {(viewer ? [] : (s.p.events ?? []))
                .filter((event) => group.id && event.scene === group.id)
                .map((event) => (
                  <button
                    key={event.id}
                    title={t("Add event trigger here")}
                    onClick={() => {
                      const l = {
                        ...line(group.id),
                        kind: "Event",
                        trigger: event.title,
                        text: event.body,
                      };
                      edit((g) => g.lines.push(l));
                      open(l);
                    }}
                  >
                    ◇ {event.title}
                  </button>
                ))}
            </div>
            <Virtual
              items={here}
              itemKey={(l) => l.id}
              label={t("Lines") + " · " + group.name}
              estimate={90}
              gap={14}
              whole={g.lines.length > 300 ? 0 : Infinity}
            >
              {(l) => (
                <div className="atlas-row">
                  <div>
                    <button
                      aria-pressed={focus === l.id}
                      onClick={() => set(l.id === focus ? "" : l.id)}
                    >
                      {l.entry && "★ "}
                      {l.speaker || t(l.kind)} · {l.text.slice(0, 55)}
                    </button>
                    <button onClick={() => open(l)}>
                      {viewer ? t("Inspect line") : t("Edit line")}
                    </button>
                    {viewer ? null : !source ? (
                      <button
                        onClick={() => {
                          set("");
                          link(l.id);
                          reward("");
                        }}
                      >
                        {t("Link from here")}
                      </button>
                    ) : (
                      <button
                        className="primary"
                        onClick={() => {
                          edit((g) => {
                            const from = g.lines.find((x) => x.id === source);
                            if (!from) return;
                            // A first link is a handoff. Another link beside
                            // existing choices needs a player label.
                            from.choices.push({
                              ...choice(),
                              target: l.id,
                              quest,
                              ...(from.choices.length ? {} : { auto: true }),
                            });
                          });
                          link("");
                        }}
                      >
                        {t("Connect here")}
                      </button>
                    )}
                  </div>
                  <div>
                    {l.choices.map((c) => {
                      const dest = lines.get(c.target),
                        q = quests.get(c.quest),
                        r = scenes.get(dest?.scene || "");
                      return (
                        <div key={c.id}>
                          <small>{c.text || t("Continue")} → </small>
                          <button
                            disabled={!dest}
                            onClick={() => dest && set(dest.id)}
                          >
                            {dest
                              ? (r ? r.n + "." + (r.si + 1) + " " : "") +
                                dest.text.slice(0, 50)
                              : c.target
                                ? t("Missing")
                                : t("End")}
                          </button>
                          {q && <strong> ◆ {q.title}</strong>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </Virtual>
          </section>
        );
      })}
    </div>
  );
}
/** Picks the Godot project on this computer. Only Desktop can open a folder. */
function GodotFolder({
  configured,
  changed,
}: {
  configured: boolean;
  changed: () => void;
}) {
  const [folder, set] = useState<string | null>(null),
    [error, fail] = useState("");
  useEffect(() => {
    window.orchard?.godot().then(set, () => {});
  }, []);
  async function pick(action: "choose" | "forget") {
    fail("");
    try {
      set(await window.orchard!.godot(action));
      changed();
    } catch (e) {
      fail(e instanceof Error ? t(e) : t("Could not use this folder."));
    }
  }
  // SCRIPT_ORCHARD_GODOT_DIR is set on this computer and comes first.
  if (configured && !folder) return null;
  return (
    <div className="flow">
      <small>
        {folder ? (
          <T text="Godot project: <1/>" parts={{ 1: <code>{folder}</code> }} />
        ) : (
          t(
            "Choose the folder that contains project.godot. Script Orchard writes only to its own subfolder there.",
          )
        )}
      </small>
      <button onClick={() => void pick("choose")}>
        {folder ? t("Change folder…") : t("Choose Godot project…")}
      </button>
      {folder && (
        <button onClick={() => void pick("forget")}>{t("Disconnect")}</button>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
export function SyncGame({ s, blocked }: { s: Studio; blocked?: boolean }) {
  const [connection, set] = useState<{
    bridge: boolean;
    configured: boolean;
  }>();
  const [busy, wait] = useState(false),
    [status, show] = useState(""),
    // Takes the last sync wrote in a format Godot cannot play.
    [unplayable, list] = useState<VoiceProblem[]>([]);
  const [checked, check] = useState(0);
  const owner = s.user.role === "owner";
  useEffect(() => {
    if (!owner) return;
    const ctl = new AbortController();
    api("godot-status", "GET", undefined, ctl.signal)
      .then(set)
      .catch(() => {
        if (!ctl.signal.aborted)
          show(t("Could not check the connection. Reopen Export to retry."));
      });
    return () => ctl.abort();
  }, [owner, checked]);
  if (!owner) return null;
  async function sync() {
    if (
      !(await ask({
        title: t("Update the Godot project?"),
        body: t(
          "game.json, storyboard.gd, script_orchard.gd, SCRIPT_ORCHARD-LICENSE.txt and the recordings in the configured project’s script_orchard_generated folder will be replaced. The export includes all dialogue, translations and any attached audio. If a recording cannot be read, nothing changes.",
        ),
        confirm: t("Replace files"),
      }))
    )
      return;
    wait(true);
    list([]);
    show(t("Saving changes…"));
    try {
      const rev = await s.save();
      const r = await api("sync-game", "POST", { rev });
      show(
        [
          plural(
            r.count,
            {
              one: "Synced {n} line to {path}",
              other: "Synced {n} lines to {path}",
            },
            { path: r.path },
          ),
          r.recordings &&
            plural(r.recordings, {
              one: "{n} recording",
              other: "{n} recordings",
            }),
          r.kept &&
            plural(r.kept, {
              one: "Kept {n} unused recording that was changed in Godot",
              other: "Kept {n} unused recordings that were changed in Godot",
            }),
        ]
          .filter(Boolean)
          .join(" · "),
      );
      list(r.unplayable || []);
    } catch (e: any) {
      show(t(e));
    } finally {
      wait(false);
    }
  }
  /** Replaces takes Godot cannot play with WAV copies. */
  async function convert() {
    wait(true);
    show(t("Converting recordings…"));
    const failed: VoiceProblem[] = [];
    let count = 0;
    for (const problem of unplayable) {
      const audioOf = (g?: Game) => {
        const l = g?.lines.find((l) => l.id === problem.line);
        return problem.locale ? l?.takes?.[problem.locale]?.audio : l?.audio;
      };
      const before = audioOf(s.latest.current.game);
      if (!before) continue;
      try {
        const { bytes, mime } = await exportAudio(before);
        if (!/wav/.test(mime)) throw Error();
        const audio = await uploadMedia(
          new Blob([new Uint8Array(bytes)], { type: mime }),
          // not translated: the name of a file in the project
          "Take " + problem.line + ".wav",
        );
        if (audioOf(s.latest.current.game) !== before) continue;
        s.update((p) => {
          const l = p.game!.lines.find((l) => l.id === problem.line)!;
          if (problem.locale) l.takes![problem.locale].audio = audio;
          else l.audio = audio;
        });
        count++;
      } catch {
        failed.push(problem);
      }
    }
    list(failed);
    show(
      [
        plural(count, {
          one: "Converted {n} recording to WAV.",
          other: "Converted {n} recordings to WAV.",
        }),
        count && t("Sync again to update Godot."),
        failed.length &&
          t(
            "This browser cannot read the rest. Attach them again as WAV, OGG or MP3.",
          ),
      ]
        .filter(Boolean)
        .join(" "),
    );
    wait(false);
  }
  return (
    <div className="game-sync">
      <h3>{t("Direct sync")}</h3>
      {connection?.configured ? (
        <>
          <p>
            {t(
              "Update the generated story and runtime in the connected Godot project.",
            )}
          </p>
          <button
            disabled={busy || blocked || !s.p.game?.lines.length}
            onClick={sync}
          >
            {t("Sync to Godot")}
          </button>
          {blocked && (
            <small>
              {t("Fix the start names listed above before syncing.")}
            </small>
          )}
        </>
      ) : connection && window.orchard ? null : connection ? (
        <details>
          <summary>
            {connection.bridge
              ? t("Connect a Godot project")
              : t("Set up direct sync")}
          </summary>
          <p>
            <T
              text="On the computer running the bridge, put the path to the folder containing <1>project.godot</1> in <2>private/godot-path.txt</2>. Open Export again through the bridge as the workspace owner. Only the Desktop Bridge writes to your game folder."
              parts={{ 1: <code />, 2: <code /> }}
            />
          </p>
        </details>
      ) : (
        !status && <small>{t("Checking connection…")}</small>
      )}
      {connection && window.orchard && (
        <GodotFolder
          configured={connection.configured}
          changed={() => check((n) => n + 1)}
        />
      )}
      {status && <small role="status">{status}</small>}
      {unplayable.length > 0 && (
        <div role="alert">
          <p>
            {t("Godot plays WAV, Ogg Vorbis and MP3. It cannot play {names}.", {
              names: listProblems(unplayable, undefined, t),
            })}
          </p>
          <button disabled={busy} onClick={() => void convert()}>
            {t("Convert to WAV")}
          </button>
        </div>
      )}
    </div>
  );
}
