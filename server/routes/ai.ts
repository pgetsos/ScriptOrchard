// Models, the assistant, the job queue and the owner's AI connection.
import type { DatabaseSync } from "node:sqlite";
import express, { type Express } from "express";
import pkg from "../../package.json" with { type: "json" };
import { outline } from "../../shared/model.ts";
import { can } from "../access.ts";
import { answer, completeLocal, context, models, request } from "../ai.ts";
import type { DesktopService, Services } from "../app.ts";
import { needsBody } from "../body.ts";
import { createQueue } from "../jobs.ts";
import { log, logEvery, safeUrl } from "../log.ts";
import { output } from "../memory.ts";
import { audit } from "../migrate.ts";
import { prefix, type openai } from "../openai.ts";
import type { desktop } from "../relay.ts";
import { conflict } from "./project.ts";
import { answer as explained, refusal } from "../../shared/message.ts";

type Message = { role: string; content: string };
const formatPrompt = (messages: Message[]) =>
  messages.map((m) => m.role.toUpperCase() + "\n" + m.content).join("\n\n");

/** The queue sends each job to whoever offers its model. */
export function jobQueue({
  queue,
  endpoint,
  local,
  relay,
}: {
  queue: DatabaseSync;
  endpoint: ReturnType<typeof openai>;
  relay: ReturnType<typeof desktop>;
  local?: DesktopService;
}) {
  return createQueue(queue, async (model, messages, signal) => {
    if (local?.supports(model))
      return local.generate(model, formatPrompt(messages), signal);
    const r = relay.models().includes(model)
      ? await relay.run({ kind: "chat", model, messages, sources: [] }, signal)
      : endpoint.owns(model)
        ? await endpoint.complete(endpoint.strip(model), messages, [], signal)
        : (await models()).includes(model)
          ? await completeLocal(model, messages, [], signal)
          : refusal("{model} is no longer available. Choose another model.", {
              model,
            });
    if (!r?.content)
      throw Object.assign(Error(r?.error || "The model returned no text."), {
        expose: !!r?.error,
      });
    return r.content;
  });
}

export function aiRoutes(app: Express, tools: Services) {
  const { ai, db, endpoint, jobs, local, preferences, relay, store } = tools;
  const json = express.json({ limit: "32mb" });
  const ollamaUrl = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
  app.all("/api/jobs", json, (req, res) => {
    const { book, user } = res.locals;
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
          preferences.gameTools(user.name, book) !== false,
        ),
      );
    } catch {
      res.status(422).json({ error: "Invalid job." });
    }
  });
  app.get("/api/godot-status", (_req, res) =>
    res.json({ bridge: false, configured: false }),
  );
  app.get("/api/providers", (_req, res) => {
    if (!can(res.locals.user.role, "manage"))
      return res.json({ bridge: false });
    res.json({
      bridge: false,
      ...relay.diagnostics(),
      ...relay.providers(),
      serverVersion: pkg.version,
    });
  });
  app.get("/api/models", async (_req, res) => {
    // Editors estimate request sizes against the local context window.
    res.set(
      "X-Ollama-Context",
      String(Number(process.env.OLLAMA_CONTEXT) || 16384),
    );
    const { role } = res.locals.user,
      owner = can(role, "manage");
    if (!ai.allowed(role)) return res.json([]);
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
        ...(localProviders && owner ? localProviders.models : []),
        ...(relay.online() && owner ? relay.models() : []),
        ...ollamaModels,
        ...remote,
      ]),
    ]);
  });
  // Who may use the models. Everyone sees their own count, the owner all.
  app.get("/api/ai-access", (_req, res) => {
    const { user } = res.locals;
    const { roles, daily } = ai.rules();
    res.json(
      can(user.role, "manage")
        ? { roles, daily, usage: ai.usage() }
        : { allowed: ai.allowed(user.role), daily, used: ai.used(user.name) },
    );
  });
  app.put("/api/ai-access", json, needsBody, (req, res) => {
    try {
      const { roles, daily } = ai.save(req.body);
      audit(
        db,
        "*",
        res.locals.user.name,
        "AI access",
        (roles.editor ? "Editors allowed" : "Owner only") +
          (daily ? " · " + daily + " requests a day" : ""),
      );
      res.json({ roles, daily, usage: ai.usage() });
    } catch (e) {
      res.status(400).json(explained(e));
    }
  });
  // Owner settings for an OpenAI-compatible endpoint. The key is write-only.
  app.get("/api/ai-endpoint", (_req, res) => res.json(endpoint.describe()));
  app.put("/api/ai-endpoint", json, needsBody, (req, res) => {
    const { user, book } = res.locals;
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
        .json(explained(e instanceof Error ? e : Error("Check the settings.")));
    }
  });
  app.post("/api/ai-endpoint/test", async (_req, res) => {
    try {
      res.json({ models: (await endpoint.list(true)).map((m) => prefix + m) });
    } catch (error) {
      log("warn", "AI endpoint test failed", {
        requestId: res.locals.requestId,
        error,
      });
      res
        .status(502)
        .json(
          explained(
            error instanceof Error && /returned \d/.test(error.message)
              ? error
              : Error(
                  "Could not reach the AI endpoint. Check the address and that the service is running.",
                ),
          ),
        );
    }
  });
  app.post(["/api/chat", "/api/prompt"], json, async (req, res) => {
    const { book, user } = res.locals;
    const includeGames = preferences.gameTools(user.name, book) !== false;
    const validated = request.safeParse(req.body);
    if (!validated.success) {
      res.sendStatus(400);
      return;
    }
    const { rev, project } = store.load(undefined, book)!;
    if (rev !== validated.data.rev) {
      res.status(409).json({ error: conflict });
      return;
    }
    if (!outline(project).some((r) => r.scene.id === validated.data.scene))
      return res
        .status(404)
        .json({ error: "Scene not found. Reload the project and retry." });
    const { model } = validated.data,
      owner = can(user.role, "manage"),
      viaRelay = owner && relay.models().includes(model),
      viaApi = endpoint.owns(model);
    if (viaApi && req.path === "/api/chat" && !endpoint.allowed(user.role))
      return res.status(403).json({
        error: "The workspace owner has not shared the API models with you.",
      });
    if (req.path === "/api/chat") {
      const refused = ai.take(user);
      if (refused)
        return res.status(refused.status).json({ error: refused.error });
    }
    const ctl = tools.controller(res);
    const prepare = () => context(project, validated.data, includeGames);
    try {
      if (req.path === "/api/prompt") {
        const { messages, sources } = prepare();
        res.json({ sources, messages, prompt: formatPrompt(messages) });
        return;
      }
      const writer = output(res, !!validated.data.stream);
      if (owner && local?.supports(model)) {
        const { messages, sources } = prepare();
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
            book,
            model,
            Date.now() - started,
            content.length,
            !!content,
          );
        }
      }
      if (viaRelay) {
        const { messages, sources } = prepare();
        return writer.finish(
          await relay.run(
            { kind: "chat", model, messages, sources },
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
        const { messages, sources } = prepare();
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
}
