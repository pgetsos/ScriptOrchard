// What a request writes down on the side: when somebody was last here, or that
// something old is gone. People must be able to read, and to download their
// work, while the disk is full or can't be written to.
import type { DatabaseSync } from "node:sqlite";
import { logEvery } from "./log.ts";

/** SQLITE_BUSY, LOCKED, READONLY, IOERR, FULL and CANTOPEN. */
const storage = new Set([5, 6, 8, 10, 13, 14]);

/** Writes something that can wait. Returns false when it could not be done. */
export function spare(db: DatabaseSync, what: string, write: () => unknown) {
  // SQLite may have ended a transaction around this, and then nothing after it
  // would be undone.
  const alone = !db.isTransaction;
  try {
    write();
    return true;
  } catch (error) {
    const { errcode = 0 } = error as { errcode?: number };
    if (!alone || !storage.has(errcode & 0xff)) throw error;
    logEvery("spare:" + what, 600000, "warn", "Could not write to the disk", {
      what,
      error,
    });
    return false;
  }
}
