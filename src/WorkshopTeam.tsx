import { useSyncExternalStore } from "react";
import { gameContext } from "../shared/graph";
import { id } from "../shared/model";
import { ContextMeter } from "./ContextMeter";
import { ask } from "./ui";
import type { Studio } from "./store";
import type { useWorkshop } from "./useWorkshop";
import { delayed, setAutomatic } from "./workQueue";
import {
  agentNames,
  agents,
  chapterTask,
  factsTask,
  type Agent,
} from "./workTasks";

/** Players that a model imitates. */
// i18n
const personas = ["Cautious", "Curious", "Impatient"];
import { t } from "./i18n";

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
          (x) =>
            x.text.trim() &&
            (!x.translations[lang]?.trim() ||
              x.translatedFrom?.[lang] !== x.text),
        )
        .map((x) => ({
          type: "Translation",
          label: lang + " · " + x.text,
          scene:
            s.rows.find((r) => r.scene.id === l.scene)?.scene.id ||
            s.row.scene.id,
          line: x.id,
          lang,
          source: x.text,
          previous: x.translations[lang],
          prompt:
            agents.Translator +
            " Return only the translated source in " +
            lang +
            ". Glossary: " +
            (s.p.glossary || "") +
            "\nSpeaker: " +
            ("speaker" in x ? x.speaker : "Player") +
            "\nSituation: " +
            l.text +
            "\nSource: " +
            x.text,
        })),
    );
    void submit(tasks);
  }
  return (
    <section className="stack">
      <h2>{t("Writing team")}</h2>
      <small>
        {t("These profiles are also available in the writing assistant.")}
      </small>
      <select
        aria-label={t("Profile")}
        value={profile}
        onChange={(e) => pick(e.target.value)}
      >
        <option value="">{t("Default editor")}</option>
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
              // not translated: saved in the project
              title: "New editor",
              body: "",
            }),
          );
          pick(key);
        }}
      >
        {t("New assistant")}
      </button>
      {assistant && (
        <>
          <label>
            {t("Assistant name")}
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
            {t("Role and instructions")}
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
            {t("Remove profile")}
          </button>
        </>
      )}

      <label>
        {t("Specialist")}
        <select
          aria-label={t("Specialist")}
          value={agent}
          onChange={(e) => select(e.target.value as Agent)}
        >
          {agentNames
            .filter((a) => s.gameTools || a !== "Game designer")
            .map((a) => (
              <option key={a} value={a}>
                {t(a)}
              </option>
            ))}
        </select>
      </label>
      <small>{t(agents[agent])}</small>
      <label>
        {t("Worker model")}
        <select
          aria-label={t("Worker model")}
          disabled={!models.length || checking}
          value={model}
          onChange={(e) => choose(e.target.value)}
        >
          {!models.length && (
            <option value="">
              {checking ? t("Checking connections…") : t("No model connected")}
            </option>
          )}
          {models.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </label>
      {!model && (
        <div className="model-help">
          <p>
            {window.orchard
              ? t(
                  "Sign in to Codex or Claude on this computer, or connect an Ollama writing model. Your manuscript and planning tools work without AI.",
                )
              : t(
                  "Use the Desktop Bridge for Codex or Claude, or connect an Ollama writing model. Your manuscript and planning tools work without AI.",
                )}
          </p>
          {s.user.role === "owner" && (
            <button onClick={() => s.open("Connect AI")}>
              {t("Connect AI")}
            </button>
          )}
          <button disabled={checking} onClick={refreshModels}>
            {t("Refresh models")}
          </button>
        </div>
      )}
      <label>
        <input
          type="checkbox"
          checked={style}
          onChange={(e) => guide(e.target.checked)}
        />
        {t("Match my writing using earlier prose")}
      </label>
      <label>
        <input
          type="checkbox"
          checked={memory}
          onChange={(e) => remember(e.target.checked)}
        />
        {t("Retrieve earlier story context")}
      </label>
      <label>
        {t("Scene task")}
        <textarea
          rows={4}
          aria-label={t("Scene task")}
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
          {t("Run for current scene")}
        </button>
        <button onClick={() => submit([task(s.row, "Review")], true)}>
          {t("Preview context")}
        </button>
        <button onClick={() => submit(s.rows.map((r) => task(r, "Review")))}>
          {t("Queue all scenes")}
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
          {t("Propose chapter edits")}
        </button>
        <button onClick={() => submit([factsTask(s.row)])}>
          {t("Extract Codex")}
        </button>
        <button onClick={() => submit([chapterTask(s.row)])}>
          {t("Summarize chapter")}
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
            memory
              ? t(
                  "For the current scene. Retrieved story context adds up to about {n} tokens.",
                  { n: 1900 },
                )
              : t("For the current scene.")
          }
        />
      )}
      {submitting && <small role="status">{t("Preparing context…")}</small>}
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
                title: t("Send scenes automatically?"),
                body: t(
                  "Changed scenes and completed chapters will be sent to {model} for Codex suggestions and summaries after editing pauses.",
                  { model },
                ),
                confirm: t("Turn on"),
              }))
            )
              return;
            setAutomatic(s.user.name, checked ? model : "");
          }}
        />
        {t("Auto-extract facts and summarize completed chapters")}{" "}
        {auto && " · " + auto}
      </label>
      {late && <small role="status">{late}</small>}
      {s.gameTools && (
        <>
          <h3>{t("Playtester")}</h3>
          <div className="flow">
            {personas.map((persona) => (
              <button
                key={persona}
                disabled={!model || submitting || !s.p.game?.lines.length}
                onClick={() =>
                  submit([
                    {
                      type: "playtest",
                      // not translated: saved with the job, see jobName()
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
                {t(persona)}
              </button>
            ))}
          </div>
          <h3>{t("Localization")}</h3>
          <input
            aria-label={t("Target locale")}
            value={lang}
            onChange={(e) => locale(e.target.value)}
          />
          <label>
            {t("Translation glossary")}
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
            {t("Translate missing or outdated lines")}
          </button>
        </>
      )}
    </section>
  );
}
