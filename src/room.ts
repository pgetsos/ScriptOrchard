// The connection of a shared draft: a scene that several people write in at
// the same time. Like sync.ts it has no React and no browser in it.
//
// Text is a Yjs document. Every edit is an update that can be sent twice or in
// another order without harm, so whatever has no answer yet is kept and sent
// again. Nothing typed is dropped: if the draft is closed meanwhile, `rescue`
// gets the text.

import * as Y from "yjs";
import { channel } from "./channel.ts";
import { t } from "./i18n.ts";
import type { Env } from "./sync.ts";
import {
  passing,
  roomPath,
  rooms,
  type Failure,
  type Unsent,
} from "./unsent.ts";

type Stamp = { revision: number; version: string; previous?: number };
export type RoomState = {
  /** "waiting" means: writing goes on, the server can't be reached. */
  phase: "joining" | "open" | "waiting" | "closed";
  text: string;
  /** There are edits that the server has not confirmed. */
  unsent: boolean;
  /** Who made the last change that arrived. */
  author: string;
};
export type RoomEnv = Pick<Env, "api" | "clock"> & {
  /** Events of this project's stream. Returns a function to stop listening. */
  listen: (on: {
    event: (data: string) => void;
    opened: () => void;
  }) => () => void;
  html: () => string;
  /** Keeps text that can't go into the draft any more. */
  rescue: (scene: string, html: string) => void;
  /** Another writer opened the draft first. Start again with a new document. */
  restart: () => void;
};
export const encode = (a: Uint8Array) => {
  let b = "";
  for (let i = 0; i < a.length; i += 16000)
    b += String.fromCharCode(...a.subarray(i, i + 16000));
  return btoa(b);
};
export const decode = (a: string) =>
  Uint8Array.from(atob(a), (c) => c.charCodeAt(0));

