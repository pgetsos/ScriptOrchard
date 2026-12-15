import { outline } from "../server/model";
import { sceneLabel, ask } from "./ui";
import { useMemo, useState, useRef, useEffect } from "react";
import DOMPurify from "dompurify";
import { marked } from "marked";
import {
  Clapperboard,
  Download,
  FileText,
  MessagesSquare,
  RefreshCw,
  FolderOpen,
  Plus,
} from "lucide-react";
import type { Game, Line, Position, Scene } from "../server/model";
import {
  conversation,
  narration,
  parseBook,
  screenplay,
  refresh,
  missingLines,
  missingShots,
  type Book,
} from "../server/storyboard";
import { changes, acceptIncoming } from "../server/exchange";
import { parseScript, materialize } from "../server/screenplay";
import { api, type Studio } from "./store";

export const sceneName = (r: Position) => sceneLabel(r);

function paragraphs(scene: Scene) {
  const root = DOMPurify.sanitize(
    scene.html ? scene.body : marked.parse(scene.body, { async: false }),
    {
      RETURN_DOM: true,
      FORBID_TAGS: ["img", "svg", "style", "audio", "video", "source"],
    },
  );
  if (!root) return [];
  for (const el of root.querySelectorAll(
    "br,p,li,h1,h2,h3,h4,h5,h6,blockquote,div,tr",
  ))
    el.after("\n");
  return (root.textContent || "")
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
}
function download(book: Book, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(book, null, 2)], { type: "application/json" }),
  );
  a.download =
    "orchard-" +
    (name.replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 80) || "storyboard") +
    ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export type CutSource = {
  mode: "Conversation" | "Manuscript" | "Update storyboard";
  scene: string;
  first: string;
  file?: { book: Book; name: string; token?: string };
  script?: { scene: string; text: string };
};

