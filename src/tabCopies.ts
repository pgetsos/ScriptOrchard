// The encrypted copies of a project on this device. Every page that is open
// has a copy of its own, so two tabs can't overwrite each other's text. Copies
// of pages that are gone are brought together by the next one that opens them.
// Storage and locks are passed in, so this runs in tests.

import { merge3 } from "../shared/merge.ts";
import type { Project } from "../shared/model.ts";
import { apply, diff, digest, type Op } from "../shared/patch.ts";
import type { Unsent } from "./unsent.ts";

export type Copy = {
  project: Project;
  rev: number;
  /** The server's version, if this one has changes it doesn't have. */
  base?: Project;
  restored?: boolean;
  unsent?: Unsent[];
  user?: { name: string; role: string };
};
export type Sealed = {
  iv: Uint8Array<ArrayBuffer>;
  salt: Uint8Array<ArrayBuffer>;
  bytes: ArrayBuffer;
  /** It has changes that weren't on the server. */
  pending: boolean;
  /** Encrypted random bytes for the last words. Older copies have none. */
  pad?: { iv: Uint8Array<ArrayBuffer>; bytes: ArrayBuffer };
};
export type Shelf = {
  /** Every copy of this project by its key. */
  all: () => Promise<[string, Sealed][]>;
  /** Stores a copy and removes others, both or neither. */
  put: (key: string, value: Sealed, remove: string[]) => Promise<void>;
  clear: () => Promise<void>;
  /** Text that is stored at once, without waiting for anything. */
  tail: {
    get: (key: string) => string | null;
    set: (key: string, text: string) => void;
    remove: (key: string) => void;
  };
};
export type Tabs = {
  /** Says that the page with this key is open, until it closes. */
  hold: (key: string) => void;
  /** Keys of the pages that are open now. */
  open: () => Promise<Set<string>>;
};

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
// The browser encrypts in the background, and a page that is closing has no time
// for that. So each stored copy brings a pad of random bytes, encrypted like
// the copy itself. The last words are mixed with bytes of that pad at once.
// Every byte is used a single time, so nobody can read them without the pad.
const padSize = 48_000;
type Pad = {
  id: string;
  project: Project;
  bytes: Uint8Array<ArrayBuffer>;
  used: number;
};
const idOf = (iv: Uint8Array) => iv.join(".");
const mix = (text: Uint8Array, pad: Uint8Array, from: number) =>
  text.map((byte, i) => byte ^ pad[from + i]);
const letters = (bytes: Uint8Array) => {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text);
};
type LastWords = { ops: Op[]; sum: number; unsent?: Unsent[] };

const unsynced = (copy: Copy) => !!copy.base || !!copy.unsent?.length;

/** Several copies as one project to continue with, without a server. */
export function together<T extends Copy>(copies: T[], open: T[] = []): T {
  // A page that is still open sends its own changes. Its text would come twice.
  const others = open.map((c) => ({
    ...c,
    project: c.base ?? c.project,
    base: undefined,
    unsent: undefined,
  }));
  const [first, ...rest] = [...copies, ...others].sort(
    (a, b) =>
      b.rev - a.rev ||
      Number(unsynced(b as Copy)) - Number(unsynced(a as Copy)),
  );
  const start = first.base ?? first.project;
  let project = first.project;
  for (const copy of rest)
    if (copy.base)
      project = merge3(copy.base, copy.project, project, {
        author: copy.user?.name ?? "",
        date: new Date().toISOString(),
      }).project;
  return {
    ...first,
    project,
    base: project === start ? undefined : start,
    restored: copies.some((c) => c.restored),
    unsent: copies.flatMap((c) => c.unsent ?? []),
  };
}

