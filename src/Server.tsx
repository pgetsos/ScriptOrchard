import { useCallback, useEffect, useState } from "react";
import type { MissingFiles as Missing } from "../shared/mediaItems";
import {
  bytes,
  Facts,
  MissingFiles,
  moment,
  Outcome,
  Switch,
  useTask,
} from "./hosting";
import { MediaLibrary } from "./MediaLibrary";
import { Offsite } from "./Offsite";
import { api, type Studio } from "./store";
import { ask, Group } from "./ui";
import { Webhooks } from "./Webhooks";
import { number, plural, t } from "./i18n";

type Sum = { files: number; size: number };
type Person = { name: string; devices: number; used: number | null };
export type Overview = {
  version: string;
  revision: string;
  node: string;
  started: number;
  database: { size: number; spare: number; free: number };
  projects: {
    id: string;
    title: string;
    text: number;
    history: Sum;
    media: Sum;
  }[];
  people: Person[];
  backups: {
    schedule: "daily" | "hourly" | "off";
    keep: number;
    count: number;
    size: number;
    latest?: { name: string; modified: number; size: number };
    failed?: number;
    missing: Missing[];
  };
  ai: { name: string; today: number; week: number; month: number }[];
  features: Record<Feature, boolean>;
  updates: {
    on: boolean;
    checked?: number;
    error?: string;
    available?: { version: string; page: string };
  };
};
type Feature = "passkeys" | "tokens" | "updates";

