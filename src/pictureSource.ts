import { pictureId } from "../shared/doc";
import type { Scene } from "../shared/model";
import { pictureParts } from "../shared/noteParts";
import { mediaSrc } from "./media";
import { isUnlocked, seal, unseal } from "./offline";
import { book } from "./store";

// Where the pictures of a scene come from. Someone who keeps an encrypted
// offline copy of the project also has its pictures here, sealed with the same
// key, so that a scene looks the same without a connection.

type Kept = { iv: BufferSource; bytes: ArrayBuffer; mime: string };
/** As much as one project keeps on this device. */
const limit = 200 * 1024 * 1024;

/** Keys end with the size of the file, to add them up without reading any. */
const keyOf = (id: string, size: number) => [book, id, size].join(":");
async function table<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await new Promise<IDBDatabase>((done, fail) => {
    const req = indexedDB.open("scriptorchard-pictures", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("pictures");
    req.onsuccess = () => done(req.result);
    req.onerror = () => fail(req.error);
  });
  try {
    return await new Promise<T>((done, fail) => {
      const change = db.transaction("pictures", mode);
      const req = work(change.objectStore("pictures"));
      change.oncomplete = () => done(req.result);
      change.onabort = () => fail(change.error ?? Error("Storage failed"));
    });
  } finally {
    db.close();
  }
}
const under = (start: string) => IDBKeyRange.bound(start, start + "\uffff");
/** Every key of this project. */
const mine = () => under(book + ":");

/** Addresses of pictures that were opened from this device. */
const open = new Map<string, string>();
/** Removes the pictures of this project together with its offline copy. */
export async function forgetPictures() {
  for (const url of open.values()) URL.revokeObjectURL(url);
  open.clear();
  readable = false;
  await table("readwrite", (store) => store.delete(mine()));
}
async function fromDevice(id: string) {
  const known = open.get(id);
  if (known) return known;
  const kept = await table<Kept | undefined>("readonly", (store) =>
    store.get(under(book + ":" + id + ":")),
  );
  if (!kept) return;
  const bytes = await unseal(kept.iv, kept.bytes);
  const url = URL.createObjectURL(new Blob([bytes], { type: kept.mime }));
  open.set(id, url);
  return url;
}
/** The address that shows a picture of the text, which is /api/media/ID. */
export async function pictureSource(src: string) {
  const id = pictureId(src);
  if (!id) return "";
  const online = mediaSrc("media:" + id)!;
  if (!isUnlocked() || navigator.onLine) return online;
  return (await fromDevice(id).catch(() => undefined)) ?? online;
}

let keeping = Promise.resolve(),
  readable = false;
/** Removes what an earlier passphrase sealed, which nobody can open now. */
async function clearUnreadable() {
  if (readable) return;
  const some = await table<Kept | undefined>("readonly", (store) =>
    store.get(mine()),
  );
  if (some)
    await unseal(some.iv, some.bytes).catch(() =>
      isUnlocked() ? forgetPictures() : undefined,
    );
  readable = isUnlocked();
}
/** Keeps the pictures of these scenes for work offline, if a copy is kept. */
export function keepPictures(scenes: Pick<Scene, "body" | "html">[]) {
  if (!isUnlocked() || !navigator.onLine) return;
  const wanted = new Set<string>();
  for (const { html, body } of scenes)
    if (html && body.includes("/api/media/"))
      for (const { id } of pictureParts(body)) wanted.add(id);
  keeping = keeping
    .then(async () => {
      await clearUnreadable();
      const have = new Set<string>();
      let total = 0;
      for (const key of await table("readonly", (store) =>
        store.getAllKeys(mine()),
      )) {
        const [, id, size] = String(key).split(":");
        if (wanted.has(id)) {
          have.add(id);
          total += Number(size);
        }
        // Those that left the text make room for others.
        else await table("readwrite", (store) => store.delete(key));
      }
      for (const id of wanted) {
        if (have.has(id)) continue;
        if (!isUnlocked()) return;
        const reply = await fetch(mediaSrc("media:" + id)!);
        if (!reply.ok) continue;
        const bytes = await reply.arrayBuffer(),
          size = bytes.byteLength;
        if (total + size > limit) return;
        const sealed = await seal(bytes);
        if (!sealed) return;
        total += size;
        const mime = reply.headers.get("content-type") ?? "";
        await table("readwrite", (store) =>
          store.put({ ...sealed, mime } satisfies Kept, keyOf(id, size)),
        );
      }
    })
    // Without room on the device, pictures simply need a connection.
    .catch(() => {});
}
