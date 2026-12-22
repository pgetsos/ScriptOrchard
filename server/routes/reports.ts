// Browsers report here what the content security policy stopped.
import express, { type Express } from "express";
import { rateLimit } from "express-rate-limit";
import { log } from "../log.ts";

export const reportPath = "/csp-report";
const HOUR = 3600000,
  hourly = 30;
const clean = (value: unknown) =>
  String(value ?? "")
    .slice(0, 300)
    .replace(/[^\w:/.*-]/g, "")
    .slice(0, 80);
/** An address without its path, which could name something private. */
function origin(value: unknown) {
  const text = String(value ?? "").slice(0, 2000);
  return clean(URL.canParse(text) ? new URL(text).origin : text) || "unknown";
}

export function reportRoutes(app: Express) {
  // Anyone can post here, so the log takes a fixed number of new lines.
  let since = 0;
  const seen = new Set<string>();
  app.post(
    reportPath,
    rateLimit({ windowMs: 60000, limit: 20 }),
    express.json({
      type: [
        "application/csp-report",
        "application/reports+json",
        "application/json",
      ],
      limit: "32kb",
    }),
    (req, res) => {
      if (Date.now() - since > HOUR) {
        since = Date.now();
        seen.clear();
      }
      for (const item of [req.body].flat().slice(0, 5)) {
        const report = item?.["csp-report"] ?? item?.body;
        if (!report || typeof report !== "object") continue;
        const directive = clean(
          report["effective-directive"] ??
            report.effectiveDirective ??
            report["violated-directive"],
        );
        const blocked = origin(report["blocked-uri"] ?? report.blockedURL);
        const key = directive + " " + blocked;
        if (!directive || seen.has(key) || seen.size >= hourly) continue;
        seen.add(key);
        log("warn", "The browser blocked page content", { directive, blocked });
      }
      res.sendStatus(204);
    },
  );
}
