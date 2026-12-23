import {
  cloud,
  preference,
  remember,
  expand,
  recall,
  modelList,
  ollamaContext,
  upToDate,
} from "./generation";
import { ContextMeter, scopeName } from "./ContextMeter";
import { ProviderInfo } from "./Providers";
import { useEffect, useRef, useState, useEffectEvent } from "react";
import { Sparkles, X, RefreshCw, Plus, Pencil } from "lucide-react";
import { ask, onEscape } from "./ui";
import { today, type Studio } from "./store";
import { id } from "../shared/model";
import { promptLimits, type Prompt } from "../shared/prompts";
import { focusBack } from "./focusBack";
import { PromptHelp, revise } from "./Prompts";
import { useBackClose } from "./router";
import { SuggestionCard } from "./SuggestionCard";
import { useDrafts } from "./useDrafts";
import { plural, t } from "./i18n";
const custom = "Custom instruction";
/** What the studio asks for by itself. These names are saved with snippets. */
// i18n
const own = [
  "Summarize scene",
  "Continue at cursor",
  "Check consistency with lore",
  "Suggest staging",
  "Alternative branches",
  "Draft dialogue",
  "Localize dialogue",
];
/** How the server searched the story memory. */
// i18n
const searches: Record<string, string> = {
  semantic: "semantic",
  keyword: "keyword",
  empty: "empty",
};
export type Task = {
  /** The name or id of a prompt, or one of the names above, in English. */
  title: string;
  original?: string;
  scene: string;
  scope?: string;
  instruction?: string;
  accept?: (result: string) => void;
};
export function Composer({ s, task }: { s: Studio; task: Task }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [models, set] = useState<string[]>([]),
    [model, pick] = useState(""),
    [others, choose] = useState<string[]>([]),
    [compare, toggle] = useState(false),
    [name, rename] = useState(task.title),
    [text, type] = useState(task.instruction ?? s.promptBody(task.title)),
    [scope, limit] = useState(task.scope || "Scene"),
    [context, contextualize] = useState({
      characters: task.scope !== "None",
      lore: task.scope !== "None",
      previous: task.scope !== "None",
      future: task.scope === "Full manuscript",
    }),
    [status, notify] = useState(""),
    [newName, nameIt] = useState("");
  const [backup, setBackup] = useState(preference(name).backup),
    [memory, setMemory] = useState(false);
  const { suggestions, change, busy, error, fail, generate, again, stop } =
    useDrafts(s, notify);
  const viewer = s.user.role === "viewer";
  const title = own.includes(task.title) ? t(task.title) : task.title;
  const [persona, choosePersona] = useState("");
  const [contextSize, setContextSize] = useState(ollamaContext);
  const shared = s.p.prompts || [];
  const chosen = [...s.prompts, ...shared].find((p) => p.id === name);
  async function refresh() {
    try {
      fail("");
      const { names: m, context } = await modelList();
      set(m);
      setContextSize(context);
      const last =
        preference(name).preferred || localStorage.getItem("model") || "";
      pick(m.includes(last) ? last : m[0] || "");
      choose(
        m.filter((x) => x !== (m.includes(last) ? last : m[0])).slice(0, 1),
      );
      if (!m.length)
        fail(
          window.orchard
            ? t("Start Ollama or connect a provider in Settings → AI.")
            : t("Start Ollama or sign in from the bridge tray."),
        );
    } catch (e: any) {
      fail(t(e));
    }
  }
  const load = useEffectEvent(() => void refresh());
  // Asked before the dialog takes the focus.
  const [back] = useState(focusBack);
  useEffect(() => {
    ref.current?.showModal();
    load();
    return back;
  }, [back]);
  const close = () => s.compose(null);
  async function keep(list: Prompt[], message: string) {
    try {
      await s.savePrompts(list);
      notify(message);
    } catch {}
  }
  // Replies cost time or money to produce, so only Accept and Reject end the
  // task without asking while one is unused.
  const kept = useRef(new Set<string>());
  const unused =
    busy ||
    suggestions.some((x) => x.drafts.some((d) => !kept.current.has(d.text)));
  // Closing the tab or switching project asks first, too.
  const { modalDirty } = s;
  useEffect(() => {
    if (!unused) return;
    modalDirty.current = true;
    return () => {
      modalDirty.current = false;
    };
  }, [unused, modalDirty]);
  async function leave(then?: () => void, stay?: () => void) {
    if (
      !unused ||
      (await ask({
        title: busy ? t("Stop generating?") : t("Discard these suggestions?"),
        body: busy
          ? t(
              "Closing loses what has been written so far. To keep it, go back and choose Stop.",
            )
          : t(
              "They haven’t been used or saved, and generating them again may cost another request.",
            ),
        confirm: busy ? t("Stop and close") : t("Discard"),
        cancel: t("Keep open"),
        danger: true,
      }))
    ) {
      close();
      then?.();
    } else stay?.();
  }
  useBackClose(true, (stay) => void leave(undefined, stay));
  const selected = [
    model,
    ...(compare ? others.filter((x) => x !== model && models.includes(x)) : []),
  ];
  const receivers = [
    ...new Set([...selected, ...(compare ? [] : [backup])].filter(cloud)),
  ];
  const start = () =>
    generate(selected, async (signal) => {
      notify("");
      const row = s.rows.find((r) => r.scene.id === task.scene) ?? s.row;
      const values = {
        scene: row.scene.title,
        chapter: row.chapter.title,
        summary: row.scene.summary,
        selection: task.original || "",
        project: s.p.title,
      };
      const steps = text
        .split(/^\s*---\s*$/m)
        .map((x) => x.trim())
        .filter(Boolean);
      if (!steps.length || steps.length > 5)
        throw Error("Choose one to five steps.");
      let evidence = "";
      if (memory) {
        const info = await upToDate(s, signal, (rev) =>
          recall(
            (task.original || row.scene.summary || row.scene.title) +
              " " +
              text,
            rev,
            task.scene,
          ),
        );
        evidence = info.hits.map((h) => h.label + "\n" + h.text).join("\n\n");
        notify(
          plural(
            info.hits.length,
            {
              one: "Story memory · {mode} · {n} earlier passage",
              other: "Story memory · {mode} · {n} earlier passages",
            },
            { mode: t(searches[info.mode] ?? info.mode) },
          ),
        );
      }
      const profile = s.p.assistants?.find((a) => a.id === persona)?.body || "";
      return {
        steps: steps.length,
        prompt: (index, previous) =>
          profile +
          "\n" +
          expand(steps[index], { ...values, previous }) +
          (task.original && !steps[index].includes("{{selection}}")
            ? "\nSelected passage\n" + task.original
            : "") +
          (index && !steps[index].includes("{{previous}}")
            ? "\nPrevious draft\n" + previous
            : "") +
          (task.accept && !task.instruction
            ? "\nReturn the requested text only. No preface or Markdown."
            : ""),
        material: {
          scene: task.scene,
          chat: "",
          scope,
          auto: true,
          extra: [],
          ...context,
          memory: evidence,
        },
        // Comparing models is about each one, so none stands in for another.
        backup: !compare && models.includes(backup) ? backup : "",
      };
    });
  function accept(value: string) {
    try {
      task.accept!(value);
      close();
    } catch (e: any) {
      fail(t(e));
    }
  }
  return (
    <dialog
      className="wide compose"
      aria-label={t("Writing assistant")}
      ref={ref}
      onKeyDown={onEscape(() => void leave())}
      onCancel={(e) => {
        e.preventDefault();
        void leave();
      }}
      onClose={() => {
        if (unused) ref.current?.showModal();
        void leave();
      }}
    >
      <div className="flow">
        <Sparkles />
        <h2>{t("Writing assistant")}</h2>
        <div className="grow" />
        <button title={t("Close suggestions")} onClick={() => void leave()}>
          <X />
        </button>
      </div>
      <div className="stack">
        <div className="twins">
          {!task.instruction ? (
            <label>
              {t("Prompt")}
              <select
                aria-label={t("Prompt preset")}
                value={name}
                onChange={(e) => {
                  const n = e.target.value;
                  rename(n);
                  const pref = preference(n);
                  if (models.includes(pref.preferred)) pick(pref.preferred);
                  setBackup(pref.backup);
                  type(shared.find((x) => x.id === n)?.body ?? s.promptBody(n));
                }}
              >
                {!chosen && name !== custom && (
                  <option value={name}>{title}</option>
                )}
                {s.prompts.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.title}
                  </option>
                ))}
                {shared.length > 0 && (
                  <optgroup label={t("This project")}>
                    {shared.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.title}
                      </option>
                    ))}
                  </optgroup>
                )}
                <option value={custom}>{t(custom)}</option>
              </select>
            </label>
          ) : (
            <strong>{title}</strong>
          )}
          <label>
            {t("Context")}
            <select value={scope} onChange={(e) => limit(e.target.value)}>
              {[
                "Scene",
                "Chapter",
                "Outline",
                "Outline + scene",
                "Full manuscript",
                "None",
              ].map((x) => (
                <option key={x} value={x}>
                  {scopeName(x)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!!s.p.assistants?.length && (
          <label>
            {t("Assistant profile")}
            <select
              value={persona}
              onChange={(e) => choosePersona(e.target.value)}
            >
              <option value="">{t("Default editor")}</option>
              {s.p.assistants.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <textarea
          aria-label={t("Instruction")}
          rows={3}
          value={text}
          onChange={(e) => type(e.target.value)}
        />
        <details>
          <summary>{t("Save or manage prompts")}</summary>
          <div className="flow">
            <input
              className="grow"
              aria-label={t("Prompt name")}
              placeholder={t("Prompt name")}
              maxLength={promptLimits.title}
              value={newName}
              onChange={(e) => nameIt(e.target.value)}
            />
            <button
              disabled={!newName.trim() || !text.trim()}
              onClick={async () => {
                const key = id();
                await keep(
                  [
                    ...s.prompts,
                    { id: key, title: newName.trim(), body: text },
                  ],
                  t("Prompt saved"),
                );
                nameIt("");
                rename(key);
              }}
            >
              <Plus />
              {t("Save as new prompt")}
            </button>
          </div>
          <div className="flow">
            {chosen && chosen.body !== text && (
              <button
                disabled={!text.trim()}
                onClick={() => {
                  const next = revise(chosen, { ...chosen, body: text });
                  const swap = (list: Prompt[]) =>
                    list.map((x) => (x.id === chosen.id ? next : x));
                  if (shared.includes(chosen)) {
                    s.update((p) => {
                      p.prompts = swap(p.prompts || []);
                    });
                    notify(t("Prompt updated"));
                  } else void keep(swap(s.prompts), t("Prompt updated"));
                }}
              >
                {t("Update “{name}”", { name: chosen.title })}
              </button>
            )}
            <button
              onClick={() =>
                void leave(() => {
                  s.setView("Settings:focus", "prompts");
                  s.open("Settings", "AI");
                })
              }
            >
              <Pencil /> {t("Edit all prompts")}
            </button>
          </div>
          <PromptHelp />
        </details>
        <div className="flow">
          {Object.entries(context).map(([k, v], i) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={v}
                onChange={() => contextualize({ ...context, [k]: !v })}
              />
              {
                [
                  t("Character personalities"),
                  t("Relevant lore"),
                  t("Previous summary"),
                  t("Include future scenes"),
                ][i]
              }
            </label>
          ))}
        </div>
        <div className="flow">
          <select
            aria-label={t("Generation model")}
            value={model}
            disabled={busy}
            onChange={(e) => {
              pick(e.target.value);
              localStorage.setItem("model", e.target.value);
              choose([model]);
            }}
          >
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <button
            title={t("Refresh providers")}
            onClick={refresh}
            disabled={busy}
          >
            <RefreshCw />
          </button>
          <button
            aria-pressed={compare}
            disabled={busy || models.length < 2}
            onClick={() => toggle(!compare)}
          >
            {t("Compare models")}
          </button>
          {busy ? (
            <button onClick={stop}>{t("Stop")}</button>
          ) : (
            <button
              className="primary"
              disabled={
                viewer ||
                !text.trim() ||
                !model ||
                (compare && selected.length < 2)
              }
              onClick={start}
            >
              {suggestions.length ? t("Regenerate") : t("Generate")}
            </button>
          )}
        </div>
        {compare && (
          <div className="flow">
            {models
              .filter((m) => m !== model)
              .map((m) => (
                <label key={m}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={others.includes(m)}
                    onChange={(e) =>
                      choose(
                        e.target.checked
                          ? [...others, m]
                          : others.filter((x) => x !== m),
                      )
                    }
                  />
                  {m}
                </label>
              ))}
          </div>
        )}
        <label>
          <input
            type="checkbox"
            checked={memory}
            onChange={(e) => setMemory(e.target.checked)}
          />
          {t("Recall earlier passages from story memory")}
        </label>
        <details>
          <summary>{t("Model defaults for this task")}</summary>
          <label>
            {t("Automatic fallback")}
            <select
              value={backup}
              disabled={busy}
              onChange={(e) => setBackup(e.target.value)}
            >
              <option value="">{t("Off", {}, "fallback")}</option>
              {models
                .filter((x) => x !== model)
                .map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
            </select>
          </label>
          <button
            onClick={() => {
              remember(name, { preferred: model, backup });
              notify(t("Defaults saved for this task"));
            }}
          >
            {t("Remember model and fallback")}
          </button>
          <small>
            {t(
              "Fallback applies to single-model requests. If the primary fails, the selected backup receives the same material.",
            )}
          </small>
        </details>
        <ContextMeter
          s={s}
          model={model}
          context={contextSize}
          request={{
            scene: task.scene,
            scope,
            prompt:
              (s.p.assistants?.find((a) => a.id === persona)?.body || "") +
              "\n" +
              text +
              (task.original ? "\nSelected passage\n" + task.original : ""),
            extra: [],
            auto: true,
            ...context,
          }}
          note={
            memory
              ? t("Recalled story memory is added when you generate.")
              : undefined
          }
        />
        {receivers.length > 0 && (
          <small>
            {receivers.every((m) => m.startsWith("API"))
              ? t(
                  "Generate sends this instruction and selected context to {models}.",
                  { models: receivers.join(", ") },
                )
              : t(
                  "Generate sends this instruction and selected context to {models} using your subscription.",
                  { models: receivers.join(", ") },
                )}
          </small>
        )}
        <details>
          <summary>{t("Connections and usage")}</summary>
          <ProviderInfo compact />
        </details>
        {viewer && (
          <small>
            {t(
              "Your account can only read this project, so it can’t generate text.",
            )}
          </small>
        )}
        {error && <p role="alert">{error}</p>}
        {status && <small role="status">{status}</small>}
        <span className="sr-only" role="status">
          {busy
            ? t("Generating…")
            : suggestions.some((x) => x.drafts.length)
              ? t("Suggestions are ready.")
              : ""}
        </span>
        <div className="twins">
          {task.original && (
            <section>
              <h3>{t("Original")}</h3>
              <p className="preserve">{task.original}</p>
            </section>
          )}
          {suggestions.map((x, i) => (
            <SuggestionCard
              key={x.model}
              name={t("Suggestion {n}", { n: i + 1 })}
              suggestion={x}
              original={task.original}
              busy={busy}
              change={(next) => change(x.model, () => next)}
              accept={task.accept && accept}
              again={(rest) => void again(x, rest)}
              keep={(text) => {
                s.update((p) =>
                  p.snippets.unshift({
                    id: id(),
                    date: today(),
                    title: chosen?.title || name,
                    body: text,
                    pinned: false,
                  }),
                );
                kept.current.add(text);
                notify(t("Saved to Snippets"));
              }}
              reject={() => {
                const drafts = x.drafts.toSpliced(x.shown, 1);
                const others = suggestions.some(
                  (y) => y !== x && y.drafts.length,
                );
                if (!drafts.length && !others && !busy) return close();
                change(x.model, () =>
                  drafts.length
                    ? { ...x, drafts, shown: Math.max(0, x.shown - 1) }
                    : null,
                );
              }}
            />
          ))}
        </div>
      </div>
    </dialog>
  );
}
