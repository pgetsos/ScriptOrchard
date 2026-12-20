import policy from "../packaging/standalone/policy.json";
import { useEffect, useState, useEffectEvent } from "react";
import {
  api,
  book,
  download,
  saveJSON,
  recentBooks,
  type Snapshot,
  type Studio,
} from "./store";
import { ask, notify } from "./ui";
import { projectAddress } from "./route";

type Backup = { folder: string; schedule: string; keep: number };
type BackupChange = Pick<Backup, "schedule" | "keep"> & {
  folderAction?: "choose" | "default";
};
type Updates = {
  current: string;
  version?: string;
  files: string[];
  automatic: boolean;
};
type Startup = keyof typeof policy.startup;
type Preferences = Backup & {
  lock: boolean;
  system: boolean;
  startup: Startup;
};
type RecoveryEntry = {
  id: string;
  missing: boolean;
  book: string;
  time: number;
  title: string;
};
type RecentProject = { id: string; title: string };
type Draft = Pick<Snapshot, "rev" | "project"> & { id: string; time: number };
declare global {
  interface Window {
    orchard?: {
      location(action?: "choose" | "default"): Promise<string | null>;
      diagnostics(): Promise<boolean>;
      settings(): Promise<Preferences>;
      updates(value?: "check" | boolean): Promise<Updates>;
      getUpdate(name: string): Promise<boolean>;
      jobDone(): Promise<void>;
      startup(value: Startup): Promise<Preferences>;
      showBackups(): Promise<void>;
      visit(id: string, projects: RecentProject[]): Promise<string[]>;
      drafts(): Promise<Omit<RecoveryEntry, "missing">[]>;
      configure(settings: BackupChange): Promise<Preferences | null>;
      protect(): Promise<Preferences>;
      exportKey(): Promise<boolean>;
      cancelIncoming(): Promise<void>;
      importFile(
        incoming?: boolean,
      ): Promise<{ name: string; bytes: Uint8Array } | null>;
      journal(
        book: string,
        data?: Omit<Draft, "time"> | { id: string; clear: true },
      ): Promise<Draft | undefined>;
      listen(fn: (command: string) => void): () => void;
    };
  }
}

