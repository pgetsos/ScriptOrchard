// Sends an encrypted copy of the workspace to storage outside this server
// after each daily backup, and keeps a chosen number of copies there.
import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { backup, type DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { MissingFiles } from "../shared/mediaItems.ts";
import { backupFiles, isScheduled } from "./backupFiles.ts";
import { encrypt } from "./encrypt.ts";
import { log } from "./log.ts";
import { audit } from "./migrate.ts";
import { moved, webAddress, type Outbound } from "./outbound.ts";
import type { Storage } from "./remote.ts";
import { s3 } from "./s3.ts";
import type { Secrets } from "./secrets.ts";
import { settings } from "./settings.ts";
import { logMissing, rehearse } from "./verification.ts";
import { webdav } from "./webdav.ts";
import { connection } from "../shared/connection.ts";
import { fill, problem } from "../shared/message.ts";

const HOUR = 3600000;
const text = (most: number) => z.string().trim().max(most);
const input = z.object({
  on: z.boolean(),
  kind: z.enum(["s3", "webdav"]),
  url: text(500),
  region: text(60).default(""),
  bucket: text(63).default(""),
  pathStyle: z.boolean().default(true),
  folder: text(200).default(""),
  keyId: text(200).default(""),
  user: text(200).default(""),
  allowPrivate: z.boolean().default(false),
  keep: z.number().int().min(1).max(365),
  /** Left out to keep what is saved. */
  secret: z.string().max(1000).optional(),
  passphrase: z.string().max(1000).optional(),
});
type Settings = Omit<z.infer<typeof input>, "secret" | "passphrase"> & {
  /** Tells copies of this workspace from those of others in one folder. */
  id: string;
  /** This database was restored somewhere else. The owner decides. */
  paused?: boolean;
};
type State = {
  sent?: { name: string; at: number; size: number };
  /** The daily backup that needs no sending any more. */
  daily?: string;
  failed?: { since: number; at: number; error: string };
  /** The last copy arrived, but something else needs a look. */
  warning?: string;
  /** Copies in the storage after the last one was sent. */
  copies?: number;
};

export const minPassphrase = 16;
const parts = { secret: "offsite", passphrase: "offsite-passphrase" };

/** Checks what the owner entered. Throws with a message for them. */
function parse(value: unknown) {
  const result = input.safeParse(value);
  if (!result.success)
    throw Error(
      result.error.issues[0]?.path[0] === "keep"
        ? "Keep between 1 and 365 copies."
        : "Check what you entered. Some of it is missing or too long.",
    );
  const next = result.data;
  const url = webAddress(next.url);
  next.url = url.href.replace(/\/+$/, "");
  next.folder = next.folder.replace(/^\/+|\/+$/g, "");
  if (next.kind === "s3") {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,61}[A-Za-z0-9]$/.test(next.bucket))
      throw Error("Enter the name of the bucket.");
    if (!/^[A-Za-z0-9-]{1,60}$/.test(next.region))
      throw Error(
        "Enter the region of the bucket, such as eu-central-1. Many services use us-east-1 or auto.",
      );
    if (!/^[\x21-\x7e]{1,200}$/.test(next.keyId) || /[/,]/.test(next.keyId))
      throw Error("Enter the access key ID.");
    if (
      !/^[\w. /-]*$/.test(next.folder) ||
      next.folder.split("/").some((x) => /^\.*$/.test(x) && next.folder)
    )
      throw Error(
        "Use letters, digits, spaces, dots, dashes and slashes for the folder.",
      );
    if (!next.pathStyle && !/[a-z]/i.test(url.hostname.replace(/^\[.*/, "")))
      throw Error(
        "A bucket can only be part of a host name, not of a number. Use the path instead.",
      );
  } else if (!next.user || /[:\x00-\x1f]/.test(next.user))
    throw Error("Enter the user name for this storage, without a colon.");
  return next;
}

