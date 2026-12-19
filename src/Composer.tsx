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
import { useEffect, useRef, useState, useEffectEvent } from "react";
import { Sparkles, X, RefreshCw, Plus } from "lucide-react";
import { ask, onEscape } from "./ui";
import { api, today, type Studio } from "./store";
import { id } from "../server/model";
export const presets: Record<string, string> = {
  "Improve dialogue":
    "Polish the dialogue for natural rhythm and distinct voices.",
  "Rewrite in character":
    "Rewrite in character. Follow each speaker’s established voice and personality.",
  "Humor Polish":
    "Preserve character personalities, plot and existing puns. Sharpen comedic timing and witty wordplay without explaining the joke.",
  "Make funnier": "Heighten the humor while retaining the plot and speakers.",
  "Make more sarcastic": "Give the dialogue a sharper, more sarcastic edge.",
  "Shorten dialogue": "Cut excess words and preserve the intent of each line.",
  "Expand dialogue": "Extend this exchange with natural reactions and subtext.",
  "Generate five alternatives":
    "Give five distinct alternatives, one per line.",
  "Check grammar":
    "Correct grammar and punctuation while preserving dialect and style.",
  "Check consistency with lore":
    "Report contradictions with the supplied lore and script. Cite scenes and suggest specific fixes. Separate uncertainties from contradictions.",
  "Summarize scene":
    "Summarize this scene in three concise sentences, covering participants, changes and unresolved stakes. Return only the summary.",
  "Continue at cursor":
    "Write the next few lines at the cursor. Continue the current beat, retain the script format and do not repeat existing text.",
  "Custom instruction": "",
};
export type Task = {
  title: string;
  original?: string;
  scene: string;
  scope?: string;
  instruction?: string;
  accept?: (result: string) => void;
};
type Reply = { model: string; text?: string; error?: string };
const relayHelp: Record<string, string> = {
  disabled:
    "Website pairing is off. Enable DESKTOP_COMPUTE=1 on the server and restart it.",
  waiting:
    "Waiting for Desktop Bridge. On your computer, open the tray workspace over SSH and pair subscriptions in Connect AI.",
  offline:
    "Desktop Bridge stopped checking in. Wake the computer and check the SSH connection in the tray.",
  "local-only":
    "Local compute is connected. Pair subscriptions in the bridge workspace to share ChatGPT and Claude.",
  checking: "The bridge is checking provider logins. Recheck in a few seconds.",
};
export function ProviderInfo({ allowPair = false }: { allowPair?: boolean }) {
  const [info, set] = useState<any>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  async function pair() {
    setBusy(true);
    setFailure("");
    try {
      const pairing = await api("pair-subscriptions", "POST", {});
      set((current: any) => ({ ...current, pairing }));
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "Pairing failed.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    api("providers")
      .then(set)
      .catch(() => set({ failed: true }));
  }, []);
  if (!info) return <small>Checking connections…</small>;
  if (info.failed)
    return (
      <small role="alert">
        Could not check connections. Check the workspace and retry.
      </small>
    );
  if (!info.bridge)
    return (
      <small>
        {relayHelp[info.relay] ||
          "Sign in as owner to check Desktop Bridge subscriptions."}
        {info.lastSeen && (
          <> Last contact {new Date(info.lastSeen).toLocaleString()}.</>
        )}
      </small>
    );
  return (
    <small>
      {window.orchard ? (
        "This computer"
      ) : (
        <>
          Bridge {info.version} connected ·{" "}
          {info.remote
            ? "Paired computer via SSH"
            : info.address || "local workspace"}
        </>
      )}
      {info.lastSeen && (
        <> · Last contact {new Date(info.lastSeen).toLocaleTimeString()}</>
      )}
      {info.pairing && (
        <>
          <br />
          {info.pairing.message}
        </>
      )}
      {!window.orchard && !info.remote && !info.pairing && (
        <>
          <br />
          Local workspace only. Use SSH to share subscriptions with the website.
        </>
      )}
      {allowPair && info.pairing?.canPair && (
        <span className="stack">
          Only pair a trusted Docker server. Its owner can send prompts using
          your ChatGPT and Claude subscriptions while this computer is
          connected.
          <button type="button" disabled={busy} onClick={pair}>
            {busy ? "Pairing…" : "Pair subscriptions"}
          </button>
          {failure && <span role="alert">{failure}</span>}
        </span>
      )}
      {info.version && info.serverVersion !== info.version && (
        <span role="status">
          <br />
          {info.serverVersion
            ? "Server " + info.serverVersion + " differs from this bridge."
            : "Server version unknown."}{" "}
          Check for updates in the bridge menu.
        </span>
      )}
      <br />
      ChatGPT (Codex) ·{" "}
      {info.codexStatus ??
        (info.chatgpt
          ? "connected"
          : window.orchard
            ? "sign in to Codex on this computer"
            : "sign in on the bridge computer")}{" "}
      {info.limits?.map((w: any, i: number) => (
        <span key={i}>
          {" "}
          · {w.used}% used {w.minutes ? "in " + w.minutes / 60 + "h" : ""}
          {w.reset ? " until " + new Date(w.reset * 1000).toLocaleString() : ""}
        </span>
      ))}
      <br />
      Claude Code ·{" "}
      {info.claudeStatus ??
        (info.anthropic
          ? "connected"
          : window.orchard
            ? "sign in to Claude Code on this computer"
            : "sign in on the bridge computer")}
      <br />
      Ollama ·{" "}
      {info.local.join(", ") ||
        (info.remote ? "no shared models" : "no models available")}
      <br />
      Check your provider account for any unavailable limits.{" "}
      {Object.entries(info.usage || {}).map(([m, n]) => (
        <span key={m}>
          {m} · {String(n)} output tokens last run{" "}
        </span>
      ))}
    </small>
  );
}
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
    [text, type] = useState(task.instruction ?? presets[task.title] ?? ""),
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
  const library = s.p.prompts || [];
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
  // Replies cost time or money to produce, so only Accept and Reject end the
  // task without asking while one is unused.
  const kept = useRef(new Set<string>());
  const unused =
    busy || replies.some((r) => r.text && !kept.current.has(r.text));
  async function leave() {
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
    )
      close();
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
                  type(library.find((t) => t.id === n)?.body ?? presets[n]);
                }}
              >
                {Object.keys(presets).map((n) => (
                  <option key={n}>{n}</option>
                ))}
                {library.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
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
          <small>
            Use{" "}
            {"{{project}}, {{chapter}}, {{scene}}, {{summary}}, {{selection}}"}{" "}
            and {"{{previous}}"}. Separate up to five steps with --- on its own
            line. Each step uses one generation.
          </small>
          <div className="flow">
            <input
              placeholder="Preset name"
              value={title}
              onChange={(e) => label(e.target.value)}
            />
            <button
              disabled={!title.trim() || !text.trim()}
              onClick={() => {
                const key = id();
                s.update((p) =>
                  (p.prompts ??= []).push({ id: key, title, body: text }),
                );
                label("");
                rename(key);
                notify("Preset saved");
              }}
            >
              <Plus />
              Save preset
            </button>
          </div>
          {library.map((t) => (
            <div className="flow" key={t.id}>
              <button
                onClick={() => {
                  rename(t.id);
                  type(t.body);
                }}
              >
                {t.title}
              </button>
              <button
                disabled={!text.trim() || text === t.body}
                onClick={() =>
                  s.update((p) => {
                    const preset = p.prompts!.find((x) => x.id === t.id)!;
                    (preset.history ??= []).push(preset.body);
                    preset.body = text;
                  })
                }
              >
                Save new version
              </button>
              {t.history?.map((body, i) => (
                <button
                  key={i}
                  onClick={() => {
                    rename(t.id);
                    type(body);
                  }}
                >
                  Load v{i + 1}
                </button>
              ))}
              <button
                onClick={() =>
                  s.update(
                    (p) =>
                      (p.prompts = p.prompts?.filter((x) => x.id !== t.id)),
                  )
                }
              >
                Delete preset
              </button>
            </div>
          ))}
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
          <ProviderInfo />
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
                            title:
                              library.find((x) => x.id === name)?.title || name,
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
