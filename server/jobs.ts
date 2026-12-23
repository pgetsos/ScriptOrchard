import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { context, request } from "./ai.ts";
import type { Project } from "../shared/model.ts";
import { z } from "zod";
import { log as record } from "./log.ts";
const task = z.object({
  label: z.string(),
  scene: z.string(),
  prompt: z.string().min(1),
  source: z.string().optional(),
  previous: z.string().optional(),
  line: z.string().optional(),
  lang: z.string().optional(),
  type: z.string(),
  memory: z.string().optional(),
  key: z.string().optional(),
});
/**
 * The tables a queue needs, for the Desktop Bridge's own queue database. In a
 * workspace migrate.ts creates them, so a change here also needs an upgrade.
 */
export const queueTables = `
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,book TEXT,stamp INTEGER,model TEXT,state TEXT,task TEXT,messages TEXT,answer TEXT,problem TEXT,tag TEXT,elapsed INTEGER);
CREATE TABLE IF NOT EXISTS measurements(book TEXT,model TEXT,stamp INTEGER,duration INTEGER,chars INTEGER,success INTEGER);
CREATE TABLE IF NOT EXISTS holds(book TEXT PRIMARY KEY);
`;
export function createQueue(
  db: DatabaseSync,
  generate: (
    model: string,
    messages: { role: string; content: string }[],
    signal: AbortSignal,
  ) => Promise<string>,
) {
  // A job cut off by a crash runs again.
  db.exec("UPDATE jobs SET state='queued' WHERE state='working'");
  let busy = false,
    closing = false,
    active = "",
    current: Promise<void> | undefined,
    ctl: AbortController | undefined;
  function log(
    book: string,
    model: string,
    duration: number,
    chars: number,
    ok: boolean,
  ) {
    db.prepare("INSERT INTO measurements VALUES(?,?,?,?,?,?)").run(
      book,
      model,
      Date.now(),
      duration,
      chars,
      +ok,
    );
  }
  async function tick() {
    if (busy) return;
    const row = db
      .prepare(
        "SELECT * FROM jobs WHERE state='queued' AND book NOT IN (SELECT book FROM holds) ORDER BY stamp,rowid LIMIT 1",
      )
      .get();
    if (!row) return;
    busy = true;
    active = String(row.id);
    ctl = new AbortController();
    const start = Date.now();
    db.prepare("UPDATE jobs SET state='working' WHERE id=?").run(active);
    let answer = "",
      error = "";
    try {
      answer = await generate(
        String(row.model),
        JSON.parse(String(row.messages)),
        AbortSignal.any([ctl.signal, AbortSignal.timeout(600000)]),
      );
      if (!answer?.trim()) throw Error("The model returned an empty reply.");
    } catch (e) {
      // Errors marked expose carry a message written for the writer.
      // i18n
      error =
        e instanceof Error && (e as { expose?: boolean }).expose && e.message
          ? e.message.slice(0, 300)
          : "Generation stopped or the model is unavailable. Check your connection and retry.";
      // Dropped jobs and shutdown interruptions are not failures.
      if (!closing && !ctl?.signal.aborted)
        record("warn", "Job failed", {
          job: active,
          book: String(row.book),
          model: String(row.model),
          durationMs: Date.now() - start,
          error: e,
        });
    } finally {
      const elapsed = Date.now() - start;
      if (closing)
        // A job interrupted by shutdown runs again after the next start.
        db.prepare(
          "UPDATE jobs SET state='queued' WHERE id=? AND state='working'",
        ).run(active);
      else {
        db.prepare(
          "UPDATE jobs SET state=?,answer=?,problem=?,elapsed=? WHERE id=? AND state='working'",
        ).run(error ? "failed" : "ready", answer, error, elapsed, active);
        log(
          String(row.book),
          String(row.model),
          elapsed,
          answer?.length || 0,
          !error,
        );
      }
      active = "";
      busy = false;
      ctl = undefined;
    }
  }
  const timer = setInterval(() => {
    if (busy || closing) return;
    current = tick().catch((error) =>
      record("error", "Job queue failed", { error }),
    );
  }, 750);
  timer.unref();
  function list(book: string) {
    const jobs = db
      .prepare(
        "SELECT id,model,state,task,answer,problem,elapsed FROM jobs WHERE book=? ORDER BY stamp,rowid",
      )
      .all(book)
      .map(({ task, ...row }) => ({ ...JSON.parse(String(task)), ...row }));
    return {
      jobs,
      paused: !!db.prepare("SELECT 1 FROM holds WHERE book=?").get(book),
      stats: db
        .prepare(
          "SELECT model,count(*) AS runs,sum(success) AS successes,round(avg(duration)) AS ms,sum(chars) AS chars FROM measurements WHERE book=? GROUP BY model",
        )
        .all(book),
    };
  }
  function perform(book: string, data: any, p?: Project, gameTools = true) {
    const action = data?.action;
    if (["enqueue", "preview"].includes(action)) {
      if (!p) throw Error("Missing manuscript");
      const tasks = z.array(task).min(1).max(500).parse(data.tasks);
      const model = z.string().min(1).parse(data.model);
      const ready = tasks.map((t) => {
        const q = request.parse({
          rev: 1,
          scene: t.scene,
          model,
          chat: "",
          prompt: t.prompt,
          scope: t.line || t.type === "playtest" ? "None" : "Scene",
          extra: [],
          auto: true,
          previous: true,
          future: false,
          memory: t.memory,
        });
        const messages = context(p, q, gameTools).messages;
        const tag = t.key
          ? createHash("sha256")
              .update(t.key + model + JSON.stringify(messages))
              .digest("hex")
          : "";
        return { t, messages, tag };
      });
      if (action === "preview") return { messages: ready[0].messages };
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const { t, messages, tag } of ready) {
          if (
            tag &&
            db
              .prepare("SELECT 1 FROM jobs WHERE book=? AND tag=?")
              .get(book, tag)
          )
            continue;
          db.prepare("INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(
            randomUUID(),
            book,
            Date.now(),
            model,
            "queued",
            JSON.stringify(t),
            JSON.stringify(messages),
            "",
            "",
            tag,
            0,
          );
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    } else if (action === "pause")
      db.prepare("INSERT OR IGNORE INTO holds VALUES(?)").run(book);
    else if (action === "resume")
      db.prepare("DELETE FROM holds WHERE book=?").run(book);
    else if (action === "detail")
      return {
        messages: JSON.parse(
          String(
            db
              .prepare("SELECT messages FROM jobs WHERE book=? AND id=?")
              .get(book, data.id)?.messages || "[]",
          ),
        ),
      };
    else if (action === "clear" || action === "drop") {
      for (const id of action === "clear"
        ? db
            .prepare("SELECT id FROM jobs WHERE book=?")
            .all(book)
            .map((x) => x.id)
        : data.ids || []) {
        if (
          db.prepare("DELETE FROM jobs WHERE book=? AND id=?").run(book, id)
            .changes &&
          id === active
        )
          ctl?.abort();
      }
    } else if (action === "retry")
      db.prepare(
        "UPDATE jobs SET state='queued',problem='' WHERE book=? AND id=? AND state='failed'",
      ).run(book, data.id);
    return list(book);
  }
  return {
    get busy() {
      return busy;
    },
    perform,
    list,
    log,
    // Stops polling and interrupts the running job, leaving it queued.
    async close() {
      closing = true;
      clearInterval(timer);
      ctl?.abort();
      await current;
    },
  };
}
