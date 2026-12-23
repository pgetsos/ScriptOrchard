import { Plus, Trash2 } from "lucide-react";
import type { Choice, Game } from "../../shared/model";
import { ConditionList, VariableSelect } from "../Conditions";
import { NumberField } from "../NumberField";
import { t } from "../i18n";
/** What an effect does. Saved in English. */
// i18n
const operations = ["set", "add"];
type Rules = Pick<Choice, "conditions" | "effects">;
export function Logic({
  g,
  data,
  change,
}: {
  g: Game;
  data: Rules;
  change: (a: Rules, undo?: string) => void;
}) {
  const effects = data.effects;
  return (
    <details className="rules">
      <summary>
        {t("Conditions ({conditions}) and effects ({effects})", {
          conditions: data.conditions.length,
          effects: data.effects.length,
        })}
      </summary>
      {!g.variables.length && (
        <small>{t("Create a state variable first.")}</small>
      )}
      <div>
        <ConditionList
          g={g}
          rules={data.conditions}
          set={(conditions, undo) => change({ ...data, conditions }, undo)}
          labels={{
            variable: t("Variable"),
            value: t("Value"),
            add: t("Add condition"),
            icon: true,
          }}
        />
      </div>
      <div>
        {effects.map((r, i) => {
          function patch(obj: Partial<Rules["effects"][number]>) {
            change({
              ...data,
              effects: effects.map((x, j) => (j === i ? { ...x, ...obj } : x)),
            });
          }
          return (
            <div className="flow" key={i}>
              <VariableSelect
                g={g}
                label={t("Variable")}
                value={r.variable}
                onChange={(variable) => patch({ variable })}
              />
              <select
                aria-label={t("Operator")}
                value={r.op}
                onChange={(e) => patch({ op: e.target.value as typeof r.op })}
              >
                {operations.map((o) => (
                  <option key={o} value={o}>
                    {t(o)}
                  </option>
                ))}
              </select>
              <NumberField
                aria-label={t("Value")}
                step="any"
                value={r.value}
                onChange={(value) => patch({ value })}
              />
              <button
                title={t("Remove effect")}
                aria-label={t("Remove effect")}
                onClick={() =>
                  change(
                    {
                      ...data,
                      effects: effects.filter((_, j) => j !== i),
                    },
                    t("Effect removed"),
                  )
                }
              >
                <Trash2 />
              </button>
            </div>
          );
        })}
        <button
          disabled={!g.variables.length}
          onClick={() =>
            change({
              ...data,
              effects: [
                ...effects,
                { variable: g.variables[0].id, op: "add", value: 1 },
              ],
            })
          }
        >
          <Plus />
          {t("Add effect")}
        </button>
      </div>
    </details>
  );
}
