import "./conflict.css";
import { memo } from "react";
import { useStudio } from "./store";

/** The name of the dialog that lists the questions. */
export const decisions = "Choose a version";
const count = (n: number) =>
  n === 1
    ? "1 change needs your decision."
    : n + " changes need your decision.";

/** Says that two writers changed the same thing. Nothing waits for an answer. */
export const DecisionBar = memo(function DecisionBar() {
  const waiting = useStudio((s) =>
      s.user.role === "viewer" ? 0 : (s.p.conflicts?.length ?? 0),
    ),
    open = useStudio((s) => s.open);
  if (!waiting) return null;
  return (
    <section className="decision-bar" aria-label="Versions to choose from">
      <span role="status">
        <strong>{count(waiting)}</strong> The same text was changed twice. Both
        versions are kept until you choose.
      </span>
      <button
        className="secondary"
        aria-haspopup="dialog"
        onClick={() => open(decisions)}
      >
        Compare versions
      </button>
    </section>
  );
});