export function createRoom(scene: string, doc: Y.Doc, env: RoomEnv) {
  const { api, clock } = env,
    path = roomPath(scene);
  const state = channel<RoomState>({
    phase: "joining",
    text: t("Joining…"),
    unsent: false,
    author: "",
  });
  let base = "",
    version = "",
    revision = 0,
    left = false,
    done = false,
    // The text as it was when the editor went away.
    rest: string | undefined,
    pending: Uint8Array | undefined,
    sending: Uint8Array | undefined,
    failures = 0,
    cancel = () => {};

  const show = (next: Partial<RoomState>) =>
    state.set({
      ...state.get(),
      unsent: !!(pending?.length || sending?.length),
      ...next,
    });
  const wait = (e?: Failure) =>
    Math.max(
      Math.min(30_000, 1000 * 2 ** failures++) * (0.5 + clock.random() / 2),
      Math.min(600, e?.retryAfter ?? 0) * 1000,
    );
  const isOpen = () => {
    const { phase } = state.get();
    return phase === "open" || phase === "waiting";
  };

  // Never advance past an unseen update just because our own request returned.
  function advance(stamp: Stamp, whole = false) {
    if (stamp.revision <= revision) return true;
    if (!whole && stamp.previous !== revision) return false;
    ({ revision, version } = stamp);
    return true;
  }
  function close(text: string) {
    if (done) return;
    cancel();
    show({ phase: "closed", text });
    // Others may have published the draft without the last words typed here.
    if (state.get().unsent) env.rescue(scene, rest ?? env.html());
    dispose();
  }
  function dispose() {
    done = true;
    cancel();
    stopListening();
    doc.off("update", edited);
    rooms.delete(room);
  }
  /** The server can't be reached. Text is kept, and this is tried again. */
  function hold(e: Failure, again: () => void) {
    if (done) return;
    show({
      phase: state.get().phase === "joining" ? "joining" : "waiting",
      text:
        e.status === 401
          ? t("Your session ended. Sign in from another tab to send your text.")
          : state.get().phase === "joining"
            ? t("Can’t reach the server. Joining once it answers…")
            : t(
                "Reconnecting… Keep writing. Your text is sent once the server answers.",
              ),
    });
    cancel();
    cancel = clock.after(wait(e), again);
  }
  function refused(e: Failure) {
    close(
      e.status === 409
        ? t("Draft closed or replaced. Reopen to start again.")
        : e.status === 413
          ? t("This draft is too large to share.")
          : e.status === 403
            ? t("You can’t write in this project any more.")
            : t(e),
    );
  }

  /** Fetches the whole draft, for example after a missed event. */
  async function sync() {
    const item = await api<(Stamp & { base: string; state: string }) | null>(
      path,
    );
    if (done) return;
    if (!item || item.base !== base) return close(t("Draft has closed."));
    Y.applyUpdate(doc, decode(item.state), "server");
    advance(item, true);
  }
  function settled() {
    if (done || !isOpen()) return;
    failures = 0;
    show({ phase: "open", text: t("In sync") });
    if (left && !state.get().unsent) dispose();
  }
  /** Sends what was typed since the last request, one request at a time. */
  async function flush(keepalive = false) {
    if (sending || done || !isOpen()) return;
    cancel();
    try {
      if (state.get().phase === "waiting") {
        // Something may have been missed as well.
        sending = pending ?? new Uint8Array();
        pending = undefined;
        await sync();
        if (done || !isOpen()) return;
        pending = sending.length
          ? pending
            ? Y.mergeUpdates([sending, pending])
            : sending
          : pending;
        sending = undefined;
      }
      while (pending && !done) {
        sending = pending;
        pending = undefined;
        show({ text: t("Syncing…") });
        const stamp = await api<Stamp>(
          path,
          "POST",
          { base, update: encode(sending) },
          { keepalive },
        );
        sending = undefined;
        if (done || !isOpen()) return;
        if (!advance(stamp)) await sync();
      }
      settled();
    } catch (error) {
      const e = error as Failure;
      if (sending)
        pending = pending ? Y.mergeUpdates([sending, pending]) : sending;
      if (pending && !pending.length) pending = undefined;
      sending = undefined;
      if (done) return;
      if (passing(e)) hold(e, () => void flush());
      else refused(e);
    }
  }
  function edited(update: Uint8Array, origin: unknown) {
    if (origin === "server" || done) return;
    // The first text goes out with the request that opens the draft.
    if (state.get().phase === "joining") return;
    pending = pending ? Y.mergeUpdates([pending, update]) : update;
    show(state.get().phase === "open" ? { text: t("Syncing…") } : {});
    if (state.get().phase === "open") void flush();
  }
  doc.on("update", edited);

  const stopListening = env.listen({
    event(text) {
      if (!isOpen()) return;
      const data = JSON.parse(text);
      if (data.scene !== scene) return;
      if (data.closed || String(data.base) !== base)
        return close(t("Draft closed or replaced. Reopen to start again."));
      Y.applyUpdate(doc, decode(data.update), "server");
      show({ author: data.actor });
      if (!advance(data)) void sync().catch((e) => hold(e, () => void flush()));
    },
    opened: () => room.resume(),
  });

  /**
   * Opens the draft of this scene, or starts it with the manuscript's text.
   * `save` saves the project and returns its revision. `fill` puts the text of
   * the scene into the document.
   */
  async function join(save: () => Promise<number>, fill: () => void) {
    let filled = false;
    const attempt = async (): Promise<void> => {
      cancel();
      try {
        const rev = await save();
        if (done || left) return;
        const item = await api<{ base: string; state: string } | null>(path);
        if (done || left) return;
        if (item) {
          const update = decode(item.state);
          // Two documents that were filled separately would double the text.
          if (
            filled &&
            !Y.decodeStateVector(Y.encodeStateVectorFromUpdate(update)).has(
              doc.clientID,
            )
          ) {
            dispose();
            return env.restart();
          }
          base = item.base;
          Y.applyUpdate(doc, update, "server");
        } else {
          if (!filled) fill();
          filled = true;
          base = String(rev);
          await api(path, "POST", {
            base: rev,
            init: true,
            update: encode(Y.encodeStateAsUpdate(doc)),
          });
        }
        if (done || left) return;
        // Text of this draft that waited since its dialog was closed.
        for (const other of rooms) {
          const old = other !== room && other.hand(scene, base);
          if (old) {
            Y.applyUpdate(doc, old, "server");
            pending = pending ? Y.mergeUpdates([pending, old]) : old;
          }
        }
        await sync();
        if (done || left || state.get().phase === "closed") return;
        failures = 0;
        show({ phase: "open", text: t("In sync") });
        if (pending) void flush();
      } catch (error) {
        const e = error as Failure;
        if (done || left) return;
        if (e.status === 409 && failures < 5) {
          // Someone else opened the draft, or the manuscript moved on.
          failures++;
          return attempt();
        }
        if (passing(e)) hold(e, () => void attempt());
        else refused(e);
      }
    };
    await attempt();
  }
  const room = {
    state,
    get base() {
      return base;
    },
    get version() {
      return version;
    },
    join,
    /** The connection may be back. */
    resume() {
      if (done) return;
      if (state.get().phase === "waiting") void flush();
      else if (state.get().phase === "open" && !pending && !sending)
        void sync().catch((e) => hold(e, () => void flush()));
    },
    /** Checks a draft after a request to publish it had no answer. */
    check: () => sync(),
    /**
     * The editor is gone. What the server doesn't have yet is still sent, or
     * rescued if the draft is closed by then.
     */
    leave() {
      if (left) return;
      left = true;
      if (done || !state.get().unsent) return dispose();
      rest = env.html();
      void flush(true);
    },
    unsent(): Unsent | undefined {
      const parts = [sending, pending].filter((x) => !!x?.length);
      if (!parts.length || done) return;
      return {
        scene,
        base,
        update: encode(Y.mergeUpdates(parts as Uint8Array[])),
        html: rest ?? env.html(),
      };
    },
    /** Hands unsent text over to a new editor of the same draft. */
    hand(of: string, at: string) {
      if (!left || of !== scene || at !== base) return;
      const text = room.unsent();
      dispose();
      return text && decode(text.update);
    },
  };
  rooms.add(room);
  return room;
}
