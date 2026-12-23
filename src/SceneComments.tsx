import type { Editor } from "@tiptap/core";
import { X } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { Scene } from "../shared/model";
import { may } from "./access";
import { isNew, pointed, type Pointed } from "./comments";
import { placeOf } from "./decorations";
import type { Studio } from "./store";
import { talkOf } from "./talk";
import {
  Filters,
  NewComment,
  sort,
  Thread,
  useAbout,
  useFresh,
  usePointed,
  type Filter,
} from "./Threads";
import { t } from "./i18n";

const none: NonNullable<Scene["comments"]> = [];

/** The comments of the scene in an editor, and whether they are shown. */
export function useSceneComments(
  s: Studio,
  scene: Scene,
  editor: Editor | null,
) {
  const talk = talkOf(s),
    about = useAbout(talk),
    point = usePointed(),
    notes = scene.comments ?? none,
    allowed = may(s, "comment");
  const [shown, show] = useState(false),
    [asked, count] = useState(0);
  useEffect(() => {
    if (allowed) void talk.check(notes);
  }, [talk, notes, allowed]);
  const choose = useEffectEvent(({ id, from }: Pointed) => {
    const note = notes.find((n) => n.id === id);
    if (!editor || !note || !allowed) return;
    // While somebody writes, a click in the text only places the cursor.
    if (from === "text") return void (editor.isEditable || show(true));
    show(true);
    const place = placeOf(editor.state.doc, note);
    if (place) editor.chain().setTextSelection(place).scrollIntoView().run();
  });
  useEffect(() => {
    if (editor && point) choose(point);
  }, [editor, point, scene.id]);
  return {
    allowed,
    shown: allowed && shown,
    asked,
    toggle: () => show(!shown),
    /** Opens the box for a comment about the selection. */
    ask: () => {
      show(true);
      count(asked + 1);
    },
    close: () => {
      show(false);
      pointed.set(null);
      editor?.commands.focus();
    },
    /** The next comment is about something else. */
    sent: () => editor?.commands.setTextSelection(editor.state.selection.to),
    open: notes.filter((n) => !n.resolved).length,
    fresh: notes.filter((n) => isNew(n, about)).length,
  };
}

/** The comments of a scene beside its text. A new one is about the selection. */
export function SceneComments({
  s,
  scene,
  from,
  quote,
  asked,
  sent,
  close,
}: {
  s: Studio;
  scene: Scene;
  from: number;
  quote: string;
  asked: number;
  sent: () => void;
  close: () => void;
}) {
  const talk = talkOf(s),
    about = useAbout(talk);
  const notes = scene.comments ?? none;
  const fresh = useFresh(talk, notes);
  const [filter, choose] = useState<Filter>("Open");
  const lists = useMemo(
    () => sort(notes, about?.mine ?? [], fresh),
    [notes, about, fresh],
  );
  const writes = may(s, "write");
  const list = lists[filter];
  return (
    <aside className="scene-comments" aria-label={t("Scene comments")}>
      <div className="comments-head">
        <h3>{t("Comments")}</h3>
        <button onClick={() => s.open("Comments")}>{t("All scenes")}</button>
        <button
          className="icon"
          title={t("Close comments")}
          aria-label={t("Close comments")}
          onClick={close}
        >
          <X />
        </button>
      </div>
      <NewComment
        key={scene.id}
        talk={talk}
        scene={scene.id}
        quote={quote}
        from={from}
        asked={asked}
        sent={() => {
          choose("Open");
          sent();
        }}
      />
      {notes.length > 0 && (
        <Filters
          // Commenters only get the comments that are still open.
          all={writes ? ["Open", "Resolved", "Mine"] : ["Open", "Mine"]}
          value={filter}
          change={choose}
          counts={{
            Open: lists.Open.length,
            Resolved: lists.Resolved.length,
            Mine: lists.Mine.length,
            New: lists.New.length,
          }}
        />
      )}
      {list.map((note) => (
        <Thread
          key={note.id}
          note={note}
          talk={talk}
          rights={{ write: writes, lead: may(s, "lead") }}
          fresh={fresh.has(note.id)}
          show={() => pointed.set({ id: note.id, from: "list" })}
        />
      ))}
      {notes.length > 0 && !list.length && (
        <small>
          {filter === "Resolved"
            ? t("No comment here is resolved yet.")
            : filter === "Mine"
              ? t("You haven’t commented on this scene.")
              : t("No open comments in this scene.")}
        </small>
      )}
    </aside>
  );
}
