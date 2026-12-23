import { notices } from "../shared/exports.ts";
import type { Message, Values } from "../shared/message.ts";
import { losses, lostIn, mostLost } from "../shared/newer.ts";
import { t } from "./i18n.ts";

// The server says in English what a writer should know about a file. These are
// its sentences in the language of the interface.

/** The values of a pattern that a text begins with, and where it ends there. */
function startOf(text: string, pattern: string) {
  const values: Values = {},
    // Names of values stand between the words.
    [first, ...rest] = pattern.split(/\{(\w+)\}/);
  if (!text.startsWith(first)) return;
  let at = first.length;
  for (let i = 0; i < rest.length; i += 2) {
    const [name, next] = rest.slice(i, i + 2),
      end = text.indexOf(next, at);
    if (end < 0) return;
    const value = text.slice(at, end);
    if (name === "n" && !/^[\d,]{1,12}$/.test(value)) return;
    values[name] = name === "n" ? Number(value.replaceAll(",", "")) : value;
    at = end + next.length;
  }
  return { values, end: at };
}
const formsOf = (text: Message["text"]) =>
  typeof text === "string" ? [text] : [text.one, text.other];
/** A notice in the language of the interface, sentence by sentence. */
export function noticeText(notice: string) {
  const said: string[] = [];
  let rest = notice;
  next: while (rest) {
    for (const text of Object.values<Message["text"]>(notices))
      for (const form of formsOf(text)) {
        const found = startOf(rest, form);
        if (!found) continue;
        said.push(t({ text, values: { n: 1, ...found.values } }));
        rest = rest.slice(found.end).trimStart();
        continue next;
      }
    // A newer server may know sentences that this page doesn't.
    said.push(rest);
    break;
  }
  return said.join(" ");
}

/** "sound design in 3 scenes" */
function lostPart(part: string) {
  for (const text of Object.values(lostIn))
    for (const form of formsOf(text)) {
      const found = startOf(part, form);
      if (found?.end === part.length) return t({ text, values: found.values });
    }
  return part;
}
/** What a writer reads before something is read without some of its parts. */
export function lostText(lost: string[], what: keyof typeof losses = "file") {
  const shown = lost.slice(0, mostLost).map(lostPart);
  if (lost.length > shown.length)
    shown.push(t("{n} more", { n: lost.length - shown.length }));
  return t(losses[what], { lost: shown.join(", ") });
}
