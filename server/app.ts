// Builds the HTTP application. main.ts reads the environment, opens storage and
// listens; nothing here runs until createApp is called, so tests can build an
// application of their own.
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import express, { type Response } from "express";
import type { Project } from "../shared/model.ts";
import { commenterProject, readerProject } from "../shared/reader.ts";
import { linkProject } from "../shared/reading.ts";
import pkg from "../package.json" with { type: "json" };
import { answers } from "./answers.ts";
import { comments } from "./comments.ts";
import { can, guard, permissions, type User } from "./access.ts";
import { accounts, ownerPassword, same } from "./accounts.ts";
import { exporter } from "./export/worker.ts";
import { factors } from "./factors.ts";
import { errands } from "./errands.ts";
import { features } from "./features.ts";
import { guesses } from "./guesses.ts";
import { compress, headers, onError, trace } from "./http.ts";
import { readSession } from "./cookies.ts";
import { housekeeping } from "./housekeeping.ts";
import { importer } from "./imports/worker.ts";
import { desktopKey, workspaceKey } from "./keys.ts";
import { exportPaths, limitRequests, takeTurns } from "./limits.ts";
import { invitations } from "./invitations.ts";
import { links } from "./links.ts";
import { liveHub } from "./live.ts";
import { mailer, type MailSettings } from "./mail.ts";
import { mediaLibrary } from "./mediaLibrary.ts";
import { meter, metricsRoute } from "./metrics.ts";
import { checkHost, fromHere, watchProxy } from "./network.ts";
import { offsite } from "./offsite.ts";
import { openai } from "./openai.ts";
import { outbound, type Lookup } from "./outbound.ts";
import { passkeys } from "./passkeys.ts";
import { preferences } from "./preferences.ts";
import { proofreader } from "./proof-worker.ts";
import { desktop } from "./relay.ts";
import { accountRoutes } from "./routes/accounts.ts";
import { apiRoutes } from "./routes/api.ts";
import { adminRoutes } from "./routes/admin.ts";
import { aiRoutes, jobQueue } from "./routes/ai.ts";
import { changeRoutes } from "./routes/changes.ts";
import { commentRoutes } from "./routes/comments.ts";
import { backupRoute, exportRoutes } from "./routes/exports.ts";
import { invitationEntry, invitationRoutes } from "./routes/invitations.ts";
import { linkEntry, linkRoutes } from "./routes/links.ts";
import { endLostStreams, liveRoutes } from "./routes/live.ts";
import { mediaRoutes } from "./routes/media.ts";
import { passkeyLogin, passkeyRoutes } from "./routes/passkeys.ts";
import { preferenceRoutes } from "./routes/preferences.ts";
import { projectRoutes } from "./routes/project.ts";
import { projectListRoutes } from "./routes/projects.ts";
import { proofRoutes } from "./routes/proof.ts";
import { readingRoutes } from "./routes/reading.ts";
import { roomRoutes } from "./routes/rooms.ts";
import { authenticate, loginRoute, sessionRoutes } from "./routes/session.ts";
import { reportRoutes } from "./routes/reports.ts";
import { serverRoutes } from "./routes/server.ts";
import { thesaurusRoutes } from "./routes/thesaurus.ts";
import { tokenRoutes } from "./routes/tokens.ts";
import { webhookRoutes } from "./routes/webhooks.ts";
import { writingRoutes } from "./routes/writing.ts";
import { secrets } from "./secrets.ts";
import { sessions } from "./sessions.ts";
import { thesaurus } from "./thesaurus.ts";
import { tokens } from "./tokens.ts";
import { updates } from "./updates.ts";
import { aiAccess } from "./usage.ts";
import { webhooks } from "./webhooks.ts";
import { writing } from "./writing.ts";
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
export type BackupPlan = { schedule: "daily" | "hourly" | "off"; keep: number };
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
  /** Host names this server answers to, from `allowedHosts`. */
  hosts?: string[];
  /** PUBLIC_URL, for passkeys and for links in emails. */
  publicUrl?: string;
  mail?: MailSettings;
  /** When main.ts copies the database, for the Server page. */
  backupPlan?: BackupPlan;
  /** Lets a monitor read GET /api/metrics. See metrics.ts. */
  metricsToken?: string;
  /** For tests: how names are looked up, and where releases are listed. */
  lookup?: Lookup;
  releaseFeed?: string;
  /** Days without use after which a device signs in again, or 0 for never. */
  sessionIdleDays?: number;
  /** The Desktop window: its secret, and the address it connects to. */
  window?: { key: string; host: () => string };
  local?: DesktopService;
};

