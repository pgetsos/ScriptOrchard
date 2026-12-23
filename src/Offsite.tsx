import { useCallback, useEffect, useState } from "react";
import {
  bytes,
  Facts,
  moment,
  Outcome,
  stored,
  Switch,
  useTask,
} from "./hosting";
import { api } from "./store";
import { ask, Group } from "./ui";
import { number, t } from "./i18n";

type Saved = {
  on: boolean;
  kind: "s3" | "webdav";
  url: string;
  region: string;
  bucket: string;
  pathStyle: boolean;
  folder: string;
  keyId: string;
  user: string;
  allowPrivate: boolean;
  keep: number;
  paused?: boolean;
};
type Kept = "none" | "saved" | "unreadable";
type Reply = {
  settings?: Saved;
  secret: Kept;
  passphrase: Kept;
  scheduled: boolean;
  running: boolean;
  sent?: { name: string; at: number; size: number };
  failed?: { since: number; at: number; error: string };
  warning?: string;
  copies?: number;
};
const empty: Saved = {
  on: true,
  kind: "s3",
  url: "",
  region: "",
  bucket: "",
  pathStyle: true,
  folder: "",
  keyId: "",
  user: "",
  allowPrivate: false,
  keep: 14,
};

/** Easy to copy by hand: no letters that look alike. About 145 bits. */
function suggestion() {
  const letters = "abcdefghjkmnpqrstuvwxyz23456789";
  const picked: string[] = [];
  while (picked.length < 30)
    for (const n of crypto.getRandomValues(new Uint8Array(40)))
      // Larger numbers would make some letters likelier than others.
      if (n < letters.length * 8 && picked.length < 30)
        picked.push(letters[n % letters.length]);
  return picked.join("").replace(/.{5}(?=.)/g, "$&-");
}

