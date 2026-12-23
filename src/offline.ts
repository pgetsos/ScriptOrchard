import { createDrafts, together, type Sealed } from "./tabCopies";
import type { Snapshot } from "./store";
import { startBook } from "./route";
import { keep, recallText } from "./local";
import { channel } from "./channel";
import { remember, t } from "./i18n";
import { problem } from "../shared/message";
declare global {
  interface Window {
    readonly orchardTemporarySession?: boolean;
  }
}
const book = startBook();
// Copies from before every page had its own are stored under the project alone.
const own = book + "#" + crypto.randomUUID();
const range = () => IDBKeyRange.bound(book, book + "#\uffff");
const db = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    // Keep the original database identifier so offline drafts remain available.
    const req = indexedDB.open("novelwriter-v1", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("drafts");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
/** Runs one transaction. It is stored completely or not at all. */
async function access<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => () => T,
): Promise<T> {
  if (window.orchardTemporarySession)
    throw Error("Offline writing requires persistent storage.");
  const connection = await db();
  try {
    return await new Promise<T>((resolve, reject) => {
      // The last words must be on the disk when a phone closes the page.
      const transaction = connection.transaction("drafts", mode, {
        durability: "strict",
      });
      const result = run(transaction.objectStore("drafts"));
      transaction.oncomplete = () => resolve(result());
      transaction.onabort = () => reject(Error("Local storage failed"));
    });
  } finally {
    connection.close();
  }
}
/** Why the pages could not be stored for use without a connection, or "". */
export const offlineProblem = channel("");
let preparing: Promise<void> | undefined;
/** Stores the pages for use without a connection. Throws when it can't. */
export function prepareOffline() {
  return (preparing ??= install().finally(() => (preparing = undefined)));
}
async function install() {
  offlineProblem.set("");
  try {
    const { active, waiting, installing } =
      await navigator.serviceWorker.register("/sw.js");
    const worker = active ?? waiting ?? installing;
    if (!worker || worker.state === "activated") return;
    await new Promise<void>((resolve, reject) => {
      const look = () => {
        if (worker.state === "activated") resolve();
        // The browser gives no reason when a page could not be stored.
        if (worker.state === "redundant")
          reject(
            Error("Check your connection and the free space on this device."),
          );
      };
      worker.addEventListener("statechange", look);
      look();
    });
  } catch (error) {
    const failure = problem(
      "This browser couldn’t store the pages for offline use. {reason}",
      { reason: t(error as Error) },
    );
    offlineProblem.set(remember(failure));
    throw failure;
  }
}
const lock = "offline:",
  tail = "offline-tail:";
const drafts = createDrafts<Snapshot>(
  own,
  {
    all: () =>
      access("readonly", (store) => {
        const keys = store.getAllKeys(range()),
          values = store.getAll(range());
        return () =>
          keys.result.map((key, i): [string, Sealed] => [
            String(key),
            values.result[i],
          ]);
      }),
    put: (key, value, remove) =>
      access("readwrite", (store) => {
        store.put(value, key);
        for (const old of remove) store.delete(old);
        return () => {};
      }),
    clear: () =>
      access("readwrite", (store) => {
        store.delete(range());
        return () => {};
      }),
    tail: {
      get: (key) => recallText(tail + key),
      set: (key, text) => keep(tail + key, text),
      remove: (key) => localStorage.removeItem(tail + key),
    },
  },
  {
    // The browser lets go of the lock when the page is closed or crashes.
    hold: (key) =>
      void navigator.locks
        ?.request(
          lock + key,
          { ifAvailable: true },
          () => new Promise(() => {}),
        )
        .catch(() => {}),
    async open() {
      const { held = [] } = (await navigator.locks?.query()) ?? {};
      return new Set(
        held.flatMap(({ name }) =>
          name?.startsWith(lock) ? [name.slice(lock.length)] : [],
        ),
      );
    },
  },
);

/**
 * Whether this browser holds an encrypted copy that the tab can't update. The
 * key is only kept in memory, so this is the case after every reload.
 */
export const lockedCopy = channel<"" | "paused" | "unsynced">("");
const others =
  "BroadcastChannel" in window
    ? new BroadcastChannel("offline:" + book)
    : undefined;
// Another tab removed the copies. Without this, the next edit here would
// store one again.
if (others)
  others.onmessage = () => {
    drafts.lock();
    lockedCopy.set("");
  };
export const isUnlocked = drafts.unlocked;
export const { seal, unseal } = drafts;
export async function findLockedCopy() {
  if (window.orchardTemporarySession || isUnlocked()) return;
  const found = await drafts.stored();
  if (!isUnlocked()) lockedCopy.set(found);
}
export async function activate(phrase: string) {
  await drafts.activate(phrase);
  lockedCopy.set("");
}
export async function forget() {
  await drafts.forget();
  const { forgetPictures } = await import("./pictureSource");
  await forgetPictures();
  lockedCopy.set("");
  others?.postMessage("removed");
}
export const cacheDraft = drafts.write;
/** For a page that is closing: done when it returns. */
export const cacheLastWords = drafts.hurry;
/**
 * Decrypts the saved copies. They stay as they are until `resume` is called
 * and this tab has stored its own.
 */
export async function openCopy(phrase: string, account?: string) {
  const { copies, open, resume } = await drafts.open(phrase, account);
  return {
    copies,
    open,
    async resume() {
      resume();
      // A copy with another passphrase still waits.
      const rest = await drafts.stored().catch(() => "" as const);
      lockedCopy.set(rest === "unsynced" ? rest : "");
    },
  };
}
/** Opens the project without a server. */
export async function unlock(phrase: string): Promise<Snapshot> {
  const { copies, open, resume } = await openCopy(phrase);
  const snapshot = together(copies, open);
  await resume();
  return snapshot;
}
