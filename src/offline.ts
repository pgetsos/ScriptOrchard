import type { Snapshot } from "./store";
import { startBook } from "./route";
import { channel } from "./ui";
declare global {
  interface Window {
    readonly orchardTemporarySession?: boolean;
  }
}
const key = startBook();
const db = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    // Keep the original database identifier so offline drafts remain available.
    const req = indexedDB.open("novelwriter-v1", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("drafts");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
async function access(value?: unknown) {
  if (window.orchardTemporarySession)
    throw Error("Offline writing requires persistent storage.");
  const connection = await db();
  return new Promise<any>((resolve, reject) => {
    const transaction = connection.transaction(
      "drafts",
      value === undefined ? "readonly" : "readwrite",
    );
    const store = transaction.objectStore("drafts");
    const req =
      value === undefined
        ? store.get(key)
        : value === null
          ? store.delete(key)
          : store.put(value, key);
    transaction.oncomplete = () => {
      connection.close();
      resolve(req.result);
    };
    transaction.onabort = () => {
      connection.close();
      reject(Error("Local storage failed"));
    };
  });
}
let secret: CryptoKey | undefined,
  salt: Uint8Array<ArrayBuffer>,
  queue = Promise.resolve();
async function derive(phrase: string, salt: Uint8Array<ArrayBuffer>) {
  if (phrase.length < 12) throw Error("Use at least twelve characters.");
  const base = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(phrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function activate(phrase: string) {
  if (await access())
    throw Error("Open your saved offline copy before updating it.");
  salt = crypto.getRandomValues(new Uint8Array(16));
  secret = await derive(phrase, salt);
  lockedCopy.set("");
}
export const isUnlocked = () => !!secret;
export async function forget() {
  secret = undefined;
  lockedCopy.set("");
  await queue.catch(() => {});
  await access(null);
}
export function cacheDraft(data: Snapshot) {
  if (!secret) return Promise.resolve();
  const cipher = secret;
  return (queue = queue
    .catch(() => {})
    .then(async () => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const bytes = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        cipher,
        new TextEncoder().encode(JSON.stringify(data)),
      );
      await access({ iv, salt, bytes, pending: !!data.base });
    }));
}
/** Decrypts the saved copy. It stays as it is until `resume` is called. */
export async function openCopy(phrase: string, expected?: string) {
  const item = await access();
  if (!item) throw Error("No saved draft for this project.");
  const cipher = await derive(phrase, item.salt);
  const plaintext = await crypto.subtle
    .decrypt({ name: "AES-GCM", iv: item.iv }, cipher, item.bytes)
    .catch(() => {
      throw Error("That passphrase doesn’t open the offline copy.");
    });
  const snapshot: Snapshot = JSON.parse(new TextDecoder().decode(plaintext));
  if (expected && expected !== snapshot.user?.name)
    throw Error("The offline copy belongs to another account.");
  return {
    snapshot,
    resume() {
      secret = cipher;
      salt = item.salt;
      lockedCopy.set("");
    },
  };
}
export async function unlock(phrase: string) {
  const { snapshot, resume } = await openCopy(phrase);
  resume();
  return snapshot;
}

/**
 * Whether this browser holds an encrypted copy that the tab can't update. The
 * key is only kept in memory, so this is the case after every reload.
 */
export const lockedCopy = channel<"" | "paused" | "unsynced">("");
export async function findLockedCopy() {
  if (window.orchardTemporarySession) return;
  const item = secret ? undefined : await access();
  if (item && !secret) lockedCopy.set(item.pending ? "unsynced" : "paused");
}
