import { NarrativeTests } from "./NarrativeTests";
import { storeAudio } from "./media";
import { sceneLabel, ask } from "./ui";
import { line, choice } from "../server/game";
import { useState, useRef, useEffect } from "react";
import type { Line, Game } from "../server/model";
import { api, type Studio } from "./store";
import { simulate } from "../server/simulate";
import { Square, Mic, Volume2 } from "lucide-react";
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
  patch: (f: Partial<Line>) => void;
}) {
  const rec = useRef<MediaRecorder | null>(null),
    [record, set] = useState(false),
    [error, fail] = useState("");
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      rec.current?.stream.getTracks().forEach((t) => t.stop());
      window.speechSynthesis?.cancel();
    };
  }, []);
  async function capture() {
    try {
      if (record) {
        rec.current?.stop();
        return;
      }
      const mime = ["audio/webm", "audio/mp4", "audio/ogg"].find((x) =>
        MediaRecorder.isTypeSupported(x),
      );
      if (!mime || !navigator.mediaDevices) throw Error();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const stop = () => stream.getTracks().forEach((t) => t.stop());
      if (!live.current) {
        stop();
        return;
      }
      try {
        const r = (rec.current = new MediaRecorder(stream, {
          mimeType: mime,
          audioBitsPerSecond: 64000,
        }));
        const chunks: Blob[] = [];
        r.ondataavailable = (e) => chunks.push(e.data);
        r.onstop = () => {
          stop();
          clearTimeout(timer);
          if (!live.current) return;
          set(false);
          const take = new Blob(chunks, { type: mime });
          if (!take.size) return fail("The take is silent. Record again.");
          // Browsers record WebM or MP4; store WAV so Godot can play it.
          storeAudio(take, "Take " + line.id).then(
            (audio) => {
              if (live.current) patch({ audio, recording: "Recorded" });
            },
            (e) =>
              live.current && fail(e.message || "Could not store the take."),
          );
        };
        r.start();
        set(true);
        fail("");
        const timer = setTimeout(() => {
          if (r.state === "recording") r.stop();
        }, 90000);
      } catch (e) {
        stop();
        throw e;
      }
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
      {error && <small role="alert">{error}</small>}
    </details>
  );
}
type Props = { s: Studio; g: Game; open: (l: Line) => void };
export function Audit({ g, s, open }: Props) {
  const [last, set] = useState<{
    g: Game;
    data: ReturnType<typeof simulate>;
  }>();
  const report = last?.g === g ? last.data : undefined;
  const starts = g.lines.filter((l) => l.entry);
  return (
    <section className="stack">
      <NarrativeTests g={g} s={s} open={open} />
      <h2>Route explorer</h2>
      <p>
        Start from{" "}
        {starts.length
          ? starts.map((l) => l.entry).join(", ")
          : "the first line"}
        . Each distinct combination of quest progress, items, flags and
        knowledge counts as one state.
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
          {report.truncated && (
            <p role="alert">
              Search limit reached. Untested routes may still be possible.
            </p>
          )}
          {report.locks.map((x, i) => (
            <div key={i}>
              <button onClick={() => open(g.lines.find((l) => l.id === x.at)!)}>
                {x.kind}
              </button>
              <p>{x.path}</p>
              <small>
                {g.variables
                  .map((v) => v.title + " " + x.values[v.id])
                  .join(" · ")}
              </small>
            </div>
          ))}
          <h3>{report.truncated ? "Not reached yet" : "Unreachable"}</h3>
          {report.missing.map((x, i) => (
            <button
              key={i}
              onClick={() => open(g.lines.find((l) => l.id === x.id)!)}
            >
              {x.label}
            </button>
          ))}
          {report.quests.map((q, i) => (
            <p key={i}>Quest · {q}</p>
          ))}
          <h3>Shortest route to each ending</h3>
          {report.endings.map((e, i) => (
            <p key={i}>{e}</p>
          ))}
        </>
      )}
    </section>
  );
}
export function Atlas({
  s,
  g,
  open,
  edit,
}: Props & { edit: (change: (g: Game) => void) => void }) {
  const [focus, set] = useState(""),
    [source, link] = useState(""),
    [quest, reward] = useState("");
  const scene = (id: string) => s.rows.find((r) => r.scene.id === id);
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
        const lines = g.lines.filter(
          (l) => (scene(l.scene)?.scene.id || "") === group.id,
        );
        if (!group.id && !lines.length) return null;
        if (
          focus &&
          !lines.some(
            (l) =>
              l.id === focus ||
              l.choices.some((c) => c.target === focus) ||
              g.lines
                .find((n) => n.id === focus)
                ?.choices.some((c) => c.target === l.id),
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
              {s.p.events
                ?.filter((t) => group.id && t.scene === group.id)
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
            <div className="stack">
              {lines.map((l) => (
                <div key={l.id} className="atlas-row">
                  <div>
                    <button
                      aria-pressed={focus === l.id}
                      onClick={() => set(l.id === focus ? "" : l.id)}
                    >
                      {l.entry && "★ "}
                      {l.speaker || l.kind} · {l.text.slice(0, 55)}
                    </button>
                    <button onClick={() => open(l)}>Edit line</button>
                    {!source ? (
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
                            const from = g.lines.find((x) => x.id === source)!;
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
                      const dest = g.lines.find((n) => n.id === c.target),
                        q = g.quests.find((q) => q.id === c.quest),
                        r = scene(dest?.scene || "");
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
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
export function SyncGame({ s, blocked }: { s: Studio; blocked?: boolean }) {
  const [connection, set] = useState<{
    bridge: boolean;
    configured: boolean;
  }>();
  const [busy, wait] = useState(false),
    [status, show] = useState("");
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
  }, [owner]);
  if (!owner) return null;
  async function sync() {
    if (
      !(await ask({
        title: "Update the Godot project?",
        body: "game.json, storyboard.gd, script_orchard.gd and SCRIPT_ORCHARD-LICENSE.txt in the configured project’s script_orchard_generated folder will be replaced. The export includes all dialogue, translations and any attached audio.",
        confirm: "Replace files",
      }))
    )
      return;
    wait(true);
    show("Saving changes…");
    try {
      const rev = await s.save();
      const r = await api("sync-game", "POST", { rev });
      show(
        "Synced " +
          r.count +
          (r.count === 1 ? " line" : " lines") +
          " to " +
          r.path,
      );
    } catch (e: any) {
      show(e.message);
    } finally {
      wait(false);
    }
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
      ) : connection ? (
        <details>
          <summary>
            {connection.bridge
              ? "Connect a Godot project"
              : "Set up direct sync"}
          </summary>
          <p>
            {window.orchard ? (
              "Set SCRIPT_ORCHARD_GODOT_DIR to the folder containing project.godot and restart Script Orchard."
            ) : (
              <>
                On the computer running the bridge, put the path to the folder
                containing <code>project.godot</code> in{" "}
                <code>private/godot-path.txt</code>. Open Export again through
                the bridge as the workspace owner. Only the Desktop Bridge
                writes to your game folder.
              </>
            )}
          </p>
        </details>
      ) : (
        !status && <small>Checking connection…</small>
      )}
      {status && <small role="status">{status}</small>}
    </div>
  );
}
