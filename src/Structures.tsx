import { useState } from "react";
import { id, newAct, newChapter, newScene } from "../shared/model";
import { ownText } from "./direction";
import type { Studio } from "./store";

/** Templates for scenes, chapters and whole outlines. */
export function Structures({ s }: { s: Studio }) {
  const [kind, pick] = useState("Scene"),
    [title, name] = useState(""),
    [body, write] = useState("");
  return (
    <details>
      <summary>Scene, chapter and story templates</summary>
      <div className="stack">
        <select
          aria-label="Template type"
          value={kind}
          onChange={(e) => pick(e.target.value)}
        >
          <option>Scene</option>
          <option>Chapter</option>
        </select>
        <input
          placeholder="Outline template title"
          {...ownText(s.p)}
          value={title}
          onChange={(e) => name(e.target.value)}
        />
        <textarea
          placeholder={
            kind === "Scene" ? "Scene beats" : "Scene titles, one per line"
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
          Save outline template
        </button>
        {s.p.structures?.map((t) => (
          <div key={t.id} className="flow">
            <button
              onClick={() => {
                s.update((p) => {
                  const a = p.acts[s.row.ai];
                  if (t.kind === "Chapter") {
                    const c = newChapter();
                    c.title = t.title;
                    c.scenes = t.body
                      .split("\n")
                      .map((title) => ({ ...newScene(), title }));
                    a.chapters.push(c);
                  } else
                    a.chapters[s.row.ci].scenes.splice(s.row.si + 1, 0, {
                      ...newScene(),
                      title: t.title,
                      beats: t.body,
                    });
                });
                s.show("");
              }}
            >
              Insert {t.title}
            </button>
            <button
              onClick={() =>
                s.update(
                  (p) =>
                    (p.structures = p.structures!.filter((x) => x.id !== t.id)),
                )
              }
            >
              Forget template
            </button>
          </div>
        ))}
        {Object.entries({
          "Three acts": ["Setup", "Confrontation", "Resolution"],
          "Quest arc": ["Call", "Preparation", "Trial", "Choice", "Aftermath"],
        }).map(([name, labels]) => (
          <button
            key={name}
            onClick={() => {
              s.update((p) =>
                p.acts.push(...labels.map((title) => ({ ...newAct(), title }))),
              );
              s.show("");
            }}
          >
            Append {name}
          </button>
        ))}
      </div>
    </details>
  );
}
