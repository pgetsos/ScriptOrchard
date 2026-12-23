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
  /**
   * Requests per minute for everybody who came with the same link. Each of
   * their browsers has `limit` for itself then. Without it they share `limit`.
   */
  link?: number;
  method: "GET" | "POST" | "PUT";
  /** Below /api. Express also accepts a slash at the end. */
  path: RegExp;
};
export const rules: Rule[] = [
  {
    what: "uploads",
    limit: 240,
    method: "POST",
    path: /^\/media(?:\/copy)?\/?$/,
  },
  // A file is read again when somebody tries another encoding for it.
  { what: "imports", limit: 40, method: "POST", path: /^\/preview\/?$/ },
  {
    what: "exports",
    limit: 40,
    method: "GET",
    path: /^\/(?:pdf|epub|word|final-draft|manuscript|chapters|text|backup|portable)\/?$/,
  },
  {
    what: "comments",
    limit: 120,
    link: 600,
    method: "POST",
    path: /^\/comments\/?$/,
  },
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
  // Pages ask for these by themselves whenever something changed.
  {
    what: "updates",
    limit: 120,
    link: 3000,
    method: "GET",
    path: /^\/reading\/?$/,
  },
  {
    what: "updates",
    limit: 300,
    link: 3000,
    method: "GET",
    path: /^\/(?:comments|changes)\/?$/,
  },
  {
    what: "updates",
    limit: 1200,
    method: "GET",
    path: /^\/(?:project\/changes|live)\/?$/,
  },
  {
    what: "copies of the project",
    limit: 300,
    method: "GET",
    path: /^\/(?:project|workspace)\/?$/,
  },
  {
    what: "versions",
    limit: 300,
    method: "GET",
    path: /^\/history(?:\/[^/]+)?\/?$/,
  },
  {
    what: "files",
    limit: 3000,
    link: 9000,
    method: "GET",
    path: /^\/media\/[^/]+\/?$/,
  },
];

function refuse(res: Response, seconds: number, error: string | object) {
  res
    .status(429)
    .set("Retry-After", String(seconds))
    .json(typeof error === "string" ? { error } : error);
}

/** Counts something by name, for limits that depend on how a request ends. */
export function counter({
  windowMs,
  limit,
}: {
  windowMs: number;
  limit: number;
}) {
  const counts = new Map<string, { n: number; until: number }>();
  const now = (name: string) => {
    const count = counts.get(name);
    return count && count.until > Date.now() ? count : undefined;
  };
  return {
    /** Whether there is room for one more. */
    has: (name: string) => (now(name)?.n ?? 0) < limit,
    add(name: string) {
      const count = now(name) ?? { n: 0, until: Date.now() + windowMs };
      count.n++;
      counts.set(name, count);
      if (counts.size > 10000)
        for (const key of counts.keys()) if (!now(key)) counts.delete(key);
    },
  };
}

/** Who to count a request for: everybody with the same link is one. */
const personOf = ({ user }: Response["locals"]) =>
  user.guest ? "link:" + user.guest.link : user.name;

/** Counts the requests of each person. Runs before a body is read. */
export function limitRequests(table = rules): RequestHandler[] {
  return table.flatMap(({ what, limit, link, method, path }) => {
    const counted = (
      limit: number,
      whose: (locals: Response["locals"]) => string,
    ) =>
      rateLimit({
        limit,
        windowMs: 60000,
        standardHeaders: false,
        legacyHeaders: false,
        keyGenerator: (_req, res) => whose((res as Response).locals),
        handler: (req, res) => {
          const { resetTime } = (req as any).rateLimit as { resetTime?: Date };
          const wait =
            (resetTime?.getTime() ?? Date.now() + 60000) - Date.now();
          const seconds = Math.max(1, Math.ceil(wait / 1000));
          refuse(res as Response, seconds, {
            // Only English says what there were too many of.
            // not translated: see below
            error: `Too many ${what} in a short time. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`,
            text: {
              one: "Too many requests in a short time. Try again in {n} second.",
              other:
                "Too many requests in a short time. Try again in {n} seconds.",
            },
            values: { n: seconds },
          });
        },
      });
    const only =
      (
        count: RequestHandler,
        applies = (_res: Response) => true,
      ): RequestHandler =>
      (req, res, next) =>
        // Express answers HEAD with the work of GET.
        (req.method === "HEAD" ? "GET" : req.method) === method &&
        path.test(req.path) &&
        applies(res)
          ? count(req, res, next)
          : next();
    if (!link) return only(counted(limit, personOf));
    return [
      only(
        counted(limit, (locals) =>
          locals.user.guest ? "visit:" + locals.session : locals.user.name,
        ),
      ),
      only(counted(link, personOf), (res) => !!res.locals.user.guest),
    ];
  });
}

