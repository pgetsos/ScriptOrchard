import { changeWords } from "../shared/dictionary.ts";
import { channel } from "./channel.ts";

export type WordChange = { add?: string[]; remove?: string[] };

/**
 * The writer's own dictionary. A change shows at once. Requests go one at a
 * time, and an answer never hides the changes that are still on their way.
 */
export function createWords(
  initial: string[],
  send: (change: WordChange) => Promise<{ words: string[] }>,
) {
  let stored = initial,
    waiting: WordChange[] = [],
    queue: Promise<void> = Promise.resolve();
  const list = channel(initial);
  const show = () => list.set(waiting.reduce(changeWords, stored));
  function change(change: WordChange) {
    waiting.push(change);
    show();
    const job = queue.then(async () => {
      try {
        stored = (await send(change)).words;
      } finally {
        waiting = waiting.filter((x) => x !== change);
        show();
      }
    });
    queue = job.catch(() => {});
    return job;
  }
  return { list, change };
}
