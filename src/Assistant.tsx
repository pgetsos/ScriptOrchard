import { closeHistory } from "@tiptap/pm/history";
import { sceneLabel, ask } from "./ui";
import { Handle } from "./Workspace";
import { modelList, ollamaContext, streamText } from "./generation";
import { ContextMeter } from "./ContextMeter";
import { cloud } from "./Composer";
import { ProviderInfo } from "./Providers";
import {
  memo,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useEffectEvent,
} from "react";
import { clipboardHTML, replyHTML } from "./markdown";
import {
  Sparkles,
  Replace,
  TextCursorInput,
  Maximize2,
  Minimize2,
  LoaderCircle,
  Copy,
  X,
  Plus,
  RefreshCw,
  Send,
  Square,
  CopyPlus,
  ClipboardCopy,
  Pencil,
} from "lucide-react";
import { id, type Message } from "../server/model";
import { api, today, type Studio } from "./store";
import { chatTitle } from "./Library";

function copySelection(event: React.ClipboardEvent<HTMLDivElement>) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const range = selection.getRangeAt(0);
  const body = event.currentTarget;
  if (!body.contains(range.commonAncestorContainer)) return;

  // A range inside a single styled run omits its surrounding markup.
  const root = document.createElement("div");
  let fragment: Node = range.cloneContents();
  let parent = range.commonAncestorContainer;
  if (parent.nodeType === Node.TEXT_NODE) parent = parent.parentNode!;
  while (parent !== body) {
    const wrapper = parent.cloneNode(false);
    wrapper.appendChild(fragment);
    fragment = wrapper;
    parent = parent.parentNode!;
  }
  root.appendChild(fragment);
  event.clipboardData.setData("text/html", clipboardHTML(root));
  event.clipboardData.setData("text/plain", selection.toString());
  event.preventDefault();
}

// Serve rich text to the editor and Markdown to plain-text destinations.
async function copyReply(text: string) {
  const html = replyHTML(text, true);
  if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
      return;
    } catch {
      // Some browsers expose the API but disallow rich clipboard writes.
    }
  }
  // HTTP workspaces can still copy using the browser's synchronous copy event.
  let copied = false;
  function onCopy(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData("text/html", html);
    event.clipboardData.setData("text/plain", text);
    copied = true;
  }
  document.addEventListener("copy", onCopy, true);
  try {
    if (!document.execCommand("copy") || !copied)
      throw Error("Copy unavailable");
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
}

const Reply = memo(function Reply({ text }: { text: string }) {
  const html = useMemo(() => replyHTML(text), [text]);
  return (
    <div
      className="reply-body"
      onCopy={copySelection}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

function Activity({
  started,
  label,
  delayed,
}: {
  started: number;
  label: string;
  delayed: boolean;
}) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - started) / 1000));
  return (
    <div className="chat-activity">
      <div>
        <LoaderCircle aria-hidden="true" />
        <span role="status">{label}</span>
        <time aria-label={seconds + " seconds elapsed"}>
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </time>
      </div>
      {delayed && seconds >= 8 && (
        <small>Codex may return the entire reply at once.</small>
      )}
    </div>
  );
}

