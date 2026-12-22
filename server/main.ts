import {
  projectPresetKey,
  isPreset,
  writerPresetPrefix,
} from "../shared/presets.ts";
import { readPromptLists, readPrompts } from "../shared/prompts.ts";
import { changeWords } from "../shared/dictionary.ts";
import { createServer } from "node:http";
import pkg from "../package.json" with { type: "json" };
import { factors } from "./factors.ts";
import { audit } from "./migrate.ts";
import { services } from "./services.ts";
import { projects, projectSummary } from "./projects.ts";
import { createQueue } from "./jobs.ts";
import { completeLocal } from "./ai.ts";
import { permissions } from "./access.ts";
import { isDeepStrictEqual } from "node:util";
import { desktop } from "./relay.ts";
import { useIndex, closeIndex, passages, recall, output } from "./memory.ts";
import { pdf, epub } from "./publish.ts";
import {
  accounts,
  schedule,
  strongPassword,
  type Identity,
} from "./accounts.ts";
import { createHmac } from "node:crypto";
import express from "express";
import compression from "compression";
import { rateLimit } from "express-rate-limit";
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { log, logEvery, safeUrl } from "./log.ts";
import { graceful } from "./shutdown.ts";
import { openai, prefix } from "./openai.ts";
import { outline } from "../shared/model.ts";
import { mkdirSync } from "node:fs";
import { openStore } from "./storage.ts";
import { schema } from "../shared/schema.ts";
import { importArchive } from "./import.ts";
import { answer, context, models, request, manuscript } from "./ai.ts";

import { word } from "./word.ts";
import { importWord } from "./word-import.ts";
import { apply } from "../shared/patch.ts";
import { hasInlineMedia, internalize } from "./media.ts";
// Desktop is started through private IPC. Never allow a network client to select this mode.
const windowKey = process.connected && process.env.ORCHARD_WINDOW_TOKEN;
if (windowKey) process.umask(0o077);
const local = windowKey
  ? await import(
      new URL("../packaging/standalone/service.mjs", import.meta.url).href
    )
  : undefined;
const dir = process.env.DATA_DIR || "data";
const pass = process.env.WRITER_PASSWORD;
if (!pass || pass.length < 16)
  throw Error("Set WRITER_PASSWORD to at least 16 characters");
mkdirSync(dir, { recursive: true });
const backupDir = process.env.BACKUP_DIR || dir + "/backups";
const backupKeep = Number(process.env.BACKUP_KEEP || 14);
if (!Number.isInteger(backupKeep) || backupKeep < 1)
  throw Error("Set BACKUP_KEEP to a whole number of at least 1");
const backupSchedule = String(process.env.BACKUP_SCHEDULE || "daily");
if (
  !(local && backupSchedule === "hourly") &&
  !["daily", "on", "off"].includes(backupSchedule)
)
  throw Error("Set BACKUP_SCHEDULE to daily or off");
const ollamaUrl = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
const store = openStore(dir + "/writer.sqlite", process.env.SEED_PATH);
const app = express();
app.enable("case sensitive routing");
app.disable("x-powered-by");
if (windowKey)
  app.use((req, res, next) => {
    const address = server.address();
    const host =
      address && typeof address !== "string" ? "127.0.0.1:" + address.port : "";
    if (
      !host ||
      req.get("host") !== host ||
      req.get("X-Orchard-Window") !== windowKey ||
      req.get("sec-fetch-site") === "cross-site" ||
      (req.get("origin") && req.get("origin") !== "http://" + host)
    )
      return res.sendStatus(403);
    next();
  });
// Behind a reverse proxy, rate limits and logs need the client address.
if (process.env.TRUST_PROXY)
  app.set(
    "trust proxy",
    /^\d+$/.test(process.env.TRUST_PROXY)
      ? Number(process.env.TRUST_PROXY)
      : process.env.TRUST_PROXY,
  );
const pathOf = (req: express.Request) =>
  req.originalUrl.split("?")[0].slice(0, 300);
let stopping = false;
app.use((req, res, next) => {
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
});
app.use(
  compression({
    // Live updates and streamed replies must reach the browser unbuffered.
    filter: (req, res) =>
      !/^(text\/event-stream|application\/x-ndjson)/i.test(
        String(res.getHeader("Content-Type") || ""),
      ) &&
      res.getHeader("X-Accel-Buffering") !== "no" &&
      compression.filter(req, res),
  }),
);
// HTML, the service worker and API responses are never stored. Hashed build
// assets are immutable. Other static files revalidate with their ETag.
const fresh = (path: string) =>
  /^\/api(\/|$)/.test(path) ||
  path === "/sw.js" ||
  path === "/health" ||
  /\.html?$/i.test(path) ||
  !/\.\w+$/.test(path);
