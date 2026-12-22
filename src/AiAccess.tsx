import "./accounts.css";
import { useEffect, useState } from "react";
import { api } from "./store";
import { Group } from "./ui";

type Owner = {
  roles: { editor: boolean };
  daily: number;
  usage: { name: string; today: number; week: number; month: number }[];
};
type Own = { allowed: boolean; daily: number; used: number };

/** Who may use the models. Writers see their own count instead. */
export function AiAccess({ owner }: { owner: boolean }) {
  return owner ? <Rules /> : <OwnUse />;
}

function OwnUse() {
  const [info, set] = useState<Own>();
  useEffect(() => {
    api<Own>("ai-access")
      .then(set)
      .catch(() => {});
  }, []);
  if (!info) return null;
  return (
    <small>
      {!info.allowed
        ? "The workspace owner has not turned on AI for your role in this project."
        : info.daily
          ? `You have used ${info.used} of ${info.daily} AI requests today. The count starts again at 00:00 UTC.`
          : `You have sent ${info.used} AI ${info.used === 1 ? "request" : "requests"} today.`}
    </small>
  );
}

function Rules() {
  const [info, set] = useState<Owner>(),
    [editors, setEditors] = useState(true),
    [daily, setDaily] = useState("0"),
    [status, say] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  function show(next: Owner) {
    set(next);
    setEditors(next.roles.editor);
    setDaily(String(next.daily));
  }
  useEffect(() => {
    api<Owner>("ai-access")
      .then(show)
      .catch((e) => fail(e.message));
  }, []);
  async function save() {
    wait(true);
    fail("");
    say("");
    try {
      show(
        await api<Owner>("ai-access", "PUT", {
          roles: { editor: editors },
          daily: Number(daily),
        }),
      );
      say("Saved.");
    } catch (e: any) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <Group
      title="Who can use AI"
      name="ai-access"
      hint="Applies to local models and to models you share from an API. Your subscriptions stay yours alone. Viewers never use AI."
    >
      {!info && !error && <small>Loading…</small>}
      {info && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label>
            <input
              type="checkbox"
              checked={editors}
              onChange={(e) => setEditors(e.target.checked)}
            />
            Editors can use AI
          </label>
          <label>
            Requests per person and day · 0 for no limit
            <input
              type="number"
              min={0}
              max={100000}
              step={1}
              required
              disabled={!editors}
              value={daily}
              onChange={(e) => setDaily(e.target.value)}
            />
          </label>
          <button disabled={busy}>Save AI access</button>
        </form>
      )}
      {status && <small role="status">{status}</small>}
      {error && <p role="alert">{error}</p>}
      {info &&
        (info.usage.length ? (
          <table className="ai-usage">
            <caption>Assistant requests, without Workshop jobs</caption>
            <thead>
              <tr>
                <th scope="col">Writer</th>
                <th scope="col">Today</th>
                <th scope="col">7 days</th>
                <th scope="col">30 days</th>
              </tr>
            </thead>
            <tbody>
              {info.usage.map((x) => (
                <tr key={x.name}>
                  <th scope="row">{x.name}</th>
                  <td>{x.today.toLocaleString()}</td>
                  <td>{x.week.toLocaleString()}</td>
                  <td>{x.month.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <small>Nobody has sent an AI request in the last 30 days.</small>
        ))}
    </Group>
  );
}
