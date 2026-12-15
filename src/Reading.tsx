import { useState, useEffect } from "react";
import { sceneLabel } from "./ui";
import { mentions } from "../server/model";
import type { Studio } from "./store";
function plain(body: string) {
  return body.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
}
export function Analysis({ s }: { s: Studio }) {
  const [pattern, type] = useState(""),
    [scope, filter] = useState("All"),
    [regex, toggle] = useState(false),
    [message, notify] = useState(""),
    [hits, list] = useState<number[]>([]);
  const rows = s.rows.map((r) => ({
    name: sceneLabel(r),
    text: plain(r.scene.body),
    id: r.scene.id,
    kind: "Scenes",
    open: () => s.go(r.scene.id),
  }));
  const corpus = [
    ...rows,
    ...s.p.entries.map((e) => ({
      name: e.title,
      text: e.body,
      id: e.id,
      kind: "Codex",
      open: () => s.open("Codex entry", e.id),
    })),
    ...s.p.snippets.map((e) => ({
      name: e.title,
      text: e.body,
      id: e.id,
      kind: "Snippets",
      open: () => s.open("Snippet", e.id),
    })),
    ...(s.p.game?.lines || []).map((l) => ({
      name: l.speaker,
      text: [l.text, ...l.choices.map((c) => c.text)].join("\n"),
      id: l.id,
      kind: "Dialogue",
      open: () => s.jump("Game"),
    })),
  ];
  const text = rows.map((r) => r.text).join(" "),
    words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const sentences = text.split(/[.!?;…]+/).filter((x) => x.trim()).length;
  const frequent = new Map<string, number>(),
    speakers = new Map<string, number>();
  for (let i = 0; i < words.length - 2; i++) {
    const phrase = words.slice(i, i + 3).join(" ");
    frequent.set(phrase, (frequent.get(phrase) || 0) + 1);
  }
  for (const l of s.p.game?.lines || [])
    speakers.set(l.speaker, (speakers.get(l.speaker) || 0) + 1);
  const lengths = rows.map((r) => r.text.split(/\s+/).filter(Boolean).length);
  return (
    <details>
      <summary>Search, pacing and character appearances</summary>
      <div className="stack">
        <div className="flow">
          <input
            placeholder="Search pattern"
            value={pattern}
            onChange={(e) => type(e.target.value)}
          />
          <select
            aria-label="Search scope"
            value={scope}
            onChange={(e) => filter(e.target.value)}
          >
            {["All", "Scenes", "Codex", "Snippets", "Dialogue"].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </div>
        <label>
          <input
            type="checkbox"
            checked={regex}
            onChange={(e) => toggle(e.target.checked)}
          />
          Regular expression
        </label>
        <button
          disabled={!pattern}
          onClick={() => {
            const worker = new Worker(
              new URL("./find.worker.ts", import.meta.url),
              { type: "module" },
            );
            const timer = setTimeout(() => {
              worker.terminate();
              notify("Search timed out. Use a simpler pattern.");
            }, 1500);
            worker.onmessage = (e) => {
              clearTimeout(timer);
              worker.terminate();
              notify(e.data.message);
              list(e.data.hits);
            };
            worker.postMessage({
              regex,
              pattern,
              corpus: corpus.map((x) =>
                scope === "All" || x.kind === scope
                  ? x.name + " " + x.text
                  : null,
              ),
            });
          }}
        >
          Find matches
        </button>
        <small>{message}</small>
        {hits.map(
          (i) =>
            corpus[i] && (
              <button key={i} onClick={corpus[i].open}>
                {corpus[i].name} · {corpus[i].text.slice(0, 100)}
              </button>
            ),
        )}
        <h3>Readability and pacing</h3>
        <p>
          {Math.round(words.length / Math.max(1, sentences))} words per sentence
          ·{" "}
          {Math.round(
            (100 * words.filter((w) => w.length > 8).length) /
              Math.max(1, words.length),
          )}
          % long words
        </p>
        {rows.map((r, i) => (
          <button key={r.id} onClick={r.open}>
            {r.name}
            <meter value={lengths[i]} max={Math.max(1, ...lengths)} />
            {Math.ceil(lengths[i] / 210)} min
          </button>
        ))}
        <h3>Repeated phrases</h3>
        {[...frequent]
          .filter((x) => x[1] > 1)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 15)
          .map(([k, n]) => (
            <small key={k}>
              {k} × {n}
            </small>
          ))}
        <h3>Dialogue balance</h3>
        {[...speakers].map(([k, n]) => (
          <p key={k}>
            {k || "Narration"} · {n} lines
          </p>
        ))}
        <h3>Appearance heatmap</h3>
        <div className="heat">
          {s.p.entries
            .filter((e) => /character|npc/i.test(e.category))
            .map((e) => (
              <div key={e.id}>
                <span>{e.title}</span>
                {rows.map((r, i) => {
                  const n = mentions(e, r.text)
                    ? [e.title, ...e.aliases]
                        .filter(Boolean)
                        .reduce(
                          (a, k) =>
                            a +
                            r.text.toLowerCase().split(k.toLowerCase()).length -
                            1,
                          0,
                        )
                    : 0;
                  return (
                    <button
                      key={r.id}
                      title={r.name + " · " + n + " mentions"}
                      onClick={r.open}
                      style={{
                        background:
                          "rgba(159,119,215," +
                          Math.min(
                            0.95,
                            0.09 +
                              0.17 * n +
                              (s.rows[i].scene.cast?.includes(e.id) ? 0.15 : 0),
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
    </details>
  );
}
