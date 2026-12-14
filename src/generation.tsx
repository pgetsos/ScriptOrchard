import { useState } from "react";
import { diffWords } from "diff";
import { book, api } from "./store";
export type ModelPref = { preferred: string; backup: string };
export function preference(task: string): ModelPref {
  return JSON.parse(
    localStorage.getItem("provider:" + task) || '{"preferred":"","backup":""}',
  );
}
export function remember(task: string, p: ModelPref) {
  localStorage.setItem("provider:" + task, JSON.stringify(p));
}
export async function streamText(
  input: any,
  signal: AbortSignal,
  render: (s: string) => void,
) {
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
    throw Error(
      (await r.json().catch(() => ({}))).error || "Generation unavailable.",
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
    if (done) throw Error("Incomplete reply");
  }
}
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
