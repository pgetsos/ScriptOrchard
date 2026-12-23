import { useEffect, useState, type FormEvent } from "react";
import { MessageCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { id } from "../shared/model";
import { presets } from "../shared/presets";
import { same } from "../shared/patch";
import {
  defaultPrompts,
  promptLimits,
  putBack,
  type Prompt,
} from "../shared/prompts";
import type { Studio } from "./store";
import { ask, Group, notify, Reorder } from "./ui";

/** Keep the replaced text as an earlier version. */
export const revise = (old: Prompt, next: Prompt): Prompt =>
  old.body === next.body
    ? next
    : {
        ...next,
        history: [...(old.history || []), old.body]
          .filter((body) => body.trim())
          .slice(-promptLimits.history),
      };

function PromptForm({
  s,
  prompt,
  save,
  cancel,
}: {
  s: Studio;
  prompt?: Prompt;
  save: (p: Prompt) => void;
  cancel: () => void;
}) {
  const [title, setTitle] = useState(prompt?.title || "");
  const [body, setBody] = useState(prompt?.body || "");
  const [chat, setChat] = useState(!!prompt?.chat);
  const dirty = s.entryDirty;
  useEffect(() => {
    dirty.current =
      title !== (prompt?.title || "") ||
      body !== (prompt?.body || "") ||
      chat !== !!prompt?.chat;
    return () => {
      dirty.current = false;
    };
  }, [dirty, prompt, title, body, chat]);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    const { chat: _, ...rest } = prompt || { id: id(), title: "", body: "" };
    const next = {
      ...rest,
      title: title.trim(),
      body,
      ...(chat ? { chat: true } : {}),
    };
    save(prompt ? revise(prompt, next) : next);
  }
  return (
    <form
      className="stack arrange-form"
      aria-label={prompt ? "Edit " + prompt.title : "New prompt"}
      onSubmit={submit}
    >
      <label>
        Prompt name
        <input
          autoFocus
          required
          maxLength={promptLimits.title}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label>
        Instruction
        <textarea
          required
          rows={5}
          maxLength={promptLimits.body}
          placeholder="Tell the assistant what to do with the passage or scene."
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={chat}
          onChange={(e) => setChat(e.target.checked)}
        />
        Also offer it when a chat starts
      </label>
      <PromptHelp />
      {!!prompt?.history?.length && (
        <label>
          Earlier versions
          <select
            value=""
            onChange={(e) => setBody(prompt.history![+e.target.value])}
          >
            <option value="" disabled>
              Load an earlier version
            </option>
            {prompt.history.map((text, i) => (
              <option key={i} value={i}>
                {i + 1}. {text.slice(0, 60)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="buttons flow">
        <button type="button" onClick={cancel}>
          Cancel
        </button>
        <button className="primary" disabled={!title.trim() || !body.trim()}>
          {prompt ? "Save" : "Add prompt"}
        </button>
      </div>
    </form>
  );
}
export function PromptHelp() {
  return (
    <details>
      <summary>Placeholders and steps</summary>
      <p className="hint-text">
        {"{{selection}}"}, {"{{scene}}"}, {"{{chapter}}"}, {"{{summary}}"} and{" "}
        {"{{project}}"} are filled in when you edit a passage. To work in steps,
        separate up to five instructions with --- on its own line. Each step
        uses one generation, and {"{{previous}}"} holds the last result.
      </p>
    </details>
  );
}

function PromptList({
  s,
  list,
  name,
  change,
}: {
  s: Studio;
  list: Prompt[];
  name: string;
  change: (list: Prompt[], message?: string) => void;
}) {
  const [editing, open] = useState(""),
    [opener, leave] = useState("");
  function edit(key: string) {
    // The button that opened the form comes back, and takes focus again.
    leave(key ? "" : editing);
    open(key);
  }
  const full = list.length >= promptLimits.count;
  return (
    <>
      {list.length > 0 && (
        <ol className="arrange" aria-label={name}>
          {list.map((p, i) => (
            <li key={p.id}>
              {editing === p.id ? (
                <PromptForm
                  s={s}
                  prompt={p}
                  cancel={() => edit("")}
                  save={(next) => {
                    edit("");
                    change(list.map((x) => (x.id === p.id ? next : x)));
                  }}
                />
              ) : (
                <div className="arrange-row">
                  <button
                    className="arrange-name"
                    autoFocus={opener === p.id}
                    title={p.body}
                    onClick={() => edit(p.id)}
                  >
                    <strong>{p.title || "Untitled prompt"}</strong>
                    <small>{p.body}</small>
                  </button>
                  {p.chat && (
                    <span className="arrange-mark" title="Offered in new chats">
                      <MessageCircle aria-hidden="true" />
                      <span className="sr-only">Offered in new chats</span>
                    </span>
                  )}
                  <button
                    className="icon"
                    title={"Edit " + p.title}
                    aria-label={"Edit " + p.title}
                    onClick={() => edit(p.id)}
                  >
                    <Pencil />
                  </button>
                  <Reorder
                    name={p.title}
                    index={i}
                    count={list.length}
                    move={(by) => {
                      const next = [...list];
                      next.splice(i + by, 0, ...next.splice(i, 1));
                      change(next);
                    }}
                  />
                  <button
                    className="icon danger"
                    title={"Delete " + p.title}
                    aria-label={"Delete " + p.title}
                    onClick={() =>
                      change(
                        list.filter((x) => x.id !== p.id),
                        "Deleted “" + p.title + "”",
                      )
                    }
                  >
                    <Trash2 />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {editing === "new" ? (
        <PromptForm
          s={s}
          cancel={() => edit("")}
          save={(next) => {
            edit("");
            change([...list, next]);
          }}
        />
      ) : (
        <button
          className="self-start"
          autoFocus={opener === "new"}
          disabled={full}
          title={
            full ? "Keep up to " + promptLimits.count + " prompts" : undefined
          }
          onClick={() => edit("new")}
        >
          <Plus /> New prompt
        </button>
      )}
    </>
  );
}

/** Create, edit, reorder and delete the prompts the assistant offers. */
export function PromptSettings({ s }: { s: Studio }) {
  const own = s.prompts;
  const shared = s.p.prompts || [];
  function save(list: Prompt[] | null, message?: string) {
    const before = s.customPrompts ? own : null,
      after = list ?? defaultPrompts[s.preset];
    void s.savePrompts(list).catch(() => {});
    if (!message) return;
    const undo = () =>
      void s
        .savePrompts((now) =>
          same(now, after) ? before : putBack(own, after, now),
        )
        .catch(() => {});
    notify(message, { undo });
  }
  return (
    <>
      <Group
        name="prompts"
        title="Prompts"
        hint={
          "What the assistant offers in the " +
          presets[s.preset].name +
          " workspace. Each workspace preset keeps its own list. Editing a selection starts with the first prompt that has no chat mark."
        }
        action={
          s.customPrompts && (
            <button
              onClick={async () => {
                if (
                  await ask({
                    title: "Restore the default prompts?",
                    body:
                      "This replaces your " +
                      presets[s.preset].name +
                      " prompts, including ones you wrote.",
                    confirm: "Restore defaults",
                    danger: true,
                  })
                )
                  save(null, "Default prompts restored");
              }}
            >
              Restore defaults
            </button>
          )
        }
      >
        <PromptList
          key={s.preset}
          s={s}
          name="Your prompts"
          list={own}
          change={save}
        />
      </Group>
      <Group
        title="Prompts for this project"
        hint={
          "Saved in “" +
          (s.p.title || "Untitled project") +
          "” and offered to everyone who works on it."
        }
      >
        <PromptList
          s={s}
          name="Project prompts"
          list={shared}
          change={(list, message) => {
            const apply = (p: typeof s.p) => {
              p.prompts = list;
            };
            if (message) s.undoable(message, apply);
            else s.update(apply);
          }}
        />
      </Group>
    </>
  );
}
