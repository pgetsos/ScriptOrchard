// Open event streams and who is where in a project.
import type { Response } from "express";

type Subscription = { book: string; check: () => boolean };

export function liveHub(universe: (book: string) => string | undefined) {
  const subscriptions = new Map<Response, Subscription>();
  function send(to: (book: string) => boolean, message: string) {
    for (const [client, sub] of subscriptions)
      if (to(sub.book) && sub.check()) client.write(message);
  }
  return {
    /** Keeps a response open until the session or the access behind it ends. */
    open(res: Response, book: string, check: () => boolean) {
      res.set({
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
      });
      res.write(": open\n\n");
      subscriptions.set(res, { book, check });
      const timer = setInterval(() => {
        if (!check()) res.end();
        else res.write(": ping\n\n");
      }, 20000);
      res.on("close", () => {
        clearInterval(timer);
        subscriptions.delete(res);
      });
    },
    /** Sends an event to everyone who has this project open. */
    send(book: string, event: string, data: unknown) {
      send(
        (at) => at === book,
        "event: " + event + "\n" + "data: " + JSON.stringify(data) + "\n\n",
      );
    },
    /** Tells every project that shares a Codex with this one to look again. */
    changed(book: string) {
      const group = universe(book);
      send((at) => universe(at) === group, "data: changed\n\n");
    },
    /** Ends streams whose session or access is gone. */
    recheck() {
      for (const [client, sub] of subscriptions) if (!sub.check()) client.end();
    },
    close() {
      for (const client of subscriptions.keys()) client.end();
      subscriptions.clear();
    },
  };
}

type Peer = {
  name: string;
  book: string;
  time: number;
  scene: string;
  from: number;
  to: number;
};
/** Who is looking at which project, from their regular requests. */
export function presence() {
  const peers = new Map<string, Peer>();
  return {
    seen(client: string, peer: Omit<Peer, "time">, time = Date.now()) {
      peers.set(client, { ...peer, time });
    },
    others(book: string, client: string, now = Date.now()) {
      for (const [k, v] of peers) if (v.time < now - 9000) peers.delete(k);
      const here = [...peers].filter(
        ([k, v]) => v.book === book && k !== client,
      );
      return {
        names: here.map(([, v]) => v.name),
        cursors: here
          .filter(([, v]) => v.scene && v.time > now - 4500)
          .map(([id, { name, scene, from, to }]) => ({
            id,
            name,
            scene,
            from,
            to,
          })),
      };
    },
  };
}
