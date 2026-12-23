import { useState } from "react";
import { id, newAct, newChapter, newScene } from "../shared/model";
import { ownText } from "./direction";
import { t } from "./i18n";
import type { Studio } from "./store";

// The titles of the acts become part of the project, so they stay as they are.
// i18n: keys
const arcs = {
  "Three acts": ["Setup", "Confrontation", "Resolution"],
  "Quest arc": ["Call", "Preparation", "Trial", "Choice", "Aftermath"],
};

/** Templates for scenes, chapters and whole outlines. */
export function Structures({ s }: { s: Studio }) {
  const [kind, pick] = useState("Scene"),
    [title, name] = useState(""),
    [body, write] = useState("");
  return (
    <details>
      <summary>{t("Scene, chapter and story templates")}</summary>
      <div className="stack">
        <select
          aria-label={t("Template type")}
          value={kind}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="Scene">{t("Scene")}</option>
          <option value="Chapter">{t("Chapter")}</option>
        </select>
        <input
          placeholder={t("Outline template title")}
          {...ownText(s.p)}
          value={title}
          onChange={(e) => name(e.target.value)}
        />
        <textarea
          placeholder={
            kind === "Scene"
              ? t("Scene beats")
              : t("Scene titles, one per line")
          }
          {...ownText(s.p)}
          value={body}
          onChange={(e) => write(e.target.value)}
        />
        <button
          disabled={!title.trim()}
          onClick={() => {
            s.update((p) =>
              (p.structures ??= []).push({ kind, title, body, id: id() }),
            );
            name("");
            write("");
          }}
        >
          {t("Save outline template")}
        </button>
        {s.p.structures?.map((x) => (
          <div key={x.id} className="flow">
            <button
              onClick={() => {
                s.update((p) => {
                  const a = p.acts[s.row.ai];
                  if (x.kind === "Chapter") {
                    const c = newChapter();
                    c.title = x.title;
                    c.scenes = x.body
                      .split("\n")
                      .map((title) => ({ ...newScene(), title }));
                    a.chapters.push(c);
                  } else
                    a.chapters[s.row.ci].scenes.splice(s.row.si + 1, 0, {
                      ...newScene(),
                      title: x.title,
                      beats: x.body,
                    });
                });
                s.show("");
              }}
            >
              {t("Insert {name}", { name: x.title })}
            </button>
            <button
              onClick={() =>
                s.update(
                  (p) =>
                    (p.structures = p.structures!.filter((y) => y.id !== x.id)),
                )
              }
            >
              {t("Forget template")}
            </button>
          </div>
        ))}
        {Object.entries(arcs).map(([name, labels]) => (
          <button
            key={name}
            onClick={() => {
              s.update((p) =>
                p.acts.push(...labels.map((title) => ({ ...newAct(), title }))),
              );
              s.show("");
            }}
          >
            {t("Append {name}", { name: t(name) })}
          </button>
        ))}
      </div>
    </details>
  );
}