export function Assistant({ s }: { s: Studio }) {
  const { p, chat, setChat, ai, row } = s;
  const [models, setModels] = useState<string[]>([]),
    [model, pick] = useState(localStorage.getItem("model") || ""),
    [contextSize, setContextSize] = useState(ollamaContext),
    [refQuery, filterRefs] = useState("");
  const [future, includeFuture] = useState(false),
    [previous, includePrevious] = useState(false);
  const [scope, setScope] = useState("Scene"),
    [auto, enable] = useState(true),
    [extra, choose] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const text = Object.hasOwn(drafts, chat) ? drafts[chat] : "";
  const type = (value: string) =>
    setDrafts((old) => ({ ...old, [chat]: value }));
  const [offline, explain] = useState(""),
    [status, notify] = useState("");
  const [request, setRequest] = useState<{
    started: number;
    mode: "chat" | "manual" | "queue";
    model: string;
    thread: string;
    prompt: string;
  } | null>(null);
  const pending = !!request;
  const sending = request?.mode === "chat" && request.thread === chat;
  const [wide, setWide] = useState(
    () => localStorage.getItem("assistant-wide") === "true",
  );
  const windowRef = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  const [contextOpen, setContextOpen] = useState(false);
  const activeChat = useRef(chat);
  activeChat.current = chat;
  function expand(value: boolean) {
    setWide(value);
    localStorage.setItem("assistant-wide", String(value));
  }
  function switchChat(key: string, fresh = false) {
    setChat(key);
    if (fresh && !chat) type("");
    notify("");
    input.current?.focus();
  }
  const focusInput = useEffectEvent(() => {
    if (ai && !pending && window.innerWidth > 940)
      input.current?.focus({ preventScroll: true });
  });
  useLayoutEffect(() => {
    if (!ai) return;
    const dialog = windowRef.current;
    if (wide) dialog?.showModal();
    focusInput();
    return () => dialog?.close();
  }, [ai, wide]);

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
    if (activeChat.current === chat) setChat(key);
    type("");
  }
  async function refresh() {
    explain("Checking providers…");
    try {
      const { names, context } = await modelList();
      setModels(names);
      setContextSize(context);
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
  useLayoutEffect(() => {
    follow.current = true;
  }, [ai, chat, wide]);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !follow.current) return;
    // Keep a long answer readable from the start, even for one-shot providers.
    const last = el.querySelector<HTMLElement>(".thread-answer:last-of-type");
    if (last && last.offsetHeight > el.clientHeight) {
      el.scrollTop = last.offsetTop;
    } else el.scrollTop = el.scrollHeight;
  }, [ai, chat, wide, current?.messages.length, stream, pending, status]);
  useLayoutEffect(() => {
    if (!pending && document.activeElement === document.body) focusInput();
  }, [pending]);
  useEffect(() => () => ctl.current?.abort(), []);
  useEffect(() => {
    ctl.current?.abort();
    setDrafts({});
    notify("");
    choose([]);
  }, [s.epoch]);
  async function send(manual = false) {
    if (
      !text.trim() ||
      ctl.current ||
      pending ||
      (!manual && !models.includes(model))
    )
      return;
    follow.current = true;
    setRequest({
      started: Date.now(),
      mode: manual ? "manual" : suggest ? "queue" : "chat",
      thread: chat,
      prompt: text,
      model,
    });
    setStream("");
    notify("");
    const control = new AbortController();
    ctl.current = control;
    try {
      const rev = await s.save();
      control.signal.throwIfAborted();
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
          !(await ask({
            title: "Queue chapter revisions?",
            body:
              "Every scene in this chapter will be revised with " +
              model +
              " using your instruction, matched references and the last eight chat messages.",
            confirm: "Queue revisions",
          }))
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
      control.signal.throwIfAborted();
      if (!result.content?.trim())
        throw Error("The provider returned an empty reply. Try again.");
      record(result.content, model);
      notify(
        (result.truncated ? "Reply hit the output limit. " : "") +
          (result.sources?.length
            ? "Included " + result.sources.join(", ")
            : ""),
      );
    } catch (e: any) {
      notify(control.signal.aborted ? "Stopped" : e.message);
    } finally {
      ctl.current = null;
      setRequest(null);
      setStream("");
    }
  }
  if (!ai) return null;
  const starters = [...s.prompts, ...(p.prompts || [])].filter((x) => x.chat);
  const target = s.page === "Manuscript" ? s.replyTarget : null;
  const destination = target && s.rows.find((r) => r.scene.id === target.scene);
  const action = !destination
    ? "Choose insertion point"
    : target.replace
      ? "Replace selection"
      : "Insert at cursor";
  function applyReply(text: string) {
    if (!target || !destination) {
      s.jump("Manuscript");
      if (wide || innerWidth <= 940) s.toggleAI(false);
      notify(
        "Place the cursor in the manuscript or select text, then choose the reply again.",
      );
      return;
    }
    const { editor, replace } = target;
    if (
      editor.isDestroyed ||
      !editor.isEditable ||
      !editor.view.dom.isConnected ||
      ![s.row.scene.id, s.split].includes(target.scene) ||
      editor.state.selection.empty === replace
    ) {
      notify(
        "The editor selection changed. Choose a position in the manuscript and try again.",
      );
      return;
    }
    const view = editor.view;
    // Use the same rich-text parser as paste, without reading the system clipboard.
    view.dispatch(closeHistory(view.state.tr));
    if (!view.pasteHTML(replyHTML(text, true))) {
      notify(
        "Could not insert this reply here. Choose a position in the manuscript.",
      );
      return;
    }
    view.dispatch(closeHistory(view.state.tr));
    notify(replace ? "Selection replaced" : "Reply inserted");
    if (wide || innerWidth <= 940) s.toggleAI(false);
    requestAnimationFrame(() => {
      if (!editor.isDestroyed && view.dom.isConnected)
        editor.commands.focus(undefined, { scrollIntoView: true });
    });
  }
  const panel = (
    <aside
      className={"assistant" + (wide ? " expanded-chat" : "")}
      aria-label="Assistant panel"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          if (preview) return;
          e.preventDefault();
          if (wide) expand(false);
          else s.toggleAI(false);
        }
      }}
    >
      {!wide && <Handle chat />}
      <div className="bar chat-bar">
        <Sparkles aria-hidden="true" />
        <strong>Assistant</strong>
        <div className="grow" />
        <button
          title="New conversation"
          disabled={pending}
          onClick={() => switchChat("", true)}
        >
          <Plus />
          New chat
        </button>
        <button
          title={wide ? "Return to sidebar" : "Expand chat"}
          aria-label={wide ? "Return to sidebar" : "Expand chat"}
          onClick={() => expand(!wide)}
        >
          {wide ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button title="Close assistant" onClick={() => s.toggleAI(false)}>
          <X />
        </button>
      </div>
      {p.chats.length > 0 && (
        <select
          aria-label="Conversation"
          value={chat}
          disabled={pending}
          onChange={(e) => switchChat(e.target.value)}
        >
          <option value="">
            {sending ? request.prompt.slice(0, 66) : "New conversation"}
          </option>
          {p.chats.map((c) => (
            <option key={c.id} value={c.id}>
              {chatTitle(c)}
            </option>
          ))}
        </select>
      )}
      <div
        className="scroll conversation"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        {!current?.messages.length && !sending && (
          <div className="starters">
            <h2>Start a conversation</h2>
            <small>Ask about your writing or try a prompt.</small>
            {starters.map((x) => (
              <button
                key={x.id}
                title={x.body}
                disabled={pending}
                onClick={() => {
                  type(x.body);
                  input.current?.focus();
                }}
              >
                {x.title}
              </button>
            ))}
            <button
              className="starters-edit"
              onClick={() => {
                if (wide) expand(false);
                s.setView("Settings:focus", "prompts");
                s.open("Settings", "AI");
              }}
            >
              <Pencil aria-hidden="true" /> Edit prompts
            </button>
          </div>
        )}
        {current?.messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="message thread-question">
              <strong>You</strong>
              <p>{m.content}</p>
            </div>
          ) : (
            <div key={i} className="message thread-answer">
              <div className="reply-heading">
                <strong>{m.model || "Assistant"}</strong>
                <button
                  title="Copy reply"
                  aria-label="Copy reply"
                  onClick={async () => {
                    try {
                      await copyReply(m.content);
                      notify("Reply copied with formatting");
                    } catch {
                      notify(
                        "Select the reply and copy it using your browser.",
                      );
                    }
                  }}
                >
                  <Copy />
                </button>
                <button
                  title="Save as snippet"
                  aria-label="Save as snippet"
                  onClick={() => {
                    s.update((copy) =>
                      copy.snippets.unshift({
                        id: id(),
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
              </div>
              <Reply text={m.content} />
              {s.user.role !== "viewer" && (
                <div className="reply-insert">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applyReply(m.content)}
                  >
                    {target?.replace ? (
                      <Replace aria-hidden="true" />
                    ) : (
                      <TextCursorInput aria-hidden="true" />
                    )}
                    {action}
                  </button>
                  {destination && s.split && (
                    <small>{sceneLabel(destination)}</small>
                  )}
                </div>
              )}
            </div>
          ),
        )}
        {sending && (
          <div className="message thread-question">
            <strong>You</strong>
            <p>{request.prompt}</p>
          </div>
        )}
        {sending && stream && (
          <div className="message thread-answer">
            <div className="reply-heading">
              <strong>{request.model}</strong>
            </div>
            <Reply text={stream} />
          </div>
        )}
        {status && (
          <small className="chat-notice" role="status">
            {status}
          </small>
        )}
      </div>
      <details
        className="context"
        open={contextOpen}
        onToggle={(e) => setContextOpen(e.currentTarget.open)}
      >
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
        <ProviderInfo key={models.join(",")} compact />
        <input
          type="search"
          aria-label="Filter references"
          placeholder="Find Codex entries and snippets"
          value={refQuery}
          onChange={(e) => filterRefs(e.target.value)}
        />
        {(() => {
          const q = refQuery.trim().toLowerCase();
          const all = [...p.entries, ...p.snippets];
          const matching = all
            .filter(
              (e) =>
                !q ||
                [
                  e.title,
                  ...("aliases" in e
                    ? [...e.aliases, ...e.tags, e.category]
                    : ["snippet"]),
                ]
                  .join(" ")
                  .toLowerCase()
                  .includes(q),
            )
            .sort(
              (a, b) =>
                Number(extra.includes(b.id) || ("always" in b && b.always)) -
                Number(extra.includes(a.id) || ("always" in a && a.always)),
            );
          const shown = matching.slice(0, 60);
          return (
            <>
              <div
                className="reference-picker"
                role="group"
                aria-label="References"
              >
                {shown.map((e) => {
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
                      {"aliases" in e ? "" : " · snippet"}
                    </label>
                  );
                })}
                {!matching.length && <small>No matching references.</small>}
              </div>
              {matching.length > shown.length && (
                <small>
                  Showing {shown.length} of {matching.length}. Type to narrow
                  the list.
                </small>
              )}
              {extra.length > 0 && (
                <button type="button" onClick={() => choose([])}>
                  Clear {extra.length}{" "}
                  {extra.length === 1 ? "reference" : "references"}
                </button>
              )}
            </>
          );
        })()}
      </details>
      <ContextMeter
        s={s}
        model={model}
        context={contextSize}
        request={{
          scene: row.scene.id,
          scope,
          prompt: text,
          extra,
          auto,
          chat,
          previous,
          future: scope === "Full manuscript" || future,
        }}
      />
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
        <button title="Refresh models" disabled={pending} onClick={refresh}>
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
      {request ? (
        <div className="reply-progress">
          <Activity
            started={request.started}
            label={
              request.mode === "manual"
                ? "Preparing prompt…"
                : request.mode === "queue"
                  ? "Queueing revisions…"
                  : stream
                    ? request.model + " is replying…"
                    : "Waiting for " + request.model + "…"
            }
            delayed={
              !stream &&
              request.mode === "chat" &&
              request.model.startsWith("ChatGPT")
            }
          />
          {request.mode !== "queue" && (
            <button title="Stop" onClick={() => ctl.current?.abort()}>
              <Square /> Stop
            </button>
          )}
        </div>
      ) : (
        <>
          {" "}
          <div className="prompt">
            <textarea
              ref={input}
              aria-label="Message"
              placeholder="Ask about your writing…"
              rows={3}
              value={text}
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
            <button
              className="primary"
              title="Send"
              disabled={!text.trim() || !models.length}
              onClick={() => send()}
            >
              <Send />
            </button>
          </div>
          <button
            className="manual-prompt"
            disabled={!text.trim()}
            onClick={() => send(true)}
          >
            <ClipboardCopy />
            Use Codex or Claude manually
          </button>
        </>
      )}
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
  return wide ? (
    <dialog
      ref={windowRef}
      className="chat-window"
      aria-label="Full window chat"
      onCancel={(e) => {
        e.preventDefault();
        expand(false);
      }}
    >
      {panel}
    </dialog>
  ) : (
    panel
  );
}
