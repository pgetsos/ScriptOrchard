import "./accounts.css";
import { useEffect, useState } from "react";
import { api } from "./store";
import { Group } from "./ui";
import { number, plural, t } from "./i18n";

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
        ? t(
            "The workspace owner has not turned on AI for your role in this project.",
          )
        : info.daily
          ? t(
              "You have used {used} of {daily} AI requests today. The count starts again at 00:00 UTC.",
              { used: info.used, daily: info.daily },
            )
          : plural(info.used, {
              one: "You have sent {n} AI request today.",
              other: "You have sent {n} AI requests today.",
            })}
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
      .catch((e) => fail(t(e)));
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
      say(t("Saved."));
    } catch (e: any) {
      fail(t(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Group
      title={t("Who can use AI")}
      name="ai-access"
      hint={t(
        "Applies to local models and to models you share from an API. Your subscriptions stay yours alone. Viewers never use AI.",
      )}
    >
      {!info && !error && <small>{t("Loading…")}</small>}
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
            {t("Editors can use AI")}
          </label>
          <label>
            {t("Requests per person and day · 0 for no limit")}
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
          <button disabled={busy}>{t("Save AI access")}</button>
        </form>
      )}
      {status && <small role="status">{status}</small>}
      {error && <p role="alert">{error}</p>}
      {info &&
        (info.usage.length ? (
          <table className="ai-usage">
            <caption>{t("Assistant requests, without Workshop jobs")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("Writer")}</th>
                <th scope="col">{t("Today")}</th>
                <th scope="col">{t("7 days")}</th>
                <th scope="col">{t("30 days")}</th>
              </tr>
            </thead>
            <tbody>
              {info.usage.map((x) => (
                <tr key={x.name}>
                  <th scope="row">{x.name}</th>
                  <td>{number(x.today)}</td>
                  <td>{number(x.week)}</td>
                  <td>{number(x.month)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <small>
            {t("Nobody has sent an AI request in the last 30 days.")}
          </small>
        ))}
    </Group>
  );
}
