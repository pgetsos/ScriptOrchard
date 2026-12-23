import "./comments.css";
import { MessageSquareQuote, X } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  longestComment,
  type CommentAction,
  type Note,
} from "../shared/comments";
import { id } from "../shared/model";
import {
  isNew,
  latest,
  passage,
  pointed,
  type Draft,
  type Talk,
} from "./comments";
import { composing } from "./keys";
import { ask } from "./ui";
import { ago, date, fully } from "./dates";
import { number, t } from "./i18n";

// Conversations about the text. The workspace and the reading page share these.

function since(time: number, now: number) {
  const minutes = Math.round((now - time) / 60000);
  if (minutes < 1) return t("just now");
  if (minutes < 60) return ago(minutes, "minute");
  if (minutes < 1440) return ago(Math.round(minutes / 60), "hour");
  const days = Math.round(minutes / 1440);
  if (days < 45) return ago(days, "day");
  return days < 330 ? ago(Math.round(days / 30), "month") : date(time);
}
/** When something was written. The full date shows on hover. */
export function When({ at }: { at?: string }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const time = Date.parse(at ?? "");
  if (!time) return null;
  return (
    <time dateTime={at} title={fully(time)}>
      {since(time, now)}
    </time>
  );
}
export const useAbout = (talk: Talk) =>
  useSyncExternalStore(talk.about.subscribe, talk.about.get);
export const usePointed = () =>
  useSyncExternalStore(pointed.subscribe, pointed.get);

/** A box to write a comment in. What it holds is only cleared once it is sent. */
export function Write({
  label,
  send: go,
  action,
  value = "",
  keep,
  cancel,
  focus,
}: {
  label: string;
  /** The words on the button. */
  action: string;
  send: (body: string) => Promise<unknown>;
  value?: string;
  keep?: (body: string) => void;
  cancel?: () => void;
  focus?: boolean;
}) {
  const [body, write] = useState(value),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const problem = useId();
  function change(next: string) {
    write(next);
    keep?.(next);
  }
  async function submit() {
    if (!body.trim() || busy) return;
    wait(true);
    fail("");
    try {
      await go(body);
      change("");
    } catch (e: any) {
      fail(t(e));
      box.current?.focus();
    }
    wait(false);
  }
  return (
    <form
      className="write-comment"
      data-idle={(!cancel && !body) || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <textarea
        ref={box}
        dir="auto"
        rows={body.length > 90 || body.includes("\n") ? 5 : cancel ? 2 : 1}
        aria-label={label}
        aria-describedby={error ? problem : undefined}
        placeholder={label}
        maxLength={longestComment}
        autoFocus={focus}
        value={body}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void submit();
          }
          if (e.key === "Escape" && cancel) {
            e.stopPropagation();
            e.preventDefault();
            cancel();
          }
        }}
      />
      {error && (
        <p role="alert" id={problem}>
          {error}
        </p>
      )}
      <div className="flow">
        <button className="primary" disabled={!body.trim() || busy}>
          {action}
        </button>
        {cancel && (
          <button type="button" onClick={cancel}>
            {t("Cancel")}
          </button>
        )}
      </div>
    </form>
  );
}

export type Rights = {
  /** Resolves and reopens every comment, not only their own. */
  write: boolean;
  /** Deletes what others wrote. */
  lead: boolean;
};
type Part = { id: string; author: string; at?: string; body: string };

