import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { ChevronDown, Ellipsis, Upload, X } from "lucide-react";
import type { Position, Scene } from "../server/model";

/** The one place that decides how a scene is named in lists and pickers. */
export const sceneTitle = (scene: Pick<Scene, "title">) =>
  scene.title.trim() || "Untitled scene";
export const sceneNumber = (r: Pick<Position, "n" | "si">) =>
  r.n + "." + (r.si + 1);
export const sceneLabel = (r: Pick<Position, "n" | "si" | "scene">) =>
  sceneNumber(r) + " " + sceneTitle(r.scene);

/** A value outside React state. Only components that subscribe re-render. */
export function channel<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      if (Object.is(next, value)) return;
      value = next;
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

type Toast = {
  id: number;
  message: string;
  tone?: "error";
  undo?: () => void;
};
const toasts = channel<Toast[]>([]);
let counter = 0;
/** Show a short notice. Pass undo to offer a one-click reversal. */
export function notify(
  message: string,
  options: { undo?: () => void; tone?: "error"; seconds?: number } = {},
) {
  const toast = { id: ++counter, message, ...options };
  toasts.set([...toasts.get().slice(-2), toast]);
  const ms = (options.seconds ?? (options.undo ? 9 : 6)) * 1000;
  setTimeout(() => dismiss(toast.id), ms);
}
function dismiss(id: number) {
  toasts.set(toasts.get().filter((t) => t.id !== id));
}
export function Toasts() {
  const list = useSyncExternalStore(toasts.subscribe, toasts.get);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The host mounts inside any workspace dialog so Undo is not inert.
    const el = ref.current;
    if (!el || !("showPopover" in el)) return;
    try {
      if (el.matches(":popover-open")) el.hidePopover();
      if (list.length) el.showPopover();
    } catch {}
  }, [list]);
  return (
    <>
      <div className="sr-only" role="status" aria-live="polite">
        {list.at(-1)?.message}
      </div>
      <div ref={ref} popover="manual" className="toasts">
        {list.map((t) => (
          <div key={t.id} className="toast" data-tone={t.tone}>
            <span>{t.message}</span>
            {t.undo && (
              <button
                className="toast-undo"
                onClick={() => {
                  t.undo!();
                  dismiss(t.id);
                }}
              >
                Undo
              </button>
            )}
            <button
              aria-label="Dismiss notice"
              className="icon"
              onClick={() => dismiss(t.id)}
            >
              <X />
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

type Question = {
  title: string;
  body?: string;
  confirm?: string;
  cancel?: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
};
const questions = channel<Question | null>(null);
export function leaveDraft(
  dirty: { current: boolean },
  leave: () => void,
  stay?: () => void,
) {
  if (!dirty.current) return leave();
  void ask({
    title: "Discard this draft?",
    body: "It hasn’t been created yet, so leaving loses what you typed.",
    confirm: "Discard",
    cancel: "Keep editing",
    danger: true,
  }).then((discard) => {
    if (!discard) return stay?.();
    dirty.current = false;
    leave();
  });
}
/** In-app replacement for window.confirm. Resolves true when confirmed. */
export function ask(options: Omit<Question, "resolve">): Promise<boolean> {
  questions.get()?.resolve(false);
  return new Promise((resolve) => questions.set({ ...options, resolve }));
}
/**
 * Handles Escape in a dialog that may stay open. Browsers close a dialog, and
 * the one behind it, without a cancel event when Escape is pressed twice.
 */
export const onEscape =
  (leave: () => void) => (e: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing)
      return;
    e.preventDefault();
    leave();
  };
export function AskHost() {
  const q = useSyncExternalStore(questions.subscribe, questions.get);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!q || !dialog) return;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, [q]);
  if (!q) return null;
  const answer = (ok: boolean) => {
    if (questions.get() === q) questions.set(null);
    q.resolve(ok);
  };
  return (
    <dialog
      ref={ref}
      className="ask"
      aria-label={q.title}
      onKeyDown={onEscape(() => answer(false))}
      onCancel={(e) => {
        e.preventDefault();
        answer(false);
      }}
      onClose={(e) => {
        if (!e.currentTarget.open) answer(false);
      }}
    >
      <h2>{q.title}</h2>
      {q.body && <p>{q.body}</p>}
      <div className="buttons">
        <div className="grow" />
        <button className="secondary" onClick={() => answer(false)}>
          {q.cancel || "Cancel"}
        </button>
        <button
          autoFocus
          className={q.danger ? "danger-fill" : "primary"}
          onClick={() => answer(true)}
        >
          {q.confirm || "Confirm"}
        </button>
      </div>
    </dialog>
  );
}

/** A file input that looks like the rest of the buttons. */
export function FilePicker({
  label,
  accept,
  disabled,
  onFile,
}: {
  label: string;
  accept: string;
  disabled?: boolean;
  onFile: (file: File) => void;
}) {
  const [name, setName] = useState("");
  return (
    <label className="file-picker" data-disabled={disabled || undefined}>
      <span className="secondary">
        <Upload aria-hidden="true" />
        {label}
      </span>
      {name && <small>{name}</small>}
      <input
        type="file"
        accept={accept}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          setName(file.name);
          onFile(file);
          e.target.value = "";
        }}
      />
    </label>
  );
}

