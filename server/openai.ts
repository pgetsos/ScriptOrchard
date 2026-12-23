import { message, problem, refusal } from "../shared/message.ts";
import { stripTags } from "../shared/text.ts";
import type { DatabaseSync } from "node:sqlite";
import { can, type Role } from "./access.ts";
import { log, logEvery } from "./log.ts";
import { moved, webAddress } from "./outbound.ts";
import { sealer } from "./seal.ts";
import { settings } from "./settings.ts";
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
  const url = webAddress(value);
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
// Longest answer that is read, in bytes. A service that never stops sending
// must not fill the memory of the server.
const longest = 16 * 1024 * 1024;
/** The text of an answer, up to a number of bytes. The rest is not read. */
async function readText(r: Response, most = longest) {
  const reader = r.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let size = 0;
  while (size < most) {
    const { value, done } = await reader.read();
    if (done) return Buffer.concat(parts).toString("utf8");
    parts.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(parts).toString("utf8", 0, most);
}
async function readJson(r: Response): Promise<any> {
  try {
    return JSON.parse(await readText(r));
  } catch {
    return null;
  }
}
/** Why an answer cannot be a reply, or undefined when it can. */
function unusable(r: Response) {
  // Redirects are not followed: they could lead to a service nobody chose.
  if (r.status >= 300 && r.status < 400)
    // i18n
    return "The AI endpoint redirects to another address. Enter that address in Connect AI if you trust it.";
  // Some services leave the type out, or call JSON plain text.
  const type = r.headers.get("content-type") ?? "";
  if (
    r.ok &&
    !/^(?:$|text\/event-stream|text\/plain|application\/(?:[\w.-]+\+)?json)/i.test(
      type,
    )
  )
    // i18n
    return "The AI endpoint answered with a page or file instead of data. Check its address, which often ends in /v1.";
}
// Extracts a short reason from an error response without echoing large bodies.
async function reason(r: Response) {
  const text = await readText(r, 4000).catch(() => "");
  let detail = text;
  try {
    const data = JSON.parse(text);
    const error = data?.error ?? data;
    detail =
      typeof error === "string"
        ? error
        : String(error?.message ?? data?.message ?? data?.detail ?? "");
  } catch {
    detail = stripTags(text, " ");
  }
  return detail.replace(/\s+/g, " ").trim().slice(0, 240);
}
function upstream(status: number, detail: string) {
  const values = { status, detail: detail.replace(/\.$/, "") };
  const key = status === 401 || status === 403;
  if (!detail)
    return key
      ? message("The AI endpoint returned {status}. Check the API key.", values)
      : message("The AI endpoint returned {status}.", values);
  return key
    ? message(
        "The AI endpoint returned {status}: {detail}. Check the API key.",
        values,
      )
    : message("The AI endpoint returned {status}: {detail}.", values);
}
const purpose = "openai-api-key";
/** Moves a saved API key from one workspace key to another. */
export function resealEndpoint(db: DatabaseSync, from: string, to: string) {
  const { read, write } = settings(db);
  const saved = read<Stored>("openai");
  if (!saved?.key || sealer(to, purpose).open(saved.key)) return;
  const key = sealer(from, purpose).open(saved.key);
  if (key) write("openai", { ...saved, key: sealer(to, purpose).seal(key) });
}
// An OpenAI-compatible chat endpoint, such as LM Studio, llama.cpp, vLLM,
// OpenRouter or a hosted API. Environment settings take precedence over the
// owner's saved settings. The API key never leaves the server.
export function openai(
  db: DatabaseSync,
  secret: string,
  env: Record<string, string | undefined> = process.env,
) {
  const fromEnv = env.OPENAI_BASE_URL ? normalizeBase(env.OPENAI_BASE_URL) : "";
  const maxTokens = Number(env.OPENAI_MAX_TOKENS) || 0;
  const timeout = Number(env.OPENAI_TIMEOUT_MS) || 600000;
  // Saved keys are encrypted, so a copied database or backup does not expose
  // them. See keys.ts.
  const box = sealer(secret, purpose);
  const { read, write } = settings(db);
  const stored = () => read<Stored>("openai") ?? {};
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
    const key = (s.key && box.open(s.key)?.toString("utf8")) || "";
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
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    const unfit = unusable(r);
    if (unfit) {
      await r.body?.cancel();
      throw Error(unfit);
    }
    let names: string[];
    if (!r.ok) {
      const detail = await reason(r);
      // Some hosted APIs have no model list. Use the allowlist there.
      if (c.models.length && (r.status === 404 || r.status === 405))
        names = c.models;
      else {
        const { text, values } = upstream(r.status, detail);
        throw problem(text, values);
      }
    } else {
      const data = await readJson(r);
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
  // The owner always qualifies. People who write need the owner's consent.
  function allowed(role: Role) {
    const c = config();
    if (!c.baseUrl) return false;
    return can(role, "manage") || (can(role, "write") && c.editors);
  }
  async function models(role: Role) {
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
        redirect: "manual",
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
      return error instanceof Error && error.name === "TimeoutError"
        ? { error: "The AI endpoint did not answer in time." }
        : refusal(
            "Could not reach the AI endpoint at {host}. Check the address and that the service is running.",
            { host: new URL(c.baseUrl).host },
          );
    }
    const unfit = unusable(r);
    if (unfit) {
      await r.body?.cancel();
      log("warn", "AI endpoint gave no usable answer", {
        endpoint: c.baseUrl,
        model,
        status: r.status,
      });
      return { error: unfit };
    }
    if (!r.ok) {
      const detail = await reason(r);
      log("warn", "AI endpoint rejected a request", {
        endpoint: c.baseUrl,
        model,
        status: r.status,
        detail,
      });
      const { text, values } = upstream(r.status, detail);
      return refusal(text, values);
    }
    if (!/text\/event-stream/i.test(r.headers.get("content-type") || "")) {
      // Some servers ignore stream:true and answer with one JSON object.
      const data = await readJson(r);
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
        // One line holds a few words, so a huge one is no reply either.
        if (rest.length > 2 * 1024 * 1024 || content.length > longest)
          throw Error("The reply is too long");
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
            return refusal("The AI endpoint stopped with an error: {detail}", {
              detail,
            });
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
      if (key) next.key = box.seal(key);
      else if (
        input.clearKey === true ||
        !next.baseUrl ||
        moved(before.baseUrl, next.baseUrl)
      )
        delete next.key;
    }
    write("openai", next);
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
