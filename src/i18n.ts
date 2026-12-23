import { cloneElement, type ReactElement, type ReactNode } from "react";
import {
  english,
  fill,
  type Forms,
  type Message,
  type Values,
} from "../shared/message.ts";

// The texts of the interface. English is the key and the fallback, so it needs
// no file. src/languages.ts loads another language before anything is drawn:
// call t() while drawing or in a handler, never while a module loads.
// ci/i18n.mjs checks the texts and lists what is left to convert.

let texts: Record<string, string> = {};
/** The language of the interface, "en" or "el". */
export let language = "en";
/** For dates, numbers and sorting. It can name a region, as "en-GB" does. */
export let locale = "en";
let rules: Intl.PluralRules, numbers: Intl.NumberFormat;

/** Changes the language. Only src/languages.ts and tests call this. */
export function speak(
  code: string,
  dictionary: Record<string, string> = {},
  wanted: readonly string[] = [],
) {
  // Without a prototype, a project called "constructor" finds nothing.
  texts = Object.assign(Object.create(null), dictionary);
  language = code;
  locale = wanted.find((x) => x.split("-")[0] === code) ?? code;
  rules = new Intl.PluralRules(locale);
  numbers = new Intl.NumberFormat(locale);
}
speak("en");

/** A number as people write it in this language: 1,234 or 1.234. */
export const number = (n: number) => numbers.format(n);
const show = (value: string | number) =>
  typeof value === "number" ? number(value) : value;

/** English when a text, or the form a number needs, isn't translated. */
const form = (n: number, { one, other }: Forms) =>
  texts[other + "|" + rules.select(n)] ||
  texts[other + "|other"] ||
  (n === 1 ? one : other);
const pattern = (text: string | Forms, n = 0) =>
  typeof text === "string" ? texts[text] || text : form(n, text);

const told = new Map<string, Message>();
/**
 * English with values in it, for state that code compares. t() recognises the
 * sentence and finds its pattern again.
 */
export function remember(message: Message, said = english(message)) {
  if (told.size > 99) told.clear();
  told.set(said, message);
  return said;
}

/**
 * A text in the language of the interface: `t("Moved {name}", { name })`. Also
 * takes an error, or a message of shared code with its values. Where one word
 * needs two translations, a context tells them apart: `t("Open", {}, "state")`.
 */
export function t(
  text: string | Error | (Message & { message?: string }),
  values?: Values,
  context?: string,
): string {
  if (typeof text !== "string") {
    const { message, ...rest } = text as Partial<Message> & {
      message?: string;
    };
    if (!rest.values || (message && language === "en")) return t(message ?? "");
    return fill(pattern(rest.text!, Number(rest.values.n)), rest.values, show);
  }
  const special = context && texts[text + "##" + context];
  if (special) return fill(special, values ?? {}, show);
  const known = language !== "en" && !texts[text] && told.get(text);
  if (known) return t(known);
  return values ? fill(pattern(text), values, show) : pattern(text);
}

/** `plural(3, { one: "{n} scene", other: "{n} scenes" })` */
export const plural = (n: number, forms: Forms, values?: Values) =>
  fill(form(n, forms), { n, ...values }, show);

/**
 * A sentence with elements in it. The tags are numbers, so that a translator
 * can move them: `<T text="Open <1>The Tide</1> now" parts={{ 1: <em /> }} />`.
 * `<1/>` stands for an element that brings its own content.
 */
export function T({
  text,
  n,
  values,
  parts,
}: {
  /** With two forms, `n` decides between them. */
  text: string | Forms;
  n?: number;
  values?: Values;
  parts: Record<number, ReactElement>;
}): ReactNode {
  const all = n === undefined ? values : { n, ...values };
  const weave = (text: string): ReactNode[] => {
    const out: ReactNode[] = [];
    let from = 0;
    for (const m of text.matchAll(/<(\d)>(.*?)<\/\1>|<(\d)\/>/gs)) {
      out.push(fill(text.slice(from, m.index), all, show));
      from = m.index + m[0].length;
      const part = parts[Number(m[1] ?? m[3])],
        key = m.index;
      if (m[3]) out.push(part && cloneElement(part, { key }));
      else if (part) out.push(cloneElement(part, { key }, ...weave(m[2])));
      else out.push(...weave(m[2]));
    }
    out.push(fill(text.slice(from), all, show));
    return out;
  };
  return weave(pattern(text, n));
}
