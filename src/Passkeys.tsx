import { useEffect, useState } from "react";
import type { Message } from "../shared/message";
import { confirm, create, unsupported } from "./passkey";
import { day, Outcome, useTask } from "./hosting";
import { api } from "./store";
import { ask } from "./ui";
import { t } from "./i18n";

type Key = {
  id: string;
  label: string;
  site: string;
  alone: boolean;
  synced: boolean;
  created: number;
  used: number | null;
};
type Reply = {
  on: boolean;
  site?: string;
  problem?: string;
  /** The same with its pattern, when it has values in it. */
  message?: Message;
  keys: Key[];
  needed: boolean;
};
type Factor = { enabled: boolean; passkeys: boolean; codes?: string[] };

/** The passkeys of the signed-in account, and two-step sign-in with them. */
export default function Passkeys({ owner }: { owner: boolean }) {
  const [open, toggle] = useState(false);
  return (
    <details
      data-setting="passkeys"
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary>{t("Passkeys")}</summary>
      {open && <Panel owner={owner} />}
    </details>
  );
}

function Panel({ owner }: { owner: boolean }) {
  const [reply, set] = useState<Reply>(),
    [factor, setFactor] = useState<Factor>(),
    [password, setPassword] = useState(""),
    [label, setLabel] = useState(""),
    [codes, setCodes] = useState<string[]>([]),
    [error, fail] = useState("");
  const task = useTask();
  const { busy } = task;
  async function load() {
    const [keys, state] = await Promise.all([
      api<Reply>("passkeys"),
      api<Factor>("factor"),
    ]);
    set(keys);
    setFactor(state);
  }
  useEffect(() => {
    load().catch((e) => fail(t(e)));
  }, []);
  async function run(work: () => Promise<string | void>) {
    await task.run(async () => {
      const message = await work();
      await load();
      return message;
    });
  }
  const add = () =>
    run(async () => {
      const options = await api("passkeys/options", "POST", { password });
      const passkey = await create(options);
      const added = await api<Key>("passkeys", "POST", { passkey, label });
      setLabel("");
      return added.alone
        ? t("Added {name}. You can sign in with it.", { name: added.label })
        : t(
            "Added {name}. This device can’t sign in by itself, so use it as the second step after your password.",
            { name: added.label },
          );
    });
  const second = (action: "passkeys" | "disable") =>
    run(async () => {
      const passkey = await confirm(await api("passkeys/check", "POST", {}));
      const next = await api<Factor>("factor", "POST", {
        action,
        password,
        passkey,
      });
      setPassword("");
      setCodes(next.codes ?? []);
      return next.enabled
        ? t("Two-step sign-in is on.")
        : t("Two-step sign-in is off.");
    });
  if (!reply || !factor)
    return error ? <p role="alert">{error}</p> : <small>{t("Loading…")}</small>;
  const problem = reply.problem
    ? t(reply.message ?? reply.problem)
    : unsupported(reply.site);
  const here = reply.keys.some((x) => x.site === reply.site) && !problem;
  return (
    <div className="stack passkeys">
      <p>
        {t(
          "A passkey signs you in with this device’s fingerprint, face or PIN, or with a security key. Your password and recovery codes keep working.",
        )}
      </p>
      {!reply.on && (
        <p>
          {owner
            ? t("Passkeys are turned off for this workspace.")
            : t("The workspace owner has not turned on passkeys.")}
        </p>
      )}
      {!reply.on && owner && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await api("server/features", "PUT", { passkeys: true });
              return t("Everyone with an account can add passkeys now.");
            })
          }
        >
          {t("Turn on passkeys")}
        </button>
      )}
      {problem && reply.on && <p role="note">{problem}</p>}
      {!!reply.keys.length && (
        <div role="list" aria-label={t("Your passkeys")} className="devices">
          {reply.keys.map((key) => (
            <Row
              key={key.id}
              item={key}
              site={reply.site}
              busy={busy}
              run={run}
            />
          ))}
        </div>
      )}
      {((reply.on && !problem) || here) && (
        <label>
          {t("Current password")}
          <input
            type="password"
            autoComplete="current-password"
            maxLength={256}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <small>{t("Needed for the changes below.")}</small>
        </label>
      )}
      {reply.on && !problem && (
        <form
          className="passkey-add"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <label>
            {t("Name of the new passkey")}
            <input
              maxLength={60}
              placeholder={t("My phone")}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
          <button disabled={busy || !password}>{t("Add a passkey")}</button>
        </form>
      )}
      {here && (
        <div className="stack" role="group" aria-label={t("Second step")}>
          <h4>{t("Second step")}</h4>
          <p>
            {!factor.enabled
              ? t(
                  "Your password alone still signs you in. You can have the workspace ask for a passkey after it.",
                )
              : factor.passkeys
                ? t(
                    "After your password, the workspace asks for a passkey or a recovery code.",
                  )
                : t(
                    "Two-step sign-in is on. A passkey works in place of the authenticator code.",
                  )}
          </p>
          <button
            type="button"
            disabled={busy || !password}
            onClick={() => void second(factor.enabled ? "disable" : "passkeys")}
          >
            {factor.enabled
              ? t("Turn off two-step sign-in")
              : t("Ask for a passkey after the password")}
          </button>
        </div>
      )}
      {!!codes.length && (
        <section aria-label={t("Recovery codes")}>
          {t(
            "Save these single-use recovery codes now. Each one replaces a passkey once, if you lose your devices.",
          )}
          <pre>{codes.join("\n")}</pre>
        </section>
      )}
      <Outcome task={task} />
    </div>
  );
}

