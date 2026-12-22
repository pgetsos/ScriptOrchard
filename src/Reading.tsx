import { useMemo, useState } from "react";
import { sceneLabel } from "./ui";
import { characterTest } from "../shared/categories";
import type { Studio } from "./store";
import { nameMatcher } from "./names";
import { sceneText, wordCount } from "../shared/text";

/** Readability, repeated phrases, dialogue balance and the appearance heatmap. */
function useAnalysis(s: Studio) {
  const characters = useMemo(
    () => s.p.entries.filter(characterTest({ categories: s.p.categories })),
    [s.p.entries, s.p.categories],
  );
  return useMemo(() => {
    const rows = s.rows.map((r) => ({
      name: sceneLabel(r),
      text: sceneText(r.scene),
      words: wordCount(r.scene),
      id: r.scene.id,
      cast: r.scene.cast || [],
    }));
    const text = rows.map((r) => r.text).join(" "),
      words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    const sentences = text.split(/[.!?;…]+/).filter((x) => x.trim()).length;
    const frequent = new Map<string, number>(),
      speakers = new Map<string, number>();
    for (let i = 0; i < words.length - 2; i++) {
      const phrase = words[i] + " " + words[i + 1] + " " + words[i + 2];
      frequent.set(phrase, (frequent.get(phrase) || 0) + 1);
    }
    if (s.gameTools)
      for (const l of s.p.game?.lines || [])
        speakers.set(l.speaker, (speakers.get(l.speaker) || 0) + 1);
    const repeated = [...frequent]
      .filter((x) => x[1] > 1)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15);
    // Whole-word mentions per character and scene, from one shared matcher.
    const matcher = nameMatcher(characters);
    const heat = rows.map((r) => matcher.count(r.text));
    return {
      rows,
      most: Math.max(1, ...rows.map((r) => r.words)),
      perSentence: Math.round(words.length / Math.max(1, sentences)),
      long: Math.round(
        (100 * words.filter((w) => w.length > 8).length) /
          Math.max(1, words.length),
      ),
      repeated,
      speakers: [...speakers],
      heat,
    };
  }, [s.rows, s.p.game, s.gameTools, characters]);
}

function Report({ s }: { s: Studio }) {
  const a = useAnalysis(s);
  const characters = s.p.entries.filter(characterTest(s.p));
  return (
    <div className="stack">
      <h3>Readability and pacing</h3>
      <p>
        {a.perSentence} words per sentence · {a.long}% long words
      </p>
      {a.rows.map((r) => (
        <button key={r.id} onClick={() => s.go(r.id)}>
          {r.name}
          <meter value={r.words} max={a.most} />
          {Math.ceil(r.words / 210)} min
        </button>
      ))}
      <h3>Repeated phrases</h3>
      {a.repeated.map(([k, n]) => (
        <small key={k}>
          {k} × {n}
        </small>
      ))}
      {s.gameTools && <h3>Dialogue balance</h3>}
      {a.speakers.map(([k, n]) => (
        <p key={k}>
          {k || "Narration"} · {n} lines
        </p>
      ))}
      <h3>Appearance heatmap</h3>
      <div className="heat">
        {characters.map((e) => (
          <div key={e.id}>
            <span>{e.title}</span>
            {a.rows.map((r, i) => {
              const n = a.heat[i]?.get(e.id) || 0;
              return (
                <button
                  key={r.id}
                  title={r.name + " · " + n + " mentions"}
                  onClick={() => s.go(r.id)}
                  style={{
                    background:
                      "rgba(159,119,215," +
                      Math.min(
                        0.95,
                        0.09 + 0.17 * n + (r.cast.includes(e.id) ? 0.15 : 0),
                      ) +
                      ")",
                  }}
                >
                  {n || "·"}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Computed only while open: the analysis reads the whole manuscript. */
export function Analysis({ s }: { s: Studio }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Pacing, repeated phrases and character appearances</summary>
      {open && <Report s={s} />}
    </details>
  );
}
