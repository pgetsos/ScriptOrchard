import type { DatabaseSync } from "node:sqlite";
import { sealer } from "./seal.ts";
import { settings } from "./settings.ts";

const purpose = "stored-secrets",
  prefix = "secret:";

/**
 * Passwords and keys the owner entered for other services. The database holds
 * them sealed with the workspace key, each bound to its name, so a copied
 * database reveals none and they can't be swapped. No route returns them.
 */
export function secrets(db: DatabaseSync, key: string) {
  const { read, write, drop } = settings(db),
    box = sealer(key, purpose);
  const get = (name: string) =>
    box.open(read<string>(prefix + name) ?? "", name)?.toString("utf8");
  return {
    get,
    save: (name: string, value: string) =>
      write(prefix + name, box.seal(value, name)),
    drop: (name: string) => drop(prefix + name),
    /** Unreadable after a restore with another WRITER_PASSWORD. */
    state(name: string): "none" | "saved" | "unreadable" {
      if (read(prefix + name) === undefined) return "none";
      return get(name) === undefined ? "unreadable" : "saved";
    },
  };
}
export type Secrets = ReturnType<typeof secrets>;

/** Moves saved secrets from one workspace key to another. */
export function resealSecrets(db: DatabaseSync, from: string, to: string) {
  const old = sealer(from, purpose),
    next = sealer(to, purpose),
    { read, write } = settings(db);
  for (const { key } of db
    .prepare("SELECT key FROM settings WHERE substr(key,1,?)=?")
    .all(prefix.length, prefix)) {
    const place = String(key),
      name = place.slice(prefix.length),
      sealed = read<string>(place) ?? "";
    if (next.open(sealed, name)) continue;
    const plain = old.open(sealed, name);
    if (plain) write(place, next.seal(plain, name));
  }
}