export function Cutscenes({
  s,
  g,
  source,
  set,
  edit,
  open,
  write,
}: {
  s: Studio;
  g: Game;
  source: CutSource;
  set: (v: CutSource) => void;
  edit: (fn: (g: Game) => void) => void;
  open: (l: Line) => void;
  write: () => void;
}) {
  const { mode, first, file } = source;
  const picker = useRef<HTMLInputElement>(null);
  const [embedded, embed] = useState(false);
  const [error, fail] = useState("");
  const row = s.rows.find((r) => r.scene.id === source.scene) || s.row;
  const [connected, connect] = useState(false),
    [busy, wait] = useState(false),
    [message, status] = useState("");
  useEffect(() => {
    if (s.user.role !== "owner") return;
    const controller = new AbortController();
    api("godot-status", "GET", undefined, controller.signal)
      .then((r) => connect(!!r?.bridge && !!r.configured))
      .catch(() => {});
    return () => controller.abort();
  }, [s.user.role]);
  const title = sceneName(row);
  const scene = row.scene;
  const updating = mode === "Update storyboard",
    dialogue = mode === "Conversation";
  const scriptText =
    source.script?.scene === scene.id ? source.script.text : undefined;
  const parsed =
    mode === "Manuscript" && scriptText !== undefined
      ? parseScript(scriptText)
      : null;
  const incoming = updating && file ? changes(file.book, g) : [];
  const draft = useMemo(() => {
    if (updating) return file ? refresh(file.book, g) : null;
    if (dialogue)
      return first
        ? {
            ...conversation(
              g,
              first,
              new Map(s.rows.map((r) => [r.scene.id, sceneName(r)])),
            ),
            matched: 0,
          }
        : null;
    return {
      book: narration(title, paragraphs(scene), scene.id),
      issues: [],
      notes: [],
      matched: 0,
    };
  }, [updating, dialogue, first, file, g, s.rows, title, scene]);
  const additions = updating && file ? missingShots(file.book, g) : [];
  const count = draft?.book.shots.length || 0;
  const ready =
    !parsed &&
    !!draft &&
    !!count &&
    !draft.issues.length &&
    (!updating || draft.matched > 0);
  const index = new Map(g.lines.map((l) => [l.id, l]));
  const positions = new Map(
    draft?.book.shots.map((s, i) => [s.orchardLine, i + 1]),
  );
  const keyed = draft?.book.shots.some(
    (s) => s.key && s.orchardLine && index.has(s.orchardLine),
  );
  const output = draft
    ? keyed && embedded
      ? {
          ...draft.book,
          shots: draft.book.shots.map((s) =>
            s.orchardLine && index.has(s.orchardLine) ? { ...s, key: "" } : s,
          ),
        }
      : draft.book
    : null;
  async function exchange(write: boolean) {
    if (
      write &&
      (!output ||
        !ready ||
        !(await ask({
          title: "Write the storyboard file?",
          body: "The preview is written to script_orchard_generated/storyboard.json. A previous copy is retained. Review incoming edits first.",
          confirm: "Write storyboard",
        })))
    )
      return;
    wait(true);
    status("");
    try {
      if (write) {
        const project = s.latest.current,
          rev = await s.save();
        if (project !== s.latest.current)
          throw Error("Project changed. Review the preview again.");
        const result = await api("storyboard", "POST", {
          action: "write",
          book: output,
          rev,
          token: updating ? file?.token || "" : "",
        });
        set({
          ...source,
          file: { book: output!, token: result.token, name: "storyboard.json" },
        });
        status("Saved storyboard.json in the configured project.");
      } else {
        const result = await api("storyboard", "POST", { action: "read" });
        if (!result.book)
          throw Error(
            "No storyboard yet. Send a conversation or manuscript first.",
          );
        fail("");
        set({
          ...source,
          mode: "Update storyboard",
          file: {
            book: result.book,
            token: result.token,
            name: "storyboard.json",
          },
        });
        status("Loaded the staged copy. Review any incoming text.");
      }
    } catch (e) {
      status((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const script =
    ready && draft && !updating ? screenplay(draft.book, embedded) : "";
  const scenePicker = (
    <label>
      {updating ? "Import into scene" : "Manuscript scene"}
      <select
        value={scene.id}
        onChange={(e) => set({ ...source, scene: e.target.value })}
      >
        {s.rows.map((r) => (
          <option key={r.scene.id} value={r.scene.id}>
            {sceneName(r)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="cut-work">
      <div className="turn-trail">
        <h2>
          <Clapperboard />
          Cutscene storyboard
        </h2>
        <button
          className="primary"
          disabled={!ready}
          onClick={() =>
            draft &&
            download(
              output!,
              updating
                ? file!.name.replace(/\.json$/i, "") + "-updated"
                : dialogue
                  ? index.get(first)?.entry || "conversation"
                  : title,
            )
          }
        >
          <Download />
          Download storyboard
        </button>
      </div>
      <div className="cut-columns">
        <div className="stack cut-source">
          <div role="group" aria-label="Storyboard source">
            {(
              [
                ["Conversation", MessagesSquare],
                ["Manuscript", FileText],
                ["Update storyboard", RefreshCw],
              ] as const
            ).map(([m, Icon]) => (
              <button
                key={m}
                aria-pressed={mode === m}
                onClick={() => {
                  fail("");
                  set({ ...source, mode: m });
                }}
              >
                <Icon />
                {m}
              </button>
            ))}
          </div>
          {dialogue ? (
            <>
              {g.lines.length ? (
                <label>
                  Start with
                  <select
                    value={first}
                    onChange={(e) => set({ ...source, first: e.target.value })}
                  >
                    {g.lines.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.speaker || "Narration"} ·{" "}
                        {l.text.slice(0, 60) || "Empty line"}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <button disabled={s.user.role === "viewer"} onClick={write}>
                  <Plus />
                  New dialogue
                </button>
              )}
              <small>
                Each reachable line becomes a shot. Choices connect shots, even
                across scenes. Set a Start name in Dialogue to link a dialogue
                key.
              </small>
            </>
          ) : updating ? (
            <>
              <button onClick={() => picker.current?.click()}>
                <FolderOpen />
                {file ? "Change storyboard" : "Choose storyboard (.json)"}
              </button>
              <input
                ref={picker}
                hidden
                aria-label="Storyboard (.json)"
                type="file"
                accept=".json,application/json"
                onChange={async (e) => {
                  const input = e.currentTarget,
                    f = input.files?.[0];
                  if (!f) return;
                  fail("");
                  set({ ...source, file: undefined });
                  try {
                    if (f.size > 32 * 1024 * 1024)
                      throw Error("Choose a storyboard under 32 MiB.");
                    const book = parseBook(await f.text());
                    if (input.isConnected && input.files?.[0] === f)
                      set({ ...source, file: { book, name: f.name } });
                  } catch (err) {
                    if (input.isConnected && input.files?.[0] === f)
                      fail((err as Error).message);
                  }
                }}
              />
              {error && <p role="alert">{error}</p>}
              {file && <strong role="status">{file.name}</strong>}
              <small>
                Match by Script Orchard line ID or dialogue key. Update
                speakers, dialogue and matching translations in a copy. Staging
                and routes stay intact.
              </small>
              {additions.length > 0 && (
                <>
                  {scenePicker}
                  <button
                    disabled={s.user.role === "viewer"}
                    onClick={() => {
                      edit((game) => {
                        game.lines.push(
                          ...missingLines(file!.book, game, scene.id),
                        );
                      });
                    }}
                  >
                    {" "}
                    <Plus />
                    Import {additions.length} new{" "}
                    {additions.length === 1 ? "line" : "lines"}
                  </button>
                  <small>
                    Add one independent line per new key, using its first spoken
                    shot. Edit in Dialogue, then return here to refresh the
                    copy.
                  </small>
                </>
              )}
            </>
          ) : (
            <>
              {scenePicker}
              <small>
                Each nonempty paragraph or line becomes a narration shot. Review
                the text before sharing.
              </small>
            </>
          )}
          {mode === "Manuscript" &&
            (parsed ? (
              <div className="stack">
                <label>
                  Screenplay draft
                  <textarea
                    aria-label="Screenplay draft"
                    rows={10}
                    value={scriptText}
                    onChange={(e) =>
                      set({
                        ...source,
                        script: { scene: scene.id, text: e.target.value },
                      })
                    }
                  />
                </label>
                <small>
                  Use SCENE, ENTER or ACTION, CAMERA, MUSIC, SFX, WAIT and
                  TRANSITION followed by a colon. Write a speaker and optional
                  [emotion] before each spoken line.
                </small>
                <button
                  disabled={!scriptText?.trim() || s.user.role === "viewer"}
                  onClick={() =>
                    s.compose({
                      title: "Draft dialogue",
                      scope: "None",
                      scene: scene.id,
                      original: scriptText,
                      instruction:
                        "Turn the supplied passage into a screenplay. Keep facts, speaker intent, names, order and wording faithful. Never invent speakers for unclear narration. Use one line per beat, either Speaker [emotion]: speech or NARRATE: prose. Optional direction labels are SCENE, ENTER, ACTION, CAMERA, MUSIC, SFX, TRANSITION and WAIT (positive seconds), each followed by a colon and value. Return only the script, without Markdown.",
                      accept: (raw) => {
                        const live = outline(s.latest.current).find(
                          (r) => r.scene.id === scene.id,
                        )?.scene;
                        if (!live || live.body !== scene.body)
                          throw Error(
                            "Manuscript changed. Review the current scene first.",
                          );
                        const check = parseScript(raw);
                        if (check.issues.length) throw Error(check.issues[0]);
                        set({
                          ...source,
                          script: { scene: scene.id, text: raw },
                        });
                      },
                    })
                  }
                >
                  Draft dialogue with AI
                </button>
                <button
                  className="primary"
                  disabled={!!parsed.issues.length || s.user.role === "viewer"}
                  onClick={() => {
                    const lines = materialize(
                      parsed.beats,
                      scene.id,
                      s.p.entries,
                    );
                    edit((game) => {
                      for (const l of lines) game.lines.push(l);
                    });
                    set({
                      ...source,
                      mode: "Conversation",
                      first: lines[0].id,
                      script: undefined,
                    });
                  }}
                >
                  Create conversation
                </button>
                <button onClick={() => set({ ...source, script: undefined })}>
                  Discard draft
                </button>
              </div>
            ) : (
              <button
                onClick={() =>
                  set({
                    ...source,
                    script: {
                      scene: scene.id,
                      text: paragraphs(scene).join("\n"),
                    },
                  })
                }
              >
                Draft screenplay
              </button>
            ))}
          {connected && (
            <div className="game-sync">
              <b>Desktop Bridge</b>
              <button disabled={busy} onClick={() => exchange(false)}>
                Load from Godot
              </button>
              <button disabled={busy || !ready} onClick={() => exchange(true)}>
                Send to Godot
              </button>
              <small role="status">{message}</small>
            </div>
          )}
          {keyed && (
            <div>
              <label>
                <input
                  type="checkbox"
                  checked={embedded}
                  onChange={(e) => embed(e.target.checked)}
                />
                Use embedded dialogue only
              </label>
              <small>
                Remove runtime keys from matched shots in this copy. Line IDs
                remain available for future updates.
              </small>
            </div>
          )}
          {script && !parsed && (
            <details>
              <summary>Copy as screenplay</summary>
              <small>
                Select the text to copy it into a script or compatible editor.
                This linear draft omits translations and timing.
              </small>
              <textarea
                aria-label="Screenplay text"
                rows={6}
                readOnly
                value={script}
                onFocus={(e) => e.currentTarget.select()}
              />
            </details>
          )}
          <details open>
            <summary>About this export</summary>
            Storyboard JSON v1 contains shot text and timing for a compatible
            editor. Add visuals and audio there. For gameplay rules, use Game →
            Export → Game JSON.
          </details>
        </div>
        {parsed ? (
          <div className="cut-preview">
            <h3>Screenplay preview</h3>
            <small>
              Creating a conversation adds a new path and keeps the original
              manuscript.
            </small>
            {parsed.issues.map((x) => (
              <p key={x} role="alert">
                {x}
              </p>
            ))}
            {parsed.warnings.map((x) => (
              <p key={x}>{x}</p>
            ))}
            <ol>
              {parsed.beats.map((b, i) => (
                <li key={i}>
                  {b.cues.map((c, j) => (
                    <div key={j}>
                      <small>
                        {c.at}s · {c.kind} · {c.value}
                      </small>
                    </div>
                  ))}
                  <b>
                    {b.speaker || (b.text ? "Narration" : "Visual beat")}{" "}
                    {b.emotion}
                  </b>
                  <p>{b.text}</p>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <div className="cut-preview">
            {incoming.length > 0 && (
              <section>
                <h3>Incoming dialogue</h3>
                <small>
                  Apply individual changes to the project. Export uses your
                  current project wording for all matched shots.
                </small>
                {incoming.map((c) => (
                  <details key={c.shot} open>
                    <summary>
                      {c.status} · Shot {c.shot}
                    </summary>
                    <small>Project</small>
                    <p>{JSON.parse(c.before).join(" · ")}</p>
                    <small>Storyboard</small>
                    <p>
                      {c.speaker} · {c.text}
                    </p>
                    <button
                      className="game-outline"
                      disabled={s.user.role === "viewer"}
                      onClick={() =>
                        edit((game) => {
                          if (!acceptIncoming(game, [c]))
                            fail("This line changed. Review it again.");
                        })
                      }
                    >
                      Use incoming line {c.shot}
                    </button>
                  </details>
                ))}
              </section>
            )}
            <div className="flow">
              <h3>Shot list</h3>
              <small role="status">
                {count} {count === 1 ? "shot" : "shots"}
                {updating && draft ? " · " + draft.matched + " matched" : ""}
              </small>
            </div>
            {!count && (
              <p>
                {updating
                  ? "Choose a storyboard to preview its shots."
                  : dialogue
                    ? "Write a dialogue line to start a conversation."
                    : "This scene has no manuscript text yet."}
              </p>
            )}
            {updating && draft && !draft.matched && (
              <p>
                No matches. Check the shot keys against the Start names in
                Dialogue.
              </p>
            )}
            {draft?.issues.map((v, i) => (
              <p key={i} role="alert">
                {v}
              </p>
            ))}
            {draft?.notes.map((v, i) => (
              <p key={i}>{v}</p>
            ))}
            <ol>
              {draft?.book.shots.map((shot, i) => {
                const before = updating ? file?.book.shots[i] : undefined;
                const l = shot.orchardLine
                  ? index.get(shot.orchardLine)
                  : undefined;
                return (
                  <li key={i}>
                    <div className="flow">
                      <b>{shot.speaker || "Narration"}</b>
                      <small>
                        {shot.key ||
                          (dialogue && l
                            ? s.rows.find((r) => r.scene.id === l.scene)?.scene
                                .title
                            : shot.title)}
                      </small>
                      {l && <button onClick={() => open(l)}>Edit line</button>}
                    </div>
                    <p>{shot.text || "Visual beat"}</p>
                    {before &&
                      (before.speaker !== shot.speaker ||
                        before.text !== shot.text) && (
                        <details>
                          <summary>Previous dialogue</summary>
                          <small>
                            {[before.speaker, before.text]
                              .filter(Boolean)
                              .join(" · ") || "Visual beat"}
                          </small>
                        </details>
                      )}
                    {before && !l && (shot.orchardLine || shot.key) && (
                      <small>Unmatched · kept as written</small>
                    )}
                    {dialogue && l && l.choices.length > 0 && (
                      <small>
                        {l.choices
                          .map(
                            (c) =>
                              (c.text || "Continue") +
                              " → " +
                              (c.target
                                ? "Shot " +
                                  (positions.get(c.target) ?? "missing")
                                : "End"),
                          )
                          .join("  /  ")}
                      </small>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}
