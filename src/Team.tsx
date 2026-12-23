import { useState, useSyncExternalStore } from "react";
import { ask } from "./ui";
import type { Studio } from "./store";
import {
  activate,
  forget,
  isUnlocked,
  offlineProblem,
  prepareOffline,
} from "./offline";
import { t } from "./i18n";
export function LocalCopy({ s }: { s: Studio }) {
  const [phrase, set] = useState(""),
    [status, info] = useState(""),
    [busy, wait] = useState(false);
  const problem = useSyncExternalStore(
    offlineProblem.subscribe,
    offlineProblem.get,
  );
  if (window.orchardTemporarySession)
    return (
      <small>
        {t(
          "Offline writing is unavailable in this temporary window. Use a local workspace or open the hosted site in your browser.",
        )}
      </small>
    );
  if (!window.isSecureContext || !("serviceWorker" in navigator))
    return (
      <small>
        {t("Open the HTTPS site or Desktop Bridge to enable offline writing.")}
      </small>
    );
  return (
    <details data-setting="offline">
      <summary>{t("Offline writing")}</summary>
      <p>
        {t(
          "Save an encrypted copy of this project on this browser. Reopen it with your own offline passphrase. Changes sync when your connection and account are available.",
        )}
      </p>
      {problem && status !== t(problem) && (
        <p role="alert">
          {t(problem)}{" "}
          <button
            disabled={busy}
            onClick={async () => {
              wait(true);
              info("");
              await prepareOffline().catch(() => {});
              wait(false);
            }}
          >
            {t("Try again")}
          </button>
        </p>
      )}
      {!isUnlocked() && (
        <>
          <input
            aria-label={t("Offline passphrase")}
            type="password"
            placeholder={t("Offline passphrase · 12+ characters")}
            value={phrase}
            onChange={(e) => set(e.target.value)}
          />
          <button
            disabled={busy}
            onClick={async () => {
              wait(true);
              info(t("Preparing offline writing…"));
              try {
                await prepareOffline();
                await activate(phrase);
                await s.cache();
                info(t("Offline writing enabled in this tab"));
                set("");
              } catch (e: any) {
                info(t(e));
              } finally {
                wait(false);
              }
            }}
          >
            {t("Enable offline writing")}
          </button>
          <button
            disabled={busy}
            onClick={async () => {
              try {
                await s.reopenOffline(phrase);
                s.show("");
              } catch (e: any) {
                info(t(e));
              }
            }}
          >
            {t("Resume saved copy")}
          </button>
        </>
      )}
      <button
        className="danger"
        onClick={async () => {
          if (
            await ask({
              title: t("Remove the offline copy?"),
              body: t(
                "This browser’s encrypted copy is deleted. Unsynced edits may be lost.",
              ),
              confirm: t("Remove copy"),
              danger: true,
            })
          ) {
            await forget();
            info(t("Local copy removed"));
          }
        }}
      >
        {t("Remove offline copy")}
      </button>
      <small role="status">{status}</small>
    </details>
  );
}