type Turn = { name: string; amount: number; start: () => void };
/**
 * Shares out something there is only so much of, such as memory. Whoever comes
 * when it is taken waits in line, and one person cannot take all of it.
 */
export function shares({
  total = 3,
  each = 2,
  waiting = 20,
  waitingEach = 4,
  patience = 60000,
} = {}) {
  const active = new Map<string, number>();
  let line: Turn[] = [],
    taken = 0;
  const of = (name: string) => active.get(name) ?? 0;
  function advance() {
    while (taken < total) {
      const next = line.find(
        (turn) =>
          of(turn.name) + turn.amount <= each && taken + turn.amount <= total,
      );
      if (!next) return;
      line = line.filter((turn) => turn !== next);
      next.start();
    }
  }
  return {
    taken: () => taken,
    /**
     * Calls `start` once there is enough, with what gives it back. Calls
     * `refused` when too many are waiting, or it takes too long. Nothing is
     * called after the client has left.
     */
    take(
      res: Response,
      wanted: number,
      start: (giveBack: () => void) => void,
      refused: (late: boolean) => void,
    ) {
      const name = personOf(res.locals),
        // Something larger than a share gets a whole one.
        amount = Math.min(wanted, each);
      if (
        line.length >= waiting ||
        line.filter((turn) => turn.name === name).length >= waitingEach
      )
        return refused(false);
      const leave = () => {
        line = line.filter((x) => x !== turn);
        clearTimeout(timer);
      };
      const timer = setTimeout(() => {
        leave();
        refused(true);
      }, patience);
      const turn: Turn = {
        name,
        amount,
        start() {
          clearTimeout(timer);
          taken += amount;
          active.set(name, of(name) + amount);
          let held = true;
          const giveBack = () => {
            if (!held) return;
            held = false;
            taken -= amount;
            const left = of(name) - amount;
            if (left) active.set(name, left);
            else active.delete(name);
            advance();
          };
          res.once("close", giveBack);
          start(giveBack);
        },
      };
      res.once("close", leave);
      line.push(turn);
      advance();
    },
  };
}

/**
 * Lets only a few exports run at once. Each holds the whole book in memory
 * several times over.
 */
export function takeTurns(
  limits?: Parameters<typeof shares>[0],
): RequestHandler {
  const places = shares(limits);
  return (_req, res, next) =>
    places.take(
      res,
      1,
      (done) => {
        // The work ends when the answer is complete. Waiting for a slow
        // download to finish would block the place without need.
        const end = res.end;
        res.end = function (this: Response, ...args: any[]) {
          done();
          return (end as any).apply(this, args);
        } as typeof res.end;
        next();
      },
      (late) =>
        late
          ? refuse(
              res,
              30,
              "The server is busy with other exports. Try again soon.",
            )
          : refuse(
              res,
              10,
              "Other exports are still being prepared. Try again in a few seconds.",
            ),
    );
}

const megabyte = 1024 * 1024;
/**
 * Pictures and recordings are in memory while they are on their way, so slow
 * connections could fill it. `size` tells how large the next one is.
 */
export function filesInTransit(limits?: Parameters<typeof shares>[0]) {
  const room = shares({
    total: 512 * megabyte,
    each: 128 * megabyte,
    waiting: 5000,
    waitingEach: 1000,
    patience: 120000,
    ...limits,
  });
  return (res: Response, size: number, start: () => void) =>
    room.take(
      res,
      size,
      () => {
        // Whoever stops listening, or sending, gives up their place.
        res.setTimeout(60000, () => res.destroy());
        start();
      },
      () =>
        refuse(
          res,
          30,
          "Too many files are on their way at the moment. Try again soon.",
        ),
    );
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
  "/api/portable",
];
