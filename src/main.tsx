import { Mobile, useTextSizes, incoming } from "./Mobile";
import { Workshop } from "./Workshop";
import { Tabs } from "./Workspace";
import { Composer } from "./Composer";
import { createRoot } from "react-dom/client";
import {
  Component,
  lazy,
  Suspense,
  useRef,
  useState,
  useEffect,
  type ReactNode,
} from "react";
import {
  BookOpen,
  LibraryBig,
  MessagesSquare,
  GitFork,
  Eye,
  EyeOff,
  Check,
  Download,
  Sparkles,
  ChevronDown,
  Menu,
  X,
  PanelLeft,
  RotateCw,
  Search,
} from "lucide-react";
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/source-serif-4/wght.css";
import "@fontsource-variable/source-serif-4/wght-italic.css";
import "./styles.css";
import "./studio.css";
import "./next.css";
import "./ui.css";
import { Toasts, AskHost, ask } from "./ui";
import { Palette } from "./Palette";
import { api, download, useStudio, type Snapshot } from "./store";
import { Sidebar, Library } from "./Library";
import { Assistant } from "./Assistant";

import { needsSync, unlock } from "./offline";
const Writing = lazy(() =>
  import("./Writing").then((m) => ({ default: m.Writing })),
);
const GameStudio = lazy(() =>
  import("./Game").then((m) => ({ default: m.GameStudio })),
);
const World = lazy(() => import("./World").then((m) => ({ default: m.World })));
const Board = lazy(() =>
  import("./Planning").then((m) => ({ default: m.Board })),
);
const Desk = lazy(() =>
  import("./Planning").then((m) => ({ default: m.Desk })),
);
const Compare = lazy(() =>
  import("./Planning").then((m) => ({ default: m.Compare })),
);
const Dialogs = lazy(() =>
  import("./Dialogs").then((m) => ({ default: m.Dialogs })),
);
class WorkspaceRecovery extends Component<
  { children: ReactNode; project: Snapshot["project"] },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="login">
        <div className="connection-card" role="alert">
          <Brand />
          <h1>The workspace couldn’t open</h1>
          <p>
            Save a copy of the current project before reloading. Check your
            connection if the problem continues.
          </p>
          <button
            className="primary"
            onClick={() => download(this.props.project)}
          >
            Download project JSON
          </button>
          <button onClick={() => location.reload()}>Reload workspace</button>
        </div>
      </main>
    );
  }
}
function Loading() {
  return (
    <div role="status" className="loading-view">
      Opening workspace…
    </div>
  );
}
function Brand() {
  return (
    <strong className="brand">
      <img src="/writer.svg" alt="" />
      Script Orchard
    </strong>
  );
}
function Login({ done, children }: { done: () => void; children?: ReactNode }) {
  const [visible, reveal] = useState(false);
  const [error, setError] = useState(""),
    [busy, wait] = useState(false);
  return (
    <div className="login" role="main" aria-label="Sign in">
      <section className="story-intro" aria-label="Explore Script Orchard">
        <h2>
          From the first scene
          <br />
          to the <em>final draft.</em>
        </h2>
        <p>
          A private writing studio for novels, screenplays and interactive
          stories.
        </p>
        <ul>
          <li>
            <BookOpen />
            <div>
              <strong>Plan and write</strong>Arrange scene cards, then draft
              chapters side by side.
            </div>
          </li>
          <li>
            <LibraryBig />
            <div>
              <strong>Build your story bible</strong>Follow characters, maps and
              timelines across a series.
            </div>
          </li>
          <li>
            <MessagesSquare />
            <div>
              <strong>Revise together</strong>Compare drafts, discuss passages
              and review changes.
            </div>
          </li>
          <li>
            <GitFork />
            <div>
              <strong>Explore different endings</strong>Play through dialogue
              choices and test their consequences.
            </div>
          </li>
        </ul>
      </section>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          wait(true);
          setError("");
          const password = new FormData(e.currentTarget).get("password");
          try {
            await api("login", "POST", {
              password,
              code: new FormData(e.currentTarget).get("code"),
              name: new FormData(e.currentTarget).get("username"),
            });
            done();
          } catch (e: any) {
            setError(
              e.message === "Sign in to continue"
                ? "Check your username and password."
                : e.message,
            );
          } finally {
            wait(false);
          }
        }}
      >
        <h1>
          <Brand />
        </h1>
        <p className="login-intro">Sign in to your writing workspace</p>
        <label>
          Username
          <input
            name="username"
            autoComplete="username"
            placeholder="Leave blank for owner"
          />
        </label>
        <div className="login-secret">
          <label htmlFor="workspace-password">Workspace password</label>
          <div>
            <input
              id="workspace-password"
              name="password"
              autoFocus
              autoComplete="current-password"
              type={visible ? "text" : "password"}
              required
            />
            <button
              type="button"
              aria-label={visible ? "Hide password" : "Show password"}
              onClick={() => reveal((v) => !v)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
          </div>
        </div>
        <details open={error.includes("authenticator") || undefined}>
          <summary>Two-step sign-in</summary>
          <label>
            Authenticator or recovery code
            <input name="code" autoComplete="one-time-code" />
          </label>
        </details>
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <details className="login-help">
          <summary>First time signing in?</summary>
          <p>
            Workspace owners can leave the username blank and use the password
            set in <code>WRITER_PASSWORD</code>. For a local installation, find
            it in <code>.env</code>. Invited writers should use the credentials
            from their workspace owner.
          </p>
        </details>
        {children}
      </form>
    </div>
  );
}
function Workspace({ initial }: { initial: Snapshot }) {
  const s = useStudio(initial);
  useTextSizes(s);
  useEffect(() => {
    // Pre-cache offline screens only for writers who have opened a workspace.
    if ("serviceWorker" in navigator && import.meta.env.PROD)
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  useEffect(() => {
    const mq = matchMedia("(max-width: 940px)");
    const resize = () => {
      setCompact(mq.matches);
      s.toggleSide(!mq.matches);
    };
    mq.addEventListener("change", resize);
    return () => mq.removeEventListener("change", resize);
  }, [s.toggleSide]);
  const [compact, setCompact] = useState(innerWidth <= 940);
  const [unsent, notice] = useState(false);
  const [palette, showPalette] = useState(false);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        if (document.querySelector("dialog[open]:not(.palette):not([data-workspace-dialog])"))
          return;
        showPalette((open) => !open);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (window.isSecureContext)
      void needsSync()
        .then(notice)
        .catch(() => {});
  }, []);
  const { p, open, focus, side, ai } = s;
  const drawer = compact && side && !focus;
  useEffect(() => {
    if (!drawer) return;
    const opener = document.querySelector<HTMLElement>(
      '[title="Toggle sidebar"]',
    );
    document
      .querySelector<HTMLElement>('#navigation nav [aria-current="page"]')
      ?.focus();
    return () => {
      requestAnimationFrame(() => {
        if (
          !document.querySelector("dialog[open]") &&
          document.activeElement === document.body
        ) {
          (opener?.isConnected
            ? opener
            : document.getElementById("work-area")
          )?.focus({ preventScroll: true });
        }
      });
    };
  }, [drawer]);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !s.modal && !palette) {
        if (focus) s.setFocus(false);
        else if (ai) s.toggleAI(false);
        else if (innerWidth <= 940) s.toggleSide(false);
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [focus, ai, s.modal, palette]);
  return (
    <WorkspaceRecovery project={p}>
      <div className={"shell " + (focus ? "focused" : "")}>
        {!focus && (
          <button
            className="skip"
            onClick={() => document.getElementById("work-area")?.focus()}
          >
            Skip to workspace
          </button>
        )}
        {!focus && (
          <header>
            <Brand />
            <button className="project" onClick={() => open("Project")}>
              <span>{p.title || "Untitled project"}</span>
              <ChevronDown />
            </button>
            {s.user.role === "viewer" && <small>Read only</small>}
            {s.peers.length > 0 && (
              <button
                className="online-count"
                title={s.peers.join(", ")}
                aria-label={s.peers.length + " other writers online"}
                onClick={() => open("Projects")}
              >
                +{s.peers.length}
                <span> online</span>
              </button>
            )}
            <button
              className="sync"
              onClick={() => s.save().catch(() => {})}
              title="Save now"
              data-sync={s.status}
              aria-label={s.status}
              aria-live="polite"
            >
              {s.status === "Saved" ? <Check /> : <RotateCw />}
              <span>{s.status}</span>
            </button>
            <button
              className="jump"
              onClick={() => showPalette(true)}
              aria-keyshortcuts="Control+K"
              title="Search scenes, Codex, dialogue and actions (Ctrl+K)"
            >
              <Search aria-hidden="true" />
              <span>Search</span>
              <kbd aria-hidden="true">Ctrl K</kbd>
            </button>
            <button onClick={() => open("Export")} aria-label={s.page==="Game"?"Project export":"Export"} title="Project export">
              <Download />
              <span>{s.page==="Game"?"Project export":"Export"}</span>
            </button>
            <button
              className="primary"
              aria-label="Assistant"
              aria-expanded={ai}
              onClick={() => (ai ? s.toggleAI(false) : s.assistant())}
            >
              <Sparkles />
              <span>Assistant</span>
            </button>
          </header>
        )}
        {unsent && (
          <div className="warning">
            This browser has an unsynced encrypted draft.
            <button
              onClick={() => {
                s.open("Settings");
                notice(false);
              }}
            >
              Open offline settings
            </button>
            <button onClick={() => notice(false)}>Later</button>
          </div>
        )}
        {s.error && (
          <div
            className="warning"
            role="alert"
            data-waiting={s.error === "Waiting to sync"}
          >
            {s.conflict
              ? "Your draft and the server changed in the same place. Compare them before choosing which version to keep."
              : s.error === "Waiting to sync"
                ? "Encrypted on this device. Waiting to sync."
                : s.error}
            <button onClick={() => download(p)}>Download unsaved copy</button>
            {s.conflict ? (
              <>
                <Suspense fallback={<Loading />}>
                  <Compare before={s.conflict.project} after={s.p} />
                </Suspense>
                <button
                  onClick={async () => {
                    if (
                      await ask({
                        title: "Load the server version?",
                        body: "Your draft will be discarded. Download an unsaved copy first if you might need it.",
                        confirm: "Discard my draft",
                        danger: true,
                      })
                    )
                      s.resolve(false);
                  }}
                >
                  Use latest
                </button>
                <button
                  onClick={async () => {
                    if (
                      await ask({
                        title: "Keep your draft?",
                        body: "This replaces the entire server version with your draft. The server version stays in Revision history.",
                        confirm: "Replace server version",
                        danger: true,
                      })
                    )
                      s.resolve(true);
                  }}
                >
                  Keep my draft
                </button>
              </>
            ) : (
              <button onClick={() => s.save().catch(() => {})}>Retry</button>
            )}
          </div>
        )}
        <div className="workspace">
          {side && !focus && (
            <>
              <button
                className="shade"
                aria-label="Dismiss navigation"
                onClick={() => s.toggleSide(false)}
              />
              <Sidebar s={s} />
            </>
          )}
          <main
            inert={drawer}
            key={s.epoch}
            id="work-area"
            aria-label={s.page}
            tabIndex={-1}
          >
            <Tabs s={s} />
            <Suspense fallback={<Loading />}>
              {s.page === "Manuscript" ? (
                <Writing s={s} />
              ) : (
                <>
                  <div className="toolbar">
                    <button
                      title="Toggle sidebar"
                      aria-expanded={side}
                      aria-controls={side ? "navigation" : undefined}
                      onClick={() => s.toggleSide(!side)}
                    >
                      {side ? <PanelLeft /> : <Menu />}
                    </button>
                    <strong>{s.page}</strong>
                  </div>
                  {s.page === "World" ? (
                    <World s={s} />
                  ) : s.page === "Board" ? (
                    <Board s={s} />
                  ) : s.page === "Review" ? (
                    <Desk s={s} />
                  ) : s.page === "Game" ? (
                    <GameStudio s={s} />
                  ) : (
                    s.page !== "Workshop" && <Library s={s} />
                  )}
                </>
              )}
            </Suspense>
            <Workshop s={s} />
          </main>
          {!focus && <Assistant s={s} />}
        </div>
        <Mobile s={s} compact={compact} />
        {s.task && <Composer s={s} task={s.task} />}
        {palette && <Palette s={s} close={() => showPalette(false)} />}
        {!s.modal && <Toasts />}
        <AskHost />
        {s.modal && (
          <Suspense fallback={<Loading />}>
            <Dialogs key={s.modal + s.target} s={s} />
          </Suspense>
        )}
        {s.error === "Sign in to continue" && (
          <Login done={() => s.save().catch(() => {})}>
            Your session ended. Sign in to save changes.
          </Login>
        )}
      </div>
    </WorkspaceRecovery>
  );
}
function App() {
  const [initial, set] = useState<Snapshot>(),
    [error, fail] = useState("");
  function load() {
    fail("");
    api<Snapshot | null>("workspace")
      .then((data) => {
        if (data && "redirectBook" in data) {
          location.replace(
            "/?book=" +
              encodeURIComponent(String(data.redirectBook)) +
              (incoming === null
                ? ""
                : "#capture=" + encodeURIComponent(incoming)),
          );
          return;
        }
        if (data) set(data);
        else fail("Sign in to continue");
      })
      .catch((e) => fail(e.message));
  }
  useEffect(load, []);
  if (initial) return <Workspace initial={initial} />;
  const local = window.isSecureContext && <OfflineUnlock done={set} />;
  if (error === "Sign in to continue")
    return <Login done={load}>{local}</Login>;
  return (
    <main className="login">
      <div className="connection-card">
        <Brand />
        {error ? (
          <>
            <h1>Workspace unavailable</h1>
            <p role="alert">
              Check your connection or open an encrypted copy saved on this
              browser.
            </p>
            <button className="primary" onClick={load}>
              Try again
            </button>
            {local}
          </>
        ) : (
          <p role="status">Opening workspace…</p>
        )}
      </div>
    </main>
  );
}

function OfflineUnlock({ done }: { done: (value: Snapshot) => void }) {
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const field = useRef<HTMLInputElement>(null);
  async function open() {
    if (busy || !field.current) return;
    const phrase = field.current.value;
    if (!phrase) {
      fail("Enter your offline passphrase.");
      field.current.focus();
      return;
    }
    wait(true);
    fail("");
    try {
      done(await unlock(phrase));
    } catch {
      fail(
        "Unable to unlock this project. Check the passphrase and use the same browser and site where you enabled offline writing.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <details>
      <summary>Open an offline copy</summary>
      <label>
        Offline passphrase
        <input
          ref={field}
          type="password"
          autoComplete="off"
          placeholder="Offline passphrase"
          aria-label="Unlock offline passphrase"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void open();
            }
          }}
          onChange={() => fail("")}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={busy} onClick={open}>
        {busy ? "Unlocking…" : "Unlock offline"}
      </button>
    </details>
  );
}
// Use resize-on-keyboard where the browser exposes virtual keyboard control.
const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
if (viewport && "virtualKeyboard" in navigator)
  viewport.content += ", interactive-widget=resizes-content";

createRoot(document.getElementById("root")!).render(<App />);
