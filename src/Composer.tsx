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
import { ContextMeter } from "./ContextMeter";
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
const custom = "Custom instruction";
export type Task = {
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
    [title, label] = useState("");
  const [backup, setBackup] = useState(preference(name).backup),
    [memory, setMemory] = useState(false);
  const { suggestions, change, busy, error, fail, generate, again, stop } =
    useDrafts(s, notify);
  const viewer = s.user.role === "viewer";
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
            ? "Start Ollama or connect a provider in Settings → AI."
            : "Start Ollama or sign in from the bridge tray.",
        );
    } catch (e: any) {
      fail(e.message);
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
        title: busy ? "Stop generating?" : "Discard these suggestions?",
        body: busy
          ? "Closing loses what has been written so far. To keep it, go back and choose Stop."
          : "They haven’t been used or saved, and generating them again may cost another request.",
        confirm: busy ? "Stop and close" : "Discard",
        cancel: "Keep open",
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
          "Story memory · " +
            info.mode +
            " · " +
            info.hits.length +
            " earlier passages",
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
      fail(e.message);
    }
  }
  return (
    <dialog
      className="wide compose"
      aria-label="Writing assistant"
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
        <h2>Writing assistant</h2>
        <div className="grow" />
        <button title="Close suggestions" onClick={() => void leave()}>
          <X />
        </button>
      </div>
      <div className="stack">
        <div className="twins">
          {!task.instruction ? (
            <label>
              Prompt
              <select
                aria-label="Prompt preset"
                value={name}
                onChange={(e) => {
                  const n = e.target.value;
                  rename(n);
                  const pref = preference(n);
                  if (models.includes(pref.preferred)) pick(pref.preferred);
                  setBackup(pref.backup);
                  type(shared.find((t) => t.id === n)?.body ?? s.promptBody(n));
                }}
              >
                {!chosen && name !== custom && (
                  <option value={name}>{task.title}</option>
                )}
                {s.prompts.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
                {shared.length > 0 && (
                  <optgroup label="This project">
                    {shared.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </optgroup>
                )}
                <option>{custom}</option>
              </select>
            </label>
          ) : (
            <strong>{task.title}</strong>
          )}
          <label>
            Context
            <select value={scope} onChange={(e) => limit(e.target.value)}>
              {[
                "Scene",
                "Chapter",
                "Outline",
                "Outline + scene",
                "Full manuscript",
                "None",
              ].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </div>
        {!!s.p.assistants?.length && (
          <label>
            Assistant profile
            <select
              value={persona}
              onChange={(e) => choosePersona(e.target.value)}
            >
              <option value="">Default editor</option>
              {s.p.assistants.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <textarea
          aria-label="Instruction"
          rows={3}
          value={text}
          onChange={(e) => type(e.target.value)}
        />
        <details>
          <summary>Save or manage prompts</summary>
          <div className="flow">
            <input
              className="grow"
              aria-label="Prompt name"
              placeholder="Prompt name"
              maxLength={promptLimits.title}
              value={title}
              onChange={(e) => label(e.target.value)}
            />
            <button
              disabled={!title.trim() || !text.trim()}
              onClick={async () => {
                const key = id();
                await keep(
                  [...s.prompts, { id: key, title: title.trim(), body: text }],
                  "Prompt saved",
                );
                label("");
                rename(key);
              }}
            >
              <Plus />
              Save as new prompt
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
                    notify("Prompt updated");
                  } else void keep(swap(s.prompts), "Prompt updated");
                }}
              >
                Update “{chosen.title}”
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
              <Pencil /> Edit all prompts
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
                  "Character personalities",
                  "Relevant lore",
                  "Previous summary",
                  "Include future scenes",
                ][i]
              }
            </label>
          ))}
        </div>
        <div className="flow">
          <select
            aria-label="Generation model"
            value={model}
            disabled={busy}
            onChange={(e) => {
              pick(e.target.value);
              localStorage.setItem("model", e.target.value);
              choose([model]);
            }}
          >
            {models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <button title="Refresh providers" onClick={refresh} disabled={busy}>
            <RefreshCw />
          </button>
          <button
            aria-pressed={compare}
            disabled={busy || models.length < 2}
            onClick={() => toggle(!compare)}
          >
            Compare models
          </button>
          {busy ? (
            <button onClick={stop}>Stop</button>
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
              {suggestions.length ? "Regenerate" : "Generate"}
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
          Recall earlier passages from story memory
        </label>
        <details>
          <summary>Model defaults for this task</summary>
          <label>
            Automatic fallback
            <select
              value={backup}
              disabled={busy}
              onChange={(e) => setBackup(e.target.value)}
            >
              <option value="">Off</option>
              {models
                .filter((x) => x !== model)
                .map((x) => (
                  <option key={x}>{x}</option>
                ))}
            </select>
          </label>
          <button
            onClick={() => {
              remember(name, { preferred: model, backup });
              notify("Defaults saved for this task");
            }}
          >
            Remember model and fallback
          </button>
          <small>
            Fallback applies to single-model requests. If the primary fails, the
            selected backup receives the same material.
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
              ? "Recalled story memory is added when you generate."
              : undefined
          }
        />
        {receivers.length > 0 && (
          <small>
            Generate sends this instruction and selected context to{" "}
            {receivers.join(", ")}
            {receivers.every((m) => m.startsWith("API"))
              ? "."
              : " using your subscription."}
          </small>
        )}
        <details>
          <summary>Connections and usage</summary>
          <ProviderInfo compact />
        </details>
        {viewer && (
          <small>
            Your account can only read this project, so it can’t generate text.
          </small>
        )}
        {error && <p role="alert">{error}</p>}
        {status && <small role="status">{status}</small>}
        <span className="sr-only" role="status">
          {busy
            ? "Generating…"
            : suggestions.some((x) => x.drafts.length)
              ? "Suggestions are ready."
              : ""}
        </span>
        <div className="twins">
          {task.original && (
            <section>
              <h3>Original</h3>
              <p className="preserve">{task.original}</p>
            </section>
          )}
          {suggestions.map((x, i) => (
            <SuggestionCard
              key={x.model}
              name={"Suggestion " + (i + 1)}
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
                notify("Saved to Snippets");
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
