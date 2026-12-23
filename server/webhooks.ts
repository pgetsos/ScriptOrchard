// Tells other programs that something happened, by sending a signed message to
// an address the owner entered. Messages carry titles, account names and
// numbers, never the text of scenes or comments. They follow the Standard
// Webhooks convention, so ready-made libraries can check them.
// docs/webhooks.md describes them.
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { outline, type Project } from "../shared/model.ts";
import { wordCount } from "../shared/text.ts";
import { log } from "./log.ts";
import { webAddress, type Outbound } from "./outbound.ts";
import type { Secrets } from "./secrets.ts";
import { connection } from "../shared/connection.ts";
import { fill, problem } from "../shared/message.ts";

export const webhookEvents = [
  "scene.saved",
  "chapter.finished",
  "comment.added",
  "backup.failed",
] as const;
export type WebhookEvent = (typeof webhookEvents)[number];
/** One save in one project, as `store.watch` reports it. */
export type Saved = {
  book: string;
  rev: number;
  label: string;
  actor: string;
  before: Project;
  project: Project;
};

const MINUTE = 60000;
export const webhookLimits = {
  hooks: 10,
  /** Messages that wait for one address. */
  waiting: 100,
  /** Finished ones that stay in the list. */
  kept: 50,
  /** Things one message names. */
  listed: 200,
  age: 3 * 86400000,
};
/** How long to wait after each failed attempt. After the last it gives up. */
export const retries = [1, 5, 30, 120, 720].map((x) => x * MINUTE);
/** Writing is saved every few seconds. One message covers all of it. */
const quiet = MINUTE,
  longest = 10 * MINUTE;

const input = z.object({
  label: z.string().trim().min(1).max(60),
  url: z.string().trim().max(2000).optional(),
  events: z.array(z.enum(webhookEvents)).min(1).max(webhookEvents.length),
  allowPrivate: z.boolean(),
  on: z.boolean().default(true),
  /** Replaces the secret behind the signatures. */
  renew: z.boolean().default(false),
});
type State = "on" | "off" | "paused";
type Hook = {
  id: string;
  label: string;
  /** The address without the part that can hold a secret. */
  shown: string;
  events: WebhookEvent[];
  allowPrivate: boolean;
  state: State;
  failures: number;
  rest: number;
};
type Row = {
  id: string;
  event: string;
  body: string;
  created: number;
  attempts: number;
};

export function webhookTables(db: DatabaseSync) {
  db.exec(`
CREATE TABLE IF NOT EXISTS webhooks(id TEXT PRIMARY KEY,label TEXT NOT NULL,shown TEXT NOT NULL,events TEXT NOT NULL,private INTEGER NOT NULL,state TEXT NOT NULL,created INTEGER NOT NULL,failures INTEGER NOT NULL DEFAULT 0,rest INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS webhook_deliveries(id TEXT PRIMARY KEY,hook TEXT NOT NULL,event TEXT NOT NULL,book TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL,due INTEGER,attempts INTEGER NOT NULL DEFAULT 0,sent INTEGER,status INTEGER,error TEXT);
CREATE INDEX IF NOT EXISTS webhook_order ON webhook_deliveries(hook,created);
CREATE TRIGGER IF NOT EXISTS webhook_removed AFTER DELETE ON webhooks BEGIN DELETE FROM webhook_deliveries WHERE hook=old.id; END;
CREATE TRIGGER IF NOT EXISTS webhook_project AFTER DELETE ON books BEGIN DELETE FROM webhook_deliveries WHERE book=old.id; END;
`);
}

/** The signature of a message, for the header webhook-signature. */
export const signature = (
  secret: string,
  id: string,
  seconds: number,
  body: string,
) =>
  "v1," +
  createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64"))
    .update(`${id}.${seconds}.${body}`)
    .digest("base64");

const complete = (chapter: Project["acts"][0]["chapters"][0]) =>
  chapter.scenes.length > 0 &&
  chapter.scenes.every((scene) => scene.status === "Complete");

