import "./text.css";
import { useState } from "react";
import { manuscriptWords } from "../shared/text";
import { textLanguage } from "./direction";
import { ChapterNotes, SceneReading } from "./SceneReading";
import { notesBefore } from "./sceneText";
import type { Studio } from "./store";
import { sceneLabel } from "./ui";

/** The manuscript as a book, to read in one go. */
export function Reader({ s, close }: { s: Studio; close: () => void }) {
  const { p, go } = s;
  const [readingSize, font] = useState(
    () => Number(localStorage.getItem("reading-size")) || s.size,
  );
  const [paper, tone] = useState(
    () => localStorage.getItem("reading-tone") || "Theme",
  );
  const [scope, setScope] = useState("all");
  const reading = s.rows.filter(
    (r) => scope === "all" || scope === r.act.id || scope === r.chapter.id,
  );
  // The same count as the editor footer, Board and Review.
  const wordCount = manuscriptWords(reading.map((r) => r.scene));
  return (
    <>
      <div className="flow reader-scope">
        <button
          aria-label="Smaller reading text"
          disabled={readingSize <= 15}
          onClick={() => {
            font(readingSize - 1);
            localStorage.setItem("reading-size", String(readingSize - 1));
          }}
        >
          A−
        </button>
        <button
          aria-label="Larger reading text"
          disabled={readingSize >= 34}
          onClick={() => {
            font(readingSize + 1);
            localStorage.setItem("reading-size", String(readingSize + 1));
          }}
        >
          A+
        </button>
        <select
          aria-label="Reading background"
          value={paper}
          onChange={(e) => {
            tone(e.target.value);
            localStorage.setItem("reading-tone", e.target.value);
          }}
        >
          {["Theme", "Paper", "Night"].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select
          aria-label="Reading scope"
          value={scope}
          onChange={(e) => setScope(e.target.value)}
        >
          <option value="all">Full manuscript</option>
          {p.acts.map((a, i) => (
            <optgroup label={"Act " + (i + 1) + " " + a.title} key={a.id}>
              <option value={a.id}>Full act {i + 1}</option>
              {a.chapters.map((c) => (
                <option key={c.id} value={c.id}>
                  Chapter {s.rows.find((r) => r.chapter.id === c.id)?.n}{" "}
                  {c.title}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <small role="status">
          {reading.length} {reading.length === 1 ? "scene" : "scenes"} ·{" "}
          {wordCount.toLocaleString()} words · ~{Math.ceil(wordCount / 210)} min
          read
        </small>
      </div>
      <div
        className="reader"
        {...textLanguage(p)}
        key={scope}
        data-tone={paper}
        style={{ fontSize: readingSize }}
      >
        {reading.map((r) => (
          <section key={r.scene.id}>
            {!r.si && (
              <h2>
                Chapter {r.n} {r.chapter.title}
              </h2>
            )}
            <button
              title="Edit scene in manuscript"
              onClick={() => {
                go(r.scene.id);
                close();
              }}
            >
              {sceneLabel(r)}
            </button>
            <SceneReading
              scene={r.scene}
              first={notesBefore(p, r.scene.id) + 1}
            />
            {r.scene === r.chapter.scenes.at(-1) && (
              <ChapterNotes scenes={r.chapter.scenes} />
            )}
          </section>
        ))}
      </div>
    </>
  );
}
