import {
  readFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  readdirSync,
  unlinkSync,
} from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { models, completeLocal } from "./server/ai.ts";
import { recall, useIndex } from "./server/memory.ts";
import { providers, generate, options } from "./providers.mjs";
import pkg from "./package.json" with { type: "json" };
const exec = promisify(execFile);
export function connectDesktop(base) {
  const subscriptions = existsSync("private/subscriptions.key");
  const local = existsSync("private/compute.key");
  if (base !== "http://127.0.0.1:3018" || (!local && !subscriptions)) return;
  const token = readFileSync(
    subscriptions ? "private/subscriptions.key" : "private/compute.key",
    "utf8",
  ).trim();
  if (!/^[a-f0-9]{64}$/.test(token)) return;
  if (local) useIndex("private/memory.sqlite");
  let status,
    refreshAt = 0,
    active;
  async function refresh() {
    if (!subscriptions || Date.now() < refreshAt) return;
    refreshAt = Date.now() + 60000;
    try {
      const { models, chatgpt, anthropic } = await providers(false);
      status = { models, chatgpt, anthropic, version: pkg.version };
      if (chatgpt && anthropic) refreshAt = Date.now() + 300000;
    } catch {
      status = undefined;
    }
  }
  async function send(op, data) {
    const r = await fetch(base + "/api/compute/" + op, {
      method: "POST",
      redirect: "error",
      headers: {
        "X-Writer": "1",
        "X-Compute": token,
        ...(process.env.WRITER_APP_TOKEN
          ? { Authorization: "Bearer " + process.env.WRITER_APP_TOKEN }
          : {}),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw Error("Staging unavailable");
    return r.json();
  }
  let busy = false,
    polling = false;
  async function poll() {
    if (polling) return;
    polling = true;
    try {
      void refresh();
      const names = local ? await models().catch(() => []) : [];
      const job = await send("pull", {
        models: names,
        busy,
        subscriptions: status,
        local,
        active: active?.id,
      });
      if (!job) return;
      if (job.cancel) {
        if (active?.id === job.cancel) active.ctl.abort();
        return;
      }
      busy = true;
      void handle(job, names)
        .catch(() => {})
        .finally(() => {
          busy = false;
          active = undefined;
        });
    } catch {
    } finally {
      polling = false;
    }
  }
  async function handle({ id, work }, names) {
    const ctl = new AbortController(),
      timer = setTimeout(() => ctl.abort(), 540000);
    active = { id, ctl };
    let reply,
      chunk = "",
      pending = Promise.resolve();
    function flush() {
      if (!chunk) return;
      const data = { id, chunk };
      chunk = "";
      pending = pending
        .then(() => send("result", data))
        .catch(() => ctl.abort());
    }
    const tick = setInterval(flush, 350);
    try {
      if (local && work.kind === "search")
        reply = await recall(work.corpus, work.query, ctl.signal);
      else if (
        work.kind === "chat" &&
        subscriptions &&
        options.includes(work.model) &&
        status?.models.includes(work.model)
      ) {
        const prompt = work.messages
          .map((m) => m.role.toUpperCase() + "\n" + m.content)
          .join("\n\n");
        reply = {
          content: await generate(work.model, prompt, ctl.signal, (v) => {
            chunk += v;
          }),
          sources: work.sources,
        };
      } else if (
        work.kind === "chat" &&
        names.includes(work.model) &&
        !options.includes(work.model)
      )
        reply = await completeLocal(
          work.model,
          work.messages,
          work.sources,
          ctl.signal,
          (v) => {
            chunk += v;
          },
        );
      else throw Error("Unknown request");
    } catch {
      refreshAt = 0;
      reply = {
        error: options.includes(work.model)
          ? "Desktop subscription unavailable. Check your CLI sign-in and usage limits."
          : "Desktop Ollama unavailable.",
      };
    } finally {
      clearTimeout(timer);
      clearInterval(tick);
    }
    flush();
    await pending;
    await send("result", { id, reply });
  }
  setInterval(poll, 1500).unref();
  void poll();
  const isBusy = () => busy;
  if (!local) return isBusy;
  const source = process.env.SCRIPT_ORCHARD_SSH_HOST;
  const remoteDir =
    process.env.SCRIPT_ORCHARD_BACKUP_PATH || "script-orchard/backups";
  if (
    !source ||
    !/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/.test(source) ||
    !/^\/?[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/.test(remoteDir)
  )
    return isBusy;
  const backup = async () => {
    const folder = "private/staging-backups";
    mkdirSync(folder, { recursive: true });
    const options = { windowsHide: true, timeout: 120000 };
    const flags = ["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes"];
    const { stdout } = await exec(
      "ssh",
      [...flags, source, "ls -1 " + remoteDir],
      options,
    );
    const pattern = /^writer-\d{4}-\d{2}-\d{2}\.sqlite$/;
    const file = stdout
      .trim()
      .split(/\s+/)
      .filter((n) => pattern.test(n))
      .sort()
      .at(-1);
    if (!file || existsSync(folder + "/" + file)) return;
    const tmp = folder + "/" + file + ".partial";
    await exec(
      "scp",
      [...flags, source + ":" + remoteDir + "/" + file, tmp],
      options,
    );
    const db = new DatabaseSync(tmp, { readOnly: true });
    try {
      if (db.prepare("PRAGMA quick_check").get().quick_check !== "ok")
        throw Error("Copy failed verification");
    } finally {
      db.close();
    }
    renameSync(tmp, folder + "/" + file);
    for (const old of readdirSync(folder)
      .filter((n) => pattern.test(n))
      .sort()
      .slice(0, -30))
      unlinkSync(folder + "/" + old);
  };
  const sync = () =>
    backup().catch(() =>
      console.warn("Desktop backup unavailable. Check SSH and storage."),
    );
  setInterval(sync, 3600000).unref();
  void sync();
  return isBusy;
}
