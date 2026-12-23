import { useMemo, useState } from "react";
import { may } from "./access";
import { pointed } from "./comments";
import { talkOf } from "./talk";
import type { Studio } from "./store";
import {
  Filters,
  sort,
  Thread,
  useAbout,
  useFresh,
  type Filter,
} from "./Threads";
import { sceneLabel } from "./ui";
import { t } from "./i18n";

/** Every comment in the project, by scene. */
export function CommentList({ s }: { s: Studio }) {
  const talk = talkOf(s),
    about = useAbout(talk);
  const notes = useMemo(
    () => s.rows.flatMap((r) => r.scene.comments ?? []),
    [s.rows],
  );
  // Looking at the list marks what it shows as read.
  const fresh = useFresh(talk, notes);
  const [filter, choose] = useState<Filter>("Open"),
    [limit, more] = useState(50);
  const lists = useMemo(
    () => sort(notes, about?.mine ?? [], fresh),
    [notes, about, fresh],
  );
  const writes = may(s, "write");
  const chosen = new Set(lists[filter].slice(0, limit));
  return (
    <div className="comment-list">
      <Filters
        all={
          writes ? ["Open", "New", "Resolved", "Mine"] : ["Open", "New", "Mine"]
        }
        value={filter}
        change={(next) => {
          choose(next);
          more(50);
        }}
        counts={{
          Open: lists.Open.length,
          Resolved: lists.Resolved.length,
          Mine: lists.Mine.length,
          New: lists.New.length,
        }}
      />
      {s.rows.map((r) => {
        const here = r.scene.comments?.filter((n) => chosen.has(n));
        if (!here?.length) return null;
        return (
          <section key={r.scene.id} aria-label={sceneLabel(r)}>
            <h3 dir="auto">{sceneLabel(r)}</h3>
            {here.map((note) => (
              <Thread
                key={note.id}
                note={note}
                talk={talk}
                rights={{ write: writes, lead: may(s, "lead") }}
                fresh={fresh.has(note.id)}
                show={() => {
                  s.show("");
                  s.go(r.scene.id);
                  pointed.set({ id: note.id, from: "list" });
                }}
              />
            ))}
          </section>
        );
      })}
      {lists[filter].length > limit && (
        <button className="secondary" onClick={() => more(limit + 50)}>
          {t("Show more comments")}
        </button>
      )}
      {!chosen.size && (
        <p>
          {filter === "Open"
            ? t(
                "No open comments. To write one, select text in a scene and choose Comment.",
              )
            : filter === "New"
              ? t("Nothing new since you last looked.")
              : filter === "Resolved"
                ? t("No comment is resolved yet.")
                : t("You haven’t commented on this project.")}
        </p>
      )}
    </div>
  );
}