/** Encrypted copies of the workspace in storage outside this server. */
export function Offsite() {
  const [reply, set] = useState<Reply>(),
    [problem, fail] = useState(""),
    [saves, count] = useState(0);
  const task = useTask();
  const load = useCallback(
    () =>
      api<Reply>("server/offsite").then(
        (next) => {
          set(next);
          fail("");
        },
        (e) => fail(t(e)),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  const running = reply?.running;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [running, load]);
  const { settings, sent, failed } = reply ?? {};
  return (
    <Group
      title={t("Off-site backups")}
      name="offsite"
      hint={t(
        "After each daily backup, an encrypted copy of the whole workspace goes to storage somewhere else. It is encrypted before it leaves this server, and only your passphrase opens it.",
      )}
    >
      {!reply && !problem && <small>{t("Loading…")}</small>}
      {problem && <p role="alert">{problem}</p>}
      {settings?.paused && (
        <p role="alert">
          {t(
            "This workspace was restored from a backup, so it sends no copies yet. If it replaces the old server, save the storage again below. If the old server still runs, leave this as it is.",
          )}
        </p>
      )}
      {failed && (
        <p role="alert">
          {settings?.on && !settings.paused && reply?.scheduled
            ? t(
                "No copy has reached the storage since {time}. {reason} The server tries again every hour.",
                { time: moment(failed.since), reason: stored(failed.error) },
              )
            : t("No copy has reached the storage since {time}. {reason}", {
                time: moment(failed.since),
                reason: stored(failed.error),
              })}
        </p>
      )}
      {settings && !reply?.scheduled && (
        <p role="note">
          {t(
            "Daily backups are turned off on this server with BACKUP_SCHEDULE. Copies are sent only when you choose Send a copy now.",
          )}
        </p>
      )}
      {settings && (
        <>
          <Facts
            rows={[
              [t("Storage"), new URL(settings.url).host],
              [
                t("Last copy"),
                sent
                  ? `${moment(sent.at)}, ${bytes(sent.size)}`
                  : t("None sent yet"),
              ],
              [
                t("Copies there"),
                reply?.copies === undefined ? undefined : number(reply.copies),
              ],
              [
                t("After each daily backup"),
                settings.on ? t("Turned on") : t("Turned off"),
              ],
            ]}
          />
          {reply?.warning && <p role="note">{stored(reply.warning)}</p>}
          <div className="row">
            <button
              type="button"
              disabled={task.busy || running}
              onClick={() =>
                void task.run(async () => {
                  set(await api<Reply>("server/offsite/send", "POST", {}));
                })
              }
            >
              {running ? t("Sending a copy…") : t("Send a copy now")}
            </button>
            <button
              type="button"
              disabled={task.busy}
              onClick={() =>
                void task.run(async () => {
                  await api("server/offsite/test", "POST", {});
                  return t(
                    "The storage works. A small file was stored, listed and deleted.",
                  );
                })
              }
            >
              {task.busy ? t("Please wait…") : t("Test the storage")}
            </button>
          </div>
        </>
      )}
      <Outcome task={task} />
      {reply && (
        <Form
          // Closes after each change, and starts with what the server saved.
          key={saves}
          reply={reply}
          saved={(next, text) => {
            set(next);
            count(saves + 1);
            void task.run(async () => text);
          }}
        />
      )}
    </Group>
  );
}

function Form({
  reply,
  saved,
}: {
  reply: Reply;
  saved: (next: Reply, text: string) => void;
}) {
  const [next, edit] = useState<Saved>(reply.settings ?? empty),
    [secret, setSecret] = useState(""),
    [passphrase, setPassphrase] = useState(""),
    [password, setPassword] = useState("");
  const task = useTask();
  const change = (part: Partial<Saved>) => edit({ ...next, ...part });
  const field = (
    name: "url" | "region" | "bucket" | "folder" | "keyId" | "user",
    label: string,
    more: { placeholder?: string; note?: string; required?: boolean } = {},
  ) => (
    <label>
      {label}
      <input
        value={next[name]}
        required={more.required ?? true}
        placeholder={more.placeholder}
        type={name === "url" ? "url" : "text"}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={500}
        onChange={(e) => change({ [name]: e.target.value })}
      />
      {more.note && <small>{more.note}</small>}
    </label>
  );
  const kept = (state: Kept) =>
    state === "saved"
      ? t("Saved. Leave empty to keep it.")
      : state === "unreadable"
        ? t("The saved one can’t be read any more. Enter it again.")
        : undefined;
  const s3 = next.kind === "s3";
  return (
    <details>
      <summary>
        {reply.settings ? t("Change the storage") : t("Set up storage")}
      </summary>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void task.run(async () => {
            saved(
              await api<Reply>("server/offsite", "PUT", {
                ...next,
                paused: undefined,
                password,
                ...(secret ? { secret } : {}),
                ...(passphrase ? { passphrase } : {}),
              }),
              t("Saved. Test the storage before you rely on it."),
            );
          });
        }}
      >
        <label>
          {t("Kind of storage")}
          <select
            value={next.kind}
            onChange={(e) => change({ kind: e.target.value as Saved["kind"] })}
          >
            <option value="s3">{t("S3 bucket")}</option>
            <option value="webdav">
              {t("WebDAV folder, such as Nextcloud")}
            </option>
          </select>
        </label>
        {s3 ? (
          <>
            {field("url", t("Address of the service"), {
              placeholder: "https://s3.eu-central-1.amazonaws.com",
              note: t("Without the name of the bucket."),
            })}
            {field("region", t("Region"), {
              // not translated: the name of a region
              placeholder: "eu-central-1",
            })}
            {field("bucket", t("Bucket"))}
            {field("folder", t("Folder in the bucket (optional)"), {
              required: false,
            })}
            <Switch
              title={t("Put the bucket in the path")}
              note={t(
                "Most services accept this. Turn it off when yours expects the bucket at the start of the host name.",
              )}
              checked={next.pathStyle}
              change={(pathStyle) => change({ pathStyle })}
            />
            {field("keyId", t("Access key ID"))}
          </>
        ) : (
          <>
            {field("url", t("Address of the folder"), {
              placeholder:
                "https://cloud.example/remote.php/dav/files/me/Orchard",
              note: t("The folder is made if only the last part is missing."),
            })}
            {field("user", t("User name"))}
          </>
        )}
        <label>
          {s3
            ? t("Secret access key")
            : t("Password, or better an app password")}
          <input
            type="password"
            value={secret}
            autoComplete="off"
            maxLength={1000}
            required={reply.secret !== "saved"}
            onChange={(e) => setSecret(e.target.value)}
          />
          {kept(reply.secret) && <small>{kept(reply.secret)}</small>}
        </label>
        <label>
          {t("Passphrase for the encryption")}
          <input
            value={passphrase}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            minLength={16}
            maxLength={1000}
            required={reply.passphrase !== "saved"}
            onChange={(e) => setPassphrase(e.target.value)}
          />
          <small>
            {t(
              "Write it down and keep it away from this server. Nobody can open the copies without it. Copies that were sent before keep their old one.",
            )}
          </small>
          {kept(reply.passphrase) && <small>{kept(reply.passphrase)}</small>}
        </label>
        <button type="button" onClick={() => setPassphrase(suggestion())}>
          {t("Suggest a passphrase")}
        </button>
        <label>
          {t("Copies to keep there")}
          <input
            type="number"
            min={1}
            max={365}
            step={1}
            required
            value={next.keep}
            onChange={(e) => change({ keep: Number(e.target.value) })}
          />
          <small>
            {t(
              "Older copies of this workspace are deleted. Other files in the storage are left alone.",
            )}
          </small>
        </label>
        <Switch
          title={t("The storage is on my own network")}
          note={t(
            "Allows private addresses, and http for them. Leave it off for a service on the internet.",
          )}
          checked={next.allowPrivate}
          change={(allowPrivate) => change({ allowPrivate })}
        />
        <Switch
          title={t("Send a copy after each daily backup")}
          note={t(
            "When it can’t be sent, the server tries again every hour and tells you here.",
          )}
          checked={next.on}
          change={(on) => change({ on })}
        />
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
          <small>
            {t("Whoever sets this up receives the whole workspace.")}
          </small>
        </label>
        <div className="row">
          <button className="primary" disabled={task.busy}>
            {task.busy ? t("Please wait…") : t("Save storage")}
          </button>
          {reply.settings && (
            <button
              type="button"
              disabled={task.busy || !password}
              onClick={async () => {
                if (
                  await ask({
                    title: t("Stop off-site backups?"),
                    body: t(
                      "The address, the secret and the passphrase are removed from this server. Copies in the storage stay there.",
                    ),
                    confirm: t("Stop and remove"),
                    danger: true,
                  })
                )
                  await task.run(async () => {
                    saved(
                      await api<Reply>("server/offsite", "DELETE", {
                        password,
                      }),
                      t("The storage was removed."),
                    );
                  });
              }}
            >
              {t("Remove storage…")}
            </button>
          )}
        </div>
        <Outcome task={task} />
      </form>
    </details>
  );
}
