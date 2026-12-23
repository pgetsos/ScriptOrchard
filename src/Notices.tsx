import { useEffect, useRef, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { channel } from "./channel";
import { pressed, useShortcut } from "./desk";
import { onEscape } from "./ui";

type Notice = {
  id: number;
  message: string;
  tone?: "error";
  undo?: () => void;
  at: Date;
};
const shown = channel<Notice[]>([]);
/** The last ones, newest first, for whoever missed one. */
const recent = channel<Notice[]>([]);
const kept = 5;
const listing = channel(false);
/** Opens the list of recent notices. */
export const showNotices = () => listing.set(true);

// Seconds each notice has left. The clock stands still while someone points at
// a notice or has the focus in it, so nobody has to hurry to press Undo.
const left = new Map<number, number>();
const shortest = 10,
  step = 0.5;
let clock: ReturnType<typeof setInterval> | undefined,
  counter = 0;
function tick() {
  if (document.querySelector(".toasts:is(:hover, :focus-within)")) return;
  for (const [id, seconds] of left)
    if (seconds > step) left.set(id, seconds - step);
    else dismiss(id);
}
function dismiss(id: number) {
  left.delete(id);
  if (!left.size) {
    clearInterval(clock);
    clock = undefined;
  }
  shown.set(shown.get().filter((n) => n.id !== id));
}
/** Show a short notice. Pass undo to offer a one-click reversal. */
export function notify(
  message: string,
  options: { undo?: () => void; tone?: "error"; seconds?: number } = {},
) {
  const { undo, tone, seconds = shortest } = options;
  const notice = { id: ++counter, message, undo, tone, at: new Date() };
  shown.set([...shown.get().slice(-2), notice]);
  recent.set([notice, ...recent.get()].slice(0, kept));
  left.set(notice.id, Math.max(shortest, seconds));
  clock ??= setInterval(tick, step * 1000);
}
function takeBack(notice: Notice) {
  dismiss(notice.id);
  // It works once.
  recent.set(
    recent
      .get()
      .map((n) => (n.id === notice.id ? { ...n, undo: undefined } : n)),
  );
  notice.undo?.();
}

const focusOn = (el: Element | null | undefined) =>
  el instanceof HTMLElement &&
  el.isConnected &&
  el.focus({ preventScroll: true });

export function Toasts() {
  const list = useSyncExternalStore(shown.subscribe, shown.get);
  const open = useSyncExternalStore(listing.subscribe, listing.get);
  const { label, aria } = useShortcut("notices");
  const ref = useRef<HTMLDivElement>(null);
  // Where the focus was before it came here.
  const from = useRef<Element | null>(null);
  useEffect(() => {
    // The host mounts inside any workspace dialog so Undo is not inert.
    const el = ref.current;
    if (!el || !("showPopover" in el)) return;
    // Closing a popover takes the focus out of it.
    if (list.length && el.contains(document.activeElement)) return;
    try {
      if (el.matches(":popover-open")) el.hidePopover();
      if (list.length) el.showPopover();
    } catch {}
  }, [list]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (!pressed(e, "notices")) return;
      e.preventDefault();
      if (!document.querySelector("dialog[open]:not([data-workspace-dialog])"))
        showNotices();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  function use(act: () => void) {
    const box = ref.current;
    const here = box?.contains(document.activeElement);
    act();
    if (here)
      requestAnimationFrame(() =>
        focusOn(box?.querySelector("button") ?? from.current),
      );
  }
  const last = list.at(-1);
  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">
        {last?.message}
        {last?.undo && label && " Press " + label + " to reach Undo."}
      </div>
      <div
        ref={ref}
        popover="manual"
        className="toasts"
        onFocus={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget))
            from.current = e.relatedTarget;
        }}
      >
        {list.map((n) => (
          <div key={n.id} className="toast" data-tone={n.tone}>
            <span>{n.message}</span>
            {n.undo && (
              <button
                className="toast-undo"
                aria-keyshortcuts={n === last ? aria : undefined}
                onClick={() => use(() => takeBack(n))}
              >
                Undo
              </button>
            )}
            <button
              aria-label="Dismiss notice"
              className="icon"
              onClick={() => use(() => dismiss(n.id))}
            >
              <X />
            </button>
          </div>
        ))}
      </div>
      {open && <Recent />}
    </>
  );
}

function Recent() {
  const list = useSyncExternalStore(recent.subscribe, recent.get);
  const ref = useRef<HTMLDialogElement>(null);
  const close = () => listing.set(false);
  useEffect(() => {
    const dialog = ref.current!,
      trigger = document.activeElement;
    dialog.showModal();
    focusOn(dialog.querySelector("button"));
    return () => {
      dialog.close();
      focusOn(trigger);
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="ask recent-notices"
      aria-label="Recent messages"
      onKeyDown={onEscape(close)}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <h2>Recent messages</h2>
      {list.length ? (
        <ul>
          {list.map((n) => (
            <li key={n.id} data-tone={n.tone}>
              <span>{n.message}</span>
              <time dateTime={n.at.toISOString()}>
                {n.at.toLocaleTimeString(undefined, { timeStyle: "short" })}
              </time>
              {n.undo && (
                <button
                  className="toast-undo"
                  aria-label={"Undo: " + n.message}
                  onClick={() => {
                    close();
                    takeBack(n);
                  }}
                >
                  Undo
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>Nothing yet. The last {kept} messages stay here with their Undo.</p>
      )}
      <div className="buttons">
        <div className="grow" />
        <button className="secondary" onClick={close}>
          Close
        </button>
      </div>
    </dialog>
  );
}
