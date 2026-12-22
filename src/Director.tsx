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
    ? "Another line already uses this start name (" +
      (other.speaker || "Narration") +
      " · " +
      (other.text.slice(0, 40) || other.id) +
      "). Godot rejects repeated start names."
    : "";
  const help = "entry-error-" + line.id;
  return (
    <>
      <label>
        Start name
        <input
          placeholder="Optional, e.g. Tavern"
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
        (line.speaker || "Narration") +
          " · “" +
          (line.text.slice(0, 40) || "Empty line") +
          "”",
        (audio) =>
          patch(
            { audio, recording: "Recorded" },
            line.audio ? "Take replaced" : undefined,
          ),
        () => live.current,
      );
    } catch {
      fail(
        window.orchard
          ? "Allow microphone access or attach a file."
          : "Use HTTPS or the Desktop Bridge workspace and allow microphone access. You can also attach a file.",
      );
    }
  }
  return (
    <details>
      <summary>Direction and entry point</summary>
      <StartName g={g} line={line} patch={patch} />
      <label>
        Camera or stage cue
        <input
          value={line.cue || ""}
          onChange={(e) => patch({ cue: e.target.value })}
        />
      </label>
      <label>
        Animation trigger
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
                title: "Replace this take?",
                body: "The current recording for this line will be replaced.",
                confirm: "Replace take",
                danger: true,
              }))
            )
              void capture();
          }}
        >
          {record ? (
            <>
              <Square />
              Stop recording
            </>
          ) : (
            <>
              <Mic />
              Record take
            </>
          )}
        </button>
        <button
          disabled={!line.text || !window.speechSynthesis}
          onClick={() => {
            speechSynthesis.cancel();
            const v = speechSynthesis.getVoices().find((v) => v.localService);
            if (!v) return fail("No local system voice is installed.");
            const u = new SpeechSynthesisUtterance(line.text);
            u.voice = v;
            speechSynthesis.speak(u);
          }}
        >
          <Volume2 />
          Read aloud
        </button>
      </div>
      {take?.phase === "storing" && (
        <small role="status">
          Storing the take{here ? "" : " for " + take.label}…
        </small>
      )}
      {take?.phase === "failed" && (
        <div className="flow">
          <small role="alert" className="grow">
            {here ? "" : take.label + " · "}
            {take.error}
          </small>
          {canRetry() && <button onClick={retryTake}>Try again</button>}
          <button onClick={discardTake}>
            {canRetry() ? "Discard take" : "Dismiss"}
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
      title={certain ? "Unreachable" : "Not decided"}
      items={report!.missing.filter((x) => x.certain === certain)}
    >
      {(x) => <button onClick={() => open(find(x.id))}>{x.label}</button>}
    </Results>
  );
  const unsure = report?.starts.filter((x) => !x.settled) || [];
  return (
    <section className="stack">
      <NarrativeTests g={g} s={s} open={open} />
      <h2>Route explorer</h2>
      <p>
        Starts from{" "}
        {starts.length
          ? starts
              .slice(0, 12)
              .map((l) => l.entry)
              .join(", ")
          : "the first line"}
        {starts.length > 12 && `, ${starts.length - 12} more named starts`}
        {others > 0 &&
          ` and ${others} ${others === 1 ? "line" : "lines"} started by an event or a schedule`}
        . A conversation can begin as soon as its requirements hold, with what
        the earlier ones left behind.
      </p>
      <button
        disabled={!g.lines.length}
        className="primary"
        onClick={() => set({ g, data: simulate(g) })}
      >
        Simulate routes
      </button>
      {report && (
        <>
          <strong>
            {report.states} states · {report.endings.length} endings ·{" "}
            {report.dead} trapped states
          </strong>
          {report.repeated > 0 && (
            <p>
              {report.repeated} more trapped{" "}
              {report.repeated === 1 ? "state" : "states"} when a conversation
              is played again. If your game never repeats it, give its first
              line a requirement that says so.
            </p>
          )}

          {report.truncated && (
            <p role="alert">
              This story has too many combinations to try them all.{" "}
              {unsure.length > 0 &&
                `Traps may remain in ${unsure.length === 1 ? "the conversation that starts" : `${unsure.length} conversations, such as the one that starts`} with “${(find(unsure[0].id).text || "Untitled line").slice(0, 60)}”.`}
            </p>
          )}
          {report.outside.length > 0 && (
            <p>
              No choice changes {report.outside.slice(0, 20).join(", ")}
              {report.outside.length > 20 && " and others"}, so the search keeps
              the initial value. If your game code sets it, more routes are
              open.
            </p>
          )}
          {report.locks.map((x, i) => (
            <div key={i}>
              <button onClick={() => open(find(x.at))}>
                {x.kind}
                {x.again && " · when played again"}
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
            <p key={i}>Quest · {q}</p>
          ))}
          <Results title="Shortest route to each ending" items={report.endings}>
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
      chapter: r.chapter.title || "Chapter " + r.n,
    })),
    { id: "", name: "Unlinked", chapter: "" },
  ];
  return (
    <div className="stack">
      <div className="flow">
        <h2>Story map</h2>
        {source && (
          <>
            <span>Choose a destination</span>
            <select
              aria-label="Complete quest on arrival"
              value={quest}
              onChange={(e) => reward(e.target.value)}
            >
              <option value="">No quest</option>
              {g.quests.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.title}
                </option>
              ))}
            </select>
            <button onClick={() => link("")}>Cancel link</button>
          </>
        )}
        <button onClick={() => set("")}>All chapters</button>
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
                    + {kind}
                  </button>
                ))}
              {(viewer ? [] : (s.p.events ?? []))
                .filter((t) => group.id && t.scene === group.id)
                .map((t) => (
                  <button
                    key={t.id}
                    title="Add event trigger here"
                    onClick={() => {
                      const l = {
                        ...line(group.id),
                        kind: "Event",
                        trigger: t.title,
                        text: t.body,
                      };
                      edit((g) => g.lines.push(l));
                      open(l);
                    }}
                  >
                    ◇ {t.title}
                  </button>
                ))}
            </div>
            <Virtual
              items={here}
              itemKey={(l) => l.id}
              label={"Lines · " + group.name}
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
                      {l.speaker || l.kind} · {l.text.slice(0, 55)}
                    </button>
                    <button onClick={() => open(l)}>
                      {viewer ? "Inspect line" : "Edit line"}
                    </button>
                    {viewer ? null : !source ? (
                      <button
                        onClick={() => {
                          set("");
                          link(l.id);
                          reward("");
                        }}
                      >
                        Link from here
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
                        Connect here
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
                          <small>{c.text || "Continue"} → </small>
                          <button
                            disabled={!dest}
                            onClick={() => dest && set(dest.id)}
                          >
                            {dest
                              ? (r ? r.n + "." + (r.si + 1) + " " : "") +
                                dest.text.slice(0, 50)
                              : c.target
                                ? "Missing"
                                : "End"}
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
      fail(e instanceof Error ? e.message : "Could not use this folder.");
    }
  }
  // SCRIPT_ORCHARD_GODOT_DIR is set on this computer and comes first.
  if (configured && !folder) return null;
  return (
    <div className="flow">
      <small>
        {folder ? (
          <>
            Godot project: <code>{folder}</code>
          </>
        ) : (
          "Choose the folder that contains project.godot. Script Orchard writes only to its own subfolder there."
        )}
      </small>
      <button onClick={() => void pick("choose")}>
        {folder ? "Change folder…" : "Choose Godot project…"}
      </button>
      {folder && (
        <button onClick={() => void pick("forget")}>Disconnect</button>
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
          show("Could not check the connection. Reopen Export to retry.");
      });
    return () => ctl.abort();
  }, [owner, checked]);
  if (!owner) return null;
  async function sync() {
    if (
      !(await ask({
        title: "Update the Godot project?",
        body: "game.json, storyboard.gd, script_orchard.gd, SCRIPT_ORCHARD-LICENSE.txt and the recordings in the configured project’s script_orchard_generated folder will be replaced. The export includes all dialogue, translations and any attached audio. If a recording cannot be read, nothing changes.",
        confirm: "Replace files",
      }))
    )
      return;
    wait(true);
    list([]);
    show("Saving changes…");
    try {
      const rev = await s.save();
      const r = await api("sync-game", "POST", { rev });
      show(
        "Synced " +
          r.count +
          (r.count === 1 ? " line" : " lines") +
          " to " +
          r.path +
          (r.recordings
            ? " · " +
              r.recordings +
              (r.recordings === 1 ? " recording" : " recordings")
            : "") +
          (r.kept
            ? " · Kept " +
              r.kept +
              (r.kept === 1
                ? " unused recording that was changed in Godot"
                : " unused recordings that were changed in Godot")
            : ""),
      );
      list(r.unplayable || []);
    } catch (e: any) {
      show(e.message);
    } finally {
      wait(false);
    }
  }
  /** Replaces takes Godot cannot play with WAV copies. */
  async function convert() {
    wait(true);
    show("Converting recordings…");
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
      "Converted " +
        count +
        (count === 1 ? " recording" : " recordings") +
        " to WAV." +
        (count ? " Sync again to update Godot." : "") +
        (failed.length
          ? " This browser cannot read the rest. Attach them again as WAV, OGG or MP3."
          : ""),
    );
    wait(false);
  }
  return (
    <div className="game-sync">
      <h3>Direct sync</h3>
      {connection?.configured ? (
        <>
          <p>
            Update the generated story and runtime in the connected Godot
            project.
          </p>
          <button
            disabled={busy || blocked || !s.p.game?.lines.length}
            onClick={sync}
          >
            Sync to Godot
          </button>
          {blocked && (
            <small>Fix the start names listed above before syncing.</small>
          )}
        </>
      ) : connection && window.orchard ? null : connection ? (
        <details>
          <summary>
            {connection.bridge
              ? "Connect a Godot project"
              : "Set up direct sync"}
          </summary>
          <p>
            On the computer running the bridge, put the path to the folder
            containing <code>project.godot</code> in{" "}
            <code>private/godot-path.txt</code>. Open Export again through the
            bridge as the workspace owner. Only the Desktop Bridge writes to
            your game folder.
          </p>
        </details>
      ) : (
        !status && <small>Checking connection…</small>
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
            Godot plays WAV, Ogg Vorbis and MP3. It cannot play{" "}
            {listProblems(unplayable)}.
          </p>
          <button disabled={busy} onClick={() => void convert()}>
            Convert to WAV
          </button>
        </div>
      )}
    </div>
  );
}
