import { id } from "./model.ts";
import { same } from "./patch.ts";
import { isPreset, type Preset } from "./presets.ts";
import { problem } from "./message.ts";

/** An instruction for the assistant. Chat prompts start a conversation. */
export type Prompt = {
  id: string;
  title: string;
  body: string;
  chat?: boolean;
  /** Earlier versions, oldest first. */
  history?: string[];
};
/** Lists a writer changed. A preset without one uses the defaults below. */
export type PromptLists = Partial<Record<Preset, Prompt[]>>;

// Some features ask for a prompt by id. The id stays when a writer renames it.
const lore: Prompt = {
  id: "Check consistency with lore",
  title: "Check continuity",
  body: "Report contradictions with the supplied lore and script. Cite scenes and suggest specific fixes. Separate uncertainties from contradictions.",
  chat: true,
};
const dialogue: Prompt = {
  id: "Improve dialogue",
  title: "Improve dialogue",
  body: "Polish the dialogue for natural rhythm and distinct voices.",
};
const inCharacter: Prompt = {
  id: "Rewrite in character",
  title: "Rewrite in character",
  body: "Rewrite in character. Follow each speaker’s established voice and personality.",
};
const grammar: Prompt = {
  id: "Check grammar",
  title: "Check grammar",
  body: "Correct grammar and punctuation while preserving dialect and style.",
};
const summary: Prompt = {
  id: "Summarize scene",
  title: "Summarize scene",
  body: "Summarize this scene in three concise sentences, covering participants, changes and unresolved stakes. Return only the summary.",
};
const next: Prompt = {
  id: "next",
  title: "What could happen next?",
  body: "Suggest five directions the story could take from here. Base each on what a character wants and what it could cost them. Stay consistent with established events.",
  chat: true,
};
const shorter: Prompt = {
  id: "Shorten dialogue",
  title: "Shorten dialogue",
  body: "Cut excess words and preserve the intent of each line.",
};
const five: Prompt = {
  id: "Generate five alternatives",
  title: "Generate five alternatives",
  body: "Give five distinct alternatives, one per line.",
};

export const defaultPrompts: Record<Preset, Prompt[]> = {
  writing: [
    {
      id: "critique",
      title: "Critique this scene",
      body: "Critique this scene as a developmental editor. Name its strongest moment, then the three changes that would help most. Consider goal, conflict, pacing, point of view and what has changed by the end. Quote the lines you mean.",
      chat: true,
    },
    next,
    lore,
    {
      id: "polish",
      title: "Polish the prose",
      body: "Polish this passage. Tighten loose sentences, cut filler and repeated words, and prefer concrete verbs. Keep the voice, tense, point of view and meaning.",
    },
    {
      id: "show",
      title: "Show, don’t tell",
      body: "Rewrite this passage so that feelings and judgments come through action, sensation and dialogue. Keep the events, tense and point of view. Leave brief transitions as summary.",
    },
    {
      id: "viewpoint",
      title: "Deepen the point of view",
      body: "Bring this passage closer to the viewpoint character. Shape the details by what they notice, want and fear. Remove distancing phrases such as “she saw” or “he felt” where the perception can stand alone.",
    },
    {
      id: "senses",
      title: "Ground it in the senses",
      body: "Ground this passage in its place with two or three specific sensory details, not only visual ones. Weave them into the action without slowing it.",
    },
    {
      id: "tension",
      title: "Raise the tension",
      body: "Raise the tension in this passage. Sharpen what each character wants, delay the answer and let consequences press closer. Do not add new events.",
    },
    dialogue,
    {
      id: "tighten",
      title: "Tighten",
      body: "Cut this passage by about a quarter. Remove repetition, filler and explanations the reader can infer. Keep every plot point and the voice.",
    },
    {
      id: "versions",
      title: "Try three versions",
      body: "Write three versions of this passage that differ in tone, rhythm or focus. Keep the events. Put a short label before each.",
    },
    grammar,
    summary,
    {
      id: "Continue at cursor",
      title: "Continue at cursor",
      body: "Write the next few paragraphs at the cursor. Stay in the current moment, keep the voice, tense and point of view, and do not repeat existing text.",
    },
  ],
  screen: [
    {
      id: "critique",
      title: "Critique this scene",
      body: "Critique this scene as a script editor. Cover each character’s goal, the conflict, the turn and how the scene ends. Flag anything the audience could not see or hear.",
      chat: true,
    },
    next,
    lore,
    dialogue,
    {
      id: "subtext",
      title: "Add subtext",
      body: "Rewrite this exchange so the characters avoid saying what they mean. Let the conflict show in what they dodge, repeat or change the subject from.",
    },
    {
      id: "action",
      title: "Tighten action lines",
      body: "Rewrite the action in the present tense as short, visual paragraphs of three lines or fewer. Cut anything the audience cannot see or hear.",
    },
    {
      id: "ending",
      title: "Sharpen the scene ending",
      body: "Suggest three stronger final beats for this scene. Each should leave a question or push into the next scene.",
    },
    inCharacter,
    shorter,
    five,
    grammar,
    summary,
    {
      id: "Continue at cursor",
      title: "Continue at cursor",
      body: "Write the next few lines at the cursor. Continue the current beat, retain the script format and do not repeat existing text.",
    },
  ],
  all: [
    {
      id: "critique",
      title: "Critique pacing and humor",
      body: "Critique the pacing and humor in this scene.",
      chat: true,
    },
    {
      id: "in-character",
      title: "Suggest dialogue alternatives",
      body: "Suggest three dialogue alternatives in character.",
      chat: true,
    },
    lore,
    dialogue,
    inCharacter,
    {
      id: "Humor Polish",
      title: "Humor polish",
      body: "Preserve character personalities, plot and existing puns. Sharpen comedic timing and witty wordplay without explaining the joke.",
    },
    {
      id: "Make funnier",
      title: "Make funnier",
      body: "Heighten the humor while retaining the plot and speakers.",
    },
    {
      id: "Make more sarcastic",
      title: "Make more sarcastic",
      body: "Give the dialogue a sharper, more sarcastic edge.",
    },
    shorter,
    {
      id: "Expand dialogue",
      title: "Expand dialogue",
      body: "Extend this exchange with natural reactions and subtext.",
    },
    five,
    grammar,
    summary,
    {
      id: "Continue at cursor",
      title: "Continue at cursor",
      body: "Write the next few lines at the cursor. Continue the current beat, retain the script format and do not repeat existing text.",
    },
  ],
};

