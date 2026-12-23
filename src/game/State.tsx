import { Plus, Trash2 } from "lucide-react";
import type { Game, Variable } from "../../shared/model";
import { variableUsages } from "../../shared/game";
import type { Studio } from "../store";
import { CodeKey, type CodeKeys } from "./CodeKey";
import { NumberField } from "../NumberField";
import { Picker } from "../Picker";
import type { Edit } from "./edit";
import { plural, t } from "../i18n";
/**
 * Variable kinds with the hint shown beside the kind selector. The kind is
 * saved in English.
 */
// i18n: keys, Number, Flag, Item, Knowledge, Friendship, Romance, Reputation
const variableKinds: Record<string, string> = {
  Number: "Any count or score.",
  Flag: "0 is off and 1 is on.",
  Item: "How many the chosen character carries. Require a value above 0 to check they have it.",
  Knowledge:
    "A fact the chosen character holds. Set it to 1 when learned and require a value above 0 to gate a response.",
  Friendship: "How close the player is to the chosen character.",
  Romance: "Romantic interest between the player and the chosen character.",
  Reputation: "How the chosen character or group regards the player.",
};
export function State({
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
  const { retitle, setKey, newVariable } = keys;
  const viewer = s.user.role === "viewer";
  return (
    <div className="stack game-state">
      <div>
        <h2>{t("Game state")}</h2>
        <p className="game-intro">
          {t(
            "Variables are numbers your choices change and your conditions check. Use 0 and 1 for on/off flags.",
          )}
        </p>
      </div>
      {!g.variables.length ? (
        <div className="empty-state">
          <h3>{t("No variables yet")}</h3>
          <p>
            {t(
              "Track trust, coins, items carried or facts a character knows. Add an effect to a choice to change a variable, and a condition to require a value before a choice appears.",
            )}
          </p>
          <button className="primary" onClick={newVariable} disabled={viewer}>
            <Plus />
            {t("New variable")}
          </button>
        </div>
      ) : (
        <>
          {!viewer && (
            <button onClick={newVariable}>
              <Plus />
              {t("New variable")}
            </button>
          )}
          <fieldset className="detail-controls stack" disabled={viewer}>
            {g.variables.map((v) => {
              // By ID: the order can change on another device at any time.
              const own = (fn: (v: Variable, g: Game) => void) =>
                edit((g) => {
                  const live = g.variables.find((x) => x.id === v.id);
                  if (live) fn(live, g);
                });
              const change = (fields: Partial<Variable>) =>
                own((live) => Object.assign(live, fields));
              const usages = variableUsages(g, v.id, t);
              return (
                <section key={v.id} id={"record-" + v.id} className="variable">
                  <div className="flow">
                    <input
                      aria-label={t("Variable name")}
                      placeholder={t("Variable name")}
                      value={v.title}
                      onChange={(e) =>
                        own((live, g) =>
                          retitle(g.variables, live, e.target.value, "var"),
                        )
                      }
                    />
                    <select
                      aria-label={t("Type")}
                      aria-describedby={"kind-" + v.id}
                      value={v.kind}
                      onChange={(e) => change({ kind: e.target.value })}
                    >
                      {[
                        ...new Set([...Object.keys(variableKinds), v.kind]),
                      ].map((x) => (
                        <option key={x} value={x}>
                          {t(x)}
                        </option>
                      ))}
                    </select>
                    <Picker
                      label={t("Character")}
                      value={v.character}
                      blank={t("Global")}
                      missing={t("Missing entry")}
                      items={s.p.entries}
                      itemKey={(e) => e.id}
                      text={(e) => e.title}
                      words={(e) => e.aliases.join(" ")}
                      onChange={(character) => change({ character })}
                    />
                    <label>
                      {t("Initial value")}
                      <NumberField
                        step="any"
                        value={v.initial}
                        onChange={(initial) => change({ initial })}
                      />
                    </label>
                    <button
                      aria-label={t("Remove variable")}
                      title={
                        usages.length
                          ? t("Used by {names}", {
                              names: usages.slice(0, 6).join("; "),
                            })
                          : t("Remove variable")
                      }
                      disabled={!!usages.length}
                      onClick={() =>
                        s.undoable(t("Variable deleted"), (p) => {
                          if (p.game)
                            p.game.variables = p.game.variables.filter(
                              (x) => x.id !== v.id,
                            );
                        })
                      }
                    >
                      <Trash2 />
                    </button>
                  </div>
                  <CodeKey
                    list={g.variables}
                    item={v}
                    label={t("Code key")}
                    prefix="var"
                    save={(key) => own((live) => setKey(live, key))}
                  />
                  <small id={"kind-" + v.id}>
                    {variableKinds[v.kind] && t(variableKinds[v.kind])}
                  </small>
                  {usages.length > 0 && (
                    <small>
                      {plural(usages.length, {
                        one: "Used by {n} rule. Remove it to delete this variable.",
                        other:
                          "Used by {n} rules. Remove them to delete this variable.",
                      })}
                    </small>
                  )}
                </section>
              );
            })}
          </fieldset>
        </>
      )}
    </div>
  );
}
