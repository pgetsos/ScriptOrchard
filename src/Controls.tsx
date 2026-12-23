import { sceneText } from "../shared/text";
import { Compare } from "./Planning";
import type { MissingFiles as Missing } from "../shared/mediaItems";
import { outline, type Project } from "../shared/model";
import { useState } from "react";
import { MissingFiles } from "./hosting";
import { ask } from "./ui";
import { api, type Studio } from "./store";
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
          ? "Could not test this backup. Try again."
          : "Backup status is unavailable. Reopen this panel to refresh.",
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
      fail(e.message);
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
          title: "Disable two-step sign-in?",
          body: "You signed in with a recovery code. Set up a new authenticator after disabling the old one.",
          confirm: "Disable",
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
          ? "Restore this scene’s text?"
          : "Restore from " + name + "?",
        body: "A safety copy will be saved first. Account settings and shared Codex entries stay current.",
        confirm: scene ? "Restore scene text" : "Restore project",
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
          title: "Restore without some of its data?",
          body: e.message,
          confirm: "Restore anyway",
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
        title: "Delete " + name + "?",
        body: "The backup is removed permanently. This can’t be undone.",
        confirm: "Delete backup",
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
          onToggle={(e) => {
            if (e.currentTarget.open)
              run(async () => change(await api("factor")));
          }}
        >
          <summary>Two-step sign-in</summary>
          {factor.passkeys && (
            <p>
              The second step is a passkey. You can turn it off here with a
              recovery code, or under Passkeys with one of your devices.
            </p>
          )}
          {!desktop && (
            <label>
              Current password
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
              You signed in with a recovery code. You can disable the lost
              authenticator and set up a new one before closing the app.
            </p>
          )}
          {factor.codes?.length ? (
            <section>
              Save these single-use recovery codes now.
              <pre>{factor.codes.join("\n")}</pre>
            </section>
          ) : null}
          {factor.image && (
            <>
              <img alt="Authenticator QR code" src={factor.image} />
              <p>{factor.key}</p>
            </>
          )}
          {!factor.recovered && (factor.enabled || factor.image) && (
            <label>
              Code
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
              ? "Disable two-step sign-in"
              : factor.image
                ? "Verify and enable"
                : "Set up authenticator"}
          </button>
        </details>
      )}
      {s.user.role === "owner" && section !== "factor" && (
        <>
          <details
            onToggle={(e) => {
              if (e.currentTarget.open)
                run(async () => {
                  list(await api("copies"));
                  await check();
                });
            }}
          >
            <summary>
              {desktop ? "Back up and restore" : "Server backups"}
            </summary>
            {!health && busy && (
              <section className="stack backup-health" aria-hidden="true">
                <strong>Checking backups…</strong>
              </section>
            )}
            {health && (
              <section
                aria-label="Backup health"
                className="stack backup-health"
              >
                <strong>
                  {health.count} workspace{" "}
                  {health.count === 1 ? "backup" : "backups"} ·{" "}
                  {(health.free / 1073741824).toFixed(1)} GiB free
                </strong>
                {health.low && (
                  <p role="alert">
                    Low disk space. Free space on the workspace or backup drive
                    before continuing.
                  </p>
                )}
                <MissingFiles missing={health.missing} />
                {health.latest ? (
                  <>
                    <small>
                      Latest ·{" "}
                      {new Date(health.latest.modified).toLocaleString()} ·{" "}
                      {(health.latest.size / 1048576).toFixed(1)} MiB
                    </small>
                    <button
                      disabled={busy}
                      onClick={() => run(() => check(true))}
                    >
                      Test latest backup in isolation
                    </button>
                    {health.verified !== undefined && (
                      <p role="status">
                        {!health.verified
                          ? "Restore test failed. Keep earlier backups."
                          : health.whole === false
                            ? "Restore test passed, but this backup lacks files that a project uses."
                            : "Restore test passed"}
                      </p>
                    )}
                  </>
                ) : (
                  <small>
                    Create your first backup before making major changes.
                  </small>
                )}
              </section>
            )}
            <p>
              Snapshots include all projects and images. Restore affects the
              open project only.{" "}
              {desktop
                ? "The app makes a safety copy before restoring and keeps the newest 20"
                : "The server keeps a daily copy and the newest 20"}{" "}
              manual or pre-restore copies.
            </p>
            {!desktop && (
              <label>
                Owner password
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
              Create backup
            </button>
            {preview && (
              <section className="stack">
                <h3>
                  {preview.project.title} · {preview.name}
                </h3>
                <small>
                  Verified SQLite copy · {outline(preview.project).length}{" "}
                  scenes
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
                        {scene.title || "Scene " + (i + 1)} ·{" "}
                        {current
                          ? "changed"
                          : "deleted · recover in first chapter"}
                      </summary>
                      <p className="preserve">{sceneText(scene)}</p>
                      <button
                        disabled={busy || (!desktop && !backupPassword)}
                        onClick={() => copy(preview.name, scene.id)}
                      >
                        Restore scene text
                      </button>
                    </details>
                  );
                })}
                <button onClick={() => show(undefined)}>Close preview</button>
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
                  Verify and compare
                </button>
                <button
                  disabled={busy || (!desktop && !backupPassword)}
                  onClick={() => copy(f)}
                >
                  Restore project
                </button>
                <button
                  className="danger"
                  disabled={busy || (!desktop && !backupPassword)}
                  onClick={() => remove(f)}
                >
                  Delete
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
      onToggle={(e) => {
        if (e.currentTarget.open) void load(show);
      }}
    >
      <summary>Audit log</summary>
      <label>
        Show
        <select
          value={show}
          onChange={(e) => {
            filter(e.target.value);
            void load(e.target.value);
          }}
        >
          <option value="">Everything</option>
          <option value="account">Sign-ins, accounts and backups</option>
          <option value="edits">Project edits</option>
        </select>
      </label>
      {list.map((x) => (
        <section key={x.id}>
          <strong>
            {x.actor} · {x.action}
          </strong>
          <p>{x.detail}</p>
          <small>{new Date(x.stamp).toLocaleString()}</small>
        </section>
      ))}
      {!list.length && !busy && <p>No entries.</p>}
      {more && (
        <button disabled={busy} onClick={() => void load(show, list)}>
          Show older entries
        </button>
      )}
    </details>
  );
}
