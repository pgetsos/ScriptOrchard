import { useState } from "react";
import { ask } from "./ui";
import { id, type Game, type Line } from "../shared/model";
import { findIssues } from "../shared/game";
import {
  linkNotes,
  narrativeReport,
  replay,
  type Scenario,
} from "../shared/narrative";
import type { Studio } from "./store";
import { Picker } from "./Picker";
import { lineWords } from "./game/labels";
import { plural, t } from "./i18n";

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
    /** What the English report says, in the language of the interface. */
    failures: Map<string, string>;
    notes: string[];
  }>();
  const { report, failures, notes } = last?.game === g ? last : {};
  function run() {
    record({
      game: g,
      report: narrativeReport(g, s.p),
      failures: new Map(g.scenarios?.map((x) => [x.id, replay(g, x, t).error])),
      notes: [...linkNotes(g, t), ...findIssues(s.p).map((x) => t(x))],
    });
  }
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
  const options = {
    items: g.lines,
    itemKey: (l: Line) => l.id,
    text: (l: Line, i: number) =>
      [i + 1, l.entry, l.speaker, l.text.slice(0, 55)]
        .filter(Boolean)
        .join(" · "),
    words: lineWords,
  };
  let next = lines.get(current?.start);
  const steps = (current?.path || []).map((key, i) => {
    const line = next,
      choice = line?.choices.find((c) => c.id === key);
    next = lines.get(choice?.target || "");
    return (
      <li key={i}>
        {line?.speaker} ·{" "}
        {choice?.text || (choice ? t("Continue") : t("Missing choice"))}{" "}
        <button
          disabled={locked}
          onClick={() => patch({ path: current.path.slice(0, i) })}
        >
          {t("Undo from step {n}", { n: String(i + 1) })}
        </button>
      </li>
    );
  });
  const choices = next?.choices || [];
  if (!g.lines.length) return null;
  return (
    <section className="stack narrative-tests">
      <div className="flow">
        <h2 className="grow">{t("Narrative tests")}</h2>
        <button
          disabled={locked || tests.length >= 200}
          onClick={() => {
            const key = id();
            edit((items) =>
              items.push({
                id: key,
                // not translated: saved in the project
                title: "Test " + (items.length + 1),
                start: g.lines[0].id,
                path: [],
                expected: "",
              }),
            );
            pick(key);
          }}
        >
          {t("New test")}
        </button>
        <button className="primary" onClick={run}>
          {t("Run checks")}
        </button>
      </div>
      {!current ? (
        <small>
          {t(
            "Save a path to replay after edits, or check all routes and production now.",
          )}
        </small>
      ) : (
        <>
          <div className="twins">
            <label>
              {t("Saved test")}
              <select value={current.id} onChange={(e) => pick(e.target.value)}>
                {tests.map((test) => (
                  <option key={test.id} value={test.id}>
                    {test.title || t("Untitled")}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("Test name")}
              <input
                value={current.title}
                disabled={locked}
                onChange={(e) => patch({ title: e.target.value })}
              />
            </label>
            <label>
              {t("Starting line")}
              <Picker
                {...options}
                label={t("Starting line")}
                value={current.start}
                missing={t("Missing start")}
                disabled={locked}
                onChange={async (start) => {
                  if (
                    !steps.length ||
                    (await ask({
                      title: t("Change the starting line?"),
                      body: t(
                        "The recorded steps of this test start over from the new line.",
                      ),
                      confirm: t("Reset steps"),
                    }))
                  )
                    patch({ start, path: [] });
                }}
              />
            </label>
            <label>
              {t("Expected result")}
              <Picker
                {...options}
                label={t("Expected result")}
                value={current.expected}
                blank={t("Any ending")}
                missing={t("Missing destination")}
                disabled={locked}
                onChange={(expected) => patch({ expected })}
              />
            </label>
          </div>
          {steps.length > 0 && <ol>{steps}</ol>}
          <div className="flow">
            {choices.length > 0 ? (
              <label className="grow">
                {t("Append choice")}
                <select
                  disabled={locked || steps.length >= 500}
                  value=""
                  onChange={(e) =>
                    patch({ path: [...current.path, e.target.value] })
                  }
                >
                  <option value="" disabled>
                    {t("Choose the next response")}
                  </option>
                  {choices.map((c, i) => (
                    <option key={c.id} value={c.id}>
                      {i + 1} · {c.text || t("Continue")}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <small className="grow">
                {next ? t("Last line") : t("No further choices")}
              </small>
            )}
            <button
              disabled={locked}
              className="danger"
              onClick={() =>
                s.undoable(t("Narrative test deleted"), (p) => {
                  const items = p.game?.scenarios;
                  if (items)
                    items.splice(
                      items.findIndex((x) => x.id === current.id),
                      1,
                    );
                })
              }
            >
              {t("Delete test")}
            </button>
          </div>
        </>
      )}
      {report && (
        <>
          <h3>{t("Story logic")}</h3>
          <div className="flow">
            <strong role="status" className="grow">
              {[
                report.partial
                  ? t("Partial search")
                  : report.passed
                    ? t("Checks passed")
                    : t("Check failures"),
                plural(
                  tests.length,
                  {
                    one: "{passed} / {n} test",
                    other: "{passed} / {n} tests",
                  },
                  { passed: report.scenarios.filter((x) => x.passed).length },
                ),
                plural(report.routes.dead, {
                  one: "{n} trapped state",
                  other: "{n} trapped states",
                }),
                report.routes.repeated > 0 &&
                  plural(report.routes.repeated, {
                    one: "{n} more when a conversation is played again",
                    other: "{n} more when a conversation is played again",
                  }),
              ]
                .filter(Boolean)
                .join(" · ")}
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
              {t("Download report")}
            </button>
          </div>
          {report.scenarios.map((test) => (
            <details key={test.id} open={!test.passed}>
              <summary>
                {test.title} ·{" "}
                {test.passed
                  ? t("Passed")
                  : t("Step {n}", { n: String(test.step) }) +
                    " · " +
                    failures!.get(test.id)}
              </summary>
              <div className="flow">
                <button onClick={() => pick(test.id)}>
                  {t("Review test")}
                </button>
                {lines.has(test.state.at) && (
                  <button onClick={() => open(lines.get(test.state.at)!)}>
                    {test.passed ? t("Inspect line") : t("Edit failing line")}
                  </button>
                )}
              </div>
              <pre>{JSON.stringify(test.state, null, 2)}</pre>
            </details>
          ))}
          {report.references.map((x, i) => {
            const [problem, ...rest] = x.split(" · "),
              key = rest.join(" · ");
            const target =
              lines.get(key) ||
              g.lines.find((l) => l.choices.some((c) => c.id === key));
            return target ? (
              <button key={i} onClick={() => open(target)}>
                {t(problem)} ·{" "}
                {target.entry?.trim() ||
                  target.text.slice(0, 60) ||
                  t("Untitled line")}
              </button>
            ) : (
              <small key={i}>
                {t(problem)} · {key}
              </small>
            );
          })}
          <details>
            <summary>
              {plural(notes!.length, {
                one: "Review graph and continuity · {n} note",
                other: "Review graph and continuity · {n} notes",
              })}
            </summary>
            {notes!.map((x, i) => (
              <p key={i}>{x}</p>
            ))}
          </details>
          <h3>{t("Recording and translation readiness")}</h3>
          <div className="flow">
            <button onClick={() => s.jump("Game", "Production")}>
              {t("Review recordings")}
            </button>
            <button onClick={() => s.jump("Game", "Localization")}>
              {t("Review translations")}
            </button>
          </div>
          {report.production.map((p) => (
            <small key={p.locale}>
              {t(
                "{language} · {pending} pending translations · {missing} missing takes · {stale} unverified · {retakes} retakes",
                {
                  language:
                    p.locale === "Source"
                      ? t("Source", {}, "language")
                      : p.locale,
                  pending: p.pending,
                  missing: p.missingAudio,
                  stale: p.stale,
                  retakes: p.retakes,
                },
              )}
            </small>
          ))}
        </>
      )}
    </section>
  );
}
