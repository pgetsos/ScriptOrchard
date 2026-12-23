import { offers, type Opening } from "./pages";
import { useState, useEffect, useRef } from "react";
import { ask } from "./ui";
import {
  BookOpen,
  PanelsTopLeft,
  Plus,
  LibraryBig,
  Menu,
  X,
  Download,
  Check,
  CloudOff,
} from "lucide-react";
import { book, today, useSaveStatus, type Studio } from "./store";
import { id } from "../shared/model";
import { characterCategory } from "../shared/categories";
import { isUnlocked } from "./offline";
import { useBackClose } from "./router";
import { t } from "./i18n";

type Prompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
let install: Prompt | undefined;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  install = event as Prompt;
  window.dispatchEvent(new Event("install-ready"));
});
const launch = new URLSearchParams(location.hash.slice(1));
export const incoming = launch.has("capture") ? launch.get("capture") : null;
if (incoming !== null)
  history.replaceState(null, "", location.pathname + location.search);

export function Install() {
  const [ready, set] = useState(!!install);
  const [installed, done] = useState(
    matchMedia("(display-mode: standalone)").matches,
  );
  const [help, toggle] = useState(false);
  useEffect(() => {
    const available = () => set(true),
      finish = () => {
        install = undefined;
        done(true);
      };
    window.addEventListener("install-ready", available);
    window.addEventListener("appinstalled", finish);
    return () => {
      window.removeEventListener("install-ready", available);
      window.removeEventListener("appinstalled", finish);
    };
  }, []);
  if (installed) return <small>{t("Running as an installed app")}</small>;
  return (
    <div className="install-guide">
      <button
        type="button"
        onClick={async () => {
          if (install) {
            const choice = install;
            install = undefined;
            set(false);
            await choice.prompt();
            if ((await choice.userChoice).outcome === "accepted") done(true);
            else toggle(true);
          } else toggle(!help);
        }}
      >
        <Download /> {t("Install Script Orchard")}
      </button>
      {(!window.isSecureContext || help) && (
        <p>
          {!window.isSecureContext
            ? t("Use HTTPS or localhost to install and enable offline writing.")
            : t(
                "On Android, open the browser menu and choose Install app or Add to Home screen. On iPhone or iPad, use Safari → Share → Add to Home Screen.",
              )}
        </p>
      )}
      {ready && <small>{t("Open directly from your home screen.")}</small>}
      <small>
        {t(
          "To work without a connection, enable Offline writing separately for this project.",
        )}
      </small>
    </div>
  );
}
// i18n
const kinds = ["Idea", "Character", "Dialogue"];
function Capture({
  s,
  close,
  initial,
}: {
  s: Studio;
  close: () => void;
  initial: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [body, change] = useState(initial),
    [title, name] = useState("");
  const [kind, pick] = useState("Idea");
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useBackClose(
    true,
    (stay) => void cancel().then((closed) => closed || stay()),
  );
  async function cancel() {
    if (
      !body.trim() ||
      (await ask({
        title: t("Discard this note?"),
        body: t("The text you captured will be lost."),
        confirm: t("Discard"),
        danger: true,
      }))
    ) {
      close();
      return true;
    }
    return false;
  }
  return (
    <dialog
      ref={ref}
      className="capture-note"
      aria-label={t("Quick capture")}
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <div className="bar">
        <h2>{t("Quick capture")}</h2>
        <button aria-label={t("Close capture")} onClick={cancel}>
          <X />
        </button>
      </div>
      <small>
        {t("Save to {place}", {
          place:
            s.p.title +
            " · " +
            (kind === "Character" ? t("Codex") : t("Snippets")),
        })}
      </small>
      <div className="flow">
        {kinds.map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => pick(k)}>
            {t(k)}
          </button>
        ))}
      </div>
      <label>
        {kind === "Character" ? t("Character name") : t("Title (optional)")}
        <input value={title} onChange={(e) => name(e.target.value)} />
      </label>
      <label>
        {kind === "Character" ? t("Description") : t("Note")}
        <textarea
          autoFocus
          value={body}
          rows={6}
          placeholder={t("Write it down…")}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      {s.user.role === "viewer" ? (
        <p>{t("This project is read only.")}</p>
      ) : (
        <button
          className="primary"
          disabled={!body.trim() || (kind === "Character" && !title.trim())}
          onClick={() => {
            const label =
              title.trim() || body.trim().split("\n")[0].slice(0, 55);
            s.update((p) => {
              if (kind === "Character")
                p.entries.push({
                  id: id(),
                  title: label,
                  body,
                  category: characterCategory(p),
                  tags: [],
                  aliases: [],
                  always: false,
                  manual: false,
                });
              else
                p.snippets.unshift({
                  id: id(),
                  // not translated: saved in the project
                  title: (kind === "Dialogue" ? "Dialogue · " : "") + label,
                  body,
                  date: today(),
                  pinned: false,
                });
            });
            close();
            void s.save().catch(() => {});
          }}
        >
          {t("Save to {place}", {
            place: kind === "Character" ? t("Codex") : t("Snippets"),
          })}
        </button>
      )}
    </dialog>
  );
}

