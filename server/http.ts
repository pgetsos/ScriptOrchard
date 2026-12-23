// What every request goes through before and after its route.
import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler, Request, RequestHandler } from "express";
import compression from "compression";
import type { User } from "./access.ts";
import { log } from "./log.ts";
import { isHttps } from "./network.ts";
import { reportPath } from "./routes/reports.ts";

declare global {
  namespace Express {
    interface Locals {
      requestId: string;
      /** The error handler has written the log line for this request. */
      logged?: boolean;
      /** Carried headers a proxy adds. */
      relayed?: boolean;
      /**
       * Set once signed in. The role is that of the account at first, then the
       * role in the project of this request.
       */
      user: User;
      /** Fingerprint of the session, as stored. */
      session: string;
      /** The project this request is about. */
      book: string;
    }
  }
}

export const pathOf = (req: Request) =>
  req.originalUrl.split("?")[0].slice(0, 300);

/** Gives each request an id and logs how it ended. */
export const trace: RequestHandler = (req, res, next) => {
  const incoming = req.get("x-request-id");
  const requestId =
    incoming && /^[\w.:-]{8,128}$/.test(incoming) ? incoming : randomUUID();
  res.locals.requestId = requestId;
  res.set("X-Request-Id", requestId);
  const start = performance.now();
  res.once("close", () => {
    // Errors are logged once by the error handler with their cause.
    if (res.locals.logged) return;
    const status = res.statusCode;
    log(
      status >= 500
        ? "warn"
        : status >= 400 && status !== 401 && status !== 404
          ? "info"
          : "debug",
      "Request",
      {
        requestId,
        method: req.method,
        path: pathOf(req),
        status,
        durationMs: Math.round(performance.now() - start),
        ...(res.writableFinished ? {} : { aborted: true }),
      },
    );
  });
  next();
};

export const compress = compression({
  // Live updates and streamed replies must reach the browser unbuffered.
  filter: (req, res) =>
    !/^(text\/event-stream|application\/x-ndjson)/i.test(
      String(res.getHeader("Content-Type") || ""),
    ) &&
    res.getHeader("X-Accel-Buffering") !== "no" &&
    compression.filter(req, res),
});

// HTML, the service worker and API responses are never stored. Hashed build
// assets are immutable. Other static files revalidate with their ETag.
const fresh = (path: string) =>
  /^\/api(\/|$)/.test(path) ||
  path === "/sw.js" ||
  path === "/health" ||
  path === reportPath ||
  /\.html?$/i.test(path) ||
  !/\.\w+$/.test(path);

const policy = [
  "default-src 'self'",
  "script-src 'self'",
  // Style sheets come from the build. Elements may still carry a style, which
  // scenes use for alignment. Older browsers only know the first line.
  "style-src 'self' 'unsafe-inline'",
  "style-src-elem 'self'",
  "style-src-attr 'unsafe-inline'",
  // Pictures of an offline copy are opened in the page, which gives a blob.
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  // Not report-to: browsers that know it ignore this line, and then send
  // nothing at all to a server without a public certificate.
  "report-uri " + reportPath,
].join("; ");
/** How long browsers insist on HTTPS after one visit over HTTPS. */
const insist = Number(process.env.HSTS_MAX_AGE || 180 * 86400);
if (!Number.isInteger(insist) || insist < 0)
  // not translated: for the terminal
  throw Error("Set HSTS_MAX_AGE to a number of seconds, or 0 to turn it off");

export const headers: RequestHandler = (req, res, next) => {
  if (isHttps(req)) res.set("Strict-Transport-Security", "max-age=" + insist);
  res.set({
    "Content-Security-Policy": policy,
    "Cross-Origin-Opener-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    // Nothing here is for search engines, least of all what a link shows.
    "X-Robots-Tag": "noindex, nofollow",
    "Permissions-Policy": "camera=(),geolocation=(),payment=(),usb=()",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (fresh(req.path)) res.set("Cache-Control", "no-store");
  next();
};

export const onError: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = String(res.locals.requestId || "");
  const status = Number(err?.status ?? err?.statusCode) || 500;
  const client = status >= 400 && status < 500;
  const where = { requestId, method: req.method, path: pathOf(req) };
  res.locals.logged = true;
  if (client)
    // Body parser messages can quote the request, so only the type is kept.
    log("warn", "Request rejected", { ...where, status, type: err?.type });
  else log("error", "Request failed", { ...where, status: 500, error: err });
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.status(client ? status : 500).json({
    error:
      status === 413
        ? "File too large"
        : err?.type === "entity.parse.failed"
          ? "The request was not valid JSON."
          : client
            ? "Invalid request."
            : "Request failed. Check your data and server storage. Reference " +
              requestId +
              ".",
    requestId,
  });
};
