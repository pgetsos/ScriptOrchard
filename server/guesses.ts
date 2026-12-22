// Slows down password guesses for one account, whatever address they come from.
// Nobody is locked out: attempts are only spaced out, and a browser that has
// signed in to the account before has a count of its own.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const free = 5, // attempts before the first wait
  longest = 5000,
  queue = 3, // attempts that may wait at the same time
  memory = 15 * 60000,
  accounts = 5000;
type Count = { tries: number; waiting: number; next: number; last: number };

export function guesses(key: string, wait: (ms: number) => unknown = sleep) {
  const counts = new Map<string, Count>();
  const mark = (name: string, id: string) =>
    createHmac("sha256", key)
      .update("device:" + name + ":" + id)
      .digest("hex");
  const knows = (name: string, device = "") => {
    const [id, seal] = device.split(".");
    const expected = Buffer.from(mark(name, id));
    const given = Buffer.from(seal ?? "");
    return expected.length === given.length && timingSafeEqual(expected, given)
      ? id
      : "";
  };
  function countOf(at: string, now: number) {
    const old = counts.get(at);
    const count =
      old && (old.waiting || old.last > now - memory)
        ? old
        : { tries: 0, waiting: 0, next: 0, last: now };
    // The least recently used come first and are forgotten first.
    counts.delete(at);
    counts.set(at, count);
    for (const oldest of counts.keys()) {
      if (counts.size <= accounts) break;
      counts.delete(oldest);
    }
    return count;
  }
  return {
    /** A cookie value that lets a browser be recognised for this account. */
    remember(name: string) {
      const id = randomBytes(12).toString("hex");
      return id + "." + mark(name, id);
    },
    /**
     * Waits for a turn to check a password. Returns nothing when too many
     * attempts are waiting. Otherwise call the result once the password proved
     * right, so honest mistakes are forgotten.
     */
    async turn(name: string, device?: string, now = Date.now()) {
      const at = name.slice(0, 64) + "\n" + knows(name, device);
      const count = countOf(at, now);
      const over = count.tries - free;
      if (over >= 0) {
        if (count.waiting >= queue) return;
        const pause = Math.min(longest, 500 * 2 ** Math.min(over, 10));
        count.next = Math.max(now, count.next) + pause;
        count.tries++;
        count.waiting++;
        await wait(count.next - now);
        count.waiting--;
      } else count.tries++;
      count.last = Math.max(count.last, now);
      return () => {
        count.tries = 0;
      };
    },
  };
}
