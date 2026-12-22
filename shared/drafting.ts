import { blocksText, fromHtml, inlineText } from "./doc.ts";
import { fromMarkdown } from "./fromMarkdown.ts";
import type { Scene } from "./schema.ts";
import { sceneElements } from "./scenes.ts";
import {
  labelOf,
  named,
  parseScript,
  sentence,
  speakerLine,
  type Names,
} from "./screenplay.ts";
import { sceneNumber, speakerName } from "./script.ts";

// Turns a scene into the draft that parseScript() reads.

const clean = (text: string) => text.replace(/[[\]:\s]+/g, " ").trim();
// Names: "Old Tom", "Mira", "NELL", "Lady of the Lake", "Guard 2".
const nameLike =
  /^(?:(?:\p{Lu}|\d)[\p{L}\p{M}\p{N}.'’-]*|of|the|de|da|di|van|von|der|la|le)(?: |$)/u;
function isName(label: string) {
  const name = named.exec(label)?.[1] ?? "";
  if (!/^\p{Lu}/u.test(name) || sentence.test(name)) return false;
  const parts = name.split(/\s+/);
  return parts.length < 6 && parts.every((part) => nameLike.test(part));
}
/** A line of prose, marked as narration if it would be read otherwise. */
function narration(text: string, speakers: Names) {
  const row = text.replace(/\s+/g, " ").trim();
  if (!row) return [];
  const { beats, issues, warnings } = parseScript(row, speakers);
  const { label = "", value } = labelOf(row) ?? {};
  const meant = value && (speakers.has(label) || isName(label));
  const changed =
    issues.length ||
    warnings.length ||
    (beats[0]?.speaker && !meant) ||
    (!beats[0]?.cues.length && !beats[0]?.speaker && beats[0]?.text !== row);
  return [changed && !(meant && !issues.length) ? "NARRATE: " + row : row];
}
/**
 * A scene as a draft to edit. Prose becomes narration, line by line. In a
 * screenplay, each speech becomes a line of its speaker.
 */
export function draftScript(
  scene: Pick<Scene, "body" | "html">,
  names: Iterable<string> = [],
) {
  const speakers = new Set(names),
    byName = new Map([...speakers].map((name) => [name.toUpperCase(), name]));
  const elements = sceneElements(scene);
  const speeches = elements.filter((e) => e.kind === "character").length;
  const rows: string[] = [];
  const say = (lines: string[]) => {
    for (const row of lines) rows.push(row);
  };
  // One line in capitals does not make a screenplay of a chapter.
  if (
    speeches * 4 < elements.length &&
    !elements.some((e) => e.kind === "heading")
  ) {
    const blocks = scene.html ? fromHtml(scene.body) : fromMarkdown(scene.body);
    for (const text of blocksText(blocks).split("\n"))
      say(narration(text, speakers));
    return rows.join("\n");
  }
  let who = "",
    feeling = "";
  for (const { kind, inline, alone } of elements) {
    const text = inlineText(inline, " ").replace(/\s+/g, " ").trim();
    if (kind === "character") {
      const name = speakerName(text);
      who = clean(byName.get(name.toUpperCase()) ?? name);
      feeling = "";
    } else if (kind === "aside") feeling = clean(text.replace(/^\(|\)$/g, ""));
    else if (kind === "dialogue" || (kind === "lyric" && !alone)) {
      const line =
        speakerLine(who, feeling, text) ?? speakerLine(who, "", text);
      say(line ? [line] : narration(text, speakers));
      feeling = "";
    } else if (kind === "heading")
      rows.push("SCENE: " + sceneNumber(text).text);
    else if (kind === "transition")
      rows.push("TRANSITION: " + (text.replace(/[.:]$/, "") || text));
    else if (kind === "action" || kind === "centered" || kind === "lyric")
      for (const row of inlineText(inline).split("\n"))
        say(narration(row, speakers));
  }
  return rows.join("\n");
}