export function DesktopPreferences({
  s,
  backups = false,
}: {
  s: Studio;
  backups?: boolean;
}) {
  const [folder, locationInfo] = useState<string | null>();
  const [update, setUpdate] = useState<Updates>();
  const [drafts, setDrafts] = useState<RecoveryEntry[]>([]);
  const [settings, set] = useState<Preferences>(),
    [active, setActive] = useState<Backup & { ok?: boolean }>();
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [status, say] = useState("");
  const desktop = window.orchard!;
  async function run(task: () => Promise<void>) {
    wait(true);
    fail("");
    say("");
    try {
      await task();
    } catch (e: any) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void run(async () => {
      set(await desktop.settings());
      locationInfo(await desktop.location());
      void desktop
        .updates()
        .then(setUpdate)
        .catch(() => {});
      if (backups) setActive(await api("desktop-backups"));
      else {
        const projects = await api<RecentProject[]>("projects");
        setDrafts(
          (await desktop.drafts())
            .filter((item) => item.book !== book)
            .map((item) => ({
              ...item,
              missing: !projects.some((p) => p.id === item.book),
            })),
        );
      }
    });
  }, [desktop, backups]);
  async function orphan(
    item: RecoveryEntry,
    action: "recover" | "export" | "discard",
  ) {
    const draft = await desktop.journal(item.book);
    if (!draft || draft.id !== item.id)
      throw Error("The draft changed. Reopen Settings to refresh the list.");
    if (action === "export") {
      // The missing book's media cannot be resolved from the open project.
      saveJSON(
        new Blob([JSON.stringify(draft.project)], { type: "application/json" }),
      );
      return;
    }
    if (action === "discard") {
      if (
        !(await ask({
          title: "Discard recovery draft?",
          body:
            "This permanently removes the unsaved draft for " +
            item.title +
            ".",
          confirm: "Discard draft",
          danger: true,
        }))
      )
        return;
    } else {
      if (s.entryDirty.current || s.modalDirty.current)
        throw Error("Finish your current edit before recovering a project.");
      await s.save();
      const { id } = await api<{ id: string }>("desktop-recover", "POST", {
        project: draft.project,
      });
      await desktop.journal(item.book, { id: item.id, clear: true });
      location.assign(projectAddress(id));
      return;
    }
    await desktop.journal(item.book, { id: item.id, clear: true });
    setDrafts((list) => list.filter((d) => d.book !== item.book));
  }
  function apply(folderAction?: BackupChange["folderAction"]) {
    if (!settings) return;
    const { schedule, keep } = settings;
    void run(async () => {
      const changed = await desktop.configure({ schedule, keep, folderAction });
      if (changed) {
        set(changed);
        say("Saved. Reopen Script Orchard to apply backup changes.");
      }
    });
  }
  return (
    <div
      className="stack"
      data-setting={backups ? "desktop-backups" : "desktop"}
    >
      {settings &&
        (backups ? (
          <>
            <h3>Automatic backups</h3>
            <div className="flow">
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await backupNow(s);
                    say("Workspace backup created.");
                  })
                }
              >
                Back up now
              </button>
              <button
                disabled={busy}
                onClick={() => run(() => desktop.showBackups())}
              >
                Show backup folder
              </button>
            </div>
            <p>
              Backups include the workspace database, revision history and
              media. Keep a second copy away from this computer.
            </p>
            {active && (
              <small>
                Current folder · {active.folder} · {active.schedule}
                {active.schedule !== "off" && " · Keep " + active.keep}
              </small>
            )}
            {active?.ok === false && (
              <p role="alert">
                Automatic backup failed. Check folder permissions and free
                space.
              </p>
            )}
            <label>
              Back up while the app is running
              <select
                value={settings.schedule}
                onChange={(e) => set({ ...settings, schedule: e.target.value })}
              >
                <option value="hourly">Hourly</option>
                <option value="daily">Daily</option>
                <option value="off">Off</option>
              </select>
            </label>
            <label>
              Automatic copies to keep
              <input
                type="number"
                min={1}
                max={365}
                value={settings.keep || ""}
                onChange={(e) =>
                  set({ ...settings, keep: Number(e.target.value) })
                }
              />
            </label>
            <small>On next launch · {settings.folder}</small>
            <div className="flow">
              <button
                className="primary"
                disabled={busy}
                onClick={() => apply()}
              >
                Save schedule
              </button>
              <button disabled={busy} onClick={() => apply("choose")}>
                Choose backup location…
              </button>
              <button disabled={busy} onClick={() => apply("default")}>
                Use default folder
              </button>
            </div>
            <small>
              Choosing a location also saves the schedule. Earlier backups stay
              in their original folder.
            </small>
          </>
        ) : (
          <>
            <h3>Startup</h3>
            <label>
              When Script Orchard opens
              <select
                value={settings.startup}
                disabled={busy}
                onChange={(event) => {
                  const choice = event.target.value as Startup;
                  void run(async () => set(await desktop.startup(choice)));
                }}
              >
                {Object.entries(policy.startup).map(([key, title]) => (
                  <option key={key} value={key}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <small>
              Pending drafts for available projects open first. Drop a portable
              project, DOCX, Markdown ZIP, Fountain or project JSON file into
              the editor to preview an import.
            </small>
            <section className="stack" data-setting="recovery">
              <h3>Recovery drafts</h3>
              {!drafts.length && (
                <small>No other projects have pending drafts.</small>
              )}
              {drafts.map((item) =>
                item.missing ? (
                  <div className="stack" key={item.book}>
                    <strong>
                      {item.title || "Untitled project"} ·{" "}
                      {new Date(item.time).toLocaleString()}
                    </strong>
                    <small>
                      The original project is missing. You can recover the
                      writing, but linked media may be unavailable.
                    </small>
                    <div className="flow">
                      <button
                        disabled={busy}
                        onClick={() => run(() => orphan(item, "recover"))}
                      >
                        Recover as new project
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => run(() => orphan(item, "export"))}
                      >
                        Save draft as JSON…
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => run(() => orphan(item, "discard"))}
                      >
                        Discard draft…
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    key={item.book}
                    disabled={busy}
                    onClick={() => run(() => openBook(s, item.book))}
                  >
                    Review {item.title || "Untitled project"} ·{" "}
                    {new Date(item.time).toLocaleString()}
                  </button>
                ),
              )}
            </section>
            <h3>Desktop updates</h3>
            {update && (
              <>
                <small>
                  Installed {update.current}{" "}
                  {update.version && " · Available " + update.version}
                </small>
                <label>
                  <input
                    type="checkbox"
                    checked={update.automatic}
                    disabled={busy}
                    onChange={(e) =>
                      run(async () =>
                        setUpdate(await desktop.updates(e.target.checked)),
                      )
                    }
                  />{" "}
                  Check GitHub at startup and daily
                </label>
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const info = await desktop.updates("check");
                      setUpdate(info);
                      say(
                        info.version
                          ? "Update available"
                          : "No newer verified package found.",
                      );
                    })
                  }
                >
                  Check for updates
                </button>
                {update.files.map((name) => (
                  <button
                    disabled={busy}
                    key={name}
                    onClick={() =>
                      run(async () => {
                        if (await desktop.getUpdate(name))
                          say(
                            "Download verified. Close Script Orchard before installing.",
                          );
                      })
                    }
                  >
                    Download {name}
                  </button>
                ))}
              </>
            )}
            <h3>Local workspace</h3>
            <details>
              <summary>Current folder</summary>
              <small style={{ overflowWrap: "anywhere" }}>{folder}</small>
            </details>
            <p>
              Choose a parent folder to open or create a separate ScriptOrchard
              workspace on next launch. Existing files stay in place. Use a
              private local drive and export portable projects to transfer work.
            </p>
            <div className="flow">
              {(["choose", "default"] as const).map((action) => (
                <button
                  key={action}
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await s.save();
                      const path = await desktop.location(action);
                      if (path) say("Restart to use " + path);
                    })
                  }
                >
                  {action === "choose"
                    ? "Choose workspace folder…"
                    : "Use default on restart"}
                </button>
              ))}
            </div>
            <h3>Diagnostics</h3>
            <small>
              Includes app, platform and runtime versions with recent failure
              types and times. No manuscript text or paths. Share only if you
              choose.
            </small>
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (await desktop.diagnostics())
                    say("Saved diagnostic report.");
                })
              }
            >
              Export local diagnostics…
            </button>
            <p>
              Writing and revisions are stored on this computer. Use Workspace →
              Show local files to find your data.
            </p>
            <strong>
              {settings.lock
                ? "Startup passphrase enabled"
                : "Protected by your operating system sign-in"}
            </strong>
            <p>
              {settings.system
                ? "Use a passphrase to require an extra step when the app opens."
                : "A passphrase is required because a secure desktop keyring is unavailable."}{" "}
              This protects the workspace key and saved provider credentials.
              Your manuscripts and backups remain readable to anyone with access
              to the files.
            </p>
            <div className="flow">
              <button
                disabled={busy}
                onClick={() => run(async () => set(await desktop.protect()))}
              >
                {settings.lock
                  ? "Manage passphrase…"
                  : "Set startup passphrase…"}
              </button>
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    if (await desktop.exportKey())
                      say(
                        "Recovery key saved. Store it separately from your backups.",
                      );
                  })
                }
              >
                Save recovery key…
              </button>
            </div>
            <small>
              Save a recovery key before moving to another computer or resetting
              your system keyring. Keep it private.
            </small>
          </>
        ))}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export async function desktopFile(incoming = false) {
  const file = await window.orchard!.importFile(incoming);
  if (file) return new File([new Uint8Array(file.bytes)], file.name);
}
let pending: File | undefined;
export function takeImport() {
  const file = pending;
  pending = undefined;
  return file;
}
async function openBook(s: Studio, id: string) {
  if (s.entryDirty.current || s.modalDirty.current)
    throw Error("Finish your current edit before switching projects.");
  await s.save();
  const projects = await api<RecentProject[]>("projects");
  if (!projects.some((p) => p.id === id))
    throw Error("This project is no longer available.");
  location.assign(projectAddress(id));
}
async function backupNow(s: Studio) {
  const rev = await s.save();
  await api("copies", "POST", { rev });
}
function importProject(s: Studio, file: File) {
  if (
    file.size >
      (file.name.toLowerCase().endsWith(".scriptorchard")
        ? policy.portableLimit
        : policy.importLimit) ||
    !policy.extensions.some((ext) =>
      file.name.toLowerCase().endsWith("." + ext),
    )
  )
    return notify(
      "Choose a supported file up to 32 MiB or a portable project up to 128 MiB.",
      { tone: "error" },
    );
  pending = file;
  s.open("Export");
}
export function useDesktopMenu(s: Studio) {
  const handleStartupFile = useEffectEvent((file: File) =>
    importProject(s, file),
  );
  useEffect(() => {
    const desktop = window.orchard;
    const key = "visited:" + s.user.name;
    const recent = recentBooks(s.user.name);
    localStorage.setItem(
      key,
      JSON.stringify([book, ...recent.filter((id) => id !== book)].slice(0, 8)),
    );
    if (!desktop) return;
    void desktopFile(true)
      .then((file) => {
        if (file) handleStartupFile(file);
      })
      .catch((e) => notify(e.message, { tone: "error" }));
    void api<RecentProject[]>("projects")
      .then((projects) => desktop.visit(book, projects))
      .catch(() =>
        notify("Could not update recent projects.", { tone: "error" }),
      );
  }, [s.user.name]);
  useEffect(() => {
    if (!window.orchard) return;
    function drag(event: DragEvent) {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      if (event.type !== "drop" || document.querySelector("dialog[open]"))
        return;
      const files = event.dataTransfer.files;
      if (files.length === 1) importProject(s, files[0]);
    }
    window.addEventListener("dragover", drag);
    window.addEventListener("drop", drag);
    return () => {
      window.removeEventListener("dragover", drag);
      window.removeEventListener("drop", drag);
    };
  }, [s]);
  useEffect(
    () =>
      window.orchard?.listen(async (command) => {
        try {
          if (command === "available")
            return notify("A desktop update is available in Settings.");
          if (command === "save") return s.saveNow();
          if (
            command === "incoming" &&
            document.querySelector("dialog[open]")
          ) {
            await window.orchard?.cancelIncoming();
            return notify("Close the current dialog and open the file again.");
          }
          if (document.querySelector("dialog[open]"))
            return notify("Close the current dialog first.");
          if (command.startsWith("open:")) await openBook(s, command.slice(5));
          if (command === "showBackups") await window.orchard!.showBackups();
          if (command === "backupNow") {
            await backupNow(s);
            notify("Workspace backup created.");
          }
          if (command === "recovery") {
            s.open("Settings", "Account");
            s.setView("Settings:focus", "recovery");
          }
          if (/^export:(word|pdf|epub|manuscript)$/.test(command)) {
            await s.save();
            location.assign(
              "/api/" + command.slice(7) + "?book=" + encodeURIComponent(book),
            );
          }
          if (command === "copy") {
            await s.save();
            await download(s.latest.current);
          }
          if (command === "settings") s.open("Settings", "Account");
          if (command === "projects") s.open("Projects");
          if (command === "history") s.open("History");
          if (command === "backups") s.open("Settings", "Workspace");
          if (command === "export") s.open("Export");
          if (command === "import" || command === "incoming") {
            const file = await desktopFile(command === "incoming");
            if (file) importProject(s, file);
          }
        } catch (e: any) {
          notify(e.message, { tone: "error" });
        }
      }),
    [s],
  );
}

