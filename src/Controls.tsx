import { sceneText } from "../shared/text";
import { Compare } from "./Planning";
import type { MissingFiles as Missing } from "../shared/mediaItems";
import { outline, type Project } from "../shared/model";
import { useState } from "react";
import { MissingFiles } from "./hosting";
import { ask } from "./ui";
import { api, type Studio } from "./store";
import { decimal, exactly } from "./dates";
import { plural, t } from "./i18n";
// Settings shows two-step sign-in under Account and the owner tools under
// Workspace. Without a section both appear.
export function Controls({
  s,
  section,
}: {
  s: Studio;
  section?: "factor" | "owner";
}) {
  const [preview, show] = useState<{ name: string; project: Project }>();
  const desktop = !!window.orchard;
  const [health, report] = useState<{
    count: number;
    latest?: { name: string; modified: number; size: number };
    free: number;
    localFree: number;
    low: boolean;
    verified?: boolean;
    whole?: boolean;
    missing?: Missing[];
  }>();
  async function check(verify = false) {
    try {
      report(await api("backup-health" + (verify ? "?verify=1" : "")));
    } catch {
      report(undefined);
      fail(
        verify
          ? t("Could not test this backup. Try again.")
          : t("Backup status is unavailable. Reopen this panel to refresh."),
      );
    }
  }
  const [backupPassword, setBackupPassword] = useState("");
  const [password, pw] = useState(""),
    [code, otp] = useState(""),
    [factor, change] = useState<{
      enabled?: boolean;
      /** The second step is a passkey. Passkeys.tsx turns it on and off. */
      passkeys?: boolean;
      recovered?: boolean;
      image?: string;
      key?: string;
      codes?: string[];
    }>({}),
    [error, fail] = useState(""),
    [files, list] = useState<string[]>([]),
    [busy, wait] = useState(false);
  async function run(fn: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e: any) {
      fail(t(e));
    } finally {
      wait(false);
    }
  }
  function manage(action: string) {
    run(async () => {
      if (
        action === "disable" &&
        factor.recovered &&
        !(await ask({
          title: t("Disable two-step sign-in?"),
          body: t(
            "You signed in with a recovery code. Set up a new authenticator after disabling the old one.",
          ),
          confirm: t("Disable"),
          danger: true,
        }))
      )
        return;
      change(await api("factor", "POST", { action, password, code }));
      otp("");
      if (action !== "setup") pw("");
    });
  }
  async function copy(name?: string, scene?: string) {
    if (
      name &&
      !(await ask({
        title: scene
          ? t("Restore this scene’s text?")
          : t("Restore from {name}?", { name }),
        body: t(
          "A safety copy will be saved first. Account settings and shared Codex entries stay current.",
        ),
        confirm: scene ? t("Restore scene text") : t("Restore project"),
        danger: true,
      }))
    )
      return;
    run(async () => {
      const rev = await s.save();
      const request = { password: backupPassword, name, rev, scene };
      const files = await api("copies", "POST", request).catch(async (e) => {
        if (!e.lost) throw e;
        const accept = await ask({
          title: t("Restore without some of its data?"),
          body: t(e),
          confirm: t("Restore anyway"),
          danger: true,
        });
        return accept && api("copies", "POST", { ...request, accept });
      });
      if (!files) return;
      list(files);
      setBackupPassword("");
      if (name) return location.reload();
      await check();
    });
  }
  async function remove(name: string) {
    if (
      !(await ask({
        title: t("Delete {name}?", { name }),
        body: t("The backup is removed permanently. This can’t be undone."),
        confirm: t("Delete backup"),
        danger: true,
      }))
    )
      return;
    run(async () => {
      list(
        await api("copies/" + encodeURIComponent(name), "DELETE", {
          password: backupPassword,
        }),
      );
      setBackupPassword("");
      if (preview?.name === name) show(undefined);
      await check();
    });
  }
  return (
    <>
      {section !== "owner" && (
        <details
          data-setting="two-step"
          onToggle={(e) => {
            if (e.currentTarget.open)
              run(async () => change(await api("factor")));
          }}
        >
          <summary>{t("Two-step sign-in")}</summary>
          {factor.passkeys && (
            <p>
              {t(
                "The second step is a passkey. You can turn it off here with a recovery code, or under Passkeys with one of your devices.",
              )}
            </p>
          )}
          {!desktop && (
            <label>
              {t("Current password")}
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => pw(e.target.value)}
              />
            </label>
          )}
          {factor.recovered && (
            <p>
              {t(
                "You signed in with a recovery code. You can disable the lost authenticator and set up a new one before closing the app.",
              )}
            </p>
          )}
          {factor.codes?.length ? (
            <section>
              {t("Save these single-use recovery codes now.")}
              <pre>{factor.codes.join("\n")}</pre>
            </section>
          ) : null}
          {factor.image && (
            <>
              <img alt={t("Authenticator QR code")} src={factor.image} />
              <p>{factor.key}</p>
            </>
          )}
          {!factor.recovered && (factor.enabled || factor.image) && (
            <label>
              {t("Code")}
              <input
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => otp(e.target.value)}
              />
            </label>
          )}
          <button
            disabled={busy || (!desktop && !password)}
            onClick={() =>
              manage(
                factor.enabled ? "disable" : factor.image ? "confirm" : "setup",
              )
            }
          >
            {factor.enabled
              ? t("Disable two-step sign-in")
              : factor.image
                ? t("Verify and enable")
                : t("Set up authenticator")}
          </button>
        </details>
      )}
      {s.user.role === "owner" && section !== "factor" && (
        <>
          <details
            data-setting="backups"
            onToggle={(e) => {
              if (e.currentTarget.open)
                run(async () => {
                  list(await api("copies"));
                  await check();
                });
            }}
          >
            <summary>
              {desktop ? t("Back up and restore") : t("Server backups")}
            </summary>
            {!health && busy && (
              <section className="stack backup-health" aria-hidden="true">
                <strong>{t("Checking backups…")}</strong>
              </section>
            )}
            {health && (
              <section
                aria-label={t("Backup health")}
                className="stack backup-health"
              >
                <strong>
                  {plural(health.count, {
                    one: "{n} workspace backup",
                    other: "{n} workspace backups",
                  })}{" "}
                  ·{" "}
                  {t("{size} GiB free", {
                    size: decimal(health.free / 1073741824),
                  })}
                </strong>
                {health.low && (
                  <p role="alert">
                    {t(
                      "Low disk space. Free space on the workspace or backup drive before continuing.",
                    )}
                  </p>
                )}
                <MissingFiles missing={health.missing} />
                {health.latest ? (
                  <>
                    <small>
                      {t("Latest")} · {exactly(health.latest.modified)} ·{" "}
                      {decimal(health.latest.size / 1048576)} MiB
                    </small>
                    <button
                      disabled={busy}
                      onClick={() => run(() => check(true))}
                    >
                      {t("Test latest backup in isolation")}
                    </button>
                    {health.verified !== undefined && (
                      <p role="status">
                        {!health.verified
                          ? t("Restore test failed. Keep earlier backups.")
                          : health.whole === false
                            ? t(
                                "Restore test passed, but this backup lacks files that a project uses.",
                              )
                            : t("Restore test passed")}
                      </p>
                    )}
                  </>
                ) : (
                  <small>
                    {t("Create your first backup before making major changes.")}
                  </small>
                )}
              </section>
            )}
            <p>
              {t(
                "Snapshots include all projects and images. Restore affects the open project only.",
              )}{" "}
              {desktop
                ? t(
                    "The app makes a safety copy before restoring and keeps the newest 20 manual or pre-restore copies.",
                  )
                : t(
                    "The server keeps a daily copy and the newest 20 manual or pre-restore copies.",
                  )}
            </p>
            {!desktop && (
              <label>
                {t("Owner password")}
                <input
                  type="password"
                  value={backupPassword}
                  autoComplete="current-password"
                  onChange={(e) => setBackupPassword(e.target.value)}
                />
              </label>
            )}
            <button
              disabled={busy || (!desktop && !backupPassword)}
              onClick={() => copy()}
            >
              {t("Create backup")}
            </button>
            {preview && (
              <section className="stack">
                <h3>
                  {preview.project.title} · {preview.name}
                </h3>
                <small>
                  {t("Verified SQLite copy")} ·{" "}
                  {plural(outline(preview.project).length, {
                    one: "{n} scene",
                    other: "{n} scenes",
                  })}
                </small>
                <Compare
                  before={preview.project}
                  after={s.p}
                  gameTools={s.gameTools}
                />
                {outline(preview.project).map(({ scene }, i) => {
                  const current = s.rows.find(
                    (r) => r.scene.id === scene.id,
                  )?.scene;
                  if (
                    current &&
                    current.body === scene.body &&
                    current.html === scene.html
                  )
                    return null;
                  return (
                    <details key={scene.id}>
                      <summary>
                        {scene.title || t("Scene {n}", { n: i + 1 })} ·{" "}
                        {current
                          ? t("changed")
                          : t("deleted · recover in first chapter")}
                      </summary>
                      <p className="preserve">{sceneText(scene)}</p>
                      <button
                        disabled={busy || (!desktop && !backupPassword)}
                        onClick={() => copy(preview.name, scene.id)}
                      >
                        {t("Restore scene text")}
                      </button>
                    </details>
                  );
                })}
                <button onClick={() => show(undefined)}>
                  {t("Close preview")}
                </button>
              </section>
            )}
            {files.map((f) => (
              <div key={f} className="flow">
                <small>{f}</small>
                <button
                  disabled={busy || (!desktop && !backupPassword)}
                  onClick={() =>
                    run(async () => {
                      show(undefined);
                      show({
                        name: f,
                        project: await api("copies/preview", "POST", {
                          name: f,
                          password: backupPassword,
                        }),
                      });
                    })
                  }
                >
                  {t("Verify and compare")}
                </button>
                <button
                  disabled={busy || (!desktop && !backupPassword)}
                  onClick={() => copy(f)}
                >
                  {t("Restore project")}
                </button>
                <button
                  className="danger"
                  disabled={busy || (!desktop && !backupPassword)}
                  onClick={() => remove(f)}
                >
                  {t("Delete")}
                </button>
              </div>
            ))}
          </details>
          <AuditLog busy={busy} run={run} />
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

// What the audit log calls an event. Its details stay as they were recorded.
// i18n
const events = [
  "Access token",
  "Access tokens",
  "Account",
  "AI access",
  "AI endpoint",
  "Autosave",
  "Backup",
  "Check for new releases",
  "Closed shared draft",
  "Co-owners",
  "Comment",
  "Created",
  "Deleted project",
  "Import",
  "Invitation",
  "Off-site backups",
  "Passkey",
  "Passkey refused",
  "Passkeys",
  "Password",
  "Reader link",
  "Recovered",
  "Removed media",
  "Restore",
  "Sessions",
  "Shared draft",
  "Sign in",
  "Sign-in failed",
  "Signed out",
  "Snapshot",
  "Universe",
  "Uploaded",
  "Webhook",
];
/** "Autosave #12" in the language of the interface. */
function eventName(action: string) {
  const [name, revision] = action.split(" #");
  if (!events.includes(name)) return action;
  return t(name) + (revision ? " #" + revision : "");
}
type Entry = {
  id: number;
  stamp: number;
  actor: string;
  action: string;
  detail: string;
};
function AuditLog({
  busy,
  run,
}: {
  busy: boolean;
  run: (fn: () => Promise<void>) => Promise<void>;
}) {
  const [list, set] = useState<Entry[]>([]),
    [show, filter] = useState(""),
    [more, setMore] = useState(false);
  const load = (show: string, after: Entry[] = []) =>
    run(async () => {
      const query = new URLSearchParams({ show });
      if (after.length) query.set("before", String(after.at(-1)!.id));
      const page = await api<Entry[]>("audit?" + query);
      set([...after, ...page]);
      setMore(page.length === 200);
    });
  return (
    <details
      data-setting="audit"
      onToggle={(e) => {
        if (e.currentTarget.open) void load(show);
      }}
    >
      <summary>{t("Audit log")}</summary>
      <label>
        {t("Show")}
        <select
          value={show}
          onChange={(e) => {
            filter(e.target.value);
            void load(e.target.value);
          }}
        >
          <option value="">{t("Everything")}</option>
          <option value="account">{t("Sign-ins, accounts and backups")}</option>
          <option value="edits">{t("Project edits")}</option>
        </select>
      </label>
      {list.map((x) => (
        <section key={x.id}>
          <strong>
            {x.actor} · {eventName(x.action)}
          </strong>
          <p>{x.detail}</p>
          <small>{exactly(x.stamp)}</small>
        </section>
      ))}
      {!list.length && !busy && <p>{t("No entries.")}</p>}
      {more && (
        <button disabled={busy} onClick={() => void load(show, list)}>
          {t("Show older entries")}
        </button>
      )}
    </details>
  );
}
