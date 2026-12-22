import { Check, ChevronDown, ChevronUp, X } from "lucide-react";
import type { RefObject } from "react";
import { languageName, type Language } from "../shared/languages";
import { keyOf, type Issue } from "./proofMarks";
import type { useCheck } from "./useCheck";

/** Languages as a sentence has them: Greek and English. */
const namesOf = (codes: Language[]) =>
  new Intl.ListFormat("en").format([
    ...new Set(
      codes.map((code) =>
        // Recognised Portuguese is checked in both spellings.
        code.startsWith("pt") && codes.includes("pt") && codes.includes("pt-pt")
          ? "Portuguese"
          : languageName(code),
      ),
    ),
  ]);
const kinds = {
  spelling: "Spelling",
  name: "Unknown word",
  grammar: "Grammar",
};

/** Steps through every finding of a scene. */
export function ProofCard({
  ref,
  issues,
  current,
  fixes,
  everywhere,
  all,
  check,
  foreign,
  step,
  fix,
  ignore,
  accept,
  unhide,
  next,
  options,
  close,
}: {
  ref: RefObject<HTMLElement | null>;
  issues: Issue[];
  current: number;
  /** Corrections of the current finding, undefined while they load. */
  fixes?: string[];
  /** Whether a correction applies to every place with the same word. */
  everywhere: boolean;
  all: (on: boolean) => void;
  check: ReturnType<typeof useCheck>;
  /** Some text is in a language that can't be checked. */
  foreign: boolean;
  step: (by: number) => void;
  fix: (issue: Issue, text: string, places?: Issue[]) => void;
  ignore: (issue: Issue) => void;
  accept: (issue: Issue, where: "project" | "general") => void;
  unhide: () => void;
  next?: () => void;
  options: () => void;
  close: () => void;
}) {
  const { failed, cut, checkedIn, hidden, recheck } = check;
  const settled = check.settled(),
    unchecked = foreign && !checkedIn.length;
  const issue = issues[current] as Issue | undefined;
  const same = issue ? issues.filter((x) => keyOf(x) === keyOf(issue)) : [];
  const many = !!issue && issue.kind !== "grammar" && same.length > 1;
  return (
    <section
      ref={ref}
      className="proof-card"
      aria-label="Proofreading"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <div className="proof-head">
        {issue ? (
          <p className={"proof-about proof-is-" + issue.kind}>
            <small>
              {kinds[issue.kind]}
              {(checkedIn.length > 1 || issue.lang !== "en") &&
                " · " + languageName(issue.lang).split(" ")[0]}
            </small>
            <strong>{issue.word.replace(/\s+/g, " ")}</strong>
            <span>{issue.hint}</span>
          </p>
        ) : (
          <p className="proof-about" role="status">
            {failed ? (
              failed
            ) : settled ? (
              <>
                {!unchecked && <Check />}
                {unchecked
                  ? "This scene is in a language that can’t be checked."
                  : hidden.length
                    ? "Nothing else to review in this scene."
                    : "No spelling or grammar findings in this scene."}
                {!!checkedIn.length && (
                  <span>
                    Checked in {namesOf(checkedIn)}.
                    {foreign &&
                      " Some text is in a language that can’t be checked."}
                  </span>
                )}
              </>
            ) : (
              "Checking this scene…"
            )}
          </p>
        )}
        {!!issue && (
          <>
            <output aria-live="polite">
              {current + 1} of {issues.length}
            </output>
            <button
              className="icon"
              title="Previous finding"
              aria-label="Previous finding"
              disabled={issues.length < 2}
              onClick={() => step(-1)}
            >
              <ChevronUp />
            </button>
            <button
              className="icon"
              title="Next finding"
              aria-label="Next finding"
              disabled={issues.length < 2}
              onClick={() => step(1)}
            >
              <ChevronDown />
            </button>
          </>
        )}
        <button
          className="icon"
          title="Close proofreading"
          aria-label="Close proofreading"
          onClick={close}
        >
          <X />
        </button>
      </div>
      {issue ? (
        <>
          <div className="proof-fixes" aria-label="Corrections" role="group">
            {fixes?.map((x, i) => (
              <button
                key={x}
                className={i ? "" : "primary"}
                onClick={() =>
                  fix(issue, x, many && everywhere ? same : [issue])
                }
              >
                {x.replace(/\s+/g, " ")}
              </button>
            ))}
            {!fixes?.length && (
              <small>
                {fixes ? "No suggestions" : "Looking for suggestions…"}
              </small>
            )}
            {many && !!fixes?.length && (
              <label>
                <input
                  type="checkbox"
                  checked={everywhere}
                  onChange={(e) => all(e.target.checked)}
                />
                Change all {same.length}
              </label>
            )}
          </div>
          <div className="proof-actions">
            <button
              title="Don’t mention this again in this project on this device"
              onClick={() => ignore(issue)}
            >
              Ignore
            </button>
            {issue.kind !== "grammar" && (
              <span role="group" aria-label="Add to dictionary">
                <small>Add to dictionary</small>
                <button
                  aria-label="Add to project dictionary"
                  title="Accept this word in this project, for everyone who writes in it"
                  onClick={() => accept(issue, "project")}
                >
                  Project
                </button>
                <button
                  aria-label="Add to general dictionary"
                  title="Accept this word in all your projects"
                  onClick={() => accept(issue, "general")}
                >
                  General
                </button>
              </span>
            )}
            <div className="grow" />
            <button className="quiet" onClick={options}>
              Options…
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="proof-fixes">
            {failed ? (
              <button className="primary" onClick={recheck}>
                Try again
              </button>
            ) : (
              next && (
                <button className="primary" onClick={next}>
                  Next scene
                </button>
              )
            )}
            {!!hidden.length && (
              <button onClick={unhide}>Review {hidden.length} ignored</button>
            )}
            {cut && (
              <small>
                Only the first 200,000 characters of a scene are checked.
              </small>
            )}
            <div className="grow" />
            <button className="quiet" onClick={options}>
              Options…
            </button>
          </div>
        </>
      )}
    </section>
  );
}
