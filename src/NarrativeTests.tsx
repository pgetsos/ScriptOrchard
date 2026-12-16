import { useState } from "react";
import { ask } from "./ui";
import { id, type Game, type Line } from "../server/model";
import { narrativeReport, type Scenario } from "../server/narrative";
import type { Studio } from "./store";

export function NarrativeTests({
  s,
  g,
  open,
}: {
  s: Studio;
  g: Game;
  open: (l: Line) => void;
}) {
  const [active, pick] = useState(s.view("Routes:test", ""));
  const [last, record] = useState<{
    game: Game;
    report: ReturnType<typeof narrativeReport>;
  }>();
  const report = last?.game === g ? last.report : undefined;
  const tests = g.scenarios || [],
    current = tests.find((x) => x.id === active) || tests[0];
  const locked = s.user.role === "viewer";
  function edit(fn: (items: Scenario[]) => void) {
    s.update((p) => {
      if (p.game) fn((p.game.scenarios ??= []));
    });
  }
  function patch(fields: Partial<Scenario>) {
    edit((items) =>
      Object.assign(
        items.find((x) => x.id === current.id)!,
        fields,
      ),
    );
  }
  const lines = new Map(g.lines.map((l) => [l.id, l]));
  const options = g.lines.map((l, i) => (
    <option key={l.id} value={l.id}>
      {i + 1} ·{" "}
      {[l.entry, l.speaker, l.text.slice(0, 55)].filter(Boolean).join(" · ")}
    </option>
  ));
  let next = lines.get(current?.start);
  const steps = (current?.path || []).map((key, i) => {
    const line = next,
      choice = line?.choices.find((c) => c.id === key);
    next = lines.get(choice?.target || "");
    return (
      <li key={i}>
        {line?.speaker} ·{" "}
        {choice?.text || (choice ? "Continue" : "Missing choice")}{" "}
        <button
          disabled={locked}
          onClick={() => patch({ path: current.path.slice(0, i) })}
        >
          Undo from step {i + 1}
        </button>
      </li>
    );
  });
  const choices = next?.choices || [];
  if (!g.lines.length) return null;
  return (
    <section className="stack narrative-tests">
      <div className="flow">
        <h2 className="grow">Narrative tests</h2>
        <button
          disabled={locked || tests.length >= 200}
          onClick={() => {
            const key = id();
            edit((items) =>
              items.push({
                id: key,
                title: "Test " + (items.length + 1),
                start: g.lines[0].id,
                path: [],
                expected: "",
              }),
            );
            pick(key);
          }}
        >
          New test
        </button>
        <button
          className="primary"
          onClick={() => record({ game: g, report: narrativeReport(g, s.p) })}
        >
          Run checks
        </button>
      </div>
      {!current ? (
        <small>
          Save a path to replay after edits, or check all routes and production
          now.
        </small>
      ) : (
        <>
          <div className="twins">
            <label>
              Saved test
              <select value={current.id} onChange={(e) => pick(e.target.value)}>
                {tests.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title || "Untitled"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Test name
              <input
                value={current.title}
                disabled={locked}
                onChange={(e) => patch({ title: e.target.value })}
              />
            </label>
            <label>
              Starting line
              <select
                value={current.start}
                disabled={locked}
                onChange={async (e) => {
                  const start = e.target.value;
                  if (
                    !steps.length ||
                    (await ask({
                      title: "Change the starting line?",
                      body: "The recorded steps of this test start over from the new line.",
                      confirm: "Reset steps",
                    }))
                  )
                    patch({ start, path: [] });
                }}
              >
                {!lines.has(current.start) && (
                  <option value={current.start}>Missing start</option>
                )}
                {options}
              </select>
            </label>
            <label>
              Expected result
              <select
                value={current.expected}
                disabled={locked}
                onChange={(e) => patch({ expected: e.target.value })}
              >
                <option value="">Any ending</option>
                {current.expected && !lines.has(current.expected) && (
                  <option value={current.expected}>Missing destination</option>
                )}
                {options}
              </select>
            </label>
          </div>
          {steps.length > 0 && <ol>{steps}</ol>}
          <div className="flow">
            {choices.length > 0 ? (
              <label className="grow">
                Append choice
                <select
                  disabled={locked || steps.length >= 500}
                  value=""
                  onChange={(e) =>
                    patch({ path: [...current.path, e.target.value] })
                  }
                >
                  <option value="" disabled>
                    Choose the next response
                  </option>
                  {choices.map((c, i) => (
                    <option key={c.id} value={c.id}>
                      {i + 1} · {c.text || "Continue"}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <small className="grow">
                {next ? "Last line" : "No further choices"}
              </small>
            )}
            <button
              disabled={locked}
              className="danger"
              onClick={() =>
                s.undoable("Narrative test deleted", (p) => {
                  const items = p.game?.scenarios;
                  if (items)
                    items.splice(
                      items.findIndex((t) => t.id === current.id),
                      1,
                    );
                })
              }
            >
              Delete test
            </button>
          </div>
        </>
      )}
      {report && (
        <>
          <h3>Story logic</h3>
          <div className="flow">
            <strong role="status" className="grow">
              {report.partial
                ? "Partial search"
                : report.passed
                  ? "Checks passed"
                  : "Check failures"}{" "}
              · {report.scenarios.filter((t) => t.passed).length} /{" "}
              {tests.length} tests · {report.routes.dead} trapped states
            </strong>
            <button
              onClick={() => {
                const a = document.createElement("a");
                a.href = URL.createObjectURL(
                  new Blob([JSON.stringify(report, null, 2)], {
                    type: "application/json",
                  }),
                );
                a.download = "narrative-report.json";
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 1000);
              }}
            >
              Download report
            </button>
          </div>
          {report.scenarios.map((t) => (
            <details key={t.id} open={!t.passed}>
              <summary>
                {t.title} ·{" "}
                {t.passed ? "Passed" : "Step " + t.step + " · " + t.error}
              </summary>
              <div className="flow">
                <button onClick={() => pick(t.id)}>Review test</button>
                {lines.has(t.state.at) && (
                  <button onClick={() => open(lines.get(t.state.at)!)}>
                    {t.passed ? "Inspect line" : "Edit failing line"}
                  </button>
                )}
              </div>
              <pre>{JSON.stringify(t.state, null, 2)}</pre>
            </details>
          ))}
          {report.references.map((x, i) => (
            <small key={i}>{x}</small>
          ))}
          <details>
            <summary>
              Review graph and continuity ·{" "}
              {report.graph.length + (report.continuity?.length || 0)} notes
            </summary>
            {[...report.graph, ...(report.continuity || [])].map((x, i) => (
              <p key={i}>{x}</p>
            ))}
          </details>
          <h3>Recording and translation readiness</h3>
          <div className="flow">
            <button onClick={() => s.jump("Game", "Production")}>
              Review recordings
            </button>
            <button onClick={() => s.jump("Game", "Localization")}>
              Review translations
            </button>
          </div>
          {report.production.map((p) => (
            <small key={p.locale}>
              {p.locale} · {p.pending} pending translations · {p.missingAudio}{" "}
              missing takes · {p.stale} unverified · {p.retakes} retakes
            </small>
          ))}
        </>
      )}
    </section>
  );
}
