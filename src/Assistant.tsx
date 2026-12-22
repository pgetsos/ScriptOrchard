import { closeHistory } from "@tiptap/pm/history";
import { sceneLabel, ask } from "./ui";
import { Handle } from "./Workspace";
import { cloud, modelList, ollamaContext, upToDate } from "./generation";
import { focusBack } from "./focusBack";
import { composing } from "./keys";
import { goOn, placeAnswer, showVersion } from "./replies";
import { useChat } from "./useChat";
import { ChatContext, usual, type Choice } from "./ChatContext";
import {
  Activity,
  Question,
  ReplyMessage,
  Starters,
  StreamedReply,
} from "./ChatMessages";
import { ContextMeter } from "./ContextMeter";
import { ManualPrompt } from "./ManualPrompt";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useEffectEvent,
} from "react";
import { replyHTML } from "./markdown";
import {
  Sparkles,
  Maximize2,
  Minimize2,
  X,
  Plus,
  RefreshCw,
  Send,
  Square,
  ClipboardCopy,
} from "lucide-react";
import { id } from "../shared/model";
import { api, today, type Studio } from "./store";
import { chatTitle } from "./Library";

export function Assistant({ s }: { s: Studio }) {
  const { p, chat, setChat, ai, row } = s;
  const [models, setModels] = useState<string[]>([]),
    [model, pick] = useState(localStorage.getItem("model") || ""),
    [contextSize, setContextSize] = useState(ollamaContext);
  const [context, setContext] = useState(usual);
  const change = (next: Partial<Choice>) =>
    setContext((old) => ({ ...old, ...next }));
  const { scope, auto, previous, extra, propose } = context,
    future = scope === "Full manuscript" || context.future;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const text = Object.hasOwn(drafts, chat) ? drafts[chat] : "";
  const type = (value: string) =>
    setDrafts((old) => ({ ...old, [chat]: value }));
  const [offline, explain] = useState("");
  const { request, stream, status, notify, during, answer, stop } = useChat(s);
  const pending = !!request;
  /** What is being written, when it belongs to the open conversation. */
  const writing =
    request &&
    request.thread === chat &&
    /new|again|continue/.test(request.mode)
      ? request
      : null;
  const viewer = s.user.role === "viewer",
    // The panel stays out of focus mode, and a reply goes on without it.
    shown = ai && !s.focus;
  const [wide, setWide] = useState(
    () => localStorage.getItem("assistant-wide") === "true",
  );
  const windowRef = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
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
    if (shown && !pending && window.innerWidth > 940)
      input.current?.focus({ preventScroll: true });
  });
  const back = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    if (shown) back.current = focusBack();
  }, [shown]);
  useEffect(() => (shown ? () => back.current?.() : undefined), [shown]);
  useLayoutEffect(() => {
    if (!shown) return;
    const dialog = windowRef.current;
    if (wide) dialog?.showModal();
    focusInput();
    return () => dialog?.close();
  }, [shown, wide]);

  const list = useRef<HTMLDivElement>(null);
  const current = p.chats.find((c) => c.id === chat);
  const [preview, setPreview] = useState("");
  /** Shows the conversation that an answer went to, unless another is open. */
  function answered(key: string) {
    if (activeChat.current === chat) setChat(key);
    type("");
  }
  /** Saves a reply that someone brought from another app. */
  function record(content: string, provider: string) {
    const key = chat || id();
    s.update((copy) =>
      placeAnswer(
        copy,
        { chat: key, question: text, kind: "new" },
        { content, model: provider },
        today(),
      ),
    );
    answered(key);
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
    if (ai && !viewer) void refresh();
  }, [ai, viewer]);
  useLayoutEffect(() => {
    follow.current = true;
  }, [shown, chat, wide]);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !follow.current) return;
    // Keep a long answer readable from the start, even for one-shot providers.
    const last = el.querySelector<HTMLElement>(".thread-answer:last-of-type");
    if (last && last.offsetHeight > el.clientHeight) {
      el.scrollTop = last.offsetTop;
    } else el.scrollTop = el.scrollHeight;
  }, [shown, chat, wide, current?.messages.length, stream, pending, status]);
  // The box makes room for the progress, and the other way round.
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (at !== document.body && at !== list.current) return;
    if (pending) list.current?.focus({ preventScroll: true });
    else focusInput();
  }, [pending]);
  useEffect(() => {
    setDrafts({});
    change({ extra: [] });
  }, [s.epoch]);
  /** What the model gets to read, apart from the question. */
  const material = {
    chat,
    scene: row.scene.id,
    scope,
    auto,
    future,
    previous,
    extra,
  };
  async function send() {
    if (!text.trim() || pending || !models.includes(model)) return;
    follow.current = true;
    if (propose) return queueRevisions();
    const key = chat || id();
    await during(
      { mode: "new", thread: chat, prompt: text, model },
      async (mine) => {
        const asked = { chat: key, question: text, kind: "new" as const };
        if (await answer(mine, asked, { ...material, prompt: text }))
          answered(key);
      },
    );
  }
  const last = current?.messages.at(-1),
    question = current?.messages.at(-2);
  /** Asks the last question again, or for the rest of its answer. */
  async function more(kind: "again" | "continue") {
    if (last?.role !== "assistant" || question?.role !== "user") return;
    if (pending || !models.includes(model)) return;
    follow.current = true;
    await during(
      { mode: kind, thread: chat, prompt: question.content, model },
      async (mine) => {
        await answer(
          mine,
          { chat, question: question.content, kind, before: last.content },
          kind === "again"
            ? { ...material, prompt: question.content, again: true }
            : { ...material, prompt: goOn },
        );
      },
    );
  }
  async function prepare() {
    if (!text.trim() || pending) return;
    await during(
      { mode: "manual", thread: chat, prompt: text, model },
      async ({ ctl }) => {
        const result = await upToDate(s, ctl.signal, (rev) =>
          api<{ prompt: string }>(
            "prompt",
            "POST",
            { ...material, rev, model, prompt: text },
            ctl.signal,
          ),
        );
        setPreview(result.prompt);
      },
    );
  }
  async function queueRevisions() {
    await during(
      { mode: "queue", thread: chat, prompt: text, model },
      async () => {
        const rev = await s.save();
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
        change({ propose: false });
        s.toggleAI(false);
        s.jump("Workshop");
      },
    );
  }
  if (!shown) return null;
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
        if (e.key === "Escape" && !composing(e)) {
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
        {!viewer && (
          <button
            title="New conversation"
            disabled={pending}
            onClick={() => switchChat("", true)}
          >
            <Plus />
            New chat
          </button>
        )}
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
            {!chat && writing
              ? writing.prompt.slice(0, 66)
              : viewer
                ? "Choose a conversation"
                : "New conversation"}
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
        role="group"
        aria-label="Messages"
        tabIndex={-1}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        {viewer && !current?.messages.length && (
          <div className="starters">
            <small>
              {p.chats.length
                ? "Choose a conversation above to read it."
                : "This project has no conversations yet."}
            </small>
          </div>
        )}
        {!viewer && !current?.messages.length && !writing && (
          <Starters
            s={s}
            disabled={pending}
            choose={(body) => {
              type(body);
              input.current?.focus();
            }}
            leave={() => wide && expand(false)}
          />
        )}
        {current?.messages.map((m, i) => {
          if (m.role === "user") return <Question key={i} text={m.content} />;
          const newest = m === last ? writing : null;
          return (
            <ReplyMessage
              key={i}
              message={m}
              stream={newest && newest.mode !== "new" ? stream : ""}
              joined={newest?.mode === "continue"}
              writer={newest?.model}
              notify={notify}
              busy={pending}
              choose={
                viewer
                  ? undefined
                  : (at) =>
                      s.update((copy) => {
                        const x = copy.chats.find((c) => c.id === chat)
                          ?.messages[i];
                        if (x) showVersion(x, at);
                      })
              }
              more={
                !viewer && !pending && m === last && question?.role === "user"
                  ? { ready: models.includes(model), ask: more }
                  : undefined
              }
              keep={
                viewer
                  ? undefined
                  : () => {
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
                    }
              }
              insert={
                viewer
                  ? undefined
                  : {
                      label: action,
                      replace: !!target?.replace,
                      place:
                        destination && s.split
                          ? sceneLabel(destination)
                          : undefined,
                      run: () => applyReply(m.content),
                    }
              }
            />
          );
        })}
        {writing?.mode === "new" && <Question text={writing.prompt} />}
        {writing?.mode === "new" && stream && (
          <StreamedReply model={writing.model} text={stream} />
        )}
        {status && (
          <small className="chat-notice" role="status">
            {status}
          </small>
        )}
      </div>
      {viewer ? (
        <small className="chat-reader">
          You can read this project’s conversations. Sending messages needs an
          account that can edit it.
        </small>
      ) : (
        <>
          <ChatContext s={s} choice={context} change={change} models={models} />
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
              future,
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
                  <button onClick={() => s.open("Connect AI")}>
                    Connect AI
                  </button>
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
                  !/manual|queue/.test(request.mode) &&
                  request.model.startsWith("ChatGPT")
                }
              />
              {request.mode !== "queue" && (
                <button title="Stop" onClick={stop}>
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
                    if (e.key !== "Enter" || e.shiftKey || composing(e)) return;
                    e.preventDefault();
                    void (models.length ? send() : prepare());
                  }}
                />
                <button
                  className="primary"
                  title="Send"
                  disabled={!text.trim() || !models.length}
                  onClick={send}
                >
                  <Send />
                </button>
              </div>
              <button
                className="manual-prompt"
                disabled={!text.trim()}
                onClick={prepare}
              >
                <ClipboardCopy />
                Use Codex or Claude manually
              </button>
            </>
          )}
        </>
      )}
      {preview && (
        <ManualPrompt
          prompt={preview}
          close={() => setPreview("")}
          save={record}
        />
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
