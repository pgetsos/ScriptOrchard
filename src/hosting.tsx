// What the screens about the server and its connections share.
import "./hosting.css";
import { t } from "./i18n";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { recognise } from "../shared/connection";
import type { MissingFiles as Missing } from "../shared/mediaItems";
import { itemsText } from "./mediaNames";

export { bytes, date as day, moment } from "./dates";

/** A sentence that the server keeps in English, with its values filled in. */
export function stored(sentence: string): string {
  const { text, values } = recognise(sentence) ?? { text: sentence };
  if (!values || typeof text !== "string") return t(sentence);
  const { reason } = values;
  return t(text, reason ? { reason: stored(String(reason)) } : values);
}

/** One request at a time, with its result in words. */
export function useTask() {
  const [busy, wait] = useState(false),
    [status, say] = useState(""),
    [error, fail] = useState("");
  /** What had the focus when the work began. */
  const from = useRef<Element | null>(null);
  const run = useCallback(async (task: () => Promise<string | void>) => {
    from.current = document.activeElement;
    wait(true);
    fail("");
    say("");
    try {
      say((await task()) || "");
      return true;
    } catch (e: any) {
      fail(t(e));
      return false;
    } finally {
      wait(false);
    }
  }, []);
  return { busy, status, error, run, from };
}
export type Task = ReturnType<typeof useTask>;

/**
 * The result of the last action. A control loses the focus while it is
 * disabled. It gets it back here, or the message does when the control is
 * gone, so that a keyboard doesn't start over at the top.
 */
export function Outcome({ task }: { task: Task }) {
  const message = useRef<HTMLParagraphElement>(null);
  const text = task.error || task.status,
    { busy, from } = task;
  useEffect(() => {
    if (busy || !from.current) return;
    for (const target of [from.current, message.current]) {
      const at = document.activeElement;
      // Safari takes the focus from a disabled control only when it draws
      // again, and a quick answer comes before that.
      if (at && at !== document.body && !at.matches(":disabled")) break;
      if (target instanceof HTMLElement && target.isConnected)
        target.focus({ preventScroll: true });
    }
    from.current = null;
  }, [text, busy, from]);
  if (!text) return null;
  return (
    <p
      ref={message}
      tabIndex={-1}
      className="outcome"
      role={task.error ? "alert" : "status"}
    >
      {text}
    </p>
  );
}

/** A checkbox with its explanation, which screen readers read after the name. */
export function Switch({
  title,
  note,
  checked,
  disabled,
  change,
  children,
}: {
  title: string;
  note: string;
  checked: boolean;
  disabled?: boolean;
  change: (checked: boolean) => void;
  /** Something to look at between the box and its name. */
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="switch">
      <input
        type="checkbox"
        id={id}
        aria-describedby={id + "note"}
        checked={checked}
        disabled={disabled}
        onChange={(e) => change(e.target.checked)}
      />
      {children}
      <div>
        <label htmlFor={id}>{title}</label>
        <small id={id + "note"}>{note}</small>
      </div>
    </div>
  );
}

/** What projects lack. Backups lack it as well. */
export function MissingFiles({ missing = [] }: { missing?: Missing[] }) {
  if (!missing.length) return;
  return (
    <div className="stack" role="alert">
      {missing.map(({ book, title, items, count }) => (
        <p key={book}>
          {t("Files are missing in “{title}”: {items}.", {
            title: title.trim() || t("Untitled project"),
            items: itemsText(items, count),
          })}
        </p>
      ))}
      <p>
        {t(
          "Backups are made without them. Open the project and add these files again, or remove them there.",
        )}
      </p>
    </div>
  );
}

/** Short facts next to their names. Those without a value are left out. */
export function Facts({ rows }: { rows: [string, string | undefined][] }) {
  return (
    <dl className="facts">
      {rows.map(
        ([name, value]) =>
          value !== undefined && (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

/** A secret that can be read only now. The focus goes there from the form. */
export function ShownOnce({
  title,
  text,
  value,
  copy,
  hide,
  close,
}: {
  title: string;
  text: string;
  value: string;
  /** Names of the two buttons. */
  copy: string;
  hide: string;
  close: () => void;
}) {
  const box = useRef<HTMLElement>(null);
  const task = useTask();
  useEffect(() => box.current?.focus(), [value]);
  return (
    <section ref={box} tabIndex={-1} className="stack" aria-label={title}>
      <p>{text}</p>
      <code className="secret">{value}</code>
      <div className="row">
        <button
          type="button"
          onClick={() =>
            void task.run(async () => {
              await navigator.clipboard.writeText(value).catch(() => {
                throw Error("Select the text and copy it yourself.");
              });
              return t("Copied.");
            })
          }
        >
          {copy}
        </button>
        <button type="button" onClick={close}>
          {hide}
        </button>
      </div>
      <Outcome task={task} />
    </section>
  );
}
