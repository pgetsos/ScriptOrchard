// Numbers for Prometheus. Off unless METRICS_TOKEN is set. Labels never hold
// titles, names, addresses or ids: whoever reads a dashboard may be somebody
// else than those who write.
import { monitorEventLoopDelay } from "node:perf_hooks";
import type { Express, RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import pkg from "../package.json" with { type: "json" };
import { same } from "./accounts.ts";
import type { Services } from "./app.ts";
import { backupFiles } from "./backupFiles.ts";

/** Reads METRICS_TOKEN. A short one could be guessed. */
export function metricsToken(value = process.env.METRICS_TOKEN) {
  const token = value?.trim();
  if (!token) return;
  if (!/^[\x21-\x7e]{16,256}$/.test(token))
    throw Error("Set METRICS_TOKEN to 16 to 256 letters, digits or signs");
  return token;
}

const methods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const limits = [0.005, 0.02, 0.1, 0.5, 2, 10];

export function meter() {
  const requests = new Map<string, number>(),
    counts = limits.map(() => 0),
    delay = monitorEventLoopDelay({ resolution: 20 });
  let answered = 0,
    seconds = 0;
  delay.enable();
  const watch: RequestHandler = (req, res, next) => {
    const start = performance.now(),
      { path } = req;
    res.once("close", () => {
      const kind = path.startsWith("/api/v1/")
        ? "program"
        : path.startsWith("/api/")
          ? "app"
          : "page";
      const method = methods.has(req.method) ? req.method : "other";
      const key = `method="${method}",kind="${kind}",status="${String(res.statusCode)[0]}xx"`;
      requests.set(key, (requests.get(key) ?? 0) + 1);
      // A stream stays open for hours, which says nothing about speed.
      if (/event-stream|ndjson/.test(String(res.getHeader("Content-Type"))))
        return;
      const took = (performance.now() - start) / 1000;
      answered++;
      seconds += took;
      limits.forEach((limit, i) => {
        if (took <= limit) counts[i]++;
      });
    });
    next();
  };
  /** Everything as text in the format of Prometheus. */
  function write(tools: Services) {
    const { db, live, offsite, webhooks, backupDir, backupState } = tools;
    const lines: string[] = [];
    const add = (
      name: string,
      type: "gauge" | "counter" | "histogram",
      help: string,
      values: number | undefined | [string, number][],
    ) => {
      if (values === undefined) return;
      lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
      for (const [labels, value] of Array.isArray(values)
        ? values
        : [["", values] as [string, number]])
        lines.push(`${name}${labels} ${value}`);
    };
    const read = (sql: string) =>
      Number(Object.values(db.prepare(sql).get()!)[0]);
    const memory = process.memoryUsage(),
      cpu = process.cpuUsage();
    add("orchard_info", "gauge", "The version that runs.", [
      [`{version="${pkg.version}"}`, 1],
    ]);
    add(
      "process_start_time_seconds",
      "gauge",
      "When the server started, in Unix time.",
      Math.round(performance.timeOrigin / 1000),
    );
    add(
      "process_cpu_seconds_total",
      "counter",
      "Processor time used.",
      (cpu.user + cpu.system) / 1e6,
    );
    add("process_resident_memory_bytes", "gauge", "Memory in use.", memory.rss);
    add(
      "orchard_heap_used_bytes",
      "gauge",
      "Memory used by JavaScript.",
      memory.heapUsed,
    );
    add(
      "orchard_delay_seconds",
      "gauge",
      "How long requests waited for other work, 99th percentile since the last reading.",
      Number.isNaN(delay.mean) ? 0 : delay.percentile(99) / 1e9,
    );
    delay.reset();
    add(
      "orchard_requests_total",
      "counter",
      "Requests by method, kind and status.",
      [...requests].map(([labels, n]) => [`{${labels}}`, n]),
    );
    add(
      "orchard_request_seconds",
      "histogram",
      "Time to answer, without streams.",
      [],
    );
    limits.forEach((limit, i) =>
      lines.push(`orchard_request_seconds_bucket{le="${limit}"} ${counts[i]}`),
    );
    lines.push(
      `orchard_request_seconds_bucket{le="+Inf"} ${answered}`,
      `orchard_request_seconds_sum ${seconds}`,
      `orchard_request_seconds_count ${answered}`,
    );
    add(
      "orchard_streams",
      "gauge",
      "Open connections for live changes.",
      live.size(),
    );
    add(
      "orchard_database_bytes",
      "gauge",
      "Size of the database.",
      read("PRAGMA page_count") * read("PRAGMA page_size"),
    );
    add(
      "orchard_projects",
      "gauge",
      "Projects.",
      read("SELECT count(*) FROM books"),
    );
    add(
      "orchard_accounts",
      "gauge",
      "Accounts, with the owner.",
      read("SELECT count(*) FROM writers") + 1,
    );
    add(
      "orchard_sessions",
      "gauge",
      "Signed-in devices.",
      read(`SELECT count(*) FROM sessions WHERE expiry>${Date.now()}`),
    );
    const newest = backupFiles(backupDir)[0]?.modified;
    add(
      "orchard_backup_time_seconds",
      "gauge",
      "When the newest backup on this server was made, in Unix time.",
      newest && Math.round(newest / 1000),
    );
    add(
      "orchard_backup_failed",
      "gauge",
      "1 when the last scheduled backup failed.",
      backupState.failed ? 1 : 0,
    );
    const { settings, sent } = offsite.status();
    if (settings) {
      add(
        "orchard_offsite_time_seconds",
        "gauge",
        "When the last off-site copy arrived, in Unix time.",
        sent && Math.round(sent.at / 1000),
      );
      add(
        "orchard_offsite_failed",
        "gauge",
        "1 when the last off-site copy failed or copies are paused.",
        offsite.problem() ? 1 : 0,
      );
    }
    const { all, waiting, failing } = webhooks.count();
    if (all) {
      add(
        "orchard_webhook_messages_waiting",
        "gauge",
        "Messages that have not been delivered yet.",
        waiting,
      );
      add(
        "orchard_webhooks_failing",
        "gauge",
        "Webhooks whose last message was not delivered.",
        failing,
      );
    }
    return lines.join("\n") + "\n";
  }
  return { watch, write, stop: () => delay.disable() };
}

/** Has a key of its own, so that no session or password is in a monitor. */
export function metricsRoute(app: Express, token: string, text: () => string) {
  app.get(
    "/api/metrics",
    rateLimit({ windowMs: 60000, limit: 120, legacyHeaders: false }),
    (req, res) => {
      if (!same(req.get("authorization") ?? "", "Bearer " + token))
        return res
          .status(401)
          .set("WWW-Authenticate", "Bearer")
          .json({ error: "Send METRICS_TOKEN as a bearer token." });
      res
        .set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
        .send(text());
    },
  );
}