/** What a save means for those who listen. */
export function happened(
  { before, project, label }: Saved,
  wanted: (event: WebhookEvent) => boolean,
) {
  const found: { event: WebhookEvent; data: Record<string, unknown[]> }[] = [];
  // Earlier text that comes back is not somebody writing.
  if (label === "Import" || label === "Restore") return found;
  const now = outline(project),
    then = outline(before);
  if (wanted("scene.saved")) {
    const old = new Map(then.map(({ scene }) => [scene.id, scene]));
    const scenes = now
      .map(({ scene }) => scene)
      .filter((scene) => {
        const was = old.get(scene.id);
        return (
          !was ||
          (was !== scene &&
            (was.body !== scene.body ||
              was.title !== scene.title ||
              was.status !== scene.status))
        );
      })
      .slice(0, webhookLimits.listed)
      .map((scene) => ({
        id: scene.id,
        title: scene.title,
        status: scene.status || null,
        words: wordCount(scene),
      }));
    if (scenes.length) found.push({ event: "scene.saved", data: { scenes } });
  }
  if (wanted("chapter.finished")) {
    const open = new Set(
      before.acts
        .flatMap((act) => act.chapters)
        .filter((chapter) => !complete(chapter))
        .map((chapter) => chapter.id),
    );
    const chapters = project.acts
      .flatMap((act) => act.chapters)
      .filter((chapter) => open.has(chapter.id) && complete(chapter))
      .slice(0, webhookLimits.listed)
      .map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        scenes: chapter.scenes.length,
        words: chapter.scenes.reduce((sum, x) => sum + wordCount(x), 0),
      }));
    if (chapters.length)
      found.push({ event: "chapter.finished", data: { chapters } });
  }
  if (wanted("comment.added")) {
    const old = new Set(
      then.flatMap(({ scene }) => (scene.comments ?? []).map((x) => x.id)),
    );
    const comments = now
      .flatMap(({ scene }) =>
        (scene.comments ?? [])
          .filter((x) => !old.has(x.id))
          .map((x) => ({
            id: x.id,
            scene: { id: scene.id, title: scene.title },
          })),
      )
      .slice(0, webhookLimits.listed);
    if (comments.length)
      found.push({ event: "comment.added", data: { comments } });
  }
  return found;
}

const messageId = () => "msg_" + randomUUID();

