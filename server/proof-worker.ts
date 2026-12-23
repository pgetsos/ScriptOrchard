import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import type { review, suggest } from "./proof.ts";

// Checking a long scene takes a while, and a dictionary needs tens of
// megabytes. A worker keeps both away from everyone else's requests. It starts
// with the first check and ends once nobody has written for some time.

type Task =
  | { kind: "review"; args: Parameters<typeof review> }
  | { kind: "suggest"; args: Parameters<typeof suggest> };
type Job = {
  task: Task;
  /** The account that asked. */
  who: string;
  resolve: (value: any) => void;
  reject: (reason: Error) => void;
};
/** A check that was not done, with a message for the writer. */
export class ProofError extends Error {}

const role = "proofreading",
  minutes = 60_000;

export function proofreader({
  /** How long one check may take. */
  timeout = 20_000,
  /** How long the worker waits for more to do. */
  idle = 5 * minutes,
  /** How many checks may wait, in all and for one account. */
  most = 60,
  each = 10,
} = {}) {
  const waiting: Job[] = [],
    served = new Map<string, number>();
  let worker: Worker | undefined,
    running: Job | undefined,
    timer: NodeJS.Timeout | undefined,
    closed = false,
    turn = 0;
  const over = () => new ProofError("Proofreading stopped. Try again.");

  function stop() {
    const old = worker;
    worker = undefined;
    return old?.terminate();
  }
  function start() {
    const mine = new Worker(new URL(import.meta.url), {
      workerData: role,
      resourceLimits: { maxOldGenerationSizeMb: 1024 },
      // An inherited --env-file or --input-type does not apply to a worker.
      execArgv: [],
    });
    mine.on("message", (result) => {
      if (mine === worker) finish((job) => job.resolve(result));
    });
    const lost = () => {
      if (mine !== worker) return;
      worker = undefined;
      finish((job) => job.reject(over()));
    };
    mine.on("error", lost);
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
    if (running) return;
    clearTimeout(timer);
    if (!waiting.length) {
      served.clear();
      // An idle worker does not keep the server running.
      worker?.unref();
      timer = setTimeout(stop, idle);
      timer.unref();
      return;
    }
    // Writers take turns, so one long queue does not hold up the others.
    const last = (job: Job) => served.get(job.who) ?? 0;
    const job = waiting.reduce((a, b) => (last(b) < last(a) ? b : a));
    waiting.splice(waiting.indexOf(job), 1);
    served.set(job.who, ++turn);
    running = job;
    worker ??= start();
    worker.ref();
    worker.postMessage(job.task);
    timer = setTimeout(() => {
      void stop();
      finish((job) =>
        job.reject(
          new ProofError(
            "This text took too long to check. Try a shorter scene, or choose its languages in Settings.",
          ),
        ),
      );
    }, timeout);
  }
  function run(task: Task, who = "", signal?: AbortSignal): Promise<any> {
    // not translated: nobody is there to read it
    if (signal?.aborted) return Promise.reject(new ProofError("Stopped"));
    // A request can still arrive while the server stops. It must not start
    // another worker.
    if (closed) return Promise.reject(over());
    if (
      waiting.length >= most ||
      waiting.filter((x) => x.who === who).length >= each
    )
      return Promise.reject(
        new ProofError("Proofreading is busy. Try again in a moment."),
      );
    return new Promise((resolve, reject) => {
      const job = { task, who, resolve, reject };
      waiting.push(job);
      // Someone who went on writing no longer needs the answer.
      signal?.addEventListener(
        "abort",
        () => {
          const at = waiting.indexOf(job);
          if (at < 0) return;
          waiting.splice(at, 1);
          // not translated: nobody is there to read it
          reject(new ProofError("Stopped"));
        },
        { once: true },
      );
      next();
    });
  }
  return {
    review: (
      args: Parameters<typeof review>,
      who?: string,
      signal?: AbortSignal,
    ): Promise<ReturnType<typeof review>> =>
      run({ kind: "review", args }, who, signal),
    suggest: (
      args: Parameters<typeof suggest>,
      who?: string,
      signal?: AbortSignal,
    ): Promise<ReturnType<typeof suggest>> =>
      run({ kind: "suggest", args }, who, signal),
    /** Whether a worker holds dictionaries right now. */
    get awake() {
      return !!worker;
    },
    async close() {
      closed = true;
      clearTimeout(timer);
      for (const job of waiting.splice(0)) job.reject(over());
      await stop();
      finish((job) => job.reject(over()));
      clearTimeout(timer);
    },
  };
}

if (!isMainThread && workerData === role) {
  const proof = await import("./proof.ts"),
    { restDictionaries } = await import("./spelling.ts");
  parentPort!.on("message", ({ kind, args }: Task) => {
    parentPort!.postMessage(
      kind === "review" ? proof.review(...args) : proof.suggest(...args),
    );
    restDictionaries(5 * minutes);
  });
}
