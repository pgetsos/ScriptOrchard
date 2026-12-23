import { sceneText } from "../shared/text";
import { presets, type Preset } from "../shared/presets";
import { untouched } from "../shared/model";
import { Clapperboard } from "lucide-react";
import { Recovery, useDesktopMenu, type Draft } from "./Desktop";
import { book } from "./store";
import { saveAndLeave } from "./leaving";
import { Mobile, useTextSizes, incoming } from "./Mobile";
import { AutoTeam } from "./AutoTeam";
import { composing } from "./keys";
import { Workshop } from "./Workshop";
import { SidebarToggle, Tabs } from "./Workspace";
import { pressed, useShortcut } from "./desk";
import { Composer } from "./Composer";
import { createRoot } from "react-dom/client";
import {
  Component,
  lazy,
  Suspense,
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  type ReactNode,
  useEffectEvent,
} from "react";
import {
  BookOpen,
  Gamepad2,
  ChevronRight,
  LibraryBig,
  MessagesSquare,
  GitFork,
  Eye,
  EyeOff,
  Check,
  Download,
  Sparkles,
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
import "./pages.css";
import { DecisionBar } from "./Conflict";
import { Toasts, AskHost, ask, notify } from "./ui";
import { Palette } from "./Palette";
import {
  api,
  download,
  Live,
  useSaveStatus,
  useWorkspace,
  saveTools,
  type Snapshot,
  type Studio,
} from "./store";
import { readRoute, useRouter } from "./router";
import { format, parse, projectAddress } from "./route";
import { Sidebar, Library } from "./Library";
import { Assistant } from "./Assistant";

import { findLockedCopy, lockedCopy, unlock } from "./offline";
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
const PasskeySignIn = lazy(() => import("./PasskeySignIn"));
const SettingsPage = lazy(() =>
  import("./Settings").then((m) => ({ default: m.SettingsPage })),
);
const ProjectsPage = lazy(() =>
  import("./Planning").then((m) => ({ default: m.ProjectsPage })),
);
class WorkspaceRecovery extends Component<
  { children: ReactNode; project: { current: Snapshot["project"] } },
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
            onClick={() =>
              download(this.props.project.current).catch((e) =>
                window.alert(e.message),
              )
            }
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
        {!window.orchard && (
          <Suspense>
            <PasskeySignIn second={error.includes("passkey")} done={done} />
          </Suspense>
        )}
        <details className="login-help">
          <summary>First time signing in?</summary>
          <p>
            Workspace owners can leave the username blank and use the password
            set in <code>WRITER_PASSWORD</code>. For a local installation, find
            it in <code>.env</code>. Invited writers should use the credentials
            from their workspace owner.
          </p>
          <p>
            If you own the workspace and forgot a password you chose later in
            Settings, set a new <code>WRITER_PASSWORD</code> on the server and
            restart it.
          </p>
        </details>
        {children}
      </form>
    </div>
  );
}
function Workspace({ initial }: { initial: Snapshot }) {
  const s = useWorkspace(initial, readRoute());
  const hosts = s.user.role === "owner" && !window.orchard;
  useEffect(() => {
    if (!hosts) return;
    // Later, so that it never competes with opening the workspace.
    const timer = setTimeout(
      () =>
        void import("./remind").then(({ remind }) => remind()).catch(() => {}),
      15000,
    );
    return () => clearTimeout(timer);
  }, [hosts]);
  useDesktopMenu(s);
  useRouter(s);
  useTextSizes(s);
  useEffect(() => {
    // Pre-cache offline screens only for writers who have opened a workspace.
    if (
      !window.orchard &&
      !window.orchardTemporarySession &&
      "serviceWorker" in navigator &&
      import.meta.env.PROD
    )
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  const { p, open, focus, setFocus, side, toggleSide, ai, toggleAI } = s;
  useEffect(() => {
    const mq = matchMedia("(max-width: 940px)");
    const resize = () => {
      setCompact(mq.matches);
      toggleSide(!mq.matches);
    };
    mq.addEventListener("change", resize);
    return () => mq.removeEventListener("change", resize);
  }, [toggleSide]);
  const [compact, setCompact] = useState(innerWidth <= 940);
  const [palette, showPalette] = useState(false);
  const searchKeys = useShortcut("palette");
  // The keyboard shortcut must be ready on the first frame showing Search.
  useLayoutEffect(() => {
    function key(e: KeyboardEvent) {
      if (pressed(e, "palette")) {
        e.preventDefault();
        if (
          document.querySelector(
            "dialog[open]:not(.palette):not([data-workspace-dialog])",
          )
        )
          return;
        showPalette((open) => !open);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const drawer = compact && side && !focus;
  useEffect(() => {
    if (!drawer) return;
    const opener = document.querySelector<HTMLElement>(
      '[title="Toggle sidebar"]',
    );
    // Focus the current page, which may be Settings in the sidebar footer.
    const sidebar = document.getElementById("navigation");
    (
      sidebar?.querySelector<HTMLElement>('[aria-current="page"]') ??
      sidebar?.querySelector<HTMLElement>("nav button")
    )?.focus();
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
      // Escape in any open dialog belongs to that dialog. The text editor
      // cancels the browser's own action on every Escape, handled or not.
      const free =
        !e.defaultPrevented ||
        (e.target instanceof Element && !!e.target.closest(".ProseMirror"));
      if (
        e.key === "Escape" &&
        !composing(e) &&
        free &&
        !document.querySelector("dialog[open]")
      ) {
        if (focus) setFocus(false);
        else if (ai) toggleAI(false);
        else if (innerWidth <= 940) toggleSide(false);
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [focus, ai, setFocus, toggleAI, toggleSide]);
  return (
    <WorkspaceRecovery project={s.latest}>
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
            {/* A new workspace has no project of the writer's own yet. */}
            {!(
              (s.page === "Projects" || s.page === "Settings") &&
              untouched(book, p)
            ) && (
              <button
                className="project"
                title={"Edit " + (p.title || "project")}
                aria-haspopup="dialog"
                onClick={() => open("Project")}
              >
                <span>{p.title || "Untitled project"}</span>
              </button>
            )}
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
            <SaveButton s={s} />
            <button
              className="jump"
              onClick={() => showPalette(true)}
              aria-keyshortcuts={searchKeys.aria}
              title={
                (s.gameTools
                  ? "Search scenes, Codex, dialogue and actions"
                  : "Search scenes, Codex and actions") + searchKeys.hint
              }
            >
              <Search aria-hidden="true" />
              <span>Search</span>
              {searchKeys.keys && (
                <kbd aria-hidden="true">{searchKeys.keys}</kbd>
              )}
            </button>
            <button
              className="header-action"
              data-action="export"
              onClick={() => open("Export")}
              aria-label={s.page === "Game" ? "Project export" : "Export"}
              title="Project export"
            >
              <Download aria-hidden="true" />
              {s.page === "Game" ? (
                <span>
                  <span className="full-label">Project export</span>
                  <span className="short-label">Export</span>
                </span>
              ) : (
                <span>Export</span>
              )}
            </button>
            {s.user.role !== "viewer" && (
              <button
                className="primary header-action"
                aria-label="Assistant"
                aria-expanded={ai}
                onClick={() => (ai ? s.toggleAI(false) : s.assistant())}
              >
                <Sparkles />
                <span>Assistant</span>
              </button>
            )}
          </header>
        )}
        <SaveAnnouncer s={s} />
        {window.isSecureContext && <OfflineNotice s={s} />}
        {s.error && (
          <div
            className="warning"
            role="alert"
            data-waiting={s.error === "Waiting to sync"}
          >
            {s.conflict?.restored
              ? "The server was restored to an earlier version than this tab shows. Compare them before choosing which version to keep."
              : s.conflict
                ? "Your draft and the server’s version don’t fit together. Compare them before choosing which version to keep."
                : s.error === "Waiting to sync"
                  ? "Encrypted on this device. Waiting to sync."
                  : s.error}
            <button
              onClick={() => {
                s.flushEdits();
                void download(s.latest.current).catch((e) =>
                  notify(e.message, { tone: "error" }),
                );
              }}
            >
              Download unsaved copy
            </button>
            {s.conflict ? (
              <>
                <Suspense fallback={<Loading />}>
                  <Live s={s}>
                    {(live) => (
                      <Compare
                        gameTools={s.gameTools}
                        before={s.conflict!.project}
                        after={live.p}
                      />
                    )}
                  </Live>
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
        <DecisionBar />
        <div className="workspace">
          {side && !focus && (
            <>
              <button
                className="shade"
                aria-label="Dismiss navigation"
                onClick={() => s.toggleSide(false)}
              />
              <Sidebar s={s} drawer={drawer} />
            </>
          )}
          <main
            inert={drawer}
            key={s.epoch}
            id="work-area"
            aria-label={s.page}
            tabIndex={-1}
          >
            <Tabs s={s} showPalette={showPalette} />
            <Live s={s}>
              {(s) => (
                <>
                  {s.page === "Manuscript" && <SampleOffer s={s} />}
                  <Suspense fallback={<Loading />}>
                    <Page s={s} />
                  </Suspense>
                  {s.page === "Workshop" && <Workshop s={s} />}
                  <AutoTeam s={s} />
                </>
              )}
            </Live>
          </main>
          {/* Conversations belong to the people who write. */}
          {s.user.role !== "viewer" && (
            <Live s={s}>{(s) => <Assistant s={s} />}</Live>
          )}
        </div>
        <Mobile s={s} compact={compact} />
        {s.task && (
          <Live s={s}>{(s) => <Composer s={s} task={s.task!} />}</Live>
        )}
        {palette && (
          <Live s={s}>
            {(s) => <Palette s={s} close={() => showPalette(false)} />}
          </Live>
        )}
        {!s.modal && <Toasts />}
        <AskHost />
        {s.modal && (
          <Suspense fallback={<Loading />}>
            <Live key={s.modal + s.target} s={s}>
              {(s) => <Dialogs s={s} />}
            </Live>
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
function Page({ s }: { s: Studio }) {
  if (s.page === "Manuscript") return <Writing s={s} />;
  return (
    <>
      <div className="toolbar">
        <SidebarToggle s={s} />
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
      ) : s.page === "Settings" ? (
        <SettingsPage s={s} />
      ) : s.page === "Projects" ? (
        <ProjectsPage s={s} />
      ) : (
        s.page !== "Workshop" && <Library s={s} />
      )}
    </>
  );
}
function SaveButton({ s }: { s: Studio }) {
  const status = useSaveStatus(s);
  return (
    <button
      className="sync"
      onClick={s.saveNow}
      title="Save now"
      data-sync={status}
      aria-label={status}
    >
      {status === "Saved" ? <Check /> : <RotateCw />}
      <span>{status}</span>
    </button>
  );
}
/**
 * Reads out that everything is saved after someone asks to save, or once a
 * problem is over. The status itself changes at every typing pause, so it is
 * not a live region. Problems have their own alert.
 */
function SaveAnnouncer({ s }: { s: Studio }) {
  const status = useSaveStatus(s);
  const { requests } = s.store;
  const asked = useSyncExternalStore(requests.subscribe, requests.get);
  const [count, announce] = useState(0);
  const waiting = useRef(false),
    answered = useRef(asked);
  useEffect(() => {
    if (asked !== answered.current) waiting.current = true;
    answered.current = asked;
    if (status === "Unsaved" || status === "Saved offline")
      waiting.current = true;
    if (status !== "Saved" || !waiting.current) return;
    waiting.current = false;
    announce((n) => n + 1);
  }, [status, asked]);
  return (
    <div className="sr-only" role="status">
      {count > 0 && <span key={count}>All changes saved</span>}
    </div>
  );
}
/**
 * The key of the encrypted copy is never stored, so each reload needs the
 * passphrase before the copy is kept up to date again.
 */
function OfflineNotice({ s }: { s: Studio }) {
  const copy = useSyncExternalStore(lockedCopy.subscribe, lockedCopy.get);
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  useEffect(() => void findLockedCopy().catch(() => {}), []);
  if (!copy) return null;
  return (
    <form
      className="warning offline-notice"
      aria-label="Offline copy"
      data-waiting={copy === "paused"}
      onSubmit={async (e) => {
        e.preventDefault();
        const phrase = String(new FormData(e.currentTarget).get("phrase"));
        wait(true);
        fail("");
        try {
          await s.reopenOffline(phrase);
          notify("Offline copy unlocked. New changes are saved to it.");
        } catch (e: any) {
          fail(e.message);
        } finally {
          wait(false);
        }
      }}
    >
      <span>
        {copy === "unsynced"
          ? "This browser has offline changes that aren’t synced yet."
          : "Offline saving is paused in this tab."}{" "}
        Enter your offline passphrase to{" "}
        {copy === "unsynced" ? "sync them." : "turn it back on."}
      </span>
      <input
        name="phrase"
        type="password"
        required
        autoComplete="off"
        placeholder="Offline passphrase"
        aria-label="Passphrase to unlock the offline copy"
        aria-describedby={error ? "offline-notice-error" : undefined}
      />
      <button disabled={busy}>{busy ? "Unlocking…" : "Unlock"}</button>
      <button
        type="button"
        onClick={() => {
          lockedCopy.set("");
          s.open("Settings", "Project");
          s.setView("Settings:focus", "offline");
        }}
      >
        Offline settings
      </button>
      <button type="button" onClick={() => lockedCopy.set("")}>
        Not now
      </button>
      {error && (
        <span role="alert" id="offline-notice-error">
          {error}
        </span>
      )}
    </form>
  );
}
// On a fresh workspace, offer the sample project once.
function SampleOffer({ s }: { s: Studio }) {
  const [offer, setOffer] = useState(false);
  const [busy, wait] = useState(false);
  const { p, rows } = s;
  const pristine =
    s.user.role === "owner" &&
    p.title === "Untitled project" &&
    !p.entries.length &&
    rows.length === 1 &&
    !sceneText(rows[0].scene).trim();
  const look = useEffectEvent(() => {
    if (!pristine || localStorage.getItem("sample-offer")) return;
    api<unknown[]>("projects")
      .then((list) => setOffer(list.length === 1))
      .catch(() => {});
  });
  useEffect(() => look(), []);
  // Retire the offer at the first keystroke. Waiting for the text to be
  // saved would remove it during a later click, moving the page under the
  // pointer so the click lands somewhere else.
  const started = useSaveStatus(s) === "Editing…";
  useEffect(() => {
    if (!offer || !started) return;
    localStorage.setItem("sample-offer", "started");
    setOffer(false);
  }, [offer, started]);
  if (!offer || !pristine) return null;
  const dismiss = () => {
    localStorage.setItem("sample-offer", "dismissed");
    setOffer(false);
  };
  return (
    <section className="sample-offer" aria-label="Sample project">
      <p>
        <strong>New here?</strong> Open <em>The Lantern Tide</em>, a short
        sample with linked Codex entries
        {s.gameTools && " and a branching conversation"}. It is created as a
        separate project, so this one stays empty.
      </p>
      <button
        className="primary"
        disabled={busy}
        onClick={async () => {
          wait(true);
          try {
            await saveAndLeave(s);
            const { id } = await api("projects", "POST", { sample: true });
            localStorage.setItem("sample-offer", "opened");
            location.assign(projectAddress(id));
          } catch (e: any) {
            notify(e.message, { tone: "error" });
            wait(false);
          }
        }}
      >
        Open sample project
      </button>
      <button onClick={dismiss}>Not now</button>
    </section>
  );
}
function WritingChoice({ choose }: { choose: (preset: Preset) => void }) {
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function select(value: Preset) {
    if (busy) return;
    wait(true);
    try {
      await saveTools(value);
      choose(value);
    } catch {
      fail("Could not save your choice. Check your connection and try again.");
      wait(false);
    }
  }
  return (
    <main className="login tool-choice">
      <section aria-labelledby="writing-choice">
        <Brand />
        <h1 id="writing-choice">What do you write?</h1>
        <p>
          Choose the tools you want to see. You can change this anytime in{" "}
          <strong>Settings → Appearance</strong>.
        </p>
        <div className="tool-options">
          {(Object.keys(presets) as Preset[]).map((choice) => {
            const { name: title, description: detail } = presets[choice];
            const Icon = {
              writing: BookOpen,
              screen: Clapperboard,
              all: Gamepad2,
            }[choice];
            return (
              <button
                key={title}
                data-choice={choice}
                disabled={busy}
                onClick={() => select(choice)}
              >
                <Icon aria-hidden="true" />
                <span>
                  <strong>{title}</strong>
                  {detail}
                </span>
                <ChevronRight aria-hidden="true" />
              </button>
            );
          })}
        </div>
        {error && <p role="alert">{error}</p>}
        <small>
          This choice applies to your account across all projects. Your work and
          other writers’ settings stay unchanged.
        </small>
      </section>
    </main>
  );
}
function App() {
  const [recovery, recover] = useState<{ draft: Draft; snapshot: Snapshot }>();
  const [initial, set] = useState<Snapshot>(),
    [error, fail] = useState("");
  function load() {
    fail("");
    api<Snapshot | null>("workspace")
      .then(async (data) => {
        if (data && "redirectBook" in data) {
          // Keep the destination of a deep link, without the other
          // project's scene or entry.
          const id = String(data.redirectBook),
            route = parse(location.hash);
          const target =
            "/?book=" +
            encodeURIComponent(id) +
            (incoming !== null
              ? "#capture=" + encodeURIComponent(incoming)
              : route
                ? format({ ...route, book: id, item: undefined })
                : "");
          // A change to the hash alone would not reopen the workspace.
          if (target.split("#")[0] === location.pathname + location.search) {
            history.replaceState(null, "", target);
            location.reload();
          } else location.replace(target);
          return;
        }
        if (data) {
          const draft = await window.orchard?.journal(book);
          if (draft) {
            if (
              JSON.stringify(data.project) !== JSON.stringify(draft.project)
            ) {
              recover({ draft, snapshot: data });
              return;
            }
            await window.orchard!.journal(book, { id: draft.id, clear: true });
          }
          set(data);
        } else fail("Sign in to continue");
      })
      .catch((e) => fail(e.message));
  }
  useEffect(load, []);
  if (initial?.gameTools === null)
    return (
      <WritingChoice
        choose={(preset) =>
          set({ ...initial, preset, gameTools: preset === "all" })
        }
      />
    );
  if (initial) return <Workspace initial={initial} />;
  if (recovery) return <Recovery {...recovery} done={set} />;
  if (window.orchard && error)
    return (
      <main className="login">
        <div className="connection-card">
          <Brand />
          <h1>Local workspace unavailable</h1>
          <p role="alert">
            Reopen Script Orchard to reconnect. If the problem continues, check
            your free disk space and backup folder.
          </p>
          <button onClick={load}>Try again</button>
        </div>
      </main>
    );
  const local = !window.orchardTemporarySession && window.isSecureContext && (
    <OfflineUnlock done={set} />
  );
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
const viewport = document.querySelector<HTMLMetaElement>(
  'meta[name="viewport"]',
);
if (viewport && "virtualKeyboard" in navigator)
  viewport.content += ", interactive-widget=resizes-content";

// After an upgrade, a tab opened earlier asks for screens from the previous
// build, which no longer exist. Reload once to pick up the new version instead
// of showing an error. The page asks first if anything is unsaved.
// Leaving also breaks off a screen that is still loading. Reloading then would
// bring the page back, so first see whether it goes.
let leaving = 0;
window.addEventListener("beforeunload", () => {
  leaving = Date.now();
});
window.addEventListener("vite:preloadError", (event) => {
  const last = Number(sessionStorage.getItem("reloaded-for-update")) || 0;
  if (Date.now() - last < 60000) return;
  event.preventDefault();
  const reload = () => {
    sessionStorage.setItem("reloaded-for-update", String(Date.now()));
    location.reload();
  };
  if (Date.now() - leaving < 5000) setTimeout(reload, 5000);
  else reload();
});
createRoot(document.getElementById("root")!).render(<App />);
