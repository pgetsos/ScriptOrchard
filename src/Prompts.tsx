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
import { t } from "./i18n";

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
      aria-label={
        prompt ? t("Edit {name}", { name: prompt.title }) : t("New prompt")
      }
      onSubmit={submit}
    >
      <label>
        {t("Prompt name")}
        <input
          autoFocus
          required
          maxLength={promptLimits.title}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label>
        {t("Instruction")}
        <textarea
          required
          rows={5}
          maxLength={promptLimits.body}
          placeholder={t(
            "Tell the assistant what to do with the passage or scene.",
          )}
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
        {t("Also offer it when a chat starts")}
      </label>
      <PromptHelp />
      {!!prompt?.history?.length && (
        <label>
          {t("Earlier versions")}
          <select
            value=""
            onChange={(e) => setBody(prompt.history![+e.target.value])}
          >
            <option value="" disabled>
              {t("Load an earlier version")}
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
          {t("Cancel")}
        </button>
        <button className="primary" disabled={!title.trim() || !body.trim()}>
          {prompt ? t("Save") : t("Add prompt")}
        </button>
      </div>
    </form>
  );
}
/** What people type in a prompt is the same in every language. */
const placeholders = {
  selection: "{{selection}}",
  scene: "{{scene}}",
  chapter: "{{chapter}}",
  summary: "{{summary}}",
  project: "{{project}}",
  previous: "{{previous}}",
};
export function PromptHelp() {
  return (
    <details>
      <summary>{t("Placeholders and steps")}</summary>
      <p className="hint-text">
        {t(
          "{selection}, {scene}, {chapter}, {summary} and {project} are filled in when you edit a passage. To work in steps, separate up to five instructions with --- on its own line. Each step uses one generation, and {previous} holds the last result.",
          placeholders,
        )}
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
                    <strong dir="auto">
                      {p.title || t("Untitled prompt")}
                    </strong>
                    <small dir="auto">{p.body}</small>
                  </button>
                  {p.chat && (
                    <span
                      className="arrange-mark"
                      title={t("Offered in new chats")}
                    >
                      <MessageCircle aria-hidden="true" />
                      <span className="sr-only">
                        {t("Offered in new chats")}
                      </span>
                    </span>
                  )}
                  <button
                    className="icon"
                    title={t("Edit {name}", { name: p.title })}
                    aria-label={t("Edit {name}", { name: p.title })}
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
                    title={t("Delete {name}", { name: p.title })}
                    aria-label={t("Delete {name}", { name: p.title })}
                    onClick={() =>
                      change(
                        list.filter((x) => x.id !== p.id),
                        t("Deleted “{name}”", { name: p.title }),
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
            full
              ? t("Keep up to {n} prompts", { n: promptLimits.count })
              : undefined
          }
          onClick={() => edit("new")}
        >
          <Plus /> {t("New prompt")}
        </button>
      )}
    </>
  );
}

/** Create, edit, reorder and delete the prompts the assistant offers. */
export function PromptSettings({ s }: { s: Studio }) {
  const own = s.prompts,
    preset = t(presets[s.preset].name);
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
        title={t("Prompts")}
        hint={t(
          "What the assistant offers in the {preset} workspace. Each workspace preset keeps its own list. Editing a selection starts with the first prompt that has no chat mark.",
          { preset },
        )}
        action={
          s.customPrompts && (
            <button
              onClick={async () => {
                if (
                  await ask({
                    title: t("Restore the default prompts?"),
                    body: t(
                      "This replaces your {preset} prompts, including ones you wrote.",
                      { preset },
                    ),
                    confirm: t("Restore defaults"),
                    danger: true,
                  })
                )
                  save(null, t("Default prompts restored"));
              }}
            >
              {t("Restore defaults")}
            </button>
          )
        }
      >
        <PromptList
          key={s.preset}
          s={s}
          name={t("Your prompts")}
          list={own}
          change={save}
        />
      </Group>
      <Group
        title={t("Prompts for this project")}
        hint={t(
          "Saved in “{project}” and offered to everyone who works on it.",
          { project: s.p.title || t("Untitled project") },
        )}
      >
        <PromptList
          s={s}
          name={t("Project prompts")}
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
