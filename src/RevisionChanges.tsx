import { useMemo, useState } from "react";
import { diffWords } from "diff";
import type { Scene } from "../shared/model";
import { editorHTML, sceneHTML } from "./markdown";
import { withOriginals } from "./originals";
import { mergeRevision, planRevision, splitBlocks } from "./revision";
import { plural, t } from "./i18n";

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
    <section className="revision-review" aria-label={t("Review revision")}>
      <strong>{t("Review individual changes")}</strong>
      <small>
        {changed
          ? plural(changed, {
              one: "{n} changed passage. Select a change to keep the original instead. Unchanged paragraphs keep their formatting, Codex links and comments.",
              other:
                "{n} changed passages. Select a change to keep the original instead. Unchanged paragraphs keep their formatting, Codex links and comments.",
            })
          : t("The revision matches the scene.")}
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
                  ? t("Keeping the original")
                  : t("Using the revision")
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
                  : plural(h.before.length, {
                      one: "{n} unchanged paragraph",
                      other: "{n} unchanged paragraphs",
                    })}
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
          {t("Apply selected changes ({n})", { n: kept })}
        </button>
        <button type="button" onClick={cancel}>
          {t("Cancel")}
        </button>
      </div>
    </section>
  );
}
