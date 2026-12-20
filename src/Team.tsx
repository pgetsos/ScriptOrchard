import { useEffect, useState } from "react";
import { ask } from "./ui";
import { api, type Studio } from "./store";
import { activate, forget, isUnlocked } from "./offline";
import { ResetPassword } from "./Account";
export function LocalCopy({ s }: { s: Studio }) {
  const [phrase, set] = useState(""),
    [status, info] = useState("");
  if (window.orchardTemporarySession)
    return (
      <small>
        Offline writing is unavailable in this temporary window. Use a local
        workspace or open the hosted site in your browser.
      </small>
    );
  if (!window.isSecureContext || !("serviceWorker" in navigator))
    return (
      <small>
        Open the HTTPS site or Desktop Bridge to enable offline writing.
      </small>
    );
  return (
    <details>
      <summary>Offline writing</summary>
      <p>
        Save an encrypted copy of this project on this browser. Reopen it with
        your own offline passphrase. Changes sync when your connection and
        account are available.
      </p>
      {!isUnlocked() && (
        <>
          <input
            aria-label="Offline passphrase"
            type="password"
            placeholder="Offline passphrase · 12+ characters"
            value={phrase}
            onChange={(e) => set(e.target.value)}
          />
          <button
            onClick={async () => {
              try {
                if (!(await navigator.serviceWorker.getRegistration("/")))
                  throw Error(
                    "Offline tools are still loading. Reload this page while connected and try again.",
                  );
                await navigator.serviceWorker.ready;
                await activate(phrase);
                await s.cache();
                info("Offline writing enabled in this tab");
                set("");
              } catch (e: any) {
                info(e.message);
              }
            }}
          >
            Enable offline writing
          </button>
          <button
            onClick={async () => {
              try {
                await s.reopenOffline(phrase);
                s.show("");
              } catch (e: any) {
                info(e.message);
              }
            }}
          >
            Resume saved copy
          </button>
        </>
      )}
      <button
        className="danger"
        onClick={async () => {
          if (
            await ask({
              title: "Remove the offline copy?",
              body: "This browser’s encrypted copy is deleted. Unsynced edits may be lost.",
              confirm: "Remove copy",
              danger: true,
            })
          ) {
            await forget();
            info("Local copy removed");
          }
        }}
      >
        Remove offline copy
      </button>
      <small>{status}</small>
    </details>
  );
}
export function Team() {
  const [list, set] = useState<
      {
        name: string;
        role: string;
        projects: { id: string; title: string; role: string }[];
      }[]
    >([]),
    [error, fail] = useState("");
  useEffect(() => {
    api("accounts")
      .then(set)
      .catch((e) => fail(e.message));
  }, []);
  async function send(data: unknown) {
    try {
      set(await api("accounts", "POST", data));
      fail("");
    } catch (e: any) {
      fail(e.message);
    }
  }
  return (
    <details>
      <summary>Writer accounts</summary>
      <small>
        New writers start with access to this project only. Viewers can read and
        export. Signing out cannot remove copies already downloaded.
      </small>
      {list.map((x) => (
        <div className="flow" key={x.name}>
          <strong>{x.name}</strong>
          {x.projects.map((p) => (
            <label key={p.id}>
              {p.title}
              <select
                aria-label={x.name + " · " + p.title}
                value={p.role}
                onChange={(e) =>
                  send({
                    name: x.name,
                    permission: e.target.value,
                    project: p.id,
                  })
                }
              >
                <option value="none">No access</option>
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
              </select>
            </label>
          ))}
          <ResetPassword name={x.name} />
          <button
            className="danger"
            onClick={async () => {
              if (
                await ask({
                  title: "Revoke " + x.name + "?",
                  body: "The account and all its sessions are removed. This can’t be undone.",
                  confirm: "Revoke account",
                  danger: true,
                })
              )
                send({ name: x.name, remove: true });
            }}
          >
            Revoke
          </button>
        </div>
      ))}
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void send(Object.fromEntries(new FormData(e.currentTarget)));
          e.currentTarget.reset();
        }}
      >
        <input name="name" required placeholder="Username" autoComplete="off" />
        <input
          type="password"
          required
          minLength={16}
          name="password"
          autoComplete="new-password"
          placeholder="Account password · 16+ characters"
        />
        <select name="role">
          <option value="viewer">Viewer</option>
          <option value="editor">Editor</option>
        </select>
        <button>Add account</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