/**
 * A menu of secondary or destructive actions. `text` replaces the dots on the
 * button. Items are children with role="menuitem", which call close() first.
 */
export function Menu({
  label,
  text,
  className = "",
  children,
}: {
  label: string;
  text?: string;
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null),
    list = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    const menu = list.current,
      opener = button.current;
    if (!open || !menu || !opener) return;
    // The top layer keeps the menu whole inside scrolling toolbars and dialogs.
    menu.showPopover?.();
    function place() {
      const at = opener!.getBoundingClientRect(),
        { width, height } = menu!.getBoundingClientRect();
      const below = at.bottom + 4,
        above = at.top - height - 4;
      const top =
        below + height <= innerHeight - 8 || above < 8 ? below : above;
      const fit = (v: number, size: number, room: number) =>
        Math.max(8, Math.min(v, room - size - 8)) + "px";
      menu!.style.top = fit(top, height, innerHeight);
      menu!.style.left = fit(at.right - width, width, innerWidth);
    }
    place();
    menu
      .querySelector<HTMLElement>('[role="menuitem"]:enabled')
      ?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menu.contains(target) && !opener.contains(target)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    const scroll = (e: Event) => {
      if (e.target !== menu) place();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key, true);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);
  return (
    <div className={"menu " + className}>
      <button
        ref={button}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {text ? (
          <>
            {text} <ChevronDown />
          </>
        ) : (
          <Ellipsis />
        )}
      </button>
      {open && (
        <div
          ref={list}
          role="menu"
          aria-label={label}
          popover="manual"
          tabIndex={-1}
          onKeyDown={(e) => {
            // Tab leaves the menu from its button.
            if (e.key === "Tab") return close();
            const items = [
              ...e.currentTarget.querySelectorAll<HTMLElement>(
                '[role="menuitem"]:enabled',
              ),
            ];
            const i = items.indexOf(document.activeElement as HTMLElement);
            let next: HTMLElement | undefined;
            if (e.key === "ArrowDown") next = items[(i + 1) % items.length];
            else if (e.key === "ArrowUp") next = items.at(Math.max(i, 0) - 1);
            else if (e.key === "Home") next = items[0];
            else if (e.key === "End") next = items.at(-1);
            else if (
              /^\S$/u.test(e.key) &&
              !e.ctrlKey &&
              !e.metaKey &&
              !e.altKey
            )
              next = [...items.slice(i + 1), ...items.slice(0, i + 1)].find(
                (x) =>
                  x
                    .textContent!.trim()
                    .toLowerCase()
                    .startsWith(e.key.toLowerCase()),
              );
            else return;
            e.preventDefault();
            next?.focus();
          }}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}