app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(),geolocation=(),payment=(),usb=()",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (fresh(req.path)) res.set("Cache-Control", "no-store");
  // Requests arriving during shutdown are refused before touching storage.
  if (stopping) {
    res.set("Connection", "close");
    res.status(503).json({ error: "The server is restarting. Retry shortly." });
    return;
  }
  next();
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
const digest = (s: string) => createHash("sha256").update(s).digest();
const { db } = store,
  users = accounts(db);
if (local) {
  const marker = digest(pass).toString("hex");
  db.prepare("INSERT OR IGNORE INTO settings VALUES('desktop-owner',?)").run(
    marker,
  );
  if (
    db.prepare("SELECT value FROM settings WHERE key='desktop-owner'").get()
      ?.value !== marker
  )
    throw Error("The protected key does not match this workspace.");
}
const fingerprint = (token: string) =>
  createHmac("sha256", pass!).update(token).digest("hex");
let backups: ReturnType<typeof schedule> | undefined;

const auth = factors(db);
const cookie = "nw_session";
const opts = {
  httpOnly: true,
  secure: process.env.SECURE_COOKIE === "true",
  sameSite: "strict" as const,
  path: "/api",
};
const bridgeToken = process.env.WRITER_BRIDGE_TOKEN;
if (bridgeToken && !/^[A-Za-z0-9._~-]{32,256}$/.test(bridgeToken))
  throw Error("Expected a 32–256 character WRITER_BRIDGE_TOKEN.");
app.use("/api", (req, res, next) => {
  if (
    bridgeToken &&
    !timingSafeEqual(
      digest(req.get("authorization") || ""),
      digest("Bearer " + bridgeToken),
    )
  )
    return res.sendStatus(401);
  if (req.method !== "GET" && req.get("X-Writer") !== "1") {
    res.sendStatus(403);
    return;
  }
  next();
});
app.get("/api/bridge-check", (_req, res) => res.send("OK"));
app.post(
  "/api/login",
  rateLimit({ windowMs: 60000, limit: 12, skipSuccessfulRequests: true }),
  express.json({ limit: "2kb" }),
  async (req, res) => {
    const name =
        String(req.body?.name || "owner")
          .trim()
          .toLowerCase() || "owner",
      password = String(req.body?.password ?? "");
    const user: Identity | null =
      name === "owner"
        ? timingSafeEqual(digest(password), digest(pass))
          ? { name, role: "owner" }
          : null
        : await users.verify(name, password);
    // Failed attempts are logged and audited without the password.
    const failed = (reason: string) => {
      const who = name.slice(0, 64);
      log("warn", "Sign-in failed", {
        requestId: res.locals.requestId,
        user: who,
        ip: req.ip,
        reason,
      });
      audit(db, "*", who, "Sign-in failed", reason + " · " + req.ip);
    };
    if (!user) {
      failed("Wrong username or password");
      res.sendStatus(401);
      return;
    }
    let recovered = false;
    const code = String(req.body.code || "").trim();
    if (
      auth.row(name) &&
      !auth.verify(name, code, () => {
        recovered = true;
      })
    ) {
      failed("Missing or invalid two-step code");
      const { status, error } = auth.refusal(name);
      return res.status(status).json({ error });
    }
    audit(db, "*", name, "Sign in", user.role);
    db.prepare("DELETE FROM sessions WHERE expiry<=?").run(Date.now());
    const token = randomBytes(32).toString("hex");
    if (local && name === "owner" && recovered)
      auth.recoveryLogin(fingerprint(token));
    const maxAge = 30 * 86400000;
    db.prepare("INSERT INTO sessions VALUES (?,?,?,?)").run(
      fingerprint(token),
      user.name,
      user.role,
      Date.now() + maxAge,
    );
    res
      .cookie(cookie, token, {
        ...opts,
        secure: opts.secure || req.get("x-forwarded-proto") === "https",
        maxAge,
      })
      .json({ ok: true });
  },
);
useIndex(dir + "/memory.sqlite");
const relay = desktop(app, dir, process.env.DESKTOP_COMPUTE === "1");
app.use("/api", (req, res, next) => {
  const token = req.headers.cookie?.match(
    /(?:^|;\s*)nw_session=([a-f0-9]{64})(?:;|$)/,
  )?.[1];
  const user = token
    ? db
        .prepare("SELECT name,role FROM sessions WHERE token=? AND expiry>?")
        .get(fingerprint(token), Date.now())
    : null;
  if (!token || !user) {
    if (req.path === "/workspace" && req.method === "GET") {
      res.json(null);
      return;
    }
    res.sendStatus(401);
    return;
  }
  if (req.path === "/logout" && req.method === "POST") {
    db.prepare("DELETE FROM sessions WHERE token=?").run(fingerprint(token));
    res.clearCookie(cookie, opts).json({ ok: true });
    return;
  }
  res.locals.user = user;
  res.locals.session = fingerprint(token);
  if (
    (req.path.startsWith("/accounts") && user.role !== "owner") ||
    (req.path.startsWith("/projects") &&
      req.method !== "GET" &&
      user.role !== "owner")
  ) {
    res
      .status(403)
      .json({ error: "You do not have permission for this change." });
    return;
  }
  next();
});
// The archive is generated at build time from reviewed source inputs only.
app.get("/api/source", (_req, res) => {
  res.download("source.zip", "ScriptOrchard-source.zip", { root: "release" });
});
auth.routes(app, async (name, password) =>
  name === "owner"
    ? !!local || timingSafeEqual(digest(password), digest(pass))
    : !!(await users.verify(name, password)),
);
// Account routes come before project access checks, so viewers and writers
// without access to the open project can still manage their own sign-in.
const others = (name: string, session: string) =>
  Number(
    db
      .prepare("DELETE FROM sessions WHERE name=? AND (token<>? OR expiry<=?)")
      .run(name, session, Date.now()).changes,
  );
