import { useEffect, useState } from "react";
import { api, type Studio } from "./store";
import { moment } from "./dates";
import { Group } from "./ui";
import { T, t } from "./i18n";

export type Notices = {
  proxy: string | null;
  /** When the last scheduled backup failed. */
  backup?: number;
  offsite?: { since: number; at: number; error: string } | "paused";
};
/** What the owner should change about how the server is set up. */
export function ServerNotes({ s }: { s: Studio }) {
  const [notices, set] = useState<Notices>();
  useEffect(() => {
    api<Notices>("notices")
      .then(set)
      .catch(() => {});
  }, []);
  if (!notices) return null;
  const { proxy, backup, offsite } = notices;
  return (
    <>
      {(backup || offsite) && (
        <Group title={t("Backups need your attention")} name="backup-notice">
          {backup && (
            <p role="alert">
              {t(
                "The scheduled backup of {date} failed. Check that the backup folder is writable and has free space.",
                { date: moment(backup) },
              )}
            </p>
          )}
          {offsite && (
            <p role="alert">
              {offsite === "paused"
                ? t(
                    "This workspace was restored from a backup, so it sends no off-site copies yet.",
                  )
                : t("No off-site copy was sent since {date}.", {
                    date: moment(offsite.since),
                  }) +
                  " " +
                  t(offsite.error)}
            </p>
          )}
          <button type="button" onClick={() => s.setView("Settings", "Server")}>
            {t("Open Server settings")}
          </button>
        </Group>
      )}
      {proxy && (
        <Group title={t("Name your reverse proxy")} name="proxy">
          <p>
            <T
              text="Requests reach this server through a proxy at <1/>, but <2/> is not set. Until it is, all writers share one limit for sign-in attempts and the logs show the proxy’s address instead of theirs."
              parts={{ 1: <code>{proxy}</code>, 2: <code>TRUST_PROXY</code> }}
            />
          </p>
          <small>
            <T
              text="Set <1/> to that address, or to the number of proxies in front of the server, and restart it. If you run no proxy, you can ignore this."
              parts={{ 1: <code>TRUST_PROXY</code> }}
            />
          </small>
        </Group>
      )}
    </>
  );
}