/** One comment with its replies, and what this person can do with it. */
export function Thread({
  note,
  talk,
  rights,
  fresh,
  where,
  show,
}: {
  note: Note;
  talk: Talk;
  rights: Rights;
  /** Marked as new since this list was opened. */
  fresh?: boolean;
  /** The scene, where a list has more than one. */
  where?: string;
  /** Goes to the passage in the text. */
  show?: () => void;
}) {
  const about = useAbout(talk);
  const mine = (part: Part) => !!about?.mine.includes(part.id);
  const [editing, edit] = useState(""),
    [replying, reply] = useState(() => talk.drafts.has(note.id)),
    [error, fail] = useState("");
  const current = usePointed()?.id === note.id;
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (current) box.current?.scrollIntoView({ block: "nearest" });
  }, [current]);
  // A name or a quote can be long, and says enough after a few words.
  const name = note.author
    ? t("Comment by {name}", { name: note.author })
    : t("Comment by a reader");
  async function act(action: CommentAction) {
    fail("");
    try {
      await talk.send(action);
    } catch (e: any) {
      fail(t(e));
    }
  }
  const answered = note.replies?.some((r) => !mine(r));
  const tools = (x: Part, answer?: string) => (
    <>
      {mine(x) && (
        <button
          aria-label={answer ? t("Edit your reply") : t("Edit your comment")}
          onClick={() => edit(x.id)}
        >
          {t("Edit")}
        </button>
      )}
      {(rights.lead || (mine(x) && (answer || !answered))) && (
        <button
          aria-label={
            x.author
              ? t(
                  answer
                    ? "Delete the reply by {name}"
                    : "Delete the comment by {name}",
                  { name: x.author },
                )
              : answer
                ? t("Delete the reply by a reader")
                : t("Delete the comment by a reader")
          }
          onClick={async () => {
            if (
              await ask({
                title: answer
                  ? t("Delete this reply?")
                  : t("Delete this comment?"),
                body:
                  !answer && note.replies?.length
                    ? t("Its replies are deleted too. This can’t be undone.")
                    : t("This can’t be undone."),
                confirm: t("Delete"),
                danger: true,
              })
            )
              await act({
                action: "delete",
                id: note.id,
                ...(answer ? { reply: answer } : {}),
              });
          }}
        >
          {t("Delete")}
        </button>
      )}
    </>
  );
  const part = (x: Part, answer?: string): ReactNode => (
    <>
      <div className="comment-head">
        <strong dir="auto">{x.author || t("Reader")}</strong>
        <When at={x.at} />
        {!answer && fresh && (
          <b className="new-mark">{t("New", {}, "comment")}</b>
        )}
        {answer && editing !== x.id && (
          <span className="talk-tools">{tools(x, answer)}</span>
        )}
      </div>
      {editing === x.id ? (
        <Write
          label={t("Edit comment")}
          action={t("Save")}
          value={x.body}
          focus
          cancel={() => edit("")}
          send={async (body) => {
            await talk.send({
              action: "edit",
              id: note.id,
              ...(answer ? { reply: answer } : {}),
              body,
            });
            edit("");
          }}
        />
      ) : (
        <p dir="auto" className="comment-body">
          {x.body}
        </p>
      )}
    </>
  );
  return (
    <article
      ref={box}
      className="talk"
      aria-label={fresh ? t("New: {name}", { name }) : name}
      data-current={current || undefined}
      data-resolved={note.resolved || undefined}
    >
      {where && <small className="talk-place">{where}</small>}
      {note.quote &&
        (show ? (
          <button
            className="talk-quote"
            title={t("Show in the text")}
            onClick={show}
          >
            <span dir="auto">{note.quote}</span>
          </button>
        ) : (
          <blockquote className="talk-quote" dir="auto">
            {note.quote}
          </blockquote>
        ))}
      {part(note)}
      {!!note.replies?.length && (
        <ul className="talk-replies" aria-label={t("Replies")}>
          {note.replies.map((r) => (
            <li key={r.id}>{part(r, r.id)}</li>
          ))}
        </ul>
      )}
      {replying ? (
        <Write
          label={t("Write a reply")}
          action={t("Reply")}
          focus
          value={talk.drafts.get(note.id)?.body}
          keep={(body) =>
            keepDraft(talk, note.id, { body, quote: "", from: 0 })
          }
          cancel={() => {
            talk.drafts.delete(note.id);
            reply(false);
          }}
          send={async (body) => {
            await talk.send(
              { action: "reply", id: note.id, body },
              talk.drafts.get(note.id)?.key,
            );
            reply(false);
          }}
        />
      ) : (
        editing !== note.id && (
          <div className="talk-tools">
            {!note.resolved && (
              <button onClick={() => reply(true)}>{t("Reply")}</button>
            )}
            {(rights.write || mine(note)) && (
              <button
                onClick={async () => {
                  if (
                    !rights.write &&
                    !(await ask({
                      title: t("Resolve this comment?"),
                      body: t(
                        "It leaves your list. The writers still see it and can open it again.",
                      ),
                      confirm: t("Resolve"),
                    }))
                  )
                    return;
                  await act({
                    action: "resolve",
                    id: note.id,
                    resolved: !note.resolved,
                  });
                }}
              >
                {note.resolved ? t("Reopen") : t("Resolve")}
              </button>
            )}
            {tools(note)}
          </div>
        )
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  );
}

/** Remembers unsent text, with a key that stays the same for a second try. */
export function keepDraft(talk: Talk, name: string, draft: Draft) {
  if (!draft.body) talk.drafts.delete(name);
  else
    talk.drafts.set(name, {
      ...draft,
      key: talk.drafts.get(name)?.key ?? id(),
    });
}

/** The box for a new comment, about a passage or about the whole scene. */
export function NewComment({
  talk,
  scene,
  quote,
  from,
  asked = 0,
  sent,
  whole = t("About the whole scene. Select text to comment on a passage."),
  drop,
}: {
  talk: Talk;
  scene: string;
  /** What is selected in the text now. */
  quote: string;
  from: number;
  /** Goes up each time somebody asks to comment on the selection. */
  asked?: number;
  sent?: (id?: string) => void;
  /** What to say while no passage is chosen. */
  whole?: string;
  /** Lets go of the passage. */
  drop?: () => void;
}) {
  const name = "scene:" + scene;
  const [held, hold] = useState(() => talk.drafts.get(name));
  const [last, count] = useState(asked);
  // Text that somebody started belongs to its passage, whatever they select
  // while they write. Asking again moves it to the new selection.
  let about = held?.body ? held : { body: "", quote, from };
  if (last !== asked) {
    count(asked);
    if (held?.body && quote) {
      about = { ...held, quote, from };
      hold(about);
    }
  }
  const place = useRef(about);
  useEffect(() => {
    place.current = about;
  });
  return (
    <div className="new-comment">
      {about.quote ? (
        <div className="about-passage">
          <MessageSquareQuote aria-hidden="true" />
          <span dir="auto">{about.quote}</span>
          {(held?.body || drop) && (
            <button
              className="icon"
              title={t("Comment on the whole scene instead")}
              aria-label={t("Comment on the whole scene instead")}
              onClick={() => {
                drop?.();
                if (!held?.body) return;
                const next = { ...held, quote: "", from: 0 };
                hold(next);
                keepDraft(talk, name, next);
              }}
            >
              <X />
            </button>
          )}
        </div>
      ) : (
        <small>{whole}</small>
      )}
      <Write
        key={scene + asked}
        label={t("Add a comment")}
        action={t("Post")}
        focus={asked > 0}
        value={held?.body}
        keep={(body) => {
          const next = body ? { ...place.current, body } : undefined;
          hold(next);
          keepDraft(talk, name, next ?? { body: "", quote: "", from: 0 });
        }}
        send={async (body) => {
          const { quote, from } = place.current;
          sent?.(
            await talk.send(
              { action: "add", scene, body, quote: passage(quote), from },
              talk.drafts.get(name)?.key,
            ),
          );
        }}
      />
    </div>
  );
}

export type Filter = "Open" | "Resolved" | "Mine" | "New";
/** The words of a filter are about comments, which matters in other languages. */
const filterName = (name: Filter) =>
  ({
    Open: t("Open", {}, "comments"),
    Resolved: t("Resolved", {}, "comments"),
    Mine: t("Mine", {}, "comments"),
    New: t("New", {}, "comments"),
  })[name];
/** Which comments to show, with how many there are of each. */
export function Filters({
  all,
  value,
  change,
  counts,
}: {
  all: readonly Filter[];
  value: Filter;
  change: (value: Filter) => void;
  counts: Record<Filter, number>;
}) {
  return (
    <div
      className="comment-filters"
      role="group"
      aria-label={t("Show comments")}
    >
      {all.map((name) => (
        <button
          key={name}
          aria-pressed={value === name}
          onClick={() => change(name)}
        >
          {filterName(name)} <small>{number(counts[name])}</small>
        </button>
      ))}
    </div>
  );
}
export function sort(
  notes: readonly Note[],
  mine: readonly string[],
  fresh: ReadonlySet<string>,
): Record<Filter, Note[]> {
  const own = new Set(mine);
  return {
    Open: notes.filter((n) => !n.resolved),
    Resolved: notes.filter((n) => n.resolved),
    Mine: notes.filter((n) =>
      [n, ...(n.replies ?? [])].some((x) => own.has(x.id)),
    ),
    New: notes.filter((n) => fresh.has(n.id)),
  };
}

/**
 * The comments that are new to this person. A mark stays until the list is
 * closed, while the server hears that they were shown.
 */
export function useFresh(talk: Talk, notes: readonly Note[]) {
  const about = useAbout(talk);
  const [marked, mark] = useState<ReadonlySet<string>>(new Set());
  const unseen = notes.filter((n) => isNew(n, about));
  const ids = unseen.map((n) => n.id + latest(n)).join();
  const latestNotes = useRef(unseen);
  latestNotes.current = unseen;
  useEffect(() => void talk.check(notes), [talk, notes]);
  useEffect(() => {
    if (!ids) return;
    const list = latestNotes.current;
    mark((old) => new Set([...old, ...list.map((n) => n.id)]));
    const timer = setTimeout(
      () =>
        void talk
          .send({
            action: "seen",
            seen: Object.fromEntries(
              list.slice(0, 500).map((n) => [n.id, latest(n)]),
            ),
          })
          .catch(() => {}),
      1500,
    );
    return () => clearTimeout(timer);
  }, [talk, ids]);
  return marked;
}
