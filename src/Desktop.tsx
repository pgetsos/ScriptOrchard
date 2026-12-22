import { outline } from "../shared/model";
import { sceneText } from "../shared/text";
import { seal, unlock } from "./portable";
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
import { saveAndLeave } from "./leaving";
import { ask, Group, notify } from "./ui";
import { projectAddress } from "./route";

type Backup = { folder: string; schedule: string; keep: number };
type BackupChange = Pick<Backup, "schedule" | "keep"> & {
  folderAction?: "choose" | "default";
};
type Updates = {
  current: string;
  version?: string;
  installable?: boolean;
  rollback?: string;
  files: string[];
  automatic: boolean;
  signatures?: boolean;
  problem?: string;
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
type RecentProject = { id: string; title: string; untouched?: boolean };
type Draft = Pick<Snapshot, "rev" | "project"> & { id: string; time: number };
declare global {
  interface Window {
    orchard?: {
      archive(
        action: "move" | "restore" | "export",
      ): Promise<string | undefined>;
      hosted(address: string): Promise<void>;
      bind(id: string, token: string): Promise<void>;
      linked(id: string): Promise<{
        name: string;
        locked: boolean;
        original?: Uint8Array;
      } | null>;
      writeBack(id: string, bytes: Uint8Array): Promise<string | null>;
      filePhrase(): Promise<string | null>;
      location(action?: "choose" | "default"): Promise<string | null>;
      diagnostics(): Promise<boolean>;
      settings(): Promise<Preferences>;
      godot(action?: "choose" | "forget"): Promise<string | null>;
      updates(value?: "check" | boolean): Promise<Updates>;
      install(back: boolean): Promise<boolean>;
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
      ): Promise<{ name: string; bytes: Uint8Array; token?: string } | null>;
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
  const [original, hasOriginal] = useState(false);
  const [folder, locationInfo] = useState<string | null>();
  const [update, setUpdate] = useState<Updates>();
  const [drafts, setDrafts] = useState<RecoveryEntry[]>([]);
  const [settings, set] = useState<Preferences>(),
    [active, setActive] = useState<Backup & { ok?: boolean }>();
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  const desktop = window.orchard!;
  // Results appear as notices, so the page never moves under the pointer.
  async function run(task: () => Promise<void>) {
    wait(true);
    try {
      await task();
    } catch (e: any) {
      notify(e.message, { tone: "error", seconds: 10 });
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    const load = async () => {
      set(await desktop.settings());
      locationInfo(await desktop.location());
      void desktop
        .updates()
        .then(setUpdate)
        .catch(() => {});
      if (backups) setActive(await api("desktop-backups"));
      else {
        const projects = await api<RecentProject[]>("projects");
        hasOriginal(projects.some((p) => p.id === "main" && !p.untouched));
        setDrafts(
          (await desktop.drafts())
            .filter((item) => item.book !== book)
            .map((item) => ({
              ...item,
              missing: !projects.some((p) => p.id === item.book),
            })),
        );
      }
    };
    void load().catch((e) => fail(e.message));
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
      await saveAndLeave(s);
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
        notify("Saved. Reopen Script Orchard to apply backup changes.");
      }
    });
  }
  if (!settings) return error ? <p role="alert">{error}</p> : null;
  if (backups)
    return (
      <div className="stack" data-setting="desktop-backups">
        <Group
          title="Automatic backups"
          hint="Backups include every project, its revision history and media. Keep a second copy away from this computer."
          action={
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await backupNow(s);
                  notify("Workspace backup created.");
                })
              }
            >
              Back up now
            </button>
          }
        >
          {active?.ok === false && (
            <p role="alert">
              Automatic backup failed. Check folder permissions and free space.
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
          <div className="flow">
            <button className="primary" disabled={busy} onClick={() => apply()}>
              Save schedule
            </button>
            <small>Applies the next time you open Script Orchard.</small>
          </div>
        </Group>
        <Group
          title="Backup folder"
          hint="Changing the folder also saves the schedule. Earlier backups stay where they are."
        >
          {active && <Path>{active.folder}</Path>}
          {active && active.folder !== settings.folder && (
            <small>
              On next launch · <Path>{settings.folder}</Path>
            </small>
          )}
          <div className="flow">
            <button
              disabled={busy}
              onClick={() => run(() => desktop.showBackups())}
            >
              Show backup folder
            </button>
            <button disabled={busy} onClick={() => apply("choose")}>
              Choose backup location…
            </button>
            <button disabled={busy} onClick={() => apply("default")}>
              Use default folder
            </button>
          </div>
        </Group>
        <Group
          title="Workspace transfer"
          hint="Take everything to another computer: projects, media, history, account settings and saved credentials. Only open backups you trust. They are restored into a separate folder."
        >
          <div className="flow">
            {(["export", "restore", "move"] as const).map((action) => (
              <button
                key={action}
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await s.save();
                    const done = await desktop.archive(action);
                    if (done) notify(done, { seconds: 10 });
                  })
                }
              >
                {
                  {
                    export: "Export encrypted workspace…",
                    restore: "Restore workspace…",
                    move: "Move workspace on exit…",
                  }[action]
                }
              </button>
            ))}
          </div>
        </Group>
      </div>
    );
  return (
    <div className="stack" data-setting="desktop">
      <Group
        title="Startup"
        hint="Unsaved drafts from an interrupted session always open first."
      >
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
            {Object.entries(policy.startup)
              // Offer the first project only to people who use it.
              .filter(
                ([key]) =>
                  key !== "main" || original || settings.startup === "main",
              )
              .map(([key, title]) => (
                <option key={key} value={key}>
                  {title}
                </option>
              ))}
          </select>
        </label>
      </Group>
      <Group
        title="Recovery drafts"
        name="recovery"
        hint={
          drafts.length
            ? "These projects have changes that were not saved."
            : "No other projects have unsaved drafts."
        }
      >
        {drafts.map((item) => (
          <div className="settings-item" key={item.book}>
            <div>
              <strong>{item.title || "Untitled project"}</strong>
              <small>
                {new Date(item.time).toLocaleString()}
                {item.missing &&
                  " · The original project is missing. You can recover the writing, but linked media may be unavailable."}
              </small>
            </div>
            <div className="flow">
              {item.missing ? (
                <>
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
                    className="danger"
                    disabled={busy}
                    onClick={() => run(() => orphan(item, "discard"))}
                  >
                    Discard draft…
                  </button>
                </>
              ) : (
                <button
                  aria-label={"Review " + (item.title || "Untitled project")}
                  disabled={busy}
                  onClick={() => run(() => openBook(s, item.book))}
                >
                  Review
                </button>
              )}
            </div>
          </div>
        ))}
      </Group>
      <Group
        title="Desktop updates"
        hint={
          update &&
          "Version " +
            update.current +
            " installed" +
            (update.version ? " · " + update.version + " available" : "")
        }
        action={
          <button
            disabled={busy || !update}
            onClick={() =>
              run(async () => {
                const info = await desktop.updates("check");
                setUpdate(info);
                notify(
                  info.version
                    ? "Version " + info.version + " is available."
                    : info.problem || "No newer verified package found.",
                );
              })
            }
          >
            Check for updates
          </button>
        }
      >
        <label>
          <input
            type="checkbox"
            checked={update?.automatic ?? true}
            disabled={busy || !update}
            onChange={(e) =>
              run(async () =>
                setUpdate(await desktop.updates(e.target.checked)),
              )
            }
          />
          Check GitHub at startup and daily
        </label>
        {update?.problem && <p role="alert">{update.problem}</p>}
        {update?.signatures === false && (
          <p className="hint-text">
            Update signatures are off in this build. Downloads are compared with
            GitHub’s checksums only.
          </p>
        )}
        {update && (update.rollback || update.version) && (
          <div className="flow">
            {[false, true].map(
              (back) =>
                (back ? update.rollback : update.installable) && (
                  <button
                    key={String(back)}
                    className={back ? undefined : "primary"}
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await s.save();
                        if (await desktop.install(back))
                          notify(
                            "Verified. Quit normally to install the selected version.",
                            { seconds: 10 },
                          );
                      })
                    }
                  >
                    {back
                      ? "Roll back to " + update.rollback
                      : "Install update on exit"}
                  </button>
                ),
            )}
            {update.files.map((name) => (
              <button
                disabled={busy}
                key={name}
                onClick={() =>
                  run(async () => {
                    if (await desktop.getUpdate(name))
                      notify(
                        "Download verified. Close Script Orchard before installing.",
                        { seconds: 10 },
                      );
                  })
                }
              >
                Download {name}
              </button>
            ))}
          </div>
        )}
      </Group>
      <Group
        title="Workspace folder"
        hint="Your writing and revisions are stored on this computer. Choosing another folder opens a separate workspace on next launch and leaves this one in place."
      >
        {folder && <Path>{folder}</Path>}
        <div className="flow">
          {(["choose", "default"] as const).map((action) => (
            <button
              key={action}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await s.save();
                  const path = await desktop.location(action);
                  if (path) notify("Restart to use " + path, { seconds: 10 });
                })
              }
            >
              {action === "choose"
                ? "Choose workspace folder…"
                : "Use default on restart"}
            </button>
          ))}
        </div>
      </Group>
      <Group
        title="Protection"
        hint={
          (settings.lock
            ? "A startup passphrase protects your workspace key and saved credentials."
            : settings.system
              ? "Your system sign-in protects your workspace key and saved credentials. Add a passphrase to ask for it every time the app opens."
              : "This computer has no secure keyring, so a passphrase is required.") +
          " Manuscripts and backups stay readable to anyone with access to the files."
        }
      >
        <div className="flow">
          <button
            disabled={busy}
            onClick={() => run(async () => set(await desktop.protect()))}
          >
            {settings.lock ? "Manage passphrase…" : "Set startup passphrase…"}
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                if (await desktop.exportKey())
                  notify(
                    "Recovery key saved. Store it separately from your backups.",
                    { seconds: 10 },
                  );
              })
            }
          >
            Save recovery key…
          </button>
        </div>
        <small>
          Save a recovery key before you move to another computer or reset your
          system keyring. Keep it private.
        </small>
      </Group>
      <Group
        title="Diagnostics"
        hint="A report of app and system versions with recent failure types and times. It holds no manuscript text or paths, and is only shared if you send it."
      >
        <button
          disabled={busy}
          onClick={() =>
            run(async () => {
              if (await desktop.diagnostics())
                notify("Saved diagnostic report.");
            })
          }
        >
          Export local diagnostics…
        </button>
      </Group>
    </div>
  );
}
function Path({ children }: { children: string }) {
  return <code className="settings-path">{children}</code>;
}

