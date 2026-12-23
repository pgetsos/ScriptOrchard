import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { id, outline } from "../shared/model";
import { ownText } from "./direction";
import { CodexEditor, NewEntry } from "./Codex";
import { t } from "./i18n";
import { moveItem as move } from "./moves";
import { today, type Studio } from "./store";
import { discard } from "./Trash";
import { leaveDraft, notify } from "./ui";

/** Titles and texts of an act, chapter, scene, chat or snippet. */
export function EditItem({
  s,
  dirty,
  close,
}: {
  s: Studio;
  dirty: { current: boolean };
  close: () => void;
}) {
  const { modal: k, target, p, update } = s;
  const viewer = s.user.role === "viewer";
  if (k === "Codex entry")
    return target ? (
      <CodexEditor s={s} entry={target} compact />
    ) : (
      <NewEntry
        s={s}
        dirty={dirty}
        done={(key) => s.open("Codex entry", key)}
      />
    );
  if (k === "Snippet" && !target)
    return <NewSnippet s={s} dirty={dirty} close={close} />;
  const note = p.snippets.find((x) => x.id === target),
    chat = p.chats.find((x) => x.id === target);
  const groups = [
    p.acts,
    ...p.acts.map((a) => a.chapters),
    ...p.acts.flatMap((a) => a.chapters.map((c) => c.scenes)),
  ];
  const group = groups.find((g) => g.some((e) => e.id === target));
  const idx = group?.findIndex((e) => e.id === target) ?? -1;
  const item = group?.[idx];
  const scene = s.rows.find((r) => r.scene.id === target)?.scene;
  const record = note || chat || item;
  if (k !== "Project" && !record)
    return <p className="empty-state">{t("This item was removed.")}</p>;
  function set(field: "title" | "summary" | "body" | "author", value: string) {
    update((copy) => {
      if (k === "Project") {
        if (field === "title" || field === "author") copy[field] = value;
        return;
      }
      const x =
        copy.snippets.find((y) => y.id === target) ||
        copy.chats.find((y) => y.id === target) ||
        outline(copy)
          .flatMap((r) => [r.act, r.chapter, r.scene])
          .find((y) => y.id === target);
      if (x) Object.assign(x, { [field]: value });
    });
  }
  function pin(value: boolean) {
    update((copy) => {
      const x =
        copy.snippets.find((y) => y.id === target) ||
        copy.chats.find((y) => y.id === target);
      if (x) x.pinned = value;
    });
  }
  function remove() {
    const name = record?.title || t(k);
    if (chat && s.chat === target) s.setChat("");
    close();
    s.undoable(t("{name} moved to trash", { name }), (copy) =>
      discard(copy, target),
    );
  }
  return (
    <div className="stack">
      <label>
        {t("Title")}
        <input
          autoFocus
          {...ownText(s.p)}
          value={k === "Project" ? p.title : record?.title || ""}
          disabled={viewer}
          onChange={(e) => set("title", e.target.value)}
        />
      </label>
      {k === "Project" && (
        <>
          <label>
            {t("Author")}
            <input
              {...ownText(s.p)}
              value={p.author}
              disabled={viewer}
              onChange={(e) => set("author", e.target.value)}
            />
          </label>
          <button
            className="secondary self-start"
            type="button"
            onClick={() => s.open("Projects")}
          >
            {t("Projects and collaboration")}
          </button>
        </>
      )}
      {scene && (
        <label>
          {t("Summary")}
          <textarea
            rows={6}
            {...ownText(s.p)}
            value={scene.summary}
            disabled={viewer}
            onChange={(e) => set("summary", e.target.value)}
          />
        </label>
      )}
      {(note || chat) && (
        <label className="inline-check">
          <input
            type="checkbox"
            checked={!!(chat?.pinned || note?.pinned)}
            disabled={viewer}
            onChange={(e) => pin(e.target.checked)}
          />
          {t("Pin to top")}
        </label>
      )}
      {note && (
        <label>
          {t("Text")}
          <textarea
            rows={13}
            {...ownText(s.p)}
            value={note.body}
            disabled={viewer}
            onChange={(e) => set("body", e.target.value)}
          />
        </label>
      )}
      <div className="buttons flow">
        {(note || chat || (group && group.length > 1)) && (
          <button
            type="button"
            className="danger"
            disabled={viewer}
            onClick={remove}
          >
            <Trash2 /> {t("Move to trash")}
          </button>
        )}
        {group &&
          [-1, 1].map((d) => (
            <button
              key={d}
              type="button"
              className="icon"
              title={d < 0 ? t("Move up") : t("Move down")}
              aria-label={d < 0 ? t("Move up") : t("Move down")}
              disabled={!group[idx + d] || viewer}
              onClick={() => update((p) => move(p, target, group[idx + d].id))}
            >
              {d < 0 ? <ArrowUp /> : <ArrowDown />}
            </button>
          ))}
        <div className="grow" />
        <small className="autosave-note">
          {t("Changes save automatically")}
        </small>
        <button className="primary" onClick={close}>
          {t("Done")}
        </button>
      </div>
    </div>
  );
}
function NewSnippet({
  s,
  dirty,
  close,
}: {
  s: Studio;
  dirty: { current: boolean };
  close: () => void;
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    dirty.current = !!(title.trim() || body.trim());
    return () => {
      dirty.current = false;
    };
  }, [dirty, title, body]);
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        s.update((p) =>
          p.snippets.unshift({
            id: id(),
            title: title.trim(),
            body,
            date: today(),
            pinned,
          }),
        );
        dirty.current = false;
        close();
        notify(t("Snippet saved"));
      }}
    >
      <label>
        {t("Title")}
        <input
          autoFocus
          {...ownText(s.p)}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="inline-check">
        <input
          type="checkbox"
          checked={pinned}
          onChange={(e) => setPinned(e.target.checked)}
        />
        {t("Pin to top")}
      </label>
      <label>
        {t("Text")}
        <textarea
          rows={13}
          {...ownText(s.p)}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <div className="buttons flow">
        <div className="grow" />
        <button
          type="button"
          className="secondary"
          onClick={() => leaveDraft(dirty, close)}
        >
          {t("Cancel")}
        </button>
        <button
          className="primary"
          disabled={(!title.trim() && !body.trim()) || s.user.role === "viewer"}
        >
          {t("Create snippet")}
        </button>
      </div>
    </form>
  );
}
