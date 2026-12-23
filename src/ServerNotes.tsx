import { useEffect, useState } from "react";
import { api, type Studio } from "./store";
import { moment } from "./hosting";
import { Group } from "./ui";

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
        <Group title="Backups need your attention" name="backup-notice">
          {backup && (
            <p role="alert">
              {`The scheduled backup of ${moment(backup)} failed. Check that the backup folder is writable and has free space.`}
            </p>
          )}
          {offsite && (
            <p role="alert">
              {offsite === "paused"
                ? "This workspace was restored from a backup, so it sends no off-site copies yet."
                : `No off-site copy was sent since ${moment(offsite.since)}. ${offsite.error}`}
            </p>
          )}
          <button type="button" onClick={() => s.setView("Settings", "Server")}>
            Open Server settings
          </button>
        </Group>
      )}
      {proxy && (
        <Group title="Name your reverse proxy" name="proxy">
          <p>
            Requests reach this server through a proxy at <code>{proxy}</code>,
            but <code>TRUST_PROXY</code> is not set. Until it is, all writers
            share one limit for sign-in attempts and the logs show the proxy’s
            address instead of theirs.
          </p>
          <small>
            Set <code>TRUST_PROXY</code> to that address, or to the number of
            proxies in front of the server, and restart it. If you run no proxy,
            you can ignore this.
          </small>
        </Group>
      )}
    </>
  );
}
