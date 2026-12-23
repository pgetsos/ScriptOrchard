// Open event streams and who is where in a project.
import { randomUUID } from "node:crypto";
import type { Response } from "express";
import { can, type Ability, type Role } from "./access.ts";

export type Listener = {
  book: string;
  /** Fingerprint of the session that opened the stream. */
  session: string;
  name: string;
  /** The link that a reader without an account came with. */
  link?: string;
  /** What this person may do now. "none" once the session or access ended. */
  role: () => Role | "none";
};
type Stream = Listener & { opened: Role };

/**
 * Browsers open one stream per tab, and a second one for a shared draft.
 * Readers with a link can't take the places of people with an account.
 */
export const streamLimits = {
  session: 6,
  person: 30,
  link: 250,
  links: 600,
  server: 1000,
};
/** A connection this far behind is closed. The browser opens a new one. */
const backlog = 16 * 1024 * 1024;

export function liveHub(
  universe: (book: string) => string | undefined,
  limits = streamLimits,
) {
  const streams = new Map<Response, Stream>();
  /** Ends a stream whose session or role isn't the one it was opened with. */
  function current(client: Response, stream: Stream) {
    if (stream.role() === stream.opened) return true;
    streams.delete(client);
    client.end();
    return false;
  }
  function send(
    to: (book: string) => boolean,
    message: string,
    ability: Ability,
  ) {
    for (const [client, stream] of streams) {
      if (!to(stream.book) || !current(client, stream)) continue;
      if (!can(stream.opened, ability)) continue;
      if (client.writableLength > backlog) client.destroy();
      else client.write(message);
    }
  }
  return {
    /** Keeps a response open. False when there are too many already. */
    open(res: Response, listener: Listener) {
      const role = listener.role();
      if (role === "none") return false;
      let session = 0,
        person = 0,
        link = 0,
        links = 0;
      for (const other of streams.values()) {
        if (other.link) links++;
        if (other.link === listener.link) link++;
        if (other.session === listener.session) session++;
        if (other.name === listener.name) person++;
      }
      if (
        session >= limits.session ||
        person >= limits.person ||
        (listener.link && (link >= limits.link || links >= limits.links)) ||
        streams.size >= limits.server
      )
        return false;
      const stream = { ...listener, opened: role };
      res.set({
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
      });
      res.write(": open\n\n");
      streams.set(res, stream);
      const timer = setInterval(() => {
        if (current(res, stream)) res.write(": ping\n\n");
      }, 20000);
      timer.unref();
      res.on("close", () => {
        clearInterval(timer);
        streams.delete(res);
      });
      return true;
    },
    /** Sends an event to everyone in this project who has the ability. */
    send(
      book: string,
      event: string,
      data: unknown,
      ability: Ability = "read",
    ) {
      send(
        (at) => at === book,
        "event: " + event + "\n" + "data: " + JSON.stringify(data) + "\n\n",
        ability,
      );
    },
    /** Tells every project that shares a Codex with this one to look again. */
    changed(book: string) {
      const group = universe(book);
      send((at) => universe(at) === group, "data: changed\n\n", "read");
    },
    size: () => streams.size,
    /** Ends the streams of everyone who was signed out, removed or demoted. */
    recheck() {
      for (const [client, stream] of streams) current(client, stream);
    },
    close() {
      for (const client of streams.keys()) client.end();
      streams.clear();
    },
  };
}

type Peer = {
  name: string;
  book: string;
  scene: string;
  from: number;
  to: number;
};
/** Who is looking at which project, from their regular requests. */
export function presence(perSession = 20) {
  // A tab chooses its own name, so the name counts within its session only.
  const sessions = new Map<
    string,
    Map<string, Peer & { id: string; time: number }>
  >();
  return {
    seen(session: string, tab: string, peer: Peer, time = Date.now()) {
      let tabs = sessions.get(session);
      if (!tabs) sessions.set(session, (tabs = new Map()));
      const id = tabs.get(tab)?.id ?? randomUUID();
      tabs.delete(tab);
      tabs.set(tab, { ...peer, id, time });
      if (tabs.size > perSession) tabs.delete(tabs.keys().next().value!);
    },
    others(book: string, session: string, tab: string, now = Date.now()) {
      const here: (Peer & { id: string; time: number })[] = [];
      for (const [owner, tabs] of sessions) {
        for (const [key, peer] of tabs)
          if (peer.time < now - 9000) tabs.delete(key);
          else if (peer.book === book && (owner !== session || key !== tab))
            here.push(peer);
        if (!tabs.size) sessions.delete(owner);
      }
      return {
        names: here.map((peer) => peer.name),
        cursors: here
          .filter((peer) => peer.scene && peer.time > now - 4500)
          .map(({ id, name, scene, from, to }) => ({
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
