import type { Studio } from "./store";
import { english, message, type Message } from "../shared/message.ts";
import { everyWord } from "../shared/text.ts";

// The plot check reads the manuscript one passage at a time and keeps a record
// of the facts in it. Writing goes on meanwhile, so it looks up every passage
// when its turn comes, and what changed after that stays open for the next run.

export type Passage = {
  /** The scene and the part of it. */
  key: string;
  scene: string;
  /** For the model. People read `label`. */
  name: string;
  label: Message;
  text: string;
};
export type Checked = {
  /** The passage as the model read it. */
  text: string;
  answer: string;
  /** Why the answer ended early. */
  stopped?: string;
  /** Another check would end in the same place. */
  full?: boolean;
};
export type Results = Record<string, Checked>;
type Reply = { content: string; stopped?: string; truncated?: boolean };

export const passages = (rows: Studio["rows"]): Passage[] =>
  rows.flatMap(({ scene, n, si }) => {
    const text = [scene.summary, scene.threads, scene.beats, everyWord(scene)]
      .filter(Boolean)
      .join("\n");
    return (text.match(/[\s\S]{1,9500}/gu) ?? []).map((text, i) => {
      const label = message("Chapter {n}, scene {scene} {title} · {part}", {
        n: String(n),
        scene: String(si + 1),
        title: scene.title,
        part: String(i + 1),
      });
      return {
        key: scene.id + ":" + i,
        scene: scene.id,
        name: english(label),
        label,
        text,
      };
    });
  });

/** Whether a passage needs a check: it is new, it changed, or it was cut off. */
export const open = (p: Passage, results: Results) => {
  const old = results[p.key] as Checked | undefined;
  return !old || old.text !== p.text || (!!old.stopped && !old.full);
};

function question(part: Passage, earlier: Passage[], results: Results) {
  const share = Math.floor(15000 / Math.max(earlier.length, 1));
  return (
    "Check this entire passage for plot holes, inconsistent voice, timelines, motives and knowledge against the earlier ledger and Codex. Cite lines and identify speculative concerns. Start with a brief updated ledger of established facts for later checks.\n" +
    earlier
      .filter((p) => results[p.key])
      .map((p) => (p.name + " " + results[p.key].answer).slice(0, share))
      .join("\n") +
    "\n" +
    part.name +
    "\n" +
    part.text
  );
}

/**
 * Checks every open passage once. One that changes again meanwhile waits for
 * the next run, or typing in one scene would hold up all the others.
 */
export async function audit({
  read,
  results,
  record,
  send,
  progress,
}: {
  /** The passages as they are now. */
  read: () => Passage[];
  results: () => Results;
  record: (next: Results) => void;
  send: (part: Passage, prompt: string) => Promise<Reply>;
  progress: (part: Passage, at: number, of: number) => void;
}) {
  const tried = new Set<string>();
  for (;;) {
    const parts = read(),
      at = parts.findIndex((p) => !tried.has(p.key) && open(p, results()));
    if (at < 0) return;
    const part = parts[at];
    tried.add(part.key);
    progress(part, at + 1, parts.length);
    const { content, stopped, truncated } = await send(
      part,
      question(part, parts.slice(0, at), results()),
    );
    // Passages that are gone from the manuscript go from the results, too.
    const there = new Set(read().map((p) => p.key));
    record({
      ...Object.fromEntries(
        Object.entries(results()).filter(([key]) => there.has(key)),
      ),
      [part.key]: {
        text: part.text,
        answer: content,
        ...(stopped && { stopped }),
        ...(truncated && { full: true }),
      },
    });
    if (stopped && !truncated) throw Error(stopped);
  }
}
