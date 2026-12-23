import { memo, useEffect, useMemo, useState } from "react";
import {
  ArrowDownToLine,
  Copy,
  CopyPlus,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Replace,
  TextCursorInput,
} from "lucide-react";
import type { Message } from "../shared/model";
import { copyReply, copySelection } from "./copyReply";
import { replyHTML } from "./markdown";
import { joinReply, versionsOf } from "./replies";
import type { Studio } from "./store";
import { Versions } from "./Versions";
import { plural, t } from "./i18n";

export const Reply = memo(function Reply({ text }: { text: string }) {
  const html = useMemo(() => replyHTML(text), [text]);
  return (
    <div
      className="reply-body"
      onCopy={copySelection}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

/** What the model is doing, and for how long already. */
export function Activity({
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
        <time
          aria-label={plural(seconds, {
            one: "{n} second elapsed",
            other: "{n} seconds elapsed",
          })}
        >
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </time>
      </div>
      {delayed && seconds >= 8 && (
        <small>{t("Codex may return the entire reply at once.")}</small>
      )}
    </div>
  );
}

/** Prompts to begin a conversation with. */
export function Starters({
  s,
  disabled,
  choose,
  leave,
}: {
  s: Studio;
  disabled: boolean;
  choose: (body: string) => void;
  /** Called before Settings opens. */
  leave: () => void;
}) {
  const starters = [...s.prompts, ...(s.p.prompts || [])].filter((x) => x.chat);
  return (
    <div className="starters">
      <h2>{t("Start a conversation")}</h2>
      <small>{t("Ask about your writing or try a prompt.")}</small>
      {starters.map((x) => (
        <button
          key={x.id}
          title={x.body}
          disabled={disabled}
          onClick={() => choose(x.body)}
        >
          {x.title}
        </button>
      ))}
      <button
        className="starters-edit"
        onClick={() => {
          leave();
          s.setView("Settings:focus", "prompts");
          s.open("Settings", "AI");
        }}
      >
        <Pencil aria-hidden="true" /> {t("Edit prompts")}
      </button>
    </div>
  );
}

export function Question({ text }: { text: string }) {
  return (
    <div className="message thread-question">
      <strong>{t("You")}</strong>
      <p>{text}</p>
    </div>
  );
}

/** An answer as it arrives. */
export function StreamedReply({
  model,
  text,
}: {
  model: string;
  text: string;
}) {
  return (
    <div className="message thread-answer">
      <div className="reply-heading">
        <strong>{model}</strong>
      </div>
      <Reply text={text} />
    </div>
  );
}

/** A saved reply, and what can be done with it. */
export function ReplyMessage({
  message,
  stream,
  joined,
  writer,
  busy,
  choose,
  more,
  keep,
  insert,
  notify,
}: {
  message: Message;
  /** The rest of this reply, or another answer in its place, as it arrives. */
  stream: string;
  joined: boolean;
  writer?: string;
  busy: boolean;
  /** Shows another version. */
  choose: (at: number) => void;
  /** Asks the model again. Only for the last reply. */
  more?: { ready: boolean; ask: (kind: "again" | "continue") => void };
  /** Saves the reply as a snippet. */
  keep: () => void;
  /** Puts the reply in the manuscript. */
  insert?: {
    label: string;
    replace: boolean;
    place?: string;
    run: () => void;
  };
  notify: (message: string) => void;
}) {
  if (stream)
    return (
      <StreamedReply
        model={writer || t("Assistant")}
        text={joined ? joinReply(message.content, stream) : stream}
      />
    );
  const { stopped } = message,
    versions = versionsOf(message);
  return (
    <div className="message thread-answer">
      <div className="reply-heading">
        <strong>{message.model || t("Assistant")}</strong>
        <button
          title={t("Copy reply")}
          aria-label={t("Copy reply")}
          onClick={async () => {
            try {
              await copyReply(message.content);
              notify(t("Reply copied with formatting"));
            } catch {
              notify(t("Select the reply and copy it using your browser."));
            }
          }}
        >
          <Copy />
        </button>
        <button
          title={t("Save as snippet")}
          aria-label={t("Save as snippet")}
          onClick={keep}
        >
          <CopyPlus />
        </button>
      </div>
      <Reply text={message.content} />
      {stopped && <p className="reply-ended">{t("This reply ended early.")}</p>}
      {(more || versions.list.length > 1) && (
        <div className="reply-more">
          {more && stopped && (
            <button
              type="button"
              disabled={!more.ready}
              onClick={() => more.ask("continue")}
            >
              <ArrowDownToLine aria-hidden="true" />
              {t("Continue")}
            </button>
          )}
          {more && (
            <button
              type="button"
              disabled={!more.ready}
              title={t("Ask again and keep this answer")}
              onClick={() => more.ask("again")}
            >
              <RefreshCw aria-hidden="true" />
              {stopped ? t("Retry") : t("Regenerate")}
            </button>
          )}
          <Versions
            count={versions.list.length}
            at={versions.at}
            busy={busy}
            choose={choose}
          />
        </div>
      )}
      {insert && (
        <div className="reply-insert">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={insert.run}
          >
            {insert.replace ? (
              <Replace aria-hidden="true" />
            ) : (
              <TextCursorInput aria-hidden="true" />
            )}
            {insert.label}
          </button>
          {insert.place && <small>{insert.place}</small>}
        </div>
      )}
    </div>
  );
}
