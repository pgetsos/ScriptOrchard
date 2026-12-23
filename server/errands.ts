// Small jobs that run beside the requests: sending backups away, delivering
// webhooks, looking for a new release. Each has its own turn, so a slow one
// holds up nobody else, and stopping the server waits for none of them long.
import { log } from "./log.ts";

type Errand = (signal: AbortSignal, now: number) => Promise<unknown>;

export function errands(list: Record<string, Errand>, every = 60000) {
  const running = new Map<string, Promise<void>>(),
    again = new Set<string>(),
    end = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  /** Runs one now, or once more after the run that is going on. */
  function run(name: string): Promise<void> {
    if (end.signal.aborted) return Promise.resolve();
    const open = running.get(name);
    if (open) {
      again.add(name);
      return open;
    }
    const work = (async () => {
      do {
        again.delete(name);
        try {
          await list[name](end.signal, Date.now());
        } catch (error) {
          if (!end.signal.aborted)
            log("error", "Background work failed", { what: name, error });
        }
      } while (again.has(name) && !end.signal.aborted);
      running.delete(name);
    })();
    running.set(name, work);
    return work;
  }
  return {
    run,
    start() {
      timer = setInterval(() => {
        for (const name of Object.keys(list))
          if (!running.has(name)) void run(name);
      }, every);
      timer.unref();
    },
    async stop() {
      clearInterval(timer);
      end.abort();
      await Promise.all(running.values());
    },
  };
}
