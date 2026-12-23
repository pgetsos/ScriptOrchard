import "./text.css";
import { useState } from "react";
import { manuscriptWords } from "../shared/text";
import { textLanguage } from "./direction";
import { ChapterNotes, SceneReading } from "./SceneReading";
import { notesBefore } from "./sceneText";
import type { Studio } from "./store";
import { sceneLabel } from "./ui";
import { plural, t } from "./i18n";

// i18n
const tones = ["Theme", "Paper", "Night"];

const chapterText = (n: number, title: string) =>
  title ? t("Chapter {n} {title}", { n, title }) : t("Chapter {n}", { n });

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
          dir="ltr"
          aria-label={t("Smaller reading text")}
          disabled={readingSize <= 15}
          onClick={() => {
            font(readingSize - 1);
            localStorage.setItem("reading-size", String(readingSize - 1));
          }}
        >
          {/* not translated: a sign */}
          A−
        </button>
        <button
          dir="ltr"
          aria-label={t("Larger reading text")}
          disabled={readingSize >= 34}
          onClick={() => {
            font(readingSize + 1);
            localStorage.setItem("reading-size", String(readingSize + 1));
          }}
        >
          {/* not translated: a sign */}
          A+
        </button>
        <select
          aria-label={t("Reading background")}
          value={paper}
          onChange={(e) => {
            tone(e.target.value);
            localStorage.setItem("reading-tone", e.target.value);
          }}
        >
          {tones.map((name) => (
            <option key={name} value={name}>
              {t(name)}
            </option>
          ))}
        </select>
        <select
          aria-label={t("Reading scope")}
          value={scope}
          onChange={(e) => setScope(e.target.value)}
        >
          <option value="all">{t("Full manuscript")}</option>
          {p.acts.map((a, i) => (
            <optgroup
              label={
                a.title
                  ? t("Act {n} {title}", { n: i + 1, title: a.title })
                  : t("Act {n}", { n: i + 1 })
              }
              key={a.id}
            >
              <option value={a.id}>{t("Full act {n}", { n: i + 1 })}</option>
              {a.chapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {chapterText(
                    s.rows.find((r) => r.chapter.id === c.id)?.n ?? 0,
                    c.title,
                  )}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <small role="status">
          {[
            plural(reading.length, { one: "{n} scene", other: "{n} scenes" }),
            plural(wordCount, { one: "{n} word", other: "{n} words" }),
            t("~{n} min read", { n: Math.ceil(wordCount / 210) }),
          ].join(" · ")}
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
            {!r.si && <h2>{chapterText(r.n, r.chapter.title)}</h2>}
            <button
              title={t("Edit scene in manuscript")}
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
