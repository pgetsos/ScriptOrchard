// Story memory: finds the passages of a manuscript that a question is about, by
// meaning with a local embedding model, or by words without one.
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Response } from "express";
import { outline, type Project, type Scene } from "../shared/model.ts";
import { everyWord } from "../shared/text.ts";

const endpoint = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(
  /\/$/,
  "",
);
/** How long one search may spend on passages it sees for the first time. */
const patience = 30000;
/** The time between two writes. Nobody is served while one waits for the disk. */
const rest = 2000;
/** The most vectors kept, about 1.5 kB each. The oldest go first. */
const keptVectors = 100_000;

let index: DatabaseSync | undefined;
export function useIndex(path: string) {
  index = new DatabaseSync(path);
  index.exec(
    "CREATE TABLE IF NOT EXISTS embeddings(hash TEXT PRIMARY KEY,vector BLOB)",
  );
  return index;
}
export function closeIndex() {
  index?.close();
  index = undefined;
}
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

type Passage = { book?: string; scene: string; label: string; text: string };
// The newest version of a project is frozen and shares unchanged scenes with
// the one before, so their text has to be cut up only once.
const cuts = new WeakMap<Scene, string[]>();
function cut(scene: Scene) {
  const known = Object.isFrozen(scene) && cuts.get(scene);
  if (known) return known;
  const text = [scene.summary, scene.threads, scene.beats, everyWord(scene)]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += 540) parts.push(text.slice(i, i + 620));
  cuts.set(scene, parts);
  return parts;
}
export function passages(p: Project, before = "") {
  const rows = outline(p);
  const end = before
    ? Math.max(
        0,
        rows.findIndex((r) => r.scene.id === before),
      )
    : rows.length;
  return rows.slice(0, end).flatMap(({ scene, n, si }) =>
    cut(scene).map((text): Passage => ({
      scene: scene.id,
      label: n + "." + (si + 1) + " " + scene.title,
      text,
    })),
  );
}

/**
 * Forgets passages that are in none of these projects any more, because they
 * were edited or deleted. Returns how many.
 */
export function pruneIndex(projects: Iterable<Project | undefined>) {
  if (!index) return 0;
  const used = new Set<string>();
  for (const project of projects)
    if (project) for (const { text } of passages(project)) used.add(hash(text));
  return Number(
    index
      .prepare(
        "DELETE FROM embeddings WHERE hash NOT IN (SELECT value FROM json_each(?))",
      )
      .run(JSON.stringify([...used])).changes,
  );
}

