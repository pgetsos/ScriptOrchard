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
import { plural, t } from "../i18n";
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
      aria-label={t("Selected line details")}
    >
      <div className="detail-heading">
        <h3>{t("Line details")}</h3>
        <button aria-label={t("Close line details")} onClick={closeDetails}>
          <PanelRightClose />
        </button>
      </div>
      {previous.length > 0 && (
        <div className="flow">
          {previous.map((l) => (
            <button
              key={l.id}
              aria-label={t("Previous line") + " · " + display(l)}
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
            {t("Missing character. Choose a speaker to relink this line.")}
          </small>
        )}
      <div className="line-meta">
        <Speaker
          key={current.id}
          s={s}
          line={current}
          patch={patch}
          id="line-speaker"
          label={t("Speaker")}
          offerCodex
          next="line-text"
        />
        <label>
          {t("Interaction")}
          <select
            disabled={viewer}
            value={current.kind}
            onChange={(e) => patch({ kind: e.target.value })}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {t(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Scene")}
          <Picker
            label={t("Scene")}
            disabled={viewer}
            value={current.scene}
            blank={t("Any scene")}
            missing={t("Missing scene")}
            items={s.rows}
            itemKey={(r) => r.scene.id}
            text={sceneName}
            onChange={(scene) => patch({ scene })}
          />
        </label>
      </div>
      <label>
        {t("Spoken line")}
        <textarea
          key={current.id}
          aria-label={t("Spoken line")}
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
          {plural(Array.from(current.text).length, {
            one: "{n} character",
            other: "{n} characters",
          })}
        </small>
        <button
          aria-label={t("Preview conversation in Cutscenes")}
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
          {t("Cutscenes")}
        </button>
      </div>
      <div className="flow choice-bar">
        <h3 className="grow">{t("Player choices")}</h3>
        {!viewer && !current.choices.length && (
          <button className="primary" onClick={() => follow()}>
            <Plus />
            {t("Add next line")}
          </button>
        )}
        <button
          data-add-choice=""
          disabled={viewer}
          onClick={() => patch({ choices: [...current.choices, choice()] })}
        >
          <Plus />
          {t("Add choice")}
        </button>
        <button onClick={suggest} disabled={viewer}>
          <Sparkles />
          {t("Suggest branches")}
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
              <strong>{t("Handoff")}</strong>
            ) : (
              <label htmlFor={"detail-answer-" + c.id}>
                {t("Player response")}
              </label>
            )}
            <div className="flow">
              {auto ? (
                <small className="grow">
                  {t(
                    "Continues to the next line without a player choice. The game shows its own Next control.",
                  )}
                </small>
              ) : (
                <input
                  id={"detail-answer-" + c.id}
                  readOnly={viewer}
                  className="response"
                  aria-label={t("Player response")}
                  placeholder={t("Player response")}
                  value={c.text}
                  onChange={(e) => change({ text: e.target.value })}
                />
              )}
              <button
                title={t("Remove choice")}
                disabled={viewer}
                onClick={() =>
                  s.undoable(t("Choice removed"), (p) => {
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
                {t("Continue without a player choice")}
              </label>
            )}
            <div className="next-turn">
              <label>
                {t("Next line")}
                <Picker
                  label={t("Next line")}
                  disabled={viewer}
                  value={c.target}
                  blank={t("End")}
                  missing={t("Missing line")}
                  items={g.lines}
                  itemKey={(l) => l.id}
                  text={display}
                  words={lineWords}
                  onChange={(target) => change({ target })}
                />
              </label>
              {target ? (
                <button className="game-outline" onClick={() => open(target)}>
                  {t("Open reply")}
                  <ArrowRight />
                </button>
              ) : (
                <button
                  className="game-outline"
                  disabled={viewer || !!c.target}
                  onClick={() => follow(c)}
                >
                  <MessagesSquare />
                  {t("Create reply")}
                </button>
              )}
            </div>
            <div className="twins">
              <label>
                {t("Consequence")}
                <input
                  value={c.consequence}
                  readOnly={viewer}
                  onChange={(e) => change({ consequence: e.target.value })}
                />
              </label>
              <label>
                {t("Complete quest")}
                <select
                  value={c.quest}
                  disabled={viewer}
                  onChange={(e) => change({ quest: e.target.value })}
                >
                  <option value="">{t("None")}</option>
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
        <Menu label={t("More line actions")}>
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
                    () => notify(t("Line ID copied")),
                    () =>
                      notify(t("Couldn’t copy the line ID."), {
                        tone: "error",
                      }),
                  );
                }}
              >
                <Copy /> {t("Copy line ID")}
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
                  s.undoable(t("Line deleted"), (p) => {
                    if (!p.game) return;
                    p.game.lines = p.game.lines.filter((l) => l.id !== gone);
                    for (const l of p.game.lines)
                      for (const c of l.choices)
                        if (c.target === gone) c.target = "";
                  });
                }}
              >
                <Trash2 /> {t("Delete line")}
              </button>
            </>
          )}
        </Menu>
      </div>
    </aside>
  );
}
