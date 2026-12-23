import { useMemo, useState } from "react";
import { diffWords } from "diff";
import type { Scene } from "../shared/model";
import { editorHTML, sceneHTML } from "./markdown";
import { withOriginals } from "./originals";
import { mergeRevision, planRevision, splitBlocks } from "./revision";

/**
 * Review a whole-scene revision paragraph by paragraph. Unchanged paragraphs
 * keep their markup; each changed passage can be kept or rejected.
 */
export function RevisionChanges({
  scene,
  answer,
  apply,
  cancel,
}: {
  scene: Pick<Scene, "body" | "html">;
  /** What the model wrote, in Markdown. */
  answer: string;
  apply: (html: string) => void;
  cancel: () => void;
}) {
  const original = useMemo(() => sceneHTML(scene), [scene]);
  const hunks = useMemo(
    () =>
      planRevision(
        splitBlocks(original),
        splitBlocks(withOriginals(answer, original, editorHTML)),
      ),
    [original, answer],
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
