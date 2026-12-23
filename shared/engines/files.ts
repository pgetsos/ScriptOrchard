import type { Say } from "../message.ts";
import type { Game } from "../model.ts";
import { writeInk } from "./ink.ts";
import { planOf, type Loss } from "./plan.ts";
import { writeTwee, writeTwineHtml } from "./twine.ts";
import { writeYarn } from "./yarn.ts";

/** Story languages that hold the whole dialogue in one text file. */
// i18n: name
export const storyFormats = {
  ink: { name: "Ink", file: "dialogue.ink", write: writeInk },
  yarn: { name: "Yarn Spinner 3", file: "dialogue.yarn", write: writeYarn },
  twee: { name: "Twine, as Twee 3", file: "dialogue.twee", write: writeTwee },
  twine: {
    name: "Twine 2, as HTML to import",
    file: "dialogue.html",
    write: writeTwineHtml,
  },
} as const;
export type StoryFormat = keyof typeof storyFormats;

/** The file, and what it doesn't hold, by name. */
export function writeStory(
  title: string,
  g: Game,
  format: StoryFormat,
  say?: Say,
): { text: string; losses: Loss[] } {
  const plan = planOf(title, g, say);
  const text = storyFormats[format].write(plan);
  return { text, losses: plan.losses.list() };
}
