import express from "express";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
type Job = {
  body: unknown;
  started: boolean;
  delta?: (value: string) => void;
  end: (reply: any) => void;
};
export function desktop(app: express.Express, dir: string, enabled: boolean) {
  const jobs = new Map<string, Job>();
  let seen = 0,
    names: string[] = [];
  const path = join(dir, "compute.key");
  if (enabled && !existsSync(path))
    writeFileSync(path, randomBytes(32).toString("hex"), {
      mode: 0o600,
      flag: "wx",
    });
  const token = enabled ? readFileSync(path) : Buffer.alloc(0);
  const online = () => enabled && Date.now() - seen < 16000;
  if (enabled)
    app.post(
      "/api/compute/:op",
      (req, res, next) => {
        const value = Buffer.from(req.get("x-compute") || "");
        if (
          token.length !== 64 ||
          value.length !== 64 ||
          !timingSafeEqual(value, token)
        )
          return res.sendStatus(403);
        next();
      },
      express.json({ limit: "4mb" }),
      (req, res) => {
        if (req.params.op === "pull") {
          seen = Date.now();
          names = req.body.models || [];
          if (req.body.busy) return res.json(null);
          for (const [id, job] of jobs)
            if (!job.started) {
              job.started = true;
              return res.json({ id, work: job.body });
            }
          return res.json(null);
        }
        const job = jobs.get(req.body.id);
        if (!job) return res.sendStatus(410);
        if (typeof req.body.chunk === "string") job.delta?.(req.body.chunk);
        else job.end(req.body.reply);
        res.json({ ok: true });
      },
    );
  function run(
    body: unknown,
    signal: AbortSignal,
    delta?: (v: string) => void,
  ) {
    return new Promise<any>((resolve, reject) => {
      if (!online() || jobs.size >= 8 || signal.aborted)
        return reject(Error("Desktop unavailable or busy"));
      const id = randomBytes(16).toString("hex");
      const clear = () => {
        jobs.delete(id);
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
      };
      const cancel = () => {
        clear();
        reject(Error("Desktop request stopped"));
      };
      const timer = setTimeout(cancel, 570000);
      signal.addEventListener("abort", cancel, { once: true });
      jobs.set(id, {
        body,
        started: false,
        delta,
        end: (value) => {
          clear();
          resolve(value);
        },
      });
    });
  }
  return { online, models: () => (online() ? names : []), run };
}
