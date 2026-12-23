import { useCallback, useEffect, useState } from "react";
import { moment, Outcome, ShownOnce, stored, Switch, useTask } from "./hosting";
import { api } from "./store";
import { ask, Group } from "./ui";
import { t } from "./i18n";

type Event =
  "scene.saved" | "chapter.finished" | "comment.added" | "backup.failed";
type Delivery = {
  id: string;
  event: Event | "test";
  created: number;
  due: number | null;
  attempts: number;
  sent: number | null;
  status: number | null;
  error: string | null;
};
type Hook = {
  id: string;
  label: string;
  shown: string;
  events: Event[];
  allowPrivate: boolean;
  state: "on" | "off" | "paused";
  readable: boolean;
  deliveries: Delivery[];
};
// i18n: title, note
const events: Record<Event, { title: string; note: string }> = {
  "scene.saved": {
    title: "A scene was saved",
    note: "One message after a minute without changes, with titles and word counts.",
  },
  "chapter.finished": {
    title: "A chapter was finished",
    note: "When its last scene gets the status Complete.",
  },
  "comment.added": {
    title: "A comment was added",
    note: "Without what it says.",
  },
  "backup.failed": {
    title: "A backup failed",
    note: "Backups on this server and off-site copies.",
  },
};
const names = Object.keys(events) as Event[];

