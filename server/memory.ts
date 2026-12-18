import { DatabaseSync } from "node:sqlite";
let index: DatabaseSync | undefined;
export function useIndex(path: string) {
  index = new DatabaseSync(path);
  index.exec(
    "CREATE TABLE IF NOT EXISTS embeddings(hash TEXT PRIMARY KEY,vector BLOB)",
  );
}
export function closeIndex() {
  index?.close();
  index = undefined;
}
function get(text: string) {
  const key = hash(text);
  const hit = cache.get(key);
  if (hit) return hit;
  const row = index
    ?.prepare("SELECT vector FROM embeddings WHERE hash=?")
    .get(key);
  if (row) {
    const v = Array.from(
      new Float32Array((row.vector as Uint8Array).slice().buffer),
    );
    cache.set(key, v);
    return v;
  }
}
import { createHash } from "node:crypto";
import { outline, type Project } from "./model.ts";
import type { Response } from "express";
const endpoint = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(
  /\/$/,
  "",
);
const cache = new Map<string, number[]>();
type Passage = { book?: string; scene: string; label: string; text: string };
export function passages(p: Project, before = "") {
  const rows = outline(p);
  const end = before
    ? Math.max(
        0,
        rows.findIndex((r) => r.scene.id === before),
      )
    : rows.length;
  return rows.slice(0, end).flatMap(({ scene, n, si }) => {
    const text = [
      scene.summary,
      scene.threads,
      scene.beats,
      scene.html ? scene.body.replace(/<[^>]*>/g, " ") : scene.body,
    ]
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const result: Passage[] = [];
    for (let i = 0; i < text.length; i += 540)
      result.push({
        scene: scene.id,
        label: n + "." + (si + 1) + " " + scene.title,
        text: text.slice(i, i + 620),
      });
    return result;
  });
}
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
async function embed(input: string[], signal: AbortSignal) {
  const r = await fetch(endpoint + "/api/embed", {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ input, model: "all-minilm", truncate: true }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  });
  if (!r.ok) throw Error("Unavailable embeddings");
  return ((await r.json()) as { embeddings: number[][] }).embeddings;
}
export async function recall(
  corpus: Passage[],
  query: string,
  signal: AbortSignal,
) {
  if (!query.trim() || !corpus.length) return { hits: [], mode: "empty" };
  try {
    const [vector] = await embed([query.slice(0, 800)], signal);
    const scored: { score: number; item: Passage }[] = [];
    for (let i = 0; i < corpus.length; i += 32) {
      const batch = corpus.slice(i, i + 32);
      const missing = batch.filter((x) => !get(x.text));
      if (missing.length) {
        if (cache.size > 5000) cache.clear();
        const values = await embed(
          missing.map((x) => x.text),
          signal,
        );
        missing.forEach((item, j) => {
          cache.set(hash(item.text), values[j]);
          index
            ?.prepare("INSERT OR REPLACE INTO embeddings VALUES (?,?)")
            .run(
              hash(item.text),
              new Uint8Array(Float32Array.from(values[j]).buffer),
            );
        });
      }
      for (const item of batch) {
        const v = get(item.text)!;
        scored.push({
          item,
          score: v.reduce((s, n, j) => s + n * vector[j], 0),
        });
      }
    }
    return {
      mode: "semantic",
      hits: scored
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .map((x) => x.item),
    };
  } catch (e) {
    if (signal.aborted) throw e;
    const terms = query
      .toLowerCase()
      .split(/[^\p{L}\d]+/u)
      .filter((x) => x.length > 3);
    return {
      mode: "keyword",
      hits: corpus
        .map((item) => ({
          item,
          n: terms.filter((t) => item.text.toLowerCase().includes(t)).length,
        }))
        .filter((x) => x.n)
        .sort((a, b) => b.n - a.n)
        .slice(0, 5)
        .map((x) => x.item),
    };
  }
}
export function output(res: Response, stream: boolean) {
  const send = (data: unknown) => {
    if (!res.headersSent)
      res.set({
        "Content-Type": "application/x-ndjson",
        "X-Accel-Buffering": "no",
      });
    res.write(JSON.stringify(data) + "\n");
  };
  return {
    delta: stream ? (delta: string) => send({ delta }) : undefined,
    finish: (data: {
      content?: string;
      error?: string;
      sources?: string[];
      truncated?: boolean;
    }) => {
      if (stream) {
        send({ result: data });
        res.end();
      } else res.status(data.error ? 422 : 200).json(data);
    },
  };
}
