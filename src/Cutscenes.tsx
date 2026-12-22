import { outline } from "../shared/model";
import { characterTest } from "../shared/categories";
import { sceneLabel, ask } from "./ui";
import { useMemo, useState, useRef, useEffect, useEffectEvent } from "react";
import DOMPurify from "dompurify";
import { sceneHTML } from "./markdown";
import {
  Clapperboard,
  Download,
  FileText,
  MessagesSquare,
  RefreshCw,
  FolderOpen,
  Plus,
} from "lucide-react";
import type { Game, Line, Position, Scene } from "../shared/model";
import {
  conversation,
  narration,
  parseBook,
  screenplay,
  refresh,
  missingLines,
  missingShots,
  duration,
  type Book,
} from "../shared/storyboard";
import {
  changes,
  acceptIncoming,
  decisionKey,
  safeChanges,
  canAccept,
  reviewShots,
  type Incoming,
} from "../shared/exchange";
import { diffWords } from "diff";
import { ScreenplayDesk } from "./ScreenplayDesk";
import "./cutscenes.css";
import { draftScript } from "../shared/drafting";
import { parseScript, materialize } from "../shared/screenplay";
import { api, type Studio } from "./store";
import type { Edit } from "./game/edit";
import { Picker } from "./Picker";
import { lineWords } from "./game/labels";

export const sceneName = (r: Position) => sceneLabel(r);

function paragraphs(scene: Scene) {
  const root = DOMPurify.sanitize(sceneHTML(scene), {
    RETURN_DOM: true,
    FORBID_TAGS: ["img", "svg", "style", "audio", "video", "source"],
  });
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
  focusShot?: number;
  mode: "Conversation" | "Manuscript" | "Update storyboard";
  scene: string;
  first: string;
  file?: { book: Book; name: string; token?: string; kept?: string[] };
  history?: { at: string; action: string }[];
  script?: { scene: string; text: string };
};

function reviewHistory(source: CutSource, action: string) {
  return [
    { at: new Date().toLocaleTimeString(), action },
    ...(source.history || []),
  ].slice(0, 40);
}

function CompareWords({ item }: { item: Incoming }) {
  const [speaker, text]: [string, string] = JSON.parse(item.before);
  const old = [speaker, text].filter(Boolean).join(" · ");
  const incoming = [item.speaker, item.text].filter(Boolean).join(" · ");
  const words = diffWords(old, incoming, { timeout: 50, maxEditLength: 1000 });
  return (
    <div className="cut-comparison">
      <div>
        <small>Project</small>
        <span>
          {words
            ? words.map((w, j) =>
                w.removed ? <del key={j}>{w.value}</del> : !w.added && w.value,
              )
            : old}
        </span>
      </div>
      <div>
        <small>Storyboard</small>
        <span>
          {words
            ? words.map((w, j) =>
                w.added ? <ins key={j}>{w.value}</ins> : !w.removed && w.value,
              )
            : incoming}
        </span>
      </div>
    </div>
  );
}

function shotTime(shot: Book["shots"][number]) {
  const value = shot.duration;
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : duration(shot.text || "");
}

