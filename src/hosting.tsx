// What the screens about the server and its connections share.
import "./hosting.css";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { itemsText, type MissingFiles as Missing } from "../shared/mediaItems";

const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"];
/** "3.4 MB", in the way of the reader's language. Limits count 1024 as well. */
export function bytes(size: number) {
  const step = size
    ? Math.min(units.length - 1, Math.floor(Math.log(size) / Math.log(1024)))
    : 0;
  const value = size / 1024 ** step;
  return new Intl.NumberFormat(undefined, {
    style: "unit",
    unit: units[step],
    unitDisplay: step ? "short" : "long",
    maximumFractionDigits: step && value < 100 ? 1 : 0,
  }).format(value);
}
export const day = (time: number) =>
  new Date(time).toLocaleDateString(undefined, { dateStyle: "medium" });
export const moment = (time: number) =>
  new Date(time).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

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
      fail(e.message);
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
      if (at && at !== document.body) break;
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
          {`Files are missing in “${title.trim() || "Untitled project"}”: ${itemsText(items, count)}.`}
        </p>
      ))}
      <p>
        Backups are made without them. Open the project and add these files
        again, or remove them there.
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
              return "Copied.";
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
