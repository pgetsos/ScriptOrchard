import policy from "../packaging/standalone/policy.json";
import { useEffect, useState } from "react";
import { api, book, saveJSON, type Studio } from "./store";
import { backupNow, openBook } from "./desktopMenu";
import { saveAndLeave } from "./leaving";
import { projectAddress } from "./route";
import { ask, Group, notify } from "./ui";

import type {
  Backup,
  BackupChange,
  Preferences,
  RecentProject,
  RecoveryEntry,
  Startup,
  Updates,
} from "./orchard";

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