/** Messages to other programs when something happens in the workspace. */
export function Webhooks() {
  const [hooks, set] = useState<Hook[]>(),
    [problem, fail] = useState(""),
    [secret, show] = useState<{ label: string; secret: string }>();
  const load = useCallback(
    () =>
      api<Hook[]>("server/webhooks").then(
        (next) => {
          set(next);
          fail("");
        },
        (e) => fail(t(e)),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  const saved = async (label: string, next?: string) => {
    if (next) show({ label, secret: next });
    await load();
  };
  return (
    <Group
      title={t("Webhooks")}
      name="webhooks"
      hint={t(
        "Tells another program when something happens here, for all projects. Messages have titles, names and numbers, never the text of a scene or comment.",
      )}
      action={
        <a
          href="https://github.com/pgetsos/ScriptOrchard/blob/master/docs/webhooks.md"
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("Read about webhooks")}
        </a>
      }
    >
      {!hooks && !problem && <small>{t("Loading…")}</small>}
      {problem && <p role="alert">{problem}</p>}
      {!!hooks?.length && (
        <div role="list" aria-label={t("Webhooks")} className="devices">
          {hooks.map((hook) => (
            <Item key={hook.id} hook={hook} saved={saved} load={load} />
          ))}
        </div>
      )}
      {secret && (
        <ShownOnce
          title={t("Signing secret")}
          text={t(
            "The program behind {name} needs this secret to check that a message came from here. It is shown only this once.",
            { name: secret.label },
          )}
          value={secret.secret}
          copy={t("Copy secret")}
          hide={t("Hide secret")}
          close={() => show(undefined)}
        />
      )}
      {hooks && (
        <Form
          key={hooks.length}
          summary={t("Add a webhook")}
          button={t("Add webhook")}
          saved={saved}
        />
      )}
    </Group>
  );
}

const outcome = (x: Delivery) => {
  if (x.sent) return t("Delivered {time}", { time: moment(x.sent) });
  if (x.due && !x.attempts) return t("Waiting");
  if (x.due)
    return t("{reason} The next attempt is {time}.", {
      reason: x.error ? stored(x.error) : "",
      time: moment(x.due),
    });
  return x.error ? stored(x.error) : t("Not sent");
};

function Item({
  hook,
  saved,
  load,
}: {
  hook: Hook;
  saved: (label: string, secret?: string) => Promise<void>;
  load: () => Promise<void>;
}) {
  const task = useTask(),
    [saves, count] = useState(0);
  const { id, label, deliveries } = hook;
  const last = deliveries.find((x) => x.event !== "test" && x.attempts);
  return (
    <div role="listitem" className="webhook">
      <div className="settings-item">
        <div>
          <strong>{label}</strong>
          <small>
            {[
              hook.shown,
              hook.events.map((x) => t(events[x].title)).join(", "),
              hook.state === "off" ? t("turned off") : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </div>
        <button
          type="button"
          disabled={task.busy}
          aria-label={t("Test {name}", { name: label })}
          onClick={() =>
            void task.run(async () => {
              try {
                await api("server/webhooks/test", "POST", { id });
              } finally {
                await load();
              }
              return t("The test message was delivered.");
            })
          }
        >
          {task.busy ? t("Please wait…") : t("Test")}
        </button>
      </div>
      <Outcome task={task} />
      {hook.state === "paused" && (
        <p role="alert">
          {t(
            "This workspace was restored from a backup, so this webhook is paused. If this server replaces the old one, save the webhook again below.",
          )}
        </p>
      )}
      {!hook.readable && (
        <p role="alert">
          {t("The saved address can’t be read any more. Enter it again below.")}
        </p>
      )}
      {hook.state === "on" && last && !last.sent && (
        <p role="alert">
          {t("The last message was not delivered. {reason}", {
            reason: outcome(last),
          })}
        </p>
      )}
      <details>
        <summary>{t("Last messages")}</summary>
        {deliveries.length ? (
          <table className="figures messages">
            <caption>{t("Messages to {name}", { name: label })}</caption>
            <thead>
              <tr>
                <th scope="col">{t("Event")}</th>
                <th scope="col">{t("Result")}</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((x) => (
                <tr key={x.id}>
                  <th scope="row">
                    {x.event === "test" ? t("Test") : t(events[x.event].title)}
                    <small>{moment(x.created)}</small>
                  </th>
                  <td>{outcome(x)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>{t("Nothing was sent yet.")}</p>
        )}
      </details>
      <Form
        // Closes after each change, and starts with what the server saved.
        key={saves}
        hook={hook}
        summary={t("Change {name}", { name: label })}
        button={t("Save webhook")}
        saved={async (label, secret) => {
          await saved(label, secret);
          count(saves + 1);
          void task.run(async () => t("Saved."));
        }}
      />
    </div>
  );
}

function Form({
  hook,
  summary,
  button,
  saved,
}: {
  hook?: Hook;
  summary: string;
  button: string;
  saved: (label: string, secret?: string) => Promise<void>;
}) {
  const [label, setLabel] = useState(hook?.label ?? ""),
    [url, setUrl] = useState(""),
    [chosen, choose] = useState<Event[]>(hook?.events ?? []),
    [allowPrivate, allow] = useState(hook?.allowPrivate ?? false),
    [on, turn] = useState(hook?.state !== "off"),
    [renew, replace] = useState(false),
    [password, setPassword] = useState("");
  const task = useTask();
  return (
    <details>
      <summary>{summary}</summary>
      <form
        className="stack"
        aria-label={summary}
        onSubmit={(e) => {
          e.preventDefault();
          void task.run(async () => {
            const { secret } = await api<{ secret?: string }>(
              "server/webhooks",
              hook ? "PUT" : "POST",
              {
                id: hook?.id,
                label,
                url: url || undefined,
                events: names.filter((x) => chosen.includes(x)),
                allowPrivate,
                on,
                renew,
                password,
              },
            );
            setPassword("");
            setUrl("");
            replace(false);
            await saved(label, secret);
            return t("Saved.");
          });
        }}
      >
        <label>
          {t("Name")}
          <input
            required
            maxLength={60}
            placeholder={t("Writing group chat")}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </label>
        <label>
          {t("Address")}
          <input
            type="url"
            required={!hook?.readable}
            maxLength={2000}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="https://example.org/hooks/orchard"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          {hook?.readable && (
            <small>
              {t("Leave empty to keep {address}", { address: hook.shown })}
            </small>
          )}
        </label>
        <fieldset className="scopes">
          <legend>{t("Send a message when")}</legend>
          {names.map((name) => (
            <Switch
              key={name}
              title={t(events[name].title)}
              note={t(events[name].note)}
              checked={chosen.includes(name)}
              change={(checked) =>
                choose(
                  checked
                    ? [...chosen, name]
                    : chosen.filter((x) => x !== name),
                )
              }
            />
          ))}
        </fieldset>
        <Switch
          title={t("The program is on my own network")}
          note={t(
            "Allows private addresses, and http for them. Leave it off for a service on the internet.",
          )}
          checked={allowPrivate}
          change={allow}
        />
        {hook && (
          <>
            <Switch
              title={t("Send messages")}
              note={t("Turning this off drops the messages that still wait.")}
              checked={on}
              change={turn}
            />
            <Switch
              title={t("Make a new signing secret")}
              note={t("The old one stops working at once.")}
              checked={renew}
              change={replace}
            />
          </>
        )}
        <label>
          {t("Your password")}
          <input
            type="password"
            autoComplete="current-password"
            required
            maxLength={256}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <div className="row">
          <button className="primary" disabled={task.busy || !chosen.length}>
            {task.busy ? t("Please wait…") : button}
          </button>
          {hook && (
            <button
              type="button"
              disabled={task.busy}
              onClick={async () => {
                if (
                  await ask({
                    title: t("Remove {name}?", { name: hook.label }),
                    body: t(
                      "It gets no more messages, and its list of messages is deleted.",
                    ),
                    confirm: t("Remove webhook"),
                    danger: true,
                  })
                )
                  await task.run(async () => {
                    await api("server/webhooks", "DELETE", { id: hook.id });
                    await saved(hook.label);
                  });
              }}
            >
              {t("Remove webhook…")}
            </button>
          )}
        </div>
        <Outcome task={task} />
      </form>
    </details>
  );
}
