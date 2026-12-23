import "./conflict.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { diffWords } from "diff";
import { decide, type Choice } from "../shared/conflicts";
import { describe, type Question } from "../shared/questions";
import { moment } from "./dates";
import type { Studio } from "./store";
import { notify } from "./ui";
import { t } from "./i18n";

/** A version as it reads, with the words it brought in marked. */
function Text({ base, text }: { base?: string; text?: string }) {
  const parts = useMemo(
    () =>
      base && text && base.length + text.length < 60_000
        ? diffWords(base, text, { timeout: 200 })
        : undefined,
    [base, text],
  );
  if (!text) return <p className="decision-none">{t("Nothing")}</p>;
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
    { author: name } = q;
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
              ? own
                ? t(
                    "You deleted this while someone else changed it. It is still in the project.",
                  )
                : name
                  ? t(
                      "{name} deleted this while someone else changed it. It is still in the project.",
                      { name },
                    )
                  : t(
                      "Another writer deleted this while someone else changed it. It is still in the project.",
                    )
              : own
                ? t(
                    "Someone deleted this while you changed it. It is still in the project.",
                  )
                : name
                  ? t(
                      "Someone deleted this while {name} changed it. It is still in the project.",
                      { name },
                    )
                  : t(
                      "Someone deleted this while another writer changed it. It is still in the project.",
                    )}
          </p>
          <div className="decision-actions">
            <button
              className="secondary"
              onClick={() =>
                answer(
                  q,
                  q.deletedBy === "mine" ? "theirs" : "mine",
                  t("Kept {name}", { name: q.item }),
                )
              }
            >
              {t("Keep it")}
            </button>
            <button
              className="secondary danger"
              onClick={() =>
                answer(q, q.deletedBy!, t("Deleted {name}", { name: q.item }))
              }
            >
              {t("Delete it")}
            </button>
          </div>
        </>
      ) : (
        <>
          {q.formatting && (
            <p>{t("The words are the same. Only the formatting differs.")}</p>
          )}
          {q.moved && (
            <p>
              {q.adds
                ? t(
                    "This was changed again since. The other version can only be added, so nothing newer is lost.",
                  )
                : t(
                    "This was changed again since. If you use the other version, it replaces what is there now.",
                  )}
            </p>
          )}
          <div className="decision-versions">
            <div>
              <h4>{t("In the project now")}</h4>
              <Text base={q.base} text={q.theirs} />
              <button
                className="secondary"
                aria-describedby={heading}
                onClick={() =>
                  answer(q, "theirs", t("Kept the current version"))
                }
              >
                {t("Keep this")}
              </button>
            </div>
            <div>
              <h4>
                {own
                  ? t("Your version")
                  : name
                    ? t("{name}’s version", { name })
                    : t("Another writer’s version")}
                {Number.isFinite(when.getTime()) && (
                  <small>
                    {" "}
                    <time dateTime={q.date}>{moment(when)}</time>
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
                        ? t("Added the other version")
                        : t("Used the other version"),
                    )
                  }
                >
                  {q.adds ? t("Add this") : t("Use this instead")}
                </button>
              )}
            </div>
          </div>
          {q.base !== undefined && !q.formatting && (
            <details>
              <summary>{t("Before both changes")}</summary>
              <Text text={q.base} />
            </details>
          )}
          {editing ? (
            <div className="decision-edit">
              <label>
                {t("Your text for this place")}
                <textarea
                  autoFocus
                  rows={5}
                  value={draft}
                  onChange={(e) => write(e.target.value)}
                />
              </label>
              <small>{t("Italics and other formatting are not kept.")}</small>
              <div className="decision-actions">
                <button
                  className="primary"
                  onClick={() =>
                    answer(q, { text: draft }, t("Used your text"))
                  }
                >
                  {t("Use this text")}
                </button>
                <button onClick={() => write(undefined)}>{t("Cancel")}</button>
              </div>
            </div>
          ) : (
            (q.both || q.editable || q.scene) && (
              <div className="decision-actions">
                {q.both && !q.moved && (
                  <button
                    aria-describedby={heading}
                    onClick={() => answer(q, "both", t("Kept both versions"))}
                  >
                    {t("Keep both")}
                  </button>
                )}
                {q.editable && !q.moved && (
                  <button
                    aria-describedby={heading}
                    onClick={() => write(q.theirs || q.mine || "")}
                  >
                    {t("Write it anew")}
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
                    {t("Open scene")}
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
  const questions = (p.conflicts ?? []).map((c) => describe(p, c, t));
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
        problem = t(
          "Decide the rest one by one. They were changed again since.",
        );
      list = safe;
    }
    s.undoable(message, (copy) => {
      for (const q of list) problem = decide(copy, q.id, choice) ?? problem;
    });
    if (problem) notify(t(problem), { tone: "error" });
  }
  if (!questions.length)
    return (
      <div className="stack" ref={ref}>
        <p data-done="" tabIndex={-1}>
          {t("Everything is decided.")}
        </p>
        <div className="decision-actions">
          <button className="primary" onClick={() => s.show("")}>
            {t("Close")}
          </button>
        </div>
      </div>
    );
  return (
    <div className="decisions" ref={ref}>
      <p>
        {t(
          "These places were changed twice, for example on two devices or while you were offline. Your project shows one version. The other one is kept here until you choose.",
        )}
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
              answer(questions, "theirs", t("Kept the project as it is"))
            }
          >
            {t("Keep everything as it is now")}
          </button>
          <button
            onClick={() =>
              answer(questions, "mine", t("Used all the other versions"))
            }
          >
            {t("Use all the other versions")}
          </button>
        </div>
      )}
    </div>
  );
}
