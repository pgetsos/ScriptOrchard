import { useEffect, useState } from "react";
import { confirm, create, unsupported } from "./passkey";
import { day, Outcome, useTask } from "./hosting";
import { api } from "./store";
import { ask } from "./ui";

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
      <summary>Passkeys</summary>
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
    load().catch((e) => fail(e.message));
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
        ? "Added " + added.label + ". You can sign in with it."
        : "Added " +
            added.label +
            ". This device can’t sign in by itself, so use it as the second step after your password.";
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
        ? "Two-step sign-in is on."
        : "Two-step sign-in is off.";
    });
  if (!reply || !factor)
    return error ? <p role="alert">{error}</p> : <small>Loading…</small>;
  const problem = reply.problem ?? unsupported(reply.site);
  const here = reply.keys.some((x) => x.site === reply.site) && !problem;
  return (
    <div className="stack passkeys">
      <p>
        A passkey signs you in with this device’s fingerprint, face or PIN, or
        with a security key. Your password and recovery codes keep working.
      </p>
      {!reply.on && (
        <p>
          {owner
            ? "Passkeys are turned off for this workspace."
            : "The workspace owner has not turned on passkeys."}
        </p>
      )}
      {!reply.on && owner && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await api("server/features", "PUT", { passkeys: true });
              return "Everyone with an account can add passkeys now.";
            })
          }
        >
          Turn on passkeys
        </button>
      )}
      {problem && reply.on && <p role="note">{problem}</p>}
      {!!reply.keys.length && (
        <div role="list" aria-label="Your passkeys" className="devices">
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
          Current password
          <input
            type="password"
            autoComplete="current-password"
            maxLength={256}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <small>Needed for the changes below.</small>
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
            Name of the new passkey
            <input
              maxLength={60}
              placeholder="My phone"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
          <button disabled={busy || !password}>Add a passkey</button>
        </form>
      )}
      {here && (
        <div className="stack" role="group" aria-label="Second step">
          <h4>Second step</h4>
          <p>
            {!factor.enabled
              ? "Your password alone still signs you in. You can have the workspace ask for a passkey after it."
              : factor.passkeys
                ? "After your password, the workspace asks for a passkey or a recovery code."
                : "Two-step sign-in is on. A passkey works in place of the authenticator code."}
          </p>
          <button
            type="button"
            disabled={busy || !password}
            onClick={() => void second(factor.enabled ? "disable" : "passkeys")}
          >
            {factor.enabled
              ? "Turn off two-step sign-in"
              : "Ask for a passkey after the password"}
          </button>
        </div>
      )}
      {!!codes.length && (
        <section aria-label="Recovery codes">
          Save these single-use recovery codes now. Each one replaces a passkey
          once, if you lose your devices.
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
    "Added " + day(item.created),
    item.used ? "used " + day(item.used) : "not used yet",
    item.synced ? "synced between your devices" : "",
    item.alone ? "" : "second step only",
    item.site === site ? "" : "for " + item.site,
  ];
  return (
    <div className="settings-item" role="listitem">
      {name === undefined ? (
        <>
          <div>
            <strong>{item.label}</strong>
            <small>{details.filter(Boolean).join(" · ")}</small>
          </div>
          <button
            type="button"
            disabled={busy}
            aria-label={"Rename " + item.label}
            onClick={() => edit(item.label)}
          >
            Rename
          </button>
          <button
            type="button"
            disabled={busy}
            aria-label={"Remove " + item.label}
            onClick={async () => {
              if (
                await ask({
                  title: "Remove " + item.label + "?",
                  body: "It no longer signs you in here. Delete it on the device as well, or the device keeps offering it.",
                  confirm: "Remove passkey",
                  danger: true,
                })
              )
                await run(async () => {
                  await api("passkeys", "DELETE", { id: item.id });
                  return "Removed " + item.label + ".";
                });
            }}
          >
            Remove
          </button>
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
            aria-label={"New name for " + item.label}
            autoFocus
            required
            maxLength={60}
            value={name}
            onChange={(e) => edit(e.target.value)}
          />
          <button disabled={busy}>Save</button>
          <button type="button" onClick={() => edit(undefined)}>
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}
