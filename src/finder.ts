import type { Project } from "../shared/model.ts";
import type { FindOptions, Found, Plan, Selection } from "./find.ts";
import type { Hit } from "./find.worker.ts";
import type { Kind } from "./places.ts";

// Asks the search worker. One question at a time: a new one replaces the one
// before, and a pattern without progress for a while is stopped.

type Common = { query: string; options: FindOptions };
type InProject = Common & {
  kinds: Kind[];
  /** The entry being renamed, whose own name isn't a mention. */
  renaming?: string;
};
export type Job =
  | (InProject & { type: "search"; limit: number; replacement?: string })
  | (InProject & { type: "plan"; replacement: string; selection: Selection })
  | (Common & { type: "paragraphs"; texts: string[] });
type Results = { search: Found; plan: Plan; paragraphs: Hit[] };
export type Question = { id: number; job: Job; project?: Project };
export type Answer = {
  id: number;
  progress?: number;
  result?: unknown;
  error?: string;
};

// These stay in English, and t() translates them where they are shown.
// i18n
export const problems = {
  slow: "This pattern takes too long. Try a simpler one, for example with fewer + and * signs.",
  start: "The search could not start. Reload the page to try again.",
  failed: "The search failed.",
};
/** A newer question took the place of this one. */
export class Superseded extends Error {}

export function createFinder(patience = 2500) {
  let worker: Worker | undefined,
    loaded: Project | undefined,
    last = 0,
    // The worker answered at least once, and has a question at the moment.
    ready = false,
    busy = false,
    drop: ((error: Error) => void) | undefined;
  function stop() {
    worker?.terminate();
    worker = loaded = undefined;
    ready = busy = false;
  }
  function ask<J extends Job>(
    job: J,
    project?: Project,
    onProgress?: (share: number) => void,
  ): Promise<Results[J["type"]]> {
    drop?.(new Superseded());
    const id = ++last;
    return new Promise((resolve, reject) => {
      let timer = 0;
      const wait = (ms: number, then: () => void) => {
        clearTimeout(timer);
        timer = window.setTimeout(then, ms);
      };
      const fail = (error: Error) => {
        clearTimeout(timer);
        if (last === id) drop = undefined;
        reject(error);
      };
      const giveUp = (message: string) => {
        stop();
        fail(Error(message));
      };

      drop = fail;
      function send() {
        worker ??= new Worker(new URL("./find.worker.ts", import.meta.url), {
          type: "module",
        });
        worker.onerror = () => giveUp(problems.start);
        worker.onmessage = ({ data }: MessageEvent<Answer>) => {
          ready = true;
          if (data.id !== id) return;
          if (data.progress !== undefined) {
            wait(patience, () => giveUp(problems.slow));
            onProgress?.(data.progress);
            return;
          }
          busy = false;
          if (data.error) return fail(Error(data.error));
          clearTimeout(timer);
          drop = undefined;
          resolve(data.result as Results[J["type"]]);
        };
        busy = true;
        const question: Question = { id, job };
        if (project && project !== loaded) question.project = loaded = project;
        worker.postMessage(question);
        // Loading the worker takes a while on a slow connection.
        wait(20000, () => giveUp(problems.start));
      }
      const stuck = busy && ready;
      send();
      // The question before may be a pattern that never ends.
      if (stuck)
        wait(400, () => {
          stop();
          send();
        });
    });
  }
  return {
    ask,
    stop() {
      stop();
      drop?.(new Superseded());
    },
  };
}
export type Finder = ReturnType<typeof createFinder>;