function stagingStatus(shot: Book["shots"][number]) {
  const clips = Array.isArray(shot.clips) ? shot.clips : [];
  if (
    clips.some(
      (c) => c && typeof c === "object" && c.kind && c.kind !== "Marker",
    )
  )
    return "Timeline staged";
  if (
    shot.background ||
    shot.visual ||
    shot.image ||
    (Array.isArray(shot.actors) && shot.actors.length)
  )
    return "Visuals staged";
  return "Awaiting staging";
}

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
  edit: Edit;
  open: (l: Line) => void;
  write: () => void;
}) {
  const { mode, first, file } = source;
  const shown = useEffectEvent(() => set({ ...source, focusShot: undefined }));
  useEffect(() => {
    if (source.focusShot === undefined || mode !== "Update storyboard") return;
    const target = document.getElementById("cut-shot-" + source.focusShot);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
    shown();
  }, [source.focusShot, mode]);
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
  const speakers =
    mode === "Manuscript"
      ? [
          ...new Set(
            [
              ...s.p.entries.filter(characterTest(s.p)).map((e) => e.title),
              ...g.lines.map((l) => l.speaker),
            ].filter(Boolean),
          ),
        ].sort()
      : [];
  const parsed =
    mode === "Manuscript" && scriptText !== undefined
      ? parseScript(scriptText, new Set(speakers))
      : null;
  const viewer = s.user.role === "viewer";
  const recent = useRef({ source, project: s.p });
  recent.current = { source, project: s.p };
  const incoming = useMemo(
    () => (updating && file ? changes(file.book, g) : []),
    [updating, file, g],
  );
  const kept = new Set(file?.kept);
  const pending = incoming.filter((c) => !kept.has(decisionKey(c)));
  const safe = safeChanges(pending);
  const review = updating && file ? reviewShots(file.book, g, incoming) : [];
  function keep(c: Incoming) {
    if (!file) return;
    const key = decisionKey(c);
    const restore = kept.has(key);
    if (restore) kept.delete(key);
    else kept.add(key);
    set({
      ...source,
      file: { ...file, kept: [...kept] },
      history: reviewHistory(
        source,
        (restore ? "Reopened shot " : "Kept project wording for shot ") +
          c.shot +
          " · " +
          file.name,
      ),
    });
  }
  async function accept(edits: Incoming[], batch = false) {
    if (viewer || !file || !edits.length) return;
    if (
      batch &&
      !(await ask({
        title: "Apply safe edits?",
        body:
          "Update " +
          edits.length +
          " lines with a known baseline and unchanged speaker. Review conflicts and repeated shots separately.",
        confirm: "Apply edits",
      }))
    )
      return;
    const live = s.latest.current.game;
    if (
      !live ||
      recent.current.source.file !== file ||
      !canAccept(live, file.book, edits)
    ) {
      fail(
        "Dialogue changed. Review the current comparison before applying edits.",
      );
      return;
    }
    const label =
      edits.length === 1
        ? "Updated shot " + edits[0].shot
        : "Updated " + edits.length + " dialogue lines";
    s.undoable(label, (project) => {
      if (project.game) acceptIncoming(project.game, edits);
    });
    fail("");
    set({
      ...source,
      history: reviewHistory(source, label + " · " + file.name),
    });
  }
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
  const total = Math.ceil(
    draft?.book.shots.reduce((seconds, shot) => seconds + shotTime(shot), 0) ||
      0,
  );
  const shotNumbers = new Map(
    draft?.book.shots.map((shot, i) => [shot.uid, i + 1]),
  );
  const ready =
    !parsed &&
    !!draft &&
    !!count &&
    !draft.issues.length &&
    (!updating || draft.matched > 0);
  const index = new Map(g.lines.map((l) => [l.id, l]));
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
        const project = s.p,
          rev = await s.save();
        if (project !== s.latest.current || recent.current.source !== source)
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
          history: reviewHistory(source, "Sent storyboard.json to Godot"),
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
          history: reviewHistory(source, "Loaded storyboard.json from Godot"),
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
      <Picker
        label={updating ? "Import into scene" : "Manuscript scene"}
        value={scene.id}
        items={s.rows}
        itemKey={(r) => r.scene.id}
        text={sceneName}
        onChange={(id) => set({ ...source, scene: id })}
      />
    </label>
  );
  return (
    <div className="cut-work" data-drafting={!!parsed} aria-busy={busy}>
      <div className="turn-trail">
        <h2>
          <Clapperboard />
          Cutscene storyboard
        </h2>
        {!parsed && (
          <button
            className="primary"
            disabled={!ready || busy}
            onClick={() => {
              if (!draft) return;
              download(
                output!,
                updating
                  ? file!.name.replace(/\.json$/i, "") + "-updated"
                  : dialogue
                    ? index.get(first)?.entry || "conversation"
                    : title,
              );
              set({
                ...source,
                history: reviewHistory(
                  source,
                  "Downloaded " +
                    count +
                    " shots" +
                    (updating ? " · " + file!.name : ""),
                ),
              });
            }}
          >
            <Download />
            Download storyboard
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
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
                  status("");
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
                  <Picker
                    label="Start with"
                    value={first}
                    items={g.lines}
                    itemKey={(l) => l.id}
                    text={(l) =>
                      (l.speaker || "Narration") +
                      " · " +
                      (l.text.slice(0, 60) || "Empty line")
                    }
                    words={lineWords}
                    onChange={(id) => set({ ...source, first: id })}
                  />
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
                      set({
                        ...source,
                        file: { book, name: f.name },
                        history: reviewHistory(source, "Opened " + f.name),
                      });
                  } catch (err) {
                    if (input.isConnected && input.files?.[0] === f)
                      fail((err as Error).message);
                  }
                }}
              />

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
                      if (s.latest.current !== s.p) {
                        fail(
                          "The project changed. Review the new lines before importing.",
                        );
                        return;
                      }
                      const imported = missingLines(file!.book, g, scene.id);
                      s.undoable("Imported storyboard dialogue", (project) => {
                        (project.game ??= structuredClone(g)).lines.push(
                          ...imported,
                        );
                      });
                      set({
                        ...source,
                        history: reviewHistory(
                          source,
                          "Imported " +
                            imported.length +
                            " lines · " +
                            file!.name,
                        ),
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
              <button onClick={() => s.go(scene.id)}>
                <FileText /> Open manuscript
              </button>
              {!parsed && (
                <small>
                  Each nonempty paragraph or line becomes a narration shot.
                  Review the text before sharing.
                </small>
              )}
            </>
          )}
          {mode === "Manuscript" && !parsed && (
            <button
              onClick={async () => {
                if (
                  source.script &&
                  !(await ask({
                    title: "Replace the other scene’s screenplay draft?",
                    body: "Return to the previous scene to finish it, or discard that draft to start this one.",
                    confirm: "Discard and start",
                    danger: true,
                  }))
                )
                  return;
                set({
                  ...source,
                  script: {
                    scene: scene.id,
                    text: draftScript(scene, speakers),
                  },
                });
              }}
            >
              Draft screenplay
            </button>
          )}
          {connected && !parsed && (
            <div className="game-sync">
              <b>{window.orchard ? "Local Godot project" : "Desktop Bridge"}</b>
              <button disabled={busy} onClick={() => exchange(false)}>
                Load from Godot
              </button>
              <button disabled={busy || !ready} onClick={() => exchange(true)}>
                Send to Godot
              </button>
              <small role="status">{message}</small>
            </div>
          )}
          {keyed && !parsed && (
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
          {!!source.history?.length && !parsed && (
            <details className="cut-history">
              <summary>Exchange history</summary>
              <small>
                Recent actions in this workspace session. Undo changes the
                project, not files already saved.
              </small>
              <ol>
                {source.history.map(({ at, action }, i) => (
                  <li key={i}>
                    <time>{at}</time> · {action}
                  </li>
                ))}
              </ol>
            </details>
          )}
          {!parsed && (
            <details>
              <summary>About this export</summary>
              Storyboard JSON v1 contains shot text and timing for a compatible
              editor. Add visuals and audio there. For gameplay rules, use Game
              → Deliver → Export → Game JSON.
            </details>
          )}
        </div>
        {parsed ? (
          <ScreenplayDesk
            key={scene.id}
            text={scriptText!}
            parsed={parsed}
            viewer={viewer}
            speakers={speakers}
            change={(text) =>
              set({ ...source, script: { scene: scene.id, text } })
            }
          >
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
                    if (
                      !live ||
                      live.body !== scene.body ||
                      recent.current.source.script?.text !== scriptText
                    )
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
                if (
                  !s.latest.current.acts.some((a) =>
                    a.chapters.some((c) =>
                      c.scenes.some((x) => x.id === scene.id),
                    ),
                  )
                ) {
                  fail("The source scene was removed. Select another scene.");
                  return;
                }
                const lines = materialize(
                  parsed.beats,
                  scene.id,
                  s.p.entries,
                  s.p.categories,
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
            <button
              className="danger"
              onClick={async () => {
                if (
                  scriptText?.trim() &&
                  !(await ask({
                    title: "Discard screenplay draft?",
                    body: "Your original manuscript stays intact.",
                    confirm: "Discard draft",
                    danger: true,
                  }))
                )
                  return;
                set({ ...source, script: undefined });
              }}
            >
              Discard draft
            </button>
          </ScreenplayDesk>
        ) : (
          <div className="cut-preview">
            {incoming.length > 0 && (
              <section className="review-lines">
                <div className="flow">
                  <h3>Incoming dialogue</h3>
                  <small role="status">{pending.length} to review</small>
                  {safe.length > 0 && (
                    <button
                      className="secondary"
                      disabled={viewer || busy}
                      onClick={() => void accept(safe, true)}
                    >
                      Apply safe edits ({safe.length})
                    </button>
                  )}
                </div>
                <small>
                  The outgoing preview uses the project copy. Accept an edit to
                  update both. Staging and routes stay in the storyboard.
                </small>
                {incoming.map((c) => {
                  const keptHere = kept.has(decisionKey(c));
                  return (
                    <details key={decisionKey(c)} open={!keptHere}>
                      <summary>
                        {keptHere ? "Kept project wording" : c.status} · Shot{" "}
                        {c.shot}
                      </summary>
                      {c.status === "Conflict" && (
                        <small>
                          Both copies changed since the last exchange. Review
                          the wording before choosing.
                        </small>
                      )}
                      {c.status === "Unversioned" && (
                        <small>
                          No reliable shared revision. Check the two versions
                          manually.
                        </small>
                      )}
                      {c.status === "Repeated line" && (
                        <small>
                          Several shots share one source. A change will update
                          every matching shot.
                        </small>
                      )}
                      {index.get(c.id)?.character &&
                        index.get(c.id)?.speaker !== c.speaker && (
                          <small>
                            Changing the speaker will unlink the current Codex
                            character.
                          </small>
                        )}
                      <CompareWords item={c} />
                      <div className="flow">
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() => keep(c)}
                        >
                          {keptHere ? "Review again" : "Keep project wording"}
                        </button>
                        {!keptHere && (
                          <button
                            className="game-outline"
                            disabled={viewer || busy}
                            onClick={() => void accept([c])}
                          >
                            Use storyboard wording
                          </button>
                        )}
                      </div>
                    </details>
                  );
                })}
              </section>
            )}
            <div className="flow">
              <h3>{updating && count ? "Outgoing preview" : "Shot list"}</h3>
              <small role="status">
                {count} {count === 1 ? "shot" : "shots"}
                {count > 0 && " · about " + total + "s across all shots"}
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
                  <li key={i} id={"cut-shot-" + i} tabIndex={-1}>
                    <div className="flow">
                      <b>{shot.speaker || "Narration"}</b>
                      <small>
                        {shot.key ||
                          (dialogue && l
                            ? s.rows.find((r) => r.scene.id === l.scene)?.scene
                                .title
                            : shot.title)}
                      </small>
                      <small>
                        {Number(shotTime(shot).toFixed(1))}s ·{" "}
                        {stagingStatus(shot)}
                      </small>
                      {l && (
                        <button onClick={() => open(l)}>
                          {viewer ? "Inspect line" : "Edit line"}
                        </button>
                      )}
                      {shot.orchardScene &&
                        s.rows.some(
                          (r) => r.scene.id === shot.orchardScene,
                        ) && (
                          <button onClick={() => s.go(shot.orchardScene!)}>
                            View scene
                          </button>
                        )}
                    </div>
                    {review[i] && (
                      <small className="shot-state">
                        {review[i]}
                        {incoming.some(
                          (c) => c.shot === i + 1 && kept.has(decisionKey(c)),
                        )
                          ? " · Kept project wording"
                          : ""}
                      </small>
                    )}
                    {l?.emotion && <small> · {l.emotion}</small>}
                    {l?.sequence?.map((c) => (
                      <small className="shot-cue" key={c.id}>
                        {c.at}s · {c.kind} · {c.value}
                      </small>
                    ))}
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
                    {(dialogue || updating) && (
                      <div className="flow shot-links">
                        {(shot.routes?.length
                          ? shot.routes
                          : typeof shot.go === "string" && shot.go
                            ? [{ label: "Continue", dest: shot.go }]
                            : []
                        ).map(({ label, dest }, j) => {
                          const number = shotNumbers.get(dest);
                          return !number || dest === "END" ? (
                            <small key={j}>
                              {label} →{" "}
                              {dest === "END" ? "End" : "Missing destination"}
                            </small>
                          ) : (
                            <button
                              key={j}
                              onClick={() => {
                                const target = document.getElementById(
                                  "cut-shot-" + (number - 1),
                                );
                                target?.focus({ preventScroll: true });
                                target?.scrollIntoView({ block: "center" });
                              }}
                            >
                              {label} → Shot {number}
                            </button>
                          );
                        })}
                      </div>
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
