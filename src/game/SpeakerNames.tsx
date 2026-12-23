import { useMemo } from "react";
import type { Game } from "../../shared/model";
import { approve, review } from "../../shared/production";
import { speakerItem, speakerNames } from "../../shared/speakers";
import { Virtual } from "../Virtual";
import type { Edit } from "./edit";
import { t } from "../i18n";

/** The names of the speakers in one language. */
export function SpeakerNames({
  g,
  lang,
  viewer,
  edit,
}: {
  g: Game;
  lang: string;
  viewer: boolean;
  edit: Edit;
}) {
  const names = useMemo(() => speakerNames(g), [g]);
  if (!names.length || !lang) return null;
  const done = names.filter((n) => n.translations[lang]?.trim()).length;
  return (
    <details className="speaker-names">
      <summary>
        {t("Speaker names · {done} / {n} translated", {
          done,
          n: names.length,
        })}
      </summary>
      <small>
        {t(
          "Games show these instead of the names in your lines. Leave a name empty to keep it as it is.",
        )}
      </small>
      <Virtual
        items={names}
        itemKey={(n) => n.id}
        label={t("Speaker names")}
        estimate={56}
        gap={8}
      >
        {(n) => (
          <div className="speaker-name">
            <label>
              {n.text}
              <input
                readOnly={viewer}
                aria-label={t("{name} in {language}", {
                  name: n.text,
                  language: lang,
                })}
                value={n.translations[lang] ?? ""}
                onChange={(e) => {
                  const text = e.target.value;
                  edit((game) => {
                    const item = speakerItem(game, n.text);
                    item.translations[lang] = text;
                    (item.translatedFrom ??= {})[lang] = n.text;
                  });
                }}
              />
            </label>
            <small>{t(review(n, lang))}</small>
            <button
              disabled={viewer || review(n, lang) !== "Review"}
              onClick={() =>
                edit((game) => approve(speakerItem(game, n.text), lang))
              }
            >
              {t("Approve name")}
            </button>
          </div>
        )}
      </Virtual>
    </details>
  );
}
