import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, RotateCw } from "lucide-react";
import { findLockedCopy, lockedCopy } from "./offline";
import { useSaveStatus, type Studio } from "./store";
import { notify } from "./ui";
import { t } from "./i18n";

export function SaveButton({ s }: { s: Studio }) {
  const status = useSaveStatus(s);
  return (
    <button
      className="sync"
      onClick={s.saveNow}
      title={t("Save now")}
      data-sync={status}
      aria-label={t(status)}
    >
      {status === "Saved" ? <Check /> : <RotateCw />}
      <span>{t(status)}</span>
    </button>
  );
}
/**
 * Reads out that everything is saved after someone asks to save, or once a
 * problem is over. The status itself changes at every typing pause, so it is
 * not a live region. Problems have their own alert.
 */
export function SaveAnnouncer({ s }: { s: Studio }) {
  const status = useSaveStatus(s);
  const { requests } = s.store;
  const asked = useSyncExternalStore(requests.subscribe, requests.get);
  const [count, announce] = useState(0);
  const waiting = useRef(false),
    answered = useRef(asked);
  useEffect(() => {
    if (asked !== answered.current) waiting.current = true;
    answered.current = asked;
    if (status === "Unsaved" || status === "Saved offline")
      waiting.current = true;
    if (status !== "Saved" || !waiting.current) return;
    waiting.current = false;
    announce((n) => n + 1);
  }, [status, asked]);
  return (
    <div className="sr-only" role="status">
      {count > 0 && <span key={count}>{t("All changes saved")}</span>}
    </div>
  );
}
/**
 * The key of the encrypted copy is never stored, so each reload needs the
 * passphrase before the copy is kept up to date again.
 */
export function OfflineNotice({ s }: { s: Studio }) {
  const copy = useSyncExternalStore(lockedCopy.subscribe, lockedCopy.get);
  const [busy, wait] = useState(false),
    [error, fail] = useState("");
  useEffect(() => void findLockedCopy().catch(() => {}), []);
  if (!copy) return null;
  return (
    <form
      className="warning offline-notice"
      aria-label={t("Offline copy")}
      data-waiting={copy === "paused"}
      onSubmit={async (e) => {
        e.preventDefault();
        const phrase = String(new FormData(e.currentTarget).get("phrase"));
        wait(true);
        fail("");
        try {
          await s.reopenOffline(phrase);
          notify(t("Offline copy unlocked. New changes are saved to it."));
        } catch (e: any) {
          fail(t(e));
        } finally {
          wait(false);
        }
      }}
    >
      <span>
        {copy === "unsynced"
          ? t(
              "This browser has offline changes that aren’t synced yet. Enter your offline passphrase to sync them.",
            )
          : t(
              "Offline saving is paused in this tab. Enter your offline passphrase to turn it back on.",
            )}
      </span>
      <input
        name="phrase"
        type="password"
        required
        autoComplete="off"
        placeholder={t("Offline passphrase")}
        aria-label={t("Passphrase to unlock the offline copy")}
        aria-describedby={error ? "offline-notice-error" : undefined}
      />
      <button disabled={busy}>{busy ? t("Unlocking…") : t("Unlock")}</button>
      <button
        type="button"
        onClick={() => {
          lockedCopy.set("");
          s.open("Settings", "Project");
          s.setView("Settings:focus", "offline");
        }}
      >
        {t("Offline settings")}
      </button>
      <button type="button" onClick={() => lockedCopy.set("")}>
        {t("Not now")}
      </button>
      {error && (
        <span role="alert" id="offline-notice-error">
          {error}
        </span>
      )}
    </form>
  );
}
// On a fresh workspace, offer the sample project once.