export function Mobile({ s, compact }: { s: Studio; compact: boolean }) {
  const [capture, show] = useState<string | null>(incoming);
  const [more, menu] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const net = () => setOffline(!navigator.onLine);
    const viewport = window.visualViewport;
    let full = innerHeight,
      width = innerWidth;
    function resize() {
      const shell = document.querySelector<HTMLElement>(".shell");
      if (!shell) return;
      const typing = !!document.activeElement?.closest(".ProseMirror");
      if (!typing || width !== innerWidth)
        full = Math.max(innerHeight, viewport?.height || 0);
      width = innerWidth;
      shell.classList.toggle(
        "writing-now",
        typing &&
          innerWidth <= 940 &&
          full - (viewport?.height ?? innerHeight) > 100,
      );
      if (viewport && viewport.scale === 1 && innerWidth <= 940) {
        shell.style.height = viewport.height + "px";
        if (typing)
          requestAnimationFrame(() => {
            const selection = getSelection();
            if (!selection?.isCollapsed || !selection.rangeCount) return;
            const canvas = document.activeElement?.closest(".canvas");
            if (!canvas) return;
            const rect = selection.getRangeAt(0).getBoundingClientRect(),
              box = canvas.getBoundingClientRect();
            if (rect.height && rect.bottom > box.bottom - 18)
              canvas.scrollTop += rect.bottom - box.bottom + 28;
          });
      } else shell.style.removeProperty("height");
    }
    function later() {
      requestAnimationFrame(resize);
    }
    resize();
    window.addEventListener("offline", net);
    window.addEventListener("online", net);
    viewport?.addEventListener("resize", resize);
    document.addEventListener("focusin", later);
    document.addEventListener("focusout", later);
    return () => {
      window.removeEventListener("offline", net);
      window.removeEventListener("online", net);
      viewport?.removeEventListener("resize", resize);
      document.removeEventListener("focusin", later);
      document.removeEventListener("focusout", later);
    };
  }, []);
  useEffect(() => {
    if (more) ref.current?.showModal();
  }, [more]);
  const hide = () => menu(false);
  useBackClose(more, hide);
  const go = (where: string) => {
    hide();
    s.jump(where);
  };
  const action = (where: Opening) => {
    hide();
    s.open(where);
  };
  const status = useSaveStatus(s);
  const pending = status === "Saved offline";
  return (
    <>
      {offline && !pending && !s.error && (
        <div className="net-state">
          <CloudOff size={16} />{" "}
          {isUnlocked()
            ? t("Offline · encrypted drafts enabled")
            : t("Offline · changes are not backed up")}
        </div>
      )}
      {capture !== null && (
        <Capture initial={capture} s={s} close={() => show(null)} />
      )}
      {compact && !s.focus && !s.side && !s.ai && (
        <nav className="thumb-nav" aria-label={t("Quick navigation")}>
          <button
            aria-pressed={s.page === "Manuscript"}
            onClick={() => go("Manuscript")}
          >
            <BookOpen />
            {t("Write")}
          </button>
          <button aria-pressed={s.page === "Board"} onClick={() => go("Board")}>
            <PanelsTopLeft />
            {t("Board")}
          </button>
          {s.user.role !== "viewer" && (
            <button className="quick-add" onClick={() => show("")}>
              <Plus />
              {t("Capture")}
            </button>
          )}
          <button aria-pressed={s.page === "Codex"} onClick={() => go("Codex")}>
            <LibraryBig />
            Codex
          </button>
          <button onClick={() => menu(true)}>
            <Menu />
            {t("More", {}, "menu")}
          </button>
        </nav>
      )}
      {more && (
        <dialog
          className="mobile-menu"
          aria-label={t("Workspace menu")}
          ref={ref}
          onCancel={hide}
        >
          <div className="bar">
            <strong>{s.p.title}</strong>
            <button onClick={hide} aria-label={t("Close menu")}>
              <X />
            </button>
          </div>
          <small>
            {status === "Saved" ? <Check size={16} /> : null} {t(status)}
          </small>
          <div className="mobile-grid">
            <button onClick={() => action("Full manuscript")}>
              {t("Read manuscript")}
            </button>
            <button
              onClick={() => {
                go("Manuscript");
                s.setFocus(true);
              }}
            >
              {t("Focus mode")}
            </button>
            {[
              "Snippets",
              "World",
              "Review",
              ...(s.gameTools ? ["Game"] : []),
              "Workshop",
              "Chats",
            ]
              .filter((k) => offers(s, k))
              .map((k) => (
                <button key={k} onClick={() => go(k)}>
                  {t(k)}
                </button>
              ))}
            <button onClick={() => action("Projects")}>{t("Projects")}</button>
            <button onClick={() => action("Settings")}>{t("Settings")}</button>
          </div>
          <Install />
        </dialog>
      )}
    </>
  );
}

