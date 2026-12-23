import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import { log } from "../log.ts";
import type { Conversion } from "../sceneText.ts";
import { ImportError } from "./problem.ts";
import type { How } from "./read.ts";

// Reading a file turns it into many small objects, so even one within the size
// limit can need far more memory than its text. A worker keeps that, and the
// time it takes, away from everyone else's requests. Each file gets a worker
// of its own, one at a time.

type Work = { file: Uint8Array; how: How } | Conversion;
type Job = {
  work: Work;
  /** The account that asked. */
  who: string;
  resolve: (found: Uint8Array) => void;
  reject: (reason: Error) => void;
};
type Answer = { found: Uint8Array } | { problem: string };
const role = "import";
const stopped = () =>
  new ImportError("Reading the file stopped. Try again.", true);

export function importer({
  /** How long one file may take. */
  timeout = 60_000,
  /** How many files may wait, in all and for one account. */
  most = 8,
  each = 2,
  resourceLimits = { maxOldGenerationSizeMb: 1024 } as Worker["resourceLimits"],
} = {}) {
  const waiting: Job[] = [];
  let running: { job: Job; worker: Worker } | undefined,
    closed = false;

  function next() {
    if (running || closed) return;
    const job = waiting.shift();
    if (!job) return;
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { role, work: job.work },
      resourceLimits,
      // An inherited --env-file or --input-type does not apply to a worker.
      execArgv: [],
    });
    const mine = (running = { job, worker });
    const finish = (answer: () => void) => {
      if (running !== mine) return;
      running = undefined;
      clearTimeout(timer);
      void worker.terminate();
      answer();
      next();
    };
    const timer = setTimeout(
      () =>
        finish(() =>
          job.reject(
            new ImportError(
              "This file took too long to read. Split it and import the parts.",
            ),
          ),
        ),
      timeout,
    );
    worker.once("message", (answer: Answer) =>
      finish(() =>
        "found" in answer
          ? job.resolve(answer.found)
          : job.reject(new ImportError(answer.problem)),
      ),
    );
    worker.once("error", (error: Error & { code?: string }) =>
      finish(() => {
        const full = error.code === "ERR_WORKER_OUT_OF_MEMORY";
        // The message could quote the manuscript.
        log("warn", "Import failed", { reason: error.code ?? error.name });
        job.reject(
          Object.assign(
            new ImportError(
              full
                ? "This file needs too much memory. Split it and import the parts."
                : "This file is damaged or in an unknown form, so it could not be read.",
            ),
            full ? { code: error.code } : {},
          ),
        );
      }),
    );
    worker.once("exit", () => finish(() => job.reject(stopped())));
  }
  const start = (work: Work, who: string, signal?: AbortSignal) =>
    new Promise<Uint8Array>((resolve, reject) => {
      if (closed || signal?.aborted) return reject(stopped());
      if (
        waiting.length >= most ||
        waiting.filter((x) => x.who === who).length >= each
      )
        return reject(
          new ImportError(
            "Other files are still being read. Try again in a moment.",
            true,
          ),
        );
      const job = { work, who, resolve, reject };
      waiting.push(job);
      // Nobody waits for the answer any more.
      signal?.addEventListener(
        "abort",
        () => {
          const at = waiting.indexOf(job);
          if (at >= 0) waiting.splice(at, 1);
          else if (running?.job === job) void running.worker.terminate();
          reject(stopped());
        },
        { once: true },
      );
      next();
    });
  return {
    /** Reads a file. Gives what shared/imports.ts calls `Found`, as JSON. */
    read: (file: Uint8Array, how: How, who = "", signal?: AbortSignal) =>
      start({ file, how }, who, signal),
    /** Does what `convert` in sceneText.ts does. */
    convert: async (work: Conversion, who = "", signal?: AbortSignal) =>
      JSON.parse(
        new TextDecoder().decode(await start(work, who, signal)),
      ) as string,
    async close() {
      closed = true;
      for (const job of waiting.splice(0)) job.reject(stopped());
      await running?.worker.terminate();
    },
  };
}

if (!isMainThread && workerData?.role === role) {
  const { work } = workerData as Job;
  const result = async () => {
    if (!("file" in work))
      return (await import("../sceneText.ts")).convert(work);
    const { file, how } = work;
    const { read } = await import("./read.ts");
    return read(
      Buffer.from(file.buffer, file.byteOffset, file.byteLength),
      how,
    );
  };
  let answer: Answer;
  try {
    const found = await result();
    // A copy of its own can move to the other thread without copying again.
    answer = { found: new TextEncoder().encode(JSON.stringify(found)) };
  } catch (error) {
    if (!(error instanceof ImportError)) throw error;
    answer = { problem: error.message };
  }
  parentPort!.postMessage(
    answer,
    "found" in answer ? [answer.found.buffer as ArrayBuffer] : [],
  );
}
