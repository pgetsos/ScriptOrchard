import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Game } from "../../shared/model";
import { book } from "../store";
import { Virtual } from "../Virtual";
import { number, plural, t } from "../i18n";
type Coverage = { seen: string[]; paths: string[][] };
export function useCoverage(g: Game, first: string) {
  const key = "play:" + book;
  const [data, setData] = useState<Coverage>(() => {
    try {
      return (
        JSON.parse(localStorage.getItem(key) || "null") || {
          seen: [],
          paths: [],
        }
      );
    } catch {
      return { seen: [], paths: [] };
    }
  });
  const path = useRef([first]);
  function record(ids: string[], reset = false) {
    path.current = ids;
    const at = g.lines.find((l) => l.id === ids.at(-1)),
      end = !at?.choices.length;
    setData((prev) => {
      const paths = reset ? [] : prev.paths;
      return {
        seen: [...new Set([...(reset ? [] : prev.seen), ...ids])],
        paths:
          end && !paths.some((p) => p.join("/") === ids.join("/"))
            ? [...paths, ids].slice(-200)
            : paths,
      };
    });
  }
  const begin = useEffectEvent((id: string) => record([id]));
  useEffect(() => begin(first), [first]);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(data));
    } catch {}
  }, [key, data]);
  const choices = g.lines.flatMap((l) => l.choices),
    ends = [
      ...choices.filter((c) => !c.target),
      ...g.lines.filter((l) => !l.choices.length),
    ];
  const seen = new Set(data.seen);
  const count = (nodes: { id: string }[]) =>
    number(nodes.filter((l) => seen.has(l.id)).length) +
    " / " +
    number(nodes.length);
  const all = [...g.lines, ...choices],
    lookup = new Map(all.map((l) => [l.id, l.text || t("Continue")]));
  const report = (
    <details open>
      <summary>
        {plural(data.paths.length, {
          one: "Coverage · {n} completed path",
          other: "Coverage · {n} completed paths",
        })}
      </summary>
      <p>
        {t("{lines} lines · {choices} choices · {endings} endings", {
          lines: count(g.lines),
          choices: count(choices),
          endings: count(ends),
        })}
      </p>
      <details>
        <summary>{t("Untested lines and choices")}</summary>
        <Virtual
          items={all.filter((l) => !seen.has(l.id))}
          itemKey={(l) => l.id}
          label={t("Untested lines and choices")}
          estimate={40}
        >
          {(l) => <p>{lookup.get(l.id)}</p>}
        </Virtual>
      </details>
      <details>
        <summary>{t("Recent paths")}</summary>
        {data.paths.map((p, i) => (
          <p key={i}>
            {p.map((id) => lookup.get(id) || t("Removed")).join(" → ")}
          </p>
        ))}
      </details>
      <button onClick={() => record(path.current, true)}>
        {t("Clear earlier runs")}
      </button>
    </details>
  );
  return {
    report,
    record,
    restart: () => record([first]),
    step: (choice: string, target: string) =>
      record([...path.current, choice, ...(target ? [target] : [])]),
  };
}