export function useTextSizes(s: Studio) {
  useEffect(() => {
    const root = document.querySelector(".shell");
    if (!root) return;
    const nameOf = (e: HTMLTextAreaElement) =>
      e.name || e.placeholder || e.getAttribute("aria-label") || "field";
    /**
     * Fields without a key of their own are told apart by their position
     * among fields of the same name. Counts them once for a batch of changes.
     */
    const positions = () => {
      let found: Map<Element, number> | undefined;
      return (e: HTMLTextAreaElement) => {
        if (!found) {
          found = new Map();
          const counts = new Map<string, number>();
          for (const area of root!.querySelectorAll("textarea")) {
            const n = counts.get(nameOf(area)) ?? 0;
            counts.set(nameOf(area), n + 1);
            found.set(area, n);
          }
        }
        return found.get(e) ?? -1;
      };
    };
    const key = (
      e: HTMLTextAreaElement,
      position: ReturnType<typeof positions>,
    ) => {
      const field = e.dataset.sizeKey || nameOf(e);
      const ordinal = e.dataset.sizeKey ? 0 : position(e);
      return [
        "text-height",
        book,
        s.modal || s.page,
        e.dataset.sizeKey ? "" : s.modal ? s.target : s.row.scene.id,
        field,
        ordinal,
      ].join(":");
    };
    type Position = ReturnType<typeof positions>;
    const restore = (e: HTMLTextAreaElement, position: Position) => {
      const k = key(e, position);
      const size = Number(localStorage.getItem(k));
      if (size >= 36 && size <= 5000) e.style.height = size + "px";
    };
    const remember = (e: HTMLElement, position: Position) => {
      if (e instanceof HTMLTextAreaElement) restore(e, position);
      if (e instanceof HTMLDetailsElement && e.dataset.remember)
        e.open =
          localStorage.getItem(book + ":" + e.dataset.remember) === "true";
    };
    const all = (from: Element, position: Position) =>
      from
        .querySelectorAll<HTMLElement>("textarea,details[data-remember]")
        .forEach((e) => remember(e, position));
    all(root, positions());
    const observer = new MutationObserver((records) => {
      const position = positions();
      for (const m of records) {
        if (
          m.attributeName === "open" &&
          m.target instanceof HTMLDetailsElement &&
          m.target.dataset.remember
        ) {
          localStorage.setItem(
            book + ":" + m.target.dataset.remember,
            String(m.target.open),
          );
        } else if (
          m.type === "attributes" &&
          m.target instanceof HTMLTextAreaElement
        ) {
          const e = m.target;
          if (e.isConnected && e.style.height.endsWith("px"))
            localStorage.setItem(
              key(e, position),
              String(parseFloat(e.style.height)),
            );
        } else
          m.addedNodes.forEach((n) => {
            if (n instanceof HTMLElement && n.isConnected) {
              remember(n, position);
              all(n, position);
            }
          });
      }
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "open"],
    });
    return () => observer.disconnect();
  }, [s.page, s.row.scene.id, s.modal, s.target]);
}
