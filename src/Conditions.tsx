import { Plus, Trash2 } from "lucide-react";
import type { Comparison, Condition, Game } from "../server/model";

const operators = ["=", "!=", ">=", "<=", ">", "<"] as const;

/**
 * Pick a state variable. A reference to a deleted variable stays visible as
 * "Missing variable" instead of silently showing the first variable.
 */
export function VariableSelect({
  g,
  value,
  label,
  onChange,
}: {
  g: Game;
  value: string;
  label: string;
  onChange: (id: string) => void;
}) {
  const missing = !g.variables.some((v) => v.id === value);
  return (
    <>
      <select
        aria-label={label}
        aria-invalid={missing || undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {missing && (
          <option value={value} disabled>
            Missing variable
          </option>
        )}
        {g.variables.map((v) => (
          <option key={v.id} value={v.id}>
            {v.title || v.key || "Untitled variable"}
          </option>
        ))}
      </select>
      {missing && <small className="rule-missing">Missing variable</small>}
    </>
  );
}

type Labels = {
  variable: string;
  value: string;
  add: string;
  /** Show the remove action as an icon button. */
  icon?: boolean;
};

function Row({
  g,
  rule,
  labels,
  change,
  remove,
}: {
  g: Game;
  rule: Comparison;
  labels: Labels;
  change: (fields: Partial<Comparison>) => void;
  remove: () => void;
}) {
  return (
    <div className="flow">
      <VariableSelect
        g={g}
        value={rule.variable}
        label={labels.variable}
        onChange={(variable) => change({ variable })}
      />
      <select
        aria-label="Operator"
        value={rule.op}
        onChange={(e) => change({ op: e.target.value as Comparison["op"] })}
      >
        {operators.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
      <input
        aria-label={labels.value}
        type="number"
        value={rule.value}
        onChange={(e) => change({ value: +e.target.value })}
      />
      {labels.icon ? (
        <button title="Remove rule" aria-label="Remove rule" onClick={remove}>
          <Trash2 />
        </button>
      ) : (
        <button onClick={remove}>Remove rule</button>
      )}
    </div>
  );
}

/**
 * Conditions that must all hold. An OR group holds when any one of its
 * comparisons holds.
 */
export function ConditionList({
  g,
  rules,
  set,
  labels,
}: {
  g: Game;
  rules: Condition[];
  set: (rules: Condition[]) => void;
  labels: Labels;
}) {
  const fresh = (): Comparison => ({
    variable: g.variables[0]?.id ?? "",
    op: ">=",
    value: 1,
  });
  return (
    <>
      {rules.map((r, i) => {
        const replace = (next?: Condition) =>
          set(
            next
              ? rules.map((x, j) => (j === i ? next : x))
              : rules.filter((_, j) => j !== i),
          );
        if (!("any" in r))
          return (
            <Row
              key={i}
              g={g}
              rule={r}
              labels={labels}
              change={(fields) => replace({ ...r, ...fields })}
              remove={() => replace()}
            />
          );
        return (
          <fieldset className="rule-group" key={i}>
            <legend>Any one of these</legend>
            {r.any.map((alt, k) => (
              <Row
                key={k}
                g={g}
                rule={alt}
                labels={labels}
                change={(fields) =>
                  replace({
                    any: r.any.map((x, m) =>
                      m === k ? { ...x, ...fields } : x,
                    ),
                  })
                }
                remove={() =>
                  replace(
                    r.any.length > 1
                      ? { any: r.any.filter((_, m) => m !== k) }
                      : undefined,
                  )
                }
              />
            ))}
            <div className="flow">
              <button
                disabled={!g.variables.length}
                onClick={() => replace({ any: [...r.any, fresh()] })}
              >
                Add alternative
              </button>
              <button onClick={() => replace()}>Remove OR group</button>
            </div>
          </fieldset>
        );
      })}
      <div className="flow">
        <button
          disabled={!g.variables.length}
          onClick={() => set([...rules, fresh()])}
        >
          {labels.icon && <Plus />}
          {labels.add}
        </button>
        <button
          disabled={!g.variables.length}
          title="Holds when any one of its rules holds"
          onClick={() => set([...rules, { any: [fresh(), fresh()] }])}
        >
          Add OR group
        </button>
      </div>
    </>
  );
}
