import type { Notices } from "./ServerNotes";
import { api } from "./store";
import { notify } from "./ui";
import { t } from "./i18n";

const key = "backup-reminder";

/** Tells the owner about failed backups while they write, once a day. */
export async function remind() {
  const { backup, offsite } = await api<Notices>("notices");
  // Paused copies are a choice that Settings explains.
  if (!backup && (!offsite || offsite === "paused")) return;
  const today = new Date().toDateString();
  if (localStorage.getItem(key) === today) return;
  localStorage.setItem(key, today);
  notify(
    backup
      ? t("The last scheduled backup failed. Open Settings, then Server.")
      : t("Off-site backups are failing. Open Settings, then Server."),
    { tone: "error", seconds: 20 },
  );
}