export function webhooks({
  db,
  secrets,
  web,
  restored,
  wake,
}: {
  db: DatabaseSync;
  secrets: Secrets;
  web: Pick<Outbound, "send">;
  /** The database came from another data folder. */
  restored: boolean;
  /** Runs `due` soon. */
  wake: () => void;
}) {
  webhookTables(db);
  // Two servers with the same workspace must not both report.
  if (restored) db.exec("UPDATE webhooks SET state='paused' WHERE state='on'");
  const place = (id: string) => "webhook:" + id;
  const hooks = (): Hook[] =>
    db
      .prepare("SELECT * FROM webhooks ORDER BY created,id")
      .all()
      .map((row) => ({
        id: String(row.id),
        label: String(row.label),
        shown: String(row.shown),
        events: String(row.events).split(",") as WebhookEvent[],
        allowPrivate: !!row.private,
        state: row.state as State,
        failures: Number(row.failures),
        rest: Number(row.rest),
      }));
  // Asked for at every save, so it is not read from the database each time.
  let known = hooks();
  const refresh = () => (known = hooks());
  const target = (id: string) => {
    const text = secrets.get(place(id));
    return text
      ? (JSON.parse(text) as { url: string; secret: string })
      : undefined;
  };
  function insert(
    hook: string,
    event: string,
    book: string,
    data: object,
    now: number,
    due: number | null,
  ) {
    const id = messageId();
    const body = JSON.stringify({
      type: event,
      timestamp: new Date(now).toISOString(),
      data,
    });
    db.prepare(
      "INSERT INTO webhook_deliveries(id,hook,event,book,body,created,due) VALUES(?,?,?,?,?,?,?)",
    ).run(id, hook, event, book, body, now, due);
    return { id, event, body, created: now, attempts: 0 };
  }
  /** Messages on their way. What happens meanwhile goes into another one. */
  const sending = new Set<string>();
  /** Adds scenes to a message that has not been sent yet. */
  function merge(hook: string, book: string, data: any, now: number) {
    const row = db
      .prepare(
        "SELECT id,body,created FROM webhook_deliveries WHERE hook=? AND book=? AND event='scene.saved' AND due IS NOT NULL AND attempts=0",
      )
      .all(hook, book)
      .find((x) => !sending.has(String(x.id)));
    if (!row) return false;
    const earlier = JSON.parse(String(row.body)).data;
    const scenes = new Map(
      [...earlier.scenes, ...data.scenes].map((x: any) => [x.id, x]),
    );
    const body = JSON.stringify({
      type: "scene.saved",
      timestamp: new Date(now).toISOString(),
      data: {
        ...data,
        scenes: [...scenes.values()].slice(0, webhookLimits.listed),
      },
    });
    // With an id of its own: one that was cut off by a restart may have arrived,
    // and receivers skip an id that they know.
    db.prepare(
      "UPDATE webhook_deliveries SET id=?,body=?,due=? WHERE id=?",
    ).run(
      messageId(),
      body,
      Math.min(now + quiet, Number(row.created) + longest),
      row.id!,
    );
    return true;
  }
  /** Keeps the list short, also while nobody answers. */
  function tidy(hook: string, now: number) {
    db.prepare(
      `UPDATE webhook_deliveries SET due=NULL,body='',error=coalesce(error,'Too many messages were waiting.') WHERE hook=? AND due IS NOT NULL AND (created<? OR id NOT IN (
        SELECT id FROM webhook_deliveries WHERE hook=? AND due IS NOT NULL ORDER BY created DESC,rowid DESC LIMIT ?))`,
    ).run(hook, now - webhookLimits.age, hook, webhookLimits.waiting);
    db.prepare(
      `DELETE FROM webhook_deliveries WHERE hook=? AND due IS NULL AND id NOT IN (
        SELECT id FROM webhook_deliveries WHERE hook=? AND due IS NULL ORDER BY created DESC,rowid DESC LIMIT ?)`,
    ).run(hook, hook, webhookLimits.kept);
  }
  function emit(
    event: WebhookEvent,
    data: object,
    book = "",
    now = Date.now(),
  ) {
    let soon = false;
    for (const { id, state, events } of known) {
      if (state !== "on" || !events.includes(event)) continue;
      const scene = event === "scene.saved";
      if (scene && merge(id, book, data, now)) continue;
      insert(id, event, book, data, now, scene ? now + quiet : now);
      tidy(id, now);
      soon ||= !scene;
    }
    if (soon) wake();
  }

  /** Sends one message and writes down how it went. */
  async function deliver(hook: Hook, row: Row, signal: AbortSignal) {
    let status: number | null = null,
      error: string | null = null;
    sending.add(row.id);
    try {
      const to = target(hook.id);
      if (!to)
        throw Error("Enter the address again. The saved one can’t be read.");
      const seconds = Math.floor(Date.now() / 1000);
      const answer = await web.send({
        url: new URL(to.url),
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "webhook-id": row.id,
          "webhook-timestamp": String(seconds),
          "webhook-signature": signature(to.secret, row.id, seconds, row.body),
        },
        body: Buffer.from(row.body),
        allowPrivate: hook.allowPrivate,
        timeout: 15000,
        // Nothing in the answer matters but its status.
        most: 1024,
        signal,
      });
      status = answer.status;
      if (status >= 300 && status < 400)
        // i18n
        error = "The address redirects. Enter the one it leads to.";
      else if (status < 200 || status >= 400)
        error = fill(connection.status, { status: String(status) });
    } catch (cause) {
      // Stopping the server is not a failure. The next start sends it.
      if (signal.aborted) return false;
      error = (cause as Error).message;
    } finally {
      sending.delete(row.id);
    }
    const now = Date.now(),
      attempts = row.attempts + 1;
    if (!error) {
      db.prepare(
        "UPDATE webhook_deliveries SET due=NULL,body='',attempts=?,sent=?,status=?,error=NULL WHERE id=?",
      ).run(attempts, now, status, row.id);
      db.prepare("UPDATE webhooks SET failures=0,rest=0 WHERE id=?").run(
        hook.id,
      );
      return true;
    }
    const wait = row.event === "test" ? undefined : retries[attempts - 1];
    db.prepare(
      "UPDATE webhook_deliveries SET due=?,body=CASE WHEN ? THEN body ELSE '' END,attempts=?,status=?,error=? WHERE id=?",
    ).run(
      wait ? now + wait : null,
      wait ? 1 : 0,
      attempts,
      status,
      error,
      row.id,
    );
    if (row.event !== "test") {
      // An address that is gone is asked less and less, at last every hour.
      db.prepare(
        "UPDATE webhooks SET failures=failures+1,rest=?+60000*min(60,1<<min(failures,6)) WHERE id=?",
      ).run(now, hook.id);
      if (!wait)
        log("warn", "Gave up on a webhook message", {
          event: row.event,
          reason: error,
        });
    }
    return false;
  }
  const read = (row: Record<string, unknown>): Row => ({
    id: String(row.id),
    event: String(row.event),
    body: String(row.body),
    created: Number(row.created),
    attempts: Number(row.attempts),
  });

  /** Checks what the owner entered. Throws with a message for them. */
  function parse(value: unknown) {
    const result = input.safeParse(value);
    if (!result.success)
      throw Error(
        "Give the webhook a name, an address and at least one event.",
      );
    const { url, ...rest } = result.data;
    return { ...rest, url: url ? webAddress(url, { query: true }) : undefined };
  }
  const shown = (url: URL) =>
    url.origin + (url.pathname === "/" && !url.search ? "" : "/…");
  const fresh = () => "whsec_" + randomBytes(32).toString("base64");

  return {
    emit,
    /** Hears about every save. Must never stand in the way of writing. */
    saved(change: Saved) {
      try {
        const wanted = (event: WebhookEvent) =>
          known.some((x) => x.state === "on" && x.events.includes(event));
        if (!webhookEvents.some(wanted)) return;
        for (const { event, data } of happened(change, wanted))
          emit(
            event,
            {
              project: { id: change.book, title: change.project.title },
              revision: change.rev,
              ...(event === "comment.added" ? { by: change.actor } : {}),
              ...data,
            },
            change.book,
          );
      } catch (error) {
        log("error", "A webhook message could not be prepared", { error });
      }
    },
    /** Sends what is due. Each address has its own turn. */
    async due(signal: AbortSignal) {
      await Promise.all(
        hooks().map(async (hook) => {
          tidy(hook.id, Date.now());
          if (hook.state !== "on" || hook.rest > Date.now()) return;
          while (!signal.aborted) {
            const row = db
              .prepare(
                "SELECT * FROM webhook_deliveries WHERE hook=? AND due<=? ORDER BY created,rowid LIMIT 1",
              )
              .get(hook.id, Date.now());
            if (!row || !(await deliver(hook, read(row), signal))) return;
          }
        }),
      );
    },
    list() {
      return hooks().map(({ failures, rest, ...hook }) => ({
        ...hook,
        readable: target(hook.id) !== undefined,
        deliveries: db
          .prepare(
            "SELECT id,event,created,due,attempts,sent,status,error FROM webhook_deliveries WHERE hook=? ORDER BY created DESC,rowid DESC LIMIT 20",
          )
          .all(hook.id),
      }));
    },
    find: (id: string) => hooks().find((x) => x.id === id),
    /** Returns the secret, which is shown this one time. */
    create(value: unknown) {
      const next = parse(value);
      if (!next.url) throw Error("Enter a full http or https address.");
      if (known.length >= webhookLimits.hooks)
        throw problem("There are {n} webhooks already. Remove one first.", {
          n: webhookLimits.hooks,
        });
      const id = randomUUID(),
        secret = fresh();
      secrets.save(place(id), JSON.stringify({ url: next.url.href, secret }));
      db.prepare(
        "INSERT INTO webhooks(id,label,shown,events,private,state,created) VALUES(?,?,?,?,?,?,?)",
      ).run(
        id,
        next.label,
        shown(next.url),
        next.events.join(","),
        next.allowPrivate ? 1 : 0,
        next.on ? "on" : "off",
        Date.now(),
      );
      refresh();
      return { id, secret };
    },
    /** Returns a secret only if there is a new one. */
    change(id: string, value: unknown) {
      const next = parse(value),
        old = target(id);
      if (!next.url && !old)
        throw Error("Enter the address again. The saved one can’t be read.");
      const secret = next.renew || !old ? fresh() : undefined;
      const url = next.url?.href ?? old!.url;
      secrets.save(
        place(id),
        JSON.stringify({ url, secret: secret ?? old!.secret }),
      );
      db.prepare(
        "UPDATE webhooks SET label=?,shown=?,events=?,private=?,state=?,failures=0,rest=0 WHERE id=?",
      ).run(
        next.label,
        shown(new URL(url)),
        next.events.join(","),
        next.allowPrivate ? 1 : 0,
        next.on ? "on" : "off",
        id,
      );
      // What happened while it was off is no news when it is on again.
      if (!next.on)
        db.prepare(
          "DELETE FROM webhook_deliveries WHERE hook=? AND due IS NOT NULL",
        ).run(id);
      refresh();
      if (next.on) wake();
      return { id, secret };
    },
    remove(id: string) {
      secrets.drop(place(id));
      db.prepare("DELETE FROM webhooks WHERE id=?").run(id);
      refresh();
    },
    /** Sends a message at once and says how that went. */
    async test(id: string, signal: AbortSignal) {
      const hook = hooks().find((x) => x.id === id)!;
      const row = insert(id, "test", "", {}, Date.now(), null);
      tidy(id, Date.now());
      await deliver(hook, row, signal);
      return db
        .prepare("SELECT status,error FROM webhook_deliveries WHERE id=?")
        .get(row.id) as { status: number | null; error: string | null };
    },
    /** For metrics. */
    count: () => ({
      waiting: Number(
        db
          .prepare(
            "SELECT count(*) AS n FROM webhook_deliveries WHERE due IS NOT NULL",
          )
          .get()!.n,
      ),
      failing: hooks().filter((x) => x.state === "on" && x.failures).length,
      all: known.length,
    }),
  };
}
