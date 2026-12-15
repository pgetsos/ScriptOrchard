import { useState } from "react";
import { ask } from "./ui";
import { api, type Studio } from "./store";
export function Controls({ s }: { s: Studio }) {
  const [backupPassword, setBackupPassword] = useState("");
  const [password, pw] = useState(""),
    [code, otp] = useState(""),
    [factor, change] = useState<{
      enabled?: boolean;
      image?: string;
      key?: string;
      codes?: string[];
    }>({}),
    [error, fail] = useState(""),
    [files, list] = useState<string[]>([]),
    [audit, logs] = useState<
      { stamp: number; actor: string; action: string; detail: string }[]
    >([]),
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
      change(await api("factor", "POST", { action, password, code }));
      otp("");
      if (action !== "setup") pw("");
    });
  }
  async function copy(name?: string) {
    if (
      name &&
      !(await ask({
        title: "Restore from " + name + "?",
        body: "A safety copy will be saved first. Account settings and shared Codex entries stay current.",
        confirm: "Restore project",
        danger: true,
      }))
    )
      return;
    run(async () => {
      const rev = await s.save();
      list(
        await api("copies", "POST", { password: backupPassword, name, rev }),
      );
      setBackupPassword("");
      if (name) location.reload();
    });
  }
  return (
    <>
      <details
        onToggle={(e) => {
          if (e.currentTarget.open)
            run(async () => change(await api("factor")));
        }}
      >
        <summary>Two-step sign-in</summary>
        <label>
          Current password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => pw(e.target.value)}
          />
        </label>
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
        {(factor.enabled || factor.image) && (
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
          disabled={busy || !password}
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
      {s.user.role === "owner" && (
        <>
          <details
            onToggle={(e) => {
              if (e.currentTarget.open)
                run(async () => list(await api("copies")));
            }}
          >
            <summary>Server backups</summary>
            <p>
              Snapshots include all projects and images. Restore affects the
              open project only.
            </p>
            <label>
              Owner password
              <input
                type="password"
                value={backupPassword}
                autoComplete="current-password"
                onChange={(e) => setBackupPassword(e.target.value)}
              />
            </label>
            <button disabled={busy || !backupPassword} onClick={() => copy()}>
              Create backup
            </button>
            {files.map((f) => (
              <div key={f} className="flow">
                <small>{f}</small>
                <button
                  disabled={busy || !backupPassword}
                  onClick={() => copy(f)}
                >
                  Restore project
                </button>
              </div>
            ))}
          </details>
          <details
            onToggle={(e) => {
              if (e.currentTarget.open)
                run(async () => logs(await api("audit")));
            }}
          >
            <summary>Audit log</summary>
            {audit.map((x, i) => (
              <section key={i}>
                <strong>
                  {x.actor} · {x.action}
                </strong>
                <p>{x.detail}</p>
                <small>{new Date(x.stamp).toLocaleString()}</small>
              </section>
            ))}
          </details>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
