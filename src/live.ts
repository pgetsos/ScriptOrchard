// Hears from the server when the project changed and who else is here. Like
// sync.ts it has no React and no browser in it.
//
// The event stream says that something changed. A small regular request finds
// what the stream missed, and shows the others that this tab is still open.

import type { Clock } from "./sync.ts";

export type Cursor = {
  name: string;
  id: string;
  scene: string;
  from: number;
  to: number;
};
type Presence = {
  rev: number;
  names: string[];
  cursors: Cursor[];
  role?: string;
  /** The role in this project, which says more than `role`. */
  access?: string;
};
type Stream = {
  opened: () => void;
  /** An event with a name, or "" for the news that the project changed. */
  event: (name: string, data: string) => void;
  /** `ended` when the browser has given up on it. */
  failed: (ended: boolean) => void;
};
export type LiveEnv = {
  api: <T>(path: string) => Promise<T>;
  clock: Clock;
  visible: () => boolean;
  /** Where this writer is, as parameters of the request. */
  place: () => Record<string, string>;
  seen: (names: string[], cursors: Cursor[]) => void;
  /** Opens the event stream and returns a function that closes it. */
  stream: (on: Stream) => () => void;
  sync: {
    readonly rev: number;
    hear: (rev: number) => Promise<void>;
    /** False when this person may now do more or less than before. */
    sameAccess: (role?: string, access?: string) => boolean;
    verify: () => Promise<void>;
    wake: (sure?: boolean) => void;
  };
};
const second = 1000,
  alone = 4 * second,
  together = 1.5 * second,
  longest = 30 * second;

export function createLive(env: LiveEnv) {
  const { clock, sync } = env;
  const rooms = new Set<{
    event: (data: string) => void;
    opened: () => void;
  }>();
  let stopped = true,
    busy = false,
    again = false,
    streaming = false,
    company = false,
    failures = 0,
    drops = 0,
    notBefore = 0,
    stopPoll = () => {},
    stopRetry = () => {},
    close = () => {};
  const wait = (tries: number) =>
    Math.min(longest, second * 2 ** (tries - 1)) * (0.75 + clock.random() / 2);

  function plan(ms: number) {
    stopPoll();
    if (!stopped && env.visible())
      stopPoll = clock.after(
        Math.max(ms, notBefore - clock.now()),
        () => void poll(),
      );
  }
  async function poll() {
    stopPoll();
    if (stopped || !env.visible()) return;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    again = false;
    const at = sync.rev;
    try {
      const data = await env.api<Presence>(
        "live?" +
          new URLSearchParams({
            ...env.place(),
            // Changes are fetched separately, so never ask for the project.
            rev: String(Number.MAX_SAFE_INTEGER),
          }),
      );
      if (stopped) return;
      // A cancelled or partial reply must not erase who is here.
      if (
        !Array.isArray(data?.names) ||
        !Array.isArray(data.cursors) ||
        !Number.isInteger(data.rev)
      )
        throw Error("Incomplete reply");
      const back = failures > 0;
      failures = 0;
      company = data.names.length > 0;
      env.seen(data.names, data.cursors);
      if (!sync.sameAccess(data.role, data.access)) return;
      if (back) sync.wake();
      // A save that finished meanwhile makes an older number old news.
      if (data.rev > sync.rev || (data.rev < sync.rev && sync.rev === at))
        await sync.hear(data.rev);
      else if (back) await sync.verify();
    } catch (error) {
      failures++;
      const pause = (error as { retryAfter?: number }).retryAfter;
      if (pause) notBefore = clock.now() + Math.min(600, pause) * second;
    } finally {
      busy = false;
      plan(
        again && !failures
          ? 0
          : failures
            ? wait(failures)
            : company
              ? together
              : streaming
                ? alone
                : 2 * second,
      );
    }
  }
  function connect() {
    stopRetry();
    close();
    let current = true;
    const end = env.stream({
      opened() {
        if (!current) return;
        streaming = true;
        // What happened before the stream opened was not announced.
        if (drops) sync.wake();
        drops = 0;
        void poll();
        rooms.forEach((room) => room.opened());
      },
      event(name, data) {
        if (!current) return;
        if (name === "room") rooms.forEach((room) => room.event(data));
        else void poll();
      },
      failed(ended) {
        if (!current) return;
        streaming = false;
        // While it isn't closed, the browser connects again by itself.
        if (!ended) return void (drops ||= 1);
        close();
        drops++;
        if (!stopped) stopRetry = clock.after(wait(drops), connect);
      },
    });
    close = () => {
      current = streaming = false;
      close = () => {};
      end();
    };
  }
  /** The browser is online again, or the tab is back in front. */
  function resume() {
    if (stopped) return;
    if (failures) failures = 1;
    if (!streaming && drops > 1) {
      drops = 1;
      connect();
    }
    sync.wake();
    void poll();
  }
  return {
    start() {
      stopped = false;
      connect();
      void poll();
    },
    stop() {
      stopped = true;
      stopPoll();
      stopRetry();
      close();
    },
    resume,
    /** Events of shared drafts, over the one stream this tab has. */
    join(room: { event: (data: string) => void; opened: () => void }) {
      rooms.add(room);
      return () => void rooms.delete(room);
    },
  };
}
export type Live = ReturnType<typeof createLive>;
