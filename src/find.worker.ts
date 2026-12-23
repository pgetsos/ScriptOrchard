import type { Project } from "../shared/model.ts";
import { problems, type Answer, type Job, type Question } from "./finder.ts";
import {
  compile,
  corpus,
  eachMatch,
  planning,
  renameFilter,
  searching,
  type Corpus,
  type Field,
} from "./find.ts";

// Searches run here, so a large project never holds up the page and a pattern
// that takes for ever can be stopped.

let project: Project | undefined,
  list: Corpus[] | undefined,
  latest = 0;

/** Matches of a pattern in the paragraphs of one scene. */
function* paragraphs(job: Extract<Job, { type: "paragraphs" }>) {
  const re = compile(job.query, job.options)!;
  const hits: Hit[] = [];
  for (const [i, text] of job.texts.entries()) {
    eachMatch(text, re, (m) => {
      hits.push({
        text: i,
        at: m.index,
        groups: [...m],
        names: m.groups && { ...m.groups },
      });
    });
    yield (i + 1) / job.texts.length;
  }
  return hits;
}
export type Hit = {
  text: number;
  at: number;
  groups: (string | undefined)[];
  names?: Record<string, string>;
};
function start(job: Job): Generator<number, unknown> {
  if (job.type === "paragraphs") return paragraphs(job);
  const elsewhere = job.renaming ? renameFilter(job.renaming) : () => true;
  if (job.type === "search") {
    list ??= corpus(project!);
    return searching(list.filter(elsewhere), job.query, job.options, {
      limit: job.limit,
      kinds: new Set(job.kinds),
      replacement: job.replacement,
    });
  }
  const kinds = new Set(job.kinds);
  return planning(project!, job.query, job.options, job.replacement, {
    selection: job.selection,
    filter: (f: Field) => kinds.has(f.kind) && elsewhere(f),
  });
}

self.onmessage = async ({ data }: MessageEvent<Question>) => {
  const { id, job } = data;
  const reply = (answer: Omit<Answer, "id">) =>
    self.postMessage({ id, ...answer });
  latest = id;
  if (data.project) {
    project = data.project;
    list = undefined;
  }
  try {
    reply({ progress: 0 });
    const work = start(job);
    let pause = performance.now() + 40;
    for (let step = work.next(); ; step = work.next()) {
      if (step.done) return reply({ result: step.value });
      if (performance.now() < pause) continue;
      reply({ progress: step.value });
      // Let a newer question in, which makes this one pointless.
      await new Promise((resolve) => setTimeout(resolve));
      if (latest !== id) return;
      pause = performance.now() + 40;
    }
  } catch (e) {
    reply({ error: (e as Error).message || problems.failed });
  }
};
