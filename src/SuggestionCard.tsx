import { ArrowDownToLine, RefreshCw } from "lucide-react";
import { Changes } from "./Changes";
import type { Suggestion } from "./useDrafts";
import { Versions } from "./Versions";
import { t } from "./i18n";

/** What one model wrote, to edit, use or ask for again. */
export function SuggestionCard({
  name,
  suggestion,
  original,
  busy,
  change,
  accept,
  again,
  keep,
  reject,
}: {
  name: string;
  suggestion: Suggestion;
  original?: string;
  /** A model is writing, here or in another suggestion. */
  busy: boolean;
  change: (next: Suggestion) => void;
  accept?: (text: string) => void;
  /** Repeats the request, or asks for the rest of the text. */
  again: (rest: boolean) => void;
  keep: (text: string) => void;
  reject: () => void;
}) {
  const { drafts, shown, writing, error } = suggestion;
  const draft = drafts[shown];
  const heading = <h3>{draft?.model ?? suggestion.model}</h3>;
  if (writing !== undefined)
    return (
      <section aria-busy="true">
        <h3>{suggestion.model}</h3>
        {!writing && <p>{t("Generating…")}</p>}
        {/* The version before stays until there is something to replace it. */}
        <p className="preserve">{writing || draft?.text}</p>
      </section>
    );
  const retry = (
    <button type="button" disabled={busy} onClick={() => again(false)}>
      <RefreshCw aria-hidden="true" />
      {t("Retry")}
    </button>
  );
  return (
    <section>
      {heading}
      {error && (
        <div className="reply-more">
          <p role="alert">{error}</p>
          {retry}
        </div>
      )}
      {draft && (
        <>
          {original && accept && !draft.stopped && (
            <Changes
              key={draft.text}
              original={original}
              text={draft.text}
              apply={accept}
            />
          )}
          <textarea
            aria-label={name}
            rows={8}
            value={draft.text}
            onChange={(e) =>
              change({
                ...suggestion,
                drafts: drafts.with(shown, { ...draft, text: e.target.value }),
              })
            }
          />
          {draft.stopped && (
            <p className="reply-ended" role="status">
              {draft.waiting
                ? t("Step {n} of {total} is done. The next one ended early.", {
                    n: draft.step,
                    total: draft.plan.steps,
                  })
                : draft.plan.steps > 1
                  ? t("Step {n} of {total} ended early.", {
                      n: draft.step + 1,
                      total: draft.plan.steps,
                    })
                  : t("This text ended early.")}{" "}
              {draft.stopped === "Stopped" ? "" : t(draft.stopped)}
            </p>
          )}
          {(draft.stopped || drafts.length > 1) && (
            <div className="reply-more">
              {draft.stopped && (
                <button
                  type="button"
                  disabled={busy || !draft.text.trim()}
                  onClick={() => again(true)}
                >
                  <ArrowDownToLine aria-hidden="true" />
                  {t("Continue")}
                </button>
              )}
              {draft.stopped && !draft.waiting && !error && retry}
              <Versions
                count={drafts.length}
                at={shown}
                busy={busy}
                choose={(at) => change({ ...suggestion, shown: at })}
              />
            </div>
          )}
          <div className="flow">
            {accept && (
              <button
                type="button"
                className="primary"
                disabled={!draft.text.trim()}
                onClick={() => accept(draft.text)}
              >
                {t("Accept")}
              </button>
            )}
            <button type="button" onClick={() => keep(draft.text)}>
              {t("Save as snippet")}
            </button>
            <button type="button" onClick={reject}>
              {t("Reject")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
