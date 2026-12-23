import { X } from "lucide-react";
import { useMemo, useState } from "react";
import type { ReadingChapter } from "../shared/reading";
import { sceneText } from "../shared/text";
import { pointed, type Talk } from "./comments";
import type { Passage } from "./shownText";
import {
  Filters,
  keepDraft,
  NewComment,
  sort,
  Thread,
  useAbout,
  useFresh,
  type Filter,
  type Rights,
} from "./Threads";
import { t } from "./i18n";

/** A passage that somebody wants to comment on. */
export type Chosen = Passage & { scene: string };
const box = (scene: string) => "scene:" + scene;

/** The comments of a chapter, beside the text or over its end on a phone. */
export function BookComments({
  talk,
  chapter: { scenes },
  here,
  chosen,
  asked,
  rights,
  drop,
  close,
}: {
  talk: Talk;
  chapter: ReadingChapter;
  /** The scene at the top of the window. */
  here: string;
  chosen: Chosen | null;
  /** Goes up each time somebody asks to comment on a passage. */
  asked: number;
  rights: Rights;
  drop: () => void;
  close: () => void;
}) {
  const about = useAbout(talk);
  const notes = useMemo(
    () => scenes.flatMap((scene) => scene.comments ?? []),
    [scenes],
  );
  const fresh = useFresh(talk, notes);
  const [filter, pick] = useState<Filter>("Open");
  const lists = useMemo(
    () => sort(notes, about?.mine ?? [], fresh),
    [notes, about, fresh],
  );
  // What somebody began to write stays with them. It moves to another scene
  // only when they ask to comment on a passage there.
  const begun = scenes.find(({ id }) => talk.drafts.has(box(id)))?.id;
  const [last, note] = useState(0);
  let scene = begun ?? chosen?.scene ?? here;
  if (last !== asked) {
    note(asked);
    const draft = begun && talk.drafts.get(box(begun));
    if (draft && chosen && chosen.scene !== begun) {
      talk.drafts.delete(box(begun));
      const { quote, from } = chosen;
      keepDraft(talk, box(chosen.scene), { ...draft, quote, from });
    }
    if (chosen) scene = chosen.scene;
  }
  const found = scenes.find(({ id }) => id === scene) ?? scenes[0];
  const start = useMemo(
    () => (found ? sceneText(found).trim().split(/\s+/, 7).join(" ") : ""),
    [found],
  );
  const own = chosen?.scene === found?.id ? chosen : null;
  return (
    <aside className="scene-comments book-comments" aria-label={t("Comments")}>
      <div className="comments-head">
        <h2>{t("Comments")}</h2>
        <button
          className="icon"
          title={t("Close comments")}
          aria-label={t("Close comments")}
          onClick={close}
        >
          <X />
        </button>
      </div>
      {found && (
        <NewComment
          key={found.id}
          talk={talk}
          scene={found.id}
          quote={own?.quote ?? ""}
          from={own?.from ?? 0}
          asked={asked}
          whole={
            scenes.length > 1 && start
              ? t(
                  "About the part that begins “{start}…”. Select text to comment on a passage.",
                  { start },
                )
              : t(
                  "About the whole chapter. Select text to comment on a passage.",
                )
          }
          drop={own ? drop : undefined}
          sent={(id) => {
            pick("Open");
            drop();
            // The list goes to it.
            if (id) pointed.set({ id, from: "text" });
          }}
        />
      )}
      {notes.length > 0 && (
        <Filters
          all={["Open", "Mine"]}
          value={filter}
          change={pick}
          counts={{
            Open: lists.Open.length,
            Resolved: lists.Resolved.length,
            Mine: lists.Mine.length,
            New: lists.New.length,
          }}
        />
      )}
      {lists[filter].map((note) => (
        <Thread
          key={note.id}
          note={note}
          talk={talk}
          rights={rights}
          fresh={fresh.has(note.id)}
          show={() => pointed.set({ id: note.id, from: "list" })}
        />
      ))}
      {!lists[filter].length && (
        <small>
          {notes.length
            ? t("You haven’t commented on this chapter.")
            : t("No comments on this chapter yet.")}
        </small>
      )}
    </aside>
  );
}
