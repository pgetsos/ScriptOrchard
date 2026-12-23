import type { Message } from "../shared/message";
import { book, api, type Studio } from "./store";
/** Remote providers need consent before sending text. API endpoints may be hosted. */
export const cloud = (model: string) => /^(ChatGPT|Claude|API) · /.test(model);
export type ModelPref = { preferred: string; backup: string };
export function preference(task: string): ModelPref {
  return JSON.parse(
    localStorage.getItem("provider:" + task) || '{"preferred":"","backup":""}',
  );
}
export function remember(task: string, p: ModelPref) {
  localStorage.setItem("provider:" + task, JSON.stringify(p));
}
export type Result = {
  content: string;
  sources?: string[];
  /** The model reached its output limit. */
  truncated?: boolean;
};
/** A sentence with values in it comes with its pattern. */
const patternOf = ({ text, values }: Partial<Message>) =>
  text && values ? { text, values } : {};
export async function streamText(
  input: any,
  signal: AbortSignal,
  render: (s: string) => void,
): Promise<Result> {
  const r = await fetch("/api/chat", {
    method: "POST",
    headers: {
      "X-Project": book,
      "X-Writer": "1",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ...input, stream: true }),
    signal,
  });
  if (!r.ok || !r.body) {
    const answer = await r.json().catch(() => ({}));
    throw Object.assign(
      Error(answer.error || "Generation unavailable."),
      { status: r.status },
      patternOf(answer),
    );
  }
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "",
    content = "";
  for (;;) {
    const { done, value } = await reader.read();
    pending += value || "";
    const lines = pending.split("\n");
    pending = lines.pop() || "";
    for (const line of lines.filter(Boolean)) {
      const part = JSON.parse(line);
      if (part.result) {
        if (part.result.error)
          throw Object.assign(Error(part.result.error), patternOf(part.result));
        return part.result;
      }
      if (part.delta) {
        content += part.delta;
        render(content);
      }
    }
    if (done) throw Error("The reply ended early.");
  }
}
/**
 * Asks about the project as it is now. Someone else can save it in between,
 * and then the server refuses, so this waits for their changes and asks again.
 */
export async function upToDate<T>(
  s: Studio,
  signal: AbortSignal,
  request: (rev: number) => Promise<T>,
) {
  for (let tries = 1; ; tries++) {
    const rev = await s.save();
    signal.throwIfAborted();
    try {
      return await request(rev);
    } catch (e: any) {
      if (e.status !== 409 || tries > 5) throw e;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}
// i18n
const outputLimit = "The reply reached the output limit.";
/**
 * Asks for a reply and keeps what arrived when it ends early, with the reason
 * in `stopped`, in English. Without any text, the problem is thrown as usual.
 */
export async function replyText(
  input: any,
  signal: AbortSignal,
  render: (s: string) => void,
): Promise<Result & { stopped?: string }> {
  let content = "";
  try {
    const result = await streamText(input, signal, (s) =>
      render((content = s)),
    );
    if (!result.content?.trim())
      throw Error("The provider returned an empty reply. Try again.");
    return result.truncated ? { ...result, stopped: outputLimit } : result;
  } catch (e: any) {
    const problem = signal.aborted
      ? Error("Stopped")
      : // Browsers describe a broken connection each in their own way.
        e instanceof TypeError || e instanceof SyntaxError
        ? Error("The connection was interrupted. Try again.")
        : e;
    if (!content.trim()) throw problem;
    return { content, stopped: problem.message };
  }
}
/**
 * Installed and connected models. The server reports the local Ollama context
 * size in a header so the list itself stays a plain array of names.
 */
export async function modelList(signal?: AbortSignal) {
  const r = await fetch("/api/models", {
    headers: { "X-Project": book, "X-Writer": "1" },
    signal,
  });
  if (r.status === 401) throw Error("Sign in to continue");
  if (!r.ok) throw Error("Could not list models.");
  const names = (await r.json()) as string[];
  const context = Number(r.headers.get("X-Ollama-Context"));
  if (context > 0) ollamaContext = context;
  return { names, context: ollamaContext };
}
/** The last known local context size (OLLAMA_CONTEXT, default 16384). */
export let ollamaContext = 16384;
export async function recall(
  query: string,
  rev: number,
  before = "",
  across = false,
) {
  return api<{
    mode: string;
    hits: { book?: string; text: string; label: string; scene: string }[];
  }>("recall", "POST", { query, before, rev, across });
}
export function expand(template: string, variables: Record<string, string>) {
  return template.replace(/\{\{(\w+)\}\}/g, (token, k) =>
    Object.hasOwn(variables, k) ? variables[k] : token,
  );
}
