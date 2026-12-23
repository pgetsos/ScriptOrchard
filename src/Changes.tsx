import { t } from "./i18n";
import { useState } from "react";
import { diffWords } from "diff";

export function Changes({
  original,
  text,
  apply,
}: {
  original: string;
  text: string;
  apply: (v: string) => void;
}) {
  const [skip, set] = useState<number[]>([]);
  const changes = diffWords(original, text, { timeout: 160 });
  if (!changes)
    return <small>{t("Too many differences for an inline comparison.")}</small>;
  const pieces: { old: string; next: string; changed: boolean }[] = [];
  for (const c of changes) {
    const changed = !!(c.added || c.removed);
    if (!changed || !pieces.at(-1)?.changed)
      pieces.push({ old: "", next: "", changed });
    const piece = pieces.at(-1)!;
    if (!c.added) piece.old += c.value;
    if (!c.removed) piece.next += c.value;
  }
  return (
    <details>
      <summary>{t("Review individual changes")}</summary>
      <small>{t("Select an edit to keep or omit it.")}</small>
      <p className="preserve">
        {pieces.map((part, i) =>
          part.changed ? (
            <button
              key={i}
              className="change"
              aria-pressed={!skip.includes(i)}
              onClick={() =>
                set(
                  skip.includes(i) ? skip.filter((j) => j !== i) : [...skip, i],
                )
              }
            >
              {part.old && <del>{part.old}</del>}
              {part.next && <ins>{part.next}</ins>}
            </button>
          ) : (
            part.old
          ),
        )}
      </p>
      <button
        onClick={() =>
          apply(
            pieces
              .map((part, i) => (skip.includes(i) ? part.old : part.next))
              .join(""),
          )
        }
      >
        {t("Apply selected changes")}
      </button>
    </details>
  );
}
