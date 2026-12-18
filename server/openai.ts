import type { DatabaseSync } from "node:sqlite";
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { log, logEvery } from "./log.ts";
// Model names from the endpoint get this prefix, which no Ollama name can use.
export const prefix = "API · ";
type Message = { role: string; content: string };
type Stored = {
  baseUrl?: string;
  key?: string;
  models?: string[];
  editors?: boolean;
};
export type Reply = {
  content?: string;
  error?: string;
  sources?: string[];
  truncated?: boolean;
};
// Accepts a base such as http://127.0.0.1:1234/v1. A bare origin gets /v1.
export function normalizeBase(value: string) {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw Error("Enter a full http or https address.");
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password)
    throw Error("Use an http or https address without a user name.");
  if (url.search || url.hash)
    throw Error("Remove the query or fragment from the address.");
  return url.origin + (url.pathname.replace(/\/+$/, "") || "/v1");
}
export function modelList(value: unknown) {
  return [
    ...new Set(
      (Array.isArray(value) ? value : String(value ?? "").split(/[,\n]/))
        .map((x) => String(x).trim())
        .filter((x) => x && x.length <= 200),
    ),
  ].slice(0, 100);
}
// Extracts a short reason from an error response without echoing large bodies.
async function reason(r: Response) {
  const text = (await r.text().catch(() => "")).slice(0, 4000);
  let detail = text;
  try {
    const data = JSON.parse(text);
    const error = data?.error ?? data;
    detail =
      typeof error === "string"
        ? error
        : String(error?.message ?? data?.message ?? data?.detail ?? "");
  } catch {
    detail = text.replace(/<[^>]*>/g, " ");
  }
  return detail.replace(/\s+/g, " ").trim().slice(0, 240);
}
const upstream = (status: number, detail: string) =>
  "The AI endpoint returned " +
  status +
  (detail ? ": " + detail.replace(/\.$/, "") : "") +
  "." +
  (status === 401 || status === 403 ? " Check the API key." : "");
