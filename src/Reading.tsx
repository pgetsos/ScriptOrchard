import { useMemo, useState, type CSSProperties } from "react";
import { sceneLabel } from "./ui";
import { characterTest } from "../shared/categories";
import type { Studio } from "./store";
import { Virtual } from "./Virtual";
import { nameMatcher } from "./names";
import { sceneText, wordCount } from "../shared/text";
import { plural, t } from "./i18n";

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
      <h3>{t("Readability and pacing")}</h3>
      <p>
        {plural(a.perSentence, {
          one: "{n} word per sentence",
          other: "{n} words per sentence",
        })}{" "}
        · {t("{n}% long words", { n: a.long })}
      </p>
      <Virtual
        items={a.rows}
        itemKey={(r) => r.id}
        estimate={38}
        gap={12}
        label={t("Length of each scene")}
      >
        {(r) => (
          <button onClick={() => s.go(r.id)}>
            {r.name}
            <meter value={r.words} max={a.most} />
            {t("{n} min", { n: Math.ceil(r.words / 210) })}
          </button>
        )}
      </Virtual>
      <h3>{t("Repeated phrases")}</h3>
      {a.repeated.map(([k, n]) => (
        <small key={k}>
          {k} × {n}
        </small>
      ))}
      {s.gameTools && <h3>{t("Dialogue balance")}</h3>}
      {a.speakers.map(([k, n]) => (
        <p key={k}>
          {k || t("Narration")} ·{" "}
          {plural(n, { one: "{n} line", other: "{n} lines" })}
        </p>
      ))}
      <h3>{t("Appearance heatmap")}</h3>
      <div className="heat">
        <Virtual
          items={characters}
          itemKey={(e) => e.id}
          estimate={42}
          gap={6}
          label={t("Characters")}
        >
          {(e) => (
            <div
              className="heat-row"
              style={{ "--scenes": a.rows.length } as CSSProperties}
            >
              <span>{e.title}</span>
              {a.rows.map((r, i) => {
                const n = a.heat[i]?.get(e.id) || 0,
                  cast = r.cast.includes(e.id);
                if (!n && !cast) return null;
                const name =
                  r.name +
                  " · " +
                  plural(n, { one: "{n} mention", other: "{n} mentions" });
                return (
                  <button
                    key={r.id}
                    title={name}
                    aria-label={name}
                    onClick={() => s.go(r.id)}
                    style={
                      {
                        "--at": i,
                        "--share":
                          Math.min(95, 9 + 17 * n + (cast ? 15 : 0)) + "%",
                      } as CSSProperties
                    }
                  >
                    {n || "·"}
                  </button>
                );
              })}
            </div>
          )}
        </Virtual>
      </div>
    </div>
  );
}

/** Computed only while open: the analysis reads the whole manuscript. */
export function Analysis({ s }: { s: Studio }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {t("Pacing, repeated phrases and character appearances")}
      </summary>
      {open && <Report s={s} />}
    </details>
  );
}