/** A Desktop workspace belongs to the key it was created with. */
export function claimWorkspace(db: DatabaseSync, password: string) {
  const marker = createHash("sha256").update(password).digest("hex");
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
function createServices(
  app: express.Express,
  options: Options,
  unnamedProxy: () => string,
) {
  const { store, password, local, sessionIdleDays = 14 } = options;
  const { db } = store;
  const { key, origin } = local
    ? desktopKey(db, password)
    : workspaceKey(db, options.dir, password);
  const endpoint = openai(db, key);
  const relay = desktop(app, options.dir, options.desktopCompute === true);
  // Open AI requests, aborted when the client leaves or the server stops.
  const inflight = new Set<AbortController>();
  let ending = false;
  const owner = ownerPassword(db, password);
  /** The part of a project that this person may see. Frozen. */
  const view = ({ role, guest }: User, project: Project) => {
    if (can(role, "desk") && !guest) return project;
    const copy = can(role, "comment")
      ? commenterProject(project)
      : readerProject(project);
    return guest ? linkProject(copy, guest.chapters) : copy;
  };
  /** The same for everybody who gets the same from `view`. */
  const seenAs = ({ role, guest }: User) =>
    guest
      ? guest.link
      : can(role, "desk")
        ? "writer"
        : can(role, "comment")
          ? "commenter"
          : "reader";
  const access = permissions(db);
  const optional = features(db),
    web = outbound(options.lookup);
  // When the last scheduled backup failed, if none succeeded since.
  const backupState: { failed?: number } = {};
  const backupPlan = options.backupPlan ?? { schedule: "off", keep: 0 };
  const release = updates(db, web, () => optional.on("updates"), {
    url: options.releaseFeed,
    allowPrivate: !!options.releaseFeed,
  });
  const vault = secrets(db, key);
  const remote = offsite({
    db,
    dir: options.backupDir,
    secrets: vault,
    web,
    schedule: backupPlan.schedule,
    restored: origin !== "kept",
    wake: () => void background.run("offsite"),
    failed: () => hooks.emit("backup.failed", { place: "offsite" }),
  });
  const hooks = webhooks({
    db,
    secrets: vault,
    web,
    restored: origin !== "kept",
    wake: () => void background.run("webhooks"),
  });
  if (!local) store.watch(hooks.saved);
  // Desktop has none of this.
  const background = errands(
    local
      ? {}
      : {
          updates: release.due,
          offsite: remote.due,
          webhooks: hooks.due,
        },
  );
  return {
    store,
    db,
    local,
    dir: options.dir,
    backupDir: options.backupDir,
    backupPlan,
    backupState,
    /** Called after each scheduled backup. */
    backupDone(ok: boolean) {
      if (!ok && !backupState.failed)
        hooks.emit("backup.failed", { place: "server" });
      backupState.failed = ok ? undefined : Date.now();
      if (ok) void background.run("offsite");
    },
    users: accounts(db),
    factors: factors(db, key),
    features: optional,
    updates: release,
    offsite: remote,
    webhooks: hooks,
    background,
    passkeys: passkeys(db, options.publicUrl),
    guesses: guesses(key),
    sessions: sessions(db, key, password, sessionIdleDays),
    sessionIdleDays,
    /** Where the key behind sessions and sealed values came from. */
    workspaceKey: origin,
    unnamedProxy,
    access,
    tokens: tokens(db, access),
    links: links(db),
    invitations: invitations(db),
    /** Sends an email, if the server has been set up for it. */
    send: mailer(options.mail),
    publicUrl: options.publicUrl,
    preferences: preferences(db),
    ai: aiAccess(db),
    writing: writing(db),
    thesaurus: thesaurus(),
    live: liveHub(store.universe),
    media: mediaLibrary(store),
    proofs: proofreader(),
    exports: exporter(),
    imports: importer(),
    /** Long texts of programs, which don't wait for somebody's import. */
    texts: importer({ timeout: 20_000, most: 20, each: 10 }),
    endpoint,
    relay,
    jobs: jobQueue({ queue: local?.queue || db, endpoint, local, relay }),
    owner,
    view,
    seenAs,
    answers: answers(),
    comments: comments(store, view),
    /** Asks for the owner password again. The Desktop window has none. */
    confirm: async (value: string) => !!local || owner.verify(value),
    /** Aborts what is running, and what a request still on its way starts. */
    abortAll() {
      ending = true;
      for (const ctl of inflight) ctl.abort();
    },
    /** Aborts when the client goes away or the server stops. */
    controller(res: Response) {
      const ctl = new AbortController();
      if (ending) ctl.abort();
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
  const numbers = options.metricsToken && !local ? meter() : undefined;
  if (numbers) app.use(numbers.watch);
  const proxy = watchProxy();
  if (!window) app.use(checkHost(options.hosts), proxy.handler);
  // Requests arriving during shutdown are refused before touching storage.
  app.use((_req, res, next) => {
    if (!stopping) return next();
    res.set("Connection", "close");
    res.status(503).json({ error: "The server is restarting. Retry shortly." });
  });
  // Desktop Bridges check for this exact text and the revision before they
  // connect, also from another computer. The version is for the owner.
  app.get("/health", (req, res) => {
    if (
      fromHere(req, res) ||
      readSession(req, res, services.sessions.find)?.user.role === "owner"
    )
      res.set("X-Writer-Version", pkg.version);
    res
      .set("X-Writer-Revision", process.env.WRITER_REVISION || "development")
      .send("OK");
  });
  if (!window) reportRoutes(app);
  app.use(
    "/assets",
    express.static("dist/assets", {
      immutable: true,
      maxAge: "365d",
      index: false,
      redirect: false,
    }),
  );
  // Also /read, the page for people with a reader link.
  app.use(express.static("dist", { extensions: ["html"] }));
  if (numbers)
    metricsRoute(app, options.metricsToken!, () => numbers.write(services));
  app.use("/api", (req, res, next) => {
    if (
      bridgeToken &&
      !same(req.get("authorization") || "", "Bearer " + bridgeToken)
    )
      return res.sendStatus(401);
    // Programs with a token have no session a website could abuse.
    const program = !local && req.path.startsWith("/v1/");
    if (!program && req.method !== "GET" && req.get("X-Writer") !== "1") {
      res.sendStatus(403);
      return;
    }
    next();
  });
  app.get("/api/bridge-check", (_req, res) => res.send("OK"));
  // The paired computer's routes have a key of their own, not a session.
  const services = createServices(app, options, proxy.address);
  const house = housekeeping({
    expiring: [services.links, services.invitations],
    store,
    queue: local?.queue || store.db,
    media: services.media,
    backupDir: options.backupDir,
  });
  house.start();
  services.background.start();
  const turns = takeTurns();
  if (!local) apiRoutes(app, services, turns);
  loginRoute(app, services);
  if (!local) passkeyLogin(app, services);
  linkEntry(app, services);
  invitationEntry(app, services);
  // Nothing below answers anybody that the table in access.ts does not name.
  app.use(
    "/api",
    authenticate(services),
    guard(services),
    endLostStreams(services),
    ...limitRequests(),
  );
  sessionRoutes(app, services);
  if (!local) passkeyRoutes(app, services);
  // The archive is generated at build time from reviewed source inputs only.
  app.get("/api/source", (_req, res) => {
    res.download("source.zip", "ScriptOrchard-source.zip", { root: "release" });
  });
  accountRoutes(app, services);
  if (!local) {
    serverRoutes(app, services);
    tokenRoutes(app, services);
    webhookRoutes(app, services);
  }
  preferenceRoutes(app, services);
  writingRoutes(app, services);
  thesaurusRoutes(app, services);
  backupRoute(app, services);
  app.use(exportPaths, turns);
  adminRoutes(app, services);
  mediaRoutes(app, services);
  proofRoutes(app, services);
  roomRoutes(app, services);
  projectListRoutes(app, services);
  liveRoutes(app, services);
  linkRoutes(app, services);
  invitationRoutes(app, services);
  readingRoutes(app, services);
  changeRoutes(app, services, (project, user) => services.view(user, project));
  exportRoutes(app, services);
  commentRoutes(app, services);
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
      numbers?.stop();
      house.stop();
      services.abortAll();
      await Promise.all([
        services.background.stop(),
        services.proofs.close(),
        services.exports.close(),
        services.imports.close(),
        services.texts.close(),
        services.jobs.close(),
      ]);
      services.thesaurus.close();
    },
  };
}
