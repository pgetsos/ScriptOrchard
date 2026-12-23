import { useState } from "react";
import { ask } from "./ui";
import type { Studio } from "./store";
import { activate, forget, isUnlocked } from "./offline";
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
