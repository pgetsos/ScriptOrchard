import { htmlText } from "../shared/text.ts";
import { t } from "./i18n.ts";
import type { Studio } from "./store";

// What the writing team can be asked to do, as requests for the queue.

export type Work = {
  type: string;
  scene: string;
  label: string;
  prompt: string;
  source?: string;
  line?: string;
  lang?: string;
  previous?: string;
  key?: string;
};
export type Job = Work & {
  id: string;
  state: string;
  model: string;
  problem: string;
  answer: string;
};
/** What a job does, as it is saved. */
// i18n
const kinds: Record<string, string> = {
  Review: "Review",
  Revision: "Revision",
  Codex: "Codex",
};
/** The label of a job as people see it. It is saved in English. */
export function jobName({ label, type }: Pick<Job, "label" | "type">) {
  const [, chapter] = /^Chapter (\d+) summary$/.exec(label) ?? [],
    [, revised] = /^Chat revision · (.+)$/.exec(label) ?? [],
    [, persona] = /^(\w+) player$/.exec(label) ?? [];
  if (type === "Summary" && chapter)
    return t("Chapter {n} summary", { n: chapter });
  if (type === "Revision" && revised)
    return t("Chat revision · {scene}", { scene: revised });
  if (type === "playtest" && persona)
    return t("{persona} player", { persona: t(persona) });
  const kind = " · " + type;
  return kinds[type] && label.endsWith(kind)
    ? label.slice(0, -kind.length) + " · " + t(kinds[type])
    : label;
}
export type Stats = {
  model: string;
  runs: number;
  successes: number;
  ms: number;
  chars: number;
};
type Row = Studio["row"];

// i18n
export const agentNames = [
  "Co-writer",
  "Dialogue editor",
  "Comedy specialist",
  "Lore keeper",
  "Continuity editor",
  "Game designer",
  "Translator",
] as const;
export type Agent = (typeof agentNames)[number];
/** What each of them does. Models get this text, too, in English. */
// i18n
export const agents: Record<Agent, string> = {
  "Co-writer":
    "Develop the scene using its existing premise and subtext. Keep events consistent.",
  "Dialogue editor":
    "Check speakers against learned facts and speech patterns. Polish pacing and subtext.",
  "Comedy specialist":
    "Improve sarcasm, surprise, timing and callbacks. Resist explaining jokes.",
  "Lore keeper":
    "Extract new facts and distinguish speculation from established lore.",
  "Continuity editor":
    "Find plot holes, contradictions and impossible character knowledge. Cite lines.",
  "Game designer":
    "Check choice agency, rewards, pacing, hidden dependencies and consequences.",
  Translator:
    "Localize dialogue idiomatically while preserving names, variables and jokes.",
};
const extract =
  // not translated: a prompt
  "Extract characters, places, factions and lore with supporting facts from this scene. Return a JSON array only, each object with title, category and body strings. One item per subject. Use established spellings. Only new facts.";
const summarize =
  // not translated: a prompt
  "Write a concise chapter recap with turning points, unresolved threads and changes to character knowledge. Return only the summary.";

export const clean = (s: string) => htmlText(s).replace(/\s+/g, " ").trim();
/** The text a chapter summary is made from. */
export const chapterSource = (row: Row) =>
  row.chapter.scenes.map((x) => x.body).join("\n");

export const sceneTask = (row: Row, type: string, prompt: string): Work => ({
  type,
  scene: row.scene.id,
  source: row.scene.body,
  label: row.n + "." + (row.si + 1) + " " + row.scene.title + " · " + type,
  prompt,
});
export const factsTask = (row: Row) => sceneTask(row, "Codex", extract);
export function chapterTask(row: Row): Work {
  const source = chapterSource(row);
  return {
    // not translated: saved with the job, see jobName()
    label: "Chapter " + row.n + " summary",
    type: "Summary",
    scene: row.chapter.scenes.at(-1)!.id,
    source,
    prompt: summarize + "\n" + clean(source),
  };
}
