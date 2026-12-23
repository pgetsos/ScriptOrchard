// What grows by itself and is removed by itself: old log entries, timings of
// AI jobs, search data of text that is gone, and unused media. Runs once a
// day in small steps, so nobody waits for it.
import type { DatabaseSync } from "node:sqlite";
import { ipKeyGenerator } from "express-rate-limit";
import { removeUnfinished } from "./backupFiles.ts";
import { log } from "./log.ts";
import { pruneIndex } from "./memory.ts";
import { audit, edits } from "./migrate.ts";
import type { mediaLibrary } from "./mediaLibrary.ts";
import type { openStore } from "./storage.ts";

const DAY = 86400000,
  megabyte = 1024 * 1024;
/** How long AI timings count for the averages on the Workshop page. */
const measured = 90 * DAY;
/** Rows removed before other requests get a turn. */
const step = 2000;
/** Rewriting a file of this size takes well under a second. */
const smallFile = 64 * megabyte;

/** Days that saves stay in the activity log. 0 keeps everything. */
export function auditDays(setting = process.env.AUDIT_DAYS) {
  const days = setting?.trim() ? Number(setting) : 90;
  if (!Number.isInteger(days) || days < 0)
    // not translated: for the terminal
    throw Error("Set AUDIT_DAYS to a whole number of days, or 0 for no limit");
  return days;
}

const rest = () => new Promise((done) => setImmediate(done));
async function removeAll(
  db: DatabaseSync,
  table: string,
  where: string,
  ...values: (string | number)[]
) {
  const remove = db.prepare(
    `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${where} LIMIT ${step})`,
  );
  let removed = 0;
  for (;;) {
    const changes = Number(remove.run(...values).changes);
    removed += changes;
    if (changes < step) return removed;
    await rest();
  }
}

/**
 * Removes old log entries: saves after `days`, and everything about accounts,
 * sign-ins and backups after a year.
 */
export async function pruneAudit(
  db: DatabaseSync,
  days = auditDays(),
  now = Date.now(),
) {
  if (!days) return 0;
  let removed = 0;
  // By project, because the index starts with it. Deleted ones are included.
  for (const { book } of db.prepare("SELECT DISTINCT book FROM audit").all()) {
    const old = (age: number) => [String(book), now - age * DAY] as const;
    removed += await removeAll(
      db,
      "audit",
      "book=? AND stamp<? AND " + edits,
      ...old(days),
    );
    removed += await removeAll(
      db,
      "audit",
      "book=? AND stamp<?",
      ...old(Math.max(days, 365)),
    );
  }
  return removed;
}

/** Failed sign-ins listed for one day. Further ones share a single entry. */
export const failuresPerDay = 100;
const failed = "Sign-in failed",
  others = "further addresses";
/**
 * Logs a failed sign-in. Those from one address share an entry for a day,
 * with their number and the first names that were tried, so a stranger who
 * keeps guessing can neither fill the log nor push other events out of sight.
 */
export function auditFailure(
  db: DatabaseSync,
  name: string,
  reason: string,
  ip = "unknown",
  now = Date.now(),
) {
  // One household or server owns a whole range of IPv6 addresses.
  const address = ip.replace(/^::ffff:(?=\d+\.)/, "");
  let from = address.includes(":") ? ipKeyGenerator(address) : address;
  const find = db.prepare(
    "SELECT rowid,detail FROM audit WHERE book='*' AND stamp>? AND action=? AND instr(detail||' · ',?)>0 ORDER BY stamp DESC LIMIT 1",
  );
  const known = () => find.get(now - DAY, failed, ` · ${from} · `);
  let open = known();
  if (!open) {
    const { today } = db
      .prepare(
        "SELECT count(*) AS today FROM audit WHERE book='*' AND stamp>? AND action=?",
      )
      .get(now - DAY, failed) as { today: number };
    if (today >= failuresPerDay) {
      from = others;
      open = known();
    }
  }
  if (!open) return audit(db, "*", name, failed, `${reason} · ${from}`, now);
  const detail = String(open.detail);
  const count = Number(/ · (\d+) attempts/.exec(detail)?.[1] ?? 1) + 1;
  // Names were cut to 64 characters, and they can hold anything.
  const tried = / · also as (.*)$/s.exec(detail)?.[1].split(", ") ?? [];
  const plain = name.replace(/[^\p{L}\p{N}_.@-]+/gu, " ").trim();
  const actor = String(
    db.prepare("SELECT actor FROM audit WHERE rowid=?").get(open.rowid)!.actor,
  );
  if (plain && name !== actor && !tried.includes(plain) && tried.length < 5)
    tried.push(plain);
  db.prepare("UPDATE audit SET detail=? WHERE rowid=?").run(
    `${detail.split(" · ")[0]} · ${from} · ${count} attempts` +
      (tried.length ? " · also as " + tried.join(", ") : ""),
    open.rowid,
  );
}

/** Gives free space back while that is quick. Returns whether it did. */
export function compact(db: DatabaseSync) {
  db.exec("PRAGMA analysis_limit=400; PRAGMA optimize");
  const read = (name: string) =>
    Number(Object.values(db.prepare("PRAGMA " + name).get()!)[0]);
  const pages = read("page_count"),
    free = read("freelist_count");
  if (
    pages * read("page_size") > smallFile ||
    free < pages / 4 ||
    // Shared drafts count their updates by row number, which would change.
    db.prepare("SELECT 1 FROM rooms LIMIT 1").get()
  )
    return false;
  db.exec("VACUUM");
  return true;
}

export function housekeeping({
  expiring = [],
  store,
  queue,
  media,
  backupDir,
  days = auditDays(),
}: {
  /** Links and invitations, which are forgotten some time after they ended. */
  expiring?: { purge(now: number): unknown }[];
  store: ReturnType<typeof openStore>;
  /** Where the job queue keeps its timings. */
  queue: DatabaseSync;
  media: ReturnType<typeof mediaLibrary>;
  backupDir?: string;
  days?: number;
}) {
  const { db } = store;
  let stopped = false,
    timer: NodeJS.Timeout | undefined;
  async function run(now = Date.now()) {
    const steps: [string, () => unknown][] = [
      ["log entries", () => pruneAudit(db, days, now)],
      [
        "timings",
        () => removeAll(queue, "measurements", "stamp<?", now - measured),
      ],
      [
        "links and invitations",
        () => expiring.forEach((list) => list.purge(now)),
      ],
      ["media", () => media.tidy(now)],
      ["backups", () => backupDir && removeUnfinished(backupDir, now)],
      [
        "search data",
        () =>
          pruneIndex(store.books().map(({ id }) => store.head(id)?.project)),
      ],
      ["database", () => compact(db)],
    ];
    for (const [what, clean] of steps) {
      if (stopped) return;
      try {
        await clean();
      } catch (error) {
        // One kind that fails must not stop the others.
        if (!stopped) log("warn", "Could not tidy up", { what, error });
      }
      await rest();
    }
  }
  const plan = (wait: number) => {
    timer = setTimeout(async () => {
      await run();
      if (!stopped) plan(DAY);
    }, wait);
    timer.unref();
  };
  return {
    run,
    start: () => plan(10 * 60000),
    stop() {
      stopped = true;
      media.stop();
      clearTimeout(timer);
    },
  };
}