export const fileTokens = new WeakMap<File, string>();
async function writeLinked(s: Studio) {
  const desktop = window.orchard!;
  if (s.modalDirty.current || s.entryDirty.current)
    throw Error("Finish your current edit first.");
  await s.save();
  const source = await desktop.linked(book);
  if (!source)
    throw Error("Use File → Import and choose Open linked file first.");
  let pass = "";
  if (source.locked) {
    pass = (await desktop.filePhrase()) || "";
    if (!pass) return;
    await unlock(new Uint8Array(source.original!).buffer, pass);
  }
  const data = new TextEncoder().encode(JSON.stringify(await api("portable")));
  const result = await desktop.writeBack(
    book,
    source.locked
      ? new Uint8Array(await (await seal(data.buffer, pass)).arrayBuffer())
      : data,
  );
  if (result)
    notify("Saved " + source.name + ". Previous version kept beside it.");
}
export async function desktopFile(incoming = false) {
  const file = await window.orchard!.importFile(incoming);
  if (file) {
    const result = new File([new Uint8Array(file.bytes)], file.name);
    if (file.token) fileTokens.set(result, file.token);
    return result;
  }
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
  const projects = await api<RecentProject[]>("projects");
  if (!projects.some((p) => p.id === id))
    throw Error("This project is no longer available.");
  await saveAndLeave(s);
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
export async function openDesktopFile(s: Studio) {
  const file = await desktopFile();
  if (file) importProject(s, file);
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
          // From the menu of a misspelled word. Words hold no colons.
          const [kind, where, word] = command.split(":");
          if (kind === "dictionary")
            return await s.addWord(
              word,
              where === "project" && s.user.role !== "viewer"
                ? "project"
                : "general",
            );
          if (
            command === "incoming" &&
            document.querySelector("dialog[open]")
          ) {
            await window.orchard?.cancelIncoming();
            return notify("Close the current dialog and open the file again.");
          }
          if (document.querySelector("dialog[open]"))
            return notify("Close the current dialog first.");
          if (command === "writeBack") await writeLinked(s);
          if (command === "refreshRecent")
            await window.orchard!.visit(book, await api("projects"));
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
          if (command === "hosted") s.open("Hosted workspace");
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

function CompareDraft({
  draft,
  snapshot,
}: {
  draft: Draft;
  snapshot: Snapshot;
}) {
  const before = new Map(
    outline(snapshot.project).map(({ scene }) => [scene.id, scene]),
  );
  const after = new Map(
    outline(draft.project).map(({ scene }) => [scene.id, scene]),
  );
  const ids = Array.from(new Set([...before.keys(), ...after.keys()])).filter(
    (k) =>
      before.get(k)?.body !== after.get(k)?.body ||
      before.get(k)?.title !== after.get(k)?.title,
  );
  const [chosen, select] = useState(ids[0]);
  return (
    <details>
      <summary>Compare scene text · {ids.length} changed</summary>
      {snapshot.project.title !== draft.project.title && (
        <p>
          {snapshot.project.title} → {draft.project.title}
        </p>
      )}
      {ids.length > 0 && (
        <>
          <select
            aria-label="Changed scene"
            value={chosen}
            onChange={(e) => select(e.target.value)}
          >
            {ids.map((k, i) => (
              <option key={k} value={k}>
                {after.get(k)?.title ||
                  before.get(k)?.title ||
                  "Scene " + (i + 1)}
              </option>
            ))}
          </select>
          {[before, after].map((set, i) => {
            const scene = set.get(chosen);
            return (
              <div key={i}>
                <strong>{i ? "Recovery draft" : "Saved revision"}</strong>
                <div
                  tabIndex={0}
                  style={{
                    textAlign: "left",
                    whiteSpace: "pre-wrap",
                    overflow: "auto",
                    maxHeight: "20vh",
                    overflowWrap: "anywhere",
                  }}
                >
                  {scene ? sceneText(scene) || "Empty scene" : "Scene absent"}
                </div>
              </div>
            );
          })}
        </>
      )}
    </details>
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
        <CompareDraft draft={draft} snapshot={snapshot} />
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
