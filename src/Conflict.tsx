import type { Dialog } from "./pages";
import "./conflict.css";
import { memo } from "react";
import { useStudio } from "./store";
import { plural, t } from "./i18n";

/** The name of the dialog that lists the questions. */
export const decisions: Dialog = "Choose a version";

/** Says that two writers changed the same thing. Nothing waits for an answer. */
export const DecisionBar = memo(function DecisionBar() {
  const waiting = useStudio((s) =>
      s.user.role === "viewer" ? 0 : (s.p.conflicts?.length ?? 0),
    ),
    open = useStudio((s) => s.open);
  if (!waiting) return null;
  return (
    <section className="decision-bar" aria-label={t("Versions to choose from")}>
      <span role="status">
        <strong>
          {plural(waiting, {
            one: "{n} change needs your decision.",
            other: "{n} changes need your decision.",
          })}
        </strong>{" "}
        {t(
          "The same text was changed twice. Both versions are kept until you choose.",
        )}
      </span>
      <button
        className="secondary"
        aria-haspopup="dialog"
        onClick={() => open(decisions)}
      >
        {t("Compare versions")}
      </button>
    </section>
  );
});
