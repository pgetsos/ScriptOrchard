// Runs in the bundled Node runtime before replacing any protected key material.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { version, upgrades } from "../../server/migrate.ts";
import { openai } from "../../server/openai.ts";

const db = new DatabaseSync(process.argv[2], { readOnly: true });
try {
  if (version(db) > upgrades.length)
    throw Error("This workspace needs a newer release.");
  if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
    throw Error("Workspace integrity check failed.");
  const password = readFileSync(0, "utf8");
  const marker = db
    .prepare("SELECT value FROM settings WHERE key='desktop-owner'")
    .get();
  const provider = openai(db, password, {}).describe();
  const mismatch =
    marker &&
    marker.value !== createHash("sha256").update(password).digest("hex");
  process.stdout.write(
    mismatch || provider.keyUnreadable
      ? "mismatch"
      : marker || provider.keySaved
        ? "match"
        : "unknown",
  );
} finally {
  db.close();
}