export const promptList = (lists: PromptLists | undefined, preset: Preset) =>
  lists?.[preset] ?? defaultPrompts[preset];
/**
 * The prompt a feature needs, in the writer's own words when they have one.
 * Deleting it from the list never breaks the feature.
 */
export const promptBody = (
  lists: PromptLists | undefined,
  preset: Preset,
  id: string,
) =>
  [
    ...promptList(lists, preset),
    ...defaultPrompts[preset],
    ...defaultPrompts.all,
  ].find((p) => p.id === id)?.body ?? "";

/**
 * Undo of a change to a list, which can come late: brings back what `before`
 * had and keeps what was written since. An edited prompt becomes a second one.
 */
export function putBack(before: Prompt[], after: Prompt[], now: Prompt[]) {
  const next = [...now];
  before.forEach((old, i) => {
    if (after.some((x) => same(x, old)) || now.some((x) => same(x, old)))
      return;
    const taken = now.some((x) => x.id === old.id);
    next.splice(i, 0, taken ? { ...old, id: id() } : old);
  });
  return next;
}

export const promptLimits = { count: 60, title: 100, body: 8000, history: 10 };
/** Accept a list from the browser, or explain what is wrong with it. */
export function readPrompts(value: unknown): Prompt[] {
  if (!Array.isArray(value) || value.length > promptLimits.count)
    throw problem("Keep up to {n} prompts.", { n: promptLimits.count });
  const ids = new Set<string>();
  return value.map((item) => {
    const { id, title, body, chat, history = [] } = item ?? {};
    const text = (x: unknown) =>
      typeof x === "string" && x.length <= promptLimits.body;
    if (
      typeof id !== "string" ||
      !id ||
      id.length > 100 ||
      ids.has(id) ||
      typeof title !== "string" ||
      title.length > promptLimits.title ||
      !text(body) ||
      !Array.isArray(history) ||
      !history.every(text)
    )
      throw Error("A prompt is too long or incomplete.");
    ids.add(id);
    return {
      id,
      title,
      body,
      ...(chat === true ? { chat: true } : {}),
      ...(history.length
        ? { history: history.slice(-promptLimits.history) }
        : {}),
    };
  });
}
/** Read saved lists, ignoring anything damaged. */
export function readPromptLists(value: unknown): PromptLists {
  const lists: PromptLists = {};
  try {
    for (const [key, list] of Object.entries(JSON.parse(String(value))))
      if (isPreset(key)) lists[key] = readPrompts(list);
  } catch {}
  return lists;
}
