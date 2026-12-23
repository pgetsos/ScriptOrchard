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
        (e) => fail(e.message),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  if (!info)
    return error ? (
      <>
        <p role="alert">{error}</p>
        <button type="button" onClick={() => void load()}>
          Try again
        </button>
      </>
    ) : (
      <small>Loading…</small>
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
        title="AI use"
        hint="Requests to the Assistant, without Workshop jobs."
        action={
          <button type="button" onClick={() => s.setView("Settings", "AI")}>
            Open AI settings
          </button>
        }
      >
        <Facts
          rows={[
            ["Today", total(info.ai, "today")],
            ["Last 7 days", total(info.ai, "week")],
            ["Last 30 days", total(info.ai, "month")],
          ]}
        />
      </Group>
    </>
  );
}

const total = (rows: Overview["ai"], key: "today" | "week" | "month") =>
  rows.reduce((sum, row) => sum + row[key], 0).toLocaleString();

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
    <Group title="This server" name="release">
      <Facts
        rows={[
          ["Version", info.version],
          [
            "Build",
            info.revision === "development" ? undefined : info.revision,
          ],
          ["Node.js", info.node],
          ["Running since", moment(info.started)],
        ]}
      />
      {available && (
        <p role="note">
          Script Orchard {available.version} is available.{" "}
          <a href={available.page} target="_blank" rel="noopener noreferrer">
            Read what is new
          </a>
        </p>
      )}
      <Switch
        title="Look for new releases once a day"
        note="Asks api.github.com for the number of the newest release. Nothing about this workspace is sent, and nothing is installed."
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
              ? `The last check failed. ${error}`
              : checked
                ? `Last check: ${moment(checked)}`
                : "Not checked yet."}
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
                  : "You have the newest release.";
              })
            }
          >
            Check now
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
      title="Storage"
      name="storage"
      hint="History holds every saved version, so it grows with the work on a project."
    >
      <Facts
        rows={[
          ["Database", bytes(database.size)],
          ["Free inside the database", bytes(database.spare)],
          ["Free on the drive", bytes(database.free)],
          ["Backups on this server", bytes(info.backups.size)],
        ]}
      />
      <table className="figures">
        <caption>Storage by project</caption>
        <thead>
          <tr>
            <th scope="col">Project</th>
            <th scope="col">Text</th>
            <th scope="col">History</th>
            <th scope="col">Media</th>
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
              <th scope="row">All projects</th>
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
      title="Backups on this server"
      name="backup-state"
      hint="Create, test and restore them under Workspace, Server backups."
    >
      {backups.failed && (
        <p role="alert">
          {`The scheduled backup of ${moment(backups.failed)} failed. The log of the server names the reason. Check that the backup folder is writable and has free space.`}
        </p>
      )}
      <MissingFiles missing={backups.missing} />
      <Facts
        rows={[
          [
            "Newest",
            backups.latest ? moment(backups.latest.modified) : "None yet",
          ],
          ["Number", backups.count.toLocaleString()],
          [
            "Schedule",
            backups.schedule === "off"
              ? "Turned off with BACKUP_SCHEDULE"
              : backups.schedule === "hourly"
                ? `Every hour, ${backups.keep} kept`
                : `Every day, ${backups.keep} kept`,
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
      title="Signed-in devices"
      name="devices"
      hint="People see and end their own sessions under Account."
    >
      <div role="list" className="devices">
        {people.map(({ name, devices, used }) => (
          <div className="settings-item" role="listitem" key={name}>
            <div>
              <strong>{name}</strong>
              <small>
                {!used
                  ? "Not signed in"
                  : devices === 1
                    ? `1 device, last used ${moment(used)}`
                    : `${devices} devices, last used ${moment(used)}`}
              </small>
            </div>
            {devices > (name === "owner" ? 1 : 0) && (
              <button
                type="button"
                disabled={task.busy}
                aria-label={
                  name === "owner"
                    ? "Sign out your other devices"
                    : `Sign out ${name} everywhere`
                }
                onClick={async () => {
                  if (
                    await ask(
                      name === "owner"
                        ? {
                            title: "Sign out your other devices?",
                            body: "This browser stays signed in. Unsynced edits on the others stay in their offline copies.",
                            confirm: "Sign out others",
                          }
                        : {
                            title: `Sign out ${name} everywhere?`,
                            body: "They can sign in again with their password. Unsynced edits stay in their offline copies.",
                            confirm: "Sign out",
                          },
                    )
                  )
                    await task.run(async () => {
                      const { ended } = await api("server/sign-out", "POST", {
                        name,
                      });
                      await load();
                      return ended === 1
                        ? "Signed out 1 device."
                        : `Signed out ${ended} devices.`;
                    });
                }}
              >
                Sign out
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
    <Group title="Ways into the workspace" name="access">
      {toggle(
        "passkeys",
        "Passkeys",
        "People add them under Account. When you turn this off, a passkey no longer signs in alone. It still works as the second step for those who set that up.",
      )}
      {toggle(
        "tokens",
        "Access tokens",
        "Programs read and write a project with them through the API. Writers create them under Account. Turning this off stops every token at once.",
      )}
      <Outcome task={task} />
    </Group>
  );
}
