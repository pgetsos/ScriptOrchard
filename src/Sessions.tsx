import "./accounts.css";
import { useEffect, useState } from "react";
import { api } from "./store";
import { ask } from "./ui";

type Device = {
  id: string;
  device: string;
  /** Unknown for a device that signed in before this list existed. */
  created: number | null;
  used: number;
  current: boolean;
};
type Reply = { sessions: Device[]; idleDays: number };

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
/** The server writes down the last use every few minutes, so be no more exact. */
function lastUsed(time: number) {
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 10) return "used just now";
  if (minutes < 60) return "used " + relative.format(-minutes, "minute");
  if (minutes < 1440)
    return "used " + relative.format(-Math.round(minutes / 60), "hour");
  return "used " + relative.format(-Math.round(minutes / 1440), "day");
}
const date = (time: number) =>
  new Date(time).toLocaleDateString(undefined, { dateStyle: "medium" });

/** The devices signed in to this account, each with a way to end it. */
export function Sessions() {
  const [reply, set] = useState<Reply>(),
    [status, say] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    api<Reply>("sessions")
      .then(set)
      .catch((e) => fail(e.message));
  }, []);
  async function end(path: string, message: string) {
    wait(true);
    fail("");
    say("");
    try {
      await api(path, "DELETE");
      say(message);
    } catch (e: any) {
      fail(e.message);
    }
    try {
      set(await api<Reply>("sessions"));
    } catch (e: any) {
      fail(e.message);
    }
    wait(false);
  }
  const others = reply?.sessions.filter((x) => !x.current).length;
  return (
    <div className="stack devices" role="group" aria-label="Signed-in devices">
      <h4>Signed-in devices</h4>
      {!reply && !error && <small>Loading…</small>}
      {reply && (
        <div role="list">
          {reply.sessions.map((x) => (
            <div className="settings-item" role="listitem" key={x.id}>
              <div>
                <strong>{x.device || "Unknown device"}</strong>
                {x.current && " · this device"}
                <small>
                  {x.created ? "Signed in " + date(x.created) + " · " : ""}
                  {x.current || x.created
                    ? lastUsed(x.used)
                    : "Signed in before the last update · " + lastUsed(x.used)}
                </small>
              </div>
              {!x.current && (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={"Sign out " + (x.device || "unknown device")}
                  onClick={() =>
                    void end(
                      "sessions/" + x.id,
                      "Signed out " + (x.device || "the device") + ".",
                    )
                  }
                >
                  Sign out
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
                title: "Sign out other devices?",
                body: "Other browsers and the Desktop Bridge must sign in again. Unsynced edits there stay in their offline copies.",
                confirm: "Sign out others",
              })
            )
              await end("sessions", "Signed out all other devices.");
          }}
        >
          Sign out other devices
        </button>
      )}
      {!!reply?.idleDays && (
        <small>
          A device that is not used for {reply.idleDays}{" "}
          {reply.idleDays === 1 ? "day" : "days"} signs in again. So does every
          device 30 days after signing in.
        </small>
      )}
      {status && <small role="status">{status}</small>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
