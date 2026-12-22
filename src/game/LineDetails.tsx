import {
  ArrowLeft,
  ArrowRight,
  Clapperboard,
  Copy,
  MessagesSquare,
  PanelRightClose,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { Choice, Game, Line } from "../../shared/model";
import { choice, isAuto } from "../../shared/game";
import { sceneName } from "../Cutscenes";
import { Director } from "../Director";
import { Sequence } from "../Events";
import type { Studio } from "../store";
import { Menu, notify } from "../ui";
import { Logic } from "./Logic";
import { Speaker } from "./Speaker";
import { Voice } from "./Voice";
import { Picker } from "../Picker";
import { display, kinds, lineWords } from "./labels";
export function LineDetails({
  s,
  g,
  line: current,
  startLine,
  previous,
  names,
  patch,
  select,
  open,
  follow,
  suggest,
  closeDetails,
}: {
  s: Studio;
  g: Game;
  line: Line;
  startLine: Line;
  previous: Line[];
  /** Scene names by id. */
  names: Map<string, string>;
  patch: (fields: Partial<Line>, undo?: string) => void;
  select: (id: string) => void;
  open: (l: Line) => void;
  follow: (branch?: Choice) => void;
  suggest: () => void;
  closeDetails: () => void;
}) {
  const viewer = s.user.role === "viewer";
  const { source, setSource } = s;
  return (
    <aside
      className="line-editor orchard-inspector stack"
      aria-label="Selected line details"
    >
      <div className="detail-heading">
        <h3>Line details</h3>
        <button aria-label="Close line details" onClick={closeDetails}>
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
          <Picker
            label="Scene"
            disabled={viewer}
            value={current.scene}
            blank="Any scene"
            missing="Missing scene"
            items={s.rows}
            itemKey={(r) => r.scene.id}
            text={sceneName}
            onChange={(scene) => patch({ scene })}
          />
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
            document.querySelector(".game.scroll")?.scrollTo(0, 0);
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
          onClick={() => patch({ choices: [...current.choices, choice()] })}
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
        function change(data: Partial<Choice>, undo?: string) {
          patch(
            {
              choices: current.choices.map((x) =>
                x === c ? { ...c, ...data } : x,
              ),
            },
            undo,
          );
        }
        const auto = isAuto(c, current);
        return (
          <div key={c.id} className="choice">
            {auto ? (
              <strong>Handoff</strong>
            ) : (
              <label htmlFor={"detail-answer-" + c.id}>Player response</label>
            )}
            <div className="flow">
              {auto ? (
                <small className="grow">
                  Continues to the next line without a player choice. The game
                  shows its own Next control.
                </small>
              ) : (
                <input
                  id={"detail-answer-" + c.id}
                  readOnly={viewer}
                  aria-label="Player response"
                  placeholder="Player response"
                  value={c.text}
                  onChange={(e) => change({ text: e.target.value })}
                />
              )}
              <button
                title="Remove choice"
                disabled={viewer}
                onClick={() =>
                  s.undoable("Choice removed", (p) => {
                    const l = p.game?.lines.find((x) => x.id === current.id);
                    if (l) l.choices = l.choices.filter((x) => x.id !== c.id);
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
                  onChange={(e) => change({ auto: e.target.checked })}
                />
                Continue without a player choice
              </label>
            )}
            <div className="next-turn">
              <label>
                Next line
                <Picker
                  label="Next line"
                  disabled={viewer}
                  value={c.target}
                  blank="End"
                  missing="Missing line"
                  items={g.lines}
                  itemKey={(l) => l.id}
                  text={display}
                  words={lineWords}
                  onChange={(target) => change({ target })}
                />
              </label>
              {target ? (
                <button className="game-outline" onClick={() => open(target)}>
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
                  onChange={(e) => change({ consequence: e.target.value })}
                />
              </label>
              <label>
                Complete quest
                <select
                  value={c.quest}
                  disabled={viewer}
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
            <fieldset className="detail-controls" disabled={viewer}>
              <Logic g={g} data={c} change={change} />
            </fieldset>
          </div>
        );
      })}
      <fieldset className="line-options detail-controls" disabled={viewer}>
        <Sequence
          key={"sequence:" + current.id}
          s={s}
          g={g}
          line={current}
          patch={patch}
        />
        <Director key={"d" + current.id} g={g} line={current} patch={patch} />
        <Voice key={"voice:" + current.id} line={current} patch={patch} />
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
                    p.game.lines = p.game.lines.filter((l) => l.id !== gone);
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
  );
}
