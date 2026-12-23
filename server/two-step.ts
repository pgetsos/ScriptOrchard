// For the person who runs the server: lets somebody back in who lost both the
// authenticator and the recovery codes. Works while the server is running.
//
//   node server/two-step.ts list
//   node server/two-step.ts off NAME
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { audit, transaction, upgrades, version } from "./migrate.ts";

const usage =
  "Use: node server/two-step.ts list, or node server/two-step.ts off NAME";
const has = (db: DatabaseSync, table: string) =>
  !!db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
    .get(table);

/** Accounts with two-step sign-in. */
export const enrolled = (db: DatabaseSync) =>
  db
    .prepare("SELECT name FROM factors ORDER BY name")
    .all()
    .map((row) => String(row.name));

/**
 * Turns two-step sign-in off for one account and signs it out everywhere.
 * Password and passkeys stay. Returns how many devices were signed out, or
 * undefined when two-step sign-in was not on.
 */
export function turnOff(db: DatabaseSync, name: string) {
  return transaction(db, () => {
    if (!db.prepare("DELETE FROM factors WHERE name=?").run(name).changes)
      return;
    if (has(db, "lockouts"))
      db.prepare("DELETE FROM lockouts WHERE name=?").run(name);
    const { changes } = db
      .prepare("DELETE FROM sessions WHERE name=?")
      .run(name);
    audit(
      db,
      "*",
      "server",
      "Two-step sign-in",
      `Turned off for ${name} with a command on the server`,
    );
    return Number(changes);
  });
}

export function run(args: string[], file: string) {
  const [command, ...rest] = args;
  const name = (rest[0] ?? "").trim().toLowerCase();
  if (command !== "list" && !(command === "off" && name && !rest[1]))
    throw Error(usage);
  if (!existsSync(file))
    throw Error(
      `There is no workspace at ${file}. Set DATA_DIR to the data folder of the server.`,
    );
  // The server may be writing at the same moment.
  using db = new DatabaseSync(file, { timeout: 10000 });
  if (version(db) > upgrades.length)
    throw Error("This workspace belongs to a newer release. Use its command.");
  if (!has(db, "factors"))
    throw Error("Start this release of the server once, then try again.");
  if (command === "list") {
    const names = enrolled(db);
    return names.length
      ? "Two-step sign-in is on for " + names.join(", ") + "."
      : "Nobody uses two-step sign-in.";
  }
  const ended = turnOff(db, name);
  if (ended === undefined) {
    const names = enrolled(db);
    throw Error(
      `Two-step sign-in is not on for "${name}". ` +
        (names.length
          ? "It is on for " + names.join(", ") + "."
          : "Nobody uses it."),
    );
  }
  return `Two-step sign-in is off for ${name}. ${ended === 1 ? "1 device was" : ended + " devices were"} signed out. Sign in with the password, then set up two-step sign-in again.`;
}

if (import.meta.main) {
  try {
    console.log(
      run(
        process.argv.slice(2),
        join(process.env.DATA_DIR || "data", "writer.sqlite"),
      ),
    );
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
