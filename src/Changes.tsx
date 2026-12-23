import { useMemo, useState } from "react";
import { diffWords } from "diff";
import { mergeRevision, planRevision, splitBlocks } from "./revision";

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
    return <small>Too many differences for an inline comparison.</small>;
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
      <summary>Review individual changes</summary>
      <small>Select an edit to keep or omit it.</small>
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
        Apply selected changes
      </button>
    </details>
  );
}

/**
 * Review a whole-scene revision paragraph by paragraph. Unchanged paragraphs
 * keep their markup; each changed passage can be kept or rejected.
 */
export function RevisionChanges({
  original,
  revised,
  apply,
  cancel,
}: {
  original: string;
  revised: string;
  apply: (html: string) => void;
  cancel: () => void;
}) {
  const hunks = useMemo(
    () => planRevision(splitBlocks(original), splitBlocks(revised)),
    [original, revised],
  );
  const [rejected, reject] = useState<number[]>([]);
  const changed = hunks.filter((h) => h.changed).length;
  const kept = hunks.filter(
    (h, i) => h.changed && !rejected.includes(i),
  ).length;
  const text = (list: { text: string }[]) =>
    list.map((b) => b.text).join("\n\n");
  return (
    <section className="revision-review" aria-label="Review revision">
      <strong>Review individual changes</strong>
      <small>
        {changed
          ? changed +
            (changed === 1 ? " changed passage. " : " changed passages. ") +
            "Select a change to keep the original instead. Unchanged paragraphs keep their formatting, Codex links and comments."
          : "The revision matches the scene."}
      </small>
      <div className="revision-hunks">
        {hunks.map((h, i) =>
          h.changed ? (
            <button
              key={i}
              type="button"
              className="change revision-hunk"
              data-changed="true"
              data-accepted={!rejected.includes(i)}
              aria-pressed={!rejected.includes(i)}
              title={
                rejected.includes(i)
                  ? "Keeping the original"
                  : "Using the revision"
              }
              onClick={() =>
                reject(
                  rejected.includes(i)
                    ? rejected.filter((j) => j !== i)
                    : [...rejected, i],
                )
              }
            >
              {(
                diffWords(text(h.before), text(h.after), { timeout: 200 }) ?? [
                  { value: text(h.before), removed: true },
                  { value: text(h.after), added: true },
                ]
              ).map((d, k) =>
                d.added ? (
                  <ins key={k}>{d.value}</ins>
                ) : d.removed ? (
                  <del key={k}>{d.value}</del>
                ) : (
                  <span key={k}>{d.value}</span>
                ),
              )}
            </button>
          ) : (
            <div key={i} className="revision-hunk">
              <small>
                {h.before.length === 1
                  ? h.before[0].text.slice(0, 90) +
                    (h.before[0].text.length > 90 ? "…" : "")
                  : h.before.length + " unchanged paragraphs"}
              </small>
            </div>
          ),
        )}
      </div>
      <div className="flow">
        <button
          type="button"
          className="primary"
          disabled={!kept}
          onClick={() =>
            apply(mergeRevision(hunks, (i) => !rejected.includes(i), original))
          }
        >
          Apply selected changes ({kept})
        </button>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}
