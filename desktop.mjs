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
const exec = promisify(execFile);
export function connectDesktop(base) {
  if (base !== "http://127.0.0.1:3018" || !existsSync("private/compute.key"))
    return;
  const token = readFileSync("private/compute.key", "utf8").trim();
  if (!/^[a-f0-9]{64}$/.test(token)) return;
  useIndex("private/memory.sqlite");
  async function send(op, data) {
    const r = await fetch(base + "/api/compute/" + op, {
      method: "POST",
      redirect: "error",
      headers: {
        "X-Writer": "1",
        "X-Compute": token,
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
      const names = await models().catch(() => []);
      const job = await send("pull", { models: names, busy });
      if (!job) return;
      busy = true;
      void handle(job, names)
        .catch(() => {})
        .finally(() => {
          busy = false;
        });
    } catch {
    } finally {
      polling = false;
    }
  }
  async function handle({ id, work }, names) {
    const ctl = new AbortController(),
      timer = setTimeout(() => ctl.abort(), 540000);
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
      if (work.kind === "search")
        reply = await recall(work.corpus, work.query, ctl.signal);
      else if (work.kind === "chat" && names.includes(work.model))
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
      reply = { error: "Desktop Ollama unavailable." };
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
  const source=process.env.SCRIPT_ORCHARD_SSH_HOST
  const remoteDir=process.env.SCRIPT_ORCHARD_BACKUP_PATH||"script-orchard/backups"
  if(!source||!/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/.test(source)||!/^\/?[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/.test(remoteDir))return
  const backup = async () => {
    const folder = "private/staging-backups";
    mkdirSync(folder, { recursive: true });
    const options = { windowsHide: true, timeout: 120000 };
    const flags = ["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes"];
    const { stdout } = await exec(
      "ssh",
      [...flags, source, "ls -1 "+remoteDir],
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
      [...flags, source+":"+remoteDir+"/" + file, tmp],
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
}