app.post(
  "/api/password",
  rateLimit({ windowMs: 60000, limit: 8 }),
  express.json({ limit: "4kb" }),
  async (req, res) => {
    const { name, role } = res.locals.user;
    if (role === "owner")
      return res.status(400).json({
        error:
          "The owner password is WRITER_PASSWORD in the server environment. Change it there and restart the server.",
      });
    const current = String(req.body?.current ?? ""),
      next = String(req.body?.password ?? "");
    if (!(await users.verify(name, current))) {
      log("warn", "Password change refused", {
        requestId: res.locals.requestId,
        user: name,
        ip: req.ip,
      });
      return res.status(403).json({ error: "Check your current password." });
    }
    if (!strongPassword(next))
      return res
        .status(400)
        .json({ error: "Use 16 to 256 characters for the new password." });
    if (next === current)
      return res
        .status(400)
        .json({ error: "Choose a password you have not used here." });
    await users.setPassword(name, next);
    const revoked = others(name, res.locals.session);
    audit(db, "*", name, "Password", "Changed · other sessions signed out");
    log("info", "Password changed", {
      requestId: res.locals.requestId,
      user: name,
      revoked,
    });
    res.json({ ok: true, revoked });
  },
);
app.post("/api/sessions/revoke-others", (_req, res) => {
  const { name } = res.locals.user;
  const revoked = others(name, res.locals.session);
  audit(db, "*", name, "Sessions", "Signed out other devices");
  log("info", "Other sessions revoked", {
    requestId: res.locals.requestId,
    user: name,
    revoked,
  });
  res.json({ revoked });
});
const acl = permissions(db);
function accountList() {
  return users.list().map((u) => ({
    name: u.name,
    role: u.role,
    projects: store.books().map((b) => ({
      id: b.id,
      title: projectSummary(store, b.id).title,
      role: acl.role({ name: String(u.name), role: String(u.role) }, b.id),
    })),
  }));
}
app.get("/api/accounts", (_req, res) => res.json(accountList()));
// Owner reset: keeps project access and two-step sign-in, ends all sessions.
app.post(
  "/api/accounts/password",
  express.json({ limit: "4kb" }),
  async (req, res) => {
    const name = String(req.body?.name || "")
      .trim()
      .toLowerCase();
    const password = String(req.body?.password ?? "");
    if (name === "owner" || !users.exists(name))
      return res.status(404).json({ error: "Choose an existing account." });
    if (!strongPassword(password))
      return res
        .status(400)
        .json({ error: "Use 16 to 256 characters for the new password." });
    await users.setPassword(name, password);
    // Whoever was guessing codes knew the password that just changed.
    auth.unlock(name);
    const revoked = Number(
      db.prepare("DELETE FROM sessions WHERE name=?").run(name).changes,
    );
    audit(db, "*", res.locals.user.name, "Account", name + " · password reset");
    log("info", "Password reset by owner", {
      requestId: res.locals.requestId,
      user: name,
      revoked,
    });
    res.json({ ok: true, revoked });
  },
);
app.post("/api/accounts", express.json({ limit: "4kb" }), async (req, res) => {
  const name = String(req.body.name || "")
    .trim()
    .toLowerCase();
  const target = String(req.body.project || req.get("X-Project") || "main");
  if (!store.universe(target))
    return res.status(400).json({ error: "Unknown project." });
  if (req.body.permission) {
    try {
      acl.assign(name, target, req.body.permission);
    } catch {
      return res
        .status(400)
        .json({ error: "Choose a writer and access level." });
    }
  } else if (req.body.remove) {
    if (name === "owner") return res.sendStatus(400);
    acl.forget(name);
    users.remove(name);
    auth.remove(name);
    db.prepare(
      "DELETE FROM settings WHERE key IN (?,?,?) OR instr(key,?)=1",
    ).run(
      "tools:" + name,
      "prompts:" + name,
      "dictionary:" + name,
      writerPresetPrefix(name),
    );
    db.prepare("DELETE FROM sessions WHERE name=?").run(name);
  } else
    try {
      await users.add(name, String(req.body.password || ""), req.body.role);
      acl.assign(name, target, req.body.role);
    } catch {
      res.status(400).json({
        error:
          "Use a unique username and at least 16 characters for the password.",
      });
      return;
    }
  audit(
    db,
    target,
    "owner",
    "Account",
    name +
      " · " +
      (req.body.remove ? "removed" : req.body.permission || req.body.role),
  );
  res.json(accountList());
});
// Personal interface preferences belong to the authenticated writer, including viewers.
function preset(name: string, book?: string) {
  const row = db
    .prepare("SELECT value FROM settings WHERE key=?")
    .get(book ? projectPresetKey(name, book) : "tools:" + name);
  return isPreset(row?.value) ? row.value : null;
}
function gameTools(name: string, book: string) {
  const choice = preset(name, book) ?? preset(name);
  return choice === null ? null : choice === "all";
}
app.put("/api/writing-tools", express.json({ limit: "1kb" }), (req, res) => {
  const choice =
    req.body?.preset ??
    (typeof req.body?.gameTools === "boolean"
      ? req.body.gameTools
        ? "all"
        : "writing"
      : null);
  if (req.body?.scope === "project") {
    const book = req.get("X-Project") || "main",
      user = res.locals.user;
    if (!store.universe(book) || acl.role(user, book) === "none")
      return res.sendStatus(403);
    const key = projectPresetKey(user.name, book);
    if (req.body.preset === null)
      db.prepare("DELETE FROM settings WHERE key=?").run(key);
    else if (isPreset(choice))
      db.prepare(
        "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(key, choice);
    else return res.sendStatus(400);
    return res.json({
      projectPreset: preset(user.name, book),
      defaultPreset: preset(user.name),
    });
  }
  if (!isPreset(choice)) return res.sendStatus(400);
  db.prepare(
    "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  ).run("tools:" + res.locals.user.name, choice);
  res.json({ gameTools: choice === "all", preset: choice });
});
// Assistant prompts a writer changed, one list per workspace preset.
const promptLists = (name: string) =>
  readPromptLists(
    db.prepare("SELECT value FROM settings WHERE key=?").get("prompts:" + name)
      ?.value ?? "{}",
  );
app.put("/api/prompts", express.json({ limit: "8mb" }), (req, res) => {
  const { preset, prompts } = req.body ?? {};
  if (!isPreset(preset)) return res.sendStatus(400);
  const name = res.locals.user.name;
  const lists = promptLists(name);
  // Null returns to the defaults, which later versions may improve.
  if (prompts === null) delete lists[preset];
  else
    try {
      lists[preset] = readPrompts(prompts);
    } catch (error) {
      return res.status(400).json({ error: (error as Error).message });
    }
  db.prepare(
    "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  ).run("prompts:" + name, JSON.stringify(lists));
  res.json({ prompts: lists });
});
// Words proofreading accepts in every project of one writer.
const generalWords = (name: string): string[] =>
  JSON.parse(
    String(
      db
        .prepare("SELECT value FROM settings WHERE key=?")
        .get("dictionary:" + name)?.value ?? "[]",
    ),
  );
app.put("/api/dictionary", express.json({ limit: "512kb" }), (req, res) => {
  const name = res.locals.user.name;
  // Changes rather than a whole list, so two open devices keep both edits.
  const words = changeWords(generalWords(name), req.body ?? {});
  db.prepare(
    "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  ).run("dictionary:" + name, JSON.stringify(words));
  res.json({ words });
});
const peers = new Map<
  string,
  {
    name: string;
    book: string;
    time: number;
    scene: string;
    from: number;
    to: number;
  }
>();
app.use("/api", (req, res, next) => {
  const book = String(req.get("X-Project") || req.query.book || "main");
  const u = res.locals.user;
  if (!store.universe(book)) {
    // A deleted or mistyped project opens the first one the writer can use.
    if (req.path === "/workspace" && req.method === "GET") {
      const first = store.books().find((b) => acl.role(u, b.id) !== "none");
      return res.json(first ? { redirectBook: first.id } : null);
    }
    res.status(404).json({ error: "Project unavailable" });
    return;
  }
  const role = acl.role(u, book);
  if (role === "none") {
    if (req.path === "/workspace" && req.method === "GET") {
      const first = store.books().find((b) => acl.role(u, b.id) !== "none");
      return res.json(first ? { redirectBook: first.id } : null);
    }
    return res
      .status(403)
      .json({ error: "Your account has no access to this project." });
  }
  if (role === "viewer" && req.method !== "GET")
    return res.status(403).json({ error: "This project is read only." });
  res.locals.user = { ...u, role };
  res.locals.book = book;
  next();
});
const subscriptions = new Map<
  express.Response,
  { book: string; check: () => boolean }
>();
// Open AI requests, aborted when the client leaves or the server stops.
const inflight = new Set<AbortController>();
function controller(res: express.Response) {
  const ctl = new AbortController();
  inflight.add(ctl);
  res.on("close", () => {
    ctl.abort();
    inflight.delete(ctl);
  });
  return ctl;
}
services(
  app,
  store,
  backupDir,
  (pw) => !!local || timingSafeEqual(digest(pw), digest(pass)),
  (book, event, data) => {
    for (const [client, sub] of subscriptions)
      if (sub.book === book && sub.check())
        client.write(
          "event: " + event + "\n" + "data: " + JSON.stringify(data) + "\n\n",
        );
  },
);
projects(
  app,
  store,
  process.env.BACKUP_DIR || dir + "/backups",
  (user, book) => acl.role(user, book) !== "none",
  (book, event, data) => {
    for (const [client, sub] of subscriptions)
      if (sub.book === book)
        client.write(
          "event: " + event + "\n" + "data: " + JSON.stringify(data) + "\n\n",
        );
  },
);
app.get("/api/changes", (req, res) => {
  const token = req.headers.cookie?.match(
    /(?:^|;\s*)nw_session=([a-f0-9]{64})(?:;|$)/,
  )?.[1];
  if (!token) return res.sendStatus(401);
  const auth = fingerprint(token),
    book = res.locals.book;
  const check = () =>
    !!db
      .prepare("SELECT 1 FROM sessions WHERE token=? AND expiry>?")
      .get(auth, Date.now()) && acl.role(res.locals.user, book) !== "none";
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
  });
  res.write(": open\n\n");
  subscriptions.set(res, { book, check });
  const timer = setInterval(() => {
    if (!check()) res.end();
    else res.write(": ping\n\n");
  }, 20000);
  res.on("close", () => {
    clearInterval(timer);
    subscriptions.delete(res);
  });
});
app.get("/api/live", (req, res) => {
  const book = res.locals.book,
    now = Date.now(),
    client = String(req.query.client || "").slice(0, 40);
  if (client)
    peers.set(client, {
      scene: String(req.query.scene || "").slice(0, 100),
      from: Number(req.query.from) || 0,
      to: Number(req.query.to) || 0,
      name:
        res.locals.user.role === "owner"
          ? String(req.query.name || "Writer").slice(0, 30)
          : res.locals.user.name,
      book,
      time: now,
    });
  for (const [k, v] of peers) if (v.time < now - 9000) peers.delete(k);
  const names = [...peers.entries()]
    .filter(([k, v]) => v.book === book && k !== client)
    .map(([, v]) => v.name);
  const rev = store.latest(book);
  res.json({
    names,
    cursors: [...peers.entries()]
      .filter(
        ([k, v]) =>
          v.book === book && k !== client && v.scene && v.time > now - 4500,
      )
      .map(([id, { name, scene, from, to }]) => ({
        id,
        name,
        scene,
        from,
        to,
      })),
    rev,
    ...(rev > Number(req.query.rev) ? store.load(rev, book) : {}),
  });
});
app.get(["/api/pdf", "/api/epub"], async (req, res) => {
  const p = store.load(undefined, res.locals.book)!.project,
    print = req.path.endsWith("pdf");
  res
    .attachment("Manuscript." + (print ? "pdf" : "epub"))
    .send(print ? await pdf(p, req.query.layout === "screenplay") : epub(p));
});
app.get("/api/word", async (_req, res) => {
  res
    .attachment("Manuscript.docx")
    .send(await word(store.load(undefined, res.locals.book)!.project));
});
app.get(["/api/project", "/api/workspace"], (_req, res) =>
  res.json({
    ...store.load(undefined, res.locals.book),
    ...(_req.path === "/api/workspace"
      ? {
          gameTools: gameTools(res.locals.user.name, res.locals.book),
          preset:
            preset(res.locals.user.name, res.locals.book) ??
            preset(res.locals.user.name),
          defaultPreset: preset(res.locals.user.name),
          projectPreset: preset(res.locals.user.name, res.locals.book),
          prompts: promptLists(res.locals.user.name),
          dictionary: generalWords(res.locals.user.name),
        }
      : {}),
    user: res.locals.user,
  }),
);
app.get("/api/activity", (_req, res) =>
  res.json(
    db
      .prepare(
        "SELECT day,words FROM activity WHERE book=? ORDER BY day DESC LIMIT 60",
      )
      .all(res.locals.book),
  ),
);
app.get("/api/history", (_req, res) =>
  res.json(store.history(res.locals.book)),
);
app.get("/api/history/:id", (req, res) => {
  const result = store.load(Number(req.params.id), res.locals.book);
  if (!result) {
    res.sendStatus(404);
    return;
  }
  res.json(result);
});
app.get("/api/manuscript", (_req, res) =>
  res
    .attachment("manuscript.md")
    .send(manuscript(store.load(undefined, res.locals.book)!.project)),
);
app.get("/api/backup", (_req, res) =>
  res
    .attachment("script-orchard.json")
    .json(
      internalize(
        db,
        res.locals.book,
        store.load(undefined, res.locals.book)!.project,
      ),
    ),
);
app.post(
  "/api/preview",
  express.raw({ type: "application/octet-stream", limit: "32mb" }),
  async (req, res) => {
    try {
      const project =
        req.body[0] === 80
          ? req.get("X-Word") === "1"
            ? await importWord(req.body)
            : importArchive(req.body)
          : schema.parse(JSON.parse(req.body.toString()));
      res.json(project);
    } catch {
      res.status(400).json({
        error:
          "Invalid file. Choose a Word DOCX, Script Orchard JSON backup or a full NovelCrafter Markdown ZIP with act titles and asterisk dividers.",
      });
    }
  },
);
app.use(express.json({ limit: "32mb" }));
const endpoint = openai(db, pass);
if (local) local.install(app, store, backupDir);
function formatPrompt(messages: { role: string; content: string }[]) {
  return messages
    .map((m) => m.role.toUpperCase() + "\n" + m.content)
    .join("\n\n");
}
const jobs = createQueue(
  local?.queue || db,
  async (model, messages, signal) => {
    if (local?.supports(model))
      return local.generate(model, formatPrompt(messages), signal);
    const r = relay.models().includes(model)
      ? await relay.run({ kind: "chat", model, messages, sources: [] }, signal)
      : endpoint.owns(model)
        ? await endpoint.complete(endpoint.strip(model), messages, [], signal)
        : (await models()).includes(model)
          ? await completeLocal(model, messages, [], signal)
          : { error: model + " is no longer available. Choose another model." };
    if (!r?.content)
      throw Object.assign(Error(r?.error || "The model returned no text."), {
        expose: !!r?.error,
      });
    return r.content;
  },
);
app.all("/api/jobs", (req, res) => {
  if (res.locals.user.role !== "owner") return res.sendStatus(403);
  const book = res.locals.book;
  if (req.body?.rev && req.body.rev !== store.latest(book))
    return res
      .status(409)
      .json({ error: "The project changed. Reload and retry." });
  try {
    res.json(
      jobs.perform(
        book,
        req.body || {},
        req.body?.tasks ? store.load(undefined, book)!.project : undefined,
        gameTools(res.locals.user.name, res.locals.book) !== false,
      ),
    );
  } catch {
    res.status(422).json({ error: "Invalid job." });
  }
});
const conflict =
  "A newer revision exists. Download your unsaved copy before reloading.";
app.put("/api/project", (req, res) => {
  if (req.body?.account && req.body.account !== res.locals.user.name) {
    res.status(403).json({
      error: "Sign back in with the original account before syncing.",
    });
    return;
  }
  // Autosave sends a patch against the revision it last saved. A patch for an
  // older revision conflicts, exactly like a full upload would.
  let input = req.body?.project;
  if (req.body?.patch !== undefined) {
    if (req.body.rev !== store.latest(res.locals.book)) {
      res.status(409).json({ error: conflict });
      return;
    }
    try {
      input = apply(
        store.load(req.body.rev, res.locals.book)!.project,
        req.body.patch,
      );
    } catch {
      res.status(400).json({ error: "Invalid project changes" });
      return;
    }
  }
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid project data" });
    return;
  }
  const label = ["Restore", "Import", "Snapshot"].includes(req.body.label)
    ? req.body.label
    : "Autosave";
  if (
    res.locals.user.role !== "owner" &&
    store
      .books()
      .some(
        (b) =>
          b.universe === store.universe(res.locals.book) &&
          acl.role(res.locals.user, b.id) !== "editor",
      )
  ) {
    const shared = (p: typeof parsed.data) =>
      p.entries
        .filter((e) => e.shared)
        .map(({ knowledge, progression, imageId, ...item }) => item);
    if (
      !isDeepStrictEqual(
        shared(store.load(undefined, res.locals.book)!.project),
        shared(parsed.data),
      )
    )
      return res.status(403).json({
        error:
          "Shared Codex changes need editing rights in every linked project.",
      });
  }
  const moved = hasInlineMedia(parsed.data);
  const rev = store.save(
    req.body.rev,
    parsed.data,
    label,
    res.locals.book,
    res.locals.user.name,
  );
  if (!rev) {
    res.status(409).json({ error: conflict });
    return;
  }
  for (const [client, sub] of subscriptions)
    if (
      store.universe(sub.book) === store.universe(res.locals.book) &&
      sub.check()
    )
      client.write("data: changed\n\n");
  res.json({
    rev,
    // The stored copy differs when imports, restores or older clients sent
    // embedded media: return it so the client continues from that version.
    ...(label === "Import" || label === "Restore" || moved
      ? { project: parsed.data }
      : {}),
  });
});
app.post(["/api/recall", "/api/passages"], async (req, res) => {
  const source = store.load(undefined, res.locals.book)!;
  if (source.rev !== req.body.rev)
    return res.status(409).json({ error: conflict });
  const corpus = passages(source.project, String(req.body.before || ""));
  if (req.body.across && res.locals.user.role === "owner")
    for (const other of store.books()) {
      if (other.id === res.locals.book) continue;
      const p = store.load(undefined, other.id)!.project;
      for (const x of passages(p))
        corpus.push({ ...x, book: other.id, label: p.title + " · " + x.label });
    }
  if (req.path === "/api/passages") return res.json(corpus);
  const ctl = controller(res);
  if (relay.local() && res.locals.user.role === "owner") {
    const result = await relay.run(
      { kind: "search", corpus, query: String(req.body.query || "") },
      ctl.signal,
    );
    if (result?.hits) return res.json(result);
  }
  res.json(await recall(corpus, String(req.body.query || ""), ctl.signal));
});
app.get("/api/godot-status", (_req, res) =>
  res.json({ bridge: false, configured: false }),
);
app.get("/api/providers", (_req, res) => {
  if (res.locals.user.role !== "owner") return res.json({ bridge: false });
  res.json({
    bridge: false,
    ...relay.diagnostics(),
    ...relay.providers(),
    serverVersion: pkg.version,
  });
});
// Editors estimate request sizes against the local context window.
app.use("/api/models", (_req, res, next) => {
  res.set(
    "X-Ollama-Context",
    String(Number(process.env.OLLAMA_CONTEXT) || 16384),
  );
  next();
});

app.get("/api/models", async (_req, res) => {
  const role = res.locals.user.role;
  const localProviders = local ? await local.providers(false) : undefined;
  const [ollamaModels, remote] = await Promise.all([
    models().catch((error) => {
      // A standalone installation can run without an inference service.
      logEvery("ollama-models", 300000, "info", "Ollama unavailable", {
        endpoint: safeUrl(ollamaUrl),
        error,
      });
      return [] as string[];
    }),
    endpoint.models(role),
  ]);
  res.json([
    ...new Set([
      ...(localProviders && role === "owner" ? localProviders.models : []),
      ...(relay.online() && role === "owner" ? relay.models() : []),
      ...ollamaModels,
      ...remote,
    ]),
  ]);
});
// Owner settings for an OpenAI-compatible endpoint. The key is write-only.
app.get("/api/ai-endpoint", (_req, res) =>
  res.locals.user.role === "owner"
    ? res.json(endpoint.describe())
    : res.sendStatus(403),
);
app.put("/api/ai-endpoint", (req, res) => {
  const { user, book } = res.locals;
  if (user.role !== "owner") return res.sendStatus(403);
  try {
    const result = endpoint.save(req.body || {});
    audit(
      db,
      book,
      user.name,
      "AI endpoint",
      result.baseUrl
        ? result.baseUrl +
            (result.editors ? " · editors allowed" : " · owner only")
        : "Disconnected",
    );
    log("info", "AI endpoint settings saved", {
      requestId: res.locals.requestId,
      endpoint: result.baseUrl || "none",
      editors: result.editors,
      allowlist: result.models.length,
    });
    res.json(result);
  } catch (e) {
    res
      .status(400)
      .json({ error: e instanceof Error ? e.message : "Check the settings." });
  }
});
app.post("/api/ai-endpoint/test", async (_req, res) => {
  if (res.locals.user.role !== "owner") return res.sendStatus(403);
  try {
    res.json({ models: (await endpoint.list(true)).map((m) => prefix + m) });
  } catch (error) {
    log("warn", "AI endpoint test failed", {
      requestId: res.locals.requestId,
      error,
    });
    res.status(502).json({
      error:
        error instanceof Error && /returned \d/.test(error.message)
          ? error.message
          : "Could not reach the AI endpoint. Check the address and that the service is running.",
    });
  }
});
app.post(["/api/chat", "/api/prompt"], async (req, res) => {
  const includeGames =
    gameTools(res.locals.user.name, res.locals.book) !== false;
  const validated = request.safeParse(req.body);
  if (!validated.success) {
    res.sendStatus(400);
    return;
  }
  const { rev, project } = store.load(undefined, res.locals.book)!;
  if (rev !== validated.data.rev) {
    res.status(409).json({ error: conflict });
    return;
  }
  if (!outline(project).some((r) => r.scene.id === validated.data.scene))
    return res
      .status(404)
      .json({ error: "Scene not found. Reload the project and retry." });
  const { model } = validated.data,
    owner = res.locals.user.role === "owner",
    viaRelay = owner && relay.models().includes(model),
    viaApi = endpoint.owns(model);
  if (
    viaApi &&
    req.path === "/api/chat" &&
    !endpoint.allowed(res.locals.user.role)
  )
    return res.status(403).json({
      error: "The workspace owner has not shared the API models with you.",
    });
  const ctl = controller(res);
  try {
    if (req.path === "/api/prompt") {
      const { messages, sources } = context(
        project,
        validated.data,
        includeGames,
      );
      res.json({
        sources,
        messages,
        prompt: formatPrompt(messages),
      });
      return;
    }
    const writer = output(res, !!validated.data.stream);
    if (owner && local?.supports(model)) {
      const { messages, sources } = context(
        project,
        validated.data,
        includeGames,
      );
      const started = Date.now();
      let content = "";
      try {
        content = await local.generate(
          model,
          formatPrompt(messages),
          ctl.signal,
          writer.delta,
        );
        return writer.finish({ content, sources });
      } catch {
        return writer.finish({
          error: "Subscription request failed. Check your local CLI sign-in.",
        });
      } finally {
        jobs.log(
          res.locals.book,
          model,
          Date.now() - started,
          content.length,
          !!content,
        );
      }
    }
    if (viaRelay) {
      const { messages, sources } = context(
        project,
        validated.data,
        includeGames,
      );
      return writer.finish(
        await relay.run(
          { kind: "chat", model: validated.data.model, messages, sources },
          ctl.signal,
          writer.delta,
        ),
      );
    }
    if (/^(ChatGPT|Claude) /.test(model))
      return writer.finish({
        error:
          "Subscription unavailable. Check owner access and the paired Desktop Bridge.",
      });
    if (viaApi) {
      const { messages, sources } = context(
        project,
        validated.data,
        includeGames,
      );
      return writer.finish(
        await endpoint.complete(
          endpoint.strip(model),
          messages,
          sources,
          ctl.signal,
          writer.delta,
        ),
      );
    }
    writer.finish(
      await answer(
        project,
        validated.data,
        includeGames,
        ctl.signal,
        writer.delta,
      ),
    );
  } catch (error) {
    // A closed browser tab or a shutdown aborts the request on purpose.
    if (!ctl.signal.aborted)
      log("error", "Assistant request failed", {
        requestId: res.locals.requestId,
        model,
        provider: viaRelay ? "bridge" : viaApi ? "api" : "ollama",
        error,
      });
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(502).json({
      error: viaRelay
        ? "The paired computer is unavailable or busy. Check Desktop Bridge and retry."
        : viaApi
          ? "The AI endpoint is unavailable. Check Connect AI and try again."
          : "Local AI unavailable. Check Ollama and try again.",
      requestId: res.locals.requestId,
    });
  }
});
const onError: express.ErrorRequestHandler = (err, req, res, _next) => {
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
app.use(onError);
const port = Number(process.env.PORT || 3000),
  host = process.env.HOST || "127.0.0.1";
process.on("uncaughtExceptionMonitor", (error, origin) =>
  log("error", "Uncaught exception", { origin, error }),
);
export const server = createServer(app);
server.once("error", (error: NodeJS.ErrnoException) => {
  if (local && error.code === "EADDRINUSE" && port) {
    server.listen(0, host);
    return;
  }
  log("error", "Server failed to start", { host, port, error });
  process.exit(1);
});
server.once("listening", () => {
  // Nothing is written to stdout before the server accepts connections.
  log("info", "Script Orchard ready on port " + port, {
    version: pkg.version,
    revision: process.env.WRITER_REVISION || "development",
    node: process.version,
    host,
    port,
    dataDir: dir,
    backups:
      backupSchedule === "off"
        ? { schedule: "off", dir: backupDir }
        : {
            schedule: backupSchedule === "hourly" ? "hourly" : "daily",
            dir: backupDir,
            keep: backupKeep,
          },
    secureSession: opts.secure,
    proxy: process.env.TRUST_PROXY || "none",
    desktopCompute: process.env.DESKTOP_COMPUTE === "1",
    bridgeOnly: !!bridgeToken,
    ollama: safeUrl(ollamaUrl),
    aiEndpoint: endpoint.summary() || "none",
    logLevel: process.env.LOG_LEVEL || "info",
  });
  if (backupSchedule !== "off")
    backups = schedule(
      db,
      backupDir,
      backupKeep,
      backupSchedule === "hourly",
      local?.backupStatus,
    );
  if (local) {
    const address = server.address();
    if (address && typeof address !== "string")
      process.send?.({
        port: address.port,
        factor: !!auth.row("owner"),
        books: store.books().map((b) => b.id),
        untouched: store
          .books()
          .every((b) => projectSummary(store, b.id).untouched),
      });
  }
});
server.listen(port, host);
const lifecycle = graceful(server, {
  stop: async () => {
    stopping = true;
    for (const client of subscriptions.keys()) client.end();
    subscriptions.clear();
    for (const ctl of inflight) ctl.abort();
    await Promise.all([jobs.close(), backups?.stop()]);
  },
  close: () => {
    // Fold the write-ahead log into the database before closing it.
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    local?.queue.close();
    closeIndex();
    store.close();
  },
});
if (local) {
  if (process.connected)
    process.once("disconnect", () => void lifecycle.shutdown("disconnect"));
  else void lifecycle.shutdown("disconnect");
}
