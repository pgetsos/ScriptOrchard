import "./accounts.css";
import { useEffect, useState } from "react";
import { Outcome, useTask } from "./hosting";
import { api } from "./store";
import { ask } from "./ui";
import { ago, date } from "./dates";
import { plural, t } from "./i18n";

type Device = {
  id: string;
  device: string;
  /** Unknown for a device that signed in before this list existed. */
  created: number | null;
  used: number;
  current: boolean;
};
type Reply = { sessions: Device[]; idleDays: number };

/** The server writes down the last use every few minutes, so be no more exact. */
function lastUsed(time: number) {
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 10) return t("used just now");
  return t("used {ago}", {
    ago:
      minutes < 60
        ? ago(minutes, "minute")
        : minutes < 1440
          ? ago(Math.round(minutes / 60), "hour")
          : ago(Math.round(minutes / 1440), "day"),
  });
}

/** The devices signed in to this account, each with a way to end it. */
export function Sessions() {
  const [reply, set] = useState<Reply>(),
    [error, fail] = useState("");
  const task = useTask();
  const { busy } = task;
  useEffect(() => {
    api<Reply>("sessions")
      .then(set)
      .catch((e) => fail(t(e)));
  }, []);
  async function end(path: string, message: string) {
    await task.run(async () => {
      try {
        await api(path, "DELETE");
      } finally {
        set(await api<Reply>("sessions"));
      }
      return message;
    });
  }
  const others = reply?.sessions.filter((x) => !x.current).length;
  return (
    <div
      className="stack devices"
      role="group"
      aria-label={t("Signed-in devices")}
    >
      <h4>{t("Signed-in devices")}</h4>
      {!reply && !error && <small>{t("Loading…")}</small>}
      {reply && (
        <div role="list">
          {reply.sessions.map((x) => (
            <div className="settings-item" role="listitem" key={x.id}>
              <div>
                <strong>{x.device || t("Unknown device")}</strong>
                {x.current && " · " + t("this device")}
                <small>
                  {x.created
                    ? t("Signed in {date}", { date: date(x.created) }) + " · "
                    : x.current
                      ? ""
                      : t("Signed in before the last update") + " · "}
                  {lastUsed(x.used)}
                </small>
              </div>
              {!x.current && (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={
                    x.device
                      ? t("Sign out {name}", { name: x.device })
                      : t("Sign out unknown device")
                  }
                  onClick={() =>
                    void end(
                      "sessions/" + x.id,
                      x.device
                        ? t("Signed out {name}.", { name: x.device })
                        : t("Signed out the device."),
                    )
                  }
                >
                  {t("Sign out")}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {!!others && (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            if (
              await ask({
                title: t("Sign out other devices?"),
                body: t(
                  "Other browsers and the Desktop Bridge must sign in again. Unsynced edits there stay in their offline copies.",
                ),
                confirm: t("Sign out others"),
              })
            )
              await end("sessions", t("Signed out all other devices."));
          }}
        >
          {t("Sign out other devices")}
        </button>
      )}
      {!!reply?.idleDays && (
        <small>
          {plural(reply.idleDays, {
            one: "A device that is not used for {n} day signs in again. So does every device 30 days after signing in.",
            other:
              "A device that is not used for {n} days signs in again. So does every device 30 days after signing in.",
          })}
        </small>
      )}
      <Outcome task={task} />
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
