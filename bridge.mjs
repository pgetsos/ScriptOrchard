import pkg from "./package.json" with { type: "json" };
import { createQueue, queueTables } from "./server/jobs.ts";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { connectDesktop } from "./desktop.mjs";
import { godotDirectory, syncGame, exchangeStoryboard } from "./sync-game.mjs";
import { recall, output } from "./server/memory.ts";
import express from "express";
import { providers, generate, options } from "./providers.mjs";
import { models, completeLocal } from "./server/ai.ts";
import { createAllowance, dailyLimit } from "./packaging/allowance.mjs";
import {
  mediaLimit,
  passOn,
  readBody,
  readJson,
  safeHeaders,
} from "./packaging/answers.mjs";
const app = express(),
  port = Number(process.env.BRIDGE_PORT || 3019);
const sessionName = process.env.WRITER_APP_ID
  ? "nw_session_" + process.env.WRITER_APP_ID
  : "nw_session";
const base =
  process.env.WRITER_APP_URL ||
  "http://127.0.0.1:" + Number(process.env.WRITER_PORT || 3018);
const desktopToken = process.env.ORCHARD_WINDOW_TOKEN;
const localHost = () => "127.0.0.1:" + (port || listener.address().port);
const queueFolder = process.env.DATA_DIR || "private";
mkdirSync(queueFolder, { recursive: true });
export const allowance = createAllowance({
  file: join(queueFolder, "allowance.json"),
  limit: dailyLimit(process.env.BRIDGE_DAILY_PROMPTS),
  changed: (info) => process.send?.({ type: "allowance", info }),
});
const ask = (...request) => {
  allowance.take();
  return generate(...request);
};
const relayBusy = process.env.SCRIPT_ORCHARD_SSH_HOST
  ? connectDesktop(base, ask)
  : undefined;