export function Recovery({
  draft,
  snapshot,
  done,
}: {
  draft: Draft;
  snapshot: Snapshot;
  done: (data: Snapshot) => void;
}) {
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function finish(restore: boolean) {
    wait(true);
    try {
      if (restore)
        await api("project", "PUT", {
          project: draft.project,
          rev: snapshot.rev,
          label: "Restore",
        });
      await window.orchard!.journal(book, { id: draft.id, clear: true });
      done(restore ? await api<Snapshot>("workspace") : snapshot);
    } catch (e: any) {
      fail(e.message);
      wait(false);
    }
  }
  return (
    <main className="login">
      <div className="connection-card">
        <h1>Recover unsaved changes?</h1>
        <p>
          {draft.project.title} · {new Date(draft.time).toLocaleString()}
        </p>
        <p>
          Recovering saves the draft as a new revision.{" "}
          {snapshot.rev !== draft.rev &&
            "The saved project changed since this draft was made. Save a separate copy before deciding."}
        </p>
        <div className="stack">
          <button
            className="primary"
            disabled={busy}
            onClick={() => finish(true)}
          >
            Recover draft
          </button>
          <button
            disabled={busy}
            onClick={() =>
              download(draft.project).catch((e) => fail(e.message))
            }
          >
            Save draft as JSON…
          </button>
          <button disabled={busy} onClick={() => finish(false)}>
            Discard draft and open saved revision
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
    </main>
  );
}
export type { Draft };
