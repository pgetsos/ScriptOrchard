// Text of shared drafts that the server doesn't have yet. It is separate from
// room.ts, so the workspace can ask without loading the shared editor.

import type { Clock, Env } from "./sync.ts";

export type Unsent = {
  scene: string;
  /** The draft it belongs to. A closed and reopened draft is another one. */
  base: string;
  update: string;
  /** The whole text, in case the draft is closed when this is sent. */
  html: string;
};
export type Failure = Error & {
  status?: number;
  retryAfter?: number;
  unanswered?: boolean;
};
/** Whether the same request can work later. */
export const passing = (e: Failure) =>
  e.unanswered ||
  e instanceof TypeError ||
  [401, 408, 429].includes(e.status ?? 0) ||
  (e.status ?? 0) >= 500;
export const roomPath = (scene: string) => "room/" + encodeURIComponent(scene);

type Holder = {
  unsent: () => Unsent | undefined;
  /** Hands its text over to a new editor of the same draft. */
  hand: (scene: string, base: string) => Uint8Array | undefined;
};
/** Everything that holds such text, also after its dialog was closed. */
export const rooms = new Set<Holder>();
export const unsentRooms = () =>
  [...rooms].map((room) => room.unsent()).filter((x) => !!x);

/** Sends text that an earlier page left on this device, until it works. */
export function resend(
  text: Unsent,
  env: { api: Env["api"]; clock: Clock },
  rescue: (scene: string, html: string) => void,
) {
  const { scene, base, update } = text;
  let failures = 0;
  const holder: Holder = { unsent: () => text, hand: () => undefined };
  rooms.add(holder);
  const send = async () => {
    try {
      await env.api(roomPath(scene), "POST", { base, update });
    } catch (error) {
      if (passing(error as Failure)) {
        env.clock.after(
          Math.min(30_000, 1000 * 2 ** failures++),
          () => void send(),
        );
        return;
      }
      // The draft is closed or can't be written any more.
      rescue(scene, text.html);
    }
    rooms.delete(holder);
  };
  return send();
}
