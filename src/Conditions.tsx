import { Plus, Trash2 } from "lucide-react";
import type { Comparison, Condition, Game } from "../shared/model";
import { NumberField } from "./NumberField";
import { Picker } from "./Picker";
import { t } from "./i18n";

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
      <Picker
        label={label}
        value={value}
        missing={t("Missing variable")}
        items={g.variables}
        itemKey={(v) => v.id}
        text={(v) => v.title || v.key || t("Untitled variable")}
        words={(v) => v.key ?? ""}
        onChange={onChange}
      />
      {missing && (
        <small className="rule-missing">{t("Missing variable")}</small>
      )}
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
        aria-label={t("Operator")}
        value={rule.op}
        onChange={(e) => change({ op: e.target.value as Comparison["op"] })}
      >
        {operators.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
      <NumberField
        aria-label={labels.value}
        step="any"
        value={rule.value}
        onChange={(value) => change({ value })}
      />
      {labels.icon ? (
        <button
          title={t("Remove rule")}
          aria-label={t("Remove rule")}
          onClick={remove}
        >
          <Trash2 />
        </button>
      ) : (
        <button onClick={remove}>{t("Remove rule")}</button>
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
  set: (rules: Condition[], undo?: string) => void;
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
        const replace = (next: Condition, undo?: string) =>
          set(
            rules.map((x, j) => (j === i ? next : x)),
            undo,
          );
        const remove = (undo: string) =>
          set(
            rules.filter((_, j) => j !== i),
            undo,
          );
        if (!("any" in r))
          return (
            <Row
              key={i}
              g={g}
              rule={r}
              labels={labels}
              change={(fields) => replace({ ...r, ...fields })}
              remove={() => remove(t("Rule removed"))}
            />
          );
        return (
          <fieldset className="rule-group" key={i}>
            <legend>{t("Any one of these")}</legend>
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
                  r.any.length > 1
                    ? replace(
                        { any: r.any.filter((_, m) => m !== k) },
                        t("Rule removed"),
                      )
                    : remove(t("Rule removed"))
                }
              />
            ))}
            <div className="flow">
              <button
                disabled={!g.variables.length}
                onClick={() => replace({ any: [...r.any, fresh()] })}
              >
                {t("Add alternative")}
              </button>
              <button onClick={() => remove(t("OR group removed"))}>
                {t("Remove OR group")}
              </button>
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
          title={t("Holds when any one of its rules holds")}
          onClick={() => set([...rules, { any: [fresh(), fresh()] }])}
        >
          {t("Add OR group")}
        </button>
      </div>
    </>
  );
}
