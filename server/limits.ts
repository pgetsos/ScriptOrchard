// How often one person may ask for work that costs the server something. The
// numbers are far above what somebody at a keyboard needs and stop a script,
// or a tab that went wrong, from taking the server away from everybody else.
// Streams have their own limit in live.ts, and sign-in in its routes.
import type { RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";

type Rule = {
  /** Names the work in the message. */
  what: string;
  /** Requests per minute for each person. */
  limit: number;
  method: "GET" | "POST" | "PUT";
  /** Below /api. Express also accepts a slash at the end. */
  path: RegExp;
};
export const rules: Rule[] = [
  { what: "uploads", limit: 240, method: "POST", path: /^\/media\/?$/ },
  // A file is read again when somebody tries another encoding for it.
  { what: "imports", limit: 40, method: "POST", path: /^\/preview\/?$/ },
  {
    what: "exports",
    limit: 40,
    method: "GET",
    path: /^\/(?:pdf|epub|word|final-draft|manuscript|chapters|text|backup|portable)\/?$/,
  },
  { what: "comments", limit: 120, method: "POST", path: /^\/comments\/?$/ },
  { what: "exports", limit: 40, method: "POST", path: /^\/export\/?$/ },
  // One for every pause while somebody tries out the options.
  {
    what: "export previews",
    limit: 120,
    method: "POST",
    path: /^\/export\/preview\/?$/,
  },
  { what: "saves", limit: 600, method: "PUT", path: /^\/project\/?$/ },
  // One request for every few letters of everybody who writes in a room.
  { what: "shared edits", limit: 3000, method: "POST", path: /^\/room\// },
  { what: "messages", limit: 60, method: "POST", path: /^\/chat\/?$/ },
  { what: "previews", limit: 240, method: "POST", path: /^\/prompt\/?$/ },
  {
    what: "searches",
    limit: 120,
    method: "POST",
    path: /^\/(?:recall|passages)\/?$/,
  },
  {
    what: "proofreading requests",
    limit: 300,
    method: "POST",
    path: /^\/proof(?:\/word)?\/?$/,
  },
];

function refuse(res: Response, seconds: number, error: string) {
  res.status(429).set("Retry-After", String(seconds)).json({ error });
}

/** Counts the requests of each person. Runs before a body is read. */
export function limitRequests(table = rules): RequestHandler[] {
  return table.map(({ what, limit, method, path }) => {
    const count = rateLimit({
      limit,
      windowMs: 60000,
      standardHeaders: false,
      legacyHeaders: false,
      // Everybody who came with the same link counts as one.
      keyGenerator: (_req, res) => {
        const { guest, name } = res.locals.user;
        return guest ? "link:" + guest.link : name;
      },
      handler: (req, res) => {
        const { resetTime } = (req as any).rateLimit as { resetTime?: Date };
        const wait = (resetTime?.getTime() ?? Date.now() + 60000) - Date.now();
        const seconds = Math.max(1, Math.ceil(wait / 1000));
        refuse(
          res as Response,
          seconds,
          `Too many ${what} in a short time. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`,
        );
      },
    });
    return (req, res, next) =>
      // Express answers HEAD with the work of GET.
      (req.method === "HEAD" ? "GET" : req.method) === method &&
      path.test(req.path)
        ? count(req, res, next)
        : next();
  });
}

type Turn = { name: string; start: () => void };
/**
 * Lets only a few exports run at once. The others wait for their turn, and
 * one person cannot take every place. Each export holds the whole book in
 * memory several times over.
 */
export function takeTurns({
  running = 3,
  each = 2,
  waiting = 20,
  waitingEach = 4,
  patience = 60000,
} = {}): RequestHandler {
  const active = new Map<string, number>();
  let line: Turn[] = [],
    total = 0;
  const count = (name: string) => active.get(name) ?? 0;
  function advance() {
    while (total < running) {
      const next = line.find((turn) => count(turn.name) < each);
      if (!next) return;
      line = line.filter((turn) => turn !== next);
      total++;
      active.set(next.name, count(next.name) + 1);
      next.start();
    }
  }
  return (_req, res, next) => {
    const { name } = res.locals.user;
    if (
      line.length >= waiting ||
      line.filter((turn) => turn.name === name).length >= waitingEach
    )
      return refuse(
        res,
        10,
        "Other exports are still being prepared. Try again in a few seconds.",
      );
    const leave = () => {
      line = line.filter((x) => x !== turn);
      clearTimeout(timer);
    };
    const timer = setTimeout(() => {
      leave();
      refuse(res, 30, "The server is busy with other exports. Try again soon.");
    }, patience);
    const turn: Turn = {
      name,
      start() {
        clearTimeout(timer);
        let held = true;
        const done = () => {
          if (!held) return;
          held = false;
          total--;
          const left = count(name) - 1;
          if (left) active.set(name, left);
          else active.delete(name);
          advance();
        };
        // The work ends when the answer is complete. Waiting for a slow
        // download to finish would block the place without need.
        const end = res.end;
        res.end = function (this: Response, ...args: any[]) {
          done();
          return (end as any).apply(this, args);
        } as typeof res.end;
        res.once("close", done);
        next();
      },
    };
    res.once("close", leave);
    line.push(turn);
    advance();
  };
}
/** The routes that takeTurns is for, with everything below them. */
export const exportPaths = [
  "/api/export",
  "/api/pdf",
  "/api/epub",
  "/api/word",
  "/api/final-draft",
  "/api/manuscript",
  "/api/chapters",
  "/api/text",
  "/api/backup",
  "/api/portable",
];
