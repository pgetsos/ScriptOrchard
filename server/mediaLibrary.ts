// How much a project may upload, and which of its files nothing needs any
// more. A file counts as unused only when its id appears nowhere in any stored
// revision, shared draft or job. That is looked up in the stored text itself,
// so a field this code has never heard of still protects a file.
import { promisify } from "node:util";
import { gunzip, gunzipSync } from "node:zlib";
import { log } from "./log.ts";
import { eachMedia, mediaIds } from "./media.ts";
import { audit } from "./migrate.ts";
import { spare } from "./spare.ts";
import type { openStore } from "./storage.ts";
import { refusal } from "../shared/message.ts";

const DAY = 86400000,
  megabyte = 1024 * 1024;
/** Unused files stay this long, for undo and for tabs left open. */
export const keepUnused = 30 * DAY;

/** The storage each project has for media, in bytes. Infinity without limit. */
export function mediaQuota(setting = process.env.MEDIA_QUOTA_MB) {
  const size = setting?.trim() ? Number(setting) : 2048;
  if (!(size >= 0))
    // not translated: for the terminal
    throw Error("Set MEDIA_QUOTA_MB to a number of megabytes, or 0 for none");
  return size ? size * megabyte : Infinity;
}

const unzip = promisify(gunzip);
/** Lets other requests run after a stretch of work. */
function breaks() {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < 15) return;
    await new Promise((done) => setImmediate(done));
    since = performance.now();
  };
}