function Row({
  item,
  site,
  busy,
  run,
}: {
  item: Key;
  site?: string;
  busy: boolean;
  run: (task: () => Promise<string | void>) => Promise<void>;
}) {
  const [name, edit] = useState<string>();
  const details = [
    t("Added {day}", { day: day(item.created) }),
    item.used ? t("used {day}", { day: day(item.used) }) : t("not used yet"),
    item.synced ? t("synced between your devices") : "",
    item.alone ? "" : t("second step only"),
    item.site === site ? "" : t("for {site}", { site: item.site }),
  ];
  return (
    <div className="settings-item" role="listitem">
      {name === undefined ? (
        <>
          <div>
            <strong>{item.label}</strong>
            <small>{details.filter(Boolean).join(" · ")}</small>
          </div>
          <div className="row">
            <button
              type="button"
              disabled={busy}
              aria-label={t("Rename {name}", { name: item.label })}
              onClick={() => edit(item.label)}
            >
              {t("Rename")}
            </button>
            <button
              type="button"
              disabled={busy}
              aria-label={t("Remove {name}", { name: item.label })}
              onClick={async () => {
                if (
                  await ask({
                    title: t("Remove {name}?", { name: item.label }),
                    body: t(
                      "It no longer signs you in here. Delete it on the device as well, or the device keeps offering it.",
                    ),
                    confirm: t("Remove passkey"),
                    danger: true,
                  })
                )
                  await run(async () => {
                    await api("passkeys", "DELETE", { id: item.id });
                    return t("Removed {name}.", { name: item.label });
                  });
              }}
            >
              {t("Remove")}
            </button>
          </div>
        </>
      ) : (
        <form
          className="passkey-add"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api("passkeys", "PATCH", { id: item.id, label: name });
              edit(undefined);
            });
          }}
        >
          <input
            aria-label={t("New name for {name}", { name: item.label })}
            autoFocus
            required
            maxLength={60}
            value={name}
            onChange={(e) => edit(e.target.value)}
          />
          <button disabled={busy}>{t("Save")}</button>
          <button type="button" onClick={() => edit(undefined)}>
            {t("Cancel")}
          </button>
        </form>
      )}
    </div>
  );
}
