import { test as base, expect, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chooseWritingAndGames } from "./onboarding";
import { freePort } from "./ports";

/** Waits until the test lets go, or the server closes the request. */
export const hold = Symbol("hold");
/** Breaks the connection. */
export const cut = Symbol("cut");
/** Ends the reply as if the model reached its output limit. */
export const limit = Symbol("limit");
type Part = string | typeof hold | typeof cut | typeof limit;
export type Asked = {
  model: string;
  messages: { role: string; content: string }[];
  /** The server hung up before the reply was complete. */
  closed: boolean;
};

/** An OpenAI-compatible endpoint that says what a test tells it to. */
export async function aiStub() {
  const scripts: Part[][] = [],
    seen: Asked[] = [],
    held: (() => void)[] = [];
  // How often a reply may pass its next pause without waiting.
  let free = 0;
  const server = createServer(async (req, res) => {
    if (req.url === "/v1/models")
      return res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ data: [{ id: "one" }, { id: "two" }] }));
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const { model, messages } = JSON.parse(raw);
    const asked: Asked = { model, messages, closed: false };
    seen.push(asked);
    const parts = scripts.shift() ?? ["Reply " + seen.length + "."];
    const gone = new Promise<void>((resolve) =>
      res.on("close", () => {
        asked.closed = !res.writableFinished;
        resolve();
      }),
    );
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (choice: object) =>
      res.write("data: " + JSON.stringify({ choices: [choice] }) + "\n\n");
    let reason = "stop";
    for (const part of parts) {
      if (part === hold) {
        if (free) free--;
        else
          await new Promise<void>((resolve) => {
            held.push(resolve);
            void gone.then(() => {
              if (held.includes(resolve)) held.splice(held.indexOf(resolve), 1);
              resolve();
            });
          });
      } else if (part === cut) {
        // Let the text before arrive first.
        await wait(100);
        return res.destroy();
      } else if (part === limit) reason = "length";
      else send({ delta: { content: part } });
      if (asked.closed) return;
      await wait(20);
    }
    send({ delta: {}, finish_reason: reason });
    res.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/v1",
    seen,
    /** What to answer to the next request without a script. */
    say: (...parts: Part[]) => void scripts.push(parts),
    /** Lets the reply that waits longest go on, or the next one to wait. */
    release() {
      const go = held.shift();
      if (go) go();
      else free++;
    },
    async close() {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}
export type Stub = Awaited<ReturnType<typeof aiStub>>;

/** A new workspace, signed in, with a stub as its only AI provider. */
export const test = base.extend<{
  stub: Stub;
  studio: { page: Page; url: string; password: string };
}>({
  // eslint-disable-next-line no-empty-pattern
  stub: async ({}, use) => {
    const stub = await aiStub();
    await use(stub);
    await stub.close();
  },
  studio: async ({ page, stub }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "orchard-ai-")),
      password = crypto.randomUUID(),
      port = await freePort(),
      url = `http://127.0.0.1:${port}/`;
    const server = spawn(process.execPath, ["server/main.ts"], {
      env: {
        ...process.env,
        PORT: String(port),
        HOST: "127.0.0.1",
        DATA_DIR: dir,
        WRITER_PASSWORD: password,
        SECURE_COOKIE: "false",
        SEED_PATH: "",
        BACKUP_SCHEDULE: "off",
        OLLAMA_URL: "http://127.0.0.1:1",
        OPENAI_BASE_URL: stub.url,
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await once(server.stdout, "data");
      await signIn(page, url, password);
      await use({ page, url, password });
      expect(errors).toEqual([]);
    } finally {
      const exited = once(server, "exit");
      server.kill();
      await exited;
      rmSync(dir, { recursive: true, force: true });
    }
  },
});
export async function signIn(page: Page, url: string, password: string) {
  await page.goto(url);
  await page.getByLabel("Workspace password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await chooseWritingAndGames(page);
  await expect(sceneText(page)).toBeVisible();
}
export const sceneText = (page: Page) =>
  page.getByRole("textbox", { name: "Scene text" }).first();
export const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
/** The project as the server has it. */
export async function stored(page: Page, url: string, book = "main") {
  const response = await page.request.get(url + "api/project", {
    headers: { "X-Project": book },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()).project;
}
/** Adds a picture to QA_SHOTS, if that folder is set. */
export async function capture(page: Page, name: string) {
  if (process.env.QA_SHOTS)
    await page.screenshot({ path: join(process.env.QA_SHOTS, name + ".png") });
}
