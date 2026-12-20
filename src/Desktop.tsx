import { useEffect, useState } from "react";
import { api, book, download, type Snapshot, type Studio } from "./store";
import { notify } from "./ui";

type Backup = { folder: string; schedule: string; keep: number };
type BackupChange = Pick<Backup, "schedule" | "keep"> & {
  folderAction?: "choose" | "default";
};
type Preferences = Backup & { lock: boolean; system: boolean };
type Draft = Pick<Snapshot, "rev" | "project"> & { id: string; time: number };
declare global {
  interface Window {
    orchard?: {
      settings(): Promise<Preferences>;
      configure(settings: BackupChange): Promise<Preferences | null>;
      protect(): Promise<Preferences>;
      exportKey(): Promise<boolean>;
      importFile(): Promise<{ name: string; bytes: Uint8Array } | null>;
      journal(
        book: string,
        data?: Omit<Draft, "time"> | { id: string; clear: true },
      ): Promise<Draft | undefined>;
      listen(fn: (command: string) => void): () => void;
    };
  }
}

export function DesktopPreferences({ backups = false }: { backups?: boolean }) {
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
      if (backups) setActive(await api("desktop-backups"));
    });
  }, [desktop, backups]);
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
            <h3>Local workspace</h3>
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

export async function desktopFile() {
  const file = await window.orchard!.importFile();
  if (file) return new File([new Uint8Array(file.bytes)], file.name);
}
let pending: File | undefined;
export function takeImport() {
  const file = pending;
  pending = undefined;
  return file;
}
export function useDesktopMenu(s: Studio) {
  useEffect(
    () =>
      window.orchard?.listen(async (command) => {
        try {
          if (command === "save") return s.saveNow();
          if (document.querySelector("dialog[open]"))
            return notify("Close the current dialog first.");
          if (command === "copy") {
            await s.save();
            await download(s.latest.current);
          }
          if (command === "settings") s.open("Settings", "Account");
          if (command === "projects") s.open("Projects");
          if (command === "history") s.open("History");
          if (command === "backups") s.open("Settings", "Workspace");
          if (command === "export") s.open("Export");
          if (command === "import") {
            const file = await desktopFile();
            if (file) {
              pending = file;
              s.open("Export");
            }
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
