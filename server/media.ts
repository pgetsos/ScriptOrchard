// Recordings and portraits used to be embedded in the project as base64 data
// URIs, so every autosave and every revision carried them. They now live in
// the per-project media table and the project holds "media:<id>" references.
// Ids of extracted files are content hashes, so the same file is stored once
// however many revisions or projects mention it.
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export const MEDIA_KEYS = new Set(["portrait", "audio"]);
const reference = /^media:([A-Za-z0-9-]{8,64})$/;
const inline = /^data:((?:audio|image)\/[\w.+-]+);base64,([A-Za-z0-9+/=]+)$/;

export const mediaRef = (id: string) => "media:" + id;
export const mediaId = (value: unknown) =>
  typeof value === "string" ? reference.exec(value)?.[1] : undefined;

type Visit = (
  holder: Record<string, unknown>,
  key: string,
  value: string,
) => void;
/** Calls `visit` for every string stored under a media key anywhere in `value`. */
export function eachMedia(value: unknown, visit: Visit) {
  const stack = [value];
  while (stack.length) {
    const at = stack.pop();
    if (!at || typeof at !== "object") continue;
    if (Array.isArray(at)) {
      for (const item of at)
        if (item && typeof item === "object") stack.push(item);
      continue;
    }
    const holder = at as Record<string, unknown>;
    for (const key of Object.keys(holder)) {
      const item = holder[key];
      if (typeof item === "string") {
        if (MEDIA_KEYS.has(key)) visit(holder, key, item);
      } else if (item && typeof item === "object") stack.push(item);
    }
  }
}

export const hasInlineMedia = (project: unknown) => {
  let found = false;
  eachMedia(project, (_, __, value) => {
    if (value.startsWith("data:")) found = true;
  });
  return found;
};

/** Media ids a project refers to. */
export function referenced(project: unknown) {
  const ids = new Set<string>();
  eachMedia(project, (_, __, value) => {
    const id = mediaId(value);
    if (id) ids.add(id);
  });
  return ids;
}

/**
 * Moves inline data URIs into the media table of `book` and replaces them with
 * references, in place. Returns how many values were moved.
 */
export function externalize(db: DatabaseSync, book: string, project: unknown) {
  const store = db.prepare(
    "INSERT OR IGNORE INTO media(book,id,title,mime,body) VALUES(?,?,?,?,?)",
  );
  let moved = 0;
  eachMedia(project, (holder, key, value) => {
    const match = inline.exec(value);
    if (!match) return;
    const body = Buffer.from(match[2], "base64");
    const mime = match[1] === "audio/x-wav" ? "audio/wav" : match[1];
    const id = createHash("sha256").update(body).digest("hex").slice(0, 32);
    store.run(book, id, key === "audio" ? "Recording" : "Portrait", mime, body);
    holder[key] = mediaRef(id);
    moved++;
  });
  return moved;
}

/** Replaces references with data URIs, in place, for self-contained exports. */
export function internalize(db: DatabaseSync, book: string, project: unknown) {
  const read = db.prepare("SELECT mime,body FROM media WHERE book=? AND id=?");
  eachMedia(project, (holder, key, value) => {
    const id = mediaId(value);
    if (!id) return;
    const row = read.get(book, id);
    if (!row) return;
    holder[key] =
      "data:" +
      String(row.mime) +
      ";base64," +
      Buffer.from(row.body as Uint8Array).toString("base64");
  });
  return project;
}

/** Copies media rows between projects, e.g. for shared Codex portraits. */
export function copyMedia(
  db: DatabaseSync,
  from: string,
  to: string,
  ids: Iterable<string>,
) {
  const copy = db.prepare(
    "INSERT OR IGNORE INTO media(book,id,title,mime,body) SELECT ?,id,title,mime,body FROM media WHERE book=? AND id=?",
  );
  for (const id of ids) copy.run(to, from, id);
}