async function embed(input: string[], signal: AbortSignal) {
  const r = await fetch(endpoint + "/api/embed", {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ input, model: "all-minilm", truncate: true }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
  });
  if (!r.ok) throw Error("Unavailable embeddings");
  const { embeddings } = (await r.json()) as { embeddings: number[][] };
  if (embeddings.length !== input.length) throw Error("Missing embeddings");
  return embeddings.map((v) => Float32Array.from(v));
}
/** Vectors by the hash of their text, from earlier searches. */
function known(db: DatabaseSync, keys: string[], size: number) {
  const found = new Map<string, Float32Array>();
  const rows = db
    .prepare(
      "SELECT hash,vector FROM embeddings WHERE hash IN (SELECT value FROM json_each(?))",
    )
    .iterate(JSON.stringify(keys));
  for (const row of rows) {
    const bytes = row.vector as Uint8Array;
    // Another model may have made it.
    if (bytes.length === size * 4)
      found.set(String(row.hash), new Float32Array(bytes.slice().buffer));
  }
  return found;
}
function remember(db: DatabaseSync, vectors: [string, Float32Array][]) {
  const insert = db.prepare("INSERT OR REPLACE INTO embeddings VALUES(?,?)");
  db.exec("BEGIN");
  try {
    for (const [key, v] of vectors) insert.run(key, new Uint8Array(v.buffer));
    db.prepare(
      "DELETE FROM embeddings WHERE rowid<=(SELECT max(rowid) FROM embeddings)-?",
    ).run(keptVectors);
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * The words of a question that are worth looking for. Short words say little,
 * unless they are names: capitalised, in the Codex, or in a script without
 * capitals, where names are short and words aren't separated.
 */
function searchTerms(query: string, names: Iterable<string>) {
  const split = (text: string) =>
    text.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  const codex = new Set<string>();
  for (const name of names)
    for (const word of split(name)) codex.add(word.toLowerCase());
  const terms = new Map<string, (text: string) => boolean>();
  for (const word of split(query.slice(0, 8000))) {
    if (terms.size >= 100) break;
    const term = word.toLowerCase();
    const cased = term !== word.toUpperCase();
    if (term.length > 3 || (!cased && term.length > 1 && !/^\d+$/.test(term)))
      terms.set(term, (text) => text.includes(term));
    else if (
      codex.has(term) ||
      (term.length > 1 && (/^\d+$/.test(term) || word[0] !== term[0]))
    ) {
      // Inside other words these letters mean nothing: "Ivo" and "pivot".
      const whole = RegExp(
        `(?<![\\p{L}\\p{M}\\p{N}])${term}(?![\\p{L}\\p{M}\\p{N}])`,
        "u",
      );
      terms.set(term, (text) => whole.test(text));
    }
  }
  return [...terms.values()];
}
/**
 * How well each passage matches the words of a question, 0 for not at all. A
 * word that few passages have counts for more.
 */
function wordScores(corpus: Passage[], query: string, names: Iterable<string>) {
  const scores = new Float64Array(corpus.length);
  const texts = corpus.map((x) => x.text.toLowerCase());
  for (const matches of searchTerms(query, names)) {
    const found: number[] = [];
    texts.forEach((text, i) => {
      if (matches(text)) found.push(i);
    });
    for (const i of found)
      scores[i] += Math.log(1 + corpus.length / found.length);
  }
  return scores;
}
const best = (corpus: Passage[], scores: ArrayLike<number>) =>
  corpus
    .map((item, i) => ({ item, score: scores[i] }))
    .filter((x) => x.score > -Infinity)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => x.item);

/**
 * The five passages closest to a question. `names` are the names in the Codex.
 * A long manuscript is embedded over several searches, starting with the
 * passages that share words with the question. `indexed` of `total` says how
 * far that is.
 */
export async function recall(
  corpus: Passage[],
  query: string,
  signal: AbortSignal,
  names: Iterable<string> = [],
  semantic = true,
) {
  if (!query.trim() || !corpus.length) return { hits: [], mode: "empty" };
  const words = wordScores(corpus, query, names);
  try {
    if (!semantic) throw Error("Embeddings are turned off");
    const db = index ?? useIndex(":memory:");
    const [question] = await embed([query.slice(0, 800)], signal);
    const keys = corpus.map((x) => hash(x.text));
    const vectors = known(db, keys, question.length);
    const missing = new Map<string, number>();
    keys.forEach((key, i) => {
      if (!vectors.has(key) && !missing.has(key)) missing.set(key, i);
    });
    const queue = [...missing].sort(([, a], [, b]) => words[b] - words[a]);
    const end = Date.now() + patience;
    let fresh: [string, Float32Array][] = [],
      next = Date.now() + rest;
    const keep = () => {
      try {
        if (fresh.length && db.isOpen) remember(db, fresh);
      } catch {
        // This search has them, and the next one makes them again.
      }
      fresh = [];
      next = Date.now() + rest;
    };
    try {
      for (let i = 0; i < queue.length && Date.now() < end; i += 32) {
        const batch = queue.slice(i, i + 32);
        try {
          const values = await embed(
            batch.map(([, at]) => corpus[at].text),
            signal,
          );
          batch.forEach(([key], j) => {
            vectors.set(key, values[j]);
            fresh.push([key, values[j]]);
          });
        } catch (e) {
          // Continue with what is there.
          if (signal.aborted || !vectors.size) throw e;
          break;
        }
        if (Date.now() > next) keep();
      }
    } finally {
      keep();
    }
    const scores = keys.map((key) => {
      const v = vectors.get(key);
      if (!v || v.length !== question.length) return -Infinity;
      let sum = 0;
      for (let i = 0; i < v.length; i++) sum += v[i] * question[i];
      return sum;
    });
    return {
      mode: "semantic",
      hits: best(corpus, scores),
      indexed: scores.filter((x) => x > -Infinity).length,
      total: corpus.length,
    };
  } catch (e) {
    if (signal.aborted) throw e;
    return {
      mode: "keyword",
      hits: best(
        corpus,
        Array.from(words, (n) => n || -Infinity),
      ),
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