export function createDrafts<T extends Copy>(
  own: string,
  shelf: Shelf,
  tabs: Tabs,
) {
  let secret: CryptoKey | undefined,
    salt: Uint8Array<ArrayBuffer>,
    // Copies whose text this page has. They go once it is stored here.
    taken: string[] = [],
    queue: Promise<void> = Promise.resolve(),
    // Pads of the stored copy, and of the one that is being stored.
    pads: Pad[] = [];

  function keep(cipher: CryptoKey, from: Uint8Array<ArrayBuffer>) {
    secret = cipher;
    salt = from;
    tabs.hold(own);
  }
  async function unseal(cipher: CryptoKey, item: Sealed) {
    try {
      const text = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: item.iv },
        cipher,
        item.bytes,
      );
      return JSON.parse(new TextDecoder().decode(text)) as T;
    } catch {
      return undefined;
    }
  }
  /** What a page wrote down for this copy in the moment it closed. */
  function lastWords(key: string, item: Sealed) {
    try {
      const stored = JSON.parse(shelf.tail.get(key) || "[]") as {
        id: string;
        from: number;
        text: string;
      }[];
      return stored.find((x) => item.pad && x.id === idOf(item.pad.iv));
    } catch {
      return undefined;
    }
  }
  async function finish(cipher: CryptoKey, key: string, item: Sealed, copy: T) {
    const last = lastWords(key, item);
    if (!last) return copy;
    try {
      const pad = new Uint8Array(
        await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: item.pad!.iv },
          cipher,
          item.pad!.bytes,
        ),
      );
      const text = Uint8Array.from(atob(last.text), (c) => c.charCodeAt(0));
      const { ops, sum, unsent }: LastWords = JSON.parse(
        new TextDecoder().decode(mix(text, pad, last.from)),
      );
      const project = apply(copy.project, ops);
      if (digest(project) !== sum) return copy;
      const base = copy.base ?? (ops.length ? copy.project : undefined);
      return { ...copy, project, base, unsent };
    } catch {
      // Damaged. The copy itself is still good.
      return copy;
    }
  }
  return {
    unlocked: () => !!secret,
    /** Encrypts a file with the key of the copy, or gives nothing without. */
    async seal(bytes: ArrayBuffer) {
      if (!secret) return;
      const iv = crypto.getRandomValues(new Uint8Array(12)),
        how = { name: "AES-GCM", iv };
      return { iv, bytes: await crypto.subtle.encrypt(how, secret, bytes) };
    },
    async unseal(iv: BufferSource, bytes: ArrayBuffer) {
      if (!secret) throw Error("The offline copy is locked.");
      return crypto.subtle.decrypt({ name: "AES-GCM", iv }, secret, bytes);
    },
    /** Starts a copy with a new passphrase, or the one of another open tab. */
    async activate(phrase: string) {
      const items = await shelf.all(),
        open = await tabs.open();
      if (items.some(([key]) => key !== own && !open.has(key)))
        throw Error("Open your saved offline copy before updating it.");
      const other = items.find(([key]) => key !== own)?.[1];
      const from = other?.salt ?? crypto.getRandomValues(new Uint8Array(16));
      const cipher = await derive(phrase, from);
      if (other && !(await unseal(cipher, other)))
        throw Error("Use the offline passphrase of your other open tab.");
      keep(cipher, from);
    },
    /** Encrypts and stores what this page has. The newest call wins. */
    write(data: T): Promise<void> {
      if (!secret) return Promise.resolve();
      return (queue = queue
        .catch(() => {})
        .then(async () => {
          if (!secret) return;
          const remove = taken,
            from = salt;
          const cipher = secret;
          const encrypt = async (what: Uint8Array<ArrayBuffer>) => {
            const iv = crypto.getRandomValues(new Uint8Array(12));
            return {
              iv,
              bytes: await crypto.subtle.encrypt(
                { name: "AES-GCM", iv },
                cipher,
                what,
              ),
            };
          };
          const random = crypto.getRandomValues(new Uint8Array(padSize));
          const pad = await encrypt(random),
            { iv, bytes } = await encrypt(
              new TextEncoder().encode(JSON.stringify(data)),
            );
          // The copy may have been removed while this was encrypted.
          if (!secret) return;
          const next = {
            id: idOf(pad.iv),
            project: data.project,
            bytes: random,
            used: 0,
          };
          pads.push(next);
          try {
            await shelf.put(
              own,
              { iv, salt: from, bytes, pending: unsynced(data), pad },
              remove,
            );
          } catch (error) {
            pads = pads.filter((x) => x !== next);
            throw error;
          }
          pads = [next];
          // Something written down meanwhile may be newer than this copy.
          if (!next.used) shelf.tail.remove(own);
          for (const key of remove) shelf.tail.remove(key);
          taken = taken.filter((key) => !remove.includes(key));
        }));
    },
    /** Writes down what changed since the last copy, before this returns. */
    hurry({ project, unsent }: T) {
      if (!secret || !pads.length) return;
      const stored = pads.flatMap((pad) => {
        const ops = diff(pad.project, project);
        if (!ops.length && !unsent?.length) return [];
        const last: LastWords = { ops, sum: digest(project), unsent };
        const text = new TextEncoder().encode(JSON.stringify(last)),
          from = pad.used;
        if (from + text.length > pad.bytes.length) return [];
        pad.used += text.length;
        return [
          { id: pad.id, from, text: letters(mix(text, pad.bytes, from)) },
        ];
      });
      if (stored.length) shelf.tail.set(own, JSON.stringify(stored));
    },
    /**
     * Decrypts the copies of pages that are gone, and of open ones. Nothing
     * changes until `resume` is called, and the copies stay stored until this
     * page has written its own.
     */
    async open(phrase: string, account?: string) {
      const items = (await shelf.all()).filter(([key]) => key !== own),
        live = await tabs.open();
      if (!items.length) throw Error("No saved draft for this project.");
      const ciphers = new Map<string, CryptoKey>();
      const gone: { key: string; copy: T }[] = [],
        open: T[] = [];
      let used: Sealed | undefined,
        foreign = false;
      for (const [key, item] of items) {
        const name = item.salt.join();
        const cipher = ciphers.get(name) ?? (await derive(phrase, item.salt));
        ciphers.set(name, cipher);
        const copy = await unseal(cipher, item);
        if (!copy) continue;
        // Never bring the text of two people together.
        account ??= copy.user?.name;
        if (account && account !== copy.user?.name) {
          foreign = true;
          continue;
        }
        used = item;
        if (live.has(key)) open.push(copy);
        else gone.push({ key, copy: await finish(cipher, key, item, copy) });
      }
      if (!used)
        throw Error(
          foreign
            ? "The offline copy belongs to another account."
            : "That passphrase doesn’t open the offline copy.",
        );
      const { salt: from } = used;
      return {
        copies: gone.map((x) => x.copy),
        open,
        resume() {
          keep(ciphers.get(from.join())!, from);
          taken = [...new Set([...taken, ...gone.map((x) => x.key)])];
        },
      };
    },
    /** What is stored for other pages, whether they are gone or open. */
    async stored(): Promise<"" | "paused" | "unsynced"> {
      const items = (await shelf.all()).filter(
        ([key]) => key !== own && !taken.includes(key),
      );
      if (!items.length) return "";
      const live = await tabs.open();
      return items.some(
        ([key, item]) =>
          (item.pending || lastWords(key, item)) && !live.has(key),
      )
        ? "unsynced"
        : "paused";
    },
    /** Stops writing. The key exists only in memory, so it is gone as well. */
    lock() {
      secret = undefined;
      taken = [];
      pads = [];
    },
    async forget() {
      secret = undefined;
      taken = [];
      pads = [];
      await queue.catch(() => {});
      pads = [];
      for (const [key] of await shelf.all()) shelf.tail.remove(key);
      await shelf.clear();
    },
  };
}