export function offsite({
  db,
  dir,
  secrets,
  web,
  schedule,
  restored,
  wake,
  failed,
}: {
  db: DatabaseSync;
  /** The folder of the backups on this server. */
  dir: string;
  secrets: Secrets;
  web: Pick<Outbound, "send">;
  schedule: string;
  /** The database came from another data folder. */
  restored: boolean;
  /** Runs `due` soon. */
  wake: () => void;
  /** Told once when copies begin to fail. */
  failed: (error: string) => void;
}) {
  const { read, write, drop } = settings(db);
  const config = () => read<Settings>("offsite"),
    state = () => read<State>("offsite-state") ?? {};
  const update = (change: Partial<State>) =>
    write("offsite-state", { ...state(), ...change });
  let running = false,
    wanted: string | undefined;
  {
    const before = config();
    if (restored && before?.on && !before.paused)
      write("offsite", { ...before, paused: true });
  }
  const temporary = (end: string) =>
    join(dir, `.offsite-${randomBytes(6).toString("hex")}.${end}`);
  /** Left behind when the server was killed. */
  function sweep() {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const name of readdirSync(dir))
      if (/^\.offsite-[0-9a-f]{12}\./.test(name))
        rmSync(join(dir, name), { force: true });
  }

  function storage(from: Settings): Storage {
    const secret = secrets.get(parts.secret);
    if (!secret)
      throw Error(
        from.kind === "s3"
          ? "Enter the secret access key again. The saved one can’t be read."
          : "Enter the password of the storage again. The saved one can’t be read.",
      );
    return from.kind === "s3"
      ? s3({ ...from, endpoint: from.url, secret }, web)
      : webdav({ ...from, password: secret }, web);
  }
  const prefix = ({ id }: Settings) => `script-orchard-${id}-`;
  /** Copies of this workspace, the newest first. Other files are left alone. */
  const own = (from: Settings, files: Map<string, number>) =>
    [...files.keys()]
      .filter(
        (name) =>
          name.startsWith(prefix(from)) &&
          /^\d{8}T\d{6}Z\.sorchbk$/.test(name.slice(prefix(from).length)),
      )
      .sort()
      .reverse();

  /** Encrypts a finished copy, sends it and removes old ones. */
  async function send(from: Settings, file: string, signal: AbortSignal) {
    const passphrase = secrets.get(parts.passphrase);
    if (!passphrase)
      throw Error("Enter the passphrase again. The saved one can’t be read.");
    const place = storage(from),
      { size } = statSync(file),
      space = statfsSync(dir);
    if (space.bavail * space.bsize < size * 1.01 + 1e6)
      throw Error(
        "The backup folder has no room for the encrypted copy. Free some space there.",
      );
    const sealed = temporary("sorchbk");
    try {
      const length = await encrypt(file, sealed, passphrase, { signal });
      const at = Date.now();
      const stamp = new Date(at).toISOString().replace(/[-:]|\.\d+/g, "");
      const name = `${prefix(from)}${stamp}.sorchbk`;
      await place.put(name, sealed, signal);
      const done: State = { sent: { name, at, size: length } };
      try {
        const files = own(from, await place.list(signal)),
          first = files.indexOf(name);
        // A list without the new copy can't be trusted with deleting others.
        if (first < 0) throw Error("The storage doesn’t list the new copy.");
        // Names before it are from a clock that was ahead. They count as the
        // oldest, or they would stay for good and every new copy would go.
        const byAge = [...files.slice(first), ...files.slice(0, first)];
        for (const old of byAge.slice(from.keep))
          await place.remove(old, signal);
        done.copies = Math.min(files.length, from.keep);
      } catch (error) {
        signal.throwIfAborted();
        done.warning = fill(connection.older, {
          reason: (error as Error).message,
        });
      }
      return done;
    } finally {
      rmSync(sealed, { force: true });
    }
  }
  /** The newest scheduled backup on this server. */
  const newest = () => backupFiles(dir).find(isScheduled);

  async function due(signal: AbortSignal, now: number) {
    const from = config(),
      actor = wanted;
    wanted = undefined;
    if (!from) return;
    const daily = newest()?.name,
      last = state();
    if (!actor) {
      if (!from.on || from.paused || !daily || daily === last.daily) return;
      // Trying again every hour is enough, and never while the clock jumps.
      const wait = last.failed && now - last.failed.at;
      if (wait !== undefined && wait >= 0 && wait < HOUR) return;
    }
    running = true;
    const copy = actor ? temporary("sqlite") : join(dir, daily!);
    // For a daily backup they were logged when it was made.
    let missing: MissingFiles[] = [];
    try {
      sweep();
      if (actor) {
        await backup(db, copy);
        missing = await rehearse(copy);
      }
      const done = await send(from, copy, signal);
      // A copy from right now includes the last daily one.
      write("offsite-state", { ...done, daily });
      if (actor) audit(db, "*", actor, "Backup", "Sent off-site");
      log("info", "Off-site backup sent", { ...done.sent });
      if (missing.length) logMissing(done.sent!.name, missing);
      if (done.warning)
        log("warn", "Off-site backup needs attention", {
          reason: done.warning,
        });
    } catch (error) {
      if (signal.aborted) return;
      const { message } = error as Error;
      if (!last.failed) {
        audit(db, "*", "server", "Backup", "Off-site copy failed: " + message);
        failed(message);
      }
      update({
        failed: { since: last.failed?.since ?? now, at: now, error: message },
      });
      log("error", "Off-site backup failed", { reason: message });
    } finally {
      running = false;
      if (actor) rmSync(copy, { force: true });
    }
  }
  sweep();

  return {
    due,
    /** What the owner may see. Secrets are only named as saved or not. */
    status() {
      const from = config();
      return {
        settings: from && { ...from, id: undefined },
        secret: secrets.state(parts.secret),
        passphrase: secrets.state(parts.passphrase),
        scheduled: schedule !== "off",
        running: running || wanted !== undefined,
        ...state(),
        daily: undefined,
      };
    },
    save(value: unknown) {
      const { secret, passphrase, ...next } = parse(value),
        before = config();
      const other =
        !!before &&
        (before.kind !== next.kind ||
          moved(before.url, next.url) ||
          // The bucket is part of the host name, or was.
          before.pathStyle !== next.pathStyle);
      if (!secret && (other || secrets.state(parts.secret) !== "saved"))
        throw Error(
          other
            ? "Enter the secret again. It is not sent to another address than the one it was saved for."
            : next.kind === "s3"
              ? "Enter the secret access key."
              : "Enter the password for this storage.",
        );
      if (passphrase === undefined || passphrase === "") {
        if (secrets.state(parts.passphrase) !== "saved")
          throw Error("Choose a passphrase for the encryption.");
      } else if (passphrase.trim().length < minPassphrase)
        throw problem("Use a passphrase of at least {n} characters.", {
          n: minPassphrase,
        });
      if (secret) secrets.save(parts.secret, secret);
      // Spaces around it are easily lost on paper.
      if (passphrase) secrets.save(parts.passphrase, passphrase.trim());
      write("offsite", {
        ...next,
        id: before?.id ?? randomBytes(4).toString("hex"),
      } satisfies Settings);
      if (
        other ||
        before?.url !== next.url ||
        before.bucket !== next.bucket ||
        before.folder !== next.folder
      )
        drop("offsite-state");
      else update({ failed: undefined });
      if (next.on) wake();
    },
    /** Forgets the storage and its secrets. Copies there stay. */
    remove() {
      for (const name of Object.values(parts)) secrets.drop(name);
      drop("offsite");
      drop("offsite-state");
    },
    /** Stores, lists and deletes a small file. */
    async test(signal: AbortSignal) {
      const from = config();
      if (!from) throw Error("Save the storage first.");
      const place = storage(from),
        name = `${prefix(from)}test-${randomBytes(4).toString("hex")}.txt`,
        file = temporary("txt");
      try {
        writeFileSync(file, "Script Orchard tests this storage.\n");
        await place.put(name, file, signal);
        const listed = (await place.list(signal)).has(name);
        await place.remove(name, signal);
        if (!listed)
          throw Error("The storage doesn’t list the file that was just sent.");
      } finally {
        rmSync(file, { force: true });
      }
    },
    /** Sends a copy of the workspace as it is now, in the background. */
    now(actor: string) {
      if (!config()) throw Error("Save the storage first.");
      wanted = actor;
      wake();
    },
    /** Why copies are missing in the storage, for notices. */
    problem() {
      const from = config();
      if (!from?.on) return;
      if (from.paused) return "paused" as const;
      return state().failed;
    },
  };
}