const queue = new DatabaseSync(join(queueFolder, "assistant.sqlite"));
queue.exec(queueTables);
const worker = createQueue(queue, async (model, messages, signal) => {
  if (options.includes(model))
    return ask(
      model,
      messages.map((m) => m.role.toUpperCase() + "\n" + m.content).join("\n\n"),
      signal,
    );
  if (/^API · /.test(model))
    throw Object.assign(
      Error("Queue API models from the server website, not the bridge."),
      { expose: true },
    );
  if (!(await models()).includes(model)) throw Error();
  const r = await completeLocal(model, messages, [], signal);
  if (!r.content) throw Error();
  return r.content;
});
export function canRestart() {
  return !worker.busy && !relayBusy?.() && activeRequests === 0;
}
let activeRequests = 0;
app.use((req, res, next) => {
  if (
    req.path.startsWith("/api/") &&
    (req.method !== "GET" || req.path === "/api/jobs")
  ) {
    activeRequests++;
    res.once("close", () => {
      activeRequests--;
    });
  }
  next();
});
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(),geolocation=(),payment=(),usb=()",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (
    (desktopToken && req.get("X-Orchard-Window") !== desktopToken) ||
    req.get("host") !== localHost() ||
    (req.get("origin") && req.get("origin") !== "http://" + localHost()) ||
    req.get("sec-fetch-site") === "cross-site" ||
    (req.method !== "GET" && req.get("X-Writer") !== "1")
  )
    return res.sendStatus(403);
  next();
});
app.use(express.static(fileURLToPath(new URL("./dist", import.meta.url))));
// The version tells a second copy that this port belongs to a bridge.
app.get("/health", (_req, res) =>
  res.set("X-Orchard-Bridge", pkg.version).send("OK"),
);
app.use(
  "/api",
  express.raw({ type: () => true, limit: "64mb" }),
  async (req, res) => {
    const ctl = new AbortController();
    res.on("close", () => ctl.abort());
    const headers = Object.fromEntries(
      ["x-writer", "x-project", "x-word", "content-type"]
        .filter((k) => req.get(k))
        .map((k) => [k, req.get(k)]),
    );
    const session = req
      .get("cookie")
      ?.split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith(sessionName + "="))
      ?.slice(sessionName.length + 1);
    if (session && /^[a-f0-9]{64}$/.test(session))
      headers.cookie = "nw_session=" + session;
    if (process.env.WRITER_APP_TOKEN)
      headers.authorization = "Bearer " + process.env.WRITER_APP_TOKEN;
    const upstream = (path, method = "GET", body) =>
      fetch(base + "/api" + path, {
        method,
        headers,
        body,
        redirect: "error",
        signal: ctl.signal,
      });
    const forward = (r) => {
      const cookie = r.headers.get("set-cookie");
      if (cookie?.startsWith("nw_session="))
        res.set(
          "set-cookie",
          cookie.replace(/^nw_session=/, sessionName + "="),
        );
      res.set(
        safeHeaders(
          r.headers.get("content-type"),
          r.headers.get("content-disposition"),
        ),
      );
      res.status(r.status);
      passOn(r, res);
    };
    try {
      if (req.path === "/pair-subscriptions") {
        if (
          req.method !== "POST" ||
          !relayBusy ||
          req.get("origin") !== "http://" + localHost()
        )
          return res.sendStatus(403);
        const auth = await upstream("/workspace");
        if (!auth.ok || (await readJson(auth)).user?.role !== "owner")
          return res.sendStatus(403);
        try {
          await relayBusy.pair();
          return res.json(relayBusy.info());
        } catch (error) {
          return res.status(409).json({ error: error.message });
        }
      }
      if (req.path === "/bridge-pause") {
        if (
          req.method !== "POST" ||
          req.get("origin") !== "http://" + localHost()
        )
          return res.sendStatus(403);
        const auth = await upstream("/workspace");
        if (!auth.ok || (await readJson(auth)).user?.role !== "owner")
          return res.sendStatus(403);
        const { paused } = JSON.parse(req.body.toString());
        return res.json(allowance.pause(paused));
      }
      if (req.path === "/jobs") {
        if (req.get("X-Writer") !== "1") return res.sendStatus(403);
        const r = await upstream("/workspace");
        if (!r.ok) return forward(r);
        const w = await readJson(r);
        if (w?.user?.role !== "owner") return res.sendStatus(403);
        const data =
          req.method === "POST" ? JSON.parse(req.body.toString()) : {};
        if (data.rev && data.rev !== w.rev)
          return res
            .status(409)
            .json({ error: "Manuscript changed. Refresh and retry." });
        try {
          return res.json(
            worker.perform(
              req.get("X-Project") || "main",
              data,
              w.project,
              w.gameTools !== false,
            ),
          );
        } catch {
          return res
            .status(422)
            .json({ error: "Invalid job. Check scene and model." });
        }
      }
      if (req.path === "/godot-status" && req.method === "GET") {
        if (req.get("X-Writer") !== "1") return res.sendStatus(403);
        const r = await upstream("/workspace");
        if (!r.ok) return forward(r);
        if ((await readJson(r))?.user?.role !== "owner")
          return res.sendStatus(403);
        return res.json({
          bridge: true,
          configured: await godotDirectory().then(
            () => true,
            () => false,
          ),
        });
      }
      if (req.path === "/storyboard" && req.method === "POST") {
        if (req.get("origin") !== "http://" + localHost())
          return res.sendStatus(403);
        const r = await upstream("/workspace");
        if (!r.ok) return forward(r);
        const w = await readJson(r);
        if (w.user?.role !== "owner") return res.sendStatus(403);
        try {
          const data = JSON.parse(req.body.toString());
          if (data.action !== "read" && data.action !== "write")
            return res.sendStatus(400);
          if (data.action === "write" && w.rev !== data.rev)
            return res
              .status(409)
              .json({ error: "Project changed. Save and review again." });
          const result = await exchangeStoryboard(
            data.action === "read" ? null : data,
          );
          if (result.conflict)
            return res.status(409).json({
              error:
                "Storyboard changed. Load from Godot and review before writing.",
            });
          return res.json(result);
        } catch (e) {
          return res.status(400).json({
            error:
              e?.code === "GAME_INVALID"
                ? e.message
                : "Check the configured project and storyboard. Use valid JSON up to 32 MiB and retry when idle.",
          });
        }
      }
      if (req.path === "/sync-game" && req.method === "POST") {
        if (req.get("origin") !== "http://" + localHost())
          return res.sendStatus(403);
        const r = await upstream("/workspace");
        if (!r.ok) return forward(r);
        const w = await readJson(r);
        if (w?.user?.role !== "owner") return res.sendStatus(403);
        if (
          w.rev !== JSON.parse(req.body.toString()).rev ||
          !w.project.game?.lines.length
        )
          return res
            .status(409)
            .json({ error: "Save at least one dialogue and retry." });
        try {
          // Recordings are stored as project media on the server.
          const read = async (value) => {
            const id = /^media:([A-Za-z0-9-]{8,64})$/.exec(value)?.[1];
            if (!id) throw Error("Missing media");
            const m = await upstream("/media/" + id);
            if (!m.ok) throw Error("Missing media");
            return {
              bytes: new Uint8Array(await readBody(m, mediaLimit)),
              mime: m.headers.get("content-type") || "",
            };
          };
          return res.json(await syncGame(w.project, w.rev, read));
        } catch (e) {
          return res.status(400).json({
            error:
              e?.code === "GAME_INVALID"
                ? e.message
                : "Check the Godot directory and write permissions.",
          });
        }
      }
      if (req.path === "/models" || req.path === "/providers") {
        if (req.get("X-Writer") !== "1") return res.sendStatus(403);
        const auth = await upstream("/workspace");
        if (!auth.ok) return forward(auth);
        const account = (await readJson(auth))?.user;
        if (!account) return res.sendStatus(401);
        if (account.role !== "owner") return forward(await upstream(req.url));
        const [local, status, server] = await Promise.all([
          models().catch(() => []),
          providers(req.path === "/providers"),
          // OpenAI-compatible models run on the server, not this computer.
          req.path === "/models"
            ? upstream("/models")
                .then((r) => (r.ok ? readJson(r) : []))
                .catch(() => [])
            : [],
        ]);
        return res.json(
          req.path === "/models"
            ? [
                ...local,
                ...status.models,
                ...[server].flat().filter((m) => /^API · /.test(m)),
              ]
            : {
                ...status,
                local,
                address: base,
                pairing: relayBusy?.info(),
                allowance: allowance.info(),
                version: pkg.version,
                // A server on another computer tells only its owner.
                serverVersion:
                  process.env.WRITER_SERVER_VERSION ||
                  (
                    await upstream("/providers")
                      .then(readJson)
                      .catch(() => undefined)
                  )?.serverVersion ||
                  "",
              },
        );
      }
      if (req.path === "/recall" && req.method === "POST") {
        const r = await upstream("/passages", "POST", req.body);
        if (!r.ok) return forward(r);
        return res.json(
          await recall(
            await readJson(r),
            String(JSON.parse(req.body.toString()).query || ""),
            ctl.signal,
          ),
        );
      }
      if (req.path === "/chat" && req.method === "POST") {
        if (req.get("origin") !== "http://" + localHost())
          return res.sendStatus(403);
        const auth = await upstream("/workspace");
        if (!auth.ok) return forward(auth);
        if (
          (await readJson(auth))?.user?.role !== "owner" ||
          /^API · /.test(JSON.parse(req.body.toString()).model)
        )
          return forward(await upstream("/chat", "POST", req.body));
        const r = await upstream("/prompt", "POST", req.body);
        if (!r.ok) return forward(r);
        const { prompt, messages, sources } = await readJson(r);
        const { model, stream } = JSON.parse(req.body.toString());
        const writer = output(res, !!stream);
        const finish = writer.finish,
          started = Date.now();
        writer.finish = (data) => {
          worker.log(
            req.get("X-Project") || "main",
            model,
            Date.now() - started,
            data.content?.length || 0,
            !!data.content,
          );
          finish(data);
        };
        if (options.includes(model)) {
          try {
            return writer.finish({
              content: await ask(model, prompt, ctl.signal, writer.delta),
              sources,
            });
          } catch (e) {
            if (res.headersSent)
              return writer.finish({
                error: "Subscription stream interrupted.",
              });
            return res.status(e.code === "ALLOWANCE" ? 429 : 502).json({
              error: e.expose
                ? e.message
                : "Subscription request failed or timed out.",
            });
          }
        }
        if (!(await models()).includes(model))
          return res.status(400).json({ error: "Select a local model." });
        const result = await completeLocal(
          model,
          messages,
          sources,
          ctl.signal,
          writer.delta,
        );
        return writer.finish(result);
      }
      return forward(
        await upstream(
          req.url,
          req.method,
          req.method === "GET" ? undefined : req.body,
        ),
      );
    } catch {
      if (res.headersSent) {
        res.end();
        return;
      }
      res
        .status(502)
        .json({ error: "Check the writer connection and desktop services." });
    }
  },
);
export const listener = createServer(app).listen(port, "127.0.0.1");
listener.once("listening", () =>
  console.log("Script Orchard Desktop Bridge ready at http://" + localHost()),
);
// Started with "npm run bridge". The launcher reports this in its own way.
if (import.meta.main)
  listener.once("error", (error) => {
    process.stderr.write(
      (error.code === "EADDRINUSE"
        ? "Port " +
          port +
          " is already in use. Close the other bridge or set BRIDGE_PORT."
        : error.message) + "\n",
      () => process.exit(1),
    );
  });
export async function closeBridge() {
  listener.close();
  listener.closeAllConnections();
  await worker.close();
  queue.close();
}
