import pkg from "../package.json" with { type: "json" };
import { factors } from "./factors.ts";
import { audit } from "./migrate.ts";
import { services } from "./services.ts";
import { createQueue } from "./jobs.ts";
import { completeLocal } from "./ai.ts";
import { permissions } from "./access.ts";
import { isDeepStrictEqual } from "node:util";
import { desktop } from "./relay.ts";
import { useIndex, passages, recall, output } from "./memory.ts";
import { pdf, epub } from "./publish.ts";
import { accounts, schedule, type Identity } from "./accounts.ts";
import { createHmac } from "node:crypto";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { openStore } from "./storage.ts";
import { schema } from "./schema.ts";
import { importArchive } from "./import.ts";
import { answer, context, models, request, manuscript } from "./ai.ts";

import { word, fromWord } from "./word.ts";
const dir = process.env.DATA_DIR || "data";
const pass = process.env.WRITER_PASSWORD;
if (!pass || pass.length < 16)
  throw Error("Set WRITER_PASSWORD to at least 16 characters");
mkdirSync(dir, { recursive: true });
const store = openStore(dir + "/writer.sqlite", process.env.SEED_PATH);
const app = express();
app.enable("case sensitive routing");
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.set({
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(),geolocation=(),payment=(),usb=()",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "no-store",
  });
  next();
});
app.get("/health", (_req, res) => {
  res
    .set("X-Writer-Version", pkg.version)
    .set("X-Writer-Revision", process.env.WRITER_REVISION || "development")
    .send("OK");
});
app.use(express.static("dist"));
const digest = (s: string) => createHash("sha256").update(s).digest();
const { db } = store,
  users = accounts(db);
db.exec(
  "CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, name TEXT, role TEXT, expiry INTEGER)",
);
const fingerprint = (token: string) =>
  createHmac("sha256", pass!).update(token).digest("hex");
if (process.env.BACKUP_DIR) schedule(db, process.env.BACKUP_DIR);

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
    if (!user) {
      res.sendStatus(401);
      return;
    }
    if (
      auth.row(name) &&
      !auth.verify(name, String(req.body.code || "").trim())
    )
      return res
        .status(403)
        .json({ error: "Use a fresh authenticator or recovery code." });
    audit(db, "*", name, "Sign in", user.role);
    db.prepare("DELETE FROM sessions WHERE expiry<=?").run(Date.now());
    const token = randomBytes(32).toString("hex");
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
    ? timingSafeEqual(digest(password), digest(pass))
    : !!(await users.verify(name, password)),
);
const acl = permissions(db);
function accountList() {
  return users.list().map((u) => ({
    name: u.name,
    role: u.role,
    projects: store.books().map((b) => ({
      id: b.id,
      title: store.load(undefined, b.id)!.project.title,
      role: acl.role({ name: String(u.name), role: String(u.role) }, b.id),
    })),
  }));
}
app.get("/api/accounts", (_req, res) => res.json(accountList()));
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
  if (!store.universe(book)) {
    res.status(404).json({ error: "Project unavailable" });
    return;
  }
  const u = res.locals.user,
    role = acl.role(u, book);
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
app.get("/api/projects", (_req, res) =>
  res.json(
    store
      .books()
      .filter((b) => acl.role(res.locals.user, b.id) !== "none")
      .map((b) => ({
        ...b,
        title: store.load(undefined, b.id)!.project.title,
      })),
  ),
);
const subscriptions = new Map<
  express.Response,
  { book: string; check: () => boolean }
>();
services(
  app,
  store,
  process.env.BACKUP_DIR || dir + "/backups",
  (pw) => timingSafeEqual(digest(pw), digest(pass)),
  (book, event, data) => {
    for (const [client, sub] of subscriptions)
      if (sub.book === book && sub.check())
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
    .send(print ? await pdf(p) : epub(p));
});
app.get("/api/word", async (_req, res) => {
  res
    .attachment("Manuscript.docx")
    .send(await word(store.load(undefined, res.locals.book)!.project));
});
app.get(["/api/project", "/api/workspace"], (_req, res) =>
  res.json({
    ...store.load(undefined, res.locals.book),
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
    .json(store.load(undefined, res.locals.book)!.project),
);
app.post(
  "/api/preview",
  express.raw({ type: "application/octet-stream", limit: "32mb" }),
  async (req, res) => {
    try {
      const project =
        req.body[0] === 80
          ? req.get("X-Word") === "1"
            ? await fromWord(req.body)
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
const jobs = createQueue(db, async (model, messages, signal) => {
  const r = relay.models().includes(model)
    ? await relay.run({ kind: "chat", model, messages, sources: [] }, signal)
    : (await models()).includes(model)
      ? await completeLocal(model, messages, [], signal)
      : null;
  if (!r?.content) throw Error();
  return r.content;
});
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
      ),
    );
  } catch {
    res.status(422).json({ error: "Invalid job." });
  }
});
app.post("/api/projects", (req, res) => {
  const title = String(req.body.title || "")
    .trim()
    .slice(0, 150);
  if (!title) return res.status(400).json({ error: "Enter a title" });
  res.json({
    id: store.create(
      title,
      req.body.share ? res.locals.book : undefined,
      req.body.branch ? res.locals.book : undefined,
    ),
  });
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
  const parsed = schema.safeParse(req.body?.project);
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
    ...(label === "Import" || label === "Restore"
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
  const ctl = new AbortController();
  res.on("close", () => ctl.abort());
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
  res.json({ bridge: false, ...relay.diagnostics(), ...relay.providers(), serverVersion: pkg.version });
});
app.get("/api/models", async (_req, res) => {
  try {
    if (relay.online() && res.locals.user.role === "owner")
      return res.json([
        ...new Set([...relay.models(), ...(await models().catch(() => []))]),
      ]);
    res.json(await models());
  } catch {
    // A standalone installation can run without an inference service.
    res.json([]);
  }
});
app.post(["/api/chat", "/api/prompt"], async (req, res) => {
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
  const ctl = new AbortController();
  res.on("close", () => ctl.abort());
  try {
    if (req.path === "/api/prompt") {
      const { messages, sources } = context(project, validated.data);
      res.json({
        sources,
        messages,
        prompt: messages
          .map((m) => m.role.toUpperCase() + "\n" + m.content)
          .join("\n\n"),
      });
      return;
    }
    const writer = output(res, !!validated.data.stream);
    if (
      res.locals.user.role === "owner" &&
      relay.models().includes(validated.data.model)
    ) {
      const { messages, sources } = context(project, validated.data);
      return writer.finish(
        await relay.run(
          { kind: "chat", model: validated.data.model, messages, sources },
          ctl.signal,
          writer.delta,
        ),
      );
    }
    if (/^(ChatGPT|Claude) /.test(validated.data.model))
      return writer.finish({
        error:
          "Subscription unavailable. Check owner access and the paired Desktop Bridge.",
      });
    writer.finish(
      await answer(project, validated.data, ctl.signal, writer.delta),
    );
  } catch {
    if (res.headersSent) {
      res.end();
      return;
    }
    res
      .status(502)
      .json({ error: "Local AI unavailable. Check Ollama and try again." });
  }
});
const onError: express.ErrorRequestHandler = (err, _req, res, _next) => {
  res.status(err.status === 413 ? 413 : 500).json({
    error:
      err.status === 413
        ? "File too large"
        : "Request failed. Check your data and server storage.",
  });
};
app.use(onError);
const port = Number(process.env.PORT || 3000);
app.listen(port, process.env.HOST || "127.0.0.1", () =>
  console.log("Script Orchard ready on port " + port),
);
