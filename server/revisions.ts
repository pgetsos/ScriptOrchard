import type { DatabaseSync } from "node:sqlite";
import { gzipSync, gunzipSync } from "node:zlib";
import type { Project } from "../shared/model.ts";
import { externalize } from "./media.ts";

/** Revisions are stored gzip-compressed. Older rows hold plain JSON text. */
export function readRevision(body: unknown) {
  return JSON.parse(
    body instanceof Uint8Array
      ? gunzipSync(body).toString("utf8")
      : String(body),
  );
}
export const encodeRevision = (project: Project) =>
  gzipSync(JSON.stringify(project), { level: 6 });

/**
 * Rewrites the next few revisions from before compression and media storage:
 * moves embedded recordings and portraits into media and stores the JSON
 * compressed. Returns how many rows it converted, 0 when none are left.
 */
export function compressRevisions(db: DatabaseSync) {
  const rows = db
    .prepare(
      "SELECT id,book,body FROM revisions WHERE typeof(body)='text' ORDER BY id LIMIT 25",
    )
    .all() as { id: number; book: string; body: string }[];
  const update = db.prepare("UPDATE revisions SET body=? WHERE id=?");
  for (const row of rows) {
    const project = JSON.parse(row.body);
    externalize(db, row.book, project);
    update.run(encodeRevision(project), row.id);
  }
  return rows.length;
}
