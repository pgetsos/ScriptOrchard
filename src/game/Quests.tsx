import { Plus, Trash2 } from "lucide-react";
import type { Game, Quest } from "../../shared/model";
import { Objectives } from "../Events";
import type { Studio } from "../store";
import { Canvas } from "./Canvas";
import { CodeKey, type CodeKeys } from "./CodeKey";
import { Logic } from "./Logic";
import type { Edit } from "./edit";
import { t } from "../i18n";
export function Quests({
  s,
  g,
  edit,
  keys,
}: {
  s: Studio;
  g: Game;
  edit: Edit;
  keys: CodeKeys;
}) {
  const { retitle, setKey, newQuest } = keys;
  const viewer = s.user.role === "viewer";
  return (
    <div className="stack">
      {!g.quests.length ? (
        <div className="empty-state">
          <h3>{t("No quests yet")}</h3>
          <p>
            {t(
              "Quests track what the player is working toward. Give each one objectives and steps, prerequisites and rewards, rules that make it fail, and choose which player choices complete it.",
            )}
          </p>
          <button className="primary" onClick={newQuest} disabled={viewer}>
            <Plus />
            {t("New quest")}
          </button>
        </div>
      ) : (
        <>
          <details>
            <summary>{t("Quest dependency graph")}</summary>
            <Canvas quests edit={edit} g={g} readOnly={viewer} />
          </details>
          {!viewer && (
            <button onClick={newQuest}>
              <Plus />
              {t("New quest")}
            </button>
          )}
        </>
      )}
      <fieldset className="detail-controls stack" disabled={viewer}>
        {g.quests.map((q) => {
          // By ID: the order can change on another device at any time.
          const own = (fn: (q: Quest, g: Game) => void, undo?: string) =>
            edit((g) => {
              const live = g.quests.find((x) => x.id === q.id);
              if (live) fn(live, g);
            }, undo);
          const change = (fields: Partial<Quest>, undo?: string) =>
            own((live) => Object.assign(live, fields), undo);
          const used =
            g.quests.some((x) => x.dependencies.includes(q.id)) ||
            g.lines.some((l) => l.choices.some((c) => c.quest === q.id));
          return (
            <section key={q.id} id={"record-" + q.id}>
              <h2 className="sr-only">{q.title || t("Untitled quest")}</h2>
              <label>
                {t("Quest title")}
                <input
                  value={q.title}
                  onChange={(e) =>
                    own((live, g) =>
                      retitle(g.quests, live, e.target.value, "quest"),
                    )
                  }
                />
              </label>
              <CodeKey
                list={g.quests}
                item={q}
                label={t("Quest code key")}
                prefix="quest"
                save={(key) => own((live) => setKey(live, key))}
              />
              {(["objectives", "requirements", "rewards"] as const).map((k) => (
                <label key={k}>
                  {
                    {
                      objectives: t("Objectives"),
                      requirements: t("Prerequisites"),
                      rewards: t("Rewards"),
                    }[k]
                  }
                  <textarea
                    value={q[k]}
                    onChange={(e) => change({ [k]: e.target.value })}
                  />
                </label>
              ))}
              <Objectives g={g} q={q} set={change} />
              <h3>{t("Required quests")}</h3>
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
                    {x.title || t("Untitled quest")}
                  </label>
                ))}
              <Logic g={g} data={q} change={change} />
              <button
                className="danger"
                disabled={used}
                title={
                  used
                    ? t(
                        "Another quest requires this one or a choice completes it.",
                      )
                    : undefined
                }
                onClick={() =>
                  s.undoable(t("Quest deleted"), (p) => {
                    if (p.game)
                      p.game.quests = p.game.quests.filter(
                        (x) => x.id !== q.id,
                      );
                  })
                }
              >
                <Trash2 />
                {t("Delete quest")}
              </button>
            </section>
          );
        })}
      </fieldset>
    </div>
  );
}
