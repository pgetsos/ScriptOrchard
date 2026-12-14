import { Handle } from "./Workspace";
import { streamText } from "./generation";
import { ProviderInfo, cloud } from "./Composer";
import { useEffect, useRef, useState } from "react";
import {
  Sparkles,
  X,
  Plus,
  RefreshCw,
  Send,
  Square,
  CopyPlus,
  ClipboardCopy,
} from "lucide-react";
import { id, type Message } from "../server/model";
import { api, today, type Studio } from "./store";
import { chatTitle } from "./Library";

export function Assistant({ s }: { s: Studio }) {
  const { p, chat, setChat, ai, row } = s;
  const [models, setModels] = useState<string[]>([]),
    [model, pick] = useState(localStorage.getItem("model") || "");
  const [future, includeFuture] = useState(false),
    [previous, includePrevious] = useState(false);
  const [scope, setScope] = useState("Scene"),
    [auto, enable] = useState(true),
    [extra, choose] = useState<string[]>([]);
  const [text, type] = useState(""),
    [offline, explain] = useState(""),
    [status, notify] = useState("");
  const [pending, wait] = useState(false);
  const ctl = useRef<AbortController | null>(null),
    list = useRef<HTMLDivElement>(null);
  const current = p.chats.find((c) => c.id === chat);
  const [stream, setStream] = useState("");
  const [suggest, propose] = useState(false);
  const [preview, setPreview] = useState("");
  const previewDialog = useRef<HTMLDialogElement>(null);
  const promptBox = useRef<HTMLTextAreaElement>(null);
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => {
    if (preview) previewDialog.current?.showModal();
  }, [preview]);
  function record(content: string, provider: string) {
    const key = chat || id();
    const messages: Message[] = [
      { role: "user", content: text },
      { role: "assistant", content, model: provider },
    ];
    s.update((copy) => {
      const thread = copy.chats.find((c) => c.id === key);
      if (thread) thread.messages.push(...messages);
      else
        copy.chats.unshift({
          id: key,
          title: text.slice(0, 66),
          date: today(),
          messages,
          pinned: false,
        });
    });
    setChat(key);
    type("");
  }
  async function refresh() {
    explain("Checking providers…");
    try {
      const names = await api<string[]>("models");
      setModels(names);
      pick((m) => (names.includes(m) ? m : names[0] || ""));
      explain(
        names.length
          ? ""
          : "You can still prepare a prompt and paste back a reply.",
      );
    } catch (e: any) {
      explain(e.message);
      setModels([]);
      pick("");
    }
  }
  useEffect(() => {
    if (ai) void refresh();
  }, [ai]);
  useEffect(() => {
    if (list.current)
      list.current.scrollTop =
        current?.messages.length || pending ? list.current.scrollHeight : 0;
  }, [ai, chat, current?.messages.length, pending]);
  useEffect(() => () => ctl.current?.abort(), []);
  useEffect(() => {
    ctl.current?.abort();
    type("");
    notify("");
    choose([]);
  }, [s.epoch]);
  async function send(manual = false) {
    if (!text.trim() || pending || (!manual && !models.includes(model))) return;
    wait(true);
    setStream("");
    notify("");
    const control = new AbortController();
    ctl.current = control;
    try {
      const rev = await s.save();
      const data = {
        rev,
        model,
        chat,
        scene: row.scene.id,
        prompt: text,
        scope,
        auto,
        future: scope === "Full manuscript" || future,
        previous,
        extra,
      };
      if (manual) {
        const result = await api<{ prompt: string }>(
          "prompt",
          "POST",
          data,
          control.signal,
        );
        setCopyStatus("");
        setPreview(result.prompt);
        return;
      }
      if (suggest) {
        if (
          !confirm(
            "Queue revisions of every scene in this chapter with " +
              model +
              " using your instruction, matched references and the last eight chat messages?",
          )
        )
          return;
        const tasks = s.rows
          .filter((x) => x.chapter.id === row.chapter.id)
          .map((x) => ({
            type: "Revision",
            label: "Chat revision · " + x.n + "." + (x.si + 1),
            scene: x.scene.id,
            source: x.scene.body,
            prompt:
              (current?.messages || [])
                .slice(-8)
                .map((m) => m.role + " " + m.content)
                .join("\n") +
              "\n" +
              text +
              "\nReturn only the full revised scene in Markdown.",
          }));
        await api("jobs", "POST", { action: "enqueue", rev, tasks, model });
        propose(false);
        s.toggleAI(false);
        s.jump("Workshop");
        return;
      }
      const result = await streamText(data, control.signal, setStream);
      record(result.content, model);
      notify(
        (result.truncated ? "Reply hit the output limit. " : "") +
          (result.sources.length
            ? "Included " + result.sources.join(", ")
            : ""),
      );
    } catch (e: any) {
      notify(control.signal.aborted ? "Stopped" : e.message);
    } finally {
      wait(false);
    }
  }
  if (!ai) return null;
  return (
    <aside className="assistant" aria-label="Assistant panel">
      <Handle chat />
      <div className="bar">
        <Sparkles />
        Assistant
        <div className="grow" />
        <button
          title="New conversation"
          disabled={pending}
          onClick={() => {
            setChat("");
            type("");
            notify("");
          }}
        >
          <Plus />
        </button>
        <button title="Close assistant" onClick={() => s.toggleAI(false)}>
          <X />
        </button>
      </div>
      <select
        aria-label="Conversation"
        value={chat}
        disabled={pending}
        onChange={(e) => {
          setChat(e.target.value);
          notify("");
        }}
      >
        <option value="">New conversation</option>
        {p.chats.map((c) => (
          <option key={c.id} value={c.id}>
            {chatTitle(c)}
          </option>
        ))}
      </select>
      <div className="scroll conversation" ref={list}>
        {!current?.messages.length && (
          <div className="starters">
            <h2>Writing prompts</h2>
            {[
              "Critique the pacing and humor in this scene.",
              "Suggest three dialogue alternatives in character.",
              "Check for continuity issues with the Codex.",
            ].map((x) => (
              <button key={x} onClick={() => type(x)}>
                {x}
              </button>
            ))}
          </div>
        )}
        {current?.messages.map((m, i) => (
          <div key={i} className="message">
            <strong>
              {m.role === "user" ? "You" : m.model || "Assistant"}
            </strong>
            {m.role === "assistant" && (
              <button
                title="Save as snippet"
                onClick={() => {
                  const key = id();
                  s.update((copy) =>
                    copy.snippets.unshift({
                      id: key,
                      title: chatTitle(current) + " · " + (i + 1),
                      date: today(),
                      body: m.content,
                      pinned: false,
                    }),
                  );
                  notify("Saved to Snippets");
                }}
              >
                <CopyPlus />
              </button>
            )}
            <p>{m.content}</p>
          </div>
        ))}
        {pending && stream && <p className="preserve">{stream}</p>}
        {pending && (
          <p role="status">
            {cloud(model) ? "Waiting for " + model + "…" : "Writing locally…"}
          </p>
        )}
        {status && <small role="status">{status}</small>}
      </div>
      <details className="context">
        <summary>
          Context · {scope} {extra.length ? " + " + extra.length : ""}
        </summary>
        <small>
          Chapter {row.n} · Scene {row.si + 1}
        </small>
        <select
          aria-label="Scope"
          value={scope}
          onChange={(e) => setScope(e.target.value)}
        >
          {[
            "Scene",
            "Chapter",
            "Full manuscript",
            "Outline",
            "Outline + scene",
            "None",
          ].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={auto}
            onChange={(e) => enable(e.target.checked)}
          />
          Include matching Codex entries
        </label>
        {s.user.role === "owner" && (
          <label>
            <input
              type="checkbox"
              checked={suggest}
              onChange={(e) => propose(e.target.checked)}
            />
            Propose revisions across this chapter in Workshop
          </label>
        )}
        {scope !== "Full manuscript" && (
          <label>
            <input
              type="checkbox"
              checked={future}
              onChange={(e) => includeFuture(e.target.checked)}
            />
            Include future scenes in chapter or outline
          </label>
        )}
        <label>
          <input
            type="checkbox"
            checked={previous}
            onChange={(e) => includePrevious(e.target.checked)}
          />
          Include previous summary
        </label>
        <ProviderInfo key={models.join(",")} />
        {[...p.entries, ...p.snippets].map((e) => {
          const always = "always" in e && e.always;
          return (
            <label key={e.id}>
              <input
                type="checkbox"
                checked={always || extra.includes(e.id)}
                disabled={always}
                onChange={(ev) =>
                  choose(
                    ev.target.checked
                      ? [...extra, e.id]
                      : extra.filter((k) => k !== e.id),
                  )
                }
              />
              {e.title || "Untitled snippet"}
              {always ? " · always" : ""}
            </label>
          );
        })}
      </details>
      <div className="model">
        <select
          aria-label="Assistant model"
          value={model}
          onChange={(e) => {
            pick(e.target.value);
            localStorage.setItem("model", e.target.value);
          }}
          disabled={pending || !models.length}
        >
          {!models.length && <option value="">No model connected</option>}
          {models.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <button title="Refresh models" onClick={refresh}>
          <RefreshCw />
        </button>
      </div>
      {cloud(model) && (
        <small>
          Send shares this context and recent messages with {model}.
        </small>
      )}
      {offline && (
        <div className="model-note">
          <small>{offline}</small>
          {s.user.role === "owner" &&
            !models.length &&
            offline !== "Checking providers…" && (
              <button onClick={() => s.open("Connect AI")}>Connect AI</button>
            )}
        </div>
      )}
      <div className="prompt">
        <textarea
          aria-label="Message"
          placeholder="Ask about your script…"
          rows={3}
          value={text}
          disabled={pending}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              if (models.length) void send();
              else void send(true);
            }
          }}
        />
        {pending ? (
          <button title="Stop" onClick={() => ctl.current?.abort()}>
            <Square />
          </button>
        ) : (
          <button
            className="primary"
            title="Send"
            disabled={!text.trim() || !models.length}
            onClick={() => send()}
          >
            <Send />
          </button>
        )}
      </div>
      <button disabled={pending || !text.trim()} onClick={() => send(true)}>
        <ClipboardCopy />
        Use Codex or Claude manually
      </button>
      {preview && (
        <dialog
          ref={previewDialog}
          aria-label="External prompt"
          onClose={() => setPreview("")}
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              const reply = String(fields.get("reply")).trim();
              if (!reply) return;
              record(reply, String(fields.get("provider")));
              previewDialog.current?.close();
            }}
          >
            <div className="bar">
              <h2>Review prompt</h2>
              <button
                type="button"
                aria-label="Close preview"
                onClick={() => previewDialog.current?.close()}
              >
                <X />
              </button>
            </div>
            <small>
              Review the script, references and recent conversation below. Copy
              only what you want to share, then paste it in your signed-in app.
              Nothing is sent automatically.
            </small>
            <textarea
              ref={promptBox}
              aria-label="Prepared prompt"
              defaultValue={preview}
              rows={7}
            />
            <button
              type="button"
              onClick={async () => {
                const box = promptBox.current!;
                try {
                  await navigator.clipboard.writeText(box.value);
                  setCopyStatus("Copied");
                } catch {
                  box.focus();
                  box.select();
                  setCopyStatus("Press Ctrl+C or ⌘C to copy the selection.");
                }
              }}
            >
              <ClipboardCopy />
              Copy prompt
            </button>
            {copyStatus && <small role="status">{copyStatus}</small>}
            <label>
              Reply from
              <select name="provider">
                <option>Codex</option>
                <option>Claude</option>
              </select>
            </label>
            <label>
              Paste reply
              <textarea name="reply" rows={4} required />
            </label>
            <button className="primary">Save reply to chat</button>
          </form>
        </dialog>
      )}
    </aside>
  );
}