/** How the server is doing, for its owner. */
export default function Server({ s }: { s: Studio }) {
  const [info, set] = useState<Overview>(),
    [error, fail] = useState("");
  const load = useCallback(
    () =>
      api<Overview>("server").then(
        (next) => {
          set(next);
          fail("");
        },
        (e) => fail(t(e)),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  if (!info)
    return error ? (
      <>
        <p role="alert">{error}</p>
        <button type="button" onClick={() => void load()}>
          {t("Try again")}
        </button>
      </>
    ) : (
      <small>{t("Loading…")}</small>
    );
  return (
    <>
      <Release info={info} load={load} />
      <Storage info={info} />
      <MediaLibrary projects={info.projects} changed={load} />
      <Backups info={info} />
      <Offsite />
      <Webhooks />
      <Devices people={info.people} load={load} />
      <Access info={info} load={load} />
      <Group
        title={t("AI use")}
        hint={t("Requests to the Assistant, without Workshop jobs.")}
        action={
          <button type="button" onClick={() => s.setView("Settings", "AI")}>
            {t("Open AI settings")}
          </button>
        }
      >
        <Facts
          rows={[
            [t("Today"), total(info.ai, "today")],
            [t("Last 7 days"), total(info.ai, "week")],
            [t("Last 30 days"), total(info.ai, "month")],
          ]}
        />
      </Group>
    </>
  );
}

const total = (rows: Overview["ai"], key: "today" | "week" | "month") =>
  number(rows.reduce((sum, row) => sum + row[key], 0));

function Release({
  info,
  load,
}: {
  info: Overview;
  load: () => Promise<void>;
}) {
  const task = useTask();
  const { available, checked, error, on } = info.updates;
  return (
    <Group title={t("This server")} name="release">
      <Facts
        rows={[
          [t("Version"), info.version],
          [
            t("Build"),
            info.revision === "development" ? undefined : info.revision,
          ],
          ["Node.js", info.node],
          [t("Running since"), moment(info.started)],
        ]}
      />
      {available && (
        <p role="note">
          {t("Script Orchard {version} is available.", {
            version: available.version,
          })}{" "}
          <a href={available.page} target="_blank" rel="noopener noreferrer">
            {t("Read what is new")}
          </a>
        </p>
      )}
      <Switch
        title={t("Look for new releases once a day")}
        note={t(
          "Asks api.github.com for the number of the newest release. Nothing about this workspace is sent, and nothing is installed.",
        )}
        checked={on}
        disabled={task.busy}
        change={(next) =>
          void task.run(async () => {
            await api("server/features", "PUT", { updates: next });
            if (next) await api("server/updates", "POST", {});
            await load();
          })
        }
      />
      {on && (
        <>
          <small>
            {error
              ? t("The last check failed. {reason}", { reason: t(error) })
              : checked
                ? t("Last check: {time}", { time: moment(checked) })
                : t("Not checked yet.")}
          </small>
          <button
            type="button"
            disabled={task.busy}
            onClick={() =>
              void task.run(async () => {
                const next = await api<Overview["updates"]>(
                  "server/updates",
                  "POST",
                  {},
                );
                await load();
                return next.error || next.available
                  ? ""
                  : t("You have the newest release.");
              })
            }
          >
            {t("Check now")}
          </button>
        </>
      )}
      <Outcome task={task} />
    </Group>
  );
}

function Storage({ info }: { info: Overview }) {
  const { database, projects } = info;
  const sum = (pick: (x: Overview["projects"][number]) => number) =>
    bytes(projects.reduce((all, x) => all + pick(x), 0));
  return (
    <Group
      title={t("Storage")}
      name="storage"
      hint={t(
        "History holds every saved version, so it grows with the work on a project.",
      )}
    >
      <Facts
        rows={[
          [t("Database"), bytes(database.size)],
          [t("Free inside the database"), bytes(database.spare)],
          [t("Free on the drive"), bytes(database.free)],
          [t("Backups on this server"), bytes(info.backups.size)],
        ]}
      />
      <table className="figures">
        <caption>{t("Storage by project")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("Project")}</th>
            <th scope="col">{t("Text")}</th>
            <th scope="col">{t("History", {}, "storage")}</th>
            <th scope="col">{t("Media")}</th>
          </tr>
        </thead>
        <tbody>
          {projects.map((x) => (
            <tr key={x.id}>
              <th scope="row">{x.title}</th>
              <td>{bytes(x.text)}</td>
              <td>{bytes(x.history.size)}</td>
              <td>{bytes(x.media.size)}</td>
            </tr>
          ))}
        </tbody>
        {projects.length > 1 && (
          <tfoot>
            <tr>
              <th scope="row">{t("All projects")}</th>
              <td>{sum((x) => x.text)}</td>
              <td>{sum((x) => x.history.size)}</td>
              <td>{sum((x) => x.media.size)}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </Group>
  );
}

function Backups({ info }: { info: Overview }) {
  const { backups } = info;
  return (
    <Group
      title={t("Backups on this server")}
      name="backup-state"
      hint={t("Create, test and restore them under Workspace, Server backups.")}
    >
      {backups.failed && (
        <p role="alert">
          {t(
            "The scheduled backup of {time} failed. The log of the server names the reason. Check that the backup folder is writable and has free space.",
            { time: moment(backups.failed) },
          )}
        </p>
      )}
      <MissingFiles missing={backups.missing} />
      <Facts
        rows={[
          [
            t("Newest"),
            backups.latest ? moment(backups.latest.modified) : t("None yet"),
          ],
          [t("Number", {}, "how many"), number(backups.count)],
          [
            t("Schedule", {}, "backups"),
            backups.schedule === "off"
              ? t("Turned off with BACKUP_SCHEDULE")
              : backups.schedule === "hourly"
                ? plural(backups.keep, {
                    one: "Every hour, {n} kept",
                    other: "Every hour, {n} kept",
                  })
                : plural(backups.keep, {
                    one: "Every day, {n} kept",
                    other: "Every day, {n} kept",
                  }),
          ],
        ]}
      />
    </Group>
  );
}

function Devices({
  people,
  load,
}: {
  people: Person[];
  load: () => Promise<void>;
}) {
  const task = useTask();
  return (
    <Group
      title={t("Signed-in devices")}
      name="devices"
      hint={t("People see and end their own sessions under Account.")}
    >
      <div role="list" className="devices">
        {people.map(({ name, devices, used }) => (
          <div className="settings-item" role="listitem" key={name}>
            <div>
              <strong>{name}</strong>
              <small>
                {!used
                  ? t("Not signed in")
                  : plural(
                      devices,
                      {
                        one: "{n} device, last used {time}",
                        other: "{n} devices, last used {time}",
                      },
                      { time: moment(used) },
                    )}
              </small>
            </div>
            {devices > (name === "owner" ? 1 : 0) && (
              <button
                type="button"
                disabled={task.busy}
                aria-label={
                  name === "owner"
                    ? t("Sign out your other devices")
                    : t("Sign out {name} everywhere", { name })
                }
                onClick={async () => {
                  if (
                    await ask(
                      name === "owner"
                        ? {
                            title: t("Sign out your other devices?"),
                            body: t(
                              "This browser stays signed in. Unsynced edits on the others stay in their offline copies.",
                            ),
                            confirm: t("Sign out others"),
                          }
                        : {
                            title: t("Sign out {name} everywhere?", { name }),
                            body: t(
                              "They can sign in again with their password. Unsynced edits stay in their offline copies.",
                            ),
                            confirm: t("Sign out"),
                          },
                    )
                  )
                    await task.run(async () => {
                      const { ended } = await api("server/sign-out", "POST", {
                        name,
                      });
                      await load();
                      return plural(ended, {
                        one: "Signed out {n} device.",
                        other: "Signed out {n} devices.",
                      });
                    });
                }}
              >
                {t("Sign out")}
              </button>
            )}
          </div>
        ))}
      </div>
      <Outcome task={task} />
    </Group>
  );
}

function Access({ info, load }: { info: Overview; load: () => Promise<void> }) {
  const task = useTask();
  const toggle = (name: Feature, title: string, note: string) => (
    <Switch
      title={title}
      note={note}
      checked={info.features[name]}
      disabled={task.busy}
      change={(next) =>
        void task.run(async () => {
          await api("server/features", "PUT", { [name]: next });
          await load();
        })
      }
    />
  );
  return (
    <Group title={t("Ways into the workspace")} name="access">
      {toggle(
        "passkeys",
        t("Passkeys"),
        t(
          "People add them under Account. When you turn this off, a passkey no longer signs in alone. It still works as the second step for those who set that up.",
        ),
      )}
      {toggle(
        "tokens",
        t("Access tokens"),
        t(
          "Programs read and write a project with them through the API. Writers create them under Account. Turning this off stops every token at once.",
        ),
      )}
      <Outcome task={task} />
    </Group>
  );
}
