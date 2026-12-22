import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import { fromWord } from "./read-word.ts";
import type { Project } from "../shared/model.ts";

// Parsing turns a Word file into many small objects, so even one within the
// size limit can need far more memory than its text. A worker keeps that, and
// the time it takes, away from everyone else's requests.
const limits = { maxOldGenerationSizeMb: 1024 },
  timeout = 60000;

function convert(file: Buffer, resourceLimits: Worker["resourceLimits"]) {
  return new Promise<Project>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: file,
      resourceLimits,
      // An inherited --env-file or --input-type does not apply to a worker.
      execArgv: [],
    });
    const timer = setTimeout(() => {
      reject(Error("The document took too long to read"));
      void worker.terminate();
    }, timeout);
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => {
      clearTimeout(timer);
      reject(Error("The document could not be read"));
    });
  });
}

let last: Promise<unknown> = Promise.resolve();
/** Reads a Word file in a worker, one at a time to bound the memory in use. */
export function importWord(file: Buffer, resourceLimits = limits) {
  const next = last.then(() => convert(file, resourceLimits));
  last = next.catch(() => {});
  return next;
}

if (!isMainThread && workerData instanceof Uint8Array)
  parentPort!.postMessage(await fromWord(Buffer.from(workerData)));
