import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import type { ExportOptions } from "../../shared/exports.ts";
import { log } from "../log.ts";
import type { Made } from "../publish.ts";
import type { Extra, Manuscript } from "./edition.ts";

// Making a file from a whole book takes seconds and a lot of memory. A worker
// keeps both away from everyone else's requests. It starts with the first
// export and ends when nobody has asked for one for some time.

type Task = {
  manuscript: Manuscript;
  options: ExportOptions;
  extra: Extra;
  /** Only the first pages, to look at. */
  preview?: boolean;
};
type Job = {
  key: string;
  /** A preview. Files that people wait for come first. */
  preview: boolean;
  task: () => Task;
  /** How many requests wait for this file. */
  wanted: number;
  done: Promise<Made>;
  resolve: (file: Made) => void;
  reject: (reason: Error) => void;
};
type Answer = Made | { problem: unknown };
/** A file that was not made, with a message for the writer. */
export class ExportError extends Error {
  /** Whether trying again later can help. */
  busy: boolean;
  constructor(message: string, busy = false) {
    super(message);
    this.busy = busy;
  }
}
const stopped = () =>
  new ExportError("The export stopped before it was ready. Try again.", true);

/** Pictures that can move to the worker instead of being copied. */
const movable = ({ cover, pictures }: Extra) => {
  const list = new Set<ArrayBuffer>();
  for (const data of [cover?.data, ...(pictures?.values() ?? [])])
    // Small files can share their memory with others.
    if (
      data instanceof Uint8Array &&
      data.buffer instanceof ArrayBuffer &&
      data.byteLength === data.buffer.byteLength
    )
      list.add(data.buffer);
  return [...list];
};

const role = "exports",
  mib = 1024 * 1024;

export function exporter({
  /** How long one file may take, and one preview. */
  timeout = 60_000,
  previewTimeout = 20_000,
  /** How long the worker and the finished files are kept. */
  idle = 5 * 60_000,
  /** How many files may wait. */
  most = 20,
  /** Bytes of finished files to keep. */
  room = 64 * mib,
  resourceLimits = { maxOldGenerationSizeMb: 1024 } as Worker["resourceLimits"],
} = {}) {
  const waiting: Job[] = [],
    /** Finished files. The one used last is at the end. */
    kept = new Map<string, Made>();
  let worker: Worker | undefined,
    running: Job | undefined,
    timer: NodeJS.Timeout | undefined,
    closed = false,
    used = 0;

  function keep(key: string, file: Made) {
    // One huge book must not push out everything else.
    if (closed || file.data.byteLength > room / 4) return;
    kept.set(key, file);
    used += file.data.byteLength;
    for (const [old, { data }] of kept) {
      if (used <= room) break;
      kept.delete(old);
      used -= data.byteLength;
    }
  }
  function stop() {
    const old = worker;
    worker = undefined;
    return old?.terminate();
  }
  function start() {
    const mine = new Worker(new URL(import.meta.url), {
      workerData: role,
      resourceLimits,
      // An inherited --env-file or --input-type does not apply to a worker.
      execArgv: [],
    });
    mine.on("message", (answer: Answer) => {
      if (mine !== worker) return;
      finish((job) => {
        if ("problem" in answer) {
          log("error", "Export failed", { error: answer.problem });
          job.reject(new ExportError("Could not make this file."));
          return;
        }
        keep(job.key, answer);
        job.resolve(answer);
      });
    });
    let reason: unknown;
    const lost = () => {
      if (mine !== worker) return;
      worker = undefined;
      log("error", "Export worker stopped", { error: reason });
      finish((job) =>
        job.reject(
          (reason as { code?: string } | undefined)?.code ===
            "ERR_WORKER_OUT_OF_MEMORY"
            ? new ExportError(
                "This manuscript needs too much memory. Try another format, or split its longest scenes.",
              )
            : stopped(),
        ),
      );
    };
    mine.on("error", (error) => {
      reason = error;
      lost();
    });
    mine.on("exit", lost);
    return mine;
  }
  function finish(answer: (job: Job) => void) {
    const job = running;
    running = undefined;
    clearTimeout(timer);
    if (job) answer(job);
    next();
  }
  function next() {
    if (running || closed) return;
    clearTimeout(timer);
    const file = waiting.findIndex((x) => !x.preview);
    const [job] = waiting.splice(Math.max(0, file), 1);
    if (!job) {
      // An idle worker does not keep the server running.
      worker?.unref();
      timer = setTimeout(() => {
        void stop();
        kept.clear();
        used = 0;
      }, idle);
      timer.unref();
      return;
    }
    running = job;
    worker ??= start();
    worker.ref();
    timer = setTimeout(
      () => {
        void stop();
        finish((job) =>
          job.reject(
            new ExportError(
              job.preview
                ? "The preview took too long. The file itself may still work."
                : "This file took too long to make. Try another format, or split the longest scenes.",
            ),
          ),
        );
      },
      job.preview ? previewTimeout : timeout,
    );
    try {
      const task = job.task();
      worker.postMessage(task, movable(task.extra));
    } catch (error) {
      log("error", "Export failed", { error });
      finish((job) => job.reject(new ExportError("Could not make this file.")));
    }
  }
  return {
    /**
     * Makes a file, or returns the one made before for the same `key`. The key
     * must name everything the file depends on, the reader's role included.
     */
    async make(
      key: string,
      task: () => Task,
      signal?: AbortSignal,
      preview = false,
    ): Promise<Made> {
      const ready = kept.get(key);
      if (ready) {
        kept.delete(key);
        kept.set(key, ready);
        return ready;
      }
      if (closed) throw stopped();
      let job =
        running?.key === key ? running : waiting.find((x) => x.key === key);
      if (!job) {
        if (waiting.length >= most) {
          // A preview gives its place to a file.
          const last = preview ? -1 : waiting.findLastIndex((x) => x.preview);
          if (last < 0)
            throw new ExportError(
              "Other files are still being made. Try again in a moment.",
              true,
            );
          waiting.splice(last, 1)[0].reject(stopped());
        }
        const added = { key, task, preview, wanted: 0 } as Job;
        added.done = new Promise((resolve, reject) => {
          Object.assign(added, { resolve, reject });
        });
        job = added;
        waiting.push(job);
        next();
      }
      const mine = job;
      mine.wanted++;
      // A file nobody waits for any more is not started.
      signal?.addEventListener(
        "abort",
        () => {
          mine.wanted--;
          const at = waiting.indexOf(mine);
          if (mine.wanted || at < 0) return;
          waiting.splice(at, 1);
          mine.reject(stopped());
        },
        { once: true },
      );
      return mine.done;
    },
    /** Whether a worker is there right now. */
    get awake() {
      return !!worker;
    },
    /** Bytes of finished files. */
    get size() {
      return used;
    },
    async close() {
      closed = true;
      clearTimeout(timer);
      for (const job of waiting.splice(0)) job.reject(stopped());
      const job = running;
      running = undefined;
      await stop();
      job?.reject(stopped());
      kept.clear();
      used = 0;
    },
  };
}

if (!isMainThread && workerData === role) {
  const { make, preview } = await import("../publish.ts");
  parentPort!.on("message", async (task: Task) => {
    try {
      const { data, notice } = await (task.preview ? preview : make)(
        task.manuscript,
        task.options,
        task.extra,
      );
      // A copy of its own can move to the other thread without copying again.
      const file = new Uint8Array(data);
      parentPort!.postMessage({ data: file, notice }, [file.buffer]);
    } catch (error) {
      parentPort!.postMessage({ problem: error });
    }
  });
}
