// Runs the application inside the test process, which is much faster than
// starting a server. Use one folder twice to test a restart.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createApp, type Options } from "../server/app.ts";
import { openStore } from "../server/storage.ts";

export const testFolder = () => {
  const dir = mkdtempSync(join(tmpdir(), "nw-app-"));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
};
export const ownerPassword = "a-throwaway-owner-password";
export const writerPassword = "a-throwaway-writer-password";

/** What a browser on an HTTPS site behind a proxy sends. */
export const secureBrowser = {
  "Sec-Fetch-Site": "same-origin",
  "X-Forwarded-Proto": "https",
  "User-Agent": "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Firefox/140.0",
};

export async function serve(dir: string, options: Partial<Options> = {}) {
  mkdirSync(join(dir, "backups"), { recursive: true });
  const store = openStore(join(dir, "writer.sqlite"));
  let running: ReturnType<typeof createApp>;
  try {
    running = createApp({
      store,
      dir,
      backupDir: join(dir, "backups"),
      password: ownerPassword,
      ...options,
    });
  } catch (error) {
    store.close();
    throw error;
  }
  const { app, services, stop } = running;
  const server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  // A failed test that never closes this must not keep the process running.
  server.unref();
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const call = (
    path: string,
    cookie = "",
    data?: unknown,
    method = data === undefined ? "GET" : "POST",
    headers: Record<string, string> = {},
  ) =>
    fetch(base + "/api/" + path, {
      method,
      headers: {
        cookie,
        "X-Writer": "1",
        "Content-Type": "application/json",
        ...headers,
      },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(20000),
    });
  const json = async (path: string, cookie: string) =>
    (await call(path, cookie)).json() as Promise<any>;
  /** The session cookie, or the status of a refused sign-in. */
  async function login(
    name = "owner",
    password = ownerPassword,
    code = "",
    headers: Record<string, string> = {},
  ) {
    const r = await call(
      "login",
      "",
      { name, password, code },
      "POST",
      headers,
    );
    return r.ok ? r.headers.getSetCookie()[0].split(";")[0] : String(r.status);
  }
  const add = async (owner: string, name: string, role = "editor") => {
    const r = await call("accounts", owner, {
      name,
      role,
      password: writerPassword,
    });
    if (!r.ok) throw Error(await r.text());
  };
  /** Who a cookie belongs to, if it still works. */
  const who = async (cookie: string) =>
    (await json("workspace", cookie))?.user?.name as string | undefined;
  return {
    app,
    base,
    call,
    json,
    login,
    add,
    who,
    db: store.db,
    store,
    services,
    async close() {
      await stop();
      server.closeAllConnections();
      server.close();
      await once(server, "close");
      store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      store.close();
    },
  };
}
