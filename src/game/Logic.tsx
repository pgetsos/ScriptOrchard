import { Plus, Trash2 } from "lucide-react";
import type { Choice, Game } from "../../shared/model";
import { ConditionList, VariableSelect } from "../Conditions";
import { NumberField } from "../NumberField";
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
        Conditions ({data.conditions.length}) and effects ({data.effects.length}
        )
      </summary>
      {!g.variables.length && <small>Create a state variable first.</small>}
      <div>
        <ConditionList
          g={g}
          rules={data.conditions}
          set={(conditions, undo) => change({ ...data, conditions }, undo)}
          labels={{
            variable: "Variable",
            value: "Value",
            add: "Add condition",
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
                label="Variable"
                value={r.variable}
                onChange={(variable) => patch({ variable })}
              />
              <select
                aria-label="Operator"
                value={r.op}
                onChange={(e) => patch({ op: e.target.value as typeof r.op })}
              >
                {["set", "add"].map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
              <NumberField
                aria-label="Value"
                step="any"
                value={r.value}
                onChange={(value) => patch({ value })}
              />
              <button
                title="Remove effect"
                aria-label="Remove effect"
                onClick={() =>
                  change(
                    {
                      ...data,
                      effects: effects.filter((_, j) => j !== i),
                    },
                    "Effect removed",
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
          Add effect
        </button>
      </div>
    </details>
  );
}
