import { useMemo, useState } from "react";
import { diffWords } from "diff";
import { mergeRevision, planRevision, splitBlocks } from "./revision";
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
  if (!r.ok || !r.body)
    throw Object.assign(
      Error(
        (await r.json().catch(() => ({}))).error || "Generation unavailable.",
      ),
      { status: r.status },
    );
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
        if (part.result.error) throw Error(part.result.error);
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
/**
 * Asks for a reply and keeps what arrived when it ends early, with the reason
 * in `stopped`. Without any text, the problem is thrown as usual.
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
    return result.truncated
      ? { ...result, stopped: "The reply reached the output limit." }
      : result;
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
export function Changes({
  original,
  text,
  apply,
}: {
  original: string;
  text: string;
  apply: (v: string) => void;
}) {
  const [skip, set] = useState<number[]>([]);
  const changes = diffWords(original, text, { timeout: 160 });
  if (!changes)
    return <small>Too many differences for an inline comparison.</small>;
  const pieces: { old: string; next: string; changed: boolean }[] = [];
  for (const c of changes) {
    const changed = !!(c.added || c.removed);
    if (!changed || !pieces.at(-1)?.changed)
      pieces.push({ old: "", next: "", changed });
    const piece = pieces.at(-1)!;
    if (!c.added) piece.old += c.value;
    if (!c.removed) piece.next += c.value;
  }
  return (
    <details>
      <summary>Review individual changes</summary>
      <small>Select an edit to keep or omit it.</small>
      <p className="preserve">
        {pieces.map((part, i) =>
          part.changed ? (
            <button
              key={i}
              className="change"
              aria-pressed={!skip.includes(i)}
              onClick={() =>
                set(
                  skip.includes(i) ? skip.filter((j) => j !== i) : [...skip, i],
                )
              }
            >
              {part.old && <del>{part.old}</del>}
              {part.next && <ins>{part.next}</ins>}
            </button>
          ) : (
            part.old
          ),
        )}
      </p>
      <button
        onClick={() =>
          apply(
            pieces
              .map((part, i) => (skip.includes(i) ? part.old : part.next))
              .join(""),
          )
        }
      >
        Apply selected changes
      </button>
    </details>
  );
}

/**
 * Review a whole-scene revision paragraph by paragraph. Unchanged paragraphs
 * keep their markup; each changed passage can be kept or rejected.
 */
export function RevisionChanges({
  original,
  revised,
  apply,
  cancel,
}: {
  original: string;
  revised: string;
  apply: (html: string) => void;
  cancel: () => void;
}) {
  const hunks = useMemo(
    () => planRevision(splitBlocks(original), splitBlocks(revised)),
    [original, revised],
  );
  const [rejected, reject] = useState<number[]>([]);
  const changed = hunks.filter((h) => h.changed).length;
  const kept = hunks.filter(
    (h, i) => h.changed && !rejected.includes(i),
  ).length;
  const text = (list: { text: string }[]) =>
    list.map((b) => b.text).join("\n\n");
  return (
    <section className="revision-review" aria-label="Review revision">
      <strong>Review individual changes</strong>
      <small>
        {changed
          ? changed +
            (changed === 1 ? " changed passage. " : " changed passages. ") +
            "Select a change to keep the original instead. Unchanged paragraphs keep their formatting, Codex links and comments."
          : "The revision matches the scene."}
      </small>
      <div className="revision-hunks">
        {hunks.map((h, i) =>
          h.changed ? (
            <button
              key={i}
              type="button"
              className="change revision-hunk"
              data-changed="true"
              data-accepted={!rejected.includes(i)}
              aria-pressed={!rejected.includes(i)}
              title={
                rejected.includes(i)
                  ? "Keeping the original"
                  : "Using the revision"
              }
              onClick={() =>
                reject(
                  rejected.includes(i)
                    ? rejected.filter((j) => j !== i)
                    : [...rejected, i],
                )
              }
            >
              {(
                diffWords(text(h.before), text(h.after), { timeout: 200 }) ?? [
                  { value: text(h.before), removed: true },
                  { value: text(h.after), added: true },
                ]
              ).map((d, k) =>
                d.added ? (
                  <ins key={k}>{d.value}</ins>
                ) : d.removed ? (
                  <del key={k}>{d.value}</del>
                ) : (
                  <span key={k}>{d.value}</span>
                ),
              )}
            </button>
          ) : (
            <div key={i} className="revision-hunk">
              <small>
                {h.before.length === 1
                  ? h.before[0].text.slice(0, 90) +
                    (h.before[0].text.length > 90 ? "…" : "")
                  : h.before.length + " unchanged paragraphs"}
              </small>
            </div>
          ),
        )}
      </div>
      <div className="flow">
        <button
          type="button"
          className="primary"
          disabled={!kept}
          onClick={() =>
            apply(mergeRevision(hunks, (i) => !rejected.includes(i), original))
          }
        >
          Apply selected changes ({kept})
        </button>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}
