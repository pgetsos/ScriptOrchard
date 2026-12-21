import {
  Changes,
  streamText,
  preference,
  remember,
  expand,
  recall,
  modelList,
  ollamaContext,
} from "./generation";
import { ContextMeter } from "./ContextMeter";
import { ProviderInfo } from "./Providers";
import { useEffect, useRef, useState, useEffectEvent } from "react";
import { Sparkles, X, RefreshCw, Plus, Pencil } from "lucide-react";
import { ask, onEscape } from "./ui";
import { today, type Studio } from "./store";
import { id } from "../server/model";
import { promptLimits, type Prompt } from "../server/prompts";
import { PromptHelp, revise } from "./Prompts";
const custom = "Custom instruction";
export type Task = {
  title: string;
  original?: string;
  scene: string;
  scope?: string;
  instruction?: string;
  accept?: (result: string) => void;
};
type Reply = { model: string; text?: string; error?: string };
// Remote providers need consent before sending text. API endpoints may be hosted.
export const cloud = (model: string) => /^(ChatGPT|Claude|API) · /.test(model);
export function Composer({ s, task }: { s: Studio; task: Task }) {
  const ref = useRef<HTMLDialogElement>(null),
    ctl = useRef<AbortController | null>(null);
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
    [replies, show] = useState<Reply[]>([]),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [status, notify] = useState(""),
    [title, label] = useState("");
  const [backup, setBackup] = useState(preference(name).backup),
    [memory, setMemory] = useState(false),
    [partials, partial] = useState<Record<string, string>>({});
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
  useEffect(() => {
    ref.current?.showModal();
    load();
    return () => ctl.current?.abort();
  }, []);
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
    busy || replies.some((r) => r.text && !kept.current.has(r.text));
  async function leave(then?: () => void) {
    if (
      !unused ||
      (await ask({
        title: busy ? "Stop generating?" : "Discard these suggestions?",
        body: busy
          ? "The reply is still being written. Closing loses it."
          : "They haven’t been used or saved, and generating them again may cost another request.",
        confirm: busy ? "Stop and close" : "Discard",
        cancel: "Keep open",
        danger: true,
      }))
    ) {
      close();
      then?.();
    }
  }
  const selected = [
    model,
    ...(compare ? others.filter((x) => x !== model && models.includes(x)) : []),
  ];
  async function generate() {
    const control = (ctl.current = new AbortController());
    wait(true);
    fail("");
    notify("");
    partial({});
    show(selected.map((model) => ({ model })));
    try {
      const rev = await s.save();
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
        const info = await recall(
          (task.original || row.scene.summary || row.scene.title) + " " + text,
          rev,
          task.scene,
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
      const input = {
        rev,
        scene: task.scene,
        chat: "",
        scope,
        auto: true,
        extra: [],
        ...context,
        memory: evidence,
      };
      await Promise.all(
        selected.map(async (model) => {
          let result: Reply;
          try {
            let output = "",
              provider = model;
            for (const [index, step] of steps.entries()) {
              const prompt =
                (s.p.assistants?.find((a) => a.id === persona)?.body || "") +
                "\n" +
                expand(step, { ...values, previous: output }) +
                (task.original && !step.includes("{{selection}}")
                  ? "\nSelected passage\n" + task.original
                  : "") +
                (index && !step.includes("{{previous}}")
                  ? "\nPrevious draft\n" + output
                  : "") +
                (task.accept && !task.instruction
                  ? "\nReturn the requested text only. No preface or Markdown."
                  : "");
              const send = (m: string) =>
                streamText(
                  { ...input, model: m, prompt },
                  control.signal,
                  (chunk) => partial((old) => ({ ...old, [model]: chunk })),
                );
              try {
                output = (await send(provider)).content;
              } catch (e) {
                if (
                  control.signal.aborted ||
                  compare ||
                  !backup ||
                  provider === backup ||
                  !models.includes(backup)
                )
                  throw e;
                provider = backup;
                notify("Primary model failed. Using " + provider);
                output = (await send(provider)).content;
              }
            }
            result = { model, text: output };
          } catch (e: any) {
            result = {
              model,
              error: control.signal.aborted ? "Stopped" : e.message,
            };
          }
          show((old) => old.map((r) => (r.model === model ? result : r)));
        }),
      );
    } catch (e: any) {
      fail(e.message);
      show([]);
    } finally {
      wait(false);
    }
  }
  return (
    <dialog
      className="wide compose"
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
            <button onClick={() => ctl.current?.abort()}>Stop</button>
          ) : (
            <button
              className="primary"
              disabled={
                !text.trim() || !model || (compare && selected.length < 2)
              }
              onClick={generate}
            >
              {replies.length ? "Regenerate" : "Generate"}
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
        {[...selected, ...(!compare ? [backup] : [])].some(cloud) && (
          <small>
            Generate sends this instruction and selected context to{" "}
            {[...new Set([...selected, ...(!compare ? [backup] : [])])]
              .filter(cloud)
              .join(", ")}{" "}
            using your subscription.
          </small>
        )}
        <details>
          <summary>Connections and usage</summary>
          <ProviderInfo compact />
        </details>
        {error && <p role="alert">{error}</p>}
        {status && <small role="status">{status}</small>}
        <div className="twins">
          {task.original && (
            <section>
              <h3>Original</h3>
              <p className="preserve">{task.original}</p>
            </section>
          )}
          {replies.map((r, i) => (
            <section key={r.model}>
              <h3>{r.model}</h3>
              {r.error ? (
                <p role="alert">{r.error}</p>
              ) : r.text !== undefined ? (
                <>
                  {task.original && task.accept && (
                    <Changes
                      key={r.text}
                      original={task.original}
                      text={r.text}
                      apply={(value) => {
                        try {
                          task.accept!(value);
                          close();
                        } catch (e: any) {
                          fail(e.message);
                        }
                      }}
                    />
                  )}
                  <textarea
                    aria-label={"Suggestion " + (i + 1)}
                    rows={8}
                    value={r.text}
                    onChange={(e) =>
                      show(
                        replies.map((x, j) =>
                          i === j ? { ...x, text: e.target.value } : x,
                        ),
                      )
                    }
                  />
                  <div className="flow">
                    {task.accept && (
                      <button
                        className="primary"
                        disabled={!r.text.trim()}
                        onClick={() => {
                          try {
                            task.accept!(r.text!);
                            close();
                          } catch (e: any) {
                            fail(e.message);
                          }
                        }}
                      >
                        Accept
                      </button>
                    )}
                    <button
                      onClick={() => {
                        s.update((p) =>
                          p.snippets.unshift({
                            id: id(),
                            date: today(),
                            title: chosen?.title || name,
                            body: r.text!,
                            pinned: false,
                          }),
                        );
                        kept.current.add(r.text!);
                        notify("Saved to Snippets");
                      }}
                    >
                      Save as snippet
                    </button>
                    <button
                      onClick={() => {
                        const rest = replies.filter((x) => x !== r);
                        if (busy || rest.some((x) => x.text)) show(rest);
                        else close();
                      }}
                    >
                      Reject
                    </button>
                  </div>
                </>
              ) : (
                <p className="preserve">{partials[r.model] || "Generating…"}</p>
              )}
            </section>
          ))}
        </div>
      </div>
    </dialog>
  );
}
