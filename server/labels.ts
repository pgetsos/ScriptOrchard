// Which revisions a client may name. Named ones stay for good, so the server
// decides how many of them each person adds.
import type { DatabaseSync } from "node:sqlite";
import { keptPerDay } from "./storage.ts";

/** What people ask for. Every other name is the server's own. */
export const clientLabels = ["Snapshot", "Import", "Restore"];
export const labelOf = (value: unknown) =>
  clientLabels.find((label) => label === value) ?? "Autosave";

/**
 * Of the versions kept for each day of a project, the owner always has some
 * left, and one editor cannot use up those of the others.
 */
export const keptPerEditor = Math.floor(keptPerDay * 0.4),
  keptForEditors = Math.floor(keptPerDay * 0.7);

/**
 * Whether a save under this label is one more version to keep. If not, it is
 * stored like an autosave: nothing is lost now, and it is thinned out later.
 */
export function keepsVersion(
  db: DatabaseSync,
  book: string,
  user: string,
  label: string,
  now = Date.now(),
) {
  if (label === "Autosave") return false;
  if (user === "owner") return true;
  // The day of a revision is that of its UTC date.
  const start = Math.floor(now / 86400000) * 86400000;
  const { mine, all } = db
    .prepare(
      `SELECT count(*) FILTER (WHERE actor=?) AS mine, count(*) AS "all" FROM audit
       WHERE book=? AND stamp>=? AND actor<>'owner'
       AND (action LIKE 'Snapshot #%' OR action LIKE 'Import #%' OR action LIKE 'Restore #%')`,
    )
    .get(user, book, start) as { mine: number; all: number };
  return mine < keptPerEditor && all < keptForEditors;
}
