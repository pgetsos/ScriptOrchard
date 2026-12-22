import { useSyncExternalStore } from "react";
import { gameContext } from "../shared/graph";
import { id } from "../shared/model";
import { ContextMeter } from "./ContextMeter";
import { ask } from "./ui";
import type { Studio } from "./store";
import type { useWorkshop } from "./useWorkshop";
import { delayed, setAutomatic } from "./workQueue";
import { agents, chapterTask, factsTask, type Agent } from "./workTasks";

/** Who does the work, with which model, and what to ask for. */
export function WorkshopTeam({
  s,
  w,
}: {
  s: Studio;
  w: ReturnType<typeof useWorkshop>;
}) {
  const {
    models,
    model,
    choose,
    checking,
    refreshModels,
    contextSize,
    profile,
    pick,
    assistant,
    agent,
    select,
    prompt,
    type,
    style,
    guide,
    memory,
    remember,
    lang,
    locale,
    auto,
    submitting,
    submit,
    task,
  } = w;
  const late = useSyncExternalStore(delayed.subscribe, delayed.get);
  function translations() {
    const tasks = (s.p.game?.lines || []).flatMap((l) =>
      [l, ...l.choices]
        .filter(
          (t) =>
            t.text.trim() &&
            (!t.translations[lang]?.trim() ||
              t.translatedFrom?.[lang] !== t.text),
        )
        .map((t) => ({
          type: "Translation",
          label: lang + " · " + t.text,
          scene:
            s.rows.find((r) => r.scene.id === l.scene)?.scene.id ||
            s.row.scene.id,
          line: t.id,
          lang,
          source: t.text,
          previous: t.translations[lang],
          prompt:
            agents.Translator +
            " Return only the translated source in " +
            lang +
            ". Glossary: " +
            (s.p.glossary || "") +
            "\nSpeaker: " +
            ("speaker" in t ? t.speaker : "Player") +
            "\nSituation: " +
            l.text +
            "\nSource: " +
            t.text,
        })),
    );
    void submit(tasks);
  }
  return (
    <section className="stack">
      <h2>Writing team</h2>
      <small>These profiles are also available in the writing assistant.</small>
      <select
        aria-label="Profile"
        value={profile}
        onChange={(e) => pick(e.target.value)}
      >
        <option value="">Default editor</option>
        {s.p.assistants?.map((a) => (
          <option key={a.id} value={a.id}>
            {a.title}
          </option>
        ))}
      </select>
      <button
        onClick={() => {
          const key = id();
          s.update((p) =>
            (p.assistants ??= []).push({
              id: key,
              title: "New editor",
              body: "",
            }),
          );
          pick(key);
        }}
      >
        New assistant
      </button>
      {assistant && (
        <>
          <label>
            Assistant name
            <input
              value={assistant.title}
              onChange={(e) =>
                s.update(
                  (p) =>
                    (p.assistants!.find((x) => x.id === profile)!.title =
                      e.target.value),
                )
              }
            />
          </label>
          <label>
            Role and instructions
            <textarea
              value={assistant.body}
              rows={4}
              onChange={(e) =>
                s.update(
                  (p) =>
                    (p.assistants!.find((x) => x.id === profile)!.body =
                      e.target.value),
                )
              }
            />
          </label>
          <button
            onClick={() => {
              s.update(
                (p) =>
                  (p.assistants = p.assistants!.filter(
                    (x) => x.id !== profile,
                  )),
              );
              pick("");
            }}
          >
            Remove profile
          </button>
        </>
      )}

      <label>
        Specialist
        <select
          aria-label="Specialist"
          value={agent}
          onChange={(e) => select(e.target.value as Agent)}
        >
          {Object.keys(agents)
            .filter((a) => s.gameTools || a !== "Game designer")
            .map((a) => (
              <option key={a}>{a}</option>
            ))}
        </select>
      </label>
      <small>{agents[agent]}</small>
      <label>
        Worker model
        <select
          aria-label="Worker model"
          disabled={!models.length || checking}
          value={model}
          onChange={(e) => choose(e.target.value)}
        >
          {!models.length && (
            <option value="">
              {checking ? "Checking connections…" : "No model connected"}
            </option>
          )}
          {models.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
      {!model && (
        <div className="model-help">
          <p>
            {window.orchard
              ? "Sign in to Codex or Claude on this computer"
              : "Use the Desktop Bridge for Codex or Claude"}
            , or connect an Ollama writing model. Your manuscript and planning
            tools work without AI.
          </p>
          {s.user.role === "owner" && (
            <button onClick={() => s.open("Connect AI")}>Connect AI</button>
          )}
          <button disabled={checking} onClick={refreshModels}>
            Refresh models
          </button>
        </div>
      )}
      <label>
        <input
          type="checkbox"
          checked={style}
          onChange={(e) => guide(e.target.checked)}
        />
        Match my writing using earlier prose
      </label>
      <label>
        <input
          type="checkbox"
          checked={memory}
          onChange={(e) => remember(e.target.checked)}
        />
        Retrieve earlier story context
      </label>
      <label>
        Scene task
        <textarea
          rows={4}
          aria-label="Scene task"
          value={prompt}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      <fieldset
        style={{ padding: 0, margin: 0, border: 0, minWidth: 0 }}
        disabled={!model || submitting}
        className="flow"
      >
        <button onClick={() => submit([task(s.row, "Review")])}>
          Run for current scene
        </button>
        <button onClick={() => submit([task(s.row, "Review")], true)}>
          Preview context
        </button>
        <button onClick={() => submit(s.rows.map((r) => task(r, "Review")))}>
          Queue all scenes
        </button>
        <button
          onClick={() =>
            submit(
              s.rows
                .filter((r) => r.chapter.id === s.row.chapter.id)
                .map((r) => task(r, "Revision")),
            )
          }
        >
          Propose chapter edits
        </button>
        <button onClick={() => submit([factsTask(s.row)])}>
          Extract Codex
        </button>
        <button onClick={() => submit([chapterTask(s.row)])}>
          Summarize chapter
        </button>
      </fieldset>
      {model && (
        <ContextMeter
          s={s}
          model={model}
          context={contextSize}
          request={{
            scene: s.row.scene.id,
            scope: "Scene",
            prompt: task(s.row, "Review").prompt,
            extra: [],
            auto: true,
            previous: true,
            future: false,
          }}
          note={
            "For the current scene." +
            (memory
              ? " Retrieved story context adds up to about 1,900 tokens."
              : "")
          }
        />
      )}
      {submitting && <small role="status">Preparing context…</small>}
      {s.row.chapter.recap && <p>{s.row.chapter.recap}</p>}
      <label>
        <input
          type="checkbox"
          checked={!!auto}
          disabled={!auto && !model}
          onChange={async (e) => {
            const checked = e.target.checked;
            if (
              checked &&
              !(await ask({
                title: "Send scenes automatically?",
                body:
                  "Changed scenes and completed chapters will be sent to " +
                  model +
                  " for Codex suggestions and summaries after editing pauses.",
                confirm: "Turn on",
              }))
            )
              return;
            setAutomatic(s.user.name, checked ? model : "");
          }}
        />
        Auto-extract facts and summarize completed chapters{" "}
        {auto && " · " + auto}
      </label>
      {late && <small role="status">{late}</small>}
      {s.gameTools && (
        <>
          <h3>Playtester</h3>
          <div className="flow">
            {["Cautious", "Curious", "Impatient"].map((persona) => (
              <button
                key={persona}
                disabled={!model || submitting || !s.p.game?.lines.length}
                onClick={() =>
                  submit([
                    {
                      type: "playtest",
                      label: persona + " player",
                      scene: s.row.scene.id,
                      prompt:
                        "Simulate a " +
                        persona +
                        " player choosing from these conversations. Respect state and prerequisites. Give line IDs, a path and likely issues. Flag uncertainty. " +
                        gameContext(s.p.game),
                    },
                  ])
                }
              >
                {persona}
              </button>
            ))}
          </div>
          <h3>Localization</h3>
          <input
            aria-label="Target locale"
            value={lang}
            onChange={(e) => locale(e.target.value)}
          />
          <label>
            Translation glossary
            <textarea
              rows={4}
              value={s.p.glossary || ""}
              onChange={(e) => s.update((p) => (p.glossary = e.target.value))}
            />
          </label>
          <button
            disabled={
              !model ||
              submitting ||
              !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang)
            }
            onClick={translations}
          >
            Translate missing or outdated lines
          </button>
        </>
      )}
    </section>
  );
}
