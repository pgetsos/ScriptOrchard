import { fork } from "node:child_process";
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";
import type { Worker, WorkerOptions } from "node:worker_threads";
import { log } from "./log.ts";

// Heavy work runs in a worker, and the worker in a process of its own. Whatever
// happens to that process, the server goes on.

/** What the process gets to know. Passwords and keys are not among it. */
const known =
  /^(path|home|userprofile|temp|tmp|tmpdir|systemroot|windir|lang|lc_all|tz|ld_library_path|node_env|log_level)$/i;
const start = fileURLToPath(new URL("./helper-process.ts", import.meta.url));

/** The first message to the process. */
export type Order = Pick<WorkerOptions, "workerData" | "resourceLimits"> & {
  file: string;
};
/** What the process tells about its worker. */
export type News =
  | { message: unknown }
  | { error: { name: string; message: string; code?: string } };

/** A worker, as in node:worker_threads, in a process of its own. */
export class Helper extends EventEmitter<{
  message: [any];
  error: [Error & { code?: string }];
  exit: [];
}> {
  #child;
  #over = false;
  #gone: Promise<void>;
  constructor(
    file: URL,
    options: {
      workerData: unknown;
      resourceLimits: Worker["resourceLimits"];
    },
  ) {
    super();
    const child = (this.#child = fork(start, {
      env: Object.fromEntries(
        Object.entries(process.env).filter(([name]) => known.test(name)),
      ),
      // An inherited --env-file or --input-type does not apply here.
      execArgv: [],
      // Moves bytes as they are.
      serialization: "advanced",
      stdio: ["ignore", "inherit", "inherit", "ipc"],
      windowsHide: true,
    }));
    child.on("message", (news: News) => {
      if (this.#over) return;
      if ("message" in news) this.emit("message", news.message);
      else {
        const { name, message, code } = news.error;
        // By this type, the log knows a message that can quote a manuscript.
        const made = name === "SyntaxError" ? SyntaxError : Error;
        this.#fail(Object.assign(made(message), { name, code }));
      }
    });
    const ended = new Promise<string | undefined>((resolve) => {
      // There can be more than one, and each needs a listener.
      child.on("error", (error) => {
        log("error", "A helper process failed", { error });
        if (child.connected) child.disconnect();
        resolve(undefined);
      });
      child.once("exit", (code, signal) => {
        // Node or the system ended it, which they do when memory runs out.
        const broken = signal
          ? !/^SIG(TERM|INT|HUP)$/.test(signal)
          : (code ?? 0) > 128;
        resolve(broken ? (signal ?? String(code)) : undefined);
      });
    });
    // Its last words can arrive after its end.
    const heard = new Promise<void>((resolve) => {
      child.once("disconnect", resolve);
    });
    this.#gone = ended.then(async (reason) => {
      if (child.connected) await heard;
      if (reason)
        this.#fail(
          Object.assign(Error("The process ended: " + reason), {
            code: "ERR_WORKER_OUT_OF_MEMORY",
          }),
        );
      this.#over = true;
      this.emit("exit");
    });
    this.#send({ file: file.href, ...options } satisfies Order);
  }
  #fail(error: Error & { code?: string }) {
    if (this.#over) return;
    this.#over = true;
    this.emit("error", error);
  }
  #send(value: object) {
    // A process that is gone says so itself.
    if (this.#child.connected) this.#child.send(value, () => {});
  }
  postMessage(message: unknown) {
    this.#send({ message });
  }
  /** Keeps the server running while it works. */
  ref() {
    this.#child.ref();
    this.#child.channel?.ref();
  }
  unref() {
    this.#child.unref();
    this.#child.channel?.unref();
  }
  /** Ends the process at once. */
  terminate() {
    this.#over = true;
    // Whoever waits for the end must live to see it.
    if (this.#child.exitCode === null && this.#child.signalCode === null)
      this.ref();
    this.#child.kill("SIGKILL");
    return this.#gone;
  }
}
