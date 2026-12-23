import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/source-serif-4/wght.css";
import "@fontsource-variable/source-serif-4/wght-italic.css";
import "./styles.css";
import {
  Component,
  StrictMode,
  Suspense,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { ChevronRight, Download, Search, Sparkles } from "lucide-react";
import { untouched } from "../shared/model";
import { AutoTeam } from "./AutoTeam";
import { Loading, Part } from "./Boundary";
import { DecisionBar } from "./Conflict";
import { pressed, useShortcut } from "./desk";
import { useDesktopMenu } from "./desktopMenu";
import { composing } from "./keys";
import { incoming, Mobile, useTextSizes } from "./Mobile";
import { prepareOffline } from "./offline";
import type { Draft } from "./orchard";
import {
  Assistant,
  Board,
  Codex,
  Compare,
  Composer,
  Desk,
  Dialogs,
  GameStudio,
  Library,
  loadAhead,
  Palette,
  ProjectsPage,
  Recovery,
  SettingsPage,
  Workshop,
  World,
  Writing,
} from "./parts";
import { format, parse } from "./route";
import { readRoute, useRouter } from "./router";
import { OfflineNotice, SaveAnnouncer, SaveButton } from "./SaveStatus";
import { Sidebar } from "./Sidebar";
import { Brand, Login, OfflineUnlock, SignInAgain } from "./SignIn";
import {
  api,
  book,
  download,
  Live,
  useWorkspace,
  type Snapshot,
  type Studio,
} from "./store";
import { ask, AskHost, notify, Toasts } from "./ui";
import { SampleOffer, WritingChoice } from "./Welcome";
import { Tabs } from "./Tabs";
import { SidebarToggle } from "./Workspace";
import { SprintWatch } from "./SprintWatch";
import { holdTyping } from "./typedAhead";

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
      // Settings → Project shows the reason when this fails.
      void prepareOffline().catch(() => {});
  }, []);
  const writes = s.user.role !== "viewer";
  useEffect(() => loadAhead(writes, s.gameTools), [writes, s.gameTools]);
  const { p, open, focus, setFocus, side, toggleSide, ai, toggleAI } = s;
  // There is nothing to keep before the assistant is first opened. From then
  // on it stays, as a reply goes on arriving while the panel is closed.
  const [assisted, assist] = useState(ai);
  if (ai && !assisted) assist(true);
  // What was typed is saved at once when a page or panel fails.
  const rescue = () => void s.save().catch(() => {});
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
  useLayoutEffect(() => (palette ? holdTyping() : undefined), [palette]);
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
                aria-label={`+${s.peers.length} online: ${s.peers.join(", ")}`}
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
                {/* Last, so that the buttons stay where they are once it's there. */}
                <Suspense fallback={<div>Loading…</div>}>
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
              <Part
                title="Navigation"
                kind="panel"
                className="sidebar"
                failed={rescue}
              >
                <Sidebar s={s} drawer={drawer} />
              </Part>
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
                  <Page s={s} failed={rescue} />
                  {s.page === "Workshop" && (
                    <Part title="Workshop" kind="page" failed={rescue}>
                      <Workshop s={s} />
                    </Part>
                  )}
                  {/* Apart from the pages: a team keeps working while the
                      writer is elsewhere, or a page has failed. */}
                  <Part title="Writing team" kind="hidden" failed={rescue}>
                    <AutoTeam s={s} />
                  </Part>
                </>
              )}
            </Live>
          </main>
          {/* Conversations belong to the people who write. */}
          {writes && assisted && (
            <Part
              title="Assistant"
              kind={ai ? "panel" : "hidden"}
              className="assistant"
              reset={ai}
              failed={rescue}
              close={() => toggleAI(false)}
            >
              <Live s={s}>{(s) => <Assistant s={s} />}</Live>
            </Part>
          )}
        </div>
        <Part title="Navigation" failed={rescue}>
          <Mobile s={s} compact={compact} />
        </Part>
        {s.task && (
          <Part
            title="Writing assistant"
            kind="dialog"
            failed={rescue}
            close={() => s.compose(null)}
          >
            <Live s={s}>{(s) => <Composer s={s} task={s.task!} />}</Live>
          </Part>
        )}
        {palette && (
          <Part
            title="Search"
            kind="dialog"
            failed={rescue}
            close={() => showPalette(false)}
          >
            <Live s={s}>
              {(s) => <Palette s={s} close={() => showPalette(false)} />}
            </Live>
          </Part>
        )}
        {!s.modal && <Toasts />}
        <AskHost />
        <SprintWatch s={s} />
        {s.modal && (
          <Part
            key={s.modal + s.target}
            title={s.modal}
            kind="dialog"
            failed={rescue}
            close={() => s.show("")}
          >
            <Live s={s}>{(s) => <Dialogs s={s} />}</Live>
          </Part>
        )}
        {s.error === "Sign in to continue" && (
          <SignInAgain
            name={s.user.role === "owner" ? "" : s.user.name}
            done={() => s.save().catch(() => {})}
          />
        )}
      </div>
    </WorkspaceRecovery>
  );
}
function Page({ s, failed }: { s: Studio; failed: () => void }) {
  const manuscript = s.page === "Manuscript";
  const part = (page: ReactNode) => (
    <Part
      title={s.page}
      reset={[s.page, manuscript ? s.selected : s.entry].join()}
      failed={failed}
    >
      {page}
    </Part>
  );
  if (manuscript) return part(<Writing s={s} />);
  return (
    <>
      <div className="toolbar">
        <SidebarToggle s={s} />
        <h1>{s.page}</h1>
      </div>
      {part(
        s.page === "World" ? (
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
        ) : s.page === "Codex" ? (
          <Codex s={s} />
        ) : (
          s.page !== "Workshop" && <Library key={s.page} s={s} />
        ),
      )}
    </>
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
  if (recovery)
    return (
      <Suspense fallback={<Loading />}>
        <Recovery {...recovery} done={set} />
      </Suspense>
    );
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

// Use resize-on-keyboard where the browser exposes virtual keyboard control.
const viewport = document.querySelector<HTMLMetaElement>(
  'meta[name="viewport"]',
);
if (viewport && "virtualKeyboard" in navigator)
  viewport.content += ", interactive-widget=resizes-content";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
