import "./conflict.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { diffWords } from "diff";
import {
  decide,
  describe,
  type Choice,
  type Question,
} from "../shared/conflicts";
import type { Studio } from "./store";
import { notify } from "./ui";

/** A version as it reads, with the words it brought in marked. */
function Text({ base, text }: { base?: string; text?: string }) {
  const parts = useMemo(
    () =>
      base && text && base.length + text.length < 60_000
        ? diffWords(base, text, { timeout: 200 })
        : undefined,
    [base, text],
  );
  if (!text) return <p className="decision-none">Nothing</p>;
  return (
    <div className="decision-text">
      {parts
        ? parts
            .filter((x) => !x.removed)
            .map((x, i) =>
              x.added ? (
                <ins key={i}>{x.value}</ins>
              ) : (
                <span key={i}>{x.value}</span>
              ),
            )
        : text}
    </div>
  );
}

function Decision({
  s,
  q,
  answer,
}: {
  s: Studio;
  q: Question;
  answer: (q: Question, choice: Choice, message: string) => void;
}) {
  const [draft, write] = useState<string>();
  const own = q.author === s.user.name,
    whose = own
      ? "Your version"
      : (q.author || "Another writer") + "’s version",
    who = own ? "You" : q.author || "Another writer";
  const heading = "decision-" + q.id;
  const editing = draft !== undefined;
  const dirty = s.modalDirty;
  useEffect(() => {
    dirty.current = editing;
    return () => void (dirty.current = false);
  }, [editing, dirty]);
  const about = [q.item, q.field].filter(Boolean).join(" · ");
  const when = new Date(q.date);
  return (
    <section className="decision" aria-labelledby={heading}>
      <h3 id={heading} tabIndex={-1}>
        {about}
      </h3>
      {q.deletedBy ? (
        <>
          <p>
            {q.deletedBy === "mine"
              ? who +
                " deleted this while someone else changed it. It is still in the project."
              : "Someone deleted this while " +
                (own ? "you" : who) +
                " changed it. It is still in the project."}
          </p>
          <div className="decision-actions">
            <button
              className="secondary"
              onClick={() =>
                answer(
                  q,
                  q.deletedBy === "mine" ? "theirs" : "mine",
                  "Kept " + q.item,
                )
              }
            >
              Keep it
            </button>
            <button
              className="secondary danger"
              onClick={() => answer(q, q.deletedBy!, "Deleted " + q.item)}
            >
              Delete it
            </button>
          </div>
        </>
      ) : (
        <>
          {q.formatting && (
            <p>The words are the same. Only the formatting differs.</p>
          )}
          {q.moved && (
            <p>
              {q.adds
                ? "This was changed again since. The other version can only be added, so nothing newer is lost."
                : "This was changed again since. If you use the other version, it replaces what is there now."}
            </p>
          )}
          <div className="decision-versions">
            <div>
              <h4>In the project now</h4>
              <Text base={q.base} text={q.theirs} />
              <button
                className="secondary"
                aria-describedby={heading}
                onClick={() => answer(q, "theirs", "Kept the current version")}
              >
                Keep this
              </button>
            </div>
            <div>
              <h4>
                {whose}
                {Number.isFinite(when.getTime()) && (
                  <small>
                    {" "}
                    <time dateTime={q.date}>
                      {when.toLocaleString([], {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </time>
                  </small>
                )}
              </h4>
              <Text base={q.base} text={q.mine} />
              {(q.mine || !q.adds) && (
                <button
                  className="secondary"
                  aria-describedby={heading}
                  onClick={() =>
                    answer(
                      q,
                      "mine",
                      q.adds
                        ? "Added the other version"
                        : "Used the other version",
                    )
                  }
                >
                  {q.adds ? "Add this" : "Use this instead"}
                </button>
              )}
            </div>
          </div>
          {q.base !== undefined && !q.formatting && (
            <details>
              <summary>Before both changes</summary>
              <Text text={q.base} />
            </details>
          )}
          {editing ? (
            <div className="decision-edit">
              <label>
                Your text for this place
                <textarea
                  autoFocus
                  rows={5}
                  value={draft}
                  onChange={(e) => write(e.target.value)}
                />
              </label>
              <small>Italics and other formatting are not kept.</small>
              <div className="decision-actions">
                <button
                  className="primary"
                  onClick={() => answer(q, { text: draft }, "Used your text")}
                >
                  Use this text
                </button>
                <button onClick={() => write(undefined)}>Cancel</button>
              </div>
            </div>
          ) : (
            (q.both || q.editable || q.scene) && (
              <div className="decision-actions">
                {q.both && !q.moved && (
                  <button
                    aria-describedby={heading}
                    onClick={() => answer(q, "both", "Kept both versions")}
                  >
                    Keep both
                  </button>
                )}
                {q.editable && !q.moved && (
                  <button
                    aria-describedby={heading}
                    onClick={() => write(q.theirs || q.mine || "")}
                  >
                    Write it anew
                  </button>
                )}
                {q.scene && (
                  <button
                    aria-describedby={heading}
                    onClick={() => {
                      s.go(q.scene!);
                      s.show("");
                    }}
                  >
                    Open scene
                  </button>
                )}
              </div>
            )
          )}
        </>
      )}
    </section>
  );
}

/** Every question, one below the other. Rendered in a workspace dialog. */
export function Decisions({ s }: { s: Studio }) {
  const { p } = s;
  const questions = (p.conflicts ?? []).map((c) => describe(p, c));
  const ref = useRef<HTMLDivElement>(null),
    next = useRef("");
  // The answered question is gone, so the focus goes to the one after it.
  useEffect(() => {
    if (!next.current) return;
    const target =
      document.getElementById("decision-" + next.current) ??
      ref.current?.querySelector<HTMLElement>("h3, [data-done]");
    next.current = "";
    target?.focus();
  });
  function answer(list: Question[], choice: Choice, message: string) {
    const at = questions.findIndex((q) => q.id === list[0].id);
    next.current = questions[at + 1]?.id ?? questions[at - 1]?.id ?? "none";
    let problem: string | undefined;
    s.modalDirty.current = false;
    // Words are added to newer ones. Anything else would replace them, which
    // nobody should do without looking.
    if (list.length > 1 && choice === "mine") {
      const safe = list.filter((q) => !q.moved || q.adds);
      if (safe.length < list.length)
        problem = "Decide the rest one by one. They were changed again since.";
      list = safe;
    }
    s.undoable(message, (copy) => {
      for (const q of list) problem = decide(copy, q.id, choice) ?? problem;
    });
    if (problem) notify(problem, { tone: "error" });
  }
  if (!questions.length)
    return (
      <div className="stack" ref={ref}>
        <p data-done="" tabIndex={-1}>
          Everything is decided.
        </p>
        <div className="decision-actions">
          <button className="primary" onClick={() => s.show("")}>
            Close
          </button>
        </div>
      </div>
    );
  return (
    <div className="decisions" ref={ref}>
      <p>
        These places were changed twice, for example on two devices or while you
        were offline. Your project shows one version. The other one is kept here
        until you choose.
      </p>
      {questions.map((q) => (
        <Decision
          key={q.id}
          s={s}
          q={q}
          answer={(q, choice, message) => answer([q], choice, message)}
        />
      ))}
      {questions.length > 2 && (
        <div className="decision-all">
          <button
            onClick={() =>
              answer(questions, "theirs", "Kept the project as it is")
            }
          >
            Keep everything as it is now
          </button>
          <button
            onClick={() =>
              answer(questions, "mine", "Used all the other versions")
            }
          >
            Use all the other versions
          </button>
        </div>
      )}
    </div>
  );
}
