import { useState } from "react";
import type {
  TranslationChange,
  TranslationPlan,
} from "../../shared/localization";

const shownRows = 200;
const count = (n: number, one: string, many: string) =>
  n + " " + (n === 1 ? one : many);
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
        <small>{list.length - shownRows} more not shown.</small>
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
    <section className="translation-import" aria-label="Translation import">
      <h3>Review {name}</h3>
      <p role="status">
        {added} new · {plan.changes.length - added} changed · {plan.unchanged}{" "}
        unchanged · {count(plan.unknown.length, "unknown ID", "unknown IDs")}
        {plan.skipped > 0 &&
          " · " + count(plan.skipped, "handoff", "handoffs") + " skipped"}
      </p>
      <small>Languages: {plan.languages.join(", ")}</small>
      {plan.notes.map((note) => (
        <small key={note}>{note}</small>
      ))}
      {outdated > 0 && (
        <small>
          {outdated} {outdated === 1 ? "translation was" : "translations were"}{" "}
          made from older source wording. Localization marks them for review.
        </small>
      )}
      {long > 0 && (
        <small>
          {count(long, "translation is", "translations are")} longer than the
          file allows. The list says which.
        </small>
      )}
      {plan.ignored.length > 0 && (
        <small>Ignored columns: {plan.ignored.slice(0, 20).join(", ")}</small>
      )}
      {plan.duplicates.length > 0 && (
        <small>
          Ignored repeated rows for {count(plan.duplicates.length, "ID", "IDs")}
          .
        </small>
      )}
      {plan.held.length > 0 && (
        <details open>
          <summary>
            Kept as they are, because the source changed ({plan.held.length})
          </summary>
          <small>
            These lines got new wording after the file was made. Your
            translations stay. Copy what you need from here.
          </small>
          <Rows list={plan.held}>
            {(c) => (
              <>
                <small>
                  {c.language} · {c.label}
                </small>
                <small>Translated from: {c.source}</small>
                <span>In your project: {c.before}</span>
                <span>In the file: {c.after}</span>
              </>
            )}
          </Rows>
        </details>
      )}
      {plan.broken.length > 0 && (
        <details open>
          <summary>
            Variables or formatting are broken ({plan.broken.length})
          </summary>
          <small>
            These are left out unless you decide otherwise. The game could show
            them wrong.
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
            Import these too
          </label>
        </details>
      )}
      {plan.unknown.length > 0 && (
        <details>
          <summary>Unknown IDs ({plan.unknown.length})</summary>
          <small>
            These rows match no line, player choice or speaker name and will be
            skipped.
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
          <summary>Changes ({plan.changes.length})</summary>
          <Rows list={plan.changes}>
            {(c) => (
              <>
                <small>
                  {c.language} · {c.kind === "new" ? "New" : "Changed"}
                  {c.outdated && " · older source"}
                  {c.over &&
                    " · " +
                      count(c.over, "character", "characters") +
                      " too long"}{" "}
                  · {c.label}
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
            ? "There is nothing else to import."
            : "Nothing to import. Every translation in the file already matches."}
        </p>
      )}
      <div className="flow">
        <button
          className="primary"
          disabled={readOnly || !changes.length}
          onClick={() => apply(changes)}
        >
          Apply {count(changes.length, "translation", "translations")}
        </button>
        <button onClick={cancel}>Cancel import</button>
      </div>
    </section>
  );
}
