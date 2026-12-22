import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Options } from "../server/app.ts";

// No model service, and only errors in the log. Both are read on import.
process.env.OLLAMA_URL = "http://127.0.0.1:1";
process.env.LOG_LEVEL ??= "error";
const { createApp } = await import("../server/app.ts");
const { openStore } = await import("../server/storage.ts");

/** The application in this process, on a free port with an empty workspace. */
export async function startApp(options: Partial<Options> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "script-orchard-app-"));
  const password = randomBytes(12).toString("hex");
  const store = openStore(join(dir, "writer.sqlite"));
  const { app, services, stop } = createApp({
    store,
    dir,
    backupDir: join(dir, "backups"),
    password,
    ...options,
  });
  const server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const call = (
    path: string,
    cookie = "",
    body?: unknown,
    method = body === undefined ? "GET" : "POST",
    headers: Record<string, string> = {},
  ) =>
    fetch(base + path, {
      method,
      headers: {
        cookie,
        "X-Writer": "1",
        "Content-Type": Buffer.isBuffer(body)
          ? "application/octet-stream"
          : "application/json",
        ...headers,
      },
      body:
        body === undefined || Buffer.isBuffer(body)
          ? (body as BodyInit | undefined)
          : JSON.stringify(body),
    });
  /** Signs in and returns the cookie. */
  async function login(name = "owner", secret = password) {
    const r = await call("/api/login", "", { name, password: secret });
    return (r.headers.get("set-cookie") || "").split(";")[0];
  }
  return {
    app,
    services,
    store,
    dir,
    base,
    password,
    call,
    login,
    /** Adds an account to the first project and signs it in. */
    async person(name: string, role: "viewer" | "editor") {
      const secret = randomBytes(12).toString("hex");
      await services.users.add(name, secret, role);
      services.access.assign(name, "main", role);
      return login(name, secret);
    },
    /** Reads events from a live stream until it ends or is closed. */
    async listen(cookie: string, book = "main") {
      const ctl = new AbortController();
      const r = await fetch(base + "/api/changes?book=" + book, {
        headers: { cookie },
        signal: ctl.signal,
      });
      const stream = {
        status: r.status,
        headers: r.headers,
        text: "",
        ended: false,
        close: () => ctl.abort(),
        done: Promise.resolve(),
      };
      stream.done = (async () => {
        try {
          for await (const part of r.body!)
            stream.text += Buffer.from(part).toString();
        } catch {
          // Closed by the test.
        }
        stream.ended = true;
      })();
      return stream;
    },
    async stop() {
      await stop();
      server.closeAllConnections();
      server.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
export type RunningApp = Awaited<ReturnType<typeof startApp>>;

/** Waits until something is true, for at most a few seconds. */
export async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw Error("Nothing happened in time");
    await new Promise((done) => setTimeout(done, 10));
  }
}
