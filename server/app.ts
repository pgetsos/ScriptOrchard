// Builds the HTTP application. main.ts reads the environment, opens storage and
// listens; nothing here runs until createApp is called, so tests can build an
// application of their own.
import { createHash, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import express, { type Response } from "express";
import pkg from "../package.json" with { type: "json" };
import { permissions } from "./access.ts";
import { accounts } from "./accounts.ts";
import { factors } from "./factors.ts";
import { compress, headers, onError, trace } from "./http.ts";
import { liveHub } from "./live.ts";
import { openai } from "./openai.ts";
import { preferences } from "./preferences.ts";
import { proofreader } from "./proof-worker.ts";
import { desktop } from "./relay.ts";
import { accountRoutes } from "./routes/accounts.ts";
import { adminRoutes } from "./routes/admin.ts";
import { aiRoutes, jobQueue } from "./routes/ai.ts";
import { changeRoutes } from "./routes/changes.ts";
import { exportRoutes } from "./routes/exports.ts";
import { liveRoutes } from "./routes/live.ts";
import { mediaRoutes } from "./routes/media.ts";
import { preferenceRoutes } from "./routes/preferences.ts";
import { projectRoutes } from "./routes/project.ts";
import { projectListRoutes } from "./routes/projects.ts";
import { proofRoutes } from "./routes/proof.ts";
import { roomRoutes } from "./routes/rooms.ts";
import { authenticate, loginRoute, sessionRoutes } from "./routes/session.ts";
import { sessions } from "./sessions.ts";
import type { openStore } from "./storage.ts";

/** What packaging/standalone/service.mjs offers inside the Desktop window. */
export type DesktopService = {
  queue: DatabaseSync;
  supports(model: string): boolean;
  generate(
    model: string,
    prompt: string,
    signal: AbortSignal,
    delta?: (text: string) => void,
  ): Promise<string>;
  providers(fresh: boolean): Promise<{ models: string[] }>;
  install(
    app: express.Express,
    store: ReturnType<typeof openStore>,
    backupDir: string,
  ): void;
  backupStatus(ok: boolean): void;
};
export type Options = {
  store: ReturnType<typeof openStore>;
  /** Where the workspace lives. */
  dir: string;
  backupDir: string;
  /** WRITER_PASSWORD, or the protected key of a Desktop workspace. */
  password: string;
  /** Only requests carrying this token are served, if set. */
  bridgeToken?: string;
  desktopCompute?: boolean;
  trustProxy?: string;
  /** The Desktop window: its secret, and the address it connects to. */
  window?: { key: string; host: () => string };
  local?: DesktopService;
};

const digest = (s: string) => createHash("sha256").update(s).digest();
export const same = (a: string, b: string) =>
  timingSafeEqual(digest(a), digest(b));

/** A Desktop workspace belongs to the key it was created with. */
export function claimWorkspace(db: DatabaseSync, password: string) {
  const marker = digest(password).toString("hex");
  db.prepare("INSERT OR IGNORE INTO settings VALUES('desktop-owner',?)").run(
    marker,
  );
  if (
    db.prepare("SELECT value FROM settings WHERE key='desktop-owner'").get()
      ?.value !== marker
  )
    throw Error("The protected key does not match this workspace.");
}

/** Everything routes work with. */
export type Services = ReturnType<typeof createServices>;
function createServices(app: express.Express, options: Options) {
  const { store, password, local } = options;
  const { db } = store;
  const endpoint = openai(db, password);
  const relay = desktop(app, options.dir, options.desktopCompute === true);
  // Open AI requests, aborted when the client leaves or the server stops.
  const inflight = new Set<AbortController>();
  const isOwner = (value: string) => same(value, password);
  return {
    store,
    db,
    local,
    backupDir: options.backupDir,
    users: accounts(db),
    factors: factors(db),
    sessions: sessions(db, password),
    access: permissions(db),
    preferences: preferences(db),
    live: liveHub(store.universe),
    proofs: proofreader(),
    endpoint,
    relay,
    jobs: jobQueue({ queue: local?.queue || db, endpoint, local, relay }),
    isOwner,
    /** Asks for the owner password again. The Desktop window has none. */
    confirm: (value: string) => !!local || isOwner(value),
    inflight,
    /** Aborts when the client goes away or the server stops. */
    controller(res: Response) {
      const ctl = new AbortController();
      inflight.add(ctl);
      res.on("close", () => {
        ctl.abort();
        inflight.delete(ctl);
      });
      return ctl;
    },
  };
}

export function createApp(options: Options) {
  const { store, local, bridgeToken, window } = options;
  let stopping = false;
  const app = express();
  app.enable("case sensitive routing");
  app.disable("x-powered-by");
  if (window)
    app.use((req, res, next) => {
      const host = window.host();
      if (
        !host ||
        req.get("host") !== host ||
        req.get("X-Orchard-Window") !== window.key ||
        req.get("sec-fetch-site") === "cross-site" ||
        (req.get("origin") && req.get("origin") !== "http://" + host)
      )
        return res.sendStatus(403);
      next();
    });
  // Behind a reverse proxy, rate limits and logs need the client address.
  if (options.trustProxy)
    app.set(
      "trust proxy",
      /^\d+$/.test(options.trustProxy)
        ? Number(options.trustProxy)
        : options.trustProxy,
    );
  app.use(trace, compress, headers);
  // Requests arriving during shutdown are refused before touching storage.
  app.use((_req, res, next) => {
    if (!stopping) return next();
    res.set("Connection", "close");
    res.status(503).json({ error: "The server is restarting. Retry shortly." });
  });
  app.get("/health", (_req, res) => {
    res
      .set("X-Writer-Version", pkg.version)
      .set("X-Writer-Revision", process.env.WRITER_REVISION || "development")
      .send("OK");
  });
  app.use(
    "/assets",
    express.static("dist/assets", {
      immutable: true,
      maxAge: "365d",
      index: false,
      redirect: false,
    }),
  );
  app.use(express.static("dist"));
  app.use("/api", (req, res, next) => {
    if (
      bridgeToken &&
      !same(req.get("authorization") || "", "Bearer " + bridgeToken)
    )
      return res.sendStatus(401);
    if (req.method !== "GET" && req.get("X-Writer") !== "1") {
      res.sendStatus(403);
      return;
    }
    next();
  });
  app.get("/api/bridge-check", (_req, res) => res.send("OK"));
  // The paired computer's routes have a key of their own, not a session.
  const services = createServices(app, options);
  loginRoute(app, services);
  app.use("/api", authenticate(services));
  sessionRoutes(app, services);
  // The archive is generated at build time from reviewed source inputs only.
  app.get("/api/source", (_req, res) => {
    res.download("source.zip", "ScriptOrchard-source.zip", { root: "release" });
  });
  accountRoutes(app, services);
  preferenceRoutes(app, services);
  app.use("/api", openProject(services));
  adminRoutes(app, services);
  mediaRoutes(app, services);
  proofRoutes(app, services);
  roomRoutes(app, services);
  projectListRoutes(app, services);
  liveRoutes(app, services);
  changeRoutes(app, services);
  exportRoutes(app, services);
  projectRoutes(app, services);
  if (local) {
    app.use("/api", express.json({ limit: "32mb" }));
    local.install(app, store, options.backupDir);
  }
  aiRoutes(app, services);
  app.use(onError);
  return {
    app,
    services,
    /** Ends streams and background work. */
    async stop() {
      stopping = true;
      services.live.close();
      for (const ctl of services.inflight) ctl.abort();
      await Promise.all([services.proofs.close(), services.jobs.close()]);
    },
  };
}

/** Finds the project a request is about and the person's role in it. */
function openProject({ access, store }: Services): express.RequestHandler {
  return (req, res, next) => {
    const book = String(req.get("X-Project") || req.query.book || "main");
    const { user } = res.locals;
    const role = store.universe(book) ? access.role(user, book) : undefined;
    if (!role || role === "none") {
      // A deleted or mistyped project opens the first one the writer can use.
      if (req.path === "/workspace" && req.method === "GET") {
        const first = store
          .books()
          .find((b) => access.role(user, b.id) !== "none");
        return res.json(first ? { redirectBook: first.id } : null);
      }
      return role
        ? res
            .status(403)
            .json({ error: "Your account has no access to this project." })
        : res.status(404).json({ error: "Project unavailable" });
    }
    if (role === "viewer" && req.method !== "GET")
      return res.status(403).json({ error: "This project is read only." });
    res.locals.user = { ...user, role };
    res.locals.book = book;
    next();
  };
}