export function mediaLibrary(
  store: ReturnType<typeof openStore>,
  quota = mediaQuota(),
) {
  const { db } = store;
  // When a file was first seen without any use.
  db.exec(
    "CREATE TABLE IF NOT EXISTS media_unused(book TEXT,id TEXT,since INTEGER,PRIMARY KEY(book,id))",
  );
  const used = (book: string) =>
    Number(
      db
        .prepare(
          "SELECT coalesce(sum(length(body)),0) AS size FROM media WHERE book=?",
        )
        .get(book)!.size,
    );
  /** Why this many more bytes don't fit, or undefined when they do. */
  function full(book: string, more: number) {
    if (used(book) + more <= quota) return;
    return refusal(
      "This project has reached its limit of {n} MB for images and recordings. Remove files it no longer uses, or ask the owner for more space.",
      { n: Math.round(quota / megabyte) },
    );
  }

  const names = (text: Uint8Array, id: string) =>
    Buffer.from(text.buffer, text.byteOffset, text.byteLength).includes(
      id,
      0,
      "latin1",
    );
  const bytesOf = (body: unknown) =>
    body instanceof Uint8Array ? body : Buffer.from(String(body));
  const zipped = (body: Uint8Array) => body[0] === 0x1f && body[1] === 0x8b;
  const after = db.prepare(
    "SELECT id,body FROM revisions WHERE book=? AND id>? ORDER BY id LIMIT 1",
  );
  const elsewhere = [
    "SELECT state AS body FROM rooms WHERE book=?",
    "SELECT coalesce(task,'')||coalesce(messages,'')||coalesce(answer,'') AS body FROM jobs WHERE book=?",
  ].map((sql) => db.prepare(sql));

  /**
   * Which of these files nothing refers to, with the last revision that was
   * read. Throws when a revision can't be read, because it could name any of
   * them.
   */
  async function unused(book: string, wanted: Iterable<string>) {
    const ids = new Set(wanted),
      pause = breaks();
    const current = store.head(book);
    if (!current) throw Error("No readable revision");
    for (const id of mediaIds(current.project)) ids.delete(id);
    let last = 0;
    while (ids.size) {
      const row = after.get(book, last);
      if (!row) break;
      last = Number(row.id);
      const body = bytesOf(row.body);
      const text = zipped(body) ? await unzip(body) : body;
      for (const id of ids) {
        if (names(text, id)) ids.delete(id);
        await pause();
      }
    }
    return { ids, last };
  }
  /**
   * Checks what was stored since, and removes the file in the same step, so
   * that no save can come in between.
   */
  function removeFile(book: string, id: string, last: number) {
    for (let row; (row = after.get(book, last));) {
      last = Number(row.id);
      const body = bytesOf(row.body);
      if (names(zipped(body) ? gunzipSync(body) : body, id)) return false;
    }
    for (const query of elsewhere)
      for (const row of query.iterate(book))
        if (names(bytesOf(row.body), id)) return false;
    db.prepare("DELETE FROM media WHERE book=? AND id=?").run(book, id);
    db.prepare("DELETE FROM media_unused WHERE book=? AND id=?").run(book, id);
    return true;
  }
  const files = (book: string) =>
    db
      .prepare(
        "SELECT id,title,mime,length(body) AS size FROM media WHERE book=? ORDER BY rowid DESC",
      )
      .all(book) as {
      id: string;
      title: string;
      mime: string;
      size: number;
    }[];

  /** Notes which files of a project are unused, and since when. */
  async function check(book: string, now = Date.now()) {
    const { ids, last } = await unused(
      book,
      files(book).map((file) => file.id),
    );
    const list = JSON.stringify([...ids]);
    // Somebody with a full disk wants to see what can go.
    spare(db, "unused media", () => {
      db.prepare(
        "DELETE FROM media_unused WHERE book=? AND id NOT IN (SELECT value FROM json_each(?))",
      ).run(book, list);
      db.prepare(
        "INSERT OR IGNORE INTO media_unused SELECT ?,value,? FROM json_each(?)",
      ).run(book, now, list);
    });
    const known = new Map(
      db
        .prepare("SELECT id,since FROM media_unused WHERE book=?")
        .all(book)
        .map((row) => [String(row.id), Number(row.since)]),
    );
    return {
      last,
      since: new Map([...ids].map((id) => [id, known.get(id) ?? now])),
    };
  }
  /** Removes files that nothing has used for a month, in every project. */
  async function tidy(now = Date.now()) {
    let removed = 0;
    db.exec(
      "DELETE FROM media_unused WHERE book NOT IN (SELECT id FROM books)",
    );
    for (const { id: book } of store.books()) {
      if (stopped) break;
      try {
        const { last, since } = await check(book, now);
        for (const [id, day] of since) {
          if (stopped || day > now - keepUnused) continue;
          if (removeFile(book, id, last)) removed++;
          await new Promise((done) => setImmediate(done));
        }
      } catch (error) {
        if (!stopped)
          log("warn", "Could not check for unused media", { book, error });
      }
    }
    if (removed) log("info", "Removed unused media", { files: removed });
    return removed;
  }
  let stopped = false;

  return {
    full,
    check,
    tidy,
    /** What a project stores, for its owner. */
    async usage(book: string) {
      const { since } = await check(book);
      return {
        quota: Number.isFinite(quota) ? quota : null,
        used: used(book),
        files: files(book).length,
        unused: files(book)
          .filter((file) => since.has(file.id))
          .map((file) => ({
            ...file,
            since: since.get(file.id)!,
            removal: since.get(file.id)! + keepUnused,
          })),
      };
    },
    /** Removes the files among these that nothing uses. */
    async remove(book: string, wanted: string[], actor: string) {
      const known = new Map(files(book).map((file) => [file.id, file.title]));
      const { ids, last } = await unused(
        book,
        wanted.filter((id) => known.has(id)),
      );
      const removed: string[] = [];
      for (const id of ids) {
        if (!removeFile(book, id, last)) continue;
        audit(db, book, actor, "Removed media", known.get(id)!);
        removed.push(id);
        await new Promise((done) => setImmediate(done));
      }
      return removed;
    },
    /** Ends a check that is running. */
    stop() {
      stopped = true;
    },
  };
}

/** About how many bytes of new files are embedded in a project. */
export function embeddedSize(project: unknown) {
  let size = 0;
  eachMedia(
    project,
    (_, __, value) => {
      if (value.startsWith("data:")) size += value.length * 0.75;
    },
    Object.isFrozen,
  );
  return size;
}
