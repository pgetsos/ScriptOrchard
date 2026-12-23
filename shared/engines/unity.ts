// story.json for Unity. JsonUtility reads neither maps nor lists of mixed
// things, so translations and rules are plain lists. src/unity/Story.cs has a
// field for each of these.
import type { Say } from "../message.ts";
import type { Game } from "../model.ts";
import { plain } from "../translation/units.ts";
import { dataOf } from "./data.ts";

export function writeUnity(
  title: string,
  g: Game,
  revision: string,
  say?: Say,
) {
  const { losses, ...data } = dataOf(g, say);
  const story = {
    format: "script-orchard-unity",
    version: 1,
    title: plain(title),
    revision,
    variables: data.variables,
    quests: data.quests,
    lines: data.lines,
    schedule: data.schedule,
    speakers: data.speakers,
  };
  return { text: JSON.stringify(story, null, 2) + "\n", losses: losses.list() };
}
