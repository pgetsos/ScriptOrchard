import { useState } from "react";
import type {
  TranslationChange,
  TranslationPlan,
} from "../../shared/localization";
import { number, plural, t } from "../i18n";

const shownRows = 200;

function Rows({
  list,
  children,
}: {
  list: TranslationChange[];
  children: (change: TranslationChange) => React.ReactNode;
}) {
  return (
    <div className="import-changes">
      {list.slice(0, shownRows).map((c) => (
        <div key={c.id + "/" + c.language}>{children(c)}</div>
      ))}
      {list.length > shownRows && (
        <small>
          {plural(list.length - shownRows, {
            one: "{n} more not shown.",
            other: "{n} more not shown.",
          })}
        </small>
      )}
    </div>
  );
}
/** What a file from a translator changes, before any translation changes. */
export function TranslationImport({
  name,
  plan,
  readOnly,
  apply,
  cancel,
}: {
  name: string;
  plan: TranslationPlan;
  readOnly: boolean;
  apply: (changes: TranslationChange[]) => void;
  cancel: () => void;
}) {
  const [broken, takeBroken] = useState(false);
  const added = plan.changes.filter((c) => c.kind === "new").length;
  const outdated = plan.changes.filter((c) => c.outdated).length;
  const long = plan.changes.filter((c) => c.over).length;
  const changes = broken ? [...plan.changes, ...plan.broken] : plan.changes;
  return (
    <section
      className="translation-import"
      aria-label={t("Translation import")}
    >
      <h3>{t("Review {name}", { name })}</h3>
      <p role="status">
        {[
          t("{n} new", { n: added }),
          t("{n} changed", { n: plan.changes.length - added }),
          t("{n} unchanged", { n: plan.unchanged }),
          plural(plan.unknown.length, {
            one: "{n} unknown ID",
            other: "{n} unknown IDs",
          }),
          plan.skipped > 0 &&
            plural(plan.skipped, {
              one: "{n} handoff skipped",
              other: "{n} handoffs skipped",
            }),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <small>
        {t("Languages: {names}", { names: plan.languages.join(", ") })}
      </small>
      {plan.notes.map((note) => (
        <small key={note}>{note}</small>
      ))}
      {outdated > 0 && (
        <small>
          {plural(outdated, {
            one: "{n} translation was made from older source wording. Localization marks it for review.",
            other:
              "{n} translations were made from older source wording. Localization marks them for review.",
          })}
        </small>
      )}
      {long > 0 && (
        <small>
          {plural(long, {
            one: "{n} translation is longer than the file allows. The list says which.",
            other:
              "{n} translations are longer than the file allows. The list says which.",
          })}
        </small>
      )}
      {plan.ignored.length > 0 && (
        <small>
          {t("Ignored columns: {names}", {
            names: plan.ignored.slice(0, 20).join(", "),
          })}
        </small>
      )}
      {plan.duplicates.length > 0 && (
        <small>
          {plural(plan.duplicates.length, {
            one: "Ignored repeated rows for {n} ID.",
            other: "Ignored repeated rows for {n} IDs.",
          })}
        </small>
      )}
      {plan.held.length > 0 && (
        <details open>
          <summary>
            {t("Kept as they are, because the source changed")} (
            {number(plan.held.length)})
          </summary>
          <small>
            {t(
              "These lines got new wording after the file was made. Your translations stay. Copy what you need from here.",
            )}
          </small>
          <Rows list={plan.held}>
            {(c) => (
              <>
                <small>
                  {c.language} · {c.label}
                </small>
                <small>
                  {t("Translated from: {text}", { text: c.source })}
                </small>
                <span>{t("In your project: {text}", { text: c.before })}</span>
                <span>{t("In the file: {text}", { text: c.after })}</span>
              </>
            )}
          </Rows>
        </details>
      )}
      {plan.broken.length > 0 && (
        <details open>
          <summary>
            {t("Variables or formatting are broken")} (
            {number(plan.broken.length)})
          </summary>
          <small>
            {t(
              "These are left out unless you decide otherwise. The game could show them wrong.",
            )}
          </small>
          <Rows list={plan.broken}>
            {(c) => (
              <>
                <small>
                  {c.language} · {c.label}
                </small>
                <small className="rule-missing">
                  {c.problems!.join(". ")}.
                </small>
                <ins>{c.after}</ins>
              </>
            )}
          </Rows>
          <label className="check">
            <input
              type="checkbox"
              checked={broken}
              onChange={(e) => takeBroken(e.target.checked)}
            />
            {t("Import these too")}
          </label>
        </details>
      )}
      {plan.unknown.length > 0 && (
        <details>
          <summary>
            {t("Unknown IDs")} ({number(plan.unknown.length)})
          </summary>
          <small>
            {t(
              "These rows match no line, player choice or speaker name and will be skipped.",
            )}
          </small>
          <ul>
            {plan.unknown.slice(0, 50).map((x, i) => (
              <li key={i}>
                <code>{x}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
      {plan.changes.length > 0 ? (
        <details open>
          <summary>
            {t("Changes")} ({number(plan.changes.length)})
          </summary>
          <Rows list={plan.changes}>
            {(c) => (
              <>
                <small>
                  {[
                    c.language,
                    c.kind === "new"
                      ? t("New", {}, "translation")
                      : t("Changed", {}, "translation"),
                    c.outdated && t("older source"),
                    c.over &&
                      plural(c.over, {
                        one: "{n} character too long",
                        other: "{n} characters too long",
                      }),
                    c.label,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                {c.before && <del>{c.before}</del>}
                <ins>{c.after}</ins>
              </>
            )}
          </Rows>
        </details>
      ) : (
        <p>
          {plan.held.length || plan.broken.length
            ? t("There is nothing else to import.")
            : t(
                "Nothing to import. Every translation in the file already matches.",
              )}
        </p>
      )}
      <div className="flow">
        <button
          className="primary"
          disabled={readOnly || !changes.length}
          onClick={() => apply(changes)}
        >
          {plural(changes.length, {
            one: "Apply {n} translation",
            other: "Apply {n} translations",
          })}
        </button>
        <button onClick={cancel}>{t("Cancel import")}</button>
      </div>
    </section>
  );
}