// An OpenAI-compatible chat endpoint, such as LM Studio, llama.cpp, vLLM,
// OpenRouter or a hosted API. Environment settings take precedence over the
// owner's saved settings. The API key never leaves the server.
export function openai(
  db: DatabaseSync,
  secret: string,
  env: Record<string, string | undefined> = process.env,
) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  );
  const fromEnv = env.OPENAI_BASE_URL ? normalizeBase(env.OPENAI_BASE_URL) : "";
  const maxTokens = Number(env.OPENAI_MAX_TOKENS) || 0;
  const timeout = Number(env.OPENAI_TIMEOUT_MS) || 600000;
  // Saved keys are encrypted with a key derived from WRITER_PASSWORD, so a
  // copied database or backup does not expose them.
  const cipherKey = Buffer.from(
    hkdfSync("sha256", secret, "script-orchard", "openai-api-key", 32),
  );
  function seal(text: string) {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", cipherKey, iv);
    const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
  }
  function unseal(value: string) {
    try {
      const data = Buffer.from(value, "base64"),
        decipher = createDecipheriv(
          "aes-256-gcm",
          cipherKey,
          data.subarray(0, 12),
        );
      decipher.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([
        decipher.update(data.subarray(28)),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      return "";
    }
  }
  function stored(): Stored {
    const row = db
      .prepare("SELECT value FROM settings WHERE key='openai'")
      .get();
    try {
      return row ? JSON.parse(String(row.value)) : {};
    } catch {
      return {};
    }
  }
  function config() {
    const s = stored();
    if (fromEnv)
      return {
        source: "environment" as const,
        baseUrl: fromEnv,
        key: env.OPENAI_API_KEY?.trim() || "",
        unreadable: false,
        models: modelList(env.OPENAI_MODELS),
        editors: !!s.editors,
      };
    const key = s.key ? unseal(s.key) : "";
    return {
      source: s.baseUrl ? ("settings" as const) : ("none" as const),
      baseUrl: s.baseUrl || "",
      key,
      unreadable: !!s.key && !key,
      models: s.models || [],
      editors: !!s.editors,
    };
  }
  let cache: { base: string; at: number; names: string[] } | undefined;
  const headers = (key: string): Record<string, string> =>
    key ? { Authorization: "Bearer " + key } : {};
  // Lists raw model ids, limited to the allowlist when one is configured.
  async function list(fresh = false) {
    const c = config();
    if (!c.baseUrl) return [];
    if (!fresh && cache?.base === c.baseUrl && Date.now() - cache.at < 30000)
      return cache.names;
    const r = await fetch(c.baseUrl + "/models", {
      headers: headers(c.key),
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    let names: string[];
    if (!r.ok) {
      const detail = await reason(r);
      // Some hosted APIs have no model list. Use the allowlist there.
      if (c.models.length && (r.status === 404 || r.status === 405))
        names = c.models;
      else throw Error(upstream(r.status, detail));
    } else {
      const data = (await r.json().catch(() => null)) as any;
      const ids = (
        Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : []
      )
        .map((m: any) => (typeof m === "string" ? m : m?.id))
        .filter((m: unknown): m is string => typeof m === "string" && !!m)
        .filter((m: string) => m.length <= 200);
      names = c.models.length
        ? c.models.filter((m) => ids.includes(m))
        : ids
            .filter(
              (m: string) =>
                !/embed|whisper|tts|dall-e|moderation|rerank/i.test(m),
            )
            .slice(0, 300);
    }
    cache = { base: c.baseUrl, at: Date.now(), names };
    return names;
  }
  // Owners always qualify. Editors need the owner's consent. Viewers never.
  function allowed(role: string) {
    const c = config();
    if (!c.baseUrl) return false;
    return role === "owner" || (role === "editor" && c.editors);
  }
  async function models(role: string) {
    if (!allowed(role)) return [];
    try {
      return (await list()).map((m) => prefix + m);
    } catch (error) {
      logEvery(
        "openai-models",
        300000,
        "warn",
        "AI endpoint model list failed",
        {
          endpoint: config().baseUrl,
          error,
        },
      );
      return [];
    }
  }
  // With an allowlist, only listed models may be requested.
  const permitted = (model: string) => {
    const c = config();
    return !!c.baseUrl && (!c.models.length || c.models.includes(model));
  };
  async function complete(
    model: string,
    messages: Message[],
    sources: string[],
    signal: AbortSignal,
    delta?: (token: string) => void,
  ): Promise<Reply> {
    const c = config();
    if (!c.baseUrl)
      return { error: "Connect an OpenAI-compatible endpoint in Connect AI." };
    if (c.unreadable)
      return { error: "Enter the API key again in Connect AI." };
    if (!permitted(model))
      return { error: "This model is not on the allowed list." };
    let r: Response;
    try {
      r = await fetch(c.baseUrl + "/chat/completions", {
        method: "POST",
        redirect: "error",
        headers: {
          ...headers(c.key),
          "Content-Type": "application/json",
          Accept: "text/event-stream, application/json",
        },
        body: JSON.stringify({
          model,
          messages,
          stream: true,
          ...(maxTokens > 0 ? { max_tokens: maxTokens } : {}),
        }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      });
    } catch (error) {
      if (signal.aborted) throw error;
      log("warn", "AI endpoint unreachable", {
        endpoint: c.baseUrl,
        model,
        error,
      });
      return {
        error:
          error instanceof Error && error.name === "TimeoutError"
            ? "The AI endpoint did not answer in time."
            : "Could not reach the AI endpoint at " +
              new URL(c.baseUrl).host +
              ". Check the address and that the service is running.",
      };
    }
    if (!r.ok) {
      const detail = await reason(r);
      log("warn", "AI endpoint rejected a request", {
        endpoint: c.baseUrl,
        model,
        status: r.status,
        detail,
      });
      return { error: upstream(r.status, detail) };
    }
    if (!/text\/event-stream/i.test(r.headers.get("content-type") || "")) {
      // Some servers ignore stream:true and answer with one JSON object.
      const data = (await r.json().catch(() => null)) as any;
      const choice = data?.choices?.[0];
      const content = choice?.message?.content;
      if (typeof content !== "string" || !content.trim())
        return { error: "The model returned an empty reply." };
      delta?.(content);
      return {
        content,
        sources,
        truncated: choice?.finish_reason === "length",
      };
    }
    const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "",
      content = "",
      finish = "",
      done = false;
    try {
      while (true) {
        const next = await reader.read();
        rest += next.value || "";
        const lines = rest.split(/\r?\n/);
        rest = lines.pop() || "";
        if (next.done && rest) lines.push(rest);
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          if (payload === "[DONE]") {
            done = true;
            continue;
          }
          let part: any;
          try {
            part = JSON.parse(payload);
          } catch {
            continue;
          }
          if (part?.error) {
            const detail = String(part.error.message ?? part.error ?? "").slice(
              0,
              240,
            );
            log("warn", "AI endpoint stream error", {
              endpoint: c.baseUrl,
              model,
              detail,
            });
            await reader.cancel().catch(() => {});
            return {
              error: "The AI endpoint stopped with an error: " + detail,
            };
          }
          const choice = part?.choices?.[0];
          const text = choice?.delta?.content ?? choice?.message?.content;
          if (typeof text === "string" && text) {
            content += text;
            delta?.(text);
          }
          if (choice?.finish_reason) finish = String(choice.finish_reason);
        }
        if (next.done) break;
      }
    } catch (error) {
      if (signal.aborted) throw error;
      await reader.cancel().catch(() => {});
      log("warn", "AI endpoint stream failed", {
        endpoint: c.baseUrl,
        model,
        error,
      });
      return {
        error:
          error instanceof Error && error.name === "TimeoutError"
            ? "The AI endpoint did not finish in time."
            : "The connection to the AI endpoint was interrupted.",
      };
    }
    if (!content.trim()) return { error: "The model returned an empty reply." };
    if (!done && !finish)
      return { error: "The AI endpoint stopped before completing the reply." };
    return { content, sources, truncated: finish === "length" };
  }
  // Settings for the owner's Connect AI form. Never includes the key itself.
  function describe() {
    const c = config();
    return {
      source: c.source,
      baseUrl: c.baseUrl,
      keySaved: !!c.key,
      keyUnreadable: c.unreadable,
      models: c.models,
      editors: c.editors,
    };
  }
  function save(input: {
    baseUrl?: unknown;
    apiKey?: unknown;
    clearKey?: unknown;
    models?: unknown;
    editors?: unknown;
  }) {
    const before = stored(),
      next: Stored = { ...before };
    if (typeof input.editors === "boolean") next.editors = input.editors;
    if (!fromEnv) {
      if (input.baseUrl !== undefined) {
        const value = String(input.baseUrl ?? "").trim();
        next.baseUrl = value ? normalizeBase(value) : undefined;
      }
      if (input.models !== undefined) next.models = modelList(input.models);
      const key = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
      if (key && (key.length > 4096 || /[\s\0]/.test(key)))
        throw Error("Check the API key.");
      // A key saved for one address is never sent to another.
      const moved =
        !!before.baseUrl &&
        !!next.baseUrl &&
        new URL(before.baseUrl).origin !== new URL(next.baseUrl).origin;
      if (key) next.key = seal(key);
      else if (input.clearKey === true || !next.baseUrl || moved)
        delete next.key;
    }
    db.prepare(
      "INSERT INTO settings VALUES('openai',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    ).run(JSON.stringify(next));
    cache = undefined;
    return describe();
  }
  return {
    owns: (model: string) => model.startsWith(prefix),
    strip: (model: string) => model.slice(prefix.length),
    allowed,
    permitted,
    models,
    list,
    complete,
    describe,
    save,
    summary: () => {
      const c = config();
      return c.baseUrl
        ? { source: c.source, endpoint: c.baseUrl, allowlist: c.models.length }
        : undefined;
    },
  };
}
